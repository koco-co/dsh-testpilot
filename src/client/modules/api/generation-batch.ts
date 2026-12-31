/**
 * A9 批量生成：将选定接口尽量平均分配给并行子代理会话（连续分组，顺序稳定）。
 */
export function splitGenerationShards<T>(items: T[], requestedShards: number): T[][] {
  if (items.length === 0) return []
  const count = Math.max(1, Math.min(Math.floor(requestedShards) || 1, items.length))
  const size = Math.ceil(items.length / count)
  const groups: T[][] = []
  for (let start = 0; start < items.length; start += size) groups.push(items.slice(start, start + size))
  return groups
}
