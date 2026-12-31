/**
 * 接口依赖图谱推断（M4 + A7）。
 *
 * 依据接口的 `params` 与 `responseFields`（OpenAPI 导入时解析）做字段名匹配：
 * 某接口的响应字段名与另一接口的请求参数名相同，即推断出一条「参数流向」。
 * 推断结果只读、不落库；AI 深度分析与独立解析输出为草稿，需人工确认后才计入已确认映射。
 * 字段名比较取叶子名并忽略大小写/非字母数字字符（`items[].product_id` → `productid`）。
 */

import type { Interface } from '../shared/entities.js'

export type DependencyAuthKind = 'bearer' | 'basic' | 'apiKey' | 'header' | 'query' | 'protocol' | 'none'

export interface DependencyAuth {
  kind: DependencyAuthKind
  /** 仅展示鉴权方案与字段名，不展示任何真实密钥/令牌值。 */
  label: string
}

export interface DependencyNode {
  id: string
  name: string
  method: string
  path: string
  module: string
  status: 'draft' | 'confirmed'
  protocol: 'http' | 'websocket' | 'mqtt'
  source: 'openapi' | 'manual'
  createdBy?: 'human' | 'ai'
  auth: DependencyAuth
  /** 请求参数数量（输入）。 */
  inCount: number
  /** 响应字段数量（输出）。 */
  outCount: number
  /** 是否参与任一映射。 */
  linked: boolean
}

export type DependencyMappingStatus = 'inferred' | 'manual' | 'draft'
export type DependencyMappingOrigin = 'inferred' | 'manual' | 'ai' | 'parse'

export interface DependencyMapping {
  id: string
  sourceInterfaceId: string
  sourceField: string
  targetInterfaceId: string
  targetParam: string
  targetIn: 'path' | 'query' | 'header' | 'body'
  basis: string
  /** inferred：字段名推断、尚未验证；manual：人工确认；draft：待人工确认的 AI/解析草稿。 */
  status: DependencyMappingStatus
  /** 来源：推断、人工、AI 深度分析或独立解析。 */
  origin: DependencyMappingOrigin
  confidence?: 'low' | 'medium' | 'high'
  note?: string
}

export interface StoredDependencyMapping {
  id: string
  sourceInterfaceId: string
  sourceField: string
  targetInterfaceId: string
  targetParam: string
  targetIn: 'path' | 'query' | 'header' | 'body'
  status?: 'confirmed' | 'draft'
  origin?: 'manual' | 'ai' | 'parse'
  basis?: string
  confidence?: 'low' | 'medium' | 'high'
  note?: string
}

export interface DependencyGraph {
  stats: {
    registeredInterfaces: number
    linkedInterfaces: number
    mappingCount: number
    /** 待验证：推断且没有人工确认。 */
    pendingCount: number
    /** 已确认：人工确认（含确认后的 AI/解析草稿）。 */
    verifiedCount: number
    /** 草稿：待人工确认的映射建议。 */
    draftCount: number
  }
  nodes: DependencyNode[]
  mappings: DependencyMapping[]
  generatedAt: string
}

export const leafName = (field: string): string => {
  const parts = field.split(/[.[\]]+/).filter(Boolean)
  const leaf = parts[parts.length - 1] ?? field
  return leaf.toLowerCase().replace(/[^a-z0-9]/g, '')
}

const AUTH_HEADER_NAMES = new Set([
  'authorization',
  'token',
  'x-token',
  'x-auth-token',
  'x-access-token',
  'access-token',
  'x-api-key',
  'api-key',
  'apikey',
])
const API_KEY_NAMES = new Set(['x-api-key', 'api-key', 'apikey', 'x-apikey', 'api_token', 'api-token'])
const AUTH_QUERY_NAMES = new Set([
  'token',
  'access_token',
  'access-token',
  'auth_token',
  'auth-token',
  'api_key',
  'api-key',
  'apikey',
])

/** 推导接口鉴权方式（仅方案与字段名，用于依赖节点展示，不暴露凭据值）。 */
export function dependencyAuthOf(api: Interface): DependencyAuth {
  const protocol = api.protocol ?? api.protocolDoc?.protocol ?? 'http'
  if (protocol !== 'http') {
    return api.protocolDoc && api.protocolDoc.connection.length > 0
      ? { kind: 'protocol', label: '连接鉴权' }
      : { kind: 'none', label: '未登记鉴权' }
  }
  const headers = api.headers ?? {}
  for (const [name, rawValue] of Object.entries(headers)) {
    const lower = name.trim().toLowerCase()
    if (!AUTH_HEADER_NAMES.has(lower)) continue
    if (lower === 'authorization') {
      const value = String(rawValue ?? '').trim()
      if (/^bearer\b/i.test(value)) return { kind: 'bearer', label: 'Bearer 鉴权' }
      if (/^basic\b/i.test(value)) return { kind: 'basic', label: 'Basic 鉴权' }
      return { kind: 'header', label: `请求头 ${name}` }
    }
    if (API_KEY_NAMES.has(lower)) return { kind: 'apiKey', label: `API Key（${name}）` }
    return { kind: 'header', label: `请求头 ${name}` }
  }
  for (const param of api.params ?? []) {
    const lower = param.name.trim().toLowerCase()
    if (param.in === 'header' && AUTH_HEADER_NAMES.has(lower)) {
      return API_KEY_NAMES.has(lower)
        ? { kind: 'apiKey', label: `API Key（${param.name}）` }
        : { kind: 'header', label: `请求头 ${param.name}` }
    }
    if (param.in === 'query' && AUTH_QUERY_NAMES.has(lower)) {
      return { kind: 'query', label: `Query 鉴权（${param.name}）` }
    }
  }
  return { kind: 'none', label: '未登记鉴权' }
}

export function buildDependencyGraph(
  interfaces: Interface[],
  generatedAt: string,
  storedMappings: StoredDependencyMapping[] = [],
): DependencyGraph {
  const sorted = [...interfaces].sort((a, b) => a.id.localeCompare(b.id))
  const outgoing = new Map<string, { field: string; leaf: string }[]>()
  for (const api of sorted) {
    outgoing.set(
      api.id,
      api.responseFields.map((field) => ({ field, leaf: leafName(field) })).filter((item) => item.leaf.length > 0),
    )
  }

  const used = new Set<string>()
  const mappings: DependencyMapping[] = []
  for (const target of sorted) {
    for (const param of target.params) {
      const leaf = leafName(param.name)
      if (!leaf) continue
      const candidates = sorted
        .filter((source) => source.id !== target.id)
        .flatMap((source) =>
          (outgoing.get(source.id) ?? [])
            .filter((item) => item.leaf === leaf)
            .map((item) => ({ source, field: item.field })),
        )
        .sort((a, b) => {
          const moduleScore = (x: typeof a): number => (x.source.module === target.module ? 0 : 1)
          return moduleScore(a) - moduleScore(b) || a.source.id.localeCompare(b.source.id)
        })
        .slice(0, 3)
      for (const candidate of candidates) {
        const key = `${candidate.source.id}->${target.id}:${param.in}:${param.name}`
        if (used.has(key)) continue
        used.add(key)
        mappings.push({
          id: `MAP-${String(mappings.length + 1).padStart(3, '0')}`,
          sourceInterfaceId: candidate.source.id,
          sourceField: candidate.field,
          targetInterfaceId: target.id,
          targetParam: param.name,
          targetIn: param.in,
          basis: `响应字段「${candidate.field}」→ ${param.in} 参数「${param.name}」`,
          status: 'inferred',
          origin: 'inferred',
        })
      }
    }
  }

  const confirmed = storedMappings.filter((item) => item.status !== 'draft')
  const drafts = storedMappings.filter((item) => item.status === 'draft')
  // 人工确认映射覆盖同目标参数上的推断项；草稿不覆盖推断项，仅人工确认后生效。
  const confirmedKeys = new Set(
    confirmed.map((item) => `${item.targetInterfaceId}:${item.targetIn}:${item.targetParam}`),
  )
  const filtered = mappings.filter(
    (item) => !confirmedKeys.has(`${item.targetInterfaceId}:${item.targetIn}:${item.targetParam}`),
  )
  for (const manual of confirmed) {
    const origin = manual.origin ?? 'manual'
    const legacyBasis = `手工映射：${manual.sourceField} → ${manual.targetIn} 参数 ${manual.targetParam}`
    filtered.push({
      id: manual.id,
      sourceInterfaceId: manual.sourceInterfaceId,
      sourceField: manual.sourceField,
      targetInterfaceId: manual.targetInterfaceId,
      targetParam: manual.targetParam,
      targetIn: manual.targetIn,
      basis: manual.basis?.trim()
        ? manual.basis
        : origin === 'manual'
          ? legacyBasis
          : `${origin === 'ai' ? 'AI 深度分析' : '独立解析'}草稿已确认：${manual.sourceField} → ${manual.targetIn} 参数 ${manual.targetParam}`,
      status: 'manual',
      origin,
      confidence: manual.confidence,
      note: manual.note,
    })
  }
  for (const draft of drafts) {
    const targetKey = `${draft.targetInterfaceId}:${draft.targetIn}:${draft.targetParam}`
    if (confirmedKeys.has(targetKey)) continue
    const origin = draft.origin ?? 'ai'
    filtered.push({
      id: draft.id,
      sourceInterfaceId: draft.sourceInterfaceId,
      sourceField: draft.sourceField,
      targetInterfaceId: draft.targetInterfaceId,
      targetParam: draft.targetParam,
      targetIn: draft.targetIn,
      basis: draft.basis?.trim()
        ? draft.basis
        : `${origin === 'ai' ? 'AI 深度分析' : '独立解析'}草稿：${draft.sourceField} → ${draft.targetIn} 参数 ${draft.targetParam}`,
      status: 'draft',
      origin,
      confidence: draft.confidence,
      note: draft.note,
    })
  }
  mappings.length = 0
  mappings.push(...filtered)
  mappings.sort(
    (a, b) =>
      a.targetInterfaceId.localeCompare(b.targetInterfaceId) ||
      a.targetParam.localeCompare(b.targetParam) ||
      a.sourceInterfaceId.localeCompare(b.sourceInterfaceId) ||
      a.status.localeCompare(b.status),
  )
  // 推断映射按排序重新编号；手工/草稿映射保留落库时的稳定 id，避免页面按 id 操作时失效。
  let inferredIndex = 0
  for (const mapping of mappings) {
    if (mapping.status !== 'inferred') continue
    inferredIndex += 1
    mapping.id = `MAP-${String(inferredIndex).padStart(3, '0')}`
  }

  const linked = new Set<string>()
  for (const mapping of mappings) {
    linked.add(mapping.sourceInterfaceId)
    linked.add(mapping.targetInterfaceId)
  }

  const nodes: DependencyNode[] = sorted.map((api) => ({
    id: api.id,
    name: api.name,
    method: api.method,
    path: api.path,
    module: api.module,
    status: api.status,
    protocol: api.protocol ?? api.protocolDoc?.protocol ?? 'http',
    source: api.source ?? 'manual',
    createdBy: api.createdBy,
    auth: dependencyAuthOf(api),
    inCount: api.params.length,
    outCount: api.responseFields.length,
    linked: linked.has(api.id),
  }))

  return {
    stats: {
      registeredInterfaces: nodes.length,
      linkedInterfaces: linked.size,
      mappingCount: mappings.length,
      pendingCount: mappings.filter((item) => item.status === 'inferred').length,
      verifiedCount: mappings.filter((item) => item.status === 'manual').length,
      draftCount: mappings.filter((item) => item.status === 'draft').length,
    },
    nodes,
    mappings,
    generatedAt,
  }
}
