/**
 * 交互级浏览器端到端回归测试（Playwright 真实宿主）：
 * 覆盖 41 组跨模块真实交互闭环（接口分栏调试、三栏 SQL 工作台、SSE 实时进度、APK 拖拽与模拟安装、
 * 用例评审与追溯矩阵、缺陷看板与 GitHub 同步、Web 多浏览器矩阵等）。
 *
 * 前置：真实宿主已启动（`./scripts/audit-host.command` 或 `dsh qa-audit --port 7801 --no-open`），且本机可用 Chrome。
 * 用法：
 *   pnpm test:e2e
 *   node scripts/e2e-interactive.mjs --token <token> --base http://127.0.0.1:7801
 */
import fs from 'node:fs'
import http from 'node:http'
import { execFileSync } from 'node:child_process'
import { chromium } from 'playwright-core'
import { bootstrapTpApi, filterExternalHostConsoleErrors, resolveHostWebToken } from './dsh-bootstrap.mjs'

const args = process.argv.slice(2)
const getArg = (name, fallback = '') => {
  const i = args.indexOf(`--${name}`)
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback
}

const BASE = getArg('base', 'http://127.0.0.1:7801')
const HOST_LOG = getArg('host-log', '/tmp/tp-audit/host-7801.log')

const WEB_TOKEN = resolveHostWebToken({ explicit: getArg('token', ''), hostLog: HOST_LOG })
if (!WEB_TOKEN) {
  console.error('✗ 未找到宿主访问令牌，请先启动 ./scripts/audit-host.command 或传入 --token')
  process.exit(1)
}

function buildTarget() {
  const url = new URL(BASE)
  url.searchParams.set('token', WEB_TOKEN)
  return url.toString()
}

let tpToken = ''
let dshCookie = ''
let activeWorkspaceId = ''

async function ensureTpToken() {
  if (tpToken) return tpToken
  const boot = await bootstrapTpApi(BASE, { webToken: WEB_TOKEN, cookie: dshCookie })
  tpToken = boot.token
  tpUiNonce = boot.uiNonce
  dshCookie = boot.cookie
  return tpToken
}

let tpUiNonce = ''

async function api(path, options = {}) {
  const token = await ensureTpToken()
  const headers = {
    'x-tp-token': token,
    ...(tpUiNonce ? { 'x-tp-ui-nonce': tpUiNonce } : {}),
    ...(activeWorkspaceId ? { 'x-tp-workspace': activeWorkspaceId } : {}),
    ...(options.body ? { 'content-type': 'application/json' } : {}),
    ...(options.headers || {}),
  }
  const res = await fetch(`${BASE}${path}`, { ...options, headers })
  const text = await res.text()
  let data
  try {
    data = JSON.parse(text)
  } catch {
    data = text
  }
  if (!res.ok) {
    throw new Error(
      `${options.method || 'GET'} ${path} -> ${res.status}: ${typeof data === 'string' ? data : JSON.stringify(data)}`,
    )
  }
  return data
}

function assert(cond, msg) {
  if (!cond) throw new Error(`Assertion failed: ${msg}`)
}

async function waitUntil(fn, msg, timeout = 20000) {
  const deadline = Date.now() + timeout
  let lastError = null
  while (Date.now() < deadline) {
    try {
      const value = await fn()
      if (value) return value
    } catch (error) {
      lastError = error
    }
    await page.waitForTimeout(250)
  }
  throw new Error(`等待超时：${msg}${lastError ? `（${lastError.message}）` : ''}`)
}

// 1. 启动本地回环桩服务，供接口调试与异步节点流使用
const stubServer = http.createServer((req, res) => {
  const url = new URL(req.url || '/', 'http://127.0.0.1')
  if (url.pathname === '/e2e/user') {
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ ok: true, user: { id: 42, role: 'admin' }, token: 'tok-e2e' }))
    return
  }
  if (url.pathname === '/e2e/step') {
    const delay = Number.parseInt(url.searchParams.get('delay') || '120', 10)
    setTimeout(
      () => {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ ok: true, step: 'done' }))
      },
      Math.max(20, Math.min(delay, 2000)),
    )
    return
  }
  if (url.pathname === '/e2e/page') {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
    res.end('<!doctype html><html><body><h1 id="e2e-title">E2E Web Page</h1></body></html>')
    return
  }
  res.writeHead(404, { 'content-type': 'application/json' })
  res.end(JSON.stringify({ ok: false }))
})

await new Promise((resolve) => stubServer.listen(0, '127.0.0.1', resolve))
const stubPort = stubServer.address().port
const stubBase = `http://127.0.0.1:${stubPort}`
let fParityZipPath = ''
let fParityZipSource = ''

// 2. 创建临时 SQLite 数据库
const dbFile = `/tmp/tp-e2e-sql-${process.pid}.db`
execFileSync('sqlite3', [
  dbFile,
  'CREATE TABLE e2e_users (id INTEGER PRIMARY KEY, name TEXT); INSERT INTO e2e_users VALUES (1, "Alice"), (2, "Bob");',
])
// 用于验证 SQL 工作台在连接离线时的错误可见性与重试入口（文件在保存连接后删除）。
const offlineDbFile = `/tmp/tp-e2e-sql-offline-${process.pid}.db`
execFileSync('sqlite3', [offlineDbFile, 'CREATE TABLE e2e_offline (id INTEGER PRIMARY KEY);'])

const created = {
  envId: '',
  ifaceId: '',
  dbId: '',
  scenarioId: '',
  offlineDbId: '',
  modAId: '',
  modBId: '',
  clarId: '',
  tpAId: '',
  tpBId: '',
  caseRefId: '',
  caseCreatedId: '',
  coverageCaseId: '',
  case42ScenarioId: '',
  case42InterfaceId: '',
  viewId: '',
  defectIds: [],
  runIds: [],
  extraCaseIds: [],
  failScenarioId: '',
  failIfaceId: '',
  acScenarioId: '',
  isoWebEnvId: '',
  isoPerfEnvId: '',
  isoWebSuiteId: '',
  a3InterfaceId: '',
  a3ScenarioId: '',
  a8InterfaceIds: [],
  a8MappingIds: [],
  a8ScenarioId: '',
  a11InterfaceId: '',
  a11FixtureId: '',
  a11ScenarioId: '',
  a12InterfaceId: '',
  a12SuiteId: '',
  a12BatchId: '',
  a12ScenarioIds: [],
  a12CaseIds: [],
  a13BaseId: '',
  a13ParentId: '',
  a13DraftId: '',
  a13ScenarioId: '',
  a14InterfaceId: '',
  a14ScenarioIds: [],
  a14BatchId: '',
  a17DocId: '',
  a18EnvId: '',
  a18CloneEnvId: '',
  a19InterfaceId: '',
  a19ScenarioIds: [],
  a19SuiteId: '',
  a19CopySuiteId: '',
  a20EnvId: '',
  fDocIds: [],
  fModuleIds: [],
  fFolderIds: [],
  fArchiveIds: [],
  a20SuiteId: '',
  a20PlanId: '',
  a20BatchId: '',
  a22InterfaceId: '',
  a22RunId: '',
}
const consoleErrors = []
const expectedOfflineConsoleErrors = []
const expectedConflictConsoleErrors = []
// 仅 E2E 7「离线连接错误可见性」窗口允许浏览器为预期 422 打出的资源加载日志；
// 仅 E2E 10「引用删除拦截」窗口允许浏览器为预期 409 打出的资源加载日志；
// 其它任何时间、任何其它文案的 console error 仍全部计入零报错断言。
let allowExpected422 = false
let allowExpected409 = false
let allowExpectedInterface500 = false
let collector424Count = 0
const sseRequests = []
/** 原缺陷模块显隐状态；仅 #281 的隐藏态回归会临时修改，并在 finally 中恢复。 */
let defectVisibilityBefore = null
/** 真实 UI 当前选中的工作区（由插件请求头观察得到；创建测试资产必须落在同一工作区）。 */
let uiWorkspaceId = ''

const browser = await chromium.launch({ channel: 'chrome', headless: true })
const context = await browser.newContext({ viewport: { width: 1600, height: 944 }, acceptDownloads: true })
await context.grantPermissions(['clipboard-read', 'clipboard-write']).catch(() => {})
const page = await context.newPage()
page.on('response', (res) => {
  if (res.status() === 424 && /\/tp\/api\/perf\/collectors\/[^/]+\/query/.test(res.url())) {
    collector424Count += 1
  }
})
page.on('console', (msg) => {
  if (msg.type() !== 'error') return
  const text = msg.text()
  if (allowExpected422 && text.includes('the server responded with a status of 422')) {
    expectedOfflineConsoleErrors.push(text)
    return
  }
  if (allowExpected409 && text.includes('the server responded with a status of 409')) {
    expectedConflictConsoleErrors.push(text)
    return
  }
  if (allowExpectedInterface500 && text.includes('the server responded with a status of 500')) {
    return
  }
  // 本地工作区若预先配置了 Prometheus 采集器且本机未启动 Prometheus，性能概览迷你曲线会返回 424，属外部依赖未启动而非页面 bug
  if (collector424Count > 0 && text.includes('the server responded with a status of 424')) {
    collector424Count -= 1
    return
  }
  consoleErrors.push(text)
})
page.on('pageerror', (err) => consoleErrors.push(`pageerror: ${err.message}`))
page.on('request', (req) => {
  if (/\/tp\/api\/runs\/RUN-\d+\/events/.test(req.url())) sseRequests.push(req.url())
  const workspaceHeader = req.headers()['x-tp-workspace']
  if (workspaceHeader && !uiWorkspaceId) uiWorkspaceId = workspaceHeader
})

async function openTestPilot(targetPage = page) {
  await targetPage.goto(buildTarget(), { waitUntil: 'domcontentloaded' })
  const topnav = targetPage.locator('.tp-topnav')
  for (let attempt = 0; attempt < 6; attempt += 1) {
    if (await topnav.isVisible().catch(() => false)) return
    const direct = targetPage.locator('button').filter({ hasText: 'TestPilot' }).first()
    if ((await direct.count()) > 0 && (await direct.isVisible().catch(() => false))) {
      await direct.click({ timeout: 5000 }).catch(() => {})
      await targetPage.waitForTimeout(1200)
      if (await topnav.isVisible().catch(() => false)) return
    }
    const more = targetPage.locator('button').filter({ hasText: /^更多/ }).first()
    if ((await more.count()) > 0 && (await more.isVisible().catch(() => false))) {
      await more.click().catch(() => {})
      await targetPage.waitForTimeout(600)
      const item = targetPage.getByText('TestPilot', { exact: true }).last()
      if ((await item.count()) > 0) {
        await item.click({ timeout: 5000 }).catch(() => {})
        await targetPage.waitForTimeout(1400)
        if (await topnav.isVisible().catch(() => false)) return
      }
    }
    await targetPage.waitForTimeout(1000)
  }
  await topnav.waitFor({ state: 'visible', timeout: 15000 })
}

async function clickTopModule(label) {
  await page.locator('.tp-topnav button', { hasText: label }).first().click()
}

async function clickSubmenu(label) {
  await page.locator('.tp-subnav button', { hasText: label }).first().click()
}

try {
  await openTestPilot()
  for (let i = 0; i < 20 && !uiWorkspaceId; i += 1) await page.waitForTimeout(250)
  const reg = await api('/tp/api/workspace-registry').catch(() => null)
  // 工作区列表顺序可能随新建工作区变化，不能假设 registry[0] 就是当前 UI 选中的工作区。
  if (uiWorkspaceId) activeWorkspaceId = uiWorkspaceId
  else if (reg?.workspaceIds?.length) activeWorkspaceId = reg.workspaceIds[0]

  // 幂等清理可能残留的同名 E2E 资产（如上次进程被中断），避免 409/422 重名阻塞
  for (const ep of [
    '/tp/api/defects',
    '/tp/api/cases',
    '/tp/api/testpoints',
    '/tp/api/clarifications',
    '/tp/api/function-modules',
    '/tp/api/perf/scenarios',
    '/tp/api/webscripts',
    '/tp/api/scenarios',
    '/tp/api/db/connections',
    '/tp/api/interfaces',
    '/tp/api/environments',
  ]) {
    const list = await api(`${ep}?limit=200`).catch(() => null)
    for (const item of list?.items || []) {
      const label = typeof item?.name === 'string' ? item.name : typeof item?.title === 'string' ? item.title : ''
      if (label.startsWith('E2E_')) {
        await api(`${ep}/${item.id}`, { method: 'DELETE' }).catch(() => {})
      }
    }
  }

  // 预置测试资产
  const envRes = await api('/tp/api/environments', {
    method: 'POST',
    body: JSON.stringify({ name: 'E2E_STUB_ENV', baseUrl: stubBase }),
  })
  created.envId = envRes.item.id

  const ifaceRes = await api('/tp/api/interfaces', {
    method: 'POST',
    body: JSON.stringify({
      name: 'E2E_用户详情',
      method: 'GET',
      path: '/e2e/user',
      module: 'E2E',
      summary: 'E2E split workbench test',
      headers: {},
      body: '',
    }),
  })
  created.ifaceId = ifaceRes.item.id

  const dbRes = await api('/tp/api/db/connections', {
    method: 'POST',
    body: JSON.stringify({ name: 'E2E_SQLITE_DB', kind: 'sqlite', path: dbFile }),
  })
  created.dbId = dbRes.item.id

  const scRes = await api('/tp/api/scenarios', {
    method: 'POST',
    body: JSON.stringify({
      name: 'E2E_SSE_SCENARIO',
      description: 'E2E async SSE test',
      steps: [
        { kind: 'request', interfaceId: created.ifaceId, name: '步骤一：调用接口' },
        { kind: 'wait', waitMs: 800, name: '步骤二：等待 800ms' },
        { kind: 'request', interfaceId: created.ifaceId, name: '步骤三：复核接口' },
      ],
    }),
  })
  created.scenarioId = scRes.item.id
  await api(`/tp/api/scenarios/${created.scenarioId}`, {
    method: 'PATCH',
    body: JSON.stringify({ status: 'confirmed' }),
  })
  const case42Scenario = await api('/tp/api/cases', {
    method: 'POST',
    body: JSON.stringify({
      title: 'E2E_42_场景流专属用例',
      kind: 'api',
      priority: 'P2',
      steps: ['检查节点流关联用例上下文'],
      scenarioId: created.scenarioId,
    }),
  })
  created.case42ScenarioId = case42Scenario.item.id
  const case42Interface = await api('/tp/api/cases', {
    method: 'POST',
    body: JSON.stringify({
      title: 'E2E_42_接口流专属用例',
      kind: 'api',
      priority: 'P2',
      steps: ['检查接口详情关联用例上下文'],
      interfaceId: created.ifaceId,
    }),
  })
  created.case42InterfaceId = case42Interface.item.id

  const webRes = await api('/tp/api/webscripts', {
    method: 'POST',
    body: JSON.stringify({
      name: 'E2E_WEB_ASYNC',
      description: 'E2E async Web SSE playback',
      source:
        "export default async function ({ page, baseUrl, step, assert }) {\n  await step('打开页面', async () => { await page.goto(baseUrl + '/e2e/page') })\n  await step('检查标题', async () => { assert((await page.textContent('#e2e-title'))?.includes('E2E Web Page')) })\n}\n",
      headless: true,
    }),
  })
  created.webId = webRes.item.id
  await api(`/tp/api/webscripts/${created.webId}`, {
    method: 'PATCH',
    body: JSON.stringify({ status: 'confirmed' }),
  })

  const perfRes = await api('/tp/api/perf/scenarios', {
    method: 'POST',
    body: JSON.stringify({
      name: 'E2E_PERF_SSE',
      method: 'GET',
      url: `${stubBase}/e2e/user`,
      vus: 2,
      durationSec: 2,
    }),
  })
  created.perfId = perfRes.item.id
  await api(`/tp/api/perf/scenarios/${created.perfId}`, {
    method: 'PATCH',
    body: JSON.stringify({ status: 'confirmed' }),
  })

  // ── 用例 1：接口分栏调试一键生成断言 ─────────────────────────────────
  await clickTopModule('接口自动化')
  await clickSubmenu('接口管理')
  const ifaceRow = page.locator('tr', { hasText: 'E2E_用户详情' }).first()
  await ifaceRow.waitFor({ state: 'visible', timeout: 10000 })
  await ifaceRow.locator('button', { hasText: '详情' }).click()

  const drawer = page.locator('.tp-drawer')
  await drawer.waitFor({ state: 'visible', timeout: 10000 })
  await drawer.locator('[role="tab"]', { hasText: '调试' }).click()
  await drawer.locator('.tp-split-workbench').waitFor({ state: 'visible', timeout: 10000 })

  // 选择刚创建的 E2E_STUB_ENV
  const envTrigger = drawer.locator('.tp-select-trigger').first()
  await envTrigger.click()
  await page.locator('.tp-select-option', { hasText: 'E2E_STUB_ENV' }).first().click()

  // 点击执行并等待响应区出现返回值与响应字段速采（草稿态下顶栏「确认」为唯一 primary，此处「执行」为次级按钮）
  const drawerPrimaryCount = await drawer.locator('button.tp-btn-primary:visible').count()
  assert(drawerPrimaryCount === 1, `接口详情抽屉应仅保留 1 个可见主按钮，实际：${drawerPrimaryCount}`)
  await drawer.locator('.tp-split-workbench').getByRole('button', { name: '执行', exact: true }).click()
  await drawer
    .locator('.tp-split-workbench')
    .locator('text=响应字段速采')
    .first()
    .waitFor({ state: 'visible', timeout: 10000 })
  await drawer
    .locator('.tp-split-workbench')
    .locator('text=admin')
    .first()
    .waitFor({ state: 'visible', timeout: 10000 })

  // 点击第一个「+ 断言」与「+ 提取」按钮
  const addAssertBtn = drawer.locator('button', { hasText: '+ 断言' }).first()
  await addAssertBtn.waitFor({ state: 'visible', timeout: 10000 })
  await addAssertBtn.click()
  await drawer.locator('text=已添加断言：').first().waitFor({ state: 'visible', timeout: 10000 })

  const addExtractBtn = drawer.locator('button', { hasText: '+ 提取' }).first()
  await addExtractBtn.click()
  await drawer.locator('text=已添加变量提取：').first().waitFor({ state: 'visible', timeout: 10000 })

  await drawer.locator('button[aria-label="关闭"]').click()
  console.log('✓ E2E 1: 接口分栏调试执行与一键「+ 断言 / + 提取」闭环通过')

  // ── 用例 2：三栏 SQL 工作台执行与导出 ────────────────────────────────
  await clickTopModule('数据库配置')
  await clickSubmenu('SQL 查询')
  await page.locator('.tp-sql-workbench').waitFor({ state: 'visible', timeout: 10000 })

  // 选择刚创建的 E2E_SQLITE_DB
  const dbSelect = page.locator('.tp-sql-workbench button[aria-label="选择数据库"]').first()
  await dbSelect.click()
  await page.locator('.tp-select-option', { hasText: 'E2E_SQLITE_DB' }).first().click()

  // 点击 e2e_users 的「查前20」并运行查询
  const tableItem = page.locator('.tp-sql-sidebar', { hasText: 'e2e_users' }).first()
  await tableItem.waitFor({ state: 'visible', timeout: 10000 })
  await page.locator('.tp-sql-sidebar button', { hasText: '查前20' }).first().click()
  await page.locator('.tp-sql-workbench button.tp-btn-primary').first().click()

  // 验证结果表格渲染 Alice / Bob
  await page.locator('.tp-sql-workbench td', { hasText: 'Alice' }).first().waitFor({ state: 'visible', timeout: 10000 })
  await page.locator('.tp-sql-workbench td', { hasText: 'Bob' }).first().waitFor({ state: 'visible', timeout: 10000 })

  // 导出 CSV 与 JSON 下载验证（已收拢至 ActionMenu）
  await page.locator('.tp-sql-workbench button', { hasText: '导出' }).first().click()
  const [csvDownload] = await Promise.all([
    page.waitForEvent('download', { timeout: 10000 }),
    page.locator('[role="menuitem"]', { hasText: '导出 CSV' }).click(),
  ])
  assert(
    csvDownload.suggestedFilename().endsWith('.csv'),
    `unexpected CSV filename: ${csvDownload.suggestedFilename()}`,
  )

  await page.locator('.tp-sql-workbench button', { hasText: '导出' }).first().click()
  const [jsonDownload] = await Promise.all([
    page.waitForEvent('download', { timeout: 10000 }),
    page.locator('[role="menuitem"]', { hasText: '导出 JSON' }).click(),
  ])
  assert(
    jsonDownload.suggestedFilename().endsWith('.json'),
    `unexpected JSON filename: ${jsonDownload.suggestedFilename()}`,
  )
  console.log('✓ E2E 2: 三栏 SQL 工作台查表、渲染与 CSV/JSON 导出闭环通过')

  // ── 用例 3：异步节点流 SSE 实时步骤渲染 ──────────────────────────────
  await clickTopModule('接口自动化')
  await clickSubmenu('测试用例')
  // API「测试用例」页同时有节点流和用例两张表，关联用例也可能在文本中带节点流名；用编排按钮锁定节点流行。
  const scRow = page
    .locator('tr', { hasText: 'E2E_SSE_SCENARIO' })
    .filter({ has: page.getByRole('button', { name: '打开编排', exact: true }) })
    .first()
  await scRow.waitFor({ state: 'visible', timeout: 10000 })
  await scRow.locator('button', { hasText: '执行' }).first().click()

  const scDrawer = page.locator('.tp-drawer')
  await scDrawer.waitFor({ state: 'visible', timeout: 10000 })

  // 选择环境并勾选「后台执行」
  const scEnvTrigger = scDrawer.locator('.tp-select-trigger').first()
  await scEnvTrigger.click()
  await page.locator('.tp-select-option', { hasText: 'E2E_STUB_ENV' }).first().click()

  const bgCheckbox = scDrawer.locator('label', { hasText: '后台执行' }).locator('input[type="checkbox"]')
  if (!(await bgCheckbox.isChecked())) await bgCheckbox.check()

  const scSsePromise = page.waitForRequest((req) => /\/tp\/api\/runs\/RUN-\d+\/events/.test(req.url()), {
    timeout: 10000,
  })
  await scDrawer.locator('button.tp-btn-primary', { hasText: '执行' }).click()

  // 等待页面后台执行队列出现并转为「通过」，且确认触发了 /tp/api/runs/RUN-.../events SSE 订阅
  const bgRunItem = page.locator('.tp-async-run-card, .tp-panel', { hasText: 'E2E_SSE_SCENARIO' }).first()
  await bgRunItem.waitFor({ state: 'visible', timeout: 10000 })
  await scSsePromise
  await scRow
    .locator('.tp-badge-passed, .tp-badge-confirmed', { hasText: '通过' })
    .first()
    .waitFor({ state: 'visible', timeout: 15000 })
  console.log(`✓ E2E 3: 异步节点流 SSE 实时步骤渲染通过（捕获 ${sseRequests.length} 条 EventSource 订阅）`)

  // ── 用例 4：Web 脚本异步回放（SSE 步骤快照） ─────────────────────────
  const sseBeforeWeb = sseRequests.length
  await clickTopModule('Web 自动化')
  await clickSubmenu('自动化用例')
  const webRow = page.locator('.tp-web-row', { hasText: 'E2E_WEB_ASYNC' }).first()
  await webRow.waitFor({ state: 'visible', timeout: 10000 })
  await webRow.locator('button', { hasText: '执行' }).first().click()

  const webDrawer = page.locator('.tp-drawer')
  await webDrawer.waitFor({ state: 'visible', timeout: 10000 })
  const webEnvTrigger = webDrawer.locator('.tp-select-trigger').first()
  if (await webEnvTrigger.count()) {
    await webEnvTrigger.click()
    const opt = page.locator('.tp-select-option', { hasText: 'E2E_STUB_ENV' }).first()
    if (await opt.count()) await opt.click()
    else await page.keyboard.press('Escape')
  }
  const webBgCheckbox = webDrawer.locator('label', { hasText: '后台执行' }).locator('input[type="checkbox"]')
  if (!(await webBgCheckbox.isChecked())) await webBgCheckbox.check()
  const webSsePromise = page.waitForRequest((req) => /\/tp\/api\/runs\/RUN-\d+\/events/.test(req.url()), {
    timeout: 15000,
  })
  await webDrawer.locator('button.tp-btn-primary', { hasText: '后台执行' }).click()

  await clickSubmenu('测试报告')
  const webRunRow = page.locator('tr, .tp-async-run-card', { hasText: 'E2E_WEB_ASYNC' }).first()
  await webRunRow.waitFor({ state: 'visible', timeout: 15000 })
  await webSsePromise
  await page
    .locator('tr', { hasText: 'E2E_WEB_ASYNC' })
    .locator('.tp-badge-passed, .tp-badge-confirmed', { hasText: '通过' })
    .first()
    .waitFor({ state: 'visible', timeout: 30000 })
  console.log(
    `✓ E2E 4: Web 脚本异步回放 SSE 步骤快照通过（新增 ${sseRequests.length - sseBeforeWeb} 条 EventSource 订阅）`,
  )

  // ── 用例 5：压测实时指标曲线（SSE） ──────────────────────────────────
  const sseBeforePerf = sseRequests.length
  await clickTopModule('性能测试')
  await clickSubmenu('压测场景')
  const perfRow = page.locator('tr', { hasText: 'E2E_PERF_SSE' }).first()
  await perfRow.waitFor({ state: 'visible', timeout: 10000 })
  const perfSsePromise = page.waitForRequest((req) => /\/tp\/api\/runs\/RUN-\d+\/events/.test(req.url()), {
    timeout: 10000,
  })
  await perfRow.locator('button', { hasText: '开始压测' }).first().click()

  const perfDrawer = page.locator('.tp-drawer')
  await perfDrawer.waitFor({ state: 'visible', timeout: 10000 })
  await perfSsePromise
  await perfDrawer.locator('.tp-bars .tp-bar-col').first().waitFor({ state: 'visible', timeout: 20000 })
  console.log(
    `✓ E2E 5: 压测实时指标曲线 SSE 渲染通过（新增 ${sseRequests.length - sseBeforePerf} 条 EventSource 订阅）`,
  )
  await perfDrawer.locator('button[aria-label="关闭"]').first().click()

  // ── 用例 6：全局 .apk 拖拽安装投放层与环境模拟面板（#147） ──────────
  let apkInstallCalls = 0
  page.on('request', (req) => {
    if (req.url().includes('/tp/api/android/apps/install')) apkInstallCalls += 1
  })
  await page.evaluate(() => {
    const target = document.querySelector('.tp-module')
    if (!target) throw new Error('missing .tp-module')
    const dtTxt = new DataTransfer()
    dtTxt.items.add(new File(['hello'], 'notes.txt', { type: 'text/plain' }))
    target.dispatchEvent(new DragEvent('dragenter', { bubbles: true, cancelable: true, dataTransfer: dtTxt }))
    target.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: dtTxt }))
  })
  await page
    .locator('[data-testid="apk-drop-overlay"]', { hasText: '仅支持 .apk' })
    .waitFor({ state: 'visible', timeout: 5000 })
  await page.evaluate(() => {
    const target = document.querySelector('.tp-module')
    const dtTxt = new DataTransfer()
    dtTxt.items.add(new File(['hello'], 'notes.txt', { type: 'text/plain' }))
    target?.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dtTxt }))
  })
  await page.locator('[data-testid="apk-drop-overlay"]').waitFor({ state: 'hidden', timeout: 5000 })
  assert(apkInstallCalls === 0, 'non-apk drop must not call /tp/api/android/apps/install')

  await page.evaluate(() => {
    const target = document.querySelector('.tp-module')
    const dtApk = new DataTransfer()
    dtApk.items.add(new File(['PK\x03\x04'], 'demo.apk', { type: 'application/vnd.android.package-archive' }))
    target?.dispatchEvent(new DragEvent('dragenter', { bubbles: true, cancelable: true, dataTransfer: dtApk }))
    target?.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: dtApk }))
  })
  await page.locator('[data-testid="apk-drop-overlay"]').waitFor({ state: 'visible', timeout: 5000 })
  await page.evaluate(() => {
    const target = document.querySelector('.tp-module')
    const dtApk = new DataTransfer()
    dtApk.items.add(new File(['PK\x03\x04'], 'demo.apk', { type: 'application/vnd.android.package-archive' }))
    target?.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dtApk }))
  })
  await page.locator('[data-testid="apk-drop-overlay"]').waitFor({ state: 'hidden', timeout: 5000 })
  await page.locator('[data-testid="apk-install-panel"]').waitFor({ state: 'visible', timeout: 10000 })
  console.log('✓ E2E 6: 全局 .apk 拖拽投放层与环境模拟安装面板切换通过')

  // ── 用例 7：SQL 工作台连接离线 → 可见的错误原因与重试入口 ─────────────
  // 复用当前页面与工作区上下文；此窗口只放行浏览器为预期 422 打印的资源加载日志。
  const offlineDbRes = await api('/tp/api/db/connections', {
    method: 'POST',
    body: JSON.stringify({ name: 'E2E_OFFLINE_DB', kind: 'sqlite', path: offlineDbFile }),
  })
  created.offlineDbId = offlineDbRes?.item?.id || ''
  assert(Boolean(created.offlineDbId), `创建离线回归连接失败：${JSON.stringify(offlineDbRes).slice(0, 200)}`)
  fs.unlinkSync(offlineDbFile) // 连接校验通过后删除库文件，模拟「连接离线 / 文件失效」
  let offlineTableRequests = 0
  const onOfflineRequest = (req) => {
    if (req.url().includes(`/tp/api/db/connections/${created.offlineDbId}/tables`)) offlineTableRequests += 1
  }
  page.on('request', onOfflineRequest)
  allowExpected422 = true
  try {
    await clickTopModule('数据库配置')
    await clickSubmenu('SQL 查询')
    await page.locator('.tp-sql-workbench').waitFor({ state: 'visible', timeout: 10000 })
    const offlineError = page.locator('.tp-sql-sidebar .tp-error')
    await offlineError.waitFor({ state: 'visible', timeout: 10000 })
    const offlineErrorText = await offlineError.innerText()
    assert(offlineErrorText.includes('数据表读取失败'), `离线连接应展示读取失败原因，实际：${offlineErrorText}`)
    assert(
      offlineErrorText.includes('无法连接') || offlineErrorText.includes('数据库'),
      `离线错误文案应可读，实际：${offlineErrorText}`,
    )
    const beforeRetry = offlineTableRequests
    await offlineError.locator('button', { hasText: '重试' }).click()
    await page.waitForTimeout(1200)
    assert(offlineTableRequests > beforeRetry, '点击「重试」后应重新请求数据表')
    await offlineError.waitFor({ state: 'visible', timeout: 5000 })
    console.log('✓ E2E 7: SQL 工作台离线连接错误可见、可重试，且不静默显示空表')
  } finally {
    allowExpected422 = false
    page.off('request', onOfflineRequest)
  }
  assert(
    expectedOfflineConsoleErrors.length >= 1,
    `离线 422 应真实发生并被 UI 捕获，实际未观测到资源加载日志（可能选择了错误连接）`,
  )

  // ── 用例 8：待澄清事项单选方案卡片确认 + 补充结论 + 列表回显 ─────────────
  const modARes = await api('/tp/api/function-modules', {
    method: 'POST',
    body: JSON.stringify({ name: 'E2E_订单模块', description: 'E2E 功能测试模块 A' }),
  })
  created.modAId = modARes?.item?.id || ''
  assert(Boolean(created.modAId), `创建功能模块 A 失败：${JSON.stringify(modARes).slice(0, 200)}`)

  const modBRes = await api('/tp/api/function-modules', {
    method: 'POST',
    body: JSON.stringify({ name: 'E2E_支付模块', description: 'E2E 功能测试模块 B' }),
  })
  created.modBId = modBRes?.item?.id || ''
  assert(Boolean(created.modBId), `创建功能模块 B 失败：${JSON.stringify(modBRes).slice(0, 200)}`)

  const clarRes = await api('/tp/api/clarifications', {
    method: 'POST',
    body: JSON.stringify({
      title: 'E2E_超时订单自动取消边界',
      moduleId: created.modAId,
      background: '订单超过 30 分钟未支付时，库存释放策略在需求文档中存在两处不同描述。',
      impact: '影响订单超时状态机与库存回滚用例设计。',
      options: [
        { label: '方案 A：超时自动关闭并立即释放库存', description: '由定时任务每分钟扫描释放', recommended: true },
        { label: '方案 B：仅标记已过期，需人工干预释放', description: '保留库存占用直到客服处理' },
      ],
    }),
  })
  created.clarId = clarRes?.item?.id || ''
  assert(Boolean(created.clarId), `创建待澄清事项失败：${JSON.stringify(clarRes).slice(0, 200)}`)

  const tpARes = await api('/tp/api/testpoints', {
    method: 'POST',
    body: JSON.stringify({
      title: 'E2E_订单超时关闭测试点',
      moduleId: created.modAId,
      category: 'functional',
      priority: 'P0',
      description: '验证订单超时自动关闭流程',
    }),
  })
  created.tpAId = tpARes?.item?.id || ''
  assert(Boolean(created.tpAId), `创建测试点 A 失败：${JSON.stringify(tpARes).slice(0, 200)}`)

  const tpBRes = await api('/tp/api/testpoints', {
    method: 'POST',
    body: JSON.stringify({
      title: 'E2E_支付回调幂等测试点',
      moduleId: created.modBId,
      category: 'functional',
      priority: 'P1',
      description: '验证支付回调重复推送幂等处理',
    }),
  })
  created.tpBId = tpBRes?.item?.id || ''
  assert(Boolean(created.tpBId), `创建测试点 B 失败：${JSON.stringify(tpBRes).slice(0, 200)}`)

  await clickTopModule('功能测试')
  await clickSubmenu('待澄清事项')
  const clarRow = page.locator('tr', { hasText: 'E2E_超时订单自动取消边界' }).first()
  await clarRow.waitFor({ state: 'visible', timeout: 10000 })
  await clarRow.locator('button', { hasText: '去确认' }).first().click()

  const clarDrawer = page.locator('.tp-drawer')
  await clarDrawer.waitFor({ state: 'visible', timeout: 10000 })
  const optA = clarDrawer.locator('.tp-clar-option', { hasText: '方案 A：超时自动关闭并立即释放库存' }).first()
  const optB = clarDrawer.locator('.tp-clar-option', { hasText: '方案 B：仅标记已过期，需人工干预释放' }).first()
  await optA.waitFor({ state: 'visible', timeout: 5000 })
  // 推荐方案若默认预选，先切到方案 B 再切回方案 A，验证单选互斥切换
  await optB.click()
  assert((await optB.getAttribute('aria-checked')) === 'true', '点击候选方案 B 后 aria-checked 应为 true')
  await optA.click()
  assert((await optA.getAttribute('aria-checked')) === 'true', '点击候选方案 A 后 aria-checked 应为 true')
  assert((await optB.getAttribute('aria-checked')) === 'false', '切回方案 A 后方案 B 应取消选中')
  await clarDrawer.locator('textarea').last().fill('确认按方案 A 执行，并在关闭后发送站内通知')
  await clarDrawer.locator('.tp-drawer-foot button', { hasText: '确认已澄清' }).click()
  await clarDrawer
    .locator('.tp-clar-resolved-title', { hasText: '已确认结论' })
    .waitFor({ state: 'visible', timeout: 10000 })
  await clarDrawer
    .locator('text=确认按方案 A 执行，并在关闭后发送站内通知')
    .first()
    .waitFor({ state: 'visible', timeout: 5000 })
  await clarDrawer.locator('button[aria-label="关闭"]').first().click()
  await clarDrawer.waitFor({ state: 'hidden', timeout: 5000 })

  // 切到「全部状态」或查看列表中的已确认结论回显
  const clarStatusTrigger = page.locator('.tp-filter-bar button[aria-label="按状态筛选"]').first()
  if ((await clarStatusTrigger.count()) > 0) {
    await clarStatusTrigger.click()
    const allOpt = page.locator('.tp-select-option', { hasText: '全部状态' }).first()
    if ((await allOpt.count()) > 0) await allOpt.click()
    else await page.keyboard.press('Escape')
  }
  const resolvedRow = page.locator('tr', { hasText: 'E2E_超时订单自动取消边界' }).first()
  await resolvedRow.waitFor({ state: 'visible', timeout: 10000 })
  const resolvedText = await resolvedRow.innerText()
  assert(resolvedText.includes('方案 A：超时自动关闭并立即释放库存'), `列表应回显已选方案，实际：${resolvedText}`)
  console.log('✓ E2E 8: 待澄清事项单选方案卡片确认与列表结论回显通过')

  // ── 用例 9：功能模块详情 Drawer 聚合展示 + 跨页带 moduleId 跳转测试点 ────
  await clickSubmenu('功能模块')
  const modRow = page.locator('tr', { hasText: 'E2E_订单模块' }).first()
  await modRow.waitFor({ state: 'visible', timeout: 10000 })
  await modRow.locator('button', { hasText: '详情' }).first().click()

  const modDrawer = page.locator('.tp-drawer')
  await modDrawer.waitFor({ state: 'visible', timeout: 10000 })
  await modDrawer.locator('text=E2E_订单超时关闭测试点').first().waitFor({ state: 'visible', timeout: 5000 })
  await modDrawer.locator('button', { hasText: '去测试点页管理' }).click()

  // 应自动跳转到测试点页，出现模块上下文筛选胶囊，且只展示模块 A 测试点、隐藏模块 B 测试点
  const ctxChip = page.locator('.tp-filter-chip', { hasText: 'E2E_订单模块' }).first()
  await ctxChip.waitFor({ state: 'visible', timeout: 10000 })
  await page.locator('tr', { hasText: 'E2E_订单超时关闭测试点' }).first().waitFor({ state: 'visible', timeout: 10000 })
  assert(
    (await page.locator('tr', { hasText: 'E2E_支付回调幂等测试点' }).count()) === 0,
    '按模块 A 筛选时不应显示模块 B 的测试点',
  )
  // 清除筛选胶囊后应能看到模块 B 测试点
  await ctxChip.locator('button').click()
  await page.locator('tr', { hasText: 'E2E_支付回调幂等测试点' }).first().waitFor({ state: 'visible', timeout: 10000 })
  console.log('✓ E2E 9: 功能模块详情 Drawer 跨页带 moduleId 筛选胶囊跳转测试点通过')

  // ── 用例 10：测试点被用例引用删除 409 拦截可见 + 解绑后删除成功 ──────────
  const refCaseRes = await api('/tp/api/cases', {
    method: 'POST',
    body: JSON.stringify({
      title: 'E2E_引用保护用例',
      kind: 'manual',
      priority: 'P1',
      moduleId: created.modAId,
      testPointId: created.tpAId,
      steps: ['打开订单页 -> 页面正常展示'],
    }),
  })
  created.caseRefId = refCaseRes?.item?.id || ''
  assert(Boolean(created.caseRefId), `创建引用测试点的用例失败：${JSON.stringify(refCaseRes).slice(0, 200)}`)

  // 尝试删除已被用例引用的 tpA：应弹出确认窗并被宿主 409 拦截且在页面展示错误
  const tpARow = page.locator('tr', { hasText: 'E2E_订单超时关闭测试点' }).first()
  await tpARow.waitFor({ state: 'visible', timeout: 10000 })
  await tpARow.locator('.tp-row-actions-more-btn').click()
  await page.locator('[role="menuitem"]', { hasText: '删除' }).click()
  const confirmModal = page.locator('.tp-modal')
  await confirmModal.waitFor({ state: 'visible', timeout: 5000 })
  allowExpected409 = true
  try {
    await confirmModal.locator('button', { hasText: '确认删除' }).click()
    const conflictErr = page.locator('.tp-alert-bar[role="alert"], .tp-error').first()
    await conflictErr.waitFor({ state: 'visible', timeout: 10000 })
    const conflictText = await conflictErr.innerText()
    assert(
      conflictText.includes('引用') || conflictText.includes(created.caseRefId) || conflictText.includes('删除'),
      `409 拦截错误应可见，实际：${conflictText}`,
    )
  } finally {
    allowExpected409 = false
  }
  assert(expectedConflictConsoleErrors.length >= 1, '预期 409 Conflict 应真实发生并被 UI 捕获')
  // 验证测试点仍在列表中
  await page.locator('tr', { hasText: 'E2E_订单超时关闭测试点' }).first().waitFor({ state: 'visible', timeout: 5000 })

  // 解绑引用用例后，再次删除 tpA 应成功移除
  await api(`/tp/api/cases/${created.caseRefId}`, { method: 'DELETE' })
  created.caseRefId = ''
  await tpARow.locator('.tp-row-actions-more-btn').click()
  await page.locator('[role="menuitem"]', { hasText: '删除' }).click()
  const confirmModal2 = page.locator('.tp-modal')
  await confirmModal2.waitFor({ state: 'visible', timeout: 5000 })
  await confirmModal2.locator('button', { hasText: '确认删除' }).click()
  await page.locator('tr', { hasText: 'E2E_订单超时关闭测试点' }).waitFor({ state: 'hidden', timeout: 10000 })
  created.tpAId = ''
  console.log('✓ E2E 10: 测试点引用删除 409 拦截错误可见且解绑后删除成功')

  // ── 用例 11：测试用例结构化新建 Drawer（模块联动过滤测试点+步骤/标签/数据保存回显）─
  await clickSubmenu('测试用例')
  await page.locator('button', { hasText: '新建用例' }).first().click()
  const caseDrawer = page.locator('.tp-drawer')
  await caseDrawer.waitFor({ state: 'visible', timeout: 10000 })

  await caseDrawer.locator('input[placeholder*="错误密码登录"]').fill('E2E_结构化支付幂等用例')
  // 选择「功能模块」为 E2E_支付模块
  const modSelectBtn = caseDrawer.locator('.tp-field', { hasText: '功能模块' }).locator('.tp-select-trigger').first()
  await modSelectBtn.click()
  await page.locator('.tp-select-option', { hasText: 'E2E_支付模块' }).first().click()

  // 选择「关联测试点」：应只过滤出 E2E_支付模块 下的 E2E_支付回调幂等测试点
  const tpSelectBtn = caseDrawer.locator('.tp-field', { hasText: '关联测试点' }).locator('.tp-select-trigger').first()
  await tpSelectBtn.click()
  await page
    .locator('.tp-select-option', { hasText: 'E2E_支付回调幂等测试点' })
    .first()
    .waitFor({ state: 'visible', timeout: 5000 })
  await page.locator('.tp-select-option', { hasText: 'E2E_支付回调幂等测试点' }).first().click()

  // 次要字段默认折叠，先像用户一样展开「更多信息」，再填写前置条件、测试数据、标签
  await caseDrawer.locator('details.tp-more-fields summary').click()
  await caseDrawer.locator('textarea[placeholder*="已存在已激活测试账号"]').waitFor({ state: 'visible', timeout: 5000 })
  await caseDrawer.locator('textarea[placeholder*="已存在已激活测试账号"]').fill('订单已创建且处于待支付状态')
  await caseDrawer.locator('textarea[placeholder*="username=demo_user"]').fill('orderNo=ORD-2026-001, amount=9900')
  const tagInput = caseDrawer.locator('input[placeholder*="输入标签后按回车"]')
  await tagInput.fill('冒烟')
  await tagInput.press('Enter')
  await tagInput.fill('幂等')
  await tagInput.press('Enter')

  // 填写双列结构化步骤（新增第 2 步）
  await caseDrawer.locator('textarea[aria-label="步骤 1 操作"]').fill('发送第一次支付成功回调请求')
  await caseDrawer.locator('textarea[aria-label="步骤 1 预期结果"]').fill('订单状态变更为已支付，返回 200')
  await caseDrawer.locator('button', { hasText: '添加步骤' }).click()
  await caseDrawer.locator('textarea[aria-label="步骤 2 操作"]').fill('使用相同流水号重放支付成功回调')
  await caseDrawer.locator('textarea[aria-label="步骤 2 预期结果"]').fill('返回幂等成功，不重复扣减库存或入账')

  // 点击固定底栏「保存草稿」
  await caseDrawer.locator('.tp-drawer-foot button[type="submit"]').click()
  await caseDrawer.waitFor({ state: 'hidden', timeout: 10000 })

  // 在列表中打开该用例详情，验证结构化字段全部回显
  const createdCaseRow = page.locator('tr', { hasText: 'E2E_结构化支付幂等用例' }).first()
  await createdCaseRow.waitFor({ state: 'visible', timeout: 10000 })
  const createdCaseIdMatch = (await createdCaseRow.innerText()).match(/CASE-\d{3,}/)
  if (createdCaseIdMatch) created.caseCreatedId = createdCaseIdMatch[0]
  await createdCaseRow.locator('button', { hasText: '查看' }).first().click()

  const caseDetailDrawer = page.locator('.tp-drawer')
  await caseDetailDrawer.waitFor({ state: 'visible', timeout: 10000 })
  const detailText = await caseDetailDrawer.innerText()
  assert(detailText.includes('订单已创建且处于待支付状态'), `详情应回显前置条件，实际：${detailText}`)
  assert(detailText.includes('ORD-2026-001'), `详情应回显测试数据，实际：${detailText}`)
  assert(detailText.includes('冒烟') && detailText.includes('幂等'), `详情应回显标签，实际：${detailText}`)
  assert(detailText.includes('使用相同流水号重放支付成功回调'), `详情应回显第 2 步操作，实际：${detailText}`)
  assert(detailText.includes('返回幂等成功，不重复扣减库存或入账'), `详情应回显第 2 步预期结果，实际：${detailText}`)
  assert(detailText.includes('E2E_支付回调幂等测试点'), `详情应回显关联测试点名称，实际：${detailText}`)
  assert(
    detailText.includes('规范来源') && detailText.includes('内置规范'),
    `未绑定团队规范的历史用例详情应显示规范来源为内置规范，实际：${detailText}`,
  )
  assert(
    detailText.includes('团队覆盖') && detailText.includes('全部按内置规范'),
    `未绑定团队规范的历史用例详情应显示全部按内置规范，实际：${detailText}`,
  )
  await caseDetailDrawer.locator('button[aria-label="关闭"]').first().click()
  console.log('✓ E2E 11: 测试用例结构化新建 Drawer（模块联动测试点 + 双列步骤/标签/数据）保存与详情回显通过')

  // ── 用例 12：缺陷管理批量状态流转（BatchBar）+ 8 列看板视图切换 ─────────
  const d1 = await api('/tp/api/defects', {
    method: 'POST',
    body: JSON.stringify({
      title: 'E2E_缺陷_批量流转A',
      severity: 'critical',
      status: 'open',
      description: 'E2E 批量流转验证 A',
    }),
  })
  const d2 = await api('/tp/api/defects', {
    method: 'POST',
    body: JSON.stringify({
      title: 'E2E_缺陷_批量流转B',
      severity: 'normal',
      status: 'open',
      description: 'E2E 批量流转验证 B',
    }),
  })
  const d3 = await api('/tp/api/defects', {
    method: 'POST',
    body: JSON.stringify({
      title: 'E2E_缺陷_草稿C',
      severity: 'minor',
      status: 'draft',
      description: 'E2E 草稿列验证 C',
    }),
  })
  for (const d of [d1, d2, d3]) {
    const id = d?.item?.id || ''
    assert(Boolean(id), `创建 E2E 缺陷失败：${JSON.stringify(d).slice(0, 200)}`)
    created.defectIds.push(id)
  }

  await clickTopModule('缺陷管理')
  await clickSubmenu('缺陷列表')
  const defectSearch = page.locator('input[placeholder*="搜索缺陷编号或标题"]').first()
  await defectSearch.waitFor({ state: 'visible', timeout: 10000 })
  await defectSearch.fill('E2E_缺陷_')

  const rowA = page.locator('tr', { hasText: 'E2E_缺陷_批量流转A' }).first()
  const rowB = page.locator('tr', { hasText: 'E2E_缺陷_批量流转B' }).first()
  await rowA.waitFor({ state: 'visible', timeout: 10000 })
  await rowB.waitFor({ state: 'visible', timeout: 10000 })

  // 勾选两条待处理缺陷，通过 BatchBar 批量流转：待处理 → 处理中 → 已解决
  await rowA.locator('input[type="checkbox"]').check()
  await rowB.locator('input[type="checkbox"]').check()
  const defectBatchBar = page.locator('.tp-batch-bar')
  await defectBatchBar.waitFor({ state: 'visible', timeout: 5000 })
  await defectBatchBar.locator('button', { hasText: '标记处理中' }).click()
  await rowA.locator('text=处理中').first().waitFor({ state: 'visible', timeout: 10000 })
  await rowB.locator('text=处理中').first().waitFor({ state: 'visible', timeout: 10000 })

  await rowA.locator('input[type="checkbox"]').check()
  await rowB.locator('input[type="checkbox"]').check()
  await defectBatchBar.waitFor({ state: 'visible', timeout: 5000 })
  await defectBatchBar.locator('button', { hasText: '标记已解决' }).click()
  await rowA.locator('text=已解决').first().waitFor({ state: 'visible', timeout: 10000 })
  await rowB.locator('text=已解决').first().waitFor({ state: 'visible', timeout: 10000 })

  // KPI 精简为 5 张核心卡片，其余 4 个次要状态收纳在「更多状态」折叠区内，合并后各状态之和仍须等于总数。
  const defectCoreKpis = await page
    .locator('.tp-kpis .tp-card')
    .evaluateAll((cards) =>
      Object.fromEntries(
        cards.map((card) => [
          card.querySelector('h3')?.textContent?.trim() ?? '',
          Number(card.querySelector('.tp-num')?.textContent ?? Number.NaN),
        ]),
      ),
    )
  const moreStatsDetails = page.locator('details.tp-defect-more-stats')
  await moreStatsDetails.locator('summary').click()
  const secondaryKpis = await moreStatsDetails.locator('.tp-defect-more-stats-body .tp-pill').evaluateAll((pills) =>
    Object.fromEntries(
      pills.map((pill) => {
        const text = pill.textContent?.trim() ?? ''
        const m = /^(.+?)\s+(\d+)$/.exec(text)
        return m ? [m[1], Number(m[2])] : [text, Number.NaN]
      }),
    ),
  )
  const defectKpis = { ...defectCoreKpis, ...secondaryKpis }
  for (const label of ['缺陷总数', '草稿', '待处理', '处理中', '已解决', '已关闭', '已拒绝', '重复', '无法复现']) {
    assert(
      Object.prototype.hasOwnProperty.call(defectKpis, label),
      `缺陷 KPI 缺少 ${label} 统计：${JSON.stringify(defectKpis)}`,
    )
  }
  const defectStatusSum = Object.entries(defectKpis)
    .filter(([label]) => label !== '缺陷总数')
    .reduce((sum, [, value]) => sum + value, 0)
  assert(
    Number.isFinite(defectKpis['缺陷总数']) && defectStatusSum === defectKpis['缺陷总数'],
    `缺陷 KPI 各状态合计 ${defectStatusSum} 应等于缺陷总数 ${defectKpis['缺陷总数']}：${JSON.stringify(defectKpis)}`,
  )

  // 切换至 8 列看板视图，验证全部 8 个状态列渲染且卡片落在对应列
  await page.locator('button', { hasText: '看板视图' }).first().click()
  for (const colLabel of ['待处理', '处理中', '已解决', '已关闭', '草稿', '已拒绝', '重复', '无法复现']) {
    await page.locator(`[aria-label="缺陷看板列 ${colLabel}"]`).waitFor({ state: 'visible', timeout: 5000 })
  }
  await page
    .locator('[aria-label="缺陷看板列 草稿"]', { hasText: 'E2E_缺陷_草稿C' })
    .waitFor({ state: 'visible', timeout: 5000 })
  await page
    .locator('[aria-label="缺陷看板列 已解决"]', { hasText: 'E2E_缺陷_批量流转A' })
    .waitFor({ state: 'visible', timeout: 5000 })
  await page
    .locator('[aria-label="缺陷看板列 已解决"]', { hasText: 'E2E_缺陷_批量流转B' })
    .waitFor({ state: 'visible', timeout: 5000 })
  await page.locator('button', { hasText: '列表视图' }).first().click()
  console.log('✓ E2E 12: 缺陷管理 BatchBar 批量流转与 8 列看板视图切换通过')

  // ── 用例 13：压测基线设置 → 对比基线抽屉 → 清除基线回退空态 ─────────────
  await clickTopModule('性能测试')
  await clickSubmenu('压测记录')
  const perfRecordSearch = page.locator('input[placeholder*="搜索运行编号"]').first()
  await perfRecordSearch.waitFor({ state: 'visible', timeout: 10000 })
  await perfRecordSearch.fill('/e2e/user')

  const perfRecRow = page.locator('tbody tr', { hasText: '/e2e/user' }).first()
  await perfRecRow.waitFor({ state: 'visible', timeout: 10000 })
  // 设为基线（RowActions 更多菜单 → 确认弹窗）
  await perfRecRow.locator('.tp-row-actions-more-btn').click()
  await page.locator('[role="menuitem"]', { hasText: '设为基线' }).click()
  const baseModal = page.locator('.tp-modal')
  await baseModal.waitFor({ state: 'visible', timeout: 5000 })
  const [baselineResponse] = await Promise.all([
    page.waitForResponse(
      (response) =>
        response.request().method() === 'POST' &&
        /\/tp\/api\/perf\/scenarios\/[^/]+\/baseline$/.test(new URL(response.url()).pathname),
    ),
    baseModal.locator('button', { hasText: '设为基线' }).click(),
  ])
  if (!baselineResponse.ok()) {
    throw new Error(`压测记录设为基线失败：HTTP ${baselineResponse.status()}`)
  }
  await baseModal.waitFor({ state: 'hidden', timeout: 10000 })

  // 点击「对比基线」并验证 P95/TPS/错误率 对比表渲染
  await perfRecRow.locator('button', { hasText: '对比基线' }).first().click()
  const compareDrawer = page.locator('.tp-drawer')
  await compareDrawer.waitFor({ state: 'visible', timeout: 10000 })
  await compareDrawer.locator('td', { hasText: 'P95 延迟' }).first().waitFor({ state: 'visible', timeout: 10000 })
  await compareDrawer.locator('td', { hasText: 'TPS' }).first().waitFor({ state: 'visible', timeout: 5000 })
  await compareDrawer.locator('td', { hasText: '错误率' }).first().waitFor({ state: 'visible', timeout: 5000 })

  // 点击底栏「清除当前基线」确认清除
  await compareDrawer.locator('.tp-drawer-foot button', { hasText: '清除当前基线' }).click()
  const clearModal = page.locator('.tp-modal')
  await clearModal.waitFor({ state: 'visible', timeout: 5000 })
  await clearModal.locator('button', { hasText: '清除基线' }).click()
  await clearModal.waitFor({ state: 'hidden', timeout: 10000 })
  await compareDrawer.waitFor({ state: 'hidden', timeout: 10000 })

  // 再次打开「对比基线」，验证回退至「尚未设置基线」空态
  await perfRecRow.locator('button', { hasText: '对比基线' }).first().click()
  const compareDrawer2 = page.locator('.tp-drawer')
  await compareDrawer2.waitFor({ state: 'visible', timeout: 10000 })
  await compareDrawer2.locator('text=尚未设置基线').first().waitFor({ state: 'visible', timeout: 10000 })

  // #164：没有场景基线时也能任选两条运行对照，并看到 P99 与三张逐秒曲线。
  assert(
    (await compareDrawer2.locator('.tp-compare-selectors .tp-select-trigger').count()) === 2,
    '#164 对比抽屉应提供当前运行/基线运行两个选择器',
  )
  const currentRunLabel = await compareDrawer2.locator('.tp-select-trigger[aria-label="当前运行"]').innerText()
  const currentRunId = currentRunLabel.match(/RUN-\d+/)?.[0]
  assert(Boolean(currentRunId), `#164 当前运行选择器未显示 RUN 编号：${currentRunLabel}`)
  await compareDrawer2.locator('.tp-select-trigger[aria-label="基线运行"]').click()
  const runOptions = page.locator('.tp-select-menu [role="option"]')
  const optionTexts = await runOptions.allTextContents()
  const otherRunIndex = optionTexts.findIndex((text) => /RUN-\d+/.test(text) && !text.includes(currentRunId))
  assert(otherRunIndex >= 0, `#164 至少应能选择另一条历史运行作为基线：${JSON.stringify(optionTexts)}`)
  await runOptions.nth(otherRunIndex).click()
  await compareDrawer2.locator('.tp-compare-chart-panel').first().waitFor({ state: 'visible', timeout: 10000 })
  assert(
    (await compareDrawer2.locator('.tp-compare-chart-panel').count()) === 4,
    '#164/#288 对比应展示四张逐秒曲线（请求量/P95/平均延迟/失败）',
  )
  assert(
    (await compareDrawer2.locator('.tp-compare-chart-panel polyline').count()) === 8,
    '#164/#288 四张曲线各应包含基线/当前两条折线',
  )
  await compareDrawer2.locator('td', { hasText: 'P99 延迟' }).first().waitFor({ state: 'visible', timeout: 5000 })
  await compareDrawer2.locator('button[aria-label="关闭"]').first().click()
  console.log('✓ E2E 13: 压测记录设为基线、基线对比抽屉、清除基线与任选两次运行逐秒曲线通过')

  // E2E 14（#281）：隐藏缺陷管理后，失败归因不渲染入库入口，仍可下载脱敏 Markdown 缺陷草稿。
  defectVisibilityBefore = (await api('/tp/api/settings')).settings.modules.defect === true
  await api('/tp/api/settings', { method: 'PATCH', body: JSON.stringify({ modules: { defect: false } }) })
  const hiddenFail = await api('/tp/api/execute', {
    method: 'POST',
    body: JSON.stringify({
      interfaceId: created.ifaceId,
      environmentId: created.envId,
      assertions: [{ type: 'status', expected: 599 }],
    }),
  })
  const hiddenRunId = hiddenFail.run.id
  created.runIds.push(hiddenRunId)
  assert(hiddenFail.run.status === 'failed', `#281 失败运行构造异常：${JSON.stringify(hiddenFail.run.status)}`)
  const defectsBefore = await api('/tp/api/defects?limit=200')
  await page.reload({ waitUntil: 'domcontentloaded' })
  await openTestPilot()
  // #374 等待 /tp/api/settings 异步落位，避免隐藏态顶栏瞬态断言竞态
  await page.locator('.tp-topnav button', { hasText: '缺陷管理' }).waitFor({ state: 'detached', timeout: 10000 })
  await clickTopModule('接口自动化')
  await clickSubmenu('测试报告')
  const hiddenRunSearch = page.getByPlaceholder('搜索运行编号或请求 URL…')
  await hiddenRunSearch.waitFor({ state: 'visible', timeout: 10000 })
  await hiddenRunSearch.fill(hiddenRunId)
  const hiddenRunRow = page.locator('tr', { hasText: hiddenRunId }).first()
  await hiddenRunRow.waitFor({ state: 'visible', timeout: 10000 })
  await hiddenRunRow.locator('button', { hasText: '查看' }).click()
  const draftDrawer = page.locator('.tp-drawer').filter({ hasText: hiddenRunId })
  await draftDrawer.waitFor({ state: 'visible', timeout: 10000 })
  const draftButton = draftDrawer.locator('[data-tp-defect-draft-export]')
  await draftButton.waitFor({ state: 'visible', timeout: 10000 })
  assert(
    (await draftDrawer.getByText('一键创建缺陷', { exact: true }).count()) === 0 &&
      (await draftDrawer.getByText('创建中…', { exact: true }).count()) === 0,
    '#281 隐藏缺陷管理后仍出现失效的缺陷入库按钮',
  )
  await draftDrawer.getByText('缺陷草稿', { exact: true }).first().waitFor({ state: 'visible', timeout: 5000 })
  const [draftDownload] = await Promise.all([page.waitForEvent('download', { timeout: 15000 }), draftButton.click()])
  assert(
    draftDownload.suggestedFilename() === `defect-draft-${hiddenRunId}.md`,
    `#281 缺陷草稿下载文件名异常：${draftDownload.suggestedFilename()}`,
  )
  const draftPath = await draftDownload.path()
  const draftMarkdown = draftPath ? fs.readFileSync(draftPath, 'utf8') : ''
  assert(
    draftMarkdown.includes(`# 缺陷草稿 ${hiddenRunId}`) &&
      draftMarkdown.includes(`- **关联运行**：${hiddenRunId}`) &&
      draftMarkdown.includes('## 问题描述') &&
      draftMarkdown.includes('## 预期结果') &&
      draftMarkdown.includes('## 实际结果') &&
      draftMarkdown.includes('## 复现步骤'),
    `#281 下载的缺陷草稿内容不完整：${JSON.stringify(draftMarkdown.slice(0, 500))}`,
  )
  const defectsAfter = await api('/tp/api/defects?limit=200')
  assert(
    (defectsAfter.items || []).length === (defectsBefore.items || []).length,
    '#281 隐藏态导出缺陷草稿不应写入缺陷台账',
  )
  await api('/tp/api/settings', {
    method: 'PATCH',
    body: JSON.stringify({ modules: { defect: defectVisibilityBefore } }),
  })
  assert(
    (await api('/tp/api/settings')).settings.modules.defect === defectVisibilityBefore,
    '#281 未恢复缺陷模块显隐设置',
  )
  console.log('✓ E2E 14: 隐藏缺陷管理后失败归因仅导出 Markdown 缺陷草稿且不写入台账通过')
  await draftDrawer.locator('button[aria-label="关闭"]').first().click()
  await draftDrawer.waitFor({ state: 'hidden', timeout: 10000 })

  // E2E 15（#247）：保存视图筛选进入空态后，「清除搜索与筛选」必须同时清空视图选择与筛选条件。
  const viewRes = await api('/tp/api/views', {
    method: 'POST',
    body: JSON.stringify({
      pageKey: 'api-interfaces',
      name: 'E2E_247_无结果视图',
      query: {
        search: 'E2E_247_NO_SUCH_INTERFACE_SEARCH',
        conditions: [{ field: 'method', op: 'eq', value: 'DELETE' }],
      },
      sort: '',
    }),
  })
  created.viewId = viewRes.item.id
  await clickTopModule('接口自动化')
  await clickSubmenu('接口管理')
  const viewTrigger = page.locator('.tp-query-bar .tp-select-trigger[aria-label="保存视图"]')
  await viewTrigger.waitFor({ state: 'visible', timeout: 10000 })
  await viewTrigger.click()
  await page.getByRole('option', { name: 'E2E_247_无结果视图' }).click()
  const interfaceSearch = page.locator('.tp-query-bar input[aria-label="搜索关键字"]')
  await interfaceSearch.waitFor({ state: 'visible', timeout: 10000 })
  assert(
    (await interfaceSearch.inputValue()) === 'E2E_247_NO_SUCH_INTERFACE_SEARCH',
    '#247 选择保存视图后搜索条件未应用',
  )
  await page.getByText('暂无匹配的接口', { exact: true }).waitFor({ state: 'visible', timeout: 10000 })
  assert(
    (await page.getByRole('button', { name: '清空筛选', exact: true }).count()) === 1 &&
      (await page.getByRole('button', { name: '清除搜索与筛选', exact: true }).count()) === 1,
    '#247 搜索空态应只保留一个「清空筛选」与一个「清除搜索与筛选」入口',
  )
  await page.getByRole('button', { name: '清除搜索与筛选', exact: true }).click()
  await page.locator('tr', { hasText: 'E2E_用户详情' }).first().waitFor({ state: 'visible', timeout: 10000 })
  assert((await interfaceSearch.inputValue()) === '', '#247 清除后搜索词应清空')
  await page
    .locator('.tp-query-bar .tp-select-trigger[aria-label="保存视图"] .tp-select-label', { hasText: '全部视图' })
    .waitFor({ state: 'visible', timeout: 10000 })
  assert(
    (await viewTrigger.locator('.tp-select-label').innerText()).trim() === '全部视图',
    '#247 清除后保存视图选择应回到「全部视图」',
  )
  assert(
    (await page.locator('.tp-query-bar button', { hasText: '删视图' }).count()) === 0,
    '#247 清除后不应仍显示当前视图的「删视图」按钮',
  )
  console.log('✓ E2E 15: 空态「清除搜索与筛选」同时清空搜索与保存视图条件')

  // E2E 16（#112）：功能用例详情展示团队规范字段级覆盖来源，未覆盖字段明确回退内置规范。
  const coverageCaseTitle = 'E2E_112_团队覆盖字段'
  const coverageCaseRes = await api('/tp/api/cases', {
    method: 'POST',
    body: JSON.stringify({
      title: coverageCaseTitle,
      steps: ['打开订单详情页'],
      caseSpecId: 'CSPEC-001',
      caseSpecVersion: 1,
      caseSpecCoveredFields: ['title', 'expected', 'cleanup'],
    }),
  })
  created.coverageCaseId = coverageCaseRes.item.id
  await clickTopModule('功能测试')
  await clickSubmenu('测试用例')
  const coverageSearch = page.locator('input[aria-label="搜索测试用例"]')
  await coverageSearch.waitFor({ state: 'visible', timeout: 10000 })
  await coverageSearch.fill(coverageCaseTitle)
  const coverageRow = page.locator('tr', { hasText: coverageCaseTitle }).first()
  await coverageRow.waitFor({ state: 'visible', timeout: 10000 })
  await coverageRow.locator('button', { hasText: '查看' }).first().click()
  const coverageDrawer = page.locator('.tp-drawer')
  await coverageDrawer.waitFor({ state: 'visible', timeout: 10000 })
  const coverageText = await coverageDrawer.innerText()
  assert(
    coverageText.includes('规范来源') && coverageText.includes('CSPEC-001（v1）'),
    `详情应显示团队规范来源，实际：${coverageText}`,
  )
  assert(
    coverageText.includes('团队覆盖') && coverageText.includes('标题、预期结果、清理步骤（其余 7 项按内置规范）'),
    `详情应准确显示团队覆盖字段与内置兜底数量，实际：${coverageText}`,
  )
  await coverageDrawer.locator('button[aria-label="关闭"]').first().click()
  console.log('✓ E2E 16: 功能用例详情显示团队规范覆盖字段、内置兜底与未覆盖字段数量')

  // E2E 17（#244）：缺陷列表窄屏标题单独占首行，可点击展开完整标题；直接动作收进「更多」。
  const mobileDefectTitle =
    'E2E_244_缺陷列表窄屏标题非常非常长用于验证两行截断与点击展开信息层级是否可读且不会挤压操作列：' +
    '导购促销规则、订单支付链路、售后工单流转与库存锁定场景的回归检查标题'
  const mobileDefectRes = await api('/tp/api/defects', {
    method: 'POST',
    body: JSON.stringify({
      title: mobileDefectTitle,
      severity: 'normal',
      status: 'open',
      description: 'E2E 244 移动端标题可展开与操作收拢验证',
    }),
  })
  const mobileDefectId = mobileDefectRes?.item?.id || ''
  assert(Boolean(mobileDefectId), `创建 #244 E2E 缺陷失败：${JSON.stringify(mobileDefectRes).slice(0, 200)}`)
  created.defectIds.push(mobileDefectId)

  // E2E 14 曾临时隐藏缺陷模块，API 恢复后页面顶栏仍缓存旧设置；先刷新再进入缺陷管理。
  await page.reload({ waitUntil: 'domcontentloaded' })
  await openTestPilot()
  await clickTopModule('缺陷管理')
  await clickSubmenu('缺陷列表')
  const mobileDefectSearch = page.locator('input[placeholder*="搜索缺陷编号或标题"]').first()
  await mobileDefectSearch.waitFor({ state: 'visible', timeout: 10000 })
  await mobileDefectSearch.fill('E2E_244_')
  const mobileDefectRow = page.locator('tr', { hasText: 'E2E_244_' }).first()
  await mobileDefectRow.waitFor({ state: 'visible', timeout: 10000 })

  await page.setViewportSize({ width: 402, height: 874 })
  await page.waitForTimeout(700)
  const mobileDefectTitleButton = mobileDefectRow.locator('.tp-defect-title-toggle')
  await mobileDefectTitleButton.waitFor({ state: 'visible', timeout: 10000 })
  const collapsedDefectTitle = await mobileDefectRow.evaluate((tr) => {
    const button = tr.querySelector('.tp-defect-title-toggle')
    const span = tr.querySelector('.tp-defect-title-text')
    const textNode = span.firstChild
    const range = document.createRange()
    const spanRect = span.getBoundingClientRect()
    let visibleChars = 0
    for (let n = 1; n <= textNode.textContent.length; n += 1) {
      range.setStart(textNode, 0)
      range.setEnd(textNode, n)
      if (range.getBoundingClientRect().bottom <= spanRect.bottom + 1) visibleChars = n
      else break
    }
    const actionCell = tr.querySelector('td[data-tp-cell="actions"]')
    const visibleActions = [...actionCell.querySelectorAll('.tp-row-actions button')]
      .filter((el) => el.getBoundingClientRect().width > 0)
      .map((el) => el.textContent.trim())
    return {
      rowWidth: Math.round(tr.getBoundingClientRect().width),
      titleWidth: Math.round(spanRect.width),
      visibleChars,
      textLength: span.textContent.length,
      scrollHeight: span.scrollHeight,
      clientHeight: span.clientHeight,
      expanded: button.getAttribute('aria-expanded'),
      label: button.getAttribute('aria-label') || '',
      visibleActions,
    }
  })
  assert(
    collapsedDefectTitle.rowWidth <= 350 && collapsedDefectTitle.titleWidth >= collapsedDefectTitle.rowWidth - 60,
    `#244 手机宽度下标题应独占首行并接近整行宽：${JSON.stringify(collapsedDefectTitle)}`,
  )
  assert(
    collapsedDefectTitle.visibleChars >= 12 &&
      collapsedDefectTitle.visibleChars < collapsedDefectTitle.textLength &&
      collapsedDefectTitle.scrollHeight > collapsedDefectTitle.clientHeight,
    `#244 长标题应收起为两行，同时至少保留 12 个可读字符：${JSON.stringify(collapsedDefectTitle)}`,
  )
  assert(
    collapsedDefectTitle.expanded === 'false' && collapsedDefectTitle.label.startsWith('展开完整标题：'),
    `#244 收起态应向辅助技术说明标题可展开：${JSON.stringify(collapsedDefectTitle)}`,
  )
  assert(
    collapsedDefectTitle.visibleActions.length === 1 && collapsedDefectTitle.visibleActions[0].includes('更多'),
    `#244 窄屏行内只应保留「更多」按钮：${JSON.stringify(collapsedDefectTitle.visibleActions)}`,
  )

  await mobileDefectRow.locator('.tp-row-actions-more-btn').click()
  const mobileMoreView = page.getByRole('menuitem', { name: '查看', exact: true }).last()
  const mobileMoreEdit = page.getByRole('menuitem', { name: '编辑', exact: true }).last()
  await mobileMoreView.waitFor({ state: 'visible', timeout: 5000 })
  await mobileMoreEdit.waitFor({ state: 'visible', timeout: 5000 })
  await mobileMoreView.click()
  const mobileDefectDrawer = page.locator('.tp-drawer')
  await mobileDefectDrawer.waitFor({ state: 'visible', timeout: 10000 })
  assert(
    (await mobileDefectDrawer.innerText()).includes(mobileDefectTitle),
    '#244 从窄屏「更多」进入详情应展示完整长标题',
  )
  await mobileDefectDrawer.locator('button[aria-label="关闭"]').first().click()
  await mobileDefectDrawer.waitFor({ state: 'hidden', timeout: 10000 })

  await mobileDefectTitleButton.click()
  await page.waitForTimeout(150)
  const expandedDefectTitle = await mobileDefectRow.evaluate((tr) => {
    const button = tr.querySelector('.tp-defect-title-toggle')
    const span = tr.querySelector('.tp-defect-title-text')
    return {
      expanded: button.getAttribute('aria-expanded'),
      label: button.getAttribute('aria-label') || '',
      scrollHeight: span.scrollHeight,
      clientHeight: span.clientHeight,
      clamp: getComputedStyle(span).webkitLineClamp,
      text: span.textContent,
    }
  })
  assert(
    expandedDefectTitle.expanded === 'true' &&
      expandedDefectTitle.label.startsWith('收起完整标题：') &&
      expandedDefectTitle.clientHeight === expandedDefectTitle.scrollHeight &&
      expandedDefectTitle.text === mobileDefectTitle,
    `#244 点击标题应展开完整文字并更新 aria 状态：${JSON.stringify(expandedDefectTitle)}`,
  )
  await mobileDefectTitleButton.click()
  await page.waitForTimeout(100)
  assert((await mobileDefectTitleButton.getAttribute('aria-expanded')) === 'false', '#244 再次点击标题应恢复收起态')
  await page.setViewportSize({ width: 1600, height: 944 })
  await page.waitForTimeout(300)
  console.log('✓ E2E 17: 缺陷列表窄屏标题可展开、最终可读且操作收拢进「更多」')

  // ── 用例 18：#42 节点流/接口详情带上下文进入 API 用例库 ─────────────────
  await clickTopModule('接口自动化')
  await clickSubmenu('测试用例')
  const scenarioCaseRow = page
    .locator('tr', { hasText: 'E2E_SSE_SCENARIO' })
    .filter({ has: page.getByRole('button', { name: '打开编排', exact: true }) })
    .first()
  await scenarioCaseRow.waitFor({ state: 'visible', timeout: 10000 })
  await scenarioCaseRow.locator('.tp-row-actions-more-btn').click()
  await page.getByRole('menuitem', { name: '查看关联用例', exact: true }).click()
  const scenarioContextChip = page.locator('.tp-filter-chip', { hasText: '节点流：E2E_SSE_SCENARIO' }).first()
  await scenarioContextChip.waitFor({ state: 'visible', timeout: 10000 })
  assert(await page.getByText('E2E_42_场景流专属用例', { exact: true }).isVisible(), '#42 节点流上下文应展示其关联用例')
  assert(
    (await page.getByText('E2E_42_接口流专属用例', { exact: true }).count()) === 0,
    '#42 节点流上下文不应混入其它接口的用例',
  )
  await scenarioContextChip.locator('.tp-filter-chip-close').click()
  await page.getByText('E2E_42_接口流专属用例', { exact: true }).waitFor({ state: 'visible', timeout: 10000 })

  await clickTopModule('接口自动化')
  await clickSubmenu('接口管理')
  const interfaceCaseRow = page.locator('tr', { hasText: 'E2E_用户详情' }).first()
  await interfaceCaseRow.waitFor({ state: 'visible', timeout: 10000 })
  await interfaceCaseRow.locator('button', { hasText: '详情' }).click()
  let contextDrawer = page.locator('.tp-drawer').last()
  await contextDrawer.waitFor({ state: 'visible', timeout: 10000 })
  await contextDrawer.locator('[role="tab"]', { hasText: '用例' }).click()
  const linkedCaseRow = contextDrawer.locator('tr', { hasText: 'E2E_42_接口流专属用例' }).first()
  await linkedCaseRow.waitFor({ state: 'visible', timeout: 10000 })
  await linkedCaseRow.getByRole('button', { name: '查看', exact: true }).click()
  await page
    .locator('.tp-filter-chip', { hasText: '接口：E2E_用户详情' })
    .first()
    .waitFor({ state: 'visible', timeout: 10000 })
  contextDrawer = page.locator('.tp-drawer').last()
  await contextDrawer.waitFor({ state: 'visible', timeout: 10000 })
  assert(
    (await contextDrawer.innerText()).includes('E2E_42_接口流专属用例'),
    '#42 从接口详情关联用例行应打开对应用例详情',
  )
  assert(
    (await page.getByText('E2E_42_场景流专属用例', { exact: true }).count()) === 0,
    '#42 接口上下文不应混入节点流用例',
  )
  await contextDrawer.locator('button[aria-label="关闭"]').first().click()
  await contextDrawer.waitFor({ state: 'hidden', timeout: 10000 })

  await clickTopModule('接口自动化')
  await clickSubmenu('接口管理')
  await interfaceCaseRow.waitFor({ state: 'visible', timeout: 10000 })
  await interfaceCaseRow.locator('button', { hasText: '详情' }).click()
  contextDrawer = page.locator('.tp-drawer').last()
  await contextDrawer.waitFor({ state: 'visible', timeout: 10000 })
  await contextDrawer.locator('[role="tab"]', { hasText: '用例' }).click()
  await contextDrawer.getByRole('button', { name: '在测试用例页查看', exact: true }).click()
  await page
    .locator('.tp-filter-chip', { hasText: '接口：E2E_用户详情' })
    .first()
    .waitFor({ state: 'visible', timeout: 10000 })
  await page.getByText('E2E_42_接口流专属用例', { exact: true }).waitFor({ state: 'visible', timeout: 10000 })
  assert(
    (await page.locator('.tp-drawer').count()) === 0,
    '#42 「在测试用例页查看」接口详情入口只应筛选，不应自动打开首条用例',
  )
  console.log('✓ E2E 18: 节点流与接口详情带上下文跳转 API 用例库，筛选可清除、行查看可定位详情')

  // ── 用例 19：#185 接口列表的加载 / 错误重试 / 空态（真实 350px 内容区） ─────
  let interfaceMode = 'normal'
  let releaseInterface = () => {}
  let interfaceGate = new Promise((resolve) => {
    releaseInterface = resolve
  })
  const interfaceRoutePattern = '**/tp/api/interfaces**'
  await page.route(interfaceRoutePattern, async (route) => {
    const request = route.request()
    if (request.method() !== 'GET' || new URL(request.url()).pathname !== '/tp/api/interfaces') {
      await route.continue()
      return
    }
    if (interfaceMode === 'loading') await interfaceGate
    if (interfaceMode === 'error') {
      await route.fulfill({
        status: 500,
        contentType: 'application/json',
        body: JSON.stringify({ error: '模拟网络异常' }),
      })
      return
    }
    if (interfaceMode === 'empty') {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ items: [] }) })
      return
    }
    await route.continue()
  })

  interfaceMode = 'loading'
  await clickTopModule('接口自动化')
  await clickSubmenu('接口管理')
  const interfaceLoading = page.locator('.tp-content .tp-skeleton-wrap').first()
  await interfaceLoading.waitFor({ state: 'visible', timeout: 10000 })
  await page.setViewportSize({ width: 402, height: 874 })
  await page.waitForTimeout(500)
  assert((await interfaceLoading.innerText()).includes('正在加载接口列表…'), '#185 首次加载应显示接口列表专用骨架')
  assert((await page.locator('.tp-content .tp-empty').count()) === 0, '#185 首次加载不应先闪现「暂无接口」空态')
  interfaceMode = 'normal'
  releaseInterface()
  await interfaceLoading.waitFor({ state: 'hidden', timeout: 10000 })
  await page.locator('tr', { hasText: 'E2E_用户详情' }).first().waitFor({ state: 'visible', timeout: 10000 })

  await page.setViewportSize({ width: 1600, height: 944 })
  await page.waitForTimeout(300)
  await clickTopModule('功能测试')
  await clickSubmenu('功能模块')
  await page.waitForTimeout(300)
  interfaceMode = 'error'
  allowExpectedInterface500 = true
  await clickTopModule('接口自动化')
  await clickSubmenu('接口管理')
  const interfaceError = page.locator('.tp-content .tp-empty').filter({ hasText: '接口列表加载失败' }).first()
  await interfaceError.waitFor({ state: 'visible', timeout: 10000 })
  await page.setViewportSize({ width: 402, height: 874 })
  await page.waitForTimeout(500)
  assert(await page.locator('.tp-content .tp-alert-bar').first().isVisible(), '#185 接口加载失败应显示可见告警')
  assert((await interfaceError.innerText()).includes('请检查网络或宿主状态后重试。'), '#185 接口加载失败应给出重试说明')
  const interfaceRetry = page.getByRole('button', { name: '重试', exact: true })
  assert(
    (await page.locator('.tp-content .tp-empty button').count()) === 1 && (await interfaceRetry.count()) === 1,
    '#185 接口错误态仅保留一个「重试」操作',
  )
  allowExpectedInterface500 = false

  interfaceGate = new Promise((resolve) => {
    releaseInterface = resolve
  })
  interfaceMode = 'loading'
  await interfaceRetry.click()
  await interfaceLoading.waitFor({ state: 'visible', timeout: 10000 })
  assert((await page.locator('.tp-content .tp-empty').count()) === 0, '#185 重试请求期间应回到加载骨架而非错误空态')
  interfaceMode = 'normal'
  releaseInterface()
  await interfaceLoading.waitFor({ state: 'hidden', timeout: 10000 })
  await page.locator('tr', { hasText: 'E2E_用户详情' }).first().waitFor({ state: 'visible', timeout: 10000 })
  assert((await page.locator('.tp-content .tp-alert-bar').count()) === 0, '#185 重试成功后错误告警应清除')

  await page.setViewportSize({ width: 1600, height: 944 })
  await page.waitForTimeout(300)
  await clickTopModule('功能测试')
  await clickSubmenu('功能模块')
  await page.waitForTimeout(300)
  interfaceMode = 'empty'
  await clickTopModule('接口自动化')
  await clickSubmenu('接口管理')
  const interfaceEmpty = page.locator('.tp-content .tp-empty').filter({ hasText: '暂无接口' }).first()
  await interfaceEmpty.waitFor({ state: 'visible', timeout: 10000 })
  await page.setViewportSize({ width: 402, height: 874 })
  await page.waitForTimeout(500)
  const interfaceEmptyMetrics = await page.evaluate(() => {
    const content = document.querySelector('.tp-content')
    const empty = [...document.querySelectorAll('.tp-content .tp-empty')].find((el) => el.offsetParent !== null)
    return {
      contentWidth: Math.round(content?.getBoundingClientRect().width || 0),
      emptyHeight: +(empty?.getBoundingClientRect().height || 0).toFixed(1),
      emptyButtons: [...(empty?.querySelectorAll('button') || [])]
        .filter((el) => el.offsetParent !== null)
        .map((el) => el.textContent.trim()),
      alerts: document.querySelectorAll('.tp-content .tp-alert-bar').length,
      skeletons: document.querySelectorAll('.tp-content .tp-skeleton-wrap').length,
    }
  })
  assert(
    interfaceEmptyMetrics.contentWidth <= 402,
    `#185 状态样张应处于窄屏阈值（350/402px）：${JSON.stringify(interfaceEmptyMetrics)}`,
  )
  assert(
    interfaceEmptyMetrics.emptyHeight > 0 && interfaceEmptyMetrics.emptyHeight <= 240,
    `#185 窄屏空态应收紧到 240px 内：${JSON.stringify(interfaceEmptyMetrics)}`,
  )
  assert(
    JSON.stringify(interfaceEmptyMetrics.emptyButtons) === JSON.stringify(['新建接口']),
    `#185 窄屏空态应只保留一个新建 CTA：${JSON.stringify(interfaceEmptyMetrics)}`,
  )
  assert(
    interfaceEmptyMetrics.alerts === 0 && interfaceEmptyMetrics.skeletons === 0,
    `#185 空态不应叠加告警或骨架：${JSON.stringify(interfaceEmptyMetrics)}`,
  )
  await page.unroute(interfaceRoutePattern)
  await page.setViewportSize({ width: 1600, height: 944 })
  await page.waitForTimeout(300)
  console.log('✓ E2E 19: 接口列表窄屏加载不闪空态，错误可重试，空态收紧且唯一 CTA')

  // ── 用例 20：#217 采集器 Modal 与压测场景 Drawer 的 422 错误留在弹窗内 ────
  allowExpected422 = true
  try {
    await clickTopModule('性能测试')
    await clickSubmenu('服务器数据采集')
    await page.getByRole('button', { name: '新建采集器', exact: true }).first().click()
    const collectorDialog = page.locator('.tp-modal[role="dialog"]')
    await collectorDialog.waitFor({ state: 'visible', timeout: 10000 })
    await collectorDialog.locator('label', { hasText: '名称' }).locator('input').fill('E2E_217_采集器422')
    await collectorDialog.locator('label', { hasText: '地址' }).locator('input').fill('http://example.com/metrics')
    const collectorResponsePromise = page.waitForResponse(
      (res) => res.url().endsWith('/tp/api/perf/collectors') && res.request().method() === 'POST',
    )
    await collectorDialog.getByRole('button', { name: '保存', exact: true }).click()
    const collectorResponse = await collectorResponsePromise
    assert(
      collectorResponse.status() === 422,
      `#217 采集器非白名单地址应由后端返回 422，实际 ${collectorResponse.status()}`,
    )
    const collectorAlert = collectorDialog.locator('.tp-alert-bar')
    await collectorAlert.waitFor({ state: 'visible', timeout: 10000 })
    const collectorAlertText = await collectorAlert.innerText()
    assert(
      collectorAlertText.includes('采集器地址不可用：目标地址（example.com）'),
      `#217 采集器应显示后端地址校验错误：${collectorAlertText}`,
    )
    assert(
      (await page.locator('.tp-content > .tp-alert-bar').count()) === 0,
      '#217 采集器表单错误不应同时渲染在页面顶部遮罩后',
    )
    assert(
      (await page.locator('.tp-alert-bar').count()) === 1 && (await collectorDialog.isVisible()),
      '#217 采集器保存失败后错误条应只在仍打开的弹窗内',
    )
    await collectorDialog.getByRole('button', { name: '取消', exact: true }).click()
    await collectorDialog.waitFor({ state: 'hidden', timeout: 10000 })
    await page.getByRole('button', { name: '新建采集器', exact: true }).first().click()
    await collectorDialog.waitFor({ state: 'visible', timeout: 10000 })
    assert((await collectorDialog.locator('.tp-alert-bar').count()) === 0, '#217 重新打开新建采集器不应残留上一次错误')
    await collectorDialog.getByRole('button', { name: '取消', exact: true }).click()
    await collectorDialog.waitFor({ state: 'hidden', timeout: 10000 })

    await clickTopModule('性能测试')
    await clickSubmenu('压测场景')
    await page.getByRole('button', { name: '新建场景', exact: true }).first().click()
    const scenarioFormDrawer = page.locator('.tp-drawer[role="dialog"]')
    await scenarioFormDrawer.waitFor({ state: 'visible', timeout: 10000 })
    await scenarioFormDrawer.getByLabel('场景名称').fill('E2E_217_场景422')
    await scenarioFormDrawer.getByLabel('目标 URL（可用 {{变量}}）').fill('https://example.com')
    const scenarioResponsePromise = page.waitForResponse(
      (res) => res.url().endsWith('/tp/api/perf/scenarios') && res.request().method() === 'POST',
    )
    await scenarioFormDrawer.getByRole('button', { name: '保存场景', exact: true }).click()
    const scenarioResponse = await scenarioResponsePromise
    assert(
      scenarioResponse.status() === 422,
      `#217 压测场景非白名单 URL 应由后端返回 422，实际 ${scenarioResponse.status()}`,
    )
    const scenarioAlert = scenarioFormDrawer.locator('.tp-alert-bar')
    await scenarioAlert.waitFor({ state: 'visible', timeout: 10000 })
    const scenarioAlertText = await scenarioAlert.innerText()
    assert(
      scenarioAlertText.includes('目标地址（example.com）未在当前工作区安全白名单中'),
      `#217 压测场景应显示后端地址校验错误：${scenarioAlertText}`,
    )
    assert(
      (await page.locator('.tp-content > .tp-alert-bar').count()) === 0,
      '#217 压测场景表单错误不应同时渲染在页面顶部遮罩后',
    )
    assert(
      (await page.locator('.tp-alert-bar').count()) === 1 && (await scenarioFormDrawer.isVisible()),
      '#217 压测场景保存失败后错误条应只在仍打开的抽屉内',
    )
    await scenarioFormDrawer.getByRole('button', { name: '取消', exact: true }).click()
    await scenarioFormDrawer.waitFor({ state: 'hidden', timeout: 10000 })
    await page.getByRole('button', { name: '新建场景', exact: true }).first().click()
    await scenarioFormDrawer.waitFor({ state: 'visible', timeout: 10000 })
    assert(
      (await scenarioFormDrawer.locator('.tp-alert-bar').count()) === 0,
      '#217 重新打开新建压测场景不应残留上一次错误',
    )
    await scenarioFormDrawer.getByRole('button', { name: '取消', exact: true }).click()
    await scenarioFormDrawer.waitFor({ state: 'hidden', timeout: 10000 })
    console.log('✓ E2E 20: 采集器 Modal 与压测场景 Drawer 的后端 422 错误显示在弹窗内部，关闭重开不残留')
  } finally {
    allowExpected422 = false
  }

  // ── 用例 21：#198 APP 串行套件展示最近真实运行状态，批量回归入口不再指向已下线子页 ────
  await page.setViewportSize({ width: 1600, height: 944 })
  await clickTopModule('APP 自动化')
  await clickSubmenu('快速开始')
  const regressionCard = page.locator('.tp-qs-step-item').filter({ hasText: '批量回归与报告覆盖' }).first()
  await regressionCard.waitFor({ state: 'visible', timeout: 10000 })
  const statusCta = regressionCard.getByRole('button', { name: '查看套件', exact: true })
  assert((await statusCta.count()) === 1, '#198 批量回归卡片应提供可达的「查看套件」入口')
  await statusCta.click()
  await page.locator('.tp-major-heading').filter({ hasText: '串行套件' }).waitFor({ state: 'visible', timeout: 10000 })

  const appSuites = await api('/tp/api/suites?kind=app')
  const statusSuite =
    appSuites.items.find((item) => typeof item.name === 'string' && item.name.startsWith('AUDIT_SEED_')) ??
    appSuites.items.find((item) => item.id === 'SUITE-012')
  assert(
    statusSuite,
    '#198 需要真实 APP 串行套件（如 AUDIT_SEED_ 或 SUITE-012）作为回归样张，请先运行 scripts/seed-audit-workspace.mjs --apply',
  )
  const targetAppScriptId = statusSuite.appScriptIds?.[0] || 'APP-008'
  const appRuns = await api('/tp/api/runs?kind=app&limit=100')
  const appBatches = await api('/tp/api/batch-runs')
  const latestBatch = appBatches.items
    .filter((batch) => batch.kind === 'suite' && batch.scope === 'app' && batch.suiteId === statusSuite.id)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0]
  const latestRun = appRuns.items
    .filter((run) => run.request?.url === `app://${targetAppScriptId}`)
    .sort((a, b) => b.startedAt.localeCompare(a.startedAt))[0]
  const expectedLatest = latestBatch ?? latestRun
  const expectedStatus = expectedLatest?.status
  const statusLabels = {
    queued: '排队中',
    running: '执行中',
    passed: '通过',
    failed: '失败',
    error: '失败',
    canceled: '已取消',
    interrupted: '已中断',
    partial: '部分完成',
  }
  assert(
    expectedLatest && expectedStatus === 'passed',
    `#198 样张套件应有真实通过记录：${JSON.stringify(expectedLatest)}`,
  )

  const suiteRow = page.locator('.tp-content table tbody tr').filter({ hasText: statusSuite.id }).first()
  await suiteRow.waitFor({ state: 'visible', timeout: 10000 })
  const suiteHeaders = await page.locator('.tp-content table thead th').allInnerTexts()
  const statusColumn = suiteHeaders.indexOf('状态')
  assert(statusColumn >= 0, `#198 串行套件列表缺少「状态」列：${JSON.stringify(suiteHeaders)}`)
  const suiteStatusCell = suiteRow.locator('td').nth(statusColumn)
  assert(
    (await suiteStatusCell.innerText()).trim() === statusLabels[expectedStatus],
    `#198 套件状态应来自真实运行结果并显示中文：${await suiteStatusCell.innerText()}`,
  )
  assert(
    (await suiteStatusCell.getAttribute('title'))?.includes(expectedLatest.id),
    '#198 套件状态需在 title 中可追溯到真实批次或 RUN 编号',
  )
  const pageText = await page.locator('.tp-content').innerText()
  assert(
    !pageText.includes('只保存编排') && !pageText.includes('接入 Appium 后开放'),
    '#198 串行套件页不应再展示已过期的执行能力占位文案',
  )

  await suiteRow.getByRole('button', { name: '查看', exact: true }).click()
  const suiteDetailDrawer = page.locator('.tp-drawer[role="dialog"]')
  await suiteDetailDrawer.waitFor({ state: 'visible', timeout: 10000 })
  assert(
    (await suiteDetailDrawer.innerText()).includes(`最近运行：${statusLabels[expectedStatus]}`),
    '#198 套件详情应同步展示最近真实状态',
  )
  assert(
    (await suiteDetailDrawer.getByRole('button', { name: '查看回归批次', exact: true }).count()) === 0,
    '#198 不应保留指向已下线回归子页的死链接',
  )
  await suiteDetailDrawer.getByRole('button', { name: '关闭', exact: true }).last().click()
  await suiteDetailDrawer.waitFor({ state: 'hidden', timeout: 10000 })
  console.log('✓ E2E 21: APP 串行套件从真实批次/历史 RUN 显示最近状态，且批量回归入口可达')

  // ── 用例 22：#80 用例详情底部仅保留删除/编辑，评审工作流归入头部操作菜单 ────
  await page.setViewportSize({ width: 1600, height: 944 })
  await clickTopModule('功能测试')
  await page.waitForTimeout(400)
  await page.locator('.tp-subnav button:visible').filter({ hasText: '测试用例' }).first().click()
  const reviewedCaseRow = page.locator('.tp-content table tbody tr').filter({ hasText: '评审通过' }).first()
  await reviewedCaseRow.waitFor({ state: 'visible', timeout: 10000 })
  await reviewedCaseRow.getByRole('button', { name: '查看', exact: true }).click()
  const issue80CaseDrawer = page.locator('.tp-drawer[role="dialog"]:visible').last()
  await issue80CaseDrawer.waitFor({ state: 'visible', timeout: 10000 })
  const caseFoot = issue80CaseDrawer.locator('.tp-drawer-foot')
  await caseFoot.getByRole('button', { name: '编辑', exact: true }).waitFor({ state: 'visible', timeout: 10000 })
  const caseFootButtons = await caseFoot
    .locator('button')
    .evaluateAll((nodes) => nodes.map((node) => ({ text: node.textContent.trim(), cls: node.className })))
  assert(
    JSON.stringify(caseFootButtons.map((item) => item.text)) === JSON.stringify(['删除', '编辑']),
    `#80 用例详情底部不应再有其它操作：${JSON.stringify(caseFootButtons)}`,
  )
  assert(
    caseFootButtons[0].cls.includes('tp-btn-danger') && !caseFootButtons[0].cls.includes('tp-btn-primary'),
    '#80 删除应为 danger 描边按钮',
  )
  assert(
    caseFootButtons[1].cls.includes('tp-btn-primary') && !caseFootButtons[1].cls.includes('tp-btn-danger'),
    '#80 编辑应为唯一 primary',
  )
  assert(
    (await caseFoot.getByRole('button', { name: '关闭', exact: true }).count()) === 0,
    '#80 关闭入口不应出现在抽屉底部',
  )
  assert((await issue80CaseDrawer.locator('.tp-dialog-close').count()) === 1, '#80 详情抽屉应只有右上角一个关闭入口')
  const reviewMenuTrigger = issue80CaseDrawer.getByRole('button', { name: /评审操作/ })
  assert((await reviewMenuTrigger.count()) === 1, '#80 评审工作流应从头部「评审操作」菜单进入')
  await reviewMenuTrigger.click()
  const reviewMenu = issue80CaseDrawer.locator('.tp-action-menu')
  await reviewMenu.waitFor({ state: 'visible', timeout: 10000 })
  const reviewMenuItems = (await reviewMenu.getByRole('menuitem').allTextContents()).map((item) => item.trim())
  for (const label of ['AI 预评审', '打回修订']) {
    assert(
      reviewMenuItems.includes(label),
      `#80 评审工作流动作应保留在头部菜单中（缺 ${label}）：${JSON.stringify(reviewMenuItems)}`,
    )
  }
  await page.keyboard.press('Escape')
  await reviewMenu.waitFor({ state: 'hidden', timeout: 10000 })
  assert(await issue80CaseDrawer.isVisible(), '#80 Esc 收起菜单时不应把父详情抽屉一起关闭')
  await page.setViewportSize({ width: 402, height: 874 })
  await page.waitForTimeout(500)
  const mobileCaseFooter = await caseFoot.locator('button').evaluateAll((nodes) =>
    nodes.map((node) => {
      const rect = node.getBoundingClientRect()
      return { text: node.textContent.trim(), width: rect.width, height: rect.height }
    }),
  )
  assert(
    JSON.stringify(mobileCaseFooter.map((item) => item.text)) === JSON.stringify(['删除', '编辑']),
    '#80 移动端详情底部仍应只有删除/编辑',
  )
  assert(
    mobileCaseFooter.every((item) => item.width >= 44 && item.height >= 28),
    `#80 移动端底部按钮应保留足够触控面积：${JSON.stringify(mobileCaseFooter)}`,
  )
  assert(
    (await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)) === 0,
    '#80 详情底部按钮在窄屏不应造成横向溢出',
  )
  assert((await issue80CaseDrawer.locator('.tp-dialog-close').count()) === 1, '#80 移动端详情仍只保留唯一右上关闭')
  await page.setViewportSize({ width: 1600, height: 944 })
  await issue80CaseDrawer.locator('.tp-dialog-close').click()
  await issue80CaseDrawer.waitFor({ state: 'hidden', timeout: 10000 })
  console.log('✓ E2E 22: 用例详情底部只保留删除/编辑，评审工作流在头部菜单且 Esc 不误关父抽屉')

  // ── 用例 23：#81 生成用例弹窗数据库下拉按引擎分组、禁选原因可读、可搜索且不被弹窗裁切 ────
  await page.setViewportSize({ width: 1600, height: 944 })
  await clickTopModule('接口自动化')
  await clickSubmenu('接口管理')
  const dbCaseRow = page.locator('.tp-content table tbody tr').filter({ hasText: 'E2E_用户详情' }).first()
  await dbCaseRow.waitFor({ state: 'visible', timeout: 10000 })
  await dbCaseRow.getByRole('button', { name: '生成用例', exact: true }).click()
  let dbCaseDialog = page.locator('.tp-modal[role="dialog"]:visible').last()
  await dbCaseDialog.waitFor({ state: 'visible', timeout: 10000 })
  const initialDbTrigger = dbCaseDialog.locator('.tp-select-trigger[aria-label="项目数据库"]')
  await initialDbTrigger.click()
  const initialDbMenu = dbCaseDialog.locator('.tp-select-menu')
  await initialDbMenu.waitFor({ state: 'visible', timeout: 10000 })
  assert(await initialDbMenu.getByLabel('搜索选项').isVisible(), '#81 项目数据库下拉必须支持搜索过滤')
  const realDbConns = await api('/tp/api/db/connections')
  const targetDb =
    (realDbConns.items || []).find((item) => typeof item.name === 'string' && item.name.startsWith('AUDIT_SEED_')) ??
    (realDbConns.items || []).find((item) => item.id === 'DB-032') ??
    (realDbConns.items || [])[0]
  assert(targetDb, '#81 需要至少一条真实数据库连接作为搜索样张，请先运行 scripts/seed-audit-workspace.mjs --apply')
  await initialDbMenu.getByLabel('搜索选项').fill(targetDb.id)
  assert((await initialDbMenu.getByRole('option').count()) === 1, '#81 搜索应能按数据库编号定位真实连接')
  await page.keyboard.press('Escape')
  await initialDbMenu.waitFor({ state: 'hidden', timeout: 10000 })
  await dbCaseDialog.getByRole('button', { name: '暂不生成', exact: true }).click()
  await dbCaseDialog.waitFor({ state: 'hidden', timeout: 10000 })

  const issue81Connections = [
    {
      id: 'DB-901',
      name: '生产只读报表库',
      kind: 'postgresql',
      envTag: 'prod',
      path: '',
      host: 'prod-db.example',
      port: 5432,
      username: 'reader',
      database: 'report',
    },
    {
      id: 'DB-902',
      name: '缺少路径的 SQLite',
      kind: 'sqlite',
      path: '',
      host: '',
      port: null,
      username: '',
      database: '',
    },
    {
      id: 'DB-903',
      name: '本地 MySQL 样本库',
      kind: 'mysql',
      path: '',
      host: '127.0.0.1',
      port: 3306,
      username: 'qa',
      database: 'demo',
    },
    { id: 'DB-904', name: '本地 SQLite 样本库', kind: 'sqlite', path: '/tmp/demo.sqlite' },
  ]
  await page.route('**/tp/api/db/connections', async (route) => {
    if (route.request().method() !== 'GET') return route.continue()
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ ok: true, items: issue81Connections }),
    })
  })
  await dbCaseRow.getByRole('button', { name: '生成用例', exact: true }).click()
  dbCaseDialog = page.locator('.tp-modal[role="dialog"]:visible').last()
  await dbCaseDialog.waitFor({ state: 'visible', timeout: 10000 })
  const dbTrigger = dbCaseDialog.locator('.tp-select-trigger[aria-label="项目数据库"]')
  await page.waitForTimeout(600)
  await dbTrigger.click()
  const dbMenu = dbCaseDialog.locator('.tp-select-menu')
  await dbMenu.waitFor({ state: 'visible', timeout: 10000 })
  assert(
    JSON.stringify(await dbMenu.locator('.tp-select-group').allTextContents()) ===
      JSON.stringify(['PostgreSQL', 'MySQL', 'SQLite']),
    '#81 数据库下拉必须按 PostgreSQL / MySQL / SQLite 分组',
  )
  const prodOption = dbMenu.getByRole('option', { name: /DB-901/ })
  const invalidSqliteOption = dbMenu.getByRole('option', { name: /DB-902/ })
  assert(await prodOption.isDisabled(), '#81 生产标签连接必须禁选')
  assert(
    (await prodOption.getAttribute('title'))?.includes('生产标签连接禁止 AI 读取'),
    '#81 生产连接禁用时必须显示真实原因',
  )
  assert(await invalidSqliteOption.isDisabled(), '#81 缺少路径的 SQLite 必须禁选')
  assert(
    (await invalidSqliteOption.getAttribute('title'))?.includes('缺少 SQLite 文件路径'),
    '#81 不完整连接禁用时必须显示真实原因',
  )
  const menuBox = await dbMenu.evaluate((el) => {
    const rect = el.getBoundingClientRect()
    return {
      top: rect.top,
      bottom: rect.bottom,
      left: rect.left,
      right: rect.right,
      viewport: innerHeight,
      scrollable: el.scrollHeight > el.clientHeight,
    }
  })
  assert(
    menuBox.left >= 0 && menuBox.right <= 1600 && menuBox.top >= 0 && menuBox.bottom <= menuBox.viewport + 1,
    `#81 数据库菜单不能被弹窗裁切：${JSON.stringify(menuBox)}`,
  )
  if (menuBox.scrollable)
    await dbMenu.evaluate((el) => {
      el.scrollTop = el.scrollHeight
    })
  const sqliteValidOption = dbMenu.getByRole('option', { name: /DB-904/ })
  assert(await sqliteValidOption.isVisible(), '#81 菜单内部滚动后应能看到末尾的有效 SQLite 连接')
  assert(
    await sqliteValidOption.evaluate((node) => {
      const rect = node.getBoundingClientRect()
      return (
        document
          .elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2)
          ?.closest('[role="option"]') === node
      )
    }),
    '#81 菜单选项不能被弹窗底部/遮罩盖住',
  )
  await dbMenu.getByLabel('搜索选项').fill('mysql')
  assert(
    JSON.stringify(await dbMenu.locator('.tp-select-group').allTextContents()) === JSON.stringify(['MySQL']) &&
      (await dbMenu.getByRole('option').count()) === 1,
    '#81 搜索过滤应保留匹配选项所属分组',
  )
  await dbMenu.getByLabel('搜索选项').fill('没有这个连接')
  assert((await dbMenu.locator('.tp-select-empty').innerText()) === '暂无匹配选项', '#81 无匹配项时应有明确提示')
  await dbMenu.getByLabel('搜索选项').fill('mysql')
  await dbMenu.getByRole('option', { name: /DB-903/ }).click()
  assert((await dbTrigger.innerText()).includes('DB-903 · 本地 MySQL 样本库'), '#81 选择后应回显完整数据库标识')
  await dbMenu.waitFor({ state: 'hidden', timeout: 10000 })
  await page.unroute('**/tp/api/db/connections')
  await dbCaseDialog.getByRole('button', { name: '暂不生成', exact: true }).click()
  await dbCaseDialog.waitFor({ state: 'hidden', timeout: 10000 })
  console.log('✓ E2E 23: 生成用例数据库下拉分组、禁选原因、真实弹层可见与搜索过滤通过')

  // ── 用例 24：T1 ⌘K 全局命令面板（快捷键唤起、搜索资产与页面直达、Esc 关闭） ────
  await page.setViewportSize({ width: 1600, height: 944 })
  await page.keyboard.press('ControlOrMeta+KeyK')
  const cmdPalette = page.locator('[data-testid="command-palette"]')
  await cmdPalette.waitFor({ state: 'visible', timeout: 10000 })
  const cmdInput = cmdPalette.getByLabel('搜索命令或资产')
  await cmdInput.waitFor({ state: 'visible', timeout: 5000 })
  await cmdInput.fill('E2E_用户详情')
  const assetOption = cmdPalette.locator('[role="option"]').filter({ hasText: 'E2E_用户详情' }).first()
  await assetOption.waitFor({ state: 'visible', timeout: 10000 })
  await page.keyboard.press('Escape')
  await cmdPalette.waitFor({ state: 'hidden', timeout: 10000 })
  // 再次通过顶栏按钮唤起并搜索页面直达「缺陷管理」
  await page.getByRole('button', { name: '打开全局命令面板' }).click()
  await cmdPalette.waitFor({ state: 'visible', timeout: 10000 })
  await cmdInput.fill('缺陷管理')
  const defectNavOption = cmdPalette.locator('[role="option"]').filter({ hasText: '缺陷列表' }).first()
  await defectNavOption.waitFor({ state: 'visible', timeout: 10000 })
  await defectNavOption.click()
  await cmdPalette.waitFor({ state: 'hidden', timeout: 10000 })
  await page.locator('h1').filter({ hasText: '缺陷列表' }).first().waitFor({ state: 'visible', timeout: 10000 })
  console.log('✓ E2E 24: ⌘K 全局命令面板快捷键唤起、资产检索、页面直达与 Esc 关闭通过')

  // ── 用例 25：T2 cURL 粘贴导入 + #366 {{ 环境变量自动补全（KV Value & Body） ────
  await api(`/tp/api/environments/${created.envId}`, {
    method: 'PATCH',
    body: JSON.stringify({
      variables: [
        { key: 'e2e_token', value: 'tok-from-env-42', secret: false },
        { key: 'e2e_secret', value: 'super-secret-value', secret: true },
      ],
    }),
  })
  await clickTopModule('接口自动化')
  await clickSubmenu('接口管理')
  const curlIfaceRow = page.locator('.tp-content table tbody tr').filter({ hasText: 'E2E_用户详情' }).first()
  await curlIfaceRow.waitFor({ state: 'visible', timeout: 10000 })
  await curlIfaceRow.getByRole('button', { name: '详情', exact: true }).click()
  const debugDrawer = page.locator('.tp-drawer[role="dialog"]:visible').last()
  await debugDrawer.waitFor({ state: 'visible', timeout: 10000 })
  await debugDrawer.locator('[role="tab"]', { hasText: '调试' }).click()
  await debugDrawer.locator('.tp-split-workbench').waitFor({ state: 'visible', timeout: 10000 })
  // 选择含环境变量的测试环境
  const envSelectTrigger = debugDrawer.locator('.tp-select-trigger[aria-label="运行环境"]')
  await envSelectTrigger.click()
  const envMenu = debugDrawer.locator('.tp-select-menu')
  await envMenu.waitFor({ state: 'visible', timeout: 10000 })
  await envMenu.getByRole('option', { name: new RegExp(created.envId) }).click()
  await envMenu.waitFor({ state: 'hidden', timeout: 10000 })
  // 点击「粘贴 cURL」并解析填充
  await debugDrawer.getByRole('button', { name: '粘贴 cURL', exact: true }).click()
  const curlModal = page.locator('.tp-modal[role="dialog"]:visible').last()
  await curlModal.waitFor({ state: 'visible', timeout: 10000 })
  await curlModal
    .locator('textarea')
    .fill(`curl -X POST http://127.0.0.1/e2e/user -H "X-Curl-Header: from-curl" -d '{"hello":"curl"}'`)
  await curlModal.getByRole('button', { name: '解析并填充', exact: true }).click()
  await curlModal.waitFor({ state: 'hidden', timeout: 10000 })
  const headerField = debugDrawer.locator('.tp-field').filter({ hasText: '请求头（覆盖接口定义）' }).first()
  const kvKeyInput = headerField.getByLabel('键名 1')
  const kvValInput = headerField.getByLabel('值 1')
  await kvKeyInput.waitFor({ state: 'visible', timeout: 10000 })
  assert(
    (await kvKeyInput.inputValue()) === 'X-Curl-Header',
    `T2 cURL 请求头键名应回填为 X-Curl-Header，实际：${await kvKeyInput.inputValue()}`,
  )
  assert(
    (await kvValInput.inputValue()) === 'from-curl',
    `T2 cURL 请求头值应回填为 from-curl，实际：${await kvValInput.inputValue()}`,
  )
  const bodyField = debugDrawer.locator('.tp-field').filter({ hasText: '请求体（JSON / 文本，可空）' }).first()
  const bodyTextarea = bodyField.locator('textarea')
  assert(
    (await bodyTextarea.inputValue()).includes('"hello": "curl"'),
    `T2 cURL 请求体应回填格式化 JSON，实际：${await bodyTextarea.inputValue()}`,
  )

  // #366 KV Value 输入框触发 {{ 环境变量自动补全（键盘 Enter 选中）
  await kvValInput.click()
  await kvValInput.fill('Bearer {{e2e_t')
  const kvPopup = headerField.locator('[role="listbox"][aria-label="环境变量候选"]')
  await kvPopup.waitFor({ state: 'visible', timeout: 5000 })
  assert((await kvPopup.innerText()).includes('{{e2e_token}}'), '#366 KV Value 输入 {{e2e_t 应展示 {{e2e_token}} 候选')
  await kvValInput.press('Enter')
  await kvPopup.waitFor({ state: 'hidden', timeout: 5000 })
  assert(
    (await kvValInput.inputValue()) === 'Bearer {{e2e_token}}',
    `#366 Enter 选中后应补全为 Bearer {{e2e_token}}，实际：${await kvValInput.inputValue()}`,
  )

  // #367 KvJsonEditor 点击「添加项」应立即展示并保留空白草稿行
  await headerField.getByRole('button', { name: '添加项', exact: true }).click()
  const kvKeyInput2 = headerField.getByLabel('键名 2')
  await kvKeyInput2.waitFor({ state: 'visible', timeout: 5000 })
  await kvKeyInput2.fill('X-Draft-Row')
  assert((await kvKeyInput2.inputValue()) === 'X-Draft-Row', '#367 新增空行应保持可见且可编辑')

  // #366 Body 编辑器触发 {{ 环境变量自动补全（脱敏预览 + Esc 不关抽屉 + 点击插入）
  await bodyTextarea.click()
  await bodyTextarea.fill('{"token":"{{')
  const bodyPopup = bodyField.locator('[role="listbox"][aria-label="环境变量候选"]')
  await bodyPopup.waitFor({ state: 'visible', timeout: 5000 })
  const bodyPopupText = await bodyPopup.innerText()
  assert(
    bodyPopupText.includes('{{e2e_token}}') && bodyPopupText.includes('{{e2e_secret}}'),
    `#366 Body 候选应包含环境变量：${bodyPopupText}`,
  )
  assert(!bodyPopupText.includes('super-secret-value'), '#366 敏感环境变量候选不应泄露明文')
  await bodyTextarea.press('Escape')
  await bodyPopup.waitFor({ state: 'hidden', timeout: 5000 })
  assert(await debugDrawer.isVisible(), '#366 Esc 收起变量补全弹层时不应关闭接口详情抽屉')
  await bodyTextarea.fill('{"token":"{{e2e_t')
  await bodyPopup.waitFor({ state: 'visible', timeout: 5000 })
  await bodyPopup.getByRole('option', { name: /\{\{e2e_token\}\}/ }).click()
  await bodyPopup.waitFor({ state: 'hidden', timeout: 5000 })
  assert(
    (await bodyTextarea.inputValue()) === '{"token":"{{e2e_token}}',
    `#366 点击候选后 Body 应补全变量，实际：${await bodyTextarea.inputValue()}`,
  )

  // #369 & #370 引用变量解析预览条（已定义值展示 + 未定义变量警示 + 点击一键补齐调试变量）
  await bodyTextarea.fill('{"token":"{{e2e_token}}","missing":"{{e2e_unknown}}"}')
  const bodyPreviewStrip = bodyField.locator('[aria-label="引用变量解析预览"]')
  await bodyPreviewStrip.waitFor({ state: 'visible', timeout: 5000 })
  const bodyPreviewText = await bodyPreviewStrip.innerText()
  assert(bodyPreviewText.includes('tok-from-env-42'), `#369 预览条应展示已定义变量解析值：${bodyPreviewText}`)
  const missingChipBtn = bodyPreviewStrip.locator('button.tp-var-preview-chip.is-missing', {
    hasText: '{{e2e_unknown}}',
  })
  assert((await missingChipBtn.count()) === 1, '#369/#370 预览条应渲染可点击的未定义变量补齐按钮')
  await missingChipBtn.click()
  const varsField = debugDrawer.locator('.tp-field').filter({ hasText: '变量（可选）' }).first()
  const addedVarKeyInput = varsField.getByLabel('键名 1')
  await addedVarKeyInput.waitFor({ state: 'visible', timeout: 5000 })
  assert(
    (await addedVarKeyInput.inputValue()) === 'e2e_unknown',
    `#370 点击未定义芯片后应在调试变量表预填 e2e_unknown，实际：${await addedVarKeyInput.inputValue()}`,
  )
  assert(
    (await bodyPreviewStrip.locator('.tp-var-preview-chip.is-missing').count()) === 0,
    '#370 补齐后未定义警示应自动转为已定义状态',
  )
  await debugDrawer.locator('.tp-dialog-close').click()
  await debugDrawer.waitFor({ state: 'hidden', timeout: 10000 })
  console.log('✓ E2E 25: 接口调试 cURL 导入、KV 空行草稿、{{ 自动补全、解析预览与未定义一键补齐通过')

  // ── 用例 26：T3 功能测试用例连续评审（「通过并下一条」自动切下一条待评审用例） ────
  const revCaseA = await api('/tp/api/cases', {
    method: 'POST',
    body: JSON.stringify({
      title: 'E2E_连续评审用例A',
      kind: 'manual',
      priority: 'P1',
      status: 'draft',
      review: 'pending',
      steps: ['打开页面并检查渲染正常'],
    }),
  })
  const revCaseB = await api('/tp/api/cases', {
    method: 'POST',
    body: JSON.stringify({
      title: 'E2E_连续评审用例B',
      kind: 'manual',
      priority: 'P1',
      status: 'draft',
      review: 'pending',
      steps: ['提交表单并检查保存成功'],
    }),
  })
  created.extraCaseIds.push(revCaseA.item.id, revCaseB.item.id)
  await clickTopModule('功能测试')
  await page.waitForTimeout(300)
  await page.locator('.tp-subnav button:visible').filter({ hasText: '测试用例' }).first().click()
  const revRowA = page.locator('.tp-content table tbody tr').filter({ hasText: 'E2E_连续评审用例A' }).first()
  await revRowA.waitFor({ state: 'visible', timeout: 10000 })
  await revRowA.getByRole('button', { name: '查看', exact: true }).click()
  const revDrawer = page.locator('.tp-drawer[role="dialog"]:visible').last()
  await revDrawer.waitFor({ state: 'visible', timeout: 10000 })
  const passAndNextBtn = revDrawer.getByRole('button', { name: '通过并下一条', exact: true })
  await passAndNextBtn.waitFor({ state: 'visible', timeout: 10000 })
  const firstCaseTitle = await revDrawer.locator('.tp-drawer-head').innerText()
  assert(firstCaseTitle.includes(revCaseA.item.id), `T3 初始应打开 ${revCaseA.item.id}，实际：${firstCaseTitle}`)
  await passAndNextBtn.click()
  await page.waitForFunction(
    (prevId) => {
      const head = document.querySelector('.tp-drawer[role="dialog"] .tp-drawer-head')
      return Boolean(head && !head.textContent?.includes(prevId))
    },
    revCaseA.item.id,
    { timeout: 10000 },
  )
  const afterCasesList = await api('/tp/api/cases?limit=200')
  const afterA = (afterCasesList.items || []).find((c) => c.id === revCaseA.item.id)
  assert(
    afterA && afterA.review === 'passed' && afterA.status === 'confirmed',
    `T3 连续评审后用例 A 应落库为评审通过，实际：${JSON.stringify(afterA)}`,
  )
  await revDrawer.locator('.tp-dialog-close').click()
  await revDrawer.waitFor({ state: 'hidden', timeout: 10000 })
  console.log('✓ E2E 26: 用例工作台「通过并下一条」连续评审自动切换并持久化通过')

  // ── 用例 27：T4 运行记录抽屉耗时瀑布条与「仅看失败步骤」过滤 ────
  const failIfaceRes = await api('/tp/api/interfaces', {
    method: 'POST',
    body: JSON.stringify({
      name: 'E2E_瀑布条失败步骤接口',
      method: 'GET',
      path: '/e2e/user',
      module: 'e2e',
      status: 'confirmed',
      assertions: [{ type: 'status', expected: 201 }],
    }),
  })
  created.failIfaceId = failIfaceRes.item.id
  const failScRes = await api('/tp/api/scenarios', {
    method: 'POST',
    body: JSON.stringify({
      name: 'E2E_瀑布条混合场景',
      steps: [
        { kind: 'request', interfaceId: created.ifaceId, name: '瀑布步骤一：通过' },
        { kind: 'request', interfaceId: created.failIfaceId, name: '瀑布步骤二：失败' },
      ],
    }),
  })
  created.failScenarioId = failScRes.item.id
  await api(`/tp/api/scenarios/${created.failScenarioId}`, {
    method: 'PATCH',
    body: JSON.stringify({ status: 'confirmed' }),
  })
  const failScRun = await api(`/tp/api/scenarios/${created.failScenarioId}/execute`, {
    method: 'POST',
    body: JSON.stringify({ environmentId: created.envId }),
  })
  const waterfallRunId = failScRun.run?.id || failScRun.runId
  assert(Boolean(waterfallRunId), `T4 混合场景执行未返回 runId：${JSON.stringify(failScRun)}`)
  created.runIds.push(waterfallRunId)
  await clickTopModule('接口自动化')
  await clickSubmenu('测试报告')
  const wfSearch = page.getByPlaceholder('搜索运行编号或请求 URL…')
  await wfSearch.waitFor({ state: 'visible', timeout: 10000 })
  await wfSearch.fill(waterfallRunId)
  const wfRow = page
    .locator('tr', { hasText: waterfallRunId })
    .filter({ has: page.getByRole('button', { name: '查看', exact: true }) })
    .first()
  await wfRow.waitFor({ state: 'visible', timeout: 10000 })
  await wfRow.getByRole('button', { name: '查看', exact: true }).click()
  const wfDrawer = page.locator('.tp-drawer[role="dialog"]:visible').last()
  await wfDrawer.waitFor({ state: 'visible', timeout: 10000 })
  await wfDrawer.locator('.tp-step-waterfall').first().waitFor({ state: 'visible', timeout: 10000 })
  assert((await wfDrawer.locator('.tp-step-waterfall').count()) === 2, 'T4 运行抽屉应为 2 个步骤渲染耗时瀑布条')
  assert(
    (await wfDrawer.locator('.tp-step-waterfall-fill.is-fail').count()) === 1,
    'T4 失败步骤耗时条应带 is-fail 高亮',
  )
  const failOnlyBtn = wfDrawer.locator('[data-testid="run-steps-failed-only"]')
  await failOnlyBtn.waitFor({ state: 'visible', timeout: 10000 })
  await failOnlyBtn.click()
  assert((await failOnlyBtn.getAttribute('aria-pressed')) === 'true', 'T4 点击仅看失败后按钮应为激活态')
  assert((await wfDrawer.locator('.tp-step-waterfall').count()) === 1, 'T4 开启仅看失败后应仅保留 1 条失败步骤')
  await failOnlyBtn.click()
  assert((await wfDrawer.locator('.tp-step-waterfall').count()) === 2, 'T4 再次点击应恢复展示全部 2 条步骤')
  await wfDrawer.locator('.tp-dialog-close').click()
  await wfDrawer.waitFor({ state: 'hidden', timeout: 10000 })
  console.log('✓ E2E 27: 运行抽屉耗时瀑布条与「仅看失败步骤」过滤通过')

  // ── 用例 28：T5 缺陷看板卡片拖拽流转状态并持久化 ────
  const dragDefectRes = await api('/tp/api/defects', {
    method: 'POST',
    body: JSON.stringify({
      title: 'E2E_看板拖拽流转缺陷',
      severity: 'normal',
      status: 'open',
      description: '用于验证缺陷看板拖拽流转至处理中',
    }),
  })
  const dragDefectId = dragDefectRes.item.id
  created.defectIds.push(dragDefectId)
  await clickTopModule('缺陷管理')
  await clickSubmenu('缺陷列表')
  const defectSearchBox = page.locator('input[placeholder*="搜索缺陷编号或标题"]').first()
  await defectSearchBox.waitFor({ state: 'visible', timeout: 10000 })
  const refreshDefectBtn = page.locator('.tp-content button', { hasText: '刷新' }).first()
  if (await refreshDefectBtn.isVisible().catch(() => false)) {
    await refreshDefectBtn.click()
  }
  await defectSearchBox.fill(dragDefectId)
  const boardToggleBtn = page.locator('button', { hasText: '看板视图' }).first()
  await boardToggleBtn.waitFor({ state: 'visible', timeout: 10000 })
  await boardToggleBtn.click()
  const openCol = page.locator('[data-kanban-status="open"]')
  const inProgressCol = page.locator('[data-kanban-status="in_progress"]')
  await openCol.waitFor({ state: 'visible', timeout: 10000 })
  await inProgressCol.waitFor({ state: 'visible', timeout: 10000 })
  const dragCard = openCol.locator('.tp-kanban-card').filter({ hasText: dragDefectId }).first()
  await dragCard.waitFor({ state: 'visible', timeout: 10000 })
  const patchPromise = page.waitForResponse(
    (res) => res.url().includes(`/tp/api/defects/${dragDefectId}`) && res.request().method() === 'PATCH',
  )
  await dragCard.dragTo(inProgressCol)
  const patchRes = await patchPromise
  assert(patchRes.status() === 200, `T5 看板拖拽流转应调用 PATCH 返回 200，实际 ${patchRes.status()}`)
  await inProgressCol
    .locator('.tp-kanban-card')
    .filter({ hasText: dragDefectId })
    .first()
    .waitFor({ state: 'visible', timeout: 10000 })
  const afterDefectsList = await api('/tp/api/defects?limit=200')
  const afterDefect = (afterDefectsList.items || []).find((d) => d.id === dragDefectId)
  assert(
    afterDefect && afterDefect.status === 'in_progress',
    `T5 拖拽后缺陷状态应持久化为 in_progress，实际：${JSON.stringify(afterDefect)}`,
  )
  console.log('✓ E2E 28: 缺陷看板卡片拖拽流转状态并持久化通过')

  // ── 用例 29：#368 压测场景表单目标 URL 支持 {{ 环境变量自动补全与解析预览 ────
  await clickTopModule('性能测试')
  await clickSubmenu('压测场景')
  await page.getByRole('button', { name: '新建场景', exact: true }).first().click()
  const perfAcDrawer = page.locator('.tp-drawer[role="dialog"]:visible').last()
  await perfAcDrawer.waitFor({ state: 'visible', timeout: 10000 })
  const perfEnvTrigger = perfAcDrawer
    .locator('label', { hasText: '变量注入环境（可选）' })
    .locator('.tp-select-trigger')
  await perfEnvTrigger.click()
  const perfEnvMenu = perfAcDrawer.locator('.tp-select-menu')
  await perfEnvMenu.waitFor({ state: 'visible', timeout: 10000 })
  await perfEnvMenu.getByRole('option', { name: new RegExp(created.envId) }).click()
  await perfEnvMenu.waitFor({ state: 'hidden', timeout: 10000 })
  const perfUrlLabel = perfAcDrawer.locator('label', { hasText: '目标 URL（可用 {{变量}}）' })
  const perfUrlInput = perfUrlLabel.locator('input')
  await perfUrlInput.click()
  await perfUrlInput.fill('http://127.0.0.1/?t={{e2e_t')
  const perfAcPop = perfUrlLabel.locator('[role="listbox"][aria-label="环境变量候选"]')
  await perfAcPop.waitFor({ state: 'visible', timeout: 5000 })
  assert((await perfAcPop.innerText()).includes('{{e2e_token}}'), '#368 压测目标 URL 应弹出环境变量候选')
  await perfUrlInput.press('Enter')
  await perfAcPop.waitFor({ state: 'hidden', timeout: 5000 })
  assert(
    (await perfUrlInput.inputValue()) === 'http://127.0.0.1/?t={{e2e_token}}',
    `#368 压测目标 URL 补全异常：${await perfUrlInput.inputValue()}`,
  )
  const perfPreview = perfUrlLabel.locator('[aria-label="引用变量解析预览"]')
  await perfPreview.waitFor({ state: 'visible', timeout: 5000 })
  assert((await perfPreview.innerText()).includes('tok-from-env-42'), '#368 压测目标 URL 下方应展示变量解析预览')
  // #373 & #375 输入未定义变量并点击未定义芯片，验证跨页自动打开目标环境编辑并预填缺失变量
  await perfUrlInput.fill('http://127.0.0.1/?t={{e2e_token}}&x={{perf_missing}}')
  const perfMissingChip = perfPreview.locator('button.tp-var-preview-chip.is-missing', { hasText: '{{perf_missing}}' })
  await perfMissingChip.waitFor({ state: 'visible', timeout: 5000 })
  await perfMissingChip.click()
  await perfAcDrawer.waitFor({ state: 'hidden', timeout: 10000 })
  const prefilledVarInput = page.locator('.tp-content input[value="perf_missing"]').first()
  await prefilledVarInput.waitFor({ state: 'visible', timeout: 10000 })
  const prefilledValInput = page.locator('.tp-content input[data-var-value-for="perf_missing"]').first()
  await prefilledValInput.waitFor({ state: 'visible', timeout: 5000 })
  await page.waitForFunction(
    () => document.activeElement?.getAttribute('data-var-value-for') === 'perf_missing',
    null,
    { timeout: 5000 },
  )
  console.log('✓ E2E 29: 压测场景表单目标 URL 支持 {{ 自动补全、解析预览与未定义跨页预填并自动聚焦 Value 通过')

  // ── 用例 30：#371 节点流步骤编排支持前置提取变量与 __loopIndex 自动补全 ────
  const acScRes = await api('/tp/api/scenarios', {
    method: 'POST',
    body: JSON.stringify({
      name: 'E2E_节点流变量补全场景',
      steps: [
        {
          kind: 'request',
          interfaceId: created.ifaceId,
          name: '步骤一：提取令牌',
          extracts: [{ name: 'step1_tok', from: 'jsonpath', expr: '$.token' }],
        },
        { kind: 'loop', loopCount: 2, name: '步骤二：循环控制' },
        { kind: 'condition', conditionExpr: '', name: '步骤三：条件判断' },
        { kind: 'request', interfaceId: created.ifaceId, name: '步骤四：消费变量' },
      ],
    }),
  })
  created.acScenarioId = acScRes.item.id
  await clickTopModule('接口自动化')
  await clickSubmenu('测试用例')
  const acScRow = page
    .locator('tr', { hasText: 'E2E_节点流变量补全场景' })
    .filter({ has: page.getByRole('button', { name: '打开编排', exact: true }) })
    .first()
  await acScRow.waitFor({ state: 'visible', timeout: 10000 })
  await acScRow.getByRole('button', { name: '打开编排', exact: true }).click()
  const acScDrawer = page.locator('.tp-drawer[role="dialog"]:visible').last()
  await acScDrawer.waitFor({ state: 'visible', timeout: 10000 })
  const condInput = acScDrawer.getByLabel('第 3 步条件表达式')
  await condInput.waitFor({ state: 'visible', timeout: 10000 })
  await condInput.click()
  await condInput.fill('{{')
  const condPop = acScDrawer.locator('[role="listbox"][aria-label="环境变量候选"]').first()
  await condPop.waitFor({ state: 'visible', timeout: 5000 })
  const condPopText = await condPop.innerText()
  assert(
    condPopText.includes('{{step1_tok}}') && condPopText.includes('{{__loopIndex}}'),
    `#371 第 3 步条件表达式候选应包含前置提取变量与 __loopIndex：${condPopText}`,
  )
  await condPop.getByRole('option', { name: /\{\{__loopIndex\}\}/ }).click()
  await condPop.waitFor({ state: 'hidden', timeout: 5000 })
  assert(
    (await condInput.inputValue()) === '{{__loopIndex}}',
    `#371 条件表达式补全异常：${await condInput.inputValue()}`,
  )
  const condPreview = acScDrawer
    .locator('.tp-field')
    .filter({ hasText: '条件表达式' })
    .first()
    .locator('[aria-label="引用变量解析预览"]')
  await condPreview.waitFor({ state: 'visible', timeout: 5000 })
  assert((await condPreview.innerText()).includes('{{__loopIndex}}'), '#378 条件表达式下方应渲染变量解析预览条')

  const step4Body = acScDrawer.getByLabel('第 4 步请求体')
  await step4Body.scrollIntoViewIfNeeded()
  await step4Body.click()
  await step4Body.fill('{"tok":"{{step1_')
  const step4Pop = acScDrawer.locator('[role="listbox"][aria-label="环境变量候选"]').first()
  await step4Pop.waitFor({ state: 'visible', timeout: 5000 })
  assert(
    (await step4Pop.innerText()).includes('{{step1_tok}}'),
    '#371 第 4 步请求体应提示前置步骤提取变量 {{step1_tok}}',
  )
  await step4Body.press('Enter')
  await step4Pop.waitFor({ state: 'hidden', timeout: 5000 })
  assert(
    (await step4Body.inputValue()) === '{"tok":"{{step1_tok}}',
    `#371 第 4 步请求体补全异常：${await step4Body.inputValue()}`,
  )
  // #376 节点流步骤请求体输入未定义变量并点击未定义芯片，验证跨页打开环境编辑并预填变量且自动聚焦 Value
  await step4Body.fill('{"missing":"{{scn_missing}}"}')
  const scnMissingChip = acScDrawer
    .locator('button.tp-var-preview-chip.is-missing', { hasText: '{{scn_missing}}' })
    .first()
  await scnMissingChip.waitFor({ state: 'visible', timeout: 5000 })
  await scnMissingChip.click()
  await acScDrawer.waitFor({ state: 'hidden', timeout: 10000 })
  await page.locator('.tp-content input[value="scn_missing"]').first().waitFor({ state: 'visible', timeout: 10000 })
  await page.waitForFunction(() => document.activeElement?.getAttribute('data-var-value-for') === 'scn_missing', null, {
    timeout: 5000,
  })
  console.log('✓ E2E 30: 节点流步骤编排支持前置提取变量与 __loopIndex 补全，及未定义变量跨页预填聚焦通过')

  // ── 用例 31：#386 接口/Web/APP/性能四域环境、套件与运行记录隔离 ────
  const isoWebEnvRes = await api('/tp/api/environments', {
    method: 'POST',
    body: JSON.stringify({ scope: 'web', name: 'E2E_ISO_WEB_ENV', baseUrl: 'http://127.0.0.1:18082' }),
  })
  assert(isoWebEnvRes?.item?.id, `#386 创建 Web 隔离环境失败：${JSON.stringify(isoWebEnvRes)}`)
  created.isoWebEnvId = isoWebEnvRes.item.id
  const isoPerfEnvRes = await api('/tp/api/environments', {
    method: 'POST',
    body: JSON.stringify({ scope: 'perf', name: 'E2E_ISO_PERF_ENV', baseUrl: 'http://127.0.0.1:18083' }),
  })
  assert(isoPerfEnvRes?.item?.id, `#386 创建 Perf 隔离环境失败：${JSON.stringify(isoPerfEnvRes)}`)
  created.isoPerfEnvId = isoPerfEnvRes.item.id
  const isoWebSuiteRes = await api('/tp/api/suites', {
    method: 'POST',
    body: JSON.stringify({ name: 'E2E_ISO_WEB_SUITE', kind: 'web', webScriptIds: [] }),
  })
  assert(isoWebSuiteRes?.item?.id, `#386 创建 Web 隔离套件失败：${JSON.stringify(isoWebSuiteRes)}`)
  created.isoWebSuiteId = isoWebSuiteRes.item.id

  await clickTopModule('接口自动化')
  await clickSubmenu('测试套件')
  await page.waitForTimeout(400)
  const apiSuiteText = await page.locator('.tp-content').innerText()
  assert(!apiSuiteText.includes('E2E_ISO_WEB_SUITE'), '#386 接口自动化测试套件不应混入 Web 套件')
  await clickSubmenu('接口管理')
  const apiEnvBtn = page.locator('.tp-content .tp-select-trigger', { hasText: /ENV-/ }).first()
  if ((await apiEnvBtn.count()) > 0) {
    await apiEnvBtn.click()
    const envMenuText = await page.locator('.tp-select-menu').last().innerText()
    assert(
      !envMenuText.includes('E2E_ISO_WEB_ENV') && !envMenuText.includes('E2E_ISO_PERF_ENV'),
      `#386 接口环境下拉不应混入 Web/Perf 环境：${envMenuText}`,
    )
    await page.keyboard.press('Escape')
  }
  await clickSubmenu('测试报告')
  await page.waitForTimeout(400)
  const apiRunsApi = await api('/tp/api/runs?limit=50&excludeKind=web,app,perf')
  assert(
    (apiRunsApi.items || []).every((r) => !['web', 'app', 'perf'].includes(r.kind)),
    '#386 接口报告 excludeKind 接口过滤异常',
  )

  await clickTopModule('性能测试')
  await clickSubmenu('快速开始')
  await page.waitForTimeout(400)
  const perfEnvList = await api('/tp/api/environments?scope=perf')
  const perfEnvCard = page.locator('.tp-content .tp-card').filter({ hasText: '压测环境' }).first()
  await perfEnvCard.waitFor({ state: 'visible', timeout: 10000 })
  const perfEnvNum = (await perfEnvCard.locator('.tp-num').innerText()).trim()
  assert(
    perfEnvNum === String((perfEnvList.items || []).length),
    `#386 压测概览环境数应与 scope=perf 一致：页面=${perfEnvNum}，API=${(perfEnvList.items || []).length}`,
  )
  console.log('✓ E2E 31: 接口/Web/APP/性能四域环境、套件与运行记录跨模块隔离通过')

  // ── 用例 32：#417 卡片式新手指引（无下拉/无推荐路径/InfoTip 展示说明）+ 运行记录折叠与菜单 ────
  await clickTopModule('功能测试')
  await clickSubmenu('快速开始')
  const qsBox = page.locator('.tp-qs-box').first()
  await qsBox.waitFor({ state: 'visible', timeout: 10000 })
  assert((await page.locator('.tp-qs-step-item').count()) >= 3, '#417 新手指引应直接以卡片网格展示，不得收进下拉框')
  assert(!(await qsBox.innerText()).includes('推荐路径'), '#417 新手指引不应包含「推荐路径」文案')
  assert((await qsBox.locator('.tp-info-tip').count()) === 0, '#419 新手指引不应包含 InfoTip tooltip 图标')
  const firstDesc = qsBox.locator('.tp-qs-step-desc').first()
  await firstDesc.waitFor({ state: 'visible', timeout: 5000 })
  assert((await firstDesc.innerText()).trim().length > 0, '#419 新手指引步骤说明应直接显示在卡片内')
  await qsBox.getByRole('button', { name: '收起', exact: true }).click()
  await page.waitForTimeout(120)
  assert((await page.locator('.tp-qs-step-item').count()) === 0, '#417 点击收起应折叠新手指引卡片')
  await qsBox.getByRole('button', { name: '展开', exact: true }).click()
  await page.waitForTimeout(120)
  assert((await page.locator('.tp-qs-step-item').count()) >= 3, '#417 点击展开应重新显示新手指引卡片')

  await clickTopModule('接口自动化')
  await clickSubmenu('测试报告')
  const assertToggle = page.getByRole('button', { name: '断言覆盖', exact: true })
  await assertToggle.waitFor({ state: 'visible', timeout: 10000 })
  assert((await assertToggle.getAttribute('aria-expanded')) === 'false', '#415 断言覆盖默认应处于收起态')
  await assertToggle.click()
  const assertArea = page.locator('.tp-debug-adv textarea')
  await assertArea.waitFor({ state: 'visible', timeout: 5000 })
  await assertArea.fill('[{"type":"status","expected":200}]')
  await page.getByRole('button', { name: '收起断言覆盖', exact: true }).click()
  await page.getByRole('button', { name: '断言覆盖（已填）', exact: true }).waitFor({ state: 'visible', timeout: 5000 })
  // 清空临时输入避免影响后续视觉
  await page.getByRole('button', { name: '断言覆盖（已填）', exact: true }).click()
  await assertArea.fill('')
  await page.getByRole('button', { name: '收起断言覆盖', exact: true }).click()
  const ioMenuBtn = page.getByRole('button', { name: '导出 / 导入' }).first()
  await ioMenuBtn.click()
  await page.getByRole('menuitem', { name: '导出汇总报告（Markdown）' }).waitFor({ state: 'visible', timeout: 5000 })
  await page.getByRole('menuitem', { name: '导出汇总报告（JSON）' }).waitFor({ state: 'visible', timeout: 5000 })
  await page.getByRole('menuitem', { name: '导出汇总报告（HTML）' }).waitFor({ state: 'visible', timeout: 5000 })
  await page.getByRole('menuitem', { name: '导入 newman 报告' }).waitFor({ state: 'visible', timeout: 5000 })
  await page.keyboard.press('Escape')
  console.log('✓ E2E 32: 卡片式新手指引（无 tooltip/直显步骤说明/收起展开），及运行记录断言覆盖折叠与导出/导入菜单通过')

  // E2E 33: 功能用例 CSV 表格导入（预览解析 + 确认导入 + 列表可见）
  await clickTopModule('功能测试')
  await clickSubmenu('测试用例')
  const importBtn = page.getByRole('button', { name: '表格导入', exact: true })
  await importBtn.waitFor({ state: 'visible', timeout: 10000 })
  await importBtn.click()
  const importArea = page.getByLabel('表格导入内容')
  await importArea.waitFor({ state: 'visible', timeout: 5000 })
  const e2eCaseTitle = `E2E表格导入用例-${Date.now()}`
  await importArea.fill(`标题,优先级,步骤,预期结果\n${e2eCaseTitle},P1,"1.打开页面;2.提交表单","保存成功"`)
  await page.getByRole('button', { name: '预览解析', exact: true }).click()
  await page.getByText('解析预览（CSV · 可导入 1 / 共 1 条').waitFor({ state: 'visible', timeout: 10000 })
  await page.getByRole('button', { name: '确认导入', exact: true }).click()
  await importArea.waitFor({ state: 'hidden', timeout: 10000 })
  await page
    .locator('table.tp-table tbody tr', { hasText: e2eCaseTitle })
    .first()
    .waitFor({ state: 'visible', timeout: 10000 })
  const importedCasesResp = await api('/tp/api/cases?limit=200')
  for (const c of importedCasesResp?.items ?? []) {
    if (c.title === e2eCaseTitle) created.extraCaseIds.push(c.id)
  }
  console.log('✓ E2E 33: 功能用例 CSV 表格批量导入（预览解析 + 确认落库）闭环通过')

  // E2E 34: 功能用例共享步骤库抽屉（新建 + 列表展示 + 清理）
  await page.getByRole('button', { name: /^共享步骤库/ }).click()
  const sharedNameInput = page.getByLabel('共享步骤名称')
  await sharedNameInput.waitFor({ state: 'visible', timeout: 5000 })
  const e2eSharedName = `E2E共享登录-${Date.now()}`
  await sharedNameInput.fill(e2eSharedName)
  await page.getByLabel('共享步骤内容').fill('打开登录页\n输入账号密码点击登录')
  await page.getByRole('button', { name: '新增共享步骤', exact: true }).click()
  await page.getByText(e2eSharedName).first().waitFor({ state: 'visible', timeout: 10000 })
  await page.keyboard.press('Escape')
  const sharedListResp = await api('/tp/api/shared-steps')
  for (const ss of sharedListResp?.items ?? []) {
    if (ss.name === e2eSharedName) {
      await api(`/tp/api/shared-steps/${encodeURIComponent(ss.id)}`, { method: 'DELETE' }).catch(() => {})
    }
  }
  console.log('✓ E2E 34: 功能用例共享步骤库抽屉（新建与列表展示）闭环通过')

  // E2E 35: 跨模块发版质量评估卡片（Release Readiness）
  await clickSubmenu('变更影响')
  await page.getByText('回归清单与批次').click()
  const readinessCard = page.getByTestId('release-readiness-card')
  await readinessCard.waitFor({ state: 'visible', timeout: 10000 })
  await readinessCard
    .getByRole('button', { name: '导出 Markdown', exact: true })
    .waitFor({ state: 'visible', timeout: 5000 })
  await readinessCard
    .getByRole('button', { name: '导出 HTML', exact: true })
    .waitFor({ state: 'visible', timeout: 5000 })
  console.log('✓ E2E 35: 跨模块发版质量评估卡片（结论徽章与 Markdown/HTML 导出入口）通过')

  // E2E 36: 缺陷管理质量分布统计条（未关闭高危/阻断 + 反复重开）
  await clickTopModule('缺陷管理')
  const defectStrip = page.getByTestId('defect-quality-strip')
  await defectStrip.waitFor({ state: 'visible', timeout: 10000 })
  await defectStrip.getByText(/未关闭高危\/阻断/).waitFor({ state: 'visible', timeout: 5000 })
  await defectStrip.getByText(/反复重开/).waitFor({ state: 'visible', timeout: 5000 })
  console.log('✓ E2E 36: 缺陷管理质量分布统计条（高危阻断与反复重开统计）通过')

  // E2E 37: 缺陷详情抽屉「GitHub Issues 同步」卡片渲染与控件核验
  const e2eGhDefect = await api('/tp/api/defects', {
    method: 'POST',
    body: JSON.stringify({
      title: `E2E-GitHub同步验证-${Date.now()}`,
      severity: 'normal',
      description: '用于验证缺陷详情 GitHub Issues 同步卡片',
    }),
  })
  const e2eGhDefectId = e2eGhDefect?.item?.id
  if (e2eGhDefectId) created.defectIds.push(e2eGhDefectId)
  await clickSubmenu('快速开始')
  await clickSubmenu('缺陷列表')
  const listViewBtn = page.locator('button', { hasText: '列表视图' }).first()
  if (await listViewBtn.isVisible().catch(() => false)) {
    await listViewBtn.click()
  }
  const resetFilterBtn = page.getByRole('button', { name: /重置|清除/ }).first()
  if (await resetFilterBtn.isVisible().catch(() => false)) {
    await resetFilterBtn.click()
  }
  const firstDefectRowBtn = page.locator('tbody tr').first().getByRole('button', { name: '查看', exact: true })
  await firstDefectRowBtn.waitFor({ state: 'visible', timeout: 10000 })
  await firstDefectRowBtn.click()
  await page.getByText('GitHub Issues 同步', { exact: true }).waitFor({ state: 'visible', timeout: 10000 })
  await page.getByLabel('GitHub 仓库').waitFor({ state: 'visible', timeout: 5000 })
  await page.getByRole('button', { name: '推送至 GitHub', exact: true }).waitFor({ state: 'visible', timeout: 5000 })
  await page.keyboard.press('Escape')
  console.log('✓ E2E 37: 缺陷详情抽屉「GitHub Issues 同步」卡片与仓库/推送控件通过')

  // E2E 38: Web 套件多浏览器兼容性矩阵（Chromium + Firefox）勾选保存与报告页矩阵统计条
  await clickTopModule('Web 自动化')
  await clickSubmenu('测试套件')
  const e2eMatrixSuiteName = `E2E多浏览器套件-${Date.now()}`
  await page.getByRole('button', { name: '新建套件', exact: true }).click()
  const suiteDrawer = page.locator('.tp-drawer').last()
  await suiteDrawer.waitFor({ state: 'visible', timeout: 5000 })
  await suiteDrawer.locator('input.tp-input').first().fill(e2eMatrixSuiteName)
  await suiteDrawer.getByText('Firefox', { exact: true }).click()
  await suiteDrawer.locator('.tp-check-list input[type="checkbox"]').first().check()
  await suiteDrawer.getByRole('button', { name: '保存', exact: true }).click()
  const matrixSuiteRow = page.locator('tr', { hasText: e2eMatrixSuiteName }).first()
  await matrixSuiteRow.waitFor({ state: 'visible', timeout: 10000 })
  await matrixSuiteRow.getByText('Chromium', { exact: true }).waitFor({ state: 'visible', timeout: 5000 })
  await matrixSuiteRow.getByText('Firefox', { exact: true }).waitFor({ state: 'visible', timeout: 5000 })
  const suitesAfter = await api('/tp/api/suites?kind=web')
  for (const s of suitesAfter?.items ?? []) {
    if (s.name === e2eMatrixSuiteName) {
      await api(`/tp/api/suites/${encodeURIComponent(s.id)}`, { method: 'DELETE' }).catch(() => {})
    }
  }
  await clickSubmenu('测试报告')
  await page.getByText('浏览器兼容性矩阵统计').waitFor({ state: 'visible', timeout: 10000 })
  console.log('✓ E2E 38: Web 套件多浏览器兼容性矩阵保存持久化与报告页统计条通过')

  // E2E 39: 接口行内真实运行、业务流用例运行与详情刷新（A3）
  const a3Stamp = Date.now()
  const a3IfaceName = `E2E_A3_用户查询-${a3Stamp}`
  const a3CaseTitle = `E2E_A3_用户查询用例-${a3Stamp}`
  const a3Iface = (
    await api('/tp/api/interfaces', {
      method: 'POST',
      body: JSON.stringify({ name: a3IfaceName, method: 'GET', path: '/e2e/user', module: 'E2E_A3' }),
    })
  ).item
  created.a3InterfaceId = a3Iface.id
  const a3Scenario = (
    await api('/tp/api/scenarios', {
      method: 'POST',
      body: JSON.stringify({
        name: `E2E_A3_用户查询流-${a3Stamp}`,
        steps: [{ kind: 'request', interfaceId: a3Iface.id, name: '查询 E2E 用户' }],
      }),
    })
  ).item
  created.a3ScenarioId = a3Scenario.id
  const a3Case = (
    await api('/tp/api/cases', {
      method: 'POST',
      body: JSON.stringify({
        kind: 'api',
        title: a3CaseTitle,
        priority: 'P1',
        steps: ['调用 E2E 用户查询接口'],
        scenarioId: a3Scenario.id,
      }),
    })
  ).item
  created.extraCaseIds.push(a3Case.id)

  // 通过真实业务流列表的「更多 → 确认」完成草稿启用，再运行
  await clickTopModule('接口自动化')
  await clickSubmenu('测试用例')
  const a3FlowRow = page
    .locator('tr')
    .filter({ has: page.locator('td.tp-mono', { hasText: new RegExp(`^${a3Scenario.id}$`) }) })
    .first()
  await a3FlowRow.waitFor({ state: 'visible', timeout: 10000 })
  await a3FlowRow.scrollIntoViewIfNeeded()
  await a3FlowRow.locator('.tp-row-actions-more-btn').click()
  await page.getByRole('menuitem', { name: '确认', exact: true }).last().click()
  for (let i = 0; i < 20; i += 1) {
    const s = (await api(`/tp/api/scenarios/${a3Scenario.id}`)).item
    if (s?.status === 'confirmed') break
    await page.waitForTimeout(250)
  }
  assert(
    (await api(`/tp/api/scenarios/${a3Scenario.id}`)).item.status === 'confirmed',
    'A3 scenario should be confirmed via the business-flow UI',
  )

  await clickSubmenu('接口管理')
  const a3Row = page.locator('tr', { hasText: a3IfaceName }).first()
  await a3Row.waitFor({ state: 'visible', timeout: 10000 })
  for (const name of ['详情', '生成用例', '运行', '运行全部用例']) {
    assert((await a3Row.getByRole('button', { name, exact: true }).count()) === 1, `A3 row should expose ${name}`)
  }
  const a3ListRunIds = async () =>
    new Set((await api('/tp/api/runs?limit=200&excludeKind=web,app,perf')).items.map((r) => r.id))
  const a3WaitNewRun = async (beforeIds, predicate) => {
    for (let i = 0; i < 40; i += 1) {
      const items = (await api('/tp/api/runs?limit=200&excludeKind=web,app,perf')).items
      const hit = items.find((r) => !beforeIds.has(r.id) && predicate(r))
      if (hit) return hit
      await page.waitForTimeout(250)
    }
    throw new Error('A3 real run record not found')
  }
  const a3ModalClose = async (modal) => {
    await modal.locator('.tp-modal-foot').getByRole('button', { name: '关闭', exact: true }).click()
    await modal.waitFor({ state: 'hidden', timeout: 5000 })
  }

  // 行内单接口运行
  let a3BeforeIds = await a3ListRunIds()
  await a3Row.getByRole('button', { name: '运行', exact: true }).click()
  const a3SingleModal = page.getByRole('dialog', { name: `运行结果 · ${a3IfaceName}` })
  await a3SingleModal.waitFor({ state: 'visible', timeout: 20000 })
  assert(
    (await a3SingleModal.innerText()).includes('已返回 1 条用例结果'),
    'A3 single run modal should show one result',
  )
  await a3ModalClose(a3SingleModal)
  const a3SingleRun = await a3WaitNewRun(a3BeforeIds, (r) => r.kind === 'debug' && r.interfaceId === a3Iface.id)
  assert(a3SingleRun.status === 'passed', 'A3 single run should pass')
  created.runIds.push(a3SingleRun.id)

  // 行内运行全部用例（真实执行已确认节点流）
  a3BeforeIds = await a3ListRunIds()
  await a3Row.getByRole('button', { name: '运行全部用例', exact: true }).click()
  const a3FlowModal = page.getByRole('dialog', { name: `运行结果 · ${a3IfaceName}` })
  await a3FlowModal.waitFor({ state: 'visible', timeout: 30000 })
  const a3FlowModalText = await a3FlowModal.innerText()
  assert(a3FlowModalText.includes(a3CaseTitle), 'A3 flow run modal should name the linked case')
  assert(a3FlowModalText.includes('通过 1'), 'A3 flow run modal should show one passed case')
  await a3ModalClose(a3FlowModal)
  const a3FlowRun = await a3WaitNewRun(
    a3BeforeIds,
    (r) => r.kind === 'scenario' && r.request?.url === `scenario://${a3Scenario.id}`,
  )
  assert(a3FlowRun.status === 'passed', 'A3 flow run should pass')
  created.runIds.push(a3FlowRun.id)

  // 详情刷新、用例 tab 刷新与详情内运行全部用例
  await a3Row.getByRole('button', { name: '详情', exact: true }).click()
  const a3Drawer = page.locator('.tp-drawer').last()
  await a3Drawer.waitFor({ state: 'visible', timeout: 5000 })
  await a3Drawer.getByRole('button', { name: '刷新接口', exact: true }).click()
  await a3Drawer.getByText('已刷新接口详情与关联用例', { exact: true }).waitFor({ state: 'visible', timeout: 5000 })
  await a3Drawer.getByRole('tab', { name: '用例（0）', exact: true }).click()
  await a3Drawer.getByRole('button', { name: '刷新用例', exact: true }).click()
  await a3Drawer.getByText('已刷新接口的关联用例', { exact: true }).waitFor({ state: 'visible', timeout: 5000 })
  assert(
    (await a3Drawer.innerText()).includes('当前接口被 1 条可执行业务流用例覆盖'),
    'A3 cases tab should explain runnable flow coverage',
  )
  a3BeforeIds = await a3ListRunIds()
  await a3Drawer.getByRole('button', { name: '运行全部用例', exact: true }).click()
  const a3DrawerModal = page.getByRole('dialog', { name: `运行结果 · ${a3IfaceName}` })
  await a3DrawerModal.waitFor({ state: 'visible', timeout: 30000 })
  assert((await a3DrawerModal.innerText()).includes(a3CaseTitle), 'A3 drawer run should show the linked case')
  await a3ModalClose(a3DrawerModal)
  const a3DrawerRun = await a3WaitNewRun(
    a3BeforeIds,
    (r) => r.kind === 'scenario' && r.request?.url === `scenario://${a3Scenario.id}`,
  )
  assert(a3DrawerRun.status === 'passed', 'A3 drawer flow run should pass')
  created.runIds.push(a3DrawerRun.id)
  await a3Drawer.locator('button[aria-label="关闭"]').first().click()
  console.log('✓ E2E 39: 接口行内真实运行、业务流用例运行与详情刷新通过')

  // E2E 40: 接口详情四 tabs、参数依赖维护与操作回归（A8）
  const a8Stamp = Date.now()
  const a8SourceName = `E2E_A8_源接口-${a8Stamp}`
  const a8TargetName = `E2E_A8_目标接口-${a8Stamp}`
  const a8TempName = `E2E_A8_待删除接口-${a8Stamp}`
  const a8ScenarioName = `E2E_A8_场景生成-${a8Stamp}`
  const a8Source = (
    await api('/tp/api/interfaces', {
      method: 'POST',
      body: JSON.stringify({
        name: a8SourceName,
        method: 'POST',
        path: `/e2e/a8/auth-${a8Stamp}`,
        module: 'E2E_A8',
        responseFields: ['data.oauth_token', 'data.auth_session', 'data.alt_session'],
      }),
    })
  ).item
  const a8Target = (
    await api('/tp/api/interfaces', {
      method: 'POST',
      body: JSON.stringify({
        name: a8TargetName,
        method: 'GET',
        path: `/e2e/a8/orders-${a8Stamp}`,
        module: 'E2E_A8',
        params: [
          { name: 'access_token', in: 'query', type: 'string', required: false },
          { name: 'legacy_token', in: 'query', type: 'string', required: false },
          { name: 'alt_token', in: 'query', type: 'string', required: false },
        ],
      }),
    })
  ).item
  const a8Temp = (
    await api('/tp/api/interfaces', {
      method: 'POST',
      body: JSON.stringify({
        name: a8TempName,
        method: 'GET',
        path: `/e2e/a8/delete-me-${a8Stamp}`,
        module: 'E2E_A8',
      }),
    })
  ).item
  created.a8InterfaceIds.push(a8Source.id, a8Target.id, a8Temp.id)
  const a8Scenario = (
    await api('/tp/api/scenarios', {
      method: 'POST',
      body: JSON.stringify({
        name: a8ScenarioName,
        steps: [{ kind: 'request', interfaceId: a8Source.id, name: 'A8 步骤' }],
      }),
    })
  ).item
  created.a8ScenarioId = a8Scenario.id
  const a8Drafts = await api('/tp/api/dependencies/drafts', {
    method: 'POST',
    body: JSON.stringify({
      items: [
        {
          sourceInterfaceId: a8Source.id,
          sourceField: 'data.auth_session',
          targetInterfaceId: a8Target.id,
          targetParam: 'legacy_token',
          targetIn: 'query',
          basis: 'E2E_A8 草稿确认',
          confidence: 'medium',
          note: 'E2E_A8 草稿',
        },
        {
          sourceInterfaceId: a8Source.id,
          sourceField: 'data.alt_session',
          targetInterfaceId: a8Target.id,
          targetParam: 'alt_token',
          targetIn: 'query',
          basis: 'E2E_A8 草稿丢弃',
          confidence: 'low',
        },
      ],
    }),
  })
  assert(a8Drafts.items?.length === 2, 'A8 should create two dependency drafts')
  const a8DraftConfirm = a8Drafts.items[0]
  const a8DraftDiscard = a8Drafts.items[1]

  await clickTopModule('接口自动化')
  await clickSubmenu('接口管理')
  // 列表页已在 E2E 39 加载过，刷新一次以拉取刚通过 API 创建的 A8 接口
  await page.locator('.tp-content .tp-panel-head').getByRole('button', { name: /^更多/ }).first().click()
  const a8ListMenu = page.locator('.tp-action-menu').last()
  await a8ListMenu.waitFor({ state: 'visible', timeout: 5000 })
  await a8ListMenu.getByRole('menuitem', { name: '刷新接口', exact: true }).click()
  await page.waitForTimeout(800)
  const a8Search = page.locator('.tp-content input[aria-label="搜索关键字"]').first()
  await a8Search.waitFor({ state: 'visible', timeout: 10000 })
  await a8Search.fill('E2E_A8_')
  await page.waitForTimeout(500)
  const a8SourceRow = page.locator('.tp-content tbody tr').filter({ hasText: a8SourceName }).first()
  await a8SourceRow.waitFor({ state: 'visible', timeout: 10000 })
  for (const name of ['详情', '生成用例', '运行']) {
    assert((await a8SourceRow.getByRole('button', { name, exact: true }).count()) === 1, `A8 row should expose ${name}`)
  }

  await a8SourceRow.getByRole('button', { name: '生成用例', exact: true }).click()
  const a8GenerateModal = page.getByRole('dialog', { name: '生成用例' }).last()
  await a8GenerateModal.waitFor({ state: 'visible', timeout: 5000 })
  assert((await a8GenerateModal.innerText()).includes(a8SourceName), 'A8 generate modal should name interface')
  assert((await a8GenerateModal.innerText()).includes('开始 AI 生成'), 'A8 generate modal should expose AI start')
  await a8GenerateModal.getByRole('button', { name: '暂不生成', exact: true }).click()
  await a8GenerateModal.waitFor({ state: 'hidden', timeout: 5000 })

  await a8SourceRow.getByRole('button', { name: '详情', exact: true }).click()
  const a8Drawer = page.locator('.tp-drawer').last()
  await a8Drawer.waitFor({ state: 'visible', timeout: 5000 })
  await a8Drawer.getByRole('tab', { name: '文档', exact: true }).waitFor({ state: 'visible', timeout: 10000 })
  for (const label of ['文档', '调试', '用例（0）', '参数依赖']) {
    assert(
      (await a8Drawer.getByRole('tab', { name: label, exact: true }).count()) === 1,
      `A8 detail should expose tab ${label}`,
    )
  }
  await a8Drawer.getByRole('button', { name: '刷新接口', exact: true }).click()
  await a8Drawer.getByText('已刷新接口详情与关联用例', { exact: true }).waitFor({ state: 'visible', timeout: 5000 })

  const a8ScenarioModal = page.getByRole('dialog', { name: '生成用例' }).last()
  for (let attempt = 0; attempt < 12; attempt += 1) {
    await a8Drawer.getByRole('button', { name: '按场景生成用例', exact: true }).click()
    try {
      await a8ScenarioModal.waitFor({ state: 'visible', timeout: 1000 })
      break
    } catch {
      // 接口详情刚刷新后关联节点流列表可能仍在加载，短暂等待后重试点击。
      await page.waitForTimeout(500)
    }
  }
  assert((await a8ScenarioModal.innerText()).includes(a8Scenario.id), 'A8 scenario generate should name scenario')
  await a8ScenarioModal.getByRole('button', { name: '暂不生成', exact: true }).click()
  await a8ScenarioModal.waitFor({ state: 'hidden', timeout: 5000 })

  await a8Drawer.getByRole('tab', { name: '文档', exact: true }).click()
  assert((await a8Drawer.innerText()).includes('基本信息'), 'A8 doc tab should show basic info')
  await a8Drawer.getByRole('tab', { name: '调试', exact: true }).click()
  assert((await a8Drawer.innerText()).includes('调试工作台'), 'A8 debug tab should show workbench')
  await a8Drawer.getByRole('tab', { name: '用例（0）', exact: true }).click()
  assert((await a8Drawer.innerText()).includes('刷新用例'), 'A8 cases tab should expose refresh cases')
  await a8Drawer.getByRole('tab', { name: '参数依赖', exact: true }).click()
  await a8Drawer.getByRole('button', { name: '新增映射', exact: true }).waitFor({ state: 'visible', timeout: 5000 })

  const a8PickSelect = async (label, optionText) => {
    await a8Drawer.getByLabel(label, { exact: true }).first().click()
    const menu = page.locator('.tp-select-menu').last()
    await menu.waitFor({ state: 'visible', timeout: 5000 })
    const input = menu.locator('input[aria-label="搜索选项"]')
    if (await input.count()) await input.fill(optionText)
    const option = menu.locator('[role="option"]').filter({ hasText: optionText }).first()
    await option.waitFor({ state: 'visible', timeout: 5000 })
    await option.click()
    await page.waitForTimeout(250)
  }
  const a8Graph = () => api('/tp/api/dependencies')

  await a8Drawer.getByRole('button', { name: '新增映射', exact: true }).click()
  await a8PickSelect('关联接口', a8Target.id)
  await a8Drawer.getByLabel('源响应字段', { exact: true }).fill('data.oauth_token')
  await a8Drawer.getByLabel('目标请求参数', { exact: true }).fill('access_token')
  await a8PickSelect('依赖参数位置', 'query')
  await a8Drawer.getByRole('button', { name: '保存映射', exact: true }).click()
  await a8Drawer
    .getByText('手工映射已保存（已确认），并已回写依赖图谱。', { exact: true })
    .waitFor({ state: 'visible', timeout: 8000 })
  const a8GraphAfterManual = await a8Graph()
  const a8Manual = a8GraphAfterManual.mappings.find(
    (item) =>
      item.sourceInterfaceId === a8Source.id &&
      item.targetInterfaceId === a8Target.id &&
      item.sourceField === 'data.oauth_token' &&
      item.targetParam === 'access_token',
  )
  assert(
    a8Manual?.status === 'manual' && a8Manual?.origin === 'manual',
    'A8 manual mapping should be confirmed in graph',
  )
  created.a8MappingIds.push(a8Manual.id)

  const a8ConfirmBtn = a8Drawer.getByRole('button', { name: `确认映射 ${a8DraftConfirm.id}`, exact: true })
  await a8ConfirmBtn.scrollIntoViewIfNeeded()
  await a8ConfirmBtn.click()
  await a8Drawer
    .getByText('依赖映射已确认，并已回写依赖图谱。', { exact: true })
    .waitFor({ state: 'visible', timeout: 8000 })
  const a8GraphAfterConfirm = await a8Graph()
  assert(
    a8GraphAfterConfirm.mappings.find((item) => item.id === a8DraftConfirm.id)?.status === 'manual',
    'A8 confirmed draft should become manual in graph',
  )
  created.a8MappingIds.push(a8DraftConfirm.id)

  const a8DiscardBtn = a8Drawer.getByRole('button', { name: `丢弃映射 ${a8DraftDiscard.id}`, exact: true })
  await a8DiscardBtn.scrollIntoViewIfNeeded()
  await a8DiscardBtn.click()
  const a8DiscardDialog = page.locator('[role="dialog"]').filter({ hasText: '丢弃草稿映射' }).last()
  await a8DiscardDialog.waitFor({ state: 'visible', timeout: 5000 })
  await a8DiscardDialog.getByRole('button', { name: '丢弃草稿', exact: true }).click()
  await a8Drawer
    .getByText('草稿映射已丢弃，并已回写依赖图谱。', { exact: true })
    .waitFor({ state: 'visible', timeout: 8000 })
  assert(
    !(await a8Graph()).mappings.some((item) => item.id === a8DraftDiscard.id),
    'A8 discarded draft should be removed from graph',
  )

  await a8Drawer.getByRole('button', { name: '新增映射', exact: true }).click()
  await a8PickSelect('关联接口', a8Target.id)
  await a8Drawer.getByLabel('源响应字段', { exact: true }).fill('data.alt_session')
  await a8Drawer.getByLabel('目标请求参数', { exact: true }).fill('alt_token')
  await a8PickSelect('依赖参数位置', 'query')
  await a8Drawer.getByRole('button', { name: '保存映射', exact: true }).click()
  await a8Drawer
    .getByText('手工映射已保存（已确认），并已回写依赖图谱。', { exact: true })
    .waitFor({ state: 'visible', timeout: 8000 })
  const a8SecondManual = (await a8Graph()).mappings.find(
    (item) =>
      item.sourceInterfaceId === a8Source.id &&
      item.targetInterfaceId === a8Target.id &&
      item.sourceField === 'data.alt_session' &&
      item.targetParam === 'alt_token',
  )
  assert(Boolean(a8SecondManual), 'A8 second manual mapping should exist in graph')
  const a8DeleteMappingBtn = a8Drawer.getByRole('button', {
    name: `删除映射 ${a8SecondManual.id}`,
    exact: true,
  })
  await a8DeleteMappingBtn.scrollIntoViewIfNeeded()
  await a8DeleteMappingBtn.click()
  const a8DeleteMappingDialog = page.locator('[role="dialog"]').filter({ hasText: '删除手工映射' }).last()
  await a8DeleteMappingDialog.waitFor({ state: 'visible', timeout: 5000 })
  await a8DeleteMappingDialog.getByRole('button', { name: '确认删除', exact: true }).click()
  await a8Drawer
    .getByText('手工映射已删除，并已回写依赖图谱。', { exact: true })
    .waitFor({ state: 'visible', timeout: 8000 })
  assert(
    !(await a8Graph()).mappings.some((item) => item.id === a8SecondManual.id),
    'A8 deleted manual mapping should be removed from graph',
  )
  await a8Drawer.locator('button[aria-label="关闭"]').first().click()
  await a8Drawer.waitFor({ state: 'hidden', timeout: 5000 })

  await clickSubmenu('依赖图谱')
  await page.locator('.tp-deps-toolbar').waitFor({ state: 'visible', timeout: 15000 })
  await page.getByText('data.oauth_token', { exact: false }).first().waitFor({ state: 'visible', timeout: 10000 })
  await page.getByText('data.auth_session', { exact: false }).first().waitFor({ state: 'visible', timeout: 10000 })
  await clickSubmenu('接口管理')
  const a8SearchAgain = page.locator('.tp-content input[aria-label="搜索关键字"]').first()
  await a8SearchAgain.waitFor({ state: 'visible', timeout: 10000 })
  await a8SearchAgain.fill('E2E_A8_')
  await page.waitForTimeout(500)

  const a8TempRow = page.locator('.tp-content tbody tr').filter({ hasText: a8TempName }).first()
  await a8TempRow.waitFor({ state: 'visible', timeout: 10000 })
  await a8TempRow.getByRole('button', { name: '详情', exact: true }).click()
  const a8TempDrawer = page.locator('.tp-drawer').last()
  await a8TempDrawer.waitFor({ state: 'visible', timeout: 5000 })
  await a8TempDrawer.getByRole('button', { name: '编辑接口', exact: true }).click()
  const a8Editor = page.locator('.tp-drawer[aria-label="编辑接口"]').last()
  await a8Editor.waitFor({ state: 'visible', timeout: 5000 })
  const a8EditedName = `${a8TempName}-已编辑`
  await a8Editor.getByLabel('接口名称', { exact: true }).fill(a8EditedName)
  await a8Editor.getByRole('button', { name: '保存修改', exact: true }).click()
  await a8Editor.waitFor({ state: 'detached', timeout: 10000 })
  const a8EditedItem = (await api(`/tp/api/interfaces/${a8Temp.id}`)).item
  assert(a8EditedItem?.name === a8EditedName, 'A8 interface edit should persist via UI')
  await a8TempDrawer.locator('button[aria-label="关闭"]').first().click()
  await a8TempDrawer.waitFor({ state: 'hidden', timeout: 5000 })
  await a8SearchAgain.fill('E2E_A8_')
  await page.waitForTimeout(500)
  const a8EditedRow = page.locator('.tp-content tbody tr').filter({ hasText: a8EditedName }).first()
  await a8EditedRow.waitFor({ state: 'visible', timeout: 10000 })
  await a8EditedRow.getByRole('button', { name: '详情', exact: true }).click()
  const a8DeleteDrawer = page.locator('.tp-drawer').last()
  await a8DeleteDrawer.waitFor({ state: 'visible', timeout: 5000 })
  await a8DeleteDrawer.getByRole('button', { name: /更多/ }).click()
  const a8MoreMenu = page.locator('.tp-action-menu').last()
  await a8MoreMenu.waitFor({ state: 'visible', timeout: 5000 })
  assert(
    (await a8MoreMenu.getByRole('menuitem', { name: '复制接口路径', exact: true }).count()) === 1 &&
      (await a8MoreMenu.getByRole('menuitem', { name: '删除接口', exact: true }).count()) === 1,
    'A8 more menu should expose copy path and delete',
  )
  await a8MoreMenu.getByRole('menuitem', { name: '删除接口', exact: true }).click()
  const a8DeleteDialog = page.locator('[role="dialog"]').filter({ hasText: '删除后其请求定义与错误码一并移除' }).last()
  await a8DeleteDialog.waitFor({ state: 'visible', timeout: 5000 })
  await a8DeleteDialog.getByRole('button', { name: '删除接口', exact: true }).click()
  await page.waitForTimeout(600)
  const a8ListAfterDelete = (await api('/tp/api/interfaces?limit=1000')).items
  assert(!a8ListAfterDelete.some((item) => item.id === a8Temp.id), 'A8 deleted interface should be removed')
  console.log('✓ E2E 40: 接口详情四 tabs、参数依赖维护与编辑/删除/生成操作通过')

  // E2E 41: 生成用例弹窗多接口选择、并行子代理会话与预执行范围（A9）
  await a8SourceRow.getByRole('button', { name: '生成用例', exact: true }).click()
  const a9Modal = page.getByRole('dialog', { name: '生成用例' }).last()
  await a9Modal.waitFor({ state: 'visible', timeout: 5000 })
  const a9Text = await a9Modal.innerText()
  for (const label of ['生成对象', '预执行范围', '缺依据项', '未执行项', '开始 AI 生成']) {
    assert(a9Text.includes(label), `A9 generate modal should expose ${label}`)
  }
  const a9Pick = async (label, optionText) => {
    await a9Modal.getByLabel(label, { exact: true }).first().click()
    const menu = page.locator('.tp-select-menu').last()
    await menu.waitFor({ state: 'visible', timeout: 5000 })
    const input = menu.locator('input[aria-label="搜索选项"]')
    if (await input.count()) await input.fill(optionText)
    const option = menu.locator('[role="option"]').filter({ hasText: optionText }).first()
    await option.waitFor({ state: 'visible', timeout: 5000 })
    await option.click()
    await page.waitForTimeout(250)
  }
  await a9Pick('生成对象', '选定接口')
  await a9Modal.getByText('并行子代理会话', { exact: false }).first().waitFor({ state: 'visible', timeout: 5000 })
  const a9Search = a9Modal.getByRole('searchbox', { name: '搜索接口', exact: true })
  await a9Search.waitFor({ state: 'visible', timeout: 5000 })
  await a9Search.fill('E2E_A8_')
  const a9Check = a9Modal.getByRole('checkbox', { name: new RegExp(a8SourceName) }).first()
  await a9Check.waitFor({ state: 'visible', timeout: 5000 })
  assert(await a9Check.isChecked(), 'A9 selected scope should keep current interface checked')
  assert(
    (await a9Modal.locator('.tp-check-list').innerText()).includes(a8SourceName),
    'A9 checkbox list should filter interfaces',
  )
  await a9Search.fill('')
  await page.waitForTimeout(300)
  await a9Modal.getByRole('button', { name: '全选当前结果', exact: true }).click()
  await page.waitForTimeout(300)
  await a9Pick('并行子代理会话', '3 个会话')
  await a9Pick('预执行范围', '仅生成草稿（不执行）')
  assert((await a9Modal.innerText()).includes('仅生成草稿'), 'A9 pre-execution draft hint should render')
  await a9Modal.getByRole('button', { name: '暂不生成', exact: true }).click()
  await a9Modal.waitFor({ state: 'hidden', timeout: 5000 })
  console.log('✓ E2E 41: 生成用例弹窗多接口选择、并行子代理会话与预执行范围通过')

  // E2E 42: 节点流 JSON 双向应用/并行标记与测试夹具后置清理 UI（A11）
  const a11Stamp = Date.now()
  const a11Iface = (
    await api('/tp/api/interfaces', {
      method: 'POST',
      body: JSON.stringify({
        name: `E2E_A11_接口-${a11Stamp}`,
        method: 'GET',
        path: `/e2e/step?delay=30&stamp=${a11Stamp}`,
        module: 'E2E_A11',
        summary: 'A11 UI validation',
        status: 'confirmed',
      }),
    })
  ).item
  created.a11InterfaceId = a11Iface.id
  const a11FixtureName = `E2E_A11_夹具-${a11Stamp}`
  const a11Fixture = (
    await api('/tp/api/fixtures', {
      method: 'POST',
      body: JSON.stringify({
        name: a11FixtureName,
        description: 'A11 UI 后置清理验证',
        steps: [],
        afterSteps: [{ kind: 'request', interfaceId: a11Iface.id, name: '清理 A11 数据' }],
      }),
    })
  ).item
  created.a11FixtureId = a11Fixture.id
  const a11ScenarioName = `E2E_A11_节点流-${a11Stamp}`
  const a11Scenario = (
    await api('/tp/api/scenarios', {
      method: 'POST',
      body: JSON.stringify({
        name: a11ScenarioName,
        description: 'A11 UI 初始说明',
        fixtureId: a11Fixture.id,
        steps: [
          { kind: 'request', interfaceId: a11Iface.id, name: 'A11 并发步骤一', parallel_with_next: true },
          { kind: 'request', interfaceId: a11Iface.id, name: 'A11 并发步骤二' },
        ],
      }),
    })
  ).item
  created.a11ScenarioId = a11Scenario.id

  await clickTopModule('接口自动化')
  await clickSubmenu('测试用例')
  const a11Row = page
    .locator('.tp-content tbody tr')
    .filter({ hasText: a11ScenarioName })
    .filter({ has: page.getByRole('button', { name: '打开编排', exact: true }) })
    .first()
  await a11Row.waitFor({ state: 'visible', timeout: 10000 })
  await a11Row.getByRole('button', { name: '打开编排', exact: true }).click()
  const a11Drawer = page.locator('.tp-drawer[role="dialog"]:visible').filter({ hasText: a11ScenarioName }).first()
  await a11Drawer.waitFor({ state: 'visible', timeout: 10000 })
  assert((await a11Drawer.getByRole('tab', { name: 'JSON', exact: true }).count()) === 1, 'A11 should expose JSON tab')
  assert(
    (await a11Drawer.getByRole('button', { name: 'AI 构建', exact: true }).count()) === 1,
    'A11 should expose AI build button',
  )
  assert(
    (await a11Drawer.getByLabel('第 1 步与下一步并行', { exact: true }).isChecked()) === true,
    'A11 seeded parallel flag should render checked',
  )
  await a11Drawer.getByRole('tab', { name: 'JSON', exact: true }).click()
  const a11JsonArea = a11Drawer.getByLabel('节点流 JSON', { exact: true })
  await a11JsonArea.waitFor({ state: 'visible', timeout: 5000 })
  assert(
    (await a11Drawer.getByRole('button', { name: '复制 JSON', exact: true }).count()) >= 1,
    'A11 JSON tab should expose copy JSON',
  )
  const a11JsonBefore = JSON.parse(await a11JsonArea.inputValue())
  assert(a11JsonBefore.steps[0].parallel_with_next === true, 'A11 JSON should carry parallel_with_next')
  await a11JsonArea.fill('{bad json')
  await a11Drawer.getByRole('button', { name: '应用 JSON 到表单', exact: true }).click()
  await a11Drawer.getByText('JSON 应用失败', { exact: false }).first().waitFor({ state: 'visible', timeout: 5000 })
  const a11JsonNext = {
    ...a11JsonBefore,
    name: `${a11ScenarioName}-JSON`,
    description: 'A11 UI JSON 已应用',
    steps: [...a11JsonBefore.steps, { kind: 'wait', waitMs: 25, name: 'A11 JSON 追加等待' }],
  }
  await a11JsonArea.fill(JSON.stringify(a11JsonNext, null, 2))
  await a11Drawer.getByRole('button', { name: '应用 JSON 到表单', exact: true }).click()
  await a11Drawer.getByLabel('第 1 步与下一步并行', { exact: true }).waitFor({ state: 'visible', timeout: 5000 })
  assert(
    (await a11Drawer.getByLabel('第 1 步与下一步并行', { exact: true }).isChecked()) === true,
    'A11 JSON apply should retain parallel flag',
  )
  assert(
    (await a11Drawer.getByLabel('第 3 步与下一步并行', { exact: true }).isDisabled()) === true,
    'A11 last step parallel checkbox should be disabled',
  )
  await a11Drawer.getByLabel('第 1 步与下一步并行', { exact: true }).uncheck()
  await a11Drawer.getByLabel('第 1 步与下一步并行', { exact: true }).check()
  await a11Drawer.getByRole('button', { name: '保存', exact: true }).click()
  await a11Drawer.getByText('已保存', { exact: true }).waitFor({ state: 'visible', timeout: 8000 })
  const a11Saved = (await api(`/tp/api/scenarios/${a11Scenario.id}`)).item
  assert(a11Saved.name === `${a11ScenarioName}-JSON`, 'A11 JSON name should persist via UI save')
  assert(a11Saved.description === 'A11 UI JSON 已应用', 'A11 JSON description should persist via UI save')
  assert(a11Saved.steps.length === 3 && a11Saved.steps[2].kind === 'wait', 'A11 JSON appended wait step should persist')
  assert(
    a11Saved.steps[0].parallel_with_next === true && !a11Saved.steps[1].parallel_with_next,
    'A11 parallel flag should persist after save',
  )
  await a11Drawer.getByRole('button', { name: '取消', exact: true }).click()
  await a11Drawer.waitFor({ state: 'hidden', timeout: 5000 })

  await clickSubmenu('测试夹具')
  const a11FixtureCard = page.getByRole('button', { name: `查看测试夹具 ${a11FixtureName}`, exact: true })
  await a11FixtureCard.waitFor({ state: 'visible', timeout: 10000 })
  await a11FixtureCard.click()
  const a11FixtureDetail = page.locator('.tp-fixture-detail').filter({ hasText: a11FixtureName }).first()
  await a11FixtureDetail.waitFor({ state: 'visible', timeout: 5000 })
  await a11FixtureDetail.getByRole('button', { name: '编辑', exact: true }).click()
  const a11FixtureDrawer = page.locator('.tp-drawer[role="dialog"]:visible').filter({ hasText: '编辑测试夹具' }).first()
  await a11FixtureDrawer.waitFor({ state: 'visible', timeout: 5000 })
  const a11FixtureText = await a11FixtureDrawer.innerText()
  assert(a11FixtureText.includes('后置清理步骤（1/15）'), 'A11 fixture drawer should load afterSteps count')
  assert(a11FixtureText.includes('A1'), 'A11 fixture drawer should show existing afterSteps row')
  const a11FixtureInputValues = await a11FixtureDrawer
    .locator('input')
    .evaluateAll((inputs) => inputs.map((input) => input.value))
  assert(a11FixtureInputValues.includes('清理 A11 数据'), 'A11 fixture drawer should load existing afterSteps name')
  await a11FixtureDrawer.getByRole('button', { name: '添加后置清理步骤', exact: true }).click()
  await a11FixtureDrawer.getByLabel('夹具后置第 2 步类型', { exact: true }).click()
  const a11FixtureSelectMenu = page.locator('.tp-select-menu').last()
  await a11FixtureSelectMenu.waitFor({ state: 'visible', timeout: 5000 })
  await a11FixtureSelectMenu.getByRole('option', { name: '等待', exact: true }).click()
  await page.waitForTimeout(200)
  await a11FixtureDrawer.getByLabel('夹具后置第 2 步等待毫秒', { exact: true }).fill('25')
  await a11FixtureDrawer.getByRole('button', { name: '保存', exact: true }).click()
  await a11FixtureDrawer.waitFor({ state: 'hidden', timeout: 8000 })
  const a11Fixtures = (await api('/tp/api/fixtures')).items
  const a11FixtureSaved = a11Fixtures.find((item) => item.id === a11Fixture.id)
  assert(a11FixtureSaved?.afterSteps?.length === 2, 'A11 fixture UI should persist added afterSteps')
  assert(
    a11FixtureSaved.afterSteps[1].kind === 'wait' && a11FixtureSaved.afterSteps[1].waitMs === 25,
    'A11 added afterSteps wait should persist',
  )
  console.log('✓ E2E 42: 节点流 JSON 校验/应用/并行标记与测试夹具后置清理 UI 通过')

  // E2E 43: 套件后台执行进度弹窗、隐藏后查看与运行记录自动刷新（A12）
  const a12Stamp = Date.now()
  const a12Iface = (
    await api('/tp/api/interfaces', {
      method: 'POST',
      body: JSON.stringify({
        name: `E2E_A12_接口-${a12Stamp}`,
        method: 'GET',
        path: `/e2e/step?delay=1200&stamp=${a12Stamp}`,
        module: 'E2E_A12',
        summary: 'A12 suite progress UI validation',
        status: 'confirmed',
      }),
    })
  ).item
  created.a12InterfaceId = a12Iface.id
  const a12ScenarioIds = []
  for (const suffix of ['一', '二']) {
    const scenario = (
      await api('/tp/api/scenarios', {
        method: 'POST',
        body: JSON.stringify({
          name: `E2E_A12_节点流${suffix}-${a12Stamp}`,
          steps: [{ kind: 'request', interfaceId: a12Iface.id, name: `A12 步骤${suffix}` }],
        }),
      })
    ).item
    const confirmed = await api(`/tp/api/scenarios/${scenario.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ status: 'confirmed' }),
    })
    assert(confirmed.item?.status === 'confirmed', 'A12 scenarios should be confirmed for suite execution')
    created.a12ScenarioIds.push(scenario.id)
    a12ScenarioIds.push(scenario.id)
  }
  for (const [suffix, scenarioId] of [
    ['一', a12ScenarioIds[0]],
    ['二', a12ScenarioIds[1]],
  ]) {
    const a12Case = (
      await api('/tp/api/cases', {
        method: 'POST',
        body: JSON.stringify({
          kind: 'api',
          title: `E2E_A12_用例${suffix}-${a12Stamp}`,
          priority: 'P1',
          steps: ['A12 用例批量执行进度与结果明细'],
          interfaceId: a12Iface.id,
          scenarioId,
        }),
      })
    ).item
    const a12CaseConfirmed = await api(`/tp/api/cases/${a12Case.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ status: 'confirmed' }),
    })
    assert(a12CaseConfirmed.item?.status === 'confirmed', 'A12 cases should be confirmed for batch execution')
    created.a12CaseIds.push(a12Case.id)
  }
  const a12SuiteName = `E2E_A12_套件-${a12Stamp}`
  const a12Suite = (
    await api('/tp/api/suites', {
      method: 'POST',
      body: JSON.stringify({ name: a12SuiteName, kind: 'scenario', scenarioIds: a12ScenarioIds }),
    })
  ).item
  created.a12SuiteId = a12Suite.id

  await clickTopModule('接口自动化')
  await clickSubmenu('测试套件')
  const a12Row = page.locator('.tp-content tbody tr').filter({ hasText: a12SuiteName }).first()
  await a12Row.waitFor({ state: 'visible', timeout: 10000 })
  const a12EnvTrigger = page.locator('.tp-content .tp-select-trigger[aria-label="执行环境"]').first()
  await a12EnvTrigger.click()
  const a12EnvMenu = page.locator('.tp-select-menu').last()
  await a12EnvMenu.waitFor({ state: 'visible', timeout: 5000 })
  await a12EnvMenu.getByRole('option', { name: new RegExp(created.envId) }).click()
  await a12EnvMenu.waitFor({ state: 'hidden', timeout: 5000 })
  await a12Row.getByRole('button', { name: '执行', exact: true }).click()
  const a12Modal = page.locator('.tp-modal[role="dialog"]:visible').filter({ hasText: '套件执行进度' }).first()
  await a12Modal.waitFor({ state: 'visible', timeout: 5000 })
  const a12ModalText = await a12Modal.innerText()
  assert(a12ModalText.includes('总计 2'), 'A12 progress modal should show total of two scenarios')
  assert(a12ModalText.includes('当前执行项：'), 'A12 progress modal should show current scenario title')
  assert(a12ModalText.includes('待执行 2'), 'A12 progress modal should show pending count')
  const a12BatchMatch = a12ModalText.match(/批次 (BRUN-[A-Za-z0-9-]+)/)
  assert(a12BatchMatch, `A12 progress modal should expose batch id: ${a12ModalText}`)
  created.a12BatchId = a12BatchMatch[1]
  await a12Modal.getByRole('button', { name: '后台运行', exact: true }).click()
  await a12Modal.waitFor({ state: 'hidden', timeout: 5000 })
  assert(
    (await page.locator('.tp-content').innerText()).includes(`批次 ${created.a12BatchId} · 后台执行中`),
    'A12 hidden progress should keep background batch banner',
  )
  await clickSubmenu('测试报告')
  await page.locator('.tp-surface-box').filter({ hasText: created.a12BatchId }).first().waitFor({
    state: 'visible',
    timeout: 10000,
  })
  const a12FinishedCard = page
    .locator('.tp-surface-box')
    .filter({ hasText: created.a12BatchId })
    .filter({ hasText: '通过 2/2' })
    .first()
  await a12FinishedCard.waitFor({ state: 'visible', timeout: 15000 })
  const a12CardText = await a12FinishedCard.innerText()
  assert(
    a12CardText.includes('失败 0') && a12CardText.includes('待执行 0'),
    'A12 run batch summary should show terminal counts',
  )
  const a12Detail = await api(`/tp/api/batch-runs/${created.a12BatchId}`)
  assert(a12Detail.batch?.status === 'passed', 'A12 background suite should finish as passed')
  assert(a12Detail.batch?.childRunIds?.length === 2, 'A12 background suite should persist two child runs')

  // 接口页批量执行：总数/通过/失败/执行中/待执行实时计数与步骤级结果弹窗
  await clickSubmenu('接口管理')
  const a12IfaceSearch = page.getByPlaceholder('搜索接口名称或路径…').first()
  await a12IfaceSearch.waitFor({ state: 'visible', timeout: 10000 })
  await a12IfaceSearch.fill(a12Iface.name)
  await page.waitForTimeout(900)
  const a12IfaceRow = page.locator('.tp-content tbody tr').filter({ hasText: a12Iface.name }).first()
  await a12IfaceRow.waitFor({ state: 'visible', timeout: 10000 })
  await a12IfaceRow.getByRole('button', { name: '运行全部用例', exact: true }).click()
  const a12CaseProgressModal = page
    .locator('.tp-modal[role="dialog"]:visible')
    .filter({ hasText: `用例执行进度 · ${a12Iface.name}` })
    .first()
  await a12CaseProgressModal.waitFor({ state: 'visible', timeout: 5000 })
  const a12CaseProgressText = await a12CaseProgressModal.innerText()
  for (const expected of ['已完成 0 / 2 条用例', '通过 0', '失败 0', '执行中 1', '待执行 1']) {
    assert(
      a12CaseProgressText.includes(expected),
      `A12 case batch progress should include ${expected}: ${a12CaseProgressText}`,
    )
  }
  await a12CaseProgressModal.getByText('通过 1', { exact: true }).waitFor({ state: 'visible', timeout: 6000 })
  const a12CaseProgressSecond = await a12CaseProgressModal.innerText()
  assert(
    a12CaseProgressSecond.includes('执行中 1') && a12CaseProgressSecond.includes('待执行 0'),
    `A12 case batch progress should update to second case: ${a12CaseProgressSecond}`,
  )
  const a12CaseResultModal = page
    .locator('.tp-modal[role="dialog"]:visible')
    .filter({ hasText: `运行结果 · ${a12Iface.name}` })
    .first()
  await a12CaseResultModal.waitFor({ state: 'visible', timeout: 15000 })
  const a12CaseResultText = await a12CaseResultModal.innerText()
  assert(
    a12CaseResultText.includes('通过 2') && a12CaseResultText.includes('已返回 2 条用例结果'),
    `A12 case result modal should show both passed cases: ${a12CaseResultText}`,
  )
  await a12CaseResultModal.locator('.tp-modal-foot').getByRole('button', { name: '关闭', exact: true }).click()
  await a12CaseResultModal.waitFor({ state: 'hidden', timeout: 5000 })
  console.log('✓ E2E 43: 套件后台执行、运行记录自动刷新及接口批量进度/结果明细通过')

  // E2E 44: 公共测试夹具目录、引用关系、复制引用/副本与 AI 草稿入口（A13）
  const a13Stamp = Date.now()
  const a13BaseName = `E2E_A13_基础夹具-${a13Stamp}`
  const a13ParentName = `E2E_A13_父夹具-${a13Stamp}`
  const a13DraftName = `E2E_A13_草稿夹具-${a13Stamp}`
  const a13ScenarioName = `E2E_A13_引用节点流-${a13Stamp}`
  const a13BaseResp = await api('/tp/api/fixtures', {
    method: 'POST',
    body: JSON.stringify({
      name: a13BaseName,
      description: 'A13 基础夹具',
      outputs: ['token', 'order_id'],
      steps: [{ kind: 'request', interfaceId: a11Iface.id, name: 'A13 基础准备' }],
      afterSteps: [{ kind: 'request', interfaceId: a11Iface.id, name: 'A13 基础清理' }],
    }),
  })
  assert(a13BaseResp?.item?.id, `A13 base fixture seed failed: ${JSON.stringify(a13BaseResp)}`)
  const a13Base = a13BaseResp.item
  created.a13BaseId = a13Base.id
  const a13ParentResp = await api('/tp/api/fixtures', {
    method: 'POST',
    body: JSON.stringify({
      name: a13ParentName,
      description: 'A13 引用基础夹具',
      steps: [{ kind: 'fixture_ref', fixtureId: a13Base.id, name: '引用基础夹具' }],
    }),
  })
  assert(a13ParentResp?.item?.id, `A13 parent fixture seed failed: ${JSON.stringify(a13ParentResp)}`)
  const a13Parent = a13ParentResp.item
  created.a13ParentId = a13Parent.id
  const a13DraftResp = await api('/tp/api/fixtures', {
    method: 'POST',
    body: JSON.stringify({
      name: a13DraftName,
      description: 'A13 待人工确认草稿',
      status: 'draft',
      steps: [{ kind: 'wait', waitMs: 5, name: 'A13 草稿步骤' }],
    }),
  })
  assert(a13DraftResp?.item?.id, `A13 draft fixture seed failed: ${JSON.stringify(a13DraftResp)}`)
  const a13Draft = a13DraftResp.item
  created.a13DraftId = a13Draft.id
  const a13ScenarioResp = await api('/tp/api/scenarios', {
    method: 'POST',
    body: JSON.stringify({ name: a13ScenarioName, description: 'A13 引用验证', fixtureId: a13Base.id, steps: [] }),
  })
  assert(a13ScenarioResp?.item?.id, `A13 scenario seed failed: ${JSON.stringify(a13ScenarioResp)}`)
  created.a13ScenarioId = a13ScenarioResp.item.id

  await clickTopModule('接口自动化')
  await clickSubmenu('测试夹具')
  await page.locator('.tp-content').getByRole('button', { name: '筛选', exact: true }).first().click()
  const a13Search = page.getByLabel('搜索测试夹具', { exact: true })
  await a13Search.waitFor({ state: 'visible', timeout: 10000 })
  await a13Search.fill('order_id')
  const a13BaseCard = page.getByRole('button', { name: `查看测试夹具 ${a13BaseName}`, exact: true })
  await a13BaseCard.waitFor({ state: 'visible', timeout: 5000 })
  await a13BaseCard.click()
  const a13Detail = page.locator('.tp-fixture-detail').filter({ hasText: a13BaseName }).first()
  await a13Detail.waitFor({ state: 'visible', timeout: 5000 })
  const a13DetailText = await a13Detail.innerText()
  for (const expected of ['已确认', 'token', 'order_id', '准备步骤（1）', '清理步骤（1）']) {
    assert(a13DetailText.includes(expected), `A13 fixture detail should include ${expected}: ${a13DetailText}`)
  }
  await a13Detail.getByRole('tab', { name: /引用关系/ }).click()
  const a13RefsText = await a13Detail.innerText()
  assert(a13RefsText.includes(a13ParentName), `A13 fixture refs should show parent fixture: ${a13RefsText}`)
  assert(a13RefsText.includes(a13ScenarioName), `A13 fixture refs should show scenario: ${a13RefsText}`)
  await a13Detail.getByRole('tab', { name: '原始 JSON', exact: true }).click()
  const a13Json = await a13Detail.locator('.tp-fixture-json').innerText()
  assert(a13Json.includes(a13Base.id) && a13Json.includes('"outputs"'), 'A13 raw JSON should show fixture data')
  await a13Detail.getByRole('button', { name: '复制引用', exact: true }).click()
  await page.getByText(`已复制夹具引用 ${a13Base.id}`, { exact: true }).waitFor({ state: 'visible', timeout: 5000 })
  assert(
    (await page.evaluate(() => navigator.clipboard.readText())) === a13Base.id,
    'A13 copy ref should put fixture id on clipboard',
  )
  await a13Detail.getByRole('button', { name: '复制为新夹具', exact: true }).click()
  const a13CopyDrawer = page.locator('.tp-drawer[role="dialog"]:visible').filter({ hasText: '新建测试夹具' }).first()
  await a13CopyDrawer.waitFor({ state: 'visible', timeout: 5000 })
  assert(
    (await a13CopyDrawer.locator('.tp-field').filter({ hasText: '名称' }).first().locator('input').inputValue()) ===
      `${a13BaseName}（副本）`,
    'A13 copy-as-new should prefill fixture name',
  )
  await a13CopyDrawer.getByRole('button', { name: '取消', exact: true }).click()
  await a13CopyDrawer.waitFor({ state: 'hidden', timeout: 5000 })

  await a13Search.fill(a13ParentName)
  const a13ParentCard = page.getByRole('button', { name: `查看测试夹具 ${a13ParentName}`, exact: true })
  await a13ParentCard.waitFor({ state: 'visible', timeout: 5000 })
  await a13ParentCard.click()
  const a13ParentDetail = page.locator('.tp-fixture-detail').filter({ hasText: a13ParentName }).first()
  await a13ParentDetail.waitFor({ state: 'visible', timeout: 5000 })
  await a13ParentDetail.getByRole('button', { name: '编辑', exact: true }).click()
  const a13ParentDrawer = page.locator('.tp-drawer[role="dialog"]:visible').filter({ hasText: '编辑测试夹具' }).first()
  await a13ParentDrawer.waitFor({ state: 'visible', timeout: 5000 })
  const a13RefSelect = a13ParentDrawer.getByLabel('夹具第 1 步类型', { exact: true })
  await a13RefSelect.waitFor({ state: 'visible', timeout: 5000 })
  assert((await a13RefSelect.innerText()).includes('引用夹具'), 'A13 parent editing should show fixture_ref step kind')
  assert(
    (await a13ParentDrawer.innerText()).includes('引用夹具'),
    'A13 parent drawer should render fixture_ref selector',
  )
  await a13ParentDrawer.getByRole('button', { name: '取消', exact: true }).click()
  await a13ParentDrawer.waitFor({ state: 'hidden', timeout: 5000 })

  await a13Search.fill(a13DraftName)
  const a13DraftCard = page.getByRole('button', { name: `查看测试夹具 ${a13DraftName}`, exact: true })
  await a13DraftCard.waitFor({ state: 'visible', timeout: 5000 })
  await a13DraftCard.click()
  const a13DraftDetail = page.locator('.tp-fixture-detail').filter({ hasText: a13DraftName }).first()
  await a13DraftDetail.waitFor({ state: 'visible', timeout: 5000 })
  await a13DraftDetail.getByRole('button', { name: '确认夹具', exact: true }).click()
  await page.getByText(`已确认测试夹具 ${a13Draft.id}`, { exact: true }).waitFor({ state: 'visible', timeout: 5000 })
  const a13DraftConfirmed = (await api('/tp/api/fixtures')).items.find((item) => item.id === a13Draft.id)
  assert(a13DraftConfirmed?.status === 'confirmed', 'A13 draft should be confirmed by human UI')
  await a13DraftDetail
    .getByRole('button', { name: '确认夹具', exact: true })
    .waitFor({ state: 'hidden', timeout: 5000 })

  await page.getByRole('button', { name: '从接口生成', exact: true }).click()
  const a13AiModal = page
    .locator('.tp-modal[role="dialog"]:visible')
    .filter({ hasText: '从接口生成测试夹具草稿' })
    .first()
  await a13AiModal.waitFor({ state: 'visible', timeout: 5000 })
  for (const label of [
    'AI 生成夹具名称',
    'AI 生成执行环境',
    'AI 生成期望产出变量',
    'AI 生成用途约束',
    'AI 生成参数澄清',
  ]) {
    assert((await a13AiModal.getByLabel(label, { exact: true }).count()) === 1, `A13 AI modal should expose ${label}`)
  }
  assert(
    (await a13AiModal.locator(`input[type="checkbox"][aria-label="选择接口 ${a11Iface.id}"]`).count()) === 1,
    'A13 AI modal should allow selecting interfaces',
  )
  await a13AiModal.getByRole('button', { name: '取消', exact: true }).click()
  await a13AiModal.waitFor({ state: 'hidden', timeout: 5000 })
  console.log('✓ E2E 44: 公共测试夹具目录/引用关系/复制/AI草稿与人工确认通过')

  // E2E 45: 业务流程独立页面、筛选、后台批量执行进度、结果刷新与复制流程（A14）
  const a14Stamp = Date.now()
  const a14Module = `E2E_A14_模块-${a14Stamp}`
  const a14Iface = (
    await api('/tp/api/interfaces', {
      method: 'POST',
      body: JSON.stringify({
        name: `E2E_A14_接口-${a14Stamp}`,
        method: 'GET',
        path: `/e2e/step?delay=900&stamp=${a14Stamp}`,
        module: a14Module,
        summary: 'A14 UI validation',
        status: 'confirmed',
      }),
    })
  ).item
  created.a14InterfaceId = a14Iface.id
  const a14MainName = `E2E_A14_流程-${a14Stamp}-一`
  const a14SecondName = `E2E_A14_流程-${a14Stamp}-二`
  const a14DraftName = `E2E_A14_流程-${a14Stamp}-草稿`
  for (const [name, confirmed] of [
    [a14MainName, true],
    [a14SecondName, true],
    [a14DraftName, false],
  ]) {
    const flow = (
      await api('/tp/api/scenarios', {
        method: 'POST',
        body: JSON.stringify({
          name,
          description: 'A14 业务流程 E2E',
          module: a14Module,
          steps: [{ kind: 'request', interfaceId: a14Iface.id, name: `${name}步骤` }],
        }),
      })
    ).item
    created.a14ScenarioIds.push(flow.id)
    if (confirmed) {
      const patched = await api(`/tp/api/scenarios/${flow.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ status: 'confirmed' }),
      })
      assert(patched.item?.status === 'confirmed', 'A14 flow should be confirmed via API')
    }
  }

  await clickTopModule('接口自动化')
  await clickSubmenu('业务流程')
  await page
    .getByRole('heading', { name: '业务流程', exact: true })
    .first()
    .waitFor({ state: 'visible', timeout: 10000 })
  for (const buttonName of ['AI 盘点业务流程', 'AI 生成测试场景', '新建流程']) {
    assert(
      (await page.getByRole('button', { name: buttonName, exact: true }).count()) >= 1,
      `A14 flow page should expose ${buttonName}`,
    )
  }
  await page.getByLabel('筛选业务流程模块', { exact: true }).click()
  const a14ModuleMenu = page.locator('.tp-select-menu').last()
  await a14ModuleMenu.waitFor({ state: 'visible', timeout: 5000 })
  await a14ModuleMenu.getByRole('option', { name: a14Module, exact: true }).click()
  const a14Search = page.getByLabel('搜索业务流程', { exact: true })
  await a14Search.fill(`E2E_A14_流程-${a14Stamp}`)
  const a14MainRow = page.locator('.tp-content tbody tr').filter({ hasText: a14MainName }).first()
  await a14MainRow.waitFor({ state: 'visible', timeout: 10000 })
  assert(
    (await page.locator('.tp-content tbody tr').filter({ hasText: a14DraftName }).count()) === 1,
    'A14 draft flow should render in list',
  )
  assert(
    (await page.getByRole('button', { name: '批量运行（2）', exact: true }).count()) === 1,
    'A14 bulk run should include only confirmed flows',
  )
  assert(
    (await page.getByRole('button', { name: '批量运行（2）', exact: true }).isDisabled()) === false,
    'A14 bulk run should be enabled with default environment',
  )
  await page.getByRole('button', { name: '批量运行（2）', exact: true }).click()
  await page
    .getByRole('button', { name: /查看批量进度/ })
    .first()
    .click()
  const a14Progress = page
    .locator('.tp-modal[role="dialog"]:visible')
    .filter({ hasText: '业务流程批量执行进度' })
    .first()
  await a14Progress.waitFor({ state: 'visible', timeout: 5000 })
  const a14ProgressText = await a14Progress.innerText()
  assert(a14ProgressText.includes('共 2'), 'A14 progress modal should show total count')
  assert(a14ProgressText.includes('每 1.5 秒刷新'), 'A14 progress modal should describe polling')
  await a14Progress
    .locator('button.tp-btn')
    .filter({ hasText: /^关闭$/ })
    .last()
    .click()
  await a14Progress.waitFor({ state: 'hidden', timeout: 5000 })
  await page
    .getByText('批量执行已结束：通过 2 条，失败 0 条。', { exact: true })
    .waitFor({ state: 'visible', timeout: 15000 })
  const a14Batches = (await api('/tp/api/batch-runs')).items
  const a14Batch = a14Batches.find(
    (item) =>
      item.scope === 'scenario' &&
      item.background === true &&
      item.counts?.total === 2 &&
      item.childRunIds?.length === 2,
  )
  assert(a14Batch, 'A14 background flow batch should persist two child runs')
  created.a14BatchId = a14Batch.id
  assert(a14Batch.status === 'passed' && a14Batch.counts.passed === 2, 'A14 flow batch should finish passed')
  const a14BatchChildren = (await api(`/tp/api/batch-runs/${a14Batch.id}`)).childRuns ?? []
  assert(
    a14BatchChildren.some((child) => child.target === `scenario://${created.a14ScenarioIds[0]}`) &&
      a14BatchChildren.some((child) => child.target === `scenario://${created.a14ScenarioIds[1]}`),
    'A14 flow batch should create scenario runs for both confirmed flows',
  )
  const a16BatchDetail = await api(`/tp/api/batch-runs/${a14Batch.id}`)
  assert(
    a16BatchDetail.targets?.length === 2 &&
      a16BatchDetail.targets.every((item) => item.status === 'passed' && item.stepSummary?.passed === 1),
    'A16 batch detail should summarize both passed flows and their steps',
  )
  await page
    .getByRole('button', { name: /查看批量进度/ })
    .first()
    .click()
  const a16Progress = page
    .locator('.tp-modal[role="dialog"]:visible')
    .filter({ hasText: '业务流程批量执行进度' })
    .first()
  await a16Progress.waitFor({ state: 'visible', timeout: 5000 })
  const a16Summary = await a16Progress.getByTestId('flow-batch-target-summary').innerText()
  assert(
    a16Summary.includes('流程 2') &&
      a16Summary.includes('成功 2') &&
      a16Summary.includes('失败 0') &&
      a16Summary.includes('未执行 0'),
    `A16 progress modal should show flow outcome summary: ${a16Summary}`,
  )
  const a16FirstTarget = a16Progress.getByTestId(`flow-batch-target-${created.a14ScenarioIds[0]}`)
  assert(
    (await a16FirstTarget.innerText()).includes('步骤 1/1 通过'),
    'A16 progress modal should show per-flow step summary',
  )
  await a16FirstTarget.getByTestId(`flow-batch-toggle-${created.a14ScenarioIds[0]}`).click()
  const a16FirstStep = await a16FirstTarget.getByTestId(`flow-batch-step-${created.a14ScenarioIds[0]}-0`).innerText()
  assert(
    a16FirstStep.includes('1.') && a16FirstStep.includes('HTTP 200'),
    `A16 expanded step should show name, sequence and HTTP status: ${a16FirstStep}`,
  )
  assert(
    (await a16Progress.getByRole('button', { name: '查看测试报告', exact: true }).count()) === 1 &&
      (await a16Progress.getByRole('button', { name: '查看接口覆盖率', exact: true }).count()) === 1,
    'A16 progress modal should link to test reports and interface coverage',
  )
  await a16Progress
    .locator('button.tp-btn')
    .filter({ hasText: /^关闭$/ })
    .last()
    .click()
  await a16Progress.waitFor({ state: 'hidden', timeout: 5000 })

  await a14MainRow.getByRole('button', { name: /更多/ }).click()
  const a14ActionMenu = page.locator('.tp-row-actions-menu').last()
  await a14ActionMenu.waitFor({ state: 'visible', timeout: 5000 })
  await a14ActionMenu.getByRole('menuitem', { name: '复制流程', exact: true }).click()
  await page
    .getByText(/已复制为流程 SCN-/)
    .first()
    .waitFor({ state: 'visible', timeout: 5000 })
  const a14Copy = (await api('/tp/api/scenarios')).items.find((item) => item.name === `${a14MainName}（副本）`)
  assert(
    a14Copy && a14Copy.status === 'draft' && a14Copy.module === a14Module,
    'A14 copy should create draft flow with same module',
  )
  created.a14ScenarioIds.push(a14Copy.id)
  await a14MainRow.getByRole('button', { name: /更多/ }).click()
  const a14ActionMenu2 = page.locator('.tp-row-actions-menu').last()
  await a14ActionMenu2.waitFor({ state: 'visible', timeout: 5000 })
  await a14ActionMenu2.getByRole('menuitem', { name: '打开编排', exact: true }).click()
  const a14Editor = page.locator('.tp-drawer[role="dialog"]:visible').filter({ hasText: a14MainName }).first()
  await a14Editor.waitFor({ state: 'visible', timeout: 10000 })
  await a14Editor.getByRole('button', { name: '保存并生成用例', exact: true }).click()
  await a14Editor.waitFor({ state: 'hidden', timeout: 5000 })
  const a14GenerateModal = page.locator('.tp-modal[role="dialog"]:visible').filter({ hasText: '生成用例' }).first()
  await a14GenerateModal.waitFor({ state: 'visible', timeout: 5000 })
  assert(
    (await a14GenerateModal.innerText()).includes(a14MainName),
    'A14 save-and-generate should prefill the target flow in generate cases modal',
  )
  await a14GenerateModal.getByRole('button', { name: '暂不生成', exact: true }).click()
  await a14GenerateModal.waitFor({ state: 'hidden', timeout: 5000 })
  await page.getByRole('button', { name: 'AI 盘点业务流程', exact: true }).click()
  const a14AiModal = page.locator('.tp-modal[role="dialog"]:visible').filter({ hasText: 'AI 盘点业务流程' }).first()
  await a14AiModal.waitFor({ state: 'visible', timeout: 5000 })
  const a14Prompt = await a14AiModal.getByLabel('业务流程 AI 提示词', { exact: true }).inputValue()
  assert(
    a14Prompt.includes('api-case-orchestration') && a14Prompt.includes('tp query interfaces'),
    'A14 AI modal should prefill skill prompt',
  )
  await a14AiModal.getByRole('button', { name: '取消', exact: true }).click()
  await a14AiModal.waitFor({ state: 'hidden', timeout: 5000 })
  console.log('✓ E2E 45: 业务流程独立页面/模块筛选/批量进度/逐流程步骤结果/报告覆盖率入口/复制与AI提示词预填通过')

  // E2E 46: 业务流程「场景生成」弹窗（A15：真实模型提交在 verify-a15 验收，此处校验表单与按钮门控）
  await page.getByRole('button', { name: '场景生成', exact: true }).click()
  const a15Modal = page.locator('.tp-modal[role="dialog"]:visible').filter({ hasText: '按场景生成业务流用例' }).first()
  await a15Modal.waitFor({ state: 'visible', timeout: 5000 })
  assert(
    (await a15Modal.innerText()).includes('自动匹配或新建业务流，生成并保存用例，暂不运行。'),
    'A15 scene modal should explain generate-without-run scope',
  )
  const a15Scene = a15Modal.getByLabel('测试场景', { exact: true })
  const a15Generate = a15Modal.getByRole('button', { name: '生成用例', exact: true })
  assert(await a15Generate.isDisabled(), 'A15 generate button should be disabled when scene text is empty')
  await a15Scene.fill('并发检查商城健康状态后查询可售商品列表，只读且暂不运行')
  assert(await a15Generate.isEnabled(), 'A15 generate button should enable with scene text')
  await a15Modal.getByRole('button', { name: '取消', exact: true }).click()
  await a15Modal.waitFor({ state: 'hidden', timeout: 5000 })
  console.log('✓ E2E 46: 业务流程场景生成弹窗、场景说明与生成按钮门控通过')

  // E2E 47: 接口测试规范独立页（A17：统计/分类/搜索/知识库盘点引入/草稿编辑删除/状态筛选/适用规则预览）
  const a17Stamp = Date.now()
  const a17SourceTitle = `E2E_A17_规范来源-${a17Stamp}`
  const a17Doc = await api('/tp/api/docs', {
    method: 'POST',
    body: JSON.stringify({
      title: a17SourceTitle,
      content:
        '统一响应：所有接口返回业务 code 与 message，并在断言中同时校验 HTTP 状态码。\n认证：写接口必须携带 Authorization Bearer Token。',
    }),
  })
  assert(a17Doc.item?.id, 'A17 source doc should be created for inventory')
  created.a17DocId = a17Doc.item.id
  await clickTopModule('接口自动化')
  await clickSubmenu('接口测试规范')
  await page
    .getByRole('heading', { name: '接口测试规范', exact: true })
    .first()
    .waitFor({ state: 'visible', timeout: 10000 })
  for (const testId of ['spec-stat-total', 'spec-stat-published', 'spec-stat-draft', 'spec-stat-knowledge']) {
    assert(await page.getByTestId(testId).isVisible(), `A17 spec stat ${testId} should be visible`)
  }
  for (const category of ['响应与状态码', '断言约定', '认证与依赖', '签名与加密', '通用业务约定']) {
    assert(
      (await page.getByRole('button', { name: new RegExp(`^${category}`) }).count()) === 1,
      `A17 category ${category} should be visible`,
    )
  }
  await page.getByRole('button', { name: '从知识库盘点', exact: true }).first().click()
  const a17Inventory = page
    .locator('.tp-modal[role="dialog"]:visible')
    .filter({ hasText: '从知识库盘点接口测试规范' })
    .first()
  await a17Inventory.waitFor({ state: 'visible', timeout: 5000 })
  await a17Inventory.getByText(/已扫描：文档/).waitFor({ state: 'visible', timeout: 10000 })
  const a17Candidate = a17Inventory
    .locator('.tp-spec-inventory-item')
    .filter({ hasText: a17SourceTitle })
    .filter({ hasText: '响应与状态码' })
    .first()
  await a17Candidate.waitFor({ state: 'visible', timeout: 5000 })
  assert(
    (await a17Candidate.innerText()).includes('HTTP 状态码'),
    'A17 inventory candidate should carry extracted response/status rule content',
  )
  await a17Candidate.getByRole('button', { name: '引入为草稿', exact: true }).click()
  await page
    .getByText(/已引入为待发布草稿 ASPEC-\d+/)
    .first()
    .waitFor({ state: 'visible', timeout: 5000 })
  await a17Inventory.waitFor({ state: 'hidden', timeout: 5000 })
  const a17Created = (await api('/tp/api/api-specs?status=draft')).items.find(
    (item) => item.source === 'knowledge' && item.title.includes(a17SourceTitle),
  )
  assert(
    a17Created && a17Created.category === 'response_status' && a17Created.sourceRefs?.length > 0,
    'A17 adopted spec should persist as draft with knowledge source refs',
  )
  const a17Title = a17Created.title
  const a17Search = page.getByLabel('搜索接口测试规范', { exact: true })
  await a17Search.fill(a17Title)
  let a17Card = page.locator('.tp-spec-card').filter({ hasText: a17Title }).first()
  await a17Card.waitFor({ state: 'visible', timeout: 5000 })
  const a17CardText = await a17Card.innerText()
  assert(
    a17CardText.includes('待发布草稿') && a17CardText.includes('v1') && a17CardText.includes('来源：知识库盘点'),
    `A17 draft card should show status/version/source: ${a17CardText}`,
  )
  assert(a17CardText.includes(`文档 ${a17Doc.item.id}`), `A17 draft card should show source reference: ${a17CardText}`)
  await a17Card.getByRole('button', { name: '编辑规范', exact: true }).click()
  const a17Editor = page
    .locator('.tp-modal[role="dialog"]:visible')
    .filter({ hasText: `编辑接口测试规范 ${a17Created.id}` })
    .first()
  await a17Editor.waitFor({ state: 'visible', timeout: 5000 })
  await a17Editor
    .getByLabel('规范内容', { exact: true })
    .fill(`${a17Created.content}\nE2E_A17_修订：必须同时校验响应时间。`)
  await a17Editor.getByRole('button', { name: '保存修改', exact: true }).click()
  await a17Editor.waitFor({ state: 'hidden', timeout: 5000 })
  a17Card = page.locator('.tp-spec-card').filter({ hasText: a17Title }).first()
  await page
    .getByText(/E2E_A17_修订：必须同时校验响应时间/)
    .first()
    .waitFor({ state: 'visible', timeout: 5000 })
  assert(await a17Card.isVisible(), 'A17 edited draft should remain in filtered list')
  await page.getByRole('button', { name: /^响应与状态码/ }).click()
  await page
    .getByRole('heading', { name: /^响应与状态码（/ })
    .first()
    .waitFor({ state: 'visible', timeout: 5000 })
  assert(await a17Card.isVisible(), 'A17 category filter should retain response/status draft')
  await page.getByRole('button', { name: /^全部规范/ }).click()
  await page.getByLabel('筛选规范状态', { exact: true }).click()
  const a17StatusMenu = page.locator('.tp-select-menu').last()
  await a17StatusMenu.waitFor({ state: 'visible', timeout: 5000 })
  await a17StatusMenu.getByRole('option', { name: '待发布草稿', exact: true }).click()
  await a17Card.waitFor({ state: 'visible', timeout: 5000 })
  await page.getByRole('button', { name: '适用规则预览', exact: true }).first().click()
  const a17Preview = page.locator('.tp-modal[role="dialog"]:visible').filter({ hasText: '适用规则预览' }).first()
  await a17Preview.waitFor({ state: 'visible', timeout: 5000 })
  await a17Preview
    .getByText(/未限定模块：已发布|模块「/)
    .first()
    .waitFor({ state: 'visible', timeout: 10000 })
  assert(
    (await a17Preview.innerText()).includes('仅展示已发布生效版本'),
    'A17 preview should describe published-only scope',
  )
  assert(
    !(await a17Preview.innerText()).includes(a17Title),
    'A17 draft must not appear in published applicable preview',
  )
  await a17Preview
    .locator('button.tp-btn')
    .filter({ hasText: /^关闭$/ })
    .last()
    .click()
  await a17Preview.waitFor({ state: 'hidden', timeout: 5000 })
  await a17Card.getByRole('button', { name: /更多/ }).click()
  const a17ActionMenu = page.locator('.tp-row-actions-menu').last()
  await a17ActionMenu.waitFor({ state: 'visible', timeout: 5000 })
  await a17ActionMenu.getByRole('menuitem', { name: '删除规范', exact: true }).click()
  const a17DeleteDialog = page
    .locator('.tp-modal[role="dialog"]:visible')
    .filter({ hasText: '删除接口测试规范草稿' })
    .first()
  await a17DeleteDialog.waitFor({ state: 'visible', timeout: 5000 })
  await a17DeleteDialog.getByRole('button', { name: '删除', exact: true }).click()
  await page.getByText(`已删除草稿 ${a17Created.id}`, { exact: true }).waitFor({ state: 'visible', timeout: 5000 })
  assert(
    !(await api('/tp/api/api-specs')).items.some((item) => item.id === a17Created.id),
    'A17 deleted draft should be removed',
  )
  await api(`/tp/api/docs/${created.a17DocId}`, { method: 'DELETE' }).catch(() => {})
  created.a17DocId = ''
  console.log('✓ E2E 47: 接口测试规范统计/分类/知识库盘点引入/草稿编辑与删除/状态筛选/适用规则预览通过')

  // ── 用例 48：A18 环境详情（变量类型/密钥遮蔽/账号角色/WS-MQTT/Tab/预览/默认设置） ──
  await clickTopModule('接口自动化')
  await clickSubmenu('测试环境')
  await page.getByRole('button', { name: '新建环境', exact: true }).click()
  const a18CreateModal = page.locator('.tp-modal[role="dialog"]:visible').filter({ hasText: '新建测试环境' }).first()
  await a18CreateModal.waitFor({ state: 'visible', timeout: 10000 })
  const a18EnvName = `E2E_A18_环境_${Date.now()}`
  await a18CreateModal.getByLabel('新建环境名称', { exact: true }).fill(a18EnvName)
  await a18CreateModal.getByLabel('新建环境基础地址', { exact: true }).fill('http://127.0.0.1:4173')
  const a18DefaultCheckbox = a18CreateModal.getByLabel('创建为默认环境', { exact: true })
  if (await a18DefaultCheckbox.isChecked()) await a18DefaultCheckbox.uncheck()
  await a18CreateModal.getByRole('button', { name: '保存', exact: true }).click()
  await a18CreateModal.waitFor({ state: 'hidden', timeout: 10000 })
  await page.getByRole('heading', { name: a18EnvName, exact: true }).waitFor({ state: 'visible', timeout: 10000 })
  assert(
    (await page.getByRole('tab', { name: '账号与角色 (0)', exact: true }).count()) === 1,
    'A18 environment detail should expose accounts tab',
  )
  assert(
    (await page.getByRole('tab', { name: 'WebSocket 连接', exact: true }).count()) === 1 &&
      (await page.getByRole('tab', { name: 'MQTT 连接', exact: true }).count()) === 1,
    'A18 environment detail should expose WebSocket and MQTT tabs',
  )
  await page.getByRole('button', { name: '添加变量', exact: true }).click()
  await page.getByLabel('变量名 1', { exact: true }).fill('e2e_env_text')
  await page.getByLabel('变量值 1', { exact: true }).fill('hello-a18')
  await page.getByRole('button', { name: '添加变量', exact: true }).click()
  await page.getByLabel('变量名 2', { exact: true }).fill('e2e_env_count')
  await page.locator('.tp-select-trigger[aria-label="变量类型 2"]').click()
  await page.locator('.tp-select-menu').last().getByRole('option', { name: '数字', exact: true }).click()
  await page.getByLabel('变量值 2', { exact: true }).fill('42')
  await page.getByRole('button', { name: '添加变量', exact: true }).click()
  await page.getByLabel('变量名 3', { exact: true }).fill('password_ref')
  await page.locator('.tp-select-trigger[aria-label="变量类型 3"]').click()
  await page.locator('.tp-select-menu').last().getByRole('option', { name: '密钥', exact: true }).click()
  const a18SecretInput = page.getByLabel('变量值 3', { exact: true })
  assert((await a18SecretInput.getAttribute('type')) === 'password', 'A18 secret variable input should be password')
  await a18SecretInput.fill('e2e-secret-A18')
  await page.getByRole('button', { name: '添加变量', exact: true }).click()
  await page.getByLabel('变量名 4', { exact: true }).fill('e2e_env_flag')
  await page.locator('.tp-select-trigger[aria-label="变量类型 4"]').click()
  await page.locator('.tp-select-menu').last().getByRole('option', { name: '布尔', exact: true }).click()
  await page.locator('.tp-select-trigger[aria-label="变量值 4"]').click()
  await page.locator('.tp-select-menu').last().getByRole('option', { name: 'false', exact: true }).click()
  await page.getByRole('tab', { name: '配置预览', exact: true }).click()
  await page.locator('.tp-select-trigger[aria-label="统一鉴权方式"]').click()
  await page
    .locator('.tp-select-menu')
    .last()
    .getByRole('option', { name: 'Bearer Token（Authorization 头）', exact: true })
    .click()
  await page.getByLabel('统一鉴权令牌变量引用', { exact: true }).fill('password_ref')
  await page.getByRole('tab', { name: '账号与角色 (0)', exact: true }).click()
  await page.getByRole('button', { name: '添加账号', exact: true }).click()
  await page.getByLabel('账号角色 1', { exact: true }).fill('管理员')
  await page.getByLabel('账号用户名 1', { exact: true }).fill('user01')
  await page.locator('.tp-select-trigger[aria-label="密码变量引用 1"]').click()
  await page
    .locator('.tp-select-menu')
    .last()
    .getByRole('option', { name: /password_ref/ })
    .click()
  await page.getByRole('button', { name: '保存配置', exact: true }).click()
  await page
    .locator('.tp-success')
    .filter({ hasText: '环境配置已保存' })
    .first()
    .waitFor({ state: 'visible', timeout: 10000 })
  const a18Saved = (await api('/tp/api/environments?scope=api')).items.find((item) => item.name === a18EnvName)
  assert(a18Saved, 'A18 UI-created environment should persist')
  created.a18EnvId = a18Saved.id
  assert(!a18Saved.isDefault, 'A18 UI-created environment should persist as custom')
  assert(
    a18Saved.variables.some((variable) => variable.key === 'e2e_env_count' && variable.type === 'number') &&
      a18Saved.variables.some((variable) => variable.key === 'password_ref' && variable.secret === true) &&
      a18Saved.variables.some(
        (variable) => variable.key === 'e2e_env_flag' && variable.type === 'boolean' && variable.value === 'false',
      ),
    'A18 saved environment should persist variable types and secret flag',
  )
  assert(
    a18Saved.accounts?.[0]?.passwordVariable === 'password_ref' &&
      a18Saved.authConfig?.type === 'bearer' &&
      a18Saved.authConfig?.tokenRef === 'password_ref' &&
      !JSON.stringify(a18Saved).includes('e2e-secret-A18'),
    'A18 saved environment should persist account reference without secret plaintext',
  )
  await page.getByRole('tab', { name: '配置预览', exact: true }).click()
  const a18PreviewText = await page.locator('.tp-env-preview-json').innerText()
  assert(
    a18PreviewText.includes('"password_ref"') &&
      a18PreviewText.includes('***') &&
      !a18PreviewText.includes('e2e-secret-A18'),
    'A18 preview JSON should mask secret values',
  )
  await page.getByRole('button', { name: '复制环境', exact: true }).click()
  const a18CloneName = `${a18EnvName} 副本`
  await page.getByRole('heading', { name: a18CloneName, exact: true }).waitFor({ state: 'visible', timeout: 10000 })
  const a18Clone = (await api('/tp/api/environments?scope=api')).items.find((item) => item.name === a18CloneName)
  assert(a18Clone, 'A18 copied environment should persist')
  created.a18CloneEnvId = a18Clone.id
  assert(
    a18Clone.variables.length === 3 &&
      a18Clone.variables.every((variable) => variable.key !== 'password_ref') &&
      a18Clone.authConfig === undefined &&
      a18Clone.accounts?.[0]?.passwordVariable === undefined,
    'A18 copied environment should drop secret variables and their account/auth references',
  )
  await page.getByRole('button', { name: '返回环境列表', exact: true }).click()
  await page.getByRole('tab', { name: /^自定义环境 \(/ }).click()
  await page.locator('.tp-content table tbody tr').filter({ hasText: a18EnvName }).first().waitFor({
    state: 'visible',
    timeout: 5000,
  })
  console.log('✓ E2E 48: 环境变量类型/密钥遮蔽/账号角色/WS-MQTT 页签/配置预览通过')

  // E2E 49: A19 测试套件编排（按用例/按接口选入、启停、排序、并行配置、详情与复制）
  const a19Stamp = Date.now()
  const a19Interface = (
    await api('/tp/api/interfaces', {
      method: 'POST',
      body: JSON.stringify({
        name: `E2E_A19_接口-${a19Stamp}`,
        method: 'GET',
        path: '/e2e/step?delay=120',
        module: 'E2E_A19',
        summary: 'A19 suite UI verification interface',
        headers: {},
        body: '',
      }),
    })
  ).item
  created.a19InterfaceId = a19Interface.id
  const createA19Scenario = async (name, confirm) => {
    const res = await api('/tp/api/scenarios', {
      method: 'POST',
      body: JSON.stringify({
        name,
        steps: [{ kind: 'request', interfaceId: created.a19InterfaceId, name: '调用 A19 接口' }],
      }),
    })
    created.a19ScenarioIds.push(res.item.id)
    if (confirm) {
      await api(`/tp/api/scenarios/${res.item.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ status: 'confirmed' }),
      })
    }
    return res.item
  }
  const a19A = await createA19Scenario(`E2E_A19_用例A-${a19Stamp}`, true)
  const a19B = await createA19Scenario(`E2E_A19_用例B-${a19Stamp}`, true)
  const a19Draft = await createA19Scenario(`E2E_A19_草稿C-${a19Stamp}`, false)
  const a19SuiteName = `E2E_A19_套件-${a19Stamp}`
  await clickTopModule('接口自动化')
  await clickSubmenu('测试套件')
  await page.locator('input[aria-label="搜索测试套件"]').waitFor({ state: 'visible', timeout: 10000 })
  await page.locator('input[aria-label="搜索测试套件"]').fill(a19SuiteName)
  await page.getByRole('button', { name: '新建套件', exact: true }).click()
  const a19Drawer = page.locator('.tp-drawer:visible').last()
  await a19Drawer.waitFor({ state: 'visible', timeout: 5000 })
  await a19Drawer.locator('.tp-field').filter({ hasText: '名称' }).first().locator('input').fill(a19SuiteName)
  await a19Drawer.getByRole('tab', { name: '并行', exact: true }).click()
  await a19Drawer.getByLabel('并行并发上限', { exact: true }).fill('2')
  await a19Drawer.getByLabel(`选择用例 ${a19A.id}`, { exact: true }).check()
  assert(
    await a19Drawer.getByLabel(`选择用例 ${a19Draft.id}`, { exact: true }).isDisabled(),
    'A19 draft scenario candidate should be disabled',
  )
  await a19Drawer.getByRole('button', { name: /添加所选（1）/, exact: true }).click()
  assert(
    (await a19Drawer.locator(`.tp-suite-order-row[data-member-id="${a19A.id}"]`).count()) === 1,
    'A19 selected member list should display added scenario',
  )
  await a19Drawer.getByRole('tab', { name: '按接口', exact: true }).click()
  await a19Drawer.getByLabel('搜索候选接口', { exact: true }).fill(a19Interface.id)
  await a19Drawer.getByLabel(`选择接口 ${a19Interface.id}`, { exact: true }).check()
  await a19Drawer.getByRole('button', { name: /添加所选（1）/, exact: true }).click()
  assert(
    (await a19Drawer.locator('.tp-suite-order-row').count()) === 2,
    'A19 adding by interface should add all linked confirmed scenarios without duplicating the existing one',
  )
  const a19MemberOrderBefore = await a19Drawer
    .locator('.tp-suite-order-row')
    .evaluateAll((rows) => rows.map((row) => row.getAttribute('data-member-id')))
  assert(
    a19MemberOrderBefore[0] === a19A.id && a19MemberOrderBefore[1] === a19B.id,
    'A19 interface selection should keep deterministic member order',
  )
  await a19Drawer.getByLabel(`启用成员 ${a19A.id}`, { exact: true }).uncheck()
  await a19Drawer.getByRole('button', { name: `下移 ${a19A.id}`, exact: true }).click()
  const a19MemberOrderAfter = await a19Drawer
    .locator('.tp-suite-order-row')
    .evaluateAll((rows) => rows.map((row) => row.getAttribute('data-member-id')))
  assert(
    a19MemberOrderAfter[0] === a19B.id && a19MemberOrderAfter[1] === a19A.id,
    'A19 moving a member should change execution order in the drawer',
  )
  await a19Drawer.getByRole('button', { name: '保存', exact: true }).click()
  await a19Drawer.waitFor({ state: 'hidden', timeout: 10000 })
  const a19Saved = (await api('/tp/api/suites?kind=scenario')).items.find((item) => item.name === a19SuiteName)
  assert(a19Saved, 'A19 UI-created suite should persist')
  created.a19SuiteId = a19Saved.id
  assert(
    a19Saved.executionMode === 'parallel' &&
      a19Saved.concurrency === 2 &&
      JSON.stringify(a19Saved.scenarioIds) === JSON.stringify([a19B.id, a19A.id]) &&
      a19Saved.disabledIds?.length === 1 &&
      a19Saved.disabledIds[0] === a19A.id,
    'A19 suite should persist parallel mode, concurrency, reordered members and disabled flag',
  )
  const a19Row = page.locator('.tp-content tbody tr').filter({ hasText: a19SuiteName }).first()
  await a19Row.waitFor({ state: 'visible', timeout: 10000 })
  assert((await a19Row.innerText()).includes('并行 · 2 并发'), 'A19 suite row should show parallel mode summary')
  await a19Row.getByRole('button', { name: '详情', exact: true }).click()
  const a19Detail = page.locator('.tp-drawer:visible').last()
  await a19Detail.waitFor({ state: 'visible', timeout: 5000 })
  const a19DetailMembers = await a19Detail.innerText()
  assert(
    a19DetailMembers.includes('将执行 1') &&
      a19DetailMembers.includes('将跳过 1') &&
      a19DetailMembers.includes('已停用'),
    'A19 detail composition tab should show runnable/skipped members',
  )
  await a19Detail.getByRole('tab', { name: '运行历史', exact: true }).click()
  await a19Detail.getByText('暂无运行历史', { exact: true }).waitFor({ state: 'visible', timeout: 5000 })
  await a19Detail.getByRole('tab', { name: '引用计划', exact: true }).click()
  await a19Detail.getByText('暂无引用该套件的执行计划', { exact: true }).waitFor({ state: 'visible', timeout: 5000 })
  await a19Detail.locator('.tp-drawer-foot').getByRole('button', { name: '关闭', exact: true }).click()
  await a19Detail.waitFor({ state: 'hidden', timeout: 5000 })
  await a19Row.locator('.tp-row-actions-more-btn').click()
  await page.getByRole('menuitem', { name: '复制套件', exact: true }).click()
  await page
    .locator('.tp-success')
    .filter({ hasText: '测试套件已复制' })
    .first()
    .waitFor({ state: 'visible', timeout: 10000 })
  const a19Copy = (await api('/tp/api/suites?kind=scenario')).items.find(
    (item) => item.name === `${a19SuiteName}（副本）`,
  )
  assert(a19Copy, 'A19 copying a suite from UI should create an independent copy')
  created.a19CopySuiteId = a19Copy.id
  assert(
    a19Copy.id !== a19Saved.id &&
      a19Copy.executionMode === 'parallel' &&
      a19Copy.concurrency === 2 &&
      JSON.stringify(a19Copy.scenarioIds) === JSON.stringify(a19Saved.scenarioIds) &&
      JSON.stringify(a19Copy.disabledIds) === JSON.stringify(a19Saved.disabledIds),
    'A19 copied suite should keep configuration and member order under a new id',
  )
  console.log('✓ E2E 49: 套件按用例/按接口选入、启停排序、并行配置、详情页签与复制通过')

  // E2E 50: A20 执行计划（多套件选择/排序/去重提示、详情成员开关同步、立即执行与批次统计）
  const a20Stamp = Date.now()
  const a20Env = (
    await api('/tp/api/environments', {
      method: 'POST',
      body: JSON.stringify({
        name: `E2E_A20_环境-${a20Stamp}`,
        baseUrl: stubBase,
        variables: [],
      }),
    })
  ).item
  created.a20EnvId = a20Env.id
  const a20Suite2 = (
    await api('/tp/api/suites', {
      method: 'POST',
      body: JSON.stringify({
        name: `E2E_A20_套件二-${a20Stamp}`,
        kind: 'scenario',
        scenarioIds: [a19B.id],
      }),
    })
  ).item
  created.a20SuiteId = a20Suite2.id
  const a20PlanName = `E2E_A20_计划-${a20Stamp}`
  await clickTopModule('接口自动化')
  await clickSubmenu('执行计划')
  await page.locator('input[aria-label="搜索执行计划"]').waitFor({ state: 'visible', timeout: 10000 })
  await page.getByRole('button', { name: '新建计划', exact: true }).click()
  const a20Drawer = page.locator('.tp-drawer:visible').last()
  await a20Drawer.waitFor({ state: 'visible', timeout: 5000 })
  await a20Drawer.getByLabel('计划名称', { exact: true }).fill(a20PlanName)
  await a20Drawer.locator('.tp-select-trigger[aria-label="计划绑定环境"]').click()
  await a20Drawer.locator('.tp-select-option', { hasText: a20Env.id }).first().click()
  await a20Drawer.getByLabel('计划描述', { exact: true }).fill('A20 多套件顺序编排与去重')
  const a20CandidateSearch = a20Drawer.getByLabel('搜索可选套件', { exact: true })
  await a20CandidateSearch.fill(a20Suite2.name)
  await a20Drawer.getByLabel(`添加套件 ${a20Suite2.id}`, { exact: true }).click()
  await a20CandidateSearch.fill(a19SuiteName)
  await a20Drawer.getByLabel(`添加套件 ${a19Saved.id}`, { exact: true }).click()
  const a20OrderBefore = await a20Drawer
    .locator('.tp-plan-selected-row')
    .evaluateAll((rows) => rows.map((row) => row.getAttribute('aria-label')))
  assert(
    a20OrderBefore[0] === `计划套件 ${a20Suite2.id}` && a20OrderBefore[1] === `计划套件 ${a19Saved.id}`,
    'A20 selected suite order should follow addition order',
  )
  assert(
    (await a20Drawer.locator('.tp-plan-picker-summary').innerText()).includes('去重 1 条'),
    'A20 suite picker should summarize duplicate members across selected suites',
  )
  await a20Drawer.getByLabel(`上移套件 ${a19Saved.id}`, { exact: true }).click()
  const a20OrderAfter = await a20Drawer
    .locator('.tp-plan-selected-row')
    .evaluateAll((rows) => rows.map((row) => row.getAttribute('aria-label')))
  assert(
    a20OrderAfter[0] === `计划套件 ${a19Saved.id}` && a20OrderAfter[1] === `计划套件 ${a20Suite2.id}`,
    'A20 moving a selected suite should change plan execution order',
  )
  await a20Drawer.getByRole('button', { name: '保存', exact: true }).click()
  await page
    .locator('.tp-success')
    .filter({ hasText: '执行计划已创建' })
    .first()
    .waitFor({ state: 'visible', timeout: 10000 })
  const a20Plan = (await api('/tp/api/plans')).items.find((item) => item.name === a20PlanName)
  assert(a20Plan, 'A20 UI-created plan should persist')
  created.a20PlanId = a20Plan.id
  assert(
    JSON.stringify(a20Plan.suiteIds) === JSON.stringify([a19Saved.id, a20Suite2.id]) &&
      a20Plan.suiteId === a19Saved.id &&
      a20Plan.suiteCount === 2 &&
      a20Plan.description === 'A20 多套件顺序编排与去重',
    'A20 plan should persist ordered suite references and description',
  )
  await page.getByLabel(`查看计划详情 ${a20Plan.id}`, { exact: true }).click()
  const a20Detail = page.locator('.tp-drawer:visible').last()
  await a20Detail.locator('.tp-plan-detail').waitFor({ state: 'visible', timeout: 10000 })
  await a20Detail.locator('.tp-plan-suite-card').first().waitFor({ state: 'visible', timeout: 5000 })
  const a20DetailSuites = await a20Detail
    .locator('.tp-plan-suite-card')
    .evaluateAll((cards) => cards.map((card) => card.getAttribute('data-testid')))
  assert(
    JSON.stringify(a20DetailSuites) ===
      JSON.stringify([`plan-detail-suite-${a19Saved.id}`, `plan-detail-suite-${a20Suite2.id}`]),
    'A20 plan detail should list suites in configured order',
  )
  const a20ToggleA = a20Detail.getByLabel(`启用计划用例 ${a19A.id}`, { exact: true })
  await a20ToggleA.waitFor({ state: 'visible', timeout: 5000 })
  assert(!(await a20ToggleA.isChecked()), 'A20 plan member switch should respect suite disabled flag')
  // 受控开关需等待接口返回后刷新，不能使用会立刻校验 checked 状态的 Playwright check()。
  await a20ToggleA.click()
  let a20ToggleSynced = false
  for (let i = 0; i < 30; i += 1) {
    const suiteA = (await api('/tp/api/suites?kind=scenario')).items.find((item) => item.id === a19Saved.id)
    if (!suiteA?.disabledIds?.includes(a19A.id)) {
      a20ToggleSynced = true
      break
    }
    await page.waitForTimeout(150)
  }
  assert(a20ToggleSynced, 'A20 detail member switch should sync the disabled flag to the suite')
  let a20ToggleChecked = false
  for (let i = 0; i < 30; i += 1) {
    if (await a20ToggleA.isChecked().catch(() => false)) {
      a20ToggleChecked = true
      break
    }
    await page.waitForTimeout(150)
  }
  assert(a20ToggleChecked, 'A20 detail should refresh the enabled switch after syncing')
  await a20Detail.getByRole('button', { name: '立即执行', exact: true }).click()
  let a20RunDetail = null
  for (let i = 0; i < 60; i += 1) {
    const detail = await api(`/tp/api/plans/${a20Plan.id}/detail`).catch(() => null)
    if (detail?.lastBatch) {
      a20RunDetail = detail
      break
    }
    await page.waitForTimeout(250)
  }
  assert(a20RunDetail, 'A20 plan run should create a batch and persist lastBatch')
  created.a20BatchId = a20RunDetail.lastBatch.id
  assert(
    a20RunDetail.stats.total === 2 &&
      a20RunDetail.stats.passed === 2 &&
      a20RunDetail.stats.failed === 0 &&
      a20RunDetail.lastBatch.counts.total === 2 &&
      a20RunDetail.lastBatch.counts.passed === 2,
    `A20 plan should deduplicate shared members and pass both scenarios: ${JSON.stringify(a20RunDetail.stats)}`,
  )
  await a20Detail
    .getByText(`最近批次 ${a20RunDetail.lastBatch.id}`, { exact: false })
    .first()
    .waitFor({ state: 'visible', timeout: 10000 })
  const a20DetailText = await a20Detail.innerText()
  assert(
    a20DetailText.includes('最近执行用例') &&
      a20DetailText.includes('执行套件（2）') &&
      a20DetailText.includes(a19SuiteName) &&
      a20DetailText.includes(a20Suite2.name),
    'A20 plan detail should render last-run statistics and both suites',
  )
  // 回归：计划详情“查看套件”应跨页打开目标套件详情（含加载中重试），关闭后可返回执行计划。
  await a20Detail.getByRole('button', { name: `查看套件 ${a20Suite2.id}`, exact: true }).click()
  const a20OpenSuiteDrawer = page.locator('.tp-drawer:visible').last()
  await a20OpenSuiteDrawer
    .getByText(`测试套件详情 · ${a20Suite2.name}`, { exact: true })
    .waitFor({ state: 'visible', timeout: 10000 })
  assert(
    (await a20OpenSuiteDrawer.innerText()).includes(a19B.name),
    'A20 plan detail should open the target suite drawer with its members',
  )
  await a20OpenSuiteDrawer.locator('.tp-drawer-foot').getByRole('button', { name: '关闭', exact: true }).click()
  await a20OpenSuiteDrawer.waitFor({ state: 'hidden', timeout: 5000 })
  await page.locator('.tp-return-btn').filter({ hasText: '返回执行计划' }).click()
  const a20PlanRow = page.locator(`tr[data-testid="plan-row-${a20Plan.id}"]`)
  await a20PlanRow.waitFor({ state: 'visible', timeout: 10000 })
  await a20PlanRow.locator('.tp-row-actions-more-btn').click()
  await page.locator('.tp-row-actions-menu').last().getByRole('menuitem', { name: '启用', exact: true }).click()
  const a20EnableConfirm = page.locator('.tp-modal').last()
  await a20EnableConfirm.waitFor({ state: 'visible', timeout: 5000 })
  assert(
    (await a20EnableConfirm.innerText()).includes('L2 计划授权凭证'),
    'A20 enabling a plan should require explicit human confirmation for L2 plan authorization',
  )
  await a20EnableConfirm.getByRole('button', { name: '签发并启用', exact: true }).click()
  let a20EnabledPlan = null
  for (let i = 0; i < 40; i += 1) {
    const current = (await api('/tp/api/plans')).items.find((item) => item.id === a20Plan.id)
    if (
      current?.enabled === true &&
      typeof current.authCredentialId === 'string' &&
      current.authCredentialId.length > 0
    ) {
      a20EnabledPlan = current
      break
    }
    await page.waitForTimeout(150)
  }
  assert(a20EnabledPlan, 'A20 UI enable should sign an L2 credential and persist enabled state')
  await page
    .locator('.tp-success')
    .filter({ hasText: '执行计划已启用' })
    .first()
    .waitFor({ state: 'visible', timeout: 10000 })
  await a20PlanRow.locator('.tp-row-actions-more-btn').click()
  await page.locator('.tp-row-actions-menu').last().getByRole('menuitem', { name: '停用', exact: true }).click()
  let a20Disabled = false
  for (let i = 0; i < 40; i += 1) {
    const current = (await api('/tp/api/plans')).items.find((item) => item.id === a20Plan.id)
    if (current?.enabled === false) {
      a20Disabled = true
      break
    }
    await page.waitForTimeout(150)
  }
  assert(a20Disabled, 'A20 UI disable should persist disabled state')
  console.log('✓ E2E 50: 执行计划多套件选择/排序/去重提示、成员开关同步、L2 授权启停、立即执行与批次统计通过')

  // E2E 51：测试报告中心聚合、三类报告、计划报告四页签与 Markdown 导出
  await clickTopModule('接口自动化')
  await clickSubmenu('测试报告')
  const reportCenter = page.locator('.tp-report-center').first()
  await reportCenter.waitFor({ state: 'visible', timeout: 15000 })
  await reportCenter
    .getByRole('heading', { name: '测试报告中心', exact: true })
    .waitFor({ state: 'visible', timeout: 10000 })
  await reportCenter.getByText('每日报告趋势', { exact: true }).waitFor({ state: 'visible', timeout: 10000 })
  const reportCenterText = await reportCenter.innerText()
  assert(
    reportCenterText.includes('用例总数') &&
      reportCenterText.includes('通过率') &&
      reportCenterText.includes('每日报告趋势') &&
      reportCenterText.includes('接口 / 场景报告'),
    'A21 report center should render KPI, trend and report tabs',
  )
  const reportTabs = reportCenter.getByRole('tablist', { name: '报告类型' })
  assert((await reportTabs.getByRole('tab').count()) === 5, 'A21/A22 report center should have 5 report tabs')

  await reportTabs.getByRole('tab', { name: '测试套件报告', exact: true }).click()
  await reportCenter
    .getByRole('button', { name: /^查看套件批次 / })
    .first()
    .waitFor({ state: 'visible', timeout: 10000 })
  await reportTabs.getByRole('tab', { name: '计划报告', exact: true }).click()
  const reportPlanButton = reportCenter.getByLabel(`查看计划报告 ${a20PlanName}`).first()
  await reportPlanButton.waitFor({ state: 'visible', timeout: 10000 })
  await reportPlanButton.click()
  const reportDetail = page.locator('.tp-report-detail').first()
  await reportDetail.waitFor({ state: 'visible', timeout: 10000 })
  await reportDetail
    .locator('.tp-report-detail-name', { hasText: a20PlanName })
    .waitFor({ state: 'visible', timeout: 10000 })
  const reportDetailText = await reportDetail.innerText()
  assert(
    reportDetailText.includes('套件总数') &&
      reportDetailText.includes('E2E_A20_套件二') &&
      reportDetailText.includes('通过率'),
    'A21 plan report detail should show summary and suites',
  )

  await reportDetail.getByRole('tab', { name: '用例结果', exact: true }).click()
  await reportDetail.getByLabel('筛选计划用例', { exact: true }).waitFor({ state: 'visible', timeout: 10000 })
  await reportDetail.getByText('显示 2 / 2 条', { exact: true }).waitFor({ state: 'visible', timeout: 10000 })
  await reportDetail.getByLabel('筛选计划用例', { exact: true }).fill('__no_such_case__')
  await reportDetail.getByText('没有符合条件的执行用例', { exact: true }).waitFor({ state: 'visible', timeout: 10000 })
  await reportDetail.getByLabel('筛选计划用例', { exact: true }).fill('')
  await reportDetail.getByText('显示 2 / 2 条', { exact: true }).waitFor({ state: 'visible', timeout: 10000 })

  await reportDetail.getByRole('tab', { name: '耗时分析', exact: true }).click()
  await reportDetail
    .getByRole('heading', { name: '最慢用例 Top 10', exact: true })
    .waitFor({ state: 'visible', timeout: 10000 })
  await reportDetail.getByRole('tab', { name: '失败分析', exact: true }).click()
  await reportDetail.getByText('未通过用例：0 条', { exact: true }).waitFor({ state: 'visible', timeout: 10000 })

  const [reportDownload] = await Promise.all([
    page.waitForEvent('download', { timeout: 10000 }),
    reportDetail.getByRole('button', { name: '导出报告', exact: true }).click(),
  ])
  const reportDownloadPath = await reportDownload.path()
  assert(reportDownload.suggestedFilename().endsWith('.md'), 'A21 plan report export should default to Markdown')
  const reportMarkdown = fs.readFileSync(reportDownloadPath, 'utf8')
  assert(
    reportMarkdown.includes(`${a20PlanName} · 计划执行报告`) &&
      reportMarkdown.includes('| 执行用例 | 2 |') &&
      reportMarkdown.includes('| 通过率 | 100% |'),
    'A21 exported Markdown should include plan title, case count and pass rate',
  )
  await reportDetail.getByLabel('返回报告中心').click()
  await reportCenter
    .getByRole('heading', { name: '测试报告中心', exact: true })
    .waitFor({ state: 'visible', timeout: 10000 })
  console.log('✓ E2E 51: 测试报告中心统计/趋势图、三类报告页签、计划报告四页签、筛选与 Markdown 导出通过')

  // E2E 52: A22 AI 自愈核查页签、接口问题清单、缺陷关联/解除与报告联动
  const a22Stamp = Date.now()
  const a22Interface = (
    await api('/tp/api/interfaces', {
      method: 'POST',
      body: JSON.stringify({
        name: `E2E_A22_接口-${a22Stamp}`,
        method: 'GET',
        path: `/e2e/a22-missing-${a22Stamp}`,
        module: 'E2E_A22',
        summary: 'A22 接口问题清单验证接口',
        headers: {},
        body: '',
      }),
    })
  ).item
  created.a22InterfaceId = a22Interface.id
  const a22Executed = await api('/tp/api/execute', {
    method: 'POST',
    body: JSON.stringify({
      interfaceId: a22Interface.id,
      environmentId: created.a20EnvId,
      assertions: [{ type: 'status', expected: 200, message: 'A22 期望 200' }],
    }),
  })
  created.a22RunId = a22Executed.run.id
  assert(a22Executed.run.status === 'failed', 'A22 E2E 需构造真实失败接口运行')

  await clickTopModule('接口自动化')
  await clickSubmenu('测试报告')
  await reportCenter.getByRole('tab', { name: 'AI 自愈核查', exact: true }).click()
  await reportCenter
    .getByText(/AI 自愈核查 \d+ 条：通过 \d+ · 失败 \d+ · 受阻 \d+ · 未核查 \d+/)
    .waitFor({ state: 'visible', timeout: 10000 })
  await reportCenter.getByRole('tab', { name: '接口问题清单', exact: true }).click()
  await reportCenter.getByText(/接口问题 \d+ 组 · 失败运行 \d+ 次/).waitFor({ state: 'visible', timeout: 10000 })
  const a22Search = reportCenter.getByLabel('搜索报告', { exact: true })
  await a22Search.fill(a22Interface.id)
  const a22IssueRow = reportCenter.locator('tbody tr').filter({ hasText: a22Interface.id }).first()
  await a22IssueRow.waitFor({ state: 'visible', timeout: 10000 })
  await a22IssueRow.getByRole('button', { name: /新建缺陷并关联/ }).click()
  await page
    .locator('.tp-success')
    .filter({ hasText: '已新建缺陷' })
    .first()
    .waitFor({ state: 'visible', timeout: 10000 })
  const a22IssueAfterLink = (
    await api(`/tp/api/reports/issues?days=7&q=${encodeURIComponent(a22Interface.id)}`)
  ).report.issues.find((entry) => entry.interfaceId === a22Interface.id)
  assert(a22IssueAfterLink?.defectId, 'A22 UI associating a defect should persist defectId')
  created.defectIds.push(a22IssueAfterLink.defectId)
  assert(
    (await api(`/tp/api/runs/${created.a22RunId}`)).item.defectId === a22IssueAfterLink.defectId,
    'A22 defect association should sync run.defectId',
  )
  const a22Unlink = reportCenter.getByRole('button', {
    name: `解除缺陷关联 ${a22IssueAfterLink.issueId}`,
    exact: true,
  })
  await a22Unlink.waitFor({ state: 'visible', timeout: 10000 })
  await a22Unlink.first().click()
  await page
    .locator('.tp-success')
    .filter({ hasText: '已解除缺陷' })
    .first()
    .waitFor({ state: 'visible', timeout: 10000 })
  const a22IssueAfterUnlink = (
    await api(`/tp/api/reports/issues?days=7&q=${encodeURIComponent(a22Interface.id)}`)
  ).report.issues.find((entry) => entry.interfaceId === a22Interface.id)
  assert(!a22IssueAfterUnlink?.defectId, 'A22 UI unlinking a defect should clear defectId')
  assert(
    (await api(`/tp/api/runs/${created.a22RunId}`)).item.defectId === null,
    'A22 defect unlink should clear run.defectId',
  )
  console.log('✓ E2E 52: AI 自愈核查/接口问题清单页签、缺陷关联与解除双向同步通过')

  // E2E 53: 功能测试 F1–F9 对齐工作台入口、文档归档、模块关联、目录与源码 ZIP
  await clickTopModule('功能测试')
  await clickSubmenu('对齐工作台')
  const fParity = page.locator('.tp-parity-page')
  await fParity.waitFor({ state: 'visible', timeout: 15000 })
  const fParityTabs = await fParity.getByRole('tab').allInnerTexts()
  assert(
    fParityTabs.length === 7 &&
      fParityTabs.some((label) => label.includes('F1 项目概览')) &&
      fParityTabs.some((label) => label.includes('F9 源码与回归')),
    'F1–F9 parity page should render seven tabs',
  )
  const fParityStamp = Date.now()
  const fParityModal = page.locator('.tp-modal[role="dialog"]:visible').last()
  await fParity.getByRole('tab', { name: 'F2–F3 文档与设计', exact: true }).click()
  const fDocTitle = `E2E_F2_文档_${fParityStamp}`
  await fParity.getByRole('button', { name: '新建文档', exact: true }).click()
  await fParityModal.waitFor({ state: 'visible', timeout: 5000 })
  await fParityModal.locator('input[name="title"]').fill(fDocTitle)
  await fParityModal.locator('textarea[name="content"]').fill(`E2E F2 功能测试需求正文 ${fParityStamp}`)
  await fParityModal.getByRole('button', { name: '保存文档', exact: true }).click()
  await fParityModal.waitFor({ state: 'hidden', timeout: 20000 })
  const fDoc = await waitUntil(
    async () => (await api('/tp/api/docs')).items.find((item) => item.title === fDocTitle),
    '功能测试文档创建持久化',
  )
  created.fDocIds.push(fDoc.id)
  let fRow = fParity.locator('tbody tr').filter({ hasText: fDocTitle }).first()
  await fRow.waitFor({ state: 'visible', timeout: 10000 })
  await fRow.getByRole('button', { name: '归档', exact: true }).click()
  await waitUntil(async () => (await api(`/tp/api/docs/${fDoc.id}`)).item.archived === true, '功能测试文档归档')
  await fParity.getByRole('button', { name: '查看已归档', exact: true }).click()
  fRow = fParity.locator('tbody tr').filter({ hasText: fDocTitle }).first()
  await fRow.waitFor({ state: 'visible', timeout: 10000 })
  assert((await fRow.innerText()).includes('取消归档'), 'archived document row should offer unarchive action')
  await fRow.getByRole('button', { name: '取消归档', exact: true }).click()
  await waitUntil(async () => (await api(`/tp/api/docs/${fDoc.id}`)).item.archived !== true, '功能测试文档取消归档')
  await fParity.getByRole('button', { name: '返回当前文档', exact: true }).click()

  await fParity.getByRole('tab', { name: 'F4 模块需求', exact: true }).click()
  const fModName = `E2E_F4_模块_${fParityStamp}`
  await fParity.getByRole('button', { name: '新建功能模块', exact: true }).click()
  await fParityModal.waitFor({ state: 'visible', timeout: 5000 })
  await fParityModal.locator('input[name="name"]').fill(fModName)
  await fParityModal.locator('textarea[name="description"]').fill('E2E F4 模块需求与文档关联')
  await fParityModal.getByRole('button', { name: '保存模块', exact: true }).click()
  await fParityModal.waitFor({ state: 'hidden', timeout: 20000 })
  const fMod = await waitUntil(
    async () => (await api('/tp/api/function-modules')).items.find((item) => item.name === fModName),
    '功能模块创建持久化',
  )
  created.fModuleIds.push(fMod.id)
  fRow = fParity.locator('tbody tr').filter({ hasText: fModName }).first()
  await fRow.getByRole('button', { name: '需求与附件', exact: true }).click()
  await fParityModal.waitFor({ state: 'visible', timeout: 5000 })
  await fParityModal.locator('select[name="requirementDocId"]').selectOption(fDoc.id)
  await fParityModal.locator('textarea[name="requirementText"]').fill('E2E F4 模块需求正文关联到 F2 文档')
  await fParityModal.getByRole('button', { name: '保存需求', exact: true }).click()
  const fModSaved = await waitUntil(async () => {
    const item = (await api('/tp/api/function-modules')).items.find((entry) => entry.id === fMod.id)
    return item?.requirementDocId === fDoc.id && String(item.requirementText).includes('F2 文档') ? item : null
  }, '模块需求关联文档并持久化')
  assert(fModSaved.revisions.length >= 1, 'module requirement save should record a revision')
  await fParityModal.getByRole('button', { name: '取消', exact: true }).click()
  await fParityModal.waitFor({ state: 'hidden', timeout: 5000 })

  await fParity.getByRole('tab', { name: 'F8 知识库', exact: true }).click()
  const fFolderName = `E2E_F8_目录_${fParityStamp}`
  await fParity.getByRole('button', { name: '新建目录', exact: true }).click()
  await fParityModal.waitFor({ state: 'visible', timeout: 5000 })
  await fParityModal.locator('input[name="name"]').fill(fFolderName)
  await fParityModal.getByRole('button', { name: '保存目录', exact: true }).click()
  await fParityModal.waitFor({ state: 'hidden', timeout: 20000 })
  const fFolder = await waitUntil(
    async () => (await api('/tp/api/knowledge/folders')).items.find((item) => item.name === fFolderName),
    '知识目录创建持久化',
  )
  created.fFolderIds.push(fFolder.id)
  await fParity.getByRole('button', { name: new RegExp(fFolderName) }).waitFor({ state: 'visible', timeout: 10000 })

  await fParity.getByRole('tab', { name: 'F9 源码与回归', exact: true }).click()
  const fArchiveName = `E2E_F9_源码_${fParityStamp}`
  fParityZipSource = `/tmp/tp-e2e-f9-${process.pid}.ts`
  fParityZipPath = `/tmp/tp-e2e-f9-${process.pid}.zip`
  fs.writeFileSync(fParityZipSource, "export function e2eRefund() {\n  // E2E F9 源码版本归档\n  return 'refund'\n}\n")
  execFileSync('zip', ['-q', '-j', fParityZipPath, fParityZipSource])
  await fParity.getByRole('button', { name: '上传源码 ZIP', exact: true }).click()
  await fParityModal.waitFor({ state: 'visible', timeout: 5000 })
  await fParityModal.locator('input[name="name"]').fill(fArchiveName)
  await fParityModal.locator('input[name="version"]').fill('v1.0.0')
  await fParityModal.locator('input[type="file"]').setInputFiles(fParityZipPath)
  await fParityModal.getByText(/已选择：/).waitFor({ state: 'visible', timeout: 5000 })
  await fParityModal.getByRole('button', { name: '上传并归档', exact: true }).click()
  await fParityModal.waitFor({ state: 'hidden', timeout: 20000 })
  const fArchive = await waitUntil(
    async () => (await api('/tp/api/source/archives')).items.find((item) => item.name === fArchiveName),
    '源码 ZIP 归档持久化',
  )
  created.fArchiveIds.push(fArchive.id)
  assert(
    fArchive.fileCount === 1 && fArchive.status === 'ready',
    'source ZIP archive should persist ready with fileCount',
  )
  await fParity
    .locator('tbody tr')
    .filter({ hasText: fArchiveName })
    .getByRole('button', { name: 'AI 版本分析', exact: true })
    .waitFor({ state: 'visible', timeout: 10000 })
  console.log('✓ E2E 53: 功能测试 F1–F9 对齐工作台文档/模块/目录/源码 ZIP 交互闭环通过')

  const unexpectedConsoleErrors = filterExternalHostConsoleErrors(consoleErrors)
  assert(
    unexpectedConsoleErrors.length === 0,
    `unexpected browser console errors:\n${unexpectedConsoleErrors.join('\n')}`,
  )
  console.log('ALL E2E PASSED (53/53, 0 console errors)')
} finally {
  if (defectVisibilityBefore !== null) {
    await api('/tp/api/settings', {
      method: 'PATCH',
      body: JSON.stringify({ modules: { defect: defectVisibilityBefore } }),
    }).catch(() => {})
  }
  // 清理测试数据（按外键引用反序清理：缺陷 → 用例 → 测试点 → 待澄清 → 功能模块）
  for (const rid of created.runIds)
    await api(`/tp/api/runs/${rid}?deleteArtifacts=1`, { method: 'DELETE' }).catch(() => {})
  if (created.viewId) await api(`/tp/api/views/${created.viewId}`, { method: 'DELETE' }).catch(() => {})
  for (const did of created.defectIds) await api(`/tp/api/defects/${did}`, { method: 'DELETE' }).catch(() => {})
  if (created.perfId)
    await api(`/tp/api/perf/scenarios/${created.perfId}/baseline`, { method: 'DELETE' }).catch(() => {})
  for (const cid of created.extraCaseIds) await api(`/tp/api/cases/${cid}`, { method: 'DELETE' }).catch(() => {})
  if (created.caseCreatedId) await api(`/tp/api/cases/${created.caseCreatedId}`, { method: 'DELETE' }).catch(() => {})
  if (created.coverageCaseId) await api(`/tp/api/cases/${created.coverageCaseId}`, { method: 'DELETE' }).catch(() => {})
  if (created.case42ScenarioId)
    await api(`/tp/api/cases/${created.case42ScenarioId}`, { method: 'DELETE' }).catch(() => {})
  if (created.case42InterfaceId)
    await api(`/tp/api/cases/${created.case42InterfaceId}`, { method: 'DELETE' }).catch(() => {})
  if (created.caseRefId) await api(`/tp/api/cases/${created.caseRefId}`, { method: 'DELETE' }).catch(() => {})
  if (created.tpAId) await api(`/tp/api/testpoints/${created.tpAId}`, { method: 'DELETE' }).catch(() => {})
  if (created.tpBId) await api(`/tp/api/testpoints/${created.tpBId}`, { method: 'DELETE' }).catch(() => {})
  if (created.clarId) await api(`/tp/api/clarifications/${created.clarId}`, { method: 'DELETE' }).catch(() => {})
  if (created.modAId) await api(`/tp/api/function-modules/${created.modAId}`, { method: 'DELETE' }).catch(() => {})
  if (created.modBId) await api(`/tp/api/function-modules/${created.modBId}`, { method: 'DELETE' }).catch(() => {})
  if (created.perfId) await api(`/tp/api/perf/scenarios/${created.perfId}`, { method: 'DELETE' }).catch(() => {})
  if (created.webId) await api(`/tp/api/webscripts/${created.webId}`, { method: 'DELETE' }).catch(() => {})
  if (created.a12BatchId) {
    const detail = await api(`/tp/api/batch-runs/${created.a12BatchId}`).catch(() => null)
    for (const child of detail?.childRuns ?? [])
      await api(`/tp/api/runs/${child.id}?deleteArtifacts=1`, { method: 'DELETE' }).catch(() => {})
    await api(`/tp/api/batch-runs/${created.a12BatchId}`, { method: 'DELETE' }).catch(() => {})
  }
  if (created.a12SuiteId) await api(`/tp/api/suites/${created.a12SuiteId}`, { method: 'DELETE' }).catch(() => {})
  for (const caseId of created.a12CaseIds) await api(`/tp/api/cases/${caseId}`, { method: 'DELETE' }).catch(() => {})
  for (const scenarioId of created.a12ScenarioIds)
    await api(`/tp/api/scenarios/${scenarioId}`, { method: 'DELETE' }).catch(() => {})
  if (created.a12InterfaceId)
    await api(`/tp/api/interfaces/${created.a12InterfaceId}`, { method: 'DELETE' }).catch(() => {})
  if (created.a13ScenarioId)
    await api(`/tp/api/scenarios/${created.a13ScenarioId}`, { method: 'DELETE' }).catch(() => {})
  if (created.a13ParentId) await api(`/tp/api/fixtures/${created.a13ParentId}`, { method: 'DELETE' }).catch(() => {})
  if (created.a13DraftId) await api(`/tp/api/fixtures/${created.a13DraftId}`, { method: 'DELETE' }).catch(() => {})
  if (created.a13BaseId) await api(`/tp/api/fixtures/${created.a13BaseId}`, { method: 'DELETE' }).catch(() => {})
  if (created.a14BatchId) {
    const detail = await api(`/tp/api/batch-runs/${created.a14BatchId}`).catch(() => null)
    for (const child of detail?.childRuns ?? [])
      await api(`/tp/api/runs/${child.id}?deleteArtifacts=1`, { method: 'DELETE' }).catch(() => {})
    await api(`/tp/api/batch-runs/${created.a14BatchId}`, { method: 'DELETE' }).catch(() => {})
  }
  for (const scenarioId of created.a14ScenarioIds)
    await api(`/tp/api/scenarios/${scenarioId}`, { method: 'DELETE' }).catch(() => {})
  if (created.a14InterfaceId)
    await api(`/tp/api/interfaces/${created.a14InterfaceId}`, { method: 'DELETE' }).catch(() => {})
  if (created.a17DocId) await api(`/tp/api/docs/${created.a17DocId}`, { method: 'DELETE' }).catch(() => {})
  if (created.a11ScenarioId)
    await api(`/tp/api/scenarios/${created.a11ScenarioId}`, { method: 'DELETE' }).catch(() => {})
  if (created.a11FixtureId) await api(`/tp/api/fixtures/${created.a11FixtureId}`, { method: 'DELETE' }).catch(() => {})
  if (created.a11InterfaceId)
    await api(`/tp/api/interfaces/${created.a11InterfaceId}`, { method: 'DELETE' }).catch(() => {})
  if (created.acScenarioId) await api(`/tp/api/scenarios/${created.acScenarioId}`, { method: 'DELETE' }).catch(() => {})
  if (created.failScenarioId)
    await api(`/tp/api/scenarios/${created.failScenarioId}`, { method: 'DELETE' }).catch(() => {})
  if (created.scenarioId) await api(`/tp/api/scenarios/${created.scenarioId}`, { method: 'DELETE' }).catch(() => {})
  if (created.a3ScenarioId) await api(`/tp/api/scenarios/${created.a3ScenarioId}`, { method: 'DELETE' }).catch(() => {})
  if (created.a8ScenarioId) await api(`/tp/api/scenarios/${created.a8ScenarioId}`, { method: 'DELETE' }).catch(() => {})
  for (const mappingId of created.a8MappingIds)
    await api(`/tp/api/dependencies/mappings/${mappingId}`, { method: 'DELETE' }).catch(() => {})
  for (const interfaceId of created.a8InterfaceIds)
    await api(`/tp/api/interfaces/${interfaceId}`, { method: 'DELETE' }).catch(() => {})
  if (created.failIfaceId) await api(`/tp/api/interfaces/${created.failIfaceId}`, { method: 'DELETE' }).catch(() => {})
  if (created.ifaceId) await api(`/tp/api/interfaces/${created.ifaceId}`, { method: 'DELETE' }).catch(() => {})
  if (created.a3InterfaceId)
    await api(`/tp/api/interfaces/${created.a3InterfaceId}`, { method: 'DELETE' }).catch(() => {})
  if (created.isoWebSuiteId) await api(`/tp/api/suites/${created.isoWebSuiteId}`, { method: 'DELETE' }).catch(() => {})
  if (created.isoWebEnvId)
    await api(`/tp/api/environments/${created.isoWebEnvId}`, { method: 'DELETE' }).catch(() => {})
  if (created.isoPerfEnvId)
    await api(`/tp/api/environments/${created.isoPerfEnvId}`, { method: 'DELETE' }).catch(() => {})
  if (created.envId) await api(`/tp/api/environments/${created.envId}`, { method: 'DELETE' }).catch(() => {})
  if (created.a18EnvId) await api(`/tp/api/environments/${created.a18EnvId}`, { method: 'DELETE' }).catch(() => {})
  if (created.a18CloneEnvId)
    await api(`/tp/api/environments/${created.a18CloneEnvId}`, { method: 'DELETE' }).catch(() => {})
  if (created.a20PlanId) await api(`/tp/api/plans/${created.a20PlanId}`, { method: 'DELETE' }).catch(() => {})
  if (created.a20BatchId) {
    const detail = await api(`/tp/api/batch-runs/${created.a20BatchId}`).catch(() => null)
    for (const child of detail?.childRuns ?? [])
      await api(`/tp/api/runs/${child.id}?deleteArtifacts=1`, { method: 'DELETE' }).catch(() => {})
    await api(`/tp/api/batch-runs/${created.a20BatchId}`, { method: 'DELETE' }).catch(() => {})
  }
  if (created.a20SuiteId) await api(`/tp/api/suites/${created.a20SuiteId}`, { method: 'DELETE' }).catch(() => {})
  if (created.a20EnvId) await api(`/tp/api/environments/${created.a20EnvId}`, { method: 'DELETE' }).catch(() => {})
  if (created.a22RunId)
    await api(`/tp/api/runs/${created.a22RunId}?deleteArtifacts=1`, { method: 'DELETE' }).catch(() => {})
  if (created.a22InterfaceId)
    await api(`/tp/api/interfaces/${created.a22InterfaceId}`, { method: 'DELETE' }).catch(() => {})
  for (const archiveId of created.fArchiveIds)
    await api(`/tp/api/source/archives/${archiveId}`, { method: 'DELETE' }).catch(() => {})
  for (const folderId of created.fFolderIds)
    await api(`/tp/api/knowledge/folders/${folderId}`, { method: 'DELETE' }).catch(() => {})
  for (const moduleId of created.fModuleIds)
    await api(`/tp/api/function-modules/${moduleId}`, { method: 'DELETE' }).catch(() => {})
  for (const docId of created.fDocIds) await api(`/tp/api/docs/${docId}`, { method: 'DELETE' }).catch(() => {})
  if (created.a19CopySuiteId)
    await api(`/tp/api/suites/${created.a19CopySuiteId}`, { method: 'DELETE' }).catch(() => {})
  if (created.a19SuiteId) await api(`/tp/api/suites/${created.a19SuiteId}`, { method: 'DELETE' }).catch(() => {})
  for (const scenarioId of created.a19ScenarioIds)
    await api(`/tp/api/scenarios/${scenarioId}`, { method: 'DELETE' }).catch(() => {})
  if (created.a19InterfaceId)
    await api(`/tp/api/interfaces/${created.a19InterfaceId}`, { method: 'DELETE' }).catch(() => {})
  if (created.dbId) await api(`/tp/api/db/connections/${created.dbId}`, { method: 'DELETE' }).catch(() => {})
  if (created.offlineDbId)
    await api(`/tp/api/db/connections/${created.offlineDbId}`, { method: 'DELETE' }).catch(() => {})
  await browser.close().catch(() => {})
  stubServer.close()
  try {
    fs.unlinkSync(dbFile)
  } catch {
    /* ignore */
  }
  try {
    fs.unlinkSync(offlineDbFile)
  } catch {
    /* ignore */
  }
  for (const tempFile of [fParityZipPath, fParityZipSource]) {
    if (!tempFile) continue
    try {
      fs.unlinkSync(tempFile)
    } catch {
      /* ignore */
    }
  }
}
