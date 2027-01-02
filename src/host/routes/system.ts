/**
 * Host 前置系统路由：/tp/api/health、/tp/api/mock/*、/tp/api/bootstrap、
 * /tp/api/artifacts/*（执行证据读取）与 /tp/api/artifacts/sanitize-traces。
 * 由 src/host/index.ts 按路由域拆分。
 */
import type { IncomingMessage, ServerResponse } from 'node:http'
import { existsSync } from 'node:fs'
import { readdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import {
  type AppFlow,
  type AppScript,
  type BusinessRule,
  type Clarification,
  type DbConnection,
  type Defect,
  type DeviceRecord,
  type Doc,
  type Environment,
  type Fixture,
  type FunctionModule,
  type Interface,
  type PerfCollector,
  type PerfDataset,
  type PerfPlan,
  type PerfScenario,
  type Plan,
  type Project,
  type Run,
  type Scenario,
  type SqlSnippet,
  type Suite,
  type TestCase,
  type TestPoint,
  type WebFlow,
  type WebScript,
} from '../../shared/entities.js'
import { resolveArtifact } from '../web.js'
import { matchMockInterface, resolveMockResponse } from '../mock.js'
import { sanitizeTraceZipBuffer } from '../../shared/zip-redact.js'
import { collect, createScopedDomain, type Domain } from '../core/storage.js'
import { DEFAULT_PROJECT_ID, HttpError, isAiOrCliRequest, isLoopback, send, sendFile } from '../core/http.js'

export interface SystemRoutesDeps {
  name: string
  pluginVersion: string
  token: string
  uiNonce: string
  domainSpec: { name: string; version: number }
  getDomain: () => Domain | null
  getOpenError: () => Error | null
  ready: Promise<void>
  presetState: unknown
  activeRunsSize: () => number
  maxActiveRuns: number
  getSchedulerInfo: () => unknown
  hostConflict: unknown
  resolveActiveProjectId: (req: IncomingMessage, url: URL) => string
  resolveArtifactPaths: (projectId: string) => Promise<{ root: string; legacyRoot: string }>
}

export async function handleSystemRoutes(
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
  path: string,
  method: string,
  deps: SystemRoutesDeps,
): Promise<boolean> {
  const domain = deps.getDomain()
  const openError = deps.getOpenError()

  if (path === '/tp/api/health') {
    if (!isLoopback(req)) throw new HttpError(403, '仅允许本机访问')
    const storage = !domain
      ? { state: openError ? 'error' : 'opening', error: openError?.message ?? null, tables: {} }
      : {
          state: 'open' as const,
          domain: deps.domainSpec.name,
          version: deps.domainSpec.version,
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
      name: deps.name,
      version: deps.pluginVersion,
      auth: 'loopback',
      storage,
      tools: { count: 0, names: [], mode: 'cli-first', error: null },
      preset: deps.presetState,
      activeRuns: deps.activeRunsSize(),
      scheduler: deps.getSchedulerInfo(),
      limits: { maxActiveRuns: deps.maxActiveRuns },
      hostConflict: deps.hostConflict,
    })
    return true
  }

  if (path === '/tp/api/mock' || path.startsWith('/tp/api/mock/')) {
    if (!isLoopback(req)) throw new HttpError(403, 'Mock 服务仅允许本机回环访问')
    res.setHeader('access-control-allow-origin', '*')
    res.setHeader('access-control-allow-methods', 'GET,POST,PUT,PATCH,DELETE,HEAD,OPTIONS')
    res.setHeader('access-control-allow-headers', 'content-type,authorization,x-tp-workspace')
    if (method === 'OPTIONS') {
      res.statusCode = 204
      res.end()
      return true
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
      return true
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
    return true
  }

  if (path === '/tp/api/bootstrap') {
    if (!isLoopback(req)) throw new HttpError(403, '仅允许本机访问')
    const secFetchSite = String(req.headers['sec-fetch-site'] ?? '')
      .trim()
      .toLowerCase()
    const secFetchMode = String(req.headers['sec-fetch-mode'] ?? '')
      .trim()
      .toLowerCase()
    const hostHeader = String(req.headers.host ?? '')
      .trim()
      .toLowerCase()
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
    const hasPluginTokenHeader = String(req.headers['x-tp-token'] ?? '').trim().length > 0
    const canIssueUiNonce =
      !hasPluginTokenHeader &&
      !isAiOrCliRequest(req) &&
      secFetchSite === 'same-origin' &&
      secFetchMode === 'cors' &&
      originOk
    send(res, 200, { ok: true, token: deps.token, ...(canIssueUiNonce ? { uiNonce: deps.uiNonce } : {}) })
    return true
  }

  if (path.startsWith('/tp/api/artifacts/')) {
    if (!isLoopback(req)) throw new HttpError(403, '仅允许本机访问')
    const provided = url.searchParams.get('token') ?? String(req.headers['x-tp-token'] ?? '')
    if (provided !== deps.token) throw new HttpError(401, '缺少或无效的本机令牌')
    const rest = path.slice('/tp/api/artifacts/'.length)
    const slash = rest.indexOf('/')
    if (slash <= 0) throw new HttpError(404, '证据文件不存在')
    let file: string | null
    try {
      const requestProject = deps.resolveActiveProjectId(req, url)
      const paths = await deps.resolveArtifactPaths(requestProject)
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
      return true
    }
    await sendFile(res, file, req)
    return true
  }

  if (method === 'POST' && path === '/tp/api/artifacts/sanitize-traces') {
    if (!isLoopback(req)) throw new HttpError(403, '仅允许本机访问')
    const provided = String(req.headers['x-tp-token'] ?? '')
    if (provided !== deps.token) throw new HttpError(401, '缺少或无效的本机令牌')
    await deps.ready
    const requestProject = deps.resolveActiveProjectId(req, url)
    const paths = await deps.resolveArtifactPaths(requestProject)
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
    return true
  }

  return false
}
