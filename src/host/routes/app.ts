/** Host 路由模块：app */

import {
  deviceCreate,
  devicePatch,
  appScriptCreate,
  appScriptPatch,
  appFlowCreate,
  appFlowPatch,
  appProfileSchema,
  ENV_TAG,
  type AppProfile,
  type DeviceRecord,
  type AppScript,
  type AppFlow,
  type Run,
  type TestCase,
} from '../../shared/entities.js'
import { DEFAULT_PROJECT_ID, HttpError, appProfileKeyPrefix, appProfileKeyPrefixes, assertHumanUiAction, assertHumanUiOrigin, assertVersionMatch, createdByOf, formatZodIssue, getGlobalSecurityLimits, hasValidUiNonce, isAiOrCliRequest, nextVersion, nowIso, optionalPaginateItems, readJson, send, unwrapSettingValue } from "../core/http.js"
import { consumeOneTimeCredential } from "../core/credentials.js"
import { recomputeCasesForRun } from "../core/traceability.js"
import { assertCanDeleteAutomationAsset, markDeletedAssetReferences } from "../core/references.js"
import { nextEntityId } from "../core/storage.js"
import type { RouteContext } from "../core/route-context.js"
import { execFileSync } from "node:child_process"
import { join } from "node:path"
import { AndroidToolchainError, type AndroidToolchainPreferencesInput } from "../android/toolchain.js"
import { AndroidImagesError } from "../android/images.js"
import { AndroidAvdsError } from "../android/avds.js"
import { AndroidSessionsError } from "../android/sessions.js"
import { AndroidRemoteError, type AndroidInput, type AndroidKeyName } from "../android/remote.js"
import { dumpAndroidUiTree } from "../android/ui-tree.js"
import { AndroidAppsError } from "../android/apps.js"
import { execTextCommand } from "../android/exec.js"
import {
  getAppiumStatus,
  probeAppiumUrl,
  runAppScriptProcess,
  startAppiumInstall,
  startAppiumServer,
  stopAppiumServer,
} from "../android/appium.js"
import { probeWritableDir } from "../web.js"
import { resolveActiveProjectId } from "../core/storage.js"
import { toErrorMessage } from '../../shared/utils.js'

const withAndroidToolchain = async <T>(work: () => Promise<T>): Promise<T> => {
  try {
    return await work()
  } catch (error) {
    if (error instanceof AndroidToolchainError) throw new HttpError(error.status, error.message)
    if (error instanceof AndroidImagesError) throw new HttpError(error.status, error.message)
    if (error instanceof AndroidAvdsError) throw new HttpError(error.status, error.message)
    if (error instanceof AndroidSessionsError) throw new HttpError(error.status, error.message)
    if (error instanceof AndroidRemoteError) throw new HttpError(error.status, error.message)
    if (error instanceof AndroidAppsError) throw new HttpError(error.status, error.message)
    throw error
  }
}

export async function handleAppRoutes(rc: RouteContext): Promise<boolean> {
  const { req, res, url, path, method, activeProjectId, domain, store, ctx, tableOf } = rc
  const {
    cases, runs,
  } = rc.tables
  const {
    writeAudit,
    resolveArtifactPaths, getAndroidToolchain, getAndroidImages,
    getAndroidAvds, getAndroidSessions, getAndroidRemote, getAndroidStream, getAndroidApps, readAndroidDefaultAvd,
    saveAndroidDefaultAvd, clearAndroidDefaultAvd,
  } = rc.services

  /* ---------------- APP 自动化：Appium 托管安装与服务（#165） ---------------- */

  if (method === 'GET' && path === '/tp/api/app/appium/status') {
    const status = await getAppiumStatus()
    send(res, 200, { ok: true, status })
    return true
  }

  if (method === 'POST' && path === '/tp/api/app/appium/install') {
    const job = await startAppiumInstall()
    send(res, 202, { ok: true, job })
    return true
  }

  if (method === 'POST' && path === '/tp/api/app/appium/start') {
    const body = (await readJson(req).catch(() => ({}))) as { port?: unknown }
    const port = typeof body.port === 'number' && body.port >= 1024 && body.port <= 65535 ? Math.floor(body.port) : 4723
    try {
      const tc = await getAndroidToolchain().probe().catch(() => null)
      const status = await startAppiumServer(port, undefined, tc?.sdk?.root ?? null)
      send(res, 200, { ok: true, status })
      return true
    } catch (err) {
      throw new HttpError(422, toErrorMessage(err))
    }
  }

  if (method === 'POST' && path === '/tp/api/app/appium/stop') {
    const status = await stopAppiumServer()
    send(res, 200, { ok: true, status })
    return true
  }

  /* ---------------- APP 自动化：Android 运行环境（#108） ---------------- */

  if (method === 'GET' && path === '/tp/api/android/toolchain') {
    const toolchain = await withAndroidToolchain(() => getAndroidToolchain().probe())
    send(res, 200, { ok: true, toolchain })
    return true
  }

  if (method === 'POST' && path === '/tp/api/android/toolchain/preferences') {
    const body = (await readJson(req)) as Record<string, unknown>
    const input: AndroidToolchainPreferencesInput = {}
    if (body && typeof body === 'object') {
      if ('javaPath' in body) {
        if (body.javaPath !== null && typeof body.javaPath !== 'string') throw new HttpError(422, 'javaPath 必须是字符串或 null')
        input.javaPath = body.javaPath as string | null
      }
      if ('androidSdkRoot' in body) {
        if (body.androidSdkRoot !== null && typeof body.androidSdkRoot !== 'string') {
          throw new HttpError(422, 'androidSdkRoot 必须是字符串或 null')
        }
        input.androidSdkRoot = body.androidSdkRoot as string | null
      }
    }
    const toolchain = await withAndroidToolchain(() => getAndroidToolchain().savePreferences(input))
    send(res, 200, { ok: true, toolchain })
    return true
  }

  if (method === 'POST' && path === '/tp/api/android/sdk/bootstrap') {
    const body = (await readJson(req)) as Record<string, unknown>
    if (!body || typeof body !== 'object') throw new HttpError(422, '请求体必须是 JSON 对象')
    const acceptLicense = body.acceptLicense === true
    const javaPath = typeof body.javaPath === 'string' && body.javaPath.trim() ? body.javaPath.trim() : undefined
    const sdkRoot = typeof body.sdkRoot === 'string' && body.sdkRoot.trim() ? body.sdkRoot.trim() : undefined
    const job = await withAndroidToolchain(() =>
      getAndroidToolchain().bootstrap({
        acceptLicense,
        ...(javaPath ? { javaPath } : {}),
        ...(sdkRoot ? { sdkRoot } : {}),
      }),
    )
    send(res, 202, { ok: true, job })
    return true
  }

  if (method === 'GET' && path === '/tp/api/android/images') {
    const force = url.searchParams.get('refresh') === '1'
    const catalog = await withAndroidToolchain(() => getAndroidImages().listCatalog(force))
    send(res, 200, { ok: true, images: catalog })
    return true
  }

  const androidImageInstall = /^\/tp\/api\/android\/images\/([^/]+)\/install$/.exec(path)
  if (androidImageInstall && method === 'POST') {
    const imageId = decodeURIComponent(androidImageInstall[1])
    const job = await withAndroidToolchain(() => getAndroidImages().install(imageId))
    send(res, 202, { ok: true, job })
    return true
  }

  const androidImageMatch = /^\/tp\/api\/android\/images\/([^/]+)$/.exec(path)
  if (androidImageMatch && method === 'DELETE') {
    const imageId = decodeURIComponent(androidImageMatch[1])
    const result = await withAndroidToolchain(() => getAndroidImages().remove(imageId))
    send(res, 200, { ok: true, result })
    return true
  }

  if (method === 'GET' && path === '/tp/api/android/avds') {
    const projectId = resolveActiveProjectId(req, url)
    const catalog = await withAndroidToolchain(() => getAndroidAvds().list())
    const defaultAvd = await readAndroidDefaultAvd(projectId)
    const avds = catalog.avds.map((item) => ({ ...item, isDefault: item.name === defaultAvd }))
    send(res, 200, { ok: true, avds: { ...catalog, avds, defaultAvd, projectId } })
    return true
  }
  if (method === 'POST' && path === '/tp/api/android/avds') {
    const body = (await readJson(req)) as {
      name?: unknown
      imageId?: unknown
      deviceProfile?: unknown
      ramMb?: unknown
      diskGb?: unknown
    }
    const avd = await withAndroidToolchain(() => getAndroidAvds().create(body))
    send(res, 201, { ok: true, avd })
    return true
  }
  const androidAvdDefaultMatch = /^\/tp\/api\/android\/avds\/([^/]+)\/default$/.exec(path)
  if (androidAvdDefaultMatch && method === 'POST') {
    const name = decodeURIComponent(androidAvdDefaultMatch[1])
    const catalog = await withAndroidToolchain(() => getAndroidAvds().list())
    if (!catalog.avds.some((item) => item.name === name)) {
      throw new HttpError(404, '虚拟设备「' + name + '」不存在。')
    }
    const projectId = resolveActiveProjectId(req, url)
    await saveAndroidDefaultAvd(projectId, name)
    send(res, 200, { ok: true, defaultAvd: name, projectId })
    return true
  }
  const androidAvdMatch = /^\/tp\/api\/android\/avds\/([^/]+)$/.exec(path)
  if (androidAvdMatch && method === 'PATCH') {
    const name = decodeURIComponent(androidAvdMatch[1])
    const body = (await readJson(req)) as { name?: unknown }
    const projectId = resolveActiveProjectId(req, url)
    const avd = await withAndroidToolchain(() => getAndroidAvds().rename(name, body))
    // 改名同步工作区默认偏好，避免默认标记指向旧名称。
    if ((await readAndroidDefaultAvd(projectId)) === name) {
      await saveAndroidDefaultAvd(projectId, avd.name)
    }
    send(res, 200, { ok: true, avd })
    return true
  }
  if (androidAvdMatch && method === 'DELETE') {
    const name = decodeURIComponent(androidAvdMatch[1])
    const projectId = resolveActiveProjectId(req, url)
    const result = await withAndroidToolchain(() => getAndroidAvds().remove(name))
    await clearAndroidDefaultAvd(projectId, name)
    send(res, 200, { ok: true, result })
    return true
  }
  if (method === 'GET' && path === '/tp/api/android/device-profiles') {
    const result = await withAndroidToolchain(() => getAndroidAvds().devices())
    send(res, 200, { ok: true, sdkReady: result.sdkReady, profiles: result.profiles })
    return true
  }

  if (method === 'GET' && path === '/tp/api/android/sessions') {
    const sessions = await withAndroidToolchain(() => getAndroidSessions().sessions())
    send(res, 200, { ok: true, sessions })
    return true
  }
  const androidSessionLogMatch = /^\/tp\/api\/android\/sessions\/([^/]+)\/log$/.exec(path)
  if (androidSessionLogMatch && method === 'GET') {
    const name = decodeURIComponent(androidSessionLogMatch[1])
    const result = await withAndroidToolchain(() => getAndroidSessions().readLog(name))
    send(res, 200, { ok: true, ...result })
    return true
  }
  const androidAvdActionMatch = /^\/tp\/api\/android\/avds\/([^/]+)\/(start|stop)$/.exec(path)
  if (androidAvdActionMatch && method === 'POST') {
    const name = decodeURIComponent(androidAvdActionMatch[1])
    if (androidAvdActionMatch[2] === 'start') {
      let headless = true
      try {
        const body = (await readJson(req)) as Record<string, unknown> | null
        if (body && typeof body === 'object' && typeof body.headless === 'boolean') headless = body.headless
      } catch {
        // 空请求体时沿用默认无窗口内嵌启动（headless: true）
      }
      const job = await withAndroidToolchain(() => getAndroidSessions().start(name, { headless }))
      send(res, 202, { ok: true, job })
      return true
    }
    const result = await withAndroidToolchain(() => getAndroidSessions().stop(name))
    send(res, 200, { ok: true, result })
    return true
  }

  /* ---------------- Android 设备投屏、触控与截图（#43） ---------------- */

  if (method === 'GET' && path === '/tp/api/android/stream/status') {
    const status = await withAndroidToolchain(() => getAndroidStream().capability())
    send(res, 200, { ok: true, ...status })
    return true
  }

  if (method === 'GET' && path === '/tp/api/android/stream') {
    const serial = (url.searchParams.get('serial') ?? '').trim()
    if (!serial) throw new HttpError(422, '缺少设备序列号 serial。')
    await getAndroidStream().stream(serial, req, res)
    return true
  }

  if (method === 'GET' && path === '/tp/api/android/screen') {
    const serial = (url.searchParams.get('serial') ?? '').trim()
    if (!serial) throw new HttpError(422, '缺少设备序列号 serial。')
    const screen = await withAndroidToolchain(() => getAndroidRemote().screen(serial))
    send(res, 200, { ok: true, screen })
    return true
  }

  if (method === 'POST' && path === '/tp/api/android/input') {
    const body = (await readJson(req)) as Record<string, unknown>
    if (!body || typeof body !== 'object') throw new HttpError(422, '请求体必须是 JSON 对象')
    const serial = typeof body.serial === 'string' ? body.serial.trim() : ''
    if (!serial) throw new HttpError(422, '缺少设备序列号 serial。')
    const action = body.action
    let input: AndroidInput
    if (action === 'tap') {
      input = { action, x: typeof body.x === 'number' ? body.x : Number.NaN, y: typeof body.y === 'number' ? body.y : Number.NaN }
    } else if (action === 'swipe') {
      input = {
        action,
        x1: typeof body.x1 === 'number' ? body.x1 : Number.NaN,
        y1: typeof body.y1 === 'number' ? body.y1 : Number.NaN,
        x2: typeof body.x2 === 'number' ? body.x2 : Number.NaN,
        y2: typeof body.y2 === 'number' ? body.y2 : Number.NaN,
        durationMs: typeof body.durationMs === 'number' ? body.durationMs : undefined,
      }
    } else if (action === 'text') {
      input = { action, text: typeof body.text === 'string' ? body.text : '' }
    } else if (action === 'key') {
      input = { action, key: body.key as AndroidKeyName }
    } else if (action === 'rotate') {
      input = {
        action,
        orientation: body.orientation === 'portrait' || body.orientation === 'landscape' ? body.orientation : undefined,
      }
    } else {
      throw new HttpError(422, '不支持的输入操作，仅支持 tap / swipe / text / key / rotate。')
    }
    const result = await withAndroidToolchain(() => getAndroidRemote().input(serial, input))
    send(res, 200, { ok: true, result })
    return true
  }

  if (method === 'POST' && path === '/tp/api/android/screenshot') {
    const body = (await readJson(req)) as Record<string, unknown>
    if (!body || typeof body !== 'object') throw new HttpError(422, '请求体必须是 JSON 对象')
    const serial = typeof body.serial === 'string' ? body.serial.trim() : ''
    if (!serial) throw new HttpError(422, '缺少设备序列号 serial。')
    const { root } = await resolveArtifactPaths(activeProjectId)
    const screenshotDir = await probeWritableDir(join(root, 'android', 'screenshots'))
    const screenshot = await withAndroidToolchain(() => getAndroidRemote().screenshot(serial, { screenshotDir }))
    send(res, 200, { ok: true, screenshot })
    return true
  }

  /* ---------------- Android APK 安装与卸载（#147） ---------------- */

  if (method === 'POST' && path === '/tp/api/android/apps/install') {
    // 拖拽上传支持最大 160 MB APK（Base64 编码约 214 MB），需放宽默认 1 MB 请求体上限
    const body = (await readJson(req, 230 * 1024 * 1024)) as Record<string, unknown>
    if (!body || typeof body !== 'object') throw new HttpError(422, '请求体必须是 JSON 对象')
    const serial = typeof body.serial === 'string' ? body.serial.trim() : ''
    const apkPath = typeof body.apkPath === 'string' ? body.apkPath.trim() : ''
    const urlStr = typeof body.url === 'string' ? body.url.trim() : ''
    const fileName = typeof body.fileName === 'string' ? body.fileName.trim() : ''
    const base64 = typeof body.base64 === 'string' ? body.base64 : ''

    if (urlStr) {
      const job = await withAndroidToolchain(() => getAndroidApps().installFromUrl({ serial, url: urlStr }))
      send(res, 202, { ok: true, job })
      return true
    }
    if (base64 && fileName) {
      const result = await withAndroidToolchain(() => getAndroidApps().installUpload({ serial, fileName, base64 }))
      send(res, 200, { ok: true, result })
      return true
    }
    const result = await withAndroidToolchain(() => getAndroidApps().installLocal({ serial, apkPath }))
    send(res, 200, { ok: true, result })
    return true
  }

  if (method === 'POST' && path === '/tp/api/android/apps/uninstall') {
    const body = (await readJson(req)) as Record<string, unknown>
    if (!body || typeof body !== 'object') throw new HttpError(422, '请求体必须是 JSON 对象')
    const serial = typeof body.serial === 'string' ? body.serial.trim() : ''
    const packageName = typeof body.packageName === 'string' ? body.packageName.trim() : ''
    const result = await withAndroidToolchain(() => getAndroidApps().uninstall({ serial, packageName }))
    send(res, 200, { ok: true, result })
    return true
  }

  const androidJobMatch = /^\/tp\/api\/android\/jobs\/([^/]+)(\/cancel)?$/.exec(path)
  if (androidJobMatch) {
    const jobId = decodeURIComponent(androidJobMatch[1])
    if (androidJobMatch[2] && method === 'POST') {
      const job =
        getAndroidToolchain().cancelJob(jobId) ??
        getAndroidImages().cancelJob(jobId) ??
        getAndroidSessions().cancelJob(jobId) ??
        getAndroidApps().cancelJob(jobId)
      if (!job) throw new HttpError(404, 'Android 任务不存在或已过期')
      send(res, 200, { ok: true, job })
      return true
    }
    if (!androidJobMatch[2] && method === 'GET') {
      const job =
        getAndroidToolchain().getJob(jobId) ??
        getAndroidImages().getJob(jobId) ??
        getAndroidSessions().getJob(jobId) ??
        getAndroidApps().getJob(jobId)
      if (!job) throw new HttpError(404, 'Android 任务不存在或已过期')
      send(res, 200, { ok: true, job })
      return true
    }
    throw new HttpError(404, '未知的 Android 任务路由')
  }

  /* ---------------- APP 自动化（v1.7）：设备登记 + 脚本资产 ---------------- */

  const listDevices = async (): Promise<DeviceRecord[]> => {
    const rows: DeviceRecord[] = []
    for await (const [, item] of tableOf<DeviceRecord>('devices').entries()) rows.push(item)
    return rows.sort((a, b) => a.id.localeCompare(b.id))
  }

  if (method === 'GET' && path === '/tp/api/devices') {
    const q = (url.searchParams.get('q') ?? '').trim().toLowerCase()
    const items = (await listDevices()).filter((d) => !q || `${d.id} ${d.name} ${d.serial ?? ''} ${d.note ?? ''}`.toLowerCase().includes(q))
    send(res, 200, { ok: true, ...optionalPaginateItems(items, url.searchParams) })
    return true
  }

  if (method === 'GET' && path === '/tp/api/devices/detect') {
    let adbPath: string | null = null
    let detectError: string | null = null
    let adbEnv: NodeJS.ProcessEnv | undefined
    const found: Array<{
      serial: string
      state: string
      model: string
      os: string
      resolution: string
      activeTask: string
      source: 'emulator' | 'physical'
    }> = []
    // 优先使用平台自管的 Android SDK adb（#108 安装后不在 PATH 中）；未安装时回退 PATH 探测。
    try {
      const toolchain = await getAndroidToolchain().probe()
      if (toolchain.sdk.adb) {
        adbPath = toolchain.sdk.adb
        adbEnv = { ...process.env, ANDROID_SDK_ROOT: toolchain.sdk.root, ANDROID_HOME: toolchain.sdk.root }
      }
    } catch {
      // 工具链探测失败时继续走 PATH 回退，避免探测异常阻断设备检查。
    }
    if (!adbPath) {
      try {
        const subprocess = ctx.subprocess as { resolveExecutable?: (command: string) => Promise<string> } | undefined
        if (!subprocess?.resolveExecutable) throw new Error('当前宿主未提供 subprocess 服务')
        adbPath = await subprocess.resolveExecutable('adb')
      } catch (error) {
        detectError = toErrorMessage(error)
      }
    }
    if (adbPath) {
      try {
        const output = execFileSync(adbPath, ['devices', '-l'], { encoding: 'utf8', timeout: 3_000, env: adbEnv })
        for (const line of output.split('\n').slice(1)) {
          const trimmed = line.trim()
          if (!trimmed) continue
          const [serial, state, ...rest] = trimmed.split(/\s+/)
          const modelMatch = /model:(\S+)/.exec(rest.join(' '))
          // 只对已授权在线的设备补系统版本/分辨率/前台应用；每条命令独立超时，失败留空。
          const probe = (args: string[]): string => {
            try {
              return execFileSync(adbPath as string, ['-s', serial, 'shell', ...args], { encoding: 'utf8', timeout: 1_500, env: adbEnv }).trim()
            } catch {
              return ''
            }
          }
          const online = state === 'device'
          const osProp = online ? probe(['getprop', 'ro.build.version.release']) : ''
          const sizeText = online ? probe(['wm', 'size']) : ''
          const sizeMatch = /(\d+)x(\d+)/.exec(sizeText)
          const focusText = online ? probe(['dumpsys', 'window', 'windows']) : ''
          const focusMatch = /mCurrentFocus=([^\n]+)/.exec(focusText)
          found.push({
            serial,
            state,
            model: modelMatch?.[1] ?? '',
            os: osProp ? 'Android ' + osProp : '',
            resolution: sizeMatch ? sizeMatch[1] + '×' + sizeMatch[2] : '',
            activeTask: focusMatch ? focusMatch[1]?.trim().slice(0, 120) ?? '' : '',
            // 模拟器 serial 形如 emulator-5554；无线真机为 IP:port，其余视为 USB 真机（#111）。
            source: serial.startsWith('emulator-') || /^\d{1,3}(?:\.\d{1,3}){3}:\d+$/.test(serial) ? 'emulator' : 'physical',
          })
        }
      } catch (error) {
        detectError = toErrorMessage(error)
      }
    }
    // 探测结果回写已登记设备状态，避免「刷新设备」后资产仍停留在离线。
    for await (const [, device] of tableOf<DeviceRecord>('devices').entries()) {
      const hit = found.find((item) => item.serial && item.serial === device.serial)
      if (!hit) continue
      const nextStatus = hit.state === 'device' ? 'online' : hit.state === 'unauthorized' ? 'unauthorized' : 'offline'
      if (device.status === nextStatus) continue
      await tableOf<DeviceRecord>('devices').put(device.id, { ...device, status: nextStatus, meta: { ...device.meta, updatedAt: nowIso() } })
    }
    send(res, 200, {
      ok: true,
      adb: { available: Boolean(adbPath), path: adbPath },
      devices: found,
      hint: adbPath
        ? found.length === 0
          ? '已找到 adb，但没有已连接且授权调试的设备。'
          : null
        : '未找到 adb：v1 只做设备登记与脚本资产；真机执行需要 Android SDK platform-tools（v2 计划）。',
      error: detectError,
    })
    return true
  }

  if (method === 'POST' && path === '/tp/api/devices') {
    const input = deviceCreate.safeParse(await readJson(req))
    if (!input.success) throw new HttpError(422, formatZodIssue(input.error.issues))
    const id = await nextEntityId(store, DEFAULT_PROJECT_ID, 'device')
    const at = nowIso()
    const item: DeviceRecord = {
      id,
      name: input.data.name,
      platform: input.data.platform ?? 'android',
      serial: input.data.serial ?? '',
      status: input.data.status ?? 'offline',
      source: 'manual',
      note: input.data.note ?? '',
      meta: { createdAt: at, updatedAt: at, createdBy: createdByOf(req) },
    }
    await tableOf<DeviceRecord>('devices').put(id, item)
    send(res, 201, { ok: true, item })
    return true
  }

  {
    const deviceMatch = /^\/tp\/api\/devices\/([^/]+)$/.exec(path)
    if (deviceMatch) {
      const deviceId = decodeURIComponent(deviceMatch[1])
      const table = tableOf<DeviceRecord>('devices')
      const existing = (await table.get(deviceId)) ?? null
      if (!existing) throw new HttpError(404, `设备不存在：${deviceId}`)
      if (method === 'GET') {
        send(res, 200, { ok: true, item: existing })
        return true
      }
      if (method === 'PATCH') {
        const input = devicePatch.safeParse(await readJson(req))
        if (!input.success) throw new HttpError(422, formatZodIssue(input.error.issues))
        const updated: DeviceRecord = {
          ...existing,
          ...(input.data.name !== undefined ? { name: input.data.name } : {}),
          ...(input.data.platform !== undefined ? { platform: input.data.platform } : {}),
          ...(input.data.serial !== undefined ? { serial: input.data.serial } : {}),
          ...(input.data.status !== undefined ? { status: input.data.status } : {}),
          ...(input.data.note !== undefined ? { note: input.data.note } : {}),
          meta: { ...existing.meta, updatedAt: nowIso() },
        }
        await table.put(deviceId, updated)
        send(res, 200, { ok: true, item: updated })
        return true
      }
      if (method === 'DELETE') {
        await table.delete?.(deviceId)
        send(res, 200, { ok: true })
        return true
      }
      throw new HttpError(404, '未知的设备路由')
    }
  }

  const listAppScripts = async (): Promise<AppScript[]> => {
    const rows: AppScript[] = []
    for await (const [, item] of tableOf<AppScript>('appscripts').entries()) rows.push(item)
    return rows.sort((a, b) => a.id.localeCompare(b.id))
  }

  if (method === 'GET' && path === '/tp/api/appscripts') {
    const q = (url.searchParams.get('q') ?? '').trim().toLowerCase()
    const status = (url.searchParams.get('status') ?? '').trim()
    const items = (await listAppScripts()).filter(
      (s) => (!status || s.status === status) && (!q || `${s.id} ${s.name} ${s.description ?? ''} ${s.sourceCaseId ?? ''}`.toLowerCase().includes(q)),
    )
    send(res, 200, { ok: true, ...optionalPaginateItems(items, url.searchParams) })
    return true
  }

  if (method === 'POST' && path === '/tp/api/appscripts') {
    const input = appScriptCreate.safeParse(await readJson(req))
    if (!input.success) throw new HttpError(422, formatZodIssue(input.error.issues))
    const sourceCaseId = input.data.sourceCaseId ?? null
    let existingCase: TestCase | null = null
    if (sourceCaseId) {
      existingCase = (await cases.get(sourceCaseId)) ?? null
      if (!existingCase) throw new HttpError(404, `来源功能用例不存在：${sourceCaseId}`)
      if (existingCase.appScriptId && !input.data.rebind) {
        throw new HttpError(409, `用例 ${sourceCaseId} 已关联 APP 脚本 ${existingCase.appScriptId}，如需改绑请传 rebind=true`)
      }
    }
    if (input.data.status === 'confirmed') {
      assertHumanUiAction(req, '直接创建已确认 APP 脚本')
    }
    const id = await nextEntityId(store, DEFAULT_PROJECT_ID, 'app')
    const at = nowIso()
    const item: AppScript = {
      id,
      name: input.data.name,
      platform: input.data.platform ?? 'android',
      description: input.data.description ?? '',
      source: input.data.source ?? '',
      status: input.data.status ?? (!isAiOrCliRequest(req) && hasValidUiNonce(req) ? 'confirmed' : 'draft'),
      sourceCaseId,
      lastRunId: null,
      meta: { createdAt: at, updatedAt: at, createdBy: isAiOrCliRequest(req) ? 'ai' : 'human', version: 1 },
    }
    await tableOf<AppScript>('appscripts').put(id, item)
    if (existingCase && sourceCaseId) {
      await cases.put(sourceCaseId, { ...existingCase, appScriptId: id, updatedAt: at })
    }
    send(res, 201, { ok: true, item })
    return true
  }

  {
    const appMatch = /^\/tp\/api\/appscripts\/([^/]+)$/.exec(path)
    if (appMatch) {
      const scriptId = decodeURIComponent(appMatch[1])
      const table = tableOf<AppScript>('appscripts')
      const existing = (await table.get(scriptId)) ?? null
      if (!existing) throw new HttpError(404, `APP 脚本不存在：${scriptId}`)
      if (method === 'GET') {
        send(res, 200, { ok: true, item: existing })
        return true
      }
      if (method === 'PATCH') {
        const input = appScriptPatch.safeParse(await readJson(req))
        if (!input.success) throw new HttpError(422, formatZodIssue(input.error.issues))
        assertVersionMatch({ version: existing.meta.version }, input.data.expectedVersion)
        const updated: AppScript = {
          ...existing,
          ...(input.data.name !== undefined ? { name: input.data.name } : {}),
          ...(input.data.platform !== undefined ? { platform: input.data.platform } : {}),
          ...(input.data.description !== undefined ? { description: input.data.description } : {}),
          ...(input.data.source !== undefined ? { source: input.data.source } : {}),
          ...(input.data.status !== undefined ? { status: input.data.status } : {}),
          meta: { ...existing.meta, updatedAt: nowIso(), version: nextVersion({ version: existing.meta.version }) },
        }
        await table.put(scriptId, updated)
        send(res, 200, { ok: true, item: updated })
        return true
      }
      if (method === 'DELETE') {
        await assertCanDeleteAutomationAsset(rc.tableOf, 'app', scriptId)
        await table.delete?.(scriptId)
        await markDeletedAssetReferences(rc.tableOf, 'app', scriptId)
        send(res, 200, { ok: true })
        return true
      }
      throw new HttpError(404, '未知的 APP 脚本路由')
    }
  }

  {
    const appRunMatch = /^\/tp\/api\/appscripts\/([^/]+)\/run$/.exec(path)
    if (appRunMatch && method === 'POST') {
      const scriptId = decodeURIComponent(appRunMatch[1])
      const table = tableOf<AppScript>('appscripts')
      const existing = (await table.get(scriptId)) ?? null
      if (!existing) throw new HttpError(404, `APP 脚本不存在：${scriptId}`)
      if (!existing.source.trim()) throw new HttpError(422, 'APP 脚本内容为空，请先编写脚本后再运行')

      const body = (await readJson(req).catch(() => ({}))) as {
        deviceId?: unknown
        appiumUrl?: unknown
        timeoutMs?: unknown
        variables?: unknown
        appPackage?: unknown
        appActivity?: unknown
        appProfileId?: unknown
        credentialId?: unknown
        trialRun?: unknown
      }

      const isTrial = existing.status === 'draft' || body.trialRun === true
      if (existing.status === 'draft') {
        await consumeOneTimeCredential(
          store,
          typeof body.credentialId === 'string' ? body.credentialId : null,
          'l2_onetime',
          'draft_trial_run',
          existing.id,
        )
      }

      // 接入 AppProfile.envTag 与全局 allowAppProdExecution 开关：生产默认禁执行，预发强确认
      let matchedProfile: AppProfile | null = null
      const profileKeyPrefixes = appProfileKeyPrefixes(activeProjectId)
      const profileIdArg = typeof body.appProfileId === 'string' ? body.appProfileId.trim() : ''
      if (profileIdArg) {
        let raw: AppProfile | undefined
        for (const prefix of profileKeyPrefixes) {
          raw = unwrapSettingValue<AppProfile>(await store.table<unknown>('settings').get(`${prefix}${profileIdArg}`))
          if (raw) break
        }
        if (!raw || raw.projectId !== activeProjectId) {
          throw new HttpError(404, `APP 被测应用档案不存在：${profileIdArg}`)
        }
        matchedProfile = raw
      } else {
        const profiles: AppProfile[] = []
        for await (const [k, row] of store.table<unknown>('settings').entries()) {
          const v = unwrapSettingValue<AppProfile>(row)
          if (profileKeyPrefixes.some((prefix) => k.startsWith(prefix)) && v && v.projectId === activeProjectId && !profiles.some((p) => p.id === v.id)) {
            profiles.push(v)
          }
        }
        if (typeof body.appPackage === 'string' && body.appPackage.trim()) {
          matchedProfile = profiles.find((p) => p.packageName === body.appPackage?.toString().trim()) ?? null
        } else if (profiles.length === 1) {
          matchedProfile = profiles[0]
        }
        if (!matchedProfile) {
          throw new HttpError(
            403,
            '安全红线：未指定被测应用档案且无法唯一确认为非生产环境，禁止直接执行 APP 脚本，请先登记或选择 dev/test 应用档案（appProfileId）',
            'APP_PROFILE_REQUIRED',
          )
        }
      }
      if (matchedProfile) {
        if (matchedProfile.envTag === 'prod') {
          const limits = await getGlobalSecurityLimits(store)
          if (!limits.appProdExecutionEnabled) {
            throw new HttpError(
              403,
              `安全红线：被测应用档案「${matchedProfile.name}」为生产环境（prod），默认禁止执行。如需临时允许请先在全局安全设置开启 appProdExecutionEnabled`,
              'APP_PROD_BLOCKED',
            )
          }
          await consumeOneTimeCredential(
            store,
            typeof body.credentialId === 'string' ? body.credentialId : null,
            'l2_onetime',
            'app_prod_execute',
            matchedProfile.id,
          )
        } else if (matchedProfile.envTag === 'staging') {
          await consumeOneTimeCredential(
            store,
            typeof body.credentialId === 'string' ? body.credentialId : null,
            'l2_onetime',
            'app_staging_execute',
            matchedProfile.id,
          )
        }
      }
      const appiumUrl = typeof body.appiumUrl === 'string' && body.appiumUrl.trim() ? body.appiumUrl.trim() : 'http://127.0.0.1:4723'
      const probe = await probeAppiumUrl(appiumUrl)
      if (!probe.reachable) {
        throw new HttpError(
          422,
          `Appium 服务未启动或不可达（${appiumUrl}），请先在「APP 自动化 → 环境与模拟」点击「一键安装 Appium」并启动服务。`,
        )
      }

      let deviceId = typeof body.deviceId === 'string' ? body.deviceId.trim() : ''
      if (deviceId) {
        const registered = await tableOf<DeviceRecord>('devices').get(deviceId)
        if (registered) {
          const serial = registered.serial.trim()
          if (!serial) {
            throw new HttpError(422, `设备 ${registered.id}（${registered.name}）尚未配置序列号，请先在「设备管理」补全 serial。`)
          }
          deviceId = serial
        } else if (/^DEV-\d+$/i.test(deviceId)) {
          throw new HttpError(404, `设备不存在：${deviceId}`)
        }
      }
      if (!deviceId) {
        for await (const [, dev] of tableOf<DeviceRecord>('devices').entries()) {
          if (dev.status === 'online' && dev.serial.trim()) {
            deviceId = dev.serial.trim()
            break
          }
        }
      }
      if (!deviceId) {
        try {
          const runningSessions = await getAndroidSessions().sessions()
          const onlineSession = runningSessions.find((s) => s.booted && typeof s.serial === 'string' && s.serial.trim())
          if (onlineSession?.serial) deviceId = onlineSession.serial.trim()
        } catch {
          // 忽略模拟器会话探测异常
        }
      }
      if (!deviceId) {
        throw new HttpError(422, '未检测到在线设备或运行中的模拟器，请先连接设备或启动模拟器。')
      }

      if (!ctx.subprocess?.spawn) throw new HttpError(503, '当前宿主未提供子进程执行服务')

      const runId = await nextEntityId(store, DEFAULT_PROJECT_ID, 'run')
      const startedAt = nowIso()
      const { root: appArtifactRoot } = await resolveArtifactPaths(activeProjectId)
      const variables =
        body.variables && typeof body.variables === 'object' && !Array.isArray(body.variables)
          ? Object.fromEntries(Object.entries(body.variables as Record<string, unknown>).map(([k, v]) => [k, String(v ?? '')]))
          : {}
      const appPackage = typeof body.appPackage === 'string' && body.appPackage.trim() ? body.appPackage.trim() : undefined
      const appActivity = typeof body.appActivity === 'string' && body.appActivity.trim() ? body.appActivity.trim() : undefined

      const outcome = await runAppScriptProcess({
        script: existing.source,
        appiumUrl,
        deviceId,
        capabilities: {
          ...(appPackage ? { 'appium:appPackage': appPackage } : {}),
          ...(appActivity ? { 'appium:appActivity': appActivity } : {}),
        },
        timeoutMs: typeof body.timeoutMs === 'number' ? body.timeoutMs : 60_000,
        variables,
        runId,
        spawn: ctx.subprocess.spawn.bind(ctx.subprocess),
        resolveExecutable: (command) => ctx.subprocess!.resolveExecutable(command),
        artifactsRoot: appArtifactRoot,
      })

      const finishedAt = nowIso()
      const finalRun: Run = {
        id: runId,
        projectId: activeProjectId,
        kind: 'app',
        artifactsDir: appArtifactRoot,
        interfaceId: null,
        environmentId: null,
        sourceCaseId: existing.sourceCaseId ?? null,
        app: {
          deviceId,
          appiumUrl,
          scriptId: existing.id,
          ...(appPackage ? { appPackage } : {}),
          ...(appActivity ? { appActivity } : {}),
        },
        request: { method: 'POST', url: `app://${existing.id}`, headers: {}, body: null },
        ...(isTrial ? { isTrialRun: true } : {}),
        response: null,
        assertions: (outcome.assertions ?? []).slice(0, 30).map((a) => ({
          type: 'exists' as const,
          expected: a.expected,
          actual: a.actual,
          ok: a.passed,
          message: a.message,
        })),
        extracted: {},
        steps: outcome.steps.map((step, index) => ({
          index,
          nodeId: `N${index + 1}`,
          name: step.name,
          kind: 'app' as const,
          status: step.status,
          statusCode: null,
          ms: step.ms,
          assertions: [],
          extracted: {},
          error: step.error,
        })),
        artifacts: outcome.artifacts,
        defectId: null,
        analysis: null,
        status: outcome.status,
        error: outcome.error,
        startedAt,
        finishedAt,
        createdAt: startedAt,
        updatedAt: finishedAt,
        createdBy: 'human',
      }
      await runs.put(runId, finalRun)
      await table.put(existing.id, { ...existing, lastRunId: runId, meta: { ...existing.meta, updatedAt: finishedAt } })
      if (!isTrial) await recomputeCasesForRun(tableOf, finalRun)
      await writeAudit('app.execute', existing.id, `设备=${deviceId} 状态=${finalRun.status} 运行=${runId}`).catch(() => undefined)
      send(res, 200, { ok: true, run: finalRun })
      return true
    }
  }


  /* ---------------- APP 公共流程（v1.14）：可复用步骤片段资产 ---------------- */

  const listAppFlows = async (): Promise<AppFlow[]> => {
    const rows: AppFlow[] = []
    for await (const [, item] of tableOf<AppFlow>('appflows').entries()) rows.push(item)
    return rows.sort((a, b) => a.id.localeCompare(b.id))
  }

  if (method === 'GET' && path === '/tp/api/appflows') {
    send(res, 200, { ok: true, items: await listAppFlows() })
    return true
  }

  if (method === 'POST' && path === '/tp/api/appflows') {
    const input = appFlowCreate.safeParse(await readJson(req))
    if (!input.success) throw new HttpError(422, formatZodIssue(input.error.issues))
    const id = await nextEntityId(domain, DEFAULT_PROJECT_ID, 'aflow')
    const at = nowIso()
    const item: AppFlow = {
      id,
      name: input.data.name,
      description: input.data.description ?? '',
      content: input.data.content ?? '',
      meta: { createdAt: at, updatedAt: at, createdBy: createdByOf(req) },
    }
    await tableOf<AppFlow>('appflows').put(id, item)
    send(res, 201, { ok: true, item })
    return true
  }

  {
    const appFlowMatch = /^\/tp\/api\/appflows\/([^/]+)$/.exec(path)
    if (appFlowMatch) {
      const flowId = decodeURIComponent(appFlowMatch[1])
      const table = tableOf<AppFlow>('appflows')
      const existing = (await table.get(flowId)) ?? null
      if (!existing) throw new HttpError(404, `APP 公共流程不存在：${flowId}`)
      if (method === 'GET') {
        send(res, 200, { ok: true, item: existing })
        return true
      }
      if (method === 'PATCH') {
        const input = appFlowPatch.safeParse(await readJson(req))
        if (!input.success) throw new HttpError(422, formatZodIssue(input.error.issues))
        const updated: AppFlow = {
          ...existing,
          ...(input.data.name !== undefined ? { name: input.data.name } : {}),
          ...(input.data.description !== undefined ? { description: input.data.description } : {}),
          ...(input.data.content !== undefined ? { content: input.data.content } : {}),
          meta: { ...existing.meta, updatedAt: nowIso() },
        }
        await table.put(flowId, updated)
        send(res, 200, { ok: true, item: updated })
        return true
      }
      if (method === 'DELETE') {
        await table.delete?.(flowId)
        send(res, 200, { ok: true })
        return true
      }
      throw new HttpError(404, '未知的 APP 公共流程路由')
    }
  }

  /* ---------------- L3 被测应用档案（PRD 4.3） ---------------- */

  if (path === '/tp/api/app/profiles' || path.startsWith('/tp/api/app/profiles/')) {
    const profileKeyPrefixes = appProfileKeyPrefixes(activeProjectId)
    const settingsTbl = rc.domain.table<unknown>('settings')
    if (method === 'GET' && path === '/tp/api/app/profiles') {
      const items: AppProfile[] = []
      for await (const [k, row] of settingsTbl.entries()) {
        const v = unwrapSettingValue<AppProfile>(row)
        if (profileKeyPrefixes.some((prefix) => k.startsWith(prefix)) && v && typeof v === 'object' && !items.some((item) => item.id === v.id)) items.push(v)
      }
      items.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      send(res, 200, { ok: true, items })
      return true
    }
    if (method === 'POST' && path === '/tp/api/app/profiles') {
      assertHumanUiOrigin(req, 'APP 被测应用档案新建与修改')
      const raw = (await readJson(req)) as Record<string, unknown>
      const at = nowIso()
      const id = `APROF-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`
      const parsed = appProfileSchema.safeParse({
        ...raw,
        id,
        projectId: activeProjectId,
        envTag: ENV_TAG.safeParse(raw?.envTag).success ? raw.envTag : 'test',
        createdAt: at,
        updatedAt: at,
      })
      if (!parsed.success) throw new HttpError(422, formatZodIssue(parsed.error.issues, '应用档案参数不合法'))
      const key = `${appProfileKeyPrefix(activeProjectId)}${id}`
      await settingsTbl.put(key, { key, value: parsed.data })
      send(res, 201, { ok: true, item: parsed.data })
      return true
    }
    const profileId = decodeURIComponent(path.slice('/tp/api/app/profiles/'.length))
    let existing: AppProfile | undefined
    let existingKey: string | null = null
    for (const prefix of profileKeyPrefixes) {
      const key = `${prefix}${profileId}`
      const candidate = unwrapSettingValue<AppProfile>(await settingsTbl.get(key))
      if (candidate) {
        existing = candidate
        existingKey = key
        break
      }
    }
    if (!existing) throw new HttpError(404, `应用档案不存在：${profileId}`)
    if (method === 'PATCH') {
      assertHumanUiOrigin(req, 'APP 被测应用档案新建与修改')
      const raw = (await readJson(req)) as Record<string, unknown>
      const parsed = appProfileSchema.safeParse({ ...existing, ...raw, id: profileId, projectId: activeProjectId, updatedAt: nowIso() })
      if (!parsed.success) throw new HttpError(422, formatZodIssue(parsed.error.issues, '应用档案参数不合法'))
      const key = `${appProfileKeyPrefix(activeProjectId)}${profileId}`
      await settingsTbl.put(key, { key, value: parsed.data })
      if (existingKey && existingKey !== key) await settingsTbl.delete?.(existingKey)
      send(res, 200, { ok: true, item: parsed.data })
      return true
    }
    if (method === 'DELETE') {
      assertHumanUiOrigin(req, 'APP 被测应用档案删除')
      for (const prefix of profileKeyPrefixes) await settingsTbl.delete?.(`${prefix}${profileId}`)
      send(res, 200, { ok: true })
      return true
    }
  }

  if (method === 'GET' && /^\/tp\/api\/app\/devices\/[^/]+\/ui-tree$/.test(path)) {
    const devId = decodeURIComponent(path.slice('/tp/api/app/devices/'.length, -'/ui-tree'.length))
    const dev = await tableOf<DeviceRecord>('devices').get(devId)
    if (!dev) throw new HttpError(404, `设备不存在：${devId}`)
    const capturedAt = nowIso()
    let adbPath: string | null = null
    let adbEnv: NodeJS.ProcessEnv | undefined
    try {
      const toolchain = await getAndroidToolchain().probe()
      if (toolchain.sdk.adb) {
        adbPath = toolchain.sdk.adb
        adbEnv = { ...process.env, ANDROID_SDK_ROOT: toolchain.sdk.root, ANDROID_HOME: toolchain.sdk.root }
      }
    } catch {
      // 忽略工具链探测异常，走回退
    }
    if (!adbPath) {
      try {
        const subprocess = ctx.subprocess as { resolveExecutable?: (command: string) => Promise<string> } | undefined
        if (subprocess?.resolveExecutable) {
          adbPath = await subprocess.resolveExecutable('adb')
        }
      } catch {
        // 忽略 PATH 探测异常
      }
    }
    const serial = dev.serial.trim()
    if (adbPath && serial) {
      try {
        const dumped = await dumpAndroidUiTree(adbPath, serial, adbEnv)
        send(res, 200, {
          ok: true,
          deviceId: devId,
          serial,
          source: 'adb',
          capturedAt,
          rawLength: dumped.rawLength,
          nodes: dumped.nodes,
        })
        return true
      } catch (error) {
        send(res, 200, {
          ok: true,
          deviceId: devId,
          serial,
          source: 'fallback',
          warning: toErrorMessage(error),
          capturedAt,
          nodes: [
            { class: 'android.widget.FrameLayout', resourceId: 'android:id/content', text: '', contentDesc: '', clickable: false, depth: 0, index: 0 },
          ],
        })
        return true
      }
    }
    send(res, 200, {
      ok: true,
      deviceId: devId,
      serial,
      source: 'fallback',
      warning: !adbPath ? '未检测到可用的 adb（请先在「环境与模拟」安装 Android SDK 工具链）' : '该设备未配置序列号（serial），已返回基础占位节点',
      capturedAt,
      nodes: [
        { class: 'android.widget.FrameLayout', resourceId: 'android:id/content', text: '', contentDesc: '', clickable: false, depth: 0, index: 0 },
      ],
    })
    return true
  }

  /* ---------------- Android adb 端口转发管理（#447） ---------------- */
  if (path === '/tp/api/android/ports') {
    const SERIAL_RE = /^[A-Za-z0-9._:-]{1,120}$/
    const resolveAdb = async (): Promise<string | null> => {
      try {
        const state = await rc.services.getAndroidToolchain().probe()
        if (state?.sdk?.adb) return state.sdk.adb
      } catch {
        // 工具链探测异常时回退到宿主 PATH 解析，避免阻断端口转发查询
      }
      if (ctx.subprocess) {
        try {
          return await ctx.subprocess.resolveExecutable('adb')
        } catch {
          // 宿主 PATH 未安装 adb 时返回 null，交由上层按 adbAvailable=false 降级
        }
      }
      return null
    }
    const parsePortList = (stdout: string): Array<{ serial: string; local: string; remote: string }> =>
      stdout
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean)
        .map((line) => {
          const parts = line.split(/\s+/)
          return { serial: parts[0] ?? '', local: parts[1] ?? '', remote: parts[2] ?? '' }
        })
        .filter((r) => r.local && r.remote)

    if (method === 'GET') {
      const serial = (url.searchParams.get('serial') ?? '').trim()
      if (serial && !SERIAL_RE.test(serial)) throw new HttpError(422, '设备序列号格式不合法')
      const adbPath = await resolveAdb()
      if (!adbPath) {
        send(res, 200, { ok: true, serial: serial || null, adbAvailable: false, reverse: [], forward: [] })
        return true
      }
      const prefix = serial ? ['-s', serial] : []
      const revRes = await execTextCommand(adbPath, [...prefix, 'reverse', '--list'], { timeoutMs: 3_000 })
      const reverse = revRes.code === 0 ? parsePortList(revRes.stdout) : []
      const fwdRes = await execTextCommand(adbPath, [...prefix, 'forward', '--list'], { timeoutMs: 3_000 })
      const forward = fwdRes.code === 0 ? parsePortList(fwdRes.stdout) : []
      send(res, 200, { ok: true, serial: serial || null, adbAvailable: true, reverse, forward })
      return true
    }

    if (method === 'POST') {
      const raw = (await readJson(req)) as { serial?: unknown; direction?: unknown; localPort?: unknown; remotePort?: unknown }
      const serial = typeof raw.serial === 'string' ? raw.serial.trim() : ''
      const direction = raw.direction === 'forward' ? 'forward' : raw.direction === 'reverse' ? 'reverse' : ''
      const localPort = Number(raw.localPort)
      const remotePort = Number(raw.remotePort)
      if (!serial || !SERIAL_RE.test(serial)) throw new HttpError(422, '请提供合法的设备序列号 serial')
      if (!direction) throw new HttpError(422, '转发方向必须为 reverse 或 forward')
      if (!Number.isInteger(localPort) || localPort < 1 || localPort > 65535) throw new HttpError(422, '宿主机端口需为 1–65535 整数')
      if (!Number.isInteger(remotePort) || remotePort < 1 || remotePort > 65535) throw new HttpError(422, '设备端口需为 1–65535 整数')
      const adbPath = await resolveAdb()
      if (!adbPath) throw new HttpError(503, '未检测到可用 adb，请先安装 Android SDK 工具链')
      const args =
        direction === 'reverse'
          ? ['-s', serial, 'reverse', `tcp:${remotePort}`, `tcp:${localPort}`]
          : ['-s', serial, 'forward', `tcp:${localPort}`, `tcp:${remotePort}`]
      const addRes = await execTextCommand(adbPath, args, { timeoutMs: 5_000 })
      if (addRes.code !== 0) {
        throw new HttpError(500, `执行 adb ${direction} 失败：${(addRes.stderr || addRes.stdout || `exit=${addRes.code}`).trim()}`)
      }
      await writeAudit('android.port.add', serial, `${direction} host=${localPort} device=${remotePort}`)
      send(res, 200, { ok: true, serial, direction, localPort, remotePort })
      return true
    }

    if (method === 'DELETE') {
      const raw = (await readJson(req).catch(() => ({}))) as { serial?: unknown; direction?: unknown; spec?: unknown }
      const serial = typeof raw.serial === 'string' ? raw.serial.trim() : ''
      const direction = raw.direction === 'forward' ? 'forward' : raw.direction === 'reverse' ? 'reverse' : ''
      const spec = typeof raw.spec === 'string' ? raw.spec.trim() : ''
      if (!serial || !SERIAL_RE.test(serial)) throw new HttpError(422, '请提供合法的设备序列号 serial')
      if (!direction) throw new HttpError(422, '转发方向必须为 reverse 或 forward')
      if (spec && !/^tcp:\d{1,5}$/.test(spec)) throw new HttpError(422, '端口规格仅支持 tcp:<port>')
      const adbPath = await resolveAdb()
      if (!adbPath) throw new HttpError(503, '未检测到可用 adb')
      const args = spec ? ['-s', serial, direction, '--remove', spec] : ['-s', serial, direction, '--remove-all']
      const rmRes = await execTextCommand(adbPath, args, { timeoutMs: 5_000 })
      if (rmRes.code !== 0) {
        throw new HttpError(500, `移除 adb ${direction} 规则失败：${(rmRes.stderr || rmRes.stdout || `exit=${rmRes.code}`).trim()}`)
      }
      await writeAudit('android.port.remove', serial, `${direction} ${spec || 'all'}`)
      send(res, 200, { ok: true, serial, direction, removed: spec || 'all' })
      return true
    }
  }

  return false
}
