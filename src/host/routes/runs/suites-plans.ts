/** Host 路由子模块：测试夹具、测试套件与定时执行计划 */
import {
  fixtureCreate,
  fixturePatch,
  planCreate,
  planPatch,
  suiteCreate,
  suitePatch,
  
  
  
  
  
  type AppProfile,
  
  type Fixture,
  type Plan,
  
  type Suite,
  type Run,
  
  
  
  
  type BatchRun } from "../../../shared/entities.js"
import { DEFAULT_PROJECT_ID,  HttpError, appProfileKeyPrefixes,  assertVersionMatch, createdByOf, errorText, formatZodIssue,  isAiOrCliRequest, nextVersion, nowIso, optionalPaginateItems,  readJson,  send,  unwrapSettingValue } from "../../core/http.js"
import { verifyPlanBinding } from "../../core/credentials.js"

import { recomputeCasesForRun } from "../../core/traceability.js"
import { collect,  nextEntityId } from "../../core/storage.js"
import type { RouteContext } from "../../core/route-context.js"

import { cronNext } from "../../core/cron.js"
import {  normalizeScenarioSteps } from "../../core/storage.js"

import { assertConfirmedSuiteScripts, createRunAppSuiteScripts } from "./shared.js"
export async function handleSuitesPlansRoutes(rc: RouteContext): Promise<boolean> {
  const { req, res, url, path, method,  activeProjectId, domain,    tableOf } = rc
  const {
       interfaces, environments,
     scenarios, runs, fixtures, suites, plans } = rc.tables
  const {
    
    
    runSuiteScenariosShared, runSuiteWebScriptsShared,
    schedulePlan, clearPlanTimer, planNextRunAt, planScheduleError } = rc.services
  const runSuiteScenarios = runSuiteScenariosShared
  const runAppSuiteScripts = createRunAppSuiteScripts(rc)
  /* ---------------- 测试夹具（v1.2） ---------------- */

  if (method === 'GET' && path === '/tp/api/fixtures') {
    const items = (await collect(fixtures)).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    send(res, 200, { ok: true, items, total: items.length })
    return true
  }

  if (method === 'POST' && path === '/tp/api/fixtures') {
    const input = fixtureCreate.safeParse(await readJson(req))
    if (!input.success) throw new HttpError(422, formatZodIssue(input.error.issues))
    const steps = await normalizeScenarioSteps(input.data.steps ?? [], (key) => Promise.resolve(interfaces.get(key)).then((v) => v ?? null))
    const afterSteps = await normalizeScenarioSteps(input.data.afterSteps ?? [], (key) => Promise.resolve(interfaces.get(key)).then((v) => v ?? null))
    const at = nowIso()
    const id = await nextEntityId(domain, DEFAULT_PROJECT_ID, 'fixture')
    const item: Fixture = {
      id,
      projectId: activeProjectId,
      name: input.data.name,
      description: input.data.description ?? '',
      before: input.data.before ?? '',
      after: input.data.after ?? '',
      steps,
      afterSteps,
      createdAt: at,
      updatedAt: at,
      createdBy: createdByOf(req),
    }
    await fixtures.put(id, item)
    send(res, 201, { ok: true, item })
    return true
  }

  if (method === 'PATCH' && /^\/tp\/api\/fixtures\/[^/]+$/.test(path)) {
    const id = decodeURIComponent(path.slice('/tp/api/fixtures/'.length))
    const current = (await fixtures.get(id)) ?? null
    if (!current) throw new HttpError(404, `测试夹具不存在：${id}`)
    const rawBody = (await readJson(req)) as Record<string, unknown>
    assertVersionMatch(current, rawBody?.expectedVersion ?? rawBody?.version)
    const input = fixturePatch.safeParse(rawBody)
    if (!input.success) throw new HttpError(422, formatZodIssue(input.error.issues))
    const steps =
      input.data.steps === undefined
        ? current.steps
        : await normalizeScenarioSteps(input.data.steps, (key) => Promise.resolve(interfaces.get(key)).then((v) => v ?? null))
    const afterSteps =
      input.data.afterSteps === undefined
        ? (current.afterSteps ?? [])
        : await normalizeScenarioSteps(input.data.afterSteps, (key) => Promise.resolve(interfaces.get(key)).then((v) => v ?? null))
    const item: Fixture = { ...current, ...input.data, steps, afterSteps, updatedAt: nowIso(), version: nextVersion(current) }
    await fixtures.put(id, item)
    send(res, 200, { ok: true, item })
    return true
  }

  if (method === 'DELETE' && /^\/tp\/api\/fixtures\/[^/]+$/.test(path)) {
    const id = decodeURIComponent(path.slice('/tp/api/fixtures/'.length))
    if (!(await fixtures.get(id))) throw new HttpError(404, `测试夹具不存在：${id}`)
    const referencing = (await collect(scenarios)).filter((scenario) => scenario.fixtureId === id)
    if (referencing.length > 0) {
      throw new HttpError(409, `测试夹具正被节点流引用：${referencing.map((scenario) => scenario.id).join('、')}，请先解除引用后再删除`)
    }
    await fixtures.delete?.(id)
    send(res, 200, { ok: true, id })
    return true
  }

  /* ---------------- 测试套件（v1.2）：组合节点流并执行 ---------------- */

  if (method === 'GET' && path === '/tp/api/suites') {
    const kindFilter = url.searchParams.get('kind')?.trim() ?? ''
    const kindSet = kindFilter ? new Set(kindFilter.split(',').map((s) => s.trim()).filter(Boolean)) : null
    const q = (url.searchParams.get('q') ?? '').trim().toLowerCase()
    const items = (await collect(suites))
      .filter((suite) => (!kindSet || kindSet.has(suite.kind)) && (!q || `${suite.id} ${suite.name} ${suite.description ?? ''}`.toLowerCase().includes(q)))
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    send(res, 200, { ok: true, ...optionalPaginateItems(items, url.searchParams) })
    return true
  }

  if (method === 'POST' && path === '/tp/api/suites') {
    const input = suiteCreate.safeParse(await readJson(req))
    if (!input.success) throw new HttpError(422, formatZodIssue(input.error.issues))
    const kind = input.data.kind ?? 'scenario'
    await assertConfirmedSuiteScripts(
      tableOf,
      kind,
      {
        scenarioIds: input.data.scenarioIds ?? [],
        webScriptIds: input.data.webScriptIds ?? [],
        appScriptIds: input.data.appScriptIds ?? [],
      },
      kind === 'app',
    )
    const at = nowIso()
    const id = await nextEntityId(domain, DEFAULT_PROJECT_ID, 'suite')
    const item: Suite = {
      id,
      projectId: activeProjectId,
      name: input.data.name,
      description: input.data.description ?? '',
      kind,
      scenarioIds: input.data.scenarioIds ?? [],
      webScriptIds: input.data.webScriptIds ?? [],
      ...(input.data.traceMode ? { traceMode: input.data.traceMode } : {}),
      ...(input.data.browsers && input.data.browsers.length > 0 ? { browsers: Array.from(new Set(input.data.browsers)) } : {}),
      appScriptIds: input.data.appScriptIds ?? [],
      retryCount: input.data.retryCount ?? 0,
      createdAt: at,
      updatedAt: at,
      createdBy: createdByOf(req),
      version: 1,
    }
    await suites.put(id, item)
    send(res, 201, { ok: true, item })
    return true
  }

  if (method === 'PATCH' && /^\/tp\/api\/suites\/[^/]+$/.test(path)) {
    const id = decodeURIComponent(path.slice('/tp/api/suites/'.length))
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
    await assertConfirmedSuiteScripts(
      tableOf,
      nextKind,
      { scenarioIds: nextScenarioIds, webScriptIds: nextWebScriptIds, appScriptIds: nextAppScriptIds },
      nextKind === 'app',
    )
    const { expectedVersion: _ev, ...patch } = input.data as typeof input.data & { expectedVersion?: number }
    const item: Suite = { ...current, ...patch, updatedAt: nowIso(), version: nextVersion(current) }
    await suites.put(id, item)
    send(res, 200, { ok: true, item })
    return true
  }

  if (method === 'DELETE' && /^\/tp\/api\/suites\/[^/]+$/.test(path)) {
    const id = decodeURIComponent(path.slice('/tp/api/suites/'.length))
    const current = (await suites.get(id)) ?? null
    if (!current) throw new HttpError(404, `测试套件不存在：${id}`)
    const referencingPlans = (await collect(plans)).filter((plan) => plan.suiteId === id)
    if (referencingPlans.length > 0) {
      throw new HttpError(409, `测试套件正被测试计划引用：${referencingPlans.map((plan) => plan.id).join('、')}，请先解除引用后再删除`)
    }
    await suites.delete?.(id)
    send(res, 200, { ok: true, id })
    return true
  }

  if (method === 'POST' && /^\/tp\/api\/suites\/[^/]+\/run$/.test(path)) {
    const id = decodeURIComponent(path.slice('/tp/api/suites/'.length, path.length - '/run'.length))
    const suite = (await suites.get(id)) ?? null
    if (!suite) throw new HttpError(404, `测试套件不存在：${id}`)
    await assertConfirmedSuiteScripts(tableOf, suite.kind, suite, true)
    const body = (await readJson(req).catch(() => ({}))) as {
      environmentId?: unknown
      variables?: unknown
      timeoutMs?: unknown
      deviceId?: unknown
      appiumUrl?: unknown
      appProfileId?: unknown
      credentialId?: unknown
      browsers?: unknown
    }
    const variables =
      body.variables && typeof body.variables === 'object' && !Array.isArray(body.variables)
        ? (body.variables as Record<string, string>)
        : undefined
    const timeoutMs = typeof body.timeoutMs === 'number' ? body.timeoutMs : undefined
    const maxRetries = Math.min(Math.max(suite.retryCount ?? 0, 0), 3)
    const batchStartAt = nowIso()
    const batchId = `BRUN-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
    const batchRunsTbl = tableOf<BatchRun>('batchruns')
    const executeWithRetry = async <T extends { runId: string; status: string; error?: string | null }>(
      scriptIds: string[],
      runOne: (scriptId: string) => Promise<T>,
    ): Promise<{ batchRun: BatchRun; results: Array<T & { retryCount: number; flaky: boolean }> }> => {
      const batch: BatchRun = {
        id: batchId,
        projectId: activeProjectId,
        kind: 'suite',
        scope: suite.kind,
        suiteId: suite.id,
        status: 'running',
        childRunIds: [],
        counts: { total: scriptIds.length, passed: 0, failed: 0, canceled: 0, interrupted: 0 },
        createdAt: batchStartAt,
        updatedAt: batchStartAt,
        finishedAt: null,
      }
      await batchRunsTbl.put(batch.id, batch)

      const finalResults: Array<T & { retryCount: number; flaky: boolean }> = []
      const childRunIds: string[] = []
      try {
        for (const scriptId of scriptIds) {
          let lastEntry: T | null = null
          let attemptsUsed = 0
          for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
            attemptsUsed = attempt
            const resItem = await runOne(scriptId)
            lastEntry = resItem
            childRunIds.push(resItem.runId)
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
            if (resItem.status === 'passed') break
          }
          if (lastEntry) {
            finalResults.push({
              ...lastEntry,
              retryCount: attemptsUsed,
              flaky: attemptsUsed > 0 && lastEntry.status === 'passed',
            })
          }
        }
      } catch (err) {
        const failedAt = nowIso()
        await batchRunsTbl.put(batch.id, {
          ...batch,
          childRunIds,
          counts: {
            total: scriptIds.length,
            passed: finalResults.filter((r) => r.status === 'passed').length,
            failed: Math.max(1, scriptIds.length - finalResults.filter((r) => r.status === 'passed').length),
            canceled: finalResults.filter((r) => r.status === 'canceled').length,
            interrupted: finalResults.filter((r) => r.status === 'interrupted').length,
          },
          status: 'failed',
          updatedAt: failedAt,
          finishedAt: failedAt,
        })
        throw err
      }

      const passed = finalResults.filter((r) => r.status === 'passed').length
      const failed = finalResults.filter((r) => r.status === 'failed' || r.status === 'error').length
      const canceled = finalResults.filter((r) => r.status === 'canceled').length
      const interrupted = finalResults.filter((r) => r.status === 'interrupted').length
      const finishedAt = nowIso()
      const finalBatch: BatchRun = {
        ...batch,
        childRunIds,
        counts: { total: finalResults.length, passed, failed, canceled, interrupted },
        status:
          failed > 0
            ? 'failed'
            : canceled === finalResults.length && finalResults.length > 0
              ? 'canceled'
              : canceled > 0 || interrupted > 0
                ? 'partial'
                : 'passed',
        updatedAt: finishedAt,
        finishedAt,
      }
      await batchRunsTbl.put(finalBatch.id, finalBatch)
      return { batchRun: finalBatch, results: finalResults }
    }

    if (suite.kind === 'app') {
      if (suite.appScriptIds.length === 0) throw new HttpError(422, '该测试套件还没有 APP 用例')
      const { batchRun, results } = await executeWithRetry(suite.appScriptIds, async (scriptId) => {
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
      })
      send(res, 200, { ok: true, suite, batchRun, results })
      return true
    }
    if (typeof body.environmentId !== 'string' || body.environmentId.length === 0) {
      throw new HttpError(400, '执行套件需要提供环境 environmentId')
    }
    if (suite.kind === 'web') {
      if (suite.webScriptIds.length === 0) throw new HttpError(422, '该测试套件还没有 Web 用例')
      const envId = body.environmentId
      const rawBrowsers = Array.isArray(body.browsers) ? body.browsers : suite.browsers
      const validBrowsers = (Array.isArray(rawBrowsers) ? rawBrowsers : [])
        .filter((b): b is 'chromium' | 'firefox' | 'webkit' => b === 'chromium' || b === 'firefox' || b === 'webkit')
      const browsers: Array<'chromium' | 'firefox' | 'webkit'> =
        validBrowsers.length > 0 ? Array.from(new Set(validBrowsers)) : ['chromium']
      const matrixTargets = browsers.flatMap((browser) => suite.webScriptIds.map((scriptId) => `${browser}::${scriptId}`))
      const { batchRun, results } = await executeWithRetry(matrixTargets, async (targetKey) => {
        const [browser, scriptId] = targetKey.split('::') as ['chromium' | 'firefox' | 'webkit', string]
        const list = await runSuiteWebScriptsShared([scriptId], envId, variables, timeoutMs, suite.projectId, {
          browser,
          traceMode: suite.traceMode,
        })
        return list[0]
      })
      send(res, 200, { ok: true, suite, browsers, batchRun, results })
      return true
    }
    if (suite.scenarioIds.length === 0) throw new HttpError(422, '该测试套件还没有节点流')
    const envId = body.environmentId
    const { batchRun, results } = await executeWithRetry(suite.scenarioIds, async (scriptId) => {
      const list = await runSuiteScenarios([scriptId], envId, variables, timeoutMs, suite.projectId)
      return list[0]
    })
    send(res, 200, { ok: true, suite, batchRun, results })
    return true
  }

  /* ---------------- 执行计划（v1.2）：保存套件与执行时间，支持立即执行 ---------------- */

  const assertNonProdAppSchedule = async (
    suiteId: string | null,
    environmentId: string | null,
    appProfileId: string | null | undefined,
  ): Promise<void> => {
    if (!suiteId) return
    const suite = (await suites.get(suiteId)) ?? null
    if (!suite || suite.kind !== 'app') return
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
        profile = unwrapSettingValue<AppProfile>(await domain.table<unknown>('settings').get(`${prefix}${trimmedProfileId}`)) ?? null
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
      if (profileKeyPrefixes.some((prefix) => k.startsWith(prefix)) && v && v.projectId === activeProjectId && v.envTag === 'prod') {
        throw new HttpError(403, `L2 安全红线：工作区存在 APP 生产环境档案「${v.name}」，APP 生产环境永久禁止定时执行计划`, 'APP_PROD_SCHEDULE_FORBIDDEN')
      }
    }
  }

  if (method === 'GET' && path === '/tp/api/plans') {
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
      items.push({
        ...currentPlan,
        nextRunAt: planNextRunAt(currentPlan)?.toISOString() ?? null,
        scheduleError: planScheduleError(currentPlan),
      })
    }
    send(res, 200, { ok: true, items, total: items.length })
    return true
  }

  if (method === 'POST' && path === '/tp/api/plans') {
    const input = planCreate.safeParse(await readJson(req))
    if (!input.success) throw new HttpError(422, formatZodIssue(input.error.issues))
    if (input.data.enabled === true && isAiOrCliRequest(req)) {
      throw new HttpError(403, 'L2 安全红线：禁止 AI 或命令行启用定时执行计划，请由人工在界面确认授权', 'L2_FORBIDDEN')
    }
    const at = nowIso()
    const id = await nextEntityId(domain, DEFAULT_PROJECT_ID, 'plan')
    const item: Plan = {
      id,
      projectId: activeProjectId,
      name: input.data.name,
      suiteId: input.data.suiteId ?? null,
      environmentId: input.data.environmentId ?? null,
      cron: input.data.cron ?? '0 9 * * 1-5',
      enabled: input.data.enabled ?? false,
      paused: false,
      authCredentialId: input.data.authCredentialId ?? null,
      appProfileId: input.data.appProfileId ?? null,
      deviceId: input.data.deviceId ?? null,
      concurrency: input.data.concurrency ?? 1,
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
      await assertNonProdAppSchedule(item.suiteId, item.environmentId, item.appProfileId)
      const auth = await verifyPlanBinding(domain, tableOf, activeProjectId, item)
      if (!auth.ok) {
        throw new HttpError(403, auth.reason, item.authCredentialId ? 'L2_CREDENTIAL_INVALID' : 'L2_CREDENTIAL_REQUIRED')
      }
    }
    await plans.put(id, item)
    schedulePlan(item)
    send(res, 201, {
      ok: true,
      item: {
        ...item,
        nextRunAt: planNextRunAt(item)?.toISOString() ?? null,
        scheduleError: planScheduleError(item),
      },
    })
    return true
  }

  if (method === 'PATCH' && /^\/tp\/api\/plans\/[^/]+$/.test(path)) {
    const id = decodeURIComponent(path.slice('/tp/api/plans/'.length))
    const current = (await plans.get(id)) ?? null
    if (!current) throw new HttpError(404, `执行计划不存在：${id}`)
    const input = planPatch.safeParse(await readJson(req))
    if (!input.success) throw new HttpError(422, formatZodIssue(input.error.issues))
    assertVersionMatch(current, input.data.expectedVersion)
    if (input.data.enabled === true && isAiOrCliRequest(req)) {
      throw new HttpError(403, 'L2 安全红线：禁止 AI 或命令行启用定时执行计划，请由人工在界面确认授权', 'L2_FORBIDDEN')
    }
    const { expectedVersion: _ev, ...patch } = input.data
    const item: Plan = { ...current, ...patch, updatedAt: nowIso(), version: nextVersion(current) }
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
      await assertNonProdAppSchedule(item.suiteId, item.environmentId, item.appProfileId)
      const auth = await verifyPlanBinding(domain, tableOf, activeProjectId, item)
      if (!auth.ok) {
        const pausedPlan: Plan = { ...item, enabled: false, paused: true, lastError: auth.reason }
        await plans.put(id, pausedPlan)
        clearPlanTimer(id)
        throw new HttpError(403, auth.reason, item.authCredentialId ? 'L2_CREDENTIAL_INVALID' : 'L2_CREDENTIAL_REQUIRED')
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
        ...item,
        nextRunAt: planNextRunAt(item)?.toISOString() ?? null,
        scheduleError: planScheduleError(item),
      },
    })
    return true
  }

  if (method === 'DELETE' && /^\/tp\/api\/plans\/[^/]+$/.test(path)) {
    const id = decodeURIComponent(path.slice('/tp/api/plans/'.length))
    const current = (await plans.get(id)) ?? null
    if (!current) throw new HttpError(404, `执行计划不存在：${id}`)
    clearPlanTimer(id)
    await plans.delete?.(id)
    send(res, 200, { ok: true })
    return true
  }

  if (method === 'POST' && /^\/tp\/api\/plans\/[^/]+\/run$/.test(path)) {
    const id = decodeURIComponent(path.slice('/tp/api/plans/'.length, path.length - '/run'.length))
    const plan = (await plans.get(id)) ?? null
    if (!plan) throw new HttpError(404, `执行计划不存在：${id}`)
    if (!plan.suiteId) throw new HttpError(422, '执行计划尚未绑定测试套件')
    const suite = (await suites.get(plan.suiteId)) ?? null
    if (!suite) throw new HttpError(404, `测试套件不存在：${plan.suiteId}`)
    await assertConfirmedSuiteScripts(tableOf, suite.kind, suite, true)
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
    if (suite.kind !== 'app' && !environmentId) throw new HttpError(400, '立即执行需要提供环境 environmentId')
    let results: Array<{ runId: string; status: string }>
    if (suite.kind === 'app') {
      if (suite.appScriptIds.length === 0) throw new HttpError(422, '绑定的测试套件还没有 APP 脚本')
      results = await runAppSuiteScripts(suite, {
        deviceId: typeof body.deviceId === 'string' ? body.deviceId : plan.deviceId ?? undefined,
        appiumUrl: typeof body.appiumUrl === 'string' ? body.appiumUrl : undefined,
        appProfileId: typeof body.appProfileId === 'string' ? body.appProfileId : undefined,
        credentialId: typeof body.credentialId === 'string' ? body.credentialId : undefined,
        timeoutMs: typeof body.timeoutMs === 'number' ? body.timeoutMs : undefined,
      })
    } else if (suite.kind === 'web') {
      if (suite.webScriptIds.length === 0) throw new HttpError(422, '绑定的测试套件还没有 Web 用例')
      results = await runSuiteWebScriptsShared(
        suite.webScriptIds,
        environmentId as string,
        undefined,
        typeof body.timeoutMs === 'number' ? body.timeoutMs : undefined,
        suite.projectId,
      )
    } else {
      if (suite.scenarioIds.length === 0) throw new HttpError(422, '绑定的测试套件还没有节点流')
      results = await runSuiteScenarios(
        suite.scenarioIds,
        environmentId as string,
        undefined,
        typeof body.timeoutMs === 'number' ? body.timeoutMs : undefined,
        suite.projectId,
      )
    }
    const updated: Plan = {
      ...plan,
      lastRunId: results.at(-1)?.runId ?? null,
      lastRunAt: nowIso(),
      lastError: null,
      updatedAt: nowIso(),
    }
    await plans.put(plan.id, updated)
    schedulePlan(updated)
    send(res, 200, { ok: true, plan: updated, results })
    return true
  }

  return false
}
