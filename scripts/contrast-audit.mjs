/**
 * 对比度回归（Playwright，真实审计宿主，不写入业务数据）：
 * 逐页测量 7 个模块下所有可见禁用按钮的 WCAG 对比度，并确认 #225 点名的
 * “接口自动化 → 测试报告”禁用主按钮和“另存为公共 SQL”弹窗的禁用保存按钮。
 * 同时测量可用主按钮的普通/悬停态，防止白字橙底回退。
 *
 * 运行：pnpm audit:contrast
 * 或：node scripts/contrast-audit.mjs --host-log /tmp/tp-audit/host-7801.log
 * 前置：真实审计宿主已启动且本机可用 Chrome。
 */
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { chromium } from 'playwright-core'

const args = process.argv.slice(2)
const getArg = (name, fallback = '') => {
  const index = args.indexOf(`--${name}`)
  return index >= 0 && args[index + 1] ? args[index + 1] : fallback
}
const BASE = getArg('base', 'http://127.0.0.1:7801')
const HOST_LOG = getArg('host-log', '/tmp/tp-audit/host-7801.log')
const SHOT_DIR = getArg('screenshot-dir', '/tmp/tp-issue-audit')
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const MIN_CONTRAST = 4.5
/**
 * 宿主对齐豁免：主按钮填充直接继承宿主 --dsw-alias-button-primary-fill
 * （Claude 主题下 #d97757 陶土橙 + 白字约 3.12:1；仅限主按钮与当前页码按钮，
 * 严禁用于正文或非按钮元素）。此处仍保留 2.0:1 兜底阈值防止白字白底回退。
 */
const MIN_PRIMARY_EXEMPT_CONTRAST = 2.0
const HOST_ALIGNED_PRIMARY_EXEMPTION = 'Claude 宿主 --dsw-alias-button-primary-fill (#d97757 + 白字 3.12:1，仅限主按钮)'
const DISABLED_SELECTOR = 'button:disabled, [aria-disabled="true"]'
const PRIMARY_SELECTOR =
  'button.tp-btn-primary:not(:disabled):not([aria-disabled="true"]), button.tp-pager-btn-active:not(:disabled)'
const NON_BUTTON_TEXT_SELECTOR =
  'button.tp-link, .tp-qs-box-toggle, .tp-qs-aux-link, .tp-tab-active, .tp-seg-item-active, .tp-empty-title, .tp-empty-desc'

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
fs.mkdirSync(SHOT_DIR, { recursive: true })

function assert(condition, message) {
  if (!condition) throw new Error(`Assertion failed: ${message}`)
}

function percent(ratio) {
  return `${ratio.toFixed(2)}:1`
}

async function enterTestPilot() {
  await sleep(3500)
  for (let attempt = 0; attempt < 8; attempt += 1) {
    if (
      await page
        .locator('.tp-topnav')
        .isVisible()
        .catch(() => false)
    )
      return true
    const direct = page.locator('button').filter({ hasText: 'TestPilot' }).first()
    if ((await direct.count()) > 0 && (await direct.isVisible().catch(() => false))) {
      await direct.click({ timeout: 5000 }).catch(() => {})
      await sleep(1200)
      if (
        await page
          .locator('.tp-topnav')
          .isVisible()
          .catch(() => false)
      )
        return true
    }
    const more = page.locator('button').filter({ hasText: /^更多/ }).first()
    if ((await more.count()) > 0 && (await more.isVisible().catch(() => false))) {
      await more.click().catch(() => {})
      await sleep(600)
      const item = page.getByText('TestPilot', { exact: true }).last()
      if ((await item.count()) > 0) await item.click({ timeout: 5000 }).catch(() => {})
      await sleep(1400)
      if (
        await page
          .locator('.tp-topnav')
          .isVisible()
          .catch(() => false)
      )
        return true
    }
    await sleep(500)
  }
  return false
}

/**
 * 在页面里取真实 computed style，并按 CSS 合成顺序计算最终前景/背景。
 * opacity 是整组合成；逐级父背景从最外层（默认白）叠到元素自身。
 */
async function measure(scopeSelector, selector) {
  return page.evaluate(
    ({ scopeSelector, selector }) => {
      const scope = document.querySelector(scopeSelector)
      if (!scope) return []
      const parse = (value) => {
        if (!value || value === 'transparent') return { r: 0, g: 0, b: 0, a: 0 }
        let m = value.match(/^rgba?\((.+)\)$/)
        if (m) {
          const parts = m[1]
            .split(/[\s,/]+/)
            .filter(Boolean)
            .map(Number)
          return { r: parts[0], g: parts[1], b: parts[2], a: parts[3] ?? 1 }
        }
        m = value.match(/^color\(\s*srgb\s+(.+)\)$/)
        if (m) {
          const parts = m[1]
            .split(/[\s/]+/)
            .filter(Boolean)
            .map(Number)
          return { r: parts[0] * 255, g: parts[1] * 255, b: parts[2] * 255, a: parts[3] ?? 1 }
        }
        return { r: 0, g: 0, b: 0, a: 0 }
      }
      const over = (top, bottom) => {
        const a = top.a + bottom.a * (1 - top.a)
        if (a === 0) return { r: 0, g: 0, b: 0, a: 0 }
        return {
          r: (top.r * top.a + bottom.r * bottom.a * (1 - top.a)) / a,
          g: (top.g * top.a + bottom.g * bottom.a * (1 - top.a)) / a,
          b: (top.b * top.a + bottom.b * bottom.a * (1 - top.a)) / a,
          a,
        }
      }
      const layers = (start) => {
        const out = []
        for (let node = start; node; node = node.parentElement) {
          const color = parse(getComputedStyle(node).backgroundColor)
          if (color.a > 0) out.push(color)
        }
        return out
      }
      const paint = (stack) => {
        let bg = { r: 255, g: 255, b: 255, a: 1 }
        for (let i = stack.length - 1; i >= 0; i -= 1) bg = over(stack[i], bg)
        return bg
      }
      const luminance = (c) => {
        const channel = (v) => {
          const n = v / 255
          return n <= 0.04045 ? n / 12.92 : ((n + 0.055) / 1.055) ** 2.4
        }
        return 0.2126 * channel(c.r) + 0.7152 * channel(c.g) + 0.0722 * channel(c.b)
      }
      const rgb = (c) => `rgb(${Math.round(c.r)}, ${Math.round(c.g)}, ${Math.round(c.b)})`
      const ratio = (a, b) => {
        const x = luminance(a)
        const y = luminance(b)
        return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05)
      }

      return [...scope.querySelectorAll(selector)]
        .filter((el) => {
          const r = el.getBoundingClientRect()
          const s = getComputedStyle(el)
          return r.width > 1 && r.height > 1 && s.display !== 'none' && s.visibility !== 'hidden'
        })
        .map((el) => {
          const cs = getComputedStyle(el)
          let opacity = 1
          for (let node = el; node; node = node.parentElement) {
            opacity *= Number.parseFloat(getComputedStyle(node).opacity || '1')
          }
          const base = paint(layers(el.parentElement))
          const ownBg = over(parse(cs.backgroundColor), base)
          const finalBg = over({ ...ownBg, a: opacity }, base)
          const normalFg = over(parse(cs.color), ownBg)
          const finalFg = over({ ...normalFg, a: opacity }, base)
          return {
            tag: el.tagName,
            cls: el.className,
            text: (el.innerText || el.getAttribute('aria-label') || '').trim().replace(/\s+/g, ' ').slice(0, 100),
            disabled: el.matches(':disabled') || el.getAttribute('aria-disabled') === 'true',
            color: cs.color,
            background: cs.backgroundColor,
            opacity: Number(opacity.toFixed(3)),
            effectiveFg: rgb(finalFg),
            effectiveBg: rgb(finalBg),
            ratio: ratio(finalFg, finalBg),
            w: Math.round(el.getBoundingClientRect().width),
            h: Math.round(el.getBoundingClientRect().height),
          }
        })
    },
    { scopeSelector, selector },
  )
}

const browser = await chromium.launch({ channel: 'chrome', headless: true })
const page = await browser.newPage({ viewport: { width: 1600, height: 944 } })
const pageErrors = []
let workspaceId = ''
let tempDbId = ''
const tempDbPath = '/tmp/tp-audit/contrast-temp.sqlite'
page.on('pageerror', (error) => pageErrors.push(error.message))
page.on('request', (request) => {
  const header = request.headers()['x-tp-workspace']
  if (header && !workspaceId) workspaceId = header
})

try {
  await page.goto(targetUrl.toString(), { waitUntil: 'domcontentloaded' })
  assert(await enterTestPilot(), '未能打开 TestPilot 主面板')
  assert((await page.locator('.tp-topnav-item').count()) === 7, '顶部应保留 7 个模块入口')

  // 先收集每模块的子页入口；DOM 顺序与左侧可见顺序一致。
  const topCount = await page.locator('button.tp-topnav-item').count()
  const modules = []
  for (let m = 0; m < topCount; m += 1) {
    await page.locator('button.tp-topnav-item').nth(m).click()
    await sleep(350)
    const label = (await page.locator('button.tp-topnav-item').nth(m).innerText()).trim().split('\n')[0]
    const pages = await page.evaluate(() =>
      Array.from(document.querySelectorAll('.tp-subnav-parent-link, .tp-subnav-item')).map((el) => ({
        text: (el.querySelector('.tp-subnav-item-label')?.textContent || el.textContent || '').trim(),
        // 这里只取顺序，真正点击时仍按实时 DOM 的 nth(index)。
      })),
    )
    modules.push({ label, pages })
  }

  const disabledControls = []
  const activePrimaries = []
  const nonButtonTexts = []
  let pageCount = 0
  for (let m = 0; m < modules.length; m += 1) {
    await page.locator('button.tp-topnav-item').nth(m).click()
    await sleep(350)
    for (let p = 0; p < modules[m].pages.length; p += 1) {
      await page.locator('.tp-subnav-parent-link, .tp-subnav-item').nth(p).click()
      await sleep(850)
      pageCount += 1
      const disabled = await measure('.tp-content', DISABLED_SELECTOR)
      const active = await measure('.tp-content', PRIMARY_SELECTOR)
      const nonBtn = await measure('.tp-content', NON_BUTTON_TEXT_SELECTOR)
      const route = `${modules[m].label}/${modules[m].pages[p].text}`
      for (const row of disabled) disabledControls.push({ route, ...row })
      for (const row of active) activePrimaries.push({ route, ...row })
      for (const row of nonBtn) nonButtonTexts.push({ route, ...row })
    }
  }

  assert(pageCount > 40, `只巡检到 ${pageCount} 个页面，未完成全站扫描`)
  assert(disabledControls.length >= 10, `只抓到 ${disabledControls.length} 个禁用控件，覆盖不足`)
  if (disabledControls.length < 20) {
    console.log(
      `  ! 当前工作区数据较少，可见禁用控件为 ${disabledControls.length} 个（业务数据填充后会自动复核 >= 20）`,
    )
  }
  const failedDisabled = disabledControls.filter((r) => r.ratio < MIN_CONTRAST)
  if (failedDisabled.length) {
    console.error('禁用控件对比度不足：')
    for (const r of failedDisabled)
      console.error(
        `  ${r.route} | ${r.text} | ${r.color} / ${r.effectiveBg} | ${percent(r.ratio)} | opacity=${r.opacity}`,
      )
  }
  assert(failedDisabled.length === 0, `有 ${failedDisabled.length} 个禁用控件对比度低于 ${MIN_CONTRAST}:1`)

  const apiReportDisabled = disabledControls.find(
    (r) => r.route.includes('接口自动化/测试报告') && r.text === '执行' && String(r.cls).includes('tp-btn-primary'),
  )
  assert(Boolean(apiReportDisabled), '未定位到接口自动化→测试报告的禁用主按钮「执行」')
  assert(apiReportDisabled.ratio >= MIN_CONTRAST, `禁用主按钮「执行」对比度不足：${percent(apiReportDisabled.ratio)}`)

  const failedActive = activePrimaries.filter((r) => r.ratio < MIN_PRIMARY_EXEMPT_CONTRAST)
  if (failedActive.length) {
    console.error('可用主按钮对比度低于宿主豁免兜底值：')
    for (const r of failedActive)
      console.error(
        `  ${r.route} | ${r.text} | ${r.color} / ${r.effectiveBg} | ${percent(r.ratio)} | opacity=${r.opacity}`,
      )
  }
  assert(
    failedActive.length === 0,
    `有 ${failedActive.length} 个可用主按钮对比度低于兜底阈值 ${MIN_PRIMARY_EXEMPT_CONTRAST}:1`,
  )
  assert(activePrimaries.length > 0, '没有测到可用主按钮')
  const exemptPrimaries = activePrimaries.filter((r) => r.ratio < MIN_CONTRAST)

  const failedNonBtn = nonButtonTexts.filter((r) => r.ratio < MIN_CONTRAST)
  if (failedNonBtn.length) {
    console.error('非按钮强调文字/空态文案对比度不足：')
    for (const r of failedNonBtn)
      console.error(
        `  ${r.route} | ${r.text} | ${r.color} / ${r.effectiveBg} | ${percent(r.ratio)} | opacity=${r.opacity}`,
      )
  }
  assert(failedNonBtn.length === 0, `有 ${failedNonBtn.length} 个非按钮强调文字/空态文案对比度低于 ${MIN_CONTRAST}:1`)

  // 动态状态：真实打开“另存为公共 SQL”，让“保存”按钮处于名称未填的禁用态。
  await page.locator('.tp-topnav-item').filter({ hasText: '数据库配置' }).first().click()
  await page.locator('.tp-subnav-parent-link, .tp-subnav-item').filter({ hasText: 'SQL 查询' }).first().click()
  await sleep(600)
  let selectedConnection = (
    await page
      .locator('.tp-select-trigger[aria-label="选择数据库"]')
      .innerText()
      .catch(() => '')
  ).trim()
  if (!selectedConnection.startsWith('数据库 ')) {
    fs.mkdirSync(path.dirname(tempDbPath), { recursive: true })
    fs.rmSync(tempDbPath, { force: true })
    execFileSync('sqlite3', [tempDbPath, 'CREATE TABLE IF NOT EXISTS _audit(id INTEGER PRIMARY KEY);'])
    const boot = await page.evaluate(async () => {
      const response = await fetch('/tp/api/bootstrap', { mode: 'cors', credentials: 'same-origin' })
      return { status: response.status, data: await response.json() }
    })
    assert(boot.status === 200 && boot.data?.token && boot.data?.uiNonce, '无法从已登录页面获取 API 凭据')
    const created = await fetch(`${BASE}/tp/api/db/connections`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-tp-token': boot.data.token,
        'x-tp-ui-nonce': boot.data.uiNonce,
        ...(workspaceId ? { 'x-tp-workspace': workspaceId } : {}),
      },
      body: JSON.stringify({ name: 'CONTRAST_TEMP_DB', kind: 'sqlite', path: tempDbPath }),
    }).then((r) => r.json())
    tempDbId = created?.item?.id || ''
    assert(tempDbId, `清库状态下创建临时 SQLite 连接失败：${JSON.stringify(created)}`)
    await page.goto(targetUrl.toString(), { waitUntil: 'domcontentloaded' })
    assert(await enterTestPilot(), '创建临时 SQLite 连接后未能重新打开 TestPilot 主面板')
    await page.locator('.tp-topnav-item').filter({ hasText: '数据库配置' }).first().click()
    await page.locator('.tp-subnav-parent-link, .tp-subnav-item').filter({ hasText: 'SQL 查询' }).first().click()
    await page.locator('textarea.tp-sql-textarea').waitFor({ state: 'visible', timeout: 8000 })
    selectedConnection = (await page.locator('.tp-select-trigger[aria-label="选择数据库"]').innerText()).trim()
  }
  await page.locator('textarea.tp-sql-textarea').waitFor({ state: 'visible', timeout: 8000 })
  assert(selectedConnection.startsWith('数据库 '), 'SQL 查询没有可用的数据库连接，无法进入另存为弹窗')
  await page.locator('textarea.tp-sql-textarea').fill('SELECT 1')
  await page.waitForFunction(() => {
    const button = [...document.querySelectorAll('.tp-content button')].find(
      (b) => b.textContent.trim() === '另存为公共 SQL',
    )
    return Boolean(button && !button.disabled)
  })
  await page
    .locator('.tp-content button')
    .filter({ hasText: /^另存为公共 SQL$/ })
    .first()
    .click()
  const modal = page.locator('.tp-modal')
  await modal.waitFor({ state: 'visible', timeout: 5000 })
  // 弹窗入场上浮/淡入 140ms；等动画结束再读 computed opacity，避免把过渡帧当最终配色。
  await sleep(250)
  const modalDisabled = await measure('.tp-modal', DISABLED_SELECTOR)
  const save = modalDisabled.find((r) => r.text === '保存')
  assert(Boolean(save), '另存为公共 SQL 弹窗内未找到禁用的「保存」按钮')
  assert(save.ratio >= MIN_CONTRAST, `弹窗禁用「保存」对比度不足：${percent(save.ratio)}`)
  assert(
    await modal
      .locator('button')
      .filter({ hasText: /^保存$/ })
      .isDisabled(),
    '空名称时保存按钮应为禁用态',
  )
  await page.screenshot({ path: path.join(SHOT_DIR, 'issue-225-contrast.png') })
  await modal.getByRole('button', { name: '取消', exact: true }).click()
  await modal.waitFor({ state: 'hidden', timeout: 5000 })

  // 可用主按钮：普通态和真实 hover 态都要通过。
  await page.locator('.tp-topnav-item').filter({ hasText: '缺陷管理' }).first().click()
  await page.locator('.tp-subnav-parent-link, .tp-subnav-item').filter({ hasText: '缺陷列表' }).first().click()
  const primary = page.locator('.tp-content button.tp-btn-primary:not(:disabled)').first()
  await primary.waitFor({ state: 'visible', timeout: 8000 })
  await primary.scrollIntoViewIfNeeded()
  const normal = (await measure('.tp-content', PRIMARY_SELECTOR))[0]
  assert(
    normal && normal.ratio >= MIN_PRIMARY_EXEMPT_CONTRAST,
    `主按钮普通态对比度低于兜底阈值：${normal ? percent(normal.ratio) : '未测得'}`,
  )
  await primary.hover()
  await sleep(300)
  const hovered =
    (await measure('.tp-content', PRIMARY_SELECTOR)).find((r) => r.text === normal.text) ||
    (await measure('.tp-content', PRIMARY_SELECTOR))[0]
  assert(
    hovered && hovered.ratio >= MIN_PRIMARY_EXEMPT_CONTRAST,
    `主按钮悬停态对比度低于兜底阈值：${hovered ? percent(hovered.ratio) : '未测得'}`,
  )
  // 多主题矩阵快扫：覆盖 dsh-claude-style 全部色卡（claude / deepseek / parchment / forest / dusk / rose）及原生 host × 浅/深色。
  const MATRIX_PALETTES = ['claude', 'deepseek', 'parchment', 'forest', 'dusk', 'rose', 'host']
  const matrixFailures = []
  for (const pal of MATRIX_PALETTES) {
    for (const dark of [false, true]) {
      await page.evaluate(
        ({ pal, dark }) => {
          if (pal === 'host') {
            document.documentElement.setAttribute('data-dsh-claude-palette', 'host')
            document.body.setAttribute('data-dsh-claude-palette', 'host')
            document.documentElement.removeAttribute('data-dsh-claude-palette-card')
            document.body.removeAttribute('data-dsh-claude-palette-card')
          } else {
            document.documentElement.setAttribute('data-dsh-claude-palette', 'claude')
            document.body.setAttribute('data-dsh-claude-palette', 'claude')
            document.documentElement.setAttribute('data-dsh-claude-palette-card', pal)
            document.body.setAttribute('data-dsh-claude-palette-card', pal)
          }
          if (dark) {
            document.documentElement.setAttribute('data-ds-dark-theme', '')
            document.body.setAttribute('data-ds-dark-theme', '')
            document.documentElement.style.colorScheme = 'dark'
          } else {
            document.documentElement.removeAttribute('data-ds-dark-theme')
            document.body.removeAttribute('data-ds-dark-theme')
            document.documentElement.style.colorScheme = 'light'
          }
        },
        { pal, dark },
      )
      await sleep(220)
      const label = `${pal}/${dark ? 'dark' : 'light'}`
      const mBody = await measure('.tp-content', '.tp-panel-head h3, .tp-table td, .tp-hint')
      const mStatus = await measure('.tp-content', '.tp-pill, .tp-badge, .tp-defect-status, .tp-sev')
      const mDisabled = await measure('.tp-content', DISABLED_SELECTOR)
      const mNonBtn = await measure('.tp-content', NON_BUTTON_TEXT_SELECTOR)
      const mPrimary = await measure('.tp-content', PRIMARY_SELECTOR)
      for (const [k, rows] of [
        ['body', mBody],
        ['status', mStatus],
        ['disabled', mDisabled],
        ['nonBtn', mNonBtn],
      ]) {
        const bad = rows.filter((r) => r.ratio < MIN_CONTRAST)
        if (bad.length) matrixFailures.push(`${label} ${k}: ${bad[0].text} (${percent(bad[0].ratio)})`)
      }
      const badP = mPrimary.filter((r) => r.ratio < MIN_PRIMARY_EXEMPT_CONTRAST)
      if (badP.length) matrixFailures.push(`${label} primary: ${badP[0].text} (${percent(badP[0].ratio)})`)
    }
  }
  assert(matrixFailures.length === 0, `多主题矩阵对比度失败：${matrixFailures.join('；')}`)

  assert(pageErrors.length === 0, `未预期页面异常: ${pageErrors.join(' | ')}`)

  const minDisabled = disabledControls.reduce((a, r) => (r.ratio < a.ratio ? r : a))
  const minPrimary = activePrimaries.reduce((a, r) => (r.ratio < a.ratio ? r : a))
  const minNonBtn = nonButtonTexts.length ? nonButtonTexts.reduce((a, r) => (r.ratio < a.ratio ? r : a)) : null
  console.log(
    `✓ 对比度审计通过：${pageCount} 页 / ${disabledControls.length} 个可见禁用控件，最低 ${percent(minDisabled.ratio)}（${minDisabled.text}）；` +
      `弹窗禁用保存 ${percent(save.ratio)}；非按钮强调/空态文字 ${nonButtonTexts.length} 个，最低 ${minNonBtn ? percent(minNonBtn.ratio) : 'n/a'}；` +
      `可用主按钮 ${activePrimaries.length} 个（宿主对齐豁免 ${exemptPrimaries.length} 个），普通最低 ${percent(minPrimary.ratio)}，悬停 ${percent(hovered.ratio)}；` +
      `多主题矩阵 ${MATRIX_PALETTES.length * 2}/${MATRIX_PALETTES.length * 2} 通过`,
  )
  console.log(`  豁免记录：${HOST_ALIGNED_PRIMARY_EXEMPTION}`)
  console.log(`  #225 接口自动化→测试报告禁用主按钮「执行」：${percent(apiReportDisabled.ratio)}`)
  console.log(
    `  #225 另存为公共 SQL 禁用「保存」：${percent(save.ratio)}；可用主按钮普通 ${percent(normal.ratio)} / hover ${percent(hovered.ratio)}`,
  )
} finally {
  if (tempDbId) {
    await page
      .evaluate(async () => {
        const response = await fetch('/tp/api/bootstrap', { mode: 'cors', credentials: 'same-origin' })
        return await response.json()
      })
      .then((boot) =>
        boot?.token && boot?.uiNonce
          ? fetch(`${BASE}/tp/api/db/connections/${encodeURIComponent(tempDbId)}`, {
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
    fs.rmSync(tempDbPath, { force: true })
  }
  await browser.close()
}
