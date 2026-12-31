/**
 * A21 测试报告中心跨端契约：总览、三类报告与计划执行详情。
 * 所有指标均由运行记录 / 批次记录聚合，报告本身不落库，因此不改变既有历史数据。
 */

export type ReportBucket = 'passed' | 'failed' | 'unfinished' | 'running'
export type ReportStatusFilter = '' | ReportBucket

export interface ReportOverview {
  total: number
  passed: number
  failed: number
  unfinished: number
  running: number
  completed: number
  passRate: number | null
  avgDurationMs: number | null
}

export interface ReportDailyPoint {
  /** UTC 日期 YYYY-MM-DD，与旧 reports/summary 一致。 */
  date: string
  total: number
  passed: number
  failed: number
  unfinished: number
  running: number
  passRate: number | null
}

export interface ReportFilters {
  days: number
  environmentId: string | null
  q: string
  status: ReportStatusFilter
}

export interface ReportCaseRow {
  id: string
  runId: string
  name: string
  targetId: string | null
  /** 本次运行的可读请求路径（如 /api/health），场景报告展示步骤实际请求路径。 */
  requestPath: string | null
  kind: string
  status: string
  bucket: ReportBucket
  durationMs: number | null
  startedAt: string
  finishedAt: string | null
  environmentId: string | null
  environmentName: string
  suiteId: string | null
  suiteName: string | null
  planId: string | null
  planName: string | null
  error: string | null
  defectId: string | null
  interfaceId: string | null
  sourceCaseId: string | null
}

export interface ReportCounts {
  total: number
  passed: number
  failed: number
  canceled: number
  interrupted: number
}

export interface ReportSuiteRow {
  id: string
  batchId: string
  suiteId: string | null
  suiteName: string
  planId: string | null
  planName: string | null
  environmentId: string | null
  environmentName: string
  status: string
  bucket: ReportBucket
  startedAt: string
  finishedAt: string | null
  durationMs: number | null
  counts: ReportCounts
  running: number
  unfinished: number
  progress: number | null
  skippedCount: number
  childRunCount: number
}

export interface ReportPlanRow extends ReportSuiteRow {
  planId: string
  planName: string
  suiteCount: number
  executionMode: string
  concurrency: number | null
  background: boolean
  targetCount: number
  skippedCount: number
}

export interface ReportCenterResponse {
  generatedAt: string
  filters: ReportFilters
  overview: ReportOverview
  daily: ReportDailyPoint[]
  cases: ReportCaseRow[]
  casesTotal: number
  suites: ReportSuiteRow[]
  suitesTotal: number
  plans: ReportPlanRow[]
  plansTotal: number
}

export interface PlanSkippedTarget {
  id: string
  title: string
  kind: string
  reason: string
}

export interface PlanSuiteSummary {
  suiteId: string
  suiteName: string
  total: number
  passed: number
  failed: number
  running: number
  unfinished: number
  skipped: number
  passRate: number | null
}

export interface PlanFailureGroup {
  signature: string
  label: string
  count: number
  runIds: string[]
  sampleError: string
}

export interface PlanCaseRow extends ReportCaseRow {
  suiteId: string | null
  suiteName: string | null
  attempts?: number
}

export interface PlanDurationSuite {
  suiteId: string
  suiteName: string
  total: number
  totalDurationMs: number
  avgDurationMs: number
  maxDurationMs: number
}

export interface PlanReportOverview {
  totalCases: number
  passed: number
  failed: number
  unfinished: number
  running: number
  skipped: number
  suiteCount: number
  passRate: number | null
}

export interface PlanReportDetail {
  batchId: string
  planId: string
  planName: string
  planDescription: string
  environmentId: string | null
  environmentName: string
  status: string
  bucket: ReportBucket
  executionMode: string
  background: boolean
  startedAt: string
  finishedAt: string | null
  durationMs: number | null
  counts: ReportCounts
  targetCount: number
  skippedTargets: PlanSkippedTarget[]
  overview: PlanReportOverview
  suites: PlanSuiteSummary[]
  cases: PlanCaseRow[]
  failureTotal: number
  failureGroups: PlanFailureGroup[]
  topFailedSuites: PlanSuiteSummary[]
  slowestCases: PlanCaseRow[]
  durationBySuite: PlanDurationSuite[]
}
