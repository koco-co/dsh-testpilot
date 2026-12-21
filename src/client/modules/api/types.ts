/**
 * dsh-testpilot 接口自动化模块的本地视图类型。
 */
import type { ScenarioStepRecord } from '../scenario.js'

/** 接口自动化跨页上下文筛选：从节点流/接口详情跳到测试用例库并定位关联用例。 */
export const API_ACTIONS = {
  filterCases: 'api:ctx-cases',
} as const

export interface ApiCaseFilterPayload {
  scenarioId?: string
  interfaceId?: string
  openId?: string
  label?: string
}

export interface ApiAssertion {
  type: string
  path?: string
  expected?: unknown
  message?: string
}

export interface ApiExtract {
  name: string
  from: string
  path?: string
  expr?: string
}

export interface ApiItem {
  id: string
  name: string
  method: string
  path: string
  module: string
  summary: string
  status: string
  source: string
  headers: Record<string, string>
  body?: string
  assertions: ApiAssertion[]
  extracts: ApiExtract[]
  params?: Array<{ name: string; in: string; type?: string; required?: boolean }>
  responseFields?: string[]
  docSource?: { title: string; version?: string; fileName?: string; sourceId?: string; lastImportedAt?: string; reviewRequired?: boolean } | null
  responseExamples?: string[]
  /** 请求内容类型：application/json（默认）/ application/x-www-form-urlencoded / multipart/form-data。 */
  contentType?: string
  /** multipart / urlencoded 表单字段；文件字段执行时填本机绝对路径。 */
  formData?: Array<{ name: string; type: string; required?: boolean }>
  updatedAt: string
}

export interface EnvItem {
  id: string
  name: string
  baseUrl: string
  variables: Array<{ key: string; value: string; secret: boolean; masked?: string | null }>
  version?: number
  updatedAt: string
}

export interface CaseItem {
  id: string
  title: string
  kind: string
  status: string
  reviewStatus?: string
  interfaceId?: string | null
  scenarioId?: string | null
  priority?: string
  updatedAt?: string
  meta?: { createdAt: string; updatedAt: string }
}

export interface RunRecord {
  id: string
  kind: string
  status: string
  startedAt: string
  finishedAt?: string | null
  durationMs?: number | null
  ms?: number | null
  steps?: Array<{ name?: string; title?: string; method?: string; kind?: string; status?: string; statusCode?: number | null; error?: string | null; errorDetail?: string | null; ms?: number; durationMs?: number }>
  interfaceId?: string | null
  environmentId?: string | null
  error?: string | null
  errorDetail?: string | null
  request: { method: string; url: string }
  response?: { status: number; ms?: number; body?: string; bodyPreview?: string; durationMs?: number } | null
  extracted?: Record<string, string>
  assertions?: Array<{ name?: string; type?: string; passed: boolean; expected?: unknown; actual?: unknown; message?: string }>
  meta?: { createdAt: string; updatedAt: string }
}

export type RunItem = RunRecord

export interface SuiteItem {
  id: string
  name: string
  description: string
  kind?: string
  caseIds: string[]
  scenarioIds: string[]
  webScriptIds: string[]
  appScriptIds: string[]
  retryCount?: number
  envId: string | null
  version?: number
  updatedAt?: string
  meta?: { createdAt: string; updatedAt: string }
}

export interface FixtureItem {
  id: string
  name: string
  description: string
  before: string
  after: string
  steps?: ScenarioStepRecord[]
  version?: number
  updatedAt: string
}

export interface PlanItem {
  id: string
  name: string
  suiteId: string
  environmentId: string
  appProfileId?: string | null
  cron: string
  enabled: boolean
  version?: number
  lastRunId: string | null
  lastRunAt: string | null
  lastStatus?: string | null
  lastError?: string | null
  nextRunAt?: string | null
  updatedAt: string
}

export interface TrendDay {
  key: string
  label: string
  passed: number
  failed: number
}

export interface OverviewData {
  counts: Record<string, number>
  recentRuns?: RunRecord[]
  [key: string]: any
}
