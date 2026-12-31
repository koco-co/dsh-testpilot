/**
 * A22：AI 失败自愈补丁安全校验、真实复跑记录、L3 生效/回退、报告与接口问题清单、缺陷关联/解除/复测入口。
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { createServer } from 'node:http'
import { startFakeHost } from '../helpers/fake-host.mjs'

const now = new Date().toISOString()
const meta = { createdAt: now, updatedAt: now, createdBy: 'human', version: 1 }
const stepAssertion = (expected) => [{ type: 'status', expected, message: 'HTTP 状态码应为 ' + expected }]

function makeInterface(patch = {}) {
  return {
    id: 'API-901',
    projectId: 'PROJ-001',
    name: 'A22 支付接口',
    method: 'GET',
    path: '/pay',
    module: 'A22',
    summary: '真实支付接口',
    headers: {},
    body: '',
    assertions: stepAssertion(200),
    extracts: [],
    params: [],
    responseFields: [],
    docSource: null,
    responseExamples: [],
    errorCodes: [],
    contentType: 'application/json',
    formData: [],
    source: 'manual',
    status: 'confirmed',
    ...meta,
    ...patch,
  }
}

function makeScenario(patch = {}) {
  return {
    id: 'SCN-901',
    projectId: 'PROJ-001',
    name: 'A22 支付节点流',
    description: '',
    fixtureId: null,
    steps: [
      {
        nodeId: 'N1',
        name: '调用支付',
        kind: 'request',
        interfaceId: 'API-901',
        headers: {},
        body: null,
        assertions: stepAssertion(200),
        extracts: [],
      },
    ],
    status: 'confirmed',
    ...meta,
    ...patch,
  }
}

function failedRun(patch = {}) {
  return {
    id: 'RUN-901',
    projectId: 'PROJ-001',
    environmentId: 'ENV-001',
    interfaceId: null,
    kind: 'scenario',
    status: 'failed',
    startedBy: 'human',
    extracted: {},
    assertions: [],
    error: 'HTTP 状态码应为 200（期望 200，实际 500）',
    steps: [],
    request: { method: 'GET', url: 'scenario://SCN-901', headers: {}, query: {}, body: '' },
    response: { status: 500, ms: 120, bodyPreview: '{"error":"down"}' },
    startedAt: now,
    finishedAt: now,
    createdAt: now,
    updatedAt: now,
    createdBy: 'human',
    version: 1,
    ...patch,
  }
}

function putRow(host, table, id, value) {
  if (!host.tables.has(table)) host.tables.set(table, new Map())
  host.tables.get(table).set(id, { id, ...value })
}

test('A22 补丁安全校验：只允许调整/追加断言与请求，不删减断言或改锁定步骤', async () => {
  const esbuild = await import('esbuild')
  const built = await esbuild.build({
    entryPoints: [new URL('../../src/host/core/self-heal.ts', import.meta.url).pathname],
    bundle: true,
    platform: 'node',
    format: 'esm',
    write: false,
  })
  const code = built.outputFiles[0].text
  const { applyScenarioStepPatches, applyInterfacePatch, analysisFromSelfHealProposal } = await import(
    `data:text/javascript;base64,${Buffer.from(code).toString('base64')}`
  )
  const scenario = makeScenario()
  const patched = applyScenarioStepPatches(scenario, [
    {
      nodeId: 'N1',
      assertions: [...stepAssertion(200), { type: 'contains', expected: 'ok', message: '响应含 ok' }],
      headers: { 'x-trace': 'a22' },
    },
  ])
  assert.equal(patched.patched.steps[0].assertions.length, 2)
  assert.deepEqual(patched.patched.steps[0].headers, { 'x-trace': 'a22' })
  assert.equal(scenario.steps[0].assertions.length, 1, '不得修改原场景对象')
  assert.match(patched.changes.join(' '), /断言/)
  assert.throws(
    () =>
      applyScenarioStepPatches(scenario, [
        { nodeId: 'N1', assertions: [...stepAssertion(200), { type: 'jsonpath', expected: 0, message: '缺少路径' }] },
      ]),
    /缺少 path/,
  )
  assert.throws(
    () => applyScenarioStepPatches(scenario, [{ nodeId: 'N1', assertions: stepAssertion(404) }]),
    /不得将成功状态码/,
  )

  assert.throws(() => applyScenarioStepPatches(scenario, [{ nodeId: 'N1', assertions: [] }]), /不得删减已有断言/)
  assert.throws(
    () =>
      applyScenarioStepPatches(scenario, [
        { nodeId: 'N1', assertions: [{ type: 'contains', expected: 'x', message: '改类型' }] },
      ]),
    /断言类型被改写/,
  )
  assert.throws(
    () =>
      applyScenarioStepPatches(makeScenario({ steps: [{ ...scenario.steps[0], locked: true }] }), [
        { nodeId: 'N1', headers: { a: '1' } },
      ]),
    /已锁定/,
  )
  assert.throws(() => applyScenarioStepPatches(scenario, [{ nodeId: 'N1', headers: {} }]), /未给出实际变更/)

  const iface = makeInterface()
  const fixed = applyInterfacePatch(iface, { assertions: stepAssertion(201), body: '{"ok":true}' })
  assert.equal(fixed.patched.assertions[0].expected, 201)
  assert.equal(fixed.patched.body, '{"ok":true}')
  assert.throws(() => applyInterfacePatch(iface, { assertions: [] }), /不得删减已有断言/)
  assert.throws(
    () => applyInterfacePatch(iface, { assertions: [...stepAssertion(200), { type: 'header', expected: 'x' }] }),
    /缺少 path/,
  )
  assert.throws(() => applyInterfacePatch(iface, { assertions: stepAssertion(404) }), /不得将成功状态码/)

  const analysis = analysisFromSelfHealProposal(
    {
      fixable: true,
      classification: 'script_or_contract',
      summary: '契约已变更',
      rootCause: '接口状态码改为 201',
      evidence: ['响应 201'],
      suggestions: ['更新断言'],
      patchDescription: '调整状态码断言',
      blockedReason: '',
      stepPatches: [],
    },
    'deepseek-test',
    now,
  )
  assert.equal(analysis.cause, 'case')
  assert.equal(analysis.model, 'deepseek-test')
})

test('A22 路由：自愈结果/问题清单聚合、L3 生效与一键回退、缺陷关联解除', async () => {
  const host = await startFakeHost()
  try {
    const originalScenario = makeScenario()
    const patchedScenario = makeScenario({
      steps: [{ ...originalScenario.steps[0], assertions: stepAssertion(201) }],
    })
    const verifyRun = failedRun({
      id: 'RUN-902',
      status: 'passed',
      error: null,
      isTrialRun: true,
      selfHealCopyOf: 'RUN-901',
      selfHealStatus: 'passed',
      selfHealPatchedScenario: patchedScenario,
    })
    const sourceRun = failedRun({
      id: 'RUN-901',
      selfHealAttempt: 1,
      selfHealAttempts: 1,
      selfHealStatus: 'passed',
      selfHealClassification: 'script_or_contract',
      selfHealLastVerifyRunId: 'RUN-902',
      selfHealSummary: '契约状态码由 200 调整为 201',
      selfHealPatchDescription: '调整状态码断言',
      selfHealStepPatches: [{ nodeId: 'N1', assertions: stepAssertion(201) }],
    })
    const unverifiedRun = failedRun({
      id: 'RUN-903',
      kind: 'interface',
      interfaceId: 'API-901',
      request: { method: 'GET', url: 'https://example.test/pay', headers: {}, query: {}, body: '' },
      startedAt: new Date(Date.now() - 20 * 60 * 1000).toISOString(),
    })
    const linkedRun = failedRun({
      id: 'RUN-904',
      kind: 'interface',
      interfaceId: 'API-901',
      defectId: 'BUG-901',
      request: { method: 'GET', url: 'https://example.test/pay', headers: {}, query: {}, body: '' },
      startedAt: new Date(Date.now() - 5 * 60 * 1000).toISOString(),
    })
    putRow(host, 'interfaces', 'API-901', makeInterface())
    putRow(host, 'scenarios', 'SCN-901', originalScenario)
    putRow(host, 'runs', 'RUN-901', sourceRun)
    putRow(host, 'runs', 'RUN-902', verifyRun)
    putRow(host, 'runs', 'RUN-903', unverifiedRun)
    putRow(host, 'runs', 'RUN-904', linkedRun)
    putRow(host, 'defects', 'BUG-901', {
      id: 'BUG-901',
      projectId: 'PROJ-001',
      title: 'A22 支付接口失败',
      severity: 'normal',
      status: 'resolved',
      runId: 'RUN-904',
      createdAt: now,
      updatedAt: now,
      createdBy: 'human',
    })
    putRow(host, 'runs', 'RUN-905', failedRun({ id: 'RUN-905', status: 'failed' }))

    const heal = await host.api('/tp/api/reports/self-heal?days=7')
    assert.equal(heal.status, 200, JSON.stringify(heal.body))
    assert.deepEqual(heal.body.report.totals, { total: 4, passed: 1, failed: 0, blocked: 0, unverified: 3 })
    const item = heal.body.report.items.find((entry) => entry.runId === 'RUN-901')
    assert.equal(item.status, 'passed')
    assert.equal(item.verifyRunId, 'RUN-902')
    assert.equal(
      heal.body.report.items.some((entry) => entry.runId === 'RUN-902'),
      false,
      '验证副本不应重复列入',
    )
    const md = await host.api('/tp/api/reports/self-heal?days=7&format=md')
    assert.equal(md.status, 200)
    assert.match(md.body.content, /自愈核查报告/)

    const issues = await host.api('/tp/api/reports/issues?days=7')
    assert.equal(issues.status, 200, JSON.stringify(issues.body))
    assert.equal(issues.body.report.totals.groups, 2)
    assert.equal(issues.body.report.totals.failedRuns, 4)
    assert.equal(issues.body.report.totals.withDefect, 1)
    const issue = issues.body.report.issues.find((entry) => entry.interfaceId === 'API-901')
    assert.equal(issue.interfaceId, 'API-901')
    assert.equal(issue.defectId, 'BUG-901')
    assert.equal(issue.defectStatus, 'resolved')
    assert.equal(issue.latestRunId, 'RUN-904')
    const issueMd = await host.api('/tp/api/reports/issues?days=7&format=md')
    assert.match(issueMd.body.content, /接口问题清单/)
    const qMiss = await host.api('/tp/api/reports/issues?days=7&q=不存在的关键词')
    assert.equal(qMiss.body.report.totals.groups, 0)

    const notFound = await host.api('/tp/api/defects/BUG-901', {
      method: 'PATCH',
      body: JSON.stringify({ runId: 'RUN-999' }),
    })
    assert.equal(notFound.status, 404)

    const unlink = await host.api('/tp/api/defects/BUG-901', {
      method: 'PATCH',
      body: JSON.stringify({ runId: null }),
    })
    assert.equal(unlink.status, 200, JSON.stringify(unlink.body))
    assert.equal(unlink.body.item.runId, null)
    assert.equal(host.tables.get('runs').get('RUN-904').defectId, null, '解除关联必须同步清理运行侧 defectId')
    const afterUnlink = await host.api('/tp/api/reports/issues?days=7')
    assert.equal(afterUnlink.body.report.totals.withDefect, 0)

    const relink = await host.api('/tp/api/defects/BUG-901', {
      method: 'PATCH',
      body: JSON.stringify({ runId: 'RUN-904' }),
    })
    assert.equal(relink.status, 200, JSON.stringify(relink.body))
    assert.equal(host.tables.get('runs').get('RUN-904').defectId, 'BUG-901')

    const apply = await host.api('/tp/api/runs/RUN-902/self-heal/apply', { method: 'POST', body: '{}' })
    assert.equal(apply.status, 200, JSON.stringify(apply.body))
    assert.equal(host.tables.get('scenarios').get('SCN-901').steps[0].assertions[0].expected, 201)
    assert.equal(host.tables.get('runs').get('RUN-901').selfHealVerifiedAt.length > 0, true)
    assert.equal(host.tables.get('runs').get('RUN-902').selfHealVerified, true)
    const rollback = await host.api('/tp/api/runs/RUN-902/self-heal/rollback', { method: 'POST', body: '{}' })
    assert.equal(rollback.status, 200, JSON.stringify(rollback.body))
    assert.equal(host.tables.get('scenarios').get('SCN-901').steps[0].assertions[0].expected, 200)
    assert.equal(host.tables.get('runs').get('RUN-902').selfHealRolledBack, true)
  } finally {
    await host.close()
  }
})

test('A22 路由：接口缺陷复测走 /tp/api/execute 并真实产生运行', async () => {
  // 使用独立临时端口，避免与 smoke-host 共享 4173 演示靶场时互相启停。
  const target = createServer((_req, res) => {
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end('{"ok":true}')
  })
  await new Promise((resolve) => target.listen(0, '127.0.0.1', resolve))
  const targetUrl = `http://127.0.0.1:${target.address().port}`
  const host = await startFakeHost()
  try {
    const iface = makeInterface({ id: 'API-902', name: 'A22 回环健康接口', path: '/health' })
    putRow(host, 'interfaces', 'API-902', iface)
    putRow(host, 'environments', 'ENV-001', {
      id: 'ENV-001',
      projectId: 'PROJ-001',
      scope: 'api',
      name: 'A22 回环环境',
      baseUrl: targetUrl,
      variables: [],
      ...meta,
    })
    putRow(
      host,
      'runs',
      'RUN-906',
      failedRun({
        id: 'RUN-906',
        kind: 'interface',
        interfaceId: 'API-902',
        defectId: 'BUG-902',
        environmentId: 'ENV-001',
        request: { method: 'GET', url: `${targetUrl}/health`, headers: {}, query: {}, body: '' },
      }),
    )
    putRow(host, 'defects', 'BUG-902', {
      id: 'BUG-902',
      projectId: 'PROJ-001',
      title: 'A22 回环接口失败',
      severity: 'normal',
      status: 'resolved',
      runId: 'RUN-906',
      ...meta,
    })

    const retest = await host.api('/tp/api/defects/BUG-902/retest', { method: 'POST', body: '{}' })
    assert.equal(retest.status, 200, JSON.stringify(retest.body))
    assert.equal(retest.body.outcome, 'passed', JSON.stringify(retest.body))
    assert.ok(retest.body.retestRunId, '复测应返回真实运行编号')
    const run = host.tables.get('runs').get(retest.body.retestRunId)
    assert.equal(run.status, 'passed')
    assert.equal(run.kind, 'debug')
    assert.equal(run.interfaceId, 'API-902')
    const defect = host.tables.get('defects').get('BUG-902')
    assert.deepEqual(defect.retestRunIds, [retest.body.retestRunId])
  } finally {
    await host.close()
    await new Promise((resolve) => target.close(resolve))
  }
})

test('A22 接口问题清单：不同接口的问题编号保持唯一，不因短哈希碰撞合并', async () => {
  const host = await startFakeHost()
  try {
    for (const [id, path] of [
      ['API-713', '/api/products'],
      ['API-714', '/api/a22-missing'],
    ]) {
      putRow(host, 'interfaces', id, makeInterface({ id, name: `A22 ${id}`, path }))
    }
    putRow(
      host,
      'runs',
      'RUN-913',
      failedRun({
        id: 'RUN-913',
        kind: 'interface',
        interfaceId: 'API-713',
        request: { method: 'GET', url: 'https://example.com/api/products', headers: {}, query: {}, body: '' },
      }),
    )
    putRow(
      host,
      'runs',
      'RUN-914',
      failedRun({
        id: 'RUN-914',
        kind: 'interface',
        interfaceId: 'API-714',
        request: { method: 'GET', url: 'https://example.com/api/a22-missing', headers: {}, query: {}, body: '' },
      }),
    )
    const response = await host.api('/tp/api/reports/issues?days=7')
    assert.equal(response.status, 200, JSON.stringify(response.body))
    const issues = response.body.report.issues.filter((item) => ['API-713', 'API-714'].includes(item.interfaceId))
    assert.equal(issues.length, 2)
    assert.equal(new Set(issues.map((item) => item.issueId)).size, 2, '不同接口问题编号必须唯一')
  } finally {
    await host.close()
  }
})
