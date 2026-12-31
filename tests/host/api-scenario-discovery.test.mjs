/**
 * A15 场景生成单测：只读盘点不泄露请求凭据、真实字段/模块统计、自然语言匹配已有业务流程与新建建议。
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { startFakeHost } from '../helpers/fake-host.mjs'

async function createInterface(host, input) {
  const created = await host.api('/tp/api/interfaces', {
    method: 'POST',
    body: JSON.stringify(input),
  })
  assert.equal(created.status, 201, JSON.stringify(created.body))
  const confirmed = await host.api(`/tp/api/interfaces/${created.body.item.id}`, {
    method: 'PATCH',
    body: JSON.stringify({ status: 'confirmed' }),
  })
  assert.equal(confirmed.status, 200, JSON.stringify(confirmed.body))
  return created.body.item
}

test('A15 场景生成：盘点真实接口/依赖/流程/夹具/用例，并且不返回凭据与请求体', async () => {
  const host = await startFakeHost()
  try {
    const login = await createInterface(host, {
      name: '用户登录',
      method: 'POST',
      path: '/api/auth/login',
      module: '账户',
      summary: '账号密码登录并签发访问令牌',
      headers: { Authorization: 'Bearer SUPER_SECRET_TOKEN' },
      body: '{"password":"SUPER_SECRET_PASSWORD"}',
      params: [{ name: 'username', in: 'body', type: 'string', required: true }],
      responseFields: ['data.token', 'data.userId'],
      errorCodes: [{ code: 'INVALID_CREDENTIALS', status: 401, description: '账号或密码错误' }],
    })
    const orders = await createInterface(host, {
      name: '查询订单',
      method: 'GET',
      path: '/api/orders',
      module: '订单',
      summary: '按登录用户查询订单列表',
      params: [{ name: 'page', in: 'query', type: 'number' }],
      responseFields: ['data[].orderId', 'data[].status'],
    })
    const mapping = await host.api('/tp/api/dependencies/mappings', {
      method: 'POST',
      body: JSON.stringify({
        sourceInterfaceId: login.id,
        sourceField: 'data.token',
        targetInterfaceId: orders.id,
        targetParam: 'Authorization',
        targetIn: 'header',
        note: '订单查询需携带登录令牌',
      }),
    })
    assert.equal(mapping.status, 201, JSON.stringify(mapping.body))
    const scenario = await host.api('/tp/api/scenarios', {
      method: 'POST',
      body: JSON.stringify({
        name: '商城浏览主流程',
        description: '用户登录后浏览订单列表',
        module: '商城',
        steps: [
          { kind: 'request', interfaceId: login.id, name: '登录' },
          { kind: 'request', interfaceId: orders.id, name: '查询订单', parallel_with_next: false },
        ],
      }),
    })
    assert.equal(scenario.status, 200, JSON.stringify(scenario.body))
    const confirmed = await host.api(`/tp/api/scenarios/${scenario.body.item.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ status: 'confirmed' }),
    })
    assert.equal(confirmed.status, 200, JSON.stringify(confirmed.body))
    const fixture = await host.api('/tp/api/fixtures', {
      method: 'POST',
      body: JSON.stringify({
        name: '登录测试夹具',
        description: '输出登录令牌',
        steps: [],
        afterSteps: [],
        outputs: ['authToken'],
        status: 'confirmed',
      }),
    })
    assert.ok([200, 201].includes(fixture.status), JSON.stringify(fixture.body))
    const testCase = await host.api('/tp/api/cases', {
      method: 'POST',
      body: JSON.stringify({
        title: '商城浏览主流程-业务流用例',
        kind: 'api',
        scenarioId: scenario.body.item.id,
        steps: ['登录', '查询订单'],
      }),
    })
    assert.equal(testCase.status, 201, JSON.stringify(testCase.body))

    const inventory = await host.api('/tp/api/scenarios/inventory')
    assert.equal(inventory.status, 200, JSON.stringify(inventory.body))
    assert.equal(inventory.body.counts.interfaces, 2)
    assert.equal(inventory.body.counts.confirmedInterfaces, 2)
    assert.equal(inventory.body.counts.dependencies, 1)
    assert.equal(inventory.body.counts.scenarios, 1)
    assert.equal(inventory.body.counts.confirmedScenarios, 1)
    assert.equal(inventory.body.counts.cases, 1)
    assert.ok(inventory.body.modules.some((item) => item.name === '账户' && item.interfaces === 1))
    assert.ok(inventory.body.modules.some((item) => item.name === '商城' && item.scenarios === 1))
    const loginInventory = inventory.body.interfaces.find((item) => item.id === login.id)
    assert.deepEqual(loginInventory.params, ['username'])
    assert.deepEqual(loginInventory.responseFields, ['data.token', 'data.userId'])
    assert.ok(loginInventory.errorCodes[0].includes('INVALID_CREDENTIALS'))
    assert.equal('headers' in loginInventory, false)
    assert.equal('body' in loginInventory, false)
    assert.equal(JSON.stringify(inventory.body).includes('SUPER_SECRET'), false)
    const scenarioInventory = inventory.body.scenarios[0]
    assert.deepEqual(scenarioInventory.interfaceIds, [login.id, orders.id])
    assert.equal(scenarioInventory.hasParallel, false)
    assert.equal(scenarioInventory.caseCount, 1)
    assert.equal(inventory.body.fixtures[0].status, 'confirmed')
    assert.deepEqual(inventory.body.fixtures[0].outputs, ['authToken'])
  } finally {
    await host.close()
  }
})

test('A15 场景生成：自然语言匹配已有流程并给出真实接口字段，不相关请求建议新建', async () => {
  const host = await startFakeHost()
  try {
    const health = await createInterface(host, {
      name: '商城健康检查',
      method: 'GET',
      path: '/api/health',
      module: '系统探活',
      summary: '检查商城服务与数据库健康状态',
      responseFields: ['status', 'database'],
    })
    const products = await createInterface(host, {
      name: '商品列表查询',
      method: 'GET',
      path: '/api/products',
      module: '商品',
      summary: '查询可售商品列表',
      params: [{ name: 'page', in: 'query', type: 'number' }],
      responseFields: ['data.items[].id', 'data.items[].name', 'data.items[].stock'],
    })
    const scenario = await host.api('/tp/api/scenarios', {
      method: 'POST',
      body: JSON.stringify({
        name: '商城浏览主流程',
        description: '先检查商城健康状态，再查询可售商品列表',
        module: '商城',
        steps: [
          { kind: 'request', interfaceId: health.id, name: '商城健康检查' },
          { kind: 'request', interfaceId: products.id, name: '商品列表查询' },
        ],
      }),
    })
    assert.equal(scenario.status, 200, JSON.stringify(scenario.body))

    const matched = await host.api('/tp/api/scenarios/match', {
      method: 'POST',
      body: JSON.stringify({ text: '商城浏览主流程：检查商城健康状态后查询可售商品列表' }),
    })
    assert.equal(matched.status, 200, JSON.stringify(matched.body))
    assert.equal(matched.body.recommendation, 'match')
    assert.equal(matched.body.candidates[0].scenarioId, scenario.body.item.id)
    assert.ok(matched.body.candidates[0].score >= 4)
    assert.ok(matched.body.suggestedInterfaces.some((item) => item.id === products.id))
    const productSuggestion = matched.body.suggestedInterfaces.find((item) => item.id === products.id)
    assert.deepEqual(productSuggestion.params, ['page'])
    assert.ok(productSuggestion.responseFields.includes('data.items[].stock'))
    assert.equal(JSON.stringify(matched.body).includes('headers'), false)

    const created = await host.api('/tp/api/scenarios/match', {
      method: 'POST',
      body: JSON.stringify({ text: '请为退款审批新建独立的财务对账业务流程' }),
    })
    assert.equal(created.status, 200, JSON.stringify(created.body))
    assert.equal(created.body.recommendation, 'create')
    assert.equal(created.body.confidence, 'low')
    assert.equal(created.body.candidates.length, 0)
    assert.equal(created.body.suggestedInterfaces.length, 0)

    const invalid = await host.api('/tp/api/scenarios/match', {
      method: 'POST',
      body: JSON.stringify({ text: '   ' }),
    })
    assert.equal(invalid.status, 422, JSON.stringify(invalid.body))
  } finally {
    await host.close()
  }
})
