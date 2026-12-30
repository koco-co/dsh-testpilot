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
import { writeFileSync, readFileSync, unlinkSync, existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import vm from 'node:vm'
import { chromium, firefox, webkit, type Browser, type BrowserContext, type Page } from 'playwright-core'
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
}

export interface WebStepResult {
  name: string
  status: 'passed' | 'failed' | 'error'
  ms: number
  error: string | null
}

export interface WebRunnerResult {
  status: 'passed' | 'failed' | 'error'
  steps: WebStepResult[]
  error: string | null
  artifacts: string[]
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

async function capture(page: Page | null, outDir: string, name: string): Promise<string | null> {
  if (!page) return null
  try {
    ensureDir(join(outDir, 'screenshots'))
    const relative = `screenshots/${name}.png`
    await page.screenshot({ path: join(outDir, relative), fullPage: true })
    return relative
  } catch {
    return null
  }
}

/** 执行一份 Web 脚本任务；任何失败都写 result.json 并返回结构，不向外抛错。 */
export async function runWebJob(job: WebRunnerJob): Promise<WebRunnerResult> {
  const startedAt = Date.now()
  const steps: WebStepResult[] = []
  const artifacts: string[] = []
  let browser: Browser | null = null
  let context: BrowserContext | null = null
  let page: Page | null = null
  let tracingStarted = false
  let networkAccessed = false

  ensureDir(job.outDir)

  const secrets = Object.values(job.variables ?? {}).filter((v) => typeof v === 'string' && v.length >= 4)

  const step: StepFn = async (name, fn) => {
    const stepStartedAt = Date.now()
    try {
      const value = await fn()
      steps.push({ name, status: 'passed', ms: Date.now() - stepStartedAt, error: null })
      return value
    } catch (error) {
      steps.push({ name, status: 'failed', ms: Date.now() - stepStartedAt, error: toMessage(error, secrets) })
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
    const browserKind = job.browser === 'firefox' || job.browser === 'webkit' ? job.browser : 'chromium'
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
    browser = launched
    context = await browser.newContext()
    page = await context.newPage()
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
    const shouldStartTrace = traceMode !== 'on-first-retry' || (job.attempt ?? 0) >= 1
    if (shouldStartTrace) {
      await context.tracing.start({ screenshots: true, snapshots: true, sources: false })
      tracingStarted = true
    }

    await entry({
      page,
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

    const finalShot = await capture(page, job.outDir, 'final')
    if (finalShot) artifacts.push(finalShot)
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
    return await finish(result, context, tracingStarted, job, artifacts)
  } catch (error) {
    if (page) {
      const failureShot = await capture(page, job.outDir, 'failure')
      if (failureShot) artifacts.push(failureShot)
    }
    return await finish(
      {
        status: /超时/.test(toMessage(error, secrets)) ? 'error' : 'failed',
        steps,
        error: toMessage(error, secrets),
        artifacts,
        durationMs: Date.now() - startedAt,
        browser: browser ? (browser as Browser).version() : 'unknown',
        networkAccessed,
      },
      context,
      tracingStarted,
      job,
      artifacts,
    )
  } finally {
    if (timer) clearTimeout(timer)
    if (browser) await (browser as Browser).close().catch(() => undefined)
  }
}

async function finish(
  result: WebRunnerResult,
  context: BrowserContext | null,
  tracingStarted: boolean,
  job: WebRunnerJob,
  artifacts: string[],
): Promise<WebRunnerResult> {
  if (context && tracingStarted) {
    try {
      const traceMode = job.traceMode ?? 'always'
      const keepTrace = traceMode === 'always' || result.status !== 'passed'
      if (!keepTrace) {
        await context.tracing.stop()
      } else {
        const tracePath = join(job.outDir, 'trace.zip')
        await context.tracing.stop({ path: tracePath })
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
