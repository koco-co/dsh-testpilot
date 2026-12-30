/**
 * P0-2 (#507) 独立域测试：工作区标题 dsh-testpilot 不再串入 PROJ-001。
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { migrateLegacyDefaultWorkspaceMap } from '../../dist/host/index.js'
import { startFakeHost } from '../helpers/fake-host.mjs'

test('新建标题为 dsh-testpilot 的工作区与 PROJ-001 严格隔离', async () => {
  const host = await startFakeHost()
  try {
    await host.api('/tp/api/docs', {
      method: 'POST',
      body: JSON.stringify({ title: '默认文档', format: 'md', content: 'default' }),
    })
    const sameTitleHeaders = {
      'x-tp-workspace': 'ws-new-same-title',
      'x-tp-workspace-name': encodeURIComponent('dsh-testpilot'),
    }
    const whoami = await host.api('/tp/api/whoami', { headers: sameTitleHeaders })
    assert.equal(whoami.body.projectId, 'ws-new-same-title')
    const docs = await host.api('/tp/api/docs', { headers: sameTitleHeaders })
    assert.equal(docs.body.items.length, 0)
  } finally {
    await host.close()
  }
})

test('migrateLegacyDefaultWorkspaceMap 一次性迁移幂等且新装固化 null', async () => {
  const makeMini = (init = {}) => {
    const map = new Map(Object.entries(init))
    return {
      map,
      table() {
        return {
          get size() {
            return map.size
          },
          async get(k) {
            return map.get(k)
          },
          async put(k, v) {
            map.set(k, v)
          },
          async delete(k) {
            map.delete(k)
          },
          async *entries() {
            for (const e of map.entries()) yield e
          },
        }
      },
    }
  }
  const fresh = makeMini()
  assert.equal(await migrateLegacyDefaultWorkspaceMap(fresh), null)

  const upgraded = makeMini({
    'registered-workspaces': { key: 'registered-workspaces', value: { workspaceIds: ['ws-1', 'ws-main'] } },
  })
  assert.equal(
    await migrateLegacyDefaultWorkspaceMap(upgraded, {
      async get(id) {
        return { id, title: id === 'ws-main' ? 'dsh-testpilot' : 'other' }
      },
    }),
    'ws-main',
  )
  assert.equal(
    await migrateLegacyDefaultWorkspaceMap(upgraded, {
      async get(id) {
        return { id, title: 'renamed' }
      },
    }),
    'ws-main',
  )
})
