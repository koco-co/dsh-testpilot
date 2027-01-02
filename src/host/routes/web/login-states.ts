/**
 * Web 自动化：可复用登录状态管理（WSTATE-###）。
 *
 * 账号密码仅存入 DSH credentials 引用，storageState JSON 落盘至工作区产物目录（0o600），
 * 存储域记录严禁保存明文密码、Cookie 或 Token。
 */

import { existsSync } from 'node:fs'
import { chmod, mkdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import {
  webLoginStateCreate,
  webLoginStatePatch,
  type WebAutoTask,
  type WebLoginState,
  type WebScript,
} from '../../../shared/entities.js'
import { toErrorMessage } from '../../../shared/utils.js'
import {
  DEFAULT_PROJECT_ID,
  HttpError,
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

const WSTATE_FILE_RE = /^WSTATE-\d{3,}\.json$/

function wstateCredentialRef(id: string): string {
  return `TESTPILOT_WSTATE_${id.replace(/[^A-Za-z0-9_]/g, '_')}_SECRET`.toUpperCase()
}

export async function resolveLoginStatePath(
  rc: RouteContext,
  loginStateId: string | null | undefined,
): Promise<string | undefined> {
  if (!loginStateId) return undefined
  const table = rc.tableOf<WebLoginState>('webloginstates')
  const state = await table.get(loginStateId)
  if (!state || !state.storageStateFile || !WSTATE_FILE_RE.test(state.storageStateFile)) return undefined
  const { root } = await rc.services.resolveArtifactPaths(rc.activeProjectId)
  const filePath = join(root, 'web-states', state.storageStateFile)
  return existsSync(filePath) ? filePath : undefined
}

async function describeLoginState(rc: RouteContext, item: WebLoginState) {
  let hasSecret = false
  if (item.secretCredentialRef && rc.ctx.credentials) {
    const desc = await rc.ctx.credentials.describe(item.secretCredentialRef).catch(() => ({ configured: false }))
    hasSecret = desc.configured === true
  }
  const resolvedPath = await resolveLoginStatePath(rc, item.id).catch(() => undefined)
  return {
    ...item,
    hasSecret,
    hasStorageFile: Boolean(resolvedPath),
  }
}

export const webLoginStateRoutes = [
  defineRoute({
    method: 'GET',
    pattern: '/tp/api/web/login-states',
    guard: 'read',
    handler: async ({ rc }) => {
      const rows = (await collect(rc.tableOf<WebLoginState>('webloginstates'))).sort((a, b) =>
        b.updatedAt.localeCompare(a.updatedAt),
      )
      const items = await Promise.all(rows.map((row) => describeLoginState(rc, row)))
      send(rc.res, 200, { ok: true, items })
    },
  }),
  defineRoute({
    method: 'POST',
    pattern: '/tp/api/web/login-states',
    guard: 'write',
    schema: webLoginStateCreate,
    handler: async ({ rc, body }) => {
      let loginUrl = (body.loginUrl ?? '').trim()
      if (body.environmentId) {
        const env = await rc.tables.environments.get(body.environmentId)
        if (!env) throw new HttpError(404, `测试环境不存在：${body.environmentId}`)
        if (!loginUrl) loginUrl = env.baseUrl
      }
      if (loginUrl && !/^https?:\/\//i.test(loginUrl)) {
        throw new HttpError(422, '登录页地址须以 http:// 或 https:// 开头')
      }
      const id = await nextEntityId(rc.domain, DEFAULT_PROJECT_ID, 'wstate')
      let secretCredentialRef: string | null = null
      if (typeof body.password === 'string' && body.password.length > 0) {
        if (!rc.ctx.credentials) {
          throw new HttpError(503, '当前宿主未提供 credentials 服务，无法安全保存登录密码')
        }
        secretCredentialRef = wstateCredentialRef(id)
        await rc.ctx.credentials.set(secretCredentialRef, body.password)
      }
      const at = nowIso()
      const item: WebLoginState = {
        id,
        projectId: rc.activeProjectId,
        name: body.name,
        roleLabel: body.roleLabel ?? '',
        environmentId: body.environmentId ?? null,
        loginUrl,
        accountHint: (body.accountHint ?? '').trim(),
        secretCredentialRef,
        storageStateFile: null,
        verifiedStatus: 'unverified',
        verifiedAt: null,
        createdAt: at,
        updatedAt: at,
        createdBy: createdByOf(rc.req),
      }
      await rc.tableOf<WebLoginState>('webloginstates').put(id, item)
      send(rc.res, 201, { ok: true, item: await describeLoginState(rc, item) })
    },
  }),
  defineRoute({
    method: 'PATCH',
    pattern: '/tp/api/web/login-states/:id',
    guard: 'write',
    schema: webLoginStatePatch,
    handler: async ({ rc, params, body }) => {
      const table = rc.tableOf<WebLoginState>('webloginstates')
      const existing = await table.get(params.id)
      if (!existing) throw new HttpError(404, `登录状态不存在：${params.id}`)
      let secretCredentialRef = existing.secretCredentialRef
      if (typeof body.password === 'string' && body.password.length > 0) {
        if (!rc.ctx.credentials) {
          throw new HttpError(503, '当前宿主未提供 credentials 服务，无法安全更新登录密码')
        }
        secretCredentialRef = existing.secretCredentialRef ?? wstateCredentialRef(existing.id)
        await rc.ctx.credentials.set(secretCredentialRef, body.password)
      }
      const { password: _pw, ...patch } = body
      const updated: WebLoginState = {
        ...existing,
        ...patch,
        secretCredentialRef,
        updatedAt: nowIso(),
      }
      await table.put(existing.id, updated)
      send(rc.res, 200, { ok: true, item: await describeLoginState(rc, updated) })
    },
  }),
  defineRoute({
    method: 'POST',
    pattern: '/tp/api/web/login-states/:id/capture',
    guard: 'write',
    handler: async ({ rc, params }) => {
      const table = rc.tableOf<WebLoginState>('webloginstates')
      const state = await table.get(params.id)
      if (!state) throw new HttpError(404, `登录状态不存在：${params.id}`)
      const raw = (await readJson(rc.req).catch(() => ({}))) as {
        username?: unknown
        password?: unknown
        manualWindow?: unknown
        loginUrl?: unknown
        timeoutMs?: unknown
      }
      let targetUrl =
        typeof raw.loginUrl === 'string' && raw.loginUrl.trim() ? raw.loginUrl.trim() : state.loginUrl.trim()
      if (!targetUrl && state.environmentId) {
        const env = await rc.tables.environments.get(state.environmentId)
        targetUrl = env?.baseUrl ?? ''
      }
      if (!targetUrl || !/^https?:\/\//i.test(targetUrl)) {
        throw new HttpError(422, '请先为该登录状态配置合法的登录页 URL 或关联环境')
      }
      const wsSec = await getWorkspaceSecurityConfig(rc.domain, rc.activeProjectId)
      const check = await checkTargetUrlStrict(targetUrl, wsSec.allowlist)
      if (!check.ok) {
        throw new HttpError(422, check.message, check.allowlistBlocked ? 'ALLOWLIST_BLOCKED' : undefined)
      }
      const manualWindow = raw.manualWindow === true
      const username = typeof raw.username === 'string' && raw.username.trim() ? raw.username.trim() : state.accountHint
      let password = typeof raw.password === 'string' && raw.password.length > 0 ? raw.password : ''
      if (!password && state.secretCredentialRef && rc.ctx.credentials) {
        const resolved = await rc.ctx.credentials.resolve(state.secretCredentialRef).catch(() => undefined)
        password = resolved?.value ?? ''
      }
      if (!manualWindow && (!username || !password)) {
        throw new HttpError(422, '自动采集需提供账号与密码（或在登录状态中先保存凭据引用），扫码/短信请使用手动窗口模式')
      }

      const { root } = await rc.services.resolveArtifactPaths(rc.activeProjectId)
      const statesDir = join(root, 'web-states')
      await mkdir(statesDir, { recursive: true, mode: 0o700 })
      const fileName = `${state.id}.json`
      const filePath = join(statesDir, fileName)

      const browser = await chromium.launch({ channel: 'chrome', headless: !manualWindow })
      try {
        const context = await browser.newContext()
        const page = await context.newPage()
        page.setDefaultTimeout(20_000)
        await page.goto(targetUrl, { waitUntil: 'domcontentloaded', timeout: 25_000 })
        let capturedDetail = ''
        if (manualWindow) {
          const waitMs =
            typeof raw.timeoutMs === 'number' && Number.isFinite(raw.timeoutMs)
              ? Math.min(Math.max(raw.timeoutMs, 10_000), 180_000)
              : 120_000
          const deadline = Date.now() + waitMs
          while (Date.now() < deadline) {
            if (page.isClosed()) break
            const count = await page
              .evaluate(() => localStorage.length + (document.cookie ? 1 : 0))
              .catch(() => 0)
            if (count > 0 && /member|profile|home|dashboard|orders/i.test(page.url())) break
            await page.waitForTimeout(1000).catch(() => undefined)
          }
          capturedDetail = 'manual-window'
        } else {
          // 优先尝试标准同源 API 登录（适配 shop.mstest.vip 等前后端分离站点），失败则回退表单填写
          const apiResult = await page
            .evaluate(
              async ({ u, p }) => {
                const payloads = [
                  { account: u, password: p },
                  { username: u, password: p },
                  { email: u, password: p },
                ]
                for (const body of payloads) {
                  try {
                    const res = await fetch('/api/auth/login', {
                      method: 'POST',
                      headers: { 'content-type': 'application/json' },
                      body: JSON.stringify(body),
                    })
                    if (!res.ok) continue
                    const data = await res.json().catch(() => null)
                    const token = data?.data?.accessToken || data?.data?.token || data?.accessToken || data?.token
                    if (typeof token === 'string' && token.length > 0) {
                      localStorage.setItem('token', token)
                      localStorage.setItem('accessToken', token)
                      if (data?.data?.user) localStorage.setItem('user', JSON.stringify(data.data.user))
                      return { ok: true, mode: 'api-token', status: res.status }
                    }
                    if (data?.code === 0 || data?.ok === true) {
                      return { ok: true, mode: 'api-cookie', status: res.status }
                    }
                  } catch {
                    /* try next payload */
                  }
                }
                return { ok: false, status: 0 }
              },
              { u: username, p: password },
            )
            .catch(() => ({ ok: false, status: 0 }))

          if (apiResult.ok) {
            capturedDetail = 'mode' in apiResult && apiResult.mode ? String(apiResult.mode) : 'api-login'
            await page.reload({ waitUntil: 'domcontentloaded', timeout: 20_000 }).catch(() => undefined)
          } else {
            const userInput = page
              .locator('input[type="text"], input[type="email"], input[name*="user" i], input[name*="account" i]')
              .first()
            const passInput = page.locator('input[type="password"]').first()
            if ((await userInput.isVisible().catch(() => false)) && (await passInput.isVisible().catch(() => false))) {
              await userInput.fill(username)
              await passInput.fill(password)
              const submitBtn = page
                .locator('button[type="submit"], button:has-text("登录"), button:has-text("Login")')
                .first()
              if (await submitBtn.isVisible().catch(() => false)) {
                await submitBtn.click()
                await page.waitForLoadState('domcontentloaded', { timeout: 15_000 }).catch(() => undefined)
                await page.waitForTimeout(800)
              }
              capturedDetail = 'form-login'
            } else {
              throw new HttpError(422, `未能从 ${targetUrl} 自动识别登录表单或 /api/auth/login 接口，请使用手动窗口模式`)
            }
          }
        }
        await context.storageState({ path: filePath })
        await chmod(filePath, 0o600).catch(() => undefined)
        await context.close()
        const at = nowIso()
        const updated: WebLoginState = {
          ...state,
          storageStateFile: fileName,
          verifiedStatus: 'valid',
          verifiedAt: at,
          updatedAt: at,
        }
        await table.put(state.id, updated)
        await rc.services.writeAudit('web.login_state.capture', state.id, `mode=${capturedDetail} url=${targetUrl}`)
        send(rc.res, 200, { ok: true, item: await describeLoginState(rc, updated), mode: capturedDetail })
      } catch (err) {
        if (err instanceof HttpError) throw err
        throw new HttpError(500, `采集登录态失败：${toErrorMessage(err)}`)
      } finally {
        await browser.close().catch(() => undefined)
      }
    },
  }),
  defineRoute({
    method: 'DELETE',
    pattern: '/tp/api/web/login-states/:id',
    guard: 'human-ui',
    guardLevel: 'L2',
    guardLabel: '删除 Web 登录状态',
    handler: async ({ rc, params }) => {
      const table = rc.tableOf<WebLoginState>('webloginstates')
      const existing = await table.get(params.id)
      if (!existing) throw new HttpError(404, `登录状态不存在：${params.id}`)
      const scripts = await collect(rc.tables.webscripts)
      const referencingScripts = scripts.filter(
        (s: WebScript) => !s.deletedAt && s.loginStateId === params.id,
      )
      if (referencingScripts.length > 0) {
        throw new HttpError(
          409,
          `该登录状态正被 Web 脚本 ${referencingScripts.map((s) => s.id).join('、')} 引用，请先解绑后再删除`,
        )
      }
      const tasks = await collect(rc.tableOf<WebAutoTask>('webautotasks'))
      const referencingTasks = tasks.filter((t) => t.loginStateId === params.id)
      if (referencingTasks.length > 0) {
        throw new HttpError(
          409,
          `该登录状态正被自主测试任务 ${referencingTasks.map((t) => t.id).join('、')} 引用，请先解绑后再删除`,
        )
      }
      if (existing.storageStateFile && WSTATE_FILE_RE.test(existing.storageStateFile)) {
        const { root } = await rc.services.resolveArtifactPaths(rc.activeProjectId)
        await rm(join(root, 'web-states', existing.storageStateFile), { force: true }).catch(() => undefined)
      }
      if (existing.secretCredentialRef && rc.ctx.credentials) {
        await rc.ctx.credentials.unset(existing.secretCredentialRef).catch(() => undefined)
      }
      await table.delete?.(params.id)
      send(rc.res, 200, { ok: true, id: params.id })
    },
  }),
]
