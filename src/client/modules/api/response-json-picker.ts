/**
 * 接口调试响应 JSON 字段速采工具：支持嵌套对象与数组 JSONPath 扁平化与关键字过滤。
 */

export interface JsonLeafItem {
  path: string
  varName: string
  type: 'string' | 'number' | 'boolean' | 'null'
  value: unknown
  display: string
}

/** 从 JSON 响应体提取叶子字段（默认最多 120 项、最大深度 6），供一键生成断言/存在性校验或变量提取规则。 */
export function extractJsonLeaves(raw: string | undefined, maxLeaves = 120): JsonLeafItem[] {
  if (!raw || !raw.trim()) return []
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return []
  }
  const out: JsonLeafItem[] = []
  const walk = (node: unknown, path: string, keyHint: string, depth: number): void => {
    if (out.length >= maxLeaves || depth > 6) return
    if (node === null || typeof node === 'string' || typeof node === 'number' || typeof node === 'boolean') {
      if (path === '$') return
      const safeVar = keyHint.replace(/[^A-Za-z0-9_]/g, '_').replace(/^(\d)/, '_$1') || 'val'
      const type: JsonLeafItem['type'] = node === null ? 'null' : (typeof node as 'string' | 'number' | 'boolean')
      const display = typeof node === 'string' ? `"${node.length > 48 ? `${node.slice(0, 48)}…` : node}"` : String(node)
      out.push({ path, varName: safeVar, type, value: node, display })
      return
    }
    if (Array.isArray(node)) {
      if (node.length > 0) walk(node[0], `${path}[0]`, `${keyHint || 'item'}_0`, depth + 1)
      return
    }
    if (typeof node === 'object') {
      for (const [k, v] of Object.entries(node as Record<string, unknown>)) {
        if (out.length >= maxLeaves) break
        const seg = /^[A-Za-z_][A-Za-z0-9_]*$/.test(k) ? `.${k}` : `["${k}"]`
        walk(v, `${path}${seg}`, k, depth + 1)
      }
    }
  }
  walk(parsed, '$', '', 0)
  return out
}

/** 按路径或值关键字过滤响应字段列表。 */
export function filterJsonLeaves(leaves: JsonLeafItem[], query: string): JsonLeafItem[] {
  const q = query.trim().toLowerCase()
  if (!q) return leaves
  return leaves.filter((leaf) => leaf.path.toLowerCase().includes(q) || leaf.display.toLowerCase().includes(q))
}
