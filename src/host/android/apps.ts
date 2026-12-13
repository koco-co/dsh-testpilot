/**
 * Android APK 安装、URL 下载安装与卸载服务（#147）。
 *
 * 设计约束：
 * - 统一复用插件自管 adb（toolchain.sdk.adb），不依赖用户手动配置环境变量；
 * - 本地 APK 必须为可读的绝对路径 `.apk` 文件；URL 仅允许 `https://`，下载到 `~/.cache/dsh-testpilot/android/apps/`；
 * - URL 下载安装复用 job 模型（阶段 / 百分比 / 日志 / 可取消），取消或失败时清理半成品与临时文件；
 * - 包名与版本优先通过 SDK build-tools 中的 `aapt2` / `aapt` 解析，缺失时回退 `adb shell pm list packages -f`。
 */
import { execFile, spawn, type ChildProcess } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { createWriteStream } from 'node:fs'
import { access, constants, lstat, mkdir, readdir, rename, rm, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, isAbsolute, join } from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'

import type { AndroidToolchainInfo } from './toolchain.js'

export const ANDROID_APK_INSTALL_TIMEOUT_MS = 120_000
const ANDROID_APK_DOWNLOAD_TIMEOUT_MS = 10 * 60 * 1000
const MAX_UPLOAD_APK_BYTES = 160 * 1024 * 1024
const MAX_JOB_LOGS = 400
const MAX_STORED_JOBS = 20
const SERIAL_PATTERN = /^[A-Za-z0-9._:-]{1,64}$/
const PACKAGE_NAME_PATTERN = /^[A-Za-z][A-Za-z0-9_]*(\.[A-Za-z0-9_]+)+$/

export class AndroidAppsError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message)
    this.name = 'AndroidAppsError'
  }
}

export interface AndroidAppInstallResult {
  installed: boolean
  serial: string
  apkPath: string
  source: 'local' | 'url' | 'upload'
  packageName: string | null
  versionName: string | null
  versionCode: string | null
  durationMs: number
  sizeBytes: number | null
  logs: string[]
}

export interface AndroidAppUninstallResult {
  uninstalled: boolean
  serial: string
  packageName: string
  durationMs: number
}

export type AndroidAppJobKind = 'app-install'
export type AndroidAppJobStatus = 'pending' | 'running' | 'succeeded' | 'failed' | 'canceled'

export interface AndroidAppJob {
  id: string
  kind: AndroidAppJobKind
  status: AndroidAppJobStatus
  serial: string
  url: string
  stage: string
  percent: number
  message: string
  logs: string[]
  error: string | null
  result: AndroidAppInstallResult | null
  createdAt: string
  updatedAt: string
  startedAt: string | null
  finishedAt: string | null
}

export interface AndroidAppsServiceOptions {
  probe: () => Promise<AndroidToolchainInfo>
  cacheDir?: string
  now?: () => Date
  fetchImpl?: typeof fetch
}

export interface AndroidAppsService {
  installLocal(input: { serial: string; apkPath: string }): Promise<AndroidAppInstallResult>
  installUpload(input: { serial: string; fileName: string; base64: string }): Promise<AndroidAppInstallResult>
  installFromUrl(input: { serial: string; url: string }): Promise<AndroidAppJob>
  uninstall(input: { serial: string; packageName: string }): Promise<AndroidAppUninstallResult>
  getJob(jobId: string): AndroidAppJob | null
  cancelJob(jobId: string): AndroidAppJob | null
}

interface JobInternal {
  job: AndroidAppJob
  cancelRequested: boolean
  abortController: AbortController | null
  child: ChildProcess | null
  tempFiles: string[]
}

function defaultAppsCacheDir(): string {
  return join(homedir(), '.cache', 'dsh-testpilot', 'android', 'apps')
}

function validateSerial(raw: string): string {
  const serial = raw.trim()
  if (!serial) throw new AndroidAppsError(422, '缺少目标设备序列号 serial。')
  if (!SERIAL_PATTERN.test(serial)) {
    throw new AndroidAppsError(422, '设备序列号格式非法，仅支持 adb 序列号、IP:端口或 emulator-端口。')
  }
  return serial
}

function adbEnv(info: AndroidToolchainInfo): NodeJS.ProcessEnv {
  return {
    ...process.env,
    ANDROID_SDK_ROOT: info.sdk.root,
    ANDROID_HOME: info.sdk.root,
  }
}

function execCmd(
  bin: string,
  args: string[],
  timeoutMs: number,
  env: NodeJS.ProcessEnv,
): Promise<{ code: number; stdout: string; stderr: string; timedOut: boolean }> {
  return new Promise((resolve) => {
    execFile(bin, args, { timeout: timeoutMs, maxBuffer: 4 * 1024 * 1024, env }, (error, stdout, stderr) => {
      if (!error) {
        resolve({ code: 0, stdout: String(stdout ?? ''), stderr: String(stderr ?? ''), timedOut: false })
        return
      }
      const errObj = error as { code?: number | string; killed?: boolean; signal?: string }
      const timedOut = Boolean(errObj.killed && errObj.signal === 'SIGTERM')
      const code = typeof errObj.code === 'number' ? errObj.code : 1
      resolve({ code, stdout: String(stdout ?? ''), stderr: String(stderr ?? ''), timedOut })
    })
  })
}

function extractAdbErrorLines(stdout: string, stderr: string): string {
  const lines = `${stderr}\n${stdout}`
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !line.startsWith('Performing Streamed Install'))
  if (lines.length === 0) return 'adb 未返回详细错误输出。'
  const priority = lines.filter((line) => /Failure|INSTALL_FAILED_|adb:\s*failed|error:/i.test(line))
  const chosen = priority.length > 0 ? priority : lines.slice(-5)
  return chosen.join(' | ').slice(0, 600)
}

function parseBadgingOutput(output: string): {
  packageName: string | null
  versionName: string | null
  versionCode: string | null
} {
  const pkgLine = /package:\s*([^\r\n]+)/.exec(output)?.[1] ?? ''
  if (!pkgLine) return { packageName: null, versionName: null, versionCode: null }
  const packageName = /\bname='([^']+)'/.exec(pkgLine)?.[1] ?? null
  const versionCode = /\bversionCode='([^']*)'/.exec(pkgLine)?.[1] || null
  const versionName = /\bversionName='([^']*)'/.exec(pkgLine)?.[1] || null
  return { packageName, versionName, versionCode }
}

function parsePmPackages(output: string): Map<string, string> {
  const map = new Map<string, string>()
  for (const line of output.split(/\r?\n/)) {
    const trimmed = line.trim()
    if (!trimmed.startsWith('package:')) continue
    const eq = trimmed.lastIndexOf('=')
    if (eq <= 8) continue
    const path = trimmed.slice(8, eq)
    const pkg = trimmed.slice(eq + 1).trim()
    if (pkg) map.set(pkg, path)
  }
  return map
}

async function resolveAaptBinary(info: AndroidToolchainInfo): Promise<string | null> {
  const buildToolsDir = join(info.sdk.root, 'build-tools')
  try {
    const entries = await readdir(buildToolsDir)
    const sorted = entries.sort().reverse()
    for (const ver of sorted) {
      for (const binName of ['aapt2', 'aapt']) {
        const candidate = join(buildToolsDir, ver, binName)
        try {
          await access(candidate, constants.X_OK)
          return candidate
        } catch {
          // 尝试下一个候选工具
        }
      }
    }
  } catch {
    // build-tools 不存在时回退
  }
  return null
}

export function createAndroidAppsService(options: AndroidAppsServiceOptions): AndroidAppsService {
  const cacheDir = options.cacheDir ?? defaultAppsCacheDir()
  const now = options.now ?? (() => new Date())
  const fetchImpl = options.fetchImpl ?? fetch
  const jobs = new Map<string, JobInternal>()

  const trimJobs = (): void => {
    if (jobs.size <= MAX_STORED_JOBS) return
    const removable = Array.from(jobs.values())
      .filter((entry) => entry.job.status === 'succeeded' || entry.job.status === 'failed' || entry.job.status === 'canceled')
      .sort((a, b) => a.job.createdAt.localeCompare(b.job.createdAt))
    while (jobs.size > MAX_STORED_JOBS && removable.length > 0) {
      const oldest = removable.shift()
      if (oldest) jobs.delete(oldest.job.id)
    }
  }

  const appendLog = (entry: JobInternal, line: string): void => {
    const text = line.trim()
    if (!text) return
    entry.job.logs.push(text)
    if (entry.job.logs.length > MAX_JOB_LOGS) {
      entry.job.logs.splice(0, entry.job.logs.length - MAX_JOB_LOGS)
    }
    entry.job.updatedAt = now().toISOString()
  }

  const cleanupFiles = async (paths: string[]): Promise<void> => {
    for (const filePath of paths) {
      try {
        await rm(filePath, { force: true })
      } catch {
        // 清理失败不覆盖主错误
      }
    }
  }

  const resolveReadyAdb = async (serial: string): Promise<{ info: AndroidToolchainInfo; adb: string; env: NodeJS.ProcessEnv }> => {
    const info = await options.probe()
    const adb = info.sdk.adb
    if (!adb) {
      throw new AndroidAppsError(422, '未找到 adb，请先在「环境与模拟」完成 Android 运行环境安装。')
    }
    const env = adbEnv(info)
    const devRes = await execCmd(adb, ['devices'], 8_000, env)
    if (devRes.code !== 0) {
      throw new AndroidAppsError(502, `执行 adb devices 失败：${extractAdbErrorLines(devRes.stdout, devRes.stderr)}`)
    }
    const states = new Map<string, string>()
    for (const line of devRes.stdout.split(/\r?\n/).slice(1)) {
      const parts = line.trim().split(/\s+/)
      if (parts.length >= 2 && parts[0]) states.set(parts[0], parts[1])
    }
    const state = states.get(serial)
    if (!state) {
      throw new AndroidAppsError(409, `目标设备 ${serial} 未连接，请先启动模拟器或连接设备。`)
    }
    if (state !== 'device') {
      throw new AndroidAppsError(409, `目标设备 ${serial} 当前状态为 ${state}，暂不可安装应用。`)
    }
    return { info, adb, env }
  }

  const inspectApkMeta = async (
    info: AndroidToolchainInfo,
    adb: string,
    serial: string,
    env: NodeJS.ProcessEnv,
    apkPath: string,
    beforePackages: Map<string, string>,
  ): Promise<{ packageName: string | null; versionName: string | null; versionCode: string | null }> => {
    const aapt = await resolveAaptBinary(info)
    if (aapt) {
      const badging = await execCmd(aapt, ['dump', 'badging', apkPath], 10_000, env)
      if (badging.code === 0) {
        const parsed = parseBadgingOutput(badging.stdout)
        if (parsed.packageName) return parsed
      }
    }
    const afterRes = await execCmd(adb, ['-s', serial, 'shell', 'pm', 'list', 'packages', '-f'], 8_000, env)
    if (afterRes.code !== 0) return { packageName: null, versionName: null, versionCode: null }
    const afterPackages = parsePmPackages(afterRes.stdout)
    let matchedPkg: string | null = null
    for (const [pkg] of afterPackages) {
      if (!beforePackages.has(pkg)) {
        matchedPkg = pkg
        break
      }
    }
    if (!matchedPkg) {
      const baseName = basename(apkPath, '.apk').toLowerCase().replace(/[^a-z0-9]/g, '')
      for (const [pkg] of afterPackages) {
        if (baseName && pkg.toLowerCase().replace(/[^a-z0-9]/g, '').includes(baseName)) {
          matchedPkg = pkg
          break
        }
      }
    }
    if (!matchedPkg) return { packageName: null, versionName: null, versionCode: null }
    const dumpRes = await execCmd(adb, ['-s', serial, 'shell', 'dumpsys', 'package', matchedPkg], 8_000, env)
    const versionName = /versionName=([^\s]+)/.exec(dumpRes.stdout)?.[1] ?? null
    const versionCode = /versionCode=(\d+)/.exec(dumpRes.stdout)?.[1] ?? null
    return { packageName: matchedPkg, versionName, versionCode }
  }

  const runAdbInstall = async (
    info: AndroidToolchainInfo,
    adb: string,
    serial: string,
    env: NodeJS.ProcessEnv,
    apkPath: string,
    source: 'local' | 'url' | 'upload',
    onChild?: (child: ChildProcess | null) => void,
    onLog?: (line: string) => void,
  ): Promise<AndroidAppInstallResult> => {
    const stat = await lstat(apkPath)
    const beforeRes = await execCmd(adb, ['-s', serial, 'shell', 'pm', 'list', 'packages', '-f'], 8_000, env)
    const beforePackages = beforeRes.code === 0 ? parsePmPackages(beforeRes.stdout) : new Map<string, string>()

    const startedAt = Date.now()
    const logs: string[] = []
    const cmdRes = await new Promise<{ code: number; stdout: string; stderr: string; timedOut: boolean }>((resolve) => {
      const child = spawn(adb, ['-s', serial, 'install', '-r', apkPath], { env })
      onChild?.(child)
      let stdout = ''
      let stderr = ''
      let timedOut = false
      const timer = setTimeout(() => {
        timedOut = true
        child.kill('SIGTERM')
        setTimeout(() => {
          if (!child.killed) child.kill('SIGKILL')
        }, 1_500).unref()
      }, ANDROID_APK_INSTALL_TIMEOUT_MS)

      const pushChunk = (chunk: Buffer, isErr: boolean): void => {
        const text = chunk.toString('utf8')
        if (isErr) stderr += text
        else stdout += text
        for (const line of text.split(/\r?\n/)) {
          const t = line.trim()
          if (t) {
            logs.push(t)
            onLog?.(t)
          }
        }
      }

      child.stdout?.on('data', (chunk: Buffer) => pushChunk(chunk, false))
      child.stderr?.on('data', (chunk: Buffer) => pushChunk(chunk, true))
      child.on('error', (err) => {
        clearTimeout(timer)
        onChild?.(null)
        resolve({ code: 1, stdout, stderr: `${stderr}\n${err.message}`, timedOut })
      })
      child.on('close', (code) => {
        clearTimeout(timer)
        onChild?.(null)
        resolve({ code: code ?? 1, stdout, stderr, timedOut })
      })
    })

    if (cmdRes.timedOut) {
      throw new AndroidAppsError(504, `adb install 超时（超过 ${ANDROID_APK_INSTALL_TIMEOUT_MS / 1000} 秒），请检查设备弹窗或设备连接状态。`)
    }
    const combined = `${cmdRes.stdout}\n${cmdRes.stderr}`
    if (cmdRes.code !== 0 || /\bFailure\s*\[/i.test(combined)) {
      throw new AndroidAppsError(422, `APK 安装失败：${extractAdbErrorLines(cmdRes.stdout, cmdRes.stderr)}`)
    }

    const durationMs = Date.now() - startedAt
    const meta = await inspectApkMeta(info, adb, serial, env, apkPath, beforePackages)
    return {
      installed: true,
      serial,
      apkPath,
      source,
      packageName: meta.packageName,
      versionName: meta.versionName,
      versionCode: meta.versionCode,
      durationMs,
      sizeBytes: stat.size,
      logs: logs.slice(-50),
    }
  }

  const validateLocalApkPath = async (rawPath: string): Promise<string> => {
    const apkPath = rawPath.trim()
    if (!apkPath) throw new AndroidAppsError(422, '请输入 APK 本地路径。')
    if (!isAbsolute(apkPath)) throw new AndroidAppsError(422, 'APK 本地路径必须是绝对路径。')
    if (!apkPath.toLowerCase().endsWith('.apk')) throw new AndroidAppsError(422, '仅支持 .apk 格式的应用安装包。')
    try {
      const st = await lstat(apkPath)
      if (!st.isFile()) throw new AndroidAppsError(422, `目标路径不是文件：${apkPath}`)
      await access(apkPath, constants.R_OK)
    } catch (error) {
      if (error instanceof AndroidAppsError) throw error
      const code = (error as NodeJS.ErrnoException)?.code
      if (code === 'EACCES' || code === 'EPERM') {
        throw new AndroidAppsError(403, `没有读取该目录或 APK 文件的权限：${apkPath}`)
      }
      if (code === 'ENOENT') {
        throw new AndroidAppsError(422, `APK 文件不存在：${apkPath}`)
      }
      throw new AndroidAppsError(422, `无法读取 APK 文件：${error instanceof Error ? error.message : String(error)}`)
    }
    return apkPath
  }

  return {
    async installLocal(input) {
      const serial = validateSerial(input.serial)
      const apkPath = await validateLocalApkPath(input.apkPath)
      const { info, adb, env } = await resolveReadyAdb(serial)
      return runAdbInstall(info, adb, serial, env, apkPath, 'local')
    },

    async installUpload(input) {
      const serial = validateSerial(input.serial)
      const fileName = basename((input.fileName || '').trim())
      if (!fileName || !fileName.toLowerCase().endsWith('.apk')) {
        throw new AndroidAppsError(422, '仅支持 .apk 文件上传安装。')
      }
      if (!input.base64 || typeof input.base64 !== 'string') {
        throw new AndroidAppsError(422, '缺少上传的 APK 文件内容。')
      }
      const cleaned = input.base64.includes(',') ? input.base64.slice(input.base64.indexOf(',') + 1) : input.base64
      const buf = Buffer.from(cleaned, 'base64')
      if (buf.length === 0) throw new AndroidAppsError(422, '上传的 APK 文件为空。')
      if (buf.length > MAX_UPLOAD_APK_BYTES) {
        throw new AndroidAppsError(413, '拖拽上传的 APK 超过 160 MB，请改用本地绝对路径或 HTTPS 下载安装。')
      }

      const { info, adb, env } = await resolveReadyAdb(serial)
      await mkdir(cacheDir, { recursive: true })
      const safeName = fileName.replace(/[^A-Za-z0-9._-]/g, '_')
      const tempApk = join(cacheDir, `${Date.now()}-${randomUUID().slice(0, 8)}-${safeName}`)
      await writeFile(tempApk, buf)
      try {
        return await runAdbInstall(info, adb, serial, env, tempApk, 'upload')
      } finally {
        await cleanupFiles([tempApk])
      }
    },

    async installFromUrl(input) {
      const serial = validateSerial(input.serial)
      const rawUrl = (input.url || '').trim()
      if (!rawUrl) throw new AndroidAppsError(422, '请输入 APK 下载地址。')
      let parsedUrl: URL
      try {
        parsedUrl = new URL(rawUrl)
      } catch {
        throw new AndroidAppsError(422, 'APK 下载地址格式无效。')
      }
      if (parsedUrl.protocol !== 'https:') {
        throw new AndroidAppsError(422, '仅支持 https:// 开头的 APK 下载地址。')
      }

      const { info, adb, env } = await resolveReadyAdb(serial)
      await mkdir(cacheDir, { recursive: true })

      const jobId = `app-${randomUUID()}`
      const createdAt = now().toISOString()
      const partPath = join(cacheDir, `${jobId}.apk.part`)
      const finalPath = join(cacheDir, `${jobId}.apk`)
      const abortController = new AbortController()

      const entry: JobInternal = {
        job: {
          id: jobId,
          kind: 'app-install',
          status: 'running',
          serial,
          url: rawUrl,
          stage: 'downloading',
          percent: 0,
          message: '正在连接下载服务器…',
          logs: [`准备下载：${rawUrl}`],
          error: null,
          result: null,
          createdAt,
          updatedAt: createdAt,
          startedAt: createdAt,
          finishedAt: null,
        },
        cancelRequested: false,
        abortController,
        child: null,
        tempFiles: [partPath, finalPath],
      }
      jobs.set(jobId, entry)
      trimJobs()

      void (async () => {
        const dlTimer = setTimeout(() => {
          abortController.abort(new Error('下载超时'))
        }, ANDROID_APK_DOWNLOAD_TIMEOUT_MS)
        try {
          const response = await fetchImpl(rawUrl, { signal: abortController.signal })
          if (!response.ok || !response.body) {
            throw new AndroidAppsError(502, `下载 APK 失败：HTTP ${response.status} ${response.statusText}`)
          }
          const totalBytes = Number(response.headers.get('content-length') || '0')
          let downloadedBytes = 0
          entry.job.message = '正在下载 APK…'
          entry.job.updatedAt = now().toISOString()

          const bodyStream = Readable.fromWeb(response.body as unknown as import('node:stream/web').ReadableStream)
          bodyStream.on('data', (chunk: Buffer) => {
            downloadedBytes += chunk.length
            if (totalBytes > 0) {
              const pct = Math.min(80, Math.round((downloadedBytes / totalBytes) * 80))
              entry.job.percent = pct
            } else {
              entry.job.percent = Math.min(75, entry.job.percent + 2)
            }
            entry.job.updatedAt = now().toISOString()
          })

          await pipeline(bodyStream, createWriteStream(partPath))
          clearTimeout(dlTimer)

          if (entry.cancelRequested) throw new Error('任务已取消')
          await rename(partPath, finalPath)
          appendLog(entry, `下载完成（${downloadedBytes} bytes），开始安装到 ${serial}…`)
          entry.job.stage = 'installing'
          entry.job.percent = 85
          entry.job.message = `正在执行 adb install -r（${serial}）…`
          entry.job.updatedAt = now().toISOString()

          const result = await runAdbInstall(
            info,
            adb,
            serial,
            env,
            finalPath,
            'url',
            (child) => {
              entry.child = child
            },
            (line) => appendLog(entry, line),
          )
          if (entry.cancelRequested) throw new Error('任务已取消')

          entry.job.status = 'succeeded'
          entry.job.stage = 'completed'
          entry.job.percent = 100
          entry.job.message = result.packageName ? `安装成功：${result.packageName}` : 'APK 安装成功'
          entry.job.result = result
          entry.job.finishedAt = now().toISOString()
          entry.job.updatedAt = entry.job.finishedAt
        } catch (error) {
          clearTimeout(dlTimer)
          const finishedAt = now().toISOString()
          if (entry.cancelRequested) {
            entry.job.status = 'canceled'
            entry.job.stage = 'canceled'
            entry.job.message = '已取消下载安装并清理临时文件。'
            entry.job.error = null
          } else {
            const message = error instanceof Error ? error.message : String(error)
            entry.job.status = 'failed'
            entry.job.stage = 'failed'
            entry.job.message = message
            entry.job.error = message
            appendLog(entry, `失败：${message}`)
          }
          entry.job.finishedAt = finishedAt
          entry.job.updatedAt = finishedAt
          await cleanupFiles(entry.tempFiles)
        } finally {
          clearTimeout(dlTimer)
          entry.abortController = null
          entry.child = null
          // 安装失败或已取消时上面已清理；成功时也清理缓存中的临时下载包，避免磁盘堆积
          if (entry.job.status === 'succeeded') {
            await cleanupFiles(entry.tempFiles)
          }
        }
      })()

      return { ...entry.job, logs: [...entry.job.logs] }
    },

    async uninstall(input) {
      const serial = validateSerial(input.serial)
      const packageName = (input.packageName || '').trim()
      if (!PACKAGE_NAME_PATTERN.test(packageName)) {
        throw new AndroidAppsError(422, '请输入合法的应用包名（如 com.example.app）。')
      }
      const { adb, env } = await resolveReadyAdb(serial)
      const startedAt = Date.now()
      const res = await execCmd(adb, ['-s', serial, 'uninstall', packageName], 30_000, env)
      if (res.code !== 0 || /\bFailure\b/i.test(`${res.stdout}\n${res.stderr}`)) {
        throw new AndroidAppsError(422, `卸载 ${packageName} 失败：${extractAdbErrorLines(res.stdout, res.stderr)}`)
      }
      return {
        uninstalled: true,
        serial,
        packageName,
        durationMs: Date.now() - startedAt,
      }
    },

    getJob(jobId) {
      const entry = jobs.get(jobId)
      return entry ? { ...entry.job, logs: [...entry.job.logs] } : null
    },

    cancelJob(jobId) {
      const entry = jobs.get(jobId)
      if (!entry) return null
      if (entry.job.status === 'pending' || entry.job.status === 'running') {
        entry.cancelRequested = true
        entry.abortController?.abort(new Error('用户取消'))
        if (entry.child && !entry.child.killed) {
          entry.child.kill('SIGTERM')
          const child = entry.child
          setTimeout(() => {
            if (!child.killed) child.kill('SIGKILL')
          }, 1_000).unref()
        }
        entry.job.status = 'canceled'
        entry.job.stage = 'canceled'
        entry.job.message = '正在取消并清理临时文件…'
        entry.job.updatedAt = now().toISOString()
        entry.job.finishedAt = entry.job.updatedAt
        void cleanupFiles(entry.tempFiles).catch(() => { /* 临时安装文件清理失败不影响主流程 */ })
      }
      return { ...entry.job, logs: [...entry.job.logs] }
    },
  }
}
