/** Host 路由模块：perf */

import {
  newmanImportRequest,
  dependencyMappingCreate,
  bulkStatusRequest,
  businessRuleCreate,
  businessRulePatch,
  clarificationCreate,
  clarificationPatch,
  fixtureCreate,
  fixturePatch,
  KNOWN_WORKSPACE_MODULE_KEY_SET,
  KNOWN_WORKSPACE_SUBMENU_KEY_SET,
  planCreate,
  planPatch,
  suiteCreate,
  suitePatch,
  docCreate,
  docPatch,
  docNormalizeSave,
  environmentCreate,
  environmentPatch,
  executeRequest,
  dataDrivenRequest,
  dbConnectionCreate,
  dbConnectionPatch,
  dbQueryRequest,
  sqlSnippetCreate,
  sqlSnippetPatch,
  webFlowCreate,
  webFlowPatch,
  perfScenarioCreate,
  perfScenarioPatch,
  perfDatasetCreate,
  perfDatasetPatch,
  perfPlanCreate,
  perfPlanPatch,
  perfCollectorCreate,
  perfCollectorPatch,
  deviceCreate,
  devicePatch,
  appScriptCreate,
  appScriptPatch,
  appFlowCreate,
  appFlowPatch,
  type Assertion,
  type ExtractRule,
  type FormField,
  formatId,
  functionModuleCreate,
  functionModulePatch,
  generateCasesRequest,
  generateAndRunRequest,
  generatedCasesSchema,
  interfaceCreate,
  interfaceImport,
  interfacePatch,
  parseIdNumber,
  defectCreate,
  defectPatch,
  projectCreate,
  runAnalysisSchema,
  scenarioCreate,
  scenarioExecuteRequest,
  sourceAnalyzeRequest,
  sourceAnalysisSchema,
  runsConfig,
  runsConfigPatch,
  sourceConfig,
  sourceConfigPatch,
  experienceCreate,
  experiencePatch,
  environmentImportRequest,
  rotateSecretRequest,
  scenarioPatch,
  LOCKED_MODULES,
  workspaceSettingsPatch,
  workspaceSettingsSchema,
  WORKSPACE_SETTINGS_KEY,
  REGISTERED_WORKSPACES_KEY,
  registeredWorkspacesPut,
  testCaseCreate,
  testCasePatch,
  testCaseRestore,
  CASE_SPEC_FIELD_LABELS,
  caseSpecCreate,
  caseSpecDraftSchema,
  caseSpecFieldSet,
  caseSpecParseRequest,
  caseSpecPatch,
  caseSpecRegenerateRequest,
  caseSpecSuggestionApply,
  CASE_SPEC_FIELD_KEYS,
  CASE_SPEC_SUGGESTION_STATUS,
  testPointCreate,
  testPointPatch,
  type BusinessRule,
  type CaseSpec,
  type CaseSpecSuggestion,
  type Clarification,
  type Defect,
  type DependencyMappingRecord,
  type ExperienceRecord,
  type AuditLogRecord,
  type ImportRecord,
  type GenerationRecord,
  type DbConnection,
  type SqlSnippet,
  type WebFlow,
  type PerfScenario,
  type PerfResult,
  type PerfDataset,
  type PerfPlan,
  type PerfCollector,
  type DeviceRecord,
  type AppScript,
  type AppFlow,
  type Doc,
  type Environment,
  type Fixture,
  type FunctionModule,
  type Interface,
  type Plan,
  type Suite,
  type Overview,
  type Project,
  type Run,
  type RunAnalysis,
  type RunStep,
  type Scenario,
  type ScenarioStep,
  type ScenarioStepInput,
  type TestCase,
  type TestPoint,
  type WorkspaceSettings,
  type WebScript,
  webScriptCreate,
  webScriptPatch,
} from '../../shared/entities.js'
import { DEFAULT_PROJECT_ID, DEFECT_TRANSITIONS, HttpError, errorText, nowIso, readJson, send } from "../core/http.js"
import { collect, nextEntityId } from "../core/storage.js"
import type { RouteContext } from "../core/route-context.js"
import { checkTargetUrl } from "../../shared/target-url.js"
import { humanizeHostError } from "../errors.js"
import { assertUrlAllowed } from "../executor.js"
import { artifactsRoot } from "../web.js"
import { cronNext } from "../core/cron.js"
import { emitRunEvent } from "../core/run-events.js"

export async function handlePerfRoutes(rc: RouteContext): Promise<boolean> {
  const { req, res, url, path, method, token, activeProjectId, domain, store, ctx, activeRuns, maxActiveRuns: MAX_ACTIVE_RUNS, idMatch, tableOf } = rc
  const {
    projects, docs, testpoints, cases, functionModules, businessRules, interfaces, environments,
    webscripts, scenarios, runs, fixtures, suites, plans, clarifications, defects,
    caseSpecs, caseSpecSuggestions, importRecords, generationRecords, smoke,
  } = rc.tables
  const {
    credentialName, describeEnvironment, resolveEnvironment, formatLlmFailure, analyzeRun,
    resolveTeamCaseSpec, generateCasesForInterface, generateCasesForScenario,
    scenarioWithFixture, executeScenarioAndRecord, runInterfaceAttempt, writeAudit,
    applyEnvironmentVariables, collectUnresolvedPlaceholders, validatePerfHeaders, validatePerfBody,
    assertPerfEnvironment, runPerfScenarioShared, runSuiteScenariosShared, runSuiteWebScriptsShared,
    schedulePlan, clearPlanTimer, planNextRunAt, planScheduleError,
    schedulePerfPlan, clearPerfPlanTimer, perfPlanNextRunAt, perfPlanScheduleError,
    readSourceConfig, saveSourceConfig, resolveSourceDir, readRunsConfig, saveRunsConfig,
    resolveArtifactPaths, normalizeArtifactsDir, describeRunArtifacts, revealInFileManager,
    readAndroidToolchainState, saveAndroidToolchainState, getAndroidToolchain, getAndroidImages,
    getAndroidAvds, getAndroidSessions, getAndroidRemote, readAndroidDefaultAvd,
    saveAndroidDefaultAvd, clearAndroidDefaultAvd, recordGenerated, describeGeneration,
  } = rc.services

  /* ---------------- 性能测试场景（v1.6）：本机 HTTP 压测 ---------------- */

  const perfScenarios = async (): Promise<PerfScenario[]> => {
    const rows: PerfScenario[] = []
    for await (const [, scenario] of tableOf<PerfScenario>('perfscenarios').entries()) rows.push(scenario)
    return rows.sort((a, b) => a.id.localeCompare(b.id))
  }

  if (method === 'GET' && path === '/qa/api/perf/scenarios') {
    send(res, 200, { ok: true, items: await perfScenarios() })
    return true
  }

  if (method === 'POST' && path === '/qa/api/perf/scenarios') {
    const input = perfScenarioCreate.safeParse(await readJson(req))
    if (!input.success) throw new HttpError(422, input.error.issues[0]?.message ?? '参数不合法')
    try {
      assertUrlAllowed(input.data.url)
    } catch (error) {
      throw new HttpError(422, error instanceof Error ? error.message : '压测地址不合法')
    }
    if (input.data.datasetId) {
      const dataset = (await tableOf<PerfDataset>('perfdatasets').get(input.data.datasetId)) ?? null
      if (!dataset) throw new HttpError(422, `压测数据集不存在：${input.data.datasetId}`)
    }
    await assertPerfEnvironment(input.data.environmentId)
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
    const perfMatch = /^\/qa\/api\/perf\/scenarios\/([^/]+)$/.exec(path)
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
        const input = perfScenarioPatch.safeParse(await readJson(req))
        if (!input.success) throw new HttpError(422, input.error.issues[0]?.message ?? '参数不合法')
        if (input.data.url !== undefined) {
          try {
            assertUrlAllowed(input.data.url)
          } catch (error) {
            throw new HttpError(422, error instanceof Error ? error.message : '压测地址不合法')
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
          ...(input.data.durationSec !== undefined ? { durationSec: input.data.durationSec } : {}),
          ...(input.data.datasetId !== undefined ? { datasetId: input.data.datasetId } : {}),
          ...(input.data.environmentId !== undefined ? { environmentId: input.data.environmentId } : {}),
          ...(input.data.status !== undefined ? { status: input.data.status } : {}),
          ...(input.data.sla !== undefined ? (input.data.sla === null ? { sla: undefined } : { sla: input.data.sla }) : {}),
          meta: { ...existing.meta, updatedAt: nowIso() },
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
    const runMatch = /^\/qa\/api\/perf\/scenarios\/([^/]+)\/run$/.exec(path)
    if (runMatch && method === 'POST') {
      const scenarioId = decodeURIComponent(runMatch[1])
      const scenario = (await tableOf<PerfScenario>('perfscenarios').get(scenarioId)) ?? null
      if (!scenario) throw new HttpError(404, `压测场景不存在：${scenarioId}`)
      if (scenario.status === 'draft') throw new HttpError(409, `场景 ${scenarioId} 为草稿，确认后才能开始压测`)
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

  if (method === 'GET' && path === '/qa/api/perf/datasets') {
    send(res, 200, { ok: true, items: await listPerfDatasets() })
    return true
  }

  if (method === 'POST' && path === '/qa/api/perf/datasets') {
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
    const datasetMatch = /^\/qa\/api\/perf\/datasets\/([^/]+)$/.exec(path)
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
        const input = perfDatasetPatch.safeParse(await readJson(req))
        if (!input.success) throw new HttpError(422, input.error.issues[0]?.message ?? '参数不合法')
        const updated: PerfDataset = {
          ...existing,
          ...(input.data.name !== undefined ? { name: input.data.name } : {}),
          ...(input.data.description !== undefined ? { description: input.data.description } : {}),
          ...(input.data.rows !== undefined ? { rows: input.data.rows } : {}),
          meta: { ...existing.meta, updatedAt: nowIso() },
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

  if (method === 'GET' && path === '/qa/api/perf/plans') {
    send(res, 200, { ok: true, items: await listPerfPlans() })
    return true
  }

  if (method === 'POST' && path === '/qa/api/perf/plans') {
    const input = perfPlanCreate.safeParse(await readJson(req))
    if (!input.success) throw new HttpError(422, input.error.issues[0]?.message ?? '参数不合法')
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
      enabled: input.data.enabled ?? true,
      lastRunAt: null,
      lastRunId: null,
      lastError: null,
      meta: { createdAt: at, updatedAt: at, createdBy: 'human' },
    }
    await tableOf<PerfPlan>('perfplans').put(id, plan)
    schedulePerfPlan(plan)
    send(res, 201, { ok: true, item: plan })
    return true
  }

  {
    const planMatch = /^\/qa\/api\/perf\/plans\/([^/]+)$/.exec(path)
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
        const input = perfPlanPatch.safeParse(await readJson(req))
        if (!input.success) throw new HttpError(422, input.error.issues[0]?.message ?? '参数不合法')
        if (input.data.scenarioId) {
          const scenario = (await tableOf<PerfScenario>('perfscenarios').get(input.data.scenarioId)) ?? null
          if (!scenario) throw new HttpError(422, `压测场景不存在：${input.data.scenarioId}`)
        }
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
          meta: { ...existing.meta, updatedAt: nowIso() },
        }
        await table.put(planId, updated)
        schedulePerfPlan(updated)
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
    const planRunMatch = /^\/qa\/api\/perf\/plans\/([^/]+)\/run$/.exec(path)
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

  const collectorUrl = (raw: string): URL => {
    try {
      return assertUrlAllowed(raw)
    } catch (error) {
      throw new HttpError(422, `采集器地址不可用：${errorText(error)}`)
    }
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
    const base = collectorUrl(collector.baseUrl)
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
      const response = await fetch(url, { signal: controller.signal })
      if (!response.ok) throw new HttpError(424, `采集器返回 HTTP ${response.status}`)
      payload = await response.json()
    } catch (error) {
      if (error instanceof HttpError) throw error
      throw new HttpError(424, `采集器查询失败：${humanizeHostError(error, { target: url.host, fallback: '无法连接采集器，请确认服务已启动' })}`)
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

  if (method === 'GET' && path === '/qa/api/perf/collectors') {
    send(res, 200, { ok: true, items: await listPerfCollectors() })
    return true
  }

  if (method === 'POST' && path === '/qa/api/perf/collectors') {
    const input = perfCollectorCreate.safeParse(await readJson(req))
    if (!input.success) throw new HttpError(422, input.error.issues[0]?.message ?? '参数不合法')
    collectorUrl(input.data.baseUrl)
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
    const collectorMatch = /^\/qa\/api\/perf\/collectors\/([^/]+)(?:\/(query|test))?$/.exec(path)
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
        const input = perfCollectorPatch.safeParse(await readJson(req))
        if (!input.success) throw new HttpError(422, input.error.issues[0]?.message ?? '参数不合法')
        if (input.data.baseUrl) collectorUrl(input.data.baseUrl)
        const updated: PerfCollector = {
          ...existing,
          ...(input.data.name !== undefined ? { name: input.data.name } : {}),
          ...(input.data.description !== undefined ? { description: input.data.description } : {}),
          ...(input.data.baseUrl !== undefined ? { baseUrl: input.data.baseUrl } : {}),
          ...(input.data.panels !== undefined ? { panels: input.data.panels } : {}),
          meta: { ...existing.meta, updatedAt: nowIso() },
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

  if (method === 'GET' && path === '/qa/api/perf/baselines') {
    const scenarioId = url.searchParams.get('scenarioId')?.trim() ?? ''
    const items = (await collect(baselinesTable))
      .filter((b) => !scenarioId || b.scenarioId === scenarioId)
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    send(res, 200, { ok: true, items })
    return true
  }

  if (method === 'POST' && /^\/qa\/api\/perf\/scenarios\/[^/]+\/baseline$/.test(path)) {
    const scenarioId = decodeURIComponent(path.slice('/qa/api/perf/scenarios/'.length, -'/baseline'.length))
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

  if (method === 'DELETE' && /^\/qa\/api\/perf\/scenarios\/[^/]+\/baseline$/.test(path)) {
    const scenarioId = decodeURIComponent(path.slice('/qa/api/perf/scenarios/'.length, -'/baseline'.length))
    const all = (await collect(baselinesTable)).filter((b) => b.scenarioId === scenarioId)
    for (const b of all) await baselinesTable.delete?.(b.id)
    send(res, 200, { ok: true, deleted: all.length })
    return true
  }

  if (method === 'GET' && /^\/qa\/api\/perf\/runs\/[^/]+\/compare$/.test(path)) {
    const runId = decodeURIComponent(path.slice('/qa/api/perf/runs/'.length, -'/compare'.length))
    const run = await runs.get(runId)
    if (!run || run.kind !== 'perf' || !run.perf) throw new HttpError(404, `压测运行记录不存在：${runId}`)
    const scenario = run.perf.scenarioId ? await tableOf<PerfScenario>('perfscenarios').get(run.perf.scenarioId) : undefined
    let baselineRunId = url.searchParams.get('baselineRunId')?.trim() ?? ''
    if (!baselineRunId && run.perf.scenarioId) {
      const b = (await collect(baselinesTable)).find(
        (item) => item.scenarioId === run.perf!.scenarioId && (item.environmentId ?? null) === (run.environmentId ?? null),
      )
      if (b) baselineRunId = b.runId
    }
    if (!baselineRunId) {
      send(res, 200, { ok: true, hasBaseline: false, message: '尚未设置基线，选择一次运行设为基线后可对比' })
      return true
    }
    const baseRun = await runs.get(baselineRunId)
    if (!baseRun || !baseRun.perf) throw new HttpError(404, `基线运行记录不存在或已删除：${baselineRunId}`)
    const { comparePerfMetrics, resolveEffectiveSla } = await import('../../shared/perf-sla.js')
    const eff = resolveEffectiveSla(scenario?.sla)
    const envMismatch = (baseRun.environmentId ?? null) !== (run.environmentId ?? null)
    const diff = comparePerfMetrics(run.perf, baseRun.perf, eff.degradeThresholdPct, envMismatch)
    send(res, 200, {
      ok: true,
      hasBaseline: true,
      current: { id: run.id, startedAt: run.startedAt, environmentId: run.environmentId, perf: run.perf },
      baseline: { id: baseRun.id, startedAt: baseRun.startedAt, environmentId: baseRun.environmentId, perf: baseRun.perf },
      diff,
      sla: eff,
    })
    return true
  }

  return false
}
