import assert from 'node:assert/strict'
import test from 'node:test'
import { startFakeHost } from '../helpers/fake-host.mjs'

test('G2: AI 令牌可写环境(密钥存credentials)、直跑草稿且被拒绝项阻止发请求', async () => {
  const host = await startFakeHost()
  try {
    // 1. 仅持 x-tp-token 创建测试环境（密钥变量自动转存 credentials）
    const envRes = await host.tokenOnly('/tp/api/environments', {
      method: 'POST',
      body: JSON.stringify({
        name: 'G2-AI-Env',
        baseUrl: 'http://127.0.0.1:9',
        variables: [{ key: 'API_KEY', value: 'super-secret-g2', secret: true }],
      }),
    })
    assert.equal(envRes.status, 201)
    const envId = envRes.body.item.id
    assert.ok(envId)

    // 2. 创建空步草稿场景并仅持 x-tp-token 直接预执行（无需 draft_trial_run 凭证，运行后仍为 draft）
    const scnRes = await host.tokenOnly('/tp/api/scenarios', {
      method: 'POST',
      body: JSON.stringify({ name: 'G2草稿直跑场景', steps: [] }),
    })
    assert.equal(scnRes.status, 200)
    const scnId = scnRes.body.item.id
    assert.equal(scnRes.body.item.status, 'draft')

    const runRes = await host.tokenOnly(`/tp/api/scenarios/${scnId}/execute`, {
      method: 'POST',
      body: JSON.stringify({ environmentId: envId }),
    })
    assert.equal(runRes.status, 200)
    assert.equal(runRes.body.run.isTrialRun, true)

    const scnAfter = await host.tokenOnly(`/tp/api/scenarios/${scnId}`)
    assert.equal(scnAfter.body.item.status, 'draft')

    // 3. 标记为 executionDisposition='not_sent' 的场景调用 /execute 必须 409 NOT_SENT_BY_POLICY 拦截
    const notSentScn = await host.tokenOnly('/tp/api/scenarios', {
      method: 'POST',
      body: JSON.stringify({
        name: 'G2高风险重置-未发请求',
        steps: [],
        executionDisposition: 'not_sent',
        dispositionReason: '用户拒绝执行全站重置接口',
      }),
    })
    assert.equal(notSentScn.status, 200)
    assert.equal(notSentScn.body.item.executionDisposition, 'not_sent')
    const blocked = await host.tokenOnly(`/tp/api/scenarios/${notSentScn.body.item.id}/execute`, {
      method: 'POST',
      body: JSON.stringify({ environmentId: envId }),
    })
    assert.equal(blocked.status, 409)
    assert.equal(blocked.body.code, 'NOT_SENT_BY_POLICY')
  } finally {
    await host.close()
  }
})

test('G2: 全量核心资产 DELETE 路由无 uiNonce 一律返回 403，有 uiNonce 正常放行', async () => {
  const host = await startFakeHost()
  try {
    const apiItem = (
      await host.api('/tp/api/interfaces', {
        method: 'POST',
        body: JSON.stringify({ name: 'health', method: 'GET', path: '/health' }),
      })
    ).body.item
    const envItem = (
      await host.api('/tp/api/environments', {
        method: 'POST',
        body: JSON.stringify({ name: 'del-env', baseUrl: 'http://127.0.0.1:18081' }),
      })
    ).body.item
    const scnItem = (
      await host.api('/tp/api/scenarios', {
        method: 'POST',
        body: JSON.stringify({ name: 'del-scn', steps: [] }),
      })
    ).body.item
    const caseItem = (
      await host.api('/tp/api/cases', {
        method: 'POST',
        body: JSON.stringify({ title: 'del-case', steps: ['s1'] }),
      })
    ).body.item
    const docItem = (
      await host.api('/tp/api/docs', {
        method: 'POST',
        body: JSON.stringify({ title: 'del-doc', content: 'hello', format: 'md' }),
      })
    ).body.item
    const suiteItem = (
      await host.api('/tp/api/suites', {
        method: 'POST',
        body: JSON.stringify({ name: 'del-suite', kind: 'scenario', scenarioIds: [] }),
      })
    ).body.item
    const planItem = (
      await host.api('/tp/api/plans', {
        method: 'POST',
        body: JSON.stringify({
          name: 'del-plan',
          suiteId: suiteItem.id,
          environmentId: envItem.id,
          cron: '0 9 * * *',
        }),
      })
    ).body.item
    const webItem = (
      await host.api('/tp/api/webscripts', {
        method: 'POST',
        body: JSON.stringify({ name: 'del-web', source: 'export default async () => {}' }),
      })
    ).body.item
    const sqlItem = (
      await host.api('/tp/api/sqlsnippets', {
        method: 'POST',
        body: JSON.stringify({ name: 'del-sql', sql: 'SELECT 1' }),
      })
    ).body.item

    const deletePaths = [
      `/tp/api/interfaces/${apiItem.id}`,
      `/tp/api/scenarios/${scnItem.id}`,
      `/tp/api/cases/${caseItem.id}`,
      `/tp/api/docs/${docItem.id}`,
      `/tp/api/plans/${planItem.id}`,
      `/tp/api/suites/${suiteItem.id}`,
      `/tp/api/environments/${envItem.id}`,
      `/tp/api/webscripts/${webItem.id}`,
      `/tp/api/sqlsnippets/${sqlItem.id}`,
    ]

    for (const p of deletePaths) {
      const denied = await host.tokenOnly(p, { method: 'DELETE' })
      assert.equal(denied.status, 403, `DELETE ${p} 无 uiNonce 应返回 403，实际 ${denied.status}`)
    }

    // 带真实 uiNonce 按依赖反序删除应全部返回 200
    for (const p of deletePaths) {
      const ok = await host.api(p, { method: 'DELETE' })
      assert.equal(ok.status, 200, `DELETE ${p} 带 uiNonce 应返回 200，实际 ${ok.status} ${JSON.stringify(ok.body)}`)
    }
  } finally {
    await host.close()
  }
})
