/**
 * 接口覆盖率聚合单测：单接口/业务流分子分母、悬空引用、执行验证归因与环境过滤。
 * 对应视频对齐 A2（/tp/api/interfaces/coverage）。
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { startFakeHost } from '../helpers/fake-host.mjs'

test('接口覆盖率聚合：有效引用、悬空引用、禁用步骤、最新执行结果与环境过滤', async () => {
  const host = await startFakeHost()
  try {
    const post = async (path, body) => {
      const res = await host.api(path, { method: 'POST', body: JSON.stringify(body) })
      assert.ok([200, 201].includes(res.status), `${path} 创建失败：${JSON.stringify(res.body)}`)
      return res.body.item
    }
    const makeInterface = (name, path, module) =>
      post('/tp/api/interfaces', { name, method: 'GET', path, module, summary: '' })
    const i1 = await makeInterface('A 接口', '/a', '商品')
    const i2 = await makeInterface('B 接口', '/b', '系统探活')
    const i3 = await makeInterface('C 接口', '/c', '系统探活')

    const makeCase = (body) => post('/tp/api/cases', { kind: 'api', priority: 'P1', steps: ['x'], ...body })
    await makeCase({ title: 'A 单接口用例', interfaceId: i1.id })
    await makeCase({ title: 'C 单接口用例', interfaceId: i3.id })
    await makeCase({ title: '悬空单接口用例', interfaceId: 'API-999' })

    const scenario = await post('/tp/api/scenarios', {
      name: 'A 业务流',
      steps: [
        { kind: 'request', interfaceId: i1.id, name: '有效步骤' },
        { kind: 'request', interfaceId: i2.id, name: '禁用步骤', disabled: true },
      ],
    })
    assert.equal(scenario.steps.length, 2)
    await makeCase({ title: 'A 业务流用例', scenarioId: scenario.id })
    await makeCase({ title: '悬空业务流用例', scenarioId: 'SCN-999' })

    // 直接写入运行记录，精确固定“最新结果”和“环境过滤”的时间线。
    const runs = host.tables.get('runs')
    assert.ok(runs, 'fake host 应初始化 runs 表')
    const putRun = (id, patch) => {
      runs.set(id, {
        id,
        kind: 'debug',
        status: 'passed',
        steps: [],
        startedAt: '2026-12-30T08:00:00.000Z',
        updatedAt: '2026-12-30T08:00:00.000Z',
        ...patch,
      })
    }
    putRun('RUN-T1', {
      kind: 'debug',
      status: 'passed',
      interfaceId: i1.id,
      environmentId: 'ENV-001',
      finishedAt: '2026-12-30T10:00:00.000Z',
    })
    putRun('RUN-T2', {
      kind: 'debug',
      status: 'failed',
      interfaceId: i1.id,
      environmentId: 'ENV-002',
      finishedAt: '2026-12-30T11:00:00.000Z',
    })
    putRun('RUN-T3', {
      kind: 'scenario',
      status: 'passed',
      interfaceId: null,
      environmentId: 'ENV-001',
      request: { url: `scenario://${scenario.id}` },
      steps: [
        { nodeId: scenario.steps[0].nodeId, status: 'passed' },
        { nodeId: scenario.steps[1].nodeId, status: 'passed' },
      ],
      finishedAt: '2026-12-30T12:00:00.000Z',
    })
    putRun('RUN-T4', {
      kind: 'debug',
      status: 'failed',
      interfaceId: i3.id,
      environmentId: 'ENV-002',
      finishedAt: '2026-12-30T09:00:00.000Z',
    })

    const all = await host.api('/tp/api/interfaces/coverage')
    assert.equal(all.status, 200)
    assert.equal(all.body.ok, true)
    assert.equal(all.body.environmentId, null)
    assert.deepEqual(all.body.summary, {
      total: 3,
      singleCovered: 2,
      singleRate: 2 / 3,
      missing: 1,
      flowCovered: 1,
      flowRate: 1 / 3,
      flowUncovered: 2,
      flowCaseCount: 1,
      flowScenarioCount: 1,
      danglingLinks: 2,
      verifiedCount: 1,
      failedCount: 1,
    })
    assert.deepEqual(
      all.body.modules.map((m) => [m.name, m.total, m.generated, m.verified]),
      [
        ['系统探活', 2, 1, 0],
        ['商品', 1, 1, 1],
      ],
    )
    assert.deepEqual(
      all.body.methods.map((m) => [m.method, m.total, m.generated]),
      [['GET', 3, 2]],
    )
    const rowById = Object.fromEntries(all.body.interfaces.map((row) => [row.id, row]))
    assert.equal(rowById[i1.id].generation, 'generated')
    assert.equal(rowById[i1.id].flowCovered, true)
    assert.deepEqual(rowById[i1.id].validation, {
      status: 'passed',
      passCount: 2,
      failCount: 1,
      lastRunId: 'RUN-T3',
      lastAt: '2026-12-30T12:00:00.000Z',
    })
    // 禁用步骤即使有成功结果也不计入业务流覆盖和执行验证。
    assert.equal(rowById[i2.id].generation, 'missing')
    assert.equal(rowById[i2.id].flowCovered, false)
    assert.equal(rowById[i2.id].validation.status, 'unverified')
    assert.equal(rowById[i3.id].validation.status, 'failed')
    assert.equal(rowById[i3.id].validation.lastRunId, 'RUN-T4')
    assert.deepEqual(
      all.body.dangling.map((d) => [d.kind, d.interfaceId, d.scenarioId]).sort(),
      [
        ['flow', null, 'SCN-999'],
        ['single', 'API-999', null],
      ],
    )

    const env1 = await host.api('/tp/api/interfaces/coverage?environmentId=ENV-001')
    assert.equal(env1.status, 200)
    assert.equal(env1.body.summary.verifiedCount, 1)
    assert.equal(env1.body.summary.failedCount, 0)
    const env1Rows = Object.fromEntries(env1.body.interfaces.map((row) => [row.id, row]))
    assert.equal(env1Rows[i1.id].validation.passCount, 2)
    assert.equal(env1Rows[i1.id].validation.failCount, 0)
    assert.equal(env1Rows[i1.id].validation.lastRunId, 'RUN-T3')
    assert.equal(env1Rows[i3.id].validation.status, 'unverified')

    const env2 = await host.api('/tp/api/interfaces/coverage?environmentId=ENV-002')
    const env2Rows = Object.fromEntries(env2.body.interfaces.map((row) => [row.id, row]))
    assert.equal(env2.body.summary.verifiedCount, 0)
    assert.equal(env2.body.summary.failedCount, 2)
    assert.equal(env2Rows[i1.id].validation.status, 'failed')
    assert.equal(env2Rows[i1.id].validation.lastRunId, 'RUN-T2')
    assert.equal(env2Rows[i3.id].validation.status, 'failed')

    const envNone = await host.api('/tp/api/interfaces/coverage?environmentId=ENV-999')
    assert.equal(envNone.body.summary.verifiedCount, 0)
    assert.equal(envNone.body.summary.failedCount, 0)
    assert.equal(envNone.body.interfaces.every((row) => row.validation.status === 'unverified'), true)
  } finally {
    await host.close()
  }
})
