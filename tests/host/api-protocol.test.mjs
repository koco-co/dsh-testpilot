/**
 * 接口导入 A5 单测：MQTT/WebSocket 协议文档解析、幂等重复导入、筛选与依赖图谱联动。
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { startFakeHost } from '../helpers/fake-host.mjs'

const mqttDoc = `# 木森商城 V2.7-MQTT接口文档

> 协议: MQTT
> 版本: 2.7

## 连接与鉴权
- Broker 地址: tcp://mqtt.mstest.vip:1883
- 鉴权方式: username=\${MQTT_USERNAME} / password=\${MQTT_PASSWORD}
- ClientId: 商户端前缀 + 设备编号
- QoS: 1
- 心跳: 60s

## 发布主题
### 发货通知
- 主题: shop/order/shipped
- 模块: 订单服务
- QoS: 1
- Retain: false
- 说明: 订单发货后推送物流单号
- 参数: orderId: string, trackingNo: string, courierCode: string
- 响应字段: messageId: string, status: string

### 库存变更
- 主题: shop/stock/changed
- 模块: 商品服务
- QoS: 1
- 说明: SKU 库存变化通知
- 参数: skuId: string, stock: integer
- 响应字段: messageId: string, accepted: boolean

## 订阅主题
### 支付结果
- 主题: shop/pay/result
- 模块: 支付服务
- QoS: 1
- Retain: false
- 说明: 支付成功结果通知
- 参数: orderId: string
- 响应字段: orderId: string, payStatus: string, amount: number

### 退款结果
- 主题: shop/refund/result
- 模块: 支付服务
- QoS: 1
- 说明: 退款结果通知
- 参数: refundId: string
- 响应字段: refundId: string, refundStatus: string
`

const wsDoc = `# 木森商城 V2.7-WebSocket接口文档

> 协议: WebSocket
> 版本: 2.7

## 连接与鉴权
- 连接地址: wss://ws.mstest.vip/ws
- 鉴权方式: 连接查询参数 token=\${WS_TOKEN}
- 心跳: 每 25s 发送 {"type":"ping"}
- 重连: 指数退避，最大 5 次

## 通道: 统一消息通道
- 路径: /ws
- 模块: 消息中心
- 摘要: 订单、支付、物流实时消息推送

### 客户端消息
| 类型 | 说明 | 字段 |
| --- | --- | --- |
| subscribe | 订阅主题 | channels: string[], token: string |
| ping | 心跳检测 | ts: number |
| unsubscribe | 取消订阅 | channels: string[] |

### 服务端消息
| 类型 | 说明 | 字段 |
| --- | --- | --- |
| message | 业务消息推送 | topic: string, data: object, orderId: string |
| pong | 心跳应答 | ts: number |

### 订阅主题
| 主题 | 说明 | 字段 |
| --- | --- | --- |
| order.status.changed | 订单状态变更 | orderId: string, orderStatus: string |
| pay.result | 支付结果 | orderId: string, payStatus: string |

### 错误关闭码
| 关闭码 | 含义 | 处理建议 |
| --- | --- | --- |
| 4001 | 令牌缺失 | 重新连接并补充 token |
| 4003 | 令牌过期 | 刷新 token 后重连 |
| 1011 | 服务端内部错误 | 指数退避重连 |

## 通道: 独立客服通道
- 路径: /ws/cs
- 模块: 客服中心
- 摘要: 会话消息与坐席状态推送

### 客户端消息
| 类型 | 说明 | 字段 |
| --- | --- | --- |
| subscribe | 订阅客服会话 | channels: string[], sessionId: string |

### 服务端消息
| 类型 | 说明 | 字段 |
| --- | --- | --- |
| message | 客服消息 | sessionId: string, content: string, sender: string |

### 订阅主题
| 主题 | 说明 | 字段 |
| --- | --- | --- |
| cs.session.message | 客服会话消息 | sessionId: string, content: string |

### 错误关闭码
| 关闭码 | 含义 | 处理建议 |
| --- | --- | --- |
| 4001 | 令牌缺失 | 重新连接并补充 token |
| 4009 | 会话不存在 | 重新进入客服会话 |
`

test('MQTT 文档导入：发布/订阅主题落库、协议文档结构与重复导入幂等', async () => {
  const host = await startFakeHost()
  try {
    const preview = await host.api('/tp/api/interfaces/import', {
      method: 'POST',
      body: JSON.stringify({ content: mqttDoc, fileName: '木森商城 V2.7-MQTT接口文档.md', mode: 'preview' }),
    })
    assert.equal(preview.status, 200, JSON.stringify(preview.body))
    assert.equal(preview.body.added.length, 4)
    assert.deepEqual(preview.body.added.map((item) => `${item.method} ${item.path}`).sort(), [
      'PUBLISH shop/order/shipped',
      'PUBLISH shop/stock/changed',
      'SUBSCRIBE shop/pay/result',
      'SUBSCRIBE shop/refund/result',
    ])

    const first = await host.api('/tp/api/interfaces/import', {
      method: 'POST',
      body: JSON.stringify({ content: mqttDoc, fileName: '木森商城 V2.7-MQTT接口文档.md' }),
    })
    assert.equal(first.status, 200, JSON.stringify(first.body))
    assert.equal(first.body.imported, 4)
    assert.equal(first.body.record.source, 'openapi')
    assert.equal(first.body.record.imported, 4)

    const list = await host.api('/tp/api/interfaces?limit=100')
    assert.equal(list.status, 200)
    const mqttItems = list.body.items.filter((item) => item.protocol === 'mqtt')
    assert.equal(mqttItems.length, 4)
    const shipped = mqttItems.find((item) => item.method === 'PUBLISH' && item.path === 'shop/order/shipped')
    assert.ok(shipped, '应存在发货通知发布主题')
    assert.equal(shipped.module, '订单服务')
    assert.equal(shipped.protocolDoc.protocol, 'mqtt')
    assert.equal(shipped.protocolDoc.version, '2.7')
    assert.ok(shipped.protocolDoc.connection.some((entry) => entry.label === 'Broker 地址'))
    assert.ok(shipped.protocolDoc.connection.every((entry) => !entry.value.includes('Test@1234')))
    assert.ok(shipped.protocolDoc.attributes.some((entry) => entry.label === 'Retain' && entry.value === 'false'))
    assert.equal(shipped.protocolDoc.sourceSection, '发布主题 / 发货通知')
    assert.deepEqual(
      shipped.params.map((param) => param.name),
      ['orderId', 'trackingNo', 'courierCode'],
    )
    assert.deepEqual(shipped.responseFields, ['messageId', 'status'])

    const detail = await host.api(`/tp/api/interfaces/${shipped.id}`)
    assert.equal(detail.status, 200)
    assert.equal(detail.body.item.protocolDoc.protocol, 'mqtt')

    const mqttFilter = await host.api('/tp/api/interfaces?method=PUBLISH')
    assert.equal(mqttFilter.status, 200)
    assert.equal(mqttFilter.body.items.length, 2)
    assert.ok(mqttFilter.body.items.every((item) => item.method === 'PUBLISH'))

    const repreview = await host.api('/tp/api/interfaces/import', {
      method: 'POST',
      body: JSON.stringify({ content: mqttDoc, fileName: '木森商城 V2.7-MQTT接口文档.md', mode: 'preview' }),
    })
    assert.equal(repreview.status, 200, JSON.stringify(repreview.body))
    assert.equal(repreview.body.unchanged, true)
    assert.equal(repreview.body.added.length, 0)

    const second = await host.api('/tp/api/interfaces/import', {
      method: 'POST',
      body: JSON.stringify({ content: mqttDoc, fileName: '木森商城 V2.7-MQTT接口文档.md' }),
    })
    assert.equal(second.status, 200, JSON.stringify(second.body))
    assert.equal(second.body.imported, 0)
    assert.equal(second.body.skippedExisting, 4)
    const after = await host.api('/tp/api/interfaces?limit=100')
    assert.equal(after.body.items.length, 4)
  } finally {
    await host.close()
  }
})

test('WebSocket 文档导入：多通道、消息/订阅/关闭码文档与幂等', async () => {
  const host = await startFakeHost()
  try {
    const first = await host.api('/tp/api/interfaces/import', {
      method: 'POST',
      body: JSON.stringify({ content: wsDoc, fileName: '木森商城 V2.7-WebSocket接口文档.md' }),
    })
    assert.equal(first.status, 200, JSON.stringify(first.body))
    assert.equal(first.body.imported, 2)
    assert.equal(first.body.record.imported, 2)

    const list = await host.api('/tp/api/interfaces?limit=100')
    const wsItems = list.body.items.filter((item) => item.protocol === 'websocket')
    assert.equal(wsItems.length, 2)
    assert.deepEqual(wsItems.map((item) => item.path).sort(), ['/ws', '/ws/cs'])
    assert.ok(wsItems.every((item) => item.method === 'WS' && item.status === 'draft'))

    const main = wsItems.find((item) => item.path === '/ws')
    assert.equal(main.module, '消息中心')
    assert.equal(main.protocolDoc.protocol, 'websocket')
    assert.ok(main.protocolDoc.connection.some((entry) => entry.label === '心跳'))
    assert.deepEqual(
      main.protocolDoc.clientMessages.map((entry) => entry.name),
      ['subscribe', 'ping', 'unsubscribe'],
    )
    assert.equal(main.protocolDoc.clientMessages[0].fields.length, 2)
    assert.deepEqual(
      main.protocolDoc.serverMessages.map((entry) => entry.name),
      ['message', 'pong'],
    )
    assert.deepEqual(
      main.protocolDoc.subscribeTopics.map((entry) => entry.name),
      ['order.status.changed', 'pay.result'],
    )
    assert.equal(main.protocolDoc.closeCodes.find((entry) => entry.code === '4003')?.action, '刷新 token 后重连')
    assert.ok(main.docSource?.sourceId, '应记录契约来源 CSRC')
    assert.equal(main.docSource.fileName, '木森商城 V2.7-WebSocket接口文档.md')

    const preview = await host.api('/tp/api/interfaces/import', {
      method: 'POST',
      body: JSON.stringify({ content: wsDoc, fileName: '木森商城 V2.7-WebSocket接口文档.md', mode: 'preview' }),
    })
    assert.equal(preview.status, 200, JSON.stringify(preview.body))
    assert.equal(preview.body.unchanged, true)

    const second = await host.api('/tp/api/interfaces/import', {
      method: 'POST',
      body: JSON.stringify({ content: wsDoc, fileName: '木森商城 V2.7-WebSocket接口文档.md' }),
    })
    assert.equal(second.status, 200)
    assert.equal(second.body.imported, 0)
    assert.equal(second.body.skippedExisting, 2)
    const after = await host.api('/tp/api/interfaces?limit=100')
    assert.equal(after.body.items.filter((item) => item.protocol === 'websocket').length, 2)
  } finally {
    await host.close()
  }
})

test('协议文档缺少可解析资产时返回 422 并指引 AI 对话', async () => {
  const host = await startFakeHost()
  try {
    const content = ['# 某服务协议说明', '', '> 协议: MQTT', '', '## 连接与鉴权', '- Broker: 待补充'].join('\n')
    const response = await host.api('/tp/api/interfaces/import', {
      method: 'POST',
      body: JSON.stringify({ content, fileName: '未完成的协议文档.md' }),
    })
    assert.equal(response.status, 422, JSON.stringify(response.body))
    assert.match(response.body.error, /MQTT\/WebSocket/)
    assert.match(response.body.error, /AI 对话/)
  } finally {
    await host.close()
  }
})

test('WS/MQTT 协议资产参与依赖图谱：响应字段可映射到协议主题参数', async () => {
  const host = await startFakeHost()
  try {
    const created = await host.api('/tp/api/interfaces', {
      method: 'POST',
      body: JSON.stringify({
        name: '订单详情',
        method: 'GET',
        path: '/a5/orders/detail',
        module: '订单服务',
        responseFields: ['orderId', 'payStatus'],
      }),
    })
    assert.equal(created.status, 201, JSON.stringify(created.body))
    const httpId = created.body.item.id

    const imported = await host.api('/tp/api/interfaces/import', {
      method: 'POST',
      body: JSON.stringify({ content: wsDoc, fileName: '木森商城 V2.7-WebSocket接口文档.md' }),
    })
    assert.equal(imported.status, 200, JSON.stringify(imported.body))
    const wsId = imported.body.items.find((item) => item.path === '/ws').id

    const graph = await host.api('/tp/api/dependencies')
    assert.equal(graph.status, 200)
    const involved = graph.body.mappings.filter(
      (mapping) =>
        (mapping.sourceInterfaceId === httpId && mapping.targetInterfaceId === wsId) ||
        (mapping.sourceInterfaceId === wsId && mapping.targetInterfaceId === httpId),
    )
    assert.ok(involved.length > 0, '协议资产应出现在参数依赖映射中')
    assert.ok(graph.body.nodes.some((node) => node.id === wsId && node.method === 'WS'))
  } finally {
    await host.close()
  }
})
