/**
 * 轻量 JSON Schema 推断工具（零外部依赖，供前端一键生成契约断言与后端校验复用）。
 */

export interface InferSchemaOptions {
  /** 最大递归深度，超出后回退为空 schema {}（允许任意值），默认 6。 */
  maxDepth?: number
  /** 对象字段是否全部写入 required，默认 true。 */
  requireAllKeys?: boolean
}

/** 从真实 JSON 响应值自动推断 Draft-07 兼容的 JSON Schema。 */
export function inferJsonSchema(value: unknown, options: InferSchemaOptions = {}): Record<string, unknown> {
  const maxDepth = options.maxDepth ?? 6
  const requireAllKeys = options.requireAllKeys ?? true
  return inferNode(value, 0, maxDepth, requireAllKeys)
}

function inferNode(value: unknown, depth: number, maxDepth: number, requireAllKeys: boolean): Record<string, unknown> {
  if (depth > maxDepth) return {}
  if (value === null) return { type: 'null' }
  if (Array.isArray(value)) {
    if (value.length === 0) return { type: 'array' }
    const sample = value.slice(0, 8).map((item) => inferNode(item, depth + 1, maxDepth, requireAllKeys))
    const merged = mergeSchemas(sample)
    return { type: 'array', items: merged }
  }
  switch (typeof value) {
    case 'string':
      return { type: 'string' }
    case 'boolean':
      return { type: 'boolean' }
    case 'number':
      return { type: Number.isInteger(value) ? 'integer' : 'number' }
    case 'object': {
      const entries = Object.entries(value as Record<string, unknown>)
      const properties: Record<string, unknown> = {}
      const required: string[] = []
      for (const [k, v] of entries) {
        properties[k] = inferNode(v, depth + 1, maxDepth, requireAllKeys)
        if (requireAllKeys) required.push(k)
      }
      const schema: Record<string, unknown> = { type: 'object', properties }
      if (required.length > 0) schema.required = required
      return schema
    }
    default:
      return {}
  }
}

function mergeSchemas(schemas: Array<Record<string, unknown>>): Record<string, unknown> {
  if (schemas.length === 0) return {}
  if (schemas.length === 1) return schemas[0]
  const types = new Set(schemas.map((s) => (typeof s.type === 'string' ? s.type : '')))
  if (types.size === 1 && types.has('object')) {
    const allProps: Record<string, Array<Record<string, unknown>>> = {}
    const keyCount = new Map<string, number>()
    for (const s of schemas) {
      const props = (s.properties && typeof s.properties === 'object' ? s.properties : {}) as Record<
        string,
        Record<string, unknown>
      >
      for (const [k, v] of Object.entries(props)) {
        if (!allProps[k]) allProps[k] = []
        allProps[k].push(v)
        keyCount.set(k, (keyCount.get(k) ?? 0) + 1)
      }
    }
    const properties: Record<string, unknown> = {}
    const required: string[] = []
    for (const [k, list] of Object.entries(allProps)) {
      properties[k] = mergeSchemas(list)
      if (keyCount.get(k) === schemas.length) required.push(k)
    }
    const out: Record<string, unknown> = { type: 'object', properties }
    if (required.length > 0) out.required = required
    return out
  }
  if (types.size === 1) return schemas[0]
  const nonEmpty = Array.from(types).filter(Boolean)
  if (nonEmpty.length === 2 && nonEmpty.includes('integer') && nonEmpty.includes('number')) {
    return { type: 'number' }
  }
  return nonEmpty.length > 0 ? { type: nonEmpty } : {}
}
