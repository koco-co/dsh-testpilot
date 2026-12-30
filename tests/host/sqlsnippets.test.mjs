/**
 * 独立域测试：公共 SQL 模板 CRUD、参数统计、过滤与绑定校验（原 smoke-host v1.12）。
 */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { startFakeHost } from '../helpers/fake-host.mjs'

test('sqlsnippets 增删改查、参数统计、过滤与坏连接 404', async () => {
  const dbPath = join(tmpdir(), `tp-sqlsnippets-${process.pid}-${Date.now()}.db`)
  execFileSync('sqlite3', [
    dbPath,
    'CREATE TABLE users (id INTEGER PRIMARY KEY, role TEXT); INSERT INTO users VALUES (1, "admin");',
  ])
  const host = await startFakeHost()
  try {
    const conn = await host.api('/tp/api/db/connections', {
      method: 'POST',
      body: JSON.stringify({ name: 'Snippet DB', kind: 'sqlite', path: dbPath, envTag: 'test' }),
    })
    assert.equal(conn.status, 201)
    const connId = conn.body.item.id

    const created = await host.api('/tp/api/sqlsnippets', {
      method: 'POST',
      body: JSON.stringify({
        name: '用户角色分布',
        description: 'unit',
        connectionId: connId,
        sql: "SELECT role, COUNT(*) AS total FROM users WHERE role = '{{role}}' GROUP BY role",
      }),
    })
    assert.equal(created.status, 201)
    const snippetId = created.body.item.id
    assert.equal(created.body.item.connectionId, connId)
    assert.equal(created.body.item.meta.createdBy, 'human')

    const list = await host.api('/tp/api/sqlsnippets')
    assert.equal(list.status, 200)
    assert.equal(list.body.items.length, 1)
    assert.equal(list.body.counts.total, 1)
    assert.equal(list.body.counts.withConnection, 1)
    assert.equal(list.body.counts.withParams, 1)

    const search = await host.api(`/tp/api/sqlsnippets?q=${encodeURIComponent('角色')}`)
    assert.equal(search.body.items.length, 1)

    const miss = await host.api('/tp/api/sqlsnippets?connectionId=DB-999')
    assert.equal(miss.body.items.length, 0)

    const badDb = await host.api('/tp/api/sqlsnippets', {
      method: 'POST',
      body: JSON.stringify({ name: '坏连接', connectionId: 'DB-999', sql: 'SELECT 1' }),
    })
    assert.equal(badDb.status, 404)

    const patched = await host.api(`/tp/api/sqlsnippets/${snippetId}`, {
      method: 'PATCH',
      body: JSON.stringify({
        name: '用户角色分布（改）',
        sql: 'SELECT role, COUNT(*) AS total FROM users GROUP BY role',
      }),
    })
    assert.equal(patched.status, 200)
    assert.equal(patched.body.item.name, '用户角色分布（改）')

    const detail = await host.api(`/tp/api/sqlsnippets/${snippetId}`)
    assert.equal(detail.status, 200)
    assert.match(detail.body.item.sql, /GROUP BY role/)
    assert.ok(detail.body.item.meta.createdAt)

    const afterPatch = await host.api('/tp/api/sqlsnippets')
    assert.equal(afterPatch.body.counts.withParams, 0)

    const badPatch = await host.api(`/tp/api/sqlsnippets/${snippetId}`, {
      method: 'PATCH',
      body: JSON.stringify({ name: '' }),
    })
    assert.equal(badPatch.status, 422)

    const deleted = await host.api(`/tp/api/sqlsnippets/${snippetId}`, { method: 'DELETE' })
    assert.equal(deleted.status, 200)
    const afterDelete = await host.api('/tp/api/sqlsnippets')
    assert.equal(afterDelete.body.items.length, 0)
  } finally {
    await host.close()
    rmSync(dbPath, { force: true })
  }
})
