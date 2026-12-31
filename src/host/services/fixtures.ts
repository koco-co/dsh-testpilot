/** 公共夹具引用图与状态校验（A13）。 */
import type { Environment, Fixture, Scenario, ScenarioStep } from '../../shared/entities.js'
import { HttpError } from '../core/http.js'

export type FixtureGraphNode = Pick<Fixture, 'id' | 'steps' | 'afterSteps'> & { status?: Fixture['status'] }

export function fixtureStatus(fixture: { status?: Fixture['status'] | null }): 'draft' | 'confirmed' {
  return fixture.status === 'draft' ? 'draft' : 'confirmed'
}

export function fixtureOutputs(fixture: Partial<Pick<Fixture, 'outputs'>>): string[] {
  return Array.isArray(fixture.outputs) ? fixture.outputs : []
}

/** 提取步骤中的夹具引用 ID（保留首次出现顺序，含禁用步骤以维持引用保护）。 */
export function fixtureReferencesInSteps(steps: readonly ScenarioStep[] | undefined): string[] {
  const ids: string[] = []
  for (const step of steps ?? []) {
    if (step.kind !== 'fixture_ref' || !step.fixtureId) continue
    if (!ids.includes(step.fixtureId)) ids.push(step.fixtureId)
  }
  return ids
}

export function directFixtureReferences(node: FixtureGraphNode): string[] {
  const ids = fixtureReferencesInSteps(node.steps)
  for (const id of fixtureReferencesInSteps(node.afterSteps)) {
    if (!ids.includes(id)) ids.push(id)
  }
  return ids
}

export function assertFixtureManifestValues(fixture: Pick<Fixture, 'outputs'>): string[] {
  const outputs: string[] = []
  for (const raw of fixture.outputs ?? []) {
    const name = raw.trim()
    if (!name) continue
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) {
      throw new HttpError(422, `产出变量名不合法：${raw}（需以字母或下划线开头，仅含字母、数字、下划线）`)
    }
    if (!outputs.includes(name)) outputs.push(name)
  }
  return outputs
}

/** 校验一个夹具新增/变更后的引用目标存在且已确认，同时保证引用图无环。 */
export function validateFixtureGraph(fixtures: readonly FixtureGraphNode[], owner: FixtureGraphNode): void {
  const byId = new Map(fixtures.map((item) => [item.id, item]))
  for (const ref of directFixtureReferences(owner)) {
    if (ref === owner.id) throw new HttpError(422, `测试夹具不能引用自身：${owner.id}`)
    const target = byId.get(ref)
    if (!target) throw new HttpError(422, `夹具步骤引用的夹具不存在：${ref}`)
    if (fixtureStatus(target) !== 'confirmed') {
      throw new HttpError(422, `夹具步骤不能引用未确认的夹具：${ref}`)
    }
  }
  assertNoFixtureCycle(fixtures, owner)
}

export function assertNoFixtureCycle(fixtures: readonly FixtureGraphNode[], proposed?: FixtureGraphNode): void {
  const byId = new Map(fixtures.map((item) => [item.id, item]))
  if (proposed) byId.set(proposed.id, proposed)
  const visiting = new Set<string>()
  const visited = new Set<string>()
  const visit = (id: string, trail: string[]): void => {
    if (visited.has(id)) return
    if (visiting.has(id)) {
      throw new HttpError(422, `测试夹具引用存在循环：${[...trail, id].join(' → ')}`)
    }
    visiting.add(id)
    const node = byId.get(id)
    for (const ref of node ? directFixtureReferences(node) : []) {
      if (!byId.has(ref)) continue
      visit(ref, [...trail, id])
    }
    visiting.delete(id)
    visited.add(id)
  }
  for (const id of byId.keys()) visit(id, [])
}

export interface FixtureReferenceReport {
  scenarios: Array<Pick<Scenario, 'id' | 'name'>>
  fixtures: Array<Pick<Fixture, 'id' | 'name'>>
  environments: Array<Pick<Environment, 'id' | 'name'>>
}

export function collectFixtureReferences(
  targetId: string,
  data: {
    fixtures: readonly Fixture[]
    scenarios: readonly Scenario[]
    environments: readonly Environment[]
  },
): FixtureReferenceReport {
  return {
    scenarios: data.scenarios
      .filter((scenario) => scenario.fixtureId === targetId)
      .map((scenario) => ({ id: scenario.id, name: scenario.name })),
    fixtures: data.fixtures
      .filter((fixture) => fixture.id !== targetId && directFixtureReferences(fixture).includes(targetId))
      .map((fixture) => ({ id: fixture.id, name: fixture.name })),
    environments: data.environments
      .filter(
        (env) =>
          env.authConfig?.type === 'login_fixture' &&
          'fixtureId' in env.authConfig &&
          env.authConfig.fixtureId === targetId,
      )
      .map((env) => ({ id: env.id, name: env.name })),
  }
}

export function assertFixtureNotReferenced(fixtureId: string, report: FixtureReferenceReport): void {
  const parts: string[] = []
  if (report.scenarios.length > 0) parts.push(`节点流 ${report.scenarios.map((x) => x.id).join('、')}`)
  if (report.fixtures.length > 0) parts.push(`夹具 ${report.fixtures.map((x) => x.id).join('、')}`)
  if (report.environments.length > 0) parts.push(`环境 ${report.environments.map((x) => x.id).join('、')}`)
  if (parts.length > 0) {
    throw new HttpError(409, `测试夹具 ${fixtureId} 正被引用（${parts.join('；')}），请先解除引用后再删除`)
  }
}
