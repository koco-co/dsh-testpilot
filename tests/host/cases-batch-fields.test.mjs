/**
 * A9：POST /tp/api/cases/batch 完整透传扩展字段（executionDisposition/dispositionReason/preconditions/testData/tags/protocol/structuredSteps/reviewStage）。
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { startFakeHost } from '../helpers/fake-host.mjs'

test('A9 批量创建用例草稿完整透传处置标记、前置条件、步骤与协议字段', async () => {
  const host = await startFakeHost()
  try {
    const res = await host.api('/tp/api/cases/batch', {
      method: 'POST',
      body: JSON.stringify({
        items: [
          {
            title: '高风险重置用例（拒绝执行）',
            protocol: 'websocket',
            priority: 'P0',
            preconditions: '存在管理员账号',
            testData: '{"confirm":true}',
            tags: ['高风险', '安全'],
            executionDisposition: 'not_sent',
            dispositionReason: '用户在确认卡拒绝发请求',
            steps: ['准备请求 -> 参数就绪', '检查禁止发请求 -> 标未发请求'],
          },
          {
            title: '缺依据用例',
            kind: 'api',
            priority: 'P1',
            executionDisposition: 'blocked_missing_basis',
            dispositionReason: '缺少错误码契约',
            structuredSteps: [{ seq: 1, action: '发送异常参数', expected: '待文档补充' }],
          },
        ],
      }),
    })
    assert.equal(res.status, 201, JSON.stringify(res.body))
    assert.equal(res.body.items.length, 2)
    const [first, second] = res.body.items
    assert.equal(first.kind, 'api')
    assert.equal(first.protocol, 'websocket')
    assert.equal(first.preconditions, '存在管理员账号')
    assert.equal(first.testData, '{"confirm":true}')
    assert.deepEqual(first.tags, ['高风险', '安全'])
    assert.equal(first.executionDisposition, 'not_sent')
    assert.equal(first.dispositionReason, '用户在确认卡拒绝发请求')
    assert.equal(first.reviewStage, 'draft')
    assert.equal(first.structuredSteps.length, 2)

    assert.equal(second.kind, 'api')
    assert.equal(second.executionDisposition, 'blocked_missing_basis')
    assert.equal(second.dispositionReason, '缺少错误码契约')
    assert.equal(second.structuredSteps.length, 1)
    assert.equal(second.structuredSteps[0].action, '发送异常参数')
  } finally {
    await host.close()
  }
})
