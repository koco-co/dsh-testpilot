/**
 * Appium 托管安装、服务生命周期与 APP 脚本子进程执行编排（#165）。
 *
 * 1. 支持平台内一键下载安装 Appium 与 UiAutomator2 驱动到插件托管目录（~/.dsh-testpilot/appium），无需手工预装；
 * 2. 支持在本机启动/停止 Appium 服务（默认 127.0.0.1:4723）并注入插件自管 Android SDK 环境变量；
 * 3. 通过独立子进程 node dist/runner/app.cjs 执行纯 JS W3C WebDriver 客户端并回收截图证据。
 */

import { chmod, cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { spawn, type ChildProcess } from 'node:child_process'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { artifactsRoot, pluginRoot, prepareArtifactDir } from '../web.js'
import type { AppAssertionResult, AppRunnerResult, AppStepResult } from '../../runner/app-runner.js'

export interface AppiumInstallJob {
  status: 'idle' | 'installing' | 'ready' | 'error'
  stage: string
  message: string
  logs: string[]
  error: string | null
  startedAt: string | null
  finishedAt: string | null
}

export interface AppiumStatus {
  installed: boolean
  installPath: string | null
  managedDir: string
  uiautomator2Installed: boolean
  serverRunning: boolean
  serverUrl: string
  managedPid: number | null
  installJob: AppiumInstallJob
}

const DEFAULT_APPIUM_URL = 'http://127.0.0.1:4723'
const FILE_RE = /^[A-Za-z0-9_.-]+(?:\/[A-Za-z0-9_.-]+)*$/

function managedAppiumRoot(): string {
  return join(homedir(), '.dsh-testpilot', 'appium')
}

function managedAppiumBin(root = managedAppiumRoot()): string {
  const binName = process.platform === 'win32' ? 'appium.cmd' : 'appium'
  return join(root, 'node_modules', '.bin', binName)
}

function resolveSystemAppium(resolveExecutable?: (cmd: string) => string | null): string | null {
  const local = managedAppiumBin()
  if (existsSync(local)) return local
  if (resolveExecutable) {
    const found = resolveExecutable('appium')
    if (found && existsSync(found)) return found
  }
  return null
}

let installJob: AppiumInstallJob = {
  status: 'idle',
  stage: 'idle',
  message: '',
  logs: [],
  error: null,
  startedAt: null,
  finishedAt: null,
}

let serverChild: ChildProcess | null = null
let serverPort = 4723

function appendInstallLog(line: string): void {
  const trimmed = line.trim()
  if (!trimmed) return
  installJob.logs = [...installJob.logs.slice(-49), trimmed]
}

export async function probeAppiumUrl(appiumUrl = DEFAULT_APPIUM_URL): Promise<{ reachable: boolean; ready: boolean; message?: string }> {
  const clean = appiumUrl.replace(/\/+$/, '')
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 1500)
  try {
    const res = await fetch(`${clean}/status`, { signal: controller.signal })
    if (!res.ok) return { reachable: false, ready: false, message: `HTTP ${res.status}` }
    const data = (await res.json().catch(() => ({}))) as { value?: { ready?: boolean; message?: string } }
    return { reachable: true, ready: data?.value?.ready !== false, message: data?.value?.message }
  } catch (err) {
    return { reachable: false, ready: false, message: err instanceof Error ? err.message : String(err) }
  } finally {
    clearTimeout(timer)
  }
}

async function checkUiAutomator2Installed(binPath: string, root: string): Promise<boolean> {
  const driverDir = join(root, '.appium', 'node_modules', 'appium-uiautomator2-driver')
  if (existsSync(driverDir)) return true
  if (!existsSync(binPath)) return false
  return await new Promise<boolean>((resolveCheck) => {
    const child = spawn(binPath, ['driver', 'list', '--installed', '--json'], {
      env: { ...process.env, APPIUM_HOME: join(root, '.appium') },
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    let out = ''
    child.stdout?.on('data', (chunk) => { out += String(chunk) })
    const timer = setTimeout(() => {
      child.kill('SIGTERM')
      resolveCheck(false)
    }, 5000)
    child.on('exit', () => {
      clearTimeout(timer)
      resolveCheck(out.includes('uiautomator2'))
    })
    child.on('error', () => {
      clearTimeout(timer)
      resolveCheck(false)
    })
  })
}

export async function getAppiumStatus(resolveExecutable?: (cmd: string) => string | null): Promise<AppiumStatus> {
  const root = managedAppiumRoot()
  const bin = resolveSystemAppium(resolveExecutable)
  const url = `http://127.0.0.1:${serverPort}`
  const [probe, uiautomator2Installed] = await Promise.all([
    probeAppiumUrl(url),
    bin ? checkUiAutomator2Installed(bin, root) : Promise.resolve(false),
  ])
  if (bin && installJob.status === 'idle') {
    installJob = { ...installJob, status: 'ready', stage: 'ready', message: 'Appium 已就绪' }
  }
  return {
    installed: Boolean(bin),
    installPath: bin,
    managedDir: root,
    uiautomator2Installed,
    serverRunning: probe.reachable,
    serverUrl: url,
    managedPid: serverChild?.pid ?? null,
    installJob: { ...installJob },
  }
}

function runSubcommand(cmd: string, args: string[], env: NodeJS.ProcessEnv): Promise<void> {
  return new Promise((resolveCmd, rejectCmd) => {
    const child = spawn(cmd, args, { env, stdio: ['ignore', 'pipe', 'pipe'] })
    child.stdout?.on('data', (chunk) => {
      for (const line of String(chunk).split(/\r?\n/)) appendInstallLog(line)
    })
    child.stderr?.on('data', (chunk) => {
      for (const line of String(chunk).split(/\r?\n/)) appendInstallLog(line)
    })
    child.on('error', (err) => rejectCmd(err))
    child.on('exit', (code) => {
      if (code === 0) resolveCmd()
      else rejectCmd(new Error(`${cmd} ${args.join(' ')} 退出码 ${code ?? 'unknown'}`))
    })
  })
}

export async function startAppiumInstall(resolveExecutable?: (cmd: string) => string | null): Promise<AppiumInstallJob> {
  if (installJob.status === 'installing') {
    return { ...installJob }
  }
  const root = managedAppiumRoot()
  const npmCmd = resolveExecutable?.('npm') ?? (process.platform === 'win32' ? 'npm.cmd' : 'npm')
  installJob = {
    status: 'installing',
    stage: 'downloading',
    message: '正在从 npm 下载安装 Appium（首次约 1-2 分钟）…',
    logs: [],
    error: null,
    startedAt: new Date().toISOString(),
    finishedAt: null,
  }

  void (async () => {
    try {
      await mkdir(root, { recursive: true })
      const pkgFile = join(root, 'package.json')
      if (!existsSync(pkgFile)) {
        await writeFile(pkgFile, JSON.stringify({ name: 'dsh-testpilot-appium', private: true }, null, 2), 'utf8')
      }
      const env = { ...process.env, APPIUM_HOME: join(root, '.appium') }
      appendInstallLog('步骤 1/2: 安装 appium 核心包…')
      await runSubcommand(npmCmd, ['install', '--prefix', root, '--no-audit', '--no-fund', 'appium'], env)

      const bin = managedAppiumBin(root)
      if (!existsSync(bin)) {
        throw new Error('npm 安装完成但未找到 appium 可执行文件')
      }
      installJob = { ...installJob, stage: 'driver', message: '正在安装 UiAutomator2 驱动…' }
      appendInstallLog('步骤 2/2: 安装 uiautomator2 驱动…')
      const hasDriver = await checkUiAutomator2Installed(bin, root)
      if (!hasDriver) {
        await runSubcommand(bin, ['driver', 'install', 'uiautomator2'], env)
      }

      installJob = {
        ...installJob,
        status: 'ready',
        stage: 'ready',
        message: 'Appium 与 UiAutomator2 驱动安装完成',
        error: null,
        finishedAt: new Date().toISOString(),
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      appendInstallLog(`安装失败：${msg}`)
      installJob = {
        ...installJob,
        status: 'error',
        stage: 'error',
        message: `安装失败：${msg}`,
        error: msg,
        finishedAt: new Date().toISOString(),
      }
    }
  })()

  return { ...installJob }
}

export async function startAppiumServer(
  port = 4723,
  resolveExecutable?: (cmd: string) => string | null,
  sdkRoot?: string | null,
): Promise<AppiumStatus> {
  serverPort = port
  const current = await probeAppiumUrl(`http://127.0.0.1:${port}`)
  if (current.reachable) {
    return await getAppiumStatus(resolveExecutable)
  }

  const bin = resolveSystemAppium(resolveExecutable)
  if (!bin) {
    throw new Error('尚未安装 Appium，请先点击「一键安装 Appium」完成下载安装。')
  }

  const root = managedAppiumRoot()
  const resolvedSdk = sdkRoot ?? process.env.ANDROID_HOME ?? process.env.ANDROID_SDK_ROOT
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    APPIUM_HOME: join(root, '.appium'),
    ...(resolvedSdk ? { ANDROID_HOME: resolvedSdk, ANDROID_SDK_ROOT: resolvedSdk } : {}),
  }

  const child = spawn(bin, ['--address', '127.0.0.1', '--port', String(port)], {
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  serverChild = child
  child.on('exit', () => {
    if (serverChild === child) serverChild = null
  })

  const deadline = Date.now() + 15_000
  while (Date.now() < deadline) {
    const check = await probeAppiumUrl(`http://127.0.0.1:${port}`)
    if (check.reachable) {
      return await getAppiumStatus(resolveExecutable)
    }
    if (child.exitCode !== null) {
      throw new Error(`Appium 启动失败，进程已退出（退出码 ${child.exitCode}）`)
    }
    await new Promise((r) => setTimeout(r, 400))
  }
  throw new Error(`Appium 启动超时（127.0.0.1:${port} 15 秒内未就绪）`)
}

export async function stopAppiumServer(resolveExecutable?: (cmd: string) => string | null): Promise<AppiumStatus> {
  if (serverChild) {
    try {
      serverChild.kill('SIGTERM')
    } catch {
      // 子进程可能已自行退出，忽略结束信号错误
    }
    serverChild = null
  }
  return await getAppiumStatus(resolveExecutable)
}

export interface RunAppOptions {
  script: string
  appiumUrl: string
  deviceId: string
  capabilities?: Record<string, unknown>
  timeoutMs?: number
  variables?: Record<string, string>
  runId: string
  spawn: (spec: {
    signal?: AbortSignal
    argv: string[]
    cwd?: string
    stdio?: { stdin: 'ignore'; stdout: { maxBytes: number }; stderr: { maxBytes: number } }
    graceMs?: number
  }) => {
    done: Promise<{ exitCode: number | null; signal?: string | null }>
    collected?: { stdout?: { text?: string }; stderr?: { text?: string } }
  }
  resolveExecutable: (command: string) => Promise<string | null> | string | null
  artifactsRoot?: string
  signal?: AbortSignal
}

export interface AppOutcome {
  status: 'passed' | 'failed' | 'error'
  steps: AppStepResult[]
  assertions: AppAssertionResult[]
  error: string | null
  artifacts: string[]
  durationMs: number
}

function appRunnerPath(): string {
  return join(pluginRoot(), 'dist', 'runner', 'app.cjs')
}

async function collectAppArtifacts(jobDir: string, runId: string, declared: string[], root: string): Promise<string[]> {
  const targetDir = await prepareArtifactDir(root, 'runs', runId)
  const saved: string[] = []
  for (const item of declared) {
    if (!FILE_RE.test(item) || item.includes('..')) continue
    const source = join(jobDir, item)
    if (!existsSync(source)) continue
    const dest = join(targetDir, item)
    await mkdir(dirname(dest), { recursive: true })
    await cp(source, dest, { force: true })
    saved.push(item)
  }
  return saved
}

export async function runAppScriptProcess(options: RunAppOptions): Promise<AppOutcome> {
  const startedAt = Date.now()
  const root = options.artifactsRoot || artifactsRoot()
  const jobDir = join(root, 'jobs', `app-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`)
  await mkdir(jobDir, { recursive: true, mode: 0o700 })
  await chmod(jobDir, 0o700).catch(() => undefined)
  const jobPath = join(jobDir, 'job.json')
  await writeFile(
    jobPath,
    JSON.stringify({
      script: options.script,
      appiumUrl: options.appiumUrl,
      deviceId: options.deviceId,
      capabilities: options.capabilities ?? {},
      timeoutMs: options.timeoutMs ?? 60_000,
      outDir: jobDir,
    }),
    { encoding: 'utf8', mode: 0o600 },
  )
  await chmod(jobPath, 0o600).catch(() => undefined)

  const resolvedNode = await Promise.resolve(options.resolveExecutable('node')).catch(() => null)
  const nodeBin = typeof resolvedNode === 'string' && resolvedNode ? resolvedNode : process.execPath
  const runner = appRunnerPath()
  if (!existsSync(runner)) {
    return {
      status: 'error',
      steps: [],
      assertions: [],
      error: `缺少 APP 执行器产物 ${resolve(runner)}，请先执行 pnpm build`,
      artifacts: [],
      durationMs: Date.now() - startedAt,
    }
  }

  try {
    const handle = options.spawn({
      signal: options.signal,
      argv: [nodeBin, runner, jobPath],
      cwd: pluginRoot(),
      stdio: { stdin: 'ignore', stdout: { maxBytes: 64 * 1024 }, stderr: { maxBytes: 64 * 1024 } },
      graceMs: 5000,
    })
    const exit = await handle.done

    const resultPath = join(jobDir, 'result.json')
    if (!existsSync(resultPath)) {
      const stderr = handle.collected?.stderr?.text?.slice(-1000) ?? ''
      return {
        status: 'error',
        steps: [],
        assertions: [],
        error: `APP 执行器未写出 result.json（退出码 ${exit.exitCode ?? 'unknown'}）${stderr ? `：${stderr}` : ''}`,
        artifacts: [],
        durationMs: Date.now() - startedAt,
      }
    }
    let parsed: AppRunnerResult
    try {
      parsed = JSON.parse(await readFile(resultPath, 'utf8')) as AppRunnerResult
    } catch (parseErr) {
      return {
        status: 'error',
        steps: [],
        assertions: [],
        error: `APP 执行器输出的 result.json 解析失败：${parseErr instanceof Error ? parseErr.message : String(parseErr)}`,
        artifacts: [],
        durationMs: Date.now() - startedAt,
      }
    }
    const artifacts = await collectAppArtifacts(jobDir, options.runId, parsed.artifacts ?? [], root)
    return {
      status: parsed.status,
      steps: parsed.steps ?? [],
      assertions: parsed.assertions ?? [],
      error: parsed.error ?? null,
      artifacts,
      durationMs: parsed.durationMs ?? Date.now() - startedAt,
    }
  } finally {
    await rm(jobDir, { recursive: true, force: true }).catch(() => undefined)
  }
}
