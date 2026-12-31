/** 进程内定时计划调度器：覆盖套件执行计划（v1.2.1）与压测定时计划（v1.13）。 */

import type { BatchRun, PerfPlan, PerfResult, PerfScenario, Plan, Run, Suite } from '../../shared/entities.js'
import { cronNext } from './cron.js'
import { DEFAULT_PROJECT_ID, errorText, HttpError, nowIso } from './http.js'
import { inspectSuiteMembers, planSuiteIds, suiteSkippedSummary } from './suite-members.js'
import { collect, type Domain, type KvTable } from './storage.js'

const MAX_PLAN_TIMER_DELAY = 24 * 60 * 60 * 1000

export interface SchedulerDeps {
  getDomain: () => Domain | null
  tableOf: <T>(name: string) => KvTable<T>
  runSuiteScenariosShared: (
    scenarioIds: string[],
    environmentId: string,
    variables: Record<string, string> | undefined,
    timeoutMs: number | undefined,
    workspaceId: string,
  ) => Promise<Array<{ scenarioId: string; runId: string; status: string }>>
  runSuiteWebScriptsShared: (
    webScriptIds: string[],
    environmentId: string,
    variables: Record<string, string> | undefined,
    timeoutMs: number | undefined,
    workspaceId: string,
  ) => Promise<Array<{ scriptId: string; runId: string; status: string }>>
  runAppSuiteScripts?: (
    suite: Suite,
    opts: {
      deviceId?: string
      appiumUrl?: string
      appProfileId?: string
      credentialId?: string
      variables?: Record<string, string>
      timeoutMs?: number
    },
  ) => Promise<Array<{ scriptId: string; runId: string; status: string; error?: string | null }>>
  runPerfScenarioShared: (
    scenario: PerfScenario,
    workspaceId?: string,
    signal?: AbortSignal,
    existingRunId?: string,
  ) => Promise<{ run: Run; result: PerfResult }>
  verifyPlanAuth?: (plan: Plan) => Promise<{ ok: true } | { ok: false; reason: string }>
  verifyPerfPlanAuth?: (plan: PerfPlan) => Promise<{ ok: true } | { ok: false; reason: string }>
}

export function createSchedulers(deps: SchedulerDeps) {
  const planTimers = new Map<string, ReturnType<typeof setTimeout>>()
  const perfPlanTimers = new Map<string, ReturnType<typeof setTimeout>>()

  const planScheduleError = (plan: Plan): string | null => {
    if (!plan.enabled) return null
    if (planSuiteIds(plan).length === 0) return '尚未绑定测试套件'
    if (!plan.environmentId) return '尚未选择执行环境'
    try {
      cronNext(plan.cron)
      return null
    } catch (error) {
      return errorText(error)
    }
  }

  const planNextRunAt = (plan: Plan): Date | null => {
    if (!plan.enabled) return null
    if (planScheduleError(plan)) return null
    try {
      return cronNext(plan.cron)
    } catch {
      return null
    }
  }

  const clearPlanTimer = (planId: string): void => {
    const timer = planTimers.get(planId)
    if (timer) {
      clearTimeout(timer)
      planTimers.delete(planId)
    }
  }

  const schedulePlan = (plan: Plan): void => {
    clearPlanTimer(plan.id)
    const nextAt = planNextRunAt(plan)
    if (!nextAt) return
    const targetAtMs = nextAt.getTime()
    const delay = Math.max(1_000, Math.min(targetAtMs - Date.now(), MAX_PLAN_TIMER_DELAY))
    const timer = setTimeout(() => {
      void tickPlan(plan.id, targetAtMs)
    }, delay)
    timer.unref?.()
    planTimers.set(plan.id, timer)
  }

  const tickPlan = async (planId: string, targetAtMs: number): Promise<void> => {
    planTimers.delete(planId)
    try {
      const plan = (await deps.tableOf<Plan>('plans').get(planId)) ?? null
      if (!plan || !plan.enabled) return
      const error = planScheduleError(plan)
      if (error) {
        await deps.tableOf<Plan>('plans').put(planId, { ...plan, lastError: error, updatedAt: nowIso() })
        return
      }
      if (Date.now() + 2_000 < targetAtMs) {
        schedulePlan(plan)
        return
      }
      if (deps.verifyPlanAuth) {
        const auth = await deps.verifyPlanAuth(plan)
        if (!auth.ok) {
          await deps.tableOf<Plan>('plans').put(planId, {
            ...plan,
            enabled: false,
            paused: true,
            lastError: auth.reason,
            updatedAt: nowIso(),
          })
          return
        }
      }
      try {
        const selectedSuiteIds = planSuiteIds(plan)
        if (selectedSuiteIds.length === 0) throw new HttpError(422, '执行计划尚未绑定测试套件')
        const suites: Suite[] = []
        for (const suiteId of selectedSuiteIds) {
          const suite = (await deps.tableOf<Suite>('suites').get(suiteId)) ?? null
          if (!suite) throw new HttpError(422, `测试套件不存在：${suiteId}`)
          suites.push(suite)
        }
        const firstSuite = suites[0]
        if (suites.some((item) => item.kind !== firstSuite.kind)) {
          throw new HttpError(422, '同一执行计划只能绑定同类型测试套件')
        }
        const inspected = []
        for (const suite of suites) {
          inspected.push(...(await inspectSuiteMembers(deps.tableOf, suite)))
        }
        const mergedMembers = new Map<string, (typeof inspected)[number]>()
        for (const member of inspected) {
          const existing = mergedMembers.get(member.id)
          if (!existing || (member.status === 'runnable' && existing.status !== 'runnable')) {
            mergedMembers.set(member.id, member)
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
        let lastRunId: string | null = null
        let results: Array<{ runId: string; status: string }> = []
        if (firstSuite.kind === 'web') {
          if (suites.some((suite) => suite.webScriptIds.length === 0)) {
            throw new HttpError(422, '绑定的测试套件还没有 Web 用例')
          }
          if (runnableIds.length === 0) {
            throw new HttpError(422, `绑定的 Web 测试套件没有可执行用例（${suiteSkippedSummary(inspected)}）`)
          }
          if (!plan.environmentId) throw new HttpError(422, 'Web 套件计划需要绑定测试环境')
          results = await deps.runSuiteWebScriptsShared(
            runnableIds,
            plan.environmentId,
            undefined,
            undefined,
            firstSuite.projectId,
          )
        } else if (firstSuite.kind === 'app') {
          if (suites.some((suite) => suite.appScriptIds.length === 0)) {
            throw new HttpError(422, '绑定的测试套件还没有 APP 用例')
          }
          if (runnableIds.length === 0) {
            throw new HttpError(422, `绑定的 APP 测试套件没有可执行用例（${suiteSkippedSummary(inspected)}）`)
          }
          if (!deps.runAppSuiteScripts) throw new HttpError(503, '当前宿主未就绪 APP 定时执行能力')
          results = await deps.runAppSuiteScripts(
            { ...firstSuite, appScriptIds: runnableIds },
            {
              appProfileId: plan.appProfileId ?? undefined,
              deviceId: plan.deviceId ?? undefined,
              credentialId: plan.authCredentialId ?? undefined,
            },
          )
        } else {
          if (suites.some((suite) => suite.scenarioIds.length === 0)) {
            throw new HttpError(422, '绑定的测试套件还没有节点流')
          }
          if (runnableIds.length === 0) {
            throw new HttpError(422, `绑定的测试套件没有可执行节点流（${suiteSkippedSummary(inspected)}）`)
          }
          if (!plan.environmentId) throw new HttpError(422, '套件计划需要绑定测试环境')
          results = await deps.runSuiteScenariosShared(
            runnableIds,
            plan.environmentId,
            undefined,
            undefined,
            firstSuite.projectId,
          )
        }
        lastRunId = results.at(-1)?.runId ?? null
        const finishedAt = nowIso()
        const passed = results.filter((result) => result.status === 'passed').length
        const failed = results.filter((result) => result.status === 'failed' || result.status === 'error').length
        const canceled = results.filter((result) => result.status === 'canceled').length
        const interrupted = results.filter((result) => result.status === 'interrupted').length
        const batchStatus: BatchRun['status'] =
          failed > 0 ? 'failed' : canceled + interrupted > 0 ? 'partial' : 'passed'
        const batchRun: BatchRun = {
          id: `BRUN-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          projectId: firstSuite.projectId,
          kind: 'suite',
          scope: firstSuite.kind,
          planId,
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
        await deps.tableOf<BatchRun>('batchruns').put(batchRun.id, batchRun)
        await deps.tableOf<Plan>('plans').put(planId, {
          ...plan,
          lastRunId,
          lastRunAt: nowIso(),
          lastError: null,
          updatedAt: nowIso(),
        })
      } catch (tickError) {
        await deps.tableOf<Plan>('plans').put(planId, {
          ...plan,
          lastRunAt: nowIso(),
          lastError: errorText(tickError),
          updatedAt: nowIso(),
        })
      }
      const fresh = (await deps.tableOf<Plan>('plans').get(planId)) ?? null
      if (fresh) schedulePlan(fresh)
    } catch (outerError) {
      console.warn('[dsh-testpilot] tickPlan 调度异常:', errorText(outerError))
    }
  }

  const perfPlanScheduleError = (plan: PerfPlan): string | null => {
    if (!plan.enabled) return null
    if (!plan.scenarioId) return '尚未绑定压测场景'
    try {
      cronNext(plan.cron)
      return null
    } catch (error) {
      return errorText(error)
    }
  }

  const perfPlanNextRunAt = (plan: PerfPlan): Date | null => {
    if (!plan.enabled) return null
    if (perfPlanScheduleError(plan)) return null
    try {
      return cronNext(plan.cron)
    } catch {
      return null
    }
  }

  const clearPerfPlanTimer = (planId: string): void => {
    const timer = perfPlanTimers.get(planId)
    if (timer) {
      clearTimeout(timer)
      perfPlanTimers.delete(planId)
    }
  }

  const schedulePerfPlan = (plan: PerfPlan): void => {
    clearPerfPlanTimer(plan.id)
    const nextAt = perfPlanNextRunAt(plan)
    if (!nextAt) return
    const targetAtMs = nextAt.getTime()
    const delay = Math.max(1_000, Math.min(targetAtMs - Date.now(), MAX_PLAN_TIMER_DELAY))
    const timer = setTimeout(() => {
      void tickPerfPlan(plan.id, targetAtMs)
    }, delay)
    timer.unref?.()
    perfPlanTimers.set(plan.id, timer)
  }

  const tickPerfPlan = async (planId: string, targetAtMs: number): Promise<void> => {
    perfPlanTimers.delete(planId)
    try {
      const plan = (await deps.tableOf<PerfPlan>('perfplans').get(planId)) ?? null
      if (!plan || !plan.enabled) return
      const error = perfPlanScheduleError(plan)
      if (error) {
        await deps.tableOf<PerfPlan>('perfplans').put(planId, { ...plan, lastError: error, updatedAt: nowIso() })
        return
      }
      if (Date.now() + 2_000 < targetAtMs) {
        schedulePerfPlan(plan)
        return
      }
      if (deps.verifyPerfPlanAuth) {
        const auth = await deps.verifyPerfPlanAuth(plan)
        if (!auth.ok) {
          await deps.tableOf<PerfPlan>('perfplans').put(planId, {
            ...plan,
            enabled: false,
            paused: true,
            lastError: auth.reason,
            updatedAt: nowIso(),
          })
          return
        }
      }
      try {
        const scenario = (await deps.tableOf<PerfScenario>('perfscenarios').get(plan.scenarioId)) ?? null
        if (!scenario) throw new HttpError(422, `压测场景不存在：${plan.scenarioId}`)
        if (scenario.status === 'draft') throw new HttpError(422, `压测场景 ${scenario.id} 为草稿，确认后才能执行计划`)
        const executed = await deps.runPerfScenarioShared(scenario, plan.projectId || DEFAULT_PROJECT_ID)
        await deps.tableOf<PerfPlan>('perfplans').put(planId, {
          ...plan,
          lastRunId: executed.run.id,
          lastRunAt: nowIso(),
          lastError: null,
          updatedAt: nowIso(),
        })
      } catch (tickError) {
        await deps.tableOf<PerfPlan>('perfplans').put(planId, {
          ...plan,
          lastRunAt: nowIso(),
          lastError: errorText(tickError),
          updatedAt: nowIso(),
        })
      }
      const fresh = (await deps.tableOf<PerfPlan>('perfplans').get(planId)) ?? null
      if (fresh) schedulePerfPlan(fresh)
    } catch (outerError) {
      console.warn('[dsh-testpilot] tickPerfPlan 调度异常:', errorText(outerError))
    }
  }

  const startScheduler = async (): Promise<void> => {
    if (!deps.getDomain()) return
    for (const plan of await collect(deps.tableOf<Plan>('plans'))) {
      if (plan.enabled) schedulePlan(plan)
    }
    for (const plan of await collect(deps.tableOf<PerfPlan>('perfplans'))) {
      if (plan.enabled) schedulePerfPlan(plan)
    }
  }

  const clearAllTimers = (): void => {
    for (const planId of [...planTimers.keys()]) clearPlanTimer(planId)
    for (const planId of [...perfPlanTimers.keys()]) clearPerfPlanTimer(planId)
  }

  const getSchedulerInfo = (): { scheduledTimers: number } => ({
    scheduledTimers: planTimers.size + perfPlanTimers.size,
  })

  return {
    planScheduleError,
    planNextRunAt,
    clearPlanTimer,
    schedulePlan,
    perfPlanScheduleError,
    perfPlanNextRunAt,
    clearPerfPlanTimer,
    schedulePerfPlan,
    startScheduler,
    clearAllTimers,
    getSchedulerInfo,
  }
}
