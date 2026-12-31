/**
 * 多协议接口文档解析（A5）：把 MQTT/WebSocket 文档转为统一 ImportResult，
 * 复用接口导入的预览差异、幂等去重与落库记录流程。
 *
 * 支持两类 Markdown/纯文本约定（标题用 # 层级，表格用 | 列 | 分隔）：
 * - MQTT：`协议: MQTT`，`## 连接与鉴权`、`## 发布主题` / `## 订阅主题`
 *   下每个 `### 主题名` 一个主题，`- 主题: ...`、`- QoS: 1`、`- 参数: orderId: string`、`- 响应字段: ...`。
 * - WebSocket：`协议: WebSocket`，`## 连接与鉴权`、`## 通道: 通道名`
 *   下含路径与 `### 客户端消息`/`### 服务端消息`/`### 订阅主题`/`### 错误关闭码` 表格。
 */
import { basename } from 'node:path'
import type { ImportResult, ImportedInterface, ImportedParam } from './openapi.js'
import type { ProtocolDoc } from '../shared/entities.js'

interface HeadingNode {
  level: number
  title: string
  lines: string[]
  children: HeadingNode[]
}

const MAX_NODES = 400

function buildTree(text: string): { root: HeadingNode; hasHeading: boolean } {
  const root: HeadingNode = { level: 0, title: '', lines: [], children: [] }
  const stack: HeadingNode[] = [root]
  let hasHeading = false
  let count = 0
  for (const rawLine of text.split('\n')) {
    const line = rawLine.replace(/\r$/, '')
    const heading = /^(#{1,6})\s+(.+?)\s*$/.exec(line)
    if (heading && count < MAX_NODES) {
      hasHeading = true
      count += 1
      const level = heading[1].length
      const node: HeadingNode = { level, title: heading[2].trim(), lines: [], children: [] }
      while (stack.length > 1 && stack[stack.length - 1].level >= level) stack.pop()
      stack[stack.length - 1].children.push(node)
      stack.push(node)
      continue
    }
    stack[stack.length - 1].lines.push(line)
  }
  return { root, hasHeading }
}

function flatten(nodes: HeadingNode[]): HeadingNode[] {
  const out: HeadingNode[] = []
  for (const node of nodes) {
    out.push(node)
    out.push(...flatten(node.children))
  }
  return out
}

function detectProtocol(text: string, title: string): 'websocket' | 'mqtt' | null {
  const lines = text.split('\n').slice(0, 300)
  for (const raw of lines) {
    const line = raw
      .trim()
      .replace(/^>\s*/, '')
      .replace(/^[-*+]\s+/, '')
    const match = /^(协议|protocol)\s*[:：]\s*(.+)$/i.exec(line)
    if (!match) continue
    const value = match[2].trim().toLowerCase()
    if (value === 'ws' || value.includes('websocket')) return 'websocket'
    if (value.includes('mqtt')) return 'mqtt'
  }
  if (/websocket/i.test(title)) return 'websocket'
  if (/mqtt/i.test(title)) return 'mqtt'
  return null
}

function detectVersion(text: string): string {
  for (const raw of text.split('\n').slice(0, 300)) {
    const line = raw
      .trim()
      .replace(/^>\s*/, '')
      .replace(/^[-*+]\s+/, '')
    const match = /^(版本|version)\s*[:：]\s*(.+)$/i.exec(line)
    if (match) return match[2].trim().slice(0, 80)
  }
  return ''
}

function kvFromLines(lines: string[]): Array<{ label: string; value: string }> {
  const out: Array<{ label: string; value: string }> = []
  for (const raw of lines) {
    let line = raw.trim()
    if (!line || line.startsWith('|')) continue
    line = line
      .replace(/^>\s*/, '')
      .replace(/^[-*+•]\s+/, '')
      .replace(/^\d+[.)、]\s+/, '')
    if (!line || line.startsWith('|')) continue
    const match = /^([^:：|]{1,40})\s*[:：]\s*(.*)$/.exec(line)
    if (!match) continue
    const label = match[1].trim()
    const value = match[2].trim()
    if (label && value) out.push({ label, value: value.slice(0, 2000) })
  }
  return out
}

function kvMap(entries: Array<{ label: string; value: string }>): Map<string, string> {
  const map = new Map<string, string>()
  for (const entry of entries) {
    if (!map.has(entry.label)) map.set(entry.label, entry.value)
  }
  return map
}

function pickValue(map: Map<string, string>, keys: string[]): string {
  for (const key of keys) {
    const value = map.get(key)
    if (value !== undefined) return value
  }
  return ''
}

function splitFields(value: string): string[] {
  return value
    .split(/[,，;；]/)
    .map((item) => item.trim())
    .filter(Boolean)
    .slice(0, 100)
}

function pickCell(row: Record<string, string>, candidates: string[], fallbackIndex: number): string {
  for (const name of candidates) {
    if (row[name] !== undefined) return row[name]
  }
  const keys = Object.keys(row)
  return keys[fallbackIndex] !== undefined ? row[keys[fallbackIndex]] : ''
}

function parseTable(lines: string[]): Array<Record<string, string>> {
  const parsedRows: string[][] = []
  for (const raw of lines) {
    const line = raw.trim()
    if (!line.startsWith('|')) continue
    const cells = line
      .replace(/^\|/, '')
      .replace(/\|$/, '')
      .split('|')
      .map((cell) => cell.trim())
    if (cells.length === 0) continue
    if (cells.every((cell) => /^:?-{2,}:?$/.test(cell) || cell === '')) continue
    parsedRows.push(cells)
  }
  if (parsedRows.length < 2) return []
  const headers = parsedRows[0].map((header) => header.replace(/\s+/g, ''))
  const rows: Array<Record<string, string>> = []
  for (const cells of parsedRows.slice(1)) {
    const row: Record<string, string> = {}
    headers.forEach((header, index) => {
      row[header] = cells[index] ?? ''
    })
    if (Object.values(row).some(Boolean)) rows.push(row)
  }
  return rows
}

function parseMessages(lines: string[]): ProtocolDoc['clientMessages'] {
  return parseTable(lines)
    .map((row) => ({
      name: pickCell(row, ['类型', '消息类型', '名称', '消息', '事件', 'type'], 0).slice(0, 200),
      description: pickCell(row, ['说明', '描述', '用途', '含义'], 1).slice(0, 1000),
      fields: splitFields(pickCell(row, ['字段', '参数', '数据字段', '内容'], 2)),
    }))
    .filter((item) => item.name)
}

function parseTopics(lines: string[]): ProtocolDoc['subscribeTopics'] {
  return parseTable(lines)
    .map((row) => ({
      name: pickCell(row, ['主题', 'Topic', 'topic', '频道', '名称'], 0).slice(0, 200),
      description: pickCell(row, ['说明', '描述', '用途', '含义'], 1).slice(0, 1000),
      fields: splitFields(pickCell(row, ['字段', '参数', '数据字段', '内容'], 2)),
    }))
    .filter((item) => item.name)
}

function parseCloseCodes(lines: string[]): ProtocolDoc['closeCodes'] {
  return parseTable(lines)
    .map((row) => ({
      code: pickCell(row, ['关闭码', '码', 'Code', 'code'], 0).slice(0, 40),
      meaning: pickCell(row, ['含义', '说明', '描述'], 1).slice(0, 500),
      action: pickCell(row, ['处理建议', '处理', '建议', '解决方案'], 2).slice(0, 500),
    }))
    .filter((item) => item.code)
}

function normalizeParamType(raw: string): ImportedParam['type'] {
  const value = raw.toLowerCase()
  if (!value) return undefined
  if (value.includes('[]') || value.includes('array') || value.includes('列表')) return 'array'
  if (value.includes('integer') || /\bint\b/.test(value)) return 'integer'
  if (value.includes('number') || value.includes('float') || value.includes('double') || value.includes('decimal')) {
    return 'number'
  }
  if (value.includes('boolean') || value.includes('bool')) return 'boolean'
  if (value.includes('object') || value.includes('对象')) return 'object'
  return 'string'
}

function parseFieldEntries(value: string): Array<{ name: string; type?: ImportedParam['type'] }> {
  return splitFields(value).map((entry) => {
    const match = /^([A-Za-z_][A-Za-z0-9_.\-[\]$]*)\s*(?:[:：]\s*(.+))?$/.exec(entry.trim())
    if (!match) return { name: entry.trim().slice(0, 160) }
    return { name: match[1].slice(0, 160), type: normalizeParamType(match[2] ?? '') }
  })
}

function collectParams(messages: Array<{ fields: string[] }>): ImportedParam[] {
  const entries = messages.flatMap((message) => message.fields.flatMap((field) => parseFieldEntries(field)))
  const seen = new Set<string>()
  const params: ImportedParam[] = []
  for (const entry of entries) {
    const key = entry.name.toLowerCase()
    if (!entry.name || seen.has(key)) continue
    seen.add(key)
    params.push({ name: entry.name, in: 'body', ...(entry.type ? { type: entry.type } : {}) })
    if (params.length >= 100) break
  }
  return params
}

function collectFields(messages: Array<{ fields: string[] }>): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const message of messages) {
    for (const field of message.fields) {
      for (const entry of parseFieldEntries(field)) {
        const name = entry.name
        const key = name.toLowerCase()
        if (!name || seen.has(key)) continue
        seen.add(key)
        out.push(name)
        if (out.length >= 100) break
      }
    }
  }
  return out
}

function parseWebSocket(
  topNodes: HeadingNode[],
  connection: Array<{ label: string; value: string }>,
  meta: { title: string; version: string; fileName: string },
): ImportedInterface[] {
  const channels = topNodes.filter((node) => /^通道/.test(node.title))
  const out: ImportedInterface[] = []
  for (const channel of channels) {
    const channelTitle = channel.title.replace(/^通道\s*[:：]?\s*/, '').trim() || channel.title
    const attrs = kvFromLines(channel.lines)
    const attrMap = kvMap(attrs)
    const path = pickValue(attrMap, ['路径', 'Path', 'path', '地址', 'URL']) || '/ws'
    const module = pickValue(attrMap, ['模块', 'module']) || 'WebSocket'
    const summary = pickValue(attrMap, ['摘要', '说明', '描述']) || `WebSocket ${channelTitle}`
    let clientMessages: ProtocolDoc['clientMessages'] = []
    let serverMessages: ProtocolDoc['serverMessages'] = []
    let subscribeTopics: ProtocolDoc['subscribeTopics'] = []
    let closeCodes: ProtocolDoc['closeCodes'] = []
    for (const child of channel.children) {
      if (/客户端消息/.test(child.title)) clientMessages = parseMessages(child.lines)
      else if (/服务端消息|服务端推送/.test(child.title)) serverMessages = parseMessages(child.lines)
      else if (/订阅主题|订阅频道/.test(child.title)) subscribeTopics = parseTopics(child.lines)
      else if (/关闭码|错误关闭码/.test(child.title)) closeCodes = parseCloseCodes(child.lines)
    }
    const doc: ProtocolDoc = {
      protocol: 'websocket',
      title: meta.title,
      version: meta.version,
      connection,
      clientMessages,
      serverMessages,
      subscribeTopics,
      closeCodes,
      attributes: attrs,
      sourceSection: `通道：${channelTitle}`,
      sourceFile: meta.fileName,
    }
    out.push({
      name: channelTitle,
      method: 'WS',
      protocol: 'websocket',
      protocolDoc: doc,
      path,
      module,
      summary,
      params: collectParams([...clientMessages, ...subscribeTopics]),
      responseFields: collectFields([...serverMessages, ...subscribeTopics]),
      headers: {},
      body: '',
      docSource: { title: meta.title, version: meta.version || undefined, fileName: meta.fileName },
    })
  }
  return out
}

function parseMqtt(
  topNodes: HeadingNode[],
  connection: Array<{ label: string; value: string }>,
  meta: { title: string; version: string; fileName: string },
): ImportedInterface[] {
  const publishSection = topNodes.find((node) => /^发布/.test(node.title))
  const subscribeSection = topNodes.find((node) => /^订阅/.test(node.title))
  const out: ImportedInterface[] = []
  const parseSection = (section: HeadingNode | undefined, method: 'PUBLISH' | 'SUBSCRIBE') => {
    if (!section) return
    for (const child of section.children) {
      const attrs = kvFromLines(child.lines)
      const map = kvMap(attrs)
      const topic = pickValue(map, ['主题', 'Topic', 'topic', '主题名']).trim()
      if (!topic) continue
      const name = child.title.trim() || topic
      const module = pickValue(map, ['模块', 'module']) || 'MQTT'
      const summary = pickValue(map, ['说明', '摘要', '描述']) || name
      const paramsRaw = pickValue(map, ['参数', '请求参数', '发布字段', '字段'])
      const responseRaw = pickValue(map, ['响应字段', '响应参数', '返回字段', '响应'])
      const params = parseFieldEntries(paramsRaw).map((entry) => ({
        name: entry.name,
        in: 'body' as const,
        ...(entry.type ? { type: entry.type } : {}),
      }))
      const responseFields = parseFieldEntries(responseRaw).map((entry) => entry.name)
      const doc: ProtocolDoc = {
        protocol: 'mqtt',
        title: meta.title,
        version: meta.version,
        connection,
        clientMessages: [],
        serverMessages: [],
        subscribeTopics: [],
        closeCodes: [],
        attributes: attrs,
        sourceSection: `${section.title} / ${name}`,
        sourceFile: meta.fileName,
      }
      out.push({
        name,
        method,
        protocol: 'mqtt',
        protocolDoc: doc,
        path: topic.slice(0, 500),
        module: module.slice(0, 80),
        summary: summary.slice(0, 2000),
        params: params.slice(0, 100),
        responseFields: responseFields.slice(0, 100),
        headers: {},
        body: '',
        docSource: { title: meta.title, version: meta.version || undefined, fileName: meta.fileName },
      })
    }
  }
  parseSection(publishSection, 'PUBLISH')
  parseSection(subscribeSection, 'SUBSCRIBE')
  return out
}

/**
 * 解析 MQTT / WebSocket 协议文档。非协议文档或缺少可解析资产时返回 null，
 * 由调用方回退到内嵌契约解析或 AI 对话路径。
 */
export function parseProtocolDocument(text: string, meta?: { fileName?: string }): ImportResult | null {
  const { root, hasHeading } = buildTree(text)
  if (!hasHeading) return null
  const fileName = basename((meta?.fileName ?? '').trim() || 'protocol-doc.md').slice(0, 200)
  const h1 = root.children.find((node) => node.level === 1)
  const title = (h1?.title || root.children[0]?.title || fileName).slice(0, 200)
  const protocol = detectProtocol(text, title)
  if (!protocol) return null
  const version = detectVersion(text)
  const allNodes = flatten(root.children)
  const connectionNode = allNodes.find((node) => /连接与鉴权|连接配置|连接信息|连接/.test(node.title))
  const connection = connectionNode ? kvFromLines(connectionNode.lines) : []
  const topNodes = root.children.flatMap((node) => (node.level === 1 ? node.children : [node]))
  const interfaces =
    protocol === 'websocket'
      ? parseWebSocket(topNodes, connection, { title, version, fileName })
      : parseMqtt(topNodes, connection, { title, version, fileName })
  if (interfaces.length === 0) return null
  const seen = new Set<string>()
  let skipped = 0
  const unique: ImportedInterface[] = []
  for (const item of interfaces) {
    const key = `${item.method} ${item.path}`
    if (seen.has(key)) {
      skipped += 1
      continue
    }
    seen.add(key)
    unique.push(item)
  }
  return { title, version, interfaces: unique, skipped }
}
