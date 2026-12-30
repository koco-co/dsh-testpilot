/**
 * 接口依赖图谱推断（M4）。
 *
 * 依据接口的 `params` 与 `responseFields`（OpenAPI 导入时解析）做字段名匹配：
 * 某接口的响应字段名与另一接口的请求参数名相同，即推断出一条「参数流向」。
 * 推断结果只读、不落库；页面标注「待验证」，表示尚未被执行证据确认。
 * 字段名比较取叶子名并忽略大小写/非字母数字字符（`items[].product_id` → `productid`）。
 */

import type { Interface } from '../shared/entities.js'

export interface DependencyNode {
  id: string
  name: string
  method: string
  path: string
  module: string
  status: 'draft' | 'confirmed'
  /** 请求参数数量（输入）。 */
  inCount: number
  /** 响应字段数量（输出）。 */
  outCount: number
  /** 是否参与任一映射。 */
  linked: boolean
}

export interface DependencyMapping {
  id: string
  sourceInterfaceId: string
  sourceField: string
  targetInterfaceId: string
  targetParam: string
  targetIn: 'path' | 'query' | 'header' | 'body'
  basis: string
  /** inferred：字段名推断、尚未验证；manual：手工补充/修正。 */
  status: 'inferred' | 'manual'
  note?: string
}

export interface DependencyGraph {
  stats: {
    registeredInterfaces: number
    linkedInterfaces: number
    mappingCount: number
    /** 待验证：推断且没有手工/执行证据确认。 */
    pendingCount: number
    /** 已确认：手工映射（v1.8 起，手工即视为人工确认）。 */
    verifiedCount: number
  }
  nodes: DependencyNode[]
  mappings: DependencyMapping[]
  generatedAt: string
}

const leafName = (field: string): string => {
  const parts = field.split(/[.[\]]+/).filter(Boolean)
  const leaf = parts[parts.length - 1] ?? field
  return leaf.toLowerCase().replace(/[^a-z0-9]/g, '')
}

export function buildDependencyGraph(
  interfaces: Interface[],
  generatedAt: string,
  manualMappings: Array<{
    id: string
    sourceInterfaceId: string
    sourceField: string
    targetInterfaceId: string
    targetParam: string
    targetIn: 'path' | 'query' | 'header' | 'body'
    note?: string
  }> = [],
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
        })
      }
    }
  }

  // 手工映射覆盖同目标参数上的推断项。
  const manualKeys = new Set(
    manualMappings.map((item) => `${item.targetInterfaceId}:${item.targetIn}:${item.targetParam}`),
  )
  const filtered = mappings.filter(
    (item) => !manualKeys.has(`${item.targetInterfaceId}:${item.targetIn}:${item.targetParam}`),
  )
  for (const manual of manualMappings) {
    filtered.push({
      id: manual.id,
      sourceInterfaceId: manual.sourceInterfaceId,
      sourceField: manual.sourceField,
      targetInterfaceId: manual.targetInterfaceId,
      targetParam: manual.targetParam,
      targetIn: manual.targetIn,
      basis: `手工映射：${manual.sourceField} → ${manual.targetIn} 参数 ${manual.targetParam}`,
      status: 'manual',
      note: manual.note,
    })
  }
  mappings.length = 0
  mappings.push(...filtered)
  mappings.sort(
    (a, b) =>
      a.targetInterfaceId.localeCompare(b.targetInterfaceId) ||
      a.targetParam.localeCompare(b.targetParam) ||
      a.sourceInterfaceId.localeCompare(b.sourceInterfaceId),
  )
  // 推断映射按排序重新编号；手工映射保留落库时的稳定 id，避免页面按 id 删除时失效。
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
    },
    nodes,
    mappings,
    generatedAt,
  }
}
