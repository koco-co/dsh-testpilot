/** 进程内定时计划调度器：覆盖套件执行计划（v1.2.1）与压测定时计划（v1.13）。 */

import type { PerfPlan, PerfResult, PerfScenario, Plan, Run, Suite } from '../../shared/entities.js'
import { cronNext } from './cron.js'
import { DEFAULT_PROJECT_ID, errorText, HttpError, nowIso } from './http.js'
import { inspectSuiteMembers, suiteSkippedSummary } from './suite-members.js'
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
    if (!plan.suiteId) return '尚未绑定测试套件'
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
        const suite = plan.suiteId ? ((await deps.tableOf<Suite>('suites').get(plan.suiteId)) ?? null) : null
        if (!suite) throw new HttpError(422, `测试套件不存在：${plan.suiteId}`)
        const inspectedMembers = await inspectSuiteMembers(deps.tableOf, suite)
        const runnableIds = inspectedMembers.filter((member) => member.status === 'runnable').map((member) => member.id)
        let lastRunId: string | null = null
        if (suite.kind === 'web') {
          if (suite.webScriptIds.length === 0) throw new HttpError(422, '绑定的测试套件还没有 Web 用例')
          if (runnableIds.length === 0) {
            throw new HttpError(422, `绑定的 Web 测试套件没有可执行用例（${suiteSkippedSummary(inspectedMembers)}）`)
          }
          if (!plan.environmentId) throw new HttpError(422, 'Web 套件计划需要绑定测试环境')
          const webResults = await deps.runSuiteWebScriptsShared(
            runnableIds,
            plan.environmentId,
            undefined,
            undefined,
            suite.projectId,
          )
          lastRunId = webResults.at(-1)?.runId ?? null
        } else {
          if (suite.scenarioIds.length === 0) throw new HttpError(422, '绑定的测试套件还没有节点流')
          if (runnableIds.length === 0) {
            throw new HttpError(422, `绑定的测试套件没有可执行节点流（${suiteSkippedSummary(inspectedMembers)}）`)
          }
          const results = await deps.runSuiteScenariosShared(
            runnableIds,
            plan.environmentId as string,
            undefined,
            undefined,
            suite.projectId,
          )
          lastRunId = results.at(-1)?.runId ?? null
        }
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
