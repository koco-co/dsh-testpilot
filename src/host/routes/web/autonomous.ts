/**
 * Web 自动化：自主测试任务（WTASK-###）、实时执行现场（WRUN-###）、
 * 暂停/继续/停止控制、页面+API 交叉核对与一键转自动化用例草稿（W3 / W4 / W5）。
 */

import { existsSync } from 'node:fs'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { chromium, webkit, type BrowserContext, type Page } from 'playwright-core'
import { z } from 'zod'
import {
  webAutoTaskCreate,
  webAutoTaskPatch,
  type Run,
  type TestPoint,
  type WebAutoRun,
  type WebAutoTask,
  type WebScript,
} from '../../../shared/entities.js'
import { checkTargetUrl, type AllowlistRuleInput } from '../../../shared/target-url.js'
import { toErrorMessage } from '../../../shared/utils.js'
import { cronNext } from '../../core/cron.js'
import {
  DEFAULT_PROJECT_ID,
  HttpError,
  assertHumanUiAction,
  checkTargetUrlStrict,
  createdByOf,
  getWorkspaceSecurityConfig,
  nowIso,
  readJson,
  send,
} from '../../core/http.js'
import { defineRoute } from '../../core/router.js'
import type { RouteContext } from '../../core/route-context.js'
import { collect, nextEntityId } from '../../core/storage.js'
import { resolveLoginStatePath } from './login-states.js'

const DESTRUCTIVE_PATH_RE = /\/api\/dev\/reset(?:[/?#]|$)/i

const controlBodySchema = z.object({
  action: z.enum(['pause', 'resume', 'stop']),
})

const planOutputSchema = z.object({
  summary: z.string().max(1000).default(''),
  cleanupPlan: z.array(z.string().max(300)).max(10).default([]),
  scenarios: z
    .array(
      z.object({
        id: z.string().max(40).default(''),
        title: z.string().min(1).max(160),
        expected: z.string().max(500).default(''),
        action: z.enum(['goto', 'click', 'fill', 'assertText', 'scroll', 'inspect']).default('inspect'),
        target: z.string().max(300).default(''),
        value: z.string().max(300).default(''),
        path: z.string().max(300).default(''),
      }),
    )
    .min(1)
    .max(20),
})

const verifyOutputSchema = z.object({
  summary: z.string().max(2000).default(''),
  results: z
    .array(
      z.object({
        id: z.string().max(40).default(''),
        title: z.string().min(1).max(160),
        expected: z.string().max(500).default(''),
        actualPage: z.string().max(800).default(''),
        actualApi: z.string().max(800).default(''),
        crossCheck: z.enum(['match', 'mismatch', 'unverified']).default('unverified'),
        status: z.enum(['passed', 'failed']).default('passed'),
        stepIndex: z.number().int().min(0).default(0),
        reason: z.string().max(600).default(''),
      }),
    )
    .default([]),
  findings: z
    .array(
      z.object({
        severity: z.enum(['high', 'medium', 'low']).default('low'),
        kind: z.enum(['ui', 'api', 'console', 'cross-check']).default('ui'),
        title: z.string().min(1).max(200),
        detail: z.string().max(1000).default(''),
        stepIndex: z.number().int().min(0).optional(),
      }),
    )
    .default([]),
})

interface CapturedApiRecord {
  method: string
  url: string
  status: number
  excerpt: string
  at: string
  stepIndex: number
}

interface AutoRunControlState {
  paused: boolean
  stopped: boolean
  prevPhase: WebAutoRun['phase']
  controller: AbortController
  wake: Array<() => void>
}

const autoRunControls = new Map<string, AutoRunControlState>()

function notifyWaiters(ctrl: AutoRunControlState): void {
  const waiters = ctrl.wake.splice(0, ctrl.wake.length)
  for (const fn of waiters) fn()
}

async function waitIfPaused(ctrl: AutoRunControlState, timeoutMs = 180_000): Promise<void> {
  if (!ctrl.paused || ctrl.stopped || ctrl.controller.signal.aborted) return
  const deadline = Date.now() + timeoutMs
  while (ctrl.paused && !ctrl.stopped && !ctrl.controller.signal.aborted && Date.now() < deadline) {
    await new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, 1000)
      ctrl.wake.push(() => {
        clearTimeout(timer)
        resolve()
      })
    })
  }
}

function validateCronOrThrow(cron: string): string {
  const trimmed = cron.trim()
  if (!trimmed) throw new HttpError(422, '启用定时调度时必须填写 5 段 cron 表达式')
  try {
    cronNext(trimmed)
  } catch (err) {
    throw new HttpError(422, `cron 表达式无效：${toErrorMessage(err)}`)
  }
  return trimmed
}

function resolveViewport(
  deviceMode: 'pc' | 'h5-webkit',
  explicitWidth: number | undefined,
  explicitHeight: number | undefined,
): { viewportWidth: number; viewportHeight: number } {
  if (deviceMode === 'h5-webkit') {
    return {
      viewportWidth: explicitWidth ?? 390,
      viewportHeight: explicitHeight ?? 844,
    }
  }
  return {
    viewportWidth: explicitWidth ?? 1440,
    viewportHeight: explicitHeight ?? 900,
  }
}

function joinTargetUrl(baseUrl: string, entryPath: string): string {
  const base = baseUrl.trim().replace(/\/+$/, '')
  const ep = entryPath.trim()
  if (!ep || ep === '/') return `${base}/`
  if (/^https?:\/\//i.test(ep)) return ep
  return `${base}${ep.startsWith('/') ? ep : `/${ep}`}`
}

async function readPageSummary(page: Page) {
  return page
    .evaluate(() => {
      const isVisible = (el: Element): boolean => {
        const rect = el.getBoundingClientRect()
        return rect.width > 0 && rect.height > 0
      }
      const headings = Array.from(document.querySelectorAll('h1, h2, h3'))
        .filter(isVisible)
        .map((el) => (el.textContent || '').trim().slice(0, 80))
        .filter(Boolean)
        .slice(0, 12)
      const links = Array.from(document.querySelectorAll('a[href]'))
        .filter(isVisible)
        .map((el) => ({
          text: (el.textContent || '').trim().slice(0, 40),
          href: el.getAttribute('href') || '',
        }))
        .filter((l) => l.text || l.href)
        .slice(0, 20)
      const buttons = Array.from(document.querySelectorAll('button, [role="button"]'))
        .filter(isVisible)
        .map((el) => ((el as HTMLElement).innerText || el.getAttribute('aria-label') || '').trim().slice(0, 40))
        .filter(Boolean)
        .slice(0, 20)
      const inputs = Array.from(document.querySelectorAll('input, textarea'))
        .filter(isVisible)
        .map((el) => {
          const inp = el as HTMLInputElement
          return {
            type: inp.type || 'text',
            name: inp.name || '',
            placeholder: inp.placeholder || '',
          }
        })
        .slice(0, 12)
      const textExcerpt = (document.body?.innerText || '').replace(/\s+/g, ' ').trim().slice(0, 1200)
      return { url: location.href, title: document.title || '', headings, links, buttons, inputs, textExcerpt }
    })
    .catch(() => ({
      url: page.url(),
      title: '',
      headings: [] as string[],
      links: [] as Array<{ text: string; href: string }>,
      buttons: [] as string[],
      inputs: [] as Array<{ type: string; name: string; placeholder: string }>,
      textExcerpt: '',
    }))
}

async function saveLiveFrame(page: Page, screenshotsDir: string, stepFile?: string): Promise<boolean> {
  try {
    const buf = await page.screenshot({ fullPage: false, timeout: 10_000 })
    await writeFile(join(screenshotsDir, 'live.png'), buf)
    if (stepFile) {
      await writeFile(join(screenshotsDir, stepFile), buf)
    }
    return true
  } catch {
    return false
  }
}

function escapeTsString(value: string): string {
  return JSON.stringify(value)
}

function buildConvertedPlaywrightSource(autoRun: WebAutoRun, targetBaseUrl: string): string {
  const lines: string[] = [
    'export default async function ({ page, baseUrl, step, assert }) {',
    `  const origin = baseUrl || ${escapeTsString(targetBaseUrl)}`,
  ]
  const scenarios = autoRun.plannedScenarios ?? []
  const results = autoRun.testPointResults ?? []
  if (scenarios.length === 0) {
    lines.push("  await step('打开首页并校验加载', async () => {")
    lines.push('    await page.goto(origin)')
    lines.push("    const text = (await page.locator('body').innerText()).trim()")
    lines.push("    assert(text.length > 0, '页面正文应非空')")
    lines.push('  })')
  } else {
    scenarios.slice(0, 10).forEach((sc, idx) => {
      const title = String(sc.title || `步骤 ${idx + 1}`).slice(0, 80)
      const action = String(sc.action || 'inspect')
      const pathVal = String(sc.path || '')
      const target = String(sc.target || '')
      const val = String(sc.value || '')
      lines.push(`  await step(${escapeTsString(title)}, async () => {`)
      if (action === 'goto' && pathVal) {
        const expr = /^https?:\/\//i.test(pathVal)
          ? escapeTsString(pathVal)
          : `origin.replace(/\\/+$/, '') + ${escapeTsString(pathVal.startsWith('/') ? pathVal : `/${pathVal}`)}`
        lines.push(`    await page.goto(${expr}, { waitUntil: 'domcontentloaded' })`)
      } else if (action === 'click' && target) {
        lines.push(`    await page.getByRole('button', { name: ${escapeTsString(target)} }).or(page.getByRole('link', { name: ${escapeTsString(target)} })).or(page.getByText(${escapeTsString(target)}).first()).first().click()`)
        lines.push("    await page.waitForTimeout(400)")
      } else if (action === 'fill' && target) {
        lines.push(`    const input = page.getByPlaceholder(${escapeTsString(target)}).or(page.getByLabel(${escapeTsString(target)})).first()`)
        lines.push(`    await input.fill(${escapeTsString(val || 'test')})`)
      } else if (action === 'scroll') {
        lines.push('    await page.evaluate(() => window.scrollBy(0, 500))')
      } else if (idx === 0) {
        lines.push("    await page.goto(origin, { waitUntil: 'domcontentloaded' })")
      }
      const matchedRes = results[idx]
      const expectedText = matchedRes?.expected ? String(matchedRes.expected) : String(sc.expected || '')
      lines.push("    const bodyText = (await page.locator('body').innerText()).trim()")
      lines.push(`    assert(bodyText.length > 0, ${escapeTsString(`步骤「${title}」执行后页面应正常渲染${expectedText ? `（预期：${expectedText.slice(0, 60)}）` : ''}`)})`)
      lines.push('  })')
    })
  }
  lines.push('}')
  return lines.join('\n')
}

async function runAutonomousTask(options: {
  rc: RouteContext
  task: WebAutoTask
  autoRun: WebAutoRun
  stubRun: Run
  targetUrl: string
  allowlist: AllowlistRuleInput[]
  storageStatePath?: string
  ctrl: AutoRunControlState
  artRoot: string
  onlyTestPointIds?: string[]
}): Promise<void> {
  const { rc, task, targetUrl, allowlist, storageStatePath, ctrl, artRoot, onlyTestPointIds } = options
  const autoRunsTbl = rc.tableOf<WebAutoRun>('webautoruns')
  const tasksTbl = rc.tableOf<WebAutoTask>('webautotasks')
  const runsTbl = rc.tables.runs

  let autoRun: WebAutoRun = { ...options.autoRun }
  let runRec: Run = { ...options.stubRun }
  const screenshotsDir = join(artRoot, 'runs', runRec.id, 'screenshots')
  await mkdir(screenshotsDir, { recursive: true })

  const logs: Array<Record<string, unknown>> = []
  const screenshots: Array<Record<string, unknown>> = []
  const capturedApis: CapturedApiRecord[] = []
  const consoleIssues: Array<{ type: string; text: string; stepIndex: number }> = []
  const runSteps: Run['steps'] = []
  const artifacts: string[] = []
  let activeStepIndex = 0
  let blockedDestructiveCount = 0

  const addLog = (level: 'info' | 'warn' | 'error', phase: string, message: string) => {
    logs.push({ at: nowIso(), level, phase, message: message.slice(0, 1000) })
    if (logs.length > 120) logs.splice(0, logs.length - 120)
  }

  const persist = async () => {
    const at = nowIso()
    if (ctrl.stopped) {
      autoRun = { ...autoRun, phase: 'stopped', status: 'stopped', logs: [...logs], screenshots: [...screenshots], updatedAt: at }
    } else if (ctrl.paused) {
      autoRun = { ...autoRun, phase: 'paused', status: 'paused', logs: [...logs], screenshots: [...screenshots], updatedAt: at }
    } else {
      autoRun = { ...autoRun, logs: [...logs], screenshots: [...screenshots], updatedAt: at }
    }
    await autoRunsTbl.put(autoRun.id, autoRun)
    runRec = { ...runRec, steps: [...runSteps], artifacts: [...new Set(artifacts)], updatedAt: at }
    await runsTbl.put(runRec.id, runRec)
  }

  let browser: Awaited<ReturnType<typeof chromium.launch>> | null = null
  let context: BrowserContext | null = null
  const deadline = Date.now() + task.settings.maxDurationSec * 1000

  try {
    const selection = rc.ctx.agentDefaultModel?.currentSelection?.()
    if (!rc.ctx.llm || !selection?.provider || !selection?.model) {
      throw new HttpError(503, '当前宿主未配置默认 LLM 模型，无法启动 AI 自主测试')
    }
    const modelLabel = `${selection.provider}/${selection.model}`
    autoRun.model = modelLabel

    addLog('info', 'planning', `启动真实 ${task.settings.deviceMode === 'h5-webkit' ? 'H5 WebKit' : 'PC Chromium'} 浏览器：${targetUrl}`)
    await persist()

    const isH5 = task.settings.deviceMode === 'h5-webkit'
    browser = isH5
      ? await webkit.launch({ headless: task.settings.headless })
      : await chromium.launch({ channel: 'chrome', headless: task.settings.headless })
    context = await browser.newContext({
      ...(storageStatePath && existsSync(storageStatePath) ? { storageState: storageStatePath } : {}),
      viewport: { width: task.settings.viewportWidth, height: task.settings.viewportHeight },
      ...(isH5 ? { isMobile: true, hasTouch: true } : {}),
    })
    const page = await context.newPage()
    page.setDefaultTimeout(15_000)

    await page.route('**/*', async (route) => {
      const req = route.request()
      const url = req.url()
      if (/^https?:/i.test(url)) {
        if (DESTRUCTIVE_PATH_RE.test(url)) {
          blockedDestructiveCount += 1
          addLog('warn', autoRun.phase, `安全策略已硬拦破坏性请求：${req.method()} ${url}`)
          await route.abort('blockedbyclient')
          return
        }
        if ((req.isNavigationRequest() || req.resourceType() === 'fetch' || req.resourceType() === 'xhr') && !checkTargetUrl(url, allowlist).ok) {
          addLog('warn', autoRun.phase, `白名单已拦截越界请求：${req.method()} ${url}`)
          await route.abort('blockedbyclient')
          return
        }
      }
      await route.continue()
    })

    page.on('console', (msg) => {
      if (msg.type() === 'error' || msg.type() === 'warning') {
        consoleIssues.push({ type: msg.type(), text: msg.text().slice(0, 300), stepIndex: activeStepIndex })
        if (consoleIssues.length > 50) consoleIssues.shift()
      }
    })
    page.on('pageerror', (err) => {
      consoleIssues.push({ type: 'pageerror', text: toErrorMessage(err).slice(0, 300), stepIndex: activeStepIndex })
    })
    page.on('response', async (resp) => {
      const url = resp.url()
      if (!/\/api\//i.test(url)) return
      const ct = resp.headers()['content-type'] || ''
      let excerpt = ''
      if (ct.includes('json')) {
        try {
          const text = await resp.text()
          excerpt = text.slice(0, 500)
        } catch {
          excerpt = ''
        }
      }
      capturedApis.push({
        method: resp.request().method(),
        url: url.slice(0, 260),
        status: resp.status(),
        excerpt,
        at: nowIso(),
        stepIndex: activeStepIndex,
      })
      if (capturedApis.length > 60) capturedApis.shift()
    })

    await page.goto(targetUrl, { waitUntil: 'domcontentloaded', timeout: 25_000 })
    await page.waitForTimeout(800)
    const initialSnap = await readPageSummary(page)
    if (await saveLiveFrame(page, screenshotsDir, 'step-00-init.png')) {
      autoRun.liveScreenshot = 'screenshots/live.png'
      autoRun.lastEvidenceAt = nowIso()
      artifacts.push('screenshots/live.png', 'screenshots/step-00-init.png')
      screenshots.push({ stepIndex: 0, label: '初始页面', path: 'screenshots/step-00-init.png', at: nowIso() })
    }
    autoRun.liveUrl = page.url()

    // 查询关联测试点供规划聚焦
    const allTestPoints = await collect(rc.tableOf<TestPoint>('testpoints'))
    const filterTpIds = onlyTestPointIds && onlyTestPointIds.length > 0 ? onlyTestPointIds : task.testPointIds
    const selectedTps = allTestPoints
      .filter((tp) => filterTpIds.includes(tp.id))
      .map((tp) => ({ id: tp.id, title: tp.title, category: tp.category, moduleId: tp.moduleId }))

    const maxPlanSteps = Math.min(Math.max(task.settings.maxSteps, 3), 8)
    const planPrompt = [
      `任务名称：${task.name}`,
      `测试目标：${task.goal}`,
      `入口 URL：${targetUrl}`,
      `设备模式：${task.settings.deviceMode}（视口 ${task.settings.viewportWidth}×${task.settings.viewportHeight}）`,
      selectedTps.length > 0 ? `已选测试点：${JSON.stringify(selectedTps)}` : '',
      `最多规划步骤数：${maxPlanSteps}`,
      '',
      '当前真实页面 DOM 摘要：',
      JSON.stringify(initialSnap, null, 2),
      '',
      `已捕获初始 API 响应（${capturedApis.length} 条）：`,
      JSON.stringify(capturedApis.slice(-8), null, 2),
      '',
      '安全红线：只做只读浏览、搜索、导航、页面与接口核对，严禁规划删除、改密、重置数据或调用 /api/dev/reset。',
      '请严格基于上面的真实页面链接/按钮/输入框规划步骤，输出 JSON：',
      '{"summary":"规划摘要","cleanupPlan":["无需清理或具体只读说明"],"scenarios":[{"id":"TP-S1","title":"中文步骤名","expected":"预期页面与接口表现","action":"goto|click|fill|assertText|scroll|inspect","target":"真实可见文字/placeholder","value":"可选输入值","path":"可选相对路径"}]}',
    ]
      .filter(Boolean)
      .join('\n')

    const plan = await rc.services.callModelForJson({
      selection: { provider: selection.provider, model: selection.model },
      system: '你是资深 Web 自主测试规划师。只输出合法 JSON，禁止虚构不存在的按钮或路径，禁止规划破坏性操作。',
      prompt: planPrompt,
      temperature: 0.2,
      schema: planOutputSchema,
      label: 'Web 自主测试规划',
    })

    autoRun.plannedScenarios = plan.scenarios.map((sc, i) => ({
      id: sc.id || `S${i + 1}`,
      title: sc.title,
      expected: sc.expected,
      action: sc.action,
      target: sc.target,
      value: sc.value,
      path: sc.path,
      status: 'pending',
    }))
    autoRun.dataSummary = {
      plannedCount: plan.scenarios.length,
      executedCount: 0,
      apiCapturedCount: capturedApis.length,
      consoleErrorCount: consoleIssues.filter((c) => c.type !== 'warning').length,
      cleanupPlanCount: plan.cleanupPlan.length,
      blockedDestructiveCount,
    }
    autoRun.summary = plan.summary
    if (plan.cleanupPlan.length > 0) {
      addLog('info', 'planning', `清理计划：${plan.cleanupPlan.join('；')}`)
    }
    addLog('info', 'planning', `规划完成，共 ${plan.scenarios.length} 条验证路径，进入执行阶段`)
    autoRun.phase = 'executing'
    ctrl.prevPhase = 'executing'
    await persist()

    // Executing 阶段
    const stepObservations: Array<Record<string, unknown>> = []
    for (let i = 0; i < plan.scenarios.length; i += 1) {
      if (ctrl.stopped || ctrl.controller.signal.aborted || Date.now() >= deadline) {
        addLog('warn', 'executing', Date.now() >= deadline ? '达到最大运行时长，提前收敛' : '用户已停止执行')
        break
      }
      await waitIfPaused(ctrl)
      if (ctrl.stopped || ctrl.controller.signal.aborted) break
      if (autoRun.status === 'paused') {
        autoRun = { ...autoRun, status: 'running', phase: 'executing' }
      }

      if (autoRun.stepBudget.used >= autoRun.stepBudget.max) {
        addLog('warn', 'executing', '已达到步骤预算上限，结束执行')
        break
      }

      const sc = plan.scenarios[i]
      activeStepIndex = i
      const beforeUrl = page.url()
      const apiStartIdx = capturedApis.length
      const stepStartMs = Date.now()
      let stepStatus: 'passed' | 'failed' = 'passed'
      let stepError: string | null = null

      autoRun.plannedScenarios[i] = { ...autoRun.plannedScenarios[i], status: 'running' }
      addLog('info', 'executing', `步骤 ${i + 1}/${plan.scenarios.length}：${sc.title}（${sc.action}）`)
      await persist()

      try {
        if (sc.action === 'goto' && sc.path) {
          const dest = joinTargetUrl(targetUrl, sc.path)
          if (DESTRUCTIVE_PATH_RE.test(dest)) {
            throw new Error(`安全拦截：拒绝访问破坏性地址 ${dest}`)
          }
          if (!checkTargetUrl(dest, allowlist).ok) {
            throw new Error(`白名单拦截：${dest}`)
          }
          await page.goto(dest, { waitUntil: 'domcontentloaded', timeout: 20_000 })
          await page.waitForTimeout(700)
        } else if (sc.action === 'click' && sc.target) {
          const candidate = page
            .getByRole('button', { name: sc.target })
            .or(page.getByRole('link', { name: sc.target }))
            .or(page.getByText(sc.target).first())
            .first()
          await candidate.click({ timeout: 8_000 })
          await page.waitForTimeout(700)
        } else if (sc.action === 'fill' && sc.target) {
          const input = page
            .getByPlaceholder(sc.target)
            .or(page.getByLabel(sc.target))
            .or(page.locator(`input[name*=${JSON.stringify(sc.target)} i]`))
            .first()
          await input.fill(sc.value || 'test', { timeout: 8_000 })
          await page.waitForTimeout(400)
        } else if (sc.action === 'scroll') {
          await page.evaluate(() => window.scrollBy(0, 500))
          await page.waitForTimeout(400)
        } else {
          await page.waitForTimeout(500)
        }
      } catch (err) {
        stepStatus = 'failed'
        stepError = toErrorMessage(err).slice(0, 300)
        addLog('warn', 'executing', `步骤 ${i + 1} 执行未达预期：${stepError}`)
      }

      const afterSnap = await readPageSummary(page)
      const stepApis = capturedApis.slice(apiStartIdx)
      const shotName = `step-${String(i + 1).padStart(2, '0')}.png`
      const shotOk = await saveLiveFrame(page, screenshotsDir, shotName)
      const ms = Date.now() - stepStartMs
      if (shotOk) {
        autoRun.liveScreenshot = 'screenshots/live.png'
        autoRun.lastEvidenceAt = nowIso()
        artifacts.push(`screenshots/${shotName}`)
        screenshots.push({ stepIndex: i, label: sc.title, path: `screenshots/${shotName}`, at: nowIso() })
      }
      autoRun.liveUrl = page.url()
      autoRun.stepBudget = { used: autoRun.stepBudget.used + 1, max: autoRun.stepBudget.max }
      autoRun.plannedScenarios[i] = {
        ...autoRun.plannedScenarios[i],
        status: stepStatus,
        ms,
        url: page.url(),
        error: stepError,
        screenshotPath: shotOk ? `screenshots/${shotName}` : null,
      }

      runSteps.push({
        index: i,
        nodeId: `A${i + 1}`,
        name: sc.title,
        kind: 'web',
        status: stepStatus,
        statusCode: stepApis[0]?.status ?? null,
        ms,
        assertions: [],
        extracted: {},
        actionKind: sc.action,
        targetElement: sc.target || sc.path || page.url(),
        beforeUrl,
        afterUrl: page.url(),
        afterScreenshot: shotOk ? `screenshots/${shotName}` : null,
        error: stepError,
        errorDetail: null,
      })

      stepObservations.push({
        stepIndex: i,
        id: sc.id || `S${i + 1}`,
        title: sc.title,
        expected: sc.expected,
        action: sc.action,
        status: stepStatus,
        error: stepError,
        pageUrl: afterSnap.url,
        pageTitle: afterSnap.title,
        headings: afterSnap.headings,
        textExcerpt: afterSnap.textExcerpt.slice(0, 600),
        apis: stepApis.slice(-5),
        screenshotPath: shotOk ? `screenshots/${shotName}` : null,
      })

      autoRun.dataSummary = {
        ...autoRun.dataSummary,
        executedCount: i + 1,
        apiCapturedCount: capturedApis.length,
        consoleErrorCount: consoleIssues.filter((c) => c.type !== 'warning').length,
        blockedDestructiveCount,
      }
      await persist()
    }

    if (ctrl.stopped || ctrl.controller.signal.aborted) {
      const finishedAt = nowIso()
      autoRun = { ...autoRun, phase: 'stopped', status: 'stopped', finishedAt, updatedAt: finishedAt }
      runRec = { ...runRec, status: 'canceled', finishedAt, updatedAt: finishedAt, error: '用户已停止自主测试' }
      await persist()
      await tasksTbl.put(task.id, { ...task, lastAutoRunId: autoRun.id, lastStatus: 'stopped', updatedAt: finishedAt })
      return
    }

    // Verifying 阶段：真实模型做页面 + API 交叉核对
    autoRun.phase = 'verifying'
    ctrl.prevPhase = 'verifying'
    addLog('info', 'verifying', '执行步骤结束，正在基于真实页面内容与 /api/* 响应做交叉核对')
    await persist()

    const verifyPrompt = [
      `测试目标：${task.goal}`,
      '以下为真实浏览器执行每一步采集到的页面内容与同源 /api/* 响应（禁止编造未出现的数据）：',
      JSON.stringify(stepObservations, null, 2),
      '',
      `全量捕获 API 摘要（${capturedApis.length} 条）：`,
      JSON.stringify(capturedApis.slice(-15), null, 2),
      '',
      `Console/PageError（${consoleIssues.length} 条）：`,
      JSON.stringify(consoleIssues.slice(-10), null, 2),
      '',
      '请逐项完成「预期结果 vs 页面实际表现 vs API 实际响应」交叉核对，并输出 JSON：',
      '{"summary":"总结论","results":[{"id":"S1","title":"标题","expected":"预期","actualPage":"页面实际观察","actualApi":"API 实际观察（如无则说明未触发）","crossCheck":"match|mismatch|unverified","status":"passed|failed","stepIndex":0,"reason":"判定依据"}],"findings":[{"severity":"high|medium|low","kind":"ui|api|console|cross-check","title":"问题标题","detail":"详情","stepIndex":0}]}',
    ].join('\n')

    const verified = await rc.services.callModelForJson({
      selection: { provider: selection.provider, model: selection.model },
      system: '你是严谨的 Web QA 交叉核对专家。必须以真实采集到的页面正文和 API 响应为准，只输出合法 JSON。',
      prompt: verifyPrompt,
      temperature: 0.1,
      schema: verifyOutputSchema,
      label: 'Web 自主测试交叉核对',
    })

    autoRun.testPointResults = verified.results.map((r, idx) => {
      const obs = stepObservations[r.stepIndex] ?? stepObservations[idx]
      return {
        ...r,
        screenshotPath: obs?.screenshotPath ?? null,
        apiRecords: Array.isArray(obs?.apis) ? obs.apis : [],
      }
    })
    autoRun.findings = verified.findings.map((f) => ({
      ...f,
      evidencePath: f.stepIndex !== undefined ? (stepObservations[f.stepIndex]?.screenshotPath ?? null) : null,
    }))
    if (verified.summary) autoRun.summary = verified.summary

    const hasFailedResult =
      autoRun.testPointResults.some((r) => r.status === 'failed') ||
      runSteps.some((s) => s.status === 'failed') ||
      autoRun.findings.some((f) => f.severity === 'high')
    const finalStatus: WebAutoRun['status'] = hasFailedResult ? 'failed' : 'passed'
    const finishedAt = nowIso()

    autoRun.dataSummary = {
      ...autoRun.dataSummary,
      passedCount: autoRun.testPointResults.filter((r) => r.status === 'passed').length,
      failedCount: autoRun.testPointResults.filter((r) => r.status === 'failed').length,
      crossMatchCount: autoRun.testPointResults.filter((r) => r.crossCheck === 'match').length,
      crossMismatchCount: autoRun.testPointResults.filter((r) => r.crossCheck === 'mismatch').length,
      findingCount: autoRun.findings.length,
      apiCapturedCount: capturedApis.length,
      consoleErrorCount: consoleIssues.filter((c) => c.type !== 'warning').length,
      blockedDestructiveCount,
    }
    autoRun = {
      ...autoRun,
      phase: finalStatus === 'passed' ? 'done' : 'failed',
      status: finalStatus,
      finishedAt,
      updatedAt: finishedAt,
    }
    runRec = {
      ...runRec,
      status: finalStatus,
      finishedAt,
      updatedAt: finishedAt,
      error: finalStatus === 'failed' ? verified.summary.slice(0, 300) || '自主测试发现未通过项' : null,
    }
    addLog('info', autoRun.phase, `自主测试结束：${finalStatus === 'passed' ? '通过' : '存在失败/差异项'}（核对 ${autoRun.testPointResults.length} 项，发现 ${autoRun.findings.length} 条）`)
    await persist()
    await tasksTbl.put(task.id, { ...task, lastAutoRunId: autoRun.id, lastStatus: finalStatus, updatedAt: finishedAt })
  } catch (err) {
    const finishedAt = nowIso()
    const message = toErrorMessage(err).slice(0, 600)
    addLog('error', autoRun.phase, `自主测试异常：${message}`)
    autoRun = {
      ...autoRun,
      phase: ctrl.stopped ? 'stopped' : 'failed',
      status: ctrl.stopped ? 'stopped' : 'error',
      error: message,
      finishedAt,
      updatedAt: finishedAt,
    }
    runRec = {
      ...runRec,
      status: ctrl.stopped ? 'canceled' : 'error',
      error: message,
      finishedAt,
      updatedAt: finishedAt,
    }
    await persist().catch(() => undefined)
    await tasksTbl
      .put(task.id, { ...task, lastAutoRunId: autoRun.id, lastStatus: autoRun.status, updatedAt: finishedAt })
      .catch(() => undefined)
  } finally {
    await context?.close().catch(() => undefined)
    await browser?.close().catch(() => undefined)
    rc.activeRuns.delete(runRec.id)
    autoRunControls.delete(autoRun.id)
  }
}

export const webAutonomousRoutes = [
  /* ---------------- W3：Web 自主测试任务 CRUD ---------------- */
  defineRoute({
    method: 'GET',
    pattern: '/tp/api/web/auto-tasks',
    guard: 'read',
    handler: async ({ rc }) => {
      const rows = (await collect(rc.tableOf<WebAutoTask>('webautotasks'))).sort((a, b) =>
        b.updatedAt.localeCompare(a.updatedAt),
      )
      send(rc.res, 200, { ok: true, items: rows })
    },
  }),
  defineRoute({
    method: 'POST',
    pattern: '/tp/api/web/auto-tasks',
    guard: 'write',
    schema: webAutoTaskCreate,
    handler: async ({ rc, body }) => {
      if (body.environmentId && !(await rc.tables.environments.get(body.environmentId))) {
        throw new HttpError(404, `测试环境不存在：${body.environmentId}`)
      }
      if (body.loginStateId && !(await rc.tableOf('webloginstates').get(body.loginStateId))) {
        throw new HttpError(404, `登录状态不存在：${body.loginStateId}`)
      }
      let scheduleEnabled = body.schedule?.enabled === true
      let scheduleCron = (body.schedule?.cron ?? '').trim()
      if (scheduleEnabled) {
        assertHumanUiAction(rc.req, '启用 Web 自主测试定时调度')
        scheduleCron = validateCronOrThrow(scheduleCron)
      } else if (scheduleCron) {
        scheduleCron = validateCronOrThrow(scheduleCron)
      }
      const deviceMode = body.settings?.deviceMode === 'h5-webkit' ? 'h5-webkit' : 'pc'
      const vp = resolveViewport(deviceMode, body.settings?.viewportWidth, body.settings?.viewportHeight)
      const id = await nextEntityId(rc.domain, DEFAULT_PROJECT_ID, 'wtask')
      const at = nowIso()
      const item: WebAutoTask = {
        id,
        projectId: rc.activeProjectId,
        name: body.name,
        goal: body.goal,
        moduleIds: body.moduleIds ?? [],
        testPointIds: body.testPointIds ?? [],
        environmentId: body.environmentId ?? null,
        loginStateId: body.loginStateId ?? null,
        settings: {
          entryPath: body.settings?.entryPath ?? '/',
          maxDurationSec: body.settings?.maxDurationSec ?? 180,
          maxSteps: body.settings?.maxSteps ?? 20,
          headless: body.settings?.headless ?? true,
          deviceMode,
          viewportWidth: vp.viewportWidth,
          viewportHeight: vp.viewportHeight,
          preFlowId: body.settings?.preFlowId ?? null,
          variables: body.settings?.variables ?? {},
          recordVideo: body.settings?.recordVideo ?? true,
        },
        schedule: { enabled: scheduleEnabled, cron: scheduleCron },
        runCount: 0,
        lastAutoRunId: null,
        lastStatus: null,
        createdAt: at,
        updatedAt: at,
        createdBy: createdByOf(rc.req),
      }
      await rc.tableOf<WebAutoTask>('webautotasks').put(id, item)
      send(rc.res, 201, { ok: true, item })
    },
  }),
  defineRoute({
    method: 'PATCH',
    pattern: '/tp/api/web/auto-tasks/:id',
    guard: 'write',
    schema: webAutoTaskPatch,
    handler: async ({ rc, params, body }) => {
      const table = rc.tableOf<WebAutoTask>('webautotasks')
      const existing = await table.get(params.id)
      if (!existing) throw new HttpError(404, `自主测试任务不存在：${params.id}`)
      if (body.environmentId && !(await rc.tables.environments.get(body.environmentId))) {
        throw new HttpError(404, `测试环境不存在：${body.environmentId}`)
      }
      if (body.loginStateId && !(await rc.tableOf('webloginstates').get(body.loginStateId))) {
        throw new HttpError(404, `登录状态不存在：${body.loginStateId}`)
      }
      let nextSchedule = existing.schedule
      if (body.schedule) {
        const enabled = body.schedule.enabled ?? existing.schedule.enabled
        const cron = (body.schedule.cron ?? existing.schedule.cron).trim()
        const touchesEnabledSchedule =
          (body.schedule.enabled === true && !existing.schedule.enabled) ||
          (enabled && body.schedule.cron !== undefined && cron !== existing.schedule.cron)
        if (touchesEnabledSchedule) {
          assertHumanUiAction(rc.req, '启用或修改 Web 自主测试定时调度')
        }
        const checkedCron = enabled ? validateCronOrThrow(cron) : cron ? validateCronOrThrow(cron) : ''
        nextSchedule = { enabled, cron: checkedCron }
      }
      const nextDeviceMode = body.settings?.deviceMode ?? existing.settings.deviceMode
      const vp =
        body.settings?.deviceMode && body.settings.deviceMode !== existing.settings.deviceMode
          ? resolveViewport(nextDeviceMode, body.settings.viewportWidth, body.settings.viewportHeight)
          : {
              viewportWidth: body.settings?.viewportWidth ?? existing.settings.viewportWidth,
              viewportHeight: body.settings?.viewportHeight ?? existing.settings.viewportHeight,
            }
      const updated: WebAutoTask = {
        ...existing,
        ...(body.name !== undefined ? { name: body.name } : {}),
        ...(body.goal !== undefined ? { goal: body.goal } : {}),
        ...(body.moduleIds !== undefined ? { moduleIds: body.moduleIds } : {}),
        ...(body.testPointIds !== undefined ? { testPointIds: body.testPointIds } : {}),
        ...(body.environmentId !== undefined ? { environmentId: body.environmentId } : {}),
        ...(body.loginStateId !== undefined ? { loginStateId: body.loginStateId } : {}),
        settings: {
          ...existing.settings,
          ...(body.settings ?? {}),
          deviceMode: nextDeviceMode,
          viewportWidth: vp.viewportWidth,
          viewportHeight: vp.viewportHeight,
        },
        schedule: nextSchedule,
        updatedAt: nowIso(),
      }
      await table.put(existing.id, updated)
      send(rc.res, 200, { ok: true, item: updated })
    },
  }),
  defineRoute({
    method: 'DELETE',
    pattern: '/tp/api/web/auto-tasks/:id',
    guard: 'human-ui',
    guardLevel: 'L2',
    guardLabel: '删除 Web 自主测试任务',
    handler: async ({ rc, params }) => {
      const table = rc.tableOf<WebAutoTask>('webautotasks')
      const existing = await table.get(params.id)
      if (!existing) throw new HttpError(404, `自主测试任务不存在：${params.id}`)
      await table.delete?.(params.id)
      send(rc.res, 200, { ok: true, id: params.id })
    },
  }),

  /* ---------------- W4：自主测试运行列表、详情、启动与控制 ---------------- */
  defineRoute({
    method: 'GET',
    pattern: '/tp/api/web/auto-runs',
    guard: 'read',
    handler: async ({ rc }) => {
      const taskId = rc.url.searchParams.get('taskId')?.trim() || ''
      const rows = (await collect(rc.tableOf<WebAutoRun>('webautoruns')))
        .filter((r) => !taskId || r.taskId === taskId)
        .sort((a, b) => b.startedAt.localeCompare(a.startedAt))
      send(rc.res, 200, { ok: true, items: rows })
    },
  }),
  defineRoute({
    method: 'GET',
    pattern: '/tp/api/web/auto-runs/:id',
    guard: 'read',
    handler: async ({ rc, params }) => {
      const item = await rc.tableOf<WebAutoRun>('webautoruns').get(params.id)
      if (!item) throw new HttpError(404, `自主测试运行不存在：${params.id}`)
      send(rc.res, 200, { ok: true, item })
    },
  }),
  defineRoute({
    method: 'POST',
    pattern: '/tp/api/web/auto-tasks/:id/start',
    guard: 'write',
    handler: async ({ rc, params }) => {
      if (rc.activeRuns.size >= rc.maxActiveRuns) {
        throw new HttpError(429, `当前并发执行已达上限（${rc.maxActiveRuns}），请稍后重试`)
      }
      const task = await rc.tableOf<WebAutoTask>('webautotasks').get(params.id)
      if (!task) throw new HttpError(404, `自主测试任务不存在：${params.id}`)
      const raw = (await readJson(rc.req).catch(() => ({}))) as {
        baseUrl?: unknown
        environmentId?: unknown
        loginStateId?: unknown
        deviceMode?: unknown
        maxSteps?: unknown
        onlyTestPointIds?: unknown
      }
      const envId =
        typeof raw.environmentId === 'string' && raw.environmentId.trim() ? raw.environmentId.trim() : task.environmentId
      let baseUrl = typeof raw.baseUrl === 'string' ? raw.baseUrl.trim() : ''
      if (envId) {
        const env = await rc.tables.environments.get(envId)
        if (!env) throw new HttpError(404, `测试环境不存在：${envId}`)
        if (!baseUrl) baseUrl = env.baseUrl
      }
      if (!baseUrl) throw new HttpError(422, '请先为该自主测试任务关联测试环境或提供 baseUrl')
      const targetUrl = joinTargetUrl(baseUrl, task.settings.entryPath)
      if (DESTRUCTIVE_PATH_RE.test(targetUrl)) {
        throw new HttpError(422, '安全策略禁止对破坏性接口或路径发起自主测试')
      }
      const wsSec = await getWorkspaceSecurityConfig(rc.domain, rc.activeProjectId)
      const urlCheck = await checkTargetUrlStrict(targetUrl, wsSec.allowlist)
      if (!urlCheck.ok) {
        throw new HttpError(422, urlCheck.message, urlCheck.allowlistBlocked ? 'ALLOWLIST_BLOCKED' : undefined)
      }
      const loginStateId =
        typeof raw.loginStateId === 'string' && raw.loginStateId.trim()
          ? raw.loginStateId.trim()
          : task.loginStateId
      const storageStatePath = await resolveLoginStatePath(rc, loginStateId)
      const effectiveTask: WebAutoTask = {
        ...task,
        environmentId: envId ?? null,
        loginStateId: loginStateId ?? null,
        settings: {
          ...task.settings,
          ...(raw.deviceMode === 'h5-webkit' || raw.deviceMode === 'pc' ? { deviceMode: raw.deviceMode } : {}),
          ...(typeof raw.maxSteps === 'number' && Number.isFinite(raw.maxSteps)
            ? { maxSteps: Math.min(Math.max(Math.round(raw.maxSteps), 3), 100) }
            : {}),
        },
      }
      const autoRunId = await nextEntityId(rc.domain, DEFAULT_PROJECT_ID, 'wrun')
      const artifactRunId = await nextEntityId(rc.domain, DEFAULT_PROJECT_ID, 'run')
      const { root: artRoot } = await rc.services.resolveArtifactPaths(rc.activeProjectId)
      const at = nowIso()

      const stubRun: Run = {
        id: artifactRunId,
        projectId: rc.activeProjectId,
        kind: 'web',
        artifactsDir: artRoot,
        interfaceId: null,
        environmentId: effectiveTask.environmentId,
        sourceCaseId: null,
        request: { method: 'GET', url: targetUrl, headers: {}, body: null },
        browser: effectiveTask.settings.deviceMode === 'h5-webkit' ? 'webkit' : 'chromium',
        replayMode: 'autonomous',
        evidenceLevel: 'standard',
        deviceMode: effectiveTask.settings.deviceMode,
        loginStateId: effectiveTask.loginStateId,
        livePreviewArtifact: 'screenshots/live.png',
        response: null,
        assertions: [],
        extracted: {},
        steps: [],
        artifacts: [],
        defectId: null,
        analysis: null,
        status: 'running',
        error: null,
        startedAt: at,
        finishedAt: at,
        createdAt: at,
        updatedAt: at,
        createdBy: createdByOf(rc.req),
      }
      const autoRun: WebAutoRun = {
        id: autoRunId,
        projectId: rc.activeProjectId,
        taskId: task.id,
        artifactRunId,
        goal: effectiveTask.goal,
        environmentId: effectiveTask.environmentId,
        loginStateId: effectiveTask.loginStateId,
        deviceMode: effectiveTask.settings.deviceMode,
        phase: 'planning',
        status: 'running',
        stepBudget: { used: 0, max: effectiveTask.settings.maxSteps },
        liveUrl: targetUrl,
        lastEvidenceAt: null,
        liveScreenshot: null,
        plannedScenarios: [],
        testPointResults: [],
        findings: [],
        screenshots: [],
        dataSummary: { plannedCount: 0, executedCount: 0 },
        logs: [{ at, level: 'info', phase: 'planning', message: `任务 ${task.id} 已启动自主测试 ${autoRunId}` }],
        summary: '',
        model: '',
        startedAt: at,
        finishedAt: null,
        error: null,
        createdAt: at,
        updatedAt: at,
        createdBy: createdByOf(rc.req),
      }
      await rc.tables.runs.put(artifactRunId, stubRun)
      await rc.tableOf<WebAutoRun>('webautoruns').put(autoRunId, autoRun)
      await rc.tableOf<WebAutoTask>('webautotasks').put(task.id, {
        ...task,
        runCount: (task.runCount ?? 0) + 1,
        lastAutoRunId: autoRunId,
        lastStatus: 'running',
        updatedAt: at,
      })

      const ctrl: AutoRunControlState = {
        paused: false,
        stopped: false,
        prevPhase: 'planning',
        controller: new AbortController(),
        wake: [],
      }
      autoRunControls.set(autoRunId, ctrl)
      rc.activeRuns.set(artifactRunId, ctrl.controller)

      const onlyTestPointIds = Array.isArray(raw.onlyTestPointIds)
        ? raw.onlyTestPointIds.filter((x): x is string => typeof x === 'string' && x.trim().length > 0)
        : undefined

      send(rc.res, 202, { ok: true, item: autoRun, run: stubRun })
      void runAutonomousTask({
        rc,
        task: effectiveTask,
        autoRun,
        stubRun,
        targetUrl,
        allowlist: wsSec.allowlist,
        storageStatePath,
        ctrl,
        artRoot,
        onlyTestPointIds,
      })
    },
  }),
  defineRoute({
    method: 'POST',
    pattern: '/tp/api/web/auto-runs/:id/control',
    guard: 'write',
    schema: controlBodySchema,
    handler: async ({ rc, params, body }) => {
      const table = rc.tableOf<WebAutoRun>('webautoruns')
      const item = await table.get(params.id)
      if (!item) throw new HttpError(404, `自主测试运行不存在：${params.id}`)
      const ctrl = autoRunControls.get(params.id)
      const at = nowIso()

      if (body.action === 'pause') {
        if (item.status !== 'running' && item.status !== 'queued') {
          throw new HttpError(409, `当前状态（${item.status}）不可暂停`)
        }
        if (ctrl) {
          ctrl.prevPhase = item.phase === 'paused' ? ctrl.prevPhase : item.phase
          ctrl.paused = true
        }
        const nextLogs = [...(item.logs ?? []), { at, level: 'info', phase: 'paused', message: '用户已暂停执行' }].slice(-120)
        const updated: WebAutoRun = { ...item, phase: 'paused', status: 'paused', logs: nextLogs, updatedAt: at }
        await table.put(item.id, updated)
        send(rc.res, 200, { ok: true, item: updated })
        return
      }
      if (body.action === 'resume') {
        if (item.status !== 'paused' && !ctrl?.paused) {
          throw new HttpError(409, `当前状态（${item.status}）不可继续`)
        }
        const resumePhase = ctrl?.prevPhase ?? 'executing'
        if (ctrl) {
          ctrl.paused = false
          notifyWaiters(ctrl)
        }
        const nextLogs = [...(item.logs ?? []), { at, level: 'info', phase: resumePhase, message: '用户已恢复执行' }].slice(-120)
        const updated: WebAutoRun = { ...item, phase: resumePhase, status: 'running', logs: nextLogs, updatedAt: at }
        await table.put(item.id, updated)
        send(rc.res, 200, { ok: true, item: updated })
        return
      }
      // stop
      if (item.status === 'passed' || item.status === 'failed' || item.status === 'error' || item.status === 'stopped') {
        send(rc.res, 200, { ok: true, item })
        return
      }
      if (ctrl) {
        ctrl.stopped = true
        ctrl.paused = false
        ctrl.controller.abort()
        notifyWaiters(ctrl)
      }
      const nextLogs = [...(item.logs ?? []), { at, level: 'warn', phase: 'stopped', message: '用户已请求停止执行' }].slice(-120)
      const updated: WebAutoRun = {
        ...item,
        phase: 'stopped',
        status: 'stopped',
        finishedAt: at,
        logs: nextLogs,
        updatedAt: at,
      }
      await table.put(item.id, updated)
      send(rc.res, 200, { ok: true, item: updated })
    },
  }),

  /* ---------------- W5：自主测试结果一键转自动化用例草稿 ---------------- */
  defineRoute({
    method: 'POST',
    pattern: '/tp/api/web/auto-runs/:id/convert-case',
    guard: 'write',
    handler: async ({ rc, params }) => {
      const autoRunsTbl = rc.tableOf<WebAutoRun>('webautoruns')
      const autoRun = await autoRunsTbl.get(params.id)
      if (!autoRun) throw new HttpError(404, `自主测试运行不存在：${params.id}`)
      const raw = (await readJson(rc.req).catch(() => ({}))) as {
        name?: unknown
        moduleId?: unknown
        resultIndex?: unknown
      }
      const scriptId = await nextEntityId(rc.domain, DEFAULT_PROJECT_ID, 'web')
      const at = nowIso()
      const task = await rc.tableOf<WebAutoTask>('webautotasks').get(autoRun.taskId)
      const defaultName = `自主探索 · ${task?.name ?? autoRun.id}`.slice(0, 120)
      const name =
        typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim().slice(0, 120) : defaultName
      const moduleId =
        typeof raw.moduleId === 'string' && raw.moduleId.trim()
          ? raw.moduleId.trim()
          : (task?.moduleIds?.[0] ?? null)
      const source = buildConvertedPlaywrightSource(autoRun, autoRun.liveUrl || 'http://127.0.0.1:4173')
      const script: WebScript = {
        id: scriptId,
        projectId: rc.activeProjectId,
        name,
        description: `由自主测试 ${autoRun.id}（${autoRun.taskId}）转换生成的脚本草稿，待人工确认并回放校验。`,
        source,
        headless: true,
        browser: autoRun.deviceMode === 'h5-webkit' ? 'webkit' : 'chromium',
        lastRunId: null,
        sourceCaseId: null,
        batchId: null,
        moduleId,
        originKind: 'autonomous',
        environmentId: autoRun.environmentId,
        loginStateId: autoRun.loginStateId,
        deletedAt: null,
        status: 'draft',
        createdAt: at,
        updatedAt: at,
        createdBy: 'ai',
      }
      await rc.tables.webscripts.put(scriptId, script)
      await rc.services.recordGenerated('webscript', [scriptId])

      const nextResults = [...(autoRun.testPointResults ?? [])]
      if (typeof raw.resultIndex === 'number' && nextResults[raw.resultIndex]) {
        nextResults[raw.resultIndex] = { ...nextResults[raw.resultIndex], convertedScriptId: scriptId }
      }
      const nextLogs = [
        ...(autoRun.logs ?? []),
        { at, level: 'info', phase: 'convert', message: `已转为自动化用例草稿 ${scriptId}`, scriptId },
      ].slice(-120)
      await autoRunsTbl.put(autoRun.id, {
        ...autoRun,
        testPointResults: nextResults,
        logs: nextLogs,
        updatedAt: at,
      })
      send(rc.res, 201, { ok: true, item: script })
    },
  }),
]
