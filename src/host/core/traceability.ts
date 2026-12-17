/** 跨模块一对多关联、上游变更逐层传播与最新正式结果聚合回流（PRD 3.3）。 */

import type {
  AppScript,
  BusinessRule,
  Run,
  Scenario,
  TestCase,
  TestPoint,
  WebScript,
} from '../../shared/entities.js'
import { nowIso } from './http.js'
import { collect, type KvTable } from './storage.js'

type TableOfFn = <T>(name: string) => KvTable<T>

export type AggregatedCaseStatus = 'passed' | 'failed' | 'incomplete' | 'unlinked'

export interface LinkedScriptSummary {
  kind: 'scenario' | 'web' | 'app'
  id: string
  status: string
  syncStatus: string
  latestRunStatus: string | null
  triageConclusion: string | null
}

/** 计算单条功能用例的聚合验证状态（仅统计状态为 confirmed 的已确认关联脚本，跳过草稿试跑与已废弃脚本）。 */
export async function computeCaseAggregatedStatus(
  tableOf: TableOfFn,
  tc: TestCase,
): Promise<{ aggregatedStatus: AggregatedCaseStatus; scripts: LinkedScriptSummary[] }> {
  const [scenarios, webs, apps, runs] = await Promise.all([
    collect(tableOf<Scenario>('scenarios')),
    collect(tableOf<WebScript>('webscripts')),
    collect(tableOf<AppScript>('appscripts')),
    collect(tableOf<Run>('runs')),
  ])

  const scnIds = Array.from(new Set([...(tc.linkedScenarios ?? []), ...(tc.scenarioId ? [tc.scenarioId] : [])]))
  const webIds = Array.from(new Set([...(tc.linkedWebScripts ?? []), ...(tc.webScriptId ? [tc.webScriptId] : [])]))
  const appIds = Array.from(new Set([...(tc.linkedAppScripts ?? []), ...(tc.appScriptId ? [tc.appScriptId] : [])]))

  const latestFormalRunFor = (kind: 'scenario' | 'web' | 'app', id: string): Run | null => {
    let best: Run | null = null
    for (const r of runs) {
      const ext = r as Run & { isTrialRun?: boolean }
      if (ext.isTrialRun) continue
      const match =
        (kind === 'scenario' && r.request?.url === `scenario://${id}`) ||
        (kind === 'web' && r.request?.url === `web://${id}`) ||
        (kind === 'app' && r.request?.url === `app://${id}`)
      if (!match) continue
      if (!best || r.createdAt > best.createdAt) best = r
    }
    return best
  }

  const confirmedScripts: LinkedScriptSummary[] = []
  for (const id of scnIds) {
    const s = scenarios.find((item) => item.id === id) as (Scenario & { status?: string; syncStatus?: string }) | undefined
    if (!s || (s.status as string) === 'draft' || (s.status as string) === 'deprecated') continue
    const r = latestFormalRunFor('scenario', id)
    confirmedScripts.push({
      kind: 'scenario',
      id,
      status: s.status ?? 'confirmed',
      syncStatus: s.syncStatus ?? 'synced',
      latestRunStatus: r?.status ?? null,
      triageConclusion: (r as (Run & { triageConclusion?: string }) | null)?.triageConclusion ?? null,
    })
  }
  for (const id of webIds) {
    const w = webs.find((item) => item.id === id) as (WebScript & { status?: string; syncStatus?: string }) | undefined
    if (!w || w.status === 'draft' || w.status === 'deprecated') continue
    const r = latestFormalRunFor('web', id)
    confirmedScripts.push({
      kind: 'web',
      id,
      status: w.status ?? 'confirmed',
      syncStatus: w.syncStatus ?? 'synced',
      latestRunStatus: r?.status ?? null,
      triageConclusion: (r as (Run & { triageConclusion?: string }) | null)?.triageConclusion ?? null,
    })
  }
  for (const id of appIds) {
    const a = apps.find((item) => item.id === id) as (AppScript & { status?: string; syncStatus?: string }) | undefined
    if (!a || a.status === 'draft' || a.status === 'deprecated') continue
    const r = latestFormalRunFor('app', id)
    confirmedScripts.push({
      kind: 'app',
      id,
      status: a.status ?? 'confirmed',
      syncStatus: a.syncStatus ?? 'synced',
      latestRunStatus: r?.status ?? null,
      triageConclusion: (r as (Run & { triageConclusion?: string }) | null)?.triageConclusion ?? null,
    })
  }

  if (confirmedScripts.length === 0) {
    return { aggregatedStatus: 'unlinked', scripts: [] }
  }

  const hasNonFlakyFail = confirmedScripts.some(
    (s) => (s.latestRunStatus === 'failed' || s.latestRunStatus === 'error') && s.triageConclusion !== 'env_or_flaky',
  )
  if (hasNonFlakyFail) {
    return { aggregatedStatus: 'failed', scripts: confirmedScripts }
  }

  const tcExt = tc as TestCase & { pendingUpdate?: boolean }
  const incomplete =
    Boolean(tcExt.pendingUpdate) ||
    confirmedScripts.some(
      (s) =>
        s.latestRunStatus !== 'passed' ||
        s.triageConclusion === 'env_or_flaky' ||
        s.syncStatus === 'upstream_warning' ||
        s.syncStatus === 'pending_sync',
    )

  return {
    aggregatedStatus: incomplete ? 'incomplete' : 'passed',
    scripts: confirmedScripts,
  }
}

/** 需求修订确认后逐层传播「待更新」标记至业务规则、测试点与功能用例。 */
export async function propagateDocUpdate(tableOf: TableOfFn, docId: string): Promise<{ rules: number; testPoints: number; cases: number }> {
  const at = nowIso()
  const rulesTbl = tableOf<BusinessRule>('businessrules')
  const tpsTbl = tableOf<TestPoint>('testpoints')
  const casesTbl = tableOf<TestCase>('cases')

  let tpCount = 0
  const affectedTpIds = new Set<string>()
  const affectedModuleIds = new Set<string>()
  for (const tp of await collect(tpsTbl)) {
    if (tp.docId === docId) {
      affectedTpIds.add(tp.id)
      if (tp.moduleId) affectedModuleIds.add(tp.moduleId)
      await tpsTbl.put(tp.id, { ...tp, pendingUpdate: true, updatedAt: at } as TestPoint)
      tpCount += 1
    }
  }

  let ruleCount = 0
  for (const br of await collect(rulesTbl)) {
    const brDocId = (br as BusinessRule & { docId?: string | null }).docId
    if (brDocId === docId || (br.moduleId && affectedModuleIds.has(br.moduleId))) {
      await rulesTbl.put(br.id, { ...br, pendingUpdate: true, updatedAt: at } as BusinessRule)
      ruleCount += 1
    }
  }

  let caseCount = 0
  for (const tc of await collect(casesTbl)) {
    if ((tc.testPointId && affectedTpIds.has(tc.testPointId)) || (tc.moduleId && affectedModuleIds.has(tc.moduleId))) {
      const nextTc: TestCase = { ...tc, pendingUpdate: true, updatedAt: at }
      const agg = await computeCaseAggregatedStatus(tableOf, nextTc)
      await casesTbl.put(tc.id, { ...nextTc, aggregatedStatus: agg.aggregatedStatus })
      caseCount += 1
    }
  }

  return { rules: ruleCount, testPoints: tpCount, cases: caseCount }
}

export type ScriptSyncStatus = 'synced' | 'upstream_warning' | 'pending_sync' | 'upstream_deprecated'

/** 功能用例状态流转时，向已确认关联脚本传播 syncStatus（upstream_warning / pending_sync / upstream_deprecated）。 */
export async function propagateCaseSyncStatus(
  tableOf: TableOfFn,
  tc: TestCase,
  targetSyncStatus: ScriptSyncStatus,
  opts?: { onlyFrom?: ScriptSyncStatus },
): Promise<{ scenarios: number; webScripts: number; appScripts: number }> {
  const at = nowIso()
  const scnIds = Array.from(new Set([...(tc.linkedScenarios ?? []), ...(tc.scenarioId ? [tc.scenarioId] : [])]))
  const webIds = Array.from(new Set([...(tc.linkedWebScripts ?? []), ...(tc.webScriptId ? [tc.webScriptId] : [])]))
  const appIds = Array.from(new Set([...(tc.linkedAppScripts ?? []), ...(tc.appScriptId ? [tc.appScriptId] : [])]))

  let scenarios = 0
  const scnTbl = tableOf<Scenario>('scenarios')
  for (const id of scnIds) {
    const s = (await scnTbl.get(id)) as (Scenario & { syncStatus?: ScriptSyncStatus }) | undefined
    if (!s || s.status === 'draft' || s.status === 'deprecated') continue
    if (opts?.onlyFrom && s.syncStatus !== opts.onlyFrom) continue
    await scnTbl.put(id, { ...s, syncStatus: targetSyncStatus, updatedAt: at })
    scenarios += 1
  }

  let webScripts = 0
  const webTbl = tableOf<WebScript>('webscripts')
  for (const id of webIds) {
    const w = (await webTbl.get(id)) as (WebScript & { syncStatus?: ScriptSyncStatus }) | undefined
    if (!w || w.status === 'draft' || w.status === 'deprecated') continue
    if (opts?.onlyFrom && w.syncStatus !== opts.onlyFrom) continue
    await webTbl.put(id, { ...w, syncStatus: targetSyncStatus, updatedAt: at })
    webScripts += 1
  }

  let appScripts = 0
  const appTbl = tableOf<AppScript>('appscripts')
  for (const id of appIds) {
    const a = (await appTbl.get(id)) as (AppScript & { syncStatus?: ScriptSyncStatus }) | undefined
    if (!a || a.status === 'draft' || a.status === 'deprecated') continue
    if (opts?.onlyFrom && a.syncStatus !== opts.onlyFrom) continue
    await appTbl.put(id, {
      ...a,
      syncStatus: targetSyncStatus,
      meta: { ...a.meta, updatedAt: at },
    })
    appScripts += 1
  }

  return { scenarios, webScripts, appScripts }
}

/** 校验关联测试点或业务规则是否存在「待更新」阻断标记。返回阻断原因，null 表示放行。 */
export async function findPendingUpdateBlocker(
  tableOf: TableOfFn,
  refs: { testPointId?: string | null; moduleId?: string | null },
): Promise<string | null> {
  if (refs.testPointId) {
    const tp = await tableOf<TestPoint>('testpoints').get(refs.testPointId)
    if (tp?.pendingUpdate) {
      return `测试点 ${tp.id} 带有「待更新」标记，请先人工编辑确认或点击「确认无需修订（L2）」清除后再继续`
    }
    const modId = tp?.moduleId ?? refs.moduleId ?? null
    if (modId) {
      const rules = await collect(tableOf<BusinessRule>('businessrules'))
      const blockedRule = rules.find((br) => br.moduleId === modId && br.pendingUpdate)
      if (blockedRule) {
        return `所属模块关联业务规则 ${blockedRule.id} 带有「待更新」标记，请先人工编辑确认或点击「确认无需修订（L2）」清除后再继续`
      }
    }
  } else if (refs.moduleId) {
    const rules = await collect(tableOf<BusinessRule>('businessrules'))
    const blockedRule = rules.find((br) => br.moduleId === refs.moduleId && br.pendingUpdate)
    if (blockedRule) {
      return `所属模块业务规则 ${blockedRule.id} 带有「待更新」标记，请先人工编辑确认或点击「确认无需修订（L2）」清除后再继续`
    }
  }
  return null
}

/** 根据单条运行记录重算并持久化所有关联功能用例的聚合验证状态。 */
export async function recomputeCasesForRun(
  tableOf: TableOfFn,
  run: Run,
): Promise<Array<{ caseId: string; aggregatedStatus: AggregatedCaseStatus }>> {
  const url = run.request?.url ?? ''
  const scnId = url.startsWith('scenario://') ? url.slice('scenario://'.length) : null
  const webId = url.startsWith('web://') ? url.slice('web://'.length) : null
  const appId = url.startsWith('app://') ? url.slice('app://'.length) : null
  if (!scnId && !webId && !appId) return []

  const casesTbl = tableOf<TestCase>('cases')
  const allCases = await collect(casesTbl)
  const results: Array<{ caseId: string; aggregatedStatus: AggregatedCaseStatus }> = []
  const at = nowIso()

  for (const tc of allCases) {
    const linked =
      (scnId && (tc.scenarioId === scnId || (tc.linkedScenarios ?? []).includes(scnId))) ||
      (webId && (tc.webScriptId === webId || (tc.linkedWebScripts ?? []).includes(webId))) ||
      (appId && (tc.appScriptId === appId || (tc.linkedAppScripts ?? []).includes(appId)))
    if (!linked) continue
    const agg = await computeCaseAggregatedStatus(tableOf, tc)
    if (tc.aggregatedStatus !== agg.aggregatedStatus) {
      await casesTbl.put(tc.id, { ...tc, aggregatedStatus: agg.aggregatedStatus, updatedAt: at })
    }
    results.push({ caseId: tc.id, aggregatedStatus: agg.aggregatedStatus })
  }
  return results
}
