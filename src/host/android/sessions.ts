/**
 * Android 虚拟设备启动 / 停止与会话（#111）。
 *
 * 设计约束（详见 docs/reference/android-toolchain.md 与 ADR-0066）：
 * - 启动一律使用官方 emulator 与 adb 子进程，参数固定；AVD 名称只来自列表校验；
 * - 以任务（job）建模启动过程，前端轮询 booting / ready 阶段，可取消；
 * - 端口从 5554 起按偶数递增，跳过 adb 已在用的 serial，冲突时切换候选端口；
 * - 停止先走 adb emu kill，超时后升级为进程信号，并确认 adb 与进程都消失；
 * - 运行状态由 ps 中 emulator -avd 进程与 adb devices 合并得出，孤儿进程单独标注。
 */
import { execFile, spawn, type ChildProcess } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { openSync } from 'node:fs'
import { mkdir, readFile, readdir, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { delimiter, join } from 'node:path'

import { ANDROID_AVD_NAME_PATTERN, type AndroidAvd } from './avds.js'
import type { AndroidToolchainInfo } from './toolchain.js'

export const ANDROID_LOG_DIR = join(homedir(), '.cache', 'dsh-testpilot', 'android', 'logs')
export const ANDROID_BOOT_TIMEOUT_MS = 180_000
export const ANDROID_STOP_TIMEOUT_MS = 20_000
export const ANDROID_SESSION_POLL_MS = 1_000
const MAX_JOB_LOGS = 400
const MAX_JOBS = 50
const DEFAULT_EMULATOR_PORT = 5554
const PORT_ATTEMPTS = 4
const ANSI_PATTERN = new RegExp(String.fromCharCode(27) + '\\[[0-9;]*[A-Za-z]', 'g')

export class AndroidSessionsError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message)
    this.name = 'AndroidSessionsError'
  }
}

export type AndroidSessionState = 'booting' | 'online' | 'offline' | 'orphan'

export interface AndroidSession {
  name: string
  serial: string | null
  port: number | null
  pid: number | null
  state: AndroidSessionState
  booted: boolean
  logPath: string | null
  startedAt: string | null
  elapsedMs: number | null
  warning: string | null
}

export type AndroidSessionJobKind = 'avd-start' | 'avd-stop'
export type AndroidSessionJobStatus = 'pending' | 'running' | 'succeeded' | 'failed' | 'canceled'
export type AndroidSessionJobStage = 'preparing' | 'booting' | 'ready' | 'failed' | 'stopping' | 'stopped'

export interface AndroidSessionJob {
  id: string
  kind: AndroidSessionJobKind
  status: AndroidSessionJobStatus
  avdName: string
  stage: AndroidSessionJobStage
  percent: number
  message: string
  logs: string[]
  error: string | null
  serial: string | null
  port: number | null
  logPath: string | null
  result: { serial: string; port: number } | null
  createdAt: string
  updatedAt: string
  startedAt: string | null
  finishedAt: string | null
}

export interface AndroidSessionStopResult {
  stopped: boolean
  forced: boolean
  serial: string | null
}

export interface AndroidSessionLogResult {
  path: string
  tail: string
}

export interface AndroidSessionsServiceOptions {
  probe: () => Promise<AndroidToolchainInfo>
  /** 复用 avds 服务的列表结果，保证只对真实存在的 AVD 启动并读取配置。 */
  listAvds: () => Promise<AndroidAvd[]>
  now?: () => Date
  bootTimeoutMs?: number
  stopTimeoutMs?: number
  logDir?: string
}

export interface AndroidSessionStartOptions {
  /** 默认 true：使用 -no-window 无窗口内嵌模式启动，不弹出系统桌面窗口。 */
  headless?: boolean
}

export interface AndroidSessionsService {
  start(name: string, options?: AndroidSessionStartOptions): Promise<AndroidSessionJob>
  stop(name: string): Promise<AndroidSessionStopResult>
  sessions(): Promise<AndroidSession[]>
  getJob(jobId: string): AndroidSessionJob | null
  cancelJob(jobId: string): AndroidSessionJob | null
  readLog(name: string, tailLines?: number): Promise<AndroidSessionLogResult>
}

interface JobInternal {
  job: AndroidSessionJob
  cancelRequested: boolean
  child: ChildProcess | null
  timer: NodeJS.Timeout | null
}

interface ProcessEntry {
  pid: number
  name: string
  port: number | null
  elapsedSeconds: number | null
}

interface CommandResult {
  code: number
  stdout: string
  stderr: string
}

interface StartContext {
  internal: JobInternal
  info: AndroidToolchainInfo
  avd: AndroidAvd
  logPath: string
  headless: boolean
}

function runCommand(command: string, args: string[], timeoutMs: number, env?: NodeJS.ProcessEnv): Promise<CommandResult> {
  return new Promise((resolve) => {
    execFile(command, args, { timeout: timeoutMs, maxBuffer: 4 * 1024 * 1024, env: env ?? process.env }, (error, stdout, stderr) => {
      const code = error && typeof (error as { code?: unknown }).code === 'number' ? Number((error as { code?: unknown }).code) : error ? 1 : 0
      resolve({ code, stdout: String(stdout ?? ''), stderr: String(stderr ?? '') })
    })
  })
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function normalizeName(value: unknown): string {
  const name = typeof value === 'string' ? value.trim() : ''
  if (!ANDROID_AVD_NAME_PATTERN.test(name)) {
    throw new AndroidSessionsError(422, '虚拟设备名称非法，应仅包含字母、数字、点、下划线与短横线（1–48 字符）。')
  }
  return name
}

export function createAndroidSessionsService(options: AndroidSessionsServiceOptions): AndroidSessionsService {
  const now = options.now ?? (() => new Date())
  const bootTimeoutMs = options.bootTimeoutMs ?? ANDROID_BOOT_TIMEOUT_MS
  const stopTimeoutMs = options.stopTimeoutMs ?? ANDROID_STOP_TIMEOUT_MS
  const resolveLogDir = (): string => options.logDir ?? ANDROID_LOG_DIR
  const jobs = new Map<string, JobInternal>()
  const activeStarts = new Map<string, string>()

  function appendLog(internal: JobInternal, line: string): void {
    const text = line.replace(ANSI_PATTERN, '').trim()
    if (!text) return
    const stamp = now().toISOString().slice(11, 19)
    internal.job.logs.push('[' + stamp + '] ' + text.slice(0, 500))
    if (internal.job.logs.length > MAX_JOB_LOGS) internal.job.logs.splice(0, internal.job.logs.length - MAX_JOB_LOGS)
    internal.job.updatedAt = now().toISOString()
  }

  function pruneJobs(): void {
    if (jobs.size <= MAX_JOBS) return
    const finished = [...jobs.entries()].filter(([, item]) => item.job.finishedAt !== null)
    finished.sort((a, b) => String(a[1].job.finishedAt).localeCompare(String(b[1].job.finishedAt)))
    while (jobs.size > MAX_JOBS && finished.length > 0) {
      const entry = finished.shift()
      if (entry) jobs.delete(entry[0])
    }
  }

  function createJob(kind: AndroidSessionJobKind, name: string): JobInternal {
    const timestamp = now().toISOString()
    const internal: JobInternal = {
      job: {
        id: 'ASESS-' + randomUUID().slice(0, 8),
        kind,
        status: 'pending',
        avdName: name,
        stage: kind === 'avd-start' ? 'preparing' : 'stopping',
        percent: 0,
        message: kind === 'avd-start' ? '准备启动虚拟设备' : '准备停止虚拟设备',
        logs: [],
        error: null,
        serial: null,
        port: null,
        logPath: null,
        result: null,
        createdAt: timestamp,
        updatedAt: timestamp,
        startedAt: null,
        finishedAt: null,
      },
      cancelRequested: false,
      child: null,
      timer: null,
    }
    jobs.set(internal.job.id, internal)
    pruneJobs()
    return internal
  }

  function adbEnv(info: AndroidToolchainInfo): NodeJS.ProcessEnv {
    const env: NodeJS.ProcessEnv = { ...process.env, ANDROID_SDK_ROOT: info.sdk.root, ANDROID_HOME: info.sdk.root }
    if (info.java.home) {
      env.JAVA_HOME = info.java.home
      env.PATH = join(info.java.home, 'bin') + delimiter + (process.env.PATH ?? '')
    }
    return env
  }

  async function listProcesses(): Promise<ProcessEntry[]> {
    if (process.platform === 'win32') return []
    const result = await runCommand('ps', ['-axo', 'pid=,etime=,command='], 8_000)
    if (result.code !== 0 && !result.stdout.trim()) return []
    const entries: ProcessEntry[] = []
    for (const line of result.stdout.split(/\r?\n/)) {
      const trimmed = line.trim()
      if (!trimmed) continue
      const match = /^(\d+)\s+(\S+)\s+(.+)$/.exec(trimmed)
      if (!match) continue
      const elapsedSeconds = parseElapsedSeconds(match[2])
      const command = match[3]
      // macOS / Linux 上 emulator 启动后实际进程为 qemu-system-<arch>，命令行仍带 -avd；
      // 只匹配 emulator 会漏检，导致会话回落为「emulator-端口」占位名且无法按 AVD 停止。
      if (!/(?:emulator|qemu-system)/.test(command) || !command.includes('-avd')) continue
      const avdMatch = /(?:^|\s)-avd\s+(\S+)/.exec(command)
      if (!avdMatch) continue
      const portMatch = /(?:^|\s)-port\s+(\d+)/.exec(command)
      const name = avdMatch[1].replace(/^['"]|['"]$/g, '')
      if (!ANDROID_AVD_NAME_PATTERN.test(name)) continue
      entries.push({
        pid: Number(match[1]),
        name,
        port: portMatch ? Number(portMatch[1]) : null,
        elapsedSeconds,
      })
    }
    return entries
  }

  /** macOS ps 不支持 etimes，统一使用 etime 文本（[[dd-]hh:]mm:ss），转换为秒。 */
  function parseElapsedSeconds(text: string): number | null {
    const daySplit = text.split('-')
    const days = daySplit.length === 2 ? Number(daySplit[0]) : 0
    const clock = daySplit.length === 2 ? daySplit[1] : daySplit[0]
    const parts = clock.split(':').map((item) => Number(item))
    if (parts.some((item) => !Number.isFinite(item))) return null
    let seconds = 0
    if (parts.length === 3) seconds = parts[0] * 3600 + parts[1] * 60 + parts[2]
    else if (parts.length === 2) seconds = parts[0] * 60 + parts[1]
    else return null
    return days * 86_400 + seconds
  }

  async function adbDevices(adb: string, env: NodeJS.ProcessEnv): Promise<Map<string, string>> {
    const devices = new Map<string, string>()
    const result = await runCommand(adb, ['devices'], 8_000, env)
    for (const line of result.stdout.split(/\r?\n/).slice(1)) {
      const trimmed = line.trim()
      if (!trimmed) continue
      const [serial, state] = trimmed.split(/\s+/)
      if (serial && state) devices.set(serial, state)
    }
    return devices
  }

  async function bootCompleted(adb: string, serial: string, env: NodeJS.ProcessEnv): Promise<boolean> {
    const result = await runCommand(adb, ['-s', serial, 'shell', 'getprop', 'sys.boot_completed'], 3_000, env)
    return result.stdout.trim() === '1'
  }

  function processBySerial(port: number | null): string | null {
    return port === null ? null : 'emulator-' + port
  }

  async function sessions(): Promise<AndroidSession[]> {
    const info = await options.probe()
    const adb = info.sdk.adb
    const processes = await listProcesses()
    const devices = adb ? await adbDevices(adb, adbEnv(info)) : new Map<string, string>()
    const env = adbEnv(info)
    const list: AndroidSession[] = []
    const seen = new Set<string>()
    const coveredSerials = new Set<string>()
    for (const entry of processes) {
      const serial = processBySerial(entry.port)
      const adbState = serial === null ? undefined : devices.get(serial)
      let booted = false
      if (adb && serial !== null && adbState === 'device') booted = await bootCompleted(adb, serial, env)
      const state: AndroidSessionState = adbState === undefined ? 'orphan' : adbState === 'device' && booted ? 'online' : 'booting'
      const startedAt = entry.elapsedSeconds === null ? null : new Date(now().getTime() - entry.elapsedSeconds * 1000).toISOString()
      list.push({
        name: entry.name,
        serial,
        port: entry.port,
        pid: entry.pid,
        state,
        booted,
        logPath: null,
        startedAt,
        elapsedMs: entry.elapsedSeconds === null ? null : entry.elapsedSeconds * 1000,
        warning: state === 'orphan' ? 'adb 无记录但模拟器进程存活，可强制结束。' : null,
      })
      seen.add(entry.name)
      if (serial !== null) coveredSerials.add(serial)
    }
    // adb 中可见但 ps 未匹配到的模拟器（例如由外部脚本启动、进程名不含 -avd）。
    for (const [serial, adbState] of devices) {
      if (!serial.startsWith('emulator-')) continue
      if (coveredSerials.has(serial)) continue
      const port = Number(serial.slice('emulator-'.length))
      const name = serial
      let booted = false
      if (adb && adbState === 'device') booted = await bootCompleted(adb, serial, env)
      list.push({
        name,
        serial,
        port: Number.isFinite(port) ? port : null,
        pid: null,
        state: adbState === 'device' && booted ? 'online' : 'booting',
        booted,
        logPath: null,
        startedAt: null,
        elapsedMs: null,
        warning: null,
      })
    }
    return list.sort((a, b) => a.name.localeCompare(b.name))
  }

  async function pickPort(adb: string, env: NodeJS.ProcessEnv): Promise<number[]> {
    const devices = await adbDevices(adb, env)
    const used = new Set<number>()
    for (const serial of devices.keys()) {
      const match = /^emulator-(\d+)$/.exec(serial)
      if (match) used.add(Number(match[1]))
    }
    const ports: number[] = []
    for (let index = 0; index < PORT_ATTEMPTS; index += 1) {
      const candidate = DEFAULT_EMULATOR_PORT + index * 2
      if (!used.has(candidate)) ports.push(candidate)
    }
    return ports.length > 0 ? ports : [DEFAULT_EMULATOR_PORT]
  }

  async function readLogTail(path: string, lines = 8): Promise<string> {
    const content = await readFile(path, 'utf8').catch(() => '')
    return content.split(/\r?\n/).filter((line) => line.trim()).slice(-lines).join(' ')
  }

  function finalize(internal: JobInternal, status: AndroidSessionJobStatus, stage: AndroidSessionJobStage, message: string, error: string | null): void {
    internal.job.status = status
    internal.job.stage = stage
    internal.job.message = message
    internal.job.error = error
    internal.job.finishedAt = now().toISOString()
    internal.job.updatedAt = internal.job.finishedAt
    if (status === 'succeeded') internal.job.percent = 100
    if (internal.timer) {
      clearTimeout(internal.timer)
      internal.timer = null
    }
  }

  async function runStart(context: StartContext): Promise<void> {
    const { internal, info, avd, logPath, headless } = context
    const adb = info.sdk.adb
    const emulator = info.sdk.emulator
    if (!adb || !emulator) {
      finalize(internal, 'failed', 'failed', '缺少 emulator 或 adb，请先完成运行环境安装。', '请先完成 Android 运行环境安装。')
      activeStarts.delete(avd.name)
      return
    }
    const env = adbEnv(info)
    const ports = await pickPort(adb, env)
    let lastError = ''
    for (const port of ports) {
      if (internal.cancelRequested) break
      internal.job.status = 'running'
      internal.job.startedAt = now().toISOString()
      internal.job.stage = 'preparing'
      internal.job.percent = 5
      internal.job.message = '正在启动模拟器进程（端口 ' + port + (headless ? ' · 无窗口内嵌模式' : '') + '）'
      const args = ['-avd', avd.name, '-port', String(port), '-netdelay', 'none', '-netspeed', 'full', '-no-snapshot-save']
      if (headless) args.push('-no-window')
      appendLog(internal, '启动命令：emulator ' + args.join(' '))
      const serial = 'emulator-' + port
      internal.job.serial = serial
      internal.job.port = port
      let out: number | 'ignore' = 'ignore'
      try {
        out = openSync(logPath, 'a')
      } catch {
        out = 'ignore'
      }
      let child: ChildProcess
      try {
        child = spawn(emulator, args, {
          detached: true,
          stdio: ['ignore', out, out],
          env,
        })
      } catch (error) {
        lastError = error instanceof Error ? error.message : String(error)
        appendLog(internal, '启动进程失败：' + lastError)
        continue
      }
      internal.child = child
      child.unref()
      appendLog(internal, '模拟器进程已派生（pid ' + String(child.pid ?? '未知') + '）')
      let exited = false
      child.on('exit', () => {
        exited = true
      })
      const startedAt = Date.now()
      let booted = false
      let attempt = 0
      while (Date.now() - startedAt < bootTimeoutMs) {
        if (internal.cancelRequested) break
        attempt += 1
        if (exited || child.exitCode !== null) {
          await delay(500)
          lastError = (await readLogTail(logPath)) || '模拟器进程提前退出（退出码 ' + String(child.exitCode) + '）'
          appendLog(internal, '进程提前退出：' + lastError.slice(0, 300))
          break
        }
        const elapsed = Math.round((Date.now() - startedAt) / 1000)
        internal.job.stage = 'booting'
        internal.job.percent = Math.min(95, 10 + Math.round((elapsed / Math.max(1, bootTimeoutMs / 1000)) * 80))
        internal.job.message = '等待系统启动完成（已等待 ' + elapsed + ' 秒）'
        if (attempt === 1 || attempt % 5 === 0) appendLog(internal, 'adb -s ' + serial + ' 等待开机（' + elapsed + 's）')
        if (await bootCompleted(adb, serial, env)) {
          booted = true
          break
        }
        await delay(ANDROID_SESSION_POLL_MS)
      }
      if (booted) {
        const logPathValue = logPath
        internal.job.logPath = logPathValue
        internal.job.result = { serial, port }
        finalize(internal, 'succeeded', 'ready', '模拟器已连接：' + serial, null)
        appendLog(internal, '开机完成，已连接 ' + serial)
        activeStarts.delete(avd.name)
        return
      }
      if (internal.cancelRequested) break
      // 端口冲突 / 镜像缺失等启动期失败：尝试下一个候选端口。
      if (child.exitCode === null) {
        try {
          child.kill('SIGTERM')
        } catch {
          // 模拟器子进程可能已退出，忽略信号错误
        }
      }
      const hint = /already in use|address already in use/i.test(lastError) ? '端口 ' + port + ' 被占用' : ''
      appendLog(internal, '端口 ' + port + ' 启动失败' + (hint ? '：' + hint : '') + '，准备重试')
      internal.child = null
    }
    if (internal.cancelRequested) {
      internal.job.logPath = logPath
      finalize(internal, 'canceled', 'stopped', '已取消启动', null)
    } else {
      internal.job.logPath = logPath
      const reason = lastError || '启动超时或端口均被占用'
      finalize(internal, 'failed', 'failed', '启动失败：' + reason.slice(0, 300), reason.slice(0, 600))
    }
    activeStarts.delete(avd.name)
  }

  async function start(name: string, startOptions?: AndroidSessionStartOptions): Promise<AndroidSessionJob> {
    const avdName = normalizeName(name)
    const headless = startOptions?.headless ?? true
    const avds = await options.listAvds()
    const target = avds.find((item) => item.name === avdName)
    if (!target) throw new AndroidSessionsError(422, '虚拟设备「' + avdName + '」不存在。')
    const existing = activeStarts.get(avdName)
    if (existing) throw new AndroidSessionsError(409, '该虚拟设备正在启动中，请稍候。')
    const info = await options.probe()
    if (!info.sdk.emulator || !info.sdk.adb) {
      throw new AndroidSessionsError(422, '请先完成 Android 运行环境安装（缺少 emulator 或 adb）。')
    }
    if (target.imageId) {
      const imagePath = join(info.sdk.root, target.imageId.replace(/;/g, '/'))
      const imageExists = await stat(imagePath).then(() => true).catch(() => false)
      if (!imageExists) {
        throw new AndroidSessionsError(422, '该虚拟设备关联的系统镜像尚未安装（' + target.imageId + '），请重新创建或安装镜像。')
      }
    }
    const processes = await listProcesses()
    if (processes.some((entry) => entry.name === avdName)) throw new AndroidSessionsError(409, '该虚拟设备已在运行，请先停止。')
    const internal = createJob('avd-start', avdName)
    activeStarts.set(avdName, internal.job.id)
    const logDir = resolveLogDir()
    await mkdir(logDir, { recursive: true }).catch(() => undefined)
    const logPath = join(logDir, avdName + '-' + now().toISOString().replace(/[:.]/g, '-') + '.log')
    internal.job.logPath = logPath
    void runStart({ internal, info, avd: target, logPath, headless }).catch((error) => {
      finalize(internal, 'failed', 'failed', '启动失败：' + (error instanceof Error ? error.message : String(error)), error instanceof Error ? error.message : String(error))
      activeStarts.delete(avdName)
    })
    return internal.job
  }

  async function stop(name: string): Promise<AndroidSessionStopResult> {
    const avdName = normalizeName(name)
    const avds = await options.listAvds()
    if (!avds.some((item) => item.name === avdName)) throw new AndroidSessionsError(404, '虚拟设备「' + avdName + '」不存在。')
    const info = await options.probe()
    if (!info.sdk.adb) throw new AndroidSessionsError(422, '缺少 adb，请先完成 Android 运行环境安装。')
    const adb = info.sdk.adb
    const env = adbEnv(info)
    const processes = await listProcesses()
    const target = processes.find((entry) => entry.name === avdName)
    if (!target) throw new AndroidSessionsError(409, '该虚拟设备未在运行。')
    // 若正在启动，先标记取消，避免启动轮询与停止互相拉扯。
    const activeJobId = activeStarts.get(avdName)
    if (activeJobId) {
      const internal = jobs.get(activeJobId)
      if (internal) internal.cancelRequested = true
    }
    const serial = target.port === null ? null : 'emulator-' + target.port
    const devices = await adbDevices(adb, env)
    // adb 无记录的模拟器进程属于孤儿态：跳过 emu kill，直接结束进程。
    const orphan = serial === null || !devices.has(serial)
    let forced = false
    if (!orphan && serial) {
      await runCommand(adb, ['-s', serial, 'emu', 'kill'], 8_000, env)
    }
    const processGone = async (): Promise<boolean> => !(await listProcesses()).some((entry) => entry.name === avdName)
    const serialGone = async (): Promise<boolean> => (serial === null ? true : !(await adbDevices(adb, env)).has(serial))
    const deadline = orphan ? 8_000 : stopTimeoutMs
    const startedAt = Date.now()
    while (Date.now() - startedAt < deadline) {
      if ((await processGone()) && (await serialGone())) return { stopped: true, forced, serial }
      await delay(500)
    }
    // 超时升级：先 SIGTERM，再 SIGKILL。
    if (target.pid !== null) {
      forced = orphan
      try {
        process.kill(target.pid, 'SIGTERM')
      } catch {
        // 进程可能已退出。
      }
      const termDeadline = Date.now() + 5_000
      while (Date.now() < termDeadline && !(await processGone())) await delay(300)
      if (!(await processGone())) {
        try {
          process.kill(target.pid, 'SIGKILL')
        } catch {
          // 目标进程可能已结束，忽略强杀错误
        }
        forced = true
        await delay(1_000)
      }
    }
    if (!(await processGone())) throw new AndroidSessionsError(500, '停止虚拟设备失败，进程仍未退出，请查看日志或手动结束。')
    return { stopped: true, forced, serial }
  }

  async function readLog(name: string, tailLines = 200): Promise<AndroidSessionLogResult> {
    const avdName = normalizeName(name)
    const dir = resolveLogDir()
    const entries = await readdir(dir).catch(() => [] as string[])
    const candidates = entries
      .filter((entry) => entry.startsWith(avdName + '-') && entry.endsWith('.log'))
      .sort()
      .reverse()
    if (candidates.length === 0) throw new AndroidSessionsError(404, '该虚拟设备暂无启动日志。')
    const path = join(dir, candidates[0])
    const content = await readFile(path, 'utf8').catch(() => '')
    const lines = content.split(/\r?\n/).filter((line) => line.trim())
    return { path, tail: lines.slice(-tailLines).join('\n') }
  }

  return {
    start,
    stop,
    sessions,
    readLog,
    getJob(jobId: string): AndroidSessionJob | null {
      return jobs.get(jobId)?.job ?? null
    },
    cancelJob(jobId: string): AndroidSessionJob | null {
      const internal = jobs.get(jobId)
      if (!internal) return null
      if (internal.job.finishedAt !== null) return internal.job
      internal.cancelRequested = true
      if (internal.child) {
        try {
          internal.child.kill('SIGTERM')
        } catch {
          // 取消任务时子进程可能已退出，忽略信号错误
        }
      }
      if (internal.job.status === 'pending') {
        finalize(internal, 'canceled', 'stopped', '已取消启动', null)
      }
      return internal.job
    },
  }
}
