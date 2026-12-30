/** 节点流只读数据库断言执行器。 */

import type { DbConnection, SqlSnippet } from '../../shared/entities.js'
import { runDbQuery } from '../db.js'
import { substituteVars } from '../http-util.js'
import type { DbAssertOutcome, DbAssertRequest } from '../scenario.js'
import { createScopedDomain, type CredentialFacility, type Domain } from '../core/storage.js'

export function createDbAssertRunnerFactory(deps: {
  getDomain: () => Domain | null
  credentials?: CredentialFacility
}): (workspaceId: string) => (req: DbAssertRequest) => Promise<DbAssertOutcome> {
  return (workspaceId: string) =>
    async (req: DbAssertRequest): Promise<DbAssertOutcome> => {
      const domain = deps.getDomain()
      if (!domain) throw new Error('测试资产存储尚未就绪')
      const scoped = createScopedDomain(domain, workspaceId)
      const conn = (await scoped.table<DbConnection>('dbconnections').get(req.dbConnectionId)) ?? null
      if (!conn) throw new Error(`只读数据库连接不存在：${req.dbConnectionId}`)
      let rawSql = (req.inlineSql ?? '').trim()
      if (req.sqlSnippetId) {
        const snippet = (await scoped.table<SqlSnippet>('sqlsnippets').get(req.sqlSnippetId)) ?? null
        if (!snippet) throw new Error(`公共 SQL 模板不存在：${req.sqlSnippetId}`)
        rawSql = snippet.sql
      }
      if (!rawSql) throw new Error('只读数据库断言缺少 SQL 语句或模板')
      const sql = substituteVars(rawSql, req.variables)
      const password =
        conn.passwordCredentialKey && deps.credentials
          ? ((await deps.credentials.resolve(conn.passwordCredentialKey).catch(() => undefined))?.value ?? '')
          : ''
      const result = await runDbQuery(
        {
          kind: conn.kind,
          host: conn.host,
          port: conn.port,
          database: conn.database,
          username: conn.username,
          password,
          path: conn.path,
        },
        sql,
        { domain },
      )
      const rowCount = result.rows.length
      const ok = req.expectedRowCount !== undefined ? rowCount === req.expectedRowCount : rowCount > 0
      const message =
        req.expectedRowCount !== undefined
          ? ok
            ? `DB 断言通过：返回 ${rowCount} 行（预期 ${req.expectedRowCount} 行）`
            : `DB 断言失败：返回 ${rowCount} 行，预期 ${req.expectedRowCount} 行`
          : ok
            ? `DB 断言通过：返回 ${rowCount} 行（> 0）`
            : `DB 断言失败：返回 0 行（预期至少 1 行）`
      return { ok, rowCount, ms: result.ms, message }
    }
}
