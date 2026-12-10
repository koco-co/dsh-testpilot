/**
 * Postman Collection v2/v2.1 导入（v1.2.4）。
 *
 * 仅解析请求定义（method/path/headers/body 字段），不读取 tests/pre-request 脚本；
 * 输出与 OpenAPI 导入相同的 ImportResult 形状，复用接口导入落库逻辑。
 * 数组元素/响应字段无法从 Collection 推断，params 只含 body JSON 字段与路径占位；
 * 请求头保留非敏感项，Authorization / API Key / Cookie 等敏感值替换为 {{TP_TOKEN}} 等占位符。
 */

import type { ImportResult, ImportedFormField, ImportedInterface, ImportedParam } from './openapi.js'

const METHODS = ['get', 'post', 'put', 'patch', 'delete', 'head', 'options'] as const
type Method = (typeof METHODS)[number]

const asRecord = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {}

export const isPostmanCollection = (content: string): boolean => {
  try {
    const doc = asRecord(JSON.parse(content))
    const info = asRecord(doc.info)
    return typeof info.schema === 'string' && info.schema.includes('collection')
  } catch {
    return false
  }
}

const postmanPath = (rawUrl: string): string => {
  const value = rawUrl.trim()
  if (!value) return '/'
  try {
    const withProtocol = /^[a-z]+:\/\//i.test(value) ? value : `http://placeholder${value.startsWith('/') ? '' : '/'}${value}`
    const url = new URL(withProtocol)
    return decodeURIComponent(url.pathname) || '/'
  } catch {
    const withoutQuery = value.split('?')[0]
    return withoutQuery.startsWith('/') ? withoutQuery : `/${withoutQuery}`
  }
}

const pathParams = (path: string): ImportedParam[] =>
  [...path.matchAll(/\{([^}/]+)\}/g)].map((match) => ({ name: match[1], in: 'path' as const }))

const bodyParams = (body: Record<string, unknown>): ImportedParam[] => {
  if (body.mode !== 'raw' || typeof body.raw !== 'string') return []
  try {
    const parsed = JSON.parse(body.raw)
    const record = asRecord(parsed)
    return Object.keys(record).slice(0, 100).map((name) => ({ name, in: 'body' as const }))
  } catch {
    return []
  }
}

const urlencodedFields = (body: Record<string, unknown>): Array<Record<string, unknown>> =>
  (Array.isArray(body.urlencoded) ? body.urlencoded : []).map(asRecord).filter((entry) => entry.disabled !== true && typeof entry.key === 'string' && entry.key.trim())

const formdataFields = (body: Record<string, unknown>): Array<Record<string, unknown>> =>
  (Array.isArray(body.formdata) ? body.formdata : []).map(asRecord).filter((entry) => entry.disabled !== true && typeof entry.key === 'string' && entry.key.trim())

/** 解析 urlencoded / formdata 请求体：返回表单字段定义、请求参数与 JSON 请求体示例。 */
const formBodyOf = (body: Record<string, unknown>): { contentType?: string; formData?: ImportedFormField[]; params: ImportedParam[]; example: string } => {
  const mode = typeof body.mode === 'string' ? body.mode : ''
  if (mode !== 'urlencoded' && mode !== 'formdata') return { params: [], example: '' }
  const entries = mode === 'urlencoded' ? urlencodedFields(body) : formdataFields(body)
  const sample: Record<string, unknown> = {}
  const formData: ImportedFormField[] = []
  const params: ImportedParam[] = []
  for (const entry of entries.slice(0, 100)) {
    const name = String(entry.key).trim()
    const isFile = mode === 'formdata' && entry.type === 'file'
    formData.push({ name, type: isFile ? 'file' : 'text', required: false })
    params.push({ name, in: 'body', type: 'string' })
    sample[name] = isFile ? '' : typeof entry.value === 'string' ? entry.value : ''
  }
  return {
    contentType: mode === 'urlencoded' ? 'application/x-www-form-urlencoded' : 'multipart/form-data',
    formData,
    params,
    example: entries.length > 0 ? JSON.stringify(sample, null, 2) : '',
  }
}

/** 敏感请求头：值不得入库，统一替换为执行时可替换的变量占位符。 */
const SENSITIVE_HEADER_KEYS = new Set(['authorization', 'proxy-authorization', 'cookie', 'token', 'x-auth-token', 'x-api-key', 'api-key', 'apikey'])

const headerPlaceholder = (key: string, value: string): string => {
  const lower = key.toLowerCase()
  if (lower === 'authorization' || lower === 'proxy-authorization') {
    return /^basic\b/i.test(value) ? 'Basic {{TP_BASIC_AUTH}}' : 'Bearer {{TP_TOKEN}}'
  }
  if (lower === 'cookie') return '{{TP_COOKIE}}'
  if (lower.includes('api-key') || lower === 'apikey') return '{{TP_API_KEY}}'
  return '{{TP_TOKEN}}'
}

/** 保留请求头：跳过停用项，敏感值替换占位符，普通值原样保留（截断超长值）。 */
const headersOf = (request: Record<string, unknown>): Record<string, string> => {
  const headers: Record<string, string> = {}
  for (const rawHeader of Array.isArray(request.header) ? request.header : []) {
    const header = asRecord(rawHeader)
    if (header.disabled === true) continue
    const key = typeof header.key === 'string' ? header.key.trim() : ''
    if (!key) continue
    const value = typeof header.value === 'string' ? header.value : ''
    headers[key] = SENSITIVE_HEADER_KEYS.has(key.toLowerCase()) ? headerPlaceholder(key, value) : value.slice(0, 2000)
  }
  return headers
}

const requestUrl = (request: Record<string, unknown>): string => {
  const url = request.url
  if (typeof url === 'string') return url
  const record = asRecord(url)
  return typeof record.raw === 'string' ? record.raw : ''
}

const collectItems = (
  items: unknown[],
  fallbackModule: string,
  out: ImportedInterface[],
): void => {
  for (const entry of items) {
    const item = asRecord(entry)
    const nested = Array.isArray(item.item) ? item.item : null
    const module = typeof item.name === 'string' && nested ? item.name : fallbackModule
    if (nested) {
      collectItems(nested, module, out)
      continue
    }
    const request = asRecord(item.request)
    const method = String(request.method ?? 'GET').toLowerCase() as Method
    if (!METHODS.includes(method)) continue
    const path = postmanPath(requestUrl(request))
    if (!path) continue
    const body = asRecord(request.body)
    const form = formBodyOf(body)
    const params = [...pathParams(path), ...bodyParams(body), ...form.params]
    const summary = typeof request.description === 'string' ? request.description : ''
    out.push({
      name: typeof item.name === 'string' && item.name.trim() ? item.name.trim() : `${method.toUpperCase()} ${path}`,
      method: method.toUpperCase() as ImportedInterface['method'],
      path,
      module,
      summary: summary.slice(0, 2000),
      params,
      responseFields: [],
      headers: headersOf(request),
      contentType: form.contentType,
      formData: form.formData,
      body: form.example,
    })
  }
}

export function parsePostmanCollection(content: string, meta?: { fileName?: string }): ImportResult {
  let doc: Record<string, unknown>
  try {
    doc = asRecord(JSON.parse(content))
  } catch {
    throw new Error('Postman Collection 必须是 JSON 格式')
  }
  const info = asRecord(doc.info)
  if (typeof info.schema !== 'string' || !info.schema.includes('collection')) {
    throw new Error('不是有效的 Postman Collection（缺少 info.schema）')
  }
  const items = Array.isArray(doc.item) ? doc.item : []
  const interfaces: ImportedInterface[] = []
  collectItems(items, 'Postman', interfaces)
  if (interfaces.length === 0) throw new Error('Collection 中没有可导入的请求')
  if (interfaces.length > 500) throw new Error('接口数量超过 500，请拆分 Collection 后导入')
  const title = typeof info.name === 'string' ? info.name : 'Postman Collection'
  for (const item of interfaces) item.docSource = { title, version: '2.x', fileName: meta?.fileName || undefined }
  return {
    title,
    version: '2.x',
    interfaces,
    skipped: 0,
  }
}
