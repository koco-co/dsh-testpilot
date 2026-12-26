/** Host 路由模块：db */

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
import {
  DEFAULT_PROJECT_ID,
  HttpError,
  assertHumanUiOrigin,
  assertVersionMatch,
  createdByOf,
  getGlobalSecurityLimits,
  getWorkspaceSecurityConfig,
  isAiOrCliRequest,
  nextVersion,
  nowIso,
  optionalPaginateItems,
  readJson,
  send,
} from "../core/http.js"
import { redactRowValues } from '../../shared/redact.js'
import { collect, credentialRef, nextEntityId } from "../core/storage.js"
import type { RouteContext } from "../core/route-context.js"
import { checkSqliteFile } from "../sqlite.js"
import { assertDbTargetAllowed, describeDbTable, listDbTables, runDbQuery, testDbConnection, type DbConnectConfig } from "../db.js"
import { describeHostError } from "../errors.js"

export async function handleDbRoutes(rc: RouteContext): Promise<boolean> {
  const { req, res, url, path, method, activeProjectId, store, ctx, tableOf } = rc

  /* ---------------- 数据库测试（v1.4）：本机 SQLite 只读 ---------------- */

  const dbConnections = async (): Promise<DbConnection[]> => {
    const rows: DbConnection[] = []
    for await (const [, connection] of tableOf<DbConnection>('dbconnections').entries()) rows.push(connection)
    // 最近更新的连接优先：列表排序与全站一致，也让 SQL 工作台默认选中最近使用的连接。
    return rows.sort((a, b) => {
      const byUpdatedAt = String(b.meta?.updatedAt ?? '').localeCompare(String(a.meta?.updatedAt ?? ''))
      return byUpdatedAt !== 0 ? byUpdatedAt : b.id.localeCompare(a.id)
    })
  }
  const requireDbConnection = async (id: string): Promise<DbConnection> => {
    const connection = (await tableOf<DbConnection>('dbconnections').get(id)) ?? null
    if (!connection) throw new HttpError(404, `数据库连接不存在：${id}`)
    return connection
  }

    const dbCredentialName = (id: string): string => credentialRef('TESTPILOT_DATABASE', id, 'PASSWORD')
    const toConnectConfig = async (connection: DbConnection, overridePassword?: string): Promise<DbConnectConfig> => {
      const wsSec = await getWorkspaceSecurityConfig(rc.domain, activeProjectId)
      let password = overridePassword ?? ''
      if (!overridePassword && connection.passwordCredentialKey) {
        if (!ctx.credentials) throw new HttpError(503, '当前宿主未提供凭据服务，无法读取数据库密码')
        // 旧版本把凭据名写成 testpilot.db.<id>.password，不符合 DSH 凭据 ref 规范；
        // 读取时顺手迁移到合法 ref，避免宿主下次启动因非法 ref 直接失败。
        if (connection.passwordCredentialKey.startsWith('testpilot.db.')) {
          const legacy = await ctx.credentials.resolve(connection.passwordCredentialKey).catch(() => null)
          if (legacy?.value) {
            const nextKey = dbCredentialName(connection.id)
            const migrated = await ctx.credentials.set(nextKey, legacy.value).then(() => true).catch(() => false)
            if (migrated) {
              connection = { ...connection, passwordCredentialKey: nextKey }
              await tableOf<DbConnection>('dbconnections').put(connection.id, connection).catch(() => { /* 凭据已迁移，连接记录回写失败下次仍可重试 */ })
            } else {
              password = legacy.value
            }
          }
        }
        if (!password) {
          const resolved = await ctx.credentials.resolve(connection.passwordCredentialKey)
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

    const normalizeConnectionView = (c: DbConnection) => ({
      ...c,
      kind: c.kind ?? 'sqlite',
      environmentId: c.environmentId ?? null,
      hasPassword: Boolean(c.passwordCredentialKey),
    })

    if (method === 'GET' && path === '/tp/api/db/connections') {
      const envId = (url.searchParams.get('envId') ?? '').trim()
      const kind = (url.searchParams.get('kind') ?? '').trim()
      const q = (url.searchParams.get('q') ?? '').trim().toLowerCase()
      const items = (await dbConnections())
        .filter((item) => {
          if (envId && item.environmentId !== envId) return false
          if (kind && (item.kind ?? 'sqlite') !== kind) return false
          if (q && !`${item.name} ${item.host ?? ''} ${item.database ?? ''} ${item.path ?? ''} ${item.note ?? ''}`.toLowerCase().includes(q)) {
            return false
          }
          return true
        })
        .map(normalizeConnectionView)
      send(res, 200, { ok: true, items })
      return true
    }

    // 保存前的连通性检查：不写入存储域；支持 SQLite / MySQL / PostgreSQL。
    if (method === 'POST' && path === '/tp/api/db/connections/test') {
      const rawBody = (await readJson(req)) as Record<string, unknown>
      const input = dbConnectionCreate.safeParse(rawBody)
      if (!input.success) throw new HttpError(422, input.error.issues[0]?.message ?? '参数不合法')
      const kind = input.data.kind ?? 'sqlite'
      let password = input.data.password ?? ''
      const existingId = typeof rawBody.connectionId === 'string' ? rawBody.connectionId.trim() : ''
      if (!password && existingId) {
        const existingConn = await tableOf<DbConnection>('dbconnections').get(existingId)
        if (existingConn?.passwordCredentialKey && ctx.credentials) {
          const resolved = await ctx.credentials.resolve(existingConn.passwordCredentialKey)
          password = resolved?.value ?? ''
        }
      }
      try {
        const wsSec = await getWorkspaceSecurityConfig(rc.domain, activeProjectId)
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
        send(res, 200, { ok: true, ...result })
      } catch (error) {
        if (error instanceof HttpError) throw error
        const described = describeHostError(error, { fallback: '数据库连接测试失败' })
        throw new HttpError(422, described.message, undefined, described.detail ?? undefined)
      }
      return true
    }

    if (method === 'POST' && path === '/tp/api/db/connections') {
      assertHumanUiOrigin(req, '数据库连接新建与修改')
      const input = dbConnectionCreate.safeParse(await readJson(req))
      if (!input.success) throw new HttpError(422, input.error.issues[0]?.message ?? '参数不合法')
      const kind = input.data.kind ?? 'sqlite'
      let fullPath = ''
      if (kind === 'sqlite') {
        try {
          fullPath = checkSqliteFile(input.data.path ?? '')
        } catch (error) {
          throw new HttpError(422, error instanceof Error ? error.message : '数据库文件无效')
        }
        const existing = await dbConnections()
        const duplicate = existing.find((item) => (item.kind ?? 'sqlite') === 'sqlite' && item.path === fullPath)
        if (duplicate) throw new HttpError(409, `该数据库已登记：${duplicate.id}`)
      } else {
        if (!input.data.host?.trim()) throw new HttpError(422, '请填写数据库主机地址')
        if (!input.data.database?.trim()) throw new HttpError(422, '请填写数据库名')
        if (!input.data.username?.trim()) throw new HttpError(422, '请填写数据库用户名')
        const wsSec = await getWorkspaceSecurityConfig(rc.domain, activeProjectId)
        await assertDbTargetAllowed({
          kind,
          host: input.data.host.trim(),
          port: input.data.port,
          username: input.data.username.trim(),
          database: input.data.database.trim(),
          allowlist: wsSec.allowlist,
        })
      }
      const id = await nextEntityId(store, DEFAULT_PROJECT_ID, 'db')
      const at = nowIso()
      let passwordCredentialKey = ''
      if (kind !== 'sqlite' && input.data.password) {
        if (!ctx.credentials) throw new HttpError(503, '当前宿主未提供凭据服务，无法安全保存数据库密码')
        passwordCredentialKey = dbCredentialName(id)
        await ctx.credentials.set(passwordCredentialKey, input.data.password)
      }
      const connection: DbConnection = {
        id,
        projectId: activeProjectId,
        environmentId: input.data.environmentId ?? null,
        envTag: input.data.envTag ?? 'test',
        name: input.data.name,
        kind,
        path: fullPath,
        host: (input.data.host ?? '').trim(),
        port: kind === 'sqlite' ? null : (input.data.port ?? (kind === 'postgresql' ? 5432 : 3306)),
        username: (input.data.username ?? '').trim(),
        database: (input.data.database ?? '').trim(),
        passwordCredentialKey,
        note: input.data.note ?? '',
        fieldMappings: [],
        meta: { createdAt: at, updatedAt: at, createdBy: createdByOf(req) },
      }
      await tableOf<DbConnection>('dbconnections').put(id, connection)
      send(res, 201, { ok: true, item: normalizeConnectionView(connection) })
      return true
    }

    const dbMatch = /^\/tp\/api\/db\/connections\/([^/]+)(?:\/(.*))?$/.exec(path)
    if (dbMatch) {
      const connection = await requireDbConnection(decodeURIComponent(dbMatch[1]))
      const segments = dbMatch[2] ? dbMatch[2].split('/').map((part) => decodeURIComponent(part)) : []
      try {
        if (method === 'PATCH' && segments.length === 0) {
          assertHumanUiOrigin(req, '数据库连接新建与修改')
          const rawBody = (await readJson(req)) as Record<string, unknown>
          if (typeof rawBody?.expectedUpdatedAt === 'string' && rawBody.expectedUpdatedAt.trim().length > 0 && rawBody.expectedUpdatedAt !== connection.meta.updatedAt) {
            throw new HttpError(409, '该资产已被他处修改，请刷新后合并处理', 'VERSION_CONFLICT')
          }
          assertVersionMatch({ version: (connection.meta as { version?: number }).version ?? 1 }, rawBody?.expectedVersion ?? rawBody?.version)
          const input = dbConnectionPatch.safeParse(rawBody)
          if (!input.success) throw new HttpError(422, input.error.issues[0]?.message ?? '参数不合法')
          const nextKind = input.data.kind ?? connection.kind ?? 'sqlite'
          let nextPath = connection.path
          if (nextKind === 'sqlite' && input.data.path !== undefined) {
            nextPath = checkSqliteFile(input.data.path)
          }
          let passwordCredentialKey = connection.passwordCredentialKey ?? ''
          if (nextKind !== 'sqlite' && input.data.password) {
            if (!ctx.credentials) throw new HttpError(503, '当前宿主未提供凭据服务，无法安全更新数据库密码')
            passwordCredentialKey = dbCredentialName(connection.id)
            await ctx.credentials.set(passwordCredentialKey, input.data.password)
          }
          if (nextKind !== 'sqlite') {
            const wsSec = await getWorkspaceSecurityConfig(rc.domain, activeProjectId)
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
            environmentId: input.data.environmentId !== undefined ? input.data.environmentId : (connection.environmentId ?? null),
            envTag: input.data.envTag ?? connection.envTag ?? 'test',
            path: nextKind === 'sqlite' ? nextPath : '',
            host: input.data.host !== undefined ? input.data.host.trim() : (connection.host ?? ''),
            port: nextKind === 'sqlite' ? null : (input.data.port !== undefined ? input.data.port : (connection.port ?? (nextKind === 'postgresql' ? 5432 : 3306))),
            username: input.data.username !== undefined ? input.data.username.trim() : (connection.username ?? ''),
            database: input.data.database !== undefined ? input.data.database.trim() : (connection.database ?? ''),
            passwordCredentialKey,
            note: input.data.note !== undefined ? input.data.note : connection.note,
            fieldMappings: input.data.fieldMappings !== undefined ? input.data.fieldMappings : (connection.fieldMappings ?? []),
            meta: { ...connection.meta, updatedAt: nowIso(), version: nextVersion({ version: (connection.meta as { version?: number }).version ?? 1 }) } as DbConnection['meta'],
          }
          await tableOf<DbConnection>('dbconnections').put(connection.id, updated)
          send(res, 200, { ok: true, item: normalizeConnectionView(updated) })
          return true
        }
        if (method === 'DELETE' && segments.length === 0) {
          assertHumanUiOrigin(req, '数据库连接删除')
          if (connection.passwordCredentialKey) {
            await ctx.credentials?.unset(connection.passwordCredentialKey).catch(() => { /* 关联凭据可能未写入，删除失败不阻断连接删除 */ })
          }
          await tableOf<DbConnection>('dbconnections').delete?.(connection.id)
          send(res, 200, { ok: true })
          return true
        }
        if (method === 'POST' && segments[0] === 'field-mappings' && segments[1] === 'draft' && segments.length === 2) {
          // #284：L1 AI 字段业务含义映射草稿写入（不覆盖已人工确认映射，尊重生产库 L3 保护）
          if (connection.envTag === 'prod') {
            throw new HttpError(403, '生产标签数据库连接受 L3 保护，禁止 AI 写入字段映射草稿')
          }
          const raw = (await readJson(req)) as { mappings?: unknown }
          const listInput = Array.isArray(raw?.mappings) ? raw.mappings : Array.isArray(raw) ? raw : null
          if (!listInput || listInput.length === 0) {
            throw new HttpError(422, '请提供至少一条字段映射草稿（mappings 数组）')
          }
          const parsedDrafts: DbConnection['fieldMappings'] = []
          for (const entry of listInput.slice(0, 200)) {
            const p = dbFieldMappingSchema.safeParse(entry)
            if (!p.success) throw new HttpError(422, p.error.issues[0]?.message ?? '字段映射草稿格式不合法')
            parsedDrafts.push({
              ...p.data,
              status: 'draft',
              createdBy: 'ai',
              updatedAt: nowIso(),
            })
          }
          const existing = connection.fieldMappings ?? []
          const byKey = new Map(existing.map((m) => [`${m.table}.${m.column}`, m]))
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
          const nextMappings = Array.from(byKey.values()).slice(0, 500)
          const updated: DbConnection = {
            ...connection,
            fieldMappings: nextMappings,
            meta: { ...connection.meta, updatedAt: nowIso(), version: nextVersion({ version: (connection.meta as { version?: number }).version ?? 1 }) } as DbConnection['meta'],
          }
          await tableOf<DbConnection>('dbconnections').put(connection.id, updated)
          await rc.services.writeAudit('db.field_mappings.draft', connection.id, `added=${added} updated=${updatedDrafts} skippedConfirmed=${skippedConfirmed}`)
          send(res, 200, { ok: true, added, updatedDrafts, skippedConfirmed, item: normalizeConnectionView(updated) })
          return true
        }
        if (method === 'GET' && segments[0] === 'tables' && segments.length === 1) {
          if ((connection.envTag ?? 'test') === 'prod' && isAiOrCliRequest(req)) {
            throw new HttpError(403, 'L3 安全红线：生产标签数据库连接默认禁止 AI 与命令行读取', 'L3_FORBIDDEN')
          }
          const cfg = await toConnectConfig(connection)
          send(res, 200, { ok: true, ...(await listDbTables(cfg)) })
          return true
        }
        if (method === 'GET' && segments[0] === 'tables' && segments.length === 2) {
          const cfg = await toConnectConfig(connection)
          const filterColumn = url.searchParams.get('filterColumn') ?? undefined
          const filterValue = url.searchParams.get('filterValue') ?? undefined
          const page = Number(url.searchParams.get('page') ?? '1') || 1
          const pageSize = Number(url.searchParams.get('pageSize') ?? '20') || 20
          const detail = await describeDbTable(cfg, segments[1], { filterColumn, filterValue, page, pageSize })
          const wsSec = await getWorkspaceSecurityConfig(rc.domain, activeProjectId)
          const sensitiveCols = (connection.fieldMappings ?? []).filter((m) => m.sensitive).map((m) => m.column)
          send(res, 200, {
            ok: true,
            ...detail,
            rows: redactRowValues(detail.rows, wsSec.customRedactRules, sensitiveCols),
          })
          return true
        }
      } catch (error) {
        if (error instanceof HttpError) throw error
        const described = describeHostError(error, { fallback: '数据库读取失败' })
        throw new HttpError(422, described.message, undefined, described.detail ?? undefined)
      }
      throw new HttpError(404, '未知的数据库测试路由')
    }

    if (method === 'POST' && path === '/tp/api/db/query') {
      const input = dbQueryRequest.safeParse(await readJson(req))
      if (!input.success) throw new HttpError(422, input.error.issues[0]?.message ?? '参数不合法')
      const connection = await requireDbConnection(input.data.connectionId)
      if ((connection.envTag ?? 'test') === 'prod' && isAiOrCliRequest(req)) {
        throw new HttpError(403, 'L3 安全红线：生产标签数据库连接默认禁止 AI 与命令行读取', 'L3_FORBIDDEN')
      }
      const [limits, wsSec] = await Promise.all([
        getGlobalSecurityLimits(rc.domain),
        getWorkspaceSecurityConfig(rc.domain, activeProjectId),
      ])
      const effectiveLimit = Math.min(input.data.limit ?? limits.dbMaxRows, limits.dbMaxRows)
      try {
        const cfg = await toConnectConfig(connection)
        const result = await runDbQuery(cfg, input.data.sql, {
          params: input.data.params,
          limit: effectiveLimit,
          maxRows: limits.dbMaxRows,
          timeoutMs: limits.dbTimeoutSec * 1000,
          domain: rc.domain,
        })
        const sensitiveCols = (connection.fieldMappings ?? []).filter((m) => m.sensitive).map((m) => m.column)
        send(res, 200, {
          ok: true,
          ...result,
          rows: redactRowValues(result.rows, wsSec.customRedactRules, sensitiveCols),
        })
      } catch (error) {
        if (error instanceof HttpError) throw error
        const described = describeHostError(error, { fallback: 'SQL 执行失败' })
        throw new HttpError(422, described.message, undefined, described.detail ?? undefined)
      }
      return true
    }

  /* ---------------- 数据库测试：公共 SQL 模板（v1.12） ---------------- */

  const sqlSnippets = tableOf<SqlSnippet>('sqlsnippets')
  const assertDbConnectionExists = async (connectionId: string | null | undefined): Promise<void> => {
    if (!connectionId) return
    const connection = await tableOf<DbConnection>('dbconnections').get(connectionId)
    if (!connection) throw new HttpError(404, `数据库连接不存在：${connectionId}`)
  }

  if (method === 'GET' && path === '/tp/api/sqlsnippets') {
    const keyword = (url.searchParams.get('q') ?? '').trim().toLowerCase()
    const connectionId = (url.searchParams.get('connectionId') ?? '').trim()
    const all = await collect(sqlSnippets)
    const items = all
      .filter((item) => {
        if (connectionId && item.connectionId !== connectionId) return false
        if (!keyword) return true
        return `${item.id} ${item.name} ${item.description} ${item.sql}`.toLowerCase().includes(keyword)
      })
      .sort((a, b) => b.meta.updatedAt.localeCompare(a.meta.updatedAt))
    send(res, 200, {
      ok: true,
      ...optionalPaginateItems(items, url.searchParams),
      counts: {
        total: all.length,
        withConnection: all.filter((item) => item.connectionId !== null).length,
        withParams: all.filter((item) => /\{\{\s*[A-Za-z_][A-Za-z0-9_]{0,40}\s*\}\}/.test(item.sql)).length,
      },
    })
    return true
  }

  if (method === 'POST' && path === '/tp/api/sqlsnippets') {
    const input = sqlSnippetCreate.safeParse(await readJson(req))
    if (!input.success) throw new HttpError(422, input.error.issues[0]?.message ?? '参数不合法')
    await assertDbConnectionExists(input.data.connectionId ?? null)
    const at = nowIso()
    const id = await nextEntityId(store, DEFAULT_PROJECT_ID, 'sql')
    const snippet: SqlSnippet = {
      id,
      projectId: activeProjectId,
      name: input.data.name,
      description: input.data.description ?? '',
      connectionId: input.data.connectionId ?? null,
      sql: input.data.sql,
      meta: { createdAt: at, updatedAt: at, createdBy: createdByOf(req) },
    }
    await sqlSnippets.put(id, snippet)
    send(res, 201, { ok: true, item: snippet })
    return true
  }

  {
    const snippetMatch = /^\/tp\/api\/sqlsnippets\/([^/]+)$/.exec(path)
    if (snippetMatch) {
      const snippetId = decodeURIComponent(snippetMatch[1])
      const existing = (await sqlSnippets.get(snippetId)) ?? null
      if (!existing) throw new HttpError(404, `公共 SQL 不存在：${snippetId}`)
      if (method === 'GET') {
        send(res, 200, { ok: true, item: existing })
        return true
      }
      if (method === 'PATCH') {
        const rawBody = (await readJson(req)) as Record<string, unknown>
        if (typeof rawBody?.expectedUpdatedAt === 'string' && rawBody.expectedUpdatedAt.trim().length > 0 && rawBody.expectedUpdatedAt !== existing.meta.updatedAt) {
          throw new HttpError(409, '该资产已被他处修改，请刷新后合并处理', 'VERSION_CONFLICT')
        }
        assertVersionMatch({ version: (existing.meta as { version?: number }).version ?? 1 }, rawBody?.expectedVersion ?? rawBody?.version)
        const input = sqlSnippetPatch.safeParse(rawBody)
        if (!input.success) throw new HttpError(422, input.error.issues[0]?.message ?? '参数不合法')
        if (input.data.connectionId !== undefined) await assertDbConnectionExists(input.data.connectionId)
        const updated: SqlSnippet = {
          ...existing,
          ...(input.data.name !== undefined ? { name: input.data.name } : {}),
          ...(input.data.description !== undefined ? { description: input.data.description } : {}),
          ...(input.data.connectionId !== undefined ? { connectionId: input.data.connectionId } : {}),
          ...(input.data.sql !== undefined ? { sql: input.data.sql } : {}),
          meta: { ...existing.meta, updatedAt: nowIso(), version: nextVersion({ version: (existing.meta as { version?: number }).version ?? 1 }) } as SqlSnippet['meta'],
        }
        await sqlSnippets.put(snippetId, updated)
        send(res, 200, { ok: true, item: updated })
        return true
      }
      if (method === 'DELETE') {
        await sqlSnippets.delete?.(snippetId)
        send(res, 200, { ok: true })
        return true
      }
    }
  }


  return false
}
