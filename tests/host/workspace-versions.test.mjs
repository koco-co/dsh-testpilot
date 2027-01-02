import assert from 'node:assert/strict'
import test from 'node:test'
import { startFakeHost } from '../helpers/fake-host.mjs'

test('workspace-registry 返回 meta 且 workspace-versions 按工作区严格隔离', async () => {
  const host = await startFakeHost()
  try {
    const regPut = await host.api('/tp/api/workspace-registry', {
      method: 'PUT',
      body: JSON.stringify({ workspaceIds: ['ws-a', 'ws-b'] }),
    })
    assert.equal(regPut.status, 200)

    const regGet = await host.api('/tp/api/workspace-registry')
    assert.equal(regGet.status, 200)
    assert.equal(regGet.body.ok, true)
    assert.deepEqual(regGet.body.workspaceIds, ['ws-a', 'ws-b'])
    assert.ok(Array.isArray(regGet.body.meta))
    assert.equal(regGet.body.meta.length, 2)

    const saveA = await host.api('/tp/api/workspace-versions', {
      method: 'POST',
      headers: { 'x-tp-workspace': 'ws-a' },
      body: JSON.stringify({ label: 'V1 · A工作区基线', note: '初始版本' }),
    })
    assert.equal(saveA.status, 201)
    assert.equal(saveA.body.item.id, 'WVER-001')
    assert.equal(saveA.body.item.label, 'V1 · A工作区基线')
    assert.ok(saveA.body.item.counts && typeof saveA.body.item.counts.docs === 'number')

    const listA = await host.api('/tp/api/workspace-versions', {
      headers: { 'x-tp-workspace': 'ws-a' },
    })
    assert.equal(listA.status, 200)
    assert.equal(listA.body.currentLabel, '当前工作版')
    assert.equal(listA.body.items.length, 1)
    assert.equal(listA.body.items[0].label, 'V1 · A工作区基线')

    const listB = await host.api('/tp/api/workspace-versions', {
      headers: { 'x-tp-workspace': 'ws-b' },
    })
    assert.equal(listB.status, 200)
    assert.equal(listB.body.items.length, 0)

    const saveB = await host.api('/tp/api/workspace-versions', {
      method: 'POST',
      headers: { 'x-tp-workspace': 'ws-b' },
      body: JSON.stringify({ label: 'V1 · B工作区基线' }),
    })
    assert.equal(saveB.status, 201)
    const listAAfter = await host.api('/tp/api/workspace-versions', {
      headers: { 'x-tp-workspace': 'ws-a' },
    })
    assert.equal(listAAfter.body.items.length, 1)
    assert.equal(listAAfter.body.items[0].label, 'V1 · A工作区基线')

    // 回归断言：settings 存储键必须满足 DSH per-record path-safe 正则
    const settingsTbl = host.tables.get('settings')
    assert.ok(settingsTbl, '应存在 settings 表')
    let versionKeyCount = 0
    for (const k of settingsTbl.keys()) {
      if (String(k).startsWith('workspace-versions')) {
        assert.match(String(k), /^[a-zA-Z0-9_-]+$/)
        versionKeyCount += 1
      }
    }
    assert.equal(versionKeyCount, 2)
  } finally {
    await host.close()
  }
})
