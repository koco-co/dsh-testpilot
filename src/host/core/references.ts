/** 强弱引用分级删除保护与弱引用历史标注（PRD 3.1）。 */

import type {
  AppScript,
  BusinessRule,
  Defect,
  PerfBaseline,
  PerfScenario,
  Plan,
  Run,
  Scenario,
  Suite,
  TestCase,
  TestPoint,
  WebScript,
} from '../../shared/entities.js'
import { HttpError, nowIso } from './http.js'
import { collect, type KvTable } from './storage.js'
import { planSuiteIds } from './suite-members.js'

type TableOfFn = <T>(name: string) => KvTable<T>

const CLOSED_DEFECT_STATUSES = new Set(['closed', 'rejected', 'duplicate', 'cannot_reproduce'])

function runMatchesAsset(run: Run, kind: 'scenario' | 'web' | 'app' | 'interface', assetId: string): boolean {
  const ext = run as Run & { scenarioId?: string | null; webScriptId?: string | null; appScriptId?: string | null }
  if (kind === 'interface') return run.interfaceId === assetId
  if (kind === 'scenario') return ext.scenarioId === assetId || run.request?.url === `scenario://${assetId}`
  if (kind === 'web') return ext.webScriptId === assetId || run.request?.url === `web://${assetId}`
  if (kind === 'app') return ext.appScriptId === assetId || run.request?.url === `app://${assetId}`
  return false
}

function defectMatchesAsset(d: Defect, kind: 'scenario' | 'web' | 'app', assetId: string): boolean {
  const ext = d as Defect & { scenarioId?: string | null }
  if (kind === 'scenario') return ext.scenarioId === assetId
  if (kind === 'web') return d.webScriptId === assetId
  if (kind === 'app') return d.appScriptId === assetId
  return false
}

/** 强引用校验：运行记录被任意缺陷（含已关闭）或性能基线引用时阻断删除。 */
export async function assertCanDeleteRun(tableOf: TableOfFn, runId: string): Promise<void> {
  const [defects, baselines] = await Promise.all([
    collect(tableOf<Defect>('defects')),
    collect(tableOf<PerfBaseline>('perfbaselines')),
  ])
  const refs: string[] = []
  for (const d of defects) {
    const retestIds = (d as Defect & { retestRunIds?: string[] }).retestRunIds ?? []
    if (d.runId === runId || retestIds.includes(runId)) {
      refs.push(`缺陷 ${d.id}（${d.title}）`)
    }
  }
  for (const b of baselines) {
    if (b.runId === runId) {
      refs.push(`性能基线 ${b.id}（场景 ${b.scenarioId}）`)
    }
  }
  if (refs.length > 0) {
    throw new HttpError(409, `运行记录 ${runId} 存在强引用，禁止删除：${refs.join('、')}`, 'STRONG_REFERENCE_BLOCKED')
  }
}

/**
 * 强引用校验：脚本/编排被套件、计划、压测场景或「未关闭缺陷」关联时阻断删除；
 * 仅被历史运行或已关闭缺陷关联属于弱引用，允许删除并标注。
 */
export async function assertCanDeleteAutomationAsset(
  tableOf: TableOfFn,
  kind: 'scenario' | 'web' | 'app',
  assetId: string,
): Promise<void> {
  const [suites, plans, perfScenarios, defects] = await Promise.all([
    collect(tableOf<Suite>('suites')),
    collect(tableOf<Plan>('plans')),
    collect(tableOf<PerfScenario>('perfscenarios')),
    collect(tableOf<Defect>('defects')),
  ])
  const refs: string[] = []
  for (const s of suites) {
    const hit =
      (kind === 'scenario' && s.scenarioIds.includes(assetId)) ||
      (kind === 'web' && s.webScriptIds.includes(assetId)) ||
      (kind === 'app' && s.appScriptIds.includes(assetId))
    if (hit) refs.push(`套件 ${s.id}（${s.name}）`)
  }
  for (const p of plans) {
    const referencedPlans = planSuiteIds(p)
    if (referencedPlans.length > 0 && referencedPlans.some((suiteId) => refs.some((r) => r.includes(suiteId)))) {
      refs.push(`执行计划 ${p.id}（${p.name}）`)
    }
  }
  if (kind === 'scenario') {
    for (const ps of perfScenarios) {
      if ((ps as PerfScenario & { scenarioId?: string | null }).scenarioId === assetId) {
        refs.push(`压测场景 ${ps.id}（${ps.name}）`)
      }
    }
  }
  for (const d of defects) {
    if (CLOSED_DEFECT_STATUSES.has(d.status)) continue
    if (defectMatchesAsset(d, kind, assetId)) refs.push(`未关闭缺陷 ${d.id}（${d.title}）`)
  }
  if (refs.length > 0) {
    throw new HttpError(
      409,
      `资产 ${assetId} 存在强引用，请先解除关联后再删除：${refs.join('、')}`,
      'STRONG_REFERENCE_BLOCKED',
    )
  }
}

/** 功能测试域下游强引用校验：文档→规则/测试点/用例，规则→测试点/用例，测试点→用例，用例→自动化脚本/未关闭缺陷。 */
export async function assertCanDeleteFunctionalAsset(
  tableOf: TableOfFn,
  kind: 'doc' | 'rule' | 'testpoint' | 'case',
  assetId: string,
): Promise<void> {
  const refs: string[] = []
  if (kind === 'doc') {
    const [rules, testpoints, cases] = await Promise.all([
      collect(tableOf<BusinessRule>('businessrules')),
      collect(tableOf<TestPoint>('testpoints')),
      collect(tableOf<TestCase>('cases')),
    ])
    for (const r of rules) if ((r as BusinessRule & { docId?: string }).docId === assetId) refs.push(`业务规则 ${r.id}`)
    for (const tp of testpoints) if (tp.docId === assetId) refs.push(`测试点 ${tp.id}`)
    for (const c of cases) if ((c as TestCase & { docId?: string }).docId === assetId) refs.push(`功能用例 ${c.id}`)
  } else if (kind === 'rule') {
    const [testpoints, cases] = await Promise.all([
      collect(tableOf<TestPoint>('testpoints')),
      collect(tableOf<TestCase>('cases')),
    ])
    for (const tp of testpoints) {
      if (
        (tp as TestPoint & { ruleId?: string; ruleIds?: string[] }).ruleId === assetId ||
        (tp as TestPoint & { ruleIds?: string[] }).ruleIds?.includes(assetId)
      ) {
        refs.push(`测试点 ${tp.id}`)
      }
    }
    for (const c of cases) {
      if (
        (c as TestCase & { ruleId?: string; ruleIds?: string[] }).ruleId === assetId ||
        (c as TestCase & { ruleIds?: string[] }).ruleIds?.includes(assetId)
      ) {
        refs.push(`功能用例 ${c.id}`)
      }
    }
  } else if (kind === 'testpoint') {
    const cases = await collect(tableOf<TestCase>('cases'))
    for (const c of cases) {
      if (c.testPointId === assetId || (c as TestCase & { testPointIds?: string[] }).testPointIds?.includes(assetId)) {
        refs.push(`功能用例 ${c.id}`)
      }
    }
  } else if (kind === 'case') {
    const [tc, scenarios, webScripts, appScripts, defects] = await Promise.all([
      tableOf<TestCase>('cases').get(assetId),
      collect(tableOf<Scenario>('scenarios')),
      collect(tableOf<WebScript>('webscripts')),
      collect(tableOf<AppScript>('appscripts')),
      collect(tableOf<Defect>('defects')),
    ])
    const existingScnIds = new Set(scenarios.map((s) => s.id))
    const existingWebIds = new Set(webScripts.map((w) => w.id))
    const existingAppIds = new Set(appScripts.map((a) => a.id))
    const linkedScns = Array.from(new Set([...(tc?.linkedScenarios ?? []), ...(tc?.scenarioId ? [tc.scenarioId] : [])]))
    for (const sid of linkedScns) if (existingScnIds.has(sid)) refs.push(`接口场景 ${sid}`)
    const linkedWebs = Array.from(
      new Set([...(tc?.linkedWebScripts ?? []), ...(tc?.webScriptId ? [tc.webScriptId] : [])]),
    )
    for (const wid of linkedWebs) if (existingWebIds.has(wid)) refs.push(`Web 脚本 ${wid}`)
    const linkedApps = Array.from(
      new Set([...(tc?.linkedAppScripts ?? []), ...(tc?.appScriptId ? [tc.appScriptId] : [])]),
    )
    for (const aid of linkedApps) if (existingAppIds.has(aid)) refs.push(`APP 脚本 ${aid}`)
    for (const w of webScripts)
      if (w.sourceCaseId === assetId && !linkedWebs.includes(w.id)) refs.push(`Web 脚本 ${w.id}`)
    for (const a of appScripts)
      if (a.sourceCaseId === assetId && !linkedApps.includes(a.id)) refs.push(`APP 脚本 ${a.id}`)
    for (const d of defects) {
      if (CLOSED_DEFECT_STATUSES.has(d.status)) continue
      if (d.caseIds?.includes(assetId) || (d as Defect & { caseId?: string }).caseId === assetId)
        refs.push(`未关闭缺陷 ${d.id}`)
    }
  }
  if (refs.length > 0) {
    throw new HttpError(
      409,
      `资产 ${assetId} 存在下游强引用，请先解除关联后再删除：${refs.join('、')}`,
      'STRONG_REFERENCE_BLOCKED',
    )
  }
}

/** 弱引用删除后：在历史运行记录与已关闭缺陷中保留原编号并标注「资产已删除」/「脚本已删除，复测不可用」。 */
export async function markDeletedAssetReferences(
  tableOf: TableOfFn,
  kind: 'scenario' | 'web' | 'app' | 'interface',
  assetId: string,
): Promise<void> {
  const at = nowIso()
  const runsTable = tableOf<Run>('runs')
  for (const run of await collect(runsTable)) {
    if (!runMatchesAsset(run, kind, assetId)) continue
    await runsTable.put(run.id, {
      ...run,
      assetDeleted: true,
      assetDeletedLabel: '资产已删除',
      updatedAt: at,
    } as Run)
  }

  if (kind !== 'interface') {
    const defectsTable = tableOf<Defect>('defects')
    for (const d of await collect(defectsTable)) {
      if (!CLOSED_DEFECT_STATUSES.has(d.status)) continue
      if (!defectMatchesAsset(d, kind, assetId)) continue
      const tag = '脚本已删除，复测不可用'
      if (!d.actual.includes(tag)) {
        await defectsTable.put(d.id, {
          ...d,
          actual: d.actual ? `${d.actual}\n[${tag}]` : `[${tag}]`,
          updatedAt: at,
        })
      }
    }
  }
}

/** 计算运行记录保留期自动清理的四类永久豁免集合（PRD 3.1）。 */
export async function collectExemptRunIds(tableOf: TableOfFn): Promise<Set<string>> {
  const exempt = new Set<string>()
  const [baselines, defects, scenarios, webScripts, appScripts, runs] = await Promise.all([
    collect(tableOf<PerfBaseline>('perfbaselines')),
    collect(tableOf<Defect>('defects')),
    collect(tableOf<Scenario>('scenarios')),
    collect(tableOf<WebScript>('webscripts')),
    collect(tableOf<AppScript>('appscripts')),
    collect(tableOf<Run>('runs')),
  ])

  for (const b of baselines) exempt.add(b.runId)

  for (const d of defects) {
    if (d.runId) exempt.add(d.runId)
    const retests = (d as Defect & { retestRunIds?: string[] }).retestRunIds ?? []
    for (const rid of retests) exempt.add(rid)
  }

  const confirmedScenarios = new Set(scenarios.filter((s) => s.status === 'confirmed').map((s) => s.id))
  const confirmedWeb = new Set(webScripts.filter((s) => (s.status ?? 'confirmed') === 'confirmed').map((s) => s.id))
  const confirmedApp = new Set(appScripts.filter((s) => (s.status ?? 'confirmed') === 'confirmed').map((s) => s.id))

  const latestByAsset = new Map<string, Run>()
  for (const run of runs) {
    const ext = run as Run & {
      isTrialRun?: boolean
      scenarioId?: string | null
      webScriptId?: string | null
      appScriptId?: string | null
    }
    if (ext.isTrialRun) continue
    let key = ''
    const scnId =
      ext.scenarioId ??
      (run.request?.url?.startsWith('scenario://') ? run.request.url.slice('scenario://'.length) : null)
    const webId =
      ext.webScriptId ?? (run.request?.url?.startsWith('web://') ? run.request.url.slice('web://'.length) : null)
    const appId =
      ext.appScriptId ?? (run.request?.url?.startsWith('app://') ? run.request.url.slice('app://'.length) : null)
    if (scnId && confirmedScenarios.has(scnId)) key = `scn:${scnId}`
    else if (webId && confirmedWeb.has(webId)) key = `web:${webId}`
    else if (appId && confirmedApp.has(appId)) key = `app:${appId}`
    if (!key) continue
    const prev = latestByAsset.get(key)
    if (!prev || run.createdAt > prev.createdAt) latestByAsset.set(key, run)
  }
  for (const run of latestByAsset.values()) exempt.add(run.id)

  return exempt
}
