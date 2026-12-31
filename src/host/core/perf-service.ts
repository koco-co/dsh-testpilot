/** 性能测试变量注入、请求校验与共享执行服务（#113 / v1.13）。 */

import { cpus, freemem, loadavg, totalmem } from 'node:os'
import { evaluateDynamicVar } from '../../shared/dynamic-vars.js'
import type {
  Environment,
  Interface,
  PerfBaseline,
  PerfCollector,
  PerfDataset,
  PerfMonitorSnapshot,
  PerfResult,
  PerfScenario,
  Run,
  Scenario,
} from '../../shared/entities.js'
import { isHttpMethod } from '../../shared/entities.js'
import { validatePerfBodyText } from '../../shared/perf-sla.js'
import { runPerf, type PerfChainStep } from '../perf.js'
import { redactHeaders, redactText, SENSITIVE_HEADERS } from '../redact.js'
import { artifactsRoot, writeRunLog } from '../web.js'
import {
  DEFAULT_PROJECT_ID,
  HttpError,
  checkTargetUrlStrict,
  getGlobalSecurityLimits,
  getWorkspaceSecurityConfig,
  nowIso,
} from './http.js'
import { emitRunEvent } from './run-events.js'
import { createScopedDomain, nextEntityId, type Domain, type KvTable } from './storage.js'

const PERF_HEADER_NAME_RE = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/
const PERF_PLACEHOLDER_PATTERN =
  '\\{\\{\\s*(\\$?[A-Za-z_][A-Za-z0-9_]{0,40})\\s*\\}\\}|\\$\\{\\s*(\\$?[A-Za-z_][A-Za-z0-9_]{0,40})\\s*\\}'
const PERF_PLACEHOLDER_RE = new RegExp(PERF_PLACEHOLDER_PATTERN)

/** 用环境变量与内置动态变量替换 {{name}} / ${name} / {{$name}}；未定义的占位符原样保留（可能由压测数据集在引擎层替换）。 */
export const applyEnvironmentVariables = (template: string, variables: Record<string, string>): string =>
  template.replace(
    new RegExp(PERF_PLACEHOLDER_PATTERN, 'g'),
    (raw, braced: string | undefined, dollar: string | undefined) => {
      const name = (braced ?? dollar) as string
      if (variables[name] !== undefined) return variables[name]
      const dynamic = evaluateDynamicVar(name)
      return dynamic !== undefined ? dynamic : raw
    },
  )

/** 收集文本里仍未解析的占位符名称（去重，保持出现顺序）。 */
export const collectUnresolvedPlaceholders = (texts: string[]): string[] => {
  const names = new Set<string>()
  for (const text of texts) {
    for (const match of text.matchAll(new RegExp(PERF_PLACEHOLDER_PATTERN, 'g')))
      names.add((match[1] ?? match[2]) as string)
  }
  return [...names]
}

/** 校验请求头（#113）：数量/名称/长度/换行；敏感头默认要求引用变量占位符，避免明文保存。 */
export const validatePerfHeaders = (
  headers: Record<string, string>,
  options: { requirePlaceholderForSensitive?: boolean } = {},
): void => {
  const entries = Object.entries(headers)
  if (entries.length > 30) throw new HttpError(422, '自定义请求头最多 30 个')
  for (const [name, value] of entries) {
    const key = name.trim()
    if (!key) throw new HttpError(422, '请求头名称不能为空')
    if (key.length > 100) throw new HttpError(422, '请求头名称不能超过 100 个字符')
    if (!PERF_HEADER_NAME_RE.test(key)) throw new HttpError(422, `请求头名称不合法：${key}`)
    if (value.length > 2000) throw new HttpError(422, `请求头 ${key} 的值不能超过 2000 个字符`)
    if (/[\r\n]/.test(value)) throw new HttpError(422, `请求头 ${key} 的值不能包含换行符`)
    if (
      options.requirePlaceholderForSensitive !== false &&
      SENSITIVE_HEADERS.has(key.toLowerCase()) &&
      !PERF_PLACEHOLDER_RE.test(value)
    ) {
      throw new HttpError(422, `敏感请求头 ${key} 需用变量占位符（如 {{token}}）引用环境变量，避免明文保存`)
    }
  }
}

/** 校验请求体（#113）：GET/HEAD 不允许带体；声明 JSON 时体必须是合法 JSON（占位符按 null 预校验）。 */
export const validatePerfBody = (httpMethod: string, body: string | null, headers: Record<string, string>): void => {
  const err = validatePerfBodyText(httpMethod, body, headers)
  if (err) throw new HttpError(422, err)
}

export interface PerfServiceDeps {
  getDomain: () => Domain | null
  tableOf: <T>(name: string) => KvTable<T>
  resolveEnvironment: (env: Environment) => Promise<Environment>
  resolveArtifactPaths: (workspaceId: string) => Promise<{ root: string }>
}

export function createPerfService(deps: PerfServiceDeps) {
  /** 场景绑定的变量注入环境必须存在（#113）。 */
  const assertPerfEnvironment = async (environmentId: string | null | undefined): Promise<void> => {
    if (!environmentId) return
    const env = (await deps.tableOf<Environment>('environments').get(environmentId)) ?? null
    if (!env) throw new HttpError(422, `变量注入环境不存在：${environmentId}`)
  }

  /**
   * 执行一个压测场景并落 RUN 记录：手动压测路由与压测计划调度共用同一实现。
   * 场景绑定数据集时按行轮换替换 {{变量}}；每一行拼出的 URL 都会先做回环/白名单校验。
   */
  const runPerfScenarioShared = async (
    scenario: PerfScenario,
    workspaceId: string = DEFAULT_PROJECT_ID,
    signal?: AbortSignal,
    existingRunId?: string,
  ): Promise<{ run: Run; result: PerfResult }> => {
    const domain = deps.getDomain()
    if (!domain) throw new HttpError(503, '测试资产存储尚未就绪')
    const allowlist = (await getWorkspaceSecurityConfig(domain, workspaceId)).allowlist
    const scoped = createScopedDomain(domain, workspaceId)
    let rows: Array<Record<string, string>> = []
    if (scenario.datasetId) {
      const dataset = (await scoped.table<PerfDataset>('perfdatasets').get(scenario.datasetId)) ?? null
      if (!dataset) throw new HttpError(404, `压测数据集不存在：${scenario.datasetId}`)
      rows = dataset.rows
    }
    const secrets: string[] = []
    let variables: Record<string, string> = {}
    let envBaseUrl = ''
    if (scenario.environmentId) {
      const stored = (await scoped.table<Environment>('environments').get(scenario.environmentId)) ?? null
      if (!stored) throw new HttpError(404, `压测场景绑定的环境不存在：${scenario.environmentId}`)
      const env = await deps.resolveEnvironment(stored)
      envBaseUrl = env.baseUrl.replace(/\/+$/, '')
      variables = Object.fromEntries(env.variables.map((item) => [item.key, item.value]))
      for (const item of env.variables) if (item.secret && item.value) secrets.push(item.value)
    }

    // 有限步接口链路压测：当 scenario.scenarioId 存在时，按序装配关联接口场景中的 HTTP 步骤与变量提取
    let chainSteps: PerfChainStep[] | undefined
    if (scenario.scenarioId) {
      const linked = (await scoped.table<Scenario>('scenarios').get(scenario.scenarioId)) ?? null
      if (!linked) throw new HttpError(404, `关联接口场景不存在：${scenario.scenarioId}`)
      if (linked.steps.some((st) => st.kind === 'condition' || st.kind === 'loop')) {
        throw new HttpError(422, '有限步接口链路压测不支持包含复杂条件分支或循环的场景编排', 'COMPLEX_SCENARIO_BLOCKED')
      }
      const ifacesTbl = scoped.table<Interface>('interfaces')
      const resolvedSteps: PerfChainStep[] = []
      let fallbackOrigin = envBaseUrl
      if (!fallbackOrigin) {
        try {
          fallbackOrigin = new URL(scenario.url).origin
        } catch {
          fallbackOrigin = ''
        }
      }
      for (const st of linked.steps) {
        if (st.kind !== 'request' || !st.interfaceId) continue
        const iface = (await ifacesTbl.get(st.interfaceId)) ?? null
        if (!iface) throw new HttpError(404, `链路步骤引用的接口不存在：${st.interfaceId}`)
        const rawPath =
          iface.path.startsWith('http://') || iface.path.startsWith('https://')
            ? iface.path
            : `${fallbackOrigin}${iface.path.startsWith('/') ? '' : '/'}${iface.path}`
        if (!isHttpMethod(iface.method)) {
          throw new HttpError(422, `性能场景暂不支持非 HTTP 接口步骤：${iface.method} ${iface.path}`)
        }
        const stepUrl = applyEnvironmentVariables(rawPath, variables)
        const mergedHeaders = { ...(iface.headers ?? {}), ...(st.headers ?? {}) }
        const stepHeaders: Record<string, string> = {}
        for (const [k, v] of Object.entries(mergedHeaders)) {
          stepHeaders[k] = applyEnvironmentVariables(v, variables)
        }
        const rawStepBody = st.body && st.body.trim() ? st.body : iface.body
        const stepBody = rawStepBody && rawStepBody.trim() ? applyEnvironmentVariables(rawStepBody, variables) : null
        resolvedSteps.push({
          name: st.name || `${iface.method} ${iface.path}`,
          method: iface.method,
          url: stepUrl,
          headers: stepHeaders,
          body: stepBody,
          extract: st.extracts ?? [],
        })
      }
      if (resolvedSteps.length > 0) chainSteps = resolvedSteps
    }
    const url = applyEnvironmentVariables(scenario.url, variables)
    const headers: Record<string, string> = {}
    for (const [key, value] of Object.entries(scenario.headers))
      headers[key] = applyEnvironmentVariables(value, variables)
    const body = scenario.body ? applyEnvironmentVariables(scenario.body, variables) : null
    validatePerfHeaders(headers, { requirePlaceholderForSensitive: false })
    validatePerfBody(scenario.method, body, headers)
    if (rows.length === 0) {
      const unresolved = collectUnresolvedPlaceholders([url, ...Object.values(headers), body ?? ''])
      if (unresolved.length > 0) {
        throw new HttpError(
          422,
          `变量未解析：${unresolved.join('、')}；请为场景绑定环境并补充变量，或绑定压测数据集提供取值`,
        )
      }
    }
    const limits = await getGlobalSecurityLimits(domain)
    if (scenario.vus > limits.perfMaxVus) {
      throw new HttpError(422, `并发数（${scenario.vus}）超过全局安全上限（${limits.perfMaxVus}）`)
    }
    const startedAt = nowIso()
    const circuitController = new AbortController()
    const combinedSignal = signal ? AbortSignal.any([signal, circuitController.signal]) : circuitController.signal
    const errorThreshold = limits.perfCircuitBreakerErrorPct / 100
    const sustainMs = limits.perfCircuitBreakerSec * 1000
    let exceedStartedAtMs: number | null = null
    let circuitTrippedReason: string | null = null
    let outcome: { perf: PerfResult; canceled?: boolean }
    try {
      outcome = await runPerf(
        {
          method: scenario.method,
          url,
          headers,
          body,
          vus: scenario.vus,
          rampUpSec: scenario.rampUpSec ?? 0,
          durationSec: scenario.durationSec,
          rows,
          allowlist,
          ...(chainSteps ? { chainSteps } : {}),
        },
        combinedSignal,
        (partial, elapsedMs) => {
          if (existingRunId) {
            emitRunEvent(existingRunId, { type: 'perf', runId: existingRunId, perf: partial, elapsedMs, at: nowIso() })
          }
          const totalNow = partial.total ?? 0
          const rateNow = partial.errorRate ?? 0
          if (totalNow > 0 && rateNow > errorThreshold) {
            if (exceedStartedAtMs === null) exceedStartedAtMs = elapsedMs
            if (elapsedMs - exceedStartedAtMs >= sustainMs && !circuitTrippedReason) {
              circuitTrippedReason = `压测自动熔断：错误率（${Math.round(rateNow * 100)}%）连续超过阈值（${limits.perfCircuitBreakerErrorPct}%）已达 ${limits.perfCircuitBreakerSec} 秒`
              circuitController.abort()
            }
          } else {
            exceedStartedAtMs = null
          }
        },
      )
    } catch (error) {
      throw new HttpError(422, error instanceof Error ? error.message : '压测执行失败')
    }
    const finishedAt = nowIso()
    const captureMonitorSnapshot = async (): Promise<PerfMonitorSnapshot> => {
      const cpuCores = Math.max(1, cpus().length)
      const load1m = loadavg()[0] ?? 0
      const totalMem = totalmem()
      const freeMem = freemem()
      const memUsedPct = totalMem > 0 ? Math.round(((totalMem - freeMem) / totalMem) * 1000) / 10 : null
      const cpuLoadPct = Math.round(Math.min(100, (load1m / cpuCores) * 100) * 10) / 10
      const memUsage = process.memoryUsage()
      const hostBase: PerfMonitorSnapshot = {
        capturedAt: nowIso(),
        source: 'host',
        cpuCores,
        loadAvg1m: Math.round(load1m * 100) / 100,
        cpuLoadPct,
        memUsedPct,
        rssMb: Math.round((memUsage.rss / (1024 * 1024)) * 10) / 10,
        heapUsedMb: Math.round((memUsage.heapUsed / (1024 * 1024)) * 10) / 10,
      }

      const collectors: PerfCollector[] = []
      for await (const [, c] of scoped.table<PerfCollector>('perfcollectors').entries()) {
        collectors.push(c)
      }
      if (collectors.length === 0) {
        return { ...hostBase, degradeReason: '未配置 Prometheus 采集器，已降级为本机宿主快照' }
      }

      const startSec = Math.max(0, Math.floor(Date.parse(startedAt) / 1000) - 5)
      const endSec = Math.max(startSec + 5, Math.ceil(Date.parse(finishedAt) / 1000) + 5)
      const panelsOut: NonNullable<PerfMonitorSnapshot['panels']> = []
      let lastErr = ''

      for (const collector of collectors.slice(0, 3)) {
        let base: URL
        try {
          const check = await checkTargetUrlStrict(collector.baseUrl, allowlist)
          if (!check.ok) throw new Error(check.message)
          base = new URL(collector.baseUrl)
        } catch (err) {
          lastErr = err instanceof Error ? err.message : '采集器地址不合法'
          continue
        }
        const raw = base.toString().replace(/\/+$/, '')
        const endpoint = /\/api\/v1\/query_range$/.test(raw) ? raw : `${raw}/api/v1/query_range`
        const panelTargets =
          collector.panels && collector.panels.length > 0
            ? collector.panels.slice(0, 4).map((p) => ({ title: p.name, expr: p.expr, unit: p.unit }))
            : [{ title: `${collector.name} (up)`, expr: 'up', unit: '' }]
        for (const p of panelTargets) {
          try {
            const qUrl = new URL(endpoint)
            qUrl.searchParams.set('query', p.expr)
            qUrl.searchParams.set('start', String(startSec))
            qUrl.searchParams.set('end', String(endSec))
            qUrl.searchParams.set('step', '15')
            const response = await fetch(qUrl, { redirect: 'manual', signal: AbortSignal.timeout(3_500) })
            if (response.status >= 300 && response.status < 400) {
              lastErr = `HTTP ${response.status} 重定向被安全策略拦截`
              continue
            }
            if (!response.ok) {
              lastErr = `HTTP ${response.status}`
              continue
            }
            const bodyJson = (await response.json()) as {
              status?: string
              data?: { result?: Array<{ values?: Array<[unknown, unknown]>; value?: [unknown, unknown] }> }
            }
            if (bodyJson?.status !== 'success') {
              lastErr = 'Prometheus 返回非 success'
              continue
            }
            const vals: number[] = []
            for (const series of bodyJson.data?.result ?? []) {
              const pts = Array.isArray(series.values) ? series.values : series.value ? [series.value] : []
              for (const pt of pts) {
                const v = Number(pt?.[1])
                if (Number.isFinite(v)) vals.push(v)
              }
            }
            if (vals.length > 0) {
              const avg = Math.round((vals.reduce((s, n) => s + n, 0) / vals.length) * 100) / 100
              const max = Math.round(Math.max(...vals) * 100) / 100
              const last = Math.round((vals[vals.length - 1] ?? 0) * 100) / 100
              panelsOut.push({ title: p.title, expr: p.expr, avg, max, last, ...(p.unit ? { unit: p.unit } : {}) })
            }
          } catch (err) {
            lastErr = err instanceof Error ? err.message : '采集器查询超时或不可达'
          }
        }
      }

      if (panelsOut.length > 0) {
        return { ...hostBase, source: 'hybrid', panels: panelsOut }
      }
      return {
        ...hostBase,
        source: 'host',
        degradeReason: `Prometheus 采集器查询未返回有效样本（${lastErr || '空结果'}），已降级为本机宿主快照`,
      }
    }
    const perf: PerfResult = {
      ...outcome.perf,
      injectedHeaders: Object.keys(headers),
      ...(scenario.scenarioId ? { linkedScenarioId: scenario.scenarioId } : {}),
      monitorSnapshot: await captureMonitorSnapshot(),
    }
    const redactedPerfErrors: Record<string, number> = {}
    for (const [key, count] of Object.entries(perf.errors)) redactedPerfErrors[redactText(key, secrets) ?? key] = count
    perf.errors = redactedPerfErrors
    perf.scenarioId = scenario.id
    const runId = existingRunId ?? (await nextEntityId(domain, DEFAULT_PROJECT_ID, 'run'))
    const artifactRoot = await deps
      .resolveArtifactPaths(workspaceId)
      .then((paths) => paths.root)
      .catch(() => artifactsRoot())
    const { comparePerfMetrics, evaluatePerfSla, resolveEffectiveSla } = await import('../../shared/perf-sla.js')
    const baselinesTable = deps.tableOf<PerfBaseline>('perfbaselines')
    let activeBaseline: PerfBaseline | undefined
    for await (const [, b] of baselinesTable.entries()) {
      if (b.scenarioId === scenario.id && (b.environmentId ?? null) === (scenario.environmentId ?? null)) {
        activeBaseline = b
        break
      }
    }
    const baseRun = activeBaseline ? await deps.tableOf<Run>('runs').get(activeBaseline.runId) : undefined
    const effSla = resolveEffectiveSla(scenario.sla)
    const baselineDiff = baseRun?.perf
      ? comparePerfMetrics(perf, baseRun.perf, effSla.degradeThresholdPct, false)
      : null
    const slaViolations = evaluatePerfSla(perf, scenario.sla, baselineDiff)
    const status: Run['status'] = circuitTrippedReason
      ? 'failed'
      : outcome.canceled
        ? 'canceled'
        : perf.total === 0
          ? 'error'
          : slaViolations.length > 0
            ? 'failed'
            : scenario.sla
              ? 'passed'
              : perf.failed === 0
                ? 'passed'
                : 'failed'
    const run: Run = {
      id: runId,
      projectId: workspaceId,
      kind: 'perf',
      artifactsDir: artifactRoot,
      interfaceId: null,
      environmentId: scenario.environmentId,
      dataRow: null,
      request: {
        method: scenario.method,
        url: redactText(url, secrets) ?? url,
        headers: redactHeaders(headers, secrets),
        body: redactText(body, secrets),
      },
      response: null,
      assertions: [],
      extracted: {},
      steps: [],
      artifacts: [],
      defectId: null,
      analysis: null,
      perf,
      status,
      error: circuitTrippedReason
        ? circuitTrippedReason
        : outcome.canceled
          ? '压测已取消'
          : perf.total === 0
            ? '压测未发出任何请求'
            : slaViolations.length > 0
              ? slaViolations.join('；')
              : null,
      startedAt,
      finishedAt,
      createdAt: startedAt,
      updatedAt: finishedAt,
      createdBy: 'human',
    }
    await scoped.table<Run>('runs').put(runId, run)
    try {
      await writeRunLog(artifactRoot, runId, run)
    } catch {
      /* 产物目录不可写时保持运行结果可用 */
    }
    return { run, result: perf }
  }

  return {
    assertPerfEnvironment,
    runPerfScenarioShared,
  }
}
