import type { DbConnectionItem } from '../db-shared.js'

export type DbConnectionKind = 'sqlite' | 'mysql' | 'postgresql'

export interface DbConnectionOption {
  value: string
  label: string
  group: string
  disabled: boolean
  reason?: string
}

export interface DbConnectionOptionGroup {
  kind: DbConnectionKind
  label: string
  items: DbConnectionOption[]
}

const DB_KIND_ORDER: DbConnectionKind[] = ['postgresql', 'mysql', 'sqlite']

export const DB_CONNECTION_KIND_LABEL: Record<DbConnectionKind, string> = {
  postgresql: 'PostgreSQL',
  mysql: 'MySQL',
  sqlite: 'SQLite',
}

/** Why the AI case generator cannot read this connection, or null when it is selectable. */
export function dbConnectionUnavailableReason(item: DbConnectionItem): string | null {
  const kind = item.kind ?? 'sqlite'
  if (item.envTag === 'prod') return '生产标签连接禁止 AI 读取（L3 安全红线）'
  if (kind === 'sqlite') {
    if (!String(item.path ?? '').trim()) return '缺少 SQLite 文件路径'
    return null
  }
  const missing: string[] = []
  if (!String(item.host ?? '').trim()) missing.push('主机地址')
  if (!String(item.username ?? '').trim()) missing.push('用户名')
  if (!String(item.database ?? '').trim()) missing.push('数据库名')
  return missing.length > 0 ? `连接信息不完整：缺少${missing.join('、')}` : null
}

function dbConnectionTarget(item: DbConnectionItem): string {
  const kind = item.kind ?? 'sqlite'
  if (kind === 'sqlite') return String(item.path ?? '').trim()
  const host = String(item.host ?? '').trim()
  if (!host) return ''
  const port = item.port ? `:${item.port}` : ''
  const database = String(item.database ?? '').trim()
  return `${host}${port}${database ? `/${database}` : ''}`
}

/** Group by DB engine while keeping a stable engine order and the API's order inside each group. */
export function groupDbConnectionOptions(items: DbConnectionItem[]): DbConnectionOptionGroup[] {
  const groups = new Map<DbConnectionKind, DbConnectionOption[]>()
  for (const kind of DB_KIND_ORDER) groups.set(kind, [])
  for (const item of items) {
    const kind = item.kind ?? 'sqlite'
    const reason = dbConnectionUnavailableReason(item)
    const target = dbConnectionTarget(item)
    const detail = [item.id, item.name, target].filter(Boolean).join(' · ')
    groups.get(kind)?.push({
      value: item.id,
      label: reason ? `${detail} · 不可用：${reason}` : detail,
      group: DB_CONNECTION_KIND_LABEL[kind],
      disabled: reason !== null,
      ...(reason ? { reason } : {}),
    })
  }
  return DB_KIND_ORDER
    .map((kind) => ({ kind, label: DB_CONNECTION_KIND_LABEL[kind], items: groups.get(kind) ?? [] }))
    .filter((group) => group.items.length > 0)
}
