/**
 * 多协议执行器（A6）：WebSocket 与 MQTT 调试执行。
 *
 * 与 HTTP 执行器共用断言/提取逻辑，但采用独立的协议客户端（ws / mqtt），
 * 执行前同样必须通过工作区安全白名单与 DNS 重绑定校验。
 */

import { randomUUID } from 'node:crypto'
import { WebSocket } from 'ws'
import { connect as mqttConnect } from 'mqtt'
import type { Assertion, ExtractRule } from '../shared/entities.js'
import type { AllowlistRuleInput } from '../shared/target-url.js'
import { evaluateAssertions, applyExtracts, type ExecOutcome } from './executor.js'
import { checkNetworkTargetUrlStrict } from './core/http.js'
import { toErrorMessage } from '../shared/utils.js'

export type ProtocolKind = 'websocket' | 'mqtt'
export type ProtocolAction = 'connect' | 'send' | 'receive' | 'publish' | 'subscribe'

export interface ProtocolExecRequest {
  protocol: ProtocolKind
  action?: ProtocolAction
  /** WebSocket 使用完整 ws/wss 地址；MQTT 使用 broker 地址（mqtt/mqtts/ws/wss/tcp/tls）。 */
  url: string
  /** MQTT 主题（WebSocket 不使用）。 */
  topic?: string
  headers?: Record<string, string>
  body?: string | null
  timeoutMs?: number
  /** 发送/发布后或连接后等待一条消息。 */
  waitMessage?: boolean
  qos?: 0 | 1
  retain?: boolean
  variables?: Record<string, string>
  assertions?: Assertion[]
  extracts?: ExtractRule[]
  allowlist?: AllowlistRuleInput[]
}

const MAX_PREVIEW = 20_000
const MAX_LOG_LINES = 200
const MAX_LOG_CHARS = 1000

function addLog(logs: string[], line: string): void {
  if (logs.length >= MAX_LOG_LINES) return
  logs.push(line.length > MAX_LOG_CHARS ? `${line.slice(0, MAX_LOG_CHARS)}…` : line)
}

function previewText(text: string): string {
  return text.length > MAX_PREVIEW ? `${text.slice(0, MAX_PREVIEW)}…` : text
}

function brief(text: string, max = 300): string {
  const oneLine = text.replace(/\s+/g, ' ').trim()
  return oneLine.length > max ? `${oneLine.slice(0, max)}…` : oneLine
}

function parseJsonOrUndefined(text: string): unknown {
  const trimmed = text.trim()
  if (!trimmed || (trimmed[0] !== '{' && trimmed[0] !== '[')) return undefined
  try {
    return JSON.parse(trimmed)
  } catch {
    return undefined
  }
}

interface FinalizeInput {
  status: number | null
  ms: number
  bodyText: string
  responseHeaders: Record<string, string>
  error: string | null
  errorDetail: string | null
  logs: string[]
  protocolCode: number | null
  closeCode: number | null
}

function finalize(spec: ProtocolExecRequest, input: FinalizeInput): ExecOutcome {
  const bodyText = previewText(input.bodyText)
  const bodyJson = parseJsonOrUndefined(bodyText)
  const assertions = evaluateAssertions(spec.assertions ?? [], {
    status: input.status ?? 0,
    ms: input.ms,
    bodyText,
    bodyJson,
    responseHeaders: input.responseHeaders,
    protocolCode: input.protocolCode,
    closeCode: input.closeCode,
  })
  const extracted = applyExtracts(spec.extracts ?? [], {
    bodyText,
    bodyJson,
    responseHeaders: input.responseHeaders,
  })
  const ok = input.error === null && assertions.every((item) => item.ok)
  return {
    ok,
    status: input.status,
    ms: input.ms,
    responseHeaders: input.responseHeaders,
    responseContentType: 'application/json',
    bodyPreview: bodyText,
    assertions,
    extracted,
    error: input.error,
    errorDetail: input.errorDetail,
    binary: null,
    protocolLogs: input.logs,
    protocolCode: input.protocolCode,
    closeCode: input.closeCode,
  }
}

/** 生成协议目标地址：WebSocket 追加接口路径到环境地址，MQTT 返回 broker 地址。 */
export function buildProtocolTargetUrl(baseUrl: string, ifacePath: string, protocol: ProtocolKind): string {
  const path = (ifacePath ?? '').trim()
  if (protocol === 'mqtt') return baseUrl.trim()
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(path)) return path
  let parsed: URL
  try {
    parsed = new URL(baseUrl.trim())
  } catch {
    return `${baseUrl.replace(/\/+$/, '')}/${path.replace(/^\/+/, '')}`
  }
  let scheme = parsed.protocol
  if (scheme === 'http:') scheme = 'ws:'
  else if (scheme === 'https:') scheme = 'wss:'
  const prefix = parsed.pathname.replace(/\/+$/, '')
  const suffix = path ? (path.startsWith('/') ? path : `/${path}`) : ''
  return `${scheme}//${parsed.host}${prefix}${suffix}${parsed.search}`
}

async function runWebSocket(spec: ProtocolExecRequest, started: number): Promise<ExecOutcome> {
  const logs: string[] = []
  const timeoutMs = Math.min(Math.max(spec.timeoutMs ?? 5000, 1000), 60_000)
  let status: number | null = null
  let closeCode: number | null = null
  let closeReason = ''
  let error: string | null = null
  let errorDetail: string | null = null
  let bodyText = ''
  const messages: string[] = []
  const waiters: Array<(message: string | null) => void> = []

  const flushWaiters = (value: string | null): void => {
    for (const waiter of waiters.splice(0)) waiter(value)
  }
  const waitNextMessage = (ms: number): Promise<string | null> => {
    const queued = messages.shift()
    if (queued !== undefined) return Promise.resolve(queued)
    return new Promise((resolve) => {
      let done = false
      const timer = setTimeout(() => {
        if (done) return
        done = true
        const idx = waiters.indexOf(waiter)
        if (idx >= 0) waiters.splice(idx, 1)
        resolve(null)
      }, ms)
      const waiter = (message: string | null): void => {
        if (done) return
        done = true
        clearTimeout(timer)
        resolve(message)
      }
      waiters.push(waiter)
    })
  }

  const strict = await checkNetworkTargetUrlStrict(spec.url, spec.allowlist ?? [])
  if (!strict.ok) {
    return finalize(spec, {
      status: null,
      ms: performance.now() - started,
      bodyText: '',
      responseHeaders: {},
      error: strict.message,
      errorDetail: null,
      logs,
      protocolCode: null,
      closeCode: null,
    })
  }

  let ws: WebSocket
  try {
    ws = new WebSocket(spec.url, {
      headers: spec.headers && Object.keys(spec.headers).length > 0 ? spec.headers : undefined,
      handshakeTimeout: timeoutMs,
      perMessageDeflate: false,
      followRedirects: false,
    })
  } catch (err) {
    error = `无法创建 WebSocket 连接：${toErrorMessage(err)}`
    errorDetail = err instanceof Error ? (err.stack ?? String(err)) : null
    addLog(logs, `[错误] ${errorDetail ?? error}`)
    return finalize(spec, {
      status: null,
      ms: performance.now() - started,
      bodyText: '',
      responseHeaders: {},
      error,
      errorDetail,
      logs,
      protocolCode: null,
      closeCode: null,
    })
  }

  const handshake = await new Promise<boolean>((resolve) => {
    let settled = false
    const finish = (ok: boolean): void => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolve(ok)
    }
    const timer = setTimeout(() => {
      if (settled) return
      error = `连接 WebSocket 超时（${timeoutMs}ms）`
      addLog(logs, `[超时] ${error}`)
      try {
        ws.terminate()
      } catch {
        // ignore
      }
      finish(false)
    }, timeoutMs)
    ws.on('open', () => {
      status = 101
      addLog(logs, `[连接] ${spec.url} 连接成功（HTTP 101）`)
      finish(true)
    })
    ws.on('message', (data: unknown) => {
      const text = String(data)
      addLog(logs, `[接收] ${brief(text, 500)}`)
      if (waiters.length > 0) {
        const waiter = waiters.shift()
        waiter?.(text)
      } else {
        messages.push(text)
      }
    })
    ws.on('close', (code: number, reason: Buffer) => {
      closeCode = code
      closeReason = reason.toString()
      addLog(logs, `[关闭] code=${code}${closeReason ? ` reason=${closeReason}` : ''}`)
      flushWaiters(null)
      if (!settled) {
        finish(false)
      }
    })
    ws.on('error', (err: Error) => {
      if (!error) {
        error = `WebSocket 执行错误：${toErrorMessage(err)}`
        errorDetail = err.stack ?? String(err)
      }
      addLog(logs, `[错误] ${brief(err.message)}`)
      flushWaiters(null)
      if (!settled) finish(false)
    })
    ws.on(
      'unexpected-response',
      (req: { destroy?: () => void }, res: { statusCode?: number; destroy?: () => void }) => {
        status = res.statusCode ?? null
        error = `WebSocket 握手失败：HTTP ${res.statusCode ?? '未知'}`
        addLog(logs, `[连接失败] ${error}`)
        try {
          res.destroy?.()
        } catch {
          // ignore
        }
        try {
          req.destroy?.()
        } catch {
          // ignore
        }
        finish(false)
      },
    )
  })

  if (handshake) {
    const action = spec.action ?? 'connect'
    const payload = (spec.body ?? '').trim()
    if (action !== 'receive' && payload.length > 0) {
      try {
        ws.send(payload)
        addLog(logs, `[发送] ${brief(payload, 500)}`)
      } catch (err) {
        error = `WebSocket 发送失败：${toErrorMessage(err)}`
        errorDetail = err instanceof Error ? (err.stack ?? String(err)) : null
        addLog(logs, `[错误] ${error}`)
      }
    }
    const shouldWait = action === 'receive' || spec.waitMessage === true
    if (shouldWait && error === null) {
      const received = await waitNextMessage(timeoutMs)
      if (received !== null) {
        bodyText = received
      } else if (error === null) {
        error = `等待 WebSocket 消息超时（${timeoutMs}ms）`
        addLog(logs, `[超时] ${error}`)
      }
    }
    if (ws.readyState !== WebSocket.CLOSED) {
      await new Promise<void>((resolve) => {
        let done = false
        const finish = (): void => {
          if (done) return
          done = true
          clearTimeout(timer)
          resolve()
        }
        const timer = setTimeout(() => {
          if (ws.readyState !== WebSocket.CLOSED) {
            try {
              ws.terminate()
            } catch {
              // ignore
            }
          }
          finish()
        }, 1000)
        ws.once('close', finish)
        if (ws.readyState === WebSocket.OPEN) {
          try {
            ws.close(1000, 'testpilot done')
          } catch {
            finish()
          }
        }
      })
    }
  }

  return finalize(spec, {
    status,
    ms: performance.now() - started,
    bodyText,
    responseHeaders: {},
    error,
    errorDetail,
    logs,
    protocolCode: null,
    closeCode,
  })
}

function normalizeMqttBrokerUrl(raw: string): string {
  const value = raw.trim()
  if (/^tcp:\/\//i.test(value)) return value.replace(/^tcp:/i, 'mqtt:')
  if (/^tls:\/\//i.test(value)) return value.replace(/^tls:/i, 'mqtts:')
  return value
}

async function runMqtt(spec: ProtocolExecRequest, started: number): Promise<ExecOutcome> {
  const logs: string[] = []
  const timeoutMs = Math.min(Math.max(spec.timeoutMs ?? 5000, 1000), 60_000)
  const topic = (spec.topic ?? '').trim()
  const variables = spec.variables ?? {}
  const action: ProtocolAction = spec.action ?? 'publish'
  let status: number | null = null
  let protocolCode: number | null = null
  let error: string | null = null
  let errorDetail: string | null = null
  let bodyText = ''

  const baseOutcome = (extra?: Partial<FinalizeInput>): ExecOutcome =>
    finalize(spec, {
      status,
      ms: performance.now() - started,
      bodyText,
      responseHeaders: {},
      error,
      errorDetail,
      logs,
      protocolCode,
      closeCode: null,
      ...extra,
    })

  if (!topic) {
    error = 'MQTT 主题不能为空，请检查接口路径/主题配置'
    return baseOutcome()
  }
  const strict = await checkNetworkTargetUrlStrict(spec.url, spec.allowlist ?? [])
  if (!strict.ok) {
    error = strict.message
    return baseOutcome()
  }
  const brokerUrl = normalizeMqttBrokerUrl(spec.url)
  const username = variables.MQTT_USERNAME?.trim()
  const password = variables.MQTT_PASSWORD

  let client: ReturnType<typeof mqttConnect>
  try {
    client = mqttConnect(brokerUrl, {
      clientId: `testpilot-${randomUUID().slice(0, 8)}`,
      connectTimeout: timeoutMs,
      reconnectPeriod: 0,
      clean: true,
      protocolVersion: 4,
      ...(username ? { username } : {}),
      ...(password !== undefined ? { password } : {}),
    })
  } catch (err) {
    error = `无法创建 MQTT 连接：${toErrorMessage(err)}`
    errorDetail = err instanceof Error ? (err.stack ?? String(err)) : null
    addLog(logs, `[错误] ${errorDetail ?? error}`)
    return baseOutcome()
  }

  const messages: string[] = []
  const waiters: Array<(message: string | null) => void> = []
  const flushWaiters = (value: string | null): void => {
    for (const waiter of waiters.splice(0)) waiter(value)
  }
  const waitNextMessage = (ms: number): Promise<string | null> => {
    const queued = messages.shift()
    if (queued !== undefined) return Promise.resolve(queued)
    return new Promise((resolve) => {
      let done = false
      const timer = setTimeout(() => {
        if (done) return
        done = true
        const idx = waiters.indexOf(waiter)
        if (idx >= 0) waiters.splice(idx, 1)
        resolve(null)
      }, ms)
      const waiter = (message: string | null): void => {
        if (done) return
        done = true
        clearTimeout(timer)
        resolve(message)
      }
      waiters.push(waiter)
    })
  }

  client.on('message', (receivedTopic: string, payload: Buffer) => {
    const text = payload.toString('utf8')
    addLog(logs, `[接收] 主题=${receivedTopic} 消息=${brief(text, 500)}`)
    if (waiters.length > 0) {
      const waiter = waiters.shift()
      waiter?.(text)
    } else {
      messages.push(text)
    }
  })
  client.on('close', () => {
    flushWaiters(null)
  })

  const connected = await new Promise<boolean>((resolve) => {
    let settled = false
    const finish = (ok: boolean): void => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolve(ok)
    }
    const timer = setTimeout(() => {
      if (settled) return
      error = `连接 MQTT 超时（${timeoutMs}ms）`
      addLog(logs, `[超时] ${error}`)
      finish(false)
    }, timeoutMs)
    client.once('connect', (connack: { returnCode?: number } | undefined) => {
      protocolCode = typeof connack?.returnCode === 'number' ? connack.returnCode : 0
      status = protocolCode
      addLog(logs, `[连接] ${brokerUrl} 连接成功（返回码 ${protocolCode}）`)
      finish(true)
    })
    client.on('error', (err: Error & { code?: number | string }) => {
      if (!error) {
        error = `MQTT 执行错误：${toErrorMessage(err)}`
        errorDetail = err.stack ?? String(err)
      }
      addLog(logs, `[错误] ${brief(err.message)}`)
      flushWaiters(null)
      if (!settled) finish(false)
    })
  })

  const closeClient = async (): Promise<void> => {
    if (client.disconnected) return
    await new Promise<void>((resolve) => {
      let done = false
      const finish = (): void => {
        if (done) return
        done = true
        clearTimeout(timer)
        resolve()
      }
      const timer = setTimeout(() => {
        try {
          client.end(true)
        } catch {
          // ignore
        }
        finish()
      }, 1000)
      try {
        client.end(false, {}, () => finish())
      } catch {
        finish()
      }
    })
  }

  if (!connected) {
    await closeClient()
    return baseOutcome()
  }

  const subscribeTopic = async (target: string, qos: 0 | 1): Promise<boolean> =>
    new Promise<boolean>((resolve) => {
      let done = false
      const finish = (ok: boolean): void => {
        if (done) return
        done = true
        clearTimeout(timer)
        resolve(ok)
      }
      const timer = setTimeout(() => {
        error = `订阅 MQTT 主题超时（${timeoutMs}ms）`
        addLog(logs, `[超时] ${error}`)
        finish(false)
      }, timeoutMs)
      client.subscribe(target, { qos }, (err: Error | null, granted?: Array<{ qos: number }>) => {
        if (err) {
          error = `订阅主题 ${target} 失败：${toErrorMessage(err)}`
          errorDetail = err.stack ?? String(err)
          addLog(logs, `[错误] ${error}`)
          finish(false)
          return
        }
        const grantedQos = granted?.[0]?.qos
        if (grantedQos === 128) {
          error = `订阅主题 ${target} 被 broker 拒绝（SUBACK 128）`
          addLog(logs, `[错误] ${error}`)
          finish(false)
          return
        }
        addLog(logs, `[订阅] 主题=${target} QoS=${qos}`)
        finish(true)
      })
    })

  const publishMessage = async (target: string, payload: string, qos: 0 | 1, retain: boolean): Promise<boolean> =>
    new Promise<boolean>((resolve) => {
      let done = false
      const finish = (ok: boolean): void => {
        if (done) return
        done = true
        clearTimeout(timer)
        resolve(ok)
      }
      const timer = setTimeout(() => {
        error = `发布 MQTT 消息超时（${timeoutMs}ms）`
        addLog(logs, `[超时] ${error}`)
        finish(false)
      }, timeoutMs)
      client.publish(target, payload, { qos, retain }, (err?: Error | null) => {
        if (err) {
          error = `发布主题 ${target} 失败：${toErrorMessage(err)}`
          errorDetail = err.stack ?? String(err)
          addLog(logs, `[错误] ${error}`)
          finish(false)
          return
        }
        addLog(logs, `[发布] 主题=${target} QoS=${qos} retain=${retain} 消息=${brief(payload, 500)}`)
        finish(true)
      })
    })

  const qos: 0 | 1 = spec.qos === 1 ? 1 : 0
  const shouldWait = action === 'receive' || action === 'subscribe' || spec.waitMessage === true

  if (action === 'subscribe' || action === 'receive') {
    const subscribed = await subscribeTopic(topic, qos)
    if (subscribed && shouldWait && error === null) {
      const received = await waitNextMessage(timeoutMs)
      if (received !== null) {
        bodyText = received
      } else if (error === null) {
        error = `等待 MQTT 消息超时（${timeoutMs}ms）`
        addLog(logs, `[超时] ${error}`)
      }
    }
  } else {
    const replyTopic = shouldWait ? variables.MQTT_REPLY_TOPIC?.trim() || topic : topic
    if (shouldWait) {
      const subscribed = await subscribeTopic(replyTopic, qos)
      if (!subscribed) {
        await closeClient()
        return baseOutcome()
      }
    }
    const payload = spec.body ?? ''
    const published = await publishMessage(topic, payload, qos, spec.retain === true)
    if (!published) {
      await closeClient()
      return baseOutcome()
    }
    if (shouldWait) {
      const received = await waitNextMessage(timeoutMs)
      if (received !== null) {
        bodyText = received
      } else if (error === null) {
        error = `等待 MQTT 消息超时（${timeoutMs}ms）`
        addLog(logs, `[超时] ${error}`)
      }
    }
  }

  await closeClient()
  addLog(logs, '[关闭] MQTT 连接已断开')
  return baseOutcome()
}

/** 执行 WebSocket / MQTT 请求并返回与 HTTP 对齐的执行结果。 */
export async function executeProtocol(spec: ProtocolExecRequest): Promise<ExecOutcome> {
  const started = performance.now()
  if (spec.protocol === 'websocket') return runWebSocket(spec, started)
  if (spec.protocol === 'mqtt') return runMqtt(spec, started)
  throw new Error(`不支持的协议类型：${String(spec.protocol)}`)
}
