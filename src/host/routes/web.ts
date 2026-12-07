/** Host 路由模块：web */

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
import { DEFAULT_PROJECT_ID, DEFECT_TRANSITIONS, HttpError, errorText, nowIso, paginateItems, readJson, send } from "../core/http.js"
import { collect, nextEntityId } from "../core/storage.js"
import type { RouteContext } from "../core/route-context.js"
import { humanizeHostError } from "../errors.js"
import { artifactsRoot, probeWritableDir, runWebScript, writeRunLog, type WebOutcome, type WebSpawnFn } from "../web.js"
import { redactText } from "../redact.js"
import { emitRunEvent } from "../core/run-events.js"
import { RUN_WORKER_ID, putRunIfNotTerminal, startRunHeartbeat } from "../core/run-lifecycle.js"

export async function handleWebRoutes(rc: RouteContext): Promise<boolean> {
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

  /* ---------------- Web 公共流程（v1.5）：可复用步骤片段 ---------------- */

  const webFlows = async (): Promise<WebFlow[]> => {
    const rows: WebFlow[] = []
    for await (const [, flow] of tableOf<WebFlow>('webflows').entries()) rows.push(flow)
    return rows.sort((a, b) => a.id.localeCompare(b.id))
  }

  if (method === 'GET' && path === '/qa/api/weflows') {
    send(res, 200, { ok: true, items: await webFlows() })
    return true
  }

  if (method === 'POST' && path === '/qa/api/weflows') {
    const input = webFlowCreate.safeParse(await readJson(req))
    if (!input.success) throw new HttpError(422, input.error.issues[0]?.message ?? '参数不合法')
    const id = await nextEntityId(store, DEFAULT_PROJECT_ID, 'flow')
    const at = nowIso()
    const flow: WebFlow = {
      id,
      name: input.data.name,
      description: input.data.description ?? '',
      content: input.data.content,
      meta: { createdAt: at, updatedAt: at, createdBy: 'human' },
    }
    await tableOf<WebFlow>('webflows').put(id, flow)
    send(res, 201, { ok: true, item: flow })
    return true
  }

  {
    const flowMatch = /^\/qa\/api\/weflows\/([^/]+)$/.exec(path)
    if (flowMatch) {
      const flowId = decodeURIComponent(flowMatch[1])
      const table = tableOf<WebFlow>('webflows')
      const existing = (await table.get(flowId)) ?? null
      if (!existing) throw new HttpError(404, `公共流程不存在：${flowId}`)
      if (method === 'GET') {
        send(res, 200, { ok: true, item: existing })
        return true
      }
      if (method === 'PATCH') {
        const input = webFlowPatch.safeParse(await readJson(req))
        if (!input.success) throw new HttpError(422, input.error.issues[0]?.message ?? '参数不合法')
        const updated: WebFlow = {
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
      throw new HttpError(404, '未知的公共流程路由')
    }
  }


  /* ---------- M3：Web 自动化脚本与执行 ---------- */

  if (method === 'GET' && path === '/qa/api/webscripts') {
    const all = (await collect(webscripts)).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    send(res, 200, { ok: true, ...paginateItems(all, url.searchParams, 50, 200) })
    return true
  }

  if (method === 'POST' && path === '/qa/api/webscripts') {
    const input = webScriptCreate.safeParse(await readJson(req))
    if (!input.success) throw new HttpError(422, input.error.issues[0]?.message ?? '参数不合法')
    const sourceCaseId = input.data.sourceCaseId ?? null
    const casesTable = tableOf<import('../../shared/entities.js').TestCase>('cases')
    let existingCase: import('../../shared/entities.js').TestCase | undefined
    if (sourceCaseId) {
      existingCase = await casesTable.get(sourceCaseId)
      if (!existingCase) throw new HttpError(404, `来源用例不存在：${sourceCaseId}`)
      if (existingCase.webScriptId && !input.data.rebind) {
        throw new HttpError(409, `用例 ${sourceCaseId} 已关联脚本 ${existingCase.webScriptId}，如需改绑请传 rebind=true`)
      }
    }
    const id = await nextEntityId(domain, DEFAULT_PROJECT_ID, 'web')
    const at = nowIso()
    const item: WebScript = {
      id,
      projectId: activeProjectId,
      name: input.data.name,
      description: input.data.description ?? '',
      source: input.data.source,
      headless: input.data.headless ?? true,
      lastRunId: null,
      sourceCaseId,
      batchId: input.data.batchId ?? null,
      createdAt: at,
      updatedAt: at,
      createdBy: 'human',
    }
    await webscripts.put(id, item)
    if (existingCase && sourceCaseId) {
      await casesTable.put(sourceCaseId, { ...existingCase, webScriptId: id, updatedAt: at })
    }
    await recordGenerated('webscript', [id])
    send(res, 201, { ok: true, item })
    return true
  }

  const webMatch = /^\/qa\/api\/webscripts\/([^/]+)(\/execute)?$/.exec(path)

  if (method === 'GET' && webMatch && !webMatch[2]) {
    const id = decodeURIComponent(webMatch[1])
    const item = await webscripts.get(id)
    if (!item) throw new HttpError(404, `Web 脚本不存在：${id}`)
    send(res, 200, { ok: true, item })
    return true
  }

  if (method === 'PATCH' && webMatch && !webMatch[2]) {
    const id = decodeURIComponent(webMatch[1])
    const existing = await webscripts.get(id)
    if (!existing) throw new HttpError(404, `Web 脚本不存在：${id}`)
    const input = webScriptPatch.safeParse(await readJson(req))
    if (!input.success) throw new HttpError(422, input.error.issues[0]?.message ?? '参数不合法')
    const item: WebScript = { ...existing, ...input.data, updatedAt: nowIso() }
    await webscripts.put(id, item)
    await recordGenerated('webscript', [id], { op: 'update' })
    send(res, 200, { ok: true, item })
    return true
  }

  if (method === 'POST' && webMatch && webMatch[2]) {
    const id = decodeURIComponent(webMatch[1])
    const script = await webscripts.get(id)
    if (!script) throw new HttpError(404, `Web 脚本不存在：${id}`)
    const body = (await readJson(req)) as Record<string, unknown>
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
    let targetHost: string
    try {
      targetHost = new URL(baseUrl).hostname
    } catch {
      throw new HttpError(422, `baseUrl 不合法：${baseUrl}`)
    }
    if (!['127.0.0.1', 'localhost', '::1', '[::1]'].includes(targetHost)) {
      throw new HttpError(422, `当前仅允许执行本机回环地址（收到 ${targetHost}）`)
    }
    if (!ctx.subprocess) throw new HttpError(503, '当前宿主未提供 subprocess 服务，无法执行 Web 脚本')

    const variables: Record<string, string> = {}
    for (const entry of envVariables) variables[entry.key] = entry.value
    if (body.variables && typeof body.variables === 'object') {
      for (const [key, value] of Object.entries(body.variables as Record<string, unknown>)) {
        if (typeof value === 'string') variables[key] = value
      }
    }

    if (url.searchParams.get('async') === '1') {
      if (activeRuns.size >= MAX_ACTIVE_RUNS) {
        throw new HttpError(429, `当前并发执行已达上限（${MAX_ACTIVE_RUNS}），请稍后重试`)
      }
      const runId = await nextEntityId(domain, DEFAULT_PROJECT_ID, 'run')
      // #122 返修：开跑前确认产物根目录可写，并固化到运行记录。
      const webArtifactRoot = await resolveArtifactPaths(activeProjectId)
        .then((paths) => paths.root)
        .catch(() => artifactsRoot())
      try {
        await probeWritableDir(webArtifactRoot)
      } catch (error) {
        throw new HttpError(422, error instanceof Error ? error.message : String(error))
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
        request: { method: 'GET', url: `web://${script.id}`, headers: {}, body: null },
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
      send(res, 202, { ok: true, run: stub, async: true })
      void (async () => {
        const startedAt = nowIso()
        const stopHeartbeat = startRunHeartbeat(runs, runId, activeRuns)
        try {
          const runningRun: Run = { ...stub, status: 'running', heartbeatAt: startedAt, workerId: RUN_WORKER_ID, startedAt, updatedAt: startedAt }
          await putRunIfNotTerminal(runs, runningRun)
          emitRunEvent(runId, { type: 'snapshot', run: runningRun, at: startedAt })
          const outcome = await runWebScript({
            script: script.source,
            baseUrl,
            variables,
            headless: script.headless,
            timeoutMs: typeof body.timeoutMs === 'number' ? body.timeoutMs : 60_000,
            runId,
            spawn: ctx.subprocess!.spawn.bind(ctx.subprocess) as unknown as WebSpawnFn,
            resolveExecutable: (command) => ctx.subprocess!.resolveExecutable(command),
            artifactsRoot: webArtifactRoot,
            signal: controller.signal,
          })
          const finishedAt = nowIso()
          const status = controller.signal.aborted ? 'canceled' : outcome.status
          const finalRun: Run = {
            ...stub,
            steps: outcome.steps.map((step, index) => ({
              index,
              nodeId: `N${index + 1}`,
              name: step.name,
              kind: 'web' as const,
              status: step.status,
              statusCode: null,
              ms: step.ms,
              assertions: [],
              extracted: {},
              error: redactText(step.error, webSecrets),
            })),
            artifacts: outcome.artifacts,
            status,
            error: controller.signal.aborted ? '执行已取消' : redactText(outcome.error, webSecrets),
            startedAt,
            finishedAt,
            updatedAt: finishedAt,
          }
          const persisted = await putRunIfNotTerminal(runs, finalRun)
          await webscripts.put(script.id, { ...script, lastRunId: runId, updatedAt: finishedAt })
          await writeAudit('web.execute', script.id, `沙箱模式=vm-isolated 状态=${persisted.status} 运行=${runId}`).catch(() => undefined)
          await writeRunLog(webArtifactRoot, runId, persisted).catch(() => undefined)
          emitRunEvent(runId, { type: 'done', run: persisted, at: finishedAt })
        } catch (error) {
          const finishedAt = nowIso()
          const errMsg = controller.signal.aborted ? '执行已取消' : redactText(humanizeHostError(error, { fallback: 'Web 脚本执行异常' }), webSecrets)
          const failedRun: Run = {
            ...stub,
            status: controller.signal.aborted ? 'canceled' : 'error',
            error: errMsg,
            heartbeatAt: finishedAt,
            workerId: RUN_WORKER_ID,
            startedAt,
            finishedAt,
            updatedAt: finishedAt,
          }
          const persisted = await putRunIfNotTerminal(runs, failedRun)
          await writeRunLog(webArtifactRoot, runId, persisted).catch(() => undefined)
          emitRunEvent(runId, { type: 'done', run: persisted, at: finishedAt })
        } finally {
          stopHeartbeat()
          activeRuns.delete(runId)
        }
      })()
      return true
    }

    const runId = await nextEntityId(domain, DEFAULT_PROJECT_ID, 'run')
    const webArtifactRoot = await resolveArtifactPaths(activeProjectId)
      .then((paths) => paths.root)
      .catch(() => artifactsRoot())
    try {
      await probeWritableDir(webArtifactRoot)
    } catch (error) {
      throw new HttpError(422, error instanceof Error ? error.message : String(error))
    }
    const startedAt = nowIso()
    const outcome: WebOutcome = await runWebScript({
      script: script.source,
      baseUrl,
      variables,
      headless: script.headless,
      timeoutMs: typeof body.timeoutMs === 'number' ? body.timeoutMs : 60_000,
      runId,
      spawn: ctx.subprocess.spawn.bind(ctx.subprocess) as unknown as WebSpawnFn,
      resolveExecutable: (command) => ctx.subprocess!.resolveExecutable(command),
      artifactsRoot: webArtifactRoot,
    })
    const finishedAt = nowIso()
    const run: Run = {
      id: runId,
      projectId: activeProjectId,
      kind: 'web',
      artifactsDir: webArtifactRoot,
      interfaceId: null,
      environmentId,
      sourceCaseId: script.sourceCaseId ?? null,
      request: { method: 'GET', url: `web://${script.id}`, headers: {}, body: null },
      response: null,
      assertions: [],
      extracted: {},
      steps: outcome.steps.map((step, index) => ({
        index,
        nodeId: `N${index + 1}`,
        name: step.name,
        kind: 'web' as const,
        status: step.status,
        statusCode: null,
        ms: step.ms,
        assertions: [],
        extracted: {},
        error: redactText(step.error, webSecrets),
      })),
      artifacts: outcome.artifacts,
      defectId: null,
      analysis: null,
      status: outcome.status,
      error: redactText(outcome.error, webSecrets),
      startedAt,
      finishedAt,
      createdAt: startedAt,
      updatedAt: finishedAt,
      createdBy: 'human',
    }
    await runs.put(runId, run)
    await webscripts.put(script.id, { ...script, lastRunId: runId, updatedAt: finishedAt })
    await writeRunLog(webArtifactRoot, runId, { ...run, projectId: activeProjectId }).catch(() => undefined)
    send(res, 200, { ok: true, run, result: outcome })
    return true
  }

  /* ---------------- 批量生成 Web 自动化批次（#188） ---------------- */

  const batchesTable = tableOf<import('../../shared/entities.js').AutomationBatch>('automationbatches')

  if (method === 'GET' && path === '/qa/api/automation-batches') {
    const allBatches = (await collect(batchesTable)).sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    const allScripts = await collect(webscripts)
    const allCases = await collect(tableOf<import('../../shared/entities.js').TestCase>('cases'))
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
        return {
          caseId: cid,
          title: tc?.title ?? cid,
          webScriptId: isGenerated ? linkedScript!.id : null,
          state,
        }
      })
      const counts = {
        total: entries.length,
        generated: entries.filter((e) => e.state === 'generated').length,
        pending: entries.filter((e) => e.state === 'pending').length,
        unlinked: entries.filter((e) => e.state === 'unlinked').length,
      }
      return { ...batch, entries, counts }
    })
    send(res, 200, { ok: true, items })
    return true
  }

  if (method === 'POST' && path === '/qa/api/automation-batches') {
    const raw = (await readJson(req)) as Record<string, unknown>
    const name = typeof raw?.name === 'string' && raw.name.trim() ? raw.name.trim().slice(0, 120) : ''
    const docId = typeof raw?.docId === 'string' && /^DOC-\d{3,}$/.test(raw.docId) ? raw.docId : null
    const rawIds = Array.isArray(raw?.caseIds) ? raw.caseIds.filter((x): x is string => typeof x === 'string' && /^CASE-\d{3,}$/.test(x)) : []
    const caseIds = Array.from(new Set(rawIds))
    if (!name || caseIds.length === 0) throw new HttpError(422, '缺少批次名称或目标用例列表 caseIds')
    const casesTable = tableOf<import('../../shared/entities.js').TestCase>('cases')
    for (const cid of caseIds) {
      if (!(await casesTable.get(cid))) throw new HttpError(404, `用例不存在：${cid}`)
    }
    const id = await nextEntityId(domain, DEFAULT_PROJECT_ID, 'abatch')
    const at = nowIso()
    const item: import('../../shared/entities.js').AutomationBatch = {
      id,
      projectId: activeProjectId,
      name,
      docId,
      caseIds,
      status: 'active',
      createdAt: at,
      updatedAt: at,
      createdBy: 'human',
    }
    await batchesTable.put(id, item)
    send(res, 201, { ok: true, item })
    return true
  }

  if (method === 'POST' && /^\/qa\/api\/automation-batches\/[^/]+\/finish$/.test(path)) {
    const id = decodeURIComponent(path.slice('/qa/api/automation-batches/'.length, -'/finish'.length))
    const existing = await batchesTable.get(id)
    if (!existing) throw new HttpError(404, `批次不存在：${id}`)
    const updated = { ...existing, status: 'finished' as const, updatedAt: nowIso() }
    await batchesTable.put(id, updated)
    send(res, 200, { ok: true, item: updated })
    return true
  }

  return false
}
