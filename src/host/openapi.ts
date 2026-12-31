/**
 * OpenAPI 3 导入（M2 起，M4 扩展依赖图谱字段）。
 *
 * 解析 paths/methods 为接口草稿，并从 operation 中提取：
 * - `params`：path/query/header 参数（含必填标记与基础类型）与 application/json 请求体字段（含一层嵌套）；
 * - `responseFields`：2xx 响应 JSON Schema 的字段名（含一层嵌套与数组元素字段，顶层数组会展开元素字段）；
 * - `headers`：由 securitySchemes 推导的鉴权请求头，值统一为 {{TP_TOKEN}} / {{TP_API_KEY}} 等占位符。
 *
 * 仅处理文档内 `$ref`（#/components/...），不做远程引用；用于「依赖图谱」的
 * 参数流向推断，不参与执行。解析失败时由调用方返回 422。
 */

import { parse as parseYaml } from 'yaml'
import { asRecord } from '../shared/utils.js'

export type ParamIn = 'path' | 'query' | 'header' | 'body'

export interface ImportedParam {
  name: string
  in: ParamIn
  /** 参数的 JSON Schema 类型与必填标记（path/query/header 从 parameter 定义读取）。 */
  type?: 'string' | 'number' | 'integer' | 'boolean' | 'object' | 'array'
  required?: boolean
}

export interface ImportedFormField {
  name: string
  type: 'text' | 'file'
  required: boolean
}

export interface ImportedInterface {
  name: string
  /** A5：扩展多协议方法（WS/PUBLISH/SUBSCRIBE）；HTTP 导入仍只产出 HTTP 方法。 */
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE' | 'HEAD' | 'OPTIONS' | 'WS' | 'PUBLISH' | 'SUBSCRIBE'
  /** A5：协议类型（默认 http）。 */
  protocol?: 'http' | 'websocket' | 'mqtt'
  /** A5：协议文档结构（WebSocket/MQTT 文档解析产出）。 */
  protocolDoc?: import('../shared/entities.js').ProtocolDoc | null
  path: string
  module: string
  summary: string
  params: ImportedParam[]
  responseFields: string[]
  /** 由请求体 schema 的 example/default/enum/type 推导出的 JSON 示例；无请求体时为空。 */
  body?: string
  /** 鉴权请求头（securitySchemes 推导），值使用 {{TP_TOKEN}} 等占位符，不含真实凭据。 */
  headers?: Record<string, string>
  /** 来源文档信息（导入路由会补充实际文件名）。 */
  docSource?: { title: string; version?: string; fileName?: string }
  /** 2xx 响应示例（已脱敏，最多 3 条；非 JSON 响应以媒体类型占位）。 */
  responseExamples?: string[]
  /** 非 2xx 响应的错误码定义（状态码 + 业务错误码 + 说明）。 */
  errorCodes?: Array<{ code: string; status?: number; description: string }>
  /** 请求内容类型（application/json / application/x-www-form-urlencoded / multipart/form-data）。 */
  contentType?: string
  /** multipart / urlencoded 表单字段。 */
  formData?: ImportedFormField[]
}

export interface ImportResult {
  title: string
  version: string
  interfaces: ImportedInterface[]
  skipped: number
}

const METHODS = ['get', 'post', 'put', 'patch', 'delete', 'head', 'options'] as const

const asArray = (value: unknown): unknown[] => (Array.isArray(value) ? value : [])

const text = (value: unknown): string => (typeof value === 'string' ? value : '')

const MAX_FIELDS = 100
const MAX_DEPTH = 2
const MAX_BODY_EXAMPLE_DEPTH = 4
const MAX_BODY_EXAMPLE_PROPS = 30
const MAX_BODY_LENGTH = 200_000
const MAX_RESPONSE_EXAMPLES = 3
const MAX_RESPONSE_EXAMPLE_LENGTH = 2000

/** 示例中命中这些键名时置空，避免把真实口令 / 令牌带入接口定义。 */
const SENSITIVE_KEYS = new Set([
  'password',
  'passwd',
  'pwd',
  'secret',
  'token',
  'accesstoken',
  'refreshtoken',
  'apikey',
  'authorization',
  'credential',
  'credentials',
  'privatekey',
  'clientsecret',
  'sessiontoken',
])

const isSensitiveKey = (key: string): boolean => SENSITIVE_KEYS.has(key.toLowerCase().replace(/[-_\s]/g, ''))

/** 从 JSON Schema 读取基础类型；未知类型返回 undefined，避免把任意值写进接口定义。 */
function schemaTypeOf(schema: Record<string, unknown>): ImportedParam['type'] {
  const rawType = text(schema.type)
  if (
    rawType === 'string' ||
    rawType === 'number' ||
    rawType === 'integer' ||
    rawType === 'boolean' ||
    rawType === 'array'
  ) {
    return rawType
  }
  if (rawType === 'object' || schema.properties !== undefined) return 'object'
  if (schema.items !== undefined) return 'array'
  return undefined
}

/** 递归脱敏示例对象：敏感键保留结构、值置空，数组逐项处理。 */
function sanitizeSample(value: unknown): unknown {
  if (Array.isArray(value)) return value.map((entry) => sanitizeSample(entry))
  if (!value || typeof value !== 'object') return value
  const out: Record<string, unknown> = {}
  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
    out[key] = isSensitiveKey(key) ? '' : sanitizeSample(entry)
  }
  return out
}

/** 媒体类型优先级：JSON > urlencoded > multipart > 首项。 */
const MEDIA_PRIORITY = [
  'application/json',
  'application/*+json',
  'application/x-www-form-urlencoded',
  'multipart/form-data',
]

interface RequestContent {
  contentType: string
  media: Record<string, unknown>
}

/** 请求体内容：按优先级选出一种媒体类型（multipart / urlencoded 会记录 content type）。 */
function requestContentOf(doc: Record<string, unknown>, op: Record<string, unknown>): RequestContent | null {
  const requestBody = asRecord(resolveRef(doc, op.requestBody))
  const content = asRecord(requestBody.content)
  const keys = Object.keys(content)
  if (keys.length === 0) return null
  let picked = MEDIA_PRIORITY.map((value) => keys.find((key) => key.toLowerCase() === value)).find(Boolean)
  if (!picked)
    picked =
      keys.find((key) => /json/i.test(key)) ??
      keys.find((key) => /x-www-form-urlencoded/i.test(key)) ??
      keys.find((key) => /multipart/i.test(key)) ??
      keys[0]
  if (!picked) return null
  return { contentType: picked, media: asRecord(content[picked]) }
}

/** 顶层表单字段：format: binary（含数组元素）视为文件字段。 */
function formFieldsOf(doc: Record<string, unknown>, media: Record<string, unknown>): ImportedFormField[] {
  const schema = mergeSchema(doc, media.schema)
  const required = asArray(schema.required).filter((entry): entry is string => typeof entry === 'string')
  const out: ImportedFormField[] = []
  for (const [name, rawChild] of Object.entries(asRecord(schema.properties))) {
    if (out.length >= 50) break
    const child = mergeSchema(doc, rawChild)
    const item = mergeSchema(doc, child.items)
    const isFile =
      text(child.format) === 'binary' ||
      text(item.format) === 'binary' ||
      (child.type === 'string' && text(child.format) === 'binary')
    out.push({ name, type: isFile ? 'file' : 'text', required: required.includes(name) })
  }
  return out
}

/** 表单请求体示例：文本字段给出示例值，文件字段留空串（执行时填写本机路径）。 */
function formBodyExampleOf(doc: Record<string, unknown>, media: Record<string, unknown>): string {
  const fields = formFieldsOf(doc, media)
  if (fields.length === 0) return ''
  const schema = mergeSchema(doc, media.schema)
  const props = asRecord(schema.properties)
  const sample: Record<string, unknown> = {}
  for (const field of fields) {
    if (field.type === 'file') {
      sample[field.name] = ''
      continue
    }
    const value = sampleFromSchema(doc, props[field.name])
    sample[field.name] = value === undefined ? 'string' : value
  }
  return JSON.stringify(sample, null, 2).slice(0, MAX_BODY_LENGTH)
}

/** 解析文档内 $ref（#/components/...）。 */
function resolveRef(doc: Record<string, unknown>, node: unknown, _depth = 0): unknown {
  let current = node
  let guard = 0
  while (
    current &&
    typeof current === 'object' &&
    typeof (current as Record<string, unknown>).$ref === 'string' &&
    guard < 8
  ) {
    guard += 1
    const ref = (current as Record<string, unknown>).$ref as string
    if (!ref.startsWith('#/')) return {}
    let target: unknown = doc
    for (const rawPart of ref.slice(2).split('/')) {
      const part = rawPart.replace(/~1/g, '/').replace(/~0/g, '~')
      target = asRecord(target)[part]
      if (target === undefined) return {}
    }
    current = target
  }
  return current ?? {}
}

/** 合并 allOf（只取 properties/items 层）。 */
function mergeSchema(doc: Record<string, unknown>, schema: unknown, depth = 0): Record<string, unknown> {
  const raw = asRecord(resolveRef(doc, schema))
  const allOf = Array.isArray(raw.allOf) ? raw.allOf : []
  let merged: Record<string, unknown> = { ...raw }
  delete merged.allOf
  if (allOf.length > 0) {
    const props: Record<string, unknown> = {}
    for (const part of allOf) {
      const one = mergeSchema(doc, part, depth + 1)
      Object.assign(props, asRecord(one.properties))
      merged = { ...one, ...merged }
    }
    merged.properties = { ...props, ...asRecord(merged.properties) }
  }
  return merged
}

/** 收集 schema 顶层属性名；对象/数组的属性向下展开一层（`a.b` / `items[].id`）。 */
function collectFields(doc: Record<string, unknown>, schema: unknown, prefix: string, out: string[], depth = 0): void {
  if (out.length >= MAX_FIELDS) return
  const raw = asRecord(resolveRef(doc, schema))
  const props = asRecord(mergeSchema(doc, raw).properties)
  for (const [name, rawChild] of Object.entries(props)) {
    if (out.length >= MAX_FIELDS) return
    const child = mergeSchema(doc, rawChild)
    const field = `${prefix}${name}`
    if (!out.includes(field)) out.push(field)
    if (depth + 1 >= MAX_DEPTH) continue
    if (child.type === 'array' || child.items !== undefined) {
      collectFields(doc, child.items, `${field}[].`, out, depth + 1)
    } else if (child.properties !== undefined || child.allOf !== undefined) {
      collectFields(doc, child, `${field}.`, out, depth + 1)
    }
  }
}

/** 收集请求体字段（含一层嵌套）并附带类型与必填标记，供请求体字段校验提示。 */
function collectBodyParams(
  doc: Record<string, unknown>,
  schema: unknown,
  out: ImportedParam[],
  prefix = '',
  depth = 0,
): void {
  if (out.length >= MAX_FIELDS) return
  const raw = mergeSchema(doc, schema)
  const required = asArray(raw.required).filter((entry): entry is string => typeof entry === 'string')
  for (const [name, rawChild] of Object.entries(asRecord(raw.properties))) {
    if (out.length >= MAX_FIELDS) return
    if (out.some((param) => param.name === `${prefix}${name}`)) continue
    const child = mergeSchema(doc, rawChild)
    const type = schemaTypeOf(child)
    out.push({ name: `${prefix}${name}`, in: 'body', type, required: required.includes(name) })
    if (depth + 1 >= MAX_DEPTH) continue
    if (child.type === 'array' || child.items !== undefined) {
      collectBodyParams(doc, child.items, out, `${prefix}${name}[].`, depth + 1)
    } else if (child.properties !== undefined || child.allOf !== undefined) {
      collectBodyParams(doc, child, out, `${prefix}${name}.`, depth + 1)
    }
  }
}

/** 从 schema 推导请求体示例：优先 example/default/enum，其次按 type 生成占位值。 */
function sampleFromSchema(doc: Record<string, unknown>, schema: unknown, depth = 0): unknown {
  if (depth > MAX_BODY_EXAMPLE_DEPTH) return undefined
  const raw = mergeSchema(doc, schema)
  if (Object.keys(raw).length === 0) return undefined
  if (raw.example !== undefined) return raw.example
  if (raw.default !== undefined) return raw.default
  const enumValues = asArray(raw.enum)
  if (enumValues.length > 0) return enumValues[0]
  const composition = asArray(raw.oneOf).length > 0 ? asArray(raw.oneOf) : asArray(raw.anyOf)
  if (composition.length > 0) return sampleFromSchema(doc, composition[0], depth + 1)
  const type = text(raw.type) || (raw.properties !== undefined ? 'object' : raw.items !== undefined ? 'array' : '')
  if (type === 'object' || raw.properties !== undefined) {
    const out: Record<string, unknown> = {}
    for (const [name, child] of Object.entries(asRecord(raw.properties))) {
      if (Object.keys(out).length >= MAX_BODY_EXAMPLE_PROPS) break
      const value = sampleFromSchema(doc, child, depth + 1)
      if (value !== undefined) out[name] = value
    }
    return out
  }
  if (type === 'array' || raw.items !== undefined) {
    const value = sampleFromSchema(doc, raw.items, depth + 1)
    return [value === undefined ? null : value]
  }
  if (type === 'string') {
    const format = text(raw.format)
    if (format === 'date-time') return '2024-01-01T00:00:00.000Z'
    if (format === 'date') return '2024-01-01'
    if (format === 'email') return 'user@example.com'
    if (format === 'uuid') return '00000000-0000-4000-8000-000000000000'
    return 'string'
  }
  if (type === 'integer' || type === 'number') return 0
  if (type === 'boolean') return false
  return undefined
}

/** 生成请求体示例 JSON 文本；文档未给出任何可用信息时返回空串。 */
function bodyExampleOf(doc: Record<string, unknown>, op: Record<string, unknown>): string {
  const request = requestContentOf(doc, op)
  if (!request) return ''
  const lower = request.contentType.toLowerCase()
  if (lower.includes('multipart/form-data') || lower.includes('x-www-form-urlencoded')) {
    return formBodyExampleOf(doc, request.media)
  }
  const json = request.media
  let sample: unknown
  if (json.example !== undefined) {
    sample = json.example
  } else {
    const first = Object.values(asRecord(json.examples))[0]
    if (first !== undefined) {
      const holder = asRecord(resolveRef(doc, first))
      if (holder.value !== undefined) sample = holder.value
    }
  }
  if (sample === undefined) sample = sampleFromSchema(doc, json.schema)
  if (sample === undefined) return ''
  try {
    return JSON.stringify(sanitizeSample(sample), null, 2).slice(0, MAX_BODY_LENGTH)
  } catch {
    return ''
  }
}

/** 请求参数：parameters（path/query/header，含必填与类型）+ 路径占位符 + 鉴权参数 + JSON 请求体字段。 */
function collectParams(
  doc: Record<string, unknown>,
  op: Record<string, unknown>,
  path: string,
  authParams: ImportedParam[] = [],
): ImportedParam[] {
  const params: ImportedParam[] = []
  const seen = new Set<string>()
  const push = (name: string, where: ParamIn, extra: Partial<Pick<ImportedParam, 'type' | 'required'>> = {}): void => {
    const key = `${where}:${name}`
    if (!name || seen.has(key) || params.length >= MAX_FIELDS) return
    seen.add(key)
    const param: ImportedParam = { name, in: where }
    if (extra.type !== undefined) param.type = extra.type
    if (extra.required !== undefined) param.required = extra.required
    params.push(param)
  }
  for (const rawParam of asArray(op.parameters)) {
    const param = asRecord(resolveRef(doc, rawParam))
    const where = text(param.in)
    if (where !== 'path' && where !== 'query' && where !== 'header') continue
    const schema = asRecord(resolveRef(doc, param.schema))
    push(text(param.name), where, {
      required: param.required === true || where === 'path',
      type: schemaTypeOf(schema),
    })
  }
  for (const match of path.matchAll(/\{([^}]+)\}/g)) push(match[1], 'path', { required: true })
  for (const param of authParams) push(param.name, param.in, { required: param.required, type: param.type })
  const request = requestContentOf(doc, op)
  if (request) {
    const bodyParams: ImportedParam[] = []
    collectBodyParams(doc, asRecord(request.media.schema), bodyParams)
    for (const param of bodyParams) {
      if (params.length >= MAX_FIELDS) break
      const key = `body:${param.name}`
      if (seen.has(key)) continue
      seen.add(key)
      params.push(param)
    }
  }
  return params
}

/**
 * 由 security / securitySchemes 推导鉴权入口：
 * - http bearer / oauth2 / openIdConnect → Authorization: Bearer {{TP_TOKEN}}；
 * - http basic → Authorization: Basic {{TP_BASIC_AUTH}}；
 * - apiKey（header）→ 对应请求头 {{TP_API_KEY}}；（query）→ 必填 query 参数占位。
 * 只取第一条鉴权要求，避免把多方案混写成多个请求头。
 */
function securityAuth(
  doc: Record<string, unknown>,
  op: Record<string, unknown>,
): { headers: Record<string, string>; params: ImportedParam[] } {
  const requirements = Array.isArray(op.security) ? op.security : Array.isArray(doc.security) ? doc.security : []
  const schemes = asRecord(asRecord(doc.components).securitySchemes)
  for (const rawRequirement of requirements) {
    const requirement = asRecord(rawRequirement)
    const names = Object.keys(requirement)
    if (names.length === 0) continue
    const headers: Record<string, string> = {}
    const params: ImportedParam[] = []
    for (const name of names) {
      const scheme = asRecord(resolveRef(doc, schemes[name]))
      const type = text(scheme.type)
      if (type === 'http') {
        const httpScheme = text(scheme.scheme).toLowerCase()
        if (httpScheme === 'bearer') headers.Authorization = 'Bearer {{TP_TOKEN}}'
        else if (httpScheme === 'basic') headers.Authorization = 'Basic {{TP_BASIC_AUTH}}'
      } else if (type === 'apiKey') {
        const where = text(scheme.in)
        const keyName = text(scheme.name)
        if (!keyName) continue
        if (where === 'header') headers[keyName] = '{{TP_API_KEY}}'
        else if (where === 'query') params.push({ name: keyName, in: 'query', required: true, type: 'string' })
      } else if (type === 'oauth2' || type === 'openIdConnect') {
        headers.Authorization = 'Bearer {{TP_TOKEN}}'
      }
    }
    return { headers, params }
  }
  return { headers: {}, params: [] }
}

/** 响应示例：收集 2xx JSON 响应中的 example / examples[0].value / schema 推导示例，并做敏感字段脱敏。 */
function collectResponseExamples(doc: Record<string, unknown>, op: Record<string, unknown>): string[] {
  const responses = asRecord(op.responses)
  const out: string[] = []
  for (const code of Object.keys(responses).sort()) {
    if (out.length >= MAX_RESPONSE_EXAMPLES) break
    if (!/^2\d\d$/.test(code)) continue
    const response = asRecord(resolveRef(doc, responses[code]))
    const content = asRecord(response.content)
    const json = content['application/json'] ?? content['application/*+json']
    if (json === undefined) {
      const keys = Object.keys(content)
      if (keys.length > 0) {
        const mediaType = keys[0] || 'application/octet-stream'
        const placeholder = `[二进制响应 ${mediaType}]`
        if (!out.includes(placeholder)) out.push(placeholder)
      }
      continue
    }
    const holder = asRecord(json)
    let sample: unknown
    if (holder.example !== undefined) {
      sample = holder.example
    } else {
      const first = Object.values(asRecord(holder.examples))[0]
      if (first !== undefined) {
        const example = asRecord(resolveRef(doc, first))
        if (example.value !== undefined) sample = example.value
      }
    }
    if (sample === undefined) sample = sampleFromSchema(doc, holder.schema)
    if (sample === undefined) continue
    try {
      const textValue = JSON.stringify(sanitizeSample(sample), null, 2).slice(0, MAX_RESPONSE_EXAMPLE_LENGTH)
      if (textValue && !out.includes(textValue)) out.push(textValue)
    } catch {
      // 忽略无法序列化的示例
    }
  }
  return out
}

/** 响应字段：优先 2xx，其次 default。 */
function collectResponseFields(doc: Record<string, unknown>, op: Record<string, unknown>): string[] {
  const responses = asRecord(op.responses)
  const candidates = Object.keys(responses).sort((a, b) => {
    const rank = (code: string): number =>
      code === '200' ? 0 : code === '201' ? 1 : /^2\d\d$/.test(code) ? 2 : code === 'default' ? 3 : 4
    return rank(a) - rank(b)
  })
  for (const code of candidates) {
    if (!/^2\d\d$/.test(code) && code !== 'default') continue
    const response = asRecord(resolveRef(doc, responses[code]))
    const content = asRecord(response.content)
    const json =
      content['application/json'] ?? content['application/*+json'] ?? content['*/*'] ?? Object.values(content)[0]
    if (json === undefined) continue
    const schema = mergeSchema(doc, asRecord(json).schema)
    // 顶层数组响应（如列表接口）展开元素字段，避免 responseFields 为空。
    const fieldSchema = schema.type === 'array' || schema.items !== undefined ? schema.items : asRecord(json).schema
    const out: string[] = []
    collectFields(doc, fieldSchema, '', out)
    if (out.length > 0) return out.slice(0, MAX_FIELDS)
  }
  return []
}

/** 错误码：收集非 2xx 响应（含 default），优先使用响应示例中的业务 code。 */
function collectErrorCodes(doc: Record<string, unknown>, op: Record<string, unknown>): ImportedInterface['errorCodes'] {
  const responses = asRecord(op.responses)
  const out: Array<{ code: string; status?: number; description: string }> = []
  const seen = new Set<string>()
  for (const key of Object.keys(responses).sort()) {
    if (out.length >= 20) break
    const numeric = /^\d{3}$/.test(key) ? Number(key) : undefined
    if (numeric !== undefined && numeric >= 200 && numeric < 400) continue
    const response = asRecord(resolveRef(doc, responses[key]))
    const description = text(response.description) || (key === 'default' ? '默认错误响应' : '')
    let code = numeric !== undefined ? String(numeric) : 'default'
    const content = asRecord(response.content)
    const json = asRecord(content['application/json'])
    const holder = asRecord(json.example)
    const bizCode = text(holder.code) || text(holder.errorCode) || text(holder.error_code)
    if (bizCode) code = bizCode.slice(0, 80)
    const dedupe = `${code}|${numeric ?? ''}`
    if (seen.has(dedupe)) continue
    seen.add(dedupe)
    out.push({ code, status: numeric, description: description.slice(0, 1000) })
  }
  return out.length > 0 ? out : undefined
}

/** OpenAPI 3 server URL 的路径部分；operation/path/root 三级 servers 按优先级覆盖。 */
function serverPathPrefix(
  doc: Record<string, unknown>,
  item: Record<string, unknown>,
  op: Record<string, unknown>,
): string {
  const opServers = asArray(op.servers)
  const itemServers = asArray(item.servers)
  const servers = opServers.length > 0 ? opServers : itemServers.length > 0 ? itemServers : asArray(doc.servers)
  for (const rawServer of servers) {
    const server = asRecord(rawServer)
    const variables = asRecord(server.variables)
    const expanded = text(server.url).replace(/\{([^{}]+)\}/g, (match, name: string) => {
      const variable = asRecord(variables[name])
      return text(variable.default) || match
    })
    if (!expanded || expanded.includes('{')) continue
    try {
      const pathname = new URL(expanded, 'https://openapi.invalid').pathname.replace(/\/+$/, '')
      if (!pathname || pathname === '/') return ''
      return pathname.startsWith('/') ? pathname : `/${pathname}`
    } catch {
      // 忽略无效 server URL，继续看下一个候选。
    }
  }
  return ''
}

export function parseOpenApi(content: string, meta?: { fileName?: string }): ImportResult {
  if (content.length > 1_500_000) throw new Error('OpenAPI 文档超过 1.5 MB 上限')
  let doc: Record<string, unknown>
  try {
    doc = asRecord(JSON.parse(content))
    if (Object.keys(doc).length === 0) throw new Error('empty')
  } catch {
    try {
      doc = asRecord(parseYaml(content))
    } catch {
      throw new Error('无法解析为 JSON 或 YAML')
    }
  }
  if (Object.keys(doc).length === 0) throw new Error('无法解析为 JSON 或 YAML')
  if (typeof doc.swagger === 'string') throw new Error('仅支持 OpenAPI 3；Swagger 2 请先转换')
  if (typeof doc.openapi !== 'string' || !doc.openapi.startsWith('3')) throw new Error('缺少 openapi: 3.x 版本声明')

  const info = asRecord(doc.info)
  const paths = asRecord(doc.paths)
  const interfaces: ImportedInterface[] = []
  let skipped = 0
  for (const [path, rawItem] of Object.entries(paths)) {
    const item = asRecord(rawItem)
    for (const method of METHODS) {
      const op = asRecord(item[method])
      if (Object.keys(op).length === 0) continue
      if (interfaces.length >= 500) throw new Error('接口数量超过 500 上限，请拆分文档')
      const tags = Array.isArray(op.tags) ? op.tags : []
      const summary = text(op.summary) || text(op.description)
      const auth = securityAuth(doc, op)
      const request = requestContentOf(doc, op)
      const formRequest = request !== null && /multipart\/form-data|x-www-form-urlencoded/i.test(request.contentType)
      const serverPrefix = serverPathPrefix(doc, item, op)
      const operationPath = `${serverPrefix}${path.startsWith('/') ? path : `/${path}`}`
      interfaces.push({
        name: summary.slice(0, 120) || text(op.operationId) || `${method.toUpperCase()} ${operationPath}`,
        method: method.toUpperCase() as ImportedInterface['method'],
        path: operationPath,
        module: text(tags[0]).slice(0, 80) || '默认',
        summary: summary.slice(0, 2000),
        params: collectParams(doc, op, path, auth.params),
        responseFields: collectResponseFields(doc, op),
        responseExamples: collectResponseExamples(doc, op),
        errorCodes: collectErrorCodes(doc, op),
        contentType: request?.contentType,
        formData: formRequest && request ? formFieldsOf(doc, request.media) : undefined,
        body: bodyExampleOf(doc, op),
        headers: auth.headers,
        docSource: {
          title: text(info.title) || 'OpenAPI',
          version: text(info.version) || undefined,
          fileName: meta?.fileName || undefined,
        },
      })
    }
    if (Object.keys(item).filter((key) => !METHODS.includes(key as (typeof METHODS)[number])).length > 0) {
      skipped += 1
    }
  }
  if (interfaces.length === 0) throw new Error('文档中没有可导入的 path + method')
  return { title: text(info.title) || 'OpenAPI', version: text(info.version) || '', interfaces, skipped }
}
