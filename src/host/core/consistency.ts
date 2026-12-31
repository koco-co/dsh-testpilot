/** 一致性巡检服务：清理悬空映射、修剪套件/计划无效引用、对账回收悬挂运行记录（#154）。 */

import type {
  AppScript,
  DependencyMappingRecord,
  Environment,
  Interface,
  Plan,
  Run,
  Scenario,
  Suite,
  WebScript,
} from '../../shared/entities.js'
import { nowIso } from './http.js'
import { isRunTerminalStatus, RUN_LEASE_MS } from './run-lifecycle.js'
import { planSuiteIds } from './suite-members.js'
import { collect, type KvTable } from './storage.js'

export interface ConsistencyReport {
  at: string
  trigger: 'startup' | 'scheduled' | 'manual'
  cleanedMappings: number
  prunedSuiteRefs: number
  updatedSuites: number
  disabledPlans: number
  checkedSuites: number
  checkedPlans: number
  reconciledRuns: number
}

export interface ConsistencyAuditorDeps {
  tableOf: <T>(name: string) => KvTable<T>
  activeRuns: ReadonlyMap<string, AbortController>
}

export function createConsistencyAuditor(deps: ConsistencyAuditorDeps) {
  let lastReport: ConsistencyReport | null = null

  const runConsistencyAudit = async (trigger: ConsistencyReport['trigger']): Promise<ConsistencyReport> => {
    const at = nowIso()
    const report: ConsistencyReport = {
      at,
      trigger,
      cleanedMappings: 0,
      prunedSuiteRefs: 0,
      updatedSuites: 0,
      disabledPlans: 0,
      checkedSuites: 0,
      checkedPlans: 0,
      reconciledRuns: 0,
    }
    const interfaces = deps.tableOf<Interface>('interfaces')
    const mappingTable = deps.tableOf<DependencyMappingRecord>('dependencymaps')
    for (const mapping of await collect(mappingTable)) {
      const [source, target] = await Promise.all([
        interfaces.get(mapping.sourceInterfaceId),
        interfaces.get(mapping.targetInterfaceId),
      ])
      if (!source || !target) {
        await mappingTable.delete?.(mapping.id)
        report.cleanedMappings += 1
      }
    }

    const [scenarioIds, webScriptIds, appScriptIds, suiteIds, environmentIds] = await Promise.all([
      collect(deps.tableOf<Scenario>('scenarios')).then((rows) => new Set(rows.map((item) => item.id))),
      collect(deps.tableOf<WebScript>('webscripts')).then((rows) => new Set(rows.map((item) => item.id))),
      collect(deps.tableOf<AppScript>('appscripts')).then((rows) => new Set(rows.map((item) => item.id))),
      collect(deps.tableOf<Suite>('suites')).then((rows) => new Set(rows.map((item) => item.id))),
      collect(deps.tableOf<Environment>('environments')).then((rows) => new Set(rows.map((item) => item.id))),
    ])

    const suites = deps.tableOf<Suite>('suites')
    for (const suite of await collect(suites)) {
      report.checkedSuites += 1
      const nextScenarioIds = suite.scenarioIds.filter((id) => scenarioIds.has(id))
      const nextWebScriptIds = suite.webScriptIds.filter((id) => webScriptIds.has(id))
      const nextAppScriptIds = suite.appScriptIds.filter((id) => appScriptIds.has(id))
      const pruned =
        suite.scenarioIds.length +
        suite.webScriptIds.length +
        suite.appScriptIds.length -
        nextScenarioIds.length -
        nextWebScriptIds.length -
        nextAppScriptIds.length
      if (pruned > 0) {
        report.prunedSuiteRefs += pruned
        report.updatedSuites += 1
        await suites.put(suite.id, {
          ...suite,
          scenarioIds: nextScenarioIds,
          webScriptIds: nextWebScriptIds,
          appScriptIds: nextAppScriptIds,
          updatedAt: at,
        })
      }
    }

    const plans = deps.tableOf<Plan>('plans')
    for (const plan of await collect(plans)) {
      report.checkedPlans += 1
      const referencedSuiteIds = planSuiteIds(plan)
      const missingSuites = referencedSuiteIds.filter((id) => !suiteIds.has(id))
      const remainingSuites = referencedSuiteIds.filter((id) => suiteIds.has(id))
      const missingEnvironment = Boolean(plan.environmentId && !environmentIds.has(plan.environmentId))
      if (missingSuites.length === 0 && !missingEnvironment) continue
      report.disabledPlans += 1
      await plans.put(plan.id, {
        ...plan,
        suiteIds: remainingSuites,
        suiteId: remainingSuites[0] ?? null,
        environmentId: missingEnvironment ? null : plan.environmentId,
        enabled: false,
        lastError:
          missingSuites.length > 0
            ? `关联套件不存在：${missingSuites.join('、')}`
            : `关联测试环境不存在：${plan.environmentId}`,
        updatedAt: at,
      })
    }

    const runsTable = deps.tableOf<Run>('runs')
    const nowMs = Date.now()
    for (const run of await collect(runsTable)) {
      if (run.status === 'queued' || run.status === 'running') {
        if (deps.activeRuns.has(run.id)) continue
        const lastBeatMs = Date.parse(run.heartbeatAt || run.updatedAt || run.startedAt || run.createdAt)
        const expired = trigger === 'startup' || !Number.isFinite(lastBeatMs) || nowMs - lastBeatMs > RUN_LEASE_MS
        if (!expired) continue
        await runsTable.put(run.id, {
          ...run,
          status: 'interrupted',
          error: '宿主重启导致中断',
          interruptedReason: trigger === 'startup' ? 'host_restart' : 'lease_expired',
          finishedAt: at,
          updatedAt: at,
        })
        report.reconciledRuns += 1
      } else if (isRunTerminalStatus(run.status) && !run.finishedAt) {
        await runsTable.put(run.id, {
          ...run,
          finishedAt: run.updatedAt || at,
        })
        report.reconciledRuns += 1
      }
    }

    lastReport = report
    return report
  }

  return {
    runConsistencyAudit,
    getLastReport: (): ConsistencyReport | null => lastReport,
  }
}
