/**
 * 交互级浏览器端到端回归测试（Playwright 真实宿主）：
 * 覆盖 3 条核心写路径：
 *   1. 接口分栏调试一键生成断言（InterfaceDrawer .tp-split-workbench -> 执行 -> + 断言）
 *   2. 三栏 SQL 工作台执行与导出（.tp-sql-workbench -> 查前20 -> 导出 CSV / 导出 JSON）
 *   3. 异步节点流 SSE 实时步骤渲染（ScenarioExecuteDrawer 勾选后台执行 -> EventSource -> 终态通过）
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

const args = process.argv.slice(2)
const getArg = (name, fallback = '') => {
  const i = args.indexOf(`--${name}`)
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback
}

const BASE = getArg('base', 'http://127.0.0.1:7801')
const HOST_LOG = getArg('host-log', '/tmp/tp-audit/host-7801.log')

function resolveToken() {
  const explicit = getArg('token', process.env.TP_AUDIT_TOKEN || '')
  if (explicit) return explicit
  try {
    const log = fs.readFileSync(HOST_LOG, 'utf8')
    const hits = [...log.matchAll(/token=([A-Za-z0-9_-]+)/g)]
    if (hits.length) return hits[hits.length - 1][1]
  } catch {
    /* ignore */
  }
  return ''
}

const WEB_TOKEN = resolveToken()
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
let activeWorkspaceId = ''

async function ensureTpToken() {
  if (tpToken) return tpToken
  const res = await fetch(`${BASE}/tp/api/bootstrap`, {
    headers: {
      'sec-fetch-site': 'same-origin',
      'sec-fetch-mode': 'cors',
      origin: BASE,
      referer: `${BASE}/`,
    },
  })
  const data = await res.json()
  if (!res.ok || !data?.token) {
    throw new Error(`GET /tp/api/bootstrap -> ${res.status}: ${JSON.stringify(data)}`)
  }
  tpToken = data.token
  tpUiNonce = typeof data.uiNonce === 'string' ? data.uiNonce : ''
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
  let data = null
  try {
    data = JSON.parse(text)
  } catch {
    data = text
  }
  if (!res.ok) {
    throw new Error(`${options.method || 'GET'} ${path} -> ${res.status}: ${typeof data === 'string' ? data : JSON.stringify(data)}`)
  }
  return data
}

function assert(cond, msg) {
  if (!cond) throw new Error(`Assertion failed: ${msg}`)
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
    setTimeout(() => {
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ ok: true, step: 'done' }))
    }, Math.max(20, Math.min(delay, 2000)))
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

// 2. 创建临时 SQLite 数据库
const dbFile = `/tmp/tp-e2e-sql-${process.pid}.db`
execFileSync('sqlite3', [
  dbFile,
  'CREATE TABLE e2e_users (id INTEGER PRIMARY KEY, name TEXT); INSERT INTO e2e_users VALUES (1, "Alice"), (2, "Bob");',
])
// 用于验证 SQL 工作台在连接离线时的错误可见性与重试入口（文件在保存连接后删除）。
const offlineDbFile = `/tmp/tp-e2e-sql-offline-${process.pid}.db`
execFileSync('sqlite3', [offlineDbFile, 'CREATE TABLE e2e_offline (id INTEGER PRIMARY KEY);'])

const created = { envId: '', ifaceId: '', dbId: '', scenarioId: '', offlineDbId: '' }
const consoleErrors = []
const expectedOfflineConsoleErrors = []
// 仅 E2E 7「离线连接错误可见性」窗口允许浏览器为预期 422 打出的资源加载日志；
// 其它任何时间、任何其它文案的 console error 仍全部计入零报错断言。
let allowExpected422 = false
const sseRequests = []
/** 真实 UI 当前选中的工作区（由插件请求头观察得到；创建测试资产必须落在同一工作区）。 */
let uiWorkspaceId = ''

const browser = await chromium.launch({ channel: 'chrome', headless: true })
const context = await browser.newContext({ viewport: { width: 1600, height: 944 }, acceptDownloads: true })
const page = await context.newPage()
page.on('console', (msg) => {
  if (msg.type() !== 'error') return
  const text = msg.text()
  if (allowExpected422 && text.includes('the server responded with a status of 422')) {
    expectedOfflineConsoleErrors.push(text)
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

  // 幂等清理可能残留的同名 E2E 资产（如上次进程被中断），避免 422 重名阻塞
  for (const ep of ['/tp/api/perf/scenarios', '/tp/api/webscripts', '/tp/api/scenarios', '/tp/api/db/connections', '/tp/api/interfaces', '/tp/api/environments']) {
    const list = await api(ep).catch(() => null)
    for (const item of list?.items || []) {
      if (typeof item?.name === 'string' && item.name.startsWith('E2E_')) {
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

  const webRes = await api('/tp/api/webscripts', {
    method: 'POST',
    body: JSON.stringify({
      name: 'E2E_WEB_ASYNC',
      description: 'E2E async Web SSE playback',
      source: "export default async function ({ page, baseUrl, step, assert }) {\n  await step('打开页面', async () => { await page.goto(baseUrl + '/e2e/page') })\n  await step('检查标题', async () => { assert((await page.textContent('#e2e-title'))?.includes('E2E Web Page')) })\n}\n",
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

  // 点击执行并等待响应区出现返回值与响应字段速采
  await drawer.locator('.tp-split-workbench button.tp-btn-primary', { hasText: '执行' }).click()
  await drawer.locator('.tp-split-workbench').locator('text=响应字段速采').first().waitFor({ state: 'visible', timeout: 10000 })
  await drawer.locator('.tp-split-workbench').locator('text=admin').first().waitFor({ state: 'visible', timeout: 10000 })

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
  assert(csvDownload.suggestedFilename().endsWith('.csv'), `unexpected CSV filename: ${csvDownload.suggestedFilename()}`)

  await page.locator('.tp-sql-workbench button', { hasText: '导出' }).first().click()
  const [jsonDownload] = await Promise.all([
    page.waitForEvent('download', { timeout: 10000 }),
    page.locator('[role="menuitem"]', { hasText: '导出 JSON' }).click(),
  ])
  assert(jsonDownload.suggestedFilename().endsWith('.json'), `unexpected JSON filename: ${jsonDownload.suggestedFilename()}`)
  console.log('✓ E2E 2: 三栏 SQL 工作台查表、渲染与 CSV/JSON 导出闭环通过')

  // ── 用例 3：异步节点流 SSE 实时步骤渲染 ──────────────────────────────
  await clickTopModule('接口自动化')
  await clickSubmenu('测试用例')
  const scRow = page.locator('tr', { hasText: 'E2E_SSE_SCENARIO' }).first()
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

  const scSsePromise = page.waitForRequest((req) => /\/tp\/api\/runs\/RUN-\d+\/events/.test(req.url()), { timeout: 10000 })
  await scDrawer.locator('button.tp-btn-primary', { hasText: '执行' }).click()

  // 等待页面后台执行队列出现并转为「通过」，且确认触发了 /tp/api/runs/RUN-.../events SSE 订阅
  const bgRunItem = page.locator('.tp-async-run-card, .tp-panel', { hasText: 'E2E_SSE_SCENARIO' }).first()
  await bgRunItem.waitFor({ state: 'visible', timeout: 10000 })
  await scSsePromise
  await scRow.locator('.tp-badge-passed, .tp-badge-confirmed', { hasText: '通过' }).first().waitFor({ state: 'visible', timeout: 15000 })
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
  const webSsePromise = page.waitForRequest((req) => /\/tp\/api\/runs\/RUN-\d+\/events/.test(req.url()), { timeout: 15000 })
  await webDrawer.locator('button.tp-btn-primary', { hasText: '后台执行' }).click()

  await clickSubmenu('测试报告')
  const webRunRow = page.locator('tr, .tp-async-run-card', { hasText: 'E2E_WEB_ASYNC' }).first()
  await webRunRow.waitFor({ state: 'visible', timeout: 15000 })
  await webSsePromise
  await page.locator('tr', { hasText: 'E2E_WEB_ASYNC' }).locator('.tp-badge-passed, .tp-badge-confirmed', { hasText: '通过' }).first().waitFor({ state: 'visible', timeout: 30000 })
  console.log(`✓ E2E 4: Web 脚本异步回放 SSE 步骤快照通过（新增 ${sseRequests.length - sseBeforeWeb} 条 EventSource 订阅）`)

  // ── 用例 5：压测实时指标曲线（SSE） ──────────────────────────────────
  const sseBeforePerf = sseRequests.length
  await clickTopModule('性能测试')
  await clickSubmenu('压测场景')
  const perfRow = page.locator('tr', { hasText: 'E2E_PERF_SSE' }).first()
  await perfRow.waitFor({ state: 'visible', timeout: 10000 })
  const perfSsePromise = page.waitForRequest((req) => /\/tp\/api\/runs\/RUN-\d+\/events/.test(req.url()), { timeout: 10000 })
  await perfRow.locator('button', { hasText: '开始压测' }).first().click()

  const perfDrawer = page.locator('.tp-drawer')
  await perfDrawer.waitFor({ state: 'visible', timeout: 10000 })
  await perfSsePromise
  await perfDrawer.locator('.tp-bars .tp-bar-col').first().waitFor({ state: 'visible', timeout: 20000 })
  console.log(`✓ E2E 5: 压测实时指标曲线 SSE 渲染通过（新增 ${sseRequests.length - sseBeforePerf} 条 EventSource 订阅）`)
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
  await page.locator('[data-testid="apk-drop-overlay"]', { hasText: '仅支持 .apk' }).waitFor({ state: 'visible', timeout: 5000 })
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
    assert(offlineErrorText.includes('无法连接') || offlineErrorText.includes('数据库'), `离线错误文案应可读，实际：${offlineErrorText}`)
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

  assert(consoleErrors.length === 0, `unexpected browser console errors:\n${consoleErrors.join('\n')}`)
  console.log('ALL E2E PASSED (0 console errors)')
} finally {
  // 清理测试数据
  if (created.perfId) await api(`/tp/api/perf/scenarios/${created.perfId}`, { method: 'DELETE' }).catch(() => {})
  if (created.webId) await api(`/tp/api/webscripts/${created.webId}`, { method: 'DELETE' }).catch(() => {})
  if (created.scenarioId) await api(`/tp/api/scenarios/${created.scenarioId}`, { method: 'DELETE' }).catch(() => {})
  if (created.ifaceId) await api(`/tp/api/interfaces/${created.ifaceId}`, { method: 'DELETE' }).catch(() => {})
  if (created.envId) await api(`/tp/api/environments/${created.envId}`, { method: 'DELETE' }).catch(() => {})
  if (created.dbId) await api(`/tp/api/db/connections/${created.dbId}`, { method: 'DELETE' }).catch(() => {})
  if (created.offlineDbId) await api(`/tp/api/db/connections/${created.offlineDbId}`, { method: 'DELETE' }).catch(() => {})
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
}
