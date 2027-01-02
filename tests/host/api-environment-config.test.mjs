/**
 * A18 测试环境配置：默认环境隔离、变量类型/密钥、账号密钥引用、WebSocket/MQTT 与配置预览脱敏。
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { startFakeHost } from '../helpers/fake-host.mjs'

test('A18 测试环境：默认环境、变量类型、账号引用、WS/MQTT 与密钥保护', async () => {
  const host = await startFakeHost()
  try {
    const created = await host.api('/tp/api/environments', {
      method: 'POST',
      body: JSON.stringify({
        scope: 'api',
        name: 'A18 默认环境',
        baseUrl: 'http://127.0.0.1:4173',
        isDefault: true,
        variables: [
          { key: 'env', value: 'demo', type: 'text' },
          { key: 'timeout', value: '30', type: 'number' },
          { key: 'debug', value: 'false', type: 'boolean' },
          { key: 'password', value: 'A18-secret', type: 'secret', secret: true },
        ],
        accounts: [{ role: '管理员', username: 'user01', passwordVariable: 'password', note: '只读' }],
        websocket: { url: 'ws://127.0.0.1:4174/ws', subprotocol: 'json', connectTimeoutMs: 5000, reconnect: 2 },
        mqtt: {
          brokerUrl: 'mqtt://127.0.0.1:1883',
          clientIdPrefix: 'a18',
          keepaliveSec: 30,
          qos: 1,
          cleanSession: true,
        },
      }),
    })
    assert.equal(created.status, 201, JSON.stringify(created.body))
    const env = created.body.item
    assert.match(env.id, /^ENV-\d{3,}$/)
    assert.equal(env.isDefault, true)
    assert.equal(env.variables.find((v) => v.key === 'password').value, '')
    assert.equal(env.variables.find((v) => v.key === 'password').secret, true)
    assert.ok(
      env.variables.find((v) => v.key === 'password').masked,
      'POST 创建返回须经 describeEnvironment 标注已配置/遮蔽',
    )
    assert.equal(env.variables.find((v) => v.key === 'timeout').type, 'number')
    assert.equal(env.variables.find((v) => v.key === 'debug').type, 'boolean')
    assert.equal(env.accounts[0].id, 'EA-1')
    assert.equal(env.websocket.subprotocol, 'json')
    assert.equal(env.mqtt.qos, 1)

    const listed = await host.api('/tp/api/environments?scope=api')
    assert.equal(listed.status, 200)
    assert.ok(!JSON.stringify(listed.body).includes('A18-secret'), '环境列表不得返回密钥明文')
    const listedEnv = listed.body.items.find((item) => item.id === env.id)
    assert.equal(listedEnv.variables.find((v) => v.key === 'password').value, '')
    assert.ok(listedEnv.variables.find((v) => v.key === 'password').masked)

    const second = await host.api('/tp/api/environments', {
      method: 'POST',
      body: JSON.stringify({ scope: 'api', name: 'A18 自定义环境', baseUrl: 'http://127.0.0.1:4173', isDefault: true }),
    })
    assert.equal(second.status, 201, JSON.stringify(second.body))
    const apiList = await host.api('/tp/api/environments?scope=api')
    assert.deepEqual(
      apiList.body.items.filter((item) => item.isDefault).map((item) => item.id),
      [second.body.item.id],
    )
    assert.equal(apiList.body.items.find((item) => item.id === env.id).isDefault, false)

    const webDefault = await host.api('/tp/api/environments', {
      method: 'POST',
      body: JSON.stringify({
        scope: 'web',
        name: 'A18 Web 默认环境',
        baseUrl: 'http://127.0.0.1:4173',
        isDefault: true,
      }),
    })
    assert.equal(webDefault.status, 201, JSON.stringify(webDefault.body))
    const apiAfterWeb = await host.api('/tp/api/environments?scope=api')
    assert.equal(apiAfterWeb.body.items.find((item) => item.id === second.body.item.id).isDefault, true)
    const webList = await host.api('/tp/api/environments?scope=web')
    assert.equal(webList.body.items.find((item) => item.id === webDefault.body.item.id).isDefault, true)

    const deleteNoNonce = await host.tokenOnly(`/tp/api/environments/${second.body.item.id}`, { method: 'DELETE' })
    assert.equal(deleteNoNonce.status, 403, '无 uiNonce 的 DELETE 须被 L2 守卫拦截')
    const deleteDefault = await host.api(`/tp/api/environments/${second.body.item.id}`, { method: 'DELETE' })
    assert.equal(deleteDefault.status, 422)
    assert.match(String(deleteDefault.body.error), /默认环境不可删除/)

    for (const [name, variables, pattern] of [
      ['数字非法', [{ key: 'count', value: 'abc', type: 'number' }], /必须为有效数字/],
      ['布尔非法', [{ key: 'flag', value: 'yes', type: 'boolean' }], /仅支持 true/],
      [
        '变量重名',
        [
          { key: 'x', value: '1', type: 'text' },
          { key: 'x', value: '2', type: 'text' },
        ],
        /变量名重复/,
      ],
    ]) {
      const bad = await host.api('/tp/api/environments', {
        method: 'POST',
        body: JSON.stringify({ name: `A18 ${name}`, baseUrl: 'http://127.0.0.1:4173', variables }),
      })
      assert.equal(bad.status, 422, `${name}: ${JSON.stringify(bad.body)}`)
      assert.match(String(bad.body.error), pattern)
    }

    const badAccount = await host.api('/tp/api/environments', {
      method: 'POST',
      body: JSON.stringify({
        name: 'A18 账号引用非法',
        baseUrl: 'http://127.0.0.1:4173',
        variables: [{ key: 'plain', value: 'x', type: 'text' }],
        accounts: [{ role: '管理员', username: 'user01', passwordVariable: 'plain' }],
      }),
    })
    assert.equal(badAccount.status, 422)
    assert.match(String(badAccount.body.error), /必须为密钥类型/)

    const missingVar = await host.api('/tp/api/environments', {
      method: 'POST',
      body: JSON.stringify({
        name: 'A18 账号引用缺失',
        baseUrl: 'http://127.0.0.1:4173',
        accounts: [{ role: '管理员', username: 'user01', tokenVariable: 'the_token' }],
      }),
    })
    assert.equal(missingVar.status, 422)
    assert.match(String(missingVar.body.error), /不存在/)

    const badWs = await host.api('/tp/api/environments', {
      method: 'POST',
      body: JSON.stringify({
        name: 'A18 WS 非法',
        baseUrl: 'http://127.0.0.1:4173',
        websocket: { url: 'http://127.0.0.1:4173/ws' },
      }),
    })
    assert.equal(badWs.status, 422)
    assert.match(String(badWs.body.error), /WebSocket 地址仅支持 ws\/wss/)

    const badMqtt = await host.api('/tp/api/environments', {
      method: 'POST',
      body: JSON.stringify({
        name: 'A18 MQTT 非法',
        baseUrl: 'http://127.0.0.1:4173',
        mqtt: { brokerUrl: 'ftp://127.0.0.1:21' },
      }),
    })
    assert.equal(badMqtt.status, 422)
    assert.match(String(badMqtt.body.error), /MQTT Broker 地址仅支持/)

    const promoted = await host.api(`/tp/api/environments/${env.id}`, {
      method: 'PATCH',
      body: JSON.stringify({
        isDefault: true,
        expectedVersion: apiList.body.items.find((item) => item.id === env.id).version,
      }),
    })
    assert.equal(promoted.status, 200, JSON.stringify(promoted.body))
    const afterPromote = await host.api('/tp/api/environments?scope=api')
    assert.deepEqual(
      afterPromote.body.items.filter((item) => item.isDefault).map((item) => item.id),
      [env.id],
    )

    const updated = await host.api(`/tp/api/environments/${env.id}`, {
      method: 'PATCH',
      body: JSON.stringify({
        expectedVersion: promoted.body.item.version,
        variables: [
          { key: 'env', value: 'demo2', type: 'text' },
          { key: 'timeout', value: '45', type: 'number' },
          { key: 'debug', value: 'true', type: 'boolean' },
          { key: 'password', value: '', type: 'secret', secret: true },
          { key: 'newToken', value: 'A18-token', type: 'secret' },
        ],
        accounts: [{ role: '管理员', username: 'user02', tokenVariable: 'newToken' }],
      }),
    })
    assert.equal(updated.status, 200, JSON.stringify(updated.body))
    assert.equal(updated.body.item.variables.find((v) => v.key === 'password').masked, '已配置')
    assert.equal(updated.body.item.variables.find((v) => v.key === 'newToken').value, '')
    assert.equal(updated.body.item.accounts[0].username, 'user02')
    assert.equal(updated.body.item.accounts[0].tokenVariable, 'newToken')
  } finally {
    await host.close()
  }
})
