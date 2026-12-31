/**
 * A19 测试套件编排单测：并行/串行、停用/缺失/未确认过滤、复制、立即执行计划过滤。
 */
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import test from 'node:test'
import { startFakeHost } from '../helpers/fake-host.mjs'

async function startTrackedTarget() {
  const stats = { active: 0, maxActive: 0 }
  const server = createServer((req, res) => {
    req.resume()
    stats.active += 1
    stats.maxActive = Math.max(stats.maxActive, stats.active)
    setTimeout(() => {
      stats.active -= 1
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ ok: true, path: req.url }))
    }, 250)
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  return {
    baseUrl: `http://127.0.0.1:${server.address().port}`,
    stats,
    async close() {
      server.closeAllConnections?.()
      await new Promise((resolve) => server.close(resolve))
    },
  }
}

async function createConfirmedScenario(host, name, path) {
  const iface = await host.api('/tp/api/interfaces', {
    method: 'POST',
    body: JSON.stringify({
      name: `A19 接口 ${name}`,
      method: 'GET',
      path,
      module: 'A19 套件',
      summary: 'A19',
      status: 'confirmed',
    }),
  })
  assert.equal(iface.status, 201, JSON.stringify(iface.body))
  const created = await host.api('/tp/api/scenarios', {
    method: 'POST',
    body: JSON.stringify({
      name,
      steps: [{ kind: 'request', interfaceId: iface.body.item.id, name: `${name}步骤` }],
    }),
  })
  assert.ok([200, 201].includes(created.status), JSON.stringify(created.body))
  const confirmed = await host.api(`/tp/api/scenarios/${created.body.item.id}`, {
    method: 'PATCH',
    body: JSON.stringify({ status: 'confirmed' }),
  })
  assert.equal(confirmed.status, 200, JSON.stringify(confirmed.body))
  return confirmed.body.item
}

test('A19 套件：并行执行、停用/缺失/未确认过滤、复制与立即执行计划过滤', async () => {
  const target = await startTrackedTarget()
  const host = await startFakeHost()
  try {
    const envRes = await host.api('/tp/api/environments', {
      method: 'POST',
      body: JSON.stringify({ name: 'A19 套件靶机', baseUrl: target.baseUrl, variables: [] }),
    })
    assert.ok([200, 201].includes(envRes.status), JSON.stringify(envRes.body))
    const env = envRes.body.item

    const runnableA = await createConfirmedScenario(host, 'A19 可执行 A', '/a')
    const runnableB = await createConfirmedScenario(host, 'A19 可执行 B', '/b')
    const disabledC = await createConfirmedScenario(host, 'A19 停用 C', '/c')
    const draftD = await createConfirmedScenario(host, 'A19 未确认 D', '/d')
    const missingE = await createConfirmedScenario(host, 'A19 缺失 E', '/e')

    const parallelRes = await host.api('/tp/api/suites', {
      method: 'POST',
      body: JSON.stringify({
        name: 'A19 并行套件',
        kind: 'scenario',
        scenarioIds: [runnableA.id, runnableB.id],
        executionMode: 'parallel',
        concurrency: 2,
      }),
    })
    assert.equal(parallelRes.status, 201, JSON.stringify(parallelRes.body))
    const parallelSuite = parallelRes.body.item
    assert.equal(parallelSuite.executionMode, 'parallel')
    assert.equal(parallelSuite.concurrency, 2)

    const parallelRun = await host.api(`/tp/api/suites/${parallelSuite.id}/run`, {
      method: 'POST',
      body: JSON.stringify({ environmentId: env.id, timeoutMs: 8000 }),
    })
    assert.equal(parallelRun.status, 200, JSON.stringify(parallelRun.body))
    assert.equal(parallelRun.body.results.length, 2)
    assert.equal(
      parallelRun.body.results.every((item) => item.status === 'passed'),
      true,
    )
    assert.equal(parallelRun.body.batchRun.executionMode, 'parallel')
    assert.equal(parallelRun.body.batchRun.concurrency, 2)
    assert.equal(parallelRun.body.batchRun.skippedTargets, undefined)
    assert.deepEqual(parallelRun.body.batchRun.counts, {
      total: 2,
      passed: 2,
      failed: 0,
      canceled: 0,
      interrupted: 0,
    })
    assert.equal(target.stats.maxActive, 2, '并行套件应同时执行两个节点流')

    const detailRes = await host.api('/tp/api/suites', {
      method: 'POST',
      body: JSON.stringify({
        name: 'A19 编排套件',
        kind: 'scenario',
        scenarioIds: [runnableA.id, disabledC.id, draftD.id, missingE.id],
        disabledIds: [disabledC.id],
      }),
    })
    assert.equal(detailRes.status, 201, JSON.stringify(detailRes.body))
    const detailSuite = detailRes.body.item
    assert.equal(detailSuite.executionMode, 'serial')
    assert.equal(detailSuite.concurrency, 1)
    assert.deepEqual(detailSuite.disabledIds, [disabledC.id])

    const draftPatch = await host.api(`/tp/api/scenarios/${draftD.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ status: 'draft' }),
    })
    assert.equal(draftPatch.status, 200, JSON.stringify(draftPatch.body))
    host.tables.get('scenarios').delete(missingE.id)

    const patchRes = await host.api(`/tp/api/suites/${detailSuite.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ disabledIds: [disabledC.id, 'SCN-999'], expectedVersion: detailSuite.version }),
    })
    assert.equal(patchRes.status, 200, JSON.stringify(patchRes.body))
    assert.deepEqual(patchRes.body.item.disabledIds, [disabledC.id], '非成员/缺失成员不写入停用列表')

    target.stats.maxActive = 0
    const serialRun = await host.api(`/tp/api/suites/${detailSuite.id}/run`, {
      method: 'POST',
      body: JSON.stringify({ environmentId: env.id, timeoutMs: 8000 }),
    })
    assert.equal(serialRun.status, 200, JSON.stringify(serialRun.body))
    assert.equal(serialRun.body.results.length, 1)
    assert.equal(serialRun.body.results[0].status, 'passed')
    assert.equal(serialRun.body.batchRun.executionMode, 'serial')
    assert.equal(serialRun.body.batchRun.counts.total, 1)
    assert.deepEqual(serialRun.body.batchRun.skippedTargets.map((item) => item.reason).sort(), [
      'disabled',
      'missing',
      'unconfirmed',
    ])
    assert.equal(target.stats.maxActive, 1, '串行套件不应并发执行')

    const copyRes = await host.api(`/tp/api/suites/${detailSuite.id}/copy`, { method: 'POST' })
    assert.equal(copyRes.status, 201, JSON.stringify(copyRes.body))
    const copied = copyRes.body.item
    assert.notEqual(copied.id, detailSuite.id)
    assert.equal(copied.name, 'A19 编排套件（副本）')
    assert.deepEqual(copied.scenarioIds, detailSuite.scenarioIds)
    assert.deepEqual(copied.disabledIds, [disabledC.id])
    assert.equal(copied.version, 1)
    const renameOriginal = await host.api(`/tp/api/suites/${detailSuite.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ name: 'A19 编排套件（已改名）', expectedVersion: patchRes.body.item.version }),
    })
    assert.equal(renameOriginal.status, 200, JSON.stringify(renameOriginal.body))
    const copiedAfter = await host.api(`/tp/api/suites?kind=scenario`)
    assert.equal(
      copiedAfter.body.items.find((item) => item.id === copied.id)?.name,
      'A19 编排套件（副本）',
      '复制套件应与原套件独立',
    )

    const planRes = await host.api('/tp/api/plans', {
      method: 'POST',
      body: JSON.stringify({
        name: 'A19 编排计划',
        suiteId: detailSuite.id,
        environmentId: env.id,
        cron: '0 9 * * 1-5',
        enabled: false,
      }),
    })
    assert.equal(planRes.status, 201, JSON.stringify(planRes.body))
    const planRun = await host.api(`/tp/api/plans/${planRes.body.item.id}/run`, {
      method: 'POST',
      body: JSON.stringify({ environmentId: env.id, timeoutMs: 8000 }),
    })
    assert.equal(planRun.status, 200, JSON.stringify(planRun.body))
    assert.equal(planRun.body.results.length, 1)
    assert.equal(planRun.body.skippedTargets.length, 3)
    assert.deepEqual(planRun.body.skippedTargets.map((item) => item.reason).sort(), [
      'disabled',
      'missing',
      'unconfirmed',
    ])
    assert.equal(planRun.body.plan.lastRunId, planRun.body.results[0].runId)

    const allDisabledRes = await host.api(`/tp/api/suites/${detailSuite.id}`, {
      method: 'PATCH',
      body: JSON.stringify({
        disabledIds: [runnableA.id, disabledC.id],
        expectedVersion: renameOriginal.body.item.version,
      }),
    })
    assert.equal(allDisabledRes.status, 200, JSON.stringify(allDisabledRes.body))
    const blocked = await host.api(`/tp/api/suites/${detailSuite.id}/run`, {
      method: 'POST',
      body: JSON.stringify({ environmentId: env.id }),
    })
    assert.equal(blocked.status, 422, JSON.stringify(blocked.body))
    assert.match(String(blocked.body.error), /没有可执行的节点流/)
    assert.match(String(blocked.body.error), /跳过停用 2、缺失 1、未确认 1/)
  } finally {
    await host.close()
    await target.close()
  }
})
