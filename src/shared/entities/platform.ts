/**
 * 概览、导入/生成记录、AI 调用与写批、契约快照、安全配置、APP 档案与共享步骤（由 entities.ts 拆分）。
 */
import { z } from 'zod'
import { INTERFACE_METHOD } from './base.js'
import { type Doc, ENV_TAG, type Project, type Run } from './contracts.js'

export type Overview = {
  project: Project | null
  /** 当前请求工作区标识；非默认工作区不再回退展示 PROJ-001 演示项目（ADR-0059）。 */
  workspace?: { id: string; isDefault: boolean; title: string | null }
  counts: {
    docs: number
    testpoints: number
    cases: number
    functionModules: number
    businessRules: number
    projects: number
    interfaces: number
    environments: number
    scenarios: number
    runs: number
    defects: number
    openDefects: number
    webScripts: number
    fixtures: number
    suites: number
    plans: number
    clarifications: number
    openClarifications: number
    dbConnections: number
    webFlows: number
    perfScenarios: number
    devices: number
    appScripts: number
    appFlows: number
  }
  recentDocs: Doc[]
  /** 测试设计进度（确认数 / 总数），依据当前资产状态即时计算。 */
  progress: {
    rules: { total: number; confirmed: number }
    testpoints: { total: number; confirmed: number }
    cases: { total: number; confirmed: number }
  }
  /** 功能模块进度（规则/测试点/待澄清/用例计数），供项目概览表格展示。 */
  modules: Array<{
    id: string
    name: string
    status: string
    ruleCount: number
    caseCount: number
    testpointCount: number
    openClarificationCount: number
    updatedAt: string
  }>
  recentRuns: Run[]
  /** 近 7 天运行趋势（本地日期，按天汇总通过/失败）。 */
  runsTrend: Array<{ date: string; passed: number; failed: number }>
  /** 缺陷按严重级分布（v1.7 看板用）。 */
  defectSeverity: Record<string, number>
}

/* ---------------- 结果回流：导入记录与 AI 生成记录（#120 / #121） ---------------- */

/** OpenAPI / Postman 导入结果记录：导入完成即落一条，供接口管理回看历史（#120）。 */
export const importRecordSchema = z.object({
  id: z.string(),
  projectId: z.string().default('default'),
  title: z.string().max(200).default(''),
  version: z.string().max(80).default(''),
  fileName: z.string().max(200).default(''),
  source: z.enum(['openapi', 'postman']).default('openapi'),
  imported: z.number().int().nonnegative().default(0),
  enriched: z.number().int().nonnegative().default(0),
  skippedExisting: z.number().int().nonnegative().default(0),
  skipped: z.number().int().nonnegative().default(0),
  cleanedMappings: z.number().int().nonnegative().default(0),
  createdAt: z.string(),
  createdBy: z.enum(['human', 'ai']).default('human'),
})

export type ImportRecord = z.infer<typeof importRecordSchema>

/** AI 需求整理生成记录：同一会话内累积本轮生成的规则/测试点/待澄清（#121）。 */
export const generationRecordSchema = z.object({
  id: z.string(),
  projectId: z.string().default('default'),
  sessionId: z.string().max(120).default(''),
  ruleIds: z.array(z.string()).default([]),
  pointIds: z.array(z.string()).default([]),
  clarificationIds: z.array(z.string()).default([]),
  createdAt: z.string(),
  updatedAt: z.string(),
})

export type GenerationRecord = z.infer<typeof generationRecordSchema>

export const AI_GENERATION_KIND = z.enum([
  'rule',
  'point',
  'clarification',
  'testcase',
  'scenario',
  'webscript',
  'perfscenario',
  'caseSpec',
  'docNormalize',
  'defect',
])
export type AiGenerationKind = z.infer<typeof AI_GENERATION_KIND>

export const aiGenerationItemSchema = z.object({
  assetType: AI_GENERATION_KIND,
  assetId: z.string(),
  op: z.enum(['create', 'update']).default('create'),
  status: z.enum(['draft', 'accepted', 'rejected', 'superseded']).default('draft'),
})

export const aiGenerationSchema = z.object({
  id: z.string(),
  projectId: z.string().default('default'),
  sessionId: z.string().max(120).default(''),
  kind: AI_GENERATION_KIND,
  items: z.array(aiGenerationItemSchema).default([]),
  model: z.string().max(120).default(''),
  skill: z.string().max(120).default(''),
  promptVersion: z.string().max(120).default(''),
  createdAt: z.string(),
  updatedAt: z.string(),
})
export type AiGeneration = z.infer<typeof aiGenerationSchema>

export const aiInvocationSchema = z.object({
  id: z.string(),
  projectId: z.string().default('default'),
  sessionId: z.string().max(120).default(''),
  source: z.enum(['session', 'tool', 'route']).default('tool'),
  toolName: z.string().max(120).optional(),
  route: z.string().max(240).optional(),
  skill: z.string().max(120).optional(),
  model: z.object({ provider: z.string().max(80).default(''), model: z.string().max(120).default('') }).optional(),
  promptVersion: z.string().max(120).default(''),
  paramsSummary: z.string().max(500).default(''),
  resultSummary: z
    .object({
      createdIds: z.array(z.string()).default([]),
      count: z.number().int().nonnegative().default(0),
      status: z.string().max(40).default('ok'),
    })
    .optional(),
  tokens: z
    .object({
      input: z.number().int().nonnegative().default(0),
      output: z.number().int().nonnegative().default(0),
      total: z.number().int().nonnegative().default(0),
    })
    .optional(),
  ms: z.number().nonnegative().default(0),
  status: z.enum(['success', 'failed', 'canceled']).default('success'),
  errorCode: z.string().max(80).optional(),
  at: z.string(),
})
export type AiInvocation = z.infer<typeof aiInvocationSchema>

export const listViewSchema = z.object({
  id: z.string().regex(/^VIEW-\d{3,}$/),
  projectId: z.string().default('PROJ-001'),
  pageKey: z.string().trim().min(1).max(80),
  name: z.string().trim().min(1).max(60),
  queryJson: z.string().max(4_000).default('{}'),
  sort: z.string().max(60).default(''),
  isDefault: z.boolean().default(false),
  createdAt: z.string(),
  updatedAt: z.string(),
})
export type ListViewRecord = z.infer<typeof listViewSchema>

export const contractSourceSchema = z.object({
  id: z.string().regex(/^CSRC-\d{3,}$/),
  projectId: z.string().default('PROJ-001'),
  name: z.string().trim().min(1).max(200),
  kind: z.enum(['openapi']).default('openapi'),
  fileName: z.string().max(200).default(''),
  url: z.string().max(500).optional(),
  version: z.string().max(80).default(''),
  hash: z.string().max(128),
  lastImportAt: z.string(),
  interfaceIds: z.array(z.string()).default([]),
  createdAt: z.string(),
  updatedAt: z.string(),
})
export type ContractSource = z.infer<typeof contractSourceSchema>

export const interfaceContractSnapshotSchema = z.object({
  id: z.string(),
  projectId: z.string().default('PROJ-001'),
  sourceId: z.string().regex(/^CSRC-\d{3,}$/),
  interfaceId: z.string().regex(/^API-\d{3,}$/),
  method: INTERFACE_METHOD,
  path: z.string(),
  fieldsJson: z.string().max(200_000),
  hash: z.string().max(128),
  updatedAt: z.string(),
})
export type InterfaceContractSnapshot = z.infer<typeof interfaceContractSnapshotSchema>

export const contractImportSessionSchema = z.object({
  id: z.string().regex(/^CIMP-\d{3,}$/),
  projectId: z.string().default('PROJ-001'),
  sourceId: z.string().regex(/^CSRC-\d{3,}$/),
  hash: z.string().max(128),
  changes: z
    .array(
      z.object({
        interfaceId: z.string(),
        field: z.string(),
        before: z.unknown(),
        after: z.unknown(),
      }),
    )
    .default([]),
  rolledBack: z.boolean().default(false),
  createdAt: z.string(),
})
export type ContractImportSession = z.infer<typeof contractImportSessionSchema>

export const perfBaselineSchema = z.object({
  id: z.string().regex(/^PBASE-\d{3,}$/),
  projectId: z.string().default('PROJ-001'),
  scenarioId: z.string().regex(/^PERF-\d{3,}$/),
  runId: z.string().regex(/^RUN-\d{3,}$/),
  environmentId: z.string().nullable().default(null),
  datasetId: z.string().nullable().default(null),
  note: z.string().max(300).default(''),
  createdAt: z.string(),
  updatedAt: z.string(),
})
export type PerfBaseline = z.infer<typeof perfBaselineSchema>

export const automationBatchSchema = z.object({
  id: z.string().regex(/^ABATCH-\d{3,}$/),
  projectId: z.string().default('PROJ-001'),
  name: z.string().trim().min(1).max(120),
  docId: z
    .string()
    .regex(/^DOC-\d{3,}$/)
    .nullable()
    .default(null),
  caseIds: z.array(z.string().regex(/^CASE-\d{3,}$/)).min(1),
  status: z.enum(['active', 'finished']).default('active'),
  /** W2：批量录制模式与目标元数据（手动/AI 录制进度列表）。 */
  mode: z.enum(['case_batch', 'manual_record', 'ai_record']).optional(),
  targetUrl: z.string().max(2000).optional(),
  environmentId: z.string().nullable().optional(),
  goal: z.string().max(2000).optional(),
  generatedScriptIds: z.array(z.string()).max(100).optional(),
  createdAt: z.string(),
  updatedAt: z.string(),
  createdBy: z.enum(['human', 'ai']).default('human'),
})
export type AutomationBatch = z.infer<typeof automationBatchSchema>

export const ALLOWLIST_KIND = z.enum(['domain', 'cidr', 'web_third_party'])
export const allowlistEntrySchema = z.object({
  id: z.string().min(1),
  projectId: z.string().nullable().default(null),
  kind: ALLOWLIST_KIND,
  pattern: z.string().trim().min(1).max(255),
  note: z.string().max(300).default(''),
  allowSlash16Confirmed: z.boolean().default(false),
  createdAt: z.string(),
  updatedAt: z.string(),
})

export const aiEgressSwitchSchema = z.object({
  docsAndText: z.boolean().default(true),
  redactedLogs: z.boolean().default(true),
  sqlResults: z.boolean().default(false),
  screenshotsAndTraces: z.boolean().default(false),
})

export const customRedactRuleSchema = z.object({
  id: z.string().min(1),
  fieldName: z.string().trim().min(1).max(80),
  pattern: z.string().max(200).default(''),
  note: z.string().max(200).default(''),
})

export const workspaceSecurityConfigSchema = z.object({
  allowlist: z.array(allowlistEntrySchema).default([]),
  aiEgress: aiEgressSwitchSchema.default({
    docsAndText: true,
    redactedLogs: true,
    sqlResults: false,
    screenshotsAndTraces: false,
  }),
  customRedactRules: z.array(customRedactRuleSchema).default([]),
})
export type WorkspaceSecurityConfig = z.infer<typeof workspaceSecurityConfigSchema>

export const globalSecurityLimitsSchema = z.object({
  dbMaxRows: z.number().int().min(100).max(2000).default(500),
  dbTimeoutSec: z.number().int().min(5).max(60).default(15),
  perfMaxVus: z.number().int().min(10).max(500).default(200),
  perfConfirmVus: z.number().int().min(10).max(200).default(50),
  perfCircuitBreakerErrorPct: z.number().min(1).max(100).default(50),
  perfCircuitBreakerSec: z.number().int().min(1).max(300).default(10),
  selfHealMaxRetries: z.number().int().min(1).max(3).default(2),
  l1BatchConfirmThreshold: z.number().int().min(20).max(200).default(50),
  gitChangedFilesLimit: z.number().int().min(50).max(500).default(200),
  dataDrivenMaxRows: z.number().int().min(100).max(5000).default(1000),
  planMinIntervalMin: z.number().int().min(1).max(60).default(5),
  planAuthValidDays: z.number().int().min(7).max(90).default(30),
  maxQueueLength: z.number().int().min(1).max(50).default(10),
  artifactsRetentionDays: z.number().int().min(7).max(180).default(30),
  runsRetentionDays: z.number().int().min(30).max(365).default(90),
  runsMaxCount: z.number().int().min(100).max(20000).default(2000),
  auditRetentionDays: z.number().int().min(90).max(365).default(180),
  defectDedupWindowDays: z.number().int().min(7).max(90).default(30),
  appProdExecutionEnabled: z.boolean().default(false),
})
export type GlobalSecurityLimits = z.infer<typeof globalSecurityLimitsSchema>

export const AI_WRITE_BATCH_STATUS = z.enum([
  'in_progress',
  'completed',
  'partial_failed',
  'reverted',
  'partial_reverted',
])
export const aiWriteBatchSchema = z.object({
  id: z.string().min(1),
  projectId: z.string().default('PROJ-001'),
  skill: z.string().min(1).max(80),
  objectType: z.string().min(1).max(80),
  totalCount: z.number().int().nonnegative().default(0),
  targetIds: z.array(z.string()).default([]),
  status: AI_WRITE_BATCH_STATUS.default('in_progress'),
  skippedItems: z.array(z.object({ id: z.string(), reason: z.string() })).default([]),
  createdAt: z.string(),
  updatedAt: z.string(),
  revertedAt: z.string().nullable().default(null),
})
export type AiWriteBatch = z.infer<typeof aiWriteBatchSchema>

export const CREDENTIAL_KIND = z.enum(['l2_onetime', 'l2_plan_auth', 'l1_batch_confirm'])
export const credentialRecordSchema = z.object({
  id: z.string().min(1),
  projectId: z.string().default('PROJ-001'),
  kind: CREDENTIAL_KIND,
  action: z.string().min(1).max(80),
  targetId: z.string().default(''),
  bindingHash: z.string().default(''),
  issuedAt: z.string(),
  expiresAt: z.string(),
  usedAt: z.string().nullable().default(null),
  revokedAt: z.string().nullable().default(null),
})
export type CredentialRecord = z.infer<typeof credentialRecordSchema>

export const appProfileSchema = z.object({
  id: z.string().min(1),
  projectId: z.string().default('PROJ-001'),
  name: z.string().trim().min(1).max(120),
  envTag: ENV_TAG.default('test'),
  apkPath: z.string().max(500).default(''),
  packageName: z.string().trim().min(1).max(200),
  launchActivity: z.string().max(200).default(''),
  accountVars: z.record(z.string(), z.string()).default({}),
  createdAt: z.string(),
  updatedAt: z.string(),
})
export type AppProfile = z.infer<typeof appProfileSchema>

/** 后台批次的计划执行目标（如业务流程运行前的已确认流程清单）；只存标识与展示名。 */
export const batchTargetSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1).max(200),
  kind: z.string().max(40).default('scenario'),
})
export type BatchTarget = z.infer<typeof batchTargetSchema>

export const batchRunSchema = z.object({
  id: z.string().min(1),
  projectId: z.string().default('PROJ-001'),
  kind: z.enum(['suite', 'regression', 'retest']),
  scope: z.string().default('mixed'),
  suiteId: z.string().nullable().optional(),
  planId: z.string().nullable().optional(),
  baseCommit: z.string().nullable().optional(),
  milestone: z.string().max(80).nullable().optional(),
  status: z.enum(['queued', 'running', 'passed', 'failed', 'partial', 'canceled', 'interrupted']).default('queued'),
  childRunIds: z.array(z.string()).default([]),
  counts: z
    .object({
      total: z.number().int().nonnegative().default(0),
      passed: z.number().int().nonnegative().default(0),
      failed: z.number().int().nonnegative().default(0),
      canceled: z.number().int().nonnegative().default(0),
      interrupted: z.number().int().nonnegative().default(0),
    })
    .default({ total: 0, passed: 0, failed: 0, canceled: 0, interrupted: 0 }),
  /** 后台套件当前正在执行的目标名称（仅后台批次填写）。 */
  currentTitle: z.string().max(200).nullable().optional(),
  /** A16：计划执行目标列表，用于在批次详情中呈现未执行/待执行项；旧批次可缺省。 */
  targets: z.array(batchTargetSchema).max(500).optional(),
  /** A16：当前正在执行的目标 ID，仅后台场景批次填写。 */
  currentTargetId: z.string().nullable().optional(),
  /** A19：套件批次执行方式与并行上限。 */
  executionMode: z.enum(['serial', 'parallel']).optional(),
  concurrency: z.number().int().min(1).max(10).optional(),
  /** W6：Web 套件批次执行配置快照。 */
  batchName: z.string().max(200).optional(),
  environmentId: z.string().nullable().optional(),
  replayMode: z.enum(['script', 'ai']).optional(),
  evidenceLevel: z.enum(['standard', 'minimal', 'none']).optional(),
  headless: z.boolean().optional(),
  browsers: z.array(z.enum(['chromium', 'firefox', 'webkit'])).max(3).optional(),
  dataSetCount: z.number().int().min(1).max(50).optional(),
  loginStateId: z.string().nullable().optional(),
  /** A19：执行前被跳过的套件成员（停用/缺失/未确认），不计入 counts.total。 */
  skippedTargets: z
    .array(
      batchTargetSchema.extend({
        reason: z.enum(['disabled', 'missing', 'unconfirmed']),
      }),
    )
    .max(100)
    .optional(),
  /** 是否由宿主后台任务执行；用于区分进程退出后的陈旧 running 批次。 */
  background: z.boolean().optional(),
  error: z.string().max(4000).nullable().optional(),
  createdAt: z.string(),
  updatedAt: z.string(),
  finishedAt: z.string().nullable().default(null),
})
export type BatchRun = z.infer<typeof batchRunSchema>

export const sharedStepSchema = z.object({
  id: z.string().regex(/^SSTEP-\d{3,}$/),
  name: z.string().min(1).max(120),
  description: z.string().max(500).default(''),
  steps: z.array(z.string().min(1).max(500)).min(1).max(50),
  createdAt: z.string(),
  updatedAt: z.string(),
})
export type SharedStep = z.infer<typeof sharedStepSchema>

export const sharedStepCreate = z.object({
  name: z.string().trim().min(1).max(120),
  description: z.string().max(500).optional(),
  steps: z.array(z.string().trim().min(1).max(500)).min(1).max(50),
})

export const sharedStepPatch = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  description: z.string().max(500).optional(),
  steps: z.array(z.string().trim().min(1).max(500)).min(1).max(50).optional(),
})
