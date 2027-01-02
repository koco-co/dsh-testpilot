/** 套件成员可执行性检查：统一套件编排、手工执行、立即运行与定时调度的过滤规则。 */
import type { AppScript, Scenario, Suite, WebScript } from '../../shared/entities.js'

export type SuiteMemberState = 'runnable' | 'disabled' | 'missing' | 'unconfirmed'

export interface InspectedSuiteMember {
  id: string
  title: string
  kind: Suite['kind']
  status: SuiteMemberState
}

export function normalizePlanSuiteIds(ids: Array<string | null | undefined>): string[] {
  return Array.from(new Set(ids.filter((id): id is string => typeof id === 'string' && id.length > 0)))
}

export function planSuiteIds(plan: { suiteId?: string | null; suiteIds?: string[] | null }): string[] {
  const list =
    Array.isArray(plan.suiteIds) && plan.suiteIds.length > 0 ? plan.suiteIds : plan.suiteId ? [plan.suiteId] : []
  return normalizePlanSuiteIds(list)
}

type TableGetter = <T>(name: string) => {
  get: (id: string) => Promise<T | null | undefined>
}

export async function inspectSuiteMembers(
  tableOf: TableGetter,
  suite: Pick<Suite, 'kind' | 'scenarioIds' | 'webScriptIds' | 'appScriptIds' | 'disabledIds'>,
): Promise<InspectedSuiteMember[]> {
  const kind: Suite['kind'] = suite.kind === 'web' ? 'web' : suite.kind === 'app' ? 'app' : 'scenario'
  const ids = kind === 'web' ? suite.webScriptIds : kind === 'app' ? suite.appScriptIds : suite.scenarioIds
  const disabled = new Set(suite.disabledIds ?? [])
  const members: InspectedSuiteMember[] = []
  for (const id of ids) {
    let title = id
    let exists = false
    let confirmed = false
    if (kind === 'web') {
      const script = (await tableOf<WebScript>('webscripts').get(id)) ?? null
      if (script) {
        title = script.name || id
        exists = true
        confirmed = !script.deletedAt && (script.status ?? 'confirmed') === 'confirmed'
      }
    } else if (kind === 'app') {
      const script = (await tableOf<AppScript>('appscripts').get(id)) ?? null
      if (script) {
        title = script.name || id
        exists = true
        confirmed = (script.status ?? 'confirmed') === 'confirmed'
      }
    } else {
      const scenario = (await tableOf<Scenario>('scenarios').get(id)) ?? null
      if (scenario) {
        title = scenario.name || id
        exists = true
        confirmed = scenario.status === 'confirmed'
      }
    }
    const status: SuiteMemberState = !exists
      ? 'missing'
      : disabled.has(id)
        ? 'disabled'
        : confirmed
          ? 'runnable'
          : 'unconfirmed'
    members.push({ id, title: title.slice(0, 200), kind, status })
  }
  return members
}

export function suiteSkippedSummary(members: InspectedSuiteMember[]): string {
  const count = (status: SuiteMemberState): number => members.filter((item) => item.status === status).length
  return `跳过停用 ${count('disabled')}、缺失 ${count('missing')}、未确认 ${count('unconfirmed')}`
}
