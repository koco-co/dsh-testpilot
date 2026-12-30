/**
 * 窄屏回归自检：真实宿主内逐页扫描各档视口的内容区横向溢出。
 *
 * 门槛：任一所测页面在任一视口出现「可见元素超出内容区右缘」「内容区自身横向滚动」
 * 「文档级横向滚动」「表格未被 .tp-table-scroll 包裹」「1280px 宽顶栏导航文字丢失」
 * 「每屏可见实心主按钮超过 1 个」「按钮文字逐字竖排」「极窄屏顶栏选择器截断/重叠」或「窄屏卡片行高超过 120px /
 * 前 20 行总高超过 2600px」即判失败（退出码 1）。
 *
 * 用法：
 *   pnpm audit:ui                          # 三套验收窗口：桌面 1600×944（DSH 收起）/ 移动 402×874 / 移动 350×874（子菜单收起）
 *   pnpm audit:narrow                      # 自动从 /tmp/tp-audit/host-7801.log 读取 token
 *   node scripts/narrow-audit.mjs --token <token> --base http://127.0.0.1:7801
 *   node scripts/narrow-audit.mjs --presets desktop,mobile,mobile402 --shots /tmp/tp-audit/ui
 *   node scripts/narrow-audit.mjs --widths 1440,1280,1024,900,768 --shots /tmp/tp-audit/narrow/fail
 *   node scripts/narrow-audit.mjs --json /tmp/tp-audit/narrow/report.json --host-log /tmp/tp-audit/host-7801.log
 *
 * 前置：真实宿主已启动（`dsh qa-audit --port 7801 --no-open`），且本机可用 Chrome。
 * 说明：脚本只做只读巡检，不写入宿主数据；页面枚举按顶部模块与子菜单顺序动态获取。
 * 韧性：并行开发时客户端 bundle 可能在巡检中途被重新构建（页面换新 rev 并重载），
 *       脚本检测到面板丢失或导航失联会自动重建页面上下文并重试当前页面；
 *       资源加载类控制台噪声（404 / ERR_INCOMPLETE_CHUNKED_ENCODING 等）单独统计，
 *       只有脚本异常与页面 JS 报错才计入失败，避免并行构建造成的假失败。
 */
import fs from 'node:fs'
import path from 'node:path'
import { chromium } from 'playwright-core'
import { filterExternalHostConsoleErrors } from './dsh-bootstrap.mjs'

const args = process.argv.slice(2)
const getArg = (name, fallback = '') => {
  const i = args.indexOf(`--${name}`)
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback
}

const BASE = getArg('base', 'http://127.0.0.1:7801')
const HOST_LOG = getArg('host-log', '/tmp/tp-audit/host-7801.log')
const WIDTHS = getArg('widths', '1440,1280,1024,960,900,860,820,768,700')
  .split(',')
  .map((v) => Number.parseInt(v.trim(), 10))
  .filter((v) => v > 0)
const HEIGHT = Number.parseInt(getArg('height', '900'), 10)
const SHOTS = getArg('shots', '')
const JSON_OUT = getArg('json', '')
const PRESETS = getArg('presets', '')
  .split(',')
  .map((v) => v.trim())
  .filter(Boolean)
const PRESET_SPECS = {
  // 桌面：DSH 侧边栏收起为图标轨道，插件子菜单保持展开；内容区约 1315px。
  desktop: { width: 1600, height: 944, subnav: 'expanded', label: '桌面 1600×944' },
  mobile402: { width: 402, height: 874, subnav: 'collapsed', label: '移动 402×874' },
  // 移动：DSH 轨道 + 插件子菜单均收起；按内容区 350px 等价宽度执行（402 窗口减约 52px 轨道）。
  mobile: { width: 350, height: 874, subnav: 'collapsed', label: '移动 402×874 / 内容区 350px' },
}
for (const name of PRESETS) {
  if (!PRESET_SPECS[name]) fail(`未知的验收窗口预设：${name}（可选 desktop,mobile,mobile402）`)
}

function resolveToken() {
  const explicit = getArg('token', process.env.TP_AUDIT_TOKEN || '')
  if (explicit) return explicit
  try {
    const log = fs.readFileSync(HOST_LOG, 'utf8')
    const hits = [...log.matchAll(/token=([A-Za-z0-9_-]+)/g)]
    if (hits.length) return hits[hits.length - 1][1]
  } catch {
    /* 忽略：没有日志时按无 token 访问 */
  }
  return ''
}

let currentToken = resolveToken()
const explicitToken = Boolean(getArg('token', process.env.TP_AUDIT_TOKEN || ''))
function buildTarget() {
  const url = new URL(BASE)
  if (currentToken) url.searchParams.set('token', currentToken)
  return url.toString()
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

function fail(message) {
  console.error(`✗ ${message}`)
  process.exit(1)
}

const browser = await chromium.launch({ channel: 'chrome', headless: true })
const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } })
const consoleErrors = []
page.on('console', (msg) => {
  if (msg.type() === 'error') consoleErrors.push(msg.text())
})
page.on('pageerror', (err) => consoleErrors.push(`pageerror: ${err.message}`))

// 并行会话重新构建客户端时，插件 bundle 的 rev 会变化，运行中的页面会在下次请求时换新 bundle。
let bundleRev = ''
let rebuilds = 0
let revChanges = 0
page.on('request', (request) => {
  const hit = request.url().match(/client\.js[^?]*[?&]rev=([0-9a-f]+)/)
  if (!hit) return
  if (bundleRev && bundleRev !== hit[1]) {
    revChanges += 1
    if (revChanges <= 3) console.log(`  ! 检测到客户端 bundle 变更 ${bundleRev} → ${hit[1]}`)
  }
  bundleRev = hit[1]
})

const hasPanel = async () => (await page.locator('.tp-content').count()) > 0

async function enterPlatform() {
  const direct = page.locator('button').filter({ hasText: 'TestPilot' }).first()
  if ((await direct.count()) > 0) {
    await direct.click({ timeout: 8000 }).catch(() => {})
    await sleep(1400)
    if (await hasPanel()) return true
  }
  const more = page.locator('button').filter({ hasText: /^更多/ }).first()
  if ((await more.count()) > 0) {
    await more.click().catch(() => {})
    await sleep(700)
    const item = page.getByText('TestPilot', { exact: true }).last()
    if ((await item.count()) > 0) {
      await item.click().catch(() => {})
      await sleep(1600)
    }
  }
  return hasPanel()
}

const FREEZE = '*,*::before,*::after{animation:none!important;transition:none!important}'

async function boot() {
  await page.goto(buildTarget(), { waitUntil: 'domcontentloaded' }).catch(() => {})
  await sleep(4000)
  let entered = false
  for (let attempt = 0; attempt < 4 && !entered; attempt += 1) {
    entered = await enterPlatform()
    if (!entered) await sleep(800)
  }
  if (entered) await page.addStyleTag({ content: FREEZE }).catch(() => {})
  return entered
}

/** 面板上下文失效（bundle 重建 / 客户端重载 / 宿主重启）时重建：原地重进 → 整页刷新重进。 */
async function recoverPanel(reason) {
  rebuilds += 1
  console.warn(`  ! 页面上下文失效（${reason}），正在重建…`)
  if (!explicitToken) {
    const fresh = resolveToken()
    if (fresh && fresh !== currentToken) {
      currentToken = fresh
      console.log('  ! 宿主 token 已刷新（宿主可能已重启），按新地址重新导航')
      await page.goto(buildTarget(), { waitUntil: 'domcontentloaded' }).catch(() => {})
      await sleep(3500)
    }
  }
  for (let attempt = 0; attempt < 3; attempt += 1) {
    if (await hasPanel()) return true
    if (attempt > 0) await page.reload({ waitUntil: 'domcontentloaded', timeout: 20000 }).catch(() => {})
    await sleep(2500)
    if (await enterPlatform()) {
      await page.addStyleTag({ content: FREEZE }).catch(() => {})
      return true
    }
  }
  return hasPanel()
}

if (!(await boot())) fail('未能进入「TestPilot」面板：请确认宿主已启动且 token 正确')

/** 顶部模块按钮数量与各模块下的子菜单条目（在 1600 宽下枚举，保证标签与顺序稳定）。 */
const moduleCount = await page.locator('button.tp-topnav-item').count()
if (!moduleCount) fail('未找到顶部模块导航（.tp-topnav-item）')

const modules = []
for (let m = 0; m < moduleCount; m += 1) {
  await page.locator('button.tp-topnav-item').nth(m).click()
  await sleep(500)
  const moduleLabel = await page.evaluate((index) => {
    const btn = document.querySelectorAll('button.tp-topnav-item')[index]
    return btn ? btn.textContent?.trim() || btn.getAttribute('aria-label') || `模块${index + 1}` : `模块${index + 1}`
  }, m)
  const pages = await page.evaluate(() =>
    Array.from(document.querySelectorAll('.tp-subnav-parent-link, .tp-subnav-item')).map((el) => ({
      label:
        el.querySelector('.tp-subnav-item-label')?.textContent?.trim() ||
        el.getAttribute('title') ||
        el.textContent?.trim() ||
        '页面',
    })),
  )
  modules.push({ label: moduleLabel, pages })
}

const totalPages = modules.reduce((sum, m) => sum + m.pages.length, 0)
if (!totalPages) fail('未枚举到任何子页面（.tp-subnav-item / .tp-subnav-parent-link）')
if (PRESETS.length) {
  console.log(`验收窗口巡检：${moduleCount} 个模块 / ${totalPages} 个页面 × ${PRESETS.length} 套窗口`)
} else {
  console.log(`窄屏巡检：${moduleCount} 个模块 / ${totalPages} 个页面 × ${WIDTHS.length} 档视口`)
}

const NAV = '.tp-subnav-parent-link, .tp-subnav-item, .tp-subnav-rail-item'

function overflows() {
  const content = document.querySelector('.tp-content')
  if (!content) return { error: 'content missing' }
  const cr = content.getBoundingClientRect()
  const issues = []
  const near = (a, b) => Math.abs(a - b) < 1.5
  for (const el of content.querySelectorAll('*')) {
    const cs = getComputedStyle(el)
    if (cs.display === 'none' || cs.visibility === 'hidden' || Number.parseFloat(cs.opacity) === 0) continue
    if (cs.position === 'fixed') continue
    const r = el.getBoundingClientRect()
    if (r.width < 1.5 || r.height < 1.5) continue
    if (r.right <= cr.right + 2) continue
    // 位于内容区内部的横向滚动容器中视为正常（宽表格等）
    let scroller = el.parentElement
    let insideScroller = false
    while (scroller && scroller !== content) {
      const s = getComputedStyle(scroller)
      if ((s.overflowX === 'auto' || s.overflowX === 'scroll') && scroller.scrollWidth > scroller.clientWidth + 1) {
        insideScroller = true
        break
      }
      scroller = scroller.parentElement
    }
    if (insideScroller) continue
    if (near(r.right, cr.right + 2)) continue
    issues.push({
      selector: `${el.tagName.toLowerCase()}${el.classList.length ? '.' + Array.from(el.classList).join('.') : ''}`,
      text: (el.textContent || '').trim().slice(0, 40),
      overflow: Math.round(r.right - cr.right),
    })
  }
  const tables = Array.from(content.querySelectorAll('table'))
  const unwrapped = tables.filter((t) => !t.closest('.tp-table-scroll')).length
  // #185：xs 档把宽表降级为紧凑卡片后，列表密度也需要硬性阈值，不能只靠截图感觉。
  // 只统计确实渲染为卡片的可见数据行（空态/加载行没有 data-tp-narrow 单元格）。
  const listCards = []
  const listCardViolations = []
  // 仅 xs 档真正应用卡片排版；md 档部分表格也会带 data-tp-cards 以放宽行内换行，
  // 但仍是普通表格，不能套用卡片的 120px / 前 20 行阈值。
  const cardFrames =
    content.dataset.tpW === 'xs' ? Array.from(content.querySelectorAll('.tp-table-frame[data-tp-cards="1"]')) : []
  cardFrames.forEach((frame, frameIndex) => {
    const frameStyle = getComputedStyle(frame)
    const frameRect = frame.getBoundingClientRect()
    if (
      frameStyle.display === 'none' ||
      frameStyle.visibility === 'hidden' ||
      frameRect.width < 1 ||
      frameRect.height < 1
    )
      return
    const rows = Array.from(frame.querySelectorAll('table.tp-table tbody > tr')).filter((row) => {
      const style = getComputedStyle(row)
      const rect = row.getBoundingClientRect()
      return (
        style.display !== 'none' &&
        style.visibility !== 'hidden' &&
        rect.height >= 1 &&
        Boolean(row.querySelector('td[data-tp-narrow]'))
      )
    })
    if (!rows.length) return
    const rowRects = rows.map((row) => row.getBoundingClientRect())
    const maxRowHeight = Math.max(...rowRects.map((rect) => rect.height))
    const worstIndex = rowRects.findIndex((rect) => rect.height === maxRowHeight)
    const worstRow = rows[worstIndex]
    const worstCells = Array.from(worstRow.children)
      .filter((cell) => getComputedStyle(cell).display !== 'none')
      .map((cell) => {
        const rect = cell.getBoundingClientRect()
        const style = getComputedStyle(cell)
        return {
          kind: cell.getAttribute('data-tp-narrow') || cell.getAttribute('data-tp-cell') || '',
          text: (cell.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 80),
          width: Math.round(rect.width),
          height: Math.round(rect.height),
          top: Math.round(rect.top - rowRects[worstIndex].top),
          order: style.order,
          flex: style.flex,
        }
      })
    const first20Rect =
      rows.length >= 20
        ? (() => {
            const first = rowRects.slice(0, 20)
            return Math.max(...first.map((rect) => rect.bottom)) - Math.min(...first.map((rect) => rect.top))
          })()
        : null
    listCards.push({
      frameIndex,
      rowCount: rows.length,
      maxRowHeight: Math.round(maxRowHeight),
      first20Height: first20Rect === null ? null : Math.round(first20Rect),
      worstRow: {
        text: (worstRow.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 120),
        height: Math.round(rowRects[worstIndex].height),
        cells: worstCells,
      },
    })
    const tall = rows.filter((_, index) => rowRects[index].height > 120.5)
    if (tall.length) {
      const worst = Math.max(...tall.map((row) => row.getBoundingClientRect().height))
      listCardViolations.push(`表格 ${frameIndex + 1} 有 ${tall.length} 行超过 120px（最高 ${Math.round(worst)}px）`)
    }
    if (first20Rect !== null && first20Rect > 2600.5) {
      listCardViolations.push(`表格 ${frameIndex + 1} 前 20 行总高 ${Math.round(first20Rect)}px 超过 2600px`)
    }
  })

  // #129：桌面宽度（>=1280）下顶部模块导航不得丢失文字标签（退化为仅图标）。
  const topnavMissingLabels = []
  if (window.innerWidth >= 1280) {
    const navButtons = Array.from(document.querySelectorAll('button.tp-topnav-item'))
    for (let index = 0; index < navButtons.length; index += 1) {
      const btn = navButtons[index]
      const bcs = getComputedStyle(btn)
      if (bcs.display === 'none' || bcs.visibility === 'hidden') continue
      const br = btn.getBoundingClientRect()
      if (br.width < 2 || br.height < 2) continue
      const label = btn.querySelector('.tp-topnav-label')
      const lcs = label ? getComputedStyle(label) : null
      const lr = label ? label.getBoundingClientRect() : null
      const text = (label?.textContent || '').trim()
      if (!label || !lcs || lcs.display === 'none' || lcs.visibility === 'hidden' || !lr || lr.width < 4 || !text) {
        topnavMissingLabels.push(btn.getAttribute('aria-label') || `模块${index + 1}`)
      }
    }
  }

  // #141：常规操作按钮不得因 flex 挤压出现逐字竖排。
  const verticalButtons = []
  const btnNodes = document.querySelectorAll(
    '.tp-content button.tp-btn, .tp-content button.tp-qs-box-toggle, .tp-content .tp-panel-head button, .tp-content .tp-table-actions button',
  )
  for (const btn of btnNodes) {
    const cs = getComputedStyle(btn)
    if (cs.display === 'none' || cs.visibility === 'hidden' || Number.parseFloat(cs.opacity) === 0) continue
    const r = btn.getBoundingClientRect()
    if (r.width < 2 || r.height < 2) continue
    const text = (btn.textContent || '').replace(/\s+/g, '').trim()
    if (text.length < 2) continue
    const hasBlockChild = Array.from(btn.children).some((child) => getComputedStyle(child).display === 'block')
    if (hasBlockChild) continue
    const fontSize = Number.parseFloat(cs.fontSize) || 13
    const rawLineHeight = Number.parseFloat(cs.lineHeight)
    const lineHeight = Number.isFinite(rawLineHeight) ? rawLineHeight : fontSize * 1.4
    const tallThreshold = Math.max(lineHeight * 2.2, 46)
    if (r.height > tallThreshold && (r.width < Math.max(fontSize * 3.5, 48) || r.height > r.width * 1.15)) {
      verticalButtons.push({
        selector: `${btn.tagName.toLowerCase()}${btn.classList.length ? '.' + Array.from(btn.classList).join('.') : ''}`,
        text: text.slice(0, 24),
        width: Math.round(r.width),
        height: Math.round(r.height),
      })
    }
  }

  // #140：极窄屏顶栏模块 / 子页面选择器可读宽度与无重叠校验。
  const modPicker = document.querySelector('[data-tp-mobile-picker="module"]')
  const pagePicker = document.querySelector('[data-tp-mobile-picker="page"]')
  const mobileNav = Boolean(modPicker && pagePicker)
  const mobilePickerIssues = []
  if (mobileNav && modPicker && pagePicker) {
    const mr = modPicker.getBoundingClientRect()
    const pr = pagePicker.getBoundingClientRect()
    if (mr.width < 56 || mr.height < 20)
      mobilePickerIssues.push(`模块选择器过窄或不可见（${Math.round(mr.width)}×${Math.round(mr.height)}px）`)
    if (pr.width < 56 || pr.height < 20)
      mobilePickerIssues.push(`子页面选择器过窄或不可见（${Math.round(pr.width)}×${Math.round(pr.height)}px）`)
    if (mr.right > pr.left + 1) mobilePickerIssues.push(`模块与子页面选择器重叠（${Math.round(mr.right - pr.left)}px）`)
    const topBar = document.querySelector('.tp-workbench-top')
    if (topBar && topBar.scrollWidth > topBar.clientWidth + 2) {
      mobilePickerIssues.push(`顶栏横向溢出 +${Math.round(topBar.scrollWidth - topBar.clientWidth)}px`)
    }
  }

  // #183：每个视图只允许一个实心主按钮（页面级 CTA）；批量操作、行内动作使用次级按钮。
  const primaryButtons = Array.from(content.querySelectorAll('button.tp-btn-primary'))
    .filter((btn) => {
      const cs = getComputedStyle(btn)
      if (cs.display === 'none' || cs.visibility === 'hidden' || Number.parseFloat(cs.opacity) === 0) return false
      const r = btn.getBoundingClientRect()
      return r.width > 1 && r.height > 1
    })
    .map((btn) => ({
      text: (btn.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 32),
      disabled: Boolean(btn.disabled),
    }))

  return {
    contentWidth: Math.round(cr.width),
    tier: content.dataset.tpW || null,
    // 极窄内容区（<706px）应不保留常驻子菜单，由顶栏「模块 / 子页面」选择器替代（#91 / #95）。
    subnavWidth: Math.round(document.querySelector('.tp-subnav')?.getBoundingClientRect().width || 0),
    moduleWidth: Math.round(document.querySelector('.tp-module')?.getBoundingClientRect().width || 0),
    mobileNav,
    contentOverflowX: Math.round(content.scrollWidth - content.clientWidth),
    docOverflowX: Math.round(document.documentElement.scrollWidth - document.documentElement.clientWidth),
    issues: issues.slice(0, 8),
    tables: tables.length,
    unwrappedTables: unwrapped,
    listCards: listCards.slice(0, 20),
    listCardViolations: listCardViolations.slice(0, 8),
    topnavMissingLabels,
    verticalButtons: verticalButtons.slice(0, 8),
    mobilePickerIssues,
    primaryButtonCount: primaryButtons.length,
    primaryButtons: primaryButtons.slice(0, 8),
  }
}

async function setViewport(width, height) {
  try {
    await page.setViewportSize({ width, height })
  } catch {
    await recoverPanel(`调整视口到 ${width}px 失败`)
    await page.setViewportSize({ width, height }).catch(() => {})
  }
  await sleep(320)
}

async function subnavState() {
  return page.evaluate(() => {
    // 新导航结构：展开态有完整子菜单（.tp-subnav），收起态由图标栏（.tp-subnav-rail）承接。
    if (document.querySelector('.tp-subnav:not(.tp-subnav-rail)')) return 'expanded'
    if (document.querySelector('.tp-subnav-rail')) return 'collapsed'
    // 极窄窗口会把插件子菜单折成顶部下拉，此时两种侧栏都不存在，按已收起处理。
    return window.innerWidth <= 520 ? 'collapsed' : 'expanded'
  })
}

async function setSubnav(desired) {
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const state = await subnavState()
    if (state === desired) return true
    const action =
      desired === 'expanded'
        ? page.locator('.tp-subnav-rail-btn[title="展开侧边栏"]').first()
        : page.locator('.tp-subnav-toggle').first()
    const button =
      (await action.count()) > 0
        ? action
        : desired === 'expanded'
          ? page.locator('.tp-subnav-rail-btn').first()
          : page.locator('.tp-subnav-rail-btn[title="收起导航"]').first()
    if ((await button.count()) === 0) return false
    await button.click({ timeout: 4000 }).catch(() => {})
    await sleep(480)
  }
  return (await subnavState()) === desired
}

/** 桌面预设要求 DSH 侧边栏收起。用内容区宽度判定（子菜单已展开时：1315 收起 / 1091 展开）。 */
async function setDshCollapsed() {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const width = await page.evaluate(() =>
      Math.round(document.querySelector('.tp-content')?.getBoundingClientRect().width || 0),
    )
    if (width >= 1250) return true
    const toggle = page.locator('button[aria-label="收起侧边栏"]:not(.tp-subnav-toggle)').first()
    if ((await toggle.count()) === 0) return false
    await toggle.click({ timeout: 4000 }).catch(() => {})
    await sleep(600)
  }
  return (
    page.evaluate(() => Math.round(document.querySelector('.tp-content')?.getBoundingClientRect().width || 0)) >= 1250
  )
}

function isBad(result) {
  return (
    (result.contentOverflowX || 0) > 1 ||
    (result.docOverflowX || 0) > 1 ||
    (result.unwrappedTables || 0) > 0 ||
    (result.issues || []).length > 0 ||
    (result.topnavMissingLabels || []).length > 0 ||
    (result.verticalButtons || []).length > 0 ||
    (result.mobilePickerIssues || []).length > 0 ||
    (result.listCardViolations || []).length > 0 ||
    (result.primaryButtonCount || 0) > 1
  )
}

async function shot(spec, m, p) {
  if (!SHOTS) return
  fs.mkdirSync(SHOTS, { recursive: true })
  const file = path.join(SHOTS, `${spec.name}-${m}-${p}.png`)
  await page.screenshot({ path: file }).catch(() => {})
}

const failures = []
const records = []
let currentModule = -1

/**
 * 三套验收窗口逐页巡检：先常规页面导航，再分别量桌面（DSH 收起 + 子菜单展开）
 * 与移动（子菜单收起 + 402px / 350px 内容区等价宽度）。每页都出图，便于人工复核。
 */
async function runPresets() {
  const specs = PRESETS.map((name) => ({ name, ...PRESET_SPECS[name] }))
  process.on('unhandledRejection', (error) => {
    console.error('未处理的 Promise 拒绝：', error)
  })
  process.on('uncaughtException', (error) => {
    console.error('未捕获异常：', error)
  })
  await setViewport(1600, 944)
  if (!(await setSubnav('expanded'))) console.warn('  ! 未能展开插件子菜单')
  if (!(await setDshCollapsed())) console.warn('  ! 未能收起 DSH 侧边栏，桌面档可能仍含 280px 侧边栏')

  // #129 专项检查：1280×900 桌面宽度下所有顶部模块导航标签必须完整可见。
  await setViewport(1280, 900)
  await sleep(280)
  const check1280 = await page.evaluate(overflows)
  const entry1280 = {
    preset: 'desktop-1280',
    presetLabel: '1280×900 顶栏导航检查',
    width: 1280,
    height: 900,
    module: '全局顶栏',
    page: '1280 宽导航文字',
    ...check1280,
  }
  records.push(entry1280)
  if (isBad(entry1280)) failures.push(entry1280)
  await setViewport(1600, 944)
  await sleep(200)

  for (let m = 0; m < modules.length; m += 1) {
    for (let p = 0; p < modules[m].pages.length; p += 1) {
      let done = false
      let lastError = ''
      console.log(`  → [${m}.${p}] ${modules[m].label} / ${modules[m].pages[p].label}`)
      for (let attempt = 0; attempt < 2 && !done; attempt += 1) {
        try {
          if ((await page.locator('.tp-content').count()) === 0 && !(await recoverPanel('预设巡检前丢失面板'))) {
            throw new Error('panel missing')
          }
          if (currentModule !== m) {
            await page.locator('button.tp-topnav-item').nth(m).click({ timeout: 8000 })
            await sleep(420)
            currentModule = m
          }
          await page.locator(NAV).nth(p).click({ timeout: 6000 })
          await sleep(260)

          for (const spec of specs) {
            if (spec.subnav === 'collapsed') {
              if (!(await setSubnav('collapsed'))) throw new Error('无法收起插件子菜单')
            } else {
              if (!(await setSubnav('expanded'))) throw new Error('无法展开插件子菜单')
              if (!(await setDshCollapsed())) throw new Error('无法收起 DSH 侧边栏')
            }
            await setViewport(spec.width, spec.height)
            await sleep(280)
            const measured = await page.evaluate(overflows)
            if (measured && measured.error) throw new Error(measured.error)
            const entry = {
              preset: spec.name,
              presetLabel: spec.label,
              width: spec.width,
              height: spec.height,
              module: modules[m].label,
              page: modules[m].pages[p].label,
              ...measured,
            }
            if (spec.subnav === 'collapsed') {
              // 移动档（内容区 350px）硬性断言：不得保留 65px 图标栏，内容区占满模块宽度，
              // 且必须提供带文字的模块 / 子页面选择器，保证页面切换始终可达。
              const navViolations = []
              if ((measured.subnavWidth || 0) > 0) navViolations.push(`子菜单/图标栏仍占 ${measured.subnavWidth}px`)
              if ((measured.contentWidth || 0) + 1 < (measured.moduleWidth || 0))
                navViolations.push(`内容区未占满模块宽度（${measured.contentWidth}/${measured.moduleWidth}）`)
              if (!measured.mobileNav) navViolations.push('缺少模块 / 子页面选择器')
              if (navViolations.length) entry.navViolations = navViolations
            }
            records.push(entry)
            await shot(spec, m, p)
            if (isBad(entry) || (entry.navViolations || []).length) failures.push(entry)
          }

          // 恢复到桌面导航形态，供下一页点击子菜单。
          await setViewport(1600, 944)
          if (!(await setSubnav('expanded'))) throw new Error('恢复桌面子菜单失败')
          if (!(await setDshCollapsed())) throw new Error('恢复桌面 DSH 侧边栏失败')
          done = true
        } catch (error) {
          lastError = error instanceof Error ? error.message.split('\n')[0] : String(error)
          await setViewport(1600, 944).catch(() => {})
          if (attempt === 0) {
            const recovered = await recoverPanel(lastError)
            currentModule = -1
            if (!recovered) break
          }
        }
      }
      if (!done) {
        failures.push({
          preset: 'presets',
          module: modules[m].label,
          page: modules[m].pages[p].label,
          error: lastError,
          issues: [],
        })
      }
    }
  }
}

if (PRESETS.length) {
  await runPresets()
} else {
  for (const width of WIDTHS) {
    try {
      await page.setViewportSize({ width, height: HEIGHT })
    } catch (_error) {
      await recoverPanel(`调整视口到 ${width}px 失败`)
      await page.setViewportSize({ width, height: HEIGHT }).catch(() => {})
    }
    await sleep(500)
    if ((await page.locator('.tp-content').count()) === 0) await recoverPanel(`@${width} 丢失面板`)
    currentModule = -1
    for (let m = 0; m < modules.length; m += 1) {
      for (let p = 0; p < modules[m].pages.length; p += 1) {
        let result = null
        let lastError = ''
        for (let attempt = 0; attempt < 2; attempt += 1) {
          try {
            // 先回到桌面宽度完成导航：窄档位（<=860）子菜单会收成图标栏 / 顶部选择器，
            // 直接在当前宽度点击子菜单会超时，导致巡检进入恢复循环（#84）。
            try {
              await page.setViewportSize({ width: 1600, height: HEIGHT })
              await sleep(160)
            } catch {
              await recoverPanel(`导航前恢复桌面宽度失败`)
            }
            if ((await page.locator('.tp-content').count()) === 0 && !(await recoverPanel('导航前丢失面板'))) {
              throw new Error('panel missing')
            }
            if (currentModule !== m) {
              await page.locator('button.tp-topnav-item').nth(m).click({ timeout: 8000 })
              await sleep(420)
              currentModule = m
            }
            await page.locator(NAV).nth(p).click({ timeout: 6000 })
            await sleep(240)
            try {
              await page.setViewportSize({ width, height: HEIGHT })
              await sleep(280)
            } catch {
              await recoverPanel(`导航后调整视口到 ${width}px 失败`)
            }
            const measured = await page.evaluate(overflows)
            if (measured && measured.error) throw new Error(measured.error)
            result = measured
            break
          } catch (error) {
            lastError = error instanceof Error ? error.message.split('\n')[0] : String(error)
            if (attempt === 0) {
              const recovered = await recoverPanel(lastError)
              currentModule = -1
              if (!recovered) break
            }
          }
        }
        if (!result) {
          failures.push({
            width,
            module: modules[m].label,
            page: modules[m].pages[p].label,
            error: lastError,
            issues: [],
          })
          continue
        }
        const entry = {
          width,
          module: modules[m].label,
          page: modules[m].pages[p].label,
          ...result,
        }
        records.push(entry)
        const bad = isBad(result)
        if (bad) {
          failures.push(entry)
          if (SHOTS) {
            fs.mkdirSync(SHOTS, { recursive: true })
            const file = path.join(SHOTS, `${width}-${m}-${p}.png`)
            await page.screenshot({ path: file }).catch(() => {})
          }
        }
      }
    }
  }
}

if (JSON_OUT) {
  fs.mkdirSync(path.dirname(JSON_OUT), { recursive: true })
  const cardRecords = records.flatMap((record) => record.listCards || [])
  const denseCardRecords = cardRecords.filter((card) => card.rowCount >= 20)
  const listCardSummary = {
    measuredTables: cardRecords.length,
    rows: cardRecords.reduce((sum, card) => sum + card.rowCount, 0),
    measuredDenseTables: denseCardRecords.length,
    maxRowHeight: cardRecords.length ? Math.max(...cardRecords.map((card) => card.maxRowHeight)) : null,
    maxFirst20Height: denseCardRecords.length
      ? Math.max(...denseCardRecords.map((card) => card.first20Height || 0))
      : null,
  }
  fs.writeFileSync(
    JSON_OUT,
    JSON.stringify(
      { generatedAt: new Date().toISOString(), records, failures, consoleErrors, listCardSummary },
      null,
      2,
    ),
  )
}

const ENV_NOISE = /favicon|ResizeObserver loop|Failed to load resource|net::ERR_|ERR_INCOMPLETE_CHUNKED_ENCODING/i
const hostFilteredConsole = filterExternalHostConsoleErrors(consoleErrors)
const hostSlotNoise = consoleErrors.length - hostFilteredConsole.length
const badConsole = hostFilteredConsole.filter((text) => !ENV_NOISE.test(text))
const resourceNoise = hostFilteredConsole.length - badConsole.length
console.log(
  `\n巡检页面 ${records.length} 次，失败 ${failures.length} 次${rebuilds ? `，上下文重建 ${rebuilds} 次` : ''}`,
)
for (const f of failures.slice(0, 20)) {
  if (f.error) {
    console.log(`  ✗ @${f.width} ${f.module}/${f.page} 导航/测量失败：${f.error}`)
    continue
  }
  console.log(
    `  ✗ @${f.preset || f.width} ${f.module}/${f.page} content=${f.contentWidth} ovf=${f.contentOverflowX} unwrapped=${f.unwrappedTables}`,
  )
  for (const issue of f.issues || [])
    console.log(`      ${issue.selector} +${issue.overflow}px ${issue.text ? `(${issue.text})` : ''}`)
  for (const violation of f.navViolations || []) console.log(`      导航断言失败：${violation}`)
  if ((f.topnavMissingLabels || []).length)
    console.log(`      1280 宽顶栏文字丢失：${f.topnavMissingLabels.join('、')}`)
  for (const btn of f.verticalButtons || [])
    console.log(`      按钮逐字竖排：${btn.selector} (${btn.text}) ${btn.width}×${btn.height}px`)
  for (const issue of f.mobilePickerIssues || []) console.log(`      窄屏选择器断言失败：${issue}`)
  for (const issue of f.listCardViolations || []) console.log(`      列表卡片密度断言失败：${issue}`)
  if ((f.primaryButtons || []).length > 1)
    console.log(
      `      主按钮超过 1 个：${f.primaryButtons.map((button) => `${button.text}${button.disabled ? '（禁用）' : ''}`).join(' / ')}`,
    )
}
const cardRecords = records.flatMap((record) => record.listCards || [])
if (cardRecords.length) {
  console.log(
    `列表卡片密度：${cardRecords.length} 张卡片表 / ${cardRecords.reduce((sum, card) => sum + card.rowCount, 0)} 行；最高行 ${Math.max(...cardRecords.map((card) => card.maxRowHeight))}px（上限 120px）；前 20 行最高 ${Math.max(...cardRecords.filter((card) => card.first20Height !== null).map((card) => card.first20Height))}px（上限 2600px）`,
  )
}
if (hostSlotNoise) console.log(`\n宿主外部插槽噪声（conversation.hero.headline，不计入失败）：${hostSlotNoise} 条`)
if (resourceNoise) console.log(`\n环境噪声（资源加载失败，不计入失败）：${resourceNoise} 条`)
if (badConsole.length) {
  console.log(`\n脚本/页面错误 ${badConsole.length} 条：`)
  for (const message of badConsole.slice(0, 5)) console.log(`  - ${message}`)
}

await browser.close()
if (failures.length || badConsole.length) process.exit(1)
console.log(
  '✓ 窄屏巡检通过：未发现横向溢出、未包裹表格、导航文字丢失、多主按钮、按钮竖排、窄屏选择器截断或卡片密度超限',
)
