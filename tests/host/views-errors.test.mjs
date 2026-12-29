/**
 * 独立域测试：保存视图 CRUD、默认视图互斥与前端错误上报脱敏审计（原 smoke-host #177）。
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { startFakeHost } from '../helpers/fake-host.mjs'

test('views CRUD 含默认视图切换与 client-errors 脱敏审计', async () => {
  const host = await startFakeHost()
  try {
    const v1 = await host.api('/tp/api/views', {
      method: 'POST',
      body: JSON.stringify({
        pageKey: 'runs',
        name: '失败运行',
        query: { search: '', conditions: [{ field: 'status', op: 'eq', value: 'failed' }] },
        sort: 'startedAt:desc',
        isDefault: true,
      }),
    })
    assert.equal(v1.status, 201)
    assert.match(v1.body.item.id, /^VIEW-/)
    assert.equal(v1.body.item.isDefault, true)

    const v2 = await host.api('/tp/api/views', {
      method: 'POST',
      body: JSON.stringify({ pageKey: 'runs', name: '全部运行', query: {}, isDefault: true }),
    })
    assert.equal(v2.status, 201)

    const listed = await host.api('/tp/api/views?pageKey=runs')
    assert.equal(listed.status, 200)
    assert.equal(listed.body.items.length, 2)
    assert.equal(listed.body.items.find((v) => v.id === v1.body.item.id)?.isDefault, false)
    assert.equal(listed.body.items.find((v) => v.id === v2.body.item.id)?.isDefault, true)

    const renamed = await host.api(`/tp/api/views/${v1.body.item.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ name: '近期失败运行', isDefault: true }),
    })
    assert.equal(renamed.status, 200)
    assert.equal(renamed.body.item.name, '近期失败运行')
    assert.equal(renamed.body.item.isDefault, true)

    const bad = await host.api('/tp/api/views', { method: 'POST', body: JSON.stringify({ pageKey: '', name: '' }) })
    assert.equal(bad.status, 422)

    assert.equal((await host.api(`/tp/api/views/${v1.body.item.id}`, { method: 'DELETE' })).status, 200)
    assert.equal((await host.api(`/tp/api/views/${v2.body.item.id}`, { method: 'DELETE' })).status, 200)
    assert.equal((await host.api('/tp/api/views?pageKey=runs')).body.items.length, 0)

    const errRes = await host.api('/tp/api/client-errors', {
      method: 'POST',
      body: JSON.stringify({
        code: 'ERR-TEST',
        scope: 'page',
        moduleId: 'defect',
        pageId: 'list',
        message: 'Authorization: Bearer sk-1234567890abcdef',
      }),
    })
    assert.equal(errRes.status, 200)
    assert.equal(errRes.body.code, 'ERR-TEST')

    const audit = await host.api('/tp/api/audit')
    assert.equal(audit.status, 200)
    const entry = audit.body.items.find((item) => item.action === 'client.error')
    assert.ok(entry)
    assert.equal(String(entry.detail ?? '').includes('sk-1234567890abcdef'), false)
  } finally {
    await host.close()
  }
})
