/**
 * dsh-testpilot host 入口（装配、生命周期与 HTTP 分发）。
 * 业务逻辑拆分在 ./services/* 与 ./routes/*。
 */

import { randomBytes, timingSafeEqual } from 'node:crypto'
import { join } from 'node:path'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { toErrorMessage } from '../shared/utils.js'
import { domainSpec } from './domain.js'
import { describeHostError } from './errors.js'
import { redactText } from './redact.js'
import { cleanupStaleWebJobs, pluginRoot } from './web.js'
import { cleanupCliRuntime, ensureCliShims, publishCliRuntime } from './core/cli-runtime.js'
import { createAiService } from './core/ai-service.js'
import { createArtifactService } from './core/artifacts.js'
import { createConsistencyAuditor } from './core/consistency.js'
import { acquireHostLock, releaseHostLock } from './core/host-lock.js'
import {
  applyEnvironmentVariables,
  collectUnresolvedPlaceholders,
  createPerfService,
  validatePerfBody,
  validatePerfHeaders,
} from './core/perf-service.js'
import { createSchedulers } from './core/scheduler.js'
import { verifyPerfPlanBinding, verifyPlanBinding } from './core/credentials.js'
import {
  DEFAULT_PROJECT_ID,
  HttpError,
  PLUGIN_VERSION,
  getActiveUiNonce,
  isAiOrCliRequest,
  isLoopback,
  migrateLegacyScopedSettingKeys,
  send,
  setActiveUiNonce,
  type WorkspaceRegistryLike,
} from './core/http.js'
import {
  createScopedDomain,
  ensureDefaultProject,
  migrateLegacyCaseSteps,
  migrateLegacyDefaultWorkspaceMap,
  migrateRenamedData,
  resolveActiveProjectId,
  wrapValidatedDomain,
  type Domain,
  type DomainFacility,
  type KvTable,
} from './core/storage.js'
import { clearAllRunEventChannels } from './core/run-events.js'
import type { AgentDefaultModelFacility, LlmFacility, RouteContext } from './core/route-context.js'
import { createAndroidServices } from './services/android-services.js'
import { createAuditWriter, createSourceConfigService } from './services/audit-and-source.js'
import {
  buildRouteContext,
  probeTestModePreset,
  resolveRequestWorkspace,
  type PresetFacility,
  type PresetProbeState,
} from './services/context-builder.js'
import { createDbAssertRunnerFactory } from './services/db-assert.js'
import { createEnvironmentSecretsService } from './services/environment-secrets.js'
import { TP_API_ROUTE_CATALOG } from './services/route-list.js'
import { createScenarioRunnerService } from './services/scenario-runner.js'
import { handleFunctionalRoutes } from './routes/functional.js'
import { handleSecurityRoutes } from './routes/security.js'
import { handleApiRoutes } from './routes/api.js'
import { handleDbRoutes } from './routes/db.js'
import { handlePerfRoutes } from './routes/perf.js'
import { handleAppRoutes } from './routes/app.js'
import { handleSystemRoutes } from './routes/system.js'
import { handleWebRoutes } from './routes/web.js'
import { handleRunsRoutes } from './routes/runs.js'

export { cronNext } from './core/cron.js'

export const name = 'testpilot'
export const inject = [
  'webServer',
  'storageDomain',
  'tools',
  'agentPresets',
  'llm',
  'agentDefaultModel',
  'subprocess',
  'credentials',
  'workspaceRegistry',
]

const MAX_ACTIVE_RUNS = 3
const ROUTE_HANDLERS = [
  handleSecurityRoutes,
  handleFunctionalRoutes,
  handleApiRoutes,
  handleDbRoutes,
  handlePerfRoutes,
  handleAppRoutes,
  handleWebRoutes,
  handleRunsRoutes,
]

export function apply(ctx: {
  webServer: { register(route: unknown): () => void; getOrigin?(): string }
  storageDomain: DomainFacility
  tools?: { register(definition: unknown, options?: unknown): () => void }
  agentPresets?: PresetFacility
  llm?: LlmFacility
  agentDefaultModel?: AgentDefaultModelFacility
  subprocess?: { resolveExecutable(command: string): Promise<string>; spawn(spec: unknown): unknown }
  credentials?: {
    resolve(ref: string): Promise<{ value: string; source?: string } | undefined>
    describe(ref: string): Promise<{ configured: boolean; masked?: string | null }>
    set(ref: string, value: string): Promise<void>
    unset(ref: string): Promise<void>
  }
  workspaceRegistry?: WorkspaceRegistryLike
  effect(fn: () => void | (() => void)): void
}): void {
  const token = randomBytes(24).toString('hex')
  const uiNonce = randomBytes(24).toString('hex')
  setActiveUiNonce(uiNonce)
  const hostLock = acquireHostLock(`host-${process.pid}`)
  if (hostLock.conflict) {
    console.warn(
      `[dsh-testpilot] 检测到另一宿主进程正在运行（PID=${hostLock.conflict.pid}，启动于 ${hostLock.conflict.startedAt || '未知'}），建议仅保留单个宿主实例。`,
    )
  }

  let domain: Domain | null = null
  let consistencyTimer: ReturnType<typeof setInterval> | null = null
  let openError: Error | null = null
  let legacyDefaultWorkspaceId: string | null = null
  const getDomain = (): Domain | null => domain
  const tableOf = <T>(tableName: string): KvTable<T> => {
    if (!domain) throw new HttpError(503, '测试资产存储尚未就绪')
    return domain.table<T>(tableName)
  }
  const activeRuns = new Map<string, AbortController>()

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

  const envSecrets = createEnvironmentSecretsService({ credentials: ctx.credentials })
  const aiService = createAiService({ getDomain, llm: ctx.llm, agentDefaultModel: ctx.agentDefaultModel })
  const artifactService = createArtifactService({ getDomain, workspaceRegistry: ctx.workspaceRegistry })
  const sourceService = createSourceConfigService({ getDomain, workspaceRegistry: ctx.workspaceRegistry })
  const androidServices = createAndroidServices(getDomain)
  const writeAudit = createAuditWriter(getDomain)
  const createDbAssertRunner = createDbAssertRunnerFactory({ getDomain, credentials: ctx.credentials })
  const { runConsistencyAudit, getLastReport: getLastConsistencyReport } = createConsistencyAuditor({
    tableOf,
    activeRuns,
  })
  const perfService = createPerfService({
    getDomain,
    tableOf,
    resolveEnvironment: envSecrets.resolveEnvironment,
    resolveArtifactPaths: (workspaceId) => artifactService.resolveArtifactPaths(workspaceId),
  })
  const scenarioRunner = createScenarioRunnerService({
    getDomain,
    tableOf,
    resolveEnvironment: envSecrets.resolveEnvironment,
    resolveArtifactPaths: (workspaceId) => artifactService.resolveArtifactPaths(workspaceId),
    createDbAssertRunner,
    origin,
    token,
  })
  const schedulers = createSchedulers({
    getDomain,
    tableOf,
    runSuiteScenariosShared: scenarioRunner.runSuiteScenariosShared,
    runSuiteWebScriptsShared: scenarioRunner.runSuiteWebScriptsShared,
    runAppSuiteScripts: async (suite, opts) => {
      const baseUrl = origin()
      if (!baseUrl) throw new HttpError(503, '宿主服务地址尚未就绪，稍后重试')
      const results: Array<{ scriptId: string; runId: string; status: string; error?: string | null }> = []
      for (const scriptId of suite.appScriptIds) {
        const response = await fetch(`${baseUrl}/tp/api/appscripts/${encodeURIComponent(scriptId)}/run`, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'x-tp-token': token,
            'x-tp-workspace': suite.projectId,
          },
          body: JSON.stringify({
            deviceId: opts.deviceId,
            appProfileId: opts.appProfileId,
            credentialId: opts.credentialId,
            timeoutMs: opts.timeoutMs,
          }),
          signal: AbortSignal.timeout(Math.max(30_000, (opts.timeoutMs ?? 120_000) + 30_000)),
        })
        const data = (await response.json().catch(() => ({}))) as {
          error?: string
          run?: { id: string; status: string; error?: string | null }
        }
        if (!response.ok || !data.run)
          throw new HttpError(response.status >= 400 ? response.status : 502, data.error ?? 'APP 用例执行失败')
        results.push({ scriptId, runId: data.run.id, status: data.run.status, error: data.run.error ?? null })
      }
      return results
    },
    runPerfScenarioShared: perfService.runPerfScenarioShared,
    verifyPlanAuth: async (plan) => {
      if (!domain) return { ok: false, reason: '存储域未就绪' }
      const pid = plan.projectId || DEFAULT_PROJECT_ID
      return verifyPlanBinding(domain, (tbl) => createScopedDomain(domain!, pid).table(tbl), pid, plan)
    },
    verifyPerfPlanAuth: async (plan) => {
      if (!domain) return { ok: false, reason: '存储域未就绪' }
      const pid = plan.projectId || DEFAULT_PROJECT_ID
      return verifyPerfPlanBinding(domain, (tbl) => createScopedDomain(domain!, pid).table(tbl), pid, plan)
    },
  })

  const presetState: PresetProbeState = { state: 'pending', error: null }
  const ready = (async () => {
    try {
      const rawDomain = await ctx.storageDomain.open(domainSpec)
      await ensureDefaultProject(rawDomain)
      await migrateLegacyScopedSettingKeys(rawDomain)
      await migrateRenamedData(rawDomain, ctx.credentials)
      await migrateLegacyCaseSteps(rawDomain)
      legacyDefaultWorkspaceId = await migrateLegacyDefaultWorkspaceMap(rawDomain, ctx.workspaceRegistry)
      domain = wrapValidatedDomain(rawDomain)
      await schedulers.startScheduler()
      void cleanupStaleWebJobs().catch((err) => {
        const msg = toErrorMessage(err)
        console.warn('[dsh-testpilot] cleanupStaleWebJobs 失败:', redactText(msg) ?? msg)
      })
      void runConsistencyAudit('startup').catch((err) => {
        const msg = toErrorMessage(err)
        console.warn('[dsh-testpilot] 启动一致性审计失败:', redactText(msg) ?? msg)
      })
      syncCliRuntime()
      if (!publishedCliOrigin) {
        void (async () => {
          for (let attempt = 0; attempt < 20 && !publishedCliOrigin; attempt += 1) {
            await new Promise((resolve) => setTimeout(resolve, 150))
            syncCliRuntime()
          }
        })()
      }
      consistencyTimer = setInterval(
        () => {
          void runConsistencyAudit('scheduled').catch((err) => {
            const msg = toErrorMessage(err)
            console.warn('[dsh-testpilot] 定时一致性审计失败:', redactText(msg) ?? msg)
          })
        },
        6 * 60 * 60 * 1000,
      )
      consistencyTimer.unref?.()
    } catch (error) {
      openError = error instanceof Error ? error : new Error(String(error))
    }
    await probeTestModePreset(ctx.agentPresets, presetState)
  })()

  ctx.effect(() => () => {
    for (const controller of activeRuns.values()) controller.abort()
    activeRuns.clear()
    schedulers.clearAllTimers()
    clearAllRunEventChannels()
    void domain?.close?.()
  })

  const handle = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1')
    const path = url.pathname.replace(/\/+$/, '') || '/'
    const method = req.method ?? 'GET'

    if (
      await handleSystemRoutes(req, res, url, path, method, {
        name,
        pluginVersion: PLUGIN_VERSION,
        token,
        uiNonce,
        domainSpec,
        getDomain,
        getOpenError: () => openError,
        ready,
        presetState,
        activeRunsSize: () => activeRuns.size,
        maxActiveRuns: MAX_ACTIVE_RUNS,
        getSchedulerInfo: schedulers.getSchedulerInfo,
        hostConflict: hostLock.conflict,
        resolveActiveProjectId: (r, u) => resolveActiveProjectId(r, u, legacyDefaultWorkspaceId),
        resolveArtifactPaths: artifactService.resolveArtifactPaths,
      })
    )
      return

    if (!isLoopback(req)) throw new HttpError(403, '仅允许本机访问')
    const isRunSse = method === 'GET' && /^\/tp\/api\/runs\/RUN-\d{3,}\/events$/.test(path)
    const providedToken = isRunSse
      ? (url.searchParams.get('token') ?? String(req.headers['x-tp-token'] ?? ''))
      : String(req.headers['x-tp-token'] ?? '')
    if (providedToken !== token) throw new HttpError(401, '缺少或无效的本机令牌')
    await ready
    if (!domain) throw new HttpError(503, `存储域不可用：${openError?.message ?? '未知错误'}`)

    if (path === '/tp/api/maintenance/consistency') {
      if (method === 'GET') return send(res, 200, { ok: true, last: getLastConsistencyReport() })
      if (method === 'POST') return send(res, 200, { ok: true, report: await runConsistencyAudit('manual') })
    }
    if (method === 'GET' && path === '/tp/api') return send(res, 200, { ok: true, routes: TP_API_ROUTE_CATALOG })

    const resolvedWorkspace = await resolveRequestWorkspace(req, url, ctx.workspaceRegistry, legacyDefaultWorkspaceId)
    if (method === 'GET' && path === '/tp/api/whoami') {
      return send(res, 200, {
        ok: true,
        version: PLUGIN_VERSION,
        projectId: resolvedWorkspace.projectId,
        workspaceTitle: resolvedWorkspace.title,
        workspaceSource: resolvedWorkspace.source,
        actor: isAiOrCliRequest(req) ? 'ai' : 'human',
        cli: isAiOrCliRequest(req),
        pid: process.pid,
      })
    }

    const rc = buildRouteContext({
      req,
      res,
      url,
      path,
      method,
      token,
      activeProjectId: resolvedWorkspace.projectId,
      requestBatchId: String(req.headers['x-tp-batch-id'] ?? '').trim(),
      requestSkill: String(req.headers['x-tp-skill'] ?? '').trim(),
      domain,
      ctx: ctx as RouteContext['ctx'],
      activeRuns,
      maxActiveRuns: MAX_ACTIVE_RUNS,
      envSecrets,
      aiService,
      scenarioRunner,
      createDbAssertRunner,
      writeAudit,
      perfHelpers: { applyEnvironmentVariables, collectUnresolvedPlaceholders, validatePerfHeaders, validatePerfBody },
      perfService,
      schedulers,
      sourceService,
      artifactService,
      androidServices,
    })

    for (const handler of ROUTE_HANDLERS) {
      if (await handler(rc)) return
    }
    throw new HttpError(404, `无此路由：${method} ${path}`)
  }

  const matchesHostToken = (candidate: string | undefined): boolean =>
    typeof candidate === 'string' &&
    candidate.length === token.length &&
    timingSafeEqual(Buffer.from(candidate), Buffer.from(token))

  const dispose = ctx.webServer.register({
    kind: 'prefix',
    path: '/tp/api',
    auth: (request: {
      headers: Headers | Readonly<Record<string, string | readonly string[] | undefined>>
      url: URL
    }): 'anonymous' | 'required' => {
      const pathname = request.url.pathname.replace(/\/+$/, '') || '/'
      if (pathname === '/tp/api/bootstrap') return 'required'
      if (pathname === '/tp/api/mock' || pathname.startsWith('/tp/api/mock/')) return 'anonymous'
      const rawHeader =
        request.headers instanceof Headers ? request.headers.get('x-tp-token') : request.headers['x-tp-token']
      if (matchesHostToken(Array.isArray(rawHeader) ? rawHeader[0] : rawHeader)) return 'anonymous'
      if (
        pathname.startsWith('/tp/api/artifacts/') &&
        matchesHostToken(request.url.searchParams.get('token') ?? undefined)
      )
        return 'anonymous'
      return 'required'
    },
    handler: async (req: IncomingMessage, res: ServerResponse) => {
      try {
        await ready
        syncCliRuntime()
        await handle(req, res)
      } catch (error) {
        const status = error instanceof HttpError ? error.status : 500
        const described =
          error instanceof HttpError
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
    releaseHostLock(hostLock.lockPath)
  })
}

export { isResolvedIpAllowed } from '../shared/target-url.js'
export { parseAndroidUiHierarchyXml } from './android/ui-tree.js'
export {
  checkTargetUrlStrict,
  migrateLegacyScopedSettingKeys,
  readWorkspaceDirectory,
  setActiveUiNonce,
} from './core/http.js'
export { createRouter, defineRoute } from './core/router.js'
export { ensureCliShims } from './core/cli-runtime.js'
export { migrateLegacyDefaultWorkspaceMap, wrapValidatedDomain } from './core/storage.js'
export {
  DOMAIN_SPEC_TABLES,
  ENTITY_PREFIX_MAP,
  GLOBAL_UNSCOPED_TABLES,
  LOOSE_BACKUP_PREFIX_BY_TABLE,
  STRICT_BACKUP_PREFIX_BY_TABLE,
} from './core/entity-registry.js'
