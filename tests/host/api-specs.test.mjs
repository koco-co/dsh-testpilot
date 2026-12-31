/**
 * A17 接口测试规范：知识库盘点、草稿/发布/新版本/历史/删除约束与按模块适用范围预览。
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { startFakeHost } from '../helpers/fake-host.mjs'

test('A17 接口测试规范：盘点、发布版本、适用模块与草稿边界', async () => {
  const host = await startFakeHost()
  try {
    const doc = await host.api('/tp/api/docs', {
      method: 'POST',
      body: JSON.stringify({
        title: '订单接口规范',
        content: '统一响应：创建订单成功返回 HTTP 201，业务 code=0。所有写接口必须携带 Authorization Bearer Token。',
      }),
    })
    assert.equal(doc.status, 201, JSON.stringify(doc.body))
    const experience = await host.api('/tp/api/experiences', {
      method: 'POST',
      body: JSON.stringify({
        title: '支付签名约定',
        content: '支付签名使用 HMAC-SHA256 防篡改，签名字段参与统一响应校验。',
      }),
    })
    assert.equal(experience.status, 201, JSON.stringify(experience.body))
    const rule = await host.api('/tp/api/business-rules', {
      method: 'POST',
      body: JSON.stringify({
        title: '接口通用规则',
        content: '接口通用约定：分页字段使用 page/pageSize，错误码通过业务 code 返回。',
      }),
    })
    assert.equal(rule.status, 201, JSON.stringify(rule.body))

    const inventory = await host.api('/tp/api/api-specs/inventory')
    assert.equal(inventory.status, 200, JSON.stringify(inventory.body))
    assert.deepEqual(inventory.body.scanned, { docs: 1, experiences: 1, rules: 1 })
    const candidates = inventory.body.candidates
    assert.ok(candidates.length >= 3, JSON.stringify(candidates))
    assert.ok(candidates.some((item) => item.category === 'response_status' && /HTTP 201/.test(item.content)))
    assert.ok(candidates.some((item) => item.category === 'auth_dependency' && /Bearer Token/.test(item.content)))
    assert.ok(candidates.some((item) => item.category === 'signing_encryption' && /HMAC-SHA256/.test(item.content)))

    const created = await host.api('/tp/api/api-specs', {
      method: 'POST',
      body: JSON.stringify({
        title: '订单响应规范',
        category: 'response_status',
        scope: '订单',
        content: '创建订单成功返回 HTTP 201，业务 code=0。',
        source: 'knowledge',
        sourceRefs: [
          { kind: 'doc', id: doc.body.item.id, title: '订单接口规范', excerpt: '创建订单成功返回 HTTP 201' },
        ],
      }),
    })
    assert.equal(created.status, 201, JSON.stringify(created.body))
    const draft = created.body.item
    assert.match(draft.id, /^ASPEC-\d{3,}$/)
    assert.equal(draft.status, 'draft')
    assert.equal(draft.version, 1)
    assert.equal(draft.scope, '订单')
    assert.equal(draft.source, 'knowledge')

    const previewBefore = await host.api('/tp/api/api-specs/applicable?module=订单')
    assert.equal(previewBefore.status, 200)
    assert.equal(previewBefore.body.items.length, 0)

    const edited = await host.api(`/tp/api/api-specs/${draft.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ content: '创建订单成功返回 HTTP 201，业务 code=0（订单模块草稿修订）。' }),
    })
    assert.equal(edited.status, 200, JSON.stringify(edited.body))
    assert.match(edited.body.item.content, /草稿修订/)

    const published = await host.api(`/tp/api/api-specs/${draft.id}/publish`, { method: 'POST' })
    assert.equal(published.status, 200, JSON.stringify(published.body))
    assert.equal(published.body.item.status, 'published')
    assert.deepEqual(published.body.superseded, [])
    assert.ok(published.body.item.publishedAt)

    const immutable = await host.api(`/tp/api/api-specs/${draft.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ content: '不应允许修改已发布版本' }),
    })
    assert.equal(immutable.status, 409)

    const preview = await host.api('/tp/api/api-specs/applicable?module=订单')
    assert.equal(preview.status, 200)
    assert.equal(preview.body.items.length, 1)
    assert.equal(preview.body.items[0].id, draft.id)
    assert.equal(preview.body.items[0].applicable, true)
    const otherModule = await host.api('/tp/api/api-specs/applicable?module=商品')
    assert.equal(otherModule.body.items.length, 1)
    assert.equal(otherModule.body.items[0].applicable, false)
    assert.equal(otherModule.body.applicableCount, 0)

    const next = await host.api(`/tp/api/api-specs/${draft.id}/new-version`, {
      method: 'POST',
      body: JSON.stringify({ content: '创建订单成功返回 HTTP 201，业务 code=0（v2 统一响应）。' }),
    })
    assert.equal(next.status, 201, JSON.stringify(next.body))
    const draft2 = next.body.item
    assert.notEqual(draft2.id, draft.id)
    assert.equal(draft2.lineage, draft.lineage)
    assert.equal(draft2.version, 2)
    assert.equal(draft2.status, 'draft')

    const secondDraft = await host.api(`/tp/api/api-specs/${draft.id}/new-version`, {
      method: 'POST',
      body: JSON.stringify({ content: '重复待发布草稿' }),
    })
    assert.equal(secondDraft.status, 409)

    const published2 = await host.api(`/tp/api/api-specs/${draft2.id}/publish`, { method: 'POST' })
    assert.equal(published2.status, 200, JSON.stringify(published2.body))
    assert.equal(published2.body.item.status, 'published')
    assert.equal(published2.body.item.version, 2)
    assert.deepEqual(published2.body.superseded, [draft.id])

    const previewAfter = await host.api('/tp/api/api-specs/applicable?module=订单')
    assert.equal(previewAfter.body.items.length, 1)
    assert.equal(previewAfter.body.items[0].id, draft2.id)
    assert.equal(previewAfter.body.items[0].version, 2)

    const history = await host.api(`/tp/api/api-specs/${draft.id}`)
    assert.equal(history.status, 200)
    assert.deepEqual(
      history.body.versions.map((item) => [item.version, item.status]),
      [
        [1, 'superseded'],
        [2, 'published'],
      ],
    )

    const removePublished = await host.api(`/tp/api/api-specs/${draft2.id}`, { method: 'DELETE' })
    assert.equal(removePublished.status, 409)

    const scratch = await host.api('/tp/api/api-specs', {
      method: 'POST',
      body: JSON.stringify({
        title: '可删除草稿',
        category: 'general_business',
        content: '临时草稿',
      }),
    })
    assert.equal(scratch.status, 201)
    const removed = await host.api(`/tp/api/api-specs/${scratch.body.item.id}`, { method: 'DELETE' })
    assert.equal(removed.status, 200, JSON.stringify(removed.body))

    const list = await host.api('/tp/api/api-specs?status=published')
    assert.equal(list.status, 200)
    assert.equal(list.body.items.length, 1)
    assert.equal(list.body.items[0].id, draft2.id)
  } finally {
    await host.close()
  }
})
