/** Host 路由模块：perf */

import {
  perfScenarioCreate,
  perfScenarioPatch,
  perfDatasetCreate,
  perfDatasetPatch,
  perfPlanCreate,
  perfPlanPatch,
  perfCollectorCreate,
  perfCollectorPatch,
  type PerfScenario,
  type PerfDataset,
  type PerfPlan,
  type PerfCollector,
  type Run,
  type Scenario,
} from '../../shared/entities.js'
import { DEFAULT_PROJECT_ID, HttpError, assertVersionMatch, checkTargetUrlStrict, errorText, getGlobalSecurityLimits, getWorkspaceSecurityConfig, isAiOrCliRequest, nextVersion, nowIso, optionalPaginateItems, readJson, send } from "../core/http.js"
import { consumeOneTimeCredential, verifyPerfPlanBinding } from "../core/credentials.js"
import { collect, nextEntityId } from "../core/storage.js"
import type { RouteContext } from "../core/route-context.js"
import { describeHostError } from "../errors.js"
import { artifactsRoot } from "../web.js"
import { cronNext } from "../core/cron.js"
import { emitRunEvent } from "../core/run-events.js"

export async function handlePerfRoutes(rc: RouteContext): Promise<boolean> {
  const { req, res, url, path, method, activeProjectId, domain, store, activeRuns, maxActiveRuns: MAX_ACTIVE_RUNS, tableOf } = rc
  const {
    runs,
  } = rc.tables
  const {
    validatePerfHeaders, validatePerfBody,
    assertPerfEnvironment, runPerfScenarioShared, schedulePerfPlan, clearPerfPlanTimer, perfPlanNextRunAt, resolveArtifactPaths, recordGenerated,
  } = rc.services

  const assertPerfTarget = async (raw: string): Promise<void> => {
    const wsSec = await getWorkspaceSecurityConfig(domain, activeProjectId)
    const check = await checkTargetUrlStrict(raw, wsSec.allowlist)
    if (!check.ok) throw new HttpError(422, check.message, check.allowlistBlocked ? 'ALLOWLIST_BLOCKED' : undefined)
  }

  /* ---------------- 性能测试场景（v1.6）：本机 HTTP 压测 ---------------- */

  const perfScenarios = async (): Promise<PerfScenario[]> => {
    const rows: PerfScenario[] = []
    for await (const [, scenario] of tableOf<PerfScenario>('perfscenarios').entries()) rows.push(scenario)
    return rows.sort((a, b) => a.id.localeCompare(b.id))
  }

  if (method === 'GET' && path === '/tp/api/perf/scenarios') {
    const q = (url.searchParams.get('q') ?? '').trim().toLowerCase()
    const status = (url.searchParams.get('status') ?? '').trim()
    const items = (await perfScenarios()).filter(
      (s) => (!status || s.status === status) && (!q || `${s.id} ${s.name} ${s.url} ${s.method}`.toLowerCase().includes(q)),
    )
    send(res, 200, { ok: true, ...optionalPaginateItems(items, url.searchParams) })
    return true
  }

  if (method === 'POST' && path === '/tp/api/perf/scenarios') {
    const input = perfScenarioCreate.safeParse(await readJson(req))
    if (!input.success) throw new HttpError(422, input.error.issues[0]?.message ?? '参数不合法')
    if (input.data.scenarioId) {
      const linked = await tableOf<Scenario>('scenarios').get(input.data.scenarioId)
      if (!linked) throw new HttpError(404, `关联接口场景不存在：${input.data.scenarioId}`)
      if (linked.steps.some((st) => st.kind === 'condition' || st.kind === 'loop')) {
        throw new HttpError(422, '有限步接口链路压测不支持包含复杂条件分支或循环的场景编排', 'COMPLEX_SCENARIO_BLOCKED')
      }
    }
    await assertPerfTarget(input.data.url)
    if (input.data.datasetId) {
      const dataset = (await tableOf<PerfDataset>('perfdatasets').get(input.data.datasetId)) ?? null
      if (!dataset) throw new HttpError(422, `压测数据集不存在：${input.data.datasetId}`)
    }
    await assertPerfEnvironment(input.data.environmentId)
    const createLimits = await getGlobalSecurityLimits(domain)
    const createVus = input.data.vus ?? 5
    if (createVus > createLimits.perfMaxVus) {
      throw new HttpError(422, `并发数（${createVus}）超过全局安全上限（${createLimits.perfMaxVus}）`)
    }
    const scenarioMethod = input.data.method ?? 'GET'
    const scenarioHeaders = input.data.headers ?? {}
    const scenarioBody = input.data.body ?? null
    validatePerfHeaders(scenarioHeaders)
    validatePerfBody(scenarioMethod, scenarioBody, scenarioHeaders)
    const id = await nextEntityId(store, DEFAULT_PROJECT_ID, 'perf')
    const at = nowIso()
    const scenario: PerfScenario = {
      id,
      name: input.data.name,
      description: input.data.description ?? '',
      method: scenarioMethod,
      url: input.data.url,
      headers: scenarioHeaders,
      body: scenarioBody,
      vus: input.data.vus ?? 5,
      rampUpSec: input.data.rampUpSec ?? 0,
      scenarioId: input.data.scenarioId ?? null,
      durationSec: input.data.durationSec ?? 10,
      datasetId: input.data.datasetId ?? null,
      environmentId: input.data.environmentId ?? null,
      status: input.data.status ?? 'confirmed',
      source: input.data.source ?? 'manual',
      ...(input.data.sla ? { sla: input.data.sla } : {}),
      meta: { createdAt: at, updatedAt: at, createdBy: (input.data.source ?? 'manual') === 'ai' ? 'ai' : 'human' },
    }
    await tableOf<PerfScenario>('perfscenarios').put(id, scenario)
    await recordGenerated('perfscenario', [id])
    send(res, 201, { ok: true, item: scenario })
    return true
  }

  {
    const perfMatch = /^\/tp\/api\/perf\/scenarios\/([^/]+)$/.exec(path)
    if (perfMatch) {
      const scenarioId = decodeURIComponent(perfMatch[1])
      const table = tableOf<PerfScenario>('perfscenarios')
      const existing = (await table.get(scenarioId)) ?? null
      if (!existing) throw new HttpError(404, `压测场景不存在：${scenarioId}`)
      if (method === 'GET') {
        send(res, 200, { ok: true, item: existing })
        return true
      }
      if (method === 'PATCH') {
        const rawBody = (await readJson(req)) as Record<string, unknown>
        assertVersionMatch({ version: existing.meta.version }, rawBody?.expectedVersion ?? rawBody?.version)
        const input = perfScenarioPatch.safeParse(rawBody)
        if (!input.success) throw new HttpError(422, input.error.issues[0]?.message ?? '参数不合法')
        if (input.data.vus !== undefined) {
          const patchLimits = await getGlobalSecurityLimits(domain)
          if (input.data.vus > patchLimits.perfMaxVus) {
            throw new HttpError(422, `并发数（${input.data.vus}）超过全局安全上限（${patchLimits.perfMaxVus}）`)
          }
        }
        if (input.data.url !== undefined) {
          await assertPerfTarget(input.data.url)
        }
        if (input.data.scenarioId) {
          const linked = await tableOf<Scenario>('scenarios').get(input.data.scenarioId)
          if (!linked) throw new HttpError(404, `关联接口场景不存在：${input.data.scenarioId}`)
          if (linked.steps.some((st) => st.kind === 'condition' || st.kind === 'loop')) {
            throw new HttpError(422, '有限步接口链路压测不支持包含复杂条件分支或循环的场景编排', 'COMPLEX_SCENARIO_BLOCKED')
          }
        }
        if (input.data.datasetId) {
          const dataset = (await tableOf<PerfDataset>('perfdatasets').get(input.data.datasetId)) ?? null
          if (!dataset) throw new HttpError(422, `压测数据集不存在：${input.data.datasetId}`)
        }
        await assertPerfEnvironment(input.data.environmentId)
        const nextMethod = input.data.method ?? existing.method
        const nextHeaders = input.data.headers ?? existing.headers
        const nextBody = input.data.body !== undefined ? input.data.body : existing.body
        validatePerfHeaders(nextHeaders)
        validatePerfBody(nextMethod, nextBody, nextHeaders)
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
          ...(input.data.sla !== undefined ? (input.data.sla === null ? { sla: undefined } : { sla: input.data.sla }) : {}),
          meta: { ...existing.meta, updatedAt: nowIso(), version: nextVersion({ version: existing.meta.version }) },
        }
        await table.put(scenarioId, updated)
        send(res, 200, { ok: true, item: updated })
        return true
      }
      if (method === 'DELETE') {
        await table.delete?.(scenarioId)
        send(res, 200, { ok: true })
        return true
      }
      throw new HttpError(404, '未知的压测场景路由')
    }
  }

  {
    const runMatch = /^\/tp\/api\/perf\/scenarios\/([^/]+)\/run$/.exec(path)
    if (runMatch && method === 'POST') {
      const scenarioId = decodeURIComponent(runMatch[1])
      const scenario = (await tableOf<PerfScenario>('perfscenarios').get(scenarioId)) ?? null
      if (!scenario) throw new HttpError(404, `压测场景不存在：${scenarioId}`)
      if (scenario.status === 'draft') throw new HttpError(409, `场景 ${scenarioId} 为草稿，确认后才能开始压测`)
      const limits = await getGlobalSecurityLimits(domain)
      if (scenario.vus > limits.perfMaxVus) {
        throw new HttpError(422, `并发数（${scenario.vus}）超过全局安全上限（${limits.perfMaxVus}）`)
      }
      if (scenario.vus > limits.perfConfirmVus) {
        const body = (await readJson(req).catch(() => ({}))) as { credentialId?: unknown }
        await consumeOneTimeCredential(
          domain,
          typeof body?.credentialId === 'string' ? body.credentialId : null,
          'l2_onetime',
          'perf_high_vus',
          scenario.id,
        )
      }
      if (url.searchParams.get('async') === '1') {
        if (activeRuns.size >= MAX_ACTIVE_RUNS) {
          throw new HttpError(429, `当前并发执行已达上限（${MAX_ACTIVE_RUNS}），请等待已有任务完成后再试`)
        }
        const runId = await nextEntityId(domain, DEFAULT_PROJECT_ID, 'run')
        const createdAt = nowIso()
        const artifactRoot = await resolveArtifactPaths(activeProjectId)
          .then((paths) => paths.root)
          .catch(() => artifactsRoot())
        const stub: Run = {
          id: runId,
          projectId: activeProjectId,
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
        await runs.put(runId, stub)
        const controller = new AbortController()
        activeRuns.set(runId, controller)
        send(res, 202, { ok: true, run: stub, async: true })
        void (async () => {
          const startedAt = nowIso()
          try {
            const runningRun: Run = { ...stub, status: 'running', startedAt, updatedAt: startedAt }
            await runs.put(runId, runningRun)
            emitRunEvent(runId, { type: 'snapshot', run: runningRun, at: startedAt })
            const executed = await runPerfScenarioShared(scenario, activeProjectId, controller.signal, runId)
            const finalRun: Run = { ...executed.run, id: runId, startedAt }
            await runs.put(runId, finalRun)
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
            await runs.put(runId, failedRun)
            emitRunEvent(runId, { type: 'done', run: failedRun, at: finishedAt })
          } finally {
            activeRuns.delete(runId)
          }
        })()
        return true
      }
      const executed = await runPerfScenarioShared(scenario, activeProjectId)
      send(res, 200, { ok: true, run: executed.run, result: executed.result })
      return true
    }
  }

  /* ---------------- 压测数据集与压测计划（v1.13） ---------------- */

  const listPerfDatasets = async (): Promise<PerfDataset[]> => {
    const rows: PerfDataset[] = []
    for await (const [, item] of tableOf<PerfDataset>('perfdatasets').entries()) rows.push(item)
    return rows.sort((a, b) => a.id.localeCompare(b.id))
  }

  if (method === 'GET' && path === '/tp/api/perf/datasets') {
    send(res, 200, { ok: true, items: await listPerfDatasets() })
    return true
  }

  if (method === 'POST' && path === '/tp/api/perf/datasets') {
    const input = perfDatasetCreate.safeParse(await readJson(req))
    if (!input.success) throw new HttpError(422, input.error.issues[0]?.message ?? '参数不合法')
    const id = await nextEntityId(store, DEFAULT_PROJECT_ID, 'pdata')
    const at = nowIso()
    const dataset: PerfDataset = {
      id,
      name: input.data.name,
      description: input.data.description ?? '',
      rows: input.data.rows,
      meta: { createdAt: at, updatedAt: at, createdBy: 'human' },
    }
    await tableOf<PerfDataset>('perfdatasets').put(id, dataset)
    send(res, 201, { ok: true, item: dataset })
    return true
  }

  {
    const datasetMatch = /^\/tp\/api\/perf\/datasets\/([^/]+)$/.exec(path)
    if (datasetMatch) {
      const datasetId = decodeURIComponent(datasetMatch[1])
      const table = tableOf<PerfDataset>('perfdatasets')
      const existing = (await table.get(datasetId)) ?? null
      if (!existing) throw new HttpError(404, `压测数据集不存在：${datasetId}`)
      if (method === 'GET') {
        send(res, 200, { ok: true, item: existing })
        return true
      }
      if (method === 'PATCH') {
        const rawBody = (await readJson(req)) as Record<string, unknown>
        if (typeof rawBody?.expectedUpdatedAt === 'string' && rawBody.expectedUpdatedAt.trim().length > 0 && rawBody.expectedUpdatedAt !== existing.meta.updatedAt) {
          throw new HttpError(409, '该资产已被他处修改，请刷新后合并处理', 'VERSION_CONFLICT')
        }
        assertVersionMatch({ version: (existing.meta as { version?: number }).version ?? 1 }, rawBody?.expectedVersion ?? rawBody?.version)
        const input = perfDatasetPatch.safeParse(rawBody)
        if (!input.success) throw new HttpError(422, input.error.issues[0]?.message ?? '参数不合法')
        const updated: PerfDataset = {
          ...existing,
          ...(input.data.name !== undefined ? { name: input.data.name } : {}),
          ...(input.data.description !== undefined ? { description: input.data.description } : {}),
          ...(input.data.rows !== undefined ? { rows: input.data.rows } : {}),
          meta: { ...existing.meta, updatedAt: nowIso(), version: nextVersion({ version: (existing.meta as { version?: number }).version ?? 1 }) } as PerfDataset['meta'],
        }
        await table.put(datasetId, updated)
        send(res, 200, { ok: true, item: updated })
        return true
      }
      if (method === 'DELETE') {
        const referenced = (await collect(tableOf<PerfScenario>('perfscenarios'))).filter((scenario) => scenario.datasetId === datasetId)
        if (referenced.length > 0) {
          throw new HttpError(409, `数据集仍被压测场景引用：${referenced.map((item) => item.id).join('、')}；请先在场景里解绑`)
        }
        await table.delete?.(datasetId)
        send(res, 200, { ok: true })
        return true
      }
      throw new HttpError(404, '未知的压测数据集路由')
    }
  }

  const listPerfPlans = async (): Promise<Array<PerfPlan & { nextRunAt: string | null }>> => {
    const rows: Array<PerfPlan & { nextRunAt: string | null }> = []
    for await (const [, plan] of tableOf<PerfPlan>('perfplans').entries()) {
      rows.push({ ...plan, nextRunAt: perfPlanNextRunAt(plan)?.toISOString() ?? null })
    }
    return rows.sort((a, b) => a.id.localeCompare(b.id))
  }

  if (method === 'GET' && path === '/tp/api/perf/plans') {
    send(res, 200, { ok: true, items: await listPerfPlans() })
    return true
  }

  if (method === 'POST' && path === '/tp/api/perf/plans') {
    const input = perfPlanCreate.safeParse(await readJson(req))
    if (!input.success) throw new HttpError(422, input.error.issues[0]?.message ?? '参数不合法')
    if (input.data.enabled === true && isAiOrCliRequest(req)) {
      throw new HttpError(403, 'L2 安全红线：禁止 AI 或命令行启用压测定时计划，请由人工在界面确认授权', 'L2_FORBIDDEN')
    }
    if (input.data.enabled === true && !input.data.authCredentialId) {
      throw new HttpError(403, 'L2 安全红线：启用压测定时计划必须提供有效的 L2 计划授权凭证（authCredentialId）', 'L2_CREDENTIAL_REQUIRED')
    }
    const scenario = (await tableOf<PerfScenario>('perfscenarios').get(input.data.scenarioId)) ?? null
    if (!scenario) throw new HttpError(422, `压测场景不存在：${input.data.scenarioId}`)
    try {
      cronNext(input.data.cron)
    } catch (error) {
      throw new HttpError(422, `cron 表达式不合法：${errorText(error)}`)
    }
    const id = await nextEntityId(store, DEFAULT_PROJECT_ID, 'pplan')
    const at = nowIso()
    const plan: PerfPlan = {
      id,
      projectId: activeProjectId,
      name: input.data.name,
      scenarioId: input.data.scenarioId,
      cron: input.data.cron,
      enabled: input.data.enabled ?? false,
      paused: false,
      authCredentialId: input.data.authCredentialId ?? null,
      lastRunAt: null,
      lastRunId: null,
      lastError: null,
      meta: { createdAt: at, updatedAt: at, createdBy: 'human' },
    }
    if (plan.enabled) {
      const auth = await verifyPerfPlanBinding(store, tableOf, activeProjectId, plan)
      if (!auth.ok) {
        throw new HttpError(403, auth.reason, plan.authCredentialId ? 'L2_CREDENTIAL_INVALID' : 'L2_CREDENTIAL_REQUIRED')
      }
      const limits = await getGlobalSecurityLimits(store)
      if (scenario.vus > limits.perfConfirmVus) {
        await consumeOneTimeCredential(
          store,
          input.data.credentialId ?? null,
          'l2_onetime',
          'perf_high_vus_plan_enable',
          scenario.id,
        )
      }
    }
    await tableOf<PerfPlan>('perfplans').put(id, plan)
    schedulePerfPlan(plan)
    send(res, 201, { ok: true, item: plan })
    return true
  }

  {
    const planMatch = /^\/tp\/api\/perf\/plans\/([^/]+)$/.exec(path)
    if (planMatch) {
      const planId = decodeURIComponent(planMatch[1])
      const table = tableOf<PerfPlan>('perfplans')
      const existing = (await table.get(planId)) ?? null
      if (!existing) throw new HttpError(404, `压测计划不存在：${planId}`)
      if (method === 'GET') {
        send(res, 200, { ok: true, item: existing })
        return true
      }
      if (method === 'PATCH') {
        const rawBody = (await readJson(req)) as Record<string, unknown>
        if (typeof rawBody?.expectedUpdatedAt === 'string' && rawBody.expectedUpdatedAt.trim().length > 0 && rawBody.expectedUpdatedAt !== existing.meta.updatedAt) {
          throw new HttpError(409, '该资产已被他处修改，请刷新后合并处理', 'VERSION_CONFLICT')
        }
        assertVersionMatch({ version: (existing.meta as { version?: number }).version ?? 1 }, rawBody?.expectedVersion ?? rawBody?.version)
        const input = perfPlanPatch.safeParse(rawBody)
        if (!input.success) throw new HttpError(422, input.error.issues[0]?.message ?? '参数不合法')
        // 隐藏模块前暂停计划：`enabled:false + paused:true`，暂停后保留 lastError 供概览失败提醒。
        const pauseRequested = input.data.paused === true
        if (input.data.enabled === true && isAiOrCliRequest(req)) {
          throw new HttpError(403, 'L2 安全红线：禁止 AI 或命令行启用压测定时计划，请由人工在界面确认授权', 'L2_FORBIDDEN')
        }
        const targetScenarioId = input.data.scenarioId ?? existing.scenarioId
        const scenario = (await tableOf<PerfScenario>('perfscenarios').get(targetScenarioId)) ?? null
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
          meta: { ...existing.meta, updatedAt: nowIso(), version: nextVersion({ version: (existing.meta as { version?: number }).version ?? 1 }) } as PerfPlan['meta'],
        }
        if (updated.enabled) {
          const auth = await verifyPerfPlanBinding(store, tableOf, activeProjectId, updated)
          if (!auth.ok) {
            const pausedPlan: PerfPlan = { ...updated, enabled: false, paused: true, lastError: auth.reason }
            await table.put(planId, pausedPlan)
            clearPerfPlanTimer(planId)
            throw new HttpError(403, auth.reason, updated.authCredentialId ? 'L2_CREDENTIAL_INVALID' : 'L2_CREDENTIAL_REQUIRED')
          }
          const limits = await getGlobalSecurityLimits(store)
          if (!existing.enabled && scenario.vus > limits.perfConfirmVus) {
            await consumeOneTimeCredential(
              store,
              input.data.credentialId ?? null,
              'l2_onetime',
              'perf_high_vus_plan_enable',
              scenario.id,
            )
          }
          updated.paused = false
          updated.lastError = null
        } else {
          // 人工「隐藏模块前暂停」：保留 paused 标记与最近失败原因，避免隐藏后的失败提醒被清空。
          if (!pauseRequested) updated.paused = false
          if (input.data.enabled === false && !pauseRequested) updated.lastError = null
        }
        await table.put(planId, updated)
        if (updated.enabled) {
          schedulePerfPlan(updated)
        } else {
          clearPerfPlanTimer(planId)
        }
        send(res, 200, { ok: true, item: updated })
        return true
      }
      if (method === 'DELETE') {
        clearPerfPlanTimer(planId)
        await table.delete?.(planId)
        send(res, 200, { ok: true })
        return true
      }
      throw new HttpError(404, '未知的压测计划路由')
    }
  }

  {
    const planRunMatch = /^\/tp\/api\/perf\/plans\/([^/]+)\/run$/.exec(path)
    if (planRunMatch && method === 'POST') {
      const planId = decodeURIComponent(planRunMatch[1])
      const plan = (await tableOf<PerfPlan>('perfplans').get(planId)) ?? null
      if (!plan) throw new HttpError(404, `压测计划不存在：${planId}`)
      const scenario = (await tableOf<PerfScenario>('perfscenarios').get(plan.scenarioId)) ?? null
      if (!scenario) throw new HttpError(422, `压测场景不存在：${plan.scenarioId}`)
      if (scenario.status === 'draft') throw new HttpError(409, `压测场景 ${scenario.id} 为草稿，请先在压测场景页确认`)
      const executed = await runPerfScenarioShared(scenario, plan.projectId || DEFAULT_PROJECT_ID)
      const updated: PerfPlan = {
        ...plan,
        lastRunId: executed.run.id,
        lastRunAt: nowIso(),
        lastError: null,
        updatedAt: nowIso(),
      }
      await tableOf<PerfPlan>('perfplans').put(planId, updated)
      send(res, 200, { ok: true, run: executed.run, result: executed.result, item: updated })
      return true
    }
  }

  /* ---------------- 服务器数据采集（v1.15）：Prometheus 兼容 HTTP 查询 ---------------- */

  const listPerfCollectors = async (): Promise<PerfCollector[]> => {
    const rows: PerfCollector[] = []
    for await (const [, item] of tableOf<PerfCollector>('perfcollectors').entries()) rows.push(item)
    return rows.sort((a, b) => a.id.localeCompare(b.id))
  }

  const collectorUrl = async (raw: string): Promise<URL> => {
    const wsSec = await getWorkspaceSecurityConfig(domain, activeProjectId)
    const check = await checkTargetUrlStrict(raw, wsSec.allowlist)
    if (!check.ok) {
      throw new HttpError(422, `采集器地址不可用：${check.message}`, check.allowlistBlocked ? 'ALLOWLIST_BLOCKED' : undefined)
    }
    return new URL(raw)
  }

  interface PromPoint { t: number; v: number }
  interface PromSeries { metric: Record<string, string>; points: PromPoint[] }

  const promValue = (value: unknown): PromPoint | null => {
    if (!Array.isArray(value) || value.length < 2) return null
    const t = Number(value[0])
    const v = Number(value[1])
    if (!Number.isFinite(t) || !Number.isFinite(v)) return null
    return { t, v }
  }

  const normalizePromResult = (payload: unknown): PromSeries[] => {
    const body = payload as { status?: string; error?: string; data?: { resultType?: string; result?: unknown[] } }
    if (!body || body.status !== 'success') throw new HttpError(424, `采集器返回失败：${body?.error ?? '未知错误'}`)
    const result = Array.isArray(body.data?.result) ? body.data?.result ?? [] : []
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

  interface PromStats { count: number; min: number; max: number; avg: number; last: number }

  const queryPrometheus = async (
    collector: PerfCollector,
    expr: string,
    rangeSeconds: number,
    stepSeconds: number,
  ): Promise<{ series: PromSeries[]; stats: PromStats; query: { expr: string; start: number; end: number; step: number } }> => {
    const base = await collectorUrl(collector.baseUrl)
    const raw = base.toString().replace(/\/+$/, '')
    const url = new URL(/\/api\/v1\/query_range$/.test(raw) ? raw : raw + '/api/v1/query_range')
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
      // #151：采集器查询同样不得自动跟随 3xx 到未校验的目标。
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
    const stats: PromStats = values.length > 0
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

  const readQueryParams = (body: Record<string, unknown>): { expr: string; rangeSeconds: number; stepSeconds: number } => {
    const expr = typeof body.expr === 'string' ? body.expr.trim() : ''
    if (!expr || expr.length > 2_000) throw new HttpError(422, 'PromQL 表达式不能为空且不超过 2000 字符')
    const range = Number(body.rangeSeconds ?? 900)
    const step = Number(body.stepSeconds ?? 60)
    if (!Number.isFinite(range) || range < 60 || range > 86_400) throw new HttpError(422, '时间范围需在 60–86400 秒之间')
    if (!Number.isFinite(step) || step < 5 || step > 3_600) throw new HttpError(422, '步长需在 5–3600 秒之间')
    return { expr, rangeSeconds: Math.round(range), stepSeconds: Math.round(step) }
  }

  if (method === 'GET' && path === '/tp/api/perf/collectors') {
    send(res, 200, { ok: true, items: await listPerfCollectors() })
    return true
  }

  if (method === 'POST' && path === '/tp/api/perf/collectors') {
    const input = perfCollectorCreate.safeParse(await readJson(req))
    if (!input.success) throw new HttpError(422, input.error.issues[0]?.message ?? '参数不合法')
    await collectorUrl(input.data.baseUrl)
    const id = await nextEntityId(store, DEFAULT_PROJECT_ID, 'pcoll')
    const at = nowIso()
    const collector: PerfCollector = {
      id,
      projectId: activeProjectId,
      name: input.data.name,
      description: input.data.description ?? '',
      baseUrl: input.data.baseUrl,
      panels: [],
      meta: { createdAt: at, updatedAt: at, createdBy: 'human' },
    }
    await tableOf<PerfCollector>('perfcollectors').put(id, collector)
    send(res, 201, { ok: true, item: collector })
    return true
  }

  {
    const collectorMatch = /^\/tp\/api\/perf\/collectors\/([^/]+)(?:\/(query|test))?$/.exec(path)
    if (collectorMatch) {
      const collectorId = decodeURIComponent(collectorMatch[1])
      const action = collectorMatch[2] ?? ''
      const table = tableOf<PerfCollector>('perfcollectors')
      const existing = (await table.get(collectorId)) ?? null
      if (!existing) throw new HttpError(404, `性能采集器不存在：${collectorId}`)
      if (method === 'POST' && action === 'query') {
        const params = readQueryParams((await readJson(req)) as Record<string, unknown>)
        const result = await queryPrometheus(existing, params.expr, params.rangeSeconds, params.stepSeconds)
        send(res, 200, { ok: true, collectorId, fetchedAt: nowIso(), ...result })
        return true
      }
      if (method === 'POST' && action === 'test') {
        const startedAt = Date.now()
        const result = await queryPrometheus(existing, 'up', 300, 60)
        send(res, 200, { ok: true, collectorId, latencyMs: Date.now() - startedAt, samples: result.stats.count, series: result.series.length })
        return true
      }
      if (action) throw new HttpError(404, '未知的采集器操作')
      if (method === 'GET') {
        send(res, 200, { ok: true, item: existing })
        return true
      }
      if (method === 'PATCH') {
        const rawBody = (await readJson(req)) as Record<string, unknown>
        if (typeof rawBody?.expectedUpdatedAt === 'string' && rawBody.expectedUpdatedAt.trim().length > 0 && rawBody.expectedUpdatedAt !== existing.meta.updatedAt) {
          throw new HttpError(409, '该资产已被他处修改，请刷新后合并处理', 'VERSION_CONFLICT')
        }
        assertVersionMatch({ version: (existing.meta as { version?: number }).version ?? 1 }, rawBody?.expectedVersion ?? rawBody?.version)
        const input = perfCollectorPatch.safeParse(rawBody)
        if (!input.success) throw new HttpError(422, input.error.issues[0]?.message ?? '参数不合法')
        if (input.data.baseUrl) await collectorUrl(input.data.baseUrl)
        const updated: PerfCollector = {
          ...existing,
          ...(input.data.name !== undefined ? { name: input.data.name } : {}),
          ...(input.data.description !== undefined ? { description: input.data.description } : {}),
          ...(input.data.baseUrl !== undefined ? { baseUrl: input.data.baseUrl } : {}),
          ...(input.data.panels !== undefined ? { panels: input.data.panels } : {}),
          meta: { ...existing.meta, updatedAt: nowIso(), version: nextVersion({ version: (existing.meta as { version?: number }).version ?? 1 }) } as PerfCollector['meta'],
        }
        await table.put(collectorId, updated)
        send(res, 200, { ok: true, item: updated })
        return true
      }
      if (method === 'DELETE') {
        await table.delete?.(collectorId)
        send(res, 200, { ok: true })
        return true
      }
      throw new HttpError(404, '未知的采集器路由')
    }
  }

  /* ---------------- 性能测试基线与对比（#164） ---------------- */

  const baselinesTable = tableOf<import('../../shared/entities.js').PerfBaseline>('perfbaselines')

  if (method === 'GET' && path === '/tp/api/perf/baselines') {
    const scenarioId = url.searchParams.get('scenarioId')?.trim() ?? ''
    const items = (await collect(baselinesTable))
      .filter((b) => !scenarioId || b.scenarioId === scenarioId)
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    send(res, 200, { ok: true, items })
    return true
  }

  if (method === 'POST' && /^\/tp\/api\/perf\/scenarios\/[^/]+\/baseline$/.test(path)) {
    const scenarioId = decodeURIComponent(path.slice('/tp/api/perf/scenarios/'.length, -'/baseline'.length))
    const scenario = await tableOf<PerfScenario>('perfscenarios').get(scenarioId)
    if (!scenario) throw new HttpError(404, `压测场景不存在：${scenarioId}`)
    const raw = (await readJson(req)) as Record<string, unknown>
    const runId = typeof raw?.runId === 'string' ? raw.runId.trim() : ''
    if (!/^RUN-\d{3,}$/.test(runId)) throw new HttpError(422, '缺少合法的 runId')
    const run = await runs.get(runId)
    if (!run || run.kind !== 'perf' || !run.perf) throw new HttpError(404, `压测运行记录不存在：${runId}`)
    const at = nowIso()
    const envId = run.environmentId ?? scenario.environmentId ?? null
    const existing = (await collect(baselinesTable)).find(
      (b) => b.scenarioId === scenarioId && (b.environmentId ?? null) === envId,
    )
    if (existing) {
      const updated = { ...existing, runId, datasetId: scenario.datasetId ?? null, note: typeof raw?.note === 'string' ? raw.note.slice(0, 300) : existing.note, updatedAt: at }
      await baselinesTable.put(existing.id, updated)
      send(res, 200, { ok: true, item: updated })
      return true
    }
    const id = await nextEntityId(domain, DEFAULT_PROJECT_ID, 'pbase')
    const item: import('../../shared/entities.js').PerfBaseline = {
      id,
      projectId: activeProjectId,
      scenarioId,
      runId,
      environmentId: envId,
      datasetId: scenario.datasetId ?? null,
      note: typeof raw?.note === 'string' ? raw.note.slice(0, 300) : '',
      createdAt: at,
      updatedAt: at,
    }
    await baselinesTable.put(id, item)
    send(res, 201, { ok: true, item })
    return true
  }

  if (method === 'DELETE' && /^\/tp\/api\/perf\/scenarios\/[^/]+\/baseline$/.test(path)) {
    const scenarioId = decodeURIComponent(path.slice('/tp/api/perf/scenarios/'.length, -'/baseline'.length))
    const all = (await collect(baselinesTable)).filter((b) => b.scenarioId === scenarioId)
    for (const b of all) await baselinesTable.delete?.(b.id)
    send(res, 200, { ok: true, deleted: all.length })
    return true
  }

  if (method === 'GET' && /^\/tp\/api\/perf\/runs\/[^/]+\/compare$/.test(path)) {
    const runId = decodeURIComponent(path.slice('/tp/api/perf/runs/'.length, -'/compare'.length))
    const run = await runs.get(runId)
    if (!run || run.kind !== 'perf' || !run.perf) throw new HttpError(404, `压测运行记录不存在：${runId}`)
    const scenario = run.perf.scenarioId ? await tableOf<PerfScenario>('perfscenarios').get(run.perf.scenarioId) : undefined
    let baselineRunId = url.searchParams.get('baselineRunId')?.trim() ?? ''
    let storedBaselineRunId: string | null = null
    if (run.perf.scenarioId) {
      const b = (await collect(baselinesTable)).find(
        (item) => item.scenarioId === run.perf!.scenarioId && (item.environmentId ?? null) === (run.environmentId ?? null),
      )
      if (b) {
        storedBaselineRunId = b.runId
        if (!baselineRunId) baselineRunId = b.runId
      }
    }
    if (!baselineRunId) {
      send(res, 200, { ok: true, hasBaseline: false, message: '尚未设置基线，选择一次运行设为基线后可对比' })
      return true
    }
    const baseRun = await runs.get(baselineRunId)
    if (!baseRun || !baseRun.perf) {
      send(res, 200, {
        ok: true,
        hasBaseline: false,
        baselineMissing: true,
        storedBaselineRunId,
        message: `无可用基线：基线运行记录 ${baselineRunId} 不存在或已删除，请选择另一条同场景运行作为基线。`,
      })
      return true
    }
    const { comparePerfMetrics, resolveEffectiveSla } = await import('../../shared/perf-sla.js')
    const eff = resolveEffectiveSla(scenario?.sla)
    const envMismatch = (baseRun.environmentId ?? null) !== (run.environmentId ?? null)
    const scenarioMismatch = Boolean(baseRun.perf.scenarioId && run.perf.scenarioId && baseRun.perf.scenarioId !== run.perf.scenarioId)
    const diff = comparePerfMetrics(run.perf, baseRun.perf, eff.degradeThresholdPct, envMismatch)
    diff.scenarioMismatch = scenarioMismatch
    send(res, 200, {
      ok: true,
      hasBaseline: true,
      storedBaselineRunId,
      current: { id: run.id, startedAt: run.startedAt, environmentId: run.environmentId, perf: run.perf },
      baseline: { id: baseRun.id, startedAt: baseRun.startedAt, environmentId: baseRun.environmentId, perf: baseRun.perf },
      diff,
      sla: eff,
    })
    return true
  }

  return false
}
