/**
 * 宿主核心基础模块单测：consistency 一致性巡检与 traceability 聚合传播。
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { loadTsModule } from '../helpers/load-ts.mjs'

const { createConsistencyAuditor } = await loadTsModule('src/host/core/consistency.ts')
const traceability = await loadTsModule('src/host/core/traceability.ts')

function createMemoryTableOf(seed = {}) {
  const tables = new Map()
  return (name) => {
    if (!tables.has(name)) {
      tables.set(name, new Map(Object.entries(seed[name] ?? {})))
    }
    const map = tables.get(name)
    return {
      async get(key) {
        return map.get(key)
      },
      async put(key, value) {
        map.set(key, value)
      },
      async delete(key) {
        map.delete(key)
      },
      async *entries() {
        for (const entry of map.entries()) yield entry
      },
    }
  }
}

test('consistency: 清理悬空映射、修剪套件、禁用失联计划并回收悬挂运行', async () => {
  const freshIso = new Date().toISOString()
  const staleIso = new Date(Date.now() - 120_000).toISOString()
  const tableOf = createMemoryTableOf({
    interfaces: { 'API-1': { id: 'API-1' } },
    dependencymaps: {
      'MAP-BAD': { id: 'MAP-BAD', sourceInterfaceId: 'API-1', targetInterfaceId: 'API-MISSING' },
    },
    scenarios: { 'SCN-1': { id: 'SCN-1' } },
    webscripts: { 'WEB-1': { id: 'WEB-1' } },
    appscripts: {},
    environments: { 'ENV-1': { id: 'ENV-1' } },
    suites: {
      'SUITE-1': {
        id: 'SUITE-1',
        scenarioIds: ['SCN-1', 'SCN-GONE'],
        webScriptIds: ['WEB-1'],
        appScriptIds: ['APP-GONE'],
        updatedAt: staleIso,
      },
    },
    plans: {
      'PLAN-BAD': { id: 'PLAN-BAD', suiteId: 'SUITE-GONE', environmentId: 'ENV-1', enabled: true },
      'PLAN-OK': { id: 'PLAN-OK', suiteId: 'SUITE-1', environmentId: 'ENV-1', enabled: true },
    },
    runs: {
      'RUN-ACTIVE': {
        id: 'RUN-ACTIVE',
        status: 'running',
        heartbeatAt: staleIso,
        createdAt: staleIso,
        updatedAt: staleIso,
      },
      'RUN-FRESH': {
        id: 'RUN-FRESH',
        status: 'running',
        heartbeatAt: freshIso,
        createdAt: freshIso,
        updatedAt: freshIso,
      },
      'RUN-STALE': {
        id: 'RUN-STALE',
        status: 'running',
        heartbeatAt: staleIso,
        createdAt: staleIso,
        updatedAt: staleIso,
      },
      'RUN-NO-END': { id: 'RUN-NO-END', status: 'passed', createdAt: staleIso, updatedAt: staleIso },
    },
  })

  const activeRuns = new Map([['RUN-ACTIVE', new AbortController()]])
  const auditor = createConsistencyAuditor({ tableOf, activeRuns })
  assert.equal(auditor.getLastReport(), null)

  const scheduledReport = await auditor.runConsistencyAudit('scheduled')
  assert.equal(scheduledReport.cleanedMappings, 1)
  assert.equal(scheduledReport.prunedSuiteRefs, 2)
  assert.equal(scheduledReport.updatedSuites, 1)
  assert.equal(scheduledReport.disabledPlans, 1)
  assert.equal(scheduledReport.reconciledRuns, 2) // RUN-STALE + RUN-NO-END
  assert.equal(auditor.getLastReport(), scheduledReport)

  assert.equal(await tableOf('dependencymaps').get('MAP-BAD'), undefined)
  assert.deepEqual((await tableOf('suites').get('SUITE-1')).scenarioIds, ['SCN-1'])
  assert.deepEqual((await tableOf('suites').get('SUITE-1')).appScriptIds, [])
  assert.equal((await tableOf('plans').get('PLAN-BAD')).enabled, false)
  assert.equal((await tableOf('plans').get('PLAN-OK')).enabled, true)
  assert.equal((await tableOf('runs').get('RUN-ACTIVE')).status, 'running')
  assert.equal((await tableOf('runs').get('RUN-FRESH')).status, 'running')
  assert.equal((await tableOf('runs').get('RUN-STALE')).interruptedReason, 'lease_expired')
  assert.ok((await tableOf('runs').get('RUN-NO-END')).finishedAt)

  // startup 触发会回收未在 activeRuns 中的新鲜运行
  const startupReport = await auditor.runConsistencyAudit('startup')
  assert.equal(startupReport.reconciledRuns, 1)
  assert.equal((await tableOf('runs').get('RUN-FRESH')).interruptedReason, 'host_restart')
})

test('traceability: 聚合状态、试跑忽略、需求变更传播与待更新阻断', async () => {
  const tableOf = createMemoryTableOf({
    scenarios: {
      'SCN-PASS': { id: 'SCN-PASS', status: 'confirmed', syncStatus: 'synced' },
      'SCN-DRAFT': { id: 'SCN-DRAFT', status: 'draft', syncStatus: 'synced' },
    },
    webscripts: {
      'WEB-FAIL': { id: 'WEB-FAIL', status: 'confirmed', syncStatus: 'synced' },
    },
    appscripts: {},
    runs: {
      'RUN-1': {
        id: 'RUN-1',
        status: 'passed',
        createdAt: '2026-01-01T00:00:00Z',
        request: { url: 'scenario://SCN-PASS' },
      },
      // 更新的试跑失败不应覆盖正式通过结果
      'RUN-TRIAL': {
        id: 'RUN-TRIAL',
        status: 'failed',
        isTrialRun: true,
        createdAt: '2026-01-02T00:00:00Z',
        request: { url: 'scenario://SCN-PASS' },
      },
      'RUN-WEB-FAIL': {
        id: 'RUN-WEB-FAIL',
        status: 'failed',
        createdAt: '2026-01-01T00:00:00Z',
        request: { url: 'web://WEB-FAIL' },
      },
    },
    testpoints: {
      'TP-1': { id: 'TP-1', docId: 'DOC-1', moduleId: 'MOD-1', pendingUpdate: false },
    },
    businessrules: {
      'BR-1': { id: 'BR-1', moduleId: 'MOD-1', pendingUpdate: false },
    },
    cases: {
      'CASE-UNLINKED': { id: 'CASE-UNLINKED', linkedScenarios: ['SCN-DRAFT'] },
      'CASE-PASS': {
        id: 'CASE-PASS',
        testPointId: 'TP-1',
        moduleId: 'MOD-1',
        scenarioId: 'SCN-PASS',
        aggregatedStatus: 'incomplete',
      },
      'CASE-FAIL': { id: 'CASE-FAIL', webScriptId: 'WEB-FAIL', aggregatedStatus: 'passed' },
    },
  })

  assert.equal(
    (await traceability.computeCaseAggregatedStatus(tableOf, await tableOf('cases').get('CASE-UNLINKED')))
      .aggregatedStatus,
    'unlinked',
  )
  assert.equal(
    (await traceability.computeCaseAggregatedStatus(tableOf, await tableOf('cases').get('CASE-PASS'))).aggregatedStatus,
    'passed',
  )
  assert.equal(
    (await traceability.computeCaseAggregatedStatus(tableOf, await tableOf('cases').get('CASE-FAIL'))).aggregatedStatus,
    'failed',
  )

  // 无阻断 -> 传播需求修订后产生阻断并把用例聚合态退回 incomplete
  assert.equal(await traceability.findPendingUpdateBlocker(tableOf, { testPointId: 'TP-1', moduleId: 'MOD-1' }), null)
  const prop = await traceability.propagateDocUpdate(tableOf, 'DOC-1')
  assert.deepEqual(prop, { rules: 1, testPoints: 1, cases: 1 })
  assert.match(await traceability.findPendingUpdateBlocker(tableOf, { testPointId: 'TP-1' }), /测试点 TP-1/)
  assert.match(await traceability.findPendingUpdateBlocker(tableOf, { moduleId: 'MOD-1' }), /业务规则 BR-1/)
  assert.equal((await tableOf('cases').get('CASE-PASS')).aggregatedStatus, 'incomplete')

  // syncStatus 传播跳过 draft，并遵循 onlyFrom 过滤
  const sync1 = await traceability.propagateCaseSyncStatus(
    tableOf,
    await tableOf('cases').get('CASE-PASS'),
    'pending_sync',
  )
  assert.deepEqual(sync1, { scenarios: 1, webScripts: 0, appScripts: 0 })
  assert.equal((await tableOf('scenarios').get('SCN-PASS')).syncStatus, 'pending_sync')
  const syncSkip = await traceability.propagateCaseSyncStatus(
    tableOf,
    await tableOf('cases').get('CASE-PASS'),
    'synced',
    { onlyFrom: 'upstream_warning' },
  )
  assert.deepEqual(syncSkip, { scenarios: 0, webScripts: 0, appScripts: 0 })

  // recomputeCasesForRun 忽略非脚本 URL，且回写变化的关联用例
  assert.deepEqual(
    await traceability.recomputeCasesForRun(tableOf, { id: 'R0', request: { url: 'http://127.0.0.1/api' } }),
    [],
  )
  const recomputed = await traceability.recomputeCasesForRun(tableOf, await tableOf('runs').get('RUN-WEB-FAIL'))
  assert.deepEqual(recomputed, [{ caseId: 'CASE-FAIL', aggregatedStatus: 'failed' }])
  assert.equal((await tableOf('cases').get('CASE-FAIL')).aggregatedStatus, 'failed')
})
