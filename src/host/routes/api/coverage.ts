/** Host 路由子模块：接口覆盖率的只读聚合统计。 */
import type { Interface, Run, Scenario, TestCase } from '../../../shared/entities.js'
import { nowIso, send } from '../../core/http.js'
import { createRouter, defineRoute } from '../../core/router.js'
import { collect } from '../../core/storage.js'
import type { RouteContext } from '../../core/route-context.js'

type ValidationStatus = 'passed' | 'failed' | 'unverified'

interface ValidationBucket {
  status: ValidationStatus
  passCount: number
  failCount: number
  lastRunId: string | null
  lastAt: string | null
}

interface DanglingLink {
  kind: 'single' | 'flow'
  caseId: string
  title: string
  interfaceId: string | null
  scenarioId: string | null
  reason: string
}

function settledOutcome(status: string): 'passed' | 'failed' | null {
  if (status === 'passed') return 'passed'
  if (status === 'failed' || status === 'error') return 'failed'
  return null
}

const coverageRouter = createRouter([
  defineRoute({
    method: 'GET',
    pattern: '/tp/api/interfaces/coverage',
    guard: 'read',
    handler: async ({ rc }) => {
      const { url } = rc
      const environmentId = url.searchParams.get('environmentId')?.trim() || null
      const [interfaces, cases, scenarios, runs] = await Promise.all([
        collect<Interface>(rc.tables.interfaces),
        collect<TestCase>(rc.tables.cases),
        collect<Scenario>(rc.tables.scenarios),
        collect<Run>(rc.tables.runs),
      ])

      const interfaceById = new Map(interfaces.map((item) => [item.id, item]))
      const scenarioById = new Map(scenarios.map((item) => [item.id, item]))

      const singleCaseCount = new Map<string, number>()
      const flowCaseIdsByScenario = new Set<string>()
      const dangling: DanglingLink[] = []
      let flowCaseCount = 0

      for (const item of cases) {
        if (item.kind !== 'api') continue
        if (item.scenarioId) {
          if (!scenarioById.has(item.scenarioId)) {
            dangling.push({
              kind: 'flow',
              caseId: item.id,
              title: item.title,
              interfaceId: item.interfaceId ?? null,
              scenarioId: item.scenarioId,
              reason: '业务流用例关联的场景 ' + item.scenarioId + ' 不存在',
            })
            continue
          }
          flowCaseIdsByScenario.add(item.scenarioId)
          flowCaseCount += 1
          continue
        }
        if (!item.interfaceId) continue
        if (!interfaceById.has(item.interfaceId)) {
          dangling.push({
            kind: 'single',
            caseId: item.id,
            title: item.title,
            interfaceId: item.interfaceId,
            scenarioId: null,
            reason: '单接口用例关联的接口 ' + item.interfaceId + ' 不存在',
          })
          continue
        }
        singleCaseCount.set(item.interfaceId, (singleCaseCount.get(item.interfaceId) ?? 0) + 1)
      }

      /** 业务流覆盖：带有效业务流用例的场景里，未被禁用的 request 步骤涉及到的已登记接口。 */
      const flowCoveredIds = new Set<string>()
      for (const scenarioId of flowCaseIdsByScenario) {
        const scenario = scenarioById.get(scenarioId)
        if (!scenario) continue
        for (const step of scenario.steps) {
          if (step.kind !== 'request' || step.disabled || !step.interfaceId) continue
          if (interfaceById.has(step.interfaceId)) flowCoveredIds.add(step.interfaceId)
        }
      }

      const validations = new Map<string, ValidationBucket>()
      const recordValidation = (interfaceId: string, outcome: 'passed' | 'failed', run: Run, at: string): void => {
        if (!interfaceById.has(interfaceId)) return
        const bucket = validations.get(interfaceId) ?? {
          status: 'unverified' as ValidationStatus,
          passCount: 0,
          failCount: 0,
          lastRunId: null,
          lastAt: null,
        }
        if (outcome === 'passed') bucket.passCount += 1
        else bucket.failCount += 1
        const previous = bucket.lastAt ? Date.parse(bucket.lastAt) : Number.NEGATIVE_INFINITY
        const current = at ? Date.parse(at) : Number.NaN
        if (!bucket.lastAt || (Number.isFinite(current) && current >= previous)) {
          bucket.status = outcome
          bucket.lastRunId = run.id
          bucket.lastAt = at || null
        }
        validations.set(interfaceId, bucket)
      }

      for (const run of runs) {
        if (environmentId && run.environmentId !== environmentId) continue
        const at = run.finishedAt || run.startedAt || run.updatedAt || ''
        if (run.kind === 'debug' || run.kind === 'interface') {
          const outcome = settledOutcome(run.status)
          if (!outcome || !run.interfaceId) continue
          recordValidation(run.interfaceId, outcome, run, at)
          continue
        }
        if (run.kind !== 'scenario') continue
        const linked = run as Run & { scenarioId?: string | null }
        const match = /^scenario:\/\/(SCN-\d+)/.exec(run.request?.url ?? '')
        const scenarioId = match?.[1] ?? linked.scenarioId ?? null
        if (!scenarioId) continue
        const scenario = scenarioById.get(scenarioId)
        if (!scenario) continue
        for (const step of run.steps) {
          if (step.skipped) continue
          const outcome = settledOutcome(step.status)
          if (!outcome) continue
          const definition = scenario.steps.find(
            (candidate) =>
              candidate.nodeId === step.nodeId &&
              candidate.kind === 'request' &&
              !candidate.disabled &&
              !!candidate.interfaceId,
          )
          if (!definition?.interfaceId) continue
          recordValidation(definition.interfaceId, outcome, run, at)
        }
      }

      const rows = interfaces
        .map((item) => {
          const moduleName = item.module?.trim() || '未分组'
          const count = singleCaseCount.get(item.id) ?? 0
          const validation = validations.get(item.id)
          return {
            id: item.id,
            name: item.name,
            method: item.method,
            path: item.path,
            module: moduleName,
            status: item.status,
            generation: (count > 0 ? 'generated' : 'missing') as 'generated' | 'missing',
            singleCaseCount: count,
            flowCovered: flowCoveredIds.has(item.id),
            validation: {
              status: validation?.status ?? ('unverified' as ValidationStatus),
              passCount: validation?.passCount ?? 0,
              failCount: validation?.failCount ?? 0,
              lastRunId: validation?.lastRunId ?? null,
              lastAt: validation?.lastAt ?? null,
            },
          }
        })
        .sort(
          (a, b) =>
            a.module.localeCompare(b.module, 'zh-CN') ||
            a.name.localeCompare(b.name, 'zh-CN') ||
            a.id.localeCompare(b.id),
        )

      const total = rows.length
      const singleCovered = rows.filter((row) => row.generation === 'generated').length
      const flowCovered = rows.filter((row) => row.flowCovered).length
      const verifiedCount = rows.filter((row) => row.validation.status === 'passed').length
      const failedCount = rows.filter((row) => row.validation.status === 'failed').length

      const moduleBuckets = new Map<string, { total: number; generated: number; verified: number }>()
      for (const row of rows) {
        const bucket = moduleBuckets.get(row.module) ?? { total: 0, generated: 0, verified: 0 }
        bucket.total += 1
        if (row.generation === 'generated') bucket.generated += 1
        if (row.validation.status === 'passed') bucket.verified += 1
        moduleBuckets.set(row.module, bucket)
      }
      const modules = [...moduleBuckets.entries()]
        .map(([name, bucket]) => ({ name, ...bucket }))
        .sort((a, b) => b.total - a.total || a.name.localeCompare(b.name, 'zh-CN'))

      const methodBuckets = new Map<string, { total: number; generated: number }>()
      for (const row of rows) {
        const bucket = methodBuckets.get(row.method) ?? { total: 0, generated: 0 }
        bucket.total += 1
        if (row.generation === 'generated') bucket.generated += 1
        methodBuckets.set(row.method, bucket)
      }
      const methods = [...methodBuckets.entries()]
        .map(([method, bucket]) => ({ method, ...bucket }))
        .sort((a, b) => b.total - a.total || a.method.localeCompare(b.method))

      const rate = (count: number): number | null => (total > 0 ? count / total : null)

      send(rc.res, 200, {
        ok: true,
        generatedAt: nowIso(),
        environmentId,
        summary: {
          total,
          singleCovered,
          singleRate: rate(singleCovered),
          missing: total - singleCovered,
          flowCovered,
          flowRate: rate(flowCovered),
          flowUncovered: total - flowCovered,
          flowCaseCount,
          flowScenarioCount: flowCaseIdsByScenario.size,
          danglingLinks: dangling.length,
          verifiedCount,
          failedCount,
        },
        interfaces: rows,
        modules,
        methods,
        dangling,
      })
    },
  }),
])

export async function handleApiCoverageRoutes(rc: RouteContext): Promise<boolean> {
  return coverageRouter(rc)
}
