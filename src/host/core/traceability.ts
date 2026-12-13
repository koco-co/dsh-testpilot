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
  for (const tp of await collect(tpsTbl)) {
    if (tp.docId === docId) {
      affectedTpIds.add(tp.id)
      await tpsTbl.put(tp.id, { ...tp, pendingUpdate: true, updatedAt: at } as TestPoint)
      tpCount += 1
    }
  }

  let ruleCount = 0
  for (const br of await collect(rulesTbl)) {
    if ((br as BusinessRule & { docId?: string }).docId === docId) {
      await rulesTbl.put(br.id, { ...br, pendingUpdate: true, updatedAt: at } as BusinessRule)
      ruleCount += 1
    }
  }

  let caseCount = 0
  for (const tc of await collect(casesTbl)) {
    if (tc.testPointId && affectedTpIds.has(tc.testPointId)) {
      await casesTbl.put(tc.id, { ...tc, pendingUpdate: true, updatedAt: at })
      caseCount += 1
    }
  }

  return { rules: ruleCount, testPoints: tpCount, cases: caseCount }
}
