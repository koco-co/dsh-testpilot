/** Host 路由子模块：测试夹具、测试套件与定时执行计划 */
import {
  fixtureCreate,
  fixturePatch,
  planCreate,
  planPatch,
  suiteCreate,
  suitePatch,
  type AppProfile,
  type AppScript,
  type BatchRun,
  type Fixture,
  type Plan,
  type Run,
  type Suite,
} from '../../../shared/entities.js'
import {
  DEFAULT_PROJECT_ID,
  HttpError,
  appProfileKeyPrefixes,
  assertHumanUiAction,
  assertVersionMatch,
  createdByOf,
  errorText,
  formatZodIssue,
  nextVersion,
  nowIso,
  optionalPaginateItems,
  readJson,
  send,
  unwrapSettingValue,
} from '../../core/http.js'
import { verifyPlanBinding } from '../../core/credentials.js'
import { createRouter, defineRoute } from '../../core/router.js'
import { recomputeCasesForRun } from '../../core/traceability.js'
import { collect, nextEntityId, normalizeScenarioSteps } from '../../core/storage.js'
import type { RouteContext } from '../../core/route-context.js'
import { cronNext } from '../../core/cron.js'
import { assertConfirmedSuiteScripts, createRunAppSuiteScripts } from './shared.js'
import {
  inspectSuiteMembers,
  normalizePlanSuiteIds,
  planSuiteIds,
  suiteSkippedSummary,
} from '../../core/suite-members.js'
import {
  assertFixtureManifestValues,
  assertFixtureNotReferenced,
  collectFixtureReferences,
  fixtureOutputs,
  validateFixtureGraph,
} from '../../services/fixtures.js'

/** 当前宿主进程内仍在执行的后台套件批次（用于区分手工批次与进程退出遗留批次）。 */
const activeSuiteBatches = new Set<string>()

export function isSuiteBatchActive(batchId: string): boolean {
  return activeSuiteBatches.has(batchId)
}

/** 业务流程「运行全部」等宿主后台批次也登记在此，避免被 stale 校正误判为进程退出遗留。 */
export function trackActiveSuiteBatch(batchId: string): () => void {
  activeSuiteBatches.add(batchId)
  return () => {
    activeSuiteBatches.delete(batchId)
  }
}

function presentPlan(plan: Plan): Plan {
  const suiteIds = planSuiteIds(plan)
  return { ...plan, description: plan.description ?? '', suiteIds, suiteId: suiteIds[0] ?? null }
}

async function resolvePlanSuites(rc: RouteContext, suiteIds: string[]): Promise<Suite[]> {
  const { suites } = rc.tables
  const resolved: Suite[] = []
  for (const suiteId of suiteIds) {
    const suite = (await suites.get(suiteId)) ?? null
    if (!suite) throw new HttpError(404, `测试套件不存在：${suiteId}`)
    resolved.push(suite)
  }
  if (resolved.length > 1 && resolved.some((suite) => suite.kind !== resolved[0].kind)) {
    throw new HttpError(422, '同一执行计划只能绑定同类型测试套件')
  }
  return resolved
}

function planSelectionFromBody(
  body: { suiteId?: string | null; suiteIds?: string[] },
  current?: Plan,
): string[] | null {
  if (body.suiteIds !== undefined) return normalizePlanSuiteIds(body.suiteIds)
  if (body.suiteId !== undefined) return body.suiteId ? normalizePlanSuiteIds([body.suiteId]) : []
  return current ? planSuiteIds(current) : null
}

async function assertNonProdAppSchedule(
  rc: RouteContext,
  suiteIds: string[],
  environmentId: string | null,
  appProfileId: string | null | undefined,
): Promise<void> {
  const { activeProjectId, domain } = rc
  const { environments, suites } = rc.tables
  if (suiteIds.length === 0) return
  const selectedSuites = await Promise.all(suiteIds.map(async (suiteId) => (await suites.get(suiteId)) ?? null))
  if (!selectedSuites.some((suite) => suite?.kind === 'app')) return
  if (environmentId) {
    const env = (await environments.get(environmentId)) ?? null
    if ((env as (typeof env & { envTag?: string }) | null)?.envTag === 'prod') {
      throw new HttpError(403, 'L2 安全红线：APP 生产环境（prod）永久禁止定时执行计划', 'APP_PROD_SCHEDULE_FORBIDDEN')
    }
  }
  const profileKeyPrefixes = appProfileKeyPrefixes(activeProjectId)
  const trimmedProfileId = typeof appProfileId === 'string' ? appProfileId.trim() : ''
  if (trimmedProfileId) {
    let profile: AppProfile | null = null
    for (const prefix of profileKeyPrefixes) {
      profile =
        unwrapSettingValue<AppProfile>(await domain.table<unknown>('settings').get(`${prefix}${trimmedProfileId}`)) ??
        null
      if (profile) break
    }
    if (!profile || profile.projectId !== activeProjectId) {
      throw new HttpError(404, `APP 被测应用档案不存在：${trimmedProfileId}`)
    }
    if (profile.envTag === 'prod') {
      throw new HttpError(
        403,
        `L2 安全红线：APP 应用档案「${profile.name}」为生产环境（prod），永久禁止定时执行计划`,
        'APP_PROD_SCHEDULE_FORBIDDEN',
      )
    }
    return
  }
  for await (const [k, row] of domain.table<unknown>('settings').entries()) {
    const v = unwrapSettingValue<AppProfile>(row)
    if (
      profileKeyPrefixes.some((prefix) => k.startsWith(prefix)) &&
      v &&
      v.projectId === activeProjectId &&
      v.envTag === 'prod'
    ) {
      throw new HttpError(
        403,
        `L2 安全红线：工作区存在 APP 生产环境档案「${v.name}」，APP 生产环境永久禁止定时执行计划`,
        'APP_PROD_SCHEDULE_FORBIDDEN',
      )
    }
  }
}

const dispatchSuitesPlansRoutes = createRouter([
  /* ---------------- 测试夹具（v1.2） ---------------- */

  defineRoute({
    method: 'GET',
    pattern: '/tp/api/fixtures',
    guard: 'read',
    handler: async ({ rc }) => {
      const { res } = rc
      const { fixtures } = rc.tables
      const items = (await collect(fixtures))
        .map((fixture) => ({
          ...fixture,
          outputs: fixtureOutputs(fixture),
          status: fixture.status ?? 'confirmed',
        }))
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      send(res, 200, { ok: true, items, total: items.length })
    },
  }),

  defineRoute({
    method: 'POST',
    pattern: '/tp/api/fixtures',
    guard: 'write',
    schema: fixtureCreate,
    handler: async ({ rc, body }) => {
      const { req, res, activeProjectId, domain } = rc
      const { interfaces, fixtures } = rc.tables
      const steps = await normalizeScenarioSteps(body.steps ?? [], (key) =>
        Promise.resolve(interfaces.get(key)).then((v) => v ?? null),
      )
      const afterSteps = await normalizeScenarioSteps(body.afterSteps ?? [], (key) =>
        Promise.resolve(interfaces.get(key)).then((v) => v ?? null),
      )
      const outputs = assertFixtureManifestValues({ outputs: body.outputs ?? [] })
      const status = body.status === 'draft' ? 'draft' : 'confirmed'
      const at = nowIso()
      const id = await nextEntityId(domain, DEFAULT_PROJECT_ID, 'fixture')
      const item: Fixture = {
        id,
        projectId: activeProjectId,
        name: body.name,
        description: body.description ?? '',
        before: body.before ?? '',
        after: body.after ?? '',
        steps,
        afterSteps,
        outputs,
        status,
        createdAt: at,
        updatedAt: at,
        createdBy: createdByOf(req),
      }
      // 草稿也可复用已确认夹具（AI 生成的组合夹具需先落草稿、再由人工确认）；
      // 引用目标、自引用与循环约束对草稿和已确认夹具一致。
      validateFixtureGraph([...(await collect(fixtures)), item], item)
      await fixtures.put(id, item)
      send(res, 201, { ok: true, item })
    },
  }),

  defineRoute({
    method: 'PATCH',
    pattern: '/tp/api/fixtures/:id',
    guard: 'write',
    handler: async ({ rc, params }) => {
      const { req, res } = rc
      const { interfaces, fixtures } = rc.tables
      const id = params.id
      const current = (await fixtures.get(id)) ?? null
      if (!current) throw new HttpError(404, `测试夹具不存在：${id}`)
      const rawBody = (await readJson(req)) as Record<string, unknown>
      assertVersionMatch(current, rawBody?.expectedVersion ?? rawBody?.version)
      const input = fixturePatch.safeParse(rawBody)
      if (!input.success) throw new HttpError(422, formatZodIssue(input.error.issues))
      const steps =
        input.data.steps === undefined
          ? current.steps
          : await normalizeScenarioSteps(input.data.steps, (key) =>
              Promise.resolve(interfaces.get(key)).then((v) => v ?? null),
            )
      const afterSteps =
        input.data.afterSteps === undefined
          ? (current.afterSteps ?? [])
          : await normalizeScenarioSteps(input.data.afterSteps, (key) =>
              Promise.resolve(interfaces.get(key)).then((v) => v ?? null),
            )
      const outputs =
        input.data.outputs === undefined
          ? fixtureOutputs(current)
          : assertFixtureManifestValues({ outputs: input.data.outputs })
      const item: Fixture = {
        ...current,
        ...input.data,
        steps,
        afterSteps,
        outputs,
        updatedAt: nowIso(),
        version: nextVersion(current),
      }
      validateFixtureGraph([...(await collect(fixtures)), item], item)
      await fixtures.put(id, item)
      send(res, 200, { ok: true, item })
    },
  }),

  defineRoute({
    method: 'POST',
    pattern: '/tp/api/fixtures/:id/confirm',
    guard: 'human-ui',
    guardLevel: 'L2',
    guardLabel: '确认公共夹具草稿',
    handler: async ({ rc, params }) => {
      const { req, res } = rc
      const { fixtures } = rc.tables
      const id = params.id
      const current = (await fixtures.get(id)) ?? null
      if (!current) throw new HttpError(404, `测试夹具不存在：${id}`)
      const rawBody = (await readJson(req)) as Record<string, unknown>
      assertVersionMatch(current, rawBody?.expectedVersion ?? rawBody?.version)
      if ((current.status ?? 'confirmed') !== 'draft') {
        throw new HttpError(409, '仅草稿状态的测试夹具可以确认')
      }
      const item: Fixture = {
        ...current,
        status: 'confirmed',
        outputs: fixtureOutputs(current),
        updatedAt: nowIso(),
        version: nextVersion(current),
      }
      validateFixtureGraph([...(await collect(fixtures)), item], item)
      await fixtures.put(id, item)
      send(res, 200, { ok: true, item })
    },
  }),

  defineRoute({
    method: 'DELETE',
    pattern: '/tp/api/fixtures/:id',
    guard: 'human-ui',
    guardLevel: 'L2',
    guardLabel: '删除测试夹具',
    handler: async ({ rc, params }) => {
      const { res } = rc
      const { scenarios, fixtures, environments } = rc.tables
      const id = params.id
      if (!(await fixtures.get(id))) throw new HttpError(404, `测试夹具不存在：${id}`)
      const report = collectFixtureReferences(id, {
        fixtures: await collect(fixtures),
        scenarios: await collect(scenarios),
        environments: await collect(environments),
      })
      assertFixtureNotReferenced(id, report)
      await fixtures.delete?.(id)
      send(res, 200, { ok: true, id })
    },
  }),

  /* ---------------- 测试套件（v1.2）：组合节点流并执行 ---------------- */

  defineRoute({
    method: 'GET',
    pattern: '/tp/api/suites',
    guard: 'read',
    handler: async ({ rc }) => {
      const { res, url } = rc
      const { suites } = rc.tables
      const kindFilter = url.searchParams.get('kind')?.trim() ?? ''
      const kindSet = kindFilter
        ? new Set(
            kindFilter
              .split(',')
              .map((s) => s.trim())
              .filter(Boolean),
          )
        : null
      const q = (url.searchParams.get('q') ?? '').trim().toLowerCase()
      const items = (await collect(suites))
        .filter(
          (suite) =>
            (!kindSet || kindSet.has(suite.kind)) &&
            (!q || `${suite.id} ${suite.name} ${suite.description ?? ''}`.toLowerCase().includes(q)),
        )
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      send(res, 200, { ok: true, ...optionalPaginateItems(items, url.searchParams) })
    },
  }),

  defineRoute({
    method: 'POST',
    pattern: '/tp/api/suites',
    guard: 'write',
    schema: suiteCreate,
    handler: async ({ rc, body }) => {
      const { req, res, activeProjectId, domain, tableOf } = rc
      const { suites } = rc.tables
      const kind = body.kind ?? 'scenario'
      await assertConfirmedSuiteScripts(
        tableOf,
        kind,
        {
          scenarioIds: body.scenarioIds ?? [],
          webScriptIds: body.webScriptIds ?? [],
          appScriptIds: body.appScriptIds ?? [],
        },
        kind === 'app',
      )
      const at = nowIso()
      const id = await nextEntityId(domain, DEFAULT_PROJECT_ID, 'suite')
      const activeMemberIds =
        kind === 'web'
          ? (body.webScriptIds ?? [])
          : kind === 'app'
            ? (body.appScriptIds ?? [])
            : (body.scenarioIds ?? [])
      const item: Suite = {
        id,
        projectId: activeProjectId,
        name: body.name,
        description: body.description ?? '',
        kind,
        scenarioIds: body.scenarioIds ?? [],
        webScriptIds: body.webScriptIds ?? [],
        ...(body.traceMode ? { traceMode: body.traceMode } : {}),
        ...(body.browsers && body.browsers.length > 0 ? { browsers: Array.from(new Set(body.browsers)) } : {}),
        appScriptIds: body.appScriptIds ?? [],
        retryCount: body.retryCount ?? 0,
        executionMode: body.executionMode ?? 'serial',
        concurrency: body.concurrency ?? 1,
        disabledIds: Array.from(new Set(body.disabledIds ?? [])).filter((memberId) =>
          activeMemberIds.includes(memberId),
        ),
        createdAt: at,
        updatedAt: at,
        createdBy: createdByOf(req),
        version: 1,
      }
      await suites.put(id, item)
      send(res, 201, { ok: true, item })
    },
  }),

  defineRoute({
    method: 'PATCH',
    pattern: '/tp/api/suites/:id',
    guard: 'write',
    handler: async ({ rc, params }) => {
      const { req, res, tableOf } = rc
      const { suites } = rc.tables
      const id = params.id
      const current = (await suites.get(id)) ?? null
      if (!current) throw new HttpError(404, `测试套件不存在：${id}`)
      const rawBody = (await readJson(req)) as Record<string, unknown>
      assertVersionMatch(current, rawBody?.expectedVersion ?? rawBody?.version)
      const input = suitePatch.safeParse(rawBody)
      if (!input.success) throw new HttpError(422, formatZodIssue(input.error.issues))
      const nextKind = input.data.kind ?? current.kind
      const nextScenarioIds = input.data.scenarioIds ?? current.scenarioIds
      const nextWebScriptIds = input.data.webScriptIds ?? current.webScriptIds
      const nextAppScriptIds = input.data.appScriptIds ?? current.appScriptIds
      const sameKind = nextKind === current.kind
      const newlyAdded = (nextIds: string[], currentIds: string[]): string[] =>
        sameKind ? nextIds.filter((memberId) => !currentIds.includes(memberId)) : nextIds
      await assertConfirmedSuiteScripts(
        tableOf,
        nextKind,
        {
          scenarioIds: newlyAdded(nextScenarioIds, current.scenarioIds),
          webScriptIds: newlyAdded(nextWebScriptIds, current.webScriptIds),
          appScriptIds: newlyAdded(nextAppScriptIds, current.appScriptIds),
        },
        nextKind === 'app',
      )
      const { expectedVersion: _ev, ...patch } = input.data as typeof input.data & { expectedVersion?: number }
      const activeMemberIds =
        nextKind === 'web' ? nextWebScriptIds : nextKind === 'app' ? nextAppScriptIds : nextScenarioIds
      const nextDisabledIds = Array.from(new Set(input.data.disabledIds ?? current.disabledIds ?? [])).filter(
        (memberId) => activeMemberIds.includes(memberId),
      )
      const item: Suite = {
        ...current,
        ...patch,
        disabledIds: nextDisabledIds,
        updatedAt: nowIso(),
        version: nextVersion(current),
      }
      await suites.put(id, item)
      send(res, 200, { ok: true, item })
    },
  }),

  defineRoute({
    method: 'POST',
    pattern: '/tp/api/suites/:id/copy',
    guard: 'write',
    handler: async ({ rc, params }) => {
      const { req, res, activeProjectId, domain } = rc
      const { suites } = rc.tables
      const current = (await suites.get(params.id)) ?? null
      if (!current) throw new HttpError(404, `测试套件不存在：${params.id}`)
      const at = nowIso()
      const id = await nextEntityId(domain, DEFAULT_PROJECT_ID, 'suite')
      const copiedName = `${current.name}（副本）`.slice(0, 120)
      const copy: Suite = {
        ...current,
        id,
        projectId: activeProjectId,
        name: copiedName,
        scenarioIds: [...current.scenarioIds],
        webScriptIds: [...current.webScriptIds],
        appScriptIds: [...current.appScriptIds],
        disabledIds: [...(current.disabledIds ?? [])],
        createdAt: at,
        updatedAt: at,
        createdBy: createdByOf(req),
        version: 1,
      }
      await suites.put(id, copy)
      send(res, 201, { ok: true, item: copy })
    },
  }),

  defineRoute({
    method: 'DELETE',
    pattern: '/tp/api/suites/:id',
    guard: 'human-ui',
    guardLevel: 'L2',
    guardLabel: '删除测试套件',
    handler: async ({ rc, params }) => {
      const { res } = rc
      const { suites, plans } = rc.tables
      const id = params.id
      const current = (await suites.get(id)) ?? null
      if (!current) throw new HttpError(404, `测试套件不存在：${id}`)
      const referencingPlans = (await collect(plans)).filter((plan) => planSuiteIds(plan).includes(id))
      if (referencingPlans.length > 0) {
        throw new HttpError(
          409,
          `测试套件正被测试计划引用：${referencingPlans.map((plan) => plan.id).join('、')}，请先解除引用后再删除`,
        )
      }
      await suites.delete?.(id)
      send(res, 200, { ok: true, id })
    },
  }),

  defineRoute({
    method: 'POST',
    pattern: '/tp/api/suites/:id/run',
    guard: 'write',
    handler: async ({ rc, params }) => {
      const { req, res, activeProjectId, tableOf } = rc
      const { runs, suites } = rc.tables
      const { runSuiteScenariosShared, runSuiteWebScriptsShared } = rc.services
      const runAppSuiteScripts = createRunAppSuiteScripts(rc)
      const id = params.id
      const suite = (await suites.get(id)) ?? null
      if (!suite) throw new HttpError(404, `测试套件不存在：${id}`)
      const inspectedMembers = await inspectSuiteMembers(tableOf, suite)
      const runnableIds = inspectedMembers.filter((member) => member.status === 'runnable').map((member) => member.id)
      const skippedTargets = inspectedMembers.flatMap((member) =>
        member.status === 'runnable'
          ? []
          : [{ id: member.id, title: member.title, kind: member.kind, reason: member.status }],
      )
      const body = (await readJson(req).catch(() => ({}))) as {
        environmentId?: unknown
        variables?: unknown
        timeoutMs?: unknown
        deviceId?: unknown
        appiumUrl?: unknown
        appProfileId?: unknown
        credentialId?: unknown
        browsers?: unknown
        async?: unknown
        batchName?: unknown
        concurrency?: unknown
        replayMode?: unknown
        evidenceLevel?: unknown
        headless?: unknown
        loginStateId?: unknown
        dataSets?: unknown
      }
      const variables =
        body.variables && typeof body.variables === 'object' && !Array.isArray(body.variables)
          ? (body.variables as Record<string, string>)
          : undefined
      const timeoutMs = typeof body.timeoutMs === 'number' ? body.timeoutMs : undefined
      const maxRetries = Math.min(Math.max(suite.retryCount ?? 0, 0), 3)
      const asyncRequested =
        new URL(req.url ?? '/', 'http://localhost').searchParams.get('async') === '1' ||
        body.async === true ||
        body.async === 1 ||
        body.async === '1'
      const batchName =
        typeof body.batchName === 'string' && body.batchName.trim() ? body.batchName.trim().slice(0, 200) : undefined
      const concurrencyOverride =
        typeof body.concurrency === 'number' && Number.isFinite(body.concurrency)
          ? Math.min(Math.max(Math.round(body.concurrency), 1), 4)
          : undefined
      const replayMode: 'script' | 'ai' = body.replayMode === 'ai' ? 'ai' : 'script'
      const evidenceLevel: 'standard' | 'minimal' | 'none' =
        body.evidenceLevel === 'minimal' || body.evidenceLevel === 'none' ? body.evidenceLevel : 'standard'
      const headlessOverride = typeof body.headless === 'boolean' ? body.headless : undefined
      const loginStateId =
        typeof body.loginStateId === 'string' && body.loginStateId.trim() ? body.loginStateId.trim() : null
      const rawDataSets = Array.isArray(body.dataSets) ? body.dataSets : []
      const parsedDataSets: Array<Record<string, string>> = rawDataSets
        .filter((row): row is Record<string, unknown> => Boolean(row) && typeof row === 'object' && !Array.isArray(row))
        .slice(0, 50)
        .map((row) => {
          const out: Record<string, string> = {}
          for (const [k, v] of Object.entries(row)) {
            if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') out[k] = String(v)
          }
          return out
        })
      const effectiveDataSets = parsedDataSets.length > 0 ? parsedDataSets : [{}]
      const batchStartAt = nowIso()
      const batchId = `BRUN-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
      const batchRunsTbl = tableOf<BatchRun>('batchruns')
      const titleOf = async (target: string): Promise<string> => {
        if (suite.kind === 'scenario') {
          const item = await rc.tables.scenarios.get(target)
          return (item?.name ?? target).slice(0, 200)
        }
        if (suite.kind === 'app') {
          const item = await tableOf<AppScript>('appscripts').get(target)
          return (item?.name ?? target).slice(0, 200)
        }
        const parts = target.split('::')
        const browser = parts[0]
        const dataIdx = parts.length >= 3 ? Number(parts[1]) : 0
        const scriptId = parts.length >= 3 ? parts[2] : (parts[1] ?? target)
        const item = await rc.tables.webscripts.get(scriptId ?? target)
        const suffix = parsedDataSets.length > 0 ? ` #${dataIdx + 1}` : ''
        return (item ? `${browser ?? ''} · ${item.name}${suffix}`.replace(/^ · /, '') : target).slice(0, 200)
      }
      const executeWithRetry = async <T extends { runId: string; status: string; error?: string | null }>(
        scriptIds: string[],
        runOne: (scriptId: string) => Promise<T>,
        skipped: NonNullable<BatchRun['skippedTargets']> = [],
        extraBatch?: Partial<BatchRun>,
      ): Promise<{ batchRun: BatchRun; results: Array<T & { retryCount: number; flaky: boolean }> }> => {
        const firstTitle = scriptIds.length > 0 ? await titleOf(scriptIds[0]!) : null
        const configuredConcurrency =
          concurrencyOverride ??
          (suite.executionMode === 'parallel' ? Math.min(Math.max(suite.concurrency ?? 1, 1), 10) : 1)
        const configuredMode = configuredConcurrency > 1 ? 'parallel' : 'serial'
        const batch: BatchRun = {
          id: batchId,
          projectId: activeProjectId,
          kind: 'suite',
          scope: suite.kind,
          suiteId: suite.id,
          status: asyncRequested ? 'queued' : 'running',
          childRunIds: [],
          counts: { total: scriptIds.length, passed: 0, failed: 0, canceled: 0, interrupted: 0 },
          executionMode: configuredMode,
          concurrency: configuredConcurrency,
          ...(batchName ? { batchName } : {}),
          ...(extraBatch ?? {}),
          ...(skipped.length > 0 ? { skippedTargets: skipped } : {}),
          ...(asyncRequested ? { currentTitle: firstTitle, background: true } : { currentTitle: null }),
          createdAt: batchStartAt,
          updatedAt: batchStartAt,
          finishedAt: null,
        }
        await batchRunsTbl.put(batch.id, batch)

        const resultsBySlot: Array<(T & { retryCount: number; flaky: boolean }) | undefined> = new Array(
          scriptIds.length,
        )
        const childRunIdsBySlot: string[][] = scriptIds.map(() => [])
        const finalized = (): Array<T & { retryCount: number; flaky: boolean }> =>
          resultsBySlot.filter((entry): entry is T & { retryCount: number; flaky: boolean } => entry !== undefined)
        const snapshot = async (
          status: BatchRun['status'],
          currentTitle?: string | null,
          finishedAt?: string | null,
          error?: string | null,
        ): Promise<BatchRun> => {
          const currentResults = finalized()
          const passed = currentResults.filter((r) => r.status === 'passed').length
          const failedRaw = currentResults.filter((r) => r.status === 'failed' || r.status === 'error').length
          const failed = Math.max(failedRaw, status === 'failed' ? 1 : 0)
          const canceled = currentResults.filter((r) => r.status === 'canceled').length
          const interrupted = currentResults.filter((r) => r.status === 'interrupted').length
          const updatedAt = nowIso()
          const next: BatchRun = {
            ...batch,
            childRunIds: childRunIdsBySlot.flat(),
            counts: { total: scriptIds.length, passed, failed, canceled, interrupted },
            status,
            currentTitle: currentTitle === undefined ? (batch.currentTitle ?? null) : currentTitle,
            updatedAt,
            finishedAt: finishedAt === undefined ? (batch.finishedAt ?? null) : finishedAt,
            ...(error ? { error } : {}),
          }
          await batchRunsTbl.put(next.id, next)
          return next
        }
        const work = async (): Promise<{
          batchRun: BatchRun
          results: Array<T & { retryCount: number; flaky: boolean }>
        }> => {
          let fatalError: unknown = null
          const runSlot = async (slot: number): Promise<void> => {
            const scriptId = scriptIds[slot]!
            let lastEntry: T | null = null
            let attemptsUsed = 0
            await snapshot('running', await titleOf(scriptId), null)
            for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
              attemptsUsed = attempt
              const resItem = await runOne(scriptId)
              lastEntry = resItem
              childRunIdsBySlot[slot]!.push(resItem.runId)
              const isFlakyPass = attempt > 0 && resItem.status === 'passed'
              const existingRun = await runs.get(resItem.runId)
              if (existingRun) {
                const patchedRun: Run = {
                  ...existingRun,
                  parentBatchId: batch.id,
                  retryCount: attempt,
                  flaky: isFlakyPass,
                  updatedAt: nowIso(),
                }
                await runs.put(resItem.runId, patchedRun)
                if (resItem.status === 'passed' || attempt === maxRetries) {
                  await recomputeCasesForRun(tableOf, patchedRun)
                }
              }
              await snapshot('running', await titleOf(scriptId), null)
              if (resItem.status === 'passed') break
            }
            if (lastEntry) {
              resultsBySlot[slot] = {
                ...lastEntry,
                retryCount: attemptsUsed,
                flaky: attemptsUsed > 0 && lastEntry.status === 'passed',
              }
            }
          }
          let nextSlot = 0
          const worker = async (): Promise<void> => {
            while (fatalError === null || fatalError === undefined) {
              const slot = nextSlot
              nextSlot += 1
              if (slot >= scriptIds.length) return
              try {
                await runSlot(slot)
              } catch (err) {
                if (fatalError === null || fatalError === undefined) fatalError = err
                return
              }
            }
          }
          const poolSize = Math.min(configuredConcurrency, scriptIds.length)
          await Promise.all(Array.from({ length: poolSize }, () => worker()))
          if (fatalError !== null && fatalError !== undefined) {
            await snapshot('failed', null, nowIso(), errorText(fatalError).slice(0, 4000))
            throw fatalError
          }
          const finalResults = finalized()
          const failed = finalResults.filter((r) => r.status === 'failed' || r.status === 'error').length
          const canceled = finalResults.filter((r) => r.status === 'canceled').length
          const interrupted = finalResults.filter((r) => r.status === 'interrupted').length
          const status: BatchRun['status'] =
            failed > 0
              ? 'failed'
              : canceled === finalResults.length && finalResults.length > 0
                ? 'canceled'
                : canceled > 0 || interrupted > 0
                  ? 'partial'
                  : 'passed'
          const finalBatch = await snapshot(status, null, nowIso())
          return { batchRun: finalBatch, results: finalResults }
        }
        if (asyncRequested) {
          activeSuiteBatches.add(batch.id)
          setTimeout(() => {
            void work()
              .catch(() => undefined)
              .finally(() => activeSuiteBatches.delete(batch.id))
          }, 0)
          return { batchRun: batch, results: [] }
        }
        return await work()
      }

      if (suite.kind === 'app') {
        if (suite.appScriptIds.length === 0) throw new HttpError(422, '该测试套件还没有 APP 用例')
        if (runnableIds.length === 0) {
          throw new HttpError(422, `该测试套件没有可执行的 APP 用例（${suiteSkippedSummary(inspectedMembers)}）`)
        }
        const { batchRun, results } = await executeWithRetry(
          runnableIds,
          async (scriptId) => {
            const list = await runAppSuiteScripts(
              { ...suite, appScriptIds: [scriptId] },
              {
                deviceId: typeof body.deviceId === 'string' ? body.deviceId : undefined,
                appiumUrl: typeof body.appiumUrl === 'string' ? body.appiumUrl : undefined,
                appProfileId: typeof body.appProfileId === 'string' ? body.appProfileId : undefined,
                credentialId: typeof body.credentialId === 'string' ? body.credentialId : undefined,
                variables,
                timeoutMs,
              },
            )
            return list[0]
          },
          skippedTargets,
        )
        send(res, asyncRequested ? 202 : 200, {
          ok: true,
          suite,
          batchRun,
          results,
          ...(asyncRequested ? { async: true } : {}),
        })
        return
      }
      if (typeof body.environmentId !== 'string' || body.environmentId.length === 0) {
        throw new HttpError(400, '执行套件需要提供环境 environmentId')
      }
      if (suite.kind === 'web') {
        if (suite.webScriptIds.length === 0) throw new HttpError(422, '该测试套件还没有 Web 用例')
        if (runnableIds.length === 0) {
          throw new HttpError(422, `该测试套件没有可执行的 Web 用例（${suiteSkippedSummary(inspectedMembers)}）`)
        }
        const envId = body.environmentId
        const rawBrowsers = Array.isArray(body.browsers) ? body.browsers : suite.browsers
        const validBrowsers = (Array.isArray(rawBrowsers) ? rawBrowsers : []).filter(
          (b): b is 'chromium' | 'firefox' | 'webkit' => b === 'chromium' || b === 'firefox' || b === 'webkit',
        )
        const browsers: Array<'chromium' | 'firefox' | 'webkit'> =
          validBrowsers.length > 0 ? Array.from(new Set(validBrowsers)) : ['chromium']
        const matrixTargets = browsers.flatMap((browser) =>
          effectiveDataSets.flatMap((_, dIdx) => runnableIds.map((scriptId) => `${browser}::${dIdx}::${scriptId}`)),
        )
        const plannedTargets = await Promise.all(
          matrixTargets.map(async (key) => {
            const [browser, dIdxStr, scriptId] = key.split('::') as [string, string, string]
            const script = await rc.tables.webscripts.get(scriptId)
            const label = `${browser} · ${script?.name ?? scriptId}${parsedDataSets.length > 0 ? ` · #${Number(dIdxStr) + 1}` : ''}`
            return { id: scriptId, title: label.slice(0, 200), kind: 'web' }
          }),
        )
        const { batchRun, results } = await executeWithRetry(
          matrixTargets,
          async (targetKey) => {
            const [browser, dIdxStr, scriptId] = targetKey.split('::') as [
              'chromium' | 'firefox' | 'webkit',
              string,
              string,
            ]
            const dIdx = Number(dIdxStr) || 0
            const rowVars = effectiveDataSets[dIdx] ?? {}
            const mergedVars =
              variables || Object.keys(rowVars).length > 0 ? { ...(variables ?? {}), ...rowVars } : undefined
            const list = await runSuiteWebScriptsShared([scriptId], envId, mergedVars, timeoutMs, suite.projectId, {
              browser,
              traceMode: suite.traceMode,
              replayMode,
              evidenceLevel,
              ...(headlessOverride !== undefined ? { headless: headlessOverride } : {}),
              loginStateId,
              dataRow: { name: rowVars.__name || `数据组 #${dIdx + 1}`, index: dIdx + 1 },
            })
            return list[0]
          },
          skippedTargets,
          {
            environmentId: envId,
            replayMode,
            evidenceLevel,
            ...(headlessOverride !== undefined ? { headless: headlessOverride } : {}),
            browsers,
            dataSetCount: effectiveDataSets.length,
            loginStateId,
            targets: plannedTargets,
          },
        )
        send(res, asyncRequested ? 202 : 200, {
          ok: true,
          suite,
          browsers,
          batchRun,
          results,
          ...(asyncRequested ? { async: true } : {}),
        })
        return
      }
      if (suite.scenarioIds.length === 0) throw new HttpError(422, '该测试套件还没有节点流')
      if (runnableIds.length === 0) {
        throw new HttpError(422, `该测试套件没有可执行的节点流（${suiteSkippedSummary(inspectedMembers)}）`)
      }
      const envId = body.environmentId
      const { batchRun, results } = await executeWithRetry(
        runnableIds,
        async (scriptId) => {
          const list = await runSuiteScenariosShared([scriptId], envId, variables, timeoutMs, suite.projectId)
          return list[0]
        },
        skippedTargets,
      )
      send(res, asyncRequested ? 202 : 200, {
        ok: true,
        suite,
        batchRun,
        results,
        ...(asyncRequested ? { async: true } : {}),
      })
    },
  }),

  /* ---------------- 执行计划（A20）：多套件编排、详情统计与立即执行 ---------------- */

  defineRoute({
    method: 'GET',
    pattern: '/tp/api/plans',
    guard: 'read',
    handler: async ({ rc }) => {
      const { res, activeProjectId, domain, tableOf } = rc
      const { plans } = rc.tables
      const { clearPlanTimer, planNextRunAt, planScheduleError } = rc.services
      const rawItems = (await collect(plans)).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      const items = []
      for (const plan of rawItems) {
        let currentPlan = plan
        if (currentPlan.enabled) {
          const auth = await verifyPlanBinding(domain, tableOf, activeProjectId, currentPlan)
          if (!auth.ok) {
            currentPlan = { ...currentPlan, enabled: false, paused: true, lastError: auth.reason, updatedAt: nowIso() }
            await plans.put(currentPlan.id, currentPlan)
            clearPlanTimer(currentPlan.id)
          }
        }
        const presented = presentPlan(currentPlan)
        items.push({
          ...presented,
          suiteCount: presented.suiteIds?.length ?? 0,
          nextRunAt: planNextRunAt(presented)?.toISOString() ?? null,
          scheduleError: planScheduleError(presented),
        })
      }
      send(res, 200, { ok: true, items, total: items.length })
    },
  }),

  defineRoute({
    method: 'GET',
    pattern: '/tp/api/plans/:id/detail',
    guard: 'read',
    handler: async ({ rc, params }) => {
      const { res, activeProjectId, domain, tableOf } = rc
      const { plans } = rc.tables
      const { clearPlanTimer, planNextRunAt, planScheduleError } = rc.services
      const id = params.id
      let plan = (await plans.get(id)) ?? null
      if (!plan) throw new HttpError(404, `执行计划不存在：${id}`)
      if (plan.enabled) {
        const auth = await verifyPlanBinding(domain, tableOf, activeProjectId, plan)
        if (!auth.ok) {
          plan = { ...plan, enabled: false, paused: true, lastError: auth.reason, updatedAt: nowIso() }
          await plans.put(plan.id, plan)
          clearPlanTimer(plan.id)
        }
      }
      const presented = presentPlan(plan)
      const selectedSuiteIds = presented.suiteIds ?? []
      const { suites } = rc.tables
      const allRuns = ((await collect(tableOf<Run>('runs'))) as Run[])
        .filter((run) => !run.isTrialRun)
        .sort((a, b) => String(b.startedAt ?? b.createdAt).localeCompare(String(a.startedAt ?? a.createdAt)))
      const runForMember = (kind: string, memberId: string) =>
        allRuns.find((run) => {
          const ext = run as Run & {
            scenarioId?: string | null
            webScriptId?: string | null
            appScriptId?: string | null
          }
          const url = run.request?.url ?? ''
          if (kind === 'web') return ext.webScriptId === memberId || url === `web://${memberId}`
          if (kind === 'app') return ext.appScriptId === memberId || url === `app://${memberId}`
          return ext.scenarioId === memberId || url === `scenario://${memberId}`
        }) ?? null
      const summarizeRun = (run: Run | null) => {
        if (!run) return null
        const startedMs = Date.parse(run.startedAt || run.createdAt)
        const finishedMs = run.finishedAt ? Date.parse(run.finishedAt) : NaN
        const durationMs =
          Number.isFinite(startedMs) && Number.isFinite(finishedMs) ? Math.max(0, finishedMs - startedMs) : null
        return {
          id: run.id,
          status: run.status,
          startedAt: run.startedAt ?? null,
          finishedAt: run.finishedAt ?? null,
          durationMs,
        }
      }
      const suiteDetails = []
      for (const suiteId of selectedSuiteIds) {
        const suite = (await suites.get(suiteId)) ?? null
        if (!suite) {
          suiteDetails.push({ id: suiteId, name: suiteId, exists: false, kind: null, members: [] })
          continue
        }
        const inspectedMembers = await inspectSuiteMembers(tableOf, suite)
        suiteDetails.push({
          id: suite.id,
          name: suite.name,
          exists: true,
          kind: suite.kind,
          executionMode: suite.executionMode === 'parallel' ? 'parallel' : 'serial',
          concurrency: suite.concurrency ?? 1,
          disabledIds: suite.disabledIds ?? [],
          members: inspectedMembers.map((member) => ({
            ...member,
            enabled: member.status !== 'disabled' && member.status !== 'missing' && member.status !== 'unconfirmed',
            lastRun: summarizeRun(runForMember(member.kind, member.id)),
          })),
        })
      }
      const batches = (await collect(tableOf<BatchRun>('batchruns')))
        .filter((batch) => batch.planId === id)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      const latestBatch = batches[0] ?? null
      let lastBatch: Record<string, unknown> | null = null
      if (latestBatch) {
        const startedMs = Date.parse(latestBatch.createdAt)
        const finishedMs = latestBatch.finishedAt ? Date.parse(latestBatch.finishedAt) : NaN
        lastBatch = {
          id: latestBatch.id,
          status: latestBatch.status,
          counts: latestBatch.counts,
          skippedTargets: latestBatch.skippedTargets ?? [],
          createdAt: latestBatch.createdAt,
          finishedAt: latestBatch.finishedAt ?? null,
          durationMs:
            Number.isFinite(startedMs) && Number.isFinite(finishedMs) ? Math.max(0, finishedMs - startedMs) : null,
          error: latestBatch.error ?? null,
        }
      }
      const lastRun = summarizeRun(allRuns.find((run) => run.id === presented.lastRunId) ?? null)
      const counts = latestBatch?.counts ?? {
        total: lastRun ? 1 : 0,
        passed: lastRun?.status === 'passed' ? 1 : 0,
        failed: lastRun && (lastRun.status === 'failed' || lastRun.status === 'error') ? 1 : 0,
        canceled: lastRun?.status === 'canceled' ? 1 : 0,
        interrupted: lastRun?.status === 'interrupted' ? 1 : 0,
      }
      const stats = {
        total: counts.total,
        passed: counts.passed,
        failed: counts.failed,
        other: counts.canceled + counts.interrupted,
        durationMs: lastBatch?.durationMs ?? lastRun?.durationMs ?? null,
      }
      send(res, 200, {
        ok: true,
        plan: {
          ...presented,
          suiteCount: selectedSuiteIds.length,
          nextRunAt: planNextRunAt(presented)?.toISOString() ?? null,
          scheduleError: planScheduleError(presented),
          lastStatus: latestBatch?.status ?? lastRun?.status ?? null,
        },
        suites: suiteDetails,
        lastBatch,
        lastRun,
        stats,
      })
    },
  }),

  defineRoute({
    method: 'POST',
    pattern: '/tp/api/plans',
    guard: 'write',
    schema: planCreate,
    handler: async ({ rc, body }) => {
      const { req, res, activeProjectId, domain, tableOf } = rc
      const { environments, plans } = rc.tables
      const { schedulePlan, planNextRunAt, planScheduleError } = rc.services
      if (body.enabled === true) {
        assertHumanUiAction(req, '启用定时执行计划')
      }
      const suiteIds = planSelectionFromBody(body) ?? []
      await resolvePlanSuites(rc, suiteIds)
      const at = nowIso()
      const id = await nextEntityId(domain, DEFAULT_PROJECT_ID, 'plan')
      const item: Plan = {
        id,
        projectId: activeProjectId,
        name: body.name,
        description: body.description ?? '',
        suiteId: suiteIds[0] ?? null,
        suiteIds,
        environmentId: body.environmentId ?? null,
        cron: body.cron ?? '0 9 * * 1-5',
        enabled: body.enabled ?? false,
        paused: false,
        authCredentialId: body.authCredentialId ?? null,
        appProfileId: body.appProfileId ?? null,
        deviceId: body.deviceId ?? null,
        concurrency: body.concurrency ?? 1,
        lastRunId: null,
        lastRunAt: null,
        lastError: null,
        createdAt: at,
        updatedAt: at,
        createdBy: createdByOf(req),
        version: 1,
      }
      if (item.environmentId && !(await environments.get(item.environmentId))) {
        throw new HttpError(404, `测试环境不存在：${item.environmentId}`)
      }
      try {
        cronNext(item.cron)
      } catch (cronError) {
        throw new HttpError(422, errorText(cronError))
      }
      const createError = planScheduleError(item)
      if (item.enabled && createError) throw new HttpError(422, `启用定时执行前需先完善计划：${createError}`)
      if (item.enabled) {
        await assertNonProdAppSchedule(rc, suiteIds, item.environmentId, item.appProfileId)
        const auth = await verifyPlanBinding(domain, tableOf, activeProjectId, item)
        if (!auth.ok) {
          throw new HttpError(
            403,
            auth.reason,
            item.authCredentialId ? 'L2_CREDENTIAL_INVALID' : 'L2_CREDENTIAL_REQUIRED',
          )
        }
      }
      await plans.put(id, item)
      schedulePlan(item)
      send(res, 201, {
        ok: true,
        item: {
          ...presentPlan(item),
          suiteCount: suiteIds.length,
          nextRunAt: planNextRunAt(item)?.toISOString() ?? null,
          scheduleError: planScheduleError(item),
        },
      })
    },
  }),

  defineRoute({
    method: 'PATCH',
    pattern: '/tp/api/plans/:id',
    guard: 'write',
    schema: planPatch,
    handler: async ({ rc, params, body }) => {
      const { req, res, activeProjectId, domain, tableOf } = rc
      const { environments, plans } = rc.tables
      const { schedulePlan, clearPlanTimer, planNextRunAt, planScheduleError } = rc.services
      const id = params.id
      const current = (await plans.get(id)) ?? null
      if (!current) throw new HttpError(404, `执行计划不存在：${id}`)
      assertVersionMatch(current, body.expectedVersion)
      if (body.enabled === true) {
        assertHumanUiAction(req, '启用定时执行计划')
      }
      const { expectedVersion: _ev, suiteId: _suiteId, suiteIds: _suiteIds, description: _description, ...patch } = body
      const suiteIds = planSelectionFromBody(body, current) ?? []
      await resolvePlanSuites(rc, suiteIds)
      const item: Plan = {
        ...current,
        ...patch,
        description: body.description ?? current.description ?? '',
        suiteIds,
        suiteId: suiteIds[0] ?? null,
        updatedAt: nowIso(),
        version: nextVersion(current),
      }
      if (item.environmentId && !(await environments.get(item.environmentId))) {
        throw new HttpError(404, `测试环境不存在：${item.environmentId}`)
      }
      try {
        cronNext(item.cron)
      } catch (cronError) {
        throw new HttpError(422, errorText(cronError))
      }
      const patchError = planScheduleError(item)
      if (item.enabled && patchError) throw new HttpError(422, `启用定时执行前需先完善计划：${patchError}`)
      if (item.enabled) {
        await assertNonProdAppSchedule(rc, suiteIds, item.environmentId, item.appProfileId)
        const auth = await verifyPlanBinding(domain, tableOf, activeProjectId, item)
        if (!auth.ok) {
          const pausedPlan: Plan = { ...item, enabled: false, paused: true, lastError: auth.reason }
          await plans.put(id, pausedPlan)
          clearPlanTimer(id)
          throw new HttpError(
            403,
            auth.reason,
            item.authCredentialId ? 'L2_CREDENTIAL_INVALID' : 'L2_CREDENTIAL_REQUIRED',
          )
        }
        item.paused = false
        item.lastError = null
      }
      await plans.put(id, item)
      if (item.enabled) {
        schedulePlan(item)
      } else {
        clearPlanTimer(item.id)
        if (!item.paused) await plans.put(id, { ...item, lastError: null })
      }
      send(res, 200, {
        ok: true,
        item: {
          ...presentPlan(item),
          suiteCount: suiteIds.length,
          nextRunAt: planNextRunAt(item)?.toISOString() ?? null,
          scheduleError: planScheduleError(item),
        },
      })
    },
  }),

  defineRoute({
    method: 'DELETE',
    pattern: '/tp/api/plans/:id',
    guard: 'human-ui',
    guardLevel: 'L2',
    guardLabel: '删除执行计划',
    handler: async ({ rc, params }) => {
      const { res } = rc
      const { plans } = rc.tables
      const { clearPlanTimer } = rc.services
      const id = params.id
      const current = (await plans.get(id)) ?? null
      if (!current) throw new HttpError(404, `执行计划不存在：${id}`)
      clearPlanTimer(id)
      await plans.delete?.(id)
      send(res, 200, { ok: true })
    },
  }),

  defineRoute({
    method: 'POST',
    pattern: '/tp/api/plans/:id/run',
    guard: 'write',
    handler: async ({ rc, params }) => {
      const { req, res, tableOf, activeProjectId, domain } = rc
      const { plans } = rc.tables
      const { runSuiteScenariosShared, runSuiteWebScriptsShared, schedulePlan } = rc.services
      const runAppSuiteScripts = createRunAppSuiteScripts(rc)
      const id = params.id
      const plan = (await plans.get(id)) ?? null
      if (!plan) throw new HttpError(404, `执行计划不存在：${id}`)
      const selectedSuiteIds = planSuiteIds(plan)
      if (selectedSuiteIds.length === 0) throw new HttpError(422, '执行计划尚未绑定测试套件')
      const selectedSuites = await resolvePlanSuites(rc, selectedSuiteIds)
      const firstSuite = selectedSuites[0]
      const mergedMembers = new Map<string, { id: string; title: string; kind: Suite['kind']; status: string }>()
      for (const suite of selectedSuites) {
        for (const member of await inspectSuiteMembers(tableOf, suite)) {
          const existing = mergedMembers.get(member.id)
          if (!existing || (member.status === 'runnable' && existing.status !== 'runnable')) {
            mergedMembers.set(member.id, member)
          }
        }
      }
      const members = [...mergedMembers.values()]
      const runnableIds = members.filter((member) => member.status === 'runnable').map((member) => member.id)
      const skippedTargets = members.flatMap((member) =>
        member.status === 'runnable'
          ? []
          : [
              {
                id: member.id,
                title: member.title,
                kind: member.kind,
                reason: member.status as 'disabled' | 'missing' | 'unconfirmed',
              },
            ],
      )
      const targets = members.map((member) => ({ id: member.id, title: member.title, kind: member.kind }))
      const body = (await readJson(req).catch(() => ({}))) as {
        environmentId?: unknown
        timeoutMs?: unknown
        deviceId?: unknown
        appiumUrl?: unknown
        appProfileId?: unknown
        credentialId?: unknown
        browsers?: unknown
      }
      const environmentId =
        typeof body.environmentId === 'string' && body.environmentId.length > 0
          ? body.environmentId
          : plan.environmentId
      if (firstSuite.kind !== 'app' && !environmentId) {
        throw new HttpError(400, '立即执行需要提供环境 environmentId')
      }
      const combinedSuite: Suite = {
        ...firstSuite,
        scenarioIds: firstSuite.kind === 'scenario' ? runnableIds : [],
        webScriptIds: firstSuite.kind === 'web' ? runnableIds : [],
        appScriptIds: firstSuite.kind === 'app' ? runnableIds : [],
        disabledIds: [],
      }
      let results: Array<{ runId: string; status: string }>
      if (firstSuite.kind === 'app') {
        if (selectedSuites.some((suite) => suite.appScriptIds.length === 0)) {
          throw new HttpError(422, '绑定的测试套件还没有 APP 脚本')
        }
        if (runnableIds.length === 0) {
          throw new HttpError(422, `绑定的测试套件没有可执行的 APP 脚本（${suiteSkippedSummary(members as never)}）`)
        }
        results = await runAppSuiteScripts(combinedSuite, {
          deviceId: typeof body.deviceId === 'string' ? body.deviceId : (plan.deviceId ?? undefined),
          appiumUrl: typeof body.appiumUrl === 'string' ? body.appiumUrl : undefined,
          appProfileId: typeof body.appProfileId === 'string' ? body.appProfileId : undefined,
          credentialId: typeof body.credentialId === 'string' ? body.credentialId : undefined,
          timeoutMs: typeof body.timeoutMs === 'number' ? body.timeoutMs : undefined,
        })
      } else if (firstSuite.kind === 'web') {
        if (selectedSuites.some((suite) => suite.webScriptIds.length === 0)) {
          throw new HttpError(422, '绑定的测试套件还没有 Web 用例')
        }
        if (runnableIds.length === 0) {
          throw new HttpError(422, `绑定的测试套件没有可执行的 Web 用例（${suiteSkippedSummary(members as never)}）`)
        }
        results = await runSuiteWebScriptsShared(
          runnableIds,
          environmentId as string,
          undefined,
          typeof body.timeoutMs === 'number' ? body.timeoutMs : undefined,
          firstSuite.projectId,
        )
      } else {
        if (selectedSuites.some((suite) => suite.scenarioIds.length === 0)) {
          throw new HttpError(422, '绑定的测试套件还没有节点流')
        }
        if (runnableIds.length === 0) {
          throw new HttpError(422, `绑定的测试套件没有可执行的节点流（${suiteSkippedSummary(members as never)}）`)
        }
        results = await runSuiteScenariosShared(
          runnableIds,
          environmentId as string,
          undefined,
          typeof body.timeoutMs === 'number' ? body.timeoutMs : undefined,
          firstSuite.projectId,
        )
      }
      const finishedAt = nowIso()
      const passed = results.filter((result) => result.status === 'passed').length
      const failed = results.filter((result) => result.status === 'failed' || result.status === 'error').length
      const canceled = results.filter((result) => result.status === 'canceled').length
      const interrupted = results.filter((result) => result.status === 'interrupted').length
      const batchId = `BRUN-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
      const batchStatus: BatchRun['status'] = failed > 0 ? 'failed' : canceled + interrupted > 0 ? 'partial' : 'passed'
      const batchRun: BatchRun = {
        id: batchId,
        projectId: activeProjectId,
        kind: 'suite',
        scope: firstSuite.kind,
        planId: plan.id,
        suiteId: firstSuite.id,
        status: batchStatus,
        childRunIds: results.map((result) => result.runId),
        counts: { total: results.length, passed, failed, canceled, interrupted },
        currentTitle: null,
        targets,
        skippedTargets,
        executionMode: 'serial',
        concurrency: 1,
        background: false,
        createdAt: finishedAt,
        updatedAt: finishedAt,
        finishedAt,
      }
      await tableOf<BatchRun>('batchruns').put(batchRun.id, batchRun)
      const updated: Plan = {
        ...presentPlan(plan),
        lastRunId: results.at(-1)?.runId ?? null,
        lastRunAt: finishedAt,
        lastError: null,
        updatedAt: nowIso(),
      }
      await plans.put(plan.id, updated)
      schedulePlan(updated)
      void domain
      send(res, 200, { ok: true, plan: presentPlan(updated), results, skippedTargets, batchRun })
    },
  }),

  defineRoute({
    method: 'PATCH',
    pattern: '/tp/api/plans/:id/members/:memberId',
    guard: 'write',
    handler: async ({ rc, params }) => {
      const { req, res, activeProjectId } = rc
      const { plans, suites } = rc.tables
      const plan = (await plans.get(params.id)) ?? null
      if (!plan) throw new HttpError(404, `执行计划不存在：${params.id}`)
      const suiteIds = planSuiteIds(plan)
      const selectedSuites = await resolvePlanSuites(rc, suiteIds)
      const belongsToPlan = selectedSuites.some(
        (suite) =>
          suite.scenarioIds.includes(params.memberId) ||
          suite.webScriptIds.includes(params.memberId) ||
          suite.appScriptIds.includes(params.memberId),
      )
      if (!belongsToPlan) throw new HttpError(404, `执行计划未包含用例：${params.memberId}`)
      const rawBody = (await readJson(req).catch(() => null)) as { enabled?: unknown } | null
      if (typeof rawBody?.enabled !== 'boolean') throw new HttpError(400, 'enabled 必须为布尔值')
      const enabled = rawBody.enabled
      const allSuites = await collect(suites)
      const updatedSuiteIds: string[] = []
      for (const suite of allSuites) {
        if (suite.projectId !== activeProjectId) continue
        const members = [...suite.scenarioIds, ...suite.webScriptIds, ...suite.appScriptIds]
        if (!members.includes(params.memberId)) continue
        const disabled = new Set(suite.disabledIds ?? [])
        if (enabled) disabled.delete(params.memberId)
        else disabled.add(params.memberId)
        const nextDisabled = [...disabled]
        if (
          nextDisabled.length === (suite.disabledIds ?? []).length &&
          nextDisabled.every((id, index) => id === (suite.disabledIds ?? [])[index])
        ) {
          continue
        }
        const next: Suite = {
          ...suite,
          disabledIds: nextDisabled,
          updatedAt: nowIso(),
          version: nextVersion(suite),
        }
        await suites.put(next.id, next)
        updatedSuiteIds.push(next.id)
      }
      send(res, 200, { ok: true, memberId: params.memberId, enabled, updatedSuiteIds })
    },
  }),
])

export async function handleSuitesPlansRoutes(rc: RouteContext): Promise<boolean> {
  return dispatchSuitesPlansRoutes(rc)
}
