/** Host 路由模块：perf（声明式路由 + 守卫，P1-1） */

import {
  perfScenarioCreate,
  perfScenarioPatch,
  perfDatasetCreate,
  perfDatasetPatch,
  perfPlanCreate,
  perfPlanPatch,
  perfCollectorCreate,
  perfCollectorPatch,
  type PerfBaseline,
  type PerfScenario,
  type PerfDataset,
  type PerfPlan,
  type PerfCollector,
  type Run,
  type Scenario,
} from '../../shared/entities.js'
import {
  DEFAULT_PROJECT_ID,
  HttpError,
  assertHumanUiAction,
  assertVersionMatch,
  checkTargetUrlStrict,
  createdByOf,
  errorText,
  formatZodIssue,
  getGlobalSecurityLimits,
  getWorkspaceSecurityConfig,
  nextVersion,
  nowIso,
  optionalPaginateItems,
  readJson,
  send,
} from '../core/http.js'
import { consumeOneTimeCredential, verifyPerfPlanBinding } from '../core/credentials.js'
import { createRouter, defineRoute } from '../core/router.js'
import type { RouteContext } from '../core/route-context.js'
import { collect, nextEntityId } from '../core/storage.js'
import { describeHostError } from '../errors.js'
import { artifactsRoot } from '../web.js'
import { cronNext } from '../core/cron.js'
import { emitRunEvent } from '../core/run-events.js'

interface PromPoint {
  t: number
  v: number
}
interface PromSeries {
  metric: Record<string, string>
  points: PromPoint[]
}
interface PromStats {
  count: number
  min: number
  max: number
  avg: number
  last: number
}

async function assertPerfTarget(rc: RouteContext, raw: string): Promise<void> {
  const wsSec = await getWorkspaceSecurityConfig(rc.domain, rc.activeProjectId)
  const check = await checkTargetUrlStrict(raw, wsSec.allowlist)
  if (!check.ok) throw new HttpError(422, check.message, check.allowlistBlocked ? 'ALLOWLIST_BLOCKED' : undefined)
}

async function collectorUrl(rc: RouteContext, raw: string): Promise<URL> {
  const wsSec = await getWorkspaceSecurityConfig(rc.domain, rc.activeProjectId)
  const check = await checkTargetUrlStrict(raw, wsSec.allowlist)
  if (!check.ok) {
    throw new HttpError(
      422,
      `采集器地址不可用：${check.message}`,
      check.allowlistBlocked ? 'ALLOWLIST_BLOCKED' : undefined,
    )
  }
  return new URL(raw)
}

function promValue(value: unknown): PromPoint | null {
  if (!Array.isArray(value) || value.length < 2) return null
  const t = Number(value[0])
  const v = Number(value[1])
  return Number.isFinite(t) && Number.isFinite(v) ? { t, v } : null
}

function normalizePromResult(payload: unknown): PromSeries[] {
  const body = payload as { status?: string; error?: string; data?: { result?: unknown[] } }
  if (!body || body.status !== 'success') throw new HttpError(424, `采集器返回失败：${body?.error ?? '未知错误'}`)
  const result = Array.isArray(body.data?.result) ? body.data.result : []
  const series: PromSeries[] = []
  for (const raw of result) {
    const item = raw as { metric?: Record<string, string>; values?: unknown[]; value?: unknown }
    const points: PromPoint[] = []
    if (Array.isArray(item.values)) {
      for (const point of item.values) {
        const parsed = promValue(point)
        if (parsed) points.push(parsed)
      }
    } else {
      const parsed = promValue(item.value)
      if (parsed) points.push(parsed)
    }
    if (points.length > 0) series.push({ metric: item.metric ?? {}, points })
  }
  return series.slice(0, 8)
}

function readQueryParams(body: Record<string, unknown>): { expr: string; rangeSeconds: number; stepSeconds: number } {
  const expr = typeof body.expr === 'string' ? body.expr.trim() : ''
  if (!expr || expr.length > 2_000) throw new HttpError(422, 'PromQL 表达式不能为空且不超过 2000 字符')
  const range = Number(body.rangeSeconds ?? 900)
  const step = Number(body.stepSeconds ?? 60)
  if (!Number.isFinite(range) || range < 60 || range > 86_400) throw new HttpError(422, '时间范围需在 60–86400 秒之间')
  if (!Number.isFinite(step) || step < 5 || step > 3_600) throw new HttpError(422, '步长需在 5–3600 秒之间')
  return { expr, rangeSeconds: Math.round(range), stepSeconds: Math.round(step) }
}

async function queryPrometheus(
  rc: RouteContext,
  collector: PerfCollector,
  expr: string,
  rangeSeconds: number,
  stepSeconds: number,
): Promise<{
  series: PromSeries[]
  stats: PromStats
  query: { expr: string; start: number; end: number; step: number }
}> {
  const base = await collectorUrl(rc, collector.baseUrl)
  const raw = base.toString().replace(/\/+$/, '')
  const url = new URL(/\/api\/v1\/query_range$/.test(raw) ? raw : `${raw}/api/v1/query_range`)
  const end = Math.floor(Date.now() / 1000)
  const start = end - rangeSeconds
  url.searchParams.set('query', expr)
  url.searchParams.set('start', String(start))
  url.searchParams.set('end', String(end))
  url.searchParams.set('step', String(stepSeconds))
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 6_000)
  let payload: unknown
  try {
    const response = await fetch(url, { redirect: 'manual', signal: controller.signal })
    if (response.status >= 300 && response.status < 400) {
      throw new HttpError(424, `采集器返回 HTTP ${response.status} 重定向被安全策略拦截`)
    }
    if (!response.ok) throw new HttpError(424, `采集器返回 HTTP ${response.status}`)
    payload = await response.json()
  } catch (error) {
    if (error instanceof HttpError) throw error
    const described = describeHostError(error, { target: url.host, fallback: '无法连接采集器，请确认服务已启动' })
    throw new HttpError(424, `采集器查询失败：${described.message}`, undefined, described.detail ?? undefined)
  } finally {
    clearTimeout(timer)
  }
  const series = normalizePromResult(payload)
  const values = series.flatMap((item) => item.points.map((point) => point.v))
  const stats: PromStats =
    values.length > 0
      ? {
          count: values.length,
          min: Math.min(...values),
          max: Math.max(...values),
          avg: values.reduce((sum, item) => sum + item, 0) / values.length,
          last: values[values.length - 1] ?? 0,
        }
      : { count: 0, min: 0, max: 0, avg: 0, last: 0 }
  return { series, stats, query: { expr, start, end, step: stepSeconds } }
}

const perfRouter = createRouter([
  /* ---------------- 性能测试场景（v1.6）：本机 HTTP 压测 ---------------- */
  defineRoute({
    method: 'GET',
    pattern: '/tp/api/perf/scenarios',
    guard: 'read',
    handler: async ({ rc }) => {
      const q = (rc.url.searchParams.get('q') ?? '').trim().toLowerCase()
      const status = (rc.url.searchParams.get('status') ?? '').trim()
      const items = (await collect(rc.tableOf<PerfScenario>('perfscenarios')))
        .sort((a, b) => a.id.localeCompare(b.id))
        .filter(
          (s) =>
            (!status || s.status === status) &&
            (!q || `${s.id} ${s.name} ${s.url} ${s.method}`.toLowerCase().includes(q)),
        )
      send(rc.res, 200, { ok: true, ...optionalPaginateItems(items, rc.url.searchParams) })
    },
  }),
  defineRoute({
    method: 'POST',
    pattern: '/tp/api/perf/scenarios',
    guard: 'write',
    schema: perfScenarioCreate,
    handler: async ({ rc, body }) => {
      if (body.scenarioId) {
        const linked = await rc.tableOf<Scenario>('scenarios').get(body.scenarioId)
        if (!linked) throw new HttpError(404, `关联接口场景不存在：${body.scenarioId}`)
        if (linked.steps.some((st) => st.kind === 'condition' || st.kind === 'loop')) {
          throw new HttpError(
            422,
            '有限步接口链路压测不支持包含复杂条件分支或循环的场景编排',
            'COMPLEX_SCENARIO_BLOCKED',
          )
        }
      }
      await assertPerfTarget(rc, body.url)
      if (body.datasetId && !(await rc.tableOf<PerfDataset>('perfdatasets').get(body.datasetId))) {
        throw new HttpError(422, `压测数据集不存在：${body.datasetId}`)
      }
      await rc.services.assertPerfEnvironment(body.environmentId)
      const createLimits = await getGlobalSecurityLimits(rc.domain)
      const createVus = body.vus ?? 5
      if (createVus > createLimits.perfMaxVus) {
        throw new HttpError(422, `并发数（${createVus}）超过全局安全上限（${createLimits.perfMaxVus}）`)
      }
      const scenarioMethod = body.method ?? 'GET'
      const scenarioHeaders = body.headers ?? {}
      const scenarioBody = body.body ?? null
      rc.services.validatePerfHeaders(scenarioHeaders)
      rc.services.validatePerfBody(scenarioMethod, scenarioBody, scenarioHeaders)
      const id = await nextEntityId(rc.store, DEFAULT_PROJECT_ID, 'perf')
      const at = nowIso()
      const scenario: PerfScenario = {
        id,
        name: body.name,
        description: body.description ?? '',
        method: scenarioMethod,
        url: body.url,
        headers: scenarioHeaders,
        body: scenarioBody,
        vus: createVus,
        rampUpSec: body.rampUpSec ?? 0,
        scenarioId: body.scenarioId ?? null,
        durationSec: body.durationSec ?? 10,
        datasetId: body.datasetId ?? null,
        environmentId: body.environmentId ?? null,
        status: body.status ?? 'confirmed',
        source: body.source ?? 'manual',
        ...(body.sla ? { sla: body.sla } : {}),
        meta: { createdAt: at, updatedAt: at, createdBy: (body.source ?? 'manual') === 'ai' ? 'ai' : 'human' },
      }
      await rc.tableOf<PerfScenario>('perfscenarios').put(id, scenario)
      await rc.services.recordGenerated('perfscenario', [id])
      send(rc.res, 201, { ok: true, item: scenario })
    },
  }),
  defineRoute({
    method: 'GET',
    pattern: '/tp/api/perf/scenarios/:id',
    guard: 'read',
    handler: async ({ rc, params }) => {
      const existing = (await rc.tableOf<PerfScenario>('perfscenarios').get(params.id)) ?? null
      if (!existing) throw new HttpError(404, `压测场景不存在：${params.id}`)
      send(rc.res, 200, { ok: true, item: existing })
    },
  }),
  defineRoute({
    method: 'PATCH',
    pattern: '/tp/api/perf/scenarios/:id',
    guard: 'write',
    handler: async ({ rc, params }) => {
      const table = rc.tableOf<PerfScenario>('perfscenarios')
      const existing = (await table.get(params.id)) ?? null
      if (!existing) throw new HttpError(404, `压测场景不存在：${params.id}`)
      const rawBody = (await readJson(rc.req)) as Record<string, unknown>
      assertVersionMatch({ version: existing.meta.version }, rawBody?.expectedVersion ?? rawBody?.version)
      const input = perfScenarioPatch.safeParse(rawBody)
      if (!input.success) throw new HttpError(422, formatZodIssue(input.error.issues))
      if (input.data.vus !== undefined) {
        const patchLimits = await getGlobalSecurityLimits(rc.domain)
        if (input.data.vus > patchLimits.perfMaxVus) {
          throw new HttpError(422, `并发数（${input.data.vus}）超过全局安全上限（${patchLimits.perfMaxVus}）`)
        }
      }
      if (input.data.url !== undefined) await assertPerfTarget(rc, input.data.url)
      if (input.data.scenarioId) {
        const linked = await rc.tableOf<Scenario>('scenarios').get(input.data.scenarioId)
        if (!linked) throw new HttpError(404, `关联接口场景不存在：${input.data.scenarioId}`)
        if (linked.steps.some((st) => st.kind === 'condition' || st.kind === 'loop')) {
          throw new HttpError(
            422,
            '有限步接口链路压测不支持包含复杂条件分支或循环的场景编排',
            'COMPLEX_SCENARIO_BLOCKED',
          )
        }
      }
      if (input.data.datasetId && !(await rc.tableOf<PerfDataset>('perfdatasets').get(input.data.datasetId))) {
        throw new HttpError(422, `压测数据集不存在：${input.data.datasetId}`)
      }
      await rc.services.assertPerfEnvironment(input.data.environmentId)
      const nextMethod = input.data.method ?? existing.method
      const nextHeaders = input.data.headers ?? existing.headers
      const nextBody = input.data.body !== undefined ? input.data.body : existing.body
      rc.services.validatePerfHeaders(nextHeaders)
      rc.services.validatePerfBody(nextMethod, nextBody, nextHeaders)
      const updated: PerfScenario = {
        ...existing,
        ...(input.data.description !== undefined ? { description: input.data.description } : {}),
        ...(input.data.method !== undefined ? { method: input.data.method } : {}),
        ...(input.data.url !== undefined ? { url: input.data.url } : {}),
        ...(input.data.headers !== undefined ? { headers: input.data.headers } : {}),
        ...(input.data.body !== undefined ? { body: input.data.body } : {}),
        ...(input.data.vus !== undefined ? { vus: input.data.vus } : {}),
        ...(input.data.rampUpSec !== undefined ? { rampUpSec: input.data.rampUpSec } : {}),
        ...(input.data.scenarioId !== undefined ? { scenarioId: input.data.scenarioId } : {}),
        ...(input.data.durationSec !== undefined ? { durationSec: input.data.durationSec } : {}),
        ...(input.data.datasetId !== undefined ? { datasetId: input.data.datasetId } : {}),
        ...(input.data.environmentId !== undefined ? { environmentId: input.data.environmentId } : {}),
        ...(input.data.status !== undefined ? { status: input.data.status } : {}),
        ...(input.data.sla !== undefined
          ? input.data.sla === null
            ? { sla: undefined }
            : { sla: input.data.sla }
          : {}),
        meta: { ...existing.meta, updatedAt: nowIso(), version: nextVersion({ version: existing.meta.version }) },
      }
      await table.put(params.id, updated)
      send(rc.res, 200, { ok: true, item: updated })
    },
  }),
  defineRoute({
    method: 'DELETE',
    pattern: '/tp/api/perf/scenarios/:id',
    guard: 'human-ui',
    guardLevel: 'L2',
    guardLabel: '删除压测场景',
    handler: async ({ rc, params }) => {
      const table = rc.tableOf<PerfScenario>('perfscenarios')
      if (!(await table.get(params.id))) throw new HttpError(404, `压测场景不存在：${params.id}`)
      await table.delete?.(params.id)
      send(rc.res, 200, { ok: true })
    },
  }),
  defineRoute({
    method: 'POST',
    pattern: '/tp/api/perf/scenarios/:id/run',
    guard: 'write',
    handler: async ({ rc, params }) => {
      const scenario = (await rc.tableOf<PerfScenario>('perfscenarios').get(params.id)) ?? null
      if (!scenario) throw new HttpError(404, `压测场景不存在：${params.id}`)
      if (scenario.status === 'draft') throw new HttpError(409, `场景 ${params.id} 为草稿，确认后才能开始压测`)
      const limits = await getGlobalSecurityLimits(rc.domain)
      if (scenario.vus > limits.perfMaxVus) {
        throw new HttpError(422, `并发数（${scenario.vus}）超过全局安全上限（${limits.perfMaxVus}）`)
      }
      if (scenario.vus > limits.perfConfirmVus) {
        const body = (await readJson(rc.req).catch(() => ({}))) as { credentialId?: unknown }
        await consumeOneTimeCredential(
          rc.domain,
          typeof body?.credentialId === 'string' ? body.credentialId : null,
          'l2_onetime',
          'perf_high_vus',
          scenario.id,
        )
      }
      if (rc.url.searchParams.get('async') === '1') {
        if (rc.activeRuns.size >= rc.maxActiveRuns) {
          throw new HttpError(429, `当前并发执行已达上限（${rc.maxActiveRuns}），请等待已有任务完成后再试`)
        }
        const runId = await nextEntityId(rc.domain, DEFAULT_PROJECT_ID, 'run')
        const createdAt = nowIso()
        const artifactRoot = await rc.services
          .resolveArtifactPaths(rc.activeProjectId)
          .then((paths) => paths.root)
          .catch(() => artifactsRoot())
        const stub: Run = {
          id: runId,
          projectId: rc.activeProjectId,
          kind: 'perf',
          artifactsDir: artifactRoot,
          interfaceId: null,
          environmentId: scenario.environmentId,
          dataRow: null,
          request: { method: scenario.method, url: scenario.url, headers: {}, body: null },
          response: null,
          assertions: [],
          extracted: {},
          steps: [],
          artifacts: [],
          defectId: null,
          analysis: null,
          status: 'queued',
          error: null,
          startedAt: createdAt,
          finishedAt: createdAt,
          createdAt,
          updatedAt: createdAt,
          createdBy: 'human',
        }
        await rc.tables.runs.put(runId, stub)
        const controller = new AbortController()
        rc.activeRuns.set(runId, controller)
        send(rc.res, 202, { ok: true, run: stub, async: true })
        void (async () => {
          const startedAt = nowIso()
          try {
            const runningRun: Run = { ...stub, status: 'running', startedAt, updatedAt: startedAt }
            await rc.tables.runs.put(runId, runningRun)
            emitRunEvent(runId, { type: 'snapshot', run: runningRun, at: startedAt })
            const executed = await rc.services.runPerfScenarioShared(
              scenario,
              rc.activeProjectId,
              controller.signal,
              runId,
            )
            const finalRun: Run = { ...executed.run, id: runId, startedAt }
            await rc.tables.runs.put(runId, finalRun)
            emitRunEvent(runId, { type: 'done', run: finalRun, at: finalRun.finishedAt })
          } catch (error) {
            const finishedAt = nowIso()
            const failedRun: Run = {
              ...stub,
              status: controller.signal.aborted ? 'canceled' : 'error',
              error: controller.signal.aborted ? '压测已取消' : errorText(error),
              startedAt,
              finishedAt,
              updatedAt: finishedAt,
            }
            await rc.tables.runs.put(runId, failedRun)
            emitRunEvent(runId, { type: 'done', run: failedRun, at: finishedAt })
          } finally {
            rc.activeRuns.delete(runId)
          }
        })()
        return
      }
      const executed = await rc.services.runPerfScenarioShared(scenario, rc.activeProjectId)
      send(rc.res, 200, { ok: true, run: executed.run, result: executed.result })
    },
  }),

  /* ---------------- 压测数据集与压测计划（v1.13） ---------------- */
  defineRoute({
    method: 'GET',
    pattern: '/tp/api/perf/datasets',
    guard: 'read',
    handler: async ({ rc }) => {
      const items = (await collect(rc.tableOf<PerfDataset>('perfdatasets'))).sort((a, b) => a.id.localeCompare(b.id))
      send(rc.res, 200, { ok: true, items })
    },
  }),
  defineRoute({
    method: 'POST',
    pattern: '/tp/api/perf/datasets',
    guard: 'write',
    schema: perfDatasetCreate,
    handler: async ({ rc, body }) => {
      const id = await nextEntityId(rc.store, DEFAULT_PROJECT_ID, 'pdata')
      const at = nowIso()
      const dataset: PerfDataset = {
        id,
        name: body.name,
        description: body.description ?? '',
        rows: body.rows,
        meta: { createdAt: at, updatedAt: at, createdBy: createdByOf(rc.req) },
      }
      await rc.tableOf<PerfDataset>('perfdatasets').put(id, dataset)
      send(rc.res, 201, { ok: true, item: dataset })
    },
  }),
  defineRoute({
    method: 'GET',
    pattern: '/tp/api/perf/datasets/:id',
    guard: 'read',
    handler: async ({ rc, params }) => {
      const existing = (await rc.tableOf<PerfDataset>('perfdatasets').get(params.id)) ?? null
      if (!existing) throw new HttpError(404, `压测数据集不存在：${params.id}`)
      send(rc.res, 200, { ok: true, item: existing })
    },
  }),
  defineRoute({
    method: 'PATCH',
    pattern: '/tp/api/perf/datasets/:id',
    guard: 'write',
    handler: async ({ rc, params }) => {
      const table = rc.tableOf<PerfDataset>('perfdatasets')
      const existing = (await table.get(params.id)) ?? null
      if (!existing) throw new HttpError(404, `压测数据集不存在：${params.id}`)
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
      const input = perfDatasetPatch.safeParse(rawBody)
      if (!input.success) throw new HttpError(422, formatZodIssue(input.error.issues))
      const updated: PerfDataset = {
        ...existing,
        ...(input.data.name !== undefined ? { name: input.data.name } : {}),
        ...(input.data.description !== undefined ? { description: input.data.description } : {}),
        ...(input.data.rows !== undefined ? { rows: input.data.rows } : {}),
        meta: {
          ...existing.meta,
          updatedAt: nowIso(),
          version: nextVersion({ version: (existing.meta as { version?: number }).version ?? 1 }),
        } as PerfDataset['meta'],
      }
      await table.put(params.id, updated)
      send(rc.res, 200, { ok: true, item: updated })
    },
  }),
  defineRoute({
    method: 'DELETE',
    pattern: '/tp/api/perf/datasets/:id',
    guard: 'human-ui',
    guardLevel: 'L2',
    guardLabel: '删除压测数据集',
    handler: async ({ rc, params }) => {
      const table = rc.tableOf<PerfDataset>('perfdatasets')
      if (!(await table.get(params.id))) throw new HttpError(404, `压测数据集不存在：${params.id}`)
      const referenced = (await collect(rc.tableOf<PerfScenario>('perfscenarios'))).filter(
        (scenario) => scenario.datasetId === params.id,
      )
      if (referenced.length > 0) {
        throw new HttpError(
          409,
          `数据集仍被压测场景引用：${referenced.map((item) => item.id).join('、')}；请先在场景里解绑`,
        )
      }
      await table.delete?.(params.id)
      send(rc.res, 200, { ok: true })
    },
  }),
  defineRoute({
    method: 'GET',
    pattern: '/tp/api/perf/plans',
    guard: 'read',
    handler: async ({ rc }) => {
      const items = (await collect(rc.tableOf<PerfPlan>('perfplans')))
        .map((plan) => ({ ...plan, nextRunAt: rc.services.perfPlanNextRunAt(plan)?.toISOString() ?? null }))
        .sort((a, b) => a.id.localeCompare(b.id))
      send(rc.res, 200, { ok: true, items })
    },
  }),
  defineRoute({
    method: 'POST',
    pattern: '/tp/api/perf/plans',
    guard: 'write',
    schema: perfPlanCreate,
    handler: async ({ rc, body }) => {
      if (body.enabled === true) assertHumanUiAction(rc.req, '启用压测定时计划')
      if (body.enabled === true && !body.authCredentialId) {
        throw new HttpError(
          403,
          'L2 安全红线：启用压测定时计划必须提供有效的 L2 计划授权凭证（authCredentialId）',
          'L2_CREDENTIAL_REQUIRED',
        )
      }
      const scenario = (await rc.tableOf<PerfScenario>('perfscenarios').get(body.scenarioId)) ?? null
      if (!scenario) throw new HttpError(422, `压测场景不存在：${body.scenarioId}`)
      try {
        cronNext(body.cron)
      } catch (error) {
        throw new HttpError(422, `cron 表达式不合法：${errorText(error)}`)
      }
      const id = await nextEntityId(rc.store, DEFAULT_PROJECT_ID, 'pplan')
      const at = nowIso()
      const plan: PerfPlan = {
        id,
        projectId: rc.activeProjectId,
        name: body.name,
        scenarioId: body.scenarioId,
        cron: body.cron,
        enabled: body.enabled ?? false,
        paused: false,
        authCredentialId: body.authCredentialId ?? null,
        lastRunAt: null,
        lastRunId: null,
        lastError: null,
        meta: { createdAt: at, updatedAt: at, createdBy: createdByOf(rc.req) },
      }
      if (plan.enabled) {
        const auth = await verifyPerfPlanBinding(rc.store, rc.tableOf, rc.activeProjectId, plan)
        if (!auth.ok)
          throw new HttpError(
            403,
            auth.reason,
            plan.authCredentialId ? 'L2_CREDENTIAL_INVALID' : 'L2_CREDENTIAL_REQUIRED',
          )
        const limits = await getGlobalSecurityLimits(rc.store)
        if (scenario.vus > limits.perfConfirmVus) {
          await consumeOneTimeCredential(
            rc.store,
            body.credentialId ?? null,
            'l2_onetime',
            'perf_high_vus_plan_enable',
            scenario.id,
          )
        }
      }
      await rc.tableOf<PerfPlan>('perfplans').put(id, plan)
      rc.services.schedulePerfPlan(plan)
      send(rc.res, 201, { ok: true, item: plan })
    },
  }),
  defineRoute({
    method: 'GET',
    pattern: '/tp/api/perf/plans/:id',
    guard: 'read',
    handler: async ({ rc, params }) => {
      const existing = (await rc.tableOf<PerfPlan>('perfplans').get(params.id)) ?? null
      if (!existing) throw new HttpError(404, `压测计划不存在：${params.id}`)
      send(rc.res, 200, { ok: true, item: existing })
    },
  }),
  defineRoute({
    method: 'PATCH',
    pattern: '/tp/api/perf/plans/:id',
    guard: 'write',
    handler: async ({ rc, params }) => {
      const table = rc.tableOf<PerfPlan>('perfplans')
      const existing = (await table.get(params.id)) ?? null
      if (!existing) throw new HttpError(404, `压测计划不存在：${params.id}`)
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
      const input = perfPlanPatch.safeParse(rawBody)
      if (!input.success) throw new HttpError(422, formatZodIssue(input.error.issues))
      const pauseRequested = input.data.paused === true
      if (input.data.enabled === true) assertHumanUiAction(rc.req, '启用压测定时计划')
      const targetScenarioId = input.data.scenarioId ?? existing.scenarioId
      const scenario = (await rc.tableOf<PerfScenario>('perfscenarios').get(targetScenarioId)) ?? null
      if (!scenario) throw new HttpError(422, `压测场景不存在：${targetScenarioId}`)
      if (input.data.cron) {
        try {
          cronNext(input.data.cron)
        } catch (error) {
          throw new HttpError(422, `cron 表达式不合法：${errorText(error)}`)
        }
      }
      const updated: PerfPlan = {
        ...existing,
        ...(input.data.name !== undefined ? { name: input.data.name } : {}),
        ...(input.data.scenarioId !== undefined ? { scenarioId: input.data.scenarioId } : {}),
        ...(input.data.cron !== undefined ? { cron: input.data.cron } : {}),
        ...(input.data.enabled !== undefined ? { enabled: input.data.enabled } : {}),
        ...(input.data.paused !== undefined ? { paused: input.data.paused } : {}),
        ...(input.data.authCredentialId !== undefined ? { authCredentialId: input.data.authCredentialId } : {}),
        ...(pauseRequested ? { paused: true } : {}),
        meta: {
          ...existing.meta,
          updatedAt: nowIso(),
          version: nextVersion({ version: (existing.meta as { version?: number }).version ?? 1 }),
        } as PerfPlan['meta'],
      }
      if (updated.enabled) {
        const auth = await verifyPerfPlanBinding(rc.store, rc.tableOf, rc.activeProjectId, updated)
        if (!auth.ok) {
          await table.put(params.id, { ...updated, enabled: false, paused: true, lastError: auth.reason })
          rc.services.clearPerfPlanTimer(params.id)
          throw new HttpError(
            403,
            auth.reason,
            updated.authCredentialId ? 'L2_CREDENTIAL_INVALID' : 'L2_CREDENTIAL_REQUIRED',
          )
        }
        const limits = await getGlobalSecurityLimits(rc.store)
        if (!existing.enabled && scenario.vus > limits.perfConfirmVus) {
          await consumeOneTimeCredential(
            rc.store,
            input.data.credentialId ?? null,
            'l2_onetime',
            'perf_high_vus_plan_enable',
            scenario.id,
          )
        }
        updated.paused = false
        updated.lastError = null
      } else {
        if (!pauseRequested) updated.paused = false
        if (input.data.enabled === false && !pauseRequested) updated.lastError = null
      }
      await table.put(params.id, updated)
      if (updated.enabled) rc.services.schedulePerfPlan(updated)
      else rc.services.clearPerfPlanTimer(params.id)
      send(rc.res, 200, { ok: true, item: updated })
    },
  }),
  defineRoute({
    method: 'DELETE',
    pattern: '/tp/api/perf/plans/:id',
    guard: 'human-ui',
    guardLevel: 'L2',
    guardLabel: '删除压测计划',
    handler: async ({ rc, params }) => {
      const table = rc.tableOf<PerfPlan>('perfplans')
      if (!(await table.get(params.id))) throw new HttpError(404, `压测计划不存在：${params.id}`)
      rc.services.clearPerfPlanTimer(params.id)
      await table.delete?.(params.id)
      send(rc.res, 200, { ok: true })
    },
  }),
  defineRoute({
    method: 'POST',
    pattern: '/tp/api/perf/plans/:id/run',
    guard: 'write',
    handler: async ({ rc, params }) => {
      const plan = (await rc.tableOf<PerfPlan>('perfplans').get(params.id)) ?? null
      if (!plan) throw new HttpError(404, `压测计划不存在：${params.id}`)
      const scenario = (await rc.tableOf<PerfScenario>('perfscenarios').get(plan.scenarioId)) ?? null
      if (!scenario) throw new HttpError(422, `压测场景不存在：${plan.scenarioId}`)
      if (scenario.status === 'draft') throw new HttpError(409, `压测场景 ${scenario.id} 为草稿，请先在压测场景页确认`)
      const executed = await rc.services.runPerfScenarioShared(scenario, plan.projectId || DEFAULT_PROJECT_ID)
      const updated: PerfPlan = {
        ...plan,
        lastRunId: executed.run.id,
        lastRunAt: nowIso(),
        lastError: null,
        updatedAt: nowIso(),
      }
      await rc.tableOf<PerfPlan>('perfplans').put(params.id, updated)
      send(rc.res, 200, { ok: true, run: executed.run, result: executed.result, item: updated })
    },
  }),

  /* ---------------- 服务器数据采集（v1.15） ---------------- */
  defineRoute({
    method: 'GET',
    pattern: '/tp/api/perf/collectors',
    guard: 'read',
    handler: async ({ rc }) => {
      const items = (await collect(rc.tableOf<PerfCollector>('perfcollectors'))).sort((a, b) =>
        a.id.localeCompare(b.id),
      )
      send(rc.res, 200, { ok: true, items })
    },
  }),
  defineRoute({
    method: 'POST',
    pattern: '/tp/api/perf/collectors',
    guard: 'write',
    schema: perfCollectorCreate,
    handler: async ({ rc, body }) => {
      await collectorUrl(rc, body.baseUrl)
      const id = await nextEntityId(rc.store, DEFAULT_PROJECT_ID, 'pcoll')
      const at = nowIso()
      const collector: PerfCollector = {
        id,
        projectId: rc.activeProjectId,
        name: body.name,
        description: body.description ?? '',
        baseUrl: body.baseUrl,
        panels: [],
        meta: { createdAt: at, updatedAt: at, createdBy: createdByOf(rc.req) },
      }
      await rc.tableOf<PerfCollector>('perfcollectors').put(id, collector)
      send(rc.res, 201, { ok: true, item: collector })
    },
  }),
  defineRoute({
    method: 'POST',
    pattern: '/tp/api/perf/collectors/:id/query',
    guard: 'write',
    handler: async ({ rc, params }) => {
      const existing = (await rc.tableOf<PerfCollector>('perfcollectors').get(params.id)) ?? null
      if (!existing) throw new HttpError(404, `性能采集器不存在：${params.id}`)
      const q = readQueryParams((await readJson(rc.req)) as Record<string, unknown>)
      const result = await queryPrometheus(rc, existing, q.expr, q.rangeSeconds, q.stepSeconds)
      send(rc.res, 200, { ok: true, collectorId: params.id, fetchedAt: nowIso(), ...result })
    },
  }),
  defineRoute({
    method: 'POST',
    pattern: '/tp/api/perf/collectors/:id/test',
    guard: 'write',
    handler: async ({ rc, params }) => {
      const existing = (await rc.tableOf<PerfCollector>('perfcollectors').get(params.id)) ?? null
      if (!existing) throw new HttpError(404, `性能采集器不存在：${params.id}`)
      const startedAt = Date.now()
      const result = await queryPrometheus(rc, existing, 'up', 300, 60)
      send(rc.res, 200, {
        ok: true,
        collectorId: params.id,
        latencyMs: Date.now() - startedAt,
        samples: result.stats.count,
        series: result.series.length,
      })
    },
  }),
  defineRoute({
    method: 'GET',
    pattern: '/tp/api/perf/collectors/:id',
    guard: 'read',
    handler: async ({ rc, params }) => {
      const existing = (await rc.tableOf<PerfCollector>('perfcollectors').get(params.id)) ?? null
      if (!existing) throw new HttpError(404, `性能采集器不存在：${params.id}`)
      send(rc.res, 200, { ok: true, item: existing })
    },
  }),
  defineRoute({
    method: 'PATCH',
    pattern: '/tp/api/perf/collectors/:id',
    guard: 'write',
    handler: async ({ rc, params }) => {
      const table = rc.tableOf<PerfCollector>('perfcollectors')
      const existing = (await table.get(params.id)) ?? null
      if (!existing) throw new HttpError(404, `性能采集器不存在：${params.id}`)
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
      const input = perfCollectorPatch.safeParse(rawBody)
      if (!input.success) throw new HttpError(422, formatZodIssue(input.error.issues))
      if (input.data.baseUrl) await collectorUrl(rc, input.data.baseUrl)
      const updated: PerfCollector = {
        ...existing,
        ...(input.data.name !== undefined ? { name: input.data.name } : {}),
        ...(input.data.description !== undefined ? { description: input.data.description } : {}),
        ...(input.data.baseUrl !== undefined ? { baseUrl: input.data.baseUrl } : {}),
        ...(input.data.panels !== undefined ? { panels: input.data.panels } : {}),
        meta: {
          ...existing.meta,
          updatedAt: nowIso(),
          version: nextVersion({ version: (existing.meta as { version?: number }).version ?? 1 }),
        } as PerfCollector['meta'],
      }
      await table.put(params.id, updated)
      send(rc.res, 200, { ok: true, item: updated })
    },
  }),
  defineRoute({
    method: 'DELETE',
    pattern: '/tp/api/perf/collectors/:id',
    guard: 'human-ui',
    guardLevel: 'L2',
    guardLabel: '删除监控采集器',
    handler: async ({ rc, params }) => {
      const table = rc.tableOf<PerfCollector>('perfcollectors')
      if (!(await table.get(params.id))) throw new HttpError(404, `性能采集器不存在：${params.id}`)
      await table.delete?.(params.id)
      send(rc.res, 200, { ok: true })
    },
  }),

  /* ---------------- 性能测试基线与对比（#164） ---------------- */
  defineRoute({
    method: 'GET',
    pattern: '/tp/api/perf/baselines',
    guard: 'read',
    handler: async ({ rc }) => {
      const scenarioId = rc.url.searchParams.get('scenarioId')?.trim() ?? ''
      const items = (await collect(rc.tableOf<PerfBaseline>('perfbaselines')))
        .filter((b) => !scenarioId || b.scenarioId === scenarioId)
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      send(rc.res, 200, { ok: true, items })
    },
  }),
  defineRoute({
    method: 'POST',
    pattern: '/tp/api/perf/scenarios/:id/baseline',
    guard: 'write',
    handler: async ({ rc, params }) => {
      const scenario = await rc.tableOf<PerfScenario>('perfscenarios').get(params.id)
      if (!scenario) throw new HttpError(404, `压测场景不存在：${params.id}`)
      const raw = (await readJson(rc.req)) as Record<string, unknown>
      const runId = typeof raw?.runId === 'string' ? raw.runId.trim() : ''
      if (!/^RUN-\d{3,}$/.test(runId)) throw new HttpError(422, '缺少合法的 runId')
      const run = await rc.tables.runs.get(runId)
      if (!run || run.kind !== 'perf' || !run.perf) throw new HttpError(404, `压测运行记录不存在：${runId}`)
      const at = nowIso()
      const envId = run.environmentId ?? scenario.environmentId ?? null
      const baselinesTable = rc.tableOf<PerfBaseline>('perfbaselines')
      const existing = (await collect(baselinesTable)).find(
        (b) => b.scenarioId === params.id && (b.environmentId ?? null) === envId,
      )
      if (existing) {
        const updated = {
          ...existing,
          runId,
          datasetId: scenario.datasetId ?? null,
          note: typeof raw?.note === 'string' ? raw.note.slice(0, 300) : existing.note,
          updatedAt: at,
        }
        await baselinesTable.put(existing.id, updated)
        send(rc.res, 200, { ok: true, item: updated })
        return
      }
      const id = await nextEntityId(rc.domain, DEFAULT_PROJECT_ID, 'pbase')
      const item: PerfBaseline = {
        id,
        projectId: rc.activeProjectId,
        scenarioId: params.id,
        runId,
        environmentId: envId,
        datasetId: scenario.datasetId ?? null,
        note: typeof raw?.note === 'string' ? raw.note.slice(0, 300) : '',
        createdAt: at,
        updatedAt: at,
      }
      await baselinesTable.put(id, item)
      send(rc.res, 201, { ok: true, item })
    },
  }),
  defineRoute({
    method: 'DELETE',
    pattern: '/tp/api/perf/scenarios/:id/baseline',
    guard: 'human-ui',
    guardLevel: 'L2',
    guardLabel: '删除压测基线',
    handler: async ({ rc, params }) => {
      const baselinesTable = rc.tableOf<PerfBaseline>('perfbaselines')
      const all = (await collect(baselinesTable)).filter((b) => b.scenarioId === params.id)
      for (const b of all) await baselinesTable.delete?.(b.id)
      send(rc.res, 200, { ok: true, deleted: all.length })
    },
  }),
  defineRoute({
    method: 'GET',
    pattern: '/tp/api/perf/runs/:id/compare',
    guard: 'read',
    handler: async ({ rc, params }) => {
      const run = await rc.tables.runs.get(params.id)
      if (!run || run.kind !== 'perf' || !run.perf) throw new HttpError(404, `压测运行记录不存在：${params.id}`)
      const scenario = run.perf.scenarioId
        ? await rc.tableOf<PerfScenario>('perfscenarios').get(run.perf.scenarioId)
        : undefined
      let baselineRunId = rc.url.searchParams.get('baselineRunId')?.trim() ?? ''
      let storedBaselineRunId: string | null = null
      if (run.perf.scenarioId) {
        const b = (await collect(rc.tableOf<PerfBaseline>('perfbaselines'))).find(
          (item) =>
            item.scenarioId === run.perf!.scenarioId && (item.environmentId ?? null) === (run.environmentId ?? null),
        )
        if (b) {
          storedBaselineRunId = b.runId
          if (!baselineRunId) baselineRunId = b.runId
        }
      }
      if (!baselineRunId) {
        send(rc.res, 200, { ok: true, hasBaseline: false, message: '尚未设置基线，选择一次运行设为基线后可对比' })
        return
      }
      const baseRun = await rc.tables.runs.get(baselineRunId)
      if (!baseRun || !baseRun.perf) {
        send(rc.res, 200, {
          ok: true,
          hasBaseline: false,
          baselineMissing: true,
          storedBaselineRunId,
          message: `无可用基线：基线运行记录 ${baselineRunId} 不存在或已删除，请选择另一条同场景运行作为基线。`,
        })
        return
      }
      const { comparePerfMetrics, resolveEffectiveSla } = await import('../../shared/perf-sla.js')
      const eff = resolveEffectiveSla(scenario?.sla)
      const envMismatch = (baseRun.environmentId ?? null) !== (run.environmentId ?? null)
      const scenarioMismatch = Boolean(
        baseRun.perf.scenarioId && run.perf.scenarioId && baseRun.perf.scenarioId !== run.perf.scenarioId,
      )
      const diff = comparePerfMetrics(run.perf, baseRun.perf, eff.degradeThresholdPct, envMismatch)
      diff.scenarioMismatch = scenarioMismatch
      send(rc.res, 200, {
        ok: true,
        hasBaseline: true,
        storedBaselineRunId,
        current: { id: run.id, startedAt: run.startedAt, environmentId: run.environmentId, perf: run.perf },
        baseline: {
          id: baseRun.id,
          startedAt: baseRun.startedAt,
          environmentId: baseRun.environmentId,
          perf: baseRun.perf,
        },
        diff,
        sla: eff,
      })
    },
  }),
])

export async function handlePerfRoutes(rc: RouteContext): Promise<boolean> {
  return perfRouter(rc)
}
