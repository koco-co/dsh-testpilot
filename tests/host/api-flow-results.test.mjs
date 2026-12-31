/**
 * A16 业务流程执行结果单测：批量结果按流程/步骤汇总成功、失败、待执行与未执行，
 * 并提供测试报告运行记录与接口覆盖率联动所需数据。
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { createServer } from 'node:http'
import { startFakeHost } from '../helpers/fake-host.mjs'

async function startTarget() {
  const server = createServer((req, res) => {
    req.resume()
    const failed = req.url === '/bad'
    res.writeHead(failed ? 500 : 200, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ ok: !failed }))
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  return {
    baseUrl: `http://127.0.0.1:${server.address().port}`,
    async close() {
      server.closeAllConnections?.()
      await new Promise((resolve) => server.close(resolve))
    },
  }
}

async function createFlow(host, input) {
  const iface = await host.api('/tp/api/interfaces', {
    method: 'POST',
    body: JSON.stringify({
      name: input.interfaceName,
      method: 'GET',
      path: input.path,
      module: input.module,
      summary: 'A16',
      status: 'confirmed',
      assertions: [{ type: 'status', expected: 200 }],
    }),
  })
  assert.equal(iface.status, 201, JSON.stringify(iface.body))
  const created = await host.api('/tp/api/scenarios', {
    method: 'POST',
    body: JSON.stringify({
      name: input.name,
      description: 'A16 批量运行结果测试',
      module: input.module,
      steps: [{ kind: 'request', interfaceId: iface.body.item.id, name: `${input.name}步骤` }],
    }),
  })
  assert.equal(created.status, 200, JSON.stringify(created.body))
  const confirmed = await host.api(`/tp/api/scenarios/${created.body.item.id}`, {
    method: 'PATCH',
    body: JSON.stringify({ status: 'confirmed' }),
  })
  assert.equal(confirmed.status, 200, JSON.stringify(confirmed.body))
  const flowCase = await host.api('/tp/api/cases', {
    method: 'POST',
    body: JSON.stringify({
      kind: 'api',
      priority: 'P1',
      title: `${input.name}用例`,
      scenarioId: created.body.item.id,
      steps: ['执行节点流'],
    }),
  })
  assert.ok([200, 201].includes(flowCase.status), JSON.stringify(flowCase.body))
  return { ...created.body.item, interface: iface.body.item }
}

async function waitBatch(host, batchId) {
  let detail
  for (let index = 0; index < 160; index += 1) {
    detail = await host.api(`/tp/api/batch-runs/${batchId}`)
    assert.equal(detail.status, 200, JSON.stringify(detail.body))
    if (!['queued', 'running'].includes(detail.body.batch.status)) return detail
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
  return detail
}

test('A16 业务流程批量结果：成功/失败/未执行汇总、步骤摘要及报告/覆盖率联动', async () => {
  const target = await startTarget()
  const host = await startFakeHost()
  try {
    const env = await host.api('/tp/api/environments', {
      method: 'POST',
      body: JSON.stringify({ name: 'A16 流程靶机', baseUrl: target.baseUrl, variables: [] }),
    })
    assert.ok([200, 201].includes(env.status), JSON.stringify(env.body))
    const good = await createFlow(host, {
      name: 'A16 下单主流程',
      interfaceName: 'A16 下单',
      path: '/good',
      module: 'A16 订单',
    })
    const bad = await createFlow(host, {
      name: 'A16 超卖失败流程',
      interfaceName: 'A16 库存校验',
      path: '/bad',
      module: 'A16 订单',
    })

    const started = await host.api('/tp/api/scenarios/run-all', {
      method: 'POST',
      body: JSON.stringify({ environmentId: env.body.item.id, scenarioIds: [good.id, bad.id] }),
    })
    assert.equal(started.status, 202, JSON.stringify(started.body))
    const batchId = started.body.batchRun.id
    assert.equal(started.body.batchRun.targets.length, 2)
    assert.deepEqual(
      started.body.batchRun.targets.map((item) => item.id),
      [good.id, bad.id],
    )
    assert.equal(started.body.batchRun.currentTargetId, good.id)

    const detail = await waitBatch(host, batchId)
    assert.equal(detail.body.batch.status, 'failed', JSON.stringify(detail.body))
    assert.equal(detail.body.batch.counts.total, 2)
    assert.equal(detail.body.batch.counts.passed, 1)
    assert.equal(detail.body.batch.counts.failed, 1)
    assert.equal(detail.body.targets.length, 2)
    assert.equal(detail.body.targets[0].status, 'passed')
    assert.equal(detail.body.targets[1].status, 'failed')
    assert.equal(detail.body.targets[0].title, 'A16 下单主流程')
    assert.equal(detail.body.targets[1].title, 'A16 超卖失败流程')
    assert.equal(detail.body.targets[0].runId, detail.body.childRuns[0].id)
    assert.equal(detail.body.targets[1].runId, detail.body.childRuns[1].id)
    assert.deepEqual(detail.body.targets[0].stepSummary, {
      total: 1,
      passed: 1,
      failed: 0,
      skipped: 0,
      running: 0,
    })
    assert.equal(detail.body.targets[1].stepSummary.failed, 1)
    assert.equal(detail.body.targets[0].steps.length, 1)
    assert.equal(detail.body.targets[0].steps[0].name, 'A16 下单主流程步骤')
    assert.equal(detail.body.targets[0].steps[0].status, 'passed')
    assert.equal(detail.body.targets[0].steps[0].statusCode, 200)
    assert.equal(detail.body.targets[1].steps[0].status, 'failed')
    assert.match(detail.body.targets[1].steps[0].error, /断言未通过/)
    assert.ok(detail.body.targets[1].error, '失败流程应返回失败摘要')
    assert.equal('request' in detail.body.targets[0].steps[0], false)
    assert.equal('response' in detail.body.targets[0].steps[0], false)

    // 与测试报告/运行记录联动：两条批量运行均为 scenario 运行且带 parentBatchId。
    const runs = await host.api('/tp/api/runs?kind=scenario&limit=100')
    assert.equal(runs.status, 200, JSON.stringify(runs.body))
    const batchRuns = runs.body.items.filter((item) => item.parentBatchId === batchId)
    assert.equal(batchRuns.length, 2)
    assert.deepEqual(batchRuns.map((item) => item.status).sort(), ['failed', 'passed'])

    // 覆盖率与流程步骤执行联动：接口的验证状态/执行次数来自真实流程运行。
    const coverage = await host.api(`/tp/api/interfaces/coverage?environmentId=${env.body.item.id}`)
    assert.equal(coverage.status, 200, JSON.stringify(coverage.body))
    const goodRow = coverage.body.interfaces.find((item) => item.id === good.interface.id)
    const badRow = coverage.body.interfaces.find((item) => item.id === bad.interface.id)
    assert.equal(goodRow.validation.status, 'passed')
    assert.equal(goodRow.validation.passCount, 1)
    assert.equal(badRow.validation.status, 'failed')
    assert.equal(badRow.validation.failCount, 1)
    assert.equal(goodRow.flowCovered, true)

    // 活跃批次：已匹配流程显示真实结果，当前目标执行中，其余为待执行。
    const manual = await host.api('/tp/api/batch-runs', {
      method: 'POST',
      body: JSON.stringify({ kind: 'suite', scope: 'scenario', childRunIds: [detail.body.childRuns[0].id] }),
    })
    assert.equal(manual.status, 201, JSON.stringify(manual.body))
    const manualId = manual.body.item.id
    const manualTable = host.tables.get('batchruns')
    const active = {
      ...manual.body.item,
      status: 'running',
      background: false,
      counts: { total: 3, passed: 1, failed: 0, canceled: 0, interrupted: 0 },
      currentTitle: '待执行中的当前流程',
      currentTargetId: bad.id,
      targets: [
        { id: good.id, title: good.name, kind: 'scenario' },
        { id: bad.id, title: bad.name, kind: 'scenario' },
        { id: 'SCN-A16-QUEUED', title: 'A16 排队流程', kind: 'scenario' },
      ],
    }
    await manualTable.set(manualId, active)
    const live = await host.api(`/tp/api/batch-runs/${manualId}`)
    assert.equal(live.status, 200, JSON.stringify(live.body))
    assert.equal(live.body.batch.status, 'running')
    assert.deepEqual(
      live.body.targets.map((item) => item.status),
      ['passed', 'running', 'pending'],
    )
    assert.equal(live.body.targets[2].runId, null)
    assert.equal(live.body.targets[2].steps.length, 0)

    // 宿主重启/进程退出后的后台批次：未启动的目标应显示“未执行”而不再永久挂起。
    await manualTable.set('BRUN-A16-UNEXECUTED', {
      ...active,
      id: 'BRUN-A16-UNEXECUTED',
      background: true,
      childRunIds: [],
      counts: { total: 2, passed: 0, failed: 0, canceled: 0, interrupted: 0 },
      targets: [
        { id: bad.id, title: bad.name, kind: 'scenario' },
        { id: 'SCN-A16-NEVER', title: 'A16 永不执行的流程', kind: 'scenario' },
      ],
    })
    const stale = await host.api('/tp/api/batch-runs/BRUN-A16-UNEXECUTED')
    assert.equal(stale.status, 200, JSON.stringify(stale.body))
    assert.equal(stale.body.batch.status, 'interrupted')
    assert.equal(stale.body.batch.counts.interrupted, 2)
    assert.deepEqual(
      stale.body.targets.map((item) => item.status),
      ['not_run', 'not_run'],
    )
    assert.equal(stale.body.targets[0].runId, null)
  } finally {
    await host.close()
    await target.close()
  }
})
