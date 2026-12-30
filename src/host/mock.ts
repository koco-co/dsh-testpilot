/**
 * 基于已登记接口契约的本地轻量 Mock 引擎（零外部依赖）。
 *
 * - 支持精确路径与 OpenAPI `{param}` / Express `:param` 路径模板匹配（精确优先）
 * - 基于 `responseFields`（类型、样例值、嵌套点路径）与字段名语义生成逼真 JSON 响应
 */

import type { Interface } from '../shared/entities.js'
import { evaluateDynamicVar } from '../shared/dynamic-vars.js'

interface MockFieldSpec {
  name: string
  type?: string
  example?: string
}

export interface MockMatchResult {
  iface: Interface
  pathParams: Record<string, string>
}

function normalizePath(raw: string): string {
  const clean = raw.split('?')[0].trim().replace(/\/+$/, '')
  if (!clean) return '/'
  return clean.startsWith('/') ? clean : `/${clean}`
}

function matchPathTemplate(
  template: string,
  actual: string,
): { matched: boolean; exact: boolean; params: Record<string, string> } {
  const normTpl = normalizePath(template)
  const normAct = normalizePath(actual)
  if (normTpl === normAct) return { matched: true, exact: true, params: {} }

  const tplSegs = normTpl.split('/').filter(Boolean)
  const actSegs = normAct.split('/').filter(Boolean)
  if (tplSegs.length !== actSegs.length) return { matched: false, exact: false, params: {} }

  const params: Record<string, string> = {}
  for (let i = 0; i < tplSegs.length; i += 1) {
    const t = tplSegs[i]
    const a = actSegs[i]
    const brace = /^\{([^}]+)\}$/.exec(t)
    if (brace) {
      params[brace[1]] = decodeURIComponent(a)
      continue
    }
    if (t.startsWith(':') && t.length > 1) {
      params[t.slice(1)] = decodeURIComponent(a)
      continue
    }
    if (t !== a) return { matched: false, exact: false, params: {} }
  }
  return { matched: true, exact: false, params }
}

/** 按 HTTP method 与路径模板匹配已登记接口（精确路径优先于参数化模板）。 */
export function matchMockInterface(interfaces: Interface[], method: string, reqPath: string): MockMatchResult | null {
  const upper = method.toUpperCase()
  let paramCandidate: MockMatchResult | null = null
  for (const iface of interfaces) {
    if (iface.method.toUpperCase() !== upper) continue
    const res = matchPathTemplate(iface.path, reqPath)
    if (!res.matched) continue
    if (res.exact) return { iface, pathParams: res.params }
    if (!paramCandidate) paramCandidate = { iface, pathParams: res.params }
  }
  return paramCandidate
}

function parseExampleValue(example: string, type: string): unknown {
  const trimmed = example.trim()
  if (!trimmed) return undefined
  if (type === 'number' || type === 'integer') {
    const num = Number(trimmed)
    if (Number.isFinite(num)) return num
  }
  if (type === 'boolean') {
    if (trimmed === 'true') return true
    if (trimmed === 'false') return false
  }
  if ((trimmed.startsWith('{') && trimmed.endsWith('}')) || (trimmed.startsWith('[') && trimmed.endsWith(']'))) {
    try {
      return JSON.parse(trimmed)
    } catch {
      return trimmed
    }
  }
  return trimmed
}

function generateFieldValue(field: MockFieldSpec, pathParams: Record<string, string>): unknown {
  const leafName = field.name.split('.').pop() ?? field.name
  const lower = leafName.toLowerCase()
  const type = (field.type || '').toLowerCase()

  if (pathParams[leafName] !== undefined) {
    if (type === 'number' || type === 'integer') {
      const n = Number(pathParams[leafName])
      if (Number.isFinite(n)) return n
    }
    return pathParams[leafName]
  }
  if (field.example) {
    const parsed = parseExampleValue(field.example, type || 'string')
    if (parsed !== undefined) return parsed
  }
  if (type === 'boolean' || lower.startsWith('is') || lower.startsWith('has')) return true
  if (
    type === 'number' ||
    type === 'integer' ||
    lower === 'code' ||
    lower.includes('price') ||
    lower.includes('amount') ||
    lower.includes('total') ||
    lower.includes('count')
  ) {
    if (lower === 'code') return 0
    if (lower.includes('price') || lower.includes('amount')) return 99.5
    if (lower.includes('total') || lower.includes('count')) return 12
    return Number(evaluateDynamicVar('$randomInt') ?? '1001')
  }
  if (type === 'array' || lower.endsWith('list') || lower.endsWith('items')) return []
  if (type === 'object') return {}

  // string 语义推断
  if (lower.includes('uuid') || lower === 'traceid' || lower === 'requestid') return evaluateDynamicVar('$uuid')
  if (lower.includes('email') || lower.includes('mail')) return evaluateDynamicVar('$randomEmail')
  if (lower.includes('phone') || lower.includes('mobile') || lower.includes('tel'))
    return evaluateDynamicVar('$randomPhone')
  if (lower.includes('time') || lower.includes('date') || lower.endsWith('at'))
    return evaluateDynamicVar('$isoTimestamp')
  if (lower.includes('url') || lower.includes('avatar') || lower.includes('link')) return 'https://example.com/resource'
  if (lower === 'id' || lower.endsWith('id')) return `ID-${evaluateDynamicVar('$randomString')}`
  if (lower.includes('status') || lower.includes('state')) return 'active'
  if (lower.includes('name') || lower.includes('title'))
    return `mock_${leafName}_${evaluateDynamicVar('$randomString')?.slice(0, 4)}`
  return `mock_${evaluateDynamicVar('$randomString')}`
}

function assignNested(target: Record<string, unknown>, dotPath: string, value: unknown): void {
  const parts = dotPath
    .split('.')
    .map((p) => p.replace(/\[\]$/, '').trim())
    .filter(Boolean)
  if (parts.length === 0) return
  let cur: Record<string, unknown> = target
  for (let i = 0; i < parts.length - 1; i += 1) {
    const seg = parts[i]
    const next = cur[seg]
    if (!next || typeof next !== 'object' || Array.isArray(next)) {
      cur[seg] = {}
    }
    cur = cur[seg] as Record<string, unknown>
  }
  cur[parts[parts.length - 1]] = value
}

/** 依据接口契约生成 Mock JSON 响应体。 */
export function generateMockPayload(
  iface: Interface,
  pathParams: Record<string, string> = {},
): Record<string, unknown> {
  const fields = iface.responseFields ?? []
  if (fields.length > 0) {
    const root: Record<string, unknown> = {}
    for (const rawField of fields) {
      const spec: MockFieldSpec | null =
        typeof rawField === 'string'
          ? { name: rawField }
          : rawField && typeof rawField === 'object' && typeof (rawField as { name?: unknown }).name === 'string'
            ? (rawField as MockFieldSpec)
            : null
      if (!spec || !spec.name.trim()) continue
      assignNested(root, spec.name.trim(), generateFieldValue(spec, pathParams))
    }
    if (Object.keys(root).length > 0) return root
  }
  return {
    ok: true,
    mock: true,
    interfaceId: iface.id,
    name: iface.name,
    method: iface.method,
    path: iface.path,
    ...(Object.keys(pathParams).length > 0 ? { params: pathParams } : {}),
    requestId: evaluateDynamicVar('$uuid'),
    timestamp: evaluateDynamicVar('$isoTimestamp'),
  }
}

export interface ResolvedMockResponse {
  status: number
  payload: unknown
  custom: boolean
  delayMs: number
}

/** 解析最终 Mock 响应：优先应用接口级 mockStatus / mockBody / mockDelayMs 覆写，留空时回退契约自动生成。 */
export function resolveMockResponse(iface: Interface, pathParams: Record<string, string> = {}): ResolvedMockResponse {
  const status =
    typeof iface.mockStatus === 'number' && iface.mockStatus >= 100 && iface.mockStatus <= 599 ? iface.mockStatus : 200
  const delayMs =
    typeof iface.mockDelayMs === 'number' && iface.mockDelayMs > 0 ? Math.min(Math.round(iface.mockDelayMs), 30_000) : 0
  const rawBody = typeof iface.mockBody === 'string' ? iface.mockBody.trim() : ''
  const custom = Boolean(iface.mockStatus || rawBody || delayMs > 0)
  if (rawBody) {
    try {
      return { status, payload: JSON.parse(rawBody), custom, delayMs }
    } catch {
      return { status, payload: rawBody, custom, delayMs }
    }
  }
  return { status, payload: generateMockPayload(iface, pathParams), custom, delayMs }
}
