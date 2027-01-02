/**
 * 缺陷、性能测试、APP 设备/脚本与运行记录实体 Schema（由 entities.ts 拆分）。
 */
import { z } from 'zod'
import { ASSERTION_TYPE, HTTP_METHOD, INTERFACE_METHOD, meta, RUN_STATUS } from './base.js'
import { runStepSchema, SCRIPT_SYNC_STATUS, TRIAGE_CONCLUSION, WEB_BROWSER } from './api.js'
import { scenarioSchema } from './api.js'
import {
  SELF_HEAL_CLASSIFICATION,
  SELF_HEAL_STATUS,
  selfHealInterfacePatchSchema,
  selfHealPatchedInterfaceSchema,
  selfHealPrevSnapshotSchema,
  selfHealStepPatchSchema,
} from './self-heal.js'

export const DEFECT_SEVERITY = z.enum(['blocker', 'critical', 'normal', 'minor'])
export const DEFECT_STATUS = z.enum([
  'draft',
  'open',
  'in_progress',
  'resolved',
  'closed',
  'rejected',
  'duplicate',
  'cannot_reproduce',
])

/** 失败三因归类：用例问题 / 环境问题 / 产品缺陷。 */
export const ANALYSIS_CAUSE = z.enum(['case', 'env', 'product'])

/** AI 失败归因结果：必须引用执行证据，只给建议，不改用例/断言。 */
export const runAnalysisSchema = z.object({
  /** 三因归类（v1.2.6）：用例问题 / 环境问题 / 产品缺陷。 */
  cause: ANALYSIS_CAUSE.default('product'),
  summary: z.string().max(2000),
  rootCause: z.string().max(2000),
  evidence: z.array(z.string().max(1000)).max(10).default([]),
  suggestions: z.array(z.string().max(1000)).max(10).default([]),
  model: z.string().max(200),
  at: z.string(),
})

/** 缺陷：可从失败运行一键创建，状态流转 open → in_progress → resolved → closed。 */
export const defectSchema = z.object({
  id: z.string().regex(/^BUG-\d{3,}$/),
  projectId: z.string(),
  runId: z
    .string()
    .regex(/^RUN-\d{3,}$/)
    .nullable()
    .default(null),
  /** 引用的功能级共享步骤 ID 列表（SSTEP-###，#445）。 */
  sharedStepIds: z
    .array(z.string().regex(/^SSTEP-\d{3,}$/))
    .max(20)
    .optional(),
  /** 关联的 Web 自动化脚本（WEB-###，#187）。 */
  webScriptId: z
    .string()
    .regex(/^WEB-\d{3,}$/)
    .nullable()
    .optional(),
  /** 关联的 APP 自动化脚本（APP-###，#189）。 */
  appScriptId: z
    .string()
    .regex(/^APP-\d{3,}$/)
    .nullable()
    .optional(),
  /** 一对多跨端自动化脚本关联（PRD 3.3）。 */
  linkedScenarios: z.array(z.string().regex(/^SCN-\d{3,}$/)).optional(),
  linkedWebScripts: z.array(z.string().regex(/^WEB-\d{3,}$/)).optional(),
  linkedAppScripts: z.array(z.string().regex(/^APP-\d{3,}$/)).optional(),
  pendingUpdate: z.boolean().optional(),
  aggregatedStatus: z.enum(['passed', 'failed', 'incomplete', 'unlinked']).optional(),
  title: z.string().min(1).max(200),
  severity: DEFECT_SEVERITY.default('normal'),
  status: DEFECT_STATUS.default('open'),
  description: z.string().max(4000).default(''),
  expected: z.string().max(2000).default(''),
  actual: z.string().max(2000).default(''),
  steps: z.array(z.string().max(2000)).max(30).default([]),
  assignee: z.string().max(40).default(''),
  /** 关联版本/里程碑（用于按发版维度聚合与阻断评估，#454）。 */
  milestone: z.string().max(80).optional(),
  /** 从已解决/已关闭重新打开的累计次数（#454）。 */
  reopenCount: z.number().int().min(0).optional(),
  caseIds: z.array(z.string().regex(/^CASE-\d{3,}$/)).optional(),
  similarSignature: z.string().max(300).optional(),
  reproduceCount: z.number().int().min(1).optional(),
  retestRunIds: z.array(z.string().regex(/^RUN-\d{3,}$/)).optional(),
  /** 外部缺陷平台同步信息（当前支持 GitHub Issues，#459）。 */
  externalSource: z.enum(['github']).optional(),
  externalRepo: z.string().max(120).optional(),
  externalId: z.string().max(40).optional(),
  externalUrl: z.string().max(500).optional(),
  externalState: z.enum(['open', 'closed']).optional(),
  lastSyncedAt: z.string().optional(),
  ...meta,
})

/** 性能测试场景（v1.6）：本机 HTTP 压测配置。 */
export const perfScenarioSchema = z.object({
  id: z.string().regex(/^PERF-\d{3,}$/),
  projectId: z.string().nullable().optional(),
  name: z.string().trim().min(1).max(120),
  description: z.string().max(500).default(''),
  method: HTTP_METHOD.default('GET'),
  url: z.string().trim().min(1).max(2_000),
  headers: z.record(z.string(), z.string()).default({}),
  body: z.string().max(200_000).nullable().default(null),
  vus: z.number().int().min(1).max(500).default(5),
  rampUpSec: z.number().int().min(0).max(600).default(0),
  scenarioId: z
    .string()
    .regex(/^SCN-\d{3,}$/)
    .nullable()
    .optional(),
  durationSec: z.number().int().min(1).max(120).default(10),
  /** 绑定的压测数据集（v1.13）：请求按数据行轮换替换 {{key}} 占位符。 */
  datasetId: z
    .string()
    .regex(/^PDATA-\d{3,}$/)
    .nullable()
    .default(null),
  /** 变量注入环境（#113）：请求头、请求体与 URL 中的 {{变量}} 从该环境解析，密钥变量运行时读取 DSH credentials。 */
  environmentId: z
    .string()
    .regex(/^ENV-\d{3,}$/)
    .nullable()
    .default(null),
  /** 场景状态（#83）：AI 生成的场景先落草稿，人工确认后才允许开始压测。 */
  status: z.enum(['draft', 'confirmed']).default('confirmed'),
  /** 场景来源（#83）：manual 为人工登记，ai 为 AI 生成。 */
  source: z.enum(['manual', 'ai']).default('manual'),
  /** 可选 SLA 阈值（P95 延迟上限 / 错误率上限），用于压测运行自动判定通过/失败。 */
  sla: z
    .object({
      maxP95Ms: z.number().positive().max(60_000).optional(),
      maxP99Ms: z.number().positive().max(120_000).optional(),
      maxErrorRate: z.number().min(0).max(1).optional(),
      degradeThresholdPct: z.number().min(1).max(200).optional(),
    })
    .optional(),
  meta: z.object({
    createdAt: z.string(),
    updatedAt: z.string(),
    createdBy: z.enum(['human', 'ai']).default('human'),
    version: z.number().int().min(1).optional(),
  }),
})
export const perfScenarioCreate = z.object({
  name: z.string().trim().min(1).max(120),
  description: z.string().max(500).optional(),
  method: HTTP_METHOD.optional(),
  url: z.string().trim().min(1).max(2_000),
  headers: z.record(z.string(), z.string()).optional(),
  body: z.string().max(200_000).nullable().optional(),
  vus: z.number().int().min(1).max(500).optional(),
  rampUpSec: z.number().int().min(0).max(600).optional(),
  scenarioId: z
    .string()
    .regex(/^SCN-\d{3,}$/)
    .nullable()
    .optional(),
  durationSec: z.number().int().min(1).max(120).optional(),
  datasetId: z
    .string()
    .regex(/^PDATA-\d{3,}$/)
    .nullable()
    .optional(),
  environmentId: z
    .string()
    .regex(/^ENV-\d{3,}$/)
    .nullable()
    .optional(),
  status: z.enum(['draft', 'confirmed']).optional(),
  source: z.enum(['manual', 'ai']).optional(),
  sla: z
    .object({
      maxP95Ms: z.number().positive().max(60_000).optional(),
      maxP99Ms: z.number().positive().max(120_000).optional(),
      maxErrorRate: z.number().min(0).max(1).optional(),
      degradeThresholdPct: z.number().min(1).max(200).optional(),
    })
    .optional(),
})
export const perfScenarioPatch = z.object({
  status: z.enum(['draft', 'confirmed']).optional(),
  description: z.string().max(500).optional(),
  method: HTTP_METHOD.optional(),
  url: z.string().trim().min(1).max(2_000).optional(),
  headers: z.record(z.string(), z.string()).optional(),
  body: z.string().max(200_000).nullable().optional(),
  vus: z.number().int().min(1).max(500).optional(),
  rampUpSec: z.number().int().min(0).max(600).optional(),
  scenarioId: z
    .string()
    .regex(/^SCN-\d{3,}$/)
    .nullable()
    .optional(),
  durationSec: z.number().int().min(1).max(120).optional(),
  datasetId: z
    .string()
    .regex(/^PDATA-\d{3,}$/)
    .nullable()
    .optional(),
  environmentId: z
    .string()
    .regex(/^ENV-\d{3,}$/)
    .nullable()
    .optional(),
  sla: z
    .object({
      maxP95Ms: z.number().positive().max(60_000).optional(),
      maxErrorRate: z.number().min(0).max(1).optional(),
    })
    .nullable()
    .optional(),
})
export type PerfScenario = z.infer<typeof perfScenarioSchema>

/** 压测数据集（v1.13）：每行是一组 {{变量}} 值，压测时按请求轮换使用。 */
export const perfDatasetSchema = z.object({
  id: z.string().regex(/^PDATA-\d{3,}$/),
  projectId: z.string().nullable().optional(),
  name: z.string().trim().min(1).max(120),
  description: z.string().max(500).default(''),
  rows: z.array(z.record(z.string(), z.string())).min(1).max(500),
  meta: z.object({ createdAt: z.string(), updatedAt: z.string(), createdBy: z.enum(['human', 'ai']).default('human') }),
})
export const perfDatasetCreate = z.object({
  name: z.string().trim().min(1).max(120),
  description: z.string().max(500).optional(),
  rows: z.array(z.record(z.string(), z.string())).min(1).max(500),
})
export const perfDatasetPatch = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  description: z.string().max(500).optional(),
  rows: z.array(z.record(z.string(), z.string())).min(1).max(500).optional(),
})
export type PerfDataset = z.infer<typeof perfDatasetSchema>

/** 压测计划（v1.13）：按 cron 定时执行压测场景。 */
export const perfPlanSchema = z.object({
  id: z.string().regex(/^PPLAN-\d{3,}$/),
  /** 所属测试工作区；历史记录缺省时归默认工作区。 */
  projectId: z.string().default('PROJ-001'),
  name: z.string().trim().min(1).max(120),
  scenarioId: z.string().regex(/^PERF-\d{3,}$/),
  cron: z.string().trim().min(1).max(120),
  enabled: z.boolean().default(false),
  paused: z.boolean().default(false).optional(),
  authCredentialId: z.string().nullable().default(null).optional(),
  lastRunAt: z.string().nullable().default(null),
  lastRunId: z
    .string()
    .regex(/^RUN-\d{3,}$/)
    .nullable()
    .default(null),
  lastError: z.string().max(500).nullable().default(null),
  /** 计划本身的最后修改时间（与 meta.updatedAt 同步，便于列表排序）。 */
  updatedAt: z.string().optional(),
  meta: z.object({ createdAt: z.string(), updatedAt: z.string(), createdBy: z.enum(['human', 'ai']).default('human') }),
})
export const perfPlanCreate = z.object({
  name: z.string().trim().min(1).max(120),
  scenarioId: z.string().regex(/^PERF-\d{3,}$/),
  cron: z.string().trim().min(1).max(120),
  enabled: z.boolean().optional(),
  authCredentialId: z.string().nullable().optional(),
  credentialId: z.string().nullable().optional(),
})
export const perfPlanPatch = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  scenarioId: z
    .string()
    .regex(/^PERF-\d{3,}$/)
    .optional(),
  cron: z.string().trim().min(1).max(120).optional(),
  enabled: z.boolean().optional(),
  paused: z.boolean().optional(),
  authCredentialId: z.string().nullable().optional(),
  credentialId: z.string().nullable().optional(),
})
export type PerfPlan = z.infer<typeof perfPlanSchema>

/** 服务器数据采集面板（v1.15）：一条 PromQL 查询 + 展示单位/分类，保存后可复用。 */
export const PERF_PANEL_CATEGORY = z.enum(['network', 'mysql', 'redis', 'custom'])
export const perfCollectorPanelSchema = z.object({
  id: z.string().regex(/^PANEL-\d{3,}$/),
  name: z.string().trim().min(1).max(120),
  expr: z.string().trim().min(1).max(2_000),
  category: PERF_PANEL_CATEGORY.default('custom'),
  unit: z.string().max(40).default(''),
})

/**
 * 服务器数据采集器（v1.15）：Prometheus 兼容 HTTP 数据源（/api/v1/query_range）。
 * 只允许回环地址（与接口/压测一致）；本机可用 examples/target 的 /metrics 桩验证链路。
 */
export const perfCollectorSchema = z.object({
  id: z.string().regex(/^PCOLL-\d{3,}$/),
  // 工作区隔离后 projectId 可能是 DSH 工作区 UUID（非 PROJ-xxx），与其他实体保持一致按字符串存储。
  projectId: z.string().nullable().default(null),
  name: z.string().trim().min(1).max(120),
  description: z.string().max(500).default(''),
  baseUrl: z.string().trim().min(1).max(1_000),
  panels: z.array(perfCollectorPanelSchema).max(12).default([]),
  meta: z.object({ createdAt: z.string(), updatedAt: z.string(), createdBy: z.enum(['human', 'ai']).default('human') }),
})
export const perfCollectorCreate = z.object({
  name: z.string().trim().min(1).max(120),
  description: z.string().max(500).optional(),
  baseUrl: z.string().trim().min(1).max(1_000),
})
export const perfCollectorPatch = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  description: z.string().max(500).optional(),
  baseUrl: z.string().trim().min(1).max(1_000).optional(),
  panels: z.array(perfCollectorPanelSchema).max(12).optional(),
})
export type PerfCollector = z.infer<typeof perfCollectorSchema>

/** 单次压测汇总（写入 Run.perf）。分位数与逐秒序列为 v1.9 新增，全部 optional 以兼容旧运行记录。 */
export const perfSeriesPointSchema = z.object({
  /** 运行开始后的第几秒（0 起）。允许负值仅为了容忍 v1.9 开发期一次时钟混用缺陷写入的旧记录。 */
  sec: z.number().int(),
  total: z.number().int().nonnegative(),
  success: z.number().int().nonnegative(),
  failed: z.number().int().nonnegative(),
  avgMs: z.number().nonnegative(),
  p50Ms: z.number().nonnegative().optional(),
  p90Ms: z.number().nonnegative().optional(),
  p95Ms: z.number().nonnegative().optional(),
  p99Ms: z.number().nonnegative().optional(),
})
export const perfMonitorSnapshotSchema = z.object({
  capturedAt: z.string(),
  source: z.enum(['host', 'prometheus', 'hybrid']).default('host'),
  degradeReason: z.string().max(300).optional(),
  cpuCores: z.number().int().positive().optional(),
  loadAvg1m: z.number().nonnegative().nullable().optional(),
  cpuLoadPct: z.number().nonnegative().nullable().optional(),
  memUsedPct: z.number().min(0).max(100).nullable().optional(),
  rssMb: z.number().nonnegative().nullable().optional(),
  heapUsedMb: z.number().nonnegative().nullable().optional(),
  panels: z
    .array(
      z.object({
        title: z.string().max(120),
        expr: z.string().max(500),
        avg: z.number(),
        max: z.number(),
        last: z.number(),
        unit: z.string().max(40).optional(),
      }),
    )
    .max(12)
    .optional(),
})
export type PerfMonitorSnapshot = z.infer<typeof perfMonitorSnapshotSchema>

export const perfResultSchema = z.object({
  scenarioId: z.string().optional(),
  linkedScenarioId: z.string().nullable().optional(),
  vus: z.number().int().nonnegative(),
  rampUpSec: z.number().int().min(0).max(600).optional(),
  durationSec: z.number().int().nonnegative(),
  total: z.number().int().nonnegative(),
  success: z.number().int().nonnegative(),
  failed: z.number().int().nonnegative(),
  avgMs: z.number().nonnegative(),
  p50Ms: z.number().nonnegative().optional(),
  p90Ms: z.number().nonnegative().optional(),
  p95Ms: z.number().nonnegative(),
  p99Ms: z.number().nonnegative().optional(),
  maxMs: z.number().nonnegative().optional(),
  /** 每秒成功请求数（TPS）。 */
  tps: z.number().nonnegative().optional(),
  rps: z.number().nonnegative(),
  errorRate: z.number().nonnegative(),
  errors: z.record(z.string(), z.number().int().nonnegative()).default({}),
  /** 逐秒吞吐/延迟序列，用于压测报告的吞吐与分位图。 */
  series: z.array(perfSeriesPointSchema).max(600).optional(),
  /** 固化在运行记录中的系统/采集器监控快照（P1-5）。 */
  monitorSnapshot: perfMonitorSnapshotSchema.nullable().optional(),
  /** 本次压测使用的数据行数（v1.13，数据驱动压测）。 */
  datasetRows: z.number().int().nonnegative().optional(),
  /** 本次请求实际注入的请求头名称（#113）：仅名称，值不回传，用于报告说明鉴权头已生效。 */
  injectedHeaders: z.array(z.string().max(100)).max(50).optional(),
  /** 达到单次请求上限而提前结束（v1.17.x）：前端据此提示报告不完整。 */
  capped: z.boolean().optional(),
  /** 单次请求上限值，capped 为 true 时给出。 */
  capLimit: z.number().int().positive().optional(),
})
export type PerfResult = z.infer<typeof perfResultSchema>

/** Android/iOS 设备登记：支持手工登记与 adb 实时探测，供设备工作台与 Appium 回放使用。 */
export const DEVICE_PLATFORM = z.enum(['android', 'ios'])
export const DEVICE_STATUS = z.enum(['online', 'offline', 'busy', 'unauthorized'])
export const deviceSchema = z.object({
  id: z.string().regex(/^DEV-\d{3,}$/),
  projectId: z.string().nullable().optional(),
  name: z.string().trim().min(1).max(120),
  platform: DEVICE_PLATFORM.default('android'),
  serial: z.string().trim().max(200).default(''),
  status: DEVICE_STATUS.default('offline'),
  source: z.enum(['manual', 'adb']).default('manual'),
  note: z.string().max(500).default(''),
  meta: z.object({ createdAt: z.string(), updatedAt: z.string(), createdBy: z.enum(['human', 'ai']).default('human') }),
})
export const deviceCreate = z.object({
  name: z.string().trim().min(1).max(120),
  platform: DEVICE_PLATFORM.optional(),
  serial: z.string().trim().max(200).optional(),
  status: DEVICE_STATUS.optional(),
  note: z.string().max(500).optional(),
})
export const devicePatch = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  platform: DEVICE_PLATFORM.optional(),
  serial: z.string().trim().max(200).optional(),
  status: DEVICE_STATUS.optional(),
  note: z.string().max(500).optional(),
})
export type DeviceRecord = z.infer<typeof deviceSchema>

/** APP 自动化用例：Appium/WebdriverIO 脚本资产，支持单脚本与串行套件真机/模拟器回放。 */
export const appScriptSchema = z.object({
  id: z.string().regex(/^APP-\d{3,}$/),
  projectId: z.string().nullable().optional(),
  name: z.string().trim().min(1).max(120),
  platform: DEVICE_PLATFORM.default('android'),
  description: z.string().max(500).default(''),
  source: z.string().max(200_000).default(''),
  /** 来源功能用例（CASE-###，#189）。 */
  sourceCaseId: z
    .string()
    .regex(/^CASE-\d{3,}$/)
    .nullable()
    .optional(),
  status: z.enum(['draft', 'confirmed', 'deprecated']).optional(),
  syncStatus: SCRIPT_SYNC_STATUS.optional(),
  lastRunId: z
    .string()
    .regex(/^RUN-\d{3,}$/)
    .nullable()
    .default(null),
  meta: z.object({
    createdAt: z.string(),
    updatedAt: z.string(),
    createdBy: z.enum(['human', 'ai']).default('human'),
    version: z.number().int().min(1).optional(),
  }),
})
export const appScriptCreate = z.object({
  name: z.string().trim().min(1).max(120),
  platform: DEVICE_PLATFORM.optional(),
  description: z.string().max(500).optional(),
  source: z.string().max(200_000).optional(),
  status: z.enum(['draft', 'confirmed', 'deprecated']).optional(),
  sourceCaseId: z
    .string()
    .regex(/^CASE-\d{3,}$/)
    .nullable()
    .optional(),
  rebind: z.boolean().optional(),
})
export const appScriptPatch = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  platform: DEVICE_PLATFORM.optional(),
  description: z.string().max(500).optional(),
  source: z.string().max(200_000).optional(),
  status: z.enum(['draft', 'confirmed', 'deprecated']).optional(),
  expectedVersion: z.number().int().min(1).optional(),
})
export type AppScript = z.infer<typeof appScriptSchema>

/** APP 公共流程：可复用的步骤片段，供 APP 脚本与串行套件引用。 */
export const appFlowSchema = z.object({
  id: z.string().regex(/^AFLOW-\d{3,}$/),
  projectId: z.string().nullable().optional(),
  name: z.string().trim().min(1).max(120),
  description: z.string().max(500).default(''),
  content: z.string().max(200_000).default(''),
  meta: z.object({ createdAt: z.string(), updatedAt: z.string(), createdBy: z.enum(['human', 'ai']).default('human') }),
})
export const appFlowCreate = z.object({
  name: z.string().trim().min(1).max(120),
  description: z.string().max(500).optional(),
  content: z.string().max(200_000).optional(),
})
export const appFlowPatch = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  description: z.string().max(500).optional(),
  content: z.string().max(200_000).optional(),
})
export type AppFlow = z.infer<typeof appFlowSchema>

/** Web 沙箱运行审计：随运行记录保存，运行中心可直接查看。 */
export const webRunAuditSchema = z.object({
  scriptId: z.string().regex(/^WEB-\d{3,}$/),
  scriptName: z.string().max(120),
  scriptCreator: z.enum(['human', 'ai']),
  sourceCaseId: z
    .string()
    .regex(/^CASE-\d{3,}$/)
    .nullable()
    .optional(),
  batchId: z
    .string()
    .regex(/^ABATCH-\d{3,}$/)
    .nullable()
    .optional(),
  permissionMode: z.literal('vm-isolated'),
  networkAccessed: z.boolean(),
})

export const runSchema = z.object({
  id: z.string().regex(/^RUN-\d{3,}$/),
  projectId: z.string(),
  kind: z.enum(['debug', 'interface', 'scenario', 'web', 'perf', 'app']),
  interfaceId: z.string().nullable(),
  environmentId: z.string().nullable(),
  /** 来源功能用例快照（CASE-###，#187）。 */
  sourceCaseId: z
    .string()
    .regex(/^CASE-\d{3,}$/)
    .nullable()
    .optional(),
  dataRow: z
    .object({ name: z.string().max(120), index: z.number().int().min(1) })
    .nullable()
    .optional(),
  request: z.object({
    method: INTERFACE_METHOD,
    url: z.string().max(2000),
    headers: z.record(z.string(), z.string()).default({}),
    body: z.string().max(200_000).nullable().default(null),
  }),
  response: z
    .object({
      status: z.number().int().nullable(),
      ms: z.number(),
      bodyPreview: z.string().max(20_000),
    })
    .nullable(),
  assertions: z
    .array(
      z.object({
        type: ASSERTION_TYPE,
        ok: z.boolean(),
        expected: z.unknown(),
        actual: z.unknown(),
        message: z.string(),
      }),
    )
    .max(30),
  extracted: z.record(z.string(), z.string()),
  /** 节点流执行时逐节点结果；接口调试为空数组。 */
  steps: z.array(runStepSchema).max(120).default([]),
  /** 多协议（WebSocket/MQTT）调试运行的事件日志（A6）。 */
  protocolLogs: z.array(z.string().max(1000)).max(200).optional(),
  /** Web 执行证据相对路径（截图 / trace.zip / 录屏），由 /tp/api/artifacts 提供。 */
  artifacts: z.array(z.string().max(500)).max(300).default([]),
  /** Web 沙箱审计（#152）：脚本来源、权限模式与实际网络访问情况。 */
  webAudit: webRunAuditSchema.nullable().optional(),
  /** Web 执行所使用的浏览器内核（#460）。 */
  browser: WEB_BROWSER.optional(),
  /** W6/W7：回放模式、证据档位、设备模式、登录态与录屏/实时预览产物路径。 */
  replayMode: z.enum(['script', 'ai', 'autonomous']).optional(),
  evidenceLevel: z.enum(['standard', 'minimal', 'none']).optional(),
  deviceMode: z.enum(['pc', 'h5-webkit']).optional(),
  loginStateId: z.string().nullable().optional(),
  videoArtifact: z.string().max(500).nullable().optional(),
  livePreviewArtifact: z.string().max(500).nullable().optional(),
  autoRunId: z.string().nullable().optional(),
  /**
   * 本次运行实际使用的产物根目录（绝对路径，#122 返修）。
   * 固化后即使之后改了设置或切了工作区，旧运行的证据仍然找得到；缺失时回退当前解析结果。
   */
  artifactsDir: z.string().max(1000).nullable().default(null),
  perf: perfResultSchema.nullable().optional(),
  app: z
    .object({
      deviceId: z.string().nullable().default(null),
      appiumUrl: z.string().max(300).default(''),
      scriptId: z
        .string()
        .regex(/^APP-\d{3,}$/)
        .nullable()
        .default(null),
      appPackage: z.string().max(200).optional(),
      appActivity: z.string().max(200).optional(),
    })
    .nullable()
    .optional(),
  /** 一键建缺陷后回填的缺陷编号。 */
  defectId: z
    .string()
    .regex(/^BUG-\d{3,}$/)
    .nullable()
    .default(null),
  /** AI 失败归因结果（人工触发，仅引用执行证据）。 */
  analysis: runAnalysisSchema.nullable().default(null),
  /** P1-1：父批次运行、试跑、套件重试与偶发、自愈验证及三分类归因结论（含人工覆写审计）。 */
  parentBatchId: z.string().nullable().optional(),
  isTrialRun: z.boolean().optional(),
  retryCount: z.number().int().min(0).max(3).optional(),
  flaky: z.boolean().optional(),
  selfHealVerified: z.boolean().optional(),
  selfHealAttempts: z.number().int().min(0).optional(),
  selfHealCopyOf: z.string().nullable().optional(),
  selfHealAttempt: z.number().int().min(1).optional(),
  selfHealStatus: SELF_HEAL_STATUS.optional(),
  selfHealClassification: SELF_HEAL_CLASSIFICATION.optional(),
  selfHealModel: z.string().max(200).optional(),
  selfHealSummary: z.string().max(2000).optional(),
  selfHealReason: z.string().max(2000).optional(),
  selfHealPatchDescription: z.string().max(1000).optional(),
  selfHealStepPatches: z.array(selfHealStepPatchSchema).max(30).optional(),
  selfHealInterfacePatch: selfHealInterfacePatchSchema.optional(),
  selfHealPatchedScenario: scenarioSchema.optional(),
  selfHealPatchedInterface: selfHealPatchedInterfaceSchema.optional(),
  selfHealPrevSnapshot: selfHealPrevSnapshotSchema.nullable().optional(),
  selfHealLastVerifyRunId: z
    .string()
    .regex(/^RUN-\d{3,}$/)
    .nullable()
    .optional(),
  selfHealAppliedAt: z.string().optional(),
  selfHealVerifiedAt: z.string().optional(),
  selfHealPatchedSource: z.string().max(500_000).optional(),
  selfHealDiagnosis: z.unknown().optional(),
  selfHealRolledBack: z.boolean().optional(),
  selfHealRolledBackAt: z.string().optional(),
  triageConclusion: TRIAGE_CONCLUSION.optional(),
  triageOverriddenBy: z.enum(['human', 'ai']).optional(),
  triageOverriddenAt: z.string().optional(),
  triageNote: z.string().max(1000).optional(),
  status: RUN_STATUS,
  error: z.string().nullable(),
  /** 中文主文案对应的原始底层错误，供运行详情折叠查看（#133；旧记录可缺省）。 */
  errorDetail: z.string().max(4000).nullable().optional(),
  heartbeatAt: z.string().nullable().optional(),
  workerId: z.string().max(120).nullable().optional(),
  interruptedReason: z.string().max(300).nullable().optional(),
  startedAt: z.string(),
  finishedAt: z.string(),
  ...meta,
})

/* ---------- 输入（host 写入白名单） ---------- */
