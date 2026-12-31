/**
 * dsh-testpilot 接口自动化模块的本地视图类型。
 */
import type { ScenarioStepRecord } from '../scenario.js'
import type { BaseRunRecord, EnvVariableItem, SharedEnvItem, SharedSuiteItem } from '../run-types.js'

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

export interface ProtocolDocItem {
  protocol: 'websocket' | 'mqtt'
  title: string
  version: string
  connection: Array<{ label: string; value: string }>
  clientMessages: Array<{ name: string; description: string; fields: string[] }>
  serverMessages: Array<{ name: string; description: string; fields: string[] }>
  subscribeTopics: Array<{ name: string; description: string; fields: string[] }>
  closeCodes: Array<{ code: string; meaning: string; action: string }>
  attributes: Array<{ label: string; value: string }>
  sourceSection: string
  sourceFile: string
}

export interface ApiItem {
  id: string
  name: string
  method: string
  /** A5 协议类型：http / websocket / mqtt（旧数据缺省按 http）。 */
  protocol?: 'http' | 'websocket' | 'mqtt'
  /** A5 协议文档结构（WebSocket / MQTT 资产）。 */
  protocolDoc?: ProtocolDocItem | null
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
  docSource?: {
    title: string
    version?: string
    fileName?: string
    sourceId?: string
    lastImportedAt?: string
    reviewRequired?: boolean
  } | null
  responseExamples?: string[]
  /** 请求内容类型：application/json（默认）/ application/x-www-form-urlencoded / multipart/form-data。 */
  contentType?: string
  /** multipart / urlencoded 表单字段；文件字段执行时填本机绝对路径。 */
  formData?: Array<{ name: string; type: string; required?: boolean }>
  updatedAt: string
}

export interface EnvItem extends SharedEnvItem {
  variables: EnvVariableItem[]
  scope?: 'api' | 'web' | 'perf'
  isDefault?: boolean
  accounts?: Array<{
    id?: string
    role: string
    username: string
    passwordVariable?: string
    tokenVariable?: string
    note?: string
  }>
  websocket?: { url: string; subprotocol: string; connectTimeoutMs: number; reconnect: number }
  mqtt?: { brokerUrl: string; clientIdPrefix: string; keepaliveSec: number; qos: 0 | 1 | 2; cleanSession: boolean }
  authConfig?: {
    type?: 'none' | 'bearer' | 'api_key' | 'login_fixture'
    headerName?: string
    tokenRef?: string
    fixtureId?: string | null
  }
  defaultDbConnectionId?: string | null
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

export interface RunRecord extends BaseRunRecord {
  ms?: number | null
  steps?: Array<{
    name?: string
    title?: string
    method?: string
    kind?: string
    status?: string
    statusCode?: number | null
    error?: string | null
    errorDetail?: string | null
    ms?: number
    durationMs?: number
  }>
  interfaceId?: string | null
  protocolLogs?: string[]
  response?: {
    status: number
    ms?: number
    headers?: Record<string, string>
    body?: string
    bodyPreview?: string
    durationMs?: number
  } | null
  extracted?: Record<string, string>
  assertions?: Array<{
    name?: string
    type?: string
    passed: boolean
    expected?: unknown
    actual?: unknown
    message?: string
  }>
}

export type RunItem = RunRecord

export interface SuiteItem extends SharedSuiteItem {
  scenarioIds: string[]
}

export interface FixtureItem {
  id: string
  name: string
  description: string
  before: string
  after: string
  steps?: ScenarioStepRecord[]
  afterSteps?: ScenarioStepRecord[]
  outputs?: string[]
  status?: 'draft' | 'confirmed'
  version?: number
  updatedAt: string
}

export interface PlanItem {
  id: string
  name: string
  description?: string
  suiteId: string | null
  suiteIds?: string[]
  suiteCount?: number
  environmentId: string
  appProfileId?: string | null
  cron: string
  enabled: boolean
  paused?: boolean
  authCredentialId?: string | null
  version?: number
  lastRunId: string | null
  lastRunAt: string | null
  lastStatus?: string | null
  lastError?: string | null
  nextRunAt?: string | null
  scheduleError?: string | null
  updatedAt: string
}

export interface PlanRunSummary {
  id: string
  status: string
  startedAt?: string | null
  finishedAt?: string | null
  durationMs?: number | null
}

export interface PlanMemberDetail {
  id: string
  title: string
  kind: string
  status: string
  enabled: boolean
  lastRun: PlanRunSummary | null
}

export interface PlanSuiteDetail {
  id: string
  name: string
  exists: boolean
  kind: string | null
  executionMode?: 'serial' | 'parallel'
  concurrency?: number
  disabledIds?: string[]
  members: PlanMemberDetail[]
}

export interface PlanDetailData {
  plan: PlanItem
  suites: PlanSuiteDetail[]
  lastBatch: {
    id: string
    status: string
    counts: { total: number; passed: number; failed: number; canceled: number; interrupted: number }
    skippedTargets: Array<{ id: string; title?: string; kind?: string; reason?: string }>
    createdAt: string
    finishedAt: string | null
    durationMs: number | null
    error: string | null
  } | null
  lastRun: PlanRunSummary | null
  stats: { total: number; passed: number; failed: number; other: number; durationMs: number | null }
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
