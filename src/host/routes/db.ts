/** Host 路由模块：db（声明式路由 + L3 生产库保护，P1-1） */

import {
  dbConnectionCreate,
  dbConnectionPatch,
  dbFieldMappingSchema,
  dbQueryRequest,
  sqlSnippetCreate,
  sqlSnippetPatch,
  type DbConnection,
  type SqlSnippet,
} from '../../shared/entities.js'
import { redactRowValues } from '../../shared/redact.js'
import {
  DEFAULT_PROJECT_ID,
  HttpError,
  assertHumanUiOrigin,
  assertVersionMatch,
  createdByOf,
  formatZodIssue,
  getGlobalSecurityLimits,
  getWorkspaceSecurityConfig,
  nextVersion,
  nowIso,
  optionalPaginateItems,
  readJson,
  send,
} from '../core/http.js'
import { createRouter, defineRoute } from '../core/router.js'
import type { RouteContext } from '../core/route-context.js'
import { collect, credentialRef, nextEntityId } from '../core/storage.js'
import { checkSqliteFile } from '../sqlite.js'
import {
  assertDbTargetAllowed,
  describeDbTable,
  listDbTables,
  runDbQuery,
  testDbConnection,
  type DbConnectConfig,
} from '../db.js'
import { describeHostError } from '../errors.js'

const dbCredentialName = (id: string): string => credentialRef('TESTPILOT_DATABASE', id, 'PASSWORD')

const normalizeConnectionView = (c: DbConnection) => ({
  ...c,
  kind: c.kind ?? 'sqlite',
  environmentId: c.environmentId ?? null,
  hasPassword: Boolean(c.passwordCredentialKey),
})

async function listDbConnections(rc: RouteContext): Promise<DbConnection[]> {
  const rows: DbConnection[] = []
  for await (const [, connection] of rc.tableOf<DbConnection>('dbconnections').entries()) rows.push(connection)
  return rows.sort((a, b) => {
    const byUpdatedAt = String(b.meta?.updatedAt ?? '').localeCompare(String(a.meta?.updatedAt ?? ''))
    return byUpdatedAt !== 0 ? byUpdatedAt : b.id.localeCompare(a.id)
  })
}

async function requireDbConnection(rc: RouteContext, id: string): Promise<DbConnection> {
  const connection = (await rc.tableOf<DbConnection>('dbconnections').get(id)) ?? null
  if (!connection) throw new HttpError(404, `数据库连接不存在：${id}`)
  return connection
}

async function assertDbConnectionExists(rc: RouteContext, connectionId: string | null | undefined): Promise<void> {
  if (!connectionId) return
  const connection = await rc.tableOf<DbConnection>('dbconnections').get(connectionId)
  if (!connection) throw new HttpError(404, `数据库连接不存在：${connectionId}`)
}

async function toConnectConfig(
  rc: RouteContext,
  connection: DbConnection,
  overridePassword?: string,
): Promise<DbConnectConfig> {
  const wsSec = await getWorkspaceSecurityConfig(rc.domain, rc.activeProjectId)
  let password = overridePassword ?? ''
  if (!overridePassword && connection.passwordCredentialKey) {
    if (!rc.ctx.credentials) throw new HttpError(503, '当前宿主未提供凭据服务，无法读取数据库密码')
    if (connection.passwordCredentialKey.startsWith('testpilot.db.')) {
      const legacy = await rc.ctx.credentials.resolve(connection.passwordCredentialKey).catch(() => null)
      if (legacy?.value) {
        const nextKey = dbCredentialName(connection.id)
        const migrated = await rc.ctx.credentials
          .set(nextKey, legacy.value)
          .then(() => true)
          .catch(() => false)
        if (migrated) {
          connection = { ...connection, passwordCredentialKey: nextKey }
          await rc
            .tableOf<DbConnection>('dbconnections')
            .put(connection.id, connection)
            .catch(() => {
              /* 下次仍可重试 */
            })
        } else {
          password = legacy.value
        }
      }
    }
    if (!password) {
      const resolved = await rc.ctx.credentials.resolve(connection.passwordCredentialKey)
      password = resolved?.value ?? ''
    }
  }
  return {
    kind: connection.kind ?? 'sqlite',
    path: connection.path,
    host: connection.host,
    port: connection.port,
    username: connection.username,
    password,
    database: connection.database,
    allowlist: wsSec.allowlist,
  }
}

const dbRouter = createRouter([
  /* ---------------- 数据库配置：PostgreSQL / MySQL / SQLite 只读 ---------------- */
  defineRoute({
    method: 'GET',
    pattern: '/tp/api/db/connections',
    guard: 'read',
    handler: async ({ rc }) => {
      const envId = (rc.url.searchParams.get('envId') ?? '').trim()
      const kind = (rc.url.searchParams.get('kind') ?? '').trim()
      const q = (rc.url.searchParams.get('q') ?? '').trim().toLowerCase()
      const items = (await listDbConnections(rc))
        .filter((item) => {
          if (envId && item.environmentId !== envId) return false
          if (kind && (item.kind ?? 'sqlite') !== kind) return false
          if (
            q &&
            !`${item.name} ${item.host ?? ''} ${item.database ?? ''} ${item.path ?? ''} ${item.note ?? ''}`
              .toLowerCase()
              .includes(q)
          ) {
            return false
          }
          return true
        })
        .map(normalizeConnectionView)
      send(rc.res, 200, { ok: true, items })
    },
  }),
  defineRoute({
    method: 'POST',
    pattern: '/tp/api/db/connections/test',
    guard: 'write',
    handler: async ({ rc }) => {
      const rawBody = (await readJson(rc.req)) as Record<string, unknown>
      const input = dbConnectionCreate.safeParse(rawBody)
      if (!input.success) throw new HttpError(422, formatZodIssue(input.error.issues))
      const kind = input.data.kind ?? 'sqlite'
      let password = input.data.password ?? ''
      const existingId = typeof rawBody.connectionId === 'string' ? rawBody.connectionId.trim() : ''
      if (!password && existingId) {
        const existingConn = await rc.tableOf<DbConnection>('dbconnections').get(existingId)
        if (existingConn?.passwordCredentialKey && rc.ctx.credentials) {
          const resolved = await rc.ctx.credentials.resolve(existingConn.passwordCredentialKey)
          password = resolved?.value ?? ''
        }
      }
      try {
        const wsSec = await getWorkspaceSecurityConfig(rc.domain, rc.activeProjectId)
        const result = await testDbConnection({
          kind,
          path: input.data.path,
          host: input.data.host,
          port: input.data.port,
          username: input.data.username,
          password,
          database: input.data.database,
          allowlist: wsSec.allowlist,
        })
        send(rc.res, 200, { ok: true, ...result })
      } catch (error) {
        if (error instanceof HttpError) throw error
        const described = describeHostError(error, { fallback: '数据库连接测试失败' })
        throw new HttpError(422, described.message, undefined, described.detail ?? undefined)
      }
    },
  }),
  defineRoute({
    method: 'POST',
    pattern: '/tp/api/db/connections',
    guard: 'human-ui',
    guardLevel: 'L3',
    guardLabel: '数据库连接新建与修改',
    schema: dbConnectionCreate,
    handler: async ({ rc, body }) => {
      const kind = body.kind ?? 'sqlite'
      let fullPath = ''
      if (kind === 'sqlite') {
        try {
          fullPath = checkSqliteFile(body.path ?? '')
        } catch (error) {
          throw new HttpError(422, error instanceof Error ? error.message : '数据库文件无效')
        }
        const duplicate = (await listDbConnections(rc)).find(
          (item) => (item.kind ?? 'sqlite') === 'sqlite' && item.path === fullPath,
        )
        if (duplicate) throw new HttpError(409, `该数据库已登记：${duplicate.id}`)
      } else {
        if (!body.host?.trim()) throw new HttpError(422, '请填写数据库主机地址')
        if (!body.database?.trim()) throw new HttpError(422, '请填写数据库名')
        if (!body.username?.trim()) throw new HttpError(422, '请填写数据库用户名')
        const wsSec = await getWorkspaceSecurityConfig(rc.domain, rc.activeProjectId)
        await assertDbTargetAllowed({
          kind,
          host: body.host.trim(),
          port: body.port,
          username: body.username.trim(),
          database: body.database.trim(),
          allowlist: wsSec.allowlist,
        })
      }
      const id = await nextEntityId(rc.store, DEFAULT_PROJECT_ID, 'db')
      const at = nowIso()
      let passwordCredentialKey = ''
      if (kind !== 'sqlite' && body.password) {
        if (!rc.ctx.credentials) throw new HttpError(503, '当前宿主未提供凭据服务，无法安全保存数据库密码')
        passwordCredentialKey = dbCredentialName(id)
        await rc.ctx.credentials.set(passwordCredentialKey, body.password)
      }
      const connection: DbConnection = {
        id,
        projectId: rc.activeProjectId,
        environmentId: body.environmentId ?? null,
        envTag: body.envTag ?? 'test',
        name: body.name,
        kind,
        path: fullPath,
        host: (body.host ?? '').trim(),
        port: kind === 'sqlite' ? null : (body.port ?? (kind === 'postgresql' ? 5432 : 3306)),
        username: (body.username ?? '').trim(),
        database: (body.database ?? '').trim(),
        passwordCredentialKey,
        note: body.note ?? '',
        fieldMappings: [],
        meta: { createdAt: at, updatedAt: at, createdBy: createdByOf(rc.req) },
      }
      await rc.tableOf<DbConnection>('dbconnections').put(id, connection)
      send(rc.res, 201, { ok: true, item: normalizeConnectionView(connection) })
    },
  }),
  defineRoute({
    method: 'PATCH',
    pattern: '/tp/api/db/connections/:id',
    guard: 'human-ui',
    guardLevel: 'L3',
    guardLabel: '数据库连接新建与修改',
    handler: async ({ rc, params }) => {
      const connection = await requireDbConnection(rc, params.id)
      try {
        const rawBody = (await readJson(rc.req)) as Record<string, unknown>
        if (
          typeof rawBody?.expectedUpdatedAt === 'string' &&
          rawBody.expectedUpdatedAt.trim().length > 0 &&
          rawBody.expectedUpdatedAt !== connection.meta.updatedAt
        ) {
          throw new HttpError(409, '该资产已被他处修改，请刷新后合并处理', 'VERSION_CONFLICT')
        }
        assertVersionMatch(
          { version: (connection.meta as { version?: number }).version ?? 1 },
          rawBody?.expectedVersion ?? rawBody?.version,
        )
        const input = dbConnectionPatch.safeParse(rawBody)
        if (!input.success) throw new HttpError(422, formatZodIssue(input.error.issues))
        const nextKind = input.data.kind ?? connection.kind ?? 'sqlite'
        let nextPath = connection.path
        if (nextKind === 'sqlite' && input.data.path !== undefined) nextPath = checkSqliteFile(input.data.path)
        let passwordCredentialKey = connection.passwordCredentialKey ?? ''
        if (nextKind !== 'sqlite' && input.data.password) {
          if (!rc.ctx.credentials) throw new HttpError(503, '当前宿主未提供凭据服务，无法安全更新数据库密码')
          passwordCredentialKey = dbCredentialName(connection.id)
          await rc.ctx.credentials.set(passwordCredentialKey, input.data.password)
        }
        if (nextKind !== 'sqlite') {
          const wsSec = await getWorkspaceSecurityConfig(rc.domain, rc.activeProjectId)
          await assertDbTargetAllowed({
            kind: nextKind,
            host: input.data.host !== undefined ? input.data.host.trim() : (connection.host ?? ''),
            port: input.data.port !== undefined ? input.data.port : (connection.port ?? undefined),
            username: input.data.username !== undefined ? input.data.username.trim() : (connection.username ?? ''),
            database: input.data.database !== undefined ? input.data.database.trim() : (connection.database ?? ''),
            allowlist: wsSec.allowlist,
          })
        }
        const updated: DbConnection = {
          ...connection,
          name: input.data.name ?? connection.name,
          kind: nextKind,
          environmentId:
            input.data.environmentId !== undefined ? input.data.environmentId : (connection.environmentId ?? null),
          envTag: input.data.envTag ?? connection.envTag ?? 'test',
          path: nextKind === 'sqlite' ? nextPath : '',
          host: input.data.host !== undefined ? input.data.host.trim() : (connection.host ?? ''),
          port:
            nextKind === 'sqlite'
              ? null
              : input.data.port !== undefined
                ? input.data.port
                : (connection.port ?? (nextKind === 'postgresql' ? 5432 : 3306)),
          username: input.data.username !== undefined ? input.data.username.trim() : (connection.username ?? ''),
          database: input.data.database !== undefined ? input.data.database.trim() : (connection.database ?? ''),
          passwordCredentialKey,
          note: input.data.note !== undefined ? input.data.note : connection.note,
          fieldMappings:
            input.data.fieldMappings !== undefined ? input.data.fieldMappings : (connection.fieldMappings ?? []),
          meta: {
            ...connection.meta,
            updatedAt: nowIso(),
            version: nextVersion({ version: (connection.meta as { version?: number }).version ?? 1 }),
          } as DbConnection['meta'],
        }
        await rc.tableOf<DbConnection>('dbconnections').put(connection.id, updated)
        send(rc.res, 200, { ok: true, item: normalizeConnectionView(updated) })
      } catch (error) {
        if (error instanceof HttpError) throw error
        const described = describeHostError(error, { fallback: '数据库读取失败' })
        throw new HttpError(422, described.message, undefined, described.detail ?? undefined)
      }
    },
  }),
  defineRoute({
    method: 'DELETE',
    pattern: '/tp/api/db/connections/:id',
    guard: 'human-ui',
    guardLevel: 'L3',
    guardLabel: '数据库连接删除',
    handler: async ({ rc, params }) => {
      const connection = await requireDbConnection(rc, params.id)
      if (connection.passwordCredentialKey) {
        await rc.ctx.credentials?.unset(connection.passwordCredentialKey).catch(() => {
          /* 关联凭据可能未写入 */
        })
      }
      await rc.tableOf<DbConnection>('dbconnections').delete?.(connection.id)
      send(rc.res, 200, { ok: true })
    },
  }),
  defineRoute({
    method: 'POST',
    pattern: '/tp/api/db/connections/:id/field-mappings/draft',
    guard: 'write',
    handler: async ({ rc, params }) => {
      const connection = await requireDbConnection(rc, params.id)
      if (connection.envTag === 'prod') {
        throw new HttpError(403, '生产标签数据库连接受 L3 保护，禁止 AI 写入字段映射草稿')
      }
      const raw = (await readJson(rc.req)) as { mappings?: unknown }
      const listInput = Array.isArray(raw?.mappings) ? raw.mappings : Array.isArray(raw) ? raw : null
      if (!listInput || listInput.length === 0) {
        throw new HttpError(422, '请提供至少一条字段映射草稿（mappings 数组）')
      }
      const parsedDrafts: DbConnection['fieldMappings'] = []
      for (const entry of listInput.slice(0, 200)) {
        const p = dbFieldMappingSchema.safeParse(entry)
        if (!p.success) throw new HttpError(422, formatZodIssue(p.error.issues, '字段映射草稿格式不合法'))
        parsedDrafts.push({ ...p.data, status: 'draft', createdBy: 'ai', updatedAt: nowIso() })
      }
      const byKey = new Map((connection.fieldMappings ?? []).map((m) => [`${m.table}.${m.column}`, m]))
      let added = 0
      let updatedDrafts = 0
      let skippedConfirmed = 0
      for (const draft of parsedDrafts) {
        const key = `${draft.table}.${draft.column}`
        const cur = byKey.get(key)
        if (cur && cur.status !== 'draft' && cur.createdBy !== 'ai') {
          skippedConfirmed += 1
          continue
        }
        if (cur) updatedDrafts += 1
        else added += 1
        byKey.set(key, draft)
      }
      const updated: DbConnection = {
        ...connection,
        fieldMappings: Array.from(byKey.values()).slice(0, 500),
        meta: {
          ...connection.meta,
          updatedAt: nowIso(),
          version: nextVersion({ version: (connection.meta as { version?: number }).version ?? 1 }),
        } as DbConnection['meta'],
      }
      await rc.tableOf<DbConnection>('dbconnections').put(connection.id, updated)
      await rc.services.writeAudit(
        'db.field_mappings.draft',
        connection.id,
        `added=${added} updated=${updatedDrafts} skippedConfirmed=${skippedConfirmed}`,
      )
      send(rc.res, 200, { ok: true, added, updatedDrafts, skippedConfirmed, item: normalizeConnectionView(updated) })
    },
  }),
  defineRoute({
    method: 'GET',
    pattern: '/tp/api/db/connections/:id/tables',
    guard: 'read',
    handler: async ({ rc, params }) => {
      const connection = await requireDbConnection(rc, params.id)
      if ((connection.envTag ?? 'test') === 'prod') {
        assertHumanUiOrigin(rc.req, '生产标签数据库连接读取')
      }
      try {
        const cfg = await toConnectConfig(rc, connection)
        send(rc.res, 200, { ok: true, ...(await listDbTables(cfg)) })
      } catch (error) {
        if (error instanceof HttpError) throw error
        const described = describeHostError(error, { fallback: '数据库读取失败' })
        throw new HttpError(422, described.message, undefined, described.detail ?? undefined)
      }
    },
  }),
  defineRoute({
    method: 'GET',
    pattern: '/tp/api/db/connections/:id/tables/:table',
    guard: 'read',
    handler: async ({ rc, params }) => {
      const connection = await requireDbConnection(rc, params.id)
      if ((connection.envTag ?? 'test') === 'prod') {
        assertHumanUiOrigin(rc.req, '生产标签数据库连接读取')
      }
      try {
        const cfg = await toConnectConfig(rc, connection)
        const filterColumn = rc.url.searchParams.get('filterColumn') ?? undefined
        const filterValue = rc.url.searchParams.get('filterValue') ?? undefined
        const page = Number(rc.url.searchParams.get('page') ?? '1') || 1
        const pageSize = Number(rc.url.searchParams.get('pageSize') ?? '20') || 20
        const detail = await describeDbTable(cfg, params.table, { filterColumn, filterValue, page, pageSize })
        const wsSec = await getWorkspaceSecurityConfig(rc.domain, rc.activeProjectId)
        const sensitiveCols = (connection.fieldMappings ?? []).filter((m) => m.sensitive).map((m) => m.column)
        send(rc.res, 200, {
          ok: true,
          ...detail,
          rows: redactRowValues(detail.rows, wsSec.customRedactRules, sensitiveCols),
        })
      } catch (error) {
        if (error instanceof HttpError) throw error
        const described = describeHostError(error, { fallback: '数据库读取失败' })
        throw new HttpError(422, described.message, undefined, described.detail ?? undefined)
      }
    },
  }),
  defineRoute({
    method: 'POST',
    pattern: '/tp/api/db/query',
    guard: 'write',
    schema: dbQueryRequest,
    handler: async ({ rc, body }) => {
      const connection = await requireDbConnection(rc, body.connectionId)
      if ((connection.envTag ?? 'test') === 'prod') {
        assertHumanUiOrigin(rc.req, '生产标签数据库连接读取')
      }
      const [limits, wsSec] = await Promise.all([
        getGlobalSecurityLimits(rc.domain),
        getWorkspaceSecurityConfig(rc.domain, rc.activeProjectId),
      ])
      const effectiveLimit = Math.min(body.limit ?? limits.dbMaxRows, limits.dbMaxRows)
      try {
        const cfg = await toConnectConfig(rc, connection)
        const result = await runDbQuery(cfg, body.sql, {
          params: body.params,
          limit: effectiveLimit,
          maxRows: limits.dbMaxRows,
          timeoutMs: limits.dbTimeoutSec * 1000,
          domain: rc.domain,
        })
        const sensitiveCols = (connection.fieldMappings ?? []).filter((m) => m.sensitive).map((m) => m.column)
        send(rc.res, 200, {
          ok: true,
          ...result,
          rows: redactRowValues(result.rows, wsSec.customRedactRules, sensitiveCols),
        })
      } catch (error) {
        if (error instanceof HttpError) throw error
        const described = describeHostError(error, { fallback: 'SQL 执行失败' })
        throw new HttpError(422, described.message, undefined, described.detail ?? undefined)
      }
    },
  }),

  /* ---------------- 数据库测试：公共 SQL 模板（v1.12） ---------------- */
  defineRoute({
    method: 'GET',
    pattern: '/tp/api/sqlsnippets',
    guard: 'read',
    handler: async ({ rc }) => {
      const keyword = (rc.url.searchParams.get('q') ?? '').trim().toLowerCase()
      const connectionId = (rc.url.searchParams.get('connectionId') ?? '').trim()
      const all = await collect(rc.tableOf<SqlSnippet>('sqlsnippets'))
      const items = all
        .filter(
          (item) =>
            (!connectionId || item.connectionId === connectionId) &&
            (!keyword || `${item.id} ${item.name} ${item.description} ${item.sql}`.toLowerCase().includes(keyword)),
        )
        .sort((a, b) => b.meta.updatedAt.localeCompare(a.meta.updatedAt))
      send(rc.res, 200, {
        ok: true,
        ...optionalPaginateItems(items, rc.url.searchParams),
        counts: {
          total: all.length,
          withConnection: all.filter((item) => item.connectionId !== null).length,
          withParams: all.filter((item) => /\{\{\s*[A-Za-z_][A-Za-z0-9_]{0,40}\s*\}\}/.test(item.sql)).length,
        },
      })
    },
  }),
  defineRoute({
    method: 'POST',
    pattern: '/tp/api/sqlsnippets',
    guard: 'write',
    schema: sqlSnippetCreate,
    handler: async ({ rc, body }) => {
      await assertDbConnectionExists(rc, body.connectionId ?? null)
      const at = nowIso()
      const id = await nextEntityId(rc.store, DEFAULT_PROJECT_ID, 'sql')
      const snippet: SqlSnippet = {
        id,
        projectId: rc.activeProjectId,
        name: body.name,
        description: body.description ?? '',
        connectionId: body.connectionId ?? null,
        sql: body.sql,
        meta: { createdAt: at, updatedAt: at, createdBy: createdByOf(rc.req) },
      }
      await rc.tableOf<SqlSnippet>('sqlsnippets').put(id, snippet)
      send(rc.res, 201, { ok: true, item: snippet })
    },
  }),
  defineRoute({
    method: 'GET',
    pattern: '/tp/api/sqlsnippets/:id',
    guard: 'read',
    handler: async ({ rc, params }) => {
      const existing = (await rc.tableOf<SqlSnippet>('sqlsnippets').get(params.id)) ?? null
      if (!existing) throw new HttpError(404, `公共 SQL 不存在：${params.id}`)
      send(rc.res, 200, { ok: true, item: existing })
    },
  }),
  defineRoute({
    method: 'PATCH',
    pattern: '/tp/api/sqlsnippets/:id',
    guard: 'write',
    handler: async ({ rc, params }) => {
      const sqlSnippets = rc.tableOf<SqlSnippet>('sqlsnippets')
      const existing = (await sqlSnippets.get(params.id)) ?? null
      if (!existing) throw new HttpError(404, `公共 SQL 不存在：${params.id}`)
      const rawBody = (await readJson(rc.req)) as Record<string, unknown>
      if (
        typeof rawBody?.expectedUpdatedAt === 'string' &&
        rawBody.expectedUpdatedAt.trim().length > 0 &&
        rawBody.expectedUpdatedAt !== existing.meta.updatedAt
      ) {
        throw new HttpError(409, '该资产已被他处修改，请刷新后合并处理', 'VERSION_CONFLICT')
      }
      assertVersionMatch(
        { version: (existing.meta as { version?: number }).version ?? 1 },
        rawBody?.expectedVersion ?? rawBody?.version,
      )
      const input = sqlSnippetPatch.safeParse(rawBody)
      if (!input.success) throw new HttpError(422, formatZodIssue(input.error.issues))
      if (input.data.connectionId !== undefined) await assertDbConnectionExists(rc, input.data.connectionId)
      const updated: SqlSnippet = {
        ...existing,
        ...(input.data.name !== undefined ? { name: input.data.name } : {}),
        ...(input.data.description !== undefined ? { description: input.data.description } : {}),
        ...(input.data.connectionId !== undefined ? { connectionId: input.data.connectionId } : {}),
        ...(input.data.sql !== undefined ? { sql: input.data.sql } : {}),
        meta: {
          ...existing.meta,
          updatedAt: nowIso(),
          version: nextVersion({ version: (existing.meta as { version?: number }).version ?? 1 }),
        } as SqlSnippet['meta'],
      }
      await sqlSnippets.put(params.id, updated)
      send(rc.res, 200, { ok: true, item: updated })
    },
  }),
  defineRoute({
    method: 'DELETE',
    pattern: '/tp/api/sqlsnippets/:id',
    guard: 'human-ui',
    guardLevel: 'L2',
    guardLabel: '删除公共 SQL 模板',
    handler: async ({ rc, params }) => {
      const sqlSnippets = rc.tableOf<SqlSnippet>('sqlsnippets')
      const existing = (await sqlSnippets.get(params.id)) ?? null
      if (!existing) throw new HttpError(404, `公共 SQL 不存在：${params.id}`)
      await sqlSnippets.delete?.(params.id)
      send(rc.res, 200, { ok: true })
    },
  }),
])

export async function handleDbRoutes(rc: RouteContext): Promise<boolean> {
  return dbRouter(rc)
}
