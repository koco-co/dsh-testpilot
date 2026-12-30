/**
 * 统一只读数据库引擎（SQLite / MySQL / PostgreSQL）。
 *
 * - SQLite：通过本机 sqlite3 CLI `-readonly` 模式执行；
 * - MySQL：通过纯 JS 驱动 `mysql2/promise` 连接并强制只读事务/前缀校验；
 * - PostgreSQL：通过纯 JS 驱动 `pg` 连接并强制只读事务/前缀校验；
 * - 零原生模块依赖，符合宿主 Node 24 约束；密码只由调用方通过 DSH credentials 解析传入，不落盘不打印。
 */

import mysql from 'mysql2/promise'
import pg from 'pg'
import { HttpError, checkTargetUrlStrict, getGlobalSecurityLimits } from './core/http.js'
import type { AllowlistRuleInput } from '../shared/target-url.js'
import { assertReadOnlySql, checkSqliteFile, listSqliteTables, runSqlite, type SqlResult } from './sqlite.js'

export type DbKind = 'sqlite' | 'mysql' | 'postgresql'

export interface DbConnectConfig {
  kind: DbKind
  path?: string
  host?: string
  port?: number | null
  username?: string
  password?: string
  database?: string
  /** 发起实际连接前必须按工作区安全白名单校验 host:port（#151）。 */
  allowlist?: AllowlistRuleInput[]
}

export interface DbTableItem {
  name: string
  type: string
  schema: string
}

export interface DbColumnInfo {
  name: string
  type: string
  nullable: boolean
  primaryKey: boolean
  defaultValue: string | null
  comment: string
}

export interface DbTableDetail {
  name: string
  schema: string
  columns: DbColumnInfo[]
  rows: Array<Record<string, unknown>>
  rowCount: number
  page: number
  pageSize: number
  totalPages: number
}

const CONNECT_TIMEOUT_MS = 8_000
const DEFAULT_MAX_ROWS = 500
const QUERY_TIMEOUT_MS = 15_000

const quoteSqliteIdent = (name: string): string => `"${name.replace(/"/g, '""')}"`
const quoteMysqlIdent = (name: string): string => `\`${name.replace(/`/g, '``')}\``
const quotePgIdent = (name: string): string => `"${name.replace(/"/g, '""')}"`

function splitSchemaTable(raw: string, defaultSchema: string): { schema: string; table: string } {
  const trimmed = raw.trim()
  const idx = trimmed.indexOf('.')
  if (idx > 0) {
    return { schema: trimmed.slice(0, idx), table: trimmed.slice(idx + 1) }
  }
  return { schema: defaultSchema, table: trimmed }
}

function defaultPortFor(kind: DbKind): number {
  return kind === 'postgresql' ? 5432 : 3306
}

function validateRemoteConfig(config: DbConnectConfig): {
  host: string
  port: number
  user: string
  password: string
  database: string
} {
  const host = (config.host ?? '').trim()
  const database = (config.database ?? '').trim()
  const user = (config.username ?? '').trim()
  if (!host) throw new Error('请填写数据库主机地址')
  if (!database) throw new Error('请填写数据库名')
  if (!user) throw new Error('请填写数据库用户名')
  const port = config.port ?? defaultPortFor(config.kind)
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('端口号需在 1 ~ 65535 之间')
  }
  return { host, port, user, password: config.password ?? '', database }
}

/**
 * #151：数据库出站连接统一走工作区 host/CIDR 白名单（含 DNS 解析的实际 IP 校验）。
 * SQLite 只读本机文件，不走网络；MySQL/PostgreSQL 必须经此检查。
 */
export async function assertDbTargetAllowed(config: DbConnectConfig): Promise<void> {
  if (config.kind === 'sqlite') return
  const { host, port } = validateRemoteConfig(config)
  const authority = host.includes(':') && !host.startsWith('[') ? `[${host}]` : host
  let target: string
  try {
    target = new URL(`http://${authority}:${port}/`).toString()
  } catch {
    throw new HttpError(422, '数据库主机地址格式不正确')
  }
  const check = await checkTargetUrlStrict(target, config.allowlist ?? [])
  if (!check.ok) {
    throw new HttpError(422, check.message, check.allowlistBlocked ? 'ALLOWLIST_BLOCKED' : undefined)
  }
}

/** 安全替换 SQL 中的 ? 占位符，自动跳过单/双引号字面量与单行/块注释。 */
function replaceSqlPlaceholders(sql: string, replacer: () => string): string {
  let out = ''
  let i = 0
  while (i < sql.length) {
    const ch = sql[i]
    const next = sql[i + 1]
    if (ch === "'" || ch === '"') {
      const quote = ch
      out += ch
      i += 1
      while (i < sql.length) {
        out += sql[i]
        if (sql[i] === quote) {
          if (sql[i + 1] === quote) {
            out += sql[i + 1]
            i += 2
            continue
          }
          i += 1
          break
        }
        i += 1
      }
      continue
    }
    if (ch === '-' && next === '-') {
      while (i < sql.length && sql[i] !== '\n') {
        out += sql[i]
        i += 1
      }
      continue
    }
    if (ch === '/' && next === '*') {
      out += '/*'
      i += 2
      while (i < sql.length) {
        if (sql[i] === '*' && sql[i + 1] === '/') {
          out += '*/'
          i += 2
          break
        }
        out += sql[i]
        i += 1
      }
      continue
    }
    if (ch === '?') {
      out += replacer()
      i += 1
      continue
    }
    out += ch
    i += 1
  }
  return out
}

/** 为无 LIMIT 的 SELECT 语句追加安全行数上限，防止大表查爆内存。 */
function applySafeSelectLimit(sql: string, limit: number): string {
  const trimmed = sql.trim().replace(/;+\s*$/, '')
  if (!/^(select|with)\b/i.test(trimmed)) return sql
  if (/\blimit\s+\d+/i.test(trimmed)) return sql
  return `SELECT * FROM (${trimmed}) AS _tp_limited LIMIT ${limit}`
}

/** 将 SQLite 的 ? 占位符参数做安全字面量替换（sqlite3 CLI 不支持直接传 bind 数组）。 */
function bindSqliteParams(sql: string, params?: unknown[]): string {
  if (!params || params.length === 0) return sql
  let index = 0
  return replaceSqlPlaceholders(sql, () => {
    if (index >= params.length) return '?'
    const val = params[index++]
    if (val === null || val === undefined) return 'NULL'
    if (typeof val === 'number' && Number.isFinite(val)) return String(val)
    if (typeof val === 'boolean') return val ? '1' : '0'
    return `'${String(val).replace(/'/g, "''")}'`
  })
}

async function withMysql<T>(config: DbConnectConfig, fn: (conn: mysql.Connection) => Promise<T>): Promise<T> {
  const remote = validateRemoteConfig(config)
  await assertDbTargetAllowed(config)
  const conn = await mysql.createConnection({
    host: remote.host,
    port: remote.port,
    user: remote.user,
    password: remote.password,
    database: remote.database,
    connectTimeout: CONNECT_TIMEOUT_MS,
    multipleStatements: false,
  })
  try {
    return await fn(conn)
  } finally {
    await conn.end().catch(() => {
      /* 连接关闭失败不影响查询结果 */
    })
  }
}

async function withPg<T>(
  config: DbConnectConfig,
  fn: (client: pg.Client) => Promise<T>,
  timeoutMs = QUERY_TIMEOUT_MS,
): Promise<T> {
  const remote = validateRemoteConfig(config)
  await assertDbTargetAllowed(config)
  const client = new pg.Client({
    host: remote.host,
    port: remote.port,
    user: remote.user,
    password: remote.password,
    database: remote.database,
    connectionTimeoutMillis: CONNECT_TIMEOUT_MS,
    query_timeout: timeoutMs,
  })
  await client.connect()
  try {
    return await fn(client)
  } finally {
    await client.end().catch(() => {
      /* 连接关闭失败不影响查询结果 */
    })
  }
}

export async function listDbTables(config: DbConnectConfig): Promise<{
  tables: DbTableItem[]
  schemaName: string
  fetchedAt: string
}> {
  const fetchedAt = new Date().toISOString()
  if (config.kind === 'sqlite') {
    const full = checkSqliteFile(config.path ?? '')
    const { tables } = await listSqliteTables(full)
    return {
      schemaName: 'main',
      fetchedAt,
      tables: tables.map((t) => ({ name: t.name, type: t.type, schema: 'main' })),
    }
  }
  if (config.kind === 'mysql') {
    return withMysql(config, async (conn) => {
      const dbName = (config.database ?? '').trim()
      const [rows] = await conn.query(
        'SELECT TABLE_NAME AS name, TABLE_TYPE AS type, TABLE_SCHEMA AS schema_name FROM information_schema.TABLES WHERE TABLE_SCHEMA = ? ORDER BY TABLE_NAME',
        [dbName],
      )
      const list = Array.isArray(rows) ? (rows as Array<Record<string, unknown>>) : []
      return {
        schemaName: dbName,
        fetchedAt,
        tables: list.map((r) => ({
          name: String(r.name ?? ''),
          type: String(r.type ?? 'BASE TABLE')
            .toLowerCase()
            .includes('view')
            ? 'view'
            : 'table',
          schema: String(r.schema_name ?? dbName),
        })),
      }
    })
  }
  return withPg(config, async (client) => {
    const res = await client.query(
      "SELECT table_schema AS schema_name, table_name AS name, table_type AS type FROM information_schema.tables WHERE table_schema NOT IN ('pg_catalog','information_schema') ORDER BY table_schema, table_name",
    )
    const tables = res.rows.map((r) => ({
      name: String(r.name ?? ''),
      type: String(r.type ?? '')
        .toLowerCase()
        .includes('view')
        ? 'view'
        : 'table',
      schema: String(r.schema_name ?? 'public'),
    }))
    return {
      schemaName: tables[0]?.schema ?? 'public',
      fetchedAt,
      tables,
    }
  })
}

export async function testDbConnection(config: DbConnectConfig): Promise<{
  path?: string
  tables: DbTableItem[]
  count: number
  schemaName: string
}> {
  if (config.kind === 'sqlite') {
    const full = checkSqliteFile(config.path ?? '')
    const { tables, schemaName } = await listDbTables({ ...config, path: full })
    return { path: full, tables, count: tables.length, schemaName }
  }
  const { tables, schemaName } = await listDbTables(config)
  return { tables, count: tables.length, schemaName }
}

export async function describeDbTable(
  config: DbConnectConfig,
  rawTable: string,
  options: { filterColumn?: string; filterValue?: string; page?: number; pageSize?: number } = {},
): Promise<DbTableDetail> {
  const page = Math.max(1, Math.floor(options.page ?? 1))
  const pageSize = Math.min(100, Math.max(1, Math.floor(options.pageSize ?? 20)))
  const offset = (page - 1) * pageSize
  const filterColumn = (options.filterColumn ?? '').trim()
  const filterValue = (options.filterValue ?? '').trim()

  if (config.kind === 'sqlite') {
    const full = checkSqliteFile(config.path ?? '')
    const { tables } = await listSqliteTables(full)
    const { table } = splitSchemaTable(rawTable, 'main')
    const found = tables.find((item) => item.name === table)
    if (!found) throw new Error(`表不存在：${table}`)
    const quoted = quoteSqliteIdent(found.name)
    const info = await runSqlite(full, `PRAGMA table_info(${quoted})`, 200)
    const columns: DbColumnInfo[] = info.rows.map((row) => ({
      name: String(row.name ?? ''),
      type: String(row.type ?? ''),
      nullable: Number(row.notnull ?? 0) === 0,
      primaryKey: Number(row.pk ?? 0) > 0,
      defaultValue: row.dflt_value === null || row.dflt_value === undefined ? null : String(row.dflt_value),
      comment: '',
    }))
    const validFilterCol = filterColumn && columns.some((c) => c.name === filterColumn) ? filterColumn : ''
    const whereClause =
      validFilterCol && filterValue !== ''
        ? ` WHERE CAST(${quoteSqliteIdent(validFilterCol)} AS TEXT) = '${filterValue.replace(/'/g, "''")}'`
        : ''
    const countRes = await runSqlite(full, `SELECT COUNT(*) AS total FROM ${quoted}${whereClause}`, 1)
    const rowCount = Number(countRes.rows[0]?.total ?? 0)
    const dataRes = await runSqlite(
      full,
      `SELECT * FROM ${quoted}${whereClause} LIMIT ${pageSize} OFFSET ${offset}`,
      pageSize,
    )
    return {
      name: found.name,
      schema: 'main',
      columns,
      rows: dataRes.rows,
      rowCount,
      page,
      pageSize,
      totalPages: Math.max(1, Math.ceil(rowCount / pageSize)),
    }
  }

  if (config.kind === 'mysql') {
    return withMysql(config, async (conn) => {
      const dbName = (config.database ?? '').trim()
      const { schema, table } = splitSchemaTable(rawTable, dbName)
      const [colRows] = await conn.query(
        'SELECT COLUMN_NAME AS name, COLUMN_TYPE AS type, IS_NULLABLE AS is_nullable, COLUMN_KEY AS column_key, COLUMN_DEFAULT AS default_val, COLUMN_COMMENT AS comment FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ? ORDER BY ORDINAL_POSITION',
        [schema, table],
      )
      const list = Array.isArray(colRows) ? (colRows as Array<Record<string, unknown>>) : []
      if (list.length === 0) throw new Error(`表不存在或无列信息：${schema}.${table}`)
      const columns: DbColumnInfo[] = list.map((r) => ({
        name: String(r.name ?? ''),
        type: String(r.type ?? ''),
        nullable: String(r.is_nullable ?? 'YES').toUpperCase() === 'YES',
        primaryKey: String(r.column_key ?? '').toUpperCase() === 'PRI',
        defaultValue: r.default_val === null || r.default_val === undefined ? null : String(r.default_val),
        comment: String(r.comment ?? ''),
      }))
      const validFilterCol = filterColumn && columns.some((c) => c.name === filterColumn) ? filterColumn : ''
      const fullTable = `${quoteMysqlIdent(schema)}.${quoteMysqlIdent(table)}`
      const whereSql = validFilterCol && filterValue !== '' ? ` WHERE ${quoteMysqlIdent(validFilterCol)} = ?` : ''
      const params = validFilterCol && filterValue !== '' ? [filterValue] : []
      const [countRows] = await conn.query(`SELECT COUNT(*) AS total FROM ${fullTable}${whereSql}`, params)
      const rowCount = Number((Array.isArray(countRows) ? (countRows[0] as Record<string, unknown>) : {})?.total ?? 0)
      const [dataRows] = await conn.query(`SELECT * FROM ${fullTable}${whereSql} LIMIT ? OFFSET ?`, [
        ...params,
        pageSize,
        offset,
      ])
      return {
        name: table,
        schema,
        columns,
        rows: Array.isArray(dataRows) ? (dataRows as Array<Record<string, unknown>>) : [],
        rowCount,
        page,
        pageSize,
        totalPages: Math.max(1, Math.ceil(rowCount / pageSize)),
      }
    })
  }

  return withPg(config, async (client) => {
    const { schema, table } = splitSchemaTable(rawTable, 'public')
    const colRes = await client.query(
      `SELECT c.column_name AS name, c.data_type AS type, c.is_nullable, c.column_default AS default_val,
        COALESCE(pgd.description, '') AS comment,
        EXISTS (
          SELECT 1 FROM information_schema.table_constraints tc
          JOIN information_schema.key_column_usage kcu ON tc.constraint_name = kcu.constraint_name AND tc.table_schema = kcu.table_schema
          WHERE tc.constraint_type = 'PRIMARY KEY' AND tc.table_schema = c.table_schema AND tc.table_name = c.table_name AND kcu.column_name = c.column_name
        ) AS is_pk
      FROM information_schema.columns c
      LEFT JOIN pg_catalog.pg_statio_all_tables st ON st.schemaname = c.table_schema AND st.relname = c.table_name
      LEFT JOIN pg_catalog.pg_description pgd ON pgd.objoid = st.relid AND pgd.objsubid = c.ordinal_position
      WHERE c.table_schema = $1 AND c.table_name = $2
      ORDER BY c.ordinal_position`,
      [schema, table],
    )
    if (colRes.rows.length === 0) throw new Error(`表不存在或无列信息：${schema}.${table}`)
    const columns: DbColumnInfo[] = colRes.rows.map((r) => ({
      name: String(r.name ?? ''),
      type: String(r.type ?? ''),
      nullable: String(r.is_nullable ?? 'YES').toUpperCase() === 'YES',
      primaryKey: Boolean(r.is_pk),
      defaultValue: r.default_val === null || r.default_val === undefined ? null : String(r.default_val),
      comment: String(r.comment ?? ''),
    }))
    const validFilterCol = filterColumn && columns.some((c) => c.name === filterColumn) ? filterColumn : ''
    const fullTable = `${quotePgIdent(schema)}.${quotePgIdent(table)}`
    const whereSql =
      validFilterCol && filterValue !== '' ? ` WHERE CAST(${quotePgIdent(validFilterCol)} AS TEXT) = $1` : ''
    const params: unknown[] = validFilterCol && filterValue !== '' ? [filterValue] : []
    const countRes = await client.query(`SELECT COUNT(*) AS total FROM ${fullTable}${whereSql}`, params)
    const rowCount = Number(countRes.rows[0]?.total ?? 0)
    const limitIdx = params.length + 1
    const offsetIdx = params.length + 2
    const dataRes = await client.query(
      `SELECT * FROM ${fullTable}${whereSql} LIMIT $${limitIdx} OFFSET $${offsetIdx}`,
      [...params, pageSize, offset],
    )
    return {
      name: table,
      schema,
      columns,
      rows: dataRes.rows as Array<Record<string, unknown>>,
      rowCount,
      page,
      pageSize,
      totalPages: Math.max(1, Math.ceil(rowCount / pageSize)),
    }
  })
}

export async function runDbQuery(
  config: DbConnectConfig,
  sql: string,
  options: {
    params?: unknown[]
    limit?: number
    maxRows?: number
    timeoutMs?: number
    domain?: Parameters<typeof getGlobalSecurityLimits>[0]
  } = {},
): Promise<SqlResult> {
  assertReadOnlySql(sql)
  const limits = options.domain ? await getGlobalSecurityLimits(options.domain) : null
  const effectiveMaxRows = Math.min(2000, Math.max(100, options.maxRows ?? limits?.dbMaxRows ?? DEFAULT_MAX_ROWS))
  const effectiveTimeoutMs = Math.min(
    60_000,
    Math.max(5_000, options.timeoutMs ?? (limits ? limits.dbTimeoutSec * 1000 : QUERY_TIMEOUT_MS)),
  )
  const limit = Math.min(effectiveMaxRows, Math.max(1, options.limit ?? effectiveMaxRows))
  const params = Array.isArray(options.params) ? options.params : []
  const started = Date.now()

  if (config.kind === 'sqlite') {
    const full = checkSqliteFile(config.path ?? '')
    return await Promise.race([
      runSqlite(full, bindSqliteParams(sql, params), limit),
      new Promise<SqlResult>((_, reject) =>
        setTimeout(
          () => reject(new Error(`SQLite 查询超时（>${Math.round(effectiveTimeoutMs / 1000)}s）`)),
          effectiveTimeoutMs,
        ),
      ),
    ])
  }

  if (config.kind === 'mysql') {
    return withMysql(config, async (conn) => {
      await conn.query('SET SESSION TRANSACTION READ ONLY')
      const safeSql = applySafeSelectLimit(sql, limit)
      const [rows] = await Promise.race([
        conn.query(safeSql, params),
        new Promise<never>((_, reject) =>
          setTimeout(
            () => reject(new Error(`MySQL 查询超时（>${Math.round(effectiveTimeoutMs / 1000)}s）`)),
            effectiveTimeoutMs,
          ),
        ),
      ])
      const list = Array.isArray(rows) ? (rows as Array<Record<string, unknown>>) : []
      return {
        rows: list.slice(0, limit),
        rowCount: list.length,
        ms: Date.now() - started,
        sql,
      }
    })
  }

  return withPg(
    config,
    async (client) => {
      await client.query('BEGIN TRANSACTION READ ONLY')
      try {
        // 若用户输入 ? 占位符，兼容转换为 PostgreSQL $1/$2...（跳过字面量与注释）
        let pgSql = applySafeSelectLimit(sql, limit)
        if (params.length > 0 && !/\$\d+/.test(pgSql) && pgSql.includes('?')) {
          let idx = 0
          pgSql = replaceSqlPlaceholders(pgSql, () => `$${++idx}`)
        }
        const res = await client.query(pgSql, params)
        const list = res.rows as Array<Record<string, unknown>>
        await client.query('COMMIT')
        return {
          rows: list.slice(0, limit),
          rowCount: list.length,
          ms: Date.now() - started,
          sql,
        }
      } catch (err) {
        await client.query('ROLLBACK').catch(() => {
          /* 事务回滚失败时连接即将释放，可忽略 */
        })
        throw err
      }
    },
    effectiveTimeoutMs,
  )
}
