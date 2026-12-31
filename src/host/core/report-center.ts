/**
 * A21 测试报告中心：从运行记录、套件/计划批次实时聚合三类报告。
 * 不复制、不改写运行数据，删除运行记录后对应报告与计划详情也随之变化，避免报告与源数据分叉。
 */
import type { BatchRun, Environment, Interface, Plan, Run, Scenario, Suite } from '../../shared/entities.js'
import type {
  PlanCaseRow,
  PlanDurationSuite,
  PlanFailureGroup,
  PlanReportDetail,
  PlanSkippedTarget,
  PlanSuiteSummary,
  ReportBucket,
  ReportCaseRow,
  ReportCenterResponse,
  ReportCounts,
  ReportDailyPoint,
  ReportOverview,
  ReportPlanRow,
  ReportStatusFilter,
  ReportSuiteRow,
} from '../../shared/report-center.js'
import { nowIso } from './http.js'
import { sanitizeRun } from '../redact.js'

export const REPORT_DAYS_MAX = 3650
export const REPORT_STATUS_FILTERS: ReportStatusFilter[] = ['', 'passed', 'failed', 'running', 'unfinished']
export const REPORT_BUCKET_LABELS: Record<ReportBucket, string> = {
  passed: '通过',
  failed: '失败',
  unfinished: '未完成',
  running: '运行中',
}

const API_REPORT_KINDS = new Set(['debug', 'interface', 'scenario'])
const ACTIVE_STATUSES = new Set(['queued', 'running'])
const TERMINAL_STATUSES = new Set(['passed', 'failed', 'error', 'canceled', 'interrupted'])

export interface ReportCenterCollections {
  runs: Run[]
  batches: BatchRun[]
  plans: Plan[]
  suites: Suite[]
  scenarios: Scenario[]
  interfaces: Interface[]
  environments: Environment[]
}

export interface ReportCenterQuery {
  days?: number
  environmentId?: string | null
  q?: string | null
  status?: string | null
  now?: number
}

function clampDays(value: unknown): number {
  const days = Number(value)
  if (!Number.isFinite(days)) return 7
  return Math.min(REPORT_DAYS_MAX, Math.max(1, Math.floor(days)))
}

function statusFilter(value: unknown): ReportStatusFilter {
  return typeof value === 'string' && (REPORT_STATUS_FILTERS as string[]).includes(value)
    ? (value as ReportStatusFilter)
    : ''
}

export function reportBucket(status: string): ReportBucket {
  if (status === 'passed') return 'passed'
  if (status === 'failed' || status === 'error') return 'failed'
  if (ACTIVE_STATUSES.has(status)) return 'running'
  return 'unfinished'
}

function batchBucket(status: string): ReportBucket {
  if (status === 'passed') return 'passed'
  if (status === 'failed' || status === 'error') return 'failed'
  if (status === 'partial') return 'unfinished'
  return reportBucket(status)
}

function percent(part: number, whole: number): number | null {
  if (whole <= 0) return null
  return Math.round((part / whole) * 1000) / 10
}

function timeMs(value: string | null | undefined): number | null {
  if (!value) return null
  const ms = Date.parse(value)
  return Number.isFinite(ms) ? ms : null
}

export function runDurationMs(run: Pick<Run, 'response' | 'startedAt' | 'finishedAt'>): number | null {
  if (typeof run.response?.ms === 'number' && Number.isFinite(run.response.ms) && run.response.ms >= 0) {
    return run.response.ms
  }
  const started = timeMs(run.startedAt)
  const finished = timeMs(run.finishedAt)
  if (started !== null && finished !== null) return Math.max(0, finished - started)
  return null
}

function batchDurationMs(batch: BatchRun, childRuns: Run[], nowMs: number): number | null {
  let start: number | null = null
  let end: number | null = null
  for (const run of childRuns) {
    const runStart = timeMs(run.startedAt)
    if (runStart !== null) start = start === null ? runStart : Math.min(start, runStart)
    const runEnd = timeMs(run.finishedAt) ?? (ACTIVE_STATUSES.has(run.status) ? nowMs : null)
    if (runEnd !== null) end = end === null ? runEnd : Math.max(end, runEnd)
  }
  const batchStart = timeMs(batch.createdAt)
  if (start === null) start = batchStart
  if (batchStart !== null) start = start === null ? batchStart : Math.min(start, batchStart)
  const batchEnd = timeMs(batch.finishedAt)
  if (batchEnd !== null) end = end === null ? batchEnd : Math.max(end, batchEnd)
  if (end === null && start !== null) end = nowMs
  if (start === null || end === null) return null
  return Math.max(0, end - start)
}

function targetIdFromRun(run: Pick<Run, 'request'>): string | null {
  const url = run.request.url
  if (url.startsWith('scenario://')) return url.slice('scenario://'.length).split(/[/?#]/)[0] || null
  if (url.startsWith('web://')) return url.slice('web://'.length).split(/[/?#]/)[0] || null
  if (url.startsWith('app://')) return url.slice('app://'.length).split(/[/?#]/)[0] || null
  return null
}

function interfaceLabel(iface: Interface | undefined): string {
  if (!iface) return ''
  return `${iface.method} ${iface.path}`
}

function requestPathFromRun(run: Pick<Run, 'request' | 'steps'>): string | null {
  const urls = [run.request.url, ...(run.steps ?? []).map((step) => step.request?.url ?? '')]
  for (const url of urls) {
    if (!url || url.startsWith('scenario://') || url.startsWith('web://') || url.startsWith('app://')) continue
    if (url.startsWith('http://') || url.startsWith('https://')) {
      try {
        const parsed = new URL(url)
        return `${parsed.pathname}${parsed.search}`
      } catch {
        return url
      }
    }
    if (url.startsWith('/')) return url
  }
  return null
}

function runFallbackName(run: Run): string {
  const url = run.request.url
  if (url.startsWith('scenario://')) return url.slice('scenario://'.length)
  if (url.startsWith('web://')) return url.slice('web://'.length)
  if (url.startsWith('app://')) return url.slice('app://'.length)
  if (url.startsWith('http://') || url.startsWith('https://')) {
    try {
      const parsed = new URL(url)
      return `${run.request.method} ${parsed.pathname}`
    } catch {
      return `${run.request.method} ${url}`
    }
  }
  return `${run.request.method} ${url}`
}

function withinDays(iso: string, cutoffMs: number): boolean {
  const ms = timeMs(iso)
  return ms !== null && ms >= cutoffMs
}

function failureSignature(run: Run): string {
  const raw = (run.error ?? '').trim()
  if (raw) return raw.split('\n')[0].trim().slice(0, 260)
  if (run.kind === 'scenario') {
    const failedStep = run.steps.find((step) => step.status !== 'passed')
    if (failedStep?.error?.trim()) return failedStep.error.trim().split('\n')[0].slice(0, 260)
    const failedAssertion = run.steps.flatMap((step) => step.assertions ?? []).find((item) => !item.ok)
    if (failedAssertion?.message) return failedAssertion.message.trim().slice(0, 260)
  }
  const failedAssertion = (run.assertions ?? []).find((item) => !item.ok)
  if (failedAssertion?.message) return failedAssertion.message.trim().slice(0, 260)
  if (typeof run.response?.status === 'number') return `HTTP ${run.response.status}`
  return `运行未通过（${run.status}）`
}

function caseRow(
  run: Run,
  ctx: {
    envMap: Map<string, Environment>
    scenarioMap: Map<string, Scenario>
    interfaceMap: Map<string, Interface>
    suiteMap: Map<string, Suite>
    planMap: Map<string, Plan>
    batchByRun: Map<string, BatchRun>
  },
): ReportCaseRow {
  const safe = sanitizeRun(run)
  const batch = ctx.batchByRun.get(run.id)
  const suite = batch?.suiteId ? ctx.suiteMap.get(batch.suiteId) : undefined
  const plan = batch?.planId ? ctx.planMap.get(batch.planId) : undefined
  const env = run.environmentId ? ctx.envMap.get(run.environmentId) : undefined
  const targetId = targetIdFromRun(safe)
  let name = ''
  if (safe.kind === 'scenario') {
    name = (targetId ? ctx.scenarioMap.get(targetId)?.name : '') ?? ''
  }
  if (!name && (safe.kind === 'interface' || safe.kind === 'debug') && safe.interfaceId) {
    name = interfaceLabel(safe.interfaceId ? ctx.interfaceMap.get(safe.interfaceId) : undefined)
  }
  if (!name) name = runFallbackName(safe)
  return {
    id: run.id,
    runId: run.id,
    name: name.slice(0, 240),
    targetId,
    requestPath: requestPathFromRun(safe),
    kind: safe.kind,
    status: safe.status,
    bucket: reportBucket(safe.status),
    durationMs: runDurationMs(safe),
    startedAt: safe.startedAt,
    finishedAt: safe.finishedAt ?? null,
    environmentId: safe.environmentId ?? null,
    environmentName: env?.name ?? (safe.environmentId ? safe.environmentId : '未绑定环境'),
    suiteId: batch?.suiteId ?? null,
    suiteName: batch?.suiteId ? (suite?.name ?? batch.suiteId) : null,
    planId: batch?.planId ?? null,
    planName: batch?.planId ? (plan?.name ?? batch.planId) : null,
    error: safe.error ?? null,
    defectId: safe.defectId ?? null,
    interfaceId: safe.interfaceId ?? null,
    sourceCaseId: safe.sourceCaseId ?? null,
  }
}

function batchEnvironmentId(childRuns: Run[], plan: Plan | undefined): string | null {
  const fromRun = childRuns.find((run) => run.environmentId)?.environmentId
  if (fromRun) return fromRun
  return plan?.environmentId ?? null
}

function buildBatchRow(
  batch: BatchRun,
  ctx: {
    envMap: Map<string, Environment>
    suiteMap: Map<string, Suite>
    planMap: Map<string, Plan>
    runsById: Map<string, Run>
  },
  nowMs: number,
): ReportSuiteRow {
  const childRuns = batch.childRunIds.map((id) => ctx.runsById.get(id)).filter((run): run is Run => run !== undefined)
  const suite = batch.suiteId ? ctx.suiteMap.get(batch.suiteId) : undefined
  const plan = batch.planId ? ctx.planMap.get(batch.planId) : undefined
  const environmentId = batchEnvironmentId(childRuns, plan)
  const counts: ReportCounts = {
    total: batch.counts?.total ?? 0,
    passed: batch.counts?.passed ?? 0,
    failed: batch.counts?.failed ?? 0,
    canceled: batch.counts?.canceled ?? 0,
    interrupted: batch.counts?.interrupted ?? 0,
  }
  const finished = counts.passed + counts.failed + counts.canceled + counts.interrupted
  const active = ACTIVE_STATUSES.has(batch.status)
  const running = active ? Math.max(0, counts.total - finished) : 0
  const unfinished = counts.canceled + counts.interrupted
  const progress = counts.total > 0 ? percent(Math.min(finished, counts.total), counts.total) : active ? 0 : 100
  return {
    id: batch.id,
    batchId: batch.id,
    suiteId: batch.suiteId ?? null,
    suiteName: batch.suiteId ? (suite?.name ?? batch.suiteId) : '未关联套件',
    planId: batch.planId ?? null,
    planName: batch.planId ? (plan?.name ?? batch.planId) : null,
    environmentId,
    environmentName: environmentId ? (ctx.envMap.get(environmentId)?.name ?? environmentId) : '未绑定环境',
    status: batch.status,
    bucket: batchBucket(batch.status),
    startedAt: batch.createdAt,
    finishedAt: batch.finishedAt ?? null,
    durationMs: batchDurationMs(batch, childRuns, nowMs),
    counts,
    running,
    unfinished,
    progress,
    skippedCount: batch.skippedTargets?.length ?? 0,
    childRunCount: batch.childRunIds.length,
  }
}

function matchesStatus(bucket: ReportBucket, filter: ReportStatusFilter): boolean {
  return !filter || bucket === filter
}

function matchesQuery(q: string, parts: Array<string | null | undefined>): boolean {
  if (!q) return true
  return parts.some((part) => part && part.toLowerCase().includes(q))
}

export function buildReportCenter(
  collections: ReportCenterCollections,
  query: ReportCenterQuery = {},
): ReportCenterResponse {
  const days = clampDays(query.days)
  const environmentId = query.environmentId?.trim() || null
  const q = (query.q ?? '').trim().toLowerCase()
  const status = statusFilter(query.status)
  const nowMs = query.now ?? Date.now()
  const cutoffMs = nowMs - days * 24 * 60 * 60 * 1000
  const safeRuns = collections.runs.filter((run) => API_REPORT_KINDS.has(run.kind)).map((run) => sanitizeRun(run))
  const envMap = new Map(collections.environments.map((env) => [env.id, env]))
  const scenarioMap = new Map(collections.scenarios.map((item) => [item.id, item]))
  const interfaceMap = new Map(collections.interfaces.map((item) => [item.id, item]))
  const suiteMap = new Map(collections.suites.map((item) => [item.id, item]))
  const planMap = new Map(collections.plans.map((item) => [item.id, item]))
  const runsById = new Map(safeRuns.map((run) => [run.id, run]))
  const batchByRun = new Map<string, BatchRun>()
  for (const batch of collections.batches) {
    for (const runId of batch.childRunIds) {
      if (!batchByRun.has(runId)) batchByRun.set(runId, batch)
    }
  }

  const scopedRuns = safeRuns.filter(
    (run) => withinDays(run.startedAt, cutoffMs) && (!environmentId || run.environmentId === environmentId),
  )

  // 总览与趋势按时间/环境口径统计；搜索与状态用于过滤下方列表，避免统计卡随搜索关键词跳动。
  const overviewCounts = { total: 0, passed: 0, failed: 0, unfinished: 0, running: 0, completed: 0 }
  let durationSum = 0
  let durationCount = 0
  const dailyMap = new Map<string, ReportDailyPoint>()
  for (let index = days - 1; index >= 0; index -= 1) {
    const date = new Date(nowMs - index * 24 * 60 * 60 * 1000).toISOString().slice(0, 10)
    dailyMap.set(date, { date, total: 0, passed: 0, failed: 0, unfinished: 0, running: 0, passRate: null })
  }
  for (const run of scopedRuns) {
    const bucket = reportBucket(run.status)
    overviewCounts.total += 1
    overviewCounts[bucket] += 1
    if (TERMINAL_STATUSES.has(run.status)) {
      overviewCounts.completed += 1
      const duration = runDurationMs(run)
      if (duration !== null) {
        durationSum += duration
        durationCount += 1
      }
    }
    const day = dailyMap.get(run.startedAt.slice(0, 10))
    if (day) {
      day.total += 1
      day[bucket] += 1
    }
  }
  const overview: ReportOverview = {
    ...overviewCounts,
    passRate: percent(overviewCounts.passed, overviewCounts.completed),
    avgDurationMs: durationCount > 0 ? Math.round(durationSum / durationCount) : null,
  }
  const daily = [...dailyMap.values()].map((day) => ({
    ...day,
    passRate: percent(day.passed, day.passed + day.failed + day.unfinished),
  }))

  const allCaseRows = scopedRuns
    .map((run) =>
      caseRow(run, {
        envMap,
        scenarioMap,
        interfaceMap,
        suiteMap,
        planMap,
        batchByRun,
      }),
    )
    .sort((a, b) => b.startedAt.localeCompare(a.startedAt) || b.id.localeCompare(a.id))
  const filteredCases = allCaseRows.filter(
    (row) =>
      matchesStatus(row.bucket, status) &&
      matchesQuery(q, [
        row.name,
        row.runId,
        row.targetId,
        row.requestPath,
        row.interfaceId,
        row.suiteName,
        row.planName,
        row.environmentName,
        row.error,
      ]),
  )

  const batchContext = {
    envMap,
    suiteMap,
    planMap,
    runsById,
  }
  const scopedBatches = collections.batches
    .filter((batch) => batch.scope === 'scenario' && withinDays(batch.createdAt, cutoffMs))
    .map((batch) => buildBatchRow(batch, batchContext, nowMs))
    .filter((row) => !environmentId || row.environmentId === environmentId)
  const filteredSuites = scopedBatches
    .filter(
      (row) =>
        matchesStatus(row.bucket, status) &&
        matchesQuery(q, [row.id, row.suiteId, row.suiteName, row.planId, row.planName, row.environmentName]),
    )
    .sort((a, b) => b.startedAt.localeCompare(a.startedAt) || b.id.localeCompare(a.id))
  const planReports: ReportPlanRow[] = scopedBatches
    .filter((row): row is ReportSuiteRow & { planId: string } => Boolean(row.planId))
    .map((row) => {
      const batch = collections.batches.find((item) => item.id === row.batchId)!
      const plan = planMap.get(row.planId)
      const suiteCount = plan?.suiteIds?.length ?? (plan?.suiteId ? 1 : row.suiteId ? 1 : 0)
      return {
        ...row,
        planId: row.planId,
        planName: row.planName ?? row.planId,
        suiteCount,
        executionMode: batch.executionMode ?? (batch.concurrency && batch.concurrency > 1 ? 'parallel' : 'serial'),
        concurrency: batch.concurrency ?? null,
        background: batch.background === true,
        targetCount: batch.targets?.length ?? row.counts.total + row.skippedCount,
      }
    })
    .filter(
      (row) =>
        matchesStatus(row.bucket, status) &&
        matchesQuery(q, [row.id, row.planId, row.planName, row.suiteId, row.suiteName, row.environmentName]),
    )
    .sort((a, b) => b.startedAt.localeCompare(a.startedAt) || b.id.localeCompare(a.id))

  return {
    generatedAt: nowIso(),
    filters: {
      days,
      environmentId,
      q: q,
      status,
    },
    overview,
    daily,
    cases: filteredCases.slice(0, 200),
    casesTotal: filteredCases.length,
    suites: filteredSuites,
    suitesTotal: filteredSuites.length,
    plans: planReports,
    plansTotal: planReports.length,
  }
}

export function planSuiteIds(plan: Plan | undefined, batch?: BatchRun): string[] {
  if (plan) {
    if (Array.isArray(plan.suiteIds) && plan.suiteIds.length > 0) return plan.suiteIds
    if (plan.suiteId) return [plan.suiteId]
  }
  if (batch?.suiteId) return [batch.suiteId]
  return []
}

export function buildPlanReportDetail(
  collections: ReportCenterCollections,
  batchInput: BatchRun,
  now: number = Date.now(),
): PlanReportDetail {
  const safeRunsById = new Map(
    collections.runs.filter((run) => API_REPORT_KINDS.has(run.kind)).map((run) => [run.id, sanitizeRun(run)]),
  )
  const envMap = new Map(collections.environments.map((env) => [env.id, env]))
  const scenarioMap = new Map(collections.scenarios.map((item) => [item.id, item]))
  const interfaceMap = new Map(collections.interfaces.map((item) => [item.id, item]))
  const suiteMap = new Map(collections.suites.map((item) => [item.id, item]))
  const planMap = new Map(collections.plans.map((item) => [item.id, item]))
  const batch = batchInput
  const plan = batch.planId ? planMap.get(batch.planId) : undefined
  const childRuns = batch.childRunIds.map((id) => safeRunsById.get(id)).filter((run): run is Run => run !== undefined)
  const suiteIds = planSuiteIds(plan, batch)
  const resolvedSuites = suiteIds.map((id) => suiteMap.get(id)).filter((suite): suite is Suite => suite !== undefined)
  const suiteOrder = new Map(suiteIds.map((id, index) => [id, index]))
  const primarySuite = batch.suiteId ? suiteMap.get(batch.suiteId) : undefined
  const envId = batchEnvironmentId(childRuns, plan)
  const skippedTargets: PlanSkippedTarget[] = (batch.skippedTargets ?? []).map((target) => ({
    id: target.id,
    title: target.title ?? target.id,
    kind: target.kind ?? '',
    reason: target.reason,
  }))
  const targetToSuite = new Map<string, Suite>()
  for (const suite of resolvedSuites) {
    const ids =
      suite.kind === 'scenario' ? suite.scenarioIds : suite.kind === 'web' ? suite.webScriptIds : suite.appScriptIds
    for (const id of ids) {
      if (!targetToSuite.has(id)) targetToSuite.set(id, suite)
    }
  }
  const suiteNameOf = (targetId: string | null): string => {
    if (targetId) {
      const matched = targetToSuite.get(targetId)
      if (matched) return matched.name
    }
    if (primarySuite) return primarySuite.name
    if (resolvedSuites[0]) return resolvedSuites[0].name
    return '未关联套件'
  }
  const suiteIdOf = (targetId: string | null): string => {
    if (targetId) {
      const matched = targetToSuite.get(targetId)
      if (matched) return matched.id
    }
    if (batch.suiteId) return batch.suiteId
    return resolvedSuites[0]?.id ?? 'other'
  }

  const cases: PlanCaseRow[] = childRuns.map((run) => {
    const row = caseRow(run, {
      envMap,
      scenarioMap,
      interfaceMap,
      suiteMap,
      planMap,
      batchByRun: new Map([[run.id, batch]]),
    })
    const targetId = targetIdFromRun(run)
    const suiteId = suiteIdOf(targetId)
    const suiteName = targetId ? (targetToSuite.get(targetId)?.name ?? suiteNameOf(targetId)) : suiteNameOf(null)
    return {
      ...row,
      suiteId,
      suiteName,
      name: row.name,
    }
  })

  const suiteAgg = new Map<string, PlanSuiteSummary>()
  const makeSuite = (suiteId: string, suiteName: string): PlanSuiteSummary => ({
    suiteId,
    suiteName,
    total: 0,
    passed: 0,
    failed: 0,
    running: 0,
    unfinished: 0,
    skipped: 0,
    passRate: null,
  })
  for (const suite of resolvedSuites) suiteAgg.set(suite.id, makeSuite(suite.id, suite.name))
  if (batch.suiteId && !suiteAgg.has(batch.suiteId)) {
    suiteAgg.set(batch.suiteId, makeSuite(batch.suiteId, primarySuite?.name ?? batch.suiteId))
  }
  const ensureSuite = (id: string, name: string): PlanSuiteSummary => {
    const existing = suiteAgg.get(id)
    if (existing) return existing
    const created = makeSuite(id, name)
    suiteAgg.set(id, created)
    return created
  }
  for (const row of cases) {
    const summary = ensureSuite(row.suiteId ?? 'other', row.suiteName ?? suiteNameOf(row.targetId))
    summary.total += 1
    if (row.bucket === 'passed') summary.passed += 1
    else if (row.bucket === 'failed') summary.failed += 1
    else if (row.bucket === 'running') summary.running += 1
    else summary.unfinished += 1
  }
  for (const skipped of skippedTargets) {
    const matched = targetToSuite.get(skipped.id)
    const suiteId = matched?.id ?? suiteIdOf(skipped.id)
    const summary = ensureSuite(suiteId, matched?.name ?? suiteNameOf(skipped.id))
    summary.skipped += 1
    summary.total += 1
  }
  const suites = [...suiteAgg.values()].sort((a, b) => {
    const orderA = suiteOrder.get(a.suiteId) ?? Number.MAX_SAFE_INTEGER
    const orderB = suiteOrder.get(b.suiteId) ?? Number.MAX_SAFE_INTEGER
    return orderA - orderB || a.suiteName.localeCompare(b.suiteName)
  })
  for (const suite of suites) {
    suite.passRate = percent(suite.passed, suite.passed + suite.failed + suite.unfinished)
  }

  const counts: ReportCounts = {
    total: batch.counts?.total ?? 0,
    passed: batch.counts?.passed ?? 0,
    failed: batch.counts?.failed ?? 0,
    canceled: batch.counts?.canceled ?? 0,
    interrupted: batch.counts?.interrupted ?? 0,
  }
  const finished = counts.passed + counts.failed + counts.canceled + counts.interrupted
  const active = ACTIVE_STATUSES.has(batch.status)
  const unfinished = counts.canceled + counts.interrupted
  const running = active ? Math.max(0, counts.total - finished) : 0
  const failedRuns = childRuns.filter((run) => run.status === 'failed' || run.status === 'error')
  const failureMap = new Map<string, PlanFailureGroup>()
  for (const run of failedRuns) {
    const signature = failureSignature(run)
    const existing = failureMap.get(signature)
    if (existing) {
      existing.count += 1
      existing.runIds.push(run.id)
    } else {
      failureMap.set(signature, {
        signature,
        label: signature.length > 120 ? `${signature.slice(0, 120)}…` : signature || '未提供失败原因',
        count: 1,
        runIds: [run.id],
        sampleError: (run.error || run.steps.find((step) => step.error)?.error || signature).slice(0, 800),
      })
    }
  }
  const failureGroups = [...failureMap.values()].sort(
    (a, b) => b.count - a.count || a.signature.localeCompare(b.signature),
  )
  const topFailedSuites = suites
    .filter((suite) => suite.failed > 0)
    .sort((a, b) => b.failed - a.failed || b.total - a.total || a.suiteName.localeCompare(b.suiteName))
    .slice(0, 5)
  const slowestCases = [...cases]
    .filter((row) => row.bucket !== 'running' && typeof row.durationMs === 'number')
    .sort((a, b) => (b.durationMs ?? 0) - (a.durationMs ?? 0))
    .slice(0, 10)
  const durationBySuite = suites
    .map((suite): PlanDurationSuite => {
      const rows = cases.filter((row) => row.suiteId === suite.suiteId && typeof row.durationMs === 'number')
      const totalDurationMs = rows.reduce((sum, row) => sum + (row.durationMs ?? 0), 0)
      const maxDurationMs = rows.reduce((max, row) => Math.max(max, row.durationMs ?? 0), 0)
      return {
        suiteId: suite.suiteId,
        suiteName: suite.suiteName,
        total: rows.length,
        totalDurationMs,
        avgDurationMs: rows.length > 0 ? Math.round(totalDurationMs / rows.length) : 0,
        maxDurationMs,
      }
    })
    .filter((suite) => suite.total > 0)
    .sort((a, b) => b.totalDurationMs - a.totalDurationMs)

  return {
    batchId: batch.id,
    planId: batch.planId ?? '',
    planName: plan?.name ?? batch.planId ?? '未关联计划',
    planDescription: plan?.description ?? '',
    environmentId: envId,
    environmentName: envId ? (envMap.get(envId)?.name ?? envId) : '未绑定环境',
    status: batch.status,
    bucket: batchBucket(batch.status),
    executionMode: batch.executionMode ?? (batch.concurrency && batch.concurrency > 1 ? 'parallel' : 'serial'),
    background: batch.background === true,
    startedAt: batch.createdAt,
    finishedAt: batch.finishedAt ?? null,
    durationMs: batchDurationMs(batch, childRuns, now),
    counts,
    targetCount: batch.targets?.length ?? counts.total + skippedTargets.length,
    skippedTargets,
    overview: {
      totalCases: counts.total,
      passed: counts.passed,
      failed: counts.failed,
      unfinished,
      running,
      skipped: skippedTargets.length,
      suiteCount: suites.length,
      passRate: percent(counts.passed, counts.passed + counts.failed + unfinished),
    },
    suites,
    cases,
    failureTotal: failedRuns.length,
    failureGroups,
    topFailedSuites,
    slowestCases,
    durationBySuite,
  }
}
