/**
 * Web 自动化执行器（独立子进程）。
 *
 * 由 host 通过 ctx.subprocess.spawn 拉起：`node dist/runner/web.cjs <job.json>`。
 * 读取 job JSON（脚本源码/baseUrl/headless/browser/超时/输出目录），用 playwright-core 启动
 * Chromium（默认优先复用系统 Chrome）/ Firefox / WebKit 逐步执行脚本并收集证据；结果写 `<outDir>/result.json`。
 *
 * 脚本契约（TS 模块，default 导出函数）：
 *   export default async function ({ page, context, baseUrl, step, assert }) {
 *     await step('打开首页', async () => { await page.goto(baseUrl) })
 *     assert(await page.title() !== '', '标题不应为空')
 *   }
 */

import { createDecipheriv } from 'node:crypto'
import { lookup } from 'node:dns/promises'
import { isIP } from 'node:net'
import { execFileSync } from 'node:child_process'
import { copyFileSync, writeFileSync, readFileSync, unlinkSync, existsSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'
import vm from 'node:vm'
import {
  chromium,
  firefox,
  webkit,
  type Browser,
  type BrowserContext,
  type BrowserContextOptions,
  type Page,
} from 'playwright-core'
import { transformSync } from 'esbuild'
import { createSandboxBase, ensureDir, toMessage } from './shared.js'
import { sanitizeTraceZipBuffer } from '../shared/zip-redact.js'
import { checkTargetUrl, isLoopbackIp, isResolvedIpAllowed, type AllowlistRuleInput } from '../shared/target-url.js'

export interface WebRunnerJob {
  script: string
  baseUrl: string
  headless: boolean
  timeoutMs: number
  outDir: string
  variables?: Record<string, string>
  allowlist?: AllowlistRuleInput[]
  traceMode?: 'always' | 'on-failure' | 'on-first-retry'
  attempt?: number
  browser?: 'chromium' | 'firefox' | 'webkit'
  /** W6/W7：证据档位、录屏开关、登录态文件、设备模拟与实时输出目录。 */
  evidenceLevel?: 'standard' | 'minimal' | 'none'
  recordVideo?: boolean
  storageStatePath?: string
  deviceMode?: 'pc' | 'h5-webkit'
  viewportWidth?: number
  viewportHeight?: number
  liveDir?: string
}

export interface WebStepTiming {
  waitMs: number
  actionMs: number
  screenshotMs: number
}

export interface WebStepResult {
  name: string
  status: 'passed' | 'failed' | 'error'
  ms: number
  error: string | null
  actionKind?: string
  targetElement?: string
  beforeUrl?: string
  afterUrl?: string
  beforeScreenshot?: string | null
  afterScreenshot?: string | null
  timing?: WebStepTiming
  stepLogs?: string[]
}

export interface WebRunnerResult {
  status: 'passed' | 'failed' | 'error'
  steps: WebStepResult[]
  error: string | null
  artifacts: string[]
  videoArtifact?: string | null
  livePreviewArtifact?: string | null
  durationMs: number
  browser: string
  /** 本次执行是否实际发起过 http(s) 请求（含被白名单拦截的请求）。 */
  networkAccessed: boolean
}

type StepFn = <T>(name: string, fn: () => Promise<T> | T) => Promise<T>

/** 在受限 VM 沙箱中编译并加载用户/AI Web 脚本，禁止 child_process、fs、process.env 与代码生成逃逸。 */
export function loadSandboxedScript(source: string): (api: unknown) => Promise<void> {
  const compiled = transformSync(source, { loader: 'ts', format: 'cjs', target: 'node20' })
  const { mod, blockedRequire, sandbox } = createSandboxBase('page/context/baseUrl/variables/step/assert', {
    AbortController,
    AbortSignal,
  })
  sandbox.globalThis = sandbox
  const ctx = vm.createContext(sandbox, {
    name: 'testpilot-web-sandbox',
    codeGeneration: { strings: false, wasm: false },
  })
  const wrapped = `(function(exports, require, module) {\n${compiled.code}\n})`
  const script = new vm.Script(wrapped, { filename: 'web-script-sandbox.cjs' })
  const fn = script.runInContext(ctx, { timeout: 5_000 }) as (
    exports: Record<string, unknown>,
    require: (id: string) => never,
    module: { exports: Record<string, unknown> },
  ) => void
  fn(mod.exports, blockedRequire, mod)
  const entry = mod.exports.default ?? mod.exports
  if (typeof entry !== 'function') {
    throw new Error(
      '脚本必须是 default 导出的函数：export default async function ({ page, baseUrl, step, assert }) {…}',
    )
  }
  return entry as (api: unknown) => Promise<void>
}

async function capture(page: Page | null, outDir: string, name: string, fullPage = true): Promise<string | null> {
  if (!page) return null
  try {
    ensureDir(join(outDir, 'screenshots'))
    const relative = `screenshots/${name}.png`
    await page.screenshot({ path: join(outDir, relative), fullPage })
    return relative
  } catch {
    return null
  }
}

function hhmmss(): string {
  return new Date().toTimeString().slice(0, 8)
}

function describeArg(arg: unknown): string {
  if (typeof arg === 'string') return arg.slice(0, 120)
  if (arg && typeof arg === 'object') {
    const rec = arg as Record<string, unknown>
    if (typeof rec.name === 'string') return rec.name.slice(0, 120)
    if (typeof rec.url === 'string') return rec.url.slice(0, 120)
  }
  return ''
}

function writeLiveSnapshot(
  liveDir: string | undefined,
  outDir: string,
  shotRel: string | null,
  state: { stepIndex: number; stepName: string; status: string; url: string },
): void {
  if (!liveDir) return
  try {
    ensureDir(join(liveDir, 'screenshots'))
    if (shotRel) {
      const src = join(outDir, shotRel)
      if (existsSync(src)) copyFileSync(src, join(liveDir, 'screenshots', 'live.png'))
    }
    writeFileSync(
      join(liveDir, 'live-state.json'),
      JSON.stringify({ ...state, updatedAt: new Date().toISOString() }),
      'utf8',
    )
  } catch {
    /* 实时帧写入失败不影响脚本执行 */
  }
}

/** 轻量代理 Page 以记录当前步骤的动作类型、目标元素与日志，严格保持 Playwright 方法 this 绑定。 */
function wrapTrackedPage(
  rawPage: Page,
  onAction: (actionKind: string, target: string, logLine: string) => void,
): Page {
  const TRACKED = new Set([
    'goto',
    'click',
    'fill',
    'press',
    'check',
    'uncheck',
    'selectOption',
    'locator',
    'getByRole',
    'getByText',
    'getByLabel',
    'getByPlaceholder',
    'getByTestId',
  ])
  return new Proxy<Page>(rawPage, {
    get(target, prop) {
      const value = Reflect.get(target, prop, target)
      if (typeof value !== 'function') return value
      const name = String(prop)
      if (!TRACKED.has(name)) {
        return value.bind(target)
      }
      return (...args: unknown[]) => {
        try {
          const arg0 = describeArg(args[0])
          const arg1 = name === 'getByRole' ? describeArg(args[1]) : ''
          const detail = arg1 ? `${arg0}:${arg1}` : arg0
          if (name === 'locator' || name.startsWith('getBy')) {
            onAction('locate', `${name}(${detail})`, `${hhmmss()} · locate · ${name}(${detail})`)
          } else {
            onAction(name, detail, `${hhmmss()} · ${name}${detail ? ` · ${detail}` : ''}`)
          }
        } catch {
          /* 日志记录异常不影响执行 */
        }
        return value.apply(target, args)
      }
    },
    set(target, prop, val) {
      return Reflect.set(target, prop, val, target)
    },
  })
}

/** 执行一份 Web 脚本任务；任何失败都写 result.json 并返回结构，不向外抛错。 */
export async function runWebJob(job: WebRunnerJob): Promise<WebRunnerResult> {
  const startedAt = Date.now()
  const steps: WebStepResult[] = []
  const artifacts: string[] = []
  const evidenceLevel = job.evidenceLevel ?? 'standard'
  const wantStepShots = evidenceLevel === 'standard'
  const wantVideo = job.recordVideo ?? evidenceLevel === 'standard'
  const holder: { browser: Browser | null; context: BrowserContext | null; page: Page | null } = {
    browser: null,
    context: null,
    page: null,
  }
  let tracingStarted = false
  let networkAccessed = false
  let activeStepMeta: { actionKind: string; targetElement: string; logs: string[] } | null = null

  ensureDir(job.outDir)

  const secrets = Object.values(job.variables ?? {}).filter((v) => typeof v === 'string' && v.length >= 4)

  const step: StepFn = async (name, fn) => {
    const stepStartedAt = Date.now()
    const idx = steps.length + 1
    const pad = String(idx).padStart(2, '0')
    const currentPage = holder.page
    const beforeUrl = currentPage ? currentPage.url() || 'about:blank' : 'about:blank'
    const logs: string[] = [`${hhmmss()} · step-start · ${name}`]
    const stepMeta = { actionKind: 'action', targetElement: '', logs }
    activeStepMeta = stepMeta
    let screenshotMs = 0
    let actionMs = 0
    let waitMs = 0
    let beforeScreenshot: string | null = null
    let afterScreenshot: string | null = null

    if (wantStepShots && currentPage) {
      const s0 = Date.now()
      beforeScreenshot = await capture(currentPage, job.outDir, `step-${pad}-before`, false)
      screenshotMs += Date.now() - s0
      if (beforeScreenshot) artifacts.push(beforeScreenshot)
    }

    try {
      const a0 = Date.now()
      const value = await fn()
      actionMs = Date.now() - a0
      if (currentPage) {
        const w0 = Date.now()
        await currentPage.waitForLoadState('domcontentloaded', { timeout: 1500 }).catch(() => undefined)
        waitMs = Date.now() - w0
      }
      const afterUrl = currentPage ? currentPage.url() || beforeUrl : beforeUrl
      if (wantStepShots && currentPage) {
        const s1 = Date.now()
        afterScreenshot = await capture(currentPage, job.outDir, `step-${pad}-after`, false)
        screenshotMs += Date.now() - s1
        if (afterScreenshot) artifacts.push(afterScreenshot)
      }
      if (job.liveDir) {
        const liveRel =
          afterScreenshot ?? (currentPage ? await capture(currentPage, job.outDir, 'live', false) : null)
        writeLiveSnapshot(job.liveDir, job.outDir, liveRel, {
          stepIndex: idx,
          stepName: name,
          status: 'passed',
          url: afterUrl,
        })
      }
      const totalMs = Date.now() - stepStartedAt
      logs.push(`${hhmmss()} · step-end · passed (${totalMs}ms)`)
      steps.push({
        name,
        status: 'passed',
        ms: totalMs,
        error: null,
        actionKind: stepMeta.actionKind,
        targetElement: stepMeta.targetElement,
        beforeUrl,
        afterUrl,
        beforeScreenshot,
        afterScreenshot,
        timing: { waitMs, actionMs, screenshotMs },
        stepLogs: logs.slice(0, 100),
      })
      activeStepMeta = null
      return value
    } catch (error) {
      actionMs = Date.now() - stepStartedAt - screenshotMs
      if (actionMs < 0) actionMs = 0
      const errMsg = toMessage(error, secrets)
      const afterUrl = currentPage ? currentPage.url() || beforeUrl : beforeUrl
      if (wantStepShots && currentPage) {
        const s1 = Date.now()
        afterScreenshot = await capture(currentPage, job.outDir, `step-${pad}-after`, false)
        screenshotMs += Date.now() - s1
        if (afterScreenshot) artifacts.push(afterScreenshot)
      }
      if (job.liveDir) {
        writeLiveSnapshot(job.liveDir, job.outDir, afterScreenshot, {
          stepIndex: idx,
          stepName: name,
          status: 'failed',
          url: afterUrl,
        })
      }
      const totalMs = Date.now() - stepStartedAt
      logs.push(`${hhmmss()} · step-error · ${errMsg.slice(0, 240)}`)
      logs.push(`${hhmmss()} · step-end · failed (${totalMs}ms)`)
      steps.push({
        name,
        status: 'failed',
        ms: totalMs,
        error: errMsg,
        actionKind: stepMeta.actionKind,
        targetElement: stepMeta.targetElement,
        beforeUrl,
        afterUrl,
        beforeScreenshot,
        afterScreenshot,
        timing: { waitMs, actionMs, screenshotMs },
        stepLogs: logs.slice(0, 100),
      })
      activeStepMeta = null
      throw error
    }
  }

  const assert = (condition: unknown, message: string): void => {
    if (!condition) throw new Error(message)
  }

  const timeoutMs = Math.min(Math.max(job.timeoutMs || 60_000, 5_000), 300_000)
  let timer: NodeJS.Timeout | null = null

  const run = async (): Promise<WebRunnerResult> => {
    const entry = loadSandboxedScript(job.script)
    const browserKind =
      job.deviceMode === 'h5-webkit'
        ? 'webkit'
        : job.browser === 'firefox' || job.browser === 'webkit'
          ? job.browser
          : 'chromium'
    let launched: Browser
    try {
      launched =
        browserKind === 'firefox'
          ? await firefox.launch({ headless: job.headless })
          : browserKind === 'webkit'
            ? await webkit.launch({ headless: job.headless })
            : await chromium.launch({ channel: 'chrome', headless: job.headless })
    } catch (launchErr) {
      const msg = toMessage(launchErr, secrets)
      if (/Executable doesn't exist|Failed to launch|browserType\.launch/i.test(msg)) {
        throw new Error(
          `未找到 ${browserKind} 浏览器内核，请先在终端执行 npx playwright install ${browserKind}（原始错误：${msg}）`,
          { cause: launchErr },
        )
      }
      throw launchErr
    }
    holder.browser = launched
    const ctxOpts: BrowserContextOptions = {}
    if (job.storageStatePath && existsSync(job.storageStatePath)) {
      ctxOpts.storageState = job.storageStatePath
    }
    if (job.deviceMode === 'h5-webkit') {
      ctxOpts.viewport = { width: job.viewportWidth ?? 390, height: job.viewportHeight ?? 844 }
      ctxOpts.isMobile = true
      ctxOpts.hasTouch = true
      ctxOpts.deviceScaleFactor = 2
      ctxOpts.userAgent =
        'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1'
    } else if (job.viewportWidth && job.viewportHeight) {
      ctxOpts.viewport = { width: job.viewportWidth, height: job.viewportHeight }
    }

    if (wantVideo) {
      const videoDir = join(job.outDir, 'video')
      ensureDir(videoDir)
      const videoSize =
        job.deviceMode === 'h5-webkit'
          ? { width: job.viewportWidth ?? 390, height: job.viewportHeight ?? 844 }
          : { width: 1280, height: 720 }
      try {
        holder.context = await launched.newContext({ ...ctxOpts, recordVideo: { dir: videoDir, size: videoSize } })
        holder.page = await holder.context.newPage()
      } catch (vidErr) {
        const msg = toMessage(vidErr)
        if (holder.context) await holder.context.close().catch(() => undefined)
        holder.context = null
        holder.page = null
        if (/ffmpeg|Executable doesn't exist|recordVideo/i.test(msg)) {
          holder.context = await launched.newContext(ctxOpts)
          holder.page = await holder.context.newPage()
        } else {
          throw vidErr
        }
      }
    } else {
      holder.context = await launched.newContext(ctxOpts)
      holder.page = await holder.context.newPage()
    }
    const page = holder.page!
    const context = holder.context!
    page.setDefaultTimeout(Math.min(timeoutMs, 30_000))
    let navigationBlockedMessage: string | null = null
    const verifyNavUrl = async (rawUrl: string): Promise<string | null> => {
      if (!rawUrl || !/^https?:/i.test(rawUrl)) return null
      const check = checkTargetUrl(rawUrl, job.allowlist ?? [])
      if (!check.ok) return `Web 导航/重定向目的地（${rawUrl}）未在当前工作区白名单内，已拦截防绕过`
      let host: string
      try {
        host = new URL(rawUrl).hostname.replace(/^\[|\]$/g, '')
      } catch {
        // URL 格式校验已由上方 checkTargetUrl 处理，此处仅作防御性回退
        return null
      }
      if (!isLoopbackIp(host) && isIP(host) === 0) {
        let recs: Array<{ address: string }>
        try {
          recs = await lookup(host, { all: true })
        } catch (dnsErr) {
          return `Web 导航域名（${host}）DNS 解析失败，已拦截防重绑定绕过（${toMessage(dnsErr)}）`
        }
        if (recs.length === 0) {
          return `Web 导航域名（${host}）DNS 解析未返回有效地址，已拦截防重绑定绕过`
        }
        for (const rec of recs) {
          if (!isResolvedIpAllowed(rec.address, job.allowlist ?? [])) {
            return `Web 导航域名（${host}）解析至未授权 IP（${rec.address}），已拦截防绕过`
          }
        }
      }
      return null
    }
    await page.route('**/*', async (route) => {
      const req = route.request()
      if (/^https?:/i.test(req.url())) networkAccessed = true
      const resourceType = req.resourceType()
      if (req.isNavigationRequest() || resourceType === 'fetch' || resourceType === 'xhr') {
        const err = await verifyNavUrl(req.url())
        if (err) {
          if (req.isNavigationRequest()) {
            navigationBlockedMessage = err
          }
          await route.abort('blockedbyclient')
          return
        }
      }
      await route.continue()
    })
    const traceMode = job.traceMode ?? 'always'
    const shouldStartTrace = evidenceLevel !== 'none' && (traceMode !== 'on-first-retry' || (job.attempt ?? 0) >= 1)
    if (shouldStartTrace) {
      await context.tracing.start({ screenshots: true, snapshots: true, sources: false })
      tracingStarted = true
    }

    const trackedPage = wrapTrackedPage(page, (actionKind, target, logLine) => {
      if (!activeStepMeta) return
      if (actionKind !== 'locate' || activeStepMeta.actionKind === 'action') {
        activeStepMeta.actionKind = actionKind
      }
      if (target && !activeStepMeta.targetElement) activeStepMeta.targetElement = target
      else if (target && actionKind !== 'locate') activeStepMeta.targetElement = target
      if (activeStepMeta.logs.length < 95) activeStepMeta.logs.push(logLine)
    })

    await entry({
      page: trackedPage,
      context,
      baseUrl: job.baseUrl,
      variables: job.variables ?? {},
      step,
      assert,
    })

    if (navigationBlockedMessage) {
      throw new Error(navigationBlockedMessage)
    }
    const finalUrlErr = await verifyNavUrl(page.url())
    if (finalUrlErr) {
      throw new Error(finalUrlErr)
    }

    if (evidenceLevel !== 'none') {
      const finalShot = await capture(page, job.outDir, 'final', true)
      if (finalShot) artifacts.push(finalShot)
    }
    return {
      status: 'passed',
      steps,
      error: null,
      artifacts,
      durationMs: Date.now() - startedAt,
      browser: launched.version(),
      networkAccessed,
    }
  }

  try {
    const result = await Promise.race([
      run(),
      new Promise<WebRunnerResult>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`Web 执行超时（${timeoutMs}ms）`)), timeoutMs)
      }),
    ])
    return await finish(result, holder, tracingStarted, wantVideo, job, artifacts)
  } catch (error) {
    if (holder.page && evidenceLevel !== 'none') {
      const failureShot = await capture(holder.page, job.outDir, 'failure', true)
      if (failureShot) artifacts.push(failureShot)
    }
    return await finish(
      {
        status: /超时/.test(toMessage(error, secrets)) ? 'error' : 'failed',
        steps,
        error: toMessage(error, secrets),
        artifacts,
        durationMs: Date.now() - startedAt,
        browser: holder.browser ? holder.browser.version() : 'unknown',
        networkAccessed,
      },
      holder,
      tracingStarted,
      wantVideo,
      job,
      artifacts,
    )
  } finally {
    if (timer) clearTimeout(timer)
    if (holder.context) await holder.context.close().catch(() => undefined)
    if (holder.browser) await holder.browser.close().catch(() => undefined)
  }
}

async function finish(
  result: WebRunnerResult,
  holder: { browser: Browser | null; context: BrowserContext | null; page: Page | null },
  tracingStarted: boolean,
  wantVideo: boolean,
  job: WebRunnerJob,
  artifacts: string[],
): Promise<WebRunnerResult> {
  const ctx = holder.context
  if (ctx && tracingStarted) {
    try {
      const traceMode = job.traceMode ?? 'always'
      const keepTrace = traceMode === 'always' || result.status !== 'passed'
      if (!keepTrace) {
        await ctx.tracing.stop()
      } else {
        const tracePath = join(job.outDir, 'trace.zip')
        await ctx.tracing.stop({ path: tracePath })
        try {
          const secrets = Object.values(job.variables ?? {}).filter(Boolean)
          const rawZip = readFileSync(tracePath)
          const cleanZip = sanitizeTraceZipBuffer(rawZip, secrets)
          if (cleanZip !== rawZip) writeFileSync(tracePath, cleanZip)
        } catch {
          /* trace 脱敏失败不阻塞主流程 */
        }
        artifacts.push('trace.zip')
      }
    } catch {
      /* trace 失败不影响主结果 */
    }
  }
  const video = holder.page ? holder.page.video() : null
  if (ctx) {
    holder.context = null
    holder.page = null
    await ctx.close().catch(() => undefined)
  }
  let videoArtifact: string | null = null
  if (video) {
    try {
      const vPath = await video.path()
      if (vPath && existsSync(vPath) && statSync(vPath).size > 0) {
        const target = join(job.outDir, 'video', 'run.webm')
        ensureDir(join(job.outDir, 'video'))
        if (vPath !== target) copyFileSync(vPath, target)
        videoArtifact = 'video/run.webm'
        artifacts.push(videoArtifact)
      }
    } catch {
      /* 视频拷贝失败不影响主结果 */
    }
  }
  if (!videoArtifact && wantVideo) {
    const shotFiles = artifacts.filter((a) => /^screenshots\/step-\d{2}-(before|after)\.png$/.test(a)).sort()
    if (shotFiles.length > 0) {
      const ffmpegBin = existsSync('/opt/homebrew/bin/ffmpeg') ? '/opt/homebrew/bin/ffmpeg' : 'ffmpeg'
      try {
        ensureDir(join(job.outDir, 'video'))
        const concatFile = join(job.outDir, 'video', 'frames.txt')
        const lines = shotFiles.flatMap((rel) => [`file '${join(job.outDir, rel)}'`, 'duration 0.9'])
        lines.push(`file '${join(job.outDir, shotFiles[shotFiles.length - 1]!)}'`)
        writeFileSync(concatFile, lines.join('\n'), 'utf8')
        const mp4Path = join(job.outDir, 'video', 'run.mp4')
        execFileSync(
          ffmpegBin,
          ['-y', '-f', 'concat', '-safe', '0', '-i', concatFile, '-vf', 'pad=ceil(iw/2)*2:ceil(ih/2)*2', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', mp4Path],
          { stdio: 'ignore', timeout: 15_000 },
        )
        if (existsSync(mp4Path) && statSync(mp4Path).size > 0) {
          videoArtifact = 'video/run.mp4'
          artifacts.push(videoArtifact)
        }
      } catch {
        /* 兜底合成视频失败不影响主结果 */
      }
    }
  }
  result.videoArtifact = videoArtifact
  result.artifacts = [...new Set(artifacts)]
  try {
    writeFileSync(join(job.outDir, 'result.json'), JSON.stringify(result, null, 2), 'utf8')
  } catch {
    /* 结果文件写失败由 host 侧超时/缺失处理 */
  }
  return result
}

async function main(): Promise<void> {
  const jobPath = process.argv[2]
  const varsKeyHex = process.argv[3]
  if (!jobPath) {
    process.stderr.write('usage: node web.js <job.json> [varsKeyHex]\n')
    process.exitCode = 2
    return
  }
  let job: WebRunnerJob
  try {
    job = JSON.parse(readFileSync(jobPath, 'utf8')) as WebRunnerJob
  } catch (err) {
    process.stderr.write(`invalid job json (${jobPath}): ${toMessage(err)}\n`)
    process.exitCode = 2
    return
  }
  const varsPath = join(dirname(jobPath), 'vars.enc')
  if (varsKeyHex && existsSync(varsPath)) {
    try {
      const payload = JSON.parse(readFileSync(varsPath, 'utf8')) as { iv: string; tag: string; data: string }
      const key = Buffer.from(varsKeyHex, 'hex')
      const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(payload.iv, 'hex'))
      decipher.setAuthTag(Buffer.from(payload.tag, 'hex'))
      const decrypted = Buffer.concat([decipher.update(Buffer.from(payload.data, 'hex')), decipher.final()])
      job.variables = JSON.parse(decrypted.toString('utf8')) as Record<string, string>
    } catch (err) {
      try {
        unlinkSync(jobPath)
      } catch {
        /* 任务参数临时文件可能已清理，忽略删除异常 */
      }
      process.stderr.write(`failed to decrypt vars.enc (${varsPath}): ${toMessage(err)}\n`)
      process.exitCode = 2
      return
    } finally {
      try {
        unlinkSync(varsPath)
      } catch {
        /* 加密变量临时文件可能已清理，忽略删除异常 */
      }
    }
  }
  try {
    unlinkSync(jobPath)
  } catch {
    /* 任务参数临时文件可能已清理，忽略删除异常 */
  }
  const result = await runWebJob(job)
  process.exitCode = result.status === 'passed' ? 0 : 1
}

if (process.argv[1] && /web(\.c?js|\.ts)$/.test(process.argv[1])) {
  main().catch((err) => {
    process.stderr.write(`web-runner fatal: ${toMessage(err)}\n`)
    process.exitCode = 1
  })
}
