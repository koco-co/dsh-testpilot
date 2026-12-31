/**
 * A12 套件后台执行单测：202 立即返回、批次进度/计数准确、运行记录刷新、进程退出遗留批次判定。
 */
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import test from 'node:test'
import { startFakeHost } from '../helpers/fake-host.mjs'

async function startSlowTarget() {
  const server = createServer((req, res) => {
    req.resume()
    const delay = req.url === '/slow' ? 450 : 5
    setTimeout(() => {
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ ok: true, path: req.url }))
    }, delay)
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

async function createEnv(host, baseUrl) {
  const res = await host.api('/tp/api/environments', {
    method: 'POST',
    body: JSON.stringify({ name: 'A12 套件靶机', baseUrl, variables: [] }),
  })
  assert.ok([200, 201].includes(res.status), JSON.stringify(res.body))
  return res.body.item
}

async function createScenario(host, name, path, interfaceName) {
  const iface = await host.api('/tp/api/interfaces', {
    method: 'POST',
    body: JSON.stringify({
      name: interfaceName,
      method: 'GET',
      path,
      module: 'A12 套件',
      summary: 'A12',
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
  assert.equal(created.status, 200, JSON.stringify(created.body))
  const confirmed = await host.api(`/tp/api/scenarios/${created.body.item.id}`, {
    method: 'PATCH',
    body: JSON.stringify({ status: 'confirmed' }),
  })
  assert.equal(confirmed.status, 200, JSON.stringify(confirmed.body))
  return confirmed.body.item
}

test('A12 套件后台执行：立即返回 202，总进度准确且子运行最终落库', async () => {
  const target = await startSlowTarget()
  const host = await startFakeHost()
  try {
    const env = await createEnv(host, target.baseUrl)
    const slow = await createScenario(host, 'A12 慢节点流', '/slow', 'A12 慢接口')
    const fast = await createScenario(host, 'A12 快节点流', '/fast', 'A12 快接口')
    const suiteRes = await host.api('/tp/api/suites', {
      method: 'POST',
      body: JSON.stringify({ name: 'A12 后台套件', kind: 'scenario', scenarioIds: [slow.id, fast.id] }),
    })
    assert.equal(suiteRes.status, 201, JSON.stringify(suiteRes.body))
    const suite = suiteRes.body.item

    const startedAt = Date.now()
    const started = await host.api(`/tp/api/suites/${suite.id}/run?async=1`, {
      method: 'POST',
      body: JSON.stringify({ environmentId: env.id, timeoutMs: 8000 }),
    })
    assert.equal(started.status, 202, JSON.stringify(started.body))
    assert.equal(started.body.async, true)
    assert.equal(started.body.batchRun.id.startsWith('BRUN-'), true)
    assert.equal(started.body.batchRun.status, 'queued')
    assert.equal(started.body.batchRun.background, true)
    assert.equal(started.body.batchRun.currentTitle, 'A12 慢节点流')
    assert.deepEqual(started.body.batchRun.counts, {
      total: 2,
      passed: 0,
      failed: 0,
      canceled: 0,
      interrupted: 0,
    })
    assert.ok(Date.now() - startedAt < 400, `后台接口应立即返回，实际耗时 ${Date.now() - startedAt}ms`)

    const batchId = started.body.batchRun.id
    const early = await host.api(`/tp/api/batch-runs/${batchId}`)
    assert.equal(early.status, 200, JSON.stringify(early.body))
    assert.ok(['queued', 'running'].includes(early.body.batch.status), JSON.stringify(early.body.batch))
    assert.equal(early.body.batch.counts.total, 2)
    assert.equal(early.body.batch.counts.passed, 0)
    assert.equal(early.body.batch.background, true)
    assert.equal(early.body.batch.status === 'interrupted', false, '执行中的后台批次不能被误判为中断')

    let detail = early
    for (let index = 0; index < 120; index += 1) {
      await new Promise((resolve) => setTimeout(resolve, 50))
      detail = await host.api(`/tp/api/batch-runs/${batchId}`)
      assert.equal(detail.status, 200, JSON.stringify(detail.body))
      if (!['queued', 'running'].includes(detail.body.batch.status)) break
    }
    assert.equal(detail.body.batch.status, 'passed', JSON.stringify(detail.body))
    assert.equal(detail.body.batch.finishedAt !== null, true)
    assert.equal(detail.body.batch.currentTitle, null)
    assert.deepEqual(detail.body.batch.counts, {
      total: 2,
      passed: 2,
      failed: 0,
      canceled: 0,
      interrupted: 0,
    })
    assert.equal(detail.body.batch.childRunIds.length, 2)
    assert.equal(detail.body.childRuns.length, 2)
    assert.equal(
      detail.body.childRuns.every((run) => run.status === 'passed'),
      true,
    )

    const list = await host.api('/tp/api/batch-runs')
    const listed = list.body.items.find((item) => item.id === batchId)
    assert.ok(listed, '批次应出现在运行记录列表')
    assert.equal(listed.status, 'passed')
    assert.equal(listed.counts.total, 2)
    assert.equal(listed.counts.passed, 2)
  } finally {
    await host.close()
    await target.close()
  }
})

test('A12 进程退出遗留批次：后台 running 自动校正为 interrupted，手工批次不受影响', async () => {
  const host = await startFakeHost()
  try {
    if (!host.tables.has('batchruns')) host.tables.set('batchruns', new Map())
    const batchTable = host.tables.get('batchruns')
    assert.equal(typeof batchTable?.set, 'function', 'fake host 应暴露 batchruns 原始表')
    const at = '2026-12-31T10:00:00.000Z'
    batchTable.set('BRUN-STALE-A12', {
      id: 'BRUN-STALE-A12',
      projectId: 'PROJ-001',
      kind: 'suite',
      scope: 'scenario',
      status: 'running',
      background: true,
      currentTitle: '正在执行第二步',
      childRunIds: [],
      counts: { total: 3, passed: 1, failed: 0, canceled: 0, interrupted: 0 },
      createdAt: at,
      updatedAt: at,
      finishedAt: null,
    })

    const detail = await host.api('/tp/api/batch-runs/BRUN-STALE-A12')
    assert.equal(detail.status, 200, JSON.stringify(detail.body))
    assert.equal(detail.body.batch.status, 'interrupted')
    assert.deepEqual(detail.body.batch.counts, {
      total: 3,
      passed: 1,
      failed: 0,
      canceled: 0,
      interrupted: 2,
    })
    assert.equal(detail.body.batch.currentTitle, null)
    assert.match(detail.body.batch.error, /中断/)
    assert.ok(detail.body.batch.finishedAt)

    const list = await host.api('/tp/api/batch-runs')
    const listed = list.body.items.find((item) => item.id === 'BRUN-STALE-A12')
    assert.equal(listed?.status, 'interrupted')

    const manual = await host.api('/tp/api/batch-runs', {
      method: 'POST',
      body: JSON.stringify({ kind: 'suite', scope: 'scenario', childRunIds: [] }),
    })
    assert.equal(manual.status, 201, JSON.stringify(manual.body))
    const manualDetail = await host.api(`/tp/api/batch-runs/${manual.body.item.id}`)
    assert.equal(manualDetail.body.batch.status, 'running', '手工登记的批次不能按后台遗留中断处理')
  } finally {
    await host.close()
  }
})
