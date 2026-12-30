/**
 * Android 虚拟设备（AVD）创建 / 选择 / 改名 / 删除（#110）。
 *
 * 设计约束（详见 docs/reference/android-toolchain.md 与 ADR-0065）：
 * - 只通过官方 avdmanager / emulator 操作 AVD，命令参数固定、名称与镜像经白名单校验；
 * - AVD 目录沿用 ANDROID_AVD_HOME 或 ~/.android/avd，Android Studio 已有 AVD 直接识别并标注来源，
 *   插件创建的 AVD 在设备目录写入 dsh-tp-avd.json 标记以区分来源；
 * - 运行中的 AVD 以 ps 中的 `emulator -avd <name>` 进程判定，改名/删除一律拒绝并提示先停止；
 * - 改名优先文件级重命名（.ini 文件名 + AvdId + 目录），失败回滚；删除失败时回退为目录清理。
 */
import { execFile, spawn, type ChildProcess } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, readFile, rename as renamePath, rm, writeFile } from 'node:fs/promises'
import { basename, delimiter, join } from 'node:path'

import type { AndroidToolchainInfo } from './toolchain.js'
import { pathExists, resolveAvdHome as resolveAndroidAvdHome } from './fs.js'
import { toErrorMessage } from '../../shared/utils.js'

export const ANDROID_AVD_NAME_PATTERN = /^[A-Za-z0-9._-]{1,48}$/
export const ANDROID_AVD_RAM_OPTIONS = [2048, 4096, 6144, 8192] as const
export const ANDROID_AVD_DISK_OPTIONS_GB = [2, 4, 8] as const
const AVD_MARKER_FILE = 'dsh-tp-avd.json'
const AVD_CREATE_TIMEOUT_MS = 120_000
const AVD_DELETE_TIMEOUT_MS = 90_000
const AVD_LIST_TIMEOUT_MS = 30_000
const AVD_PROFILE_TIMEOUT_MS = 60_000

export class AndroidAvdsError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message)
    this.name = 'AndroidAvdsError'
  }
}

export type AndroidAvdSource = 'plugin' | 'android-studio'

export interface AndroidAvd {
  /** AVD 名称（AvdId / .ini 文件名，emulator -list-avds 的输出）。 */
  name: string
  /** AVD 数据目录的绝对路径。 */
  path: string
  /** 镜像标识，如 system-images;android-34;default;arm64-v8a。 */
  imageId: string | null
  /** 镜像目标，如 android-34。 */
  target: string | null
  abi: string | null
  deviceProfile: string | null
  ramMb: number | null
  diskGb: number | null
  source: AndroidAvdSource
  running: boolean
  /** 插件创建时间（仅 plugin 来源）。 */
  createdAt: string | null
}

export interface AndroidAvdsCatalog {
  sdkReady: boolean
  avdHome: string
  avds: AndroidAvd[]
  hints: string[]
  fetchedAt: string
}

export interface AndroidDeviceProfile {
  id: string
  label: string
}

export interface AndroidAvdCreateInput {
  name?: unknown
  imageId?: unknown
  deviceProfile?: unknown
  ramMb?: unknown
  diskGb?: unknown
}

export interface AndroidAvdRenameInput {
  name?: unknown
}

export interface AndroidAvdsService {
  list(): Promise<AndroidAvdsCatalog>
  create(input: AndroidAvdCreateInput): Promise<AndroidAvd>
  rename(name: string, input: AndroidAvdRenameInput): Promise<AndroidAvd>
  remove(name: string): Promise<{ removed: boolean; name: string; path: string }>
  devices(): Promise<{ sdkReady: boolean; profiles: AndroidDeviceProfile[] }>
}

export interface AndroidAvdsServiceOptions {
  probe: () => Promise<AndroidToolchainInfo>
  avdHome?: string
  now?: () => Date
}

interface ParsedIni {
  values: Map<string, string>
  order: string[]
}

function parseIni(text: string): ParsedIni {
  const values = new Map<string, string>()
  const order: string[] = []
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim()
    if (!line || line.startsWith('#') || line.startsWith(';')) continue
    const index = line.indexOf('=')
    if (index <= 0) continue
    const key = line.slice(0, index).trim()
    const value = line.slice(index + 1).trim()
    if (!key) continue
    if (!values.has(key)) order.push(key)
    values.set(key, value)
  }
  return { values, order }
}

function serializeIni(parsed: ParsedIni): string {
  return parsed.order.map((key) => key + ' = ' + (parsed.values.get(key) ?? '')).join('\n') + '\n'
}

function upsertIniValue(parsed: ParsedIni, key: string, value: string): void {
  if (!parsed.values.has(key)) parsed.order.push(key)
  parsed.values.set(key, value)
}

function buildCliEnv(info: AndroidToolchainInfo): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env }
  const javaHome = info.java.home
  if (javaHome) {
    env.JAVA_HOME = javaHome
    env.PATH = join(javaHome, 'bin') + delimiter + (process.env.PATH ?? '')
  }
  if (info.sdk.root) {
    env.ANDROID_SDK_ROOT = info.sdk.root
    env.ANDROID_HOME = info.sdk.root
  }
  return env
}

function runFile(
  file: string,
  args: string[],
  options: { timeoutMs?: number; env?: NodeJS.ProcessEnv } = {},
): Promise<{ code: number; stdout: string; stderr: string }> {
  return new Promise((resolve) => {
    let settled = false
    const done = (result: { code: number; stdout: string; stderr: string }): void => {
      if (settled) return
      settled = true
      resolve(result)
    }
    try {
      execFile(
        file,
        args,
        {
          timeout: options.timeoutMs ?? AVD_LIST_TIMEOUT_MS,
          env: options.env ?? process.env,
          maxBuffer: 16 * 1024 * 1024,
        },
        (error, stdout, stderr) => {
          const rawCode = (error as { code?: unknown } | null)?.code
          const code = typeof rawCode === 'number' ? rawCode : error ? 1 : 0
          done({ code, stdout: String(stdout ?? ''), stderr: String(stderr ?? '') })
        },
      )
    } catch (error) {
      done({ code: 1, stdout: '', stderr: toErrorMessage(error) })
    }
  })
}

/** avdmanager 的交互式问答（是否自定义硬件配置）需要 stdin 应答，避免进程阻塞。 */
function runAvdManagerInteractive(
  file: string,
  args: string[],
  options: { timeoutMs?: number; env?: NodeJS.ProcessEnv; stdinText?: string } = {},
): Promise<{ code: number; stdout: string; stderr: string }> {
  return new Promise((resolve) => {
    let settled = false
    let child: ChildProcess | null = null
    let timer: NodeJS.Timeout | null = null
    const finish = (result: { code: number; stdout: string; stderr: string }): void => {
      if (settled) return
      settled = true
      if (timer) clearTimeout(timer)
      resolve(result)
    }
    try {
      child = spawn(file, args, { env: options.env ?? process.env, stdio: ['pipe', 'pipe', 'pipe'] })
    } catch (error) {
      finish({ code: 1, stdout: '', stderr: toErrorMessage(error) })
      return
    }
    let stdout = ''
    let stderr = ''
    child.stdout?.on('data', (chunk: Buffer) => {
      stdout += chunk.toString('utf8')
      if (stdout.length > 512 * 1024) stdout = stdout.slice(-256 * 1024)
    })
    child.stderr?.on('data', (chunk: Buffer) => {
      stderr += chunk.toString('utf8')
      if (stderr.length > 512 * 1024) stderr = stderr.slice(-256 * 1024)
    })
    child.on('error', (error) => finish({ code: 1, stdout, stderr: stderr + String(error) }))
    child.on('close', (code) => finish({ code: code ?? 1, stdout, stderr }))
    timer = setTimeout(() => {
      try {
        child?.kill('SIGTERM')
      } catch {
        // 忽略：进程可能已退出。
      }
      finish({ code: 124, stdout, stderr: stderr + '\n命令执行超时。' })
    }, options.timeoutMs ?? AVD_CREATE_TIMEOUT_MS)
    const stdinText = options.stdinText ?? 'no\n'
    try {
      child.stdin?.write(stdinText)
      child.stdin?.end()
    } catch {
      // 忽略：部分命令不读取 stdin。
    }
  })
}

function tail(text: string, max = 400): string {
  // eslint-disable-next-line no-control-regex
  const cleaned = text.replace(/\u001b\[[0-9;]*[A-Za-z]/g, '').trim()
  return cleaned.length > max ? cleaned.slice(-max) : cleaned
}

function prettifyProfileId(id: string): string {
  return id
    .split(/[\s_]+/)
    .filter(Boolean)
    .map((part) => (/^[a-z]/.test(part) ? part.charAt(0).toUpperCase() + part.slice(1) : part))
    .join(' ')
}

function imagePathOf(sdkRoot: string, imageId: string): string {
  return join(sdkRoot, ...imageId.split(';'))
}

function imageIdFromSysdir(sysdir: string): string | null {
  const trimmed = sysdir.trim().replace(/\/+$/, '')
  if (!trimmed) return null
  const parts = trimmed.split('/').filter(Boolean)
  if (parts.length < 4 || parts[0] !== 'system-images') return null
  return parts.join(';')
}

function targetFromImageId(imageId: string | null): string | null {
  if (!imageId) return null
  const match = /^system-images;(android-\d+);/.exec(imageId)
  return match ? match[1] : null
}

function bytesToGb(bytes: number): number {
  return Math.round((bytes / 1024 / 1024 / 1024) * 10) / 10
}

export function createAndroidAvdsService(options: AndroidAvdsServiceOptions): AndroidAvdsService {
  const resolveAvdHome = (): string => resolveAndroidAvdHome(options.avdHome)
  const now = (): Date => options.now?.() ?? new Date()

  async function resolveToolchain(): Promise<AndroidToolchainInfo & { emulator: string; avdmanager: string }> {
    const info = await options.probe()
    if (!info.sdk.avdmanager || !info.sdk.emulator) {
      throw new AndroidAvdsError(409, '尚未安装 Android 运行环境，请先在「运行环境能力」中完成安装。')
    }
    return Object.assign(info, { emulator: info.sdk.emulator, avdmanager: info.sdk.avdmanager })
  }

  async function runningAvdNames(): Promise<Set<string>> {
    const result = await runFile('ps', ['-axo', 'pid=,command='], { timeoutMs: 8_000 })
    const names = new Set<string>()
    if (result.code !== 0) return names
    for (const line of result.stdout.split(/\r?\n/)) {
      if (!/emulator|qemu-system/.test(line)) continue
      const match = /(?:^|\s)-avd\s+([A-Za-z0-9._-]+)/.exec(line)
      if (match) names.add(match[1])
    }
    return names
  }

  async function listNames(info: AndroidToolchainInfo & { emulator: string }): Promise<string[]> {
    const result = await runFile(info.emulator, ['-list-avds'], {
      timeoutMs: AVD_LIST_TIMEOUT_MS,
      env: buildCliEnv(info),
    })
    if (result.code !== 0) {
      throw new AndroidAvdsError(500, '读取虚拟设备列表失败：' + tail(result.stderr || result.stdout || '未知错误'))
    }
    const names = new Set<string>()
    for (const line of result.stdout.split(/\r?\n/)) {
      const name = line.trim()
      if (name && ANDROID_AVD_NAME_PATTERN.test(name)) names.add(name)
    }
    return [...names].sort((a, b) => a.localeCompare(b))
  }

  async function readAvd(name: string, running: Set<string>): Promise<AndroidAvd | null> {
    const avdHome = resolveAvdHome()
    const iniPath = join(avdHome, name + '.ini')
    let dirPath = join(avdHome, name + '.avd')
    let iniText = ''
    if (existsSync(iniPath)) {
      try {
        iniText = await readFile(iniPath, 'utf8')
        const parsedIni = parseIni(iniText)
        const configuredPath = parsedIni.values.get('path')
        if (configuredPath) dirPath = configuredPath
      } catch {
        // .ini 不可读时回退到目录探测。
      }
    }
    const configPath = join(dirPath, 'config.ini')
    if (!existsSync(configPath)) return null
    let configText: string
    try {
      configText = await readFile(configPath, 'utf8')
    } catch {
      return null
    }
    const config = parseIni(configText)
    const ini = parseIni(iniText)
    const imageId = imageIdFromSysdir(config.values.get('image.sysdir.1') ?? '')
    const ram = Number(config.values.get('hw.ramSize') ?? '')
    const diskBytes = Number(config.values.get('disk.dataPartition.size') ?? '')
    let createdAt: string | null = null
    let source: AndroidAvdSource = 'android-studio'
    const markerPath = join(dirPath, AVD_MARKER_FILE)
    if (existsSync(markerPath)) {
      source = 'plugin'
      try {
        const marker = JSON.parse(await readFile(markerPath, 'utf8')) as { createdAt?: unknown }
        if (typeof marker.createdAt === 'string') createdAt = marker.createdAt
      } catch {
        // 标记文件损坏时仅按来源处理。
      }
    }
    return {
      name,
      path: dirPath,
      imageId,
      target: ini.values.get('target')?.trim() || targetFromImageId(imageId),
      abi: config.values.get('abi.type')?.trim() || null,
      deviceProfile: config.values.get('hw.device.name')?.trim() || null,
      ramMb: Number.isFinite(ram) && ram > 0 ? ram : null,
      diskGb: Number.isFinite(diskBytes) && diskBytes > 0 ? bytesToGb(diskBytes) : null,
      source,
      running: running.has(name),
      createdAt,
    }
  }

  async function list(): Promise<AndroidAvdsCatalog> {
    const avdHome = resolveAvdHome()
    let info: AndroidToolchainInfo
    try {
      info = await options.probe()
    } catch {
      return {
        sdkReady: false,
        avdHome,
        avds: [],
        hints: ['无法探测 Android 运行环境，请稍后刷新重试。'],
        fetchedAt: now().toISOString(),
      }
    }
    if (!info.sdk.avdmanager || !info.sdk.emulator) {
      return {
        sdkReady: false,
        avdHome,
        avds: [],
        hints: ['尚未安装 Android 运行环境，请先在「运行环境能力」中点击「安装运行环境」。'],
        fetchedAt: now().toISOString(),
      }
    }
    const [names, running] = await Promise.all([
      listNames(Object.assign(info, { emulator: info.sdk.emulator })),
      runningAvdNames(),
    ])
    const avds: AndroidAvd[] = []
    for (const name of names) {
      const item = await readAvd(name, running)
      if (item) avds.push(item)
    }
    avds.sort((a, b) => {
      if (a.source !== b.source) return a.source === 'plugin' ? -1 : 1
      return a.name.localeCompare(b.name)
    })
    const hints: string[] = []
    if (avds.length === 0)
      hints.push(
        '还没有虚拟设备，点击「创建虚拟设备」选择已安装的系统镜像创建；也可以直接在 Android Studio 中创建，刷新后会出现在这里。',
      )
    const broken = names.length - avds.length
    if (broken > 0)
      hints.push('有 ' + broken + ' 个虚拟设备配置无法解析（可能缺少系统镜像），可尝试在 Android Studio 中修复或删除。')
    return { sdkReady: true, avdHome, avds, hints, fetchedAt: now().toISOString() }
  }

  function assertName(raw: unknown, label: string): string {
    if (typeof raw !== 'string') throw new AndroidAvdsError(422, label + '不能为空。')
    const name = raw.trim()
    if (!name) throw new AndroidAvdsError(422, label + '不能为空。')
    if (!ANDROID_AVD_NAME_PATTERN.test(name)) {
      throw new AndroidAvdsError(422, label + '仅支持字母、数字、点、下划线与短横线，长度 1–48，例如 Pixel_7_API_34。')
    }
    return name
  }

  async function devices(): Promise<{ sdkReady: boolean; profiles: AndroidDeviceProfile[] }> {
    const info = await options.probe()
    if (!info.sdk.avdmanager) return { sdkReady: false, profiles: [] }
    const result = await runFile(info.sdk.avdmanager, ['list', 'device', '-c'], {
      timeoutMs: AVD_PROFILE_TIMEOUT_MS,
      env: buildCliEnv(info),
    })
    if (result.code !== 0) {
      throw new AndroidAvdsError(500, '读取机型档案失败：' + tail(result.stderr || result.stdout || '未知错误'))
    }
    const seen = new Set<string>()
    const profiles: AndroidDeviceProfile[] = []
    for (const line of result.stdout.split(/\r?\n/)) {
      const id = line.trim()
      if (!id || seen.has(id)) continue
      if (/^(automotive|tv|wear|desktop|ai_glasses)/i.test(id)) continue
      if (!/pixel|phone|tablet|nexus/i.test(id)) continue
      seen.add(id)
      profiles.push({ id, label: prettifyProfileId(id) })
    }
    profiles.sort((a, b) => a.label.localeCompare(b.label))
    return { sdkReady: true, profiles }
  }

  async function create(input: AndroidAvdCreateInput): Promise<AndroidAvd> {
    const name = assertName(input.name, '虚拟设备名称')
    if (
      typeof input.imageId !== 'string' ||
      !/^system-images;android-\d+;[a-z_]+;(arm64-v8a|x86_64)$/.test(input.imageId)
    ) {
      throw new AndroidAvdsError(422, '请选择要使用的系统镜像。')
    }
    const imageId = input.imageId
    if (typeof input.deviceProfile !== 'string' || !input.deviceProfile.trim()) {
      throw new AndroidAvdsError(422, '请选择机型档案。')
    }
    const deviceProfile = input.deviceProfile.trim()
    const ramMb = Number(input.ramMb)
    if (!ANDROID_AVD_RAM_OPTIONS.includes(ramMb as (typeof ANDROID_AVD_RAM_OPTIONS)[number])) {
      throw new AndroidAvdsError(422, '内存仅支持 2 GB、4 GB、6 GB 或 8 GB。')
    }
    const diskGb = Number(input.diskGb)
    if (!ANDROID_AVD_DISK_OPTIONS_GB.includes(diskGb as (typeof ANDROID_AVD_DISK_OPTIONS_GB)[number])) {
      throw new AndroidAvdsError(422, '存储仅支持 2 GB、4 GB 或 8 GB。')
    }
    const info = await resolveToolchain()
    const avdHome = resolveAvdHome()
    const [names, running, profileList] = await Promise.all([listNames(info), runningAvdNames(), devices()])
    const lower = name.toLowerCase()
    if (names.some((item) => item.toLowerCase() === lower)) {
      throw new AndroidAvdsError(422, '已存在同名虚拟设备「' + name + '」，请更换名称。')
    }
    if (!profileList.profiles.some((item) => item.id === deviceProfile)) {
      throw new AndroidAvdsError(422, '当前 SDK 不支持机型档案「' + deviceProfile + '」，请刷新后重新选择。')
    }
    const imageDir = imagePathOf(info.sdk.root, imageId)
    if (!(await pathExists(imageDir))) {
      throw new AndroidAvdsError(422, '系统镜像尚未安装，请先在「Android 系统镜像」面板下载该镜像。')
    }
    if (running.has(name)) throw new AndroidAvdsError(409, '该虚拟设备正在运行，请先停止后再操作。')
    await mkdir(avdHome, { recursive: true })
    const createResult = await runAvdManagerInteractive(
      info.avdmanager,
      ['create', 'avd', '-n', name, '-k', imageId, '-d', deviceProfile, '--force'],
      { timeoutMs: AVD_CREATE_TIMEOUT_MS, env: buildCliEnv(info), stdinText: 'no\n' },
    )
    if (createResult.code !== 0) {
      await cleanupAvd(name)
      throw new AndroidAvdsError(
        500,
        '创建虚拟设备失败：' +
          tail(createResult.stderr || createResult.stdout || 'avdmanager 退出码 ' + createResult.code),
      )
    }
    const dirPath = join(avdHome, name + '.avd')
    const configPath = join(dirPath, 'config.ini')
    if (!(await pathExists(configPath))) {
      await cleanupAvd(name)
      throw new AndroidAvdsError(500, '创建虚拟设备失败：未生成 config.ini，请检查 Android 运行环境是否完整。')
    }
    try {
      const text = await readFile(configPath, 'utf8')
      const config = parseIni(text)
      upsertIniValue(config, 'hw.ramSize', String(ramMb))
      upsertIniValue(config, 'disk.dataPartition.size', String(diskGb * 1024 * 1024 * 1024))
      upsertIniValue(config, 'AvdId', name)
      await writeFile(configPath, serializeIni(config), 'utf8')
      const marker = { createdBy: 'dsh-testpilot', version: 1, createdAt: now().toISOString(), imageId, deviceProfile }
      await writeFile(join(dirPath, AVD_MARKER_FILE), JSON.stringify(marker, null, 2) + '\n', 'utf8')
    } catch (error) {
      await cleanupAvd(name)
      throw new AndroidAvdsError(500, '写入虚拟设备配置失败：' + toErrorMessage(error))
    }
    const created = await readAvd(name, await runningAvdNames())
    if (!created) {
      await cleanupAvd(name)
      throw new AndroidAvdsError(500, '虚拟设备创建后无法读取，请刷新列表重试。')
    }
    return created
  }

  async function cleanupAvd(name: string): Promise<void> {
    const avdHome = resolveAvdHome()
    await rm(join(avdHome, name + '.avd'), { recursive: true, force: true })
    await rm(join(avdHome, name + '.ini'), { force: true })
  }

  async function findAvd(name: string): Promise<AndroidAvd> {
    const catalog = await list()
    if (!catalog.sdkReady) throw new AndroidAvdsError(409, catalog.hints[0] ?? '尚未安装 Android 运行环境。')
    const found = catalog.avds.find((item) => item.name === name)
    if (!found) throw new AndroidAvdsError(404, '虚拟设备「' + name + '」不存在。')
    return found
  }

  async function rename(name: string, input: AndroidAvdRenameInput): Promise<AndroidAvd> {
    if (typeof name !== 'string' || !ANDROID_AVD_NAME_PATTERN.test(name))
      throw new AndroidAvdsError(422, '虚拟设备名称非法。')
    const newName = assertName(input.name, '新名称')
    if (newName === name) return findAvd(name)
    const info = await resolveToolchain()
    const current = await findAvd(name)
    if (current.running) throw new AndroidAvdsError(409, '该虚拟设备正在运行，请先停止后再改名。')
    const avdHome = resolveAvdHome()
    const names = await listNames(info)
    if (names.some((item) => item.toLowerCase() === newName.toLowerCase())) {
      throw new AndroidAvdsError(422, '已存在同名虚拟设备「' + newName + '」，请更换名称。')
    }
    if ((await pathExists(join(avdHome, newName + '.avd'))) || (await pathExists(join(avdHome, newName + '.ini')))) {
      throw new AndroidAvdsError(422, 'AVD 目录中已存在同名文件「' + newName + '」，请更换名称。')
    }
    const oldIni = join(avdHome, name + '.ini')
    const newIni = join(avdHome, newName + '.ini')
    const oldDir = current.path
    const dirRenamed = basename(oldDir) === name + '.avd'
    const newDir = dirRenamed ? join(avdHome, newName + '.avd') : oldDir
    let iniRenamed = false
    let dirMoved = false
    try {
      if (await pathExists(oldIni)) {
        await renamePath(oldIni, newIni)
        iniRenamed = true
      }
      if (dirRenamed && (await pathExists(oldDir))) {
        await renamePath(oldDir, newDir)
        dirMoved = true
      }
      const configPath = join(newDir, 'config.ini')
      if (!(await pathExists(configPath))) throw new Error('未找到 config.ini')
      const text = await readFile(configPath, 'utf8')
      const config = parseIni(text)
      upsertIniValue(config, 'AvdId', newName)
      await writeFile(configPath, serializeIni(config), 'utf8')
      if (await pathExists(newIni)) {
        const iniText = await readFile(newIni, 'utf8')
        const ini = parseIni(iniText)
        upsertIniValue(ini, 'path', newDir)
        upsertIniValue(ini, 'path.rel', join('avd', newName + '.avd'))
        await writeFile(newIni, serializeIni(ini), 'utf8')
      }
    } catch (error) {
      try {
        if (dirMoved) await renamePath(newDir, oldDir)
        if (iniRenamed) await renamePath(newIni, oldIni)
      } catch {
        // 回滚失败时保留现场，交给用户手动处理。
      }
      throw new AndroidAvdsError(500, '改名失败：' + toErrorMessage(error) + '（已尝试回滚，请刷新列表确认）')
    }
    const updated = await readAvd(newName, await runningAvdNames())
    if (!updated) throw new AndroidAvdsError(500, '改名后无法读取虚拟设备，请刷新列表确认。')
    return updated
  }

  async function remove(name: string): Promise<{ removed: boolean; name: string; path: string }> {
    if (typeof name !== 'string' || !ANDROID_AVD_NAME_PATTERN.test(name))
      throw new AndroidAvdsError(422, '虚拟设备名称非法。')
    const info = await resolveToolchain()
    const current = await findAvd(name)
    if (current.running) throw new AndroidAvdsError(409, '该虚拟设备正在运行，请先停止后再删除。')
    const result = await runFile(info.avdmanager, ['delete', 'avd', '-n', name], {
      timeoutMs: AVD_DELETE_TIMEOUT_MS,
      env: buildCliEnv(info),
    })
    const avdHome = resolveAvdHome()
    let removed = true
    if ((await pathExists(current.path)) || (await pathExists(join(avdHome, name + '.ini')))) {
      try {
        await cleanupAvd(name)
      } catch (error) {
        throw new AndroidAvdsError(
          500,
          '删除虚拟设备失败：' + toErrorMessage(error) + '；请稍后重试或手动清理 ' + current.path,
        )
      }
    }
    if (result.code !== 0) removed = true // 命令行失败但目录已清理，仍视为已删除。
    const names = await listNames(info)
    if (names.includes(name)) throw new AndroidAvdsError(500, '删除后虚拟设备仍存在，请检查 AVD 目录权限后重试。')
    return { removed, name, path: current.path }
  }

  return { list, create, rename, remove, devices }
}
