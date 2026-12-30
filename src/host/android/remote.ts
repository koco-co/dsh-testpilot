/**
 * Android 设备投屏、触控与截图（#43）。
 *
 * 设计约束（详见 docs/reference/android-toolchain.md）：
 * - 单链路复用插件自管 adb（toolchain.sdk.adb），真机与模拟器同链路，不伪造画面；
 * - 画面通过 adb exec-out screencap -p 取 PNG，由客户端按固定间隔轮询形成低帧率预览，
 *   高帧率 scrcpy 流留待后续（本机不内置 scrcpy 二进制）；
 * - 输入通过 adb shell input 执行 tap / swipe / text / keyevent，文本仅支持 ASCII 可打印字符，
 *   中文等需 IME 的输入返回 422 并提示使用 ADBKeyboard；
 * - 设备未连接 / adb 缺失时画面接口返回可轮询的空态（HTTP 200 + available:false + 中文原因），
 *   输入与落盘截图返回 409，避免前端反复报错。
 */
import { spawn } from 'node:child_process'
import { adbEnv, runCommand } from './exec.js'
import { formatBytes, toErrorMessage } from '../../shared/utils.js'
import { mkdir, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'

import type { AndroidToolchainInfo } from './toolchain.js'

export const ANDROID_SCREEN_TIMEOUT_MS = 10_000
export const ANDROID_SCREEN_MAX_BYTES = 16 * 1024 * 1024
const ANDROID_SCREEN_DIR = join(homedir(), '.cache', 'dsh-testpilot', 'android', 'screenshots')

const ANDROID_SERIAL_PATTERN = /^(?:emulator-\d{1,5}|\d{1,3}(?:\.\d{1,3}){3}:\d{1,5}|[A-Za-z0-9][A-Za-z0-9._-]{0,63})$/
const IP_PORT_PATTERN = /^\d{1,3}(?:\.\d{1,3}){3}:\d{1,5}$/
const ASCII_PRINTABLE = /^[\x20-\x7e]+$/

export class AndroidRemoteError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message)
    this.name = 'AndroidRemoteError'
  }
}

export type AndroidRemoteSource = 'emulator' | 'physical'

export function androidDeviceSource(serial: string): AndroidRemoteSource {
  return serial.startsWith('emulator-') || IP_PORT_PATTERN.test(serial) ? 'emulator' : 'physical'
}

export interface AndroidScreenFrame {
  available: true
  serial: string
  source: AndroidRemoteSource
  width: number
  height: number
  mimeType: 'image/png'
  imageBase64: string
  capturedAt: string
}

export interface AndroidScreenUnavailable {
  available: false
  serial: string
  source: AndroidRemoteSource
  reason: string
  checkedAt: string
}

export type AndroidScreenResult = AndroidScreenFrame | AndroidScreenUnavailable

export interface AndroidScreenshotResult {
  path: string
  serial: string
  source: AndroidRemoteSource
  width: number
  height: number
  capturedAt: string
}

export type AndroidKeyName = 'back' | 'home' | 'recents' | 'enter' | 'delete' | 'power' | 'volume_up' | 'volume_down'

export const ANDROID_KEY_CODES: Record<AndroidKeyName, number> = {
  back: 4,
  home: 3,
  recents: 187,
  enter: 66,
  delete: 67,
  power: 26,
  volume_up: 24,
  volume_down: 25,
}

export interface AndroidTapInput {
  action: 'tap'
  x: number
  y: number
}

export interface AndroidSwipeInput {
  action: 'swipe'
  x1: number
  y1: number
  x2: number
  y2: number
  durationMs?: number
}

export interface AndroidTextInput {
  action: 'text'
  text: string
}

export interface AndroidKeyInput {
  action: 'key'
  key: AndroidKeyName
}

export interface AndroidRotateInput {
  action: 'rotate'
  orientation?: 'portrait' | 'landscape'
}

export type AndroidInput = AndroidTapInput | AndroidSwipeInput | AndroidTextInput | AndroidKeyInput | AndroidRotateInput

export interface AndroidInputResult {
  action: AndroidInput['action']
  serial: string
  source: AndroidRemoteSource
  executedAt: string
  orientation?: 'portrait' | 'landscape'
}

export interface AndroidRemoteServiceOptions {
  probe: () => Promise<AndroidToolchainInfo>
  /** 截图落盘目录；默认 ~/.cache/dsh-testpilot/android/screenshots，宿主可注入 artifacts 目录。 */
  screenshotDir?: string | (() => string)
  now?: () => Date
}

export interface AndroidRemoteService {
  screen(serial: string): Promise<AndroidScreenResult>
  screenshot(serial: string, options?: { screenshotDir?: string }): Promise<AndroidScreenshotResult>
  input(serial: string, input: AndroidInput): Promise<AndroidInputResult>
}

interface CommandBinaryResult {
  code: number | null
  stdout: Buffer
  stderr: string
  timedOut: boolean
  overflow: boolean
}

function normalizeSerial(value: unknown): string {
  const serial = typeof value === 'string' ? value.trim() : ''
  if (!ANDROID_SERIAL_PATTERN.test(serial)) {
    throw new AndroidRemoteError(422, '设备序列号非法，仅支持 adb 序列号、IP:端口或 emulator-端口 格式。')
  }
  return serial
}

function isCoord(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 100_000
}

/** 读取二进制 stdout（PNG），避免按文本编码破坏画面。 */
function runBinary(
  adb: string,
  args: string[],
  timeoutMs: number,
  env: NodeJS.ProcessEnv,
): Promise<CommandBinaryResult> {
  return new Promise((resolve) => {
    const child = spawn(adb, args, { env })
    const chunks: Buffer[] = []
    let total = 0
    let stderr = ''
    let timedOut = false
    let overflow = false
    const finish = (code: number | null): void => {
      clearTimeout(timer)
      resolve({ code, stdout: Buffer.concat(chunks), stderr, timedOut, overflow })
    }
    const timer = setTimeout(() => {
      timedOut = true
      child.kill('SIGKILL')
    }, timeoutMs)
    child.stdout.on('data', (chunk: Buffer) => {
      total += chunk.length
      if (total > ANDROID_SCREEN_MAX_BYTES) {
        overflow = true
        child.kill('SIGKILL')
        return
      }
      chunks.push(chunk)
    })
    child.stderr.on('data', (chunk: Buffer) => {
      if (stderr.length < 2_000) stderr += chunk.toString('utf8')
    })
    child.on('error', (error) => {
      stderr += error.message
      finish(null)
    })
    child.on('close', (code) => finish(code))
  })
}

function parsePngSize(buffer: Buffer): { width: number; height: number } | null {
  if (buffer.length < 24) return null
  const signature = buffer.subarray(0, 8)
  const expected = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  if (!signature.equals(expected)) return null
  const width = buffer.readUInt32BE(16)
  const height = buffer.readUInt32BE(20)
  if (!width || !height || width > 20_000 || height > 20_000) return null
  return { width, height }
}

function shellQuote(text: string): string {
  return "'" + text.replace(/'/g, "'\\''") + "'"
}

export function createAndroidRemoteService(options: AndroidRemoteServiceOptions): AndroidRemoteService {
  const now = options.now ?? (() => new Date())
  const resolveScreenshotDir = (): string => {
    if (typeof options.screenshotDir === 'function') return options.screenshotDir()
    return options.screenshotDir ?? ANDROID_SCREEN_DIR
  }

  interface DeviceContext {
    info: AndroidToolchainInfo
    adb: string
    env: NodeJS.ProcessEnv
    serial: string
    source: AndroidRemoteSource
    state: string
    ready: boolean
    reason: string | null
  }

  async function resolveDevice(serialInput: string): Promise<DeviceContext> {
    const serial = normalizeSerial(serialInput)
    const source = androidDeviceSource(serial)
    const info = await options.probe()
    const adb = info.sdk.adb
    if (!adb) {
      return {
        info,
        adb: '',
        env: adbEnv(info),
        serial,
        source,
        state: 'missing',
        ready: false,
        reason: '未找到 adb，请先在「环境与模拟」完成 Android 运行环境安装。',
      }
    }
    const env = adbEnv(info)
    const result = await runCommand(adb, ['devices'], { timeoutMs: 8_000, env })
    const states = new Map<string, string>()
    for (const line of result.stdout.split(/\r?\n/).slice(1)) {
      const trimmed = line.trim()
      if (!trimmed) continue
      const [itemSerial, itemState] = trimmed.split(/\s+/)
      if (itemSerial && itemState) states.set(itemSerial, itemState)
    }
    const state = states.get(serial)
    if (!state) {
      return {
        info,
        adb,
        env,
        serial,
        source,
        state: 'absent',
        ready: false,
        reason: '设备未连接：adb 未发现序列号 ' + serial + '，请确认设备已启动并开启调试。',
      }
    }
    if (state !== 'device') {
      const label =
        state === 'unauthorized'
          ? '未授权：请在设备上确认 USB 调试授权'
          : state === 'offline'
            ? '离线'
            : '状态为 ' + state
      return { info, adb, env, serial, source, state, ready: false, reason: '设备当前不可用（' + label + '）。' }
    }
    return { info, adb, env, serial, source, state, ready: true, reason: null }
  }

  async function capturePng(device: DeviceContext): Promise<{ png: Buffer; width: number; height: number }> {
    if (!device.adb) throw new AndroidRemoteError(422, device.reason ?? '未找到 adb')
    const result = await runBinary(
      device.adb,
      ['-s', device.serial, 'exec-out', 'screencap', '-p'],
      ANDROID_SCREEN_TIMEOUT_MS,
      device.env,
    )
    if (result.timedOut)
      throw new AndroidRemoteError(
        409,
        '读取设备画面超时（' + Math.round(ANDROID_SCREEN_TIMEOUT_MS / 1000) + ' 秒），请确认设备未息屏或卡顿。',
      )
    if (result.overflow)
      throw new AndroidRemoteError(502, '设备画面超过 ' + formatBytes(ANDROID_SCREEN_MAX_BYTES) + ' 上限，无法回传。')
    if (result.code !== 0) {
      const detail = result.stderr.trim().slice(0, 300) || 'adb 返回退出码 ' + String(result.code)
      throw new AndroidRemoteError(409, '截图失败：' + detail)
    }
    const size = parsePngSize(result.stdout)
    if (!size) throw new AndroidRemoteError(502, '设备返回的画面不是有效 PNG，可尝试重启 adb 或重新连接设备。')
    return { png: result.stdout, ...size }
  }

  async function screen(serialInput: string): Promise<AndroidScreenResult> {
    const device = await resolveDevice(serialInput)
    const checkedAt = now().toISOString()
    if (!device.ready) {
      return {
        available: false,
        serial: device.serial,
        source: device.source,
        reason: device.reason ?? '设备不可用',
        checkedAt,
      }
    }
    try {
      const { png, width, height } = await capturePng(device)
      return {
        available: true,
        serial: device.serial,
        source: device.source,
        width,
        height,
        mimeType: 'image/png',
        imageBase64: png.toString('base64'),
        capturedAt: checkedAt,
      }
    } catch (error) {
      // 轮询接口：瞬时失败降级为空态，让前端展示原因而不是持续报错。
      const reason = toErrorMessage(error)
      return { available: false, serial: device.serial, source: device.source, reason, checkedAt }
    }
  }

  async function screenshot(
    serialInput: string,
    options?: { screenshotDir?: string },
  ): Promise<AndroidScreenshotResult> {
    const device = await resolveDevice(serialInput)
    if (!device.ready) throw new AndroidRemoteError(409, device.reason ?? '设备不可用')
    const { png, width, height } = await capturePng(device)
    const dir = options?.screenshotDir?.trim() || resolveScreenshotDir()
    const stamp = now().toISOString().replace(/[:.]/g, '-')
    const safeSerial = device.serial.replace(/[^A-Za-z0-9._-]/g, '_')
    const path = join(dir, safeSerial + '-' + stamp + '.png')
    try {
      await mkdir(dir, { recursive: true })
      await writeFile(path, png)
    } catch {
      throw new AndroidRemoteError(500, `保存设备截图失败，目录不可写：${dir}`)
    }
    return { path, serial: device.serial, source: device.source, width, height, capturedAt: now().toISOString() }
  }

  /** 文本输入只接受 ASCII 可打印字符；空格按 Android input 约定转 %s。 */
  function normalizeText(value: unknown): string {
    const text = typeof value === 'string' ? value : ''
    if (!text.trim()) throw new AndroidRemoteError(422, '输入文本不能为空。')
    if (text.length > 200) throw new AndroidRemoteError(422, '输入文本最多 200 个字符。')
    if (!ASCII_PRINTABLE.test(text))
      throw new AndroidRemoteError(
        422,
        'adb input 仅支持 ASCII 可见字符；中文等输入请先在设备安装 ADBKeyboard 并切换输入法。',
      )
    return text.replace(/ /g, '%s')
  }

  async function input(serialInput: string, action: AndroidInput): Promise<AndroidInputResult> {
    const device = await resolveDevice(serialInput)
    if (!device.ready) throw new AndroidRemoteError(409, device.reason ?? '设备不可用')
    let args: string[]
    let label: string
    switch (action.action) {
      case 'tap': {
        if (!isCoord(action.x) || !isCoord(action.y))
          throw new AndroidRemoteError(422, '点击坐标必须是 0–100000 的整数。')
        args = ['-s', device.serial, 'shell', 'input', 'tap', String(action.x), String(action.y)]
        label = '点击 (' + action.x + ', ' + action.y + ')'
        break
      }
      case 'swipe': {
        if (!isCoord(action.x1) || !isCoord(action.y1) || !isCoord(action.x2) || !isCoord(action.y2)) {
          throw new AndroidRemoteError(422, '滑动坐标必须是 0–100000 的整数。')
        }
        const duration = action.durationMs ?? 300
        if (!Number.isInteger(duration) || duration < 50 || duration > 5_000)
          throw new AndroidRemoteError(422, '滑动时长必须是 50–5000 毫秒的整数。')
        args = [
          '-s',
          device.serial,
          'shell',
          'input',
          'swipe',
          String(action.x1),
          String(action.y1),
          String(action.x2),
          String(action.y2),
          String(duration),
        ]
        label = '滑动 (' + action.x1 + ', ' + action.y1 + ') → (' + action.x2 + ', ' + action.y2 + ')'
        break
      }
      case 'text': {
        const text = normalizeText(action.text)
        args = ['-s', device.serial, 'shell', 'input', 'text', shellQuote(text)]
        label = '输入文本'
        break
      }
      case 'key': {
        const code = ANDROID_KEY_CODES[action.key]
        if (code === undefined) throw new AndroidRemoteError(422, '不支持的按键：' + String(action.key))
        args = ['-s', device.serial, 'shell', 'input', 'keyevent', String(code)]
        label = '按键 ' + action.key
        break
      }
      case 'rotate': {
        let target = action.orientation === 'landscape' ? '1' : action.orientation === 'portrait' ? '0' : ''
        if (!target) {
          const current = await runCommand(
            device.adb,
            ['-s', device.serial, 'shell', 'settings', 'get', 'system', 'user_rotation'],
            { timeoutMs: 4_000, env: device.env },
          )
          const value = current.stdout.trim()
          target = value === '1' || value === '3' ? '0' : '1'
        }
        const disableAuto = await runCommand(
          device.adb,
          ['-s', device.serial, 'shell', 'settings', 'put', 'system', 'accelerometer_rotation', '0'],
          { timeoutMs: 4_000, env: device.env },
        )
        if (disableAuto.code !== 0) {
          const detail = disableAuto.stderr.trim().slice(0, 300) || 'adb 返回退出码 ' + String(disableAuto.code)
          throw new AndroidRemoteError(409, '关闭自动旋转失败：' + detail)
        }
        const applyRot = await runCommand(
          device.adb,
          ['-s', device.serial, 'shell', 'settings', 'put', 'system', 'user_rotation', target],
          { timeoutMs: 4_000, env: device.env },
        )
        if (applyRot.code !== 0) {
          const detail = applyRot.stderr.trim().slice(0, 300) || 'adb 返回退出码 ' + String(applyRot.code)
          throw new AndroidRemoteError(409, '切换屏幕方向失败：' + detail)
        }
        return {
          action: 'rotate',
          serial: device.serial,
          source: device.source,
          executedAt: now().toISOString(),
          orientation: target === '1' ? 'landscape' : 'portrait',
        }
      }
      default:
        throw new AndroidRemoteError(422, '不支持的操作类型。')
    }
    const result = await runCommand(device.adb, args, { timeoutMs: 8_000, env: device.env })
    if (result.code !== 0) {
      const detail = result.stderr.trim().slice(0, 300) || 'adb 返回退出码 ' + String(result.code)
      throw new AndroidRemoteError(409, label + '失败：' + detail)
    }
    return { action: action.action, serial: device.serial, source: device.source, executedAt: now().toISOString() }
  }

  return { screen, screenshot, input }
}
