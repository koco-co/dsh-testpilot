import type { PerfResultData } from './perf.js'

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
  attempts?: Array<{ attempt: number; status: string; statusCode: number | null; ms: number; error: string | null; at: string }>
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
