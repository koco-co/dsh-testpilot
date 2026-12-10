/**
 * Android 工具链探测与 SDK 一键引导安装（#108）。
 *
 * 设计约束（详见 ADR-0062 与 docs/reference/android-toolchain.md）：
 * - 只使用 Google 官方仓库（dl.google.com）的 commandlinetools 与 sdkmanager，不内置 JDK；
 * - 不引入原生模块，下载 / 解压 / 安装全部走 Node 内建能力与本机自带 unzip / ditto；
 * - 安装过程以任务（job）建模，前端轮询进度，可取消；取消或失败时清理半成品 cmdline-tools/latest；
 * - 命令参数固定，绝不拼接用户输入；SDK 路径与 JDK 路径只允许来自探测白名单或显式绝对路径；
 * - 许可必须由用户在 UI 明确勾选后，宿主才向 sdkmanager --licenses 写入 y。
 */
import { execFile, spawn, type ChildProcess } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { createWriteStream } from 'node:fs'
import { chmod, mkdir, readdir, realpath, rename, rm, stat, statfs } from 'node:fs/promises'
import { homedir } from 'node:os'
import { delimiter, dirname, isAbsolute, join, resolve as resolvePath } from 'node:path'
import { pathExists, freeDiskBytes } from './fs.js'

export const ANDROID_TOOLCHAIN_SETTINGS_KEY = 'android-toolchain'

/** 插件自管 SDK 根目录（不污染用户已有的 Android Studio SDK）。 */
export const ANDROID_MANAGED_SDK_ROOT = join(homedir(), '.cache', 'dsh-testpilot', 'android-sdk')
const ANDROID_DOWNLOAD_DIR = join(homedir(), '.cache', 'dsh-testpilot', 'downloads')
const COMMAND_LINE_TOOLS_BASE = 'https://dl.google.com/android/repository/'
const COMMAND_LINE_TOOLS_REPOSITORY = 'https://dl.google.com/android/repository/repository2-3.xml'
/** 仓库清单解析失败时的兜底文件名（2026-12 可用，会随 repository2-3.xml 更新）。 */
const FALLBACK_COMMAND_LINE_TOOLS = 'commandlinetools-mac-13114758_latest.zip'
const MAX_JOB_LOGS = 400
const MIN_JAVA_MAJOR = 17
const MIN_FREE_DISK_BYTES = 2 * 1024 * 1024 * 1024

export interface AndroidToolchainState {
  androidSdkRoot?: string | null
  javaPath?: string | null
  licensesAcceptedAt?: string | null
  updatedAt?: string | null
}

export interface AndroidJavaInfo {
  available: boolean
  version: string | null
  major: number | null
  path: string | null
  home: string | null
  compatible: boolean
  source: string
}

export interface AndroidSdkInfo {
  root: string
  exists: boolean
  managed: boolean
  source: string
  cmdlineTools: string | null
  sdkmanager: string | null
  avdmanager: string | null
  adb: string | null
  emulator: string | null
  platformTools: boolean
}

export interface AndroidScrcpyInfo {
  available: boolean
  path: string | null
}

export interface AndroidToolchainInfo {
  platform: string
  arch: string
  java: AndroidJavaInfo
  javaCandidates: AndroidJavaInfo[]
  sdk: AndroidSdkInfo
  scrcpy: AndroidScrcpyInfo
  disk: { freeBytes: number | null; path: string }
  licensesAcceptedAt: string | null
  hints: string[]
  updatedAt: string
}

export type AndroidJobStatus = 'pending' | 'running' | 'succeeded' | 'failed' | 'canceled'
export type AndroidJobStageStatus = 'pending' | 'active' | 'done' | 'failed'

export interface AndroidJobStageState {
  key: string
  label: string
  status: AndroidJobStageStatus
}

export interface AndroidJob {
  id: string
  kind: 'sdk-bootstrap'
  status: AndroidJobStatus
  stage: string
  percent: number
  message: string
  logs: string[]
  stages: AndroidJobStageState[]
  error: string | null
  createdAt: string
  updatedAt: string
  startedAt: string | null
  finishedAt: string | null
  result: { sdkRoot: string; javaHome: string; javaVersion: string } | null
}

export interface AndroidBootstrapInput {
  acceptLicense: boolean
  javaPath?: string
  sdkRoot?: string
}

export interface AndroidToolchainPreferencesInput {
  javaPath?: string | null
  androidSdkRoot?: string | null
}

export interface AndroidToolchainServiceOptions {
  readState: () => Promise<AndroidToolchainState>
  saveState: (patch: Partial<AndroidToolchainState>) => Promise<void>
  fetchImpl?: (input: string, init?: RequestInit) => Promise<Response>
  downloadDir?: string
  now?: () => Date
}

export interface AndroidToolchainService {
  probe(): Promise<AndroidToolchainInfo>
  savePreferences(input: AndroidToolchainPreferencesInput): Promise<AndroidToolchainInfo>
  bootstrap(input: AndroidBootstrapInput): Promise<AndroidJob>
  getJob(jobId: string): AndroidJob | null
  cancelJob(jobId: string): AndroidJob | null
}

/** 带 HTTP 状态码的领域错误，路由层转成对应 4xx / 5xx。 */
export class AndroidToolchainError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message)
  }
}

export const ANDROID_BOOTSTRAP_STAGES: Array<{ key: string; label: string }> = [
  { key: 'prepare', label: '检查本机 Java 与 SDK 目录' },
  { key: 'download', label: '下载 Android 命令行工具' },
  { key: 'unpack', label: '解压并校验 cmdline-tools' },
  { key: 'licenses', label: '接受 Android SDK 许可' },
  { key: 'install', label: '安装 platform-tools 与 emulator' },
  { key: 'verify', label: '校验并保存运行环境配置' },
]

interface JobInternal {
  job: AndroidJob
  abort: AbortController | null
  child: ChildProcess | null
  cancelRequested: boolean
  cmdlineInstalledByUs: boolean
  tempDir: string | null
  zipPath: string | null
  sdkRoot: string
}

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

async function fileExists(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isFile()
  } catch {
    return false
  }
}

async function dirExists(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isDirectory()
  } catch {
    return false
  }
}

function runCommand(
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
        { timeout: options.timeoutMs ?? 8_000, env: options.env ?? process.env, maxBuffer: 8 * 1024 * 1024 },
        (error, stdout, stderr) => {
          const rawCode = (error as { code?: unknown } | null)?.code
          const code = typeof rawCode === 'number' ? rawCode : error ? 1 : 0
          done({ code, stdout: String(stdout ?? ''), stderr: String(stderr ?? '') })
        },
      )
    } catch (error) {
      done({ code: 1, stdout: '', stderr: error instanceof Error ? error.message : String(error) })
    }
  })
}

async function findExecutableInPath(name: string): Promise<string | null> {
  const entries = (process.env.PATH ?? '').split(delimiter).filter((item) => item.length > 0)
  for (const dir of entries) {
    const candidate = join(dir, name)
    if (await fileExists(candidate)) return candidate
  }
  return null
}

function parseJavaMajor(raw: string): number | null {
  const parts = raw.split(/[._+\-]/)
  const first = Number(parts[0])
  if (!Number.isFinite(first) || first <= 0) return null
  if (first === 1) {
    const second = Number(parts[1] ?? 0)
    return Number.isFinite(second) && second > 0 ? second : null
  }
  return first
}

function unavailableJava(source: string): AndroidJavaInfo {
  return { available: false, version: null, major: null, path: null, home: null, compatible: false, source }
}

interface JavaSeed {
  path: string
  source: string
}

/** 候选 JDK：JAVA_HOME、插件设置、Homebrew keg-only、系统 JVM 目录、PATH。 */
async function collectJavaSeeds(configuredPath: string | null): Promise<JavaSeed[]> {
  const seeds: JavaSeed[] = []
  const push = (path: string | null, source: string): void => {
    if (!path || !path.trim()) return
    if (seeds.some((item) => item.path === path)) return
    seeds.push({ path, source })
  }
  if (process.env.JAVA_HOME) push(join(process.env.JAVA_HOME, 'bin', 'java'), 'JAVA_HOME')
  if (configuredPath && isAbsolute(configuredPath)) push(configuredPath, '插件设置')
  for (const base of ['/opt/homebrew/opt', '/usr/local/opt']) {
    try {
      const entries = await readdir(base)
      for (const name of entries.filter((item) => /^openjdk(@\d+)?$/.test(item))) {
        push(join(base, name, 'bin', 'java'), 'Homebrew')
      }
    } catch {
      // 该 Homebrew 前缀不存在时忽略。
    }
  }
  try {
    const jvms = await readdir('/Library/Java/JavaVirtualMachines')
    for (const name of jvms) {
      push(join('/Library/Java/JavaVirtualMachines', name, 'Contents', 'Home', 'bin', 'java'), '系统 JVM')
    }
  } catch {
    // 未安装 Apple 系 JVM 时忽略。
  }
  push(await findExecutableInPath('java'), 'PATH')
  return seeds
}

async function inspectJava(seed: JavaSeed): Promise<AndroidJavaInfo> {
  const home = dirname(dirname(seed.path))
  if (!(await fileExists(seed.path))) {
    return { ...unavailableJava(seed.source), path: seed.path, home }
  }
  const result = await runCommand(seed.path, ['-version'], { timeoutMs: 5_000 })
  const text = (result.stderr || result.stdout).trim()
  const match = /version "([^"]+)"/.exec(text) ?? /version '([^']+)'/.exec(text)
  const rawVersion = match?.[1] ?? null
  const major = rawVersion ? parseJavaMajor(rawVersion) : null
  return {
    available: true,
    version: rawVersion,
    major,
    path: seed.path,
    home,
    compatible: major !== null && major >= MIN_JAVA_MAJOR,
    source: seed.source,
  }
}

async function detectJava(configuredPath: string | null): Promise<{ primary: AndroidJavaInfo; candidates: AndroidJavaInfo[] }> {
  const seeds = await collectJavaSeeds(configuredPath)
  const inspected = await Promise.all(seeds.map((seed) => inspectJava(seed)))
  const candidates = inspected
    .filter((item) => item.available)
    .sort((left, right) => {
      if (left.compatible !== right.compatible) return left.compatible ? -1 : 1
      return (right.major ?? 0) - (left.major ?? 0)
    })
  const configured = configuredPath ? candidates.find((item) => item.path === configuredPath) : undefined
  const primary: AndroidJavaInfo =
    (configured && configured.compatible ? configured : undefined) ??
    candidates[0] ??
    (configured ?? {
      ...unavailableJava('未检测到'),
      path: configuredPath,
    })
  return { primary, candidates }
}

/** 解析 cmdline-tools 目录：优先 latest，其次按版本号倒序。 */
async function findCmdlineTools(root: string): Promise<{
  cmdlineTools: string | null
  sdkmanager: string | null
  avdmanager: string | null
}> {
  const base = join(root, 'cmdline-tools')
  if (!(await dirExists(base))) return { cmdlineTools: null, sdkmanager: null, avdmanager: null }
  let entries: string[] = []
  try {
    entries = (await readdir(base, { withFileTypes: true }))
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
  } catch {
    return { cmdlineTools: null, sdkmanager: null, avdmanager: null }
  }
  entries.sort((left, right) => {
    if (left === right) return 0
    if (left === 'latest') return -1
    if (right === 'latest') return 1
    return right.localeCompare(left, undefined, { numeric: true })
  })
  for (const name of entries) {
    const dir = join(base, name)
    const sdkmanager = join(dir, 'bin', 'sdkmanager')
    if (await fileExists(sdkmanager)) {
      const avdmanager = join(dir, 'bin', 'avdmanager')
      return { cmdlineTools: dir, sdkmanager, avdmanager: (await fileExists(avdmanager)) ? avdmanager : null }
    }
  }
  return { cmdlineTools: null, sdkmanager: null, avdmanager: null }
}

async function inspectSdk(root: string, source: string, managed: boolean): Promise<AndroidSdkInfo> {
  const exists = await dirExists(root)
  const tools = await findCmdlineTools(root)
  const adb = join(root, 'platform-tools', 'adb')
  const emulator = join(root, 'emulator', 'emulator')
  const adbPath = (await fileExists(adb)) ? adb : null
  const emulatorPath = (await fileExists(emulator)) ? emulator : null
  return {
    root,
    exists,
    managed,
    source,
    cmdlineTools: tools.cmdlineTools,
    sdkmanager: tools.sdkmanager,
    avdmanager: tools.avdmanager,
    adb: adbPath,
    emulator: emulatorPath,
    platformTools: Boolean(adbPath),
  }
}

function sdkRootCandidates(configuredRoot: string | null): Array<{ root: string; source: string; managed: boolean }> {
  const list: Array<{ root: string; source: string; managed: boolean }> = []
  const push = (root: string | undefined | null, source: string, managed = false): void => {
    if (!root || !root.trim()) return
    const absolute = resolvePath(root)
    if (list.some((item) => item.root === absolute)) return
    list.push({ root: absolute, source, managed })
  }
  push(process.env.TP_ANDROID_SDK_ROOT, 'TP_ANDROID_SDK_ROOT')
  push(process.env.ANDROID_HOME, 'ANDROID_HOME')
  push(process.env.ANDROID_SDK_ROOT, 'ANDROID_SDK_ROOT')
  if (configuredRoot && isAbsolute(configuredRoot)) push(configuredRoot, '插件设置', resolvePath(configuredRoot) === ANDROID_MANAGED_SDK_ROOT)
  push(join(homedir(), 'Library', 'Android', 'sdk'), 'Android Studio')
  push(ANDROID_MANAGED_SDK_ROOT, '插件自管', true)
  return list
}

async function detectSdk(configuredRoot: string | null): Promise<{ chosen: AndroidSdkInfo; candidates: AndroidSdkInfo[] }> {
  const candidates = await Promise.all(
    sdkRootCandidates(configuredRoot).map((item) => inspectSdk(item.root, item.source, item.managed)),
  )
  const withTools = candidates.find((item) => item.sdkmanager)
  const existing = candidates.find((item) => item.exists)
  const managed = candidates.find((item) => item.managed)
  const chosen = withTools ?? existing ?? managed ?? candidates[candidates.length - 1]
  return { chosen, candidates }
}

async function detectScrcpy(): Promise<AndroidScrcpyInfo> {
  for (const candidate of ['/opt/homebrew/bin/scrcpy', '/usr/local/bin/scrcpy']) {
    if (await fileExists(candidate)) return { available: true, path: candidate }
  }
  const fromPath = await findExecutableInPath('scrcpy')
  return { available: Boolean(fromPath), path: fromPath }
}

async function resolveCommandLineTools(
  fetchImpl: (input: string, init?: RequestInit) => Promise<Response>,
): Promise<{ fileName: string; url: string }> {
  try {
    const response = await fetchImpl(COMMAND_LINE_TOOLS_REPOSITORY, { signal: AbortSignal.timeout(20_000) })
    if (response.ok) {
      const xml = await response.text()
      const names = Array.from(xml.matchAll(/commandlinetools-mac-(\d+)_latest\.zip/g)).map((match) => match[0])
      if (names.length > 0) {
        names.sort((left, right) => Number(/(\d+)_/.exec(right)?.[1] ?? 0) - Number(/(\d+)_/.exec(left)?.[1] ?? 0))
        return { fileName: names[0], url: COMMAND_LINE_TOOLS_BASE + names[0] }
      }
    }
  } catch {
    // 清单不可用时回退到已知可用的固定文件名。
  }
  return { fileName: FALLBACK_COMMAND_LINE_TOOLS, url: COMMAND_LINE_TOOLS_BASE + FALLBACK_COMMAND_LINE_TOOLS }
}

async function downloadFile(
  fetchImpl: (input: string, init?: RequestInit) => Promise<Response>,
  url: string,
  destination: string,
  onProgress: (receivedBytes: number, totalBytes: number) => void,
  signal: AbortSignal,
): Promise<void> {
  const response = await fetchImpl(url, { signal })
  if (!response.ok || !response.body) {
    throw new AndroidToolchainError(502, '下载命令行工具失败：HTTP ' + response.status)
  }
  const total = Number(response.headers.get('content-length') ?? 0)
  await mkdir(dirname(destination), { recursive: true })
  const file = createWriteStream(destination)
  const reader = response.body.getReader()
  let received = 0
  try {
    for (;;) {
      const chunk = await reader.read()
      if (chunk.done) break
      if (!chunk.value) continue
      received += chunk.value.byteLength
      if (!file.write(Buffer.from(chunk.value))) await once(file, 'drain')
      onProgress(received, total)
    }
  } finally {
    await new Promise<void>((resolve, reject) => {
      file.end((error?: Error | null) => (error ? reject(error) : resolve()))
    })
    reader.releaseLock()
  }
}

async function extractZip(zipPath: string, destination: string): Promise<void> {
  await mkdir(destination, { recursive: true })
  const unzip = (await fileExists('/usr/bin/unzip')) ? '/usr/bin/unzip' : await findExecutableInPath('unzip')
  if (unzip) {
    const result = await runCommand(unzip, ['-q', '-o', zipPath, '-d', destination], { timeoutMs: 180_000 })
    if (result.code === 0) return
  }
  const ditto = '/usr/bin/ditto'
  if (await fileExists(ditto)) {
    const result = await runCommand(ditto, ['-x', '-k', zipPath, destination], { timeoutMs: 180_000 })
    if (result.code === 0) return
    throw new AndroidToolchainError(500, '解压命令行工具失败：' + (result.stderr.trim().slice(0, 200) || '未知错误'))
  }
  throw new AndroidToolchainError(500, '未找到可用的解压工具（需要 unzip 或 ditto）')
}

/** 在解压目录里定位含 bin/sdkmanager 的 cmdline-tools 目录。 */
async function locateExtractedCmdlineTools(base: string): Promise<string | null> {
  const direct = join(base, 'cmdline-tools', 'bin', 'sdkmanager')
  if (await fileExists(direct)) return join(base, 'cmdline-tools')
  let entries: string[] = []
  try {
    entries = (await readdir(base, { withFileTypes: true }))
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
  } catch {
    return null
  }
  for (const name of entries) {
    const candidate = join(base, name, 'bin', 'sdkmanager')
    if (await fileExists(candidate)) return join(base, name)
    const nested = join(base, name, 'cmdline-tools', 'bin', 'sdkmanager')
    if (await fileExists(nested)) return join(base, name, 'cmdline-tools')
  }
  return null
}

export function createAndroidToolchainService(options: AndroidToolchainServiceOptions): AndroidToolchainService {
  const now = options.now ?? (() => new Date())
  const fetchImpl = options.fetchImpl ?? ((input: string, init?: RequestInit) => fetch(input, init))
  const downloadDir = options.downloadDir ?? ANDROID_DOWNLOAD_DIR
  const jobs = new Map<string, JobInternal>()

  function appendLog(internal: JobInternal, line: string): void {
    const ansiPattern = new RegExp(String.fromCharCode(27) + '\\[[0-9;]*[A-Za-z]', 'g')
    const text = line.replace(ansiPattern, '').trim()
    if (!text) return
    const stamp = new Date().toISOString().slice(11, 19)
    internal.job.logs.push('[' + stamp + '] ' + text.slice(0, 500))
    if (internal.job.logs.length > MAX_JOB_LOGS) internal.job.logs.splice(0, internal.job.logs.length - MAX_JOB_LOGS)
    internal.job.updatedAt = now().toISOString()
  }

  function markStage(internal: JobInternal, key: string): void {
    const index = internal.job.stages.findIndex((stage) => stage.key === key)
    if (index < 0) return
    for (let i = 0; i < internal.job.stages.length; i += 1) {
      const stage = internal.job.stages[i]
      if (i < index) stage.status = stage.status === 'failed' ? 'failed' : 'done'
      else if (i === index) stage.status = 'active'
      else if (stage.status !== 'failed') stage.status = 'pending'
    }
    internal.job.stage = internal.job.stages[index].label
    internal.job.message = internal.job.stages[index].label
    internal.job.updatedAt = now().toISOString()
  }

  function failActiveStage(internal: JobInternal): void {
    const active = internal.job.stages.find((stage) => stage.status === 'active')
    if (active) active.status = 'failed'
  }

  async function cleanupArtifacts(internal: JobInternal, removeCmdlineTools: boolean): Promise<void> {
    if (removeCmdlineTools && internal.cmdlineInstalledByUs) {
      internal.cmdlineInstalledByUs = false
      await rm(join(internal.sdkRoot, 'cmdline-tools', 'latest'), { recursive: true, force: true }).catch(() => undefined)
    }
    if (internal.tempDir) {
      await rm(internal.tempDir, { recursive: true, force: true }).catch(() => undefined)
      internal.tempDir = null
    }
    if (internal.zipPath) {
      await rm(internal.zipPath, { force: true }).catch(() => undefined)
      internal.zipPath = null
    }
  }

  async function runSdkmanager(
    internal: JobInternal,
    sdkmanager: string,
    args: string[],
    java: AndroidJavaInfo,
    onLine: (line: string) => void,
  ): Promise<number> {
    return new Promise((resolve, reject) => {
      const env: NodeJS.ProcessEnv = { ...process.env }
      if (java.home) {
        env.JAVA_HOME = java.home
        env.PATH = join(java.home, 'bin') + delimiter + (process.env.PATH ?? '')
      }
      let child: ChildProcess
      try {
        child = spawn(sdkmanager, ['--sdk_root=' + internal.sdkRoot, ...args], {
          env,
          stdio: ['pipe', 'pipe', 'pipe'],
        })
      } catch (error) {
        reject(error instanceof Error ? error : new Error(String(error)))
        return
      }
      internal.child = child
      child.stdout?.on('data', (chunk: Buffer) => onLine(chunk.toString('utf8')))
      child.stderr?.on('data', (chunk: Buffer) => onLine(chunk.toString('utf8')))
      // 许可交互统一应答 y；sdkmanager 在 stdin 关闭后不会无限等待。
      try {
        child.stdin?.write('y\n'.repeat(40))
        child.stdin?.end()
      } catch {
        // stdin 已关闭时忽略。
      }
      const timer = setTimeout(() => child.kill('SIGTERM'), 30 * 60 * 1000)
      child.on('error', (error) => {
        clearTimeout(timer)
        internal.child = null
        reject(error)
      })
      child.on('close', (code) => {
        clearTimeout(timer)
        internal.child = null
        resolve(code ?? 1)
      })
    })
  }

  async function runBootstrap(internal: JobInternal, java: AndroidJavaInfo): Promise<void> {
    const job = internal.job
    try {
      markStage(internal, 'prepare')
      appendLog(internal, '使用 JDK：' + (java.version ?? '未知') + '（' + (java.path ?? '') + '）')
      appendLog(internal, 'SDK 根目录：' + internal.sdkRoot)
      const existing = await inspectSdk(internal.sdkRoot, '插件自管', true)
      let sdkmanager = existing.sdkmanager
      job.percent = 3
      job.updatedAt = now().toISOString()

      if (!sdkmanager) {
        markStage(internal, 'download')
        const pkg = await resolveCommandLineTools(fetchImpl)
        appendLog(internal, '下载 ' + pkg.fileName)
        await mkdir(downloadDir, { recursive: true })
        const zipPath = join(downloadDir, pkg.fileName)
        internal.zipPath = zipPath
        await rm(zipPath, { force: true }).catch(() => undefined)
        const abort = new AbortController()
        internal.abort = abort
        await downloadFile(
          fetchImpl,
          pkg.url,
          zipPath,
          (received, total) => {
            if (total > 0) {
              job.percent = 3 + Math.round((received / total) * 42)
              job.message = '已下载 ' + (received / 1024 / 1024).toFixed(1) + ' MB / ' + (total / 1024 / 1024).toFixed(1) + ' MB'
            } else {
              job.message = '已下载 ' + (received / 1024 / 1024).toFixed(1) + ' MB'
            }
            job.updatedAt = now().toISOString()
          },
          abort.signal,
        )
        if (internal.cancelRequested) throw new AndroidToolchainError(499, '已取消')
        appendLog(internal, '下载完成，开始解压')
        markStage(internal, 'unpack')
        const tempDir = join(downloadDir, 'extract-' + randomUUID())
        internal.tempDir = tempDir
        await extractZip(zipPath, tempDir)
        const extracted = await locateExtractedCmdlineTools(tempDir)
        if (!extracted) throw new AndroidToolchainError(500, '解压后的命令行工具目录结构不正确（未找到 bin/sdkmanager）')
        const target = join(internal.sdkRoot, 'cmdline-tools', 'latest')
        await mkdir(dirname(target), { recursive: true })
        await rm(target, { recursive: true, force: true }).catch(() => undefined)
        await rename(extracted, target)
        internal.cmdlineInstalledByUs = true
        const installed = await inspectSdk(internal.sdkRoot, '插件自管', true)
        sdkmanager = installed.sdkmanager
        if (!sdkmanager) throw new AndroidToolchainError(500, 'cmdline-tools 安装后未找到 sdkmanager 可执行文件')
        await chmod(sdkmanager, 0o755).catch(() => undefined)
        if (installed.avdmanager) await chmod(installed.avdmanager, 0o755).catch(() => undefined)
        job.percent = 48
        appendLog(internal, 'cmdline-tools 已就位')
      } else {
        appendLog(internal, '检测到已有 cmdline-tools，跳过下载')
        internal.job.stages[1].status = 'done'
        internal.job.stages[2].status = 'done'
        job.percent = 50
      }

      markStage(internal, 'licenses')
      appendLog(internal, '接受 Android SDK 许可（用户已在界面确认）')
      const licenseCode = await runSdkmanager(internal, sdkmanager, ['--licenses'], java, (line) => appendLog(internal, line))
      if (internal.cancelRequested) throw new AndroidToolchainError(499, '已取消')
      if (licenseCode !== 0) appendLog(internal, '许可确认返回码 ' + licenseCode + '，继续尝试安装组件')
      job.percent = 55

      markStage(internal, 'install')
      appendLog(internal, '安装 platform-tools 与 emulator（下载体积较大，请耐心等待）')
      const installCode = await runSdkmanager(internal, sdkmanager, ['platform-tools', 'emulator'], java, (line) => {
        appendLog(internal, line)
        const match = /(\d{1,3})%/.exec(line)
        if (match) {
          const value = Math.min(100, Number(match[1]))
          job.percent = 55 + Math.round((value / 100) * 40)
          job.message = '正在安装组件：' + value + '%'
          job.updatedAt = now().toISOString()
        }
      })
      if (internal.cancelRequested) throw new AndroidToolchainError(499, '已取消')
      if (installCode !== 0) {
        throw new AndroidToolchainError(500, 'sdkmanager 安装 platform-tools / emulator 失败，请查看任务日志')
      }

      markStage(internal, 'verify')
      const finalSdk = await inspectSdk(internal.sdkRoot, '插件自管', true)
      if (!finalSdk.sdkmanager) throw new AndroidToolchainError(500, '安装完成后未找到 sdkmanager')
      if (!finalSdk.platformTools) throw new AndroidToolchainError(500, '安装完成后未找到 platform-tools/adb')
      if (!finalSdk.emulator) throw new AndroidToolchainError(500, '安装完成后未找到 emulator')
      appendLog(internal, '运行环境校验通过')
      await options.saveState({
        androidSdkRoot: internal.sdkRoot,
        javaPath: java.path,
        licensesAcceptedAt: job.startedAt ?? now().toISOString(),
        updatedAt: now().toISOString(),
      })
      await cleanupArtifacts(internal, false)
      job.percent = 100
      job.status = 'succeeded'
      job.message = 'Android 运行环境已就绪'
      job.result = { sdkRoot: internal.sdkRoot, javaHome: java.home ?? '', javaVersion: java.version ?? '' }
      for (const stage of job.stages) stage.status = 'done'
      job.finishedAt = now().toISOString()
      job.updatedAt = now().toISOString()
      appendLog(internal, '安装完成')
    } catch (error) {
      await cleanupArtifacts(internal, true)
      const message = error instanceof Error ? error.message : String(error)
      if (internal.cancelRequested || (error instanceof AndroidToolchainError && error.status === 499)) {
        job.status = 'canceled'
        job.message = '安装已取消'
        job.percent = Math.min(job.percent, 99)
        failActiveStage(internal)
        for (const stage of job.stages) if (stage.status === 'active') stage.status = 'pending'
        appendLog(internal, '任务已取消，已清理半成品')
      } else {
        job.status = 'failed'
        job.error = message
        job.message = message
        failActiveStage(internal)
        appendLog(internal, '安装失败：' + message)
      }
      job.finishedAt = now().toISOString()
      job.updatedAt = now().toISOString()
    } finally {
      internal.abort = null
      internal.child = null
    }
  }

  async function probe(): Promise<AndroidToolchainInfo> {
    const state = await options.readState()
    const configuredJava = typeof state.javaPath === 'string' && state.javaPath ? state.javaPath : null
    const configuredRoot = typeof state.androidSdkRoot === 'string' && state.androidSdkRoot ? state.androidSdkRoot : null
    const java = await detectJava(configuredJava)
    const sdk = await detectSdk(configuredRoot)
    const scrcpy = await detectScrcpy()
    const diskPath = sdk.chosen.root
    const freeBytes = await freeDiskBytes(diskPath)
    const hints: string[] = []
    if (!java.primary.available) {
      hints.push('未检测到 Java：Android 命令行工具需要 JDK 17 及以上，请先安装（推荐 brew install openjdk@21）。')
    } else if (!java.primary.compatible) {
      hints.push(
        '当前 Java 版本为 ' +
          (java.primary.version ?? '未知') +
          '（低于 17），无法运行 Android 命令行工具；请在安装指引中选择已检测到的兼容 JDK，或安装 JDK 17+。',
      )
    }
    if (!sdk.chosen.sdkmanager) hints.push('缺少 Android 命令行工具（cmdline-tools），可点击「安装运行环境」自动下载安装。')
    if (!sdk.chosen.platformTools) hints.push('缺少 platform-tools（adb），安装运行环境后会一并安装。')
    if (!sdk.chosen.emulator) hints.push('缺少模拟器 emulator，安装运行环境后会一并安装。')
    if (!scrcpy.available) hints.push('未检测到 scrcpy：设备投屏能力将不可用，可用 brew install scrcpy 安装。')
    if (freeBytes !== null && freeBytes < MIN_FREE_DISK_BYTES) {
      hints.push('磁盘剩余空间不足 2GB（当前 ' + (freeBytes / 1024 / 1024 / 1024).toFixed(1) + 'GB），安装可能失败。')
    }
    return {
      platform: process.platform,
      arch: process.arch,
      java: java.primary,
      javaCandidates: java.candidates,
      sdk: sdk.chosen,
      scrcpy,
      disk: { freeBytes, path: diskPath },
      licensesAcceptedAt: typeof state.licensesAcceptedAt === 'string' ? state.licensesAcceptedAt : null,
      hints,
      updatedAt: now().toISOString(),
    }
  }

  async function savePreferences(input: AndroidToolchainPreferencesInput): Promise<AndroidToolchainInfo> {
    const patch: Partial<AndroidToolchainState> = {}
    if (input.javaPath !== undefined) {
      if (input.javaPath === null) {
        patch.javaPath = null
      } else {
        if (!isAbsolute(input.javaPath)) throw new AndroidToolchainError(422, 'JDK 路径必须是绝对路径')
        const detected = await detectJava(null)
        const found = detected.candidates.find((candidate) => candidate.path === input.javaPath)
        if (!found) throw new AndroidToolchainError(422, '指定的 JDK 不在检测结果中，请重新检测后再选择')
        if (!found.compatible) {
          throw new AndroidToolchainError(422, '该 JDK 版本为 ' + (found.version ?? '未知') + '，低于 17，无法用于 Android 工具链')
        }
        patch.javaPath = found.path
      }
    }
    if (input.androidSdkRoot !== undefined) {
      if (input.androidSdkRoot === null) {
        patch.androidSdkRoot = null
      } else {
        if (!isAbsolute(input.androidSdkRoot)) throw new AndroidToolchainError(422, 'SDK 根目录必须是绝对路径')
        let real = ''
        try {
          real = await realpath(input.androidSdkRoot)
        } catch {
          throw new AndroidToolchainError(422, 'SDK 根目录不存在，请先创建或选择已有 SDK')
        }
        if (!(await dirExists(real))) throw new AndroidToolchainError(422, 'SDK 根目录不是目录')
        const tools = await findCmdlineTools(real)
        if (!tools.sdkmanager) {
          throw new AndroidToolchainError(422, '该目录不是有效的 Android SDK（缺少 cmdline-tools/*/bin/sdkmanager）')
        }
        patch.androidSdkRoot = real
      }
    }
    if (Object.keys(patch).length > 0) await options.saveState({ ...patch, updatedAt: now().toISOString() })
    return probe()
  }

  async function bootstrap(input: AndroidBootstrapInput): Promise<AndroidJob> {
    if (input.acceptLicense !== true) {
      throw new AndroidToolchainError(422, '需要先确认并接受 Android SDK 许可协议')
    }
    const active = Array.from(jobs.values()).find(
      (item) => item.job.status === 'running' || item.job.status === 'pending',
    )
    if (active) throw new AndroidToolchainError(409, '已有安装任务进行中：' + active.job.id)
    const state = await options.readState()
    const configuredJava = typeof state.javaPath === 'string' && state.javaPath ? state.javaPath : null
    const javaResult = await detectJava(configuredJava)
    let java = javaResult.primary
    if (input.javaPath) {
      if (!isAbsolute(input.javaPath)) throw new AndroidToolchainError(422, 'JDK 路径必须是绝对路径')
      const found = javaResult.candidates.find((candidate) => candidate.path === input.javaPath)
      if (!found) throw new AndroidToolchainError(422, '指定的 JDK 不在检测结果中，请重新检测后再选择')
      if (!found.compatible) {
        throw new AndroidToolchainError(422, '该 JDK 版本为 ' + (found.version ?? '未知') + '，低于 17，无法用于 Android 工具链')
      }
      java = found
    }
    if (!java.available || !java.compatible) {
      const reason = !java.available ? '未检测到 Java' : '当前 Java 版本 ' + (java.version ?? '未知') + ' 低于 17'
      throw new AndroidToolchainError(
        422,
        reason + '：请先安装 JDK 17 及以上（推荐 brew install openjdk@21），或在安装指引中选择兼容的 JDK',
      )
    }
    const sdkResult = await detectSdk(typeof state.androidSdkRoot === 'string' ? state.androidSdkRoot : null)
    let sdk = sdkResult.chosen
    if (input.sdkRoot) {
      if (!isAbsolute(input.sdkRoot)) throw new AndroidToolchainError(422, 'SDK 根目录必须是绝对路径')
      sdk = await inspectSdk(resolvePath(input.sdkRoot), '插件设置', false)
    }
    if (sdk.sdkmanager && sdk.platformTools && sdk.emulator) {
      throw new AndroidToolchainError(422, 'Android 运行环境已就绪（' + sdk.root + '），无需重复安装')
    }
    const freeBytes = await freeDiskBytes(sdk.root)
    if (freeBytes !== null && freeBytes < MIN_FREE_DISK_BYTES) {
      throw new AndroidToolchainError(
        422,
        '磁盘剩余空间不足 2GB（当前 ' + (freeBytes / 1024 / 1024 / 1024).toFixed(1) + 'GB），请清理磁盘后重试',
      )
    }
    const at = now().toISOString()
    const job: AndroidJob = {
      id: 'AJOB-' + Date.now().toString(36).toUpperCase() + '-' + randomUUID().slice(0, 6).toUpperCase(),
      kind: 'sdk-bootstrap',
      status: 'pending',
      stage: ANDROID_BOOTSTRAP_STAGES[0].label,
      percent: 0,
      message: '安装任务已创建',
      logs: [],
      stages: ANDROID_BOOTSTRAP_STAGES.map((stage) => ({ ...stage, status: 'pending' as const })),
      error: null,
      createdAt: at,
      updatedAt: at,
      startedAt: null,
      finishedAt: null,
      result: null,
    }
    const internal: JobInternal = {
      job,
      abort: null,
      child: null,
      cancelRequested: false,
      cmdlineInstalledByUs: false,
      tempDir: null,
      zipPath: null,
      sdkRoot: sdk.root,
    }
    jobs.set(job.id, internal)
    if (jobs.size > 20) {
      const finished = Array.from(jobs.values())
        .filter((item) => item.job.status !== 'running' && item.job.status !== 'pending')
        .sort((left, right) => left.job.createdAt.localeCompare(right.job.createdAt))
      while (jobs.size > 20 && finished.length > 0) {
        const oldest = finished.shift()
        if (oldest) jobs.delete(oldest.job.id)
      }
    }
    job.status = 'running'
    job.startedAt = now().toISOString()
    await options.saveState({ licensesAcceptedAt: job.startedAt, updatedAt: job.startedAt })
    void runBootstrap(internal, java)
    return job
  }

  function getJob(jobId: string): AndroidJob | null {
    return jobs.get(jobId)?.job ?? null
  }

  function cancelJob(jobId: string): AndroidJob | null {
    const internal = jobs.get(jobId)
    if (!internal) return null
    if (internal.job.status === 'running' || internal.job.status === 'pending') {
      internal.cancelRequested = true
      internal.abort?.abort()
      internal.child?.kill('SIGTERM')
      internal.job.message = '正在取消…'
      internal.job.updatedAt = now().toISOString()
    }
    return internal.job
  }

  return { probe, savePreferences, bootstrap, getJob, cancelJob }
}
