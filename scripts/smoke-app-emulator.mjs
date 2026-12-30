/**
 * 一键式 Android 模拟器全链路冒烟脚本（#358）。
 *
 * 覆盖闭环：
 * 1. 工具链与已安装系统镜像探测 + 有 SDK 态改名 404（#116）+ 临时 AVD 创建/改名/删除（#107）
 * 2. AVD 无窗口启动（headless=true）→ 进入 sessions 与设备发现列表（#111 / #148）
 * 3. 实时画面（screen/stream）+ 触控/滑动/文本/音量±/退格/主页/返回/最近任务/横竖屏旋转 + 截屏留证（#43 / #149）
 * 4. 本地 APK 安装 + >1 MB Base64 拖拽上传安装 + 无效路径 4xx + 非 HTTPS 422 + HTTPS 下载取消（#147）
 * 5. Chrome 设备工作台内嵌手机框画面 + 录制人工操作并一键导出为 APP 用例（#34 / #148 / #186）
 * 6. Appium 4723 启动探活 + 真实模拟器脚本回放通过 + 服务停止（#193）
 * 7. AVD 停止与全量临时资产/进程自动清理（#111）
 *
 * 前置：
 * - 真实审计宿主已启动（`./scripts/audit-host.command`）
 * - 本机已通过 TestPilot 自管或 Android Studio 安装 Android SDK、至少 1 个系统镜像、1 个 AVD 及 Appium
 *
 * 用法：
 *   pnpm test:app:emulator
 *   node scripts/smoke-app-emulator.mjs --base http://127.0.0.1:7801 --avd Small_Phone
 *   node scripts/smoke-app-emulator.mjs --skip-ui
 */
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { bootstrapTpApi } from './dsh-bootstrap.mjs'

const args = process.argv.slice(2)
function getArg(name, fallback = '') {
  const idx = args.indexOf(`--${name}`)
  return idx >= 0 && args[idx + 1] && !args[idx + 1].startsWith('--') ? args[idx + 1] : fallback
}
const SKIP_UI = args.includes('--skip-ui')
const BASE = getArg('base', 'http://127.0.0.1:7801').replace(/\/$/, '')
const HOST_LOG = getArg('host-log', '/tmp/tp-audit/host-7801.log')
const PREFERRED_AVD = getArg('avd', 'Small_Phone')

function resolveWebToken() {
  const explicit = getArg('token', process.env.TP_AUDIT_TOKEN || process.env.WEB_TOKEN || '')
  if (explicit) return explicit.trim()
  if (existsSync(HOST_LOG)) {
    const text = readFileSync(HOST_LOG, 'utf8')
    const hits = [...text.matchAll(/token=([A-Za-z0-9_-]+)/g)]
    if (hits.length > 0) return hits[hits.length - 1][1]
  }
  return ''
}

function resolveTpToken() {
  const runtimePath = join(homedir(), '.cache', 'dsh-testpilot', 'runtime.json')
  if (!existsSync(runtimePath)) {
    throw new Error(`未找到 ${runtimePath}，请先运行 ./scripts/audit-host.command 启动审计宿主`)
  }
  const data = JSON.parse(readFileSync(runtimePath, 'utf8'))
  if (!data?.token) throw new Error(`${runtimePath} 缺少 token 字段`)
  return String(data.token)
}

function resolveApkPath() {
  const explicit = getArg('apk', process.env.TP_SMOKE_APK || '')
  if (explicit && existsSync(explicit)) return explicit
  const appiumSettingsApk = join(
    homedir(),
    '.dsh-testpilot',
    'appium',
    '.appium',
    'node_modules',
    'appium-uiautomator2-driver',
    'node_modules',
    'io.appium.settings',
    'apks',
    'settings_apk-debug.apk',
  )
  if (existsSync(appiumSettingsApk)) return appiumSettingsApk
  throw new Error('未找到可用于实测安装的 APK（请先一键安装 Appium 或通过 --apk <path> 指定）')
}

const WEB_TOKEN = resolveWebToken()
const APK_PATH = resolveApkPath()
const BOOT = await bootstrapTpApi(BASE, { webToken: WEB_TOKEN })
const TP_TOKEN = BOOT.token || resolveTpToken()
const AUTH_COOKIE = BOOT.cookie
const AUTH_UI_NONCE = BOOT.uiNonce || ''
const uiAuthHeaders = () => {
  const nonce = AUTH_UI_NONCE || cleanup.uiNonce
  return nonce ? { 'x-tp-ui-nonce': nonce, origin: BASE, referer: `${BASE}/` } : {}
}

async function api(path, opts = {}) {
  const res = await fetch(`${BASE}${path}`, {
    ...opts,
    headers: {
      'x-tp-token': TP_TOKEN,
      ...(AUTH_COOKIE ? { cookie: AUTH_COOKIE } : {}),
      'content-type': 'application/json',
      ...(opts.headers || {}),
    },
  })
  const text = await res.text()
  let data
  try {
    data = JSON.parse(text)
  } catch {
    data = { raw: text }
  }
  return { status: res.status, ok: res.ok, data }
}

async function pollJob(jobId, maxWaitMs = 180_000) {
  const start = Date.now()
  while (Date.now() - start < maxWaitMs) {
    const r = await api(`/tp/api/android/jobs/${encodeURIComponent(jobId)}`)
    assert.equal(r.status, 200, `pollJob ${jobId} 失败: ${JSON.stringify(r.data)}`)
    const job = r.data.job
    if (job.status === 'ready' || job.status === 'done' || job.status === 'succeeded') return job
    if (job.status === 'error' || job.status === 'failed' || job.status === 'canceled') {
      throw new Error(`Android 任务 ${jobId} 异常结束 (${job.status}): ${job.error || job.message}`)
    }
    await new Promise((resolve) => setTimeout(resolve, 1500))
  }
  throw new Error(`Android 任务 ${jobId} 超时（${maxWaitMs}ms）`)
}

const cleanup = {
  avdStarted: null,
  appiumStarted: false,
  tempAvds: [],
  tempDeviceId: null,
  tempScriptIds: [],
  tempProfileId: null,
  uiNonce: '',
  browser: null,
}

try {
  // ── 1. 工具链、镜像、有 SDK 态 404（#116）与 AVD 生命周期（#107） ──────────
  const tc = await api('/tp/api/android/toolchain')
  assert.equal(tc.status, 200, `toolchain 请求失败: ${tc.status}`)
  assert.equal(tc.data.toolchain?.java?.compatible, true, '本机 Java 版本不兼容，无法运行模拟器冒烟')

  const imgs = await api('/tp/api/android/images')
  assert.equal(imgs.status, 200, `images 请求失败: ${imgs.status}`)
  const installedImg = imgs.data.images?.installed?.[0]
  assert(installedImg, '未检测到已安装的 Android 系统镜像，请先在「环境与模拟」下载镜像')
  console.log(`✓ #107 工具链与系统镜像就绪: java=${tc.data.toolchain.java.version}, image=${installedImg.id}`)

  const avds0 = await api('/tp/api/android/avds')
  assert.equal(avds0.status, 200)
  assert.equal(avds0.data.avds?.sdkReady, true, 'Android SDK 未就绪 (sdkReady !== true)')

  const missRename = await api('/tp/api/android/avds/TP_Smoke_NonExistent_116', {
    method: 'PATCH',
    body: JSON.stringify({ name: 'TP_Smoke_NonExistent_116_New' }),
  })
  assert.equal(missRename.status, 404, `#116 sdkReady=true 时改名不存在 AVD 应返回 404，实际 ${missRename.status}`)
  console.log('✓ #116 有 SDK 态改名不存在 AVD 返回 404')

  const tmpName = 'TP_Smoke_AVD_Tmp'
  const tmpRenamed = 'TP_Smoke_AVD_Ren'
  await api(`/tp/api/android/avds/${tmpName}`, { method: 'DELETE' }).catch(() => {})
  await api(`/tp/api/android/avds/${tmpRenamed}`, { method: 'DELETE' }).catch(() => {})
  const createdAvd = await api('/tp/api/android/avds', {
    method: 'POST',
    body: JSON.stringify({
      name: tmpName,
      imageId: installedImg.id,
      deviceProfile: 'small_phone',
      ramMb: 2048,
      diskGb: 4,
    }),
  })
  assert.equal(createdAvd.status, 201, `创建临时 AVD 失败: ${JSON.stringify(createdAvd.data)}`)
  cleanup.tempAvds.push(tmpName)
  const renamedAvd = await api(`/tp/api/android/avds/${tmpName}`, {
    method: 'PATCH',
    body: JSON.stringify({ name: tmpRenamed }),
  })
  assert.equal(renamedAvd.status, 200, `改名临时 AVD 失败: ${JSON.stringify(renamedAvd.data)}`)
  cleanup.tempAvds = [tmpRenamed]
  const delAvd = await api(`/tp/api/android/avds/${tmpRenamed}`, { method: 'DELETE' })
  assert.equal(delAvd.status, 200, `删除临时 AVD 失败: ${JSON.stringify(delAvd.data)}`)
  cleanup.tempAvds = []
  console.log('✓ #107 临时 AVD 创建 → 改名 → 删除闭环通过')

  // ── 2. 无窗口启动 AVD 并验证会话与设备发现（#111 / #148） ──────────────────
  const avdList = avds0.data.avds.avds || []
  const targetAvd = avdList.find((a) => a.name === PREFERRED_AVD)?.name || avdList[0]?.name
  assert(targetAvd, '未找到可启动的 AVD，请先创建一个虚拟设备')
  console.log(`→ 正在无窗口启动 AVD ${targetAvd} (headless=true)...`)
  const startRes = await api(`/tp/api/android/avds/${encodeURIComponent(targetAvd)}/start`, {
    method: 'POST',
    body: JSON.stringify({ headless: true }),
  })
  assert.equal(startRes.status, 202, `启动 AVD 失败: ${JSON.stringify(startRes.data)}`)
  cleanup.avdStarted = targetAvd
  const startJob = await pollJob(startRes.data.job.id, 180_000)

  const sessRes = await api('/tp/api/android/sessions')
  assert.equal(sessRes.status, 200)
  const session = (sessRes.data.sessions || []).find((s) => (s.name || s.avdName) === targetAvd && s.serial)
  assert(session, `启动后未在 sessions 中找到 ${targetAvd}: ${JSON.stringify(sessRes.data)}`)
  const serial = session.serial

  const detectRes = await api('/tp/api/devices/detect')
  assert.equal(detectRes.status, 200)
  const detected = (detectRes.data.devices || detectRes.data.detected || []).some(
    (d) => d.serial === serial || d.udid === serial,
  )
  assert(detected, `设备发现列表未包含 ${serial}: ${JSON.stringify(detectRes.data)}`)
  console.log(`✓ #111/#148 无窗口 AVD ${targetAvd} 上线成功 (serial=${serial}, job=${startJob.status})`)

  // ── 3. 投屏画面、触控/按键/旋转与截屏留证（#43 / #149） ────────────────────
  const screen1 = await api(`/tp/api/android/screen?serial=${encodeURIComponent(serial)}`)
  assert.equal(screen1.status, 200, `获取画面失败: ${JSON.stringify(screen1.data)}`)
  assert(
    screen1.data.screen?.available === true &&
      typeof screen1.data.screen?.imageBase64 === 'string' &&
      screen1.data.screen.imageBase64.length > 100 &&
      screen1.data.screen.width > 0,
    `画面响应无效: ${JSON.stringify(screen1.data).slice(0, 300)}`,
  )
  const streamCap = await api('/tp/api/android/stream/status')
  assert.equal(streamCap.status, 200)

  for (const inputPayload of [
    {
      serial,
      action: 'tap',
      x: Math.round(screen1.data.screen.width / 2),
      y: Math.round(screen1.data.screen.height / 2),
    },
    { serial, action: 'swipe', x1: 200, y1: 600, x2: 200, y2: 300, durationMs: 250 },
    { serial, action: 'text', text: 'testpilot' },
    { serial, action: 'key', key: 'volume_up' },
    { serial, action: 'key', key: 'volume_down' },
    { serial, action: 'key', key: 'delete' },
    { serial, action: 'key', key: 'home' },
    { serial, action: 'key', key: 'back' },
    { serial, action: 'key', key: 'recents' },
    { serial, action: 'key', key: 'home' },
    { serial, action: 'rotate', orientation: 'landscape' },
    { serial, action: 'rotate', orientation: 'portrait' },
  ]) {
    const r = await api('/tp/api/android/input', { method: 'POST', body: JSON.stringify(inputPayload) })
    assert.equal(r.status, 200, `输入操作失败 ${JSON.stringify(inputPayload)}: ${JSON.stringify(r.data)}`)
  }
  const shot = await api('/tp/api/android/screenshot', { method: 'POST', body: JSON.stringify({ serial }) })
  assert.equal(shot.status, 200, `留证截屏失败: ${JSON.stringify(shot.data)}`)
  assert(shot.data.screenshot?.path || shot.data.screenshot?.url, `留证截屏缺少路径: ${JSON.stringify(shot.data)}`)
  console.log(
    `✓ #43/#149 画面 ${screen1.data.screen.width}×${screen1.data.screen.height}、触控/文本/音量±/退格/导航键/旋转与留证截屏通过`,
  )

  // ── 4. 本地与 >1 MB Base64 APK 安装、异常拦截与 HTTPS 任务取消（#147） ──────
  const instLocal = await api('/tp/api/android/apps/install', {
    method: 'POST',
    body: JSON.stringify({ serial, apkPath: APK_PATH }),
  })
  assert.equal(instLocal.status, 200, `本地 APK 安装失败: ${JSON.stringify(instLocal.data)}`)

  const apkBytes = readFileSync(APK_PATH)
  const instUpload = await api('/tp/api/android/apps/install', {
    method: 'POST',
    body: JSON.stringify({ serial, fileName: 'settings_apk-debug.apk', base64: apkBytes.toString('base64') }),
  })
  assert.equal(instUpload.status, 200, `Base64 APK 拖拽上传安装失败: ${JSON.stringify(instUpload.data)}`)

  const badInst = await api('/tp/api/android/apps/install', {
    method: 'POST',
    body: JSON.stringify({ serial, apkPath: '/tmp/not-exist-tp-smoke.apk' }),
  })
  assert(badInst.status >= 400 && badInst.status < 500, `无效 APK 路径应返回 4xx，实际 ${badInst.status}`)

  const httpUrlReject = await api('/tp/api/android/apps/install', {
    method: 'POST',
    body: JSON.stringify({ serial, url: 'http://127.0.0.1:9999/test.apk' }),
  })
  assert.equal(httpUrlReject.status, 422, `非 HTTPS URL 应返回 422，实际 ${httpUrlReject.status}`)

  const httpsJobRes = await api('/tp/api/android/apps/install', {
    method: 'POST',
    body: JSON.stringify({ serial, url: 'https://example.com/slow-test.apk' }),
  })
  assert.equal(httpsJobRes.status, 202, `HTTPS URL 下载任务创建失败: ${JSON.stringify(httpsJobRes.data)}`)
  const cancelRes = await api(`/tp/api/android/jobs/${encodeURIComponent(httpsJobRes.data.job.id)}/cancel`, {
    method: 'POST',
    body: '{}',
  })
  assert.equal(cancelRes.status, 200, `取消 HTTPS URL 下载任务失败: ${JSON.stringify(cancelRes.data)}`)
  console.log(
    `✓ #147 本地安装(${instLocal.data.result?.packageName || 'ok'})、Base64 上传(${Math.round(apkBytes.length / 1024)}KB)、4xx/422 拦截与任务取消通过`,
  )

  // ── 5. Chrome UI 工作台手机框画面 + 录制导出用例（#34 / #148 / #186） ──────
  if (!SKIP_UI) {
    assert(WEB_TOKEN, '缺少宿主 Web 访问令牌（请通过 --token 或 /tmp/tp-audit/host-7801.log 提供，或加 --skip-ui）')
    const browser = await chromium.launch({ headless: true, channel: 'chrome' })
    cleanup.browser = browser
    const page = await browser.newPage({ viewport: { width: 1600, height: 944 } })
    let uiWorkspaceId = ''
    page.on('request', (req) => {
      const ws = req.headers()['x-tp-workspace']
      if (ws && !uiWorkspaceId) uiWorkspaceId = ws
      const nonce = req.headers()['x-tp-ui-nonce']
      if (nonce && !cleanup.uiNonce) cleanup.uiNonce = nonce
    })
    await page.goto(`${BASE}/?token=${WEB_TOKEN}`, { waitUntil: 'domcontentloaded' })
    const topnav = page.locator('.tp-topnav')
    for (let attempt = 0; attempt < 6; attempt += 1) {
      if (await topnav.isVisible().catch(() => false)) break
      const direct = page.locator('button').filter({ hasText: 'TestPilot' }).first()
      if ((await direct.count()) > 0 && (await direct.isVisible().catch(() => false))) {
        await direct.click({ timeout: 5000 }).catch(() => {})
        await page.waitForTimeout(1000)
        if (await topnav.isVisible().catch(() => false)) break
      }
      await page.waitForTimeout(800)
    }
    await topnav.waitFor({ state: 'visible', timeout: 15_000 })
    await page.locator('.tp-topnav button', { hasText: 'APP 自动化' }).first().click()
    await page.locator('.tp-subnav button', { hasText: '设备工作台' }).first().click()

    const devSelect = page.locator('.tp-content .tp-select-trigger').first()
    await devSelect.waitFor({ state: 'visible', timeout: 10_000 })
    await devSelect.click()
    await page.locator('.tp-select-option', { hasText: targetAvd }).first().click()
    await page.locator('canvas, img[src^="data:image/"]').first().waitFor({ state: 'visible', timeout: 25_000 })
    console.log('✓ #34/#148 设备工作台内嵌手机框实时画面渲染通过')

    const recSwitch = page.locator('button[role="switch"][aria-label="录制为 APP 自动化脚本"]')
    await recSwitch.waitFor({ state: 'visible', timeout: 10_000 })
    await recSwitch.click()
    await page.getByRole('button', { name: '设备主页键', exact: true }).click()
    await page.waitForTimeout(1000)
    await page.getByRole('button', { name: '设备返回键', exact: true }).click()
    await page.waitForTimeout(1000)
    await page.locator('button', { hasText: '导出到自动化用例' }).first().click()

    const exportModal = page.locator('.tp-modal[role="dialog"]')
    await exportModal.waitFor({ state: 'visible', timeout: 10_000 })
    const exportedName = `SMOKE_186_${Date.now()}`
    await exportModal.locator('input').first().fill(exportedName)
    await exportModal
      .locator('button', { hasText: /导出|创建|保存/ })
      .last()
      .click()
    await exportModal.waitFor({ state: 'hidden', timeout: 10_000 })
    await page
      .locator('button', { hasText: /前往自动化用例（APP-/ })
      .first()
      .waitFor({ state: 'visible', timeout: 10_000 })

    const scriptsAfter = await api(
      '/tp/api/appscripts',
      uiWorkspaceId ? { headers: { 'x-tp-workspace': uiWorkspaceId } } : {},
    )
    const exported = (scriptsAfter.data.items || []).find((s) => s.name === exportedName)
    assert(exported, `#186 未在 /tp/api/appscripts 找到导出用例 ${exportedName}`)
    cleanup.tempScriptIds.push({ id: exported.id, ws: uiWorkspaceId })
    console.log(`✓ #186 工作台录制人工操作并一键导出用例通过 (${exported.id})`)

    await browser.close()
    cleanup.browser = null
  }

  // ── 6. Appium 启动探活 + 真实模拟器回放 + 停止服务（#193） ─────────────────
  const appiumStart = await api('/tp/api/app/appium/start', { method: 'POST', body: '{}' })
  assert(appiumStart.ok, `Appium 启动失败: ${JSON.stringify(appiumStart.data)}`)
  cleanup.appiumStarted = true
  let appiumUp = false
  for (let i = 0; i < 30; i += 1) {
    try {
      const r = await fetch('http://127.0.0.1:4723/status')
      if (r.ok) {
        appiumUp = true
        break
      }
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 1000))
  }
  assert(appiumUp, 'Appium 4723 启动后探活超时')

  const createScript = await api('/tp/api/appscripts', {
    method: 'POST',
    headers: uiAuthHeaders(),
    body: JSON.stringify({
      name: `SMOKE_193_${Date.now()}`,
      platform: 'android',
      appPackage: 'com.android.settings',
      appActivity: '.Settings',
      status: 'confirmed',
      source: `export default async function ({ driver }) {\n  const src = await driver.getPageSource()\n  if (!src || src.length < 10) throw new Error('page source empty')\n}\n`,
    }),
  })
  assert(createScript.ok, `创建 APP 脚本失败: ${JSON.stringify(createScript.data)}`)
  const scriptId = createScript.data.item?.id || createScript.data.script?.id
  cleanup.tempScriptIds.push({ id: scriptId, ws: '' })

  const existingProfs = await api('/tp/api/app/profiles')
  let appProfileId = (existingProfs.data.items || []).find((p) => p.env === 'dev' || p.env === 'test')?.id
  if (!appProfileId) {
    const headers = uiAuthHeaders()
    const profRes = await api('/tp/api/app/profiles', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        name: 'Smoke_Settings_Test',
        platform: 'android',
        packageName: 'com.android.settings',
        appId: 'com.android.settings',
        env: 'test',
      }),
    })
    assert(
      profRes.ok,
      `创建测试应用档案失败（如使用 --skip-ui 请先在界面登记 1 个 dev/test 应用档案）: ${JSON.stringify(profRes.data)}`,
    )
    appProfileId = profRes.data.item?.id || profRes.data.profile?.id
    cleanup.tempProfileId = appProfileId
  }

  const runRes = await api(`/tp/api/appscripts/${encodeURIComponent(scriptId)}/run`, {
    method: 'POST',
    body: JSON.stringify({
      deviceId: serial,
      appProfileId,
      appiumUrl: 'http://127.0.0.1:4723',
      appPackage: 'com.android.settings',
      appActivity: '.Settings',
      timeoutMs: 90_000,
    }),
  })
  assert(runRes.ok, `Appium 执行请求失败: ${JSON.stringify(runRes.data)}`)
  assert.equal(runRes.data.run?.status, 'passed', `Appium 回放未通过: ${JSON.stringify(runRes.data.run)}`)
  console.log(`✓ #193 Appium 4723 探活与真实模拟器回放通过 (run=${runRes.data.run.id}, status=passed)`)

  const appiumStop = await api('/tp/api/app/appium/stop', { method: 'POST', body: '{}' })
  assert(appiumStop.ok, `Appium 停止失败: ${JSON.stringify(appiumStop.data)}`)
  cleanup.appiumStarted = false
  const appiumStatus = await api('/tp/api/app/appium/status')
  assert.equal(appiumStatus.data.status?.serverRunning, false, 'Appium 停止后 serverRunning 应为 false')
  console.log('✓ #193 Appium 服务停止成功')

  // ── 7. 停止 AVD 并验证无残留（#111） ───────────────────────────────────────
  const stopRes = await api(`/tp/api/android/avds/${encodeURIComponent(targetAvd)}/stop`, {
    method: 'POST',
    body: '{}',
  })
  assert.equal(stopRes.status, 200, `停止 AVD 失败: ${JSON.stringify(stopRes.data)}`)
  cleanup.avdStarted = null
  await new Promise((resolve) => setTimeout(resolve, 2000))
  const sessAfter = await api('/tp/api/android/sessions')
  const stillRunning = (sessAfter.data.sessions || []).some((s) => (s.name || s.avdName) === targetAvd)
  assert.equal(stillRunning, false, `停止后 sessions 仍残留 ${targetAvd}`)
  console.log(`✓ #111 AVD ${targetAvd} 停止成功，sessions 已清空无残留`)
  console.log('app emulator smoke ok')
} finally {
  if (cleanup.browser) await cleanup.browser.close().catch(() => {})
  for (const entry of cleanup.tempScriptIds) {
    const headers = { ...uiAuthHeaders(), ...(entry.ws ? { 'x-tp-workspace': entry.ws } : {}) }
    await api(`/tp/api/appscripts/${encodeURIComponent(entry.id)}`, { method: 'DELETE', headers }).catch(() => {})
  }
  if (cleanup.tempProfileId) {
    const headers = uiAuthHeaders()
    await api(`/tp/api/app/profiles/${encodeURIComponent(cleanup.tempProfileId)}`, { method: 'DELETE', headers }).catch(
      () => {},
    )
  }
  if (cleanup.tempDeviceId) {
    await api(`/tp/api/devices/${encodeURIComponent(cleanup.tempDeviceId)}`, { method: 'DELETE' }).catch(() => {})
  }
  if (cleanup.appiumStarted) {
    await api('/tp/api/app/appium/stop', { method: 'POST', body: '{}' }).catch(() => {})
  }
  if (cleanup.avdStarted) {
    await api(`/tp/api/android/avds/${encodeURIComponent(cleanup.avdStarted)}/stop`, {
      method: 'POST',
      body: '{}',
    }).catch(() => {})
  }
  for (const avd of cleanup.tempAvds) {
    await api(`/tp/api/android/avds/${encodeURIComponent(avd)}`, { method: 'DELETE' }).catch(() => {})
  }
}
