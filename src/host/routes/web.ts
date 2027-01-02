/** Host 路由模块：web（声明式路由样板，P1-1） */

import { copyFile, mkdir, readdir, readFile, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { basename, join, resolve as resolvePath, sep } from 'node:path'
import { diffPngBuffers } from '../visual-diff.js'
import {
  webFlowCreate,
  webFlowPatch,
  type AutomationBatch,
  type Environment,
  type Run,
  type TestCase,
  type WebFlow,
  type WebScript,
  webScriptCreate,
  webScriptPatch,
} from '../../shared/entities.js'
import { toErrorMessage } from '../../shared/utils.js'
import {
  DEFAULT_PROJECT_ID,
  HttpError,
  assertHumanUiAction,
  assertVersionMatch,
  checkTargetUrlStrict,
  createdByOf,
  formatZodIssue,
  getWorkspaceSecurityConfig,
  hasValidUiNonce,
  isAiOrCliRequest,
  nextVersion,
  nowIso,
  paginateItems,
  readJson,
  send,
} from '../core/http.js'
import { assertCanDeleteAutomationAsset, markDeletedAssetReferences } from '../core/references.js'
import { createRouter, defineRoute } from '../core/router.js'
import type { RouteContext } from '../core/route-context.js'
import { collect, nextEntityId } from '../core/storage.js'
import { describeHostError } from '../errors.js'
import {
  artifactsRoot,
  buildControlledExploreScript,
  probeWritableDir,
  runWebCodegen,
  runWebScript,
  writeRunLog,
  type WebOutcome,
} from '../web.js'
import { redactText } from '../redact.js'
import { emitRunEvent } from '../core/run-events.js'
import { recomputeCasesForRun } from '../core/traceability.js'
import { RUN_WORKER_ID, putRunIfNotTerminal, startRunHeartbeat } from '../core/run-lifecycle.js'
import { resolveLoginStatePath, webLoginStateRoutes } from './web/login-states.js'
import { webAutonomousRoutes } from './web/autonomous.js'
import { generateScriptFromGoal, snapshotPageDom } from './web/ai-replay.js'
import type { Suite } from '../../shared/entities.js'

const UNVERIFIED_CLAIM_RE =
  /(?:[（(]\s*)?(?:已(?:在本地)?(?:实测|验证)(?:连续[^，,。；;）)\n]{0,16})?(?:回放)?(?:全绿|通过)|(?:在)?本地回放(?:连续[^，,。；;）)\n]{0,12})?(?:全绿|通过)|实测(?:连续[^，,。；;）)\n]{0,16})?(?:回放)?(?:全绿|通过))(?:\s*[）)])?/g

function sanitizeUnverifiedWebDescription(description: string, hasPassedRun: boolean): string {
  if (hasPassedRun || !description) return description
  return description
    .replace(UNVERIFIED_CLAIM_RE, '')
    .replace(/[；;，,、\s]{2,}/g, '，')
    .replace(/^[；;，,。、\s]+|[；;，,、\s]+$/g, '')
}

function webOutcomeError(
  error: unknown,
  secrets: string[],
  fallback = 'Web 脚本执行失败，请检查脚本与目标页面状态',
): { error: string | null; errorDetail: string | null } {
  if (!error) return { error: null, errorDetail: null }
  const described = describeHostError(error, { fallback })
  return { error: redactText(described.message, secrets), errorDetail: redactText(described.detail, secrets) }
}

const makeWebAudit = (script: WebScript, networkAccessed: boolean) => ({
  scriptId: script.id,
  scriptName: script.name,
  scriptCreator: script.createdBy,
  sourceCaseId: script.sourceCaseId ?? null,
  batchId: script.batchId ?? null,
  permissionMode: 'vm-isolated' as const,
  networkAccessed,
})

const webAuditDetail = (
  script: WebScript,
  status: string,
  networkAccessed: boolean | undefined,
  runId: string,
): string => {
  const source = [
    `脚本来源=${script.id} ${script.name}（${script.createdBy === 'ai' ? 'AI 生成' : '人工创建'}）`,
    script.sourceCaseId ? `来源用例=${script.sourceCaseId}` : '',
    script.batchId ? `来源批次=${script.batchId}` : '',
  ]
    .filter(Boolean)
    .join(' ')
  const network = networkAccessed === undefined ? '待执行' : networkAccessed ? '是' : '否'
  return `${source} 权限模式=vm-isolated 网络访问=${network} 状态=${status} 运行=${runId}`
}

async function passedWebScriptIds(rc: RouteContext): Promise<Set<string>> {
  const passed = new Set<string>()
  for await (const [, run] of rc.tables.runs.entries()) {
    if (run.kind !== 'web' || run.status !== 'passed') continue
    const m = /^web:\/\/([^/?#]+)/.exec(run.request?.url ?? '')
    if (m?.[1]) passed.add(m[1])
  }
  return passed
}

async function resolveRunScreenshotFile(
  rc: RouteContext,
  runId: string,
  artifactPath: string,
): Promise<{ artRoot: string; file: string }> {
  if (!/^[A-Za-z0-9_-]{1,80}$/.test(runId)) throw new HttpError(422, 'runId 格式不合法')
  const { root: artRoot } = await rc.services.resolveArtifactPaths(rc.activeProjectId)
  const runDir = resolvePath(artRoot, 'runs', runId)
  const file = resolvePath(runDir, artifactPath)
  if (!file.startsWith(runDir + sep) || !existsSync(file)) {
    throw new HttpError(404, `运行截图产物不存在：${runId}/${artifactPath}`)
  }
  return { artRoot, file }
}

const webRouter = createRouter([
  ...webLoginStateRoutes,
  ...webAutonomousRoutes,
  /* ---------------- Web 公共流程（v1.5）：可复用步骤片段 ---------------- */
  defineRoute({
    method: 'GET',
    pattern: '/tp/api/weflows',
    guard: 'read',
    handler: async ({ rc }) => {
      const rows = (await collect(rc.tableOf<WebFlow>('webflows'))).sort((a, b) => a.id.localeCompare(b.id))
      send(rc.res, 200, { ok: true, items: rows })
    },
  }),
  defineRoute({
    method: 'POST',
    pattern: '/tp/api/weflows',
    guard: 'write',
    schema: webFlowCreate,
    handler: async ({ rc, body }) => {
      const id = await nextEntityId(rc.store, DEFAULT_PROJECT_ID, 'flow')
      const at = nowIso()
      const flow: WebFlow = {
        id,
        name: body.name,
        description: body.description ?? '',
        content: body.content,
        meta: { createdAt: at, updatedAt: at, createdBy: createdByOf(rc.req) },
      }
      await rc.tableOf<WebFlow>('webflows').put(id, flow)
      send(rc.res, 201, { ok: true, item: flow })
    },
  }),
  defineRoute({
    method: 'GET',
    pattern: '/tp/api/weflows/:id',
    guard: 'read',
    handler: async ({ rc, params }) => {
      const existing = (await rc.tableOf<WebFlow>('webflows').get(params.id)) ?? null
      if (!existing) throw new HttpError(404, `公共流程不存在：${params.id}`)
      send(rc.res, 200, { ok: true, item: existing })
    },
  }),
  defineRoute({
    method: 'PATCH',
    pattern: '/tp/api/weflows/:id',
    guard: 'write',
    handler: async ({ rc, params }) => {
      const table = rc.tableOf<WebFlow>('webflows')
      const existing = (await table.get(params.id)) ?? null
      if (!existing) throw new HttpError(404, `公共流程不存在：${params.id}`)
      const rawBody = (await readJson(rc.req)) as Record<string, unknown>
      if (
        typeof rawBody?.expectedUpdatedAt === 'string' &&
        rawBody.expectedUpdatedAt.trim().length > 0 &&
        rawBody.expectedUpdatedAt !== existing.meta.updatedAt
      ) {
        throw new HttpError(409, '该资产已被他处修改，请刷新后合并处理', 'VERSION_CONFLICT')
      }
      assertVersionMatch(
        { version: (existing.meta as { version?: number }).version ?? 1 },
        rawBody?.expectedVersion ?? rawBody?.version,
      )
      const input = webFlowPatch.safeParse(rawBody)
      if (!input.success) throw new HttpError(422, formatZodIssue(input.error.issues))
      const updated: WebFlow = {
        ...existing,
        ...(input.data.name !== undefined ? { name: input.data.name } : {}),
        ...(input.data.description !== undefined ? { description: input.data.description } : {}),
        ...(input.data.content !== undefined ? { content: input.data.content } : {}),
        meta: {
          ...existing.meta,
          updatedAt: nowIso(),
          version: nextVersion({ version: (existing.meta as { version?: number }).version ?? 1 }),
        } as WebFlow['meta'],
      }
      await table.put(params.id, updated)
      send(rc.res, 200, { ok: true, item: updated })
    },
  }),
  defineRoute({
    method: 'DELETE',
    pattern: '/tp/api/weflows/:id',
    guard: 'human-ui',
    guardLevel: 'L2',
    guardLabel: '删除 Web 公共流程',
    handler: async ({ rc, params }) => {
      const table = rc.tableOf<WebFlow>('webflows')
      const existing = (await table.get(params.id)) ?? null
      if (!existing) throw new HttpError(404, `公共流程不存在：${params.id}`)
      await table.delete?.(params.id)
      send(rc.res, 200, { ok: true })
    },
  }),

  /* ---------- M3：Web 自动化脚本与执行 ---------- */
  defineRoute({
    method: 'GET',
    pattern: '/tp/api/webscripts',
    guard: 'read',
    handler: async ({ rc }) => {
      const passedIds = await passedWebScriptIds(rc)
      const all = (await collect(rc.tables.webscripts))
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
        .map((item) => ({
          ...item,
          description: sanitizeUnverifiedWebDescription(item.description, passedIds.has(item.id)),
        }))
      send(rc.res, 200, { ok: true, ...paginateItems(all, rc.url.searchParams, 50, 200) })
    },
  }),
  defineRoute({
    method: 'POST',
    pattern: '/tp/api/webscripts',
    guard: 'write',
    schema: webScriptCreate,
    handler: async ({ rc, body }) => {
      const sourceCaseId = body.sourceCaseId ?? null
      const casesTable = rc.tableOf<TestCase>('cases')
      let existingCase: TestCase | undefined
      if (sourceCaseId) {
        existingCase = await casesTable.get(sourceCaseId)
        if (!existingCase) throw new HttpError(404, `来源用例不存在：${sourceCaseId}`)
        if (existingCase.webScriptId && !body.rebind) {
          throw new HttpError(
            409,
            `用例 ${sourceCaseId} 已关联脚本 ${existingCase.webScriptId}，如需改绑请传 rebind=true`,
          )
        }
      }
      if (body.status === 'confirmed') {
        assertHumanUiAction(rc.req, '直接创建已确认 Web 脚本')
      }
      const id = await nextEntityId(rc.domain, DEFAULT_PROJECT_ID, 'web')
      const at = nowIso()
      const item: WebScript = {
        id,
        projectId: rc.activeProjectId,
        name: body.name,
        description: sanitizeUnverifiedWebDescription(body.description ?? '', false),
        source: body.source,
        headless: body.headless ?? true,
        ...(body.browser ? { browser: body.browser } : {}),
        lastRunId: null,
        sourceCaseId,
        batchId: body.batchId ?? null,
        ...(body.moduleId !== undefined ? { moduleId: body.moduleId } : {}),
        originKind: body.originKind ?? (sourceCaseId ? 'case_sync' : 'manual'),
        ...(body.environmentId !== undefined ? { environmentId: body.environmentId } : {}),
        ...(body.loginStateId !== undefined ? { loginStateId: body.loginStateId } : {}),
        deletedAt: null,
        status: body.status ?? (!isAiOrCliRequest(rc.req) && hasValidUiNonce(rc.req) ? 'confirmed' : 'draft'),
        createdAt: at,
        updatedAt: at,
        createdBy: createdByOf(rc.req),
      }
      await rc.tables.webscripts.put(id, item)
      if (existingCase && sourceCaseId) {
        await casesTable.put(sourceCaseId, { ...existingCase, webScriptId: id, updatedAt: at })
      }
      await rc.services.recordGenerated('webscript', [id])
      send(rc.res, 201, { ok: true, item })
    },
  }),
  defineRoute({
    method: 'POST',
    pattern: '/tp/api/webscripts/codegen',
    guard: 'write',
    handler: async ({ rc }) => {
      const raw = (await readJson(rc.req)) as { url?: unknown; environmentId?: unknown; timeoutMs?: unknown }
      const envId =
        typeof raw.environmentId === 'string' && raw.environmentId.trim() ? raw.environmentId.trim() : undefined
      let envBaseUrl: string | undefined
      if (envId) {
        const env = await rc.tables.environments.get(envId)
        if (!env) throw new HttpError(404, `测试环境不存在：${envId}`)
        envBaseUrl = env.baseUrl
      }
      const targetUrl = (typeof raw.url === 'string' ? raw.url.trim() : '') || envBaseUrl || ''
      if (!targetUrl || !/^https?:\/\//i.test(targetUrl)) {
        throw new HttpError(422, '请填写以 http:// 或 https:// 开头的合法录制地址')
      }
      const wsSec = await getWorkspaceSecurityConfig(rc.domain, rc.activeProjectId)
      const urlCheck = await checkTargetUrlStrict(targetUrl, wsSec.allowlist)
      if (!urlCheck.ok) {
        throw new HttpError(422, urlCheck.message, urlCheck.allowlistBlocked ? 'ALLOWLIST_BLOCKED' : undefined)
      }
      if (!rc.ctx.subprocess) throw new HttpError(503, '当前宿主未提供 subprocess 服务，无法启动 Playwright 录制器')
      const nodeExe = await rc.ctx.subprocess.resolveExecutable('node')
      const outcome = await runWebCodegen(rc.ctx.subprocess.spawn.bind(rc.ctx.subprocess), nodeExe, {
        url: targetUrl,
        baseUrl: envBaseUrl,
        timeoutMs: typeof raw.timeoutMs === 'number' ? raw.timeoutMs : undefined,
      })
      if (!outcome.ok) throw new HttpError(500, outcome.error ?? '启动 Playwright 录制器失败')
      let batchId: string | null = null
      if (!outcome.empty && outcome.source) {
        const at = nowIso()
        const bId = await nextEntityId(rc.domain, DEFAULT_PROJECT_ID, 'abatch')
        const recordBatch: AutomationBatch = {
          id: bId,
          projectId: rc.activeProjectId,
          name: `手动录制 · ${targetUrl}`.slice(0, 120),
          docId: null,
          caseIds: ['CASE-001'],
          status: 'finished',
          mode: 'manual_record',
          targetUrl,
          environmentId: envId ?? null,
          generatedScriptIds: [],
          createdAt: at,
          updatedAt: at,
          createdBy: createdByOf(rc.req),
        }
        await rc.tableOf<AutomationBatch>('automationbatches').put(bId, recordBatch)
        batchId = bId
      }
      send(rc.res, 200, {
        ok: true,
        url: targetUrl,
        source: outcome.source,
        rawSource: outcome.rawSource,
        empty: outcome.empty,
        batchId,
      })
    },
  }),
  defineRoute({
    method: 'POST',
    pattern: '/tp/api/webscripts/ai-record',
    guard: 'write',
    handler: async ({ rc }) => {
      const raw = (await readJson(rc.req)) as {
        name?: unknown
        goal?: unknown
        url?: unknown
        environmentId?: unknown
        moduleId?: unknown
        loginStateId?: unknown
        sourceCaseId?: unknown
      }
      const goal = typeof raw.goal === 'string' ? raw.goal.trim() : ''
      if (!goal) throw new HttpError(422, '请填写 AI 录制目标')
      const envId =
        typeof raw.environmentId === 'string' && raw.environmentId.trim() ? raw.environmentId.trim() : null
      let envBaseUrl = ''
      if (envId) {
        const env = await rc.tables.environments.get(envId)
        if (!env) throw new HttpError(404, `测试环境不存在：${envId}`)
        envBaseUrl = env.baseUrl
      }
      const targetUrl = (typeof raw.url === 'string' ? raw.url.trim() : '') || envBaseUrl
      if (!targetUrl || !/^https?:\/\//i.test(targetUrl)) {
        throw new HttpError(422, '请填写合法的目标站点地址或选择已配置 baseUrl 的测试环境')
      }
      const wsSec = await getWorkspaceSecurityConfig(rc.domain, rc.activeProjectId)
      const urlCheck = await checkTargetUrlStrict(targetUrl, wsSec.allowlist)
      if (!urlCheck.ok) {
        throw new HttpError(422, urlCheck.message, urlCheck.allowlistBlocked ? 'ALLOWLIST_BLOCKED' : undefined)
      }
      const loginStateId =
        typeof raw.loginStateId === 'string' && raw.loginStateId.trim() ? raw.loginStateId.trim() : null
      const moduleId = typeof raw.moduleId === 'string' && raw.moduleId.trim() ? raw.moduleId.trim() : null
      const sourceCaseId =
        typeof raw.sourceCaseId === 'string' && /^CASE-\d{3,}$/.test(raw.sourceCaseId) ? raw.sourceCaseId : null
      const storageStatePath = await resolveLoginStatePath(rc, loginStateId)

      const batchId = await nextEntityId(rc.domain, DEFAULT_PROJECT_ID, 'abatch')
      const at0 = nowIso()
      const batchesTbl = rc.tableOf<AutomationBatch>('automationbatches')
      const batch: AutomationBatch = {
        id: batchId,
        projectId: rc.activeProjectId,
        name: (typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim() : `AI 录制 · ${goal}`).slice(0, 120),
        docId: null,
        caseIds: [sourceCaseId ?? 'CASE-001'],
        status: 'active',
        mode: 'ai_record',
        targetUrl,
        environmentId: envId,
        goal: goal.slice(0, 2000),
        generatedScriptIds: [],
        createdAt: at0,
        updatedAt: at0,
        createdBy: 'ai',
      }
      await batchesTbl.put(batchId, batch)

      const dom = await snapshotPageDom({
        url: targetUrl,
        allowlist: wsSec.allowlist,
        storageStatePath,
      })
      const generated = await generateScriptFromGoal(rc, {
        goal,
        nameHint: typeof raw.name === 'string' ? raw.name.trim() : undefined,
        url: targetUrl,
        dom,
        label: 'Web AI 录制生成',
      })
      const id = await nextEntityId(rc.domain, DEFAULT_PROJECT_ID, 'web')
      const at = nowIso()
      const item: WebScript = {
        id,
        projectId: rc.activeProjectId,
        name: (typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim() : generated.name).slice(0, 120),
        description: sanitizeUnverifiedWebDescription(generated.description, false),
        source: generated.source,
        headless: true,
        browser: 'chromium',
        lastRunId: null,
        sourceCaseId,
        batchId,
        moduleId,
        originKind: 'ai_record',
        environmentId: envId,
        loginStateId,
        deletedAt: null,
        status: 'draft',
        createdAt: at,
        updatedAt: at,
        createdBy: 'ai',
      }
      await rc.tables.webscripts.put(id, item)
      const finishedBatch: AutomationBatch = {
        ...batch,
        status: 'finished',
        generatedScriptIds: [id],
        updatedAt: at,
      }
      await batchesTbl.put(batchId, finishedBatch)
      await rc.services.recordGenerated('webscript', [id])
      send(rc.res, 201, { ok: true, item, batch: finishedBatch, model: generated.model })
    },
  }),
  defineRoute({
    method: 'POST',
    pattern: '/tp/api/webscripts/save-suite',
    guard: 'write',
    handler: async ({ rc }) => {
      const raw = (await readJson(rc.req)) as {
        name?: unknown
        description?: unknown
        webScriptIds?: unknown
        browsers?: unknown
        confirmDrafts?: unknown
      }
      const name = typeof raw.name === 'string' ? raw.name.trim() : ''
      if (!name) throw new HttpError(422, '请填写测试套件名称')
      const ids = Array.isArray(raw.webScriptIds)
        ? Array.from(new Set(raw.webScriptIds.filter((x): x is string => typeof x === 'string' && /^WEB-\d{3,}$/.test(x))))
        : []
      if (ids.length === 0) throw new HttpError(422, '请至少选择一条 Web 用例')
      const confirmDrafts = raw.confirmDrafts === true
      if (confirmDrafts) assertHumanUiAction(rc.req, '批量确认草稿脚本并保存为套件')
      const unconfirmed: string[] = []
      const at = nowIso()
      for (const sid of ids) {
        const script = await rc.tables.webscripts.get(sid)
        if (!script || script.deletedAt) throw new HttpError(404, `Web 用例不存在或已在回收站：${sid}`)
        if ((script.status ?? 'confirmed') !== 'confirmed') {
          if (confirmDrafts) {
            await rc.tables.webscripts.put(sid, { ...script, status: 'confirmed', updatedAt: at })
          } else {
            unconfirmed.push(sid)
          }
        }
      }
      if (unconfirmed.length > 0) {
        throw new HttpError(
          422,
          `所选用例含未确认草稿（${unconfirmed.join('、')}），请先确认转正或勾选「自动确认草稿」`,
        )
      }
      const rawBrowsers = Array.isArray(raw.browsers) ? raw.browsers : []
      const browsers = rawBrowsers.filter(
        (b): b is 'chromium' | 'firefox' | 'webkit' => b === 'chromium' || b === 'firefox' || b === 'webkit',
      )
      const suiteId = await nextEntityId(rc.domain, DEFAULT_PROJECT_ID, 'suite')
      const suite: Suite = {
        id: suiteId,
        projectId: rc.activeProjectId,
        name: name.slice(0, 120),
        description: typeof raw.description === 'string' ? raw.description.slice(0, 500) : '',
        kind: 'web',
        scenarioIds: [],
        webScriptIds: ids,
        appScriptIds: [],
        browsers: browsers.length > 0 ? Array.from(new Set(browsers)) : ['chromium'],
        executionMode: 'serial',
        concurrency: 1,
        retryCount: 0,
        disabledIds: [],
        traceMode: 'on-failure',
        createdAt: at,
        updatedAt: at,
        createdBy: createdByOf(rc.req),
      }
      await rc.tables.suites.put(suiteId, suite)
      send(rc.res, 201, { ok: true, item: suite })
    },
  }),
  defineRoute({
    method: 'POST',
    pattern: '/tp/api/webscripts/:id/trash',
    guard: 'write',
    handler: async ({ rc, params }) => {
      const existing = await rc.tables.webscripts.get(params.id)
      if (!existing) throw new HttpError(404, `Web 脚本不存在：${params.id}`)
      const item: WebScript = { ...existing, deletedAt: nowIso(), updatedAt: nowIso() }
      await rc.tables.webscripts.put(params.id, item)
      send(rc.res, 200, { ok: true, item })
    },
  }),
  defineRoute({
    method: 'POST',
    pattern: '/tp/api/webscripts/:id/restore',
    guard: 'write',
    handler: async ({ rc, params }) => {
      const existing = await rc.tables.webscripts.get(params.id)
      if (!existing) throw new HttpError(404, `Web 脚本不存在：${params.id}`)
      const item: WebScript = { ...existing, deletedAt: null, updatedAt: nowIso() }
      await rc.tables.webscripts.put(params.id, item)
      send(rc.res, 200, { ok: true, item })
    },
  }),
  defineRoute({
    method: 'POST',
    pattern: '/tp/api/webscripts/explore',
    guard: 'write',
    handler: async ({ rc }) => {
      const raw = (await readJson(rc.req)) as { url?: unknown; environmentId?: unknown; maxSteps?: unknown }
      const envId =
        typeof raw.environmentId === 'string' && raw.environmentId.trim() ? raw.environmentId.trim() : undefined
      let envBaseUrl: string | undefined
      if (envId) {
        const env = await rc.tables.environments.get(envId)
        if (!env) throw new HttpError(404, `测试环境不存在：${envId}`)
        envBaseUrl = env.baseUrl
      }
      const targetUrl = (typeof raw.url === 'string' ? raw.url.trim() : '') || envBaseUrl || ''
      if (!targetUrl || !/^https?:\/\//i.test(targetUrl)) {
        throw new HttpError(422, '请填写以 http:// 或 https:// 开头的合法巡检地址')
      }
      const wsSec = await getWorkspaceSecurityConfig(rc.domain, rc.activeProjectId)
      const urlCheck = await checkTargetUrlStrict(targetUrl, wsSec.allowlist)
      if (!urlCheck.ok) {
        throw new HttpError(422, urlCheck.message, urlCheck.allowlistBlocked ? 'ALLOWLIST_BLOCKED' : undefined)
      }
      if (!rc.ctx.subprocess) throw new HttpError(503, '当前宿主未提供 subprocess 服务，无法启动受控巡检')
      const maxSteps =
        typeof raw.maxSteps === 'number' && Number.isFinite(raw.maxSteps)
          ? Math.min(Math.max(Math.round(raw.maxSteps), 1), 20)
          : 10
      const runId = await nextEntityId(rc.domain, DEFAULT_PROJECT_ID, 'run')
      const startedAt = nowIso()
      const { root: artRoot } = await rc.services.resolveArtifactPaths(rc.activeProjectId)
      const outcome = await runWebScript({
        runId,
        script: buildControlledExploreScript(maxSteps),
        baseUrl: targetUrl,
        variables: {},
        headless: true,
        timeoutMs: 90_000,
        spawn: rc.ctx.subprocess.spawn.bind(rc.ctx.subprocess),
        resolveExecutable: (command) => rc.ctx.subprocess!.resolveExecutable(command),
        artifactsRoot: artRoot,
        allowlist: wsSec.allowlist,
      })
      const finishedAt = nowIso()
      const run: Run = {
        id: runId,
        projectId: rc.activeProjectId,
        kind: 'web',
        artifactsDir: artRoot,
        status: outcome.status === 'passed' ? 'passed' : outcome.status === 'failed' ? 'failed' : 'error',
        interfaceId: null,
        environmentId: envId ?? null,
        sourceCaseId: null,
        request: { method: 'GET', url: targetUrl, headers: {}, body: null },
        response: null,
        assertions: [],
        extracted: {},
        steps: outcome.steps.map((s, idx) => ({
          index: idx,
          nodeId: `N${idx + 1}`,
          name: s.name,
          kind: 'web' as const,
          status: s.status === 'passed' ? 'passed' : 'failed',
          statusCode: null,
          ms: s.ms,
          assertions: [],
          extracted: {},
          error: s.error,
          errorDetail: null,
        })),
        artifacts: outcome.artifacts,
        defectId: null,
        analysis: null,
        error: outcome.error,
        errorDetail: null,
        startedAt,
        finishedAt,
        createdAt: startedAt,
        updatedAt: finishedAt,
        createdBy: createdByOf(rc.req),
      }
      await rc.tables.runs.put(runId, run)
      await rc.services.writeAudit('web.explore', runId, `url=${targetUrl} maxSteps=${maxSteps} status=${run.status}`)
      send(rc.res, 200, { ok: true, run, url: targetUrl, maxSteps })
    },
  }),
  defineRoute({
    method: 'GET',
    pattern: '/tp/api/webscripts/:id',
    guard: 'read',
    handler: async ({ rc, params }) => {
      const item = await rc.tables.webscripts.get(params.id)
      if (!item) throw new HttpError(404, `Web 脚本不存在：${params.id}`)
      const verified = (await passedWebScriptIds(rc)).has(params.id)
      send(rc.res, 200, {
        ok: true,
        item: { ...item, description: sanitizeUnverifiedWebDescription(item.description, verified) },
      })
    },
  }),
  defineRoute({
    method: 'PATCH',
    pattern: '/tp/api/webscripts/:id',
    guard: 'write',
    schema: webScriptPatch,
    handler: async ({ rc, params, body }) => {
      const existing = await rc.tables.webscripts.get(params.id)
      if (!existing) throw new HttpError(404, `Web 脚本不存在：${params.id}`)
      assertVersionMatch(existing, body.expectedVersion)
      const { expectedVersion: _ev, ...patch } = body
      const verified = (await passedWebScriptIds(rc)).has(params.id)
      const nextDescription =
        patch.description !== undefined
          ? sanitizeUnverifiedWebDescription(patch.description, verified)
          : sanitizeUnverifiedWebDescription(existing.description, verified)
      const item: WebScript = {
        ...existing,
        ...patch,
        description: nextDescription,
        updatedAt: nowIso(),
        version: nextVersion(existing),
      }
      await rc.tables.webscripts.put(params.id, item)
      await rc.services.recordGenerated('webscript', [params.id], { op: 'update' })
      send(rc.res, 200, { ok: true, item })
    },
  }),
  defineRoute({
    method: 'DELETE',
    pattern: '/tp/api/webscripts/:id',
    guard: 'human-ui',
    guardLevel: 'L2',
    guardLabel: '删除 Web 脚本',
    handler: async ({ rc, params }) => {
      const existing = await rc.tables.webscripts.get(params.id)
      if (!existing) throw new HttpError(404, `Web 脚本不存在：${params.id}`)
      await assertCanDeleteAutomationAsset(rc.tableOf, 'web', params.id)
      await rc.tables.webscripts.delete?.(params.id)
      await markDeletedAssetReferences(rc.tableOf, 'web', params.id)
      send(rc.res, 200, { ok: true, id: params.id })
    },
  }),
  defineRoute({
    method: 'POST',
    pattern: '/tp/api/webscripts/:id/execute',
    guard: 'write',
    handler: async ({ rc, params }) => {
      const { res, url, activeProjectId, domain, ctx, activeRuns, maxActiveRuns: MAX_ACTIVE_RUNS } = rc
      const { environments, webscripts, runs } = rc.tables
      const { resolveEnvironment, writeAudit, resolveArtifactPaths } = rc.services
      const script = await webscripts.get(params.id)
      if (!script) throw new HttpError(404, `Web 脚本不存在：${params.id}`)
      const body = (await readJson(rc.req)) as Record<string, unknown>
      const isTrial = script.status === 'draft' || body.trialRun === true
      let baseUrl = typeof body.baseUrl === 'string' && body.baseUrl.trim() ? body.baseUrl.trim() : ''
      let environmentId: string | null = null
      let envVariables: Environment['variables'] = []
      let webSecrets: string[] = []
      if (typeof body.environmentId === 'string' && body.environmentId) {
        const rawEnv = await environments.get(body.environmentId)
        if (!rawEnv) throw new HttpError(404, `环境不存在：${body.environmentId}`)
        environmentId = rawEnv.id
        if (!baseUrl) baseUrl = rawEnv.baseUrl
        const env = await resolveEnvironment(rawEnv)
        envVariables = env.variables
        webSecrets = env.variables.filter((item) => item.secret).map((item) => item.value)
      }
      if (!baseUrl) throw new HttpError(422, '请选择测试环境或提供 baseUrl')
      const wsSec = await getWorkspaceSecurityConfig(domain, activeProjectId)
      const urlCheck = await checkTargetUrlStrict(baseUrl, wsSec.allowlist)
      if (!urlCheck.ok) {
        throw new HttpError(422, urlCheck.message, urlCheck.allowlistBlocked ? 'ALLOWLIST_BLOCKED' : undefined)
      }
      if (!ctx.subprocess) throw new HttpError(503, '当前宿主未提供 subprocess 服务，无法执行 Web 脚本')

      const variables: Record<string, string> = {}
      for (const entry of envVariables) variables[entry.key] = entry.value
      if (body.variables && typeof body.variables === 'object') {
        for (const [key, value] of Object.entries(body.variables as Record<string, unknown>)) {
          if (typeof value === 'string') variables[key] = value
        }
      }
      const targetBrowser: 'chromium' | 'firefox' | 'webkit' =
        body.browser === 'firefox' || body.browser === 'webkit' || body.browser === 'chromium'
          ? body.browser
          : script.browser === 'firefox' || script.browser === 'webkit'
            ? script.browser
            : 'chromium'
      const replayMode: 'script' | 'ai' = body.replayMode === 'ai' ? 'ai' : 'script'
      const evidenceLevel: 'standard' | 'minimal' | 'none' =
        body.evidenceLevel === 'minimal' || body.evidenceLevel === 'none' ? body.evidenceLevel : 'standard'
      const deviceMode: 'pc' | 'h5-webkit' = body.deviceMode === 'h5-webkit' ? 'h5-webkit' : 'pc'
      const headless = typeof body.headless === 'boolean' ? body.headless : script.headless
      const loginStateId =
        typeof body.loginStateId === 'string' && body.loginStateId.trim()
          ? body.loginStateId.trim()
          : (script.loginStateId ?? null)
      const storageStatePath = await resolveLoginStatePath(rc, loginStateId)
      const rawDataRow = body.dataRow as { name?: unknown; index?: unknown } | undefined
      const dataRow =
        rawDataRow && typeof rawDataRow.name === 'string' && typeof rawDataRow.index === 'number'
          ? { name: rawDataRow.name.slice(0, 120), index: Math.max(1, Math.floor(rawDataRow.index)) }
          : undefined
      let scriptSourceToRun = script.source
      if (replayMode === 'ai') {
        const dom = await snapshotPageDom({
          url: baseUrl,
          allowlist: wsSec.allowlist,
          storageStatePath,
          deviceMode,
        })
        const generated = await generateScriptFromGoal(rc, {
          goal: `AI 回放并验证用例「${script.name}」：${script.description || script.name}`,
          nameHint: script.name,
          url: baseUrl,
          dom,
          existingScript: script.source,
          label: 'Web AI 回放动态生成',
        })
        scriptSourceToRun = generated.source
      }
      const mapWebSteps = (outcomeSteps: WebOutcome['steps']) =>
        outcomeSteps.map((step, index) => {
          const stepError = webOutcomeError(step.error, webSecrets, 'Web 步骤执行失败，请查看失败证据与原始详情')
          return {
            index,
            nodeId: `N${index + 1}`,
            name: step.name,
            kind: 'web' as const,
            status: step.status,
            statusCode: null,
            ms: step.ms,
            assertions: [],
            extracted: {},
            ...(step.actionKind ? { actionKind: step.actionKind } : {}),
            ...(step.targetElement ? { targetElement: step.targetElement } : {}),
            ...(step.beforeUrl ? { beforeUrl: step.beforeUrl } : {}),
            ...(step.afterUrl ? { afterUrl: step.afterUrl } : {}),
            ...(step.beforeScreenshot !== undefined ? { beforeScreenshot: step.beforeScreenshot } : {}),
            ...(step.afterScreenshot !== undefined ? { afterScreenshot: step.afterScreenshot } : {}),
            ...(step.timing ? { timing: step.timing } : {}),
            ...(step.stepLogs ? { stepLogs: step.stepLogs } : {}),
            error: stepError.error,
            errorDetail: stepError.errorDetail,
          }
        })

      if (url.searchParams.get('async') === '1') {
        if (activeRuns.size >= MAX_ACTIVE_RUNS) {
          throw new HttpError(429, `当前并发执行已达上限（${MAX_ACTIVE_RUNS}），请稍后重试`)
        }
        const runId = await nextEntityId(domain, DEFAULT_PROJECT_ID, 'run')
        const webArtifactRoot = await resolveArtifactPaths(activeProjectId)
          .then((paths) => paths.root)
          .catch(() => artifactsRoot())
        try {
          await probeWritableDir(webArtifactRoot)
        } catch (error) {
          throw new HttpError(422, toErrorMessage(error))
        }
        const createdAt = nowIso()
        const controller = new AbortController()
        const stub: Run = {
          id: runId,
          projectId: activeProjectId,
          kind: 'web',
          artifactsDir: webArtifactRoot,
          interfaceId: null,
          environmentId,
          sourceCaseId: script.sourceCaseId ?? null,
          ...(dataRow ? { dataRow } : {}),
          request: { method: 'GET', url: `web://${script.id}`, headers: {}, body: null },
          browser: targetBrowser,
          replayMode,
          evidenceLevel,
          deviceMode,
          loginStateId,
          livePreviewArtifact: 'screenshots/live.png',
          ...(isTrial ? { isTrialRun: true } : {}),
          response: null,
          assertions: [],
          extracted: {},
          steps: [],
          artifacts: [],
          defectId: null,
          analysis: null,
          status: 'queued',
          error: null,
          heartbeatAt: createdAt,
          workerId: RUN_WORKER_ID,
          startedAt: createdAt,
          finishedAt: createdAt,
          createdAt,
          updatedAt: createdAt,
          createdBy: 'human',
        }
        await runs.put(runId, stub)
        activeRuns.set(runId, controller)
        await writeAudit('web.execute.start', script.id, webAuditDetail(script, 'running', undefined, runId)).catch(
          () => undefined,
        )
        send(res, 202, { ok: true, run: stub, async: true })
        void (async () => {
          const startedAt = nowIso()
          const stopHeartbeat = startRunHeartbeat(runs, runId, activeRuns)
          try {
            const runningRun: Run = {
              ...stub,
              status: 'running',
              heartbeatAt: startedAt,
              workerId: RUN_WORKER_ID,
              startedAt,
              updatedAt: startedAt,
            }
            await putRunIfNotTerminal(runs, runningRun)
            emitRunEvent(runId, { type: 'snapshot', run: runningRun, at: startedAt })
            const outcome = await runWebScript({
              script: scriptSourceToRun,
              baseUrl,
              variables,
              headless,
              timeoutMs: typeof body.timeoutMs === 'number' ? body.timeoutMs : 60_000,
              runId,
              spawn: ctx.subprocess!.spawn.bind(ctx.subprocess),
              resolveExecutable: (command) => ctx.subprocess!.resolveExecutable(command),
              artifactsRoot: webArtifactRoot,
              allowlist: wsSec.allowlist,
              signal: controller.signal,
              traceMode:
                body.traceMode === 'on-failure' || body.traceMode === 'on-first-retry' ? body.traceMode : 'always',
              attempt: typeof body.attempt === 'number' && body.attempt >= 0 ? Math.floor(body.attempt) : 0,
              browser: targetBrowser,
              evidenceLevel,
              recordVideo: evidenceLevel === 'standard',
              storageStatePath,
              deviceMode,
            })
            const finishedAt = nowIso()
            const status = controller.signal.aborted ? 'canceled' : outcome.status
            const described = webOutcomeError(controller.signal.aborted ? null : outcome.error, webSecrets)
            const finalRun: Run = {
              ...stub,
              steps: mapWebSteps(outcome.steps),
              artifacts: outcome.artifacts,
              videoArtifact: outcome.videoArtifact ?? null,
              webAudit: makeWebAudit(script, outcome.networkAccessed === true),
              status,
              error: controller.signal.aborted ? '执行已取消' : described.error,
              errorDetail: described.errorDetail,
              startedAt,
              finishedAt,
              updatedAt: finishedAt,
            }
            const persisted = await putRunIfNotTerminal(runs, finalRun)
            await webscripts.put(script.id, { ...script, lastRunId: runId, updatedAt: finishedAt })
            await writeAudit(
              'web.execute',
              script.id,
              webAuditDetail(script, persisted.status, persisted.webAudit?.networkAccessed, runId),
            ).catch(() => undefined)
            await writeRunLog(webArtifactRoot, runId, persisted).catch((err) => {
              const msg = toErrorMessage(err)
              console.warn(`[dsh-testpilot] writeRunLog 失败（${runId}）:`, redactText(msg, webSecrets) ?? msg)
            })
            emitRunEvent(runId, { type: 'done', run: persisted, at: finishedAt })
          } catch (error) {
            const finishedAt = nowIso()
            const described = webOutcomeError(controller.signal.aborted ? null : error, webSecrets, 'Web 脚本执行异常')
            const failedRun: Run = {
              ...stub,
              webAudit: makeWebAudit(script, false),
              status: controller.signal.aborted ? 'canceled' : 'error',
              error: controller.signal.aborted ? '执行已取消' : described.error,
              errorDetail: described.errorDetail,
              heartbeatAt: finishedAt,
              workerId: RUN_WORKER_ID,
              startedAt,
              finishedAt,
              updatedAt: finishedAt,
            }
            const persisted = await putRunIfNotTerminal(runs, failedRun)
            await writeAudit('web.execute', script.id, webAuditDetail(script, persisted.status, false, runId)).catch(
              () => undefined,
            )
            await writeRunLog(webArtifactRoot, runId, persisted).catch((err) => {
              const msg = toErrorMessage(err)
              console.warn(`[dsh-testpilot] writeRunLog 失败（${runId}）:`, redactText(msg, webSecrets) ?? msg)
            })
            emitRunEvent(runId, { type: 'done', run: persisted, at: finishedAt })
          } finally {
            stopHeartbeat()
            activeRuns.delete(runId)
          }
        })()
        return
      }

      const runId = await nextEntityId(domain, DEFAULT_PROJECT_ID, 'run')
      const webArtifactRoot = await resolveArtifactPaths(activeProjectId)
        .then((paths) => paths.root)
        .catch(() => artifactsRoot())
      try {
        await probeWritableDir(webArtifactRoot)
      } catch (error) {
        throw new HttpError(422, toErrorMessage(error))
      }
      const startedAt = nowIso()
      await writeAudit('web.execute.start', script.id, webAuditDetail(script, 'running', undefined, runId)).catch(
        () => undefined,
      )
      const outcome: WebOutcome = await runWebScript({
        script: scriptSourceToRun,
        baseUrl,
        variables,
        headless,
        timeoutMs: typeof body.timeoutMs === 'number' ? body.timeoutMs : 60_000,
        runId,
        spawn: ctx.subprocess.spawn.bind(ctx.subprocess),
        resolveExecutable: (command) => ctx.subprocess!.resolveExecutable(command),
        artifactsRoot: webArtifactRoot,
        allowlist: wsSec.allowlist,
        traceMode: body.traceMode === 'on-failure' || body.traceMode === 'on-first-retry' ? body.traceMode : 'always',
        attempt: typeof body.attempt === 'number' && body.attempt >= 0 ? Math.floor(body.attempt) : 0,
        browser: targetBrowser,
        evidenceLevel,
        recordVideo: evidenceLevel === 'standard',
        storageStatePath,
        deviceMode,
      })
      const finishedAt = nowIso()
      const webAudit = makeWebAudit(script, outcome.networkAccessed === true)
      const described = webOutcomeError(outcome.error, webSecrets)
      const run: Run = {
        id: runId,
        projectId: activeProjectId,
        kind: 'web',
        artifactsDir: webArtifactRoot,
        interfaceId: null,
        environmentId,
        sourceCaseId: script.sourceCaseId ?? null,
        ...(dataRow ? { dataRow } : {}),
        request: { method: 'GET', url: `web://${script.id}`, headers: {}, body: null },
        browser: targetBrowser,
        replayMode,
        evidenceLevel,
        deviceMode,
        loginStateId,
        videoArtifact: outcome.videoArtifact ?? null,
        livePreviewArtifact: 'screenshots/live.png',
        ...(isTrial ? { isTrialRun: true } : {}),
        response: null,
        assertions: [],
        extracted: {},
        steps: mapWebSteps(outcome.steps),
        artifacts: outcome.artifacts,
        webAudit,
        defectId: null,
        analysis: null,
        status: outcome.status,
        error: described.error,
        errorDetail: described.errorDetail,
        startedAt,
        finishedAt,
        createdAt: startedAt,
        updatedAt: finishedAt,
        createdBy: 'human',
      }
      await runs.put(runId, run)
      await webscripts.put(script.id, { ...script, lastRunId: runId, updatedAt: finishedAt })
      await writeAudit(
        'web.execute',
        script.id,
        webAuditDetail(script, run.status, webAudit.networkAccessed, runId),
      ).catch(() => undefined)
      if (!isTrial) await recomputeCasesForRun(rc.tableOf, run)
      await writeRunLog(webArtifactRoot, runId, { ...run, projectId: activeProjectId }).catch((err) => {
        const msg = toErrorMessage(err)
        console.warn(`[dsh-testpilot] writeRunLog 失败（${runId}）:`, redactText(msg, webSecrets) ?? msg)
      })
      send(res, 200, { ok: true, run, result: outcome })
    },
  }),

  /* ---------------- W7：按原运行配置一键重跑 Web 用例 ---------------- */
  defineRoute({
    method: 'POST',
    pattern: '/tp/api/runs/:id/rerun',
    guard: 'write',
    handler: async ({ rc, params }) => {
      const existing = await rc.tables.runs.get(params.id)
      if (!existing) throw new HttpError(404, `运行记录不存在：${params.id}`)
      if (existing.kind !== 'web') {
        throw new HttpError(422, `当前仅支持对 Web 运行记录一键重新执行（收到 kind=${existing.kind}）`)
      }
      const scriptId = (existing.request?.url ?? '').replace(/^web:\/\//, '')
      if (!/^WEB-\d{3,}$/.test(scriptId)) {
        throw new HttpError(422, '该运行记录未关联可重跑的 Web 脚本')
      }
      const envId = existing.environmentId
      if (!envId) throw new HttpError(422, '原运行记录缺少测试环境配置，无法自动重跑')
      const list = await rc.services.runSuiteWebScriptsShared([scriptId], envId, undefined, undefined, rc.activeProjectId, {
        browser: existing.browser ?? 'chromium',
        replayMode: existing.replayMode === 'ai' ? 'ai' : 'script',
        evidenceLevel: existing.evidenceLevel ?? 'standard',
        deviceMode: existing.deviceMode ?? 'pc',
        ...(existing.loginStateId ? { loginStateId: existing.loginStateId } : {}),
      })
      const first = list[0]
      if (!first) throw new HttpError(502, '重新执行未返回运行记录')
      const nextRun = await rc.tables.runs.get(first.runId)
      send(rc.res, 200, { ok: true, run: nextRun ?? { id: first.runId, status: first.status } })
    },
  }),

  /* ---------------- 批量生成 Web 自动化批次（#188） ---------------- */
  defineRoute({
    method: 'GET',
    pattern: '/tp/api/automation-batches',
    guard: 'read',
    handler: async ({ rc }) => {
      const allBatches = (await collect(rc.tableOf<AutomationBatch>('automationbatches'))).sort((a, b) =>
        b.createdAt.localeCompare(a.createdAt),
      )
      const allScripts = await collect(rc.tables.webscripts)
      const allCases = await collect(rc.tableOf<TestCase>('cases'))
      const caseById = new Map(allCases.map((c) => [c.id, c]))
      const scriptById = new Map(allScripts.map((s) => [s.id, s]))
      const items = allBatches.map((batch) => {
        const entries = batch.caseIds.map((cid) => {
          const tc = caseById.get(cid)
          const linkedScript = tc?.webScriptId ? scriptById.get(tc.webScriptId) : undefined
          const isGenerated = Boolean(
            linkedScript && (linkedScript.batchId === batch.id || linkedScript.createdAt >= batch.createdAt),
          )
          const state: 'generated' | 'pending' | 'unlinked' = isGenerated
            ? 'generated'
            : batch.status === 'finished'
              ? 'unlinked'
              : 'pending'
          return { caseId: cid, title: tc?.title ?? cid, webScriptId: isGenerated ? linkedScript!.id : null, state }
        })
        return {
          ...batch,
          entries,
          counts: {
            total: entries.length,
            generated: entries.filter((e) => e.state === 'generated').length,
            pending: entries.filter((e) => e.state === 'pending').length,
            unlinked: entries.filter((e) => e.state === 'unlinked').length,
          },
        }
      })
      send(rc.res, 200, { ok: true, items })
    },
  }),
  defineRoute({
    method: 'POST',
    pattern: '/tp/api/automation-batches',
    guard: 'write',
    handler: async ({ rc }) => {
      const raw = (await readJson(rc.req)) as Record<string, unknown>
      const name = typeof raw?.name === 'string' && raw.name.trim() ? raw.name.trim().slice(0, 120) : ''
      const docId = typeof raw?.docId === 'string' && /^DOC-\d{3,}$/.test(raw.docId) ? raw.docId : null
      const rawIds = Array.isArray(raw?.caseIds)
        ? raw.caseIds.filter((x): x is string => typeof x === 'string' && /^CASE-\d{3,}$/.test(x))
        : []
      const caseIds = Array.from(new Set(rawIds))
      if (!name || caseIds.length === 0) throw new HttpError(422, '缺少批次名称或目标用例列表 caseIds')
      const casesTable = rc.tableOf<TestCase>('cases')
      for (const cid of caseIds) {
        if (!(await casesTable.get(cid))) throw new HttpError(404, `用例不存在：${cid}`)
      }
      const id = await nextEntityId(rc.domain, DEFAULT_PROJECT_ID, 'abatch')
      const at = nowIso()
      const item: AutomationBatch = {
        id,
        projectId: rc.activeProjectId,
        name,
        docId,
        caseIds,
        status: 'active',
        createdAt: at,
        updatedAt: at,
        createdBy: createdByOf(rc.req),
      }
      await rc.tableOf<AutomationBatch>('automationbatches').put(id, item)
      send(rc.res, 201, { ok: true, item })
    },
  }),
  defineRoute({
    method: 'POST',
    pattern: '/tp/api/automation-batches/:id/finish',
    guard: 'write',
    handler: async ({ rc, params }) => {
      const table = rc.tableOf<AutomationBatch>('automationbatches')
      const existing = await table.get(params.id)
      if (!existing) throw new HttpError(404, `批次不存在：${params.id}`)
      const updated = { ...existing, status: 'finished' as const, updatedAt: nowIso() }
      await table.put(params.id, updated)
      send(rc.res, 200, { ok: true, item: updated })
    },
  }),
  defineRoute({
    method: 'GET',
    pattern: '/tp/api/webscripts/:id/baseline',
    guard: 'read',
    handler: async ({ rc, params }) => {
      const script = await rc.tables.webscripts.get(params.id)
      if (!script) throw new HttpError(404, `Web 脚本不存在：${params.id}`)
      const { root: artRoot } = await rc.services.resolveArtifactPaths(rc.activeProjectId)
      const baseDir = join(artRoot, 'baselines', params.id)
      const items = existsSync(baseDir) ? (await readdir(baseDir)).filter((f) => f.endsWith('.png')).sort() : []
      send(rc.res, 200, { ok: true, scriptId: params.id, items })
    },
  }),
  defineRoute({
    method: 'POST',
    pattern: '/tp/api/webscripts/:id/baseline',
    guard: 'write',
    handler: async ({ rc, params }) => {
      const script = await rc.tables.webscripts.get(params.id)
      if (!script) throw new HttpError(404, `Web 脚本不存在：${params.id}`)
      const { root: artRoot } = await rc.services.resolveArtifactPaths(rc.activeProjectId)
      const baseDir = join(artRoot, 'baselines', params.id)
      const raw = (await readJson(rc.req)) as { runId?: unknown; artifactPath?: unknown }
      const runId = typeof raw.runId === 'string' ? raw.runId.trim() : ''
      const artifactPath = typeof raw.artifactPath === 'string' ? raw.artifactPath.trim() : ''
      if (!runId || !artifactPath) throw new HttpError(422, '需要提供 runId 与 artifactPath')
      const { file } = await resolveRunScreenshotFile(rc, runId, artifactPath)
      const name = basename(artifactPath)
      if (!name.toLowerCase().endsWith('.png')) throw new HttpError(422, '仅支持 PNG 截图作为视觉基线')
      await mkdir(baseDir, { recursive: true })
      await copyFile(file, join(baseDir, name))
      await rc.services.writeAudit('web.baseline.set', params.id, `runId=${runId} file=${name}`)
      send(rc.res, 200, { ok: true, scriptId: params.id, name })
    },
  }),
  defineRoute({
    method: 'POST',
    pattern: '/tp/api/webscripts/:id/visual-diff',
    guard: 'write',
    handler: async ({ rc, params }) => {
      const script = await rc.tables.webscripts.get(params.id)
      if (!script) throw new HttpError(404, `Web 脚本不存在：${params.id}`)
      const raw = (await readJson(rc.req)) as { runId?: unknown; artifactPath?: unknown; thresholdPercent?: unknown }
      const runId = typeof raw.runId === 'string' ? raw.runId.trim() : ''
      const artifactPath = typeof raw.artifactPath === 'string' ? raw.artifactPath.trim() : ''
      const thresholdPercent =
        typeof raw.thresholdPercent === 'number' && raw.thresholdPercent >= 0 && raw.thresholdPercent <= 100
          ? raw.thresholdPercent
          : 0.1
      if (!runId || !artifactPath) throw new HttpError(422, '需要提供 runId 与 artifactPath')
      const { artRoot, file } = await resolveRunScreenshotFile(rc, runId, artifactPath)
      const name = basename(artifactPath)
      const baselineFile = join(artRoot, 'baselines', params.id, name)
      if (!existsSync(baselineFile)) {
        throw new HttpError(404, `该脚本尚未为「${name}」设置视觉基线，请先在通过的运行中点击「设为视觉基线」`)
      }
      const [baseBuf, actualBuf] = await Promise.all([readFile(baselineFile), readFile(file)])
      const diff = diffPngBuffers(baseBuf, actualBuf, { thresholdPercent })
      const diffRelPath = `screenshots/diff-${name}`
      const diffOutFile = join(artRoot, 'runs', runId, diffRelPath)
      await mkdir(join(artRoot, 'runs', runId, 'screenshots'), { recursive: true })
      await writeFile(diffOutFile, diff.diffPng)
      send(rc.res, 200, {
        ok: true,
        scriptId: params.id,
        runId,
        name,
        matched: diff.matched,
        sizeMismatch: diff.sizeMismatch,
        width: diff.width,
        height: diff.height,
        baselineWidth: diff.baselineWidth,
        baselineHeight: diff.baselineHeight,
        diffPixels: diff.diffPixels,
        totalPixels: diff.totalPixels,
        diffPercent: diff.diffPercent,
        thresholdPercent: diff.thresholdPercent,
        diffArtifactPath: diffRelPath,
      })
    },
  }),
])

export async function handleWebRoutes(rc: RouteContext): Promise<boolean> {
  return webRouter(rc)
}
