/**
 * 独立域测试：性能数据集 CRUD、性能计划 L2 守卫、乐观锁与删除保护（原 smoke-host v1.13 / #306）。
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { startFakeHost } from '../helpers/fake-host.mjs'

test('perf datasets 与 perf plans CRUD、乐观锁与仅令牌 L2 阻断', async () => {
  const host = await startFakeHost()
  try {
    const scn = await host.api('/tp/api/perf/scenarios', {
      method: 'POST',
      body: JSON.stringify({
        name: '压测基线场景',
        url: 'http://127.0.0.1:4173/health',
        method: 'GET',
        vus: 2,
        durationSec: 1,
      }),
    })
    assert.equal(scn.status, 201)
    const scenarioId = scn.body.item.id

    const ds = await host.api('/tp/api/perf/datasets', {
      method: 'POST',
      body: JSON.stringify({ name: '压测数据集', description: 'unit', rows: [{ k: '1' }] }),
    })
    assert.equal(ds.status, 201)
    const dsId = ds.body.item.id

    const dsEdit1 = await host.api(`/tp/api/perf/datasets/${dsId}`, {
      method: 'PATCH',
      body: JSON.stringify({ description: 'unit2', expectedVersion: 1 }),
    })
    assert.equal(dsEdit1.status, 200)
    const dsStale = await host.api(`/tp/api/perf/datasets/${dsId}`, {
      method: 'PATCH',
      body: JSON.stringify({ description: 'stale', expectedVersion: 1 }),
    })
    assert.equal(dsStale.status, 409)

    const tokenOnlyEnabled = await host.tokenOnly('/tp/api/perf/plans', {
      method: 'POST',
      body: JSON.stringify({ name: '越权启用', scenarioId, cron: '0 9 * * *', enabled: true }),
    })
    assert.equal(tokenOnlyEnabled.status, 403)

    const badCron = await host.api('/tp/api/perf/plans', {
      method: 'POST',
      body: JSON.stringify({ name: '坏 cron', scenarioId, cron: 'bad', enabled: false }),
    })
    assert.equal(badCron.status, 422)

    const plan = await host.api('/tp/api/perf/plans', {
      method: 'POST',
      body: JSON.stringify({ name: '压测定时计划', scenarioId, datasetId: dsId, cron: '0 9 * * *', enabled: false }),
    })
    assert.equal(plan.status, 201)
    const planId = plan.body.item.id

    const planEdit1 = await host.api(`/tp/api/perf/plans/${planId}`, {
      method: 'PATCH',
      body: JSON.stringify({ name: '压测定时计划v2', expectedVersion: 1 }),
    })
    assert.equal(planEdit1.status, 200)
    const planStale = await host.api(`/tp/api/perf/plans/${planId}`, {
      method: 'PATCH',
      body: JSON.stringify({ name: 'stale', expectedVersion: 1 }),
    })
    assert.equal(planStale.status, 409)

    const dsBusyCheck = await host.api(`/tp/api/perf/scenarios/${scenarioId}`, {
      method: 'PATCH',
      body: JSON.stringify({ datasetId: dsId }),
    })
    assert.equal(dsBusyCheck.status, 200)

    const dsBusy = await host.api(`/tp/api/perf/datasets/${dsId}`, { method: 'DELETE' })
    assert.equal(dsBusy.status, 409)

    assert.equal(
      (
        await host.api(`/tp/api/perf/scenarios/${scenarioId}`, {
          method: 'PATCH',
          body: JSON.stringify({ datasetId: null }),
        })
      ).status,
      200,
    )
    assert.equal((await host.api(`/tp/api/perf/plans/${planId}`, { method: 'DELETE' })).status, 200)
    assert.equal((await host.api(`/tp/api/perf/datasets/${dsId}`, { method: 'DELETE' })).status, 200)
  } finally {
    await host.close()
  }
})
