/**
 * 接口资产生命周期单测：乐观锁版本冲突、删除引用保护与依赖映射清理。
 * 对应视频对齐 A3（接口管理行内/详情操作）。
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { startFakeHost } from '../helpers/fake-host.mjs'

test('接口编辑：expectedVersion 乐观锁拒绝陈旧覆盖', async () => {
  const host = await startFakeHost()
  try {
    const create = await host.api('/tp/api/interfaces', {
      method: 'POST',
      body: JSON.stringify({ name: '乐观锁接口', method: 'GET', path: '/versioned', module: 'A3', summary: '' }),
    })
    assert.equal(create.status, 201)
    const id = create.body.item.id

    const patched = await host.api(`/tp/api/interfaces/${id}`, {
      method: 'PATCH',
      body: JSON.stringify({ name: '乐观锁接口-已更新', expectedVersion: 1 }),
    })
    assert.equal(patched.status, 200)
    assert.equal(patched.body.item.name, '乐观锁接口-已更新')
    assert.equal(patched.body.item.version, 2)

    const stale = await host.api(`/tp/api/interfaces/${id}`, {
      method: 'PATCH',
      body: JSON.stringify({ name: '陈旧覆盖', expectedVersion: 1 }),
    })
    assert.equal(stale.status, 409)
    const staleText = JSON.stringify(stale.body)
    assert.ok(staleText.includes('该资产已被他处修改') || staleText.includes('VERSION_CONFLICT'))

    const current = await host.api(`/tp/api/interfaces/${id}`)
    assert.equal(current.body.item.name, '乐观锁接口-已更新')
    assert.equal(current.body.item.version, 2)
  } finally {
    await host.close()
  }
})

test('接口删除：用例或节点流引用时返回 409，解除引用后可删除并清理依赖映射', async () => {
  const host = await startFakeHost()
  try {
    const create = await host.api('/tp/api/interfaces', {
      method: 'POST',
      body: JSON.stringify({ name: '引用保护接口', method: 'GET', path: '/protected', module: 'A3', summary: '' }),
    })
    assert.equal(create.status, 201)
    const ifaceId = create.body.item.id

    const createCase = await host.api('/tp/api/cases', {
      method: 'POST',
      body: JSON.stringify({
        kind: 'api',
        title: 'A3 引用用例',
        priority: 'P1',
        steps: ['调用受保护接口'],
        interfaceId: ifaceId,
      }),
    })
    assert.equal(createCase.status, 201)
    const caseId = createCase.body.item.id

    const createScenario = await host.api('/tp/api/scenarios', {
      method: 'POST',
      body: JSON.stringify({
        name: 'A3 引用业务流',
        steps: [{ kind: 'request', interfaceId: ifaceId, name: '受保护步骤' }],
      }),
    })
    assert.ok([200, 201].includes(createScenario.status))
    const scenarioId = createScenario.body.item.id

    const blockedByCase = await host.api(`/tp/api/interfaces/${ifaceId}`, { method: 'DELETE' })
    assert.equal(blockedByCase.status, 409)
    assert.ok(JSON.stringify(blockedByCase.body).includes('该接口还有 1 条用例引用'))
    assert.equal((await host.api(`/tp/api/interfaces/${ifaceId}`)).status, 200)

    assert.equal((await host.api(`/tp/api/cases/${caseId}`, { method: 'DELETE' })).status, 200)

    const blockedByScenario = await host.api(`/tp/api/interfaces/${ifaceId}`, { method: 'DELETE' })
    assert.equal(blockedByScenario.status, 409)
    assert.ok(JSON.stringify(blockedByScenario.body).includes('该接口还被 1 个节点流引用'))
    assert.equal((await host.api(`/tp/api/interfaces/${ifaceId}`)).status, 200)

    assert.equal((await host.api(`/tp/api/scenarios/${scenarioId}`, { method: 'DELETE' })).status, 200)

    const maps = host.tables.get('dependencymaps')
    assert.ok(maps, 'fake host 应初始化 dependencymaps 表')
    maps.set('MAP-A3', {
      id: 'MAP-A3',
      projectId: create.body.item.projectId,
      sourceInterfaceId: ifaceId,
      targetInterfaceId: 'API-OTHER',
      method: 'GET',
      evidence: 'A3 测试',
    })

    const deleted = await host.api(`/tp/api/interfaces/${ifaceId}`, { method: 'DELETE' })
    assert.equal(deleted.status, 200)
    assert.equal((await host.api(`/tp/api/interfaces/${ifaceId}`)).status, 404)
    assert.equal(maps.get('MAP-A3'), undefined)
  } finally {
    await host.close()
  }
})
