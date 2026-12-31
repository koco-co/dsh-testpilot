/**
 * A14 业务流程单测：模块/s cenarioIds 过滤、草稿拒绝、复制流程、后台批次进度与子运行落库。
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { createServer } from 'node:http'
import { startFakeHost } from '../helpers/fake-host.mjs'

async function startTarget() {
  const server = createServer((req, res) => {
    req.resume()
    setTimeout(() => {
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ ok: true, path: req.url }))
    }, 60)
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
      summary: 'A14',
      status: 'confirmed',
    }),
  })
  assert.equal(iface.status, 201, JSON.stringify(iface.body))
  const created = await host.api('/tp/api/scenarios', {
    method: 'POST',
    body: JSON.stringify({
      name: input.name,
      description: input.description ?? '',
      module: input.module,
      steps: [{ kind: 'request', interfaceId: iface.body.item.id, name: `${input.name}步骤` }],
    }),
  })
  assert.equal(created.status, 200, JSON.stringify(created.body))
  if (input.confirmed) {
    const confirmed = await host.api(`/tp/api/scenarios/${created.body.item.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ status: 'confirmed' }),
    })
    assert.equal(confirmed.status, 200, JSON.stringify(confirmed.body))
  }
  return created.body.item
}

async function createEnv(host, baseUrl) {
  const res = await host.api('/tp/api/environments', {
    method: 'POST',
    body: JSON.stringify({ name: 'A14 流程靶机', baseUrl, variables: [] }),
  })
  assert.ok([200, 201].includes(res.status), JSON.stringify(res.body))
  return res.body.item
}

test('A14 业务流程：过滤仅运行已确认流程、复制草稿并推进后台批次', async () => {
  const target = await startTarget()
  const host = await startFakeHost()
  try {
    const env = await createEnv(host, target.baseUrl)
    const order = await createFlow(host, {
      name: 'A14 订单主流程',
      interfaceName: 'A14 订单查询',
      path: '/order',
      module: 'A14 订单',
      confirmed: true,
    })
    const orderDraft = await createFlow(host, {
      name: 'A14 订单草稿',
      interfaceName: 'A14 订单草稿查询',
      path: '/order-draft',
      module: 'A14 订单',
      confirmed: false,
    })
    const user = await createFlow(host, {
      name: 'A14 用户主流程',
      interfaceName: 'A14 用户查询',
      path: '/user',
      module: 'A14 用户',
      confirmed: true,
    })

    const draftOnly = await host.api('/tp/api/scenarios/run-all', {
      method: 'POST',
      body: JSON.stringify({ environmentId: env.id, scenarioIds: [orderDraft.id] }),
    })
    assert.equal(draftOnly.status, 422, JSON.stringify(draftOnly.body))
    assert.ok(JSON.stringify(draftOnly.body).includes('没有可运行的已确认业务流程'))

    const startedAt = Date.now()
    const started = await host.api('/tp/api/scenarios/run-all', {
      method: 'POST',
      body: JSON.stringify({ environmentId: env.id, module: 'A14 订单' }),
    })
    assert.equal(started.status, 202, JSON.stringify(started.body))
    assert.equal(started.body.async, true)
    assert.equal(started.body.batchRun.status, 'queued')
    assert.equal(started.body.batchRun.background, true)
    assert.equal(started.body.batchRun.total, undefined)
    assert.ok(Date.now() - startedAt < 500, `后台接口应立即返回，实际耗时 ${Date.now() - startedAt}ms`)
    const batchId = started.body.batchRun.id

    let detail = await host.api(`/tp/api/batch-runs/${batchId}`)
    assert.equal(detail.status, 200, JSON.stringify(detail.body))
    assert.equal(detail.body.batch.scope, 'scenario')
    assert.equal(detail.body.batch.counts.total, 1)
    assert.ok(['queued', 'running', 'passed'].includes(detail.body.batch.status))
    for (let index = 0; index < 120; index += 1) {
      await new Promise((resolve) => setTimeout(resolve, 50))
      detail = await host.api(`/tp/api/batch-runs/${batchId}`)
      assert.equal(detail.status, 200, JSON.stringify(detail.body))
      if (!['queued', 'running'].includes(detail.body.batch.status)) break
    }
    assert.equal(detail.body.batch.status, 'passed', JSON.stringify(detail.body))
    assert.equal(detail.body.batch.counts.passed, 1)
    assert.equal(detail.body.batch.counts.total, 1)
    assert.equal(detail.body.batch.currentTitle, null)
    assert.equal(detail.body.batch.childRunIds.length, 1)
    assert.equal(detail.body.childRuns.length, 1)
    assert.equal(detail.body.childRuns[0].id, detail.body.batch.childRunIds[0])
    assert.equal(detail.body.childRuns[0].target, 'scenario://' + order.id)
    const child = await host.api(`/tp/api/runs/${detail.body.childRuns[0].id}`)
    assert.equal(child.status, 200, JSON.stringify(child.body))
    assert.equal(child.body.item.parentBatchId, batchId)
    assert.equal(child.body.item.request.url, 'scenario://' + order.id)
    assert.equal(child.body.item.steps[0].status, 'passed')

    const runSelected = await host.api('/tp/api/scenarios/run-all', {
      method: 'POST',
      body: JSON.stringify({ environmentId: env.id, scenarioIds: [order.id, orderDraft.id] }),
    })
    assert.equal(runSelected.status, 202, JSON.stringify(runSelected.body))
    assert.equal(runSelected.body.batchRun.counts.total, 1)
    assert.notEqual(runSelected.body.batchRun.id, batchId)
    assert.ok(!runSelected.body.batchRun.childRunIds.includes(orderDraft.id))

    const copied = await host.api(`/tp/api/scenarios/${order.id}/copy`, { method: 'POST' })
    assert.equal(copied.status, 200, JSON.stringify(copied.body))
    assert.notEqual(copied.body.item.id, order.id)
    assert.equal(copied.body.item.status, 'draft')
    assert.equal(copied.body.item.module, 'A14 订单')
    assert.equal(copied.body.item.steps.length, 1)
    assert.equal(copied.body.item.steps[0].interfaceId, order.steps[0].interfaceId)
    assert.ok(user.id && orderDraft.id)
  } finally {
    await host.close()
    await target.close()
  }
})
