/**
 * 数据库配置模块共享类型与纯函数辅助。
 */
export interface DbFieldMapping {
  table: string
  column: string
  businessName: string
  description: string
  sensitive?: boolean
  status?: 'draft' | 'confirmed'
  createdBy?: 'human' | 'ai'
  updatedAt: string
}

export interface DbConnectionItem {
  id: string
  name: string
  kind?: 'sqlite' | 'mysql' | 'postgresql'
  environmentId?: string | null
  envTag?: 'dev' | 'test' | 'staging' | 'prod'
  path: string
  host?: string
  port?: number | null
  username?: string
  database?: string
  hasPassword?: boolean
  note: string
  fieldMappings?: DbFieldMapping[]
  updatedAt: string
}

export interface DbEnvItem {
  id: string
  name: string
  baseUrl: string
}

export interface DbTableRow {
  name: string
  type: string
  schema?: string
}

export interface DbColumnRow {
  name: string
  type: string
  nullable?: boolean
  primaryKey?: boolean
  defaultValue?: string | null
  comment?: string
  notnull?: number
  pk?: number
  dflt_value?: unknown
}

export interface DbTableDetail {
  name: string
  schema?: string
  columns: DbColumnRow[]
  rows: Array<Record<string, unknown>>
  rowCount: number
  page?: number
  pageSize?: number
  totalPages?: number
}

export interface SqlSnippetItem {
  id: string
  name: string
  description: string
  connectionId: string | null
  sql: string
  meta: { createdAt: string; updatedAt: string; createdBy: 'human' | 'ai' }
}

export interface SqlSnippetListData {
  items: SqlSnippetItem[]
  counts: { total: number; withConnection: number; withParams: number }
}

export interface SqlQueryResult {
  rows: Array<Record<string, unknown>>
  rowCount: number
  ms: number
}

const SQL_PARAM_RE = /\{\{\s*([A-Za-z_][A-Za-z0-9_]{0,40})\s*\}\}/g

/** 收集 SQL 中的 {{变量}} 名称（去重，保持出现顺序）；列表用它展示绑定参数。 */
export function sqlParamNames(sql: string): string[] {
  const names: string[] = []
  for (const match of sql.matchAll(SQL_PARAM_RE)) {
    const name = match[1]
    if (name && !names.includes(name)) names.push(name)
  }
  return names
}

/** 把 {{name}} 替换为参数值；缺参数时抛可读错误，避免把占位符原样发给 SQLite。 */
export function bindSqlParams(sql: string, params: Record<string, unknown>): string {
  return sql.replace(SQL_PARAM_RE, (_raw, name: string) => {
    if (!(name in params)) throw new Error(`缺少绑定参数：${name}（在「绑定参数」里填写 JSON 对象）`)
    const value = params[name]
    if (value === null || value === undefined) return 'NULL'
    return String(value)
  })
}

export function renderDbValue(value: unknown): string {
  if (value === null || value === undefined) return 'NULL'
  if (typeof value === 'object') return JSON.stringify(value)
  return String(value)
}
