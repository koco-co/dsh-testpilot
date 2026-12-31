/**
 * 接口自动化 A7：依赖映射 AI 草稿 / 独立解析 / 人工确认与丢弃。
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { startFakeHost } from '../helpers/fake-host.mjs'

const seedInterfaces = async (host) => {
  const source = await host.api('/tp/api/interfaces', {
    method: 'POST',
    body: JSON.stringify({
      name: 'A7 登录接口',
      method: 'POST',
      path: '/a7/login',
      module: 'A7',
      responseFields: ['data.auth.token', 'data.auth.refresh'],
    }),
  })
  assert.equal(source.status, 201)
  const target = await host.api('/tp/api/interfaces', {
    method: 'POST',
    body: JSON.stringify({
      name: 'A7 查询订单接口',
      method: 'GET',
      path: '/a7/orders',
      module: 'A7',
      params: [{ name: 'Authorization', in: 'header' }],
    }),
  })
  assert.equal(target.status, 201)
  return { sourceId: source.body.item.id, targetId: target.body.item.id }
}

test('A7 依赖草稿：AI 提交去重、需人工确认后计入已确认，AI 禁止确认与删除', async () => {
  const host = await startFakeHost()
  const aiHeaders = { 'x-tp-cli': '1' }
  try {
    const { sourceId, targetId } = await seedInterfaces(host)
    const draftBody = {
      items: [
        {
          sourceInterfaceId: sourceId,
          sourceField: 'data.auth.token',
          targetInterfaceId: targetId,
          targetParam: 'Authorization',
          targetIn: 'header',
          basis: '独立解析·鉴权：token → Authorization',
          confidence: 'high',
          note: '目标接口使用请求头鉴权',
        },
        {
          sourceInterfaceId: sourceId,
          sourceField: 'data.auth.refresh',
          targetInterfaceId: targetId,
          targetParam: 'Authorization',
          targetIn: 'header',
          basis: '重复目标参数应被跳过',
          confidence: 'low',
        },
        {
          sourceInterfaceId: sourceId,
          sourceField: 'data.auth.missing',
          targetInterfaceId: targetId,
          targetParam: 'Authorization',
          targetIn: 'header',
          basis: '不存在的源字段应被跳过',
          confidence: 'low',
        },
      ],
    }
    const submitted = await host.tokenOnly('/tp/api/dependencies/drafts', {
      method: 'POST',
      headers: aiHeaders,
      body: JSON.stringify(draftBody),
    })
    assert.equal(submitted.status, 201)
    assert.equal(submitted.body.created, 1)
    assert.equal(submitted.body.skipped.length, 2)
    assert.ok(String(submitted.body.skipped[0].reason).includes('目标参数已存在'))
    assert.ok(String(submitted.body.skipped[1].reason).includes('源响应字段不存在'))
    const item = submitted.body.items[0]
    assert.equal(item.status, 'draft')
    assert.equal(item.origin, 'ai')
    assert.equal(item.sourceField, 'data.auth.token')
    assert.equal(item.targetParam, 'Authorization')

    const before = await host.api('/tp/api/dependencies')
    assert.equal(before.status, 200)
    assert.equal(before.body.stats.draftCount, 1)
    assert.equal(before.body.stats.verifiedCount, 0)
    assert.equal(before.body.mappings.length, 1)
    const targetNode = before.body.nodes.find((node) => node.id === targetId)
    assert.equal(targetNode.auth.label, '请求头 Authorization')
    assert.equal(targetNode.auth.kind, 'header')

    const blockedConfirm = await host.tokenOnly(`/tp/api/dependencies/drafts/${item.id}/confirm`, {
      method: 'POST',
      headers: aiHeaders,
    })
    assert.equal(blockedConfirm.status, 403)
    assert.equal(blockedConfirm.body.code, 'L2_FORBIDDEN')

    const confirmed = await host.api(`/tp/api/dependencies/drafts/${item.id}/confirm`, { method: 'POST' })
    assert.equal(confirmed.status, 200)
    assert.equal(confirmed.body.item.status, 'confirmed')
    const after = await host.api('/tp/api/dependencies')
    assert.equal(after.body.stats.draftCount, 0)
    assert.equal(after.body.stats.verifiedCount, 1)
    assert.equal(after.body.mappings[0].status, 'manual')
    assert.equal(after.body.mappings[0].origin, 'ai')
    assert.ok(after.body.mappings[0].basis.includes('token → Authorization'))

    const again = await host.api(`/tp/api/dependencies/drafts/${item.id}/confirm`, { method: 'POST' })
    assert.equal(again.status, 409)

    const blockedDelete = await host.tokenOnly(`/tp/api/dependencies/mappings/${item.id}`, {
      method: 'DELETE',
      headers: aiHeaders,
    })
    assert.equal(blockedDelete.status, 403)
    assert.equal(blockedDelete.body.code, 'L2_FORBIDDEN')

    const noNonceDelete = await host.tokenOnly(`/tp/api/dependencies/mappings/${item.id}`, { method: 'DELETE' })
    assert.equal(noNonceDelete.status, 403)

    const deleted = await host.api(`/tp/api/dependencies/mappings/${item.id}`, { method: 'DELETE' })
    assert.equal(deleted.status, 200)
    const finalGraph = await host.api('/tp/api/dependencies')
    assert.equal(finalGraph.body.mappings.length, 0)
  } finally {
    await host.close()
  }
})

test('A7 独立解析：按鉴权规则生成可追溯草稿，重复调用幂等', async () => {
  const host = await startFakeHost()
  try {
    const { sourceId, targetId } = await seedInterfaces(host)
    const first = await host.api('/tp/api/dependencies/parse', { method: 'POST' })
    assert.equal(first.status, 201)
    assert.ok(first.body.created >= 1)
    const draft = first.body.items.find((entry) => entry.targetInterfaceId === targetId)
    assert.ok(draft, '独立解析应生成目标接口的鉴权映射草稿')
    assert.equal(draft.status, 'draft')
    assert.equal(draft.origin, 'parse')
    assert.equal(draft.targetParam, 'Authorization')
    assert.equal(draft.targetIn, 'header')
    assert.ok(draft.basis.includes('独立解析'))
    assert.equal(draft.sourceInterfaceId, sourceId)

    const second = await host.api('/tp/api/dependencies/parse', { method: 'POST' })
    assert.equal(second.status, 201)
    assert.equal(second.body.created, 0)
    assert.equal(second.body.proposals, 0)

    const graph = await host.api('/tp/api/dependencies')
    assert.equal(graph.body.stats.draftCount, 1)
    assert.equal(graph.body.stats.verifiedCount, 0)
  } finally {
    await host.close()
  }
})

test('A7 依赖草稿请求校验：空 items 返回 422', async () => {
  const host = await startFakeHost()
  try {
    const res = await host.api('/tp/api/dependencies/drafts', {
      method: 'POST',
      body: JSON.stringify({ items: [] }),
    })
    assert.equal(res.status, 422)
  } finally {
    await host.close()
  }
})
