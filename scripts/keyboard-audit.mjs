/**
 * 键盘焦点回归（Playwright，真实宿主；只创建并清理一条临时缺陷）：
 * 打开「新建缺陷」抽屉与「删除缺陷」确认框，验证初始聚焦、背景 inert、
 * Tab / Shift+Tab 循环与 Escape 关闭后的焦点还原（#181）。
 *
 * 运行：pnpm audit:keyboard
 * 或：node scripts/keyboard-audit.mjs --host-log /tmp/tp-audit/host-7801.log
 * 前置：真实审计宿主已启动且本机可用 Chrome；临时缺陷以 KEYBOARD_A11Y_ 为前缀，结束后删除。
 */
import fs from 'node:fs'
import { chromium } from 'playwright-core'
import { filterExternalHostConsoleErrors } from './dsh-bootstrap.mjs'

const args = process.argv.slice(2)
const getArg = (name, fallback = '') => {
  const i = args.indexOf(`--${name}`)
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback
}

const BASE = getArg('base', 'http://127.0.0.1:7801')
const HOST_LOG = getArg('host-log', '/tmp/tp-audit/host-7801.log')
const TITLE_PREFIX = 'KEYBOARD_A11Y_'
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

const token = resolveToken()
const targetUrl = new URL(BASE)
if (token) targetUrl.searchParams.set('token', token)

function assert(condition, message) {
  if (!condition) throw new Error(`Assertion failed: ${message}`)
}

const browser = await chromium.launch({ channel: 'chrome', headless: true })
const page = await browser.newPage({ viewport: { width: 1600, height: 944 } })
const pageErrors = []
const consoleErrors = []
let workspaceId = ''
page.on('pageerror', (error) => pageErrors.push(error.message))
page.on('console', (message) => {
  if (message.type() === 'error' && !/Failed to load resource: net::ERR_/.test(message.text()))
    consoleErrors.push(message.text())
})
page.on('request', (request) => {
  const header = request.headers()['x-tp-workspace']
  if (header && !workspaceId) workspaceId = header
})

async function enterTestPilot() {
  await page.goto(targetUrl.toString(), { waitUntil: 'domcontentloaded' }).catch(() => {})
  await sleep(3500)
  for (let attempt = 0; attempt < 8; attempt += 1) {
    if (await page.locator('.tp-content').count()) return true
    const direct = page.locator('button').filter({ hasText: 'TestPilot' }).first()
    if ((await direct.count()) > 0 && (await direct.isVisible().catch(() => false))) {
      await direct.click({ timeout: 5000 }).catch(() => {})
      await sleep(1200)
      if (await page.locator('.tp-content').count()) return true
    }
    const more = page.locator('button').filter({ hasText: /^更多/ }).first()
    if ((await more.count()) > 0 && (await more.isVisible().catch(() => false))) {
      await more.click().catch(() => {})
      await sleep(600)
      const item = page.getByText('TestPilot', { exact: true }).last()
      if ((await item.count()) > 0) {
        await item.click({ timeout: 5000 }).catch(() => {})
        await sleep(1400)
        if (await page.locator('.tp-content').count()) return true
      }
    }
    await sleep(600)
  }
  return false
}

async function api(path, { method = 'GET', body } = {}) {
  const boot = await page.evaluate(async () => {
    const response = await fetch('/tp/api/bootstrap', { mode: 'cors', credentials: 'same-origin' })
    return { status: response.status, data: await response.json() }
  })
  assert(boot.status === 200 && boot.data?.token && boot.data?.uiNonce, '无法从已登录页面获取 API 凭据')
  assert(workspaceId, '未能从页面请求观察到当前测试工作区')
  const response = await fetch(`${BASE}${path}`, {
    method,
    headers: {
      'content-type': 'application/json',
      'x-tp-token': boot.data.token,
      'x-tp-ui-nonce': boot.data.uiNonce,
      'x-tp-workspace': workspaceId,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const text = await response.text()
  let data
  try {
    data = JSON.parse(text)
  } catch {
    data = text
  }
  if (!response.ok)
    throw new Error(
      `${method} ${path} -> ${response.status}: ${typeof data === 'string' ? data : JSON.stringify(data)}`,
    )
  return data
}

/** 与实现同口径的可见可聚焦候选，用于验证一次 Tab 循环恰好走遍且回到起点。 */
async function inspectDialog(selector) {
  return await page.evaluate((selector) => {
    const dialog = document.querySelector(selector)
    if (!dialog) return null
    const focusableSelector =
      'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
    const focusables = Array.from(dialog.querySelectorAll(focusableSelector)).filter(
      (el) => el.getAttribute('aria-hidden') !== 'true' && (el.offsetParent !== null || el.getClientRects().length > 0),
    )
    const active = document.activeElement
    return {
      title: dialog.getAttribute('aria-label') || '',
      role: dialog.getAttribute('role') || '',
      ariaModal: dialog.getAttribute('aria-modal') || '',
      activeTag: active?.tagName || '',
      activeText: (
        active?.textContent ||
        active?.getAttribute('aria-label') ||
        active?.getAttribute('placeholder') ||
        ''
      )
        .trim()
        .slice(0, 60),
      activeIsClose: Boolean(active?.classList?.contains('tp-dialog-close')),
      activeInDialog: Boolean(dialog.contains(active)),
      activeIndex: focusables.indexOf(active),
      focusableCount: focusables.length,
      inertCount: document.querySelectorAll('[inert]').length,
      dialogCount: Array.from(document.querySelectorAll('[role="dialog"]')).filter(
        (el) => el.getClientRects().length > 0,
      ).length,
    }
  }, selector)
}

async function assertKeyboardLoop(selector, label) {
  const start = await inspectDialog(selector)
  assert(
    start && start.dialogCount >= 1 && start.ariaModal === 'true' && start.role === 'dialog',
    `${label} 不是已打开的 aria-modal dialog`,
  )
  assert(start.activeInDialog && start.activeIndex >= 0, `${label} 打开后 activeElement 应位于弹层内`)
  assert(!start.activeIsClose, `${label} 初始聚焦应优先落在首个表单字段/操作按钮，而不是关闭按钮`)
  assert(start.focusableCount >= 3, `${label} 可聚焦控件不足：${start.focusableCount}`)

  let active = start
  const visited = new Set([active.activeIndex])
  for (let i = 1; i <= start.focusableCount; i += 1) {
    await page.keyboard.press('Tab')
    active = await inspectDialog(selector)
    assert(
      active && active.activeInDialog && active.activeIndex >= 0,
      `${label} Tab 第 ${i} 次后焦点逃逸到背景：${JSON.stringify(active)}`,
    )
    visited.add(active.activeIndex)
  }
  assert(active.activeIndex === start.activeIndex, `${label} Tab × ${start.focusableCount} 后应回到初始焦点`)
  assert(
    visited.size === start.focusableCount,
    `${label} Tab 循环未覆盖全部 ${start.focusableCount} 个可聚焦控件：${JSON.stringify([...visited])}`,
  )

  // 初始焦点通常是第二个可聚焦控件（第一个是右上角关闭按钮）。先反向走回第一个，
  // 再验证 Shift+Tab 回绕到末尾、Tab 再回绕到第一个，最后回到初始焦点。
  let backward = await inspectDialog(selector)
  while (backward.activeIndex > 0) {
    await page.keyboard.press('Shift+Tab')
    const previous = await inspectDialog(selector)
    assert(previous.activeInDialog && previous.activeIndex === backward.activeIndex - 1, `${label} 反向 Tab 顺序异常`)
    backward = previous
  }
  await page.keyboard.press('Shift+Tab')
  backward = await inspectDialog(selector)
  assert(
    backward.activeInDialog && backward.activeIndex === start.focusableCount - 1,
    `${label} Shift+Tab 在第一个控件应回绕到最后一个可聚焦控件`,
  )
  await page.keyboard.press('Tab')
  const forward = await inspectDialog(selector)
  assert(forward.activeInDialog && forward.activeIndex === 0, `${label} 末尾 Tab 应回绕到第一个可聚焦控件`)
  for (let i = 0; i < start.activeIndex; i += 1) await page.keyboard.press('Tab')
  const reset = await inspectDialog(selector)
  assert(reset.activeIndex === start.activeIndex, `${label} 反向回绕后未能回到初始焦点`)
  return start
}

let createdId = ''
try {
  assert(await enterTestPilot(), '未能进入 TestPilot 面板（请确认宿主已启动、token 有效）')
  for (let i = 0; i < 20 && !workspaceId; i += 1) await sleep(200)
  const title = `${TITLE_PREFIX}${Date.now().toString(36)}`
  const seeded = await api('/tp/api/defects', {
    method: 'POST',
    body: { title, severity: 'normal', status: 'open', description: '键盘焦点回归临时缺陷（脚本结束自动清理）' },
  })
  createdId = seeded?.item?.id || ''
  assert(createdId, '无法创建键盘回归临时缺陷')
  console.log(`✓ 已创建临时缺陷 ${createdId}`)

  await page.locator('.tp-topnav button', { hasText: '缺陷管理' }).first().click()
  await sleep(350)
  await page.locator('.tp-subnav button', { hasText: '缺陷列表' }).first().click()
  const search = page.locator('input[placeholder*="搜索缺陷编号或标题"]').first()
  await search.waitFor({ state: 'visible', timeout: 10000 })
  await search.fill(title)
  const row = page.locator('tbody tr', { hasText: title }).first()
  await row.waitFor({ state: 'visible', timeout: 10000 })

  const baseline = await page.evaluate(() => document.querySelectorAll('[inert]').length)

  // 1) 抽屉：键盘打开「新建缺陷」，初始聚焦标题输入框 → Tab/Shift+Tab 循环 → Esc 还原。
  const newButton = page.locator('.tp-content button', { hasText: '新建缺陷' }).first()
  await newButton.focus()
  await page.evaluate(() => {
    window.__keyboardAuditTrigger = document.activeElement
  })
  await page.keyboard.press('Enter')
  await page.locator('.tp-drawer').waitFor({ state: 'visible', timeout: 5000 })
  await sleep(200)
  const drawer = await assertKeyboardLoop('.tp-drawer', '新建缺陷抽屉')
  assert(drawer.title === '新建缺陷', `抽屉标题不符：${drawer.title}`)
  assert(drawer.activeTag === 'INPUT', `新建抽屉初始聚焦应是标题输入框，实际 ${drawer.activeTag}`)
  assert(drawer.inertCount > baseline, '抽屉打开时背景未设置 inert')
  await page.keyboard.press('Escape')
  await page.locator('.tp-drawer').waitFor({ state: 'hidden', timeout: 5000 })
  await sleep(150)
  const drawerClosed = await page.evaluate(() => ({
    restored: document.activeElement === window.__keyboardAuditTrigger,
    label: (document.activeElement?.textContent || '').trim(),
    inertCount: document.querySelectorAll('[inert]').length,
  }))
  assert(
    drawerClosed.restored && drawerClosed.label === '新建缺陷',
    `Escape 关闭抽屉后焦点未回到“新建缺陷”触发按钮：${JSON.stringify(drawerClosed)}`,
  )
  assert(drawerClosed.inertCount === baseline, '抽屉关闭后背景 inert 未恢复')
  console.log('✓ 抽屉：打开→初始聚焦→Tab/Shift+Tab 循环→Esc 还原触发元素，背景 inert 恢复')

  // 2) 模态：打开编辑抽屉，再从抽屉内点「删除缺陷」开确认框（不确认，不落库）。
  const editButton = row.locator('button', { hasText: '编辑' }).first()
  await editButton.focus()
  await page.evaluate(() => {
    window.__keyboardAuditEditTrigger = document.activeElement
  })
  await page.keyboard.press('Enter')
  await page.locator('.tp-drawer').waitFor({ state: 'visible', timeout: 5000 })
  await sleep(200)
  const drawerBeforeModal = await inspectDialog('.tp-drawer')
  assert(
    drawerBeforeModal.activeInDialog && drawerBeforeModal.inertCount > baseline,
    '编辑抽屉打开后未聚焦或未隔离背景',
  )
  const deleteButton = page.locator('.tp-drawer button', { hasText: '删除缺陷' }).first()
  await deleteButton.focus()
  await page.evaluate(() => {
    window.__keyboardAuditDeleteTrigger = document.activeElement
  })
  await page.keyboard.press('Enter')
  await page.locator('.tp-modal').waitFor({ state: 'visible', timeout: 5000 })
  await sleep(200)
  const modal = await assertKeyboardLoop('.tp-modal', '删除缺陷确认模态')
  assert(modal.title === '删除缺陷', `确认框标题不符：${modal.title}`)
  assert(
    modal.activeTag === 'BUTTON' && modal.activeText === '取消',
    `确认框初始聚焦应是“取消”按钮，实际 ${modal.activeTag}/${modal.activeText}`,
  )
  assert(modal.inertCount > drawerBeforeModal.inertCount, '确认框打开时下层抽屉未设置 inert')
  await page.keyboard.press('Escape')
  await page.locator('.tp-modal').waitFor({ state: 'hidden', timeout: 5000 })
  await sleep(150)
  const modalClosed = await page.evaluate(() => ({
    restored: document.activeElement === window.__keyboardAuditDeleteTrigger,
    label: (document.activeElement?.textContent || '').trim(),
    drawerVisible: Boolean(document.querySelector('.tp-drawer')?.getClientRects().length),
    inertCount: document.querySelectorAll('[inert]').length,
  }))
  assert(
    modalClosed.restored && modalClosed.label === '删除缺陷',
    `Escape 关闭确认框后焦点未回到“删除缺陷”触发按钮：${JSON.stringify(modalClosed)}`,
  )
  assert(
    modalClosed.drawerVisible && modalClosed.inertCount === drawerBeforeModal.inertCount,
    '确认框关闭后未保留编辑抽屉或未恢复下层 inert',
  )
  await page.keyboard.press('Escape')
  await page.locator('.tp-drawer').waitFor({ state: 'hidden', timeout: 5000 })
  await sleep(150)
  const editClosed = await page.evaluate(() => ({
    restored: document.activeElement === window.__keyboardAuditEditTrigger,
    label: (document.activeElement?.textContent || '').trim(),
    inertCount: document.querySelectorAll('[inert]').length,
  }))
  assert(
    editClosed.restored && editClosed.label === '编辑',
    `Escape 关闭编辑抽屉后焦点未回到“编辑”触发按钮：${JSON.stringify(editClosed)}`,
  )
  assert(editClosed.inertCount === baseline, '编辑抽屉关闭后背景 inert 未恢复')
  console.log('✓ 模态：打开→初始聚焦→Tab/Shift+Tab 循环→Esc 回“删除缺陷”→Esc 回“编辑”，嵌套 inert 分层恢复')

  // 3) InfoTip（#63）：页面主标题已移除多余 tooltip，切至「接口自动化 → 测试报告」验证面板 InfoTip。
  await page.locator('button.tp-topnav-item').filter({ hasText: '接口自动化' }).first().click()
  await sleep(400)
  await page.locator('.tp-subnav-item').filter({ hasText: '测试报告' }).first().click()
  await sleep(600)
  const tip = page.locator('.tp-content .tp-info-tip').first()
  await tip.waitFor({ state: 'visible', timeout: 5000 })
  const tipBefore = await tip.evaluate((el) => {
    const describedBy = el.getAttribute('aria-describedby') || ''
    const pop = describedBy ? document.getElementById(describedBy) : null
    return {
      tabIndex: el.tabIndex,
      describedBy,
      popText: pop?.textContent?.trim() || '',
      popRole: pop?.getAttribute('role') || '',
      opacity: pop ? getComputedStyle(pop).opacity : '',
    }
  })
  assert(tipBefore.tabIndex === 0, 'InfoTip 应可通过 Tab 聚焦')
  assert(
    tipBefore.describedBy && tipBefore.popRole === 'tooltip' && tipBefore.popText,
    'InfoTip aria-describedby 未指向真实 tooltip',
  )
  assert(tipBefore.opacity === '0', 'InfoTip 未聚焦时不应显示气泡')
  await tip.focus()
  await sleep(200)
  const tipFocused = await tip.evaluate((el) => {
    const pop = document.getElementById(el.getAttribute('aria-describedby') || '')
    return { focused: document.activeElement === el, opacity: pop ? getComputedStyle(pop).opacity : '' }
  })
  assert(tipFocused.focused && tipFocused.opacity === '1', `InfoTip 聚焦后未显示气泡：${JSON.stringify(tipFocused)}`)
  await page.keyboard.press('Escape')
  await sleep(200)
  const tipClosed = await tip.evaluate((el) => {
    const pop = document.getElementById(el.getAttribute('aria-describedby') || '')
    return { focused: document.activeElement === el, opacity: pop ? getComputedStyle(pop).opacity : '' }
  })
  assert(!tipClosed.focused && tipClosed.opacity === '0', `Escape 未关闭 InfoTip：${JSON.stringify(tipClosed)}`)
  console.log('✓ InfoTip：Tab 可聚焦、aria-describedby 关联 tooltip、聚焦显示、Esc 关闭')

  assert(pageErrors.length === 0, `浏览器页面异常：${pageErrors.join(' | ')}`)
  const unexpectedConsole = filterExternalHostConsoleErrors(consoleErrors)
  assert(unexpectedConsole.length === 0, `浏览器控制台错误：${unexpectedConsole.join(' | ')}`)
  console.log('✓ 键盘焦点回归通过（#181）')
} finally {
  if (createdId)
    await api(`/tp/api/defects/${encodeURIComponent(createdId)}`, { method: 'DELETE' }).catch((error) =>
      console.error(`清理临时缺陷失败：${error.message}`),
    )
  await browser.close().catch(() => {})
}
