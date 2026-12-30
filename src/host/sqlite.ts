/**
 * 数据库配置模块（SQLite 引擎适配）：本机 SQLite 只读访问。
 *
 * 通过系统 `sqlite3` CLI 的 `-readonly` 模式执行查询，不引入原生模块；
 * MySQL 与 PostgreSQL 只读查询由 src/host/db.ts 统一承接。
 */
import { execFile } from 'node:child_process'
import { existsSync, openSync, readSync, closeSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { isAbsolute, resolve } from 'node:path'
import { promisify } from 'node:util'
import { describeHostError } from './errors.js'

const execFileAsync = promisify(execFile)

/** 允许用环境变量覆盖 sqlite3 路径（默认取 PATH 里的 sqlite3）。 */
const SQLITE_BIN = process.env.TESTPILOT_SQLITE3?.trim() || 'sqlite3'

export const MAX_QUERY_ROWS = 200
const MAX_OUTPUT_BYTES = 8_000_000
const QUERY_TIMEOUT_MS = 10_000

/** 展开 `~`，相对路径按当前工作目录解析。 */
export function expandPath(raw: string): string {
  const trimmed = raw.trim()
  if (trimmed === '~') return homedir()
  if (trimmed.startsWith('~/')) return `${homedir()}/${trimmed.slice(2)}`
  return isAbsolute(trimmed) ? trimmed : resolve(trimmed)
}

/** 校验数据库文件存在且确实是 SQLite（读取文件头 16 字节）。 */
export function checkSqliteFile(rawPath: string): string {
  const full = expandPath(rawPath)
  if (!existsSync(full)) throw new Error(`数据库文件不存在：${full}`)
  const stat = statSync(full)
  if (!stat.isFile()) throw new Error(`路径不是文件：${full}`)
  if (stat.size < 100) throw new Error(`文件太小，不是有效的 SQLite 数据库：${full}`)
  const buffer = Buffer.alloc(16)
  const fd = openSync(full, 'r')
  try {
    readSync(fd, buffer, 0, 16, 0)
  } finally {
    closeSync(fd)
  }
  if (buffer.toString('utf8') !== 'SQLite format 3\u0000') {
    throw new Error(`文件不是 SQLite 数据库（文件头不匹配）：${full}`)
  }
  return full
}

export interface SqlResult {
  rows: Array<Record<string, unknown>>
  rowCount: number
  ms: number
  sql: string
}

/** 去掉 SQL 语句开头的空白与注释，用于识别语句类型。 */
function stripLeadingSqlComments(sql: string): string {
  let text = sql
  for (;;) {
    const before = text
    text = text.replace(/^\s+/, '')
    if (text.startsWith('--')) {
      const index = text.indexOf('\n')
      text = index === -1 ? '' : text.slice(index + 1)
      continue
    }
    if (text.startsWith('/*')) {
      const index = text.indexOf('*/')
      text = index === -1 ? '' : text.slice(index + 2)
      continue
    }
    if (text === before) break
  }
  return text
}

type SqliteExplainKind = 'query-plan' | 'bytecode' | null

/**
 * sqlite3 CLI 对 EXPLAIN 语句有独立的表格输出（不受 -json 影响）：
 * 这里识别 EXPLAIN，并改走文本解析，避免被误判为「返回内容无法解析为 JSON 行」。
 */
function detectSqliteExplainKind(sql: string): SqliteExplainKind {
  const head = stripLeadingSqlComments(sql)
  if (!/^explain\b/i.test(head)) return null
  return /^explain\s+query\s+plan\b/i.test(head) ? 'query-plan' : 'bytecode'
}

/** 解析 EXPLAIN 的字节码表格：按分隔行的列宽切分，保留 addr/opcode/p1…/comment 列。 */
function parseExplainBytecode(text: string): Array<Record<string, unknown>> {
  const lines = text.replace(/\r/g, '').split('\n')
  const header = lines[0] ?? ''
  const divider = lines[1] ?? ''
  if (!header.trim() || !divider.includes('-')) {
    return lines.filter((line) => line.trim().length > 0).map((line) => ({ detail: line.trimEnd() }))
  }
  const spans: Array<{ start: number; end: number; name: string }> = []
  const matcher = /-+/g
  let match: RegExpExecArray | null
  while ((match = matcher.exec(divider)) !== null) {
    const start = match.index
    const end = start + match[0].length
    spans.push({ start, end, name: header.slice(start, end).trim() })
  }
  if (spans.length === 0) {
    return lines.filter((line) => line.trim().length > 0).map((line) => ({ detail: line.trimEnd() }))
  }
  const lastEnd = spans[spans.length - 1]!.end
  return lines
    .slice(2)
    .filter((line) => line.trim().length > 0)
    .map((line) => {
      const padded = line.padEnd(lastEnd, ' ')
      const row: Record<string, unknown> = {}
      spans.forEach((span, index) => {
        const key = span.name || `column${index + 1}`
        const value = padded.slice(span.start, span.end).trim()
        row[key] = value.length > 0 ? value : null
      })
      return row
    })
}

/** 解析 EXPLAIN QUERY PLAN 的树形文本：每行计划存入 detail 列，保留缩进层级。 */
function parseExplainQueryPlan(text: string): Array<Record<string, unknown>> {
  return text
    .replace(/\r/g, '')
    .split('\n')
    .map((line) => line.replace(/\s+$/, ''))
    .filter((line) => line.trim().length > 0 && line.trim() !== 'QUERY PLAN')
    .map((line) => ({ detail: line.trimEnd() }))
}

/** 执行只读查询；-readonly 由 sqlite3 CLI 强制，写操作会被拒绝。 */
export async function runSqlite(filePath: string, sql: string, limit = 100): Promise<SqlResult> {
  const started = Date.now()
  const explainKind = detectSqliteExplainKind(sql)
  const cliArgs = explainKind ? ['-readonly', filePath, sql] : ['-readonly', '-json', filePath, sql]
  let stdout: string
  try {
    const result = await execFileAsync(SQLITE_BIN, cliArgs, {
      timeout: QUERY_TIMEOUT_MS,
      maxBuffer: MAX_OUTPUT_BYTES,
    })
    stdout = result.stdout
  } catch (error) {
    const err = error as { killed?: boolean; stderr?: string; message?: string; code?: string | number }
    if (err.code === 'ENOENT')
      throw new Error('未找到 sqlite3 命令：请确认本机已安装 SQLite CLI（macOS 自带）', { cause: error })
    if (err.killed) throw new Error(`查询超时（${QUERY_TIMEOUT_MS}ms）`, { cause: error })
    const message = String(err.stderr ?? '').trim() || String(err.message ?? '')
    const described = describeHostError(message.replace(/^Error:\s*/i, ''), {
      fallback: 'SQL 执行失败，请检查语句与数据库状态',
    })
    const wrapped = new Error(described.message) as Error & { detail?: string }
    if (described.detail) wrapped.detail = described.detail
    throw wrapped
  }
  const text = stdout.trim()
  let rows: Array<Record<string, unknown>> = []
  if (text.length > 0) {
    if (explainKind === 'query-plan') {
      rows = parseExplainQueryPlan(text)
    } else if (explainKind === 'bytecode') {
      rows = parseExplainBytecode(text)
    } else {
      try {
        const parsed = JSON.parse(text) as unknown
        rows = Array.isArray(parsed) ? (parsed as Array<Record<string, unknown>>) : []
      } catch {
        throw new Error('SQL 返回内容无法解析为 JSON 行')
      }
    }
  }
  return { rows: rows.slice(0, limit), rowCount: rows.length, ms: Date.now() - started, sql }
}

const TABLE_NAME_QUERY =
  "SELECT name, type FROM sqlite_master WHERE type IN ('table','view') AND name NOT LIKE 'sqlite_%' ORDER BY type, name"

export async function listSqliteTables(filePath: string): Promise<{ tables: Array<{ name: string; type: string }> }> {
  const result = await runSqlite(filePath, TABLE_NAME_QUERY, MAX_QUERY_ROWS)
  const tables = result.rows
    .map((row) => ({ name: String(row.name ?? ''), type: String(row.type ?? 'table') }))
    .filter((row) => row.name.length > 0)
  if (tables.length === 0) throw new Error('数据库中没有任何表')
  return { tables }
}

const READONLY_PREFIX = /^(select|with|explain|pragma)\b/i

/** 只读 SQL 守卫：只允许查询类语句、单条语句。 */
export function assertReadOnlySql(sql: string): void {
  const stripped = sql
    .replace(/^\s*(--[^\n]*\n\s*)+/, '')
    .replace(/^\s*\/\*[\s\S]*?\*\/\s*/, '')
    .trim()
  if (!READONLY_PREFIX.test(stripped)) {
    throw new Error('只允许只读查询（SELECT / WITH / EXPLAIN / PRAGMA）')
  }
  const semicolons = (stripped.match(/;/g) ?? []).length
  if (semicolons > 1 || (semicolons === 1 && !/;\s*$/.test(stripped))) {
    throw new Error('只支持单条 SQL 语句')
  }
}
