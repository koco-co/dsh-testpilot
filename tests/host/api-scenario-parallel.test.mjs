/**
 * A11 节点流并行与夹具后置清理单测：真实本地 HTTP 靶机验证重叠并发、结果顺序与 finally 清理。
 */
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import test from 'node:test'
import { startFakeHost } from '../helpers/fake-host.mjs'

/** 可控本地靶机：/barrier 需要两个请求同时到达才放行，超时返回 500；记录并发峰值。 */
async function startControlTarget() {
  const barrierArrivals = []
  const cleanupArrivals = []
  let active = 0
  let maxActive = 0
  let waiting = []
  const server = createServer((req, res) => {
    req.resume()
    active += 1
    maxActive = Math.max(maxActive, active)
    const finish = (status, body) => {
      if (res.writableEnded) return
      res.writeHead(status, { 'content-type': 'application/json' })
      res.end(JSON.stringify(body))
      active -= 1
    }
    if (req.url === '/barrier') {
      barrierArrivals.push(Date.now())
      waiting.push({ finish, res })
      if (waiting.length >= 2) {
        const ready = waiting
        waiting = []
        for (const item of ready) item.finish(200, { ok: true })
        return
      }
      const timer = setTimeout(() => {
        const index = waiting.findIndex((item) => item.res === res)
        if (index >= 0) waiting.splice(index, 1)
        finish(500, { error: 'barrier timeout: requests were not concurrent' })
      }, 1500)
      res.on('close', () => clearTimeout(timer))
      return
    }
    if (req.url === '/cleanup') {
      cleanupArrivals.push(Date.now())
      finish(200, { cleaned: true })
      return
    }
    if (req.url === '/fail') {
      finish(500, { error: 'boom' })
      return
    }
    finish(404, { error: 'not found' })
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  return {
    baseUrl: `http://127.0.0.1:${server.address().port}`,
    barrierArrivals,
    cleanupArrivals,
    get maxActive() {
      return maxActive
    },
    async close() {
      server.closeAllConnections?.()
      await new Promise((resolve) => server.close(resolve))
    },
  }
}

async function createTargetEnv(host, baseUrl) {
  const res = await host.api('/tp/api/environments', {
    method: 'POST',
    body: JSON.stringify({ name: 'A11 本地靶机', baseUrl, variables: [] }),
  })
  assert.ok([200, 201].includes(res.status), JSON.stringify(res.body))
  return res.body.item
}

async function createRequestInterface(host, name, path) {
  const res = await host.api('/tp/api/interfaces', {
    method: 'POST',
    body: JSON.stringify({ name, method: 'GET', path, module: 'A11 并发', summary: 'A11', status: 'confirmed' }),
  })
  assert.equal(res.status, 201, JSON.stringify(res.body))
  return res.body.item
}

test('A11 并行节点：相邻步骤真实并发发送、结果保持原顺序，控制流步骤拒绝并行标记', async () => {
  const target = await startControlTarget()
  const host = await startFakeHost()
  try {
    const env = await createTargetEnv(host, target.baseUrl)
    const iface = await createRequestInterface(host, 'A11 屏障接口', '/barrier')
    const created = await host.api('/tp/api/scenarios', {
      method: 'POST',
      body: JSON.stringify({
        name: 'A11 并行节点流',
        steps: [
          { kind: 'request', interfaceId: iface.id, name: '并行 A', parallel_with_next: true },
          { kind: 'request', interfaceId: iface.id, name: '并行 B' },
        ],
      }),
    })
    assert.equal(created.status, 200, JSON.stringify(created.body))
    assert.equal(created.body.item.steps[0].parallel_with_next, true)
    assert.equal(created.body.item.steps[1].parallel_with_next, undefined)

    const confirmed = await host.api(`/tp/api/scenarios/${created.body.item.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ status: 'confirmed' }),
    })
    assert.equal(confirmed.status, 200, JSON.stringify(confirmed.body))
    const executed = await host.api(`/tp/api/scenarios/${created.body.item.id}/execute`, {
      method: 'POST',
      body: JSON.stringify({ environmentId: env.id, timeoutMs: 8000 }),
    })
    assert.equal(executed.status, 200, JSON.stringify(executed.body))
    assert.equal(executed.body.result.status, 'passed', JSON.stringify(executed.body.result))
    assert.equal(target.barrierArrivals.length, 2)
    assert.ok(target.maxActive >= 2, `最大并发应为 2，实际 ${target.maxActive}`)
    assert.ok(
      Math.abs(target.barrierArrivals[0] - target.barrierArrivals[1]) < 1000,
      `两请求到达间隔过大：${target.barrierArrivals.join(',')}`,
    )
    assert.deepEqual(
      executed.body.result.steps.map((step) => step.name),
      ['并行 A', '并行 B'],
    )
    assert.deepEqual(
      executed.body.result.steps.map((step) => step.status),
      ['passed', 'passed'],
    )

    const rejected = await host.api('/tp/api/scenarios', {
      method: 'POST',
      body: JSON.stringify({
        name: 'A11 非法并发',
        steps: [
          { kind: 'condition', conditionExpr: '1 == 1', parallel_with_next: true },
          { kind: 'wait', waitMs: 10 },
        ],
      }),
    })
    assert.equal(rejected.status, 422, JSON.stringify(rejected.body))
    assert.ok(JSON.stringify(rejected.body).includes('控制流步骤不支持 parallel_with_next'))
  } finally {
    await host.close()
    await target.close()
  }
})

test('A11 夹具后置清理：afterSteps 通过 API 持久化并在主流程失败后仍真实执行', async () => {
  const target = await startControlTarget()
  const host = await startFakeHost()
  try {
    const env = await createTargetEnv(host, target.baseUrl)
    const failIface = await createRequestInterface(host, 'A11 失败接口', '/fail')
    const cleanupIface = await createRequestInterface(host, 'A11 清理接口', '/cleanup')
    const fixture = await host.api('/tp/api/fixtures', {
      method: 'POST',
      body: JSON.stringify({
        name: 'A11 失败清理夹具',
        description: '主流程失败也必须执行清理',
        steps: [],
        afterSteps: [{ kind: 'request', interfaceId: cleanupIface.id, name: '清理测试数据' }],
      }),
    })
    assert.equal(fixture.status, 201, JSON.stringify(fixture.body))
    assert.equal(fixture.body.item.afterSteps.length, 1)
    assert.equal(fixture.body.item.afterSteps[0].interfaceId, cleanupIface.id)

    const scenario = await host.api('/tp/api/scenarios', {
      method: 'POST',
      body: JSON.stringify({
        name: 'A11 清理联动节点流',
        fixtureId: fixture.body.item.id,
        steps: [
          {
            kind: 'request',
            interfaceId: failIface.id,
            name: '预期失败步骤',
            assertions: [{ type: 'status', expected: 200 }],
          },
        ],
      }),
    })
    assert.equal(scenario.status, 200, JSON.stringify(scenario.body))
    const confirmed = await host.api(`/tp/api/scenarios/${scenario.body.item.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ status: 'confirmed' }),
    })
    assert.equal(confirmed.status, 200, JSON.stringify(confirmed.body))
    const executed = await host.api(`/tp/api/scenarios/${scenario.body.item.id}/execute`, {
      method: 'POST',
      body: JSON.stringify({ environmentId: env.id, timeoutMs: 8000 }),
    })
    assert.equal(executed.status, 200, JSON.stringify(executed.body))
    assert.equal(executed.body.result.status, 'failed', JSON.stringify(executed.body.result))
    assert.equal(executed.body.result.steps[0].status, 'failed')
    assert.equal(target.cleanupArrivals.length, 1, '主流程失败后仍应执行一次 afterSteps 清理')
    assert.ok(target.cleanupArrivals[0] > 0)

    const reloaded = await host.api('/tp/api/fixtures')
    assert.equal(reloaded.status, 200)
    const persisted = reloaded.body.items.find((item) => item.id === fixture.body.item.id)
    assert.ok(persisted, '夹具应在列表中可回读')
    assert.equal(persisted.afterSteps[0].interfaceId, cleanupIface.id)
  } finally {
    await host.close()
    await target.close()
  }
})
