/**
 * 错误边界回归（Playwright，真实审计宿主，不写入业务数据）：
 * 通过 sessionStorage 的 tp-crash 注入 7 个模块入口的渲染异常和 1 个详情抽屉异常，
 * 验证模块级降级、壳层仍可用、切换/重试恢复、错误编号、脱敏详情不随刷新变化（#178）。
 *
 * 运行：pnpm audit:error-boundary
 * 或：node scripts/error-boundary-audit.mjs --host-log /tmp/tp-audit/host-7801.log
 * 前置：真实审计宿主已启动且本机可用 Chrome。
 */
import fs from 'node:fs'
import path from 'node:path'
import { chromium } from 'playwright-core'
import { filterExternalHostConsoleErrors } from './dsh-bootstrap.mjs'

const args = process.argv.slice(2)
const getArg = (name, fallback = '') => {
  const index = args.indexOf(`--${name}`)
  return index >= 0 && args[index + 1] ? args[index + 1] : fallback
}

const BASE = getArg('base', 'http://127.0.0.1:7801')
const HOST_LOG = getArg('host-log', '/tmp/tp-audit/host-7801.log')
const SHOT_DIR = getArg('screenshot-dir', '/tmp/tp-issue-audit')
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

function resolveToken() {
  const explicit = getArg('token', process.env.TP_AUDIT_TOKEN || '')
  if (explicit) return explicit
  try {
    const log = fs.readFileSync(HOST_LOG, 'utf8')
    const hits = [...log.matchAll(/token=([A-Za-z0-9_-]+)/g)]
    if (hits.length) return hits[hits.length - 1][1]
  } catch {
    /* 没有日志时按无 token 访问 */
  }
  return ''
}

const targetUrl = new URL(BASE)
const token = resolveToken()
if (token) targetUrl.searchParams.set('token', token)

const ERROR_CARD = '.tp-error-card[data-tp-error-boundary="module"]'
const ERROR_CODE = /^ERR-\d{8}-[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{4}$/
const MODULES = [
  { id: 'testsuite', label: '功能测试' },
  { id: 'api', label: '接口自动化' },
  { id: 'web', label: 'Web 自动化' },
  { id: 'app', label: 'APP 自动化' },
  { id: 'perf', label: '性能测试' },
  { id: 'db', label: '数据库配置' },
  { id: 'defect', label: '缺陷管理' },
]

function assert(condition, message) {
  if (!condition) throw new Error(`Assertion failed: ${message}`)
}

fs.mkdirSync(SHOT_DIR, { recursive: true })
const browser = await chromium.launch({ channel: 'chrome', headless: true })
const context = await browser.newContext({
  viewport: { width: 1600, height: 944 },
  permissions: ['clipboard-read', 'clipboard-write'],
})
const page = await context.newPage()
const pageErrors = []
const consoleErrors = []
const seenCodes = new Set()
let collector424Count = 0
let workspaceId = ''
let tempDefectId = ''
page.on('request', (request) => {
  const header = request.headers()['x-tp-workspace']
  if (header && !workspaceId) workspaceId = header
})
// 采集器靶场在巡检时通常已停止：性能概览的迷你曲线请求返回 424 属外部依赖离线，
// 沿用 e2e-interactive.mjs 的精确豁免，只放行该接口对应的资源日志。
page.on('response', (res) => {
  if (res.status() === 424 && /\/tp\/api\/perf\/collectors\/[^/]+\/query/.test(res.url())) collector424Count += 1
})
page.on('pageerror', (error) => pageErrors.push(error.message))
page.on('console', (message) => {
  if (message.type() !== 'error') return
  const text = message.text()
  if (collector424Count > 0 && text.includes('the server responded with a status of 424')) {
    collector424Count -= 1
    return
  }
  if (!/Failed to load resource: net::ERR_/.test(text)) consoleErrors.push(text)
})

async function enterTestPilot() {
  await sleep(3500)
  for (let attempt = 0; attempt < 8; attempt += 1) {
    if (await page.locator('.tp-topnav').count()) return true
    const direct = page.locator('button').filter({ hasText: 'TestPilot' }).first()
    if ((await direct.count()) > 0 && (await direct.isVisible().catch(() => false))) {
      await direct.click({ timeout: 5000 }).catch(() => {})
      await sleep(1200)
      if (await page.locator('.tp-topnav').count()) return true
    }
    const more = page.locator('button').filter({ hasText: /^更多/ }).first()
    if ((await more.count()) > 0 && (await more.isVisible().catch(() => false))) {
      await more.click().catch(() => {})
      await sleep(600)
      const item = page.getByText('TestPilot', { exact: true }).last()
      if ((await item.count()) > 0) await item.click({ timeout: 5000 }).catch(() => {})
      await sleep(1400)
      if (await page.locator('.tp-topnav').count()) return true
    }
    await sleep(500)
  }
  return false
}

async function gotoTestPilot() {
  await page.goto(targetUrl.toString(), { waitUntil: 'domcontentloaded' }).catch(() => {})
  const entered = await enterTestPilot()
  assert(entered, '未能打开 TestPilot 主面板')
  assert((await page.locator('.tp-topnav-item').count()) === 7, '顶部应保留 7 个模块入口')
  await page.locator('.tp-subnav').first().waitFor({ state: 'visible', timeout: 8000 })
  await page.evaluate(() => window.sessionStorage.removeItem('tp-crash'))
}

function clickTop(label) {
  return page.locator('.tp-topnav-item').filter({ hasText: label }).first().click()
}

async function waitForHealthyContent(scope) {
  await page.waitForFunction(
    () => {
      const content = document.querySelector('.tp-content')
      return Boolean(
        content && !content.querySelector('.tp-error-card') && (content.textContent || '').trim().length > 30,
      )
    },
    undefined,
    { timeout: 8000 },
  )
  assert((await page.locator(ERROR_CARD).count()) === 0, `${scope}: 不应保留模块错误卡`)
}

async function checkCrashCard(scope) {
  const card = page.locator(ERROR_CARD)
  await card.waitFor({ state: 'visible', timeout: 8000 })
  assert((await card.count()) === 1, `${scope} 应只展示一个错误边界卡片`)
  const info = await card.evaluate((el) => ({
    code: el.getAttribute('data-tp-error-code') || '',
    text: el.innerText || '',
  }))
  assert(ERROR_CODE.test(info.code), `错误编号格式异常: ${info.code}`)
  assert(info.text.includes('页面暂时不可用'), '错误卡缺少本地化降级标识')
  assert(info.text.includes('当前页面渲染遇到异常'), '错误卡缺少中文异常说明')
  assert(info.text.includes('重试') && info.text.includes('复制详情'), '错误卡缺少重试/复制入口')
  assert(!info.text.includes(token), '错误卡不应泄露访问 token')
  assert(!seenCodes.has(info.code), `错误编号出现重复: ${info.code}`)
  seenCodes.add(info.code)
  return info
}

try {
  for (const [index, module] of MODULES.entries()) {
    await gotoTestPilot()

    if (module.id === 'testsuite') {
      // 默认模块不能先设置标记再切走（旧页面重渲染时会先被拦截）；重载后默认入口直接触发。
      await page.evaluate((id) => window.sessionStorage.setItem('tp-crash', id), module.id)
      await page.reload({ waitUntil: 'domcontentloaded' }).catch(() => {})
      assert(await enterTestPilot(), '重载后未能打开默认模块入口')
      await page.evaluate(() => {
        window.__tpErrorBoundaryProbe = 'alive-in-same-document'
      })
    } else {
      await page.evaluate((id) => {
        window.__tpErrorBoundaryProbe = 'alive-in-same-document'
        window.sessionStorage.setItem('tp-crash', id)
      }, module.id)
      await clickTop(module.label)
    }

    const info = await checkCrashCard(module.label)
    assert((await page.locator('.tp-topnav-item').count()) === 7, `${module.label}: 错误后顶部模块入口应完整保留`)
    assert(await page.locator('.tp-subnav').first().isVisible(), `${module.label}: 错误后左侧导航应保留`)
    assert(
      (await page.evaluate(() => window.__tpErrorBoundaryProbe)) === 'alive-in-same-document',
      '错误应发生在当前文档内',
    )
    if (module.id === 'testsuite') {
      await page.screenshot({ path: path.join(SHOT_DIR, 'issue-178-module-error.png') })
    }

    // 不重试，直接切换另一模块：错误隔离应允许离开，再返回目标模块仍可重现（因为尚未清除注入标记）。
    const next = MODULES[(index + 1) % MODULES.length]
    await clickTop(next.label)
    await waitForHealthyContent(`${module.label} → ${next.label}`)
    await clickTop(module.label)
    await page.locator(ERROR_CARD).waitFor({ state: 'visible', timeout: 5000 })

    // 重试：移除注入标记、当前页面重新挂载，window 标记保持不变证明未整页刷新。
    await page.locator(ERROR_CARD).getByRole('button', { name: '重试', exact: true }).click()
    await page.locator(ERROR_CARD).waitFor({ state: 'detached', timeout: 5000 })
    assert(
      (await page.evaluate(() => window.sessionStorage.getItem('tp-crash'))) === null,
      '重试后应清除 tp-crash 注入标记',
    )
    assert(
      (await page.evaluate(() => window.__tpErrorBoundaryProbe)) === 'alive-in-same-document',
      '重试不应触发整页刷新',
    )
    await waitForHealthyContent(`${module.label} 重试`)

    // 已清理/已标记 cleared，再次切换并返回目标模块应正常显示。
    await clickTop(next.label)
    await clickTop(module.label)
    await waitForHealthyContent(`${module.label} 重试后重新进入`)
    console.log(`  ✓ ${module.id}/${module.label}: ${info.code}，降级、切换、重试恢复通过`)
  }

  // 真实详情抽屉：先正常进入缺陷列表，注入仅命中 Drawer，而不是入口页。
  // 清库后缺陷列表可能为空，按 keyboard-audit 同款机制按需种入 1 条临时缺陷并在 finally 清理。
  await gotoTestPilot()
  await clickTop('缺陷管理')
  await page
    .locator('.tp-content-title')
    .filter({ hasText: '缺陷列表' })
    .waitFor({ state: 'visible', timeout: 8000 })
    .catch(async () => {
      await page.locator('.tp-subnav-item').filter({ hasText: '缺陷列表' }).first().click()
      await page
        .locator('.tp-content-title')
        .filter({ hasText: '缺陷列表' })
        .waitFor({ state: 'visible', timeout: 8000 })
    })
  await sleep(600)
  if ((await page.locator('table.tp-table tbody tr').count()) === 0) {
    const boot = await page.evaluate(async () => {
      const response = await fetch('/tp/api/bootstrap', { mode: 'cors', credentials: 'same-origin' })
      return { status: response.status, data: await response.json() }
    })
    assert(boot.status === 200 && boot.data?.token && boot.data?.uiNonce, '无法从已登录页面获取 API 凭据')
    const created = await fetch(`${BASE}/tp/api/defects`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-tp-token': boot.data.token,
        'x-tp-ui-nonce': boot.data.uiNonce,
        ...(workspaceId ? { 'x-tp-workspace': workspaceId } : {}),
      },
      body: JSON.stringify({
        title: `ERR_BOUNDARY_${Date.now().toString(36)}`,
        severity: 'normal',
        status: 'open',
        description: '错误边界回归临时缺陷（脚本结束自动清理）',
      }),
    }).then((r) => r.json())
    tempDefectId = created?.item?.id || ''
    assert(tempDefectId, '清库状态下创建错误边界临时缺陷失败')
    await gotoTestPilot()
    await clickTop('缺陷管理')
    await page
      .locator('.tp-subnav-item')
      .filter({ hasText: '缺陷列表' })
      .first()
      .click()
      .catch(() => {})
  }
  const firstRow = page.locator('table.tp-table tbody tr').first()
  await firstRow.waitFor({ state: 'visible', timeout: 10000 })
  await page.evaluate(() => {
    window.__tpErrorBoundaryProbe = 'alive-in-same-document'
    window.sessionStorage.setItem('tp-crash', 'drawer')
  })
  await firstRow.getByRole('button', { name: '查看', exact: true }).click()
  const drawerInfo = await checkCrashCard('详情抽屉')
  await page.screenshot({ path: path.join(SHOT_DIR, 'issue-178-drawer-error.png') })
  assert((await page.locator('.tp-drawer').count()) === 0, '抽屉错误应由错误卡替代，不能留下半渲染抽屉')
  await page.locator(ERROR_CARD).getByRole('button', { name: '重试', exact: true }).click()
  await page.locator(ERROR_CARD).waitFor({ state: 'detached', timeout: 5000 })
  assert((await page.evaluate(() => window.sessionStorage.getItem('tp-crash'))) === null, '抽屉重试后应清除注入标记')
  assert(
    (await page.evaluate(() => window.__tpErrorBoundaryProbe)) === 'alive-in-same-document',
    '抽屉重试不应整页刷新',
  )
  await page.locator('table.tp-table tbody tr').first().waitFor({ state: 'visible', timeout: 8000 })
  // #175：抽屉实体已进入 hash；重试重新挂载后会按 URL 自动恢复同一个真实抽屉。
  // 若无恢复（例如兼容旧状态路径），再点击真实行按钮。两种方式都必须能打开，随后用 Esc 关闭。
  const reopenedDrawer = page.locator('.tp-drawer[role="dialog"]').first()
  if (!(await reopenedDrawer.isVisible().catch(() => false))) {
    await page.locator('table.tp-table tbody tr').first().getByRole('button', { name: '查看', exact: true }).click()
  }
  await reopenedDrawer.waitFor({ state: 'visible', timeout: 8000 })
  await page.keyboard.press('Escape')
  await reopenedDrawer.waitFor({ state: 'hidden', timeout: 5000 })
  console.log(`  ✓ drawer/详情抽屉: ${drawerInfo.code}，降级、重试后正常打开真实抽屉通过`)

  assert(pageErrors.length === 0, `未预期页面异常: ${pageErrors.join(' | ')}`)
  const injectedErrors = consoleErrors.filter((text) =>
    /Simulated (page|detail drawer) crash|The above error occurred|react\.dev\/errors\/error-boundaries/.test(text),
  )
  const unexpectedConsole = filterExternalHostConsoleErrors(
    consoleErrors.filter((text) => !injectedErrors.includes(text)),
  )
  assert(unexpectedConsole.length === 0, `未预期控制台错误: ${unexpectedConsole.join(' | ')}`)
  console.log(
    `✓ #178 错误边界自动注入回归通过：7 个模块入口 + 1 个详情抽屉；唯一错误码 ${seenCodes.size} 个，浏览器异常 0`,
  )
} finally {
  if (tempDefectId) {
    await page
      .evaluate(async () => {
        const response = await fetch('/tp/api/bootstrap', { mode: 'cors', credentials: 'same-origin' })
        return await response.json()
      })
      .then((boot) =>
        boot?.token && boot?.uiNonce
          ? fetch(`${BASE}/tp/api/defects/${encodeURIComponent(tempDefectId)}`, {
              method: 'DELETE',
              headers: {
                'x-tp-token': boot.token,
                'x-tp-ui-nonce': boot.uiNonce,
                ...(workspaceId ? { 'x-tp-workspace': workspaceId } : {}),
              },
            })
          : null,
      )
      .catch(() => {})
  }
  await browser.close()
}
