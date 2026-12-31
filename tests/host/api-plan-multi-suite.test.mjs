/**
 * A20 多套件执行计划单测：顺序编排、跨套件去重、成员开关同步、缺失展示与批次记录。
 */
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import test from 'node:test'
import { startFakeHost } from '../helpers/fake-host.mjs'

async function startOrderedTarget() {
  const paths = []
  const server = createServer((req, res) => {
    req.resume()
    paths.push(req.url)
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ ok: true, path: req.url }))
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  return {
    baseUrl: `http://127.0.0.1:${server.address().port}`,
    paths,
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
      name: `A20 接口 ${name}`,
      method: 'GET',
      path,
      module: 'A20 计划',
      summary: 'A20',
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

test('A20 执行计划：多套件顺序去重、详情开关、缺失引用与批次统计', async () => {
  const target = await startOrderedTarget()
  const host = await startFakeHost()
  try {
    const envRes = await host.api('/tp/api/environments', {
      method: 'POST',
      body: JSON.stringify({ name: 'A20 计划靶机', baseUrl: target.baseUrl, variables: [] }),
    })
    assert.ok([200, 201].includes(envRes.status), JSON.stringify(envRes.body))
    const env = envRes.body.item

    const a = await createConfirmedScenario(host, 'A20 用例 A', '/a')
    const b = await createConfirmedScenario(host, 'A20 用例 B', '/b')
    const c = await createConfirmedScenario(host, 'A20 用例 C', '/c')
    const d = await createConfirmedScenario(host, 'A20 用例 D', '/d')
    const draft = await createConfirmedScenario(host, 'A20 草稿 E', '/e')
    const missing = await createConfirmedScenario(host, 'A20 缺失 F', '/f')

    const suite1Res = await host.api('/tp/api/suites', {
      method: 'POST',
      body: JSON.stringify({
        name: 'A20 套件一',
        kind: 'scenario',
        scenarioIds: [a.id, b.id, c.id],
        disabledIds: [c.id],
      }),
    })
    assert.equal(suite1Res.status, 201, JSON.stringify(suite1Res.body))
    const suite1 = suite1Res.body.item

    const suite2Res = await host.api('/tp/api/suites', {
      method: 'POST',
      body: JSON.stringify({
        name: 'A20 套件二',
        kind: 'scenario',
        scenarioIds: [b.id, d.id, draft.id, missing.id],
      }),
    })
    assert.equal(suite2Res.status, 201, JSON.stringify(suite2Res.body))
    const suite2 = suite2Res.body.item
    const draftPatch = await host.api(`/tp/api/scenarios/${draft.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ status: 'draft' }),
    })
    assert.equal(draftPatch.status, 200, JSON.stringify(draftPatch.body))
    host.tables.get('scenarios').delete(missing.id)

    const planRes = await host.api('/tp/api/plans', {
      method: 'POST',
      body: JSON.stringify({
        name: 'A20 多套件计划',
        description: '按顺序合并两个套件并去重',
        suiteIds: [suite1.id, suite2.id],
        environmentId: env.id,
        cron: '0 9 * * 1-5',
        enabled: false,
      }),
    })
    assert.equal(planRes.status, 201, JSON.stringify(planRes.body))
    const plan = planRes.body.item
    assert.deepEqual(plan.suiteIds, [suite1.id, suite2.id])
    assert.equal(plan.suiteId, suite1.id)
    assert.deepEqual(plan.suiteCount, 2)
    assert.equal(plan.description, '按顺序合并两个套件并去重')

    const listRes = await host.api('/tp/api/plans')
    assert.equal(listRes.status, 200)
    const listed = listRes.body.items.find((item) => item.id === plan.id)
    assert.deepEqual(listed.suiteIds, [suite1.id, suite2.id])
    assert.equal(listed.suiteCount, 2)

    const detailRes = await host.api(`/tp/api/plans/${plan.id}/detail`)
    assert.equal(detailRes.status, 200, JSON.stringify(detailRes.body))
    const detail = detailRes.body
    assert.deepEqual(detail.plan.suiteIds, [suite1.id, suite2.id])
    assert.deepEqual(
      detail.suites.map((suite) => suite.id),
      [suite1.id, suite2.id],
    )
    assert.deepEqual(
      detail.suites[0].members.map((member) => [member.id, member.status, member.enabled]),
      [
        [a.id, 'runnable', true],
        [b.id, 'runnable', true],
        [c.id, 'disabled', false],
      ],
    )
    assert.deepEqual(
      detail.suites[1].members.map((member) => [member.id, member.status, member.enabled]),
      [
        [b.id, 'runnable', true],
        [d.id, 'runnable', true],
        [draft.id, 'unconfirmed', false],
        [missing.id, 'missing', false],
      ],
    )
    assert.deepEqual(detail.stats, { total: 0, passed: 0, failed: 0, other: 0, durationMs: null })
    assert.equal(detail.lastBatch, null)

    const deleteSuiteRes = await host.api(`/tp/api/suites/${suite1.id}`, { method: 'DELETE' })
    assert.equal(deleteSuiteRes.status, 409, JSON.stringify(deleteSuiteRes.body))
    assert.match(String(deleteSuiteRes.body.error), /测试计划引用/)

    const runRes = await host.api(`/tp/api/plans/${plan.id}/run`, {
      method: 'POST',
      body: JSON.stringify({ environmentId: env.id, timeoutMs: 8000 }),
    })
    assert.equal(runRes.status, 200, JSON.stringify(runRes.body))
    assert.deepEqual(
      runRes.body.results.map((result) => result.status),
      ['passed', 'passed', 'passed'],
    )
    assert.deepEqual(target.paths, ['/a', '/b', '/d'], '应按套件顺序执行并跨套件去重')
    assert.equal(runRes.body.batchRun.planId, plan.id)
    assert.equal(runRes.body.batchRun.counts.total, 3)
    assert.deepEqual(runRes.body.batchRun.counts, { total: 3, passed: 3, failed: 0, canceled: 0, interrupted: 0 })
    assert.equal(runRes.body.batchRun.targets.length, 6)
    assert.deepEqual(runRes.body.skippedTargets.map((item) => item.reason).sort(), [
      'disabled',
      'missing',
      'unconfirmed',
    ])

    const detailAfterRes = await host.api(`/tp/api/plans/${plan.id}/detail`)
    const after = detailAfterRes.body
    assert.equal(after.plan.lastRunId, runRes.body.results.at(-1).runId)
    assert.equal(after.lastBatch.id, runRes.body.batchRun.id)
    assert.equal(after.stats.total, 3)
    assert.equal(after.stats.passed, 3)
    assert.equal(after.stats.failed, 0)
    assert.ok(typeof after.stats.durationMs === 'number' && after.stats.durationMs >= 0)
    assert.ok(after.suites[0].members.find((member) => member.id === a.id).lastRun)
    assert.equal(after.suites[1].members.find((member) => member.id === draft.id).lastRun, null)

    const toggleInvalidBody = await host.api(`/tp/api/plans/${plan.id}/members/${c.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ enabled: 'yes' }),
    })
    assert.equal(toggleInvalidBody.status, 400, JSON.stringify(toggleInvalidBody.body))

    const toggleC = await host.api(`/tp/api/plans/${plan.id}/members/${c.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ enabled: true }),
    })
    assert.equal(toggleC.status, 200, JSON.stringify(toggleC.body))
    assert.deepEqual(toggleC.body.updatedSuiteIds, [suite1.id])
    const detailAfterC = await host.api(`/tp/api/plans/${plan.id}/detail`)
    assert.equal(
      detailAfterC.body.suites[0].members.find((member) => member.id === c.id).enabled,
      true,
      '启用开关应同步解除套件停用',
    )

    const toggleB = await host.api(`/tp/api/plans/${plan.id}/members/${b.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ enabled: false }),
    })
    assert.equal(toggleB.status, 200, JSON.stringify(toggleB.body))
    assert.deepEqual([...toggleB.body.updatedSuiteIds].sort(), [suite1.id, suite2.id].sort())
    const detailAfterB = await host.api(`/tp/api/plans/${plan.id}/detail`)
    assert.equal(detailAfterB.body.suites[0].members.find((member) => member.id === b.id).enabled, false)
    assert.equal(detailAfterB.body.suites[1].members.find((member) => member.id === b.id).enabled, false)
    const suitesRes = await host.api('/tp/api/suites?kind=scenario')
    assert.equal(suitesRes.body.items.find((suite) => suite.id === suite1.id).disabledIds.includes(b.id), true)
    assert.equal(suitesRes.body.items.find((suite) => suite.id === suite2.id).disabledIds.includes(b.id), true)

    const toggleBBack = await host.api(`/tp/api/plans/${plan.id}/members/${b.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ enabled: true }),
    })
    assert.equal(toggleBBack.status, 200)
    assert.deepEqual([...toggleBBack.body.updatedSuiteIds].sort(), [suite1.id, suite2.id].sort())
    const suitesAfter = await host.api('/tp/api/suites?kind=scenario')
    assert.equal(suitesAfter.body.items.find((suite) => suite.id === suite1.id).disabledIds.includes(b.id), false)
    assert.equal(suitesAfter.body.items.find((suite) => suite.id === suite2.id).disabledIds.includes(b.id), false)

    const outsideScenario = await createConfirmedScenario(host, 'A20 计划外用例 G', '/g')
    const toggleOutside = await host.api(`/tp/api/plans/${plan.id}/members/${outsideScenario.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ enabled: false }),
    })
    assert.equal(toggleOutside.status, 404, JSON.stringify(toggleOutside.body))

    const reorderRes = await host.api(`/tp/api/plans/${plan.id}`, {
      method: 'PATCH',
      body: JSON.stringify({
        description: '调整套件顺序后的计划',
        suiteIds: [suite2.id, suite1.id],
        expectedVersion: plan.version,
      }),
    })
    assert.equal(reorderRes.status, 200, JSON.stringify(reorderRes.body))
    assert.deepEqual(reorderRes.body.item.suiteIds, [suite2.id, suite1.id])
    assert.equal(reorderRes.body.item.suiteId, suite2.id)
    assert.equal(reorderRes.body.item.description, '调整套件顺序后的计划')
    const reorderedDetail = await host.api(`/tp/api/plans/${plan.id}/detail`)
    assert.deepEqual(
      reorderedDetail.body.suites.map((suite) => suite.id),
      [suite2.id, suite1.id],
    )

    const noNonceEnable = await host.tokenOnly(`/tp/api/plans/${plan.id}`, {
      method: 'PATCH',
      body: JSON.stringify({
        name: 'A20 无 UI 确认启用应被拒绝',
        enabled: true,
        environmentId: env.id,
        expectedVersion: reorderRes.body.item.version,
      }),
    })
    assert.equal(noNonceEnable.status, 403, JSON.stringify(noNonceEnable.body))
    const noCredentialEnable = await host.api(`/tp/api/plans/${plan.id}`, {
      method: 'PATCH',
      body: JSON.stringify({
        name: 'A20 缺 L2 凭证启用应被拒绝',
        enabled: true,
        environmentId: env.id,
        expectedVersion: reorderRes.body.item.version,
      }),
    })
    assert.equal(noCredentialEnable.status, 403, JSON.stringify(noCredentialEnable.body))
    assert.match(String(noCredentialEnable.body.error), /L2|凭证/)
    const planAfterReject = (await host.api('/tp/api/plans')).body.items.find((item) => item.id === plan.id)
    assert.equal(planAfterReject.enabled, false)
    assert.equal(planAfterReject.paused, true)
    const issueRes = await host.api('/tp/api/credentials/issue', {
      method: 'POST',
      body: JSON.stringify({ kind: 'l2_plan_auth', action: 'plan_enable', targetId: plan.id }),
    })
    assert.equal(issueRes.status, 201, JSON.stringify(issueRes.body))
    assert.ok(issueRes.body.credential?.id, '签发计划授权凭证应返回凭证编号')
    const enableRes = await host.api(`/tp/api/plans/${plan.id}`, {
      method: 'PATCH',
      body: JSON.stringify({
        name: 'A20 已授权多套件计划',
        enabled: true,
        authCredentialId: issueRes.body.credential.id,
        environmentId: env.id,
        expectedVersion: planAfterReject.version,
      }),
    })
    assert.equal(enableRes.status, 200, JSON.stringify(enableRes.body))
    assert.equal(enableRes.body.item.enabled, true)
    assert.equal(enableRes.body.item.authCredentialId, issueRes.body.credential.id)
    const invalidatedRes = await host.api(`/tp/api/plans/${plan.id}`, {
      method: 'PATCH',
      body: JSON.stringify({
        suiteIds: [suite1.id, suite2.id],
        authCredentialId: issueRes.body.credential.id,
        expectedVersion: enableRes.body.item.version,
      }),
    })
    assert.equal(invalidatedRes.status, 403, JSON.stringify(invalidatedRes.body))
    assert.match(String(invalidatedRes.body.error), /凭证|绑定/)
    const pausedAfterInvalidation = (await host.api('/tp/api/plans')).body.items.find((item) => item.id === plan.id)
    assert.equal(pausedAfterInvalidation.enabled, false)
    assert.equal(pausedAfterInvalidation.paused, true)
    const disableRes = await host.api(`/tp/api/plans/${plan.id}`, {
      method: 'PATCH',
      body: JSON.stringify({
        enabled: false,
        expectedVersion: pausedAfterInvalidation.version,
      }),
    })
    assert.equal(disableRes.status, 200, JSON.stringify(disableRes.body))
    assert.equal(disableRes.body.item.enabled, false)

    const webSuiteRes = await host.api('/tp/api/suites', {
      method: 'POST',
      body: JSON.stringify({ name: 'A20 Web 套件', kind: 'web' }),
    })
    assert.equal(webSuiteRes.status, 201, JSON.stringify(webSuiteRes.body))
    const mixedPlan = await host.api('/tp/api/plans', {
      method: 'POST',
      body: JSON.stringify({
        name: 'A20 混合类型计划',
        suiteIds: [suite1.id, webSuiteRes.body.item.id],
        environmentId: env.id,
      }),
    })
    assert.equal(mixedPlan.status, 422, JSON.stringify(mixedPlan.body))
    assert.match(String(mixedPlan.body.error), /同一执行计划只能绑定同类型测试套件/)

    const missingSuiteRes = await host.api('/tp/api/suites', {
      method: 'POST',
      body: JSON.stringify({
        name: 'A20 将被删除的套件',
        kind: 'scenario',
        scenarioIds: [a.id],
      }),
    })
    assert.equal(missingSuiteRes.status, 201, JSON.stringify(missingSuiteRes.body))
    const missingSuite = missingSuiteRes.body.item
    const plan2Res = await host.api('/tp/api/plans', {
      method: 'POST',
      body: JSON.stringify({
        name: 'A20 含缺失套件的计划',
        suiteIds: [suite2.id, missingSuite.id],
        environmentId: env.id,
      }),
    })
    assert.equal(plan2Res.status, 201, JSON.stringify(plan2Res.body))
    host.tables.get('suites').delete(missingSuite.id)
    const missingDetail = await host.api(`/tp/api/plans/${plan2Res.body.item.id}/detail`)
    assert.equal(missingDetail.status, 200, JSON.stringify(missingDetail.body))
    assert.equal(missingDetail.body.suites[1].id, missingSuite.id)
    assert.equal(missingDetail.body.suites[1].exists, false)
    assert.deepEqual(missingDetail.body.suites[1].members, [])
    assert.equal(missingDetail.body.plan.scheduleError, null, '未启用计划不产生调度错误')
    const missingRun = await host.api(`/tp/api/plans/${plan2Res.body.item.id}/run`, {
      method: 'POST',
      body: JSON.stringify({ environmentId: env.id }),
    })
    assert.equal(missingRun.status, 404, JSON.stringify(missingRun.body))
    assert.match(String(missingRun.body.error), /测试套件不存在/)
  } finally {
    await host.close()
    await target.close()
  }
})
