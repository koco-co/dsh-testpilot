/**
 * Android 系统镜像目录与下载 / 删除（#109）。
 *
 * 设计约束（详见 docs/reference/android-toolchain.md 与 ADR-0064）：
 * - 只通过 sdkmanager 的稳定渠道（--channel=0）操作 Google 官方镜像，绝不拼接用户输入；
 * - 镜像标识必须匹配白名单正则，且 API、tag、ABI 均需通过校验；
 * - 下载以任务（job）建模，前端轮询进度、可取消；删除前检查 AVD 引用，被引用返回 409；
 * - 安装前校验磁盘余量（至少 8 GB），未安装运行环境时给引导而不是报错；
 * - 目录清单一律以 sdkmanager --list 的真实输出为准，并缓存 30 秒。
 */
import { spawn, type ChildProcess } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { lstat, readdir, readFile, rm } from 'node:fs/promises'
import { homedir } from 'node:os'
import { delimiter, join } from 'node:path'

import type { AndroidToolchainInfo } from './toolchain.js'
import { pathExists, freeDiskBytes } from './fs.js'
import { toErrorMessage } from '../../shared/utils.js'

export const ANDROID_IMAGES_CACHE_TTL_MS = 30_000
export const ANDROID_IMAGE_MIN_FREE_DISK_BYTES = 8 * 1024 * 1024 * 1024
const SYSTEM_IMAGE_LIST_TIMEOUT_MS = 120_000
const SYSTEM_IMAGE_INSTALL_TIMEOUT_MS = 30 * 60 * 1000
const SYSTEM_IMAGE_UNINSTALL_TIMEOUT_MS = 10 * 60 * 1000
const MAX_JOB_LOGS = 400
const MIN_API_LEVEL = 30
const MAX_API_LEVEL = 36
const SYSTEM_IMAGE_ID_PATTERN = /^system-images;android-(\d+);([a-z_]+);(arm64-v8a|x86_64)$/
const SYSTEM_IMAGE_TAGS = new Set(['google_apis', 'google_apis_playstore', 'default'])

export class AndroidImagesError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message)
    this.name = 'AndroidImagesError'
  }
}

export interface AndroidSystemImage {
  id: string
  apiLevel: number
  tag: string
  abi: string
  displayName: string
  installed: boolean
  installPath: string | null
  sizeBytes: number | null
  installedAt: string | null
  usedByAvds: string[]
}

export interface AndroidImagesCatalog {
  sdkRoot: string
  sdkReady: boolean
  platform: string
  arch: string
  abi: string
  disk: { freeBytes: number | null; path: string }
  installed: AndroidSystemImage[]
  available: AndroidSystemImage[]
  hints: string[]
  fetchedAt: string
  cacheTtlMs: number
}

export type AndroidImageJobKind = 'image-install'
export type AndroidImageJobStatus = 'pending' | 'running' | 'succeeded' | 'failed' | 'canceled'

export interface AndroidImageJob {
  id: string
  kind: AndroidImageJobKind
  status: AndroidImageJobStatus
  imageId: string
  stage: string
  percent: number
  message: string
  logs: string[]
  error: string | null
  createdAt: string
  updatedAt: string
  startedAt: string | null
  finishedAt: string | null
}

export interface AndroidImageRemoveResult {
  removed: boolean
  imageId: string
  freedBytes: number | null
  usedFallback: boolean
}

export interface AndroidImagesServiceOptions {
  probe: () => Promise<AndroidToolchainInfo>
  now?: () => Date
  cacheTtlMs?: number
  /** 供测试覆盖 AVD 根目录；默认取 ANDROID_AVD_HOME 或 ~/.android/avd。 */
  avdHome?: string
}

export interface AndroidImagesService {
  listCatalog(force?: boolean): Promise<AndroidImagesCatalog>
  install(imageId: string): Promise<AndroidImageJob>
  remove(imageId: string): Promise<AndroidImageRemoveResult>
  getJob(jobId: string): AndroidImageJob | null
  cancelJob(jobId: string): AndroidImageJob | null
  listAvdReferences(imageId: string): Promise<string[]>
}

interface RawImageRow {
  id: string
  description: string
  installed: boolean
}

interface JobInternal {
  job: AndroidImageJob
  cancelRequested: boolean
  child: ChildProcess | null
}

function hostAbi(platform: string, arch: string): string {
  if ((platform === 'darwin' || platform === 'linux') && (arch === 'arm64' || arch === 'aarch64')) return 'arm64-v8a'
  return 'x86_64'
}

function imageIdToPath(sdkRoot: string, id: string): string {
  return join(sdkRoot, id.replace(/;/g, '/'))
}

function parseImageId(id: string): { apiLevel: number; tag: string; abi: string } | null {
  const match = SYSTEM_IMAGE_ID_PATTERN.exec(id)
  if (!match) return null
  return { apiLevel: Number(match[1]), tag: match[2], abi: match[3] }
}

function displayNameOf(row: RawImageRow, parsed: { apiLevel: number; tag: string; abi: string }): string {
  const tagLabel = parsed.tag === 'google_apis_playstore' ? 'Google Play' : parsed.tag === 'google_apis' ? 'Google APIs' : '默认'
  const description = row.description.trim()
  if (description) return 'Android API ' + parsed.apiLevel + ' · ' + tagLabel + ' · ' + description
  return 'Android API ' + parsed.apiLevel + ' · ' + tagLabel + '（' + parsed.abi + '）'
}

async function directorySize(path: string): Promise<number | null> {
  try {
    let total = 0
    const stack = [path]
    while (stack.length > 0) {
      const current = stack.pop() as string
      const entries = await readdir(current, { withFileTypes: true }).catch(() => [])
      for (const entry of entries) {
        const full = join(current, entry.name)
        if (entry.isDirectory()) {
          stack.push(full)
        } else if (entry.isFile()) {
          const stats = await statFileSize(full)
          total += stats
        }
      }
    }
    return total
  } catch {
    return null
  }
}

async function statTime(path: string): Promise<string | null> {
  try {
    const info = await lstat(path)
    return info.mtime.toISOString()
  } catch {
    return null
  }
}

async function statFileSize(path: string): Promise<number> {
  try {
    const info = await lstat(path)
    return info.size
  } catch {
    return 0
  }
}

export function createAndroidImagesService(options: AndroidImagesServiceOptions): AndroidImagesService {
  const now = options.now ?? (() => new Date())
  const cacheTtlMs = options.cacheTtlMs ?? ANDROID_IMAGES_CACHE_TTL_MS
  // 每次查询时解析：便于宿主在运行期更换 AVD 目录（也方便冒烟测试注入假目录）。
  const resolveAvdHome = (): string => options.avdHome ?? process.env.ANDROID_AVD_HOME ?? join(homedir(), '.android', 'avd')
  const jobs = new Map<string, JobInternal>()
  const installing = new Map<string, string>()
  let cache: { at: number; catalog: AndroidImagesCatalog } | null = null
  let inflight: Promise<AndroidImagesCatalog> | null = null

  function appendLog(internal: JobInternal, line: string): void {
    const ansiPattern = new RegExp(String.fromCharCode(27) + '\\[[0-9;]*[A-Za-z]', 'g')
    const text = line.replace(ansiPattern, '').trim()
    if (!text) return
    const stamp = now().toISOString().slice(11, 19)
    internal.job.logs.push('[' + stamp + '] ' + text.slice(0, 500))
    if (internal.job.logs.length > MAX_JOB_LOGS) internal.job.logs.splice(0, internal.job.logs.length - MAX_JOB_LOGS)
    internal.job.updatedAt = now().toISOString()
  }

  function tailLog(internal: JobInternal, lines = 6): string {
    return internal.job.logs.slice(-lines).join(' ')
  }

  async function listAvdReferences(imageId: string): Promise<string[]> {
    const avdHome = resolveAvdHome()
    const wanted = imageId.replace(/\/+$/, '')
    const names: string[] = []
    let entries: Array<{ name: string; isDirectory(): boolean }>
    try {
      entries = await readdir(avdHome, { withFileTypes: true })
    } catch {
      return names
    }
    for (const entry of entries) {
      if (!entry.isDirectory() || !entry.name.endsWith('.avd')) continue
      const configPath = join(avdHome, entry.name, 'config.ini')
      const content = await readFile(configPath, 'utf8').catch(() => '')
      if (!content) continue
      const match = /^\s*image\.sysdir\.1\s*=\s*(.+)$/m.exec(content)
      if (!match) continue
      const normalized = match[1].trim().replace(/\/+$/, '').replace(/\//g, ';')
      if (normalized === wanted) names.push(entry.name.slice(0, -4))
    }
    return names.sort((a, b) => a.localeCompare(b))
  }

  function runCommand(
    sdkmanager: string,
    sdkRoot: string,
    args: string[],
    javaHome: string | null,
    timeoutMs: number,
    onData: (text: string) => void,
    registerChild: (child: ChildProcess | null) => void,
  ): Promise<number> {
    return new Promise((resolve, reject) => {
      const env: NodeJS.ProcessEnv = { ...process.env }
      if (javaHome) {
        env.JAVA_HOME = javaHome
        env.PATH = join(javaHome, 'bin') + delimiter + (process.env.PATH ?? '')
      }
      let child: ChildProcess
      try {
        child = spawn(sdkmanager, ['--sdk_root=' + sdkRoot, ...args], { env, stdio: ['pipe', 'pipe', 'pipe'] })
      } catch (error) {
        reject(error instanceof Error ? error : new Error(String(error)))
        return
      }
      registerChild(child)
      child.stdout?.on('data', (chunk: Buffer) => onData(chunk.toString('utf8')))
      child.stderr?.on('data', (chunk: Buffer) => onData(chunk.toString('utf8')))
      try {
        // 许可交互统一应答 y；sdkmanager 在 stdin 关闭后不会无限等待。
        child.stdin?.write('y\n'.repeat(40))
        child.stdin?.end()
      } catch {
        // stdin 已关闭时忽略。
      }
      const timer = setTimeout(() => child.kill('SIGTERM'), timeoutMs)
      child.on('error', (error) => {
        clearTimeout(timer)
        registerChild(null)
        reject(error)
      })
      child.on('close', (code) => {
        clearTimeout(timer)
        registerChild(null)
        resolve(code ?? 1)
      })
    })
  }

  function parseRows(lines: string[]): RawImageRow[] {
    const rows: RawImageRow[] = []
    let section: 'installed' | 'available' | null = null
    for (const raw of lines) {
      const line = raw.trimEnd()
      if (/^Installed packages:/i.test(line.trim())) {
        section = 'installed'
        continue
      }
      if (/^Available Packages:/i.test(line.trim())) {
        section = 'available'
        continue
      }
      if (!section || !line.includes('system-images;')) continue
      const cells = line.split('|').map((cell) => cell.trim())
      const id = cells[0]
      if (!id.startsWith('system-images;')) continue
      const row: RawImageRow = { id, description: cells[2] ?? '', installed: section === 'installed' }
      rows.push(row)
    }
    return rows
  }

  async function readSdkImageRows(
    sdkmanager: string,
    sdkRoot: string,
    javaHome: string | null,
  ): Promise<RawImageRow[]> {
    const chunks: string[] = []
    const code = await runCommand(
      sdkmanager,
      sdkRoot,
      ['--list', '--channel=0'],
      javaHome,
      SYSTEM_IMAGE_LIST_TIMEOUT_MS,
      (text) => chunks.push(text),
      () => undefined,
    )
    const lines = chunks.join('').split(/\r?\n/)
    const rows = parseRows(lines)
    if (code !== 0 && rows.length === 0) {
      throw new AndroidImagesError(500, '读取系统镜像目录失败，请检查 Android 运行环境是否完整。')
    }
    return rows
  }

  async function buildCatalog(): Promise<AndroidImagesCatalog> {
    const info = await options.probe()
    const abi = hostAbi(info.platform, info.arch)
    const base: AndroidImagesCatalog = {
      sdkRoot: info.sdk.root,
      sdkReady: Boolean(info.sdk.sdkmanager),
      platform: info.platform,
      arch: info.arch,
      abi,
      disk: { freeBytes: info.disk.freeBytes, path: info.disk.path },
      installed: [],
      available: [],
      hints: [],
      fetchedAt: now().toISOString(),
      cacheTtlMs,
    }
    if (!info.sdk.sdkmanager) {
      base.hints.push('尚未安装 Android 运行环境：可先在「运行环境能力」中一键安装，再回来下载系统镜像。')
      return base
    }
    let rows: RawImageRow[] = []
    try {
      rows = await readSdkImageRows(info.sdk.sdkmanager, info.sdk.root, info.java.home)
    } catch (error) {
      if (error instanceof AndroidImagesError) {
        base.hints.push(error.message)
        return base
      }
      throw error
    }
    const installedMap = new Map<string, AndroidSystemImage>()
    const availableList: AndroidSystemImage[] = []
    for (const row of rows) {
      const parsed = parseImageId(row.id)
      if (!parsed) continue
      if (parsed.abi !== abi) continue
      if (!SYSTEM_IMAGE_TAGS.has(parsed.tag)) continue
      if (parsed.apiLevel < MIN_API_LEVEL || parsed.apiLevel > MAX_API_LEVEL) continue
      if (row.installed) {
        if (installedMap.has(row.id)) continue
        const installPath = imageIdToPath(info.sdk.root, row.id)
        const [sizeBytes, usedByAvds, installedAt] = await Promise.all([
          directorySize(installPath),
          listAvdReferences(row.id),
          statTime(installPath),
        ])
        installedMap.set(row.id, {
          id: row.id,
          apiLevel: parsed.apiLevel,
          tag: parsed.tag,
          abi: parsed.abi,
          displayName: displayNameOf(row, parsed),
          installed: true,
          installPath,
          sizeBytes,
          installedAt,
          usedByAvds,
        })
      } else if (!installedMap.has(row.id)) {
        availableList.push({
          id: row.id,
          apiLevel: parsed.apiLevel,
          tag: parsed.tag,
          abi: parsed.abi,
          displayName: displayNameOf(row, parsed),
          installed: false,
          installPath: null,
          sizeBytes: null,
          installedAt: null,
          usedByAvds: [],
        })
      }
    }
    const installed = [...installedMap.values()].sort((a, b) => b.apiLevel - a.apiLevel || a.tag.localeCompare(b.tag))
    for (const image of installed) {
      const index = availableList.findIndex((item) => item.id === image.id)
      if (index >= 0) availableList.splice(index, 1)
    }
    availableList.sort((a, b) => b.apiLevel - a.apiLevel || a.tag.localeCompare(b.tag))
    base.installed = installed
    base.available = availableList
    if (installed.length === 0 && availableList.length === 0) {
      base.hints.push('没有找到匹配的系统镜像（稳定渠道 / ' + abi + '），可稍后刷新重试。')
    }
    if (base.disk.freeBytes !== null && base.disk.freeBytes < ANDROID_IMAGE_MIN_FREE_DISK_BYTES) {
      const freeGb = (base.disk.freeBytes / 1024 / 1024 / 1024).toFixed(1)
      base.hints.push('磁盘剩余 ' + freeGb + ' GB，低于安装系统镜像所需的 8 GB，请先清理磁盘。')
    }
    return base
  }

  async function listCatalog(force = false): Promise<AndroidImagesCatalog> {
    if (!force && cache && now().getTime() - cache.at < cacheTtlMs) return cache.catalog
    if (inflight) return inflight
    inflight = (async () => {
      try {
        const catalog = await buildCatalog()
        cache = { at: now().getTime(), catalog }
        return catalog
      } finally {
        inflight = null
      }
    })()
    return inflight
  }

  function assertImageId(imageId: string): { apiLevel: number; tag: string; abi: string } {
    const parsed = parseImageId(imageId)
    if (!parsed) throw new AndroidImagesError(422, '镜像标识非法，应形如 system-images;android-34;google_apis;arm64-v8a。')
    if (!SYSTEM_IMAGE_TAGS.has(parsed.tag)) throw new AndroidImagesError(422, '不支持的系统镜像类型：' + parsed.tag + '。')
    if (parsed.apiLevel < MIN_API_LEVEL || parsed.apiLevel > MAX_API_LEVEL) {
      throw new AndroidImagesError(422, '仅支持 Android API ' + MIN_API_LEVEL + '–' + MAX_API_LEVEL + ' 的系统镜像。')
    }
    return parsed
  }

  async function resolveSdk(): Promise<AndroidToolchainInfo & { sdkmanager: string }> {
    const info = await options.probe()
    if (!info.sdk.sdkmanager) throw new AndroidImagesError(409, '尚未安装 Android 运行环境，请先在「运行环境能力」中完成安装。')
    return Object.assign(info, { sdkmanager: info.sdk.sdkmanager })
  }

  async function install(imageId: string): Promise<AndroidImageJob> {
    const parsed = assertImageId(imageId)
    const info = await resolveSdk()
    const abi = hostAbi(info.platform, info.arch)
    if (parsed.abi !== abi) throw new AndroidImagesError(422, '当前平台（' + info.platform + '/' + info.arch + '）仅支持 ' + abi + ' 镜像。')
    const existingJobId = installing.get(imageId)
    if (existingJobId) {
      const existing = jobs.get(existingJobId)
      if (existing && (existing.job.status === 'pending' || existing.job.status === 'running')) {
        throw new AndroidImagesError(409, '该镜像正在安装中，请等待完成或先取消任务。')
      }
    }
    const free = await freeDiskBytes(info.sdk.root)
    if (free !== null && free < ANDROID_IMAGE_MIN_FREE_DISK_BYTES) {
      const freeGb = (free / 1024 / 1024 / 1024).toFixed(1)
      throw new AndroidImagesError(422, '磁盘剩余 ' + freeGb + ' GB，安装系统镜像至少需要 8 GB，请先清理磁盘。')
    }
    const internal: JobInternal = {
      job: {
        id: 'AIMG-' + randomUUID().slice(0, 8),
        kind: 'image-install',
        status: 'pending',
        imageId,
        stage: '准备安装',
        percent: 0,
        message: '准备下载 ' + imageId,
        logs: [],
        error: null,
        createdAt: now().toISOString(),
        updatedAt: now().toISOString(),
        startedAt: null,
        finishedAt: null,
      },
      cancelRequested: false,
      child: null,
    }
    jobs.set(internal.job.id, internal)
    installing.set(imageId, internal.job.id)
    void runInstall(internal, imageId, info.sdkmanager, info.sdk.root, info.java.home).catch(() => undefined)
    return internal.job
  }

  async function runInstall(
    internal: JobInternal,
    imageId: string,
    sdkmanager: string,
    sdkRoot: string,
    javaHome: string | null,
  ): Promise<void> {
    const job = internal.job
    job.status = 'running'
    job.startedAt = now().toISOString()
    job.stage = '下载并安装系统镜像'
    job.message = '正在下载 ' + imageId
    job.updatedAt = now().toISOString()
    appendLog(internal, 'sdkmanager --install ' + imageId)
    let lastPercent = 4
    try {
      const code = await runCommand(
        sdkmanager,
        sdkRoot,
        ['--install', imageId],
        javaHome,
        SYSTEM_IMAGE_INSTALL_TIMEOUT_MS,
        (text) => {
          const ansiPattern = new RegExp(String.fromCharCode(27) + '\\[[0-9;]*[A-Za-z]', 'g')
          const cleaned = text.replace(ansiPattern, '')
          for (const line of cleaned.split(/\r?\n/)) {
            const trimmed = line.trim()
            if (!trimmed) continue
            appendLog(internal, trimmed)
            const match = /(\d{1,3})\s*%/.exec(trimmed)
            if (match) {
              const percent = Math.min(99, Math.max(lastPercent, Number(match[1])))
              lastPercent = percent
              job.percent = percent
              job.message = '正在安装系统镜像（' + percent + '%）'
              job.updatedAt = now().toISOString()
            }
          }
        },
        (child) => {
          internal.child = child
        },
      )
      if (internal.cancelRequested) {
        job.status = 'canceled'
        job.stage = '已取消'
        job.message = '安装已取消'
        job.error = null
      } else if (code === 0) {
        job.status = 'succeeded'
        job.stage = '安装完成'
        job.percent = 100
        job.message = '系统镜像安装完成'
        job.error = null
      } else {
        job.status = 'failed'
        job.stage = '安装失败'
        job.error = 'sdkmanager 退出码 ' + code + '：' + tailLog(internal)
        job.message = '安装失败'
      }
    } catch (error) {
      job.status = internal.cancelRequested ? 'canceled' : 'failed'
      job.stage = job.status === 'canceled' ? '已取消' : '安装失败'
      job.error = job.status === 'canceled' ? null : toErrorMessage(error)
      job.message = job.status === 'canceled' ? '安装已取消' : '安装失败'
    } finally {
      internal.child = null
      installing.delete(imageId)
      cache = null
      job.finishedAt = now().toISOString()
      job.updatedAt = job.finishedAt
    }
  }

  async function remove(imageId: string): Promise<AndroidImageRemoveResult> {
    assertImageId(imageId)
    const runningJobId = installing.get(imageId)
    if (runningJobId) {
      const running = jobs.get(runningJobId)
      if (running && (running.job.status === 'pending' || running.job.status === 'running')) {
        throw new AndroidImagesError(409, '该镜像正在安装中，请先取消任务后再删除。')
      }
    }
    const references = await listAvdReferences(imageId)
    if (references.length > 0) {
      throw new AndroidImagesError(409, '该镜像正被虚拟设备使用：' + references.join('、') + '；请先删除或改配这些设备。')
    }
    const info = await resolveSdk()
    const installPath = imageIdToPath(info.sdk.root, imageId)
    const existed = await pathExists(installPath)
    if (!existed) throw new AndroidImagesError(404, '该镜像尚未安装。')
    const freedBefore = await directorySize(installPath)
    let usedFallback = false
    let code: number | null = null
    try {
      code = await runCommand(
        info.sdkmanager,
        info.sdk.root,
        ['--uninstall', imageId],
        info.java.home,
        SYSTEM_IMAGE_UNINSTALL_TIMEOUT_MS,
        () => undefined,
        () => undefined,
      )
    } catch {
      code = 1
    }
    if (code !== 0) {
      usedFallback = true
      await rm(installPath, { recursive: true, force: true }).catch(() => undefined)
    }
    if (await pathExists(installPath)) {
      throw new AndroidImagesError(500, '删除系统镜像失败，请稍后重试或检查 SDK 目录权限。')
    }
    cache = null
    return { removed: true, imageId, freedBytes: freedBefore, usedFallback }
  }

  function getJob(jobId: string): AndroidImageJob | null {
    return jobs.get(jobId)?.job ?? null
  }

  function cancelJob(jobId: string): AndroidImageJob | null {
    const internal = jobs.get(jobId)
    if (!internal) return null
    if (internal.job.status === 'pending' || internal.job.status === 'running') {
      internal.cancelRequested = true
      internal.job.message = '正在取消…'
      internal.job.updatedAt = now().toISOString()
      try {
        internal.child?.kill('SIGTERM')
      } catch {
        // 进程已退出时忽略。
      }
    }
    return internal.job
  }

  return { listCatalog, install, remove, getJob, cancelJob, listAvdReferences }
}
