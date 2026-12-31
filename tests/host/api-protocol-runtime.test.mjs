/**
 * A6 多协议执行单测：真实本地 WebSocket / MQTT 运行时、断言提取、失败结果与场景请求步骤。
 */
import assert from 'node:assert/strict'
import net from 'node:net'
import test from 'node:test'
import { once } from 'node:events'
import { WebSocketServer } from 'ws'
import { startFakeHost } from '../helpers/fake-host.mjs'

const encodeRemaining = (value) => {
  const bytes = []
  let current = value
  do {
    let byte = current % 128
    current = Math.floor(current / 128)
    if (current > 0) byte |= 128
    bytes.push(byte)
  } while (current > 0)
  return Buffer.from(bytes)
}

const decodeRemaining = (buffer, offset) => {
  let value = 0
  let multiplier = 1
  let index = offset
  while (index < buffer.length) {
    const byte = buffer[index]
    index += 1
    value += (byte & 127) * multiplier
    if ((byte & 128) === 0) return { value, next: index }
    multiplier *= 128
  }
  return null
}

const mqttPublishPacket = (topic, payload) => {
  const topicBuffer = Buffer.from(topic, 'utf8')
  const payloadBuffer = Buffer.from(payload, 'utf8')
  const body = Buffer.concat([
    Buffer.from([(topicBuffer.length >> 8) & 255, topicBuffer.length & 255]),
    topicBuffer,
    payloadBuffer,
  ])
  return Buffer.concat([Buffer.from([0x30]), encodeRemaining(body.length), body])
}

/** 最小 MQTT 3.1.1 broker：CONNECT/SUBSCRIBE/PUBLISH/PUBACK/PING，用于真实验证客户端链路。 */
async function startMiniMqttBroker(options = {}) {
  const received = []
  const sockets = new Set()
  const server = net.createServer((socket) => {
    sockets.add(socket)
    const subscriptions = new Set()
    let pending = Buffer.alloc(0)
    const send = (buffer) => {
      if (!socket.destroyed) socket.write(buffer)
    }
    const sendPublish = (topic, payload) => send(mqttPublishPacket(topic, payload))
    socket.on('data', (chunk) => {
      pending = Buffer.concat([pending, chunk])
      for (;;) {
        if (pending.length < 2) return
        const type = pending[0] >> 4
        const flags = pending[0] & 15
        const remaining = decodeRemaining(pending, 1)
        if (!remaining) return
        const total = remaining.next + remaining.value
        if (pending.length < total) return
        const body = pending.subarray(remaining.next, total)
        pending = pending.subarray(total)
        if (type === 1) {
          send(Buffer.from([0x20, 0x02, 0x00, 0x00]))
        } else if (type === 8) {
          const packetId = body.readUInt16BE(0)
          let cursor = 2
          const granted = []
          const topics = []
          while (cursor < body.length) {
            const length = body.readUInt16BE(cursor)
            cursor += 2
            const topic = body.subarray(cursor, cursor + length).toString('utf8')
            cursor += length
            const qos = body[cursor]
            cursor += 1
            granted.push(Math.min(qos, 1))
            topics.push(topic)
            subscriptions.add(topic)
          }
          send(
            Buffer.concat([
              Buffer.from([0x90]),
              encodeRemaining(2 + granted.length),
              Buffer.from([packetId >> 8, packetId & 255]),
              Buffer.from(granted),
            ]),
          )
          for (const topic of topics) {
            const auto = options.autoMessage?.[topic]
            if (auto !== undefined) {
              setTimeout(() => sendPublish(topic, auto), 30).unref()
            }
          }
        } else if (type === 3) {
          const qos = (flags >> 1) & 3
          const retain = (flags & 1) === 1
          const length = body.readUInt16BE(0)
          const topic = body.subarray(2, 2 + length).toString('utf8')
          let cursor = 2 + length
          let packetId = 0
          if (qos > 0) {
            packetId = body.readUInt16BE(cursor)
            cursor += 2
          }
          const payload = body.subarray(cursor).toString('utf8')
          received.push({ topic, payload, qos, retain })
          if (qos === 1) send(Buffer.from([0x40, 0x02, packetId >> 8, packetId & 255]))
          if (options.reply && subscriptions.has(options.reply.topic)) {
            setTimeout(() => sendPublish(options.reply.topic, options.reply.payload), 30).unref()
          }
        } else if (type === 12) {
          send(Buffer.from([0xd0, 0x00]))
        } else if (type === 14) {
          socket.end()
        }
      }
    })
    socket.on('error', () => {})
    socket.on('close', () => sockets.delete(socket))
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const port = server.address().port
  return {
    port,
    received,
    close: async () => {
      for (const socket of sockets) socket.destroy()
      await new Promise((resolve) => server.close(resolve))
    },
  }
}

async function startWsServer(onConnection) {
  const wss = new WebSocketServer({ port: 0, host: '127.0.0.1' })
  await once(wss, 'listening')
  wss.on('connection', onConnection)
  return {
    port: wss.address().port,
    close: async () => {
      for (const client of wss.clients) client.terminate()
      await new Promise((resolve) => wss.close(resolve))
    },
  }
}

const post = async (host, path, body) => {
  const res = await host.api(path, { method: 'POST', body: JSON.stringify(body) })
  assert.ok([200, 201].includes(res.status), `${path} 创建失败：${res.status} ${JSON.stringify(res.body)}`)
  return res.body
}

async function createEnv(host, name, baseUrl) {
  const created = await post(host, '/tp/api/environments', { name, baseUrl, variables: [] })
  return created.item
}

test('WebSocket 调试：发送等待消息、状态码/关闭码断言与变量提取', async () => {
  const host = await startFakeHost()
  const ws = await startWsServer((socket, req) => {
    assert.equal(req.headers['x-demo'], 'demo-token')
    socket.on('message', (data) => {
      socket.send(JSON.stringify({ echo: String(data), demo: req.headers['x-demo'] }))
    })
  })
  try {
    const env = await createEnv(host, '本地 WS', `http://127.0.0.1:${ws.port}`)
    const created = await post(host, '/tp/api/interfaces', {
      name: 'echo 通道',
      method: 'WS',
      path: '/ws',
      module: '消息中心',
      summary: '本地 echo',
      status: 'confirmed',
    })
    assert.equal(created.item.protocol, 'websocket')
    const executed = await post(host, '/tp/api/execute', {
      interfaceId: created.item.id,
      environmentId: env.id,
      headers: { 'x-demo': 'demo-token' },
      body: '{"ping":1}',
      protocolAction: 'send',
      protocolWaitMessage: true,
      protocolTimeoutMs: 3000,
      timeoutMs: 3000,
      assertions: [
        { type: 'status', expected: '101' },
        { type: 'close_code', expected: '1000' },
        { type: 'jsonpath', path: '$.echo', expected: '{"ping":1}' },
      ],
      extracts: [{ name: 'demoHeader', from: 'jsonpath', expr: '$.demo' }],
    })
    const result = executed.result
    assert.equal(result.ok, true, JSON.stringify(result))
    assert.equal(result.status, 101)
    assert.equal(result.closeCode, 1000)
    assert.equal(
      result.protocolLogs.some((line) => line.includes('[连接]')),
      true,
    )
    assert.equal(
      result.protocolLogs.some((line) => line.includes('[发送]')),
      true,
    )
    assert.equal(
      result.protocolLogs.some((line) => line.includes('[接收]')),
      true,
    )
    assert.equal(result.extracted.demoHeader, 'demo-token')
    assert.ok(
      result.assertions.every((entry) => entry.ok),
      JSON.stringify(result.assertions),
    )
    assert.equal(executed.run.status, 'passed')
  } finally {
    await ws.close()
    await host.close()
  }
})

test('WebSocket 失败结果：服务端关闭码与断言实际值可见', async () => {
  const host = await startFakeHost()
  const ws = await startWsServer((socket) => {
    socket.close(4003, 'token expired')
  })
  try {
    const env = await createEnv(host, '本地 WS 失败', `http://127.0.0.1:${ws.port}`)
    const created = await post(host, '/tp/api/interfaces', {
      name: '鉴权失败通道',
      method: 'WS',
      path: '/ws',
      module: '消息中心',
      status: 'confirmed',
    })
    const executed = await post(host, '/tp/api/execute', {
      interfaceId: created.item.id,
      environmentId: env.id,
      protocolAction: 'connect',
      timeoutMs: 3000,
      assertions: [{ type: 'close_code', expected: '1000' }],
    })
    assert.equal(executed.result.ok, false)
    assert.equal(executed.result.assertions[0].ok, false)
    assert.equal(executed.result.assertions[0].actual, 4003)
    assert.match(executed.result.assertions[0].message, /4003/)
    assert.equal(executed.run.status, 'failed')
  } finally {
    await ws.close()
    await host.close()
  }
})

test('MQTT 调试：订阅接收消息、协议返回码断言与提取', async () => {
  const host = await startFakeHost()
  const broker = await startMiniMqttBroker({
    autoMessage: { 'shop/pay/result': '{"orderId":"O-1","payStatus":"PAID"}' },
  })
  try {
    const env = await createEnv(host, '本地 MQTT', `mqtt://127.0.0.1:${broker.port}`)
    const created = await post(host, '/tp/api/interfaces', {
      name: '支付结果',
      method: 'SUBSCRIBE',
      path: 'shop/pay/result',
      module: '支付服务',
      status: 'confirmed',
    })
    assert.equal(created.item.protocol, 'mqtt')
    const executed = await post(host, '/tp/api/execute', {
      interfaceId: created.item.id,
      environmentId: env.id,
      protocolAction: 'subscribe',
      protocolQos: 1,
      timeoutMs: 3000,
      assertions: [
        { type: 'protocol_code', expected: '0' },
        { type: 'jsonpath', path: '$.payStatus', expected: 'PAID' },
      ],
      extracts: [{ name: 'orderId', from: 'jsonpath', expr: '$.orderId' }],
    })
    const result = executed.result
    assert.equal(result.ok, true, JSON.stringify(result))
    assert.equal(result.protocolCode, 0)
    assert.equal(result.bodyPreview, '{"orderId":"O-1","payStatus":"PAID"}')
    assert.equal(result.extracted.orderId, 'O-1')
    assert.equal(
      result.protocolLogs.some((line) => line.includes('[订阅]')),
      true,
    )
    assert.equal(
      result.protocolLogs.some((line) => line.startsWith('[接收]')),
      true,
    )
    assert.equal(
      executed.run.protocolLogs.some((line) => line.includes('[连接]')),
      true,
    )
  } finally {
    await broker.close()
    await host.close()
  }
})

test('MQTT 发布：QoS1 / retain 发送并等待回复主题', async () => {
  const host = await startFakeHost()
  const broker = await startMiniMqttBroker({
    reply: { topic: 'reply/order', payload: '{"accepted":true,"messageId":"M-9"}' },
  })
  try {
    const env = await createEnv(host, '本地 MQTT 发布', `tcp://127.0.0.1:${broker.port}`)
    const created = await post(host, '/tp/api/interfaces', {
      name: '发货通知',
      method: 'PUBLISH',
      path: 'shop/order/shipped',
      module: '订单服务',
      status: 'confirmed',
    })
    const executed = await post(host, '/tp/api/execute', {
      interfaceId: created.item.id,
      environmentId: env.id,
      variables: { MQTT_REPLY_TOPIC: 'reply/order' },
      body: '{"orderId":"O-2"}',
      protocolAction: 'publish',
      protocolQos: 1,
      protocolRetain: true,
      protocolWaitMessage: true,
      timeoutMs: 3000,
      assertions: [
        { type: 'protocol_code', expected: '0' },
        { type: 'jsonpath', path: '$.accepted', expected: true },
      ],
    })
    const result = executed.result
    assert.equal(result.ok, true, JSON.stringify(result))
    assert.equal(result.bodyPreview, '{"accepted":true,"messageId":"M-9"}')
    assert.equal(broker.received.length, 1)
    assert.deepEqual(broker.received[0], {
      topic: 'shop/order/shipped',
      payload: '{"orderId":"O-2"}',
      qos: 1,
      retain: true,
    })
    assert.equal(
      result.protocolLogs.some((line) => line.includes('[发布]')),
      true,
    )
  } finally {
    await broker.close()
    await host.close()
  }
})

test('MQTT 失败结果：等待消息超时可见，未授权目标在执行前被拒绝', async () => {
  const host = await startFakeHost()
  const broker = await startMiniMqttBroker()
  try {
    const env = await createEnv(host, '本地 MQTT 超时', `mqtt://127.0.0.1:${broker.port}`)
    const created = await post(host, '/tp/api/interfaces', {
      name: '静默主题',
      method: 'SUBSCRIBE',
      path: 'shop/silent',
      module: '消息中心',
    })
    const timedOut = await post(host, '/tp/api/execute', {
      interfaceId: created.item.id,
      environmentId: env.id,
      protocolAction: 'subscribe',
      timeoutMs: 1000,
      protocolWaitMessage: true,
    })
    assert.equal(timedOut.result.ok, false)
    assert.match(timedOut.result.error, /等待 MQTT 消息超时/)
    assert.ok(timedOut.result.protocolLogs.some((line) => line.includes('[超时]')))
    assert.equal(timedOut.run.status, 'failed')

    const rejected = await host.api('/tp/api/environments', {
      method: 'POST',
      body: JSON.stringify({ name: '外部 MQTT', baseUrl: 'mqtt://203.0.113.5:1883', variables: [] }),
    })
    assert.equal(rejected.status, 422)
    assert.equal(rejected.body.code, 'ALLOWLIST_BLOCKED')
    assert.match(rejected.body.error, /白名单/)
  } finally {
    await broker.close()
    await host.close()
  }
})

test('场景节点流：协议请求步骤按接口执行并保留步骤日志与断言', async () => {
  const host = await startFakeHost()
  const ws = await startWsServer((socket) => {
    socket.on('message', (data) => socket.send(`echo:${String(data)}`))
  })
  try {
    const env = await createEnv(host, '本地场景 WS', `ws://127.0.0.1:${ws.port}`)
    const iface = await post(host, '/tp/api/interfaces', {
      name: 'WS 回显',
      method: 'WS',
      path: '/echo',
      module: '消息中心',
      status: 'confirmed',
    })
    const scenarioCreated = await post(host, '/tp/api/scenarios', {
      name: '协议步骤业务流',
      steps: [
        {
          kind: 'request',
          interfaceId: iface.item.id,
          name: '发送消息并等待回显',
          body: 'hello-ws',
          protocolAction: 'send',
          protocolWaitMessage: true,
          assertions: [{ type: 'close_code', expected: '1000' }],
          extracts: [{ name: 'echoText', from: 'regex', expr: 'echo:(.*)' }],
        },
      ],
    })
    const confirmed = await host.api(`/tp/api/scenarios/${scenarioCreated.item.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ status: 'confirmed' }),
    })
    assert.equal(confirmed.status, 200, JSON.stringify(confirmed.body))
    const scenario = confirmed.body
    assert.equal(scenario.item.steps[0].protocolAction, 'send')
    assert.equal(scenario.item.steps[0].protocolWaitMessage, true)
    const executed = await post(host, `/tp/api/scenarios/${scenario.item.id}/execute`, {
      environmentId: env.id,
      timeoutMs: 3000,
    })
    assert.equal(executed.result.status, 'passed', JSON.stringify(executed.result))
    const step = executed.result.steps[0]
    assert.equal(step.status, 'passed')
    assert.equal(step.response.bodyPreview, 'echo:hello-ws')
    assert.equal(step.extracted.echoText, 'hello-ws')
    assert.ok(step.protocolLogs.some((line) => line.includes('[接收]')))
    assert.ok(step.protocolLogs.some((line) => line.includes('[关闭]')))
    assert.equal(executed.run.status, 'passed')
  } finally {
    await ws.close()
    await host.close()
  }
})
