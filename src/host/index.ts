/**
 * dsh-testpilot host 入口（版本号读取 package.json，不在此维护）。
 *
 * 职责：
 * - 打开 testpilot 存储域（storageDomain v27，43 张表，按工作区隔离 JSON per-record）；
 * - 向 Web GUI 暴露本机 API（/tp/api/*，仅监听 127.0.0.1 + 本机令牌校验），各业务域由 routes/* 承接；
 * - 提供接口/节点流/Web/压测执行器、多引擎只读数据库查询、SSE 实时事件流与 CLI-first 本地操作通道。
 *
 * 约束：禁止引入原生 Node 模块；环境与数据库密钥仅以 DSH credentials 引用保存。
 */

import { randomBytes } from "node:crypto"
import { existsSync } from "node:fs"
import { readdir, readFile, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { matchMockInterface, resolveMockResponse } from "./mock.js"
import { sanitizeTraceZipBuffer } from "../shared/zip-redact.js"
import type { IncomingMessage, ServerResponse } from "node:http"
import {
  ANDROID_TOOLCHAIN_SETTINGS_KEY,
  createAndroidToolchainService,
  type AndroidToolchainService,
  type AndroidToolchainState,
} from "./android/toolchain.js"
import { createAndroidImagesService, type AndroidImagesService } from "./android/images.js"
import { createAndroidAvdsService, type AndroidAvdsService } from "./android/avds.js"
import { createAndroidSessionsService, type AndroidSessionsService } from "./android/sessions.js"
import { createAndroidRemoteService, type AndroidRemoteService } from "./android/remote.js"
import { createAndroidStreamService, type AndroidStreamService } from "./android/stream.js"
import { createAndroidAppsService, type AndroidAppsService } from "./android/apps.js"
import {
  sourceConfig,
  type Assertion,
  type AuditLogRecord,
  type BusinessRule,
  type CaseSpec,
  type CaseSpecSuggestion,
  type Clarification,
  type DbConnection,
  type Defect,
  type DeviceRecord,
  type Doc,
  type Environment,
  type ExtractRule,
  type Fixture,
  type FormField,
  type FunctionModule,
  type GenerationRecord,
  type AiGeneration,
  type AiGenerationKind,
  type AiWriteBatch,
  type ImportRecord,
  type Interface,
  type PerfCollector,
  type PerfDataset,
  type PerfPlan,
  type PerfScenario,
  type Plan,
  type Project,
  type Run,
  type Scenario,
  type ScenarioStep,
  type SqlSnippet,
  type Suite,
  type TestCase,
  type TestPoint,
  type WebFlow,
  type WebScript,
  type AppFlow,
  type AppScript,
} from "../shared/entities.js"
import { domainSpec } from "./domain.js"
import { describeHostError } from "./errors.js"
import { executeApi, executeWithRetry } from "./executor.js"
import { joinUrl, substitutePathParams } from "./http-util.js"
import { redactAssertions, redactExtracted, redactHeaders, redactRunSteps, redactText } from "./redact.js"
import { applyEnvironmentAuth, executeScenario, type DbAssertOutcome, type DbAssertRequest } from "./scenario.js"
import { runDbQuery } from "./db.js"
import { substituteVars } from "./http-util.js"
import { artifactsRoot, cleanupStaleWebJobs, pluginRoot, prepareArtifactDir, probeWritableDir, resolveArtifact, writeRunLog } from "./web.js"
import { cleanupCliRuntime, ensureCliShims, publishCliRuntime } from "./core/cli-runtime.js"
import { createAiService } from "./core/ai-service.js"
import { createArtifactService } from "./core/artifacts.js"
import { createConsistencyAuditor } from "./core/consistency.js"
import { acquireHostLock, releaseHostLock } from "./core/host-lock.js"
import {
  applyEnvironmentVariables,
  collectUnresolvedPlaceholders,
  createPerfService,
  validatePerfBody,
  validatePerfHeaders,
} from "./core/perf-service.js"
import { createSchedulers } from "./core/scheduler.js"
import { verifyPerfPlanBinding, verifyPlanBinding } from "./core/credentials.js"
import {
  DEFAULT_PROJECT_ID,
  HttpError,
  PLUGIN_VERSION,
  getActiveUiNonce,
  getWorkspaceSecurityConfig,
  isAiOrCliRequest,
  isLoopback,
  migrateLegacyScopedSettingKeys,
  nowIso,
  repoDir,
  safeStorageKeyPart,
  send,
  sendFile,
  setActiveUiNonce,
  substituteOrHttpError,
} from "./core/http.js"
import {
  CREDENTIAL_PREFIX,
  SOURCE_CONFIG_KEY,
  collect,
  createScopedDomain,
  credentialRef,
  ensureDefaultProject,
  migrateLegacyCaseSteps,
  migrateRenamedData,
  nextEntityId,
  resolveActiveProjectId,
  type Domain,
  type DomainFacility,
  type KvTable,
  type SettingsRow,
  type SourceConfig,
} from "./core/storage.js"
import { clearAllRunEventChannels } from "./core/run-events.js"
import type { AgentDefaultModelFacility, LlmFacility, RouteContext } from "./core/route-context.js"
import { handleFunctionalRoutes } from "./routes/functional.js"
import { handleSecurityRoutes } from "./routes/security.js"
import { handleApiRoutes } from "./routes/api.js"
import { handleDbRoutes } from "./routes/db.js"
import { handlePerfRoutes } from "./routes/perf.js"
import { handleAppRoutes } from "./routes/app.js"
import { handleWebRoutes } from "./routes/web.js"
import { handleRunsRoutes } from "./routes/runs.js"
import { toErrorMessage } from '../shared/utils.js'

export { cronNext } from "./core/cron.js"

export const name = "testpilot"
export const inject = [
  "webServer",
  "storageDomain",
  "tools",
  "agentPresets",
  "llm",
  "agentDefaultModel",
  "subprocess",
  "credentials",
  "workspaceRegistry",
]

interface PresetFacility {
  list(): Promise<Array<{ id: string; name?: string; description?: string; order?: number; broken?: string }>>
}

interface ToolFacility {
  register(definition: unknown, options?: unknown): () => void
}

export function apply(ctx: {
  webServer: { register(route: unknown): () => void; getOrigin?(): string }
  storageDomain: DomainFacility
  tools?: ToolFacility
  agentPresets?: PresetFacility
  llm?: LlmFacility
  agentDefaultModel?: AgentDefaultModelFacility
  subprocess?: {
    resolveExecutable(command: string): Promise<string>
    spawn(spec: unknown): unknown
  }
  credentials?: {
    resolve(ref: string): Promise<{ value: string; source?: string } | undefined>
    describe(ref: string): Promise<{ configured: boolean; masked?: string | null }>
    set(ref: string, value: string): Promise<void>
    unset(ref: string): Promise<void>
  }
  workspaceRegistry?: {
    get?(id: string): { id: string; title: string; path: string } | undefined | Promise<{ id: string; title: string; path: string } | undefined>
    resolveByPath(path: string): Promise<{ id: string; title: string } | undefined>
    create?(
      path: string,
      title?: string,
    ): Promise<{ id?: string; title?: string; path?: string; name?: string } | undefined> | { id?: string; title?: string; path?: string; name?: string } | undefined
  }
  effect(fn: () => void | (() => void)): void
}): void {
  const token = randomBytes(24).toString('hex')
  const uiNonce = randomBytes(24).toString('hex')
  setActiveUiNonce(uiNonce)
  const hostLock = acquireHostLock(`host-${process.pid}`)
  if (hostLock.conflict) {
    console.warn(
      `[dsh-testpilot] 检测到另一宿主进程正在运行（PID=${hostLock.conflict.pid}，启动于 ${hostLock.conflict.startedAt || '未知'}），并发写入可能导致内存列表快照滞后，建议仅保留单个宿主实例。`,
    )
  }
  let domain: Domain | null = null
  let consistencyTimer: ReturnType<typeof setInterval> | null = null
  let openError: Error | null = null

  const origin = (): string | null => {
    try {
      const value = ctx.webServer.getOrigin?.()
      return typeof value === 'string' && value.length > 0 ? value.replace(/\/+$/, '') : null
    } catch {
      return null
    }
  }

  const cliEntryPath = join(pluginRoot(), 'dist', 'cli', 'tp.cjs')
  ensureCliShims(cliEntryPath)
  let publishedCliOrigin: string | null = null
  const syncCliRuntime = (): void => {
    const baseUrl = origin()
    if (!baseUrl || baseUrl === publishedCliOrigin) return
    try {
      publishCliRuntime({ version: PLUGIN_VERSION, baseUrl, token, cliPath: cliEntryPath })
      publishedCliOrigin = baseUrl
    } catch {
      /* 缓存目录不可写时不阻塞宿主启动 */
    }
  }
  syncCliRuntime()

  /** 按请求头或 CLI 透传的 x-tp-cwd 解析工作区归属。 */
  const resolveRequestWorkspace = async (
    req: IncomingMessage,
    url: URL,
  ): Promise<{ projectId: string; title: string; source: 'header' | 'cwd' | 'default' }> => {
    const explicitId = String(
      req.headers['x-tp-workspace'] ?? req.headers['x-tp-project'] ?? url.searchParams.get('workspaceId') ?? '',
    ).trim()
    const explicitName = decodeURIComponent(String(req.headers['x-tp-workspace-name'] ?? '').trim())
    if (explicitId) {
      return {
        projectId: resolveActiveProjectId(req, url),
        title: explicitName,
        source: 'header',
      }
    }
    const cwd = String(req.headers['x-tp-cwd'] ?? '').trim()
    if (cwd && ctx.workspaceRegistry?.resolveByPath) {
      try {
        const ws = await ctx.workspaceRegistry.resolveByPath(cwd)
        if (ws?.id) {
          const title = typeof ws.title === 'string' ? ws.title : ''
          const projectId = title === 'dsh-testpilot' ? DEFAULT_PROJECT_ID : String(ws.id)
          return { projectId, title, source: 'cwd' }
        }
      } catch {
        /* 无法按目录反查时回退默认工作区 */
      }
    }
    return { projectId: DEFAULT_PROJECT_ID, title: '', source: 'default' }
  }

  /** 环境密钥：明文不进存储域，只存 DSH credentials 引用（F10）。 */
  const MAX_ACTIVE_RUNS = 3
  const credentialName = (environmentId: string, key: string): string =>
    credentialRef(CREDENTIAL_PREFIX, environmentId, key)

  const describeEnvironment = async (env: Environment): Promise<Environment> => {
    if (!env.variables.some((item) => item.secret)) return env
    const variables: Environment['variables'] = []
    for (const item of env.variables) {
      if (!item.secret) {
        variables.push(item)
        continue
      }
      // 只回传「是否已配置」这一个事实，绝不透出凭据内容（含 DSH 返回的 masked 前缀）。
      let configured = false
      try {
        const info = await ctx.credentials?.describe(credentialName(env.id, item.key))
        configured = Boolean(info?.configured)
      } catch {
        configured = false
      }
      variables.push({ ...item, value: '', ...(configured ? { masked: '已配置' } : {}) } as Environment['variables'][number])
    }
    return { ...env, variables }
  }

  const resolveEnvironment = async (env: Environment): Promise<Environment> => {
    if (!env.variables.some((item) => item.secret)) return env
    if (!ctx.credentials) throw new HttpError(503, '当前宿主未提供 credentials 服务，无法解析环境密钥')
    const variables: Environment['variables'] = []
    for (const item of env.variables) {
      if (!item.secret) {
        variables.push(item)
        continue
      }
      const resolved = await ctx.credentials.resolve(credentialName(env.id, item.key))
      if (!resolved || !resolved.value) {
        throw new HttpError(422, `环境变量 ${item.key} 的密钥未配置（环境 ${env.id}）`)
      }
      variables.push({ ...item, value: resolved.value })
    }
    return { ...env, variables }
  }

  // 敏感头、口令、JWT 与环境变量密钥统一由 ./redact.ts 脱敏。

  const presetState: { state: 'pending' | 'ok' | 'error' | 'skipped'; error: string | null } = {
    state: 'pending',
    error: null,
  }
  const { formatLlmFailure, callModelForJson, analyzeRun, resolveTeamCaseSpec, generateCasesForInterface, generateCasesForScenario } = createAiService({
    getDomain: () => domain,
    llm: ctx.llm,
    agentDefaultModel: ctx.agentDefaultModel,
  })

  /** 合并节点流绑定的测试夹具步骤：前置步骤在前（P1…），后置清理步骤返回于 teardownSteps（T1…，在 finally 中执行）。 */
  const createDbAssertRunner = (workspaceId: string) => async (req: DbAssertRequest): Promise<DbAssertOutcome> => {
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
      conn.passwordCredentialKey && ctx.credentials
        ? ((await ctx.credentials.resolve(conn.passwordCredentialKey).catch(() => undefined))?.value ?? '')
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

  const scenarioWithFixture = async (
    scenario: Scenario,
    workspaceId: string = scenario.projectId || DEFAULT_PROJECT_ID,
    env?: Environment | null,
  ): Promise<{ scenario: Scenario; teardownSteps: ScenarioStep[] }> => {
    if (!domain) return { scenario, teardownSteps: [] }
    const fixtureTable = createScopedDomain(domain, workspaceId).table<Fixture>('fixtures')
    const prefixSteps: ScenarioStep[] = []
    const teardownSteps: ScenarioStep[] = []

    const loginFixtureId = env?.authConfig?.type === 'login_fixture' ? env.authConfig.fixtureId ?? null : null
    if (loginFixtureId && loginFixtureId !== scenario.fixtureId) {
      const loginFixture = (await fixtureTable.get(loginFixtureId)) ?? null
      if (loginFixture) {
        prefixSteps.push(
          ...loginFixture.steps.map((step, index) => ({
            ...step,
            nodeId: `P${prefixSteps.length + index + 1}`,
            name: step.name.startsWith('登录鉴权') ? step.name : `登录鉴权·${step.name}`,
          })),
        )
      }
    }

    if (scenario.fixtureId) {
      const fixture = (await fixtureTable.get(scenario.fixtureId)) ?? null
      if (fixture) {
        prefixSteps.push(
          ...fixture.steps.map((step, index) => ({
            ...step,
            nodeId: `P${prefixSteps.length + index + 1}`,
            name: step.name.startsWith('夹具') ? step.name : `夹具·${step.name}`,
          })),
        )
        teardownSteps.push(
          ...(fixture.afterSteps ?? []).map((step, index) => ({
            ...step,
            nodeId: `T${index + 1}`,
            name: step.name.startsWith('清理') ? step.name : `清理·${step.name}`,
          })),
        )
      }
    }

    return {
      scenario: prefixSteps.length > 0 ? { ...scenario, steps: [...prefixSteps, ...scenario.steps] } : scenario,
      teardownSteps,
    }
  }

  /** 同步执行一条节点流并落 Run 记录（场景执行与「生成并运行」共用，统一脱敏）。 */
  const executeScenarioAndRecord = async (
    scenario: Scenario,
    env: Environment,
    input: { variables?: Record<string, string>; timeoutMs?: number; stopAfterStep?: number; dataRow?: { name: string; index: number } },
    workspaceId: string = DEFAULT_PROJECT_ID,
  ): Promise<{ run: Run; result: Awaited<ReturnType<typeof executeScenario>> }> => {
    if (!domain) throw new HttpError(503, '测试资产存储尚未就绪，请稍后重试')
    const scoped = createScopedDomain(domain, workspaceId)
    const wsSec = await getWorkspaceSecurityConfig(domain, workspaceId)
    const interfaceTable = scoped.table<Interface>('interfaces')
    const runTable = scoped.table<Run>('runs')
    const envSecrets = env.variables.filter((item) => item.secret).map((item) => item.value)
    const startedAt = nowIso()
    const { scenario: effective, teardownSteps } = await scenarioWithFixture(scenario, workspaceId, env)
    const prefixCount = effective.steps.length - scenario.steps.length
    const adjustedStopAfter =
      typeof input.stopAfterStep === 'number' ? input.stopAfterStep + prefixCount : undefined
    const outcome = await executeScenario({
      scenario: effective,
      environment: env,
      lookupInterface: (key) => Promise.resolve(interfaceTable.get(key)).then((v) => v ?? null),
      runDbAssert: createDbAssertRunner(workspaceId),
      allowlist: wsSec.allowlist,
      variables: input.variables,
      timeoutMs: input.timeoutMs,
      teardownSteps,
      stopAfterStep: adjustedStopAfter,
    })
    const finishedAt = nowIso()
    const runId = await nextEntityId(domain, DEFAULT_PROJECT_ID, 'run')
    const artifactRoot = await resolveArtifactPaths(workspaceId)
      .then((paths) => paths.root)
      .catch(() => artifactsRoot())
    const run: Run = {
      id: runId,
      projectId: workspaceId,
      kind: 'scenario',
      artifactsDir: artifactRoot,
      interfaceId: null,
      environmentId: env.id,
      dataRow: input.dataRow ?? null,
      request: { method: 'GET', url: `scenario://${scenario.id}`, headers: {}, body: null },
      response: null,
      assertions: [],
      extracted: redactExtracted(outcome.extracted, envSecrets),
      steps: redactRunSteps(outcome.steps, envSecrets),
      artifacts: [],
      defectId: null,
      analysis: null,
      status: outcome.status,
      error: redactText(outcome.error, envSecrets),
      errorDetail: redactText(outcome.errorDetail, envSecrets),
      startedAt,
      finishedAt,
      createdAt: startedAt,
      updatedAt: finishedAt,
      createdBy: 'human',
    }
    await runTable.put(runId, run)
    try {
      await writeRunLog(artifactRoot, runId, run)
    } catch {
      /* 产物目录不可写时保持运行结果可用 */
    }
    return {
      run,
      result: {
        ...outcome,
        steps: run.steps,
        extracted: run.extracted,
        error: run.error,
        errorDetail: run.errorDetail ?? null,
      },
    }
  }

  /** 写一条审计日志（只读展示用；写失败不影响主流程）。workspaceId 必须归属当前请求工作区，避免审计串库。 */
  const writeAudit = async (
    action: string,
    target: string,
    detail = '',
    workspaceId: string = DEFAULT_PROJECT_ID,
    meta?: { actor?: 'ai' | 'human'; batchId?: string | null; credentialId?: string | null },
  ): Promise<void> => {
    if (!domain) return
    try {
      const at = nowIso()
      const id = `AUD-${Date.now()}-${randomBytes(3).toString('hex')}`
      await createScopedDomain(domain, workspaceId)
        .table<AuditLogRecord>('auditlogs')
        .put(id, {
          id,
          at,
          actor: meta?.actor ?? 'human',
          batchId: meta?.batchId ?? null,
          credentialId: meta?.credentialId ?? null,
          action,
          target,
          detail,
        })
    } catch {
      // 审计是旁路，失败不阻断业务动作。
    }
  }

  const tableOf = <T>(tableName: string): KvTable<T> => {
    if (!domain) throw new HttpError(503, '测试资产存储尚未就绪')
    return domain.table<T>(tableName)
  }

  /** 后台运行中的取消控制器：runId -> controller */
  const activeRuns = new Map<string, AbortController>()

  const { runConsistencyAudit, getLastReport: getLastConsistencyReport } = createConsistencyAuditor({
    tableOf,
    activeRuns,
  })

  const { assertPerfEnvironment, runPerfScenarioShared } = createPerfService({
    getDomain: () => domain,
    tableOf,
    resolveEnvironment,
    resolveArtifactPaths: (workspaceId) => resolveArtifactPaths(workspaceId),
  })

  const runSuiteScenariosShared = async (
    scenarioIds: string[],
    environmentId: string,
    variables: Record<string, string> | undefined,
    timeoutMs: number | undefined,
    workspaceId: string,
  ): Promise<Array<{ scenarioId: string; runId: string; status: string }>> => {
    if (!environmentId) throw new HttpError(400, '执行套件需要提供环境 environmentId')
    const env = (await tableOf<Environment>('environments').get(environmentId)) ?? null
    if (!env) throw new HttpError(404, `测试环境不存在：${environmentId}`)
    const resolved = await resolveEnvironment(env)
    const results: Array<{ scenarioId: string; runId: string; status: string }> = []
    for (const scenarioId of scenarioIds) {
      const scenario = (await tableOf<Scenario>('scenarios').get(scenarioId)) ?? null
      if (!scenario) throw new HttpError(404, `节点流不存在：${scenarioId}`)
      const executed = await executeScenarioAndRecord(scenario, resolved, { variables, timeoutMs }, workspaceId)
      results.push({ scenarioId, runId: executed.run.id, status: executed.run.status })
    }
    return results
  }

  /** Web 脚本套件的执行入口：逐个调用本机 webscript execute 路由，保证与单品执行同一套证据链。 */
  const runSuiteWebScriptsShared = async (
    webScriptIds: string[],
    environmentId: string,
    variables: Record<string, string> | undefined,
    timeoutMs: number | undefined,
    workspaceId: string,
    options?: { browser?: 'chromium' | 'firefox' | 'webkit'; traceMode?: 'always' | 'on-failure' | 'on-first-retry' },
  ): Promise<Array<{ scriptId: string; runId: string; status: string; browser?: 'chromium' | 'firefox' | 'webkit' }>> => {
    if (!environmentId) throw new HttpError(400, '执行 Web 套件需要提供环境 environmentId')
    const base = origin()
    if (!base) throw new HttpError(503, '宿主服务地址尚未就绪，稍后重试')
    const results: Array<{ scriptId: string; runId: string; status: string; browser?: 'chromium' | 'firefox' | 'webkit' }> = []
    for (const scriptId of webScriptIds) {
      const response = await fetch(`${base}/tp/api/webscripts/${encodeURIComponent(scriptId)}/execute`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-tp-token': token,
          // 套件批量执行同样按套件所属工作区透传，避免内部请求落回默认工作区导致 404。
          ...(workspaceId ? { 'x-tp-workspace': workspaceId } : {}),
        },
        body: JSON.stringify({
          environmentId,
          variables,
          timeoutMs,
          ...(options?.browser ? { browser: options.browser } : {}),
          ...(options?.traceMode ? { traceMode: options.traceMode } : {}),
        }),
      })
      const data = (await response.json().catch(() => ({}))) as { error?: string; run?: Run }
      if (!response.ok || !data.run) {
        throw new HttpError(response.status >= 400 ? response.status : 502, data.error ?? 'Web 用例执行失败')
      }
      results.push({ scriptId, runId: data.run.id, status: data.run.status, ...(data.run.browser ? { browser: data.run.browser } : {}) })
    }
    return results
  }

  const {
    planScheduleError,
    planNextRunAt,
    clearPlanTimer,
    schedulePlan,
    perfPlanScheduleError,
    perfPlanNextRunAt,
    clearPerfPlanTimer,
    schedulePerfPlan,
    startScheduler,
    clearAllTimers,
    getSchedulerInfo,
  } = createSchedulers({
    getDomain: () => domain,
    tableOf,
    runSuiteScenariosShared,
    runSuiteWebScriptsShared,
    runPerfScenarioShared,
    verifyPlanAuth: async (plan) => {
      if (!domain) return { ok: false, reason: '存储域未就绪' }
      const pid = plan.projectId || DEFAULT_PROJECT_ID
      const scoped = createScopedDomain(domain, pid)
      return verifyPlanBinding(domain, (name) => scoped.table(name), pid, plan)
    },
    verifyPerfPlanAuth: async (plan) => {
      if (!domain) return { ok: false, reason: '存储域未就绪' }
      const pid = plan.projectId || DEFAULT_PROJECT_ID
      const scoped = createScopedDomain(domain, pid)
      return verifyPerfPlanBinding(domain, (name) => scoped.table(name), pid, plan)
    },
  })

  // CLI-first：不再向 DSH 注册冗余内置 Tools（全部由本地 CLI 通道承接，最大化释放上下文 Token）。

  const ready = (async () => {
    try {
      domain = await ctx.storageDomain.open(domainSpec)
      await ensureDefaultProject(domain)
      await migrateLegacyScopedSettingKeys(domain)
      await migrateRenamedData(domain, ctx.credentials)
      await migrateLegacyCaseSteps(domain)
      await startScheduler()
      void cleanupStaleWebJobs().catch(() => { /* 启动阶段清理残留作业失败不影响服务可用 */ })
      void runConsistencyAudit('startup').catch(() => { /* 启动一致性自检失败不阻塞初始化 */ })
      syncCliRuntime()
      if (!publishedCliOrigin) {
        void (async () => {
          for (let attempt = 0; attempt < 20 && !publishedCliOrigin; attempt += 1) {
            await new Promise((resolve) => setTimeout(resolve, 150))
            syncCliRuntime()
          }
        })()
      }
      consistencyTimer = setInterval(() => {
        void runConsistencyAudit('scheduled').catch(() => { /* 定时一致性自检失败待下周期重试 */ })
      }, 6 * 60 * 60 * 1000)
      consistencyTimer.unref?.()
    } catch (error) {
      openError = error instanceof Error ? error : new Error(String(error))
    }

    if (!ctx.agentPresets) {
      presetState.state = 'skipped'
      return
    }
    try {
      // 预设由本 bundle 的 cordis.patch.yml 声明，宿主只校验是否已进入注册表。
      // 声明可能在 testpilot 之后才完成挂载，因此短暂重试几次。
      let declared: { id: string; broken?: string } | undefined
      for (let attempt = 0; attempt < 20 && !declared; attempt += 1) {
        const roster = await ctx.agentPresets.list()
        declared = roster.find((item) => item.id === 'test-mode')
        if (!declared) await new Promise((resolve) => setTimeout(resolve, 100))
      }
      if (!declared) {
        presetState.state = 'error'
        presetState.error = '未找到 test-mode 预设声明，请重新安装或升级 dsh-testpilot bundle'
      } else if (declared.broken) {
        presetState.state = 'error'
        presetState.error = declared.broken
      } else {
        presetState.state = 'ok'
      }
    } catch (error) {
      presetState.state = 'error'
      presetState.error = toErrorMessage(error)
    }
  })()

  ctx.effect(() => () => {
    for (const controller of activeRuns.values()) controller.abort()
    activeRuns.clear()
    clearAllTimers()
    clearAllRunEventChannels()
    void domain?.close?.()
  })

  const readSourceConfig = async (): Promise<SourceConfig> => {
    if (!domain) return { sourceDir: '', sourceBaseline: '', sourceBaselineAt: '' }
    const row = await domain.table<SettingsRow>('settings').get(SOURCE_CONFIG_KEY)
    const parsed = sourceConfig.safeParse(row?.value ?? {})
    return parsed.success ? parsed.data : { sourceDir: '', sourceBaseline: '', sourceBaselineAt: '' }
  }

  const saveSourceConfig = async (next: SourceConfig): Promise<SourceConfig> => {
    if (!domain) throw new HttpError(503, '存储尚未就绪')
    await domain.table<SettingsRow>('settings').put(SOURCE_CONFIG_KEY, { key: SOURCE_CONFIG_KEY, value: next })
    return next
  }

  /* ---------- 运行产物根目录（#122） ---------- */

  const { readRunsConfig, saveRunsConfig, resolveArtifactPaths, normalizeArtifactsDir, describeRunArtifacts, revealInFileManager } =
    createArtifactService({
      getDomain: () => domain,
      workspaceRegistry: ctx.workspaceRegistry,
    })

  /** Android 运行环境设置（全局，不随测试工作区隔离；#108）。 */
  let androidToolchain: AndroidToolchainService | null = null
  const readAndroidToolchainState = async (): Promise<AndroidToolchainState> => {
    if (!domain) return {}
    const row = await domain.table<SettingsRow>('settings').get(ANDROID_TOOLCHAIN_SETTINGS_KEY)
    const value = row?.value
    return value && typeof value === 'object' ? (value as AndroidToolchainState) : {}
  }
  const saveAndroidToolchainState = async (patch: Partial<AndroidToolchainState>): Promise<void> => {
    if (!domain) throw new HttpError(503, '存储尚未就绪')
    const current = await readAndroidToolchainState()
    const nextValue: AndroidToolchainState = { ...current, ...patch }
    await domain.table<SettingsRow>('settings').put(ANDROID_TOOLCHAIN_SETTINGS_KEY, {
      key: ANDROID_TOOLCHAIN_SETTINGS_KEY,
      value: nextValue,
    })
  }
  const getAndroidToolchain = (): AndroidToolchainService => {
    if (!androidToolchain) {
      androidToolchain = createAndroidToolchainService({
        readState: readAndroidToolchainState,
        saveState: saveAndroidToolchainState,
      })
    }
    return androidToolchain
  }
  /** Android 系统镜像目录（#109）：复用工具链探测结果，任务模型与 #108 一致。 */
  let androidImages: AndroidImagesService | null = null
  const getAndroidImages = (): AndroidImagesService => {
    if (!androidImages) {
      androidImages = createAndroidImagesService({ probe: () => getAndroidToolchain().probe() })
    }
    return androidImages
  }
  /** Android 虚拟设备（#110）：AVD 属本机全局资源，默认 AVD 按测试工作区偏好保存。 */
  let androidAvds: AndroidAvdsService | null = null
  const getAndroidAvds = (): AndroidAvdsService => {
    if (!androidAvds) {
      androidAvds = createAndroidAvdsService({ probe: () => getAndroidToolchain().probe() })
    }
    return androidAvds
  }
  /** Android 模拟器会话（#111）：启动 / 停止 AVD，并把运行中的模拟器并入设备探测。 */
  let androidSessions: AndroidSessionsService | null = null
  const getAndroidSessions = (): AndroidSessionsService => {
    if (!androidSessions) {
      androidSessions = createAndroidSessionsService({
        probe: () => getAndroidToolchain().probe(),
        listAvds: async () => (await getAndroidAvds().list()).avds,
      })
    }
    return androidSessions
  }
  /** Android 设备投屏 / 触控 / 截图（#43）：单链路复用插件自管 adb，截图落在 artifacts 目录。 */
  let androidRemote: AndroidRemoteService | null = null
  const getAndroidRemote = (): AndroidRemoteService => {
    if (!androidRemote) {
      androidRemote = createAndroidRemoteService({
        probe: () => getAndroidToolchain().probe(),
        screenshotDir: () => join(artifactsRoot(), 'android', 'screenshots'),
      })
    }
    return androidRemote
  }
  /** Android scrcpy 高帧率投屏流（#150）。 */
  let androidStream: AndroidStreamService | null = null
  const getAndroidStream = (): AndroidStreamService => {
    if (!androidStream) {
      androidStream = createAndroidStreamService({
        probe: () => getAndroidToolchain().probe(),
      })
    }
    return androidStream
  }
  /** Android APK 安装、URL 下载安装与卸载（#147）。 */
  let androidApps: AndroidAppsService | null = null
  const getAndroidApps = (): AndroidAppsService => {
    if (!androidApps) {
      androidApps = createAndroidAppsService({
        probe: () => getAndroidToolchain().probe(),
      })
    }
    return androidApps
  }
  const ANDROID_DEFAULT_AVD_KEY = 'android-default-avd'
  const readAndroidDefaultAvd = async (workspaceId: string): Promise<string | null> => {
    if (!domain) return null
    const row = await domain.table<SettingsRow>('settings').get(ANDROID_DEFAULT_AVD_KEY)
    const value = row?.value
    if (!value || typeof value !== 'object') return null
    const defaults = (value as { defaults?: unknown }).defaults
    if (!defaults || typeof defaults !== 'object') return null
    const name = (defaults as Record<string, unknown>)[workspaceId]
    return typeof name === 'string' && name ? name : null
  }
  const saveAndroidDefaultAvd = async (workspaceId: string, name: string): Promise<void> => {
    if (!domain) throw new HttpError(503, '存储尚未就绪')
    const row = await domain.table<SettingsRow>('settings').get(ANDROID_DEFAULT_AVD_KEY)
    const previous = row?.value && typeof row.value === 'object' ? (row.value as { defaults?: unknown }) : {}
    const defaults =
      previous.defaults && typeof previous.defaults === 'object'
        ? ({ ...(previous.defaults as Record<string, unknown>), [workspaceId]: name } as Record<string, string>)
        : { [workspaceId]: name }
    await domain.table<SettingsRow>('settings').put(ANDROID_DEFAULT_AVD_KEY, {
      key: ANDROID_DEFAULT_AVD_KEY,
      value: { defaults, updatedAt: nowIso() },
    })
  }
  /** 删除虚拟设备后清理指向它的工作区默认偏好，避免列表头出现已失效的默认项。 */
  const clearAndroidDefaultAvd = async (workspaceId: string, name: string): Promise<void> => {
    if (!domain) return
    const row = await domain.table<SettingsRow>('settings').get(ANDROID_DEFAULT_AVD_KEY)
    if (!row?.value || typeof row.value !== 'object') return
    const defaults = (row.value as { defaults?: unknown }).defaults
    if (!defaults || typeof defaults !== 'object') return
    if ((defaults as Record<string, unknown>)[workspaceId] !== name) return
    const next = { ...(defaults as Record<string, unknown>) }
    delete next[workspaceId]
    await domain.table<SettingsRow>('settings').put(ANDROID_DEFAULT_AVD_KEY, {
      key: ANDROID_DEFAULT_AVD_KEY,
      value: { defaults: next, updatedAt: nowIso() },
    })
  }
  /** 源码目录优先级：手动登记目录 > 当前测试工作区路径 > 插件仓库。 */
  const resolveSourceDir = async (workspaceId: string): Promise<string> => {
    const config = await readSourceConfig()
    if (config.sourceDir) return config.sourceDir
    if (workspaceId !== DEFAULT_PROJECT_ID && ctx.workspaceRegistry?.get) {
      try {
        const workspace = await ctx.workspaceRegistry.get(workspaceId)
        if (workspace?.path) return workspace.path
      } catch {
        /* 工作区已移除时回退到插件仓库 */
      }
    }
    return repoDir()
  }

  const handle = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1')
    const path = url.pathname.replace(/\/+$/, '') || '/'
    const method = req.method ?? 'GET'

    if (path === '/tp/api/health') {
      if (!isLoopback(req)) throw new HttpError(403, '仅允许本机访问')
      const storage = !domain
        ? { state: openError ? 'error' : 'opening', error: openError?.message ?? null, tables: {} }
        : {
            state: 'open' as const,
            domain: domainSpec.name,
            version: domainSpec.version,
            tables: {
              projects: domain.table<Project>('projects').size,
              docs: domain.table<Doc>('docs').size,
              testpoints: domain.table<TestPoint>('testpoints').size,
              cases: domain.table<TestCase>('cases').size,
              functionModules: domain.table<FunctionModule>('functionmodules').size,
              businessRules: domain.table<BusinessRule>('businessrules').size,
              interfaces: domain.table<Interface>('interfaces').size,
              environments: domain.table<Environment>('environments').size,
              scenarios: domain.table<Scenario>('scenarios').size,
              runs: domain.table<Run>('runs').size,
              defects: domain.table<Defect>('defects').size,
              webScripts: domain.table<WebScript>('webscripts').size,
              fixtures: domain.table<Fixture>('fixtures').size,
              suites: domain.table<Suite>('suites').size,
              plans: domain.table<Plan>('plans').size,
              clarifications: domain.table<Clarification>('clarifications').size,
              dbConnections: domain.table<DbConnection>('dbconnections').size,
              sqlSnippets: domain.table<SqlSnippet>('sqlsnippets').size,
              webFlows: domain.table<WebFlow>('webflows').size,
              perfScenarios: domain.table<PerfScenario>('perfscenarios').size,
              perfDatasets: domain.table<PerfDataset>('perfdatasets').size,
              perfPlans: domain.table<PerfPlan>('perfplans').size,
              perfCollectors: domain.table<PerfCollector>('perfcollectors').size,
              devices: domain.table<DeviceRecord>('devices').size,
              appScripts: domain.table<AppScript>('appscripts').size,
              appFlows: domain.table<AppFlow>('appflows').size,
              smoke: domain.table<unknown>('smoke').size,
            },
          }
      send(res, 200, {
        ok: true,
        name,
        version: PLUGIN_VERSION,
        auth: 'loopback',
        storage,
        tools: { count: 0, names: [], mode: 'cli-first', error: null },
        preset: presetState,
        activeRuns: activeRuns.size,
        scheduler: getSchedulerInfo(),
        limits: { maxActiveRuns: MAX_ACTIVE_RUNS },
        hostConflict: hostLock.conflict,
      })
      return
    }

    if (path === '/tp/api/mock' || path.startsWith('/tp/api/mock/')) {
      if (!isLoopback(req)) throw new HttpError(403, 'Mock 服务仅允许本机回环访问')
      res.setHeader('access-control-allow-origin', '*')
      res.setHeader('access-control-allow-methods', 'GET,POST,PUT,PATCH,DELETE,HEAD,OPTIONS')
      res.setHeader('access-control-allow-headers', 'content-type,authorization,x-tp-workspace')
      if (method === 'OPTIONS') {
        res.statusCode = 204
        res.end()
        return
      }
      if (!domain) throw new HttpError(503, '存储尚未就绪，暂无法提供 Mock 服务')
      const rawMockPath = path.slice('/tp/api/mock'.length) || '/'
      const reqWorkspace = (url.searchParams.get('workspace') ?? String(req.headers['x-tp-workspace'] ?? '')).trim()
      const targetWorkspace = reqWorkspace || DEFAULT_PROJECT_ID
      const scoped = createScopedDomain(domain, targetWorkspace)
      const list = await collect(scoped.table<Interface>('interfaces'))
      const matched = matchMockInterface(list, method, rawMockPath)
      if (!matched) {
        send(res, 404, {
          ok: false,
          mock: true,
          error: `未匹配到已登记接口 Mock 契约：${method} ${rawMockPath}`,
        })
        return
      }
      const resolved = resolveMockResponse(matched.iface, matched.pathParams)
      if (resolved.delayMs > 0) {
        await new Promise((done) => setTimeout(done, resolved.delayMs))
      }
      res.setHeader('x-tp-mock', 'true')
      res.setHeader('x-tp-mock-interface', matched.iface.id)
      res.setHeader('x-tp-mock-custom', resolved.custom ? 'true' : 'false')
      res.setHeader('x-tp-mock-delay-ms', String(resolved.delayMs))
      send(res, resolved.status, resolved.payload)
      return
    }

    if (path === '/tp/api/bootstrap') {
      if (!isLoopback(req)) throw new HttpError(403, '仅允许本机访问')
      const secFetchSite = String(req.headers['sec-fetch-site'] ?? '').trim().toLowerCase()
      const secFetchMode = String(req.headers['sec-fetch-mode'] ?? '').trim().toLowerCase()
      const hostHeader = String(req.headers.host ?? '').trim().toLowerCase()
      const matchesLoopbackOrigin = (raw: string | undefined): boolean => {
        const value = String(raw ?? '').trim()
        if (!value) return false
        try {
          const u = new URL(value)
          if (u.protocol !== 'http:' && u.protocol !== 'https:') return false
          const hostname = u.hostname.replace(/^\[|\]$/g, '').toLowerCase()
          if (hostname !== '127.0.0.1' && hostname !== 'localhost' && hostname !== '::1') return false
          return !hostHeader || u.host.toLowerCase() === hostHeader
        } catch {
          return false
        }
      }
      const originHeader = req.headers.origin
      const refererHeader = req.headers.referer
      const hasSameOriginHeader =
        (originHeader ? matchesLoopbackOrigin(originHeader) : false) ||
        (refererHeader ? matchesLoopbackOrigin(refererHeader) : false)
      const originOk =
        (!originHeader || matchesLoopbackOrigin(originHeader)) &&
        (!refererHeader || matchesLoopbackOrigin(refererHeader)) &&
        hasSameOriginHeader
      const canIssueUiNonce =
        !isAiOrCliRequest(req) &&
        secFetchSite === 'same-origin' &&
        secFetchMode === 'cors' &&
        originOk
      send(res, 200, { ok: true, token, ...(canIssueUiNonce ? { uiNonce } : {}) })
      return
    }


    /* ---------- M3：执行证据（截图 / trace）---------- */

    if (path.startsWith('/tp/api/artifacts/')) {
      if (!isLoopback(req)) throw new HttpError(403, '仅允许本机访问')
      const provided = url.searchParams.get('token') ?? String(req.headers['x-tp-token'] ?? '')
      if (provided !== token) throw new HttpError(401, '缺少或无效的本机令牌')
      const rest = path.slice('/tp/api/artifacts/'.length)
      const slash = rest.indexOf('/')
      if (slash <= 0) throw new HttpError(404, '证据文件不存在')
      let file: string | null = null
      try {
        // 优先用运行记录里固化的产物根目录，其次当前设置，最后旧版缓存（#122 返修）。
        const requestProject = resolveActiveProjectId(req, url)
        const paths = await resolveArtifactPaths(requestProject)
        const roots = [paths.root, paths.legacyRoot]
        if (domain) {
          try {
            const record = await createScopedDomain(domain, requestProject)
              .table<Run>('runs')
              .get(decodeURIComponent(rest.slice(0, slash)))
            if (record?.artifactsDir) roots.unshift(record.artifactsDir)
          } catch {
            // 记录读不到时按默认解析继续，不影响证据下载。
          }
        }
        file = resolveArtifact(decodeURIComponent(rest.slice(0, slash)), decodeURIComponent(rest.slice(slash + 1)), roots)
      } catch {
        throw new HttpError(404, '证据文件不存在')
      }
      if (!file) throw new HttpError(404, '证据文件不存在')
      if (file.endsWith('trace.zip')) {
        const rawZip = await readFile(file)
        const cleanZip = sanitizeTraceZipBuffer(rawZip)
        res.writeHead(200, {
          'content-type': 'application/zip',
          'content-length': String(cleanZip.length),
          'cache-control': 'no-store',
        })
        res.end(cleanZip)
        return
      }
      await sendFile(res, file)
      return
    }

    if (method === 'POST' && path === '/tp/api/artifacts/sanitize-traces') {
      if (!isLoopback(req)) throw new HttpError(403, '仅允许本机访问')
      const provided = String(req.headers['x-tp-token'] ?? '')
      if (provided !== token) throw new HttpError(401, '缺少或无效的本机令牌')
      await ready
      const requestProject = resolveActiveProjectId(req, url)
      const paths = await resolveArtifactPaths(requestProject)
      const runsDir = join(paths.root, 'runs')
      let scanned = 0
      let sanitized = 0
      if (existsSync(runsDir)) {
        const entries = await readdir(runsDir, { withFileTypes: true })
        for (const entry of entries) {
          if (!entry.isDirectory()) continue
          const traceFile = join(runsDir, entry.name, 'trace.zip')
          if (!existsSync(traceFile)) continue
          scanned += 1
          try {
            const rawZip = await readFile(traceFile)
            const cleanZip = sanitizeTraceZipBuffer(rawZip)
            if (cleanZip !== rawZip) {
              await writeFile(traceFile, cleanZip)
              sanitized += 1
            }
          } catch {
            /* 单个损坏 trace 不阻塞批量处理 */
          }
        }
      }
      send(res, 200, { ok: true, scanned, sanitized })
      return
    }

    if (!isLoopback(req)) throw new HttpError(403, '仅允许本机访问')
    const isRunSse = method === 'GET' && /^\/tp\/api\/runs\/RUN-\d{3,}\/events$/.test(path)
    const providedToken = isRunSse
      ? (url.searchParams.get('token') ?? String(req.headers['x-tp-token'] ?? ''))
      : String(req.headers['x-tp-token'] ?? '')
    if (providedToken !== token) throw new HttpError(401, '缺少或无效的本机令牌')
    await ready
    if (!domain) throw new HttpError(503, `存储域不可用：${openError?.message ?? '未知错误'}`)

    if (path === '/tp/api/maintenance/consistency') {
      if (method === 'GET') {
        send(res, 200, { ok: true, last: getLastConsistencyReport() })
        return
      }
      if (method === 'POST') {
        const report = await runConsistencyAudit('manual')
        send(res, 200, { ok: true, report })
        return
      }
    }
    const resolvedWorkspace = await resolveRequestWorkspace(req, url)
    const activeProjectId = resolvedWorkspace.projectId
    const requestBatchId = String(req.headers['x-tp-batch-id'] ?? '').trim()
    const requestSkill = String(req.headers['x-tp-skill'] ?? '').trim()
    if (method === 'GET' && path === '/tp/api/whoami') {
      send(res, 200, {
        ok: true,
        version: PLUGIN_VERSION,
        projectId: activeProjectId,
        workspaceTitle: resolvedWorkspace.title,
        workspaceSource: resolvedWorkspace.source,
        actor: isAiOrCliRequest(req) ? 'ai' : 'human',
        cli: isAiOrCliRequest(req),
        pid: process.pid,
      })
      return
    }
    const store = createScopedDomain(domain, activeProjectId)
    const tableOf = <T>(tableName: string): KvTable<T> => store.table<T>(tableName)

    const projects = store.table<Project>('projects')
    const docs = store.table<Doc>('docs')
    const testpoints = store.table<TestPoint>('testpoints')
    const cases = store.table<TestCase>('cases')
    const functionModules = store.table<FunctionModule>('functionmodules')
    const businessRules = store.table<BusinessRule>('businessrules')
    const interfaces = store.table<Interface>('interfaces')
    const environments = store.table<Environment>('environments')
    const webscripts = store.table<WebScript>('webscripts')
    const scenarios = store.table<Scenario>('scenarios')
    const runs = store.table<Run>('runs')
    const fixtures = store.table<Fixture>('fixtures')
    const suites = store.table<Suite>('suites')
    const plans = store.table<Plan>('plans')
    const clarifications = store.table<Clarification>('clarifications')
    const defects = store.table<Defect>('defects')
    const caseSpecs = store.table<CaseSpec>('casespecs')
    const caseSpecSuggestions = store.table<CaseSpecSuggestion>('casespecsuggestions')
    const importRecords = store.table<ImportRecord>('importrecords')
    const generationRecords = store.table<GenerationRecord>('generationrecords')
    const aiGenerations = store.table<AiGeneration>('aigenerations')
    const smoke = store.table<{ id: string; at: string; note: string }>('smoke')

    /**
     * #121 & #169 & #347：记录本轮 AI/CLI 生成结果（按会话或批次累积，覆盖 10 类资产）。
     * 携带 x-tp-session 或经 CLI 通道写入时登记；若携带 x-tp-batch-id 则同步挂入对应 AiWriteBatch.targetIds。
     */
    const recordGenerated = async (
      kind: AiGenerationKind,
      ids: string[],
      meta?: { op?: 'create' | 'update'; model?: string; skill?: string; promptVersion?: string },
    ): Promise<void> => {
      if (ids.length === 0) return
      const at = nowIso()
      if (requestBatchId) {
        try {
          const batchTable = tableOf<AiWriteBatch>('aiwritebatches')
          const batch = await batchTable.get(requestBatchId)
          if (batch && batch.status !== 'reverted') {
            const nextTargets = Array.from(new Set([...(batch.targetIds ?? []), ...ids]))
            await batchTable.put(batch.id, {
              ...batch,
              targetIds: nextTargets,
              status: batch.totalCount > 0 && nextTargets.length >= batch.totalCount ? 'completed' : batch.status,
              updatedAt: at,
            })
          }
        } catch {
          /* 批次追踪失败不阻断资产写入 */
        }
      }
      const rawSession = String(req.headers['x-tp-session'] ?? '').trim()
      const sessionId =
        rawSession ||
        (isAiOrCliRequest(req)
          ? requestBatchId
            ? `batch-${safeStorageKeyPart(requestBatchId)}`
            : `cli-${safeStorageKeyPart(meta?.skill || requestSkill || 'general')}-${at.slice(0, 10)}`
          : '')
      if (!sessionId) return
      const merge = (current: string[]): string[] => Array.from(new Set([...current, ...ids]))

      // 1. 兼容旧 generationrecords（前 3 类资产；key 仅允许 [A-Za-z0-9._-]）
      if (kind === 'rule' || kind === 'point' || kind === 'clarification') {
        const key = `GEN-${safeStorageKeyPart(sessionId)}`
        const existing = (await generationRecords.get(key)) ?? null
        const record: GenerationRecord = existing
          ? {
              ...existing,
              ruleIds: kind === 'rule' ? merge(existing.ruleIds) : existing.ruleIds,
              pointIds: kind === 'point' ? merge(existing.pointIds) : existing.pointIds,
              clarificationIds: kind === 'clarification' ? merge(existing.clarificationIds) : existing.clarificationIds,
              updatedAt: at,
            }
          : {
              id: key,
              projectId: activeProjectId,
              sessionId,
              ruleIds: kind === 'rule' ? ids : [],
              pointIds: kind === 'point' ? ids : [],
              clarificationIds: kind === 'clarification' ? ids : [],
              createdAt: at,
              updatedAt: at,
            }
        await generationRecords.put(key, record)
      }

      // 2. 统一写入 aigenerations（10 类资产统一审阅闭环）
      const existingAll = await collect(aiGenerations)
      const matched = existingAll.find((g) => g.sessionId === sessionId && g.kind === kind) ?? null
      const op = meta?.op ?? 'create'
      if (matched) {
        const existingIds = new Set(matched.items.map((i) => i.assetId))
        const appended = ids
          .filter((assetId) => !existingIds.has(assetId))
          .map((assetId) => ({ assetType: kind, assetId, op, status: 'draft' as const }))
        if (appended.length > 0) {
          await aiGenerations.put(matched.id, {
            ...matched,
            items: [...matched.items, ...appended],
            updatedAt: at,
          })
        }
      } else {
        const aigenId = await nextEntityId(store, DEFAULT_PROJECT_ID, 'aigen')
        await aiGenerations.put(aigenId, {
          id: aigenId,
          projectId: activeProjectId,
          sessionId,
          kind,
          items: ids.map((assetId) => ({ assetType: kind, assetId, op, status: 'draft' as const })),
          model: meta?.model ?? String(req.headers['x-tp-model'] ?? ''),
          skill: meta?.skill ?? String(req.headers['x-tp-skill'] ?? ''),
          promptVersion: meta?.promptVersion ?? '',
          createdAt: at,
          updatedAt: at,
        })
      }
    }

    /** 汇总一条生成记录里各类资产的最新状态，供页面横幅展示「待确认」实时值。 */
    const describeGeneration = async (record: GenerationRecord): Promise<{ pending: { rules: number; points: number; clarifications: number }; total: number }> => {
      const [ruleRows, pointRows, clarificationRows] = await Promise.all([
        Promise.all(record.ruleIds.map((id) => businessRules.get(id))),
        Promise.all(record.pointIds.map((id) => testpoints.get(id))),
        Promise.all(record.clarificationIds.map((id) => clarifications.get(id))),
      ])
      const pending = {
        rules: ruleRows.filter((item) => item && item.status === 'draft').length,
        points: pointRows.filter((item) => item && item.status === 'draft').length,
        clarifications: clarificationRows.filter((item) => item && item.status === 'open').length,
      }
      return { pending, total: record.ruleIds.length + record.pointIds.length + record.clarificationIds.length }
    }

    const idMatch = (base: string): string | null => {
      if (!path.startsWith(`${base}/`)) return null
      const rest = path.slice(base.length + 1)
      return rest.length > 0 && !rest.includes('/') ? decodeURIComponent(rest) : null
    }

    /** 执行一次接口并落 Run（调试 / 数据驱动共用）。 */
    const runInterfaceAttempt = async (options: {
      iface: Interface | null
      env: Environment | null
      variables?: Record<string, string>
      method?: string
      url?: string
      headers?: Record<string, string>
      replaceHeaders?: boolean
      body?: string | null
      contentType?: string
      formData?: FormField[]
      assertions?: Assertion[]
      extracts?: ExtractRule[]
      timeoutMs?: number
      dataRow?: { name: string; index: number } | null
    }): Promise<{ run: Run; outcome: Awaited<ReturnType<typeof executeApi>> }> => {
      const data = options
      const iface = data.iface
      const env = data.env
      let urlText = data.url
      if (!urlText) {
        if (!iface) throw new HttpError(422, '缺少 url：未选择接口时必须给完整 URL')
        if (!env) throw new HttpError(422, '缺少 url：未选择环境时无法拼接接口路径，请直接给完整 URL')
        urlText = joinUrl(env.baseUrl, iface.path)
      }
      const variables: Record<string, string> = {}
      for (const item of env?.variables ?? []) variables[item.key] = item.value
      Object.assign(variables, data.variables ?? {})
      urlText = substitutePathParams(substituteOrHttpError(urlText, variables), variables)
      const headers: Record<string, string> = data.replaceHeaders
        ? { ...(data.headers ?? {}) }
        : { ...(iface?.headers ?? {}), ...(data.headers ?? {}) }
      for (const key of Object.keys(headers)) headers[key] = substituteOrHttpError(headers[key], variables)
      applyEnvironmentAuth(env, headers, variables)
      const definedBody = data.body === undefined ? (iface?.body?.trim() ? iface.body : null) : data.body
      const body = definedBody === null ? null : substituteOrHttpError(definedBody, variables)
      const method = (data.method ?? iface?.method ?? 'GET').toUpperCase()
      const assertions = data.assertions ?? iface?.assertions ?? []
      const extracts = data.extracts ?? iface?.extracts ?? []
      const contentType = data.contentType ?? iface?.contentType ?? 'application/json'
      const formData = data.formData ?? iface?.formData ?? []
      // #122 返修：开跑前确认产物根目录可写，避免跑完才发现证据丢失。
      const artifactRoot = await resolveArtifactPaths(activeProjectId)
        .then((paths) => paths.root)
        .catch(() => artifactsRoot())
      try {
        await probeWritableDir(artifactRoot)
      } catch (error) {
        throw new HttpError(422, toErrorMessage(error))
      }
      const startedAt = nowIso()
      if (!domain) throw new HttpError(503, '测试资产存储尚未就绪，请稍后重试')
      const wsSec = await getWorkspaceSecurityConfig(domain, activeProjectId)
      const { outcome } = await executeWithRetry(
        {
          method,
          url: urlText,
          headers,
          body,
          contentType,
          formData,
          assertions,
          extracts,
          timeoutMs: data.timeoutMs,
          allowlist: wsSec.allowlist,
        },
        iface?.retry,
      )
      const finishedAt = nowIso()
      const runId = await nextEntityId(store, DEFAULT_PROJECT_ID, 'run')
      const runStatus: Run['status'] = outcome.ok ? 'passed' : outcome.error && outcome.status === null ? 'error' : 'failed'
      const secrets = (env?.variables ?? []).filter((item) => item.secret).map((item) => item.value)
      // 二进制响应（图片/视频/PDF 等）落盘为运行产物，供页面内联预览或下载。
      const artifacts: string[] = []
      if (outcome.binary) {
        try {
          const artifactDir = await prepareArtifactDir(artifactRoot, 'runs', runId)
          await writeFile(join(artifactDir, 'response.bin'), outcome.binary.data, { mode: 0o600 })
          artifacts.push('response.bin')
        } catch {
          // 产物落盘失败不影响运行结果（含目录越界被拒绝的情况），正文仍保留二进制占位说明。
        }
      }
      const run: Run = {
        id: runId,
        projectId: activeProjectId,
        kind: 'debug',
        artifactsDir: artifactRoot,
        interfaceId: data.iface?.id ?? null,
        environmentId: data.env?.id ?? null,
        dataRow: data.dataRow ?? null,
        request: {
          method: method as Run['request']['method'],
          url: redactText(urlText, secrets) ?? urlText,
          headers: redactHeaders(headers, secrets),
          body: redactText(body, secrets),
        },
        response:
          outcome.status === null
            ? null
            : { status: outcome.status, ms: outcome.ms, bodyPreview: redactText(outcome.bodyPreview, secrets) ?? '' },
        assertions: redactAssertions(outcome.assertions, secrets),
        extracted: redactExtracted(outcome.extracted, secrets),
        steps: [],
        artifacts,
        defectId: null,
        analysis: null,
        status: runStatus,
        error: redactText(outcome.error, secrets),
        errorDetail: redactText(outcome.errorDetail, secrets),
        startedAt,
        finishedAt,
        createdAt: startedAt,
        updatedAt: finishedAt,
        createdBy: 'human',
      }
      await runs.put(runId, run)
      try {
        await writeRunLog(artifactRoot, runId, run)
      } catch {
        /* 产物目录不可写时保持运行结果可用 */
      }
      const safeOutcome = {
        ...outcome,
        responseHeaders: redactHeaders(outcome.responseHeaders, secrets),
        bodyPreview: redactText(outcome.bodyPreview, secrets) ?? '',
        assertions: run.assertions,
        extracted: run.extracted,
        error: run.error,
        errorDetail: run.errorDetail ?? null,
      }
      return { run, outcome: safeOutcome }
    }

    if (method === 'GET' && path === '/tp/api') {
      send(res, 200, {
        ok: true,
        routes: [
          'GET /tp/api/health',
          'GET|POST /tp/api/maintenance/consistency',
          'GET /tp/api/bootstrap',
          'GET /tp/api/overview',
          'POST /tp/api/ai/chat',
          'GET /tp/api/source/overview',
          'PATCH /tp/api/source/config',
          'POST /tp/api/source/baseline',
          'POST /tp/api/source/analyze',
          'GET|POST /tp/api/experiences',
          'GET|PATCH|DELETE /tp/api/experiences/:id',
          'GET /tp/api/coverage/requirements',
          'GET /tp/api/audit',
          'POST /tp/api/environments/import',
          'POST /tp/api/environments/:id/rotate-secret',
          'GET|POST /tp/api/projects',
          'GET|PUT /tp/api/workspace-registry',
          'GET|POST /tp/api/docs',
          'POST /tp/api/docs/import',
          'POST /tp/api/docs/:id/normalize',
          'POST /tp/api/docs/:id/normalize/confirm',
          'GET|PATCH|DELETE /tp/api/docs/:id',
          'GET|POST /tp/api/testpoints',
          'PATCH /tp/api/testpoints/:id',
          'GET|POST /tp/api/cases',
          'PATCH|DELETE /tp/api/cases/:id',
          'GET|POST /tp/api/function-modules',
          'PATCH /tp/api/function-modules/:id',
          'GET|POST /tp/api/business-rules',
          'PATCH /tp/api/business-rules/:id',
          'GET|PATCH /tp/api/settings',
          'GET|POST /tp/api/interfaces',
          'POST /tp/api/uploads',
          'POST /tp/api/interfaces/import',
          'GET|PATCH|DELETE /tp/api/interfaces/:id',
          'GET /tp/api/dependencies',
          'POST /tp/api/dependencies/mappings',
          'DELETE /tp/api/dependencies/mappings/:id',
          'PATCH /tp/api/testpoints/bulk',
          'PATCH /tp/api/cases/bulk',
          'POST /tp/api/cases/restore',
          'GET|POST /tp/api/case-specs',
          'GET|PATCH /tp/api/case-specs/:id',
          'POST /tp/api/case-specs/:id/confirm',
          'POST /tp/api/case-specs/parse',
          'POST /tp/api/case-specs/:id/regenerate',
          'GET /tp/api/case-spec-suggestions',
          'POST /tp/api/case-spec-suggestions/apply',
          'POST /tp/api/case-spec-suggestions/:id/retry',
          'POST /tp/api/newman/import',
          'GET|POST /tp/api/environments',
          'PATCH /tp/api/environments/:id',
          'POST /tp/api/execute',
          'POST /tp/api/execute/data-driven',
          'GET|POST /tp/api/scenarios',
          'GET|PATCH|DELETE /tp/api/scenarios/:id',
          'POST /tp/api/scenarios/:id/execute',
          'GET /tp/api/runs',
          'POST /tp/api/runs/batch-delete',
          'GET /tp/api/reports/summary?days=&format=md|json|html',
          'GET|DELETE /tp/api/runs/:id',
          'GET /tp/api/runs/:id/report?format=md|json|html|pdf',
          'POST /tp/api/runs/:id/analyze',
          'POST /tp/api/runs/:id/cancel',
          'GET|POST /tp/api/fixtures',
          'PATCH /tp/api/fixtures/:id',
          'DELETE /tp/api/fixtures/:id',
          'GET|POST /tp/api/suites',
          'PATCH|DELETE /tp/api/suites/:id',
          'POST /tp/api/suites/:id/run',
          'GET|POST /tp/api/plans',
          'PATCH|DELETE /tp/api/plans/:id',
          'POST /tp/api/plans/:id/run',
          'GET|POST /tp/api/clarifications',
          'PATCH /tp/api/clarifications/:id',
          'GET|POST /tp/api/defects',
          'GET /tp/api/defects/export',
          'GET /tp/api/assets/export',
          'PATCH|DELETE /tp/api/defects/:id',
          'GET|POST /tp/api/webscripts',
          'GET|PATCH /tp/api/webscripts/:id',
          'POST /tp/api/webscripts/:id/execute',
          'GET /tp/api/artifacts/:runId/*',
          'GET|POST /tp/api/db/connections',
          'POST /tp/api/db/connections/test',
          'DELETE /tp/api/db/connections/:id',
          'GET /tp/api/db/connections/:id/tables',
          'GET /tp/api/db/connections/:id/tables/:table',
          'POST /tp/api/db/query',
          'GET|POST /tp/api/sqlsnippets',
          'GET|PATCH|DELETE /tp/api/sqlsnippets/:id',
          'GET|POST /tp/api/weflows',
          'GET|PATCH|DELETE /tp/api/weflows/:id',
          'GET|POST /tp/api/perf/scenarios',
          'GET|PATCH|DELETE /tp/api/perf/scenarios/:id',
          'POST /tp/api/perf/scenarios/:id/run',
          'GET|POST /tp/api/perf/datasets',
          'GET|PATCH|DELETE /tp/api/perf/datasets/:id',
          'GET|POST /tp/api/perf/plans',
          'GET|PATCH|DELETE /tp/api/perf/plans/:id',
          'POST /tp/api/perf/plans/:id/run',
          'GET|POST /tp/api/perf/collectors',
          'GET|PATCH|DELETE /tp/api/perf/collectors/:id',
          'POST /tp/api/perf/collectors/:id/query',
          'POST /tp/api/perf/collectors/:id/test',
          'GET|POST /tp/api/devices',
          'GET /tp/api/devices/detect',
          'GET|PATCH|DELETE /tp/api/devices/:id',
          'GET /tp/api/android/toolchain',
          'POST /tp/api/android/toolchain/preferences',
          'POST /tp/api/android/sdk/bootstrap',
          'GET /tp/api/android/images',
          'POST /tp/api/android/images/:id/install',
          'DELETE /tp/api/android/images/:id',
          'GET|POST /tp/api/android/avds',
          'PATCH|DELETE /tp/api/android/avds/:name',
          'POST /tp/api/android/avds/:name/default',
          'POST /tp/api/android/avds/:name/start',
          'POST /tp/api/android/avds/:name/stop',
          'GET /tp/api/android/sessions',
          'GET /tp/api/android/sessions/:name/log',
          'GET /tp/api/android/screen',
          'POST /tp/api/android/input',
          'POST /tp/api/android/screenshot',
          'POST /tp/api/android/apps/install',
          'POST /tp/api/android/apps/uninstall',
          'GET /tp/api/android/device-profiles',
          'GET /tp/api/android/jobs/:id',
          'POST /tp/api/android/jobs/:id/cancel',
          'GET|POST /tp/api/appscripts',
          'GET|PATCH|DELETE /tp/api/appscripts/:id',
          'GET|POST /tp/api/appflows',
          'GET|PATCH|DELETE /tp/api/appflows/:id',
          'POST /tp/api/smoke',
        ],
      })
      return
    }


    const rc: RouteContext = {
      req,
      res,
      url,
      path,
      method,
      token,
      activeProjectId,
      domain,
      store,
      ctx: ctx as RouteContext["ctx"],
      activeRuns,
      maxActiveRuns: MAX_ACTIVE_RUNS,
      idMatch,
      tableOf,
      tables: {
        projects,
        docs,
        testpoints,
        cases,
        functionModules,
        businessRules,
        interfaces,
        environments,
        webscripts,
        scenarios,
        runs,
        fixtures,
        suites,
        plans,
        clarifications,
        defects,
        caseSpecs,
        caseSpecSuggestions,
        importRecords,
        generationRecords,
        smoke,
      },
      services: {
        credentialName,
        describeEnvironment,
        resolveEnvironment,
        formatLlmFailure,
        callModelForJson,
        analyzeRun,
        resolveTeamCaseSpec,
        generateCasesForInterface,
        generateCasesForScenario,
        scenarioWithFixture,
        createDbAssertRunner,
        executeScenarioAndRecord,
        runInterfaceAttempt,
        writeAudit: (action: string, target: string, detail = '', workspaceId?: string) =>
          writeAudit(action, target, detail, workspaceId ?? activeProjectId, {
            actor: isAiOrCliRequest(req) ? 'ai' : 'human',
            batchId: requestBatchId || null,
          }),
        applyEnvironmentVariables,
        collectUnresolvedPlaceholders,
        validatePerfHeaders,
        validatePerfBody,
        assertPerfEnvironment,
        runPerfScenarioShared,
        runSuiteScenariosShared,
        runSuiteWebScriptsShared,
        schedulePlan,
        clearPlanTimer,
        planNextRunAt,
        planScheduleError,
        schedulePerfPlan,
        clearPerfPlanTimer,
        perfPlanNextRunAt,
        perfPlanScheduleError,
        readSourceConfig,
        saveSourceConfig,
        resolveSourceDir,
        readRunsConfig,
        saveRunsConfig,
        resolveArtifactPaths,
        normalizeArtifactsDir,
        describeRunArtifacts,
        revealInFileManager,
        readAndroidToolchainState,
        saveAndroidToolchainState,
        getAndroidToolchain,
        getAndroidImages,
        getAndroidAvds,
        getAndroidSessions,
        getAndroidRemote,
        getAndroidStream,
        getAndroidApps,
        readAndroidDefaultAvd,
        saveAndroidDefaultAvd,
        clearAndroidDefaultAvd,
        recordGenerated,
        describeGeneration,
      },
    }

    const routeHandlers = [
      handleSecurityRoutes,
      handleFunctionalRoutes,
      handleApiRoutes,
      handleDbRoutes,
      handlePerfRoutes,
      handleAppRoutes,
      handleWebRoutes,
      handleRunsRoutes,
    ]
    for (const handler of routeHandlers) {
      if (await handler(rc)) return
    }

    throw new HttpError(404, `无此路由：${method} ${path}`)
  }

  const dispose = ctx.webServer.register({
    kind: 'prefix',
    path: '/tp/api',
    handler: async (req: IncomingMessage, res: ServerResponse) => {
      try {
        await ready
        syncCliRuntime()
        await handle(req, res)
      } catch (error) {
        const status = error instanceof HttpError ? error.status : 500
        const described = error instanceof HttpError
          ? { message: error.message, detail: error.detail ?? null }
          : describeHostError(error, { fallback: '服务内部异常，请稍后重试' })
        send(res, status, {
          ok: false,
          error: described.message,
          ...(described.detail ? { detail: described.detail } : {}),
          ...(error instanceof HttpError && error.code ? { code: error.code } : {}),
        })
      }
    },
  })
  ctx.effect(() => dispose)
  ctx.effect(() => () => {
    if (consistencyTimer) clearInterval(consistencyTimer)
    consistencyTimer = null
    if (getActiveUiNonce() === uiNonce) setActiveUiNonce(null)
    cleanupCliRuntime()
    releaseHostLock()
  })
}

export { isResolvedIpAllowed } from "../shared/target-url.js"
export { parseAndroidUiHierarchyXml } from "./android/ui-tree.js"
export { migrateLegacyScopedSettingKeys } from "./core/http.js"
export { ensureCliShims } from "./core/cli-runtime.js"
