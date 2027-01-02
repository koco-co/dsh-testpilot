/**
 * host 侧 Web 执行编排：准备任务、spawn runner 子进程、回收结果与证据文件。
 *
 * runner 是独立 node 进程（dist/runner/web.cjs），通过 ctx.subprocess.spawn 拉起；
 * 证据落盘到 artifactsRoot()/runs/<runId>/，由 /tp/api/artifacts 路由按只读方式提供。
 */

import { createCipheriv, randomBytes } from 'node:crypto'
import { chmod, cp, mkdir, readdir, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { toErrorMessage } from '../shared/utils.js'
import type { AllowlistRuleInput } from '../shared/target-url.js'

export interface WebStepOutcome {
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
  timing?: { waitMs: number; actionMs: number; screenshotMs: number }
  stepLogs?: string[]
}

export interface WebOutcome {
  status: 'passed' | 'failed' | 'error' | 'canceled'
  steps: WebStepOutcome[]
  error: string | null
  artifacts: string[]
  videoArtifact?: string | null
  livePreviewArtifact?: string | null
  durationMs: number
  browser: string
  /** 本次执行是否实际发起过 http(s) 请求。 */
  networkAccessed?: boolean
}

export interface WebSpawnSpecLike {
  signal?: AbortSignal
  argv: readonly string[]
  cwd?: string
  stdio?: unknown
  graceMs?: number
}

export interface WebSpawnHandleLike {
  done: Promise<{ exitCode: number | null }>
  collected: {
    stdout?: { text: string }
    stderr?: { text: string }
  }
}

export type WebSpawnFn = (spec: WebSpawnSpecLike) => WebSpawnHandleLike

export interface RunWebOptions {
  script: string
  baseUrl: string
  variables: Record<string, string>
  headless: boolean
  timeoutMs: number
  runId: string
  spawn: WebSpawnFn
  resolveExecutable: (command: string) => Promise<string>
  /** 本次运行的产物根目录（#122 由宿主按工作区解析）；缺省回退全局缓存目录。 */
  artifactsRoot?: string
  allowlist?: AllowlistRuleInput[]
  signal?: AbortSignal
  /** Trace 录制与保留策略（#448）：always（默认）/ on-failure / on-first-retry。 */
  traceMode?: 'always' | 'on-failure' | 'on-first-retry'
  /** 第几次尝试（0 表示首次，>=1 表示重试）。 */
  attempt?: number
  /** 目标浏览器内核（#460，默认 chromium）。 */
  browser?: 'chromium' | 'firefox' | 'webkit'
  /** W6/W7：证据档位、录屏开关、登录态文件路径、设备模拟与视口。 */
  evidenceLevel?: 'standard' | 'minimal' | 'none'
  recordVideo?: boolean
  storageStatePath?: string
  deviceMode?: 'pc' | 'h5-webkit'
  viewportWidth?: number
  viewportHeight?: number
}

const RUN_ID_RE = /^RUN-\d{3,}$/
const FILE_RE = /^[A-Za-z0-9._/-]+$/

/** 旧版全局产物目录（不读环境变量）：历史运行记录继续从这里只读兼容（#122）。 */
export function legacyArtifactsRoot(): string {
  return join(homedir(), '.cache', 'dsh-testpilot', 'artifacts')
}

/** 全局产物目录：`TP_ARTIFACTS_DIR` 覆盖，否则旧版缓存目录。 */
export function artifactsRoot(): string {
  return process.env.TP_ARTIFACTS_DIR || legacyArtifactsRoot()
}

/**
 * 创建产物目录并做真实路径校验（#122）：解析后的目录必须落在 `root` 之内，
 * 防止 `../` 或符号链接把产物写到工作区之外。越界抛错，由调用方转换成明确提示。
 */
export async function prepareArtifactDir(root: string, ...segments: string[]): Promise<string> {
  const base = resolve(root)
  const target = resolve(base, ...segments)
  if (target !== base && !target.startsWith(base + sep)) throw new Error(`产物目录越界：${target} 不在 ${base} 之内`)
  await mkdir(target, { recursive: true, mode: 0o700 })
  const [realBase, realTarget] = await Promise.all([realpath(base), realpath(target)])
  if (realTarget !== realBase && !realTarget.startsWith(realBase + sep))
    throw new Error(`产物目录越界：${realTarget} 不在 ${realBase} 之内`)
  return realTarget
}

/**
 * 创建产物目录并做一次真实写入探针（#122 返修）：只读挂载、权限不足、
 * 配额耗尽都要在开跑前暴露，避免跑完才发现证据没落盘。
 */
export async function probeWritableDir(root: string, ...segments: string[]): Promise<string> {
  let dir: string
  try {
    dir = await prepareArtifactDir(root, ...segments)
  } catch (error) {
    throw new Error(`无法创建产物目录：${toErrorMessage(error)}`, { cause: error })
  }
  const probe = join(dir, `.tp-write-probe-${process.pid}-${Date.now()}`)
  try {
    await writeFile(probe, 'ok', { encoding: 'utf8', mode: 0o600 })
  } catch (error) {
    throw new Error(`产物目录不可写：${dir}（${toErrorMessage(error)}）`, { cause: error })
  } finally {
    await rm(probe, { force: true }).catch(() => undefined)
  }
  return dir
}

/** 运行日志（run.json）与证据同目录留存，便于在工作区里直接翻查一次运行。 */
export async function writeRunLog(root: string, runId: string, payload: unknown): Promise<string> {
  const dir = await prepareArtifactDir(root, 'runs', runId)
  const file = join(dir, 'run.json')
  await writeFile(file, JSON.stringify(payload, null, 2), { encoding: 'utf8', mode: 0o600 })
  return file
}

/** dist/host/index.js → 仓库根目录（bundle 内 import.meta.url 指向产物位置）。 */
export function pluginRoot(): string {
  const here = dirname(fileURLToPath(import.meta.url))
  return resolve(here, '..', '..')
}

function runnerPath(): string {
  return join(pluginRoot(), 'dist', 'runner', 'web.cjs')
}

/** 把一次 Web 运行的结果与证据搬进持久目录，返回相对 run 目录的证据列表。 */
async function collectArtifacts(jobDir: string, runId: string, declared: string[], root: string): Promise<string[]> {
  const targetDir = await prepareArtifactDir(root, 'runs', runId)
  const saved: string[] = []
  for (const item of declared) {
    if (!FILE_RE.test(item) || item.includes('..')) continue
    const source = join(jobDir, item)
    if (!existsSync(source)) continue
    const destination = join(targetDir, item)
    await mkdir(dirname(destination), { recursive: true })
    await cp(source, destination, { force: true })
    saved.push(item)
  }
  return saved
}

/** 解析 /tp/api/artifacts/<runId>/<file...>；越界返回 null。 */
export function resolveArtifact(runId: string, pathPart: string, roots: string[] = [artifactsRoot()]): string | null {
  if (!RUN_ID_RE.test(runId)) return null
  if (!pathPart || !FILE_RE.test(pathPart) || pathPart.includes('..')) return null
  for (const root of roots) {
    const base = join(root, 'runs', runId)
    const target = resolve(base, pathPart)
    if (target !== base && !target.startsWith(base + sep)) continue
    if (existsSync(target)) return target
  }
  return null
}

/** 清理宿主崩溃/强杀后残留的 jobs 临时目录（#152）。 */
export async function cleanupStaleWebJobs(roots: string[] = [artifactsRoot()]): Promise<number> {
  let removed = 0
  for (const root of new Set(roots.filter(Boolean))) {
    const jobsDir = join(root, 'jobs')
    if (!existsSync(jobsDir)) continue
    try {
      const entries = await readdir(jobsDir)
      for (const entry of entries) {
        if (!entry.startsWith('job-')) continue
        await rm(join(jobsDir, entry), { recursive: true, force: true }).catch(() => undefined)
        removed += 1
      }
    } catch {
      // 残留作业目录清理失败不阻断宿主启动，下次启动会再次尝试
    }
  }
  return removed
}

/** 执行一个 Web 脚本任务；失败也会返回结构化结果（不抛错）。 */
export async function runWebScript(options: RunWebOptions): Promise<WebOutcome> {
  const startedAt = Date.now()
  const root = options.artifactsRoot || artifactsRoot()
  const jobDir = join(root, 'jobs', `job-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`)
  const liveDir = await prepareArtifactDir(root, 'runs', options.runId).catch(() => undefined)
  await mkdir(jobDir, { recursive: true, mode: 0o700 })
  await chmod(jobDir, 0o700).catch(() => undefined)
  const jobPath = join(jobDir, 'job.json')
  // job.json 不包含任何环境变量/secret 明文；仅存 0o600
  await writeFile(
    jobPath,
    JSON.stringify({
      script: options.script,
      baseUrl: options.baseUrl,
      headless: options.headless,
      timeoutMs: options.timeoutMs,
      outDir: jobDir,
      allowlist: options.allowlist ?? [],
      traceMode: options.traceMode ?? 'always',
      attempt: options.attempt ?? 0,
      browser: options.browser ?? 'chromium',
      evidenceLevel: options.evidenceLevel ?? 'standard',
      recordVideo: options.recordVideo ?? (options.evidenceLevel ?? 'standard') === 'standard',
      ...(options.storageStatePath ? { storageStatePath: options.storageStatePath } : {}),
      ...(options.deviceMode ? { deviceMode: options.deviceMode } : {}),
      ...(options.viewportWidth ? { viewportWidth: options.viewportWidth } : {}),
      ...(options.viewportHeight ? { viewportHeight: options.viewportHeight } : {}),
      ...(liveDir ? { liveDir } : {}),
    }),
    { encoding: 'utf8', mode: 0o600 },
  )
  await chmod(jobPath, 0o600).catch(() => undefined)

  // 变量（含 secret）用一次性随机 AES-256-GCM 密钥加密落盘（0o600），密钥仅通过 argv 传给子进程，磁盘不留明文
  const varsKey = randomBytes(32)
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', varsKey, iv)
  const encrypted = Buffer.concat([cipher.update(JSON.stringify(options.variables ?? {}), 'utf8'), cipher.final()])
  const authTag = cipher.getAuthTag()
  const varsPath = join(jobDir, 'vars.enc')
  await writeFile(
    varsPath,
    JSON.stringify({
      iv: iv.toString('hex'),
      tag: authTag.toString('hex'),
      data: encrypted.toString('hex'),
    }),
    { encoding: 'utf8', mode: 0o600 },
  )
  await chmod(varsPath, 0o600).catch(() => undefined)

  try {
    const nodeExe = await options.resolveExecutable('node')
    const handle = options.spawn({
      signal: options.signal,
      argv: [nodeExe, runnerPath(), jobPath, varsKey.toString('hex')],
      cwd: pluginRoot(),
      stdio: {
        stdin: 'ignore',
        stdout: { maxBytes: 64 * 1024 },
        stderr: { maxBytes: 64 * 1024 },
      },
      graceMs: 5000,
    })
    const outcome = await handle.done
    if (options.signal?.aborted) {
      return {
        status: 'canceled',
        steps: [],
        error: '执行已取消',
        artifacts: [],
        durationMs: Date.now() - startedAt,
        browser: 'unknown',
        networkAccessed: false,
      }
    }
    const resultPath = join(jobDir, 'result.json')

    if (!existsSync(resultPath)) {
      const stderr = handle.collected?.stderr?.text?.slice(-2000) ?? ''
      const stdout = handle.collected?.stdout?.text?.slice(-1000) ?? ''
      return {
        status: 'error',
        steps: [],
        error: `runner 未产出结果（exit=${String(outcome.exitCode)}）${stderr || stdout ? `：${stderr || stdout}` : ''}`,
        artifacts: [],
        durationMs: Date.now() - startedAt,
        browser: 'unknown',
        networkAccessed: false,
      }
    }

    const raw = JSON.parse(await readFile(resultPath, 'utf8')) as WebOutcome
    const traceMode = options.traceMode ?? 'always'
    const dropTrace =
      (traceMode === 'on-failure' && raw.status === 'passed') ||
      (traceMode === 'on-first-retry' && (options.attempt ?? 0) === 0)
    const filteredArtifacts = dropTrace ? (raw.artifacts ?? []).filter((a) => a !== 'trace.zip') : (raw.artifacts ?? [])
    const saved = await collectArtifacts(jobDir, options.runId, filteredArtifacts, root)
    return { ...raw, artifacts: saved, networkAccessed: raw.networkAccessed === true }
  } catch (error) {
    return {
      status: 'error',
      steps: [],
      error: toErrorMessage(error),
      artifacts: [],
      durationMs: Date.now() - startedAt,
      browser: 'unknown',
      networkAccessed: false,
    }
  } finally {
    await rm(jobDir, { recursive: true, force: true }).catch(() => undefined)
  }
}

export interface WebCodegenOutcome {
  ok: boolean
  source: string
  rawSource: string
  empty: boolean
  error?: string
}

/** 将 `playwright-core codegen --target=javascript` 的原始输出转为 TestPilot 标准脚本模板。 */
export function convertCodegenToTestPilotScript(rawJs: string, baseUrl?: string): string {
  const normalizedBase = (baseUrl ?? '').trim().replace(/\/+$/, '')
  const skipPatterns = [
    /^const\s+\{\s*chromium\b/,
    /^import\s+/,
    /^\(async\s*\(\)\s*=>\s*\{/,
    /^\}\)\(\);?$/,
    /^const\s+browser\s*=\s*await\s+chromium\.launch\b/,
    /^const\s+context\s*=\s*await\s+browser\.newContext\b/,
    /^const\s+page\s*=\s*await\s+context\.newPage\b/,
    /^await\s+context\.close\(\);?$/,
    /^await\s+browser\.close\(\);?$/,
    /^\/\/\s*-{5,}/,
  ]
  const actionLines: string[] = []
  for (const rawLine of rawJs.split(/\r?\n/)) {
    const trimmed = rawLine.trim()
    if (!trimmed) continue
    if (skipPatterns.some((re) => re.test(trimmed))) continue
    let line = trimmed
    if (normalizedBase) {
      const escaped = normalizedBase.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      line = line.replace(
        new RegExp(`page\\.goto\\((['"])${escaped}([^'"]*)\\1`, 'g'),
        (_, _q: string, rest: string) => (rest ? `page.goto(baseUrl + ${JSON.stringify(rest)}` : 'page.goto(baseUrl'),
      )
    }
    actionLines.push(line)
  }
  if (actionLines.length === 0) return ''
  const indented = actionLines.map((line) => `    ${line}`).join('\n')
  return [
    'export default async function ({ page, baseUrl, step, assert }) {',
    "  await step('录制步骤', async () => {",
    indented,
    '  })',
    '}',
    '',
  ].join('\n')
}

function resolvePlaywrightCliPath(): string | null {
  const candidates = [
    join(pluginRoot(), 'node_modules', 'playwright-core', 'cli.js'),
    join(process.cwd(), 'node_modules', 'playwright-core', 'cli.js'),
  ]
  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate
  }
  return null
}

/** 唤起本机 `playwright-core codegen` 录制窗口并在关闭浏览器后读取转换脚本。 */
export async function runWebCodegen(
  spawn: WebSpawnFn,
  nodeExecutable: string,
  options: {
    url: string
    baseUrl?: string
    timeoutMs?: number
    artifactsDir?: string
  },
): Promise<WebCodegenOutcome> {
  const cliPath = resolvePlaywrightCliPath()
  if (!cliPath) {
    return {
      ok: false,
      source: '',
      rawSource: '',
      empty: true,
      error: '未找到本机 playwright-core CLI，请确认已安装依赖（pnpm install）',
    }
  }
  const root = options.artifactsDir ?? artifactsRoot()
  const jobDir = join(root, 'jobs', `codegen-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`)
  const outPath = join(jobDir, 'recorded.js')
  const timeoutMs = Math.min(Math.max(options.timeoutMs ?? 10 * 60_000, 10_000), 15 * 60_000)
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    await mkdir(jobDir, { recursive: true, mode: 0o700 })
    const handle = spawn({
      signal: controller.signal,
      argv: [
        nodeExecutable,
        cliPath,
        'codegen',
        '--channel=chrome',
        '--target=javascript',
        '--output',
        outPath,
        options.url,
      ],
      cwd: pluginRoot(),
      stdio: {
        stdin: 'ignore',
        stdout: { maxBytes: 64 * 1024 },
        stderr: { maxBytes: 64 * 1024 },
      },
      graceMs: 3000,
    })
    const outcome = await handle.done
    if (controller.signal.aborted) {
      return { ok: false, source: '', rawSource: '', empty: true, error: '录制超时，已自动结束录制窗口' }
    }
    const rawSource = existsSync(outPath) ? await readFile(outPath, 'utf8') : ''
    const source = convertCodegenToTestPilotScript(rawSource, options.baseUrl)
    if (!source && outcome.exitCode !== 0) {
      const stderr = handle.collected?.stderr?.text?.slice(-1000) ?? ''
      return {
        ok: false,
        source: '',
        rawSource,
        empty: true,
        error: `Playwright 录制器退出异常（exit=${String(outcome.exitCode)}）${stderr ? `：${stderr}` : ''}`,
      }
    }
    return { ok: true, source, rawSource, empty: !source }
  } catch (error) {
    return { ok: false, source: '', rawSource: '', empty: true, error: toErrorMessage(error) }
  } finally {
    clearTimeout(timer)
    await rm(jobDir, { recursive: true, force: true }).catch(() => undefined)
  }
}

/** 生成受控版 Web 智能探索巡检脚本（限定步数与同源跳转，捕获 console/pageerror/HTTP>=400/横向溢出/白屏）。 */
export function buildControlledExploreScript(maxSteps: number): string {
  const safeMax = Math.min(Math.max(Math.round(maxSteps), 1), 20)
  return [
    'export default async function ({ page, baseUrl, step, assert }) {',
    `  const MAX_STEPS = ${safeMax}`,
    '  const findings = []',
    "  page.on('console', (msg) => { if (msg.type() === 'error') findings.push('console_error: ' + msg.text().slice(0, 160)) })",
    "  page.on('pageerror', (err) => { findings.push('page_error: ' + String(err?.message || err).slice(0, 160)) })",
    "  page.on('response', (res) => { if (res.status() >= 400) findings.push('http_' + res.status() + ': ' + res.url().slice(0, 160)) })",
    '  const origin = new URL(baseUrl).origin',
    '  const queue = [baseUrl]',
    '  const visited = new Set()',
    '  while (queue.length > 0 && visited.size < MAX_STEPS) {',
    '    const nextUrl = queue.shift()',
    '    if (!nextUrl || visited.has(nextUrl)) continue',
    '    visited.add(nextUrl)',
    '    await step(`巡检页面 ${visited.size}/${MAX_STEPS}: ${nextUrl}`, async () => {',
    "      await page.goto(nextUrl, { waitUntil: 'domcontentloaded', timeout: 15000 })",
    '      await page.waitForTimeout(300)',
    '      const check = await page.evaluate(() => {',
    '        const textLen = (document.body?.innerText || "").trim().length',
    '        const overflow = document.documentElement.scrollWidth > window.innerWidth + 2',
    '        const links = Array.from(document.querySelectorAll("a[href]")).map((a) => a.href).filter(Boolean)',
    '        return { textLen, overflow, links: links.slice(0, 20) }',
    '      })',
    "      if (check.textLen === 0) findings.push('blank_page: ' + nextUrl)",
    "      if (check.overflow) findings.push('layout_overflow: ' + nextUrl)",
    '      for (const href of check.links) {',
    '        try {',
    '          const u = new URL(href)',
    '          if (u.origin === origin && !visited.has(u.href) && queue.length < MAX_STEPS * 2) queue.push(u.href)',
    '        } catch {}',
    '      }',
    '    })',
    '  }',
    "  await step('巡检汇总断言', async () => {",
    '    assert(findings.length === 0, `受控巡检发现 ${findings.length} 项异常：${findings.slice(0, 8).join(" | ")}`)',
    '  })',
    '}',
    '',
  ].join('\n')
}
