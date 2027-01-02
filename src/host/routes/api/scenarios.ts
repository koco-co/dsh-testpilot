/** Host 路由子模块：接口节点流 CRUD、自动生成与执行 */
import {
  generateCasesRequest,
  generateAndRunRequest,
  scenarioCreate,
  scenarioExecuteRequest,
  scenarioMatchRequest,
  scenarioPatch,
  type DependencyMappingRecord,
  type Run,
  type Scenario,
  type ScenarioStep,
  type BatchRun,
} from '../../../shared/entities.js'
import { buildScenarioInventory, matchScenarioText } from '../../../shared/scenario-discovery.js'
import { toErrorMessage } from '../../../shared/utils.js'
import {
  DEFAULT_PROJECT_ID,
  HttpError,
  assertVersionMatch,
  createdByOf,
  formatZodIssue,
  getWorkspaceSecurityConfig,
  nextVersion,
  nowIso,
  paginateItems,
  readJson,
  send,
} from '../../core/http.js'
import { markDeletedAssetReferences } from '../../core/references.js'
import { createRouter, defineRoute } from '../../core/router.js'
import { collect, nextEntityId, normalizeScenarioSteps } from '../../core/storage.js'
import type { RouteContext } from '../../core/route-context.js'
import { describeHostError } from '../../errors.js'
import { redactExtracted, redactRunSteps, redactText } from '../../redact.js'
import { executeScenario } from '../../scenario.js'
import { artifactsRoot, writeRunLog } from '../../web.js'
import { emitRunEvent } from '../../core/run-events.js'
import { recomputeCasesForRun } from '../../core/traceability.js'
import { RUN_WORKER_ID, putRunIfNotTerminal, startRunHeartbeat } from '../../core/run-lifecycle.js'
import { trackActiveSuiteBatch } from '../runs/suites-plans.js'

function assertScenarioStepKinds(steps: readonly ScenarioStep[]): void {
  if (steps.some((step) => step.kind === 'fixture_ref')) {
    throw new HttpError(422, '节点流步骤不支持夹具引用（fixture_ref），请仅在测试夹具中引用其他夹具')
  }
}

const dispatchApiScenarioRoutes = createRouter([
  /* ---------- M3：用例编排（节点流） ---------- */

  defineRoute({
    method: 'GET',
    pattern: '/tp/api/scenarios',
    guard: 'read',
    handler: async ({ rc }) => {
      const { res, url } = rc
      const { scenarios } = rc.tables
      const all = (await collect(scenarios)).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      send(res, 200, { ok: true, ...paginateItems(all, url.searchParams, 50, 200) })
    },
  }),

  defineRoute({
    method: 'POST',
    pattern: '/tp/api/scenarios',
    guard: 'write',
    schema: scenarioCreate,
    handler: async ({ rc, body }) => {
      const { req, res, activeProjectId, domain } = rc
      const { interfaces, scenarios, fixtures } = rc.tables
      const { recordGenerated } = rc.services
      const steps = await normalizeScenarioSteps(body.steps ?? [], (id) =>
        Promise.resolve(interfaces.get(id)).then((v) => v ?? null),
      )
      assertScenarioStepKinds(steps)
      const fixtureId = body.fixtureId ?? null
      if (fixtureId) {
        const fixture = (await fixtures.get(fixtureId)) ?? null
        if (!fixture) throw new HttpError(422, `测试夹具不存在：${fixtureId}`)
        if ((fixture.status ?? 'confirmed') !== 'confirmed') {
          throw new HttpError(422, `测试夹具尚未确认，不能绑定到节点流：${fixtureId}`)
        }
      }
      const at = nowIso()
      const id = await nextEntityId(domain, DEFAULT_PROJECT_ID, 'scenario')
      const item: Scenario = {
        id,
        projectId: activeProjectId,
        name: body.name,
        description: body.description ?? '',
        fixtureId,
        ...(body.module ? { module: body.module } : {}),
        ...(typeof body.timeoutMs === 'number' ? { timeoutMs: body.timeoutMs } : {}),
        ...(body.executionDisposition !== undefined ? { executionDisposition: body.executionDisposition } : {}),
        ...(body.dispositionReason !== undefined ? { dispositionReason: body.dispositionReason } : {}),
        steps,
        status: 'draft',
        createdAt: at,
        updatedAt: at,
        createdBy: createdByOf(req),
      }
      await scenarios.put(id, item)
      await recordGenerated('scenario', [id])
      send(res, 200, { ok: true, item })
    },
  }),

  defineRoute({
    method: 'GET',
    pattern: '/tp/api/scenarios/inventory',
    guard: 'read',
    handler: async ({ rc }) => {
      const { res, tables, tableOf } = rc
      const inventory = buildScenarioInventory({
        interfaces: await collect(tables.interfaces),
        dependencies: await collect(tableOf<DependencyMappingRecord>('dependencymaps')),
        scenarios: await collect(tables.scenarios),
        fixtures: await collect(tables.fixtures),
        cases: await collect(tables.cases),
      })
      send(res, 200, { ok: true, ...inventory })
    },
  }),

  defineRoute({
    method: 'POST',
    pattern: '/tp/api/scenarios/match',
    guard: 'write',
    schema: scenarioMatchRequest,
    handler: async ({ rc, body }) => {
      const { res, tables, tableOf } = rc
      const result = matchScenarioText(body.text, {
        interfaces: await collect(tables.interfaces),
        dependencies: await collect(tableOf<DependencyMappingRecord>('dependencymaps')),
        scenarios: await collect(tables.scenarios),
        fixtures: await collect(tables.fixtures),
        cases: await collect(tables.cases),
      })
      send(res, 200, { ok: true, ...result })
    },
  }),

  defineRoute({
    method: 'POST',
    pattern: '/tp/api/scenarios/run-all',
    guard: 'write',
    handler: async ({ rc }) => {
      const { req, res, activeProjectId, domain, tableOf } = rc
      const { environments, scenarios, runs } = rc.tables
      const { resolveEnvironment, executeScenarioAndRecord } = rc.services
      const rawBody = (await readJson(req)) as {
        environmentId?: unknown
        scenarioIds?: unknown
        module?: unknown
        timeoutMs?: unknown
      }
      const environmentId = typeof rawBody.environmentId === 'string' ? rawBody.environmentId.trim() : ''
      if (!environmentId) throw new HttpError(422, '请选择批量执行环境')
      const rawEnv = await environments.get(environmentId)
      if (!rawEnv) throw new HttpError(404, `环境不存在：${environmentId}`)
      const env = await resolveEnvironment(rawEnv)
      const all = await collect(scenarios)
      const byId = new Map(all.map((item) => [item.id, item]))
      let candidates: Scenario[]
      if (Array.isArray(rawBody.scenarioIds)) {
        candidates = rawBody.scenarioIds
          .filter((id): id is string => typeof id === 'string')
          .map((id) => byId.get(id))
          .filter((item): item is Scenario => Boolean(item && item.status === 'confirmed'))
      } else {
        const moduleFilter = typeof rawBody.module === 'string' ? rawBody.module.trim() : ''
        candidates = all
          .filter(
            (item) =>
              item.status === 'confirmed' &&
              item.executionDisposition !== 'not_sent' &&
              (!moduleFilter || (item.module ?? '').trim() === moduleFilter),
          )
          .sort((a, b) => a.id.localeCompare(b.id))
      }
      if (candidates.length === 0) {
        throw new HttpError(422, '没有可运行的已确认业务流程；请先完成编排并在列表确认流程。')
      }

      const batchId = `BRUN-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
      const createdAt = nowIso()
      const batchTbl = tableOf<BatchRun>('batchruns')
      const batch: BatchRun = {
        id: batchId,
        projectId: activeProjectId,
        kind: 'suite',
        scope: 'scenario',
        status: 'queued',
        childRunIds: [],
        counts: { total: candidates.length, passed: 0, failed: 0, canceled: 0, interrupted: 0 },
        currentTitle: (candidates[0]?.name ?? candidates[0]?.id ?? '').slice(0, 200) || null,
        targets: candidates.map((item) => ({
          id: item.id,
          title: (item.name || item.id).slice(0, 200),
          kind: 'scenario',
        })),
        currentTargetId: candidates[0]?.id ?? null,
        background: true,
        createdAt,
        updatedAt: createdAt,
        finishedAt: null,
      }
      await batchTbl.put(batchId, batch)
      send(res, 202, { ok: true, async: true, batchRun: batch })

      const releaseBatch = trackActiveSuiteBatch(batchId)
      const envSecrets = env.variables.filter((item) => item.secret).map((item) => item.value)
      const childRunIds: string[] = []
      let passed = 0
      let failed = 0
      let canceled = 0
      let interrupted = 0
      const snapshot = async (
        status: BatchRun['status'],
        currentTitle: string | null,
        finishedAt: string | null = null,
        error?: string,
        currentTargetId: string | null = null,
      ): Promise<void> => {
        const updatedAt = nowIso()
        await batchTbl.put(batchId, {
          ...batch,
          status,
          currentTitle,
          currentTargetId,
          childRunIds: [...childRunIds],
          counts: { total: candidates.length, passed, failed, canceled, interrupted },
          updatedAt,
          finishedAt,
          ...(error ? { error } : {}),
        })
      }
      void (async () => {
        try {
          for (let index = 0; index < candidates.length; index += 1) {
            const scenario = candidates[index]!
            await snapshot('running', (scenario.name || scenario.id).slice(0, 200), null, undefined, scenario.id)
            try {
              const executed = await executeScenarioAndRecord(
                scenario,
                env,
                { timeoutMs: typeof rawBody.timeoutMs === 'number' ? rawBody.timeoutMs : undefined },
                activeProjectId,
              )
              const patchedRun: Run = { ...executed.run, parentBatchId: batchId }
              await runs.put(patchedRun.id, patchedRun)
              childRunIds.push(patchedRun.id)
              if (patchedRun.status === 'passed') passed += 1
              else if (patchedRun.status === 'canceled') canceled += 1
              else if (patchedRun.status === 'interrupted') interrupted += 1
              else failed += 1
              await recomputeCasesForRun(rc.tableOf, patchedRun).catch((err) => {
                console.warn('[dsh-testpilot] 业务流程批量重算用例覆盖失败：', toErrorMessage(err))
              })
            } catch (err) {
              failed += 1
              const errAt = nowIso()
              const errRunId = await nextEntityId(domain, DEFAULT_PROJECT_ID, 'run').catch(
                () => `RUN-ERR-${Date.now()}-${index}`,
              )
              const described = describeHostError(err, { fallback: '业务流程批量执行异常' })
              const errRun: Run = {
                id: errRunId,
                projectId: activeProjectId,
                kind: 'scenario',
                artifactsDir: artifactsRoot(),
                interfaceId: null,
                environmentId: env.id,
                parentBatchId: batchId,
                request: { method: 'GET', url: `scenario://${scenario.id}`, headers: {}, body: null },
                response: null,
                assertions: [],
                extracted: {},
                steps: [],
                artifacts: [],
                defectId: null,
                analysis: null,
                status: 'error',
                error: redactText(described.message, envSecrets),
                errorDetail: redactText(described.detail, envSecrets),
                startedAt: errAt,
                finishedAt: errAt,
                createdAt: errAt,
                updatedAt: errAt,
                createdBy: 'human',
              }
              await runs.put(errRunId, errRun).catch(() => undefined)
              childRunIds.push(errRunId)
              await recomputeCasesForRun(rc.tableOf, errRun).catch(() => undefined)
            }
          }
          const status: BatchRun['status'] =
            failed > 0
              ? 'failed'
              : candidates.length > 0 && canceled === candidates.length
                ? 'canceled'
                : canceled > 0 || interrupted > 0
                  ? 'partial'
                  : 'passed'
          await snapshot(status, null, nowIso(), undefined, null)
        } catch (err) {
          await snapshot('failed', null, nowIso(), toErrorMessage(err).slice(0, 4000), null).catch(() => undefined)
        } finally {
          releaseBatch()
        }
      })()
    },
  }),

  defineRoute({
    method: 'POST',
    pattern: '/tp/api/scenarios/:id/copy',
    guard: 'write',
    handler: async ({ rc, params }) => {
      const { req, res, activeProjectId, domain } = rc
      const { scenarios } = rc.tables
      const { recordGenerated } = rc.services
      const existing = await scenarios.get(params.id)
      if (!existing) throw new HttpError(404, `节点流不存在：${params.id}`)
      const at = nowIso()
      const id = await nextEntityId(domain, DEFAULT_PROJECT_ID, 'scenario')
      const name = `${existing.name.slice(0, 116)}（副本）`
      const item: Scenario = {
        id,
        projectId: activeProjectId,
        name,
        description: existing.description ?? '',
        fixtureId: existing.fixtureId ?? null,
        ...(existing.module ? { module: existing.module } : {}),
        ...(typeof existing.timeoutMs === 'number' ? { timeoutMs: existing.timeoutMs } : {}),
        steps: existing.steps.map((step) => ({ ...step })),
        status: 'draft',
        createdAt: at,
        updatedAt: at,
        createdBy: createdByOf(req),
      }
      await scenarios.put(id, item)
      await recordGenerated('scenario', [id])
      send(res, 200, { ok: true, item })
    },
  }),

  defineRoute({
    method: 'POST',
    pattern: '/tp/api/scenarios/:id/generate-cases',
    guard: 'write',
    schema: generateCasesRequest,
    handler: async ({ rc, params, body }) => {
      const { res, activeProjectId } = rc
      const { scenarios } = rc.tables
      const { generateCasesForScenario } = rc.services
      const id = params.id
      const scenario = await scenarios.get(id)
      if (!scenario) throw new HttpError(404, `节点流不存在：${id}`)
      const result = await generateCasesForScenario(scenario, body, activeProjectId)
      send(res, 201, { ok: true, ...result })
    },
  }),

  defineRoute({
    method: 'POST',
    pattern: '/tp/api/scenarios/:id/generate-and-run',
    guard: 'write',
    schema: generateAndRunRequest,
    handler: async ({ rc, params, body }) => {
      const { res, activeProjectId } = rc
      const { environments, scenarios } = rc.tables
      const { resolveEnvironment, generateCasesForScenario, executeScenarioAndRecord } = rc.services
      const scenarioId = params.id
      const scenario = await scenarios.get(scenarioId)
      if (!scenario) throw new HttpError(404, `节点流不存在：${scenarioId}`)
      const rawEnv = await environments.get(body.environmentId)
      if (!rawEnv) throw new HttpError(404, `环境不存在：${body.environmentId}`)
      const env = await resolveEnvironment(rawEnv)
      const generated = await generateCasesForScenario(
        scenario,
        {
          count: body.count,
          focus: body.focus,
          caseSpecId: body.caseSpecId,
        },
        activeProjectId,
      )
      const { run, result } = await executeScenarioAndRecord(
        scenario,
        env,
        {
          variables: body.variables,
          timeoutMs: body.timeoutMs,
        },
        activeProjectId,
      )
      send(res, 201, { ok: true, ...generated, run, result })
    },
  }),

  defineRoute({
    method: 'POST',
    pattern: '/tp/api/scenarios/:id/execute',
    guard: 'write',
    handler: async ({ rc, params }) => {
      const { req, res, url, activeProjectId, domain, activeRuns, maxActiveRuns: MAX_ACTIVE_RUNS } = rc
      const { interfaces, environments, scenarios, runs } = rc.tables
      const {
        resolveEnvironment,
        scenarioWithFixture,
        createDbAssertRunner,
        executeScenarioAndRecord,
        resolveArtifactPaths,
      } = rc.services
      const id = params.id
      const scenario = await scenarios.get(id)
      if (!scenario) throw new HttpError(404, `节点流不存在：${id}`)
      const rawBody = (await readJson(req)) as Record<string, unknown>
      const input = scenarioExecuteRequest.safeParse(rawBody)
      if (!input.success) throw new HttpError(422, formatZodIssue(input.error.issues))
      const isTrial = scenario.status === 'draft' || rawBody?.trialRun === true
      if (scenario.executionDisposition === 'not_sent') {
        throw new HttpError(
          409,
          `该场景已被标记为「未发请求」${scenario.dispositionReason ? `（${scenario.dispositionReason}）` : ''}，已阻止发送真实请求`,
          'NOT_SENT_BY_POLICY',
        )
      }
      const rawEnv = await environments.get(input.data.environmentId)
      if (!rawEnv) throw new HttpError(404, `环境不存在：${input.data.environmentId}`)
      const env = await resolveEnvironment(rawEnv)
      const envSecrets = env.variables.filter((item) => item.secret).map((item) => item.value)

      if (input.data.dataRows && input.data.dataRows.length > 0 && url.searchParams.get('async') === '1') {
        const dataRows = input.data.dataRows
        const batchId = `BRUN-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
        const startAt = nowIso()
        const batchRunsTbl = rc.tableOf<BatchRun>('batchruns')
        const batch: BatchRun = {
          id: batchId,
          projectId: activeProjectId,
          kind: 'suite',
          scope: 'scenario',
          status: 'running',
          childRunIds: [],
          counts: { total: dataRows.length, passed: 0, failed: 0, canceled: 0, interrupted: 0 },
          createdAt: startAt,
          updatedAt: startAt,
          finishedAt: null,
        }
        await batchRunsTbl.put(batchId, batch)
        send(res, 202, { ok: true, async: true, batchRun: batch })
        void (async () => {
          const childRunIds: string[] = []
          let passed = 0
          let failed = 0
          for (let index = 0; index < dataRows.length; index += 1) {
            const row = dataRows[index]
            try {
              const executed = await executeScenarioAndRecord(
                scenario,
                env,
                {
                  variables: { ...(input.data.variables ?? {}), ...row.variables },
                  timeoutMs: input.data.timeoutMs,
                  dataRow: { name: row.name ?? `第 ${index + 1} 行`, index: index + 1 },
                },
                activeProjectId,
              )
              const patchedRun: Run = {
                ...executed.run,
                parentBatchId: batchId,
                ...(isTrial ? { isTrialRun: true } : {}),
              }
              await runs.put(executed.run.id, patchedRun)
              if (!isTrial) await recomputeCasesForRun(rc.tableOf, patchedRun)
              childRunIds.push(executed.run.id)
              if (patchedRun.status === 'passed') passed += 1
              else failed += 1
            } catch (err) {
              failed += 1
              const errAt = nowIso()
              const errRunId = await nextEntityId(domain, DEFAULT_PROJECT_ID, 'run').catch(
                () => `RUN-ERR-${Date.now()}-${index}`,
              )
              const errRun: Run = {
                id: errRunId,
                projectId: activeProjectId,
                kind: 'scenario',
                artifactsDir: artifactsRoot(),
                interfaceId: null,
                environmentId: env.id,
                parentBatchId: batchId,
                dataRow: { name: row.name ?? `第 ${index + 1} 行`, index: index + 1 },
                request: { method: 'GET', url: `scenario://${scenario.id}`, headers: {}, body: null },
                ...(isTrial ? { isTrialRun: true } : {}),
                response: null,
                assertions: [],
                extracted: {},
                steps: [],
                artifacts: [],
                defectId: null,
                analysis: null,
                status: 'error',
                ...(() => {
                  const described = describeHostError(err, { fallback: '数据驱动单行执行异常' })
                  return {
                    error: redactText(described.message, envSecrets),
                    errorDetail: redactText(described.detail, envSecrets),
                  }
                })(),
                startedAt: errAt,
                finishedAt: errAt,
                createdAt: errAt,
                updatedAt: errAt,
                createdBy: 'human',
              }
              await runs.put(errRunId, errRun).catch(() => undefined)
              childRunIds.push(errRunId)
              if (!isTrial) {
                await recomputeCasesForRun(rc.tableOf, errRun).catch((err) => {
                  const msg = toErrorMessage(err)
                  console.warn(
                    `[dsh-testpilot] recomputeCasesForRun 失败（${errRunId}）:`,
                    redactText(msg, envSecrets) ?? msg,
                  )
                })
              }
            }
          }
          const finishedAt = nowIso()
          await batchRunsTbl.put(batchId, {
            ...batch,
            childRunIds,
            counts: { total: dataRows.length, passed, failed, canceled: 0, interrupted: 0 },
            status: failed > 0 ? 'failed' : 'passed',
            updatedAt: finishedAt,
            finishedAt,
          })
        })()
        return
      }

      if (url.searchParams.get('async') === '1') {
        if (activeRuns.size >= MAX_ACTIVE_RUNS) {
          throw new HttpError(429, `当前并发执行已达上限（${MAX_ACTIVE_RUNS}），请稍后重试`)
        }
        const runId = await nextEntityId(domain, DEFAULT_PROJECT_ID, 'run')
        const scenarioArtifactRoot = await resolveArtifactPaths(activeProjectId)
          .then((paths) => paths.root)
          .catch(() => artifactsRoot())
        const createdAt = nowIso()
        const controller = new AbortController()
        const stub: Run = {
          id: runId,
          projectId: activeProjectId,
          kind: 'scenario',
          artifactsDir: scenarioArtifactRoot,
          interfaceId: null,
          environmentId: env.id,
          request: { method: 'GET', url: `scenario://${scenario.id}`, headers: {}, body: null },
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
            const { scenario: effective, teardownSteps } = await scenarioWithFixture(scenario, activeProjectId, env)
            const prefixCount = effective.steps.length - scenario.steps.length
            const adjustedStopAfter =
              typeof input.data.stopAfterStep === 'number' ? input.data.stopAfterStep + prefixCount : undefined
            const wsSec = await getWorkspaceSecurityConfig(domain, activeProjectId)
            const outcome = await executeScenario(
              {
                scenario: effective,
                environment: env,
                lookupInterface: (key) => Promise.resolve(interfaces.get(key)).then((v) => v ?? null),
                variables: input.data.variables,
                timeoutMs: input.data.timeoutMs,
                teardownSteps,
                stopAfterStep: adjustedStopAfter,
                runDbAssert: createDbAssertRunner(activeProjectId),
                allowlist: wsSec.allowlist,
                onStep: (step, totalSteps) => {
                  const safeStep = redactRunSteps([step], envSecrets)[0] ?? step
                  emitRunEvent(runId, { type: 'step', runId, step: safeStep, totalSteps, at: nowIso() })
                },
              },
              controller.signal,
            )
            const finishedAt = nowIso()
            const finalRun: Run = {
              ...stub,
              status: outcome.status,
              error: redactText(outcome.error, envSecrets),
              errorDetail: redactText(outcome.errorDetail, envSecrets),
              extracted: redactExtracted(outcome.extracted, envSecrets),
              steps: redactRunSteps(outcome.steps, envSecrets),
              heartbeatAt: finishedAt,
              workerId: RUN_WORKER_ID,
              startedAt,
              finishedAt,
              updatedAt: finishedAt,
            }
            const persisted = await putRunIfNotTerminal(runs, finalRun)
            if (!isTrial) {
              await recomputeCasesForRun(rc.tableOf, persisted).catch((err) => {
                const msg = toErrorMessage(err)
                console.warn(
                  `[dsh-testpilot] recomputeCasesForRun 失败（${runId}）:`,
                  redactText(msg, envSecrets) ?? msg,
                )
              })
            }
            await writeRunLog(scenarioArtifactRoot, runId, persisted).catch((err) => {
              const msg = toErrorMessage(err)
              console.warn(`[dsh-testpilot] writeRunLog 失败（${runId}）:`, redactText(msg, envSecrets) ?? msg)
            })
            emitRunEvent(runId, { type: 'done', run: persisted, at: finishedAt })
          } catch (error) {
            const finishedAt = nowIso()
            const described = controller.signal.aborted
              ? { message: '执行已取消', detail: null }
              : describeHostError(error, { fallback: '节点流执行异常' })
            const failedRun: Run = {
              ...stub,
              status: controller.signal.aborted ? 'canceled' : 'error',
              error: redactText(described.message, envSecrets),
              errorDetail: redactText(described.detail, envSecrets),
              heartbeatAt: finishedAt,
              workerId: RUN_WORKER_ID,
              startedAt,
              finishedAt,
              updatedAt: finishedAt,
            }
            const persisted = await putRunIfNotTerminal(runs, failedRun)
            if (!isTrial) {
              await recomputeCasesForRun(rc.tableOf, persisted).catch((err) => {
                const msg = toErrorMessage(err)
                console.warn(
                  `[dsh-testpilot] recomputeCasesForRun 失败（${runId}）:`,
                  redactText(msg, envSecrets) ?? msg,
                )
              })
            }
            await writeRunLog(scenarioArtifactRoot, runId, persisted).catch((err) => {
              const msg = toErrorMessage(err)
              console.warn(`[dsh-testpilot] writeRunLog 失败（${runId}）:`, redactText(msg, envSecrets) ?? msg)
            })
            emitRunEvent(runId, { type: 'done', run: persisted, at: finishedAt })
          } finally {
            stopHeartbeat()
            activeRuns.delete(runId)
          }
        })()
        return
      }

      if (input.data.dataRows && input.data.dataRows.length > 0) {
        const rows: Array<Record<string, unknown>> = []
        for (let index = 0; index < input.data.dataRows.length; index += 1) {
          const row = input.data.dataRows[index]
          const executed = await executeScenarioAndRecord(
            scenario,
            env,
            {
              variables: { ...(input.data.variables ?? {}), ...row.variables },
              timeoutMs: input.data.timeoutMs,
              dataRow: { name: row.name ?? `第 ${index + 1} 行`, index: index + 1 },
            },
            activeProjectId,
          )
          let rowRun = executed.run
          if (isTrial && !rowRun.isTrialRun) {
            rowRun = { ...rowRun, isTrialRun: true }
            await runs.put(rowRun.id, rowRun)
          } else if (!isTrial) {
            await recomputeCasesForRun(rc.tableOf, rowRun)
          }
          rows.push({
            index: index + 1,
            name: rowRun.dataRow?.name ?? `第 ${index + 1} 行`,
            runId: rowRun.id,
            status: rowRun.status,
            error: rowRun.error,
          })
        }
        const passed = rows.filter((row) => row.status === 'passed').length
        send(res, 200, {
          ok: true,
          summary: { total: rows.length, passed, failed: rows.length - passed },
          rows,
        })
        return
      }
      const { run, result } = await executeScenarioAndRecord(
        scenario,
        env,
        {
          variables: input.data.variables,
          timeoutMs: input.data.timeoutMs,
          stopAfterStep: input.data.stopAfterStep,
        },
        activeProjectId,
      )
      let finalRun = run
      if (isTrial && !run.isTrialRun) {
        finalRun = { ...run, isTrialRun: true }
        await runs.put(run.id, finalRun)
      } else if (!isTrial) {
        await recomputeCasesForRun(rc.tableOf, finalRun)
      }
      send(res, 200, { ok: true, run: finalRun, result })
    },
  }),

  defineRoute({
    method: 'GET',
    pattern: '/tp/api/scenarios/:id',
    guard: 'read',
    handler: async ({ rc, params }) => {
      const { res } = rc
      const { scenarios } = rc.tables
      const item = await scenarios.get(params.id)
      if (!item) throw new HttpError(404, `节点流不存在：${params.id}`)
      send(res, 200, { ok: true, item })
    },
  }),

  defineRoute({
    method: 'PATCH',
    pattern: '/tp/api/scenarios/:id',
    guard: 'write',
    handler: async ({ rc, params }) => {
      const { req, res } = rc
      const { interfaces, scenarios, fixtures } = rc.tables
      const { recordGenerated } = rc.services
      const id = params.id
      const existing = await scenarios.get(id)
      if (!existing) throw new HttpError(404, `节点流不存在：${id}`)
      const rawBody = (await readJson(req)) as Record<string, unknown>
      assertVersionMatch(existing, rawBody?.expectedVersion ?? rawBody?.version)
      const input = scenarioPatch.safeParse(rawBody)
      if (!input.success) throw new HttpError(422, formatZodIssue(input.error.issues))
      const steps =
        input.data.steps === undefined
          ? existing.steps
          : await normalizeScenarioSteps(input.data.steps, (key) =>
              Promise.resolve(interfaces.get(key)).then((v) => v ?? null),
            )
      assertScenarioStepKinds(steps)
      if (input.data.fixtureId) {
        const fixture = (await fixtures.get(input.data.fixtureId)) ?? null
        if (!fixture) throw new HttpError(422, `测试夹具不存在：${input.data.fixtureId}`)
        if ((fixture.status ?? 'confirmed') !== 'confirmed') {
          throw new HttpError(422, `测试夹具尚未确认，不能绑定到节点流：${input.data.fixtureId}`)
        }
      }
      const item: Scenario = {
        ...existing,
        ...input.data,
        steps,
        updatedAt: nowIso(),
        version: nextVersion(existing),
      }
      await scenarios.put(id, item)
      await recordGenerated('scenario', [id], { op: 'update' })
      send(res, 200, { ok: true, item })
    },
  }),

  defineRoute({
    method: 'DELETE',
    pattern: '/tp/api/scenarios/:id',
    guard: 'human-ui',
    guardLevel: 'L2',
    guardLabel: '删除业务流程/节点流',
    handler: async ({ rc, params }) => {
      const { res, tableOf } = rc
      const { cases, scenarios, suites } = rc.tables
      const id = params.id
      const existing = await scenarios.get(id)
      if (!existing) throw new HttpError(404, `节点流不存在：${id}`)
      const referencingCases = (await collect(cases)).filter((item) => item.scenarioId === id)
      if (referencingCases.length > 0) {
        const preview = referencingCases
          .slice(0, 3)
          .map((item) => item.id)
          .join('、')
        throw new HttpError(
          409,
          `该节点流还有 ${referencingCases.length} 条用例引用（${preview}${referencingCases.length > 3 ? ' 等' : ''}），请先解绑或删除这些用例，再删除节点流。`,
        )
      }
      const referencingSuites = (await collect(suites)).filter((suite) => (suite.scenarioIds ?? []).includes(id))
      if (referencingSuites.length > 0) {
        const preview = referencingSuites
          .slice(0, 3)
          .map((s) => s.id)
          .join('、')
        throw new HttpError(
          409,
          `该节点流还被 ${referencingSuites.length} 个套件引用（${preview}${referencingSuites.length > 3 ? ' 等' : ''}），请先从套件移出，再删除节点流。`,
        )
      }
      await scenarios.delete?.(id)
      await markDeletedAssetReferences(tableOf, 'scenario', id)
      send(res, 200, { ok: true })
    },
  }),
])

export async function handleApiScenarioRoutes(rc: RouteContext): Promise<boolean> {
  return dispatchApiScenarioRoutes(rc)
}
