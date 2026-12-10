/** Host 路由模块：db */

import {
  newmanImportRequest,
  dependencyMappingCreate,
  bulkStatusRequest,
  businessRuleCreate,
  businessRulePatch,
  clarificationCreate,
  clarificationPatch,
  fixtureCreate,
  fixturePatch,
  KNOWN_WORKSPACE_MODULE_KEY_SET,
  KNOWN_WORKSPACE_SUBMENU_KEY_SET,
  planCreate,
  planPatch,
  suiteCreate,
  suitePatch,
  docCreate,
  docPatch,
  docNormalizeSave,
  environmentCreate,
  environmentPatch,
  executeRequest,
  dataDrivenRequest,
  dbConnectionCreate,
  dbConnectionPatch,
  dbQueryRequest,
  sqlSnippetCreate,
  sqlSnippetPatch,
  webFlowCreate,
  webFlowPatch,
  perfScenarioCreate,
  perfScenarioPatch,
  perfDatasetCreate,
  perfDatasetPatch,
  perfPlanCreate,
  perfPlanPatch,
  perfCollectorCreate,
  perfCollectorPatch,
  deviceCreate,
  devicePatch,
  appScriptCreate,
  appScriptPatch,
  appFlowCreate,
  appFlowPatch,
  type Assertion,
  type ExtractRule,
  type FormField,
  formatId,
  functionModuleCreate,
  functionModulePatch,
  generateCasesRequest,
  generateAndRunRequest,
  generatedCasesSchema,
  interfaceCreate,
  interfaceImport,
  interfacePatch,
  parseIdNumber,
  defectCreate,
  defectPatch,
  projectCreate,
  runAnalysisSchema,
  scenarioCreate,
  scenarioExecuteRequest,
  sourceAnalyzeRequest,
  sourceAnalysisSchema,
  runsConfig,
  runsConfigPatch,
  sourceConfig,
  sourceConfigPatch,
  experienceCreate,
  experiencePatch,
  environmentImportRequest,
  rotateSecretRequest,
  scenarioPatch,
  LOCKED_MODULES,
  workspaceSettingsPatch,
  workspaceSettingsSchema,
  WORKSPACE_SETTINGS_KEY,
  REGISTERED_WORKSPACES_KEY,
  registeredWorkspacesPut,
  testCaseCreate,
  testCasePatch,
  testCaseRestore,
  CASE_SPEC_FIELD_LABELS,
  caseSpecCreate,
  caseSpecDraftSchema,
  caseSpecFieldSet,
  caseSpecParseRequest,
  caseSpecPatch,
  caseSpecRegenerateRequest,
  caseSpecSuggestionApply,
  CASE_SPEC_FIELD_KEYS,
  CASE_SPEC_SUGGESTION_STATUS,
  testPointCreate,
  testPointPatch,
  type BusinessRule,
  type CaseSpec,
  type CaseSpecSuggestion,
  type Clarification,
  type Defect,
  type DependencyMappingRecord,
  type ExperienceRecord,
  type AuditLogRecord,
  type ImportRecord,
  type GenerationRecord,
  type DbConnection,
  type SqlSnippet,
  type WebFlow,
  type PerfScenario,
  type PerfResult,
  type PerfDataset,
  type PerfPlan,
  type PerfCollector,
  type DeviceRecord,
  type AppScript,
  type AppFlow,
  type Doc,
  type Environment,
  type Fixture,
  type FunctionModule,
  type Interface,
  type Plan,
  type Suite,
  type Overview,
  type Project,
  type Run,
  type RunAnalysis,
  type RunStep,
  type Scenario,
  type ScenarioStep,
  type ScenarioStepInput,
  type TestCase,
  type TestPoint,
  type WorkspaceSettings,
  type WebScript,
  webScriptCreate,
  webScriptPatch,
} from '../../shared/entities.js'
import { DEFAULT_PROJECT_ID, DEFECT_TRANSITIONS, HttpError, errorText, nowIso, readJson, send } from "../core/http.js"
import { collect, credentialRef, nextEntityId } from "../core/storage.js"
import type { RouteContext } from "../core/route-context.js"
import { checkSqliteFile } from "../sqlite.js"
import { describeDbTable, listDbTables, runDbQuery, testDbConnection, type DbConnectConfig } from "../db.js"
import { humanizeHostError } from "../errors.js"
import { redactText } from "../redact.js"

export async function handleDbRoutes(rc: RouteContext): Promise<boolean> {
  const { req, res, url, path, method, token, activeProjectId, domain, store, ctx, activeRuns, maxActiveRuns: MAX_ACTIVE_RUNS, idMatch, tableOf } = rc
  const {
    projects, docs, testpoints, cases, functionModules, businessRules, interfaces, environments,
    webscripts, scenarios, runs, fixtures, suites, plans, clarifications, defects,
    caseSpecs, caseSpecSuggestions, importRecords, generationRecords, smoke,
  } = rc.tables
  const {
    credentialName, describeEnvironment, resolveEnvironment, formatLlmFailure, analyzeRun,
    resolveTeamCaseSpec, generateCasesForInterface, generateCasesForScenario,
    scenarioWithFixture, executeScenarioAndRecord, runInterfaceAttempt, writeAudit,
    applyEnvironmentVariables, collectUnresolvedPlaceholders, validatePerfHeaders, validatePerfBody,
    assertPerfEnvironment, runPerfScenarioShared, runSuiteScenariosShared, runSuiteWebScriptsShared,
    schedulePlan, clearPlanTimer, planNextRunAt, planScheduleError,
    schedulePerfPlan, clearPerfPlanTimer, perfPlanNextRunAt, perfPlanScheduleError,
    readSourceConfig, saveSourceConfig, resolveSourceDir, readRunsConfig, saveRunsConfig,
    resolveArtifactPaths, normalizeArtifactsDir, describeRunArtifacts, revealInFileManager,
    readAndroidToolchainState, saveAndroidToolchainState, getAndroidToolchain, getAndroidImages,
    getAndroidAvds, getAndroidSessions, getAndroidRemote, readAndroidDefaultAvd,
    saveAndroidDefaultAvd, clearAndroidDefaultAvd, recordGenerated, describeGeneration,
  } = rc.services

  /* ---------------- 数据库测试（v1.4）：本机 SQLite 只读 ---------------- */

  const dbConnections = async (): Promise<DbConnection[]> => {
    const rows: DbConnection[] = []
    for await (const [, connection] of tableOf<DbConnection>('dbconnections').entries()) rows.push(connection)
    return rows.sort((a, b) => a.id.localeCompare(b.id))
  }
  const requireDbConnection = async (id: string): Promise<DbConnection> => {
    const connection = (await tableOf<DbConnection>('dbconnections').get(id)) ?? null
    if (!connection) throw new HttpError(404, `数据库连接不存在：${id}`)
    return connection
  }

    const dbCredentialName = (id: string): string => credentialRef('TESTPILOT_DATABASE', id, 'PASSWORD')
    const toConnectConfig = async (connection: DbConnection, overridePassword?: string): Promise<DbConnectConfig> => {
      let password = overridePassword ?? ''
      if (!overridePassword && connection.passwordCredentialKey) {
        if (!ctx.credentials) throw new HttpError(503, '当前宿主未提供凭据服务，无法读取数据库密码')
        // 旧版本把凭据名写成 testpilot.db.<id>.password，不符合 DSH 凭据 ref 规范；
        // 读取时顺手迁移到合法 ref，避免宿主下次启动因非法 ref 直接失败。
        if (connection.passwordCredentialKey.startsWith('testpilot.db.')) {
          const legacy = await ctx.credentials.resolve(connection.passwordCredentialKey).catch(() => null)
          if (legacy?.value) {
            const nextKey = dbCredentialName(connection.id)
            await ctx.credentials.set(nextKey, legacy.value).catch(() => {})
            connection = { ...connection, passwordCredentialKey: nextKey }
            await tableOf<DbConnection>('dbconnections').put(connection.id, connection).catch(() => {})
          }
        }
        const resolved = await ctx.credentials.resolve(connection.passwordCredentialKey)
        password = resolved?.value ?? ''
      }
      return {
        kind: connection.kind ?? 'sqlite',
        path: connection.path,
        host: connection.host,
        port: connection.port,
        username: connection.username,
        password,
        database: connection.database,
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
        const result = await testDbConnection({
          kind,
          path: input.data.path,
          host: input.data.host,
          port: input.data.port,
          username: input.data.username,
          password,
          database: input.data.database,
        })
        send(res, 200, { ok: true, ...result })
      } catch (error) {
        throw new HttpError(422, humanizeHostError(error, { fallback: '数据库连接测试失败' }))
      }
      return true
    }

    if (method === 'POST' && path === '/tp/api/db/connections') {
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
        meta: { createdAt: at, updatedAt: at, createdBy: 'human' },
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
          const input = dbConnectionPatch.safeParse(await readJson(req))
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
          const updated: DbConnection = {
            ...connection,
            name: input.data.name ?? connection.name,
            kind: nextKind,
            environmentId: input.data.environmentId !== undefined ? input.data.environmentId : (connection.environmentId ?? null),
            path: nextKind === 'sqlite' ? nextPath : '',
            host: input.data.host !== undefined ? input.data.host.trim() : (connection.host ?? ''),
            port: nextKind === 'sqlite' ? null : (input.data.port !== undefined ? input.data.port : (connection.port ?? (nextKind === 'postgresql' ? 5432 : 3306))),
            username: input.data.username !== undefined ? input.data.username.trim() : (connection.username ?? ''),
            database: input.data.database !== undefined ? input.data.database.trim() : (connection.database ?? ''),
            passwordCredentialKey,
            note: input.data.note !== undefined ? input.data.note : connection.note,
            fieldMappings: input.data.fieldMappings !== undefined ? input.data.fieldMappings : (connection.fieldMappings ?? []),
            meta: { ...connection.meta, updatedAt: nowIso() },
          }
          await tableOf<DbConnection>('dbconnections').put(connection.id, updated)
          send(res, 200, { ok: true, item: normalizeConnectionView(updated) })
          return true
        }
        if (method === 'DELETE' && segments.length === 0) {
          if (connection.passwordCredentialKey) {
            await ctx.credentials?.unset(connection.passwordCredentialKey).catch(() => {})
          }
          await tableOf<DbConnection>('dbconnections').delete?.(connection.id)
          send(res, 200, { ok: true })
          return true
        }
        if (method === 'GET' && segments[0] === 'tables' && segments.length === 1) {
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
          send(res, 200, { ok: true, ...(await describeDbTable(cfg, segments[1], { filterColumn, filterValue, page, pageSize })) })
          return true
        }
      } catch (error) {
        if (error instanceof HttpError) throw error
        throw new HttpError(422, humanizeHostError(error, { fallback: '数据库读取失败' }))
      }
      throw new HttpError(404, '未知的数据库测试路由')
    }

    if (method === 'POST' && path === '/tp/api/db/query') {
      const input = dbQueryRequest.safeParse(await readJson(req))
      if (!input.success) throw new HttpError(422, input.error.issues[0]?.message ?? '参数不合法')
      const connection = await requireDbConnection(input.data.connectionId)
      try {
        const cfg = await toConnectConfig(connection)
        const result = await runDbQuery(cfg, input.data.sql, { params: input.data.params, limit: input.data.limit })
        send(res, 200, { ok: true, ...result })
      } catch (error) {
        throw new HttpError(422, humanizeHostError(error, { fallback: 'SQL 执行失败' }))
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
      items,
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
      meta: { createdAt: at, updatedAt: at, createdBy: 'human' },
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
        const input = sqlSnippetPatch.safeParse(await readJson(req))
        if (!input.success) throw new HttpError(422, input.error.issues[0]?.message ?? '参数不合法')
        if (input.data.connectionId !== undefined) await assertDbConnectionExists(input.data.connectionId)
        const updated: SqlSnippet = {
          ...existing,
          ...(input.data.name !== undefined ? { name: input.data.name } : {}),
          ...(input.data.description !== undefined ? { description: input.data.description } : {}),
          ...(input.data.connectionId !== undefined ? { connectionId: input.data.connectionId } : {}),
          ...(input.data.sql !== undefined ? { sql: input.data.sql } : {}),
          meta: { ...existing.meta, updatedAt: nowIso() },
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
