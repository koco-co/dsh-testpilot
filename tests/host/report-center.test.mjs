/**
 * A21 测试报告中心：三类报告聚合、筛选口径、计划报告详情与缺失批次。
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { startFakeHost } from '../helpers/fake-host.mjs'

let seedNow = 0

function isoAgo(ms) {
  return new Date((seedNow || Date.now()) - ms).toISOString()
}

function putRow(host, table, id, value) {
  if (!host.tables.has(table)) host.tables.set(table, new Map())
  host.tables.get(table).set(id, { id, ...value })
}

function seedReports(host) {
  seedNow = Date.now()
  const minute = 60 * 1000
  const hour = 60 * minute
  const project = { projectId: 'PROJ-001', updatedAt: isoAgo(0) }
  for (const [id, name] of [
    ['ENV-001', 'A21 测试环境 A'],
    ['ENV-002', 'A21 测试环境 B'],
  ]) {
    putRow(host, 'environments', id, { ...project, name, scope: 'api', baseUrl: 'https://example.test' })
  }
  putRow(host, 'interfaces', 'API-021', {
    ...project,
    name: 'A21 健康接口',
    method: 'GET',
    path: '/api/health',
    module: 'A21',
  })
  for (const [id, name] of [
    ['SCN-901', 'A21 成功场景'],
    ['SCN-902', 'A21 失败场景'],
    ['SCN-903', 'A21 场景 C'],
    ['SCN-904', 'A21 场景 D'],
    ['SCN-905', 'A21 跳过场景'],
  ]) {
    putRow(host, 'scenarios', id, { ...project, name, status: 'confirmed', steps: [] })
  }
  putRow(host, 'suites', 'SUITE-901', {
    ...project,
    name: 'A21 核心套件',
    kind: 'scenario',
    scenarioIds: ['SCN-901', 'SCN-902', 'SCN-903'],
    disabledIds: [],
  })
  putRow(host, 'suites', 'SUITE-902', {
    ...project,
    name: 'A21 扩展套件',
    kind: 'scenario',
    scenarioIds: ['SCN-902', 'SCN-904', 'SCN-905'],
    disabledIds: [],
  })
  putRow(host, 'plans', 'PLAN-901', {
    ...project,
    name: 'A21 每日回归计划',
    description: '覆盖成功、失败、未完成与跳过场景',
    suiteId: 'SUITE-901',
    suiteIds: ['SUITE-901', 'SUITE-902'],
    environmentId: 'ENV-001',
    cron: '0 9 * * 1-5',
    enabled: false,
    lastRunId: 'RUN-902',
  })

  const run = {
    projectId: 'PROJ-001',
    kind: 'scenario',
    envId: undefined,
    defectId: null,
    startedBy: 'human',
    assertions: [],
    error: null,
    steps: [],
    request: { method: 'GET', url: 'scenario://SCN-901', headers: {}, query: {}, body: '' },
    response: null,
  }
  putRow(host, 'runs', 'RUN-901', {
    ...run,
    status: 'passed',
    environmentId: 'ENV-001',
    request: { ...run.request, url: 'scenario://SCN-901' },
    response: { status: 200, ms: 1200 },
    startedAt: isoAgo(10 * minute),
    finishedAt: isoAgo(9 * minute),
    summary: 'A21 成功',
    createdAt: isoAgo(10 * minute),
    updatedAt: isoAgo(9 * minute),
  })
  putRow(host, 'runs', 'RUN-902', {
    ...run,
    status: 'failed',
    environmentId: 'ENV-001',
    request: { ...run.request, url: 'scenario://SCN-902' },
    steps: [
      {
        index: 0,
        nodeId: 'step-login',
        name: '登录步骤',
        kind: 'request',
        status: 'failed',
        ms: 3000,
        request: { method: 'POST', url: 'https://example.test/api/login?from=report', headers: {}, body: null },
      },
    ],
    response: { status: 500, ms: 3000 },
    error: '断言失败：登录响应码应为 200',
    startedAt: isoAgo(20 * minute),
    finishedAt: isoAgo(19 * minute),
    summary: 'A21 失败一',
    createdAt: isoAgo(20 * minute),
    updatedAt: isoAgo(19 * minute),
  })
  putRow(host, 'runs', 'RUN-903', {
    ...run,
    status: 'failed',
    environmentId: 'ENV-002',
    request: { ...run.request, url: 'scenario://SCN-902' },
    response: { status: 500, ms: 5000 },
    error: '断言失败：登录响应码应为 200',
    startedAt: isoAgo(2 * hour),
    finishedAt: isoAgo(2 * hour - 10 * 1000),
    summary: 'A21 失败二',
    createdAt: isoAgo(2 * hour),
    updatedAt: isoAgo(2 * hour - 10 * 1000),
  })
  putRow(host, 'runs', 'RUN-904', {
    ...run,
    status: 'canceled',
    environmentId: 'ENV-001',
    request: { ...run.request, url: 'scenario://SCN-902' },
    startedAt: isoAgo(5 * minute),
    finishedAt: isoAgo(5 * minute - 2000),
    summary: 'A21 未完成',
    createdAt: isoAgo(5 * minute),
    updatedAt: isoAgo(5 * minute - 2000),
  })
  putRow(host, 'runs', 'RUN-906', {
    ...run,
    status: 'passed',
    environmentId: 'ENV-002',
    request: { ...run.request, url: 'scenario://SCN-904' },
    response: { status: 200, ms: 800 },
    startedAt: isoAgo(1 * hour),
    finishedAt: isoAgo(1 * hour - 1000),
    summary: 'A21 扩展通过',
    createdAt: isoAgo(1 * hour),
    updatedAt: isoAgo(1 * hour - 1000),
  })
  putRow(host, 'runs', 'RUN-908', {
    ...run,
    kind: 'interface',
    interfaceId: 'API-021',
    status: 'passed',
    environmentId: 'ENV-001',
    request: { ...run.request, url: 'https://example.test/api/health' },
    response: { status: 200, ms: 400 },
    startedAt: isoAgo(30 * minute),
    finishedAt: isoAgo(30 * minute - 400),
    summary: 'A21 接口通过',
    createdAt: isoAgo(30 * minute),
    updatedAt: isoAgo(30 * minute - 400),
  })
  putRow(host, 'runs', 'RUN-909', {
    ...run,
    kind: 'web',
    status: 'passed',
    environmentId: 'ENV-001',
    request: { method: 'GET', url: 'web://WEB-001', headers: {}, query: {}, body: '' },
    response: { status: 200, ms: 9999 },
    startedAt: isoAgo(2 * minute),
    finishedAt: isoAgo(2 * minute - 9999),
    summary: '不应计入接口报告',
    createdAt: isoAgo(2 * minute),
    updatedAt: isoAgo(2 * minute - 9999),
  })
  putRow(host, 'runs', 'RUN-910', {
    ...run,
    status: 'passed',
    environmentId: 'ENV-001',
    request: { ...run.request, url: 'scenario://SCN-901' },
    response: { status: 200, ms: 100 },
    startedAt: isoAgo(40 * 24 * hour),
    finishedAt: isoAgo(40 * 24 * hour - 100),
    summary: '窗口外',
    createdAt: isoAgo(40 * 24 * hour),
    updatedAt: isoAgo(40 * 24 * hour - 100),
  })

  const counts = (passed, failed, canceled, total) => ({
    total,
    passed,
    failed,
    canceled,
    interrupted: 0,
  })
  putRow(host, 'batchruns', 'BRUN-921', {
    ...project,
    kind: 'suite',
    scope: 'scenario',
    planId: 'PLAN-901',
    suiteId: 'SUITE-901',
    status: 'failed',
    childRunIds: ['RUN-901', 'RUN-902', 'RUN-904'],
    counts: counts(1, 1, 1, 3),
    targets: [
      { id: 'SCN-901', title: 'A21 成功场景', kind: 'scenario' },
      { id: 'SCN-902', title: 'A21 失败场景', kind: 'scenario' },
      { id: 'SCN-903', title: 'A21 场景 C', kind: 'scenario' },
      { id: 'SCN-905', title: 'A21 跳过场景', kind: 'scenario' },
    ],
    skippedTargets: [{ id: 'SCN-905', title: 'A21 跳过场景', kind: 'scenario', reason: 'disabled' }],
    executionMode: 'serial',
    concurrency: 1,
    background: false,
    error: null,
    createdAt: isoAgo(30 * minute),
    finishedAt: isoAgo(1 * minute),
  })
  putRow(host, 'batchruns', 'BRUN-922', {
    ...project,
    kind: 'suite',
    scope: 'scenario',
    planId: 'PLAN-901',
    suiteId: 'SUITE-902',
    status: 'passed',
    childRunIds: ['RUN-906'],
    counts: counts(1, 0, 0, 1),
    targets: [{ id: 'SCN-904', title: 'A21 场景 D', kind: 'scenario' }],
    skippedTargets: [],
    executionMode: 'serial',
    concurrency: 1,
    background: false,
    error: null,
    createdAt: isoAgo(hour),
    finishedAt: isoAgo(hour),
  })
}

test('A21 报告中心：聚合口径、筛选、计划报告详情与导出兼容', async () => {
  const host = await startFakeHost()
  try {
    seedReports(host)

    const centerRes = await host.api('/tp/api/reports/center?days=7')
    assert.equal(centerRes.status, 200, JSON.stringify(centerRes.body))
    const center = centerRes.body
    assert.equal(center.filters.days, 7)
    assert.deepEqual(center.overview, {
      total: 6,
      passed: 3,
      failed: 2,
      unfinished: 1,
      running: 0,
      completed: 6,
      passRate: 50,
      avgDurationMs: 2067,
    })
    assert.equal(center.daily.length, 7)
    assert.equal(
      center.daily.reduce((sum, day) => sum + day.total, 0),
      6,
    )
    assert.equal(center.casesTotal, 6)
    assert.equal(
      center.cases.some((row) => row.runId === 'RUN-909'),
      false,
      'Web 运行不进入接口测试报告',
    )
    assert.equal(
      center.cases.some((row) => row.runId === 'RUN-910'),
      false,
      '40 天前运行应在 7 天窗外',
    )
    const failedRow = center.cases.find((row) => row.runId === 'RUN-902')
    assert.equal(failedRow.planName, 'A21 每日回归计划')
    assert.equal(failedRow.suiteName, 'A21 核心套件')
    assert.equal(failedRow.name, 'A21 失败场景')
    assert.equal(failedRow.requestPath, '/api/login?from=report', '场景用例应展示步骤实际请求路径')
    const interfaceRow = center.cases.find((row) => row.runId === 'RUN-908')
    assert.equal(interfaceRow.name, 'GET /api/health')
    assert.equal(interfaceRow.requestPath, '/api/health')

    assert.equal(center.suitesTotal, 2)
    assert.equal(center.plansTotal, 2)
    const failedBatch = center.suites.find((row) => row.batchId === 'BRUN-921')
    assert.equal(failedBatch.bucket, 'failed')
    assert.equal(failedBatch.skippedCount, 1)
    assert.equal(failedBatch.running, 0)
    assert.equal(failedBatch.progress, 100)
    assert.equal(failedBatch.planName, 'A21 每日回归计划')
    const planRow = center.plans.find((row) => row.batchId === 'BRUN-921')
    assert.equal(planRow.suiteCount, 2)
    assert.equal(planRow.targetCount, 4)
    assert.equal(planRow.executionMode, 'serial')

    const envRes = await host.api('/tp/api/reports/center?days=7&environmentId=ENV-002')
    assert.equal(envRes.status, 200)
    assert.equal(envRes.body.overview.total, 2)
    assert.equal(envRes.body.overview.passed, 1)
    assert.equal(envRes.body.overview.failed, 1)
    assert.equal(envRes.body.overview.passRate, 50)
    assert.equal(envRes.body.suitesTotal, 1)
    assert.equal(envRes.body.plansTotal, 1)
    assert.equal(envRes.body.casesTotal, 2)

    const passedOnly = await host.api('/tp/api/reports/center?days=7&status=passed')
    assert.equal(passedOnly.status, 200)
    assert.equal(passedOnly.body.casesTotal, 3)
    assert.equal(
      passedOnly.body.cases.every((row) => row.bucket === 'passed'),
      true,
    )
    assert.equal(passedOnly.body.suitesTotal, 1)
    assert.equal(passedOnly.body.suites[0].batchId, 'BRUN-922')
    assert.equal(passedOnly.body.plansTotal, 1)
    assert.equal(passedOnly.body.overview.total, 6, '列表状态筛选不改变统计口径')

    const queryRes = await host.api('/tp/api/reports/center?days=7&q=api%2Fhealth')
    assert.equal(queryRes.status, 200)
    assert.equal(queryRes.body.casesTotal, 1)
    assert.equal(queryRes.body.cases[0].runId, 'RUN-908')

    const planSearch = await host.api('/tp/api/reports/center?days=7&q=每日回归')
    assert.equal(planSearch.status, 200)
    assert.equal(planSearch.body.plansTotal, 2)
    assert.equal(planSearch.body.suitesTotal, 2)

    const thirtyDays = await host.api('/tp/api/reports/center?days=30')
    assert.equal(thirtyDays.status, 200)
    assert.equal(thirtyDays.body.overview.total, 6)

    const detailRes = await host.api('/tp/api/reports/plans/BRUN-921')
    assert.equal(detailRes.status, 200, JSON.stringify(detailRes.body))
    const detail = detailRes.body.report
    assert.equal(detail.planId, 'PLAN-901')
    assert.equal(detail.planName, 'A21 每日回归计划')
    assert.equal(detail.environmentName, 'A21 测试环境 A')
    assert.equal(detail.status, 'failed')
    assert.equal(detail.targetCount, 4)
    assert.equal(detail.skippedTargets.length, 1)
    assert.equal(detail.skippedTargets[0].id, 'SCN-905')
    assert.deepEqual(
      detail.suites.map((suite) => [
        suite.suiteId,
        suite.total,
        suite.passed,
        suite.failed,
        suite.unfinished,
        suite.skipped,
      ]),
      [
        ['SUITE-901', 3, 1, 1, 1, 0],
        ['SUITE-902', 1, 0, 0, 0, 1],
      ],
    )
    assert.equal(detail.overview.totalCases, 3)
    assert.equal(detail.overview.skipped, 1)
    assert.equal(detail.overview.suiteCount, 2)
    assert.equal(detail.overview.passRate, 33.3)
    assert.equal(detail.cases.length, 3)
    assert.equal(detail.failureTotal, 1)
    assert.equal(detail.failureGroups.length, 1)
    assert.equal(detail.failureGroups[0].count, 1)
    assert.match(detail.failureGroups[0].label, /断言失败/)
    assert.equal(detail.topFailedSuites.length, 1)
    assert.equal(detail.topFailedSuites[0].suiteId, 'SUITE-901')
    assert.deepEqual(
      detail.slowestCases.map((row) => row.runId),
      ['RUN-902', 'RUN-904', 'RUN-901'],
    )
    assert.equal(detail.durationBySuite[0].suiteId, 'SUITE-901')
    assert.equal(detail.durationBySuite[0].totalDurationMs, 6200)

    const instant = await host.api('/tp/api/reports/plans/BRUN-922')
    assert.equal(instant.status, 200)
    assert.equal(instant.body.report.durationMs, 1000, '即时批次的耗时取子运行起止时间')
    assert.equal(instant.body.report.suites.find((suite) => suite.suiteId === 'SUITE-902').passed, 1)

    const missing = await host.api('/tp/api/reports/plans/BRUN-999')
    assert.equal(missing.status, 404)

    const legacy = await host.api('/tp/api/reports/summary?days=7&format=json')
    assert.equal(legacy.status, 200)
    assert.equal(legacy.body.ok, true)
    const legacyReport = JSON.parse(legacy.body.content)
    assert.equal(legacyReport.stats.total, 7)
  } finally {
    await host.close()
  }
})
