import type { PerfResultData } from './perf.js'
import type { WebBrowser } from '../../shared/entities.js'

/** 跨模块共享的环境变量条目视图。 */
export interface EnvVariableItem {
  key: string
  value: string
  secret: boolean
  type?: 'text' | 'number' | 'boolean' | 'secret'
  masked?: string | null
}

/** 跨模块共享的测试环境基础视图。 */
export interface SharedEnvItem {
  id: string
  name: string
  baseUrl: string
  variables?: EnvVariableItem[]
  version?: number
  updatedAt?: string
}

/** 跨模块共享的测试套件基础视图（已对齐后端 suiteSchema，无过期 caseIds 字段）。 */
export interface SharedSuiteItem {
  id: string
  name: string
  description: string
  kind?: string
  scenarioIds?: string[]
  webScriptIds: string[]
  appScriptIds: string[]
  browsers?: WebBrowser[]
  retryCount?: number
  executionMode?: 'serial' | 'parallel'
  concurrency?: number
  disabledIds?: string[]
  envId: string | null
  version?: number
  updatedAt?: string
  meta?: { createdAt: string; updatedAt: string }
}

/** 跨模块共享的运行记录最小公共字段。 */
export interface BaseRunRecord {
  id: string
  kind: string
  status: string
  startedAt: string
  finishedAt?: string | null
  durationMs?: number | null
  error?: string | null
  errorDetail?: string | null
  environmentId?: string | null
  request: { method: string; url: string }
  meta?: { createdAt: string; updatedAt: string }
}

/** 单条断言结果：接口、节点流与 Web 用例共用。 */
export interface RunAssertion {
  type: string
  ok: boolean
  expected: unknown
  actual: unknown
  message: string
}

/** AI 失败归因结果：只引用执行证据，不修改用例与断言。 */
export interface RunAnalysis {
  cause?: 'case' | 'env' | 'product' | string
  summary: string
  rootCause: string
  evidence: string[]
  suggestions: string[]
  model: string
  at: string
}

/** Web 沙箱执行审计（#152）：运行中心直接展示。 */
export interface WebRunAudit {
  scriptId: string
  scriptName: string
  scriptCreator: 'human' | 'ai'
  sourceCaseId?: string | null
  batchId?: string | null
  permissionMode: 'vm-isolated'
  networkAccessed: boolean
}

/** 运行记录里的单步骤结果（节点流 / Web 用例）。 */
export interface RunStepResult {
  index: number
  nodeId: string
  name: string
  kind: string
  status: string
  statusCode: number | null
  ms: number
  assertions?: RunAssertion[]
  extracted?: Record<string, string>
  attempts?: Array<{
    attempt: number
    status: string
    statusCode: number | null
    ms: number
    error: string | null
    at: string
  }>
  error: string | null
  /** 中文主文案对应的原始底层错误，供查看详情折叠显示（旧记录可缺省）。 */
  errorDetail?: string | null
}

/** 一次运行记录：单接口调试、节点流、Web 用例与性能压测共用。 */
export interface RunRecord {
  id: string
  kind: string
  status: string
  heartbeatAt?: string | null
  workerId?: string | null
  interruptedReason?: string | null
  selfHealVerified?: boolean
  selfHealRolledBack?: boolean
  selfHealRolledBackAt?: string | null
  selfHealAttempts?: number
  selfHealCopyOf?: string | null
  selfHealAttempt?: number
  selfHealStatus?: 'passed' | 'failed' | 'blocked'
  selfHealClassification?: 'script_or_contract' | 'env_or_flaky' | 'real_defect' | 'blocked'
  selfHealModel?: string
  selfHealSummary?: string
  selfHealReason?: string
  selfHealPatchDescription?: string
  selfHealStepPatches?: Array<{
    nodeId: string
    assertions?: RunAssertion[]
    headers?: Record<string, string>
    body?: string | null
    extracts?: unknown[]
  }>
  selfHealInterfacePatch?: {
    assertions?: RunAssertion[]
    headers?: Record<string, string>
    body?: string | null
    extracts?: unknown[]
  }
  selfHealLastVerifyRunId?: string | null
  selfHealAppliedAt?: string
  selfHealVerifiedAt?: string
  selfHealPatchedSource?: string
  isTrialRun?: boolean
  triageConclusion?: 'unassigned' | 'env_or_flaky' | 'script_or_contract' | 'real_defect'
  triageOverriddenBy?: 'human' | 'ai'
  triageOverriddenAt?: string
  triageNote?: string
  startedAt: string
  updatedAt?: string
  finishedAt?: string | null
  interfaceId: string | null
  environmentId: string | null
  sourceCaseId?: string | null
  request: { method: string; url: string; headers?: Record<string, string>; body?: string | null }
  response: { status: number | null; ms: number; bodyPreview: string } | null
  assertions: RunAssertion[]
  extracted: Record<string, string>
  error: string | null
  /** 中文主文案对应的原始底层错误，供查看详情折叠显示（旧记录可缺省）。 */
  errorDetail?: string | null
  /** 一键创建缺陷后回填的缺陷编号。 */
  defectId: string | null
  /** 人工触发的 AI 失败归因结果。 */
  analysis: RunAnalysis | null
  /** 节点流 / Web 用例的逐步骤执行结果（kind=scenario|web 时存在）。 */
  steps?: RunStepResult[]
  /** Web 运行证据相对路径（截图 / trace）。 */
  artifacts?: string[]
  /** Web 沙箱审计（#152）。 */
  webAudit?: WebRunAudit | null
  /** 数据驱动执行时本行使用的数据（JSON 文本）。 */
  dataRow?: string | null
  /** 性能压测汇总（kind=perf 时存在）。 */
  perf?: PerfResultData | null
}
