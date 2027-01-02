/**
 * 请求契约（Create/Patch/Execute）、DB、夹具/套件/计划、澄清、用例规格与类型导出（由 entities.ts 拆分）。
 */
import { z } from 'zod'
import { CASE_SPEC_FIELD_KEYS } from '../case-spec-fields.js'
import {
  businessRuleSchema,
  CASE_KIND,
  CASE_PRIORITY,
  CASE_PROTOCOL,
  CASE_REVIEW,
  CASE_STATUS,
  DOC_DESIGN_PLATFORM,
  DOC_FORMAT,
  DOC_PARSE_STATUS,
  DOC_SOURCE,
  DOC_SOURCE_TYPE,
  DOC_STATUS,
  docNormalizedSchema,
  docSchema,
  FUNCTION_MODULE_STATUS,
  functionModuleSchema,
  HTTP_METHOD,
  INTERFACE_METHOD,
  meta,
  PROTOCOL_ACTION,
  projectSchema,
  testCaseSchema,
  testPointSchema,
  TP_CATEGORY,
  TP_PRIORITY,
  TP_STATUS,
  workspaceSettingsSchema,
} from './base.js'
import {
  assertionSchema,
  docSourceSchema,
  ENV_SCOPE,
  environmentImportVariableSchema,
  environmentSchema,
  errorCodeSchema,
  extractRuleSchema,
  formFieldSchema,
  interfaceSchema,
  PARAM_IN,
  paramSchema,
  retryPolicySchema,
  runStepSchema,
  SCENARIO_STEP_KIND,
  scenarioSchema,
  scenarioStepSchema,
  WEB_BROWSER,
  webScriptSchema,
} from './api.js'
import { DEFECT_SEVERITY, DEFECT_STATUS, defectSchema, runAnalysisSchema, runSchema } from './domains.js'

export const projectCreate = z.object({
  key: z
    .string()
    .trim()
    .regex(/^[A-Z][A-Z0-9]{1,7}$/),
  name: z.string().trim().min(1).max(80),
})

export const docCreate = z.object({
  title: z.string().trim().min(1).max(200),
  content: z.string().max(200_000).optional(),
  format: DOC_FORMAT.optional(),
  source: DOC_SOURCE.optional(),
  sourceType: DOC_SOURCE_TYPE.optional(),
  sourceFiles: z.array(z.string().max(500)).max(20).optional(),
  designPlatform: DOC_DESIGN_PLATFORM.optional(),
  isIteration: z.boolean().optional(),
  sourceDocId: z
    .string()
    .regex(/^DOC-\d{3,}$/)
    .nullable()
    .optional(),
})

export const docPatch = z.object({
  title: z.string().trim().min(1).max(200).optional(),
  content: z.string().max(200_000).optional(),
  format: DOC_FORMAT.optional(),
  status: DOC_STATUS.optional(),
  sourceType: DOC_SOURCE_TYPE.optional(),
  sourceFiles: z.array(z.string().max(500)).max(20).optional(),
  designPlatform: DOC_DESIGN_PLATFORM.optional(),
  isIteration: z.boolean().optional(),
  sourceDocId: z
    .string()
    .regex(/^DOC-\d{3,}$/)
    .nullable()
    .optional(),
  archived: z.boolean().optional(),
  parseStatus: DOC_PARSE_STATUS.optional(),
  parseError: z.string().max(1000).nullable().optional(),
})

/** 保存规范化草稿：章节文本 + 原文片段引用。 */
export const docNormalizeSave = z.object({
  normalized: docNormalizedSchema,
})

export const testPointCreate = z.object({
  title: z.string().trim().min(1).max(200),
  category: TP_CATEGORY.optional(),
  priority: TP_PRIORITY.optional(),
  description: z.string().max(4000).optional(),
  docId: z.string().nullable().optional(),
  moduleId: z
    .string()
    .regex(/^MOD-\d{3,}$/)
    .nullable()
    .optional(),
})

export const testPointPatch = z.object({
  moduleId: z
    .string()
    .regex(/^MOD-\d{3,}$/)
    .nullable()
    .optional(),
  title: z.string().trim().min(1).max(200).optional(),
  category: TP_CATEGORY.optional(),
  priority: TP_PRIORITY.optional(),
  description: z.string().max(4000).optional(),
  status: TP_STATUS.optional(),
})

/** AI 生成用例的请求（按接口/场景生成时使用；系统提示与输出契约见 ADR-0023）。 */
export const generateCasesRequest = z.object({
  /** 期望生成数量，默认 3。 */
  count: z.number().int().min(1).max(10).optional(),
  /** 关注点/约束（例如「优先覆盖异常与边界」），可选。 */
  focus: z.string().trim().max(500).optional(),
  /** 指定应用的团队用例规范（CSPEC-###）；不传时使用当前工作区已确认的最新版本。 */
  caseSpecId: z
    .string()
    .regex(/^CSPEC-\d{3,}$/)
    .optional(),
})

export const generatedCaseItem = z.object({
  title: z.string().trim().min(1).max(200),
  priority: CASE_PRIORITY.optional(),
  kind: CASE_KIND.optional(),
  steps: z.array(z.string().trim().min(1).max(500)).min(1).max(20),
  summary: z.string().trim().max(500).optional(),
})

/** 模型输出契约：只认 cases 数组，多余字段忽略。 */
export const generatedCasesSchema = z.object({
  cases: z.array(generatedCaseItem).min(1).max(10),
  notes: z.string().trim().max(2000).optional(),
})

/** 「生成并运行」：生成用例后立刻用节点流执行（需要环境；接口场景会先落一条草稿节点流）。 */
export const generateAndRunRequest = generateCasesRequest.extend({
  environmentId: z.string().regex(/^ENV-\d{3,}$/),
  variables: z.record(z.string(), z.string()).optional(),
  timeoutMs: z.number().int().min(1000).max(60000).optional(),
})

export const testCaseCreate = z.object({
  title: z.string().trim().min(1).max(200),
  kind: CASE_KIND.optional(),
  protocol: CASE_PROTOCOL.nullable().optional(),
  priority: CASE_PRIORITY.optional(),
  preconditions: z.string().max(2000).optional(),
  testData: z.string().max(4000).optional(),
  tags: z.array(z.string().max(40)).max(20).optional(),
  steps: z.array(z.string().max(500)).max(100).optional(),
  sharedStepIds: z
    .array(z.string().regex(/^SSTEP-\d{3,}$/))
    .max(20)
    .optional(),
  structuredSteps: z
    .array(z.object({ seq: z.number().int().min(1), action: z.string().max(500), expected: z.string().max(500) }))
    .max(100)
    .optional(),
  testPointId: z.string().nullable().optional(),
  moduleId: z
    .string()
    .regex(/^MOD-\d{3,}$/)
    .nullable()
    .optional(),
  interfaceId: z
    .string()
    .regex(/^API-\d{3,}$/)
    .nullable()
    .optional(),
  scenarioId: z
    .string()
    .regex(/^SCN-\d{3,}$/)
    .nullable()
    .optional(),
  caseSpecId: z
    .string()
    .regex(/^CSPEC-\d{3,}$/)
    .nullable()
    .optional(),
  caseSpecVersion: z.number().int().nonnegative().optional(),
  /** 团队规范覆盖字段（可选透传；不传按空数组落库，v1.19 #112）。 */
  caseSpecCoveredFields: z.array(z.enum(CASE_SPEC_FIELD_KEYS)).max(CASE_SPEC_FIELD_KEYS.length).optional(),
  executionDisposition: z.enum(['normal', 'not_sent', 'blocked_missing_basis']).optional(),
  dispositionReason: z.string().max(500).optional(),
})

export const interfaceCreate = z.object({
  name: z.string().trim().min(1).max(200),
  method: INTERFACE_METHOD,
  path: z.string().trim().min(1).max(500),
  module: z.string().trim().max(80).optional(),
  summary: z.string().max(2000).optional(),
  headers: z.record(z.string(), z.string()).optional(),
  body: z.string().max(200_000).optional(),
  assertions: z.array(assertionSchema).max(20).optional(),
  extracts: z.array(extractRuleSchema).max(20).optional(),
  params: z.array(paramSchema).max(100).optional(),
  responseFields: z.array(z.string().max(160)).max(100).optional(),
  docSource: docSourceSchema.optional(),
  responseExamples: z.array(z.string().max(2000)).max(5).optional(),
  errorCodes: z.array(errorCodeSchema).max(50).optional(),
  contentType: z.string().trim().min(1).max(120).optional(),
  formData: z.array(formFieldSchema).max(50).optional(),
  retry: retryPolicySchema.optional(),
  mockStatus: z.number().int().min(100).max(599).nullable().optional(),
  mockBody: z.string().max(100_000).nullable().optional(),
  mockDelayMs: z.number().int().min(0).max(30_000).nullable().optional(),
})

export const interfacePatch = z.object({
  name: z.string().trim().min(1).max(200).optional(),
  method: INTERFACE_METHOD.optional(),
  path: z.string().trim().min(1).max(500).optional(),
  module: z.string().trim().max(80).optional(),
  summary: z.string().max(2000).optional(),
  headers: z.record(z.string(), z.string()).optional(),
  body: z.string().max(200_000).optional(),
  assertions: z.array(assertionSchema).max(20).optional(),
  extracts: z.array(extractRuleSchema).max(20).optional(),
  params: z.array(paramSchema).max(100).optional(),
  responseFields: z.array(z.string().max(160)).max(100).optional(),
  docSource: docSourceSchema.nullable().optional(),
  responseExamples: z.array(z.string().max(2000)).max(5).optional(),
  errorCodes: z.array(errorCodeSchema).max(50).optional(),
  contentType: z.string().trim().min(1).max(120).optional(),
  formData: z.array(formFieldSchema).max(50).optional(),
  retry: retryPolicySchema.nullable().optional(),
  mockStatus: z.number().int().min(100).max(599).nullable().optional(),
  mockBody: z.string().max(100_000).nullable().optional(),
  mockDelayMs: z.number().int().min(0).max(30_000).nullable().optional(),
  status: z.enum(['draft', 'confirmed']).optional(),
})

export const environmentCreate = z.object({
  scope: ENV_SCOPE.optional(),
  name: z.string().trim().min(1).max(80),
  baseUrl: z.string().trim().min(1, '请填写请求基础地址 base_url').max(500),
  variables: environmentSchema.shape.variables.optional(),
  accounts: environmentSchema.shape.accounts,
  websocket: environmentSchema.shape.websocket,
  mqtt: environmentSchema.shape.mqtt,
  isDefault: environmentSchema.shape.isDefault,
  authConfig: environmentSchema.shape.authConfig,
  defaultDbConnectionId: environmentSchema.shape.defaultDbConnectionId,
})

export const environmentPatch = z.object({
  scope: ENV_SCOPE.optional(),
  name: z.string().trim().min(1).max(80).optional(),
  baseUrl: z.string().trim().min(1, '请填写请求基础地址 base_url').max(500).optional(),
  variables: environmentSchema.shape.variables.removeDefault().optional(),
  accounts: environmentSchema.shape.accounts,
  websocket: environmentSchema.shape.websocket,
  mqtt: environmentSchema.shape.mqtt,
  isDefault: environmentSchema.shape.isDefault,
  authConfig: environmentSchema.shape.authConfig,
  defaultDbConnectionId: environmentSchema.shape.defaultDbConnectionId,
})

/** 调试执行请求（M2）：可直接给 url，也可由 interfaceId + environmentId 推导。 */
export const executeRequest = z.object({
  interfaceId: z
    .string()
    .regex(/^API-\d{3,}$/)
    .nullable()
    .optional(),
  environmentId: z
    .string()
    .regex(/^ENV-\d{3,}$/)
    .nullable()
    .optional(),
  variables: z.record(z.string(), z.string()).optional(),
  method: HTTP_METHOD.optional(),
  url: z.string().url().max(2000).optional(),
  headers: z.record(z.string(), z.string()).optional(),
  body: z.string().max(200_000).nullable().optional(),
  contentType: z.string().trim().min(1).max(120).optional(),
  formData: z.array(formFieldSchema).max(50).optional(),
  assertions: z.array(assertionSchema).max(20).optional(),
  extracts: z.array(extractRuleSchema).max(20).optional(),
  timeoutMs: z.number().int().min(1000).max(60_000).optional(),
  /** 多协议调试参数（A6）：WebSocket/MQTT 动作、等待消息、QoS 与 retain。 */
  protocolAction: PROTOCOL_ACTION.optional(),
  protocolWaitMessage: z.boolean().optional(),
  protocolQos: z.union([z.literal(0), z.literal(1)]).optional(),
  protocolRetain: z.boolean().optional(),
})

/** 数据驱动执行（v1.3）：同一接口按多组数据逐行执行。 */
export const dataDrivenRequest = z.object({
  interfaceId: z.string().regex(/^API-\d{3,}$/),
  environmentId: z.string().regex(/^ENV-\d{3,}$/),
  dataRows: z
    .array(
      z.object({
        name: z.string().trim().max(120).optional(),
        variables: z.record(z.string(), z.string()).default({}),
      }),
    )
    .min(1)
    .max(50),
  timeoutMs: z.number().int().min(1000).max(60_000).optional(),
})

/** OpenAPI 导入请求（M2）：JSON/YAML 原文。 */
export const interfaceImport = z.object({
  content: z.string().min(2).max(1_500_000),
  fileName: z.string().max(200).optional(),
})

/** 数据库连接（数据库配置模块）：支持本机 SQLite 与远程 MySQL / PostgreSQL 只读访问。 */
export const DB_CONNECTION_KIND = z.enum(['sqlite', 'mysql', 'postgresql'])

/** 数据库字段映射约定：表.字段 → 业务字段名/说明，随连接保存。 */
export const dbFieldMappingSchema = z.object({
  table: z.string().trim().min(1).max(200),
  column: z.string().trim().min(1).max(200),
  businessName: z.string().trim().min(1).max(120),
  description: z.string().trim().max(500).default(''),
  sensitive: z.boolean().default(false),
  status: z.enum(['draft', 'confirmed']).optional(),
  createdBy: z.enum(['human', 'ai']).optional(),
  updatedAt: z.string().default(''),
})

export const ENV_TAG = z.enum(['dev', 'test', 'staging', 'prod'])
export const dbConnectionSchema = z.object({
  id: z.string().regex(/^DB-\d{3,}$/),
  projectId: z.string().default('default'),
  environmentId: z.string().nullable().default(null),
  envTag: ENV_TAG.default('test'),
  name: z.string().trim().min(1).max(120),
  kind: DB_CONNECTION_KIND.default('sqlite'),
  path: z.string().max(500).default(''),
  host: z.string().max(255).default(''),
  port: z.number().int().min(1).max(65535).nullable().default(null),
  username: z.string().max(120).default(''),
  database: z.string().max(120).default(''),
  passwordCredentialKey: z.string().max(160).default(''),
  note: z.string().max(500).default(''),
  fieldMappings: z.array(dbFieldMappingSchema).default([]),
  meta: z.object({ createdAt: z.string(), updatedAt: z.string(), createdBy: z.enum(['human', 'ai']).default('human') }),
})
export const dbConnectionCreate = z.object({
  name: z.string().trim().min(1).max(120),
  kind: DB_CONNECTION_KIND.default('sqlite'),
  envTag: ENV_TAG.optional(),
  environmentId: z.string().nullable().optional(),
  path: z.string().max(500).optional(),
  host: z.string().max(255).optional(),
  port: z.number().int().min(1).max(65535).nullable().optional(),
  username: z.string().max(120).optional(),
  password: z.string().max(500).optional(),
  database: z.string().max(120).optional(),
  note: z.string().max(500).optional(),
})
export const dbConnectionPatch = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  kind: DB_CONNECTION_KIND.optional(),
  envTag: ENV_TAG.optional(),
  environmentId: z.string().nullable().optional(),
  path: z.string().max(500).optional(),
  host: z.string().max(255).optional(),
  port: z.number().int().min(1).max(65535).nullable().optional(),
  username: z.string().max(120).optional(),
  password: z.string().max(500).optional(),
  database: z.string().max(120).optional(),
  note: z.string().max(500).optional(),
  fieldMappings: z.array(dbFieldMappingSchema).max(500).optional(),
})
export const dbQueryRequest = z.object({
  connectionId: z.string().regex(/^DB-\d{3,}$/),
  sql: z.string().trim().min(1).max(20_000),
  params: z.array(z.unknown()).optional(),
  limit: z.number().int().min(1).max(200).default(200),
})

/** 数据库测试：公共 SQL 模板（v1.12），保存常用只读查询并按连接复用。 */
export const sqlSnippetSchema = z.object({
  id: z.string().regex(/^SQL-\d{3,}$/),
  projectId: z.string(),
  name: z.string().trim().min(1).max(120),
  description: z.string().max(500).default(''),
  connectionId: z
    .string()
    .regex(/^DB-\d{3,}$/)
    .nullable(),
  sql: z.string().trim().min(1).max(20_000),
  meta: z.object({
    createdAt: z.string(),
    updatedAt: z.string(),
    createdBy: z.enum(['human', 'ai']).default('human'),
  }),
})
export const sqlSnippetCreate = z.object({
  name: z.string().trim().min(1).max(120),
  description: z.string().max(500).optional(),
  connectionId: z
    .string()
    .regex(/^DB-\d{3,}$/)
    .nullable()
    .optional(),
  sql: z.string().trim().min(1).max(20_000),
})
export const sqlSnippetPatch = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  description: z.string().max(500).optional(),
  connectionId: z
    .string()
    .regex(/^DB-\d{3,}$/)
    .nullable()
    .optional(),
  sql: z.string().trim().min(1).max(20_000).optional(),
})

/** Web 公共流程：可复用的页面步骤片段，供自动化脚本与套件复用。 */
export const webFlowSchema = z.object({
  id: z.string().regex(/^FLOW-\d{3,}$/),
  projectId: z.string().nullable().optional(),
  name: z.string().trim().min(1).max(120),
  description: z.string().max(500).default(''),
  content: z.string().max(200_000),
  meta: z.object({ createdAt: z.string(), updatedAt: z.string(), createdBy: z.enum(['human', 'ai']).default('human') }),
})
export const webFlowCreate = z.object({
  name: z.string().trim().min(1).max(120),
  description: z.string().max(500).optional(),
  content: z.string().max(200_000).default(''),
})
export const webFlowPatch = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  description: z.string().max(500).optional(),
  content: z.string().max(200_000).optional(),
})

/** 节点流输入步骤（nodeId 由 host 按顺序分配 N1、N2…）。 */
export const scenarioStepInput = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  kind: SCENARIO_STEP_KIND,
  interfaceId: z
    .string()
    .regex(/^API-\d{3,}$/)
    .nullable()
    .optional(),
  fixtureId: z
    .string()
    .regex(/^FIX-\d{3,}$/)
    .nullable()
    .optional(),
  waitMs: z.number().int().min(0).max(10_000).optional(),
  conditionExpr: z.string().max(500).optional(),
  loopCount: z.number().int().min(1).max(100).optional(),
  dbConnectionId: z
    .string()
    .regex(/^DB-\d{3,}$/)
    .nullable()
    .optional(),
  sqlSnippetId: z
    .string()
    .regex(/^SQL-\d{3,}$/)
    .nullable()
    .optional(),
  expectedRowCount: z.number().int().nonnegative().optional(),
  /** 步骤级请求头覆盖（与接口定义合并，步骤优先）。 */
  headers: z.record(z.string(), z.string()).optional(),
  /** 步骤级请求体覆盖；为空时沿用接口定义。 */
  body: z.string().max(200_000).nullable().optional(),
  /** A6 多协议步骤：动作、等待消息、QoS 与 retain。 */
  protocolAction: PROTOCOL_ACTION.optional(),
  protocolWaitMessage: z.boolean().optional(),
  protocolQos: z.union([z.literal(0), z.literal(1)]).optional(),
  protocolRetain: z.boolean().optional(),
  /** 步骤失败后是否继续执行后续步骤。 */
  continueOnError: z.boolean().optional(),
  /** 与相邻下一步并行发送（A11）。 */
  parallel_with_next: z.boolean().optional(),
  group: z.string().max(80).optional(),
  disabled: z.boolean().optional(),
  /** A14：步骤锁定标记；保存后编辑界面只读，解锁前不可修改。 */
  locked: z.boolean().optional(),
  assertions: z.array(assertionSchema).max(20).optional(),
  extracts: z.array(extractRuleSchema).max(20).optional(),
  retry: retryPolicySchema.optional(),
  /** 步骤级前后置 JS 脚本（#163）：仅 request 步骤持久化。 */
  preScript: z.string().max(20_000).optional(),
  postScript: z.string().max(20_000).optional(),
  postScriptAlways: z.boolean().optional(),
})

export const scenarioCreate = z.object({
  name: z.string().trim().min(1).max(120),
  description: z.string().max(2000).optional(),
  module: z.string().trim().max(80).optional(),
  fixtureId: z
    .string()
    .regex(/^FIX-\d{3,}$/)
    .nullable()
    .optional(),
  timeoutMs: z.number().int().min(1000).max(600_000).optional(),
  steps: z.array(scenarioStepInput).max(30).optional(),
  executionDisposition: z.enum(['normal', 'not_sent', 'blocked_missing_basis']).optional(),
  dispositionReason: z.string().max(500).optional(),
})

export const scenarioPatch = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  description: z.string().max(2000).optional(),
  module: z.string().trim().max(80).optional(),
  fixtureId: z
    .string()
    .regex(/^FIX-\d{3,}$/)
    .nullable()
    .optional(),
  timeoutMs: z.number().int().min(1000).max(600_000).nullable().optional(),
  steps: z.array(scenarioStepInput).max(30).optional(),
  status: z.enum(['draft', 'confirmed']).optional(),
  executionDisposition: z.enum(['normal', 'not_sent', 'blocked_missing_basis']).optional(),
  dispositionReason: z.string().max(500).optional(),
})

/** A15：按自然语言场景匹配已有业务流程并推荐相关接口。 */
export const scenarioMatchRequest = z.object({
  text: z.string().trim().min(1).max(4000),
})

/** 执行节点流：选环境（必填，用于 baseUrl/变量），可覆盖变量与超时。 */
export const scenarioExecuteRequest = z.object({
  environmentId: z.string().regex(/^ENV-\d{3,}$/),
  variables: z.record(z.string(), z.string()).optional(),
  timeoutMs: z.number().int().min(1000).max(60_000).optional(),
  /** 单步/断点调试：仅执行到第 stopAfterStep 步（0-based，含该步）。 */
  stopAfterStep: z.number().int().min(0).max(30).optional(),
  /** 数据驱动：每个数据行执行一次节点流，variables 合并后覆盖环境变量（上限 1000 行）。 */
  dataRows: z
    .array(z.object({ name: z.string().max(60).optional(), variables: z.record(z.string(), z.string()) }))
    .min(1)
    .max(1000)
    .optional(),
})

/** 图表手工映射（v1.8）：补充/修正字段名推断。 */
export const dependencyMappingSchema = z.object({
  id: z.string().regex(/^MAP-[A-Z0-9]{4,16}$/),
  projectId: z.string().nullable().optional(),
  sourceInterfaceId: z.string().regex(/^API-\d{3,}$/),
  sourceField: z.string().min(1).max(160),
  targetInterfaceId: z.string().regex(/^API-\d{3,}$/),
  targetParam: z.string().min(1).max(160),
  targetIn: PARAM_IN,
  /** confirmed（历史 manual 映射等价于 human 确认）；draft 为 AI / 独立解析输出的待确认草稿。 */
  status: z.enum(['confirmed', 'draft']).default('confirmed'),
  /** 映射来源：人工手工登记、AI 分析草稿或独立解析草稿。 */
  origin: z.enum(['manual', 'ai', 'parse']).default('manual'),
  basis: z.string().max(300).optional(),
  confidence: z.enum(['low', 'medium', 'high']).optional(),
  note: z.string().max(300).default(''),
  meta: z.object({ createdAt: z.string(), updatedAt: z.string(), createdBy: z.enum(['human', 'ai']).default('human') }),
})
export const dependencyMappingCreate = z.object({
  sourceInterfaceId: z.string().regex(/^API-\d{3,}$/),
  sourceField: z.string().trim().min(1).max(160),
  targetInterfaceId: z.string().regex(/^API-\d{3,}$/),
  targetParam: z.string().trim().min(1).max(160),
  targetIn: PARAM_IN.optional(),
  note: z.string().max(300).optional(),
})

/** 依赖映射草稿（A7）：AI 深度分析或独立解析提交的待人工确认建议。 */
export const dependencyDraftItemSchema = z.object({
  sourceInterfaceId: z.string().regex(/^API-\d{3,}$/),
  sourceField: z.string().trim().min(1).max(160),
  targetInterfaceId: z.string().regex(/^API-\d{3,}$/),
  targetParam: z.string().trim().min(1).max(160),
  targetIn: PARAM_IN,
  basis: z.string().trim().min(1).max(300),
  confidence: z.enum(['low', 'medium', 'high']).optional(),
  note: z.string().max(300).optional(),
})
export const dependencyDraftRequest = z.object({
  items: z.array(dependencyDraftItemSchema).min(1).max(100),
})

/** 批量状态流转（测试点/用例）。 */
export const bulkStatusRequest = z.object({
  ids: z.array(z.string().min(3).max(40)).min(1).max(200),
  status: z.enum(['draft', 'confirmed', 'deprecated']),
})

/** newman 运行报告导入。 */
/** 经验沉淀（EXP-###）：项目知识库里的可复用测试经验。 */
export const experienceSchema = z.object({
  id: z.string().regex(/^EXP-\d{3,}$/),
  projectId: z.string(),
  title: z.string().trim().min(1).max(120),
  content: z.string().max(50_000).default(''),
  tags: z.array(z.string().max(24)).max(10).default([]),
  folderId: z
    .string()
    .regex(/^KFOLDER-\d{3,}$/)
    .nullable()
    .optional(),
  kind: z.enum(['experience', 'project']).default('experience'),
  channel: z.string().max(80).default(''),
  observation: z.string().max(2000).default(''),
  businessContext: z.string().max(4000).default(''),
  externalNo: z.string().max(120).default(''),
  moduleIds: z
    .array(z.string().regex(/^MOD-\d{3,}$/))
    .max(50)
    .default([]),
  sourceBasis: z.string().max(1000).default(''),
  attachmentName: z.string().max(240).default(''),
  attachmentContent: z.string().max(50_000).default(''),
  interfaceId: z
    .string()
    .regex(/^API-\d{3,}$/)
    .nullable()
    .optional(),
  meta: z.object({ createdAt: z.string(), updatedAt: z.string(), createdBy: z.enum(['human', 'ai']).default('human') }),
})
export const experienceCreate = z.object({
  title: z.string().trim().min(1).max(120),
  content: z.string().max(50_000).optional(),
  tags: z.array(z.string().max(24)).max(10).optional(),
  folderId: z
    .string()
    .regex(/^KFOLDER-\d{3,}$/)
    .nullable()
    .optional(),
  kind: z.enum(['experience', 'project']).optional(),
  channel: z.string().max(80).optional(),
  observation: z.string().max(2000).optional(),
  businessContext: z.string().max(4000).optional(),
  externalNo: z.string().max(120).optional(),
  moduleIds: z
    .array(z.string().regex(/^MOD-\d{3,}$/))
    .max(50)
    .optional(),
  sourceBasis: z.string().max(1000).optional(),
  attachmentName: z.string().max(240).optional(),
  attachmentContent: z.string().max(50_000).optional(),
})
export const experiencePatch = experienceCreate.partial()

/** 审计日志（只读展示）：密钥轮换/批量导入/备份恢复/删除等敏感动作。 */
export const auditLogSchema = z.object({
  id: z.string(),
  projectId: z.string().nullable().optional(),
  at: z.string(),
  actor: z.enum(['human', 'ai']).default('human'),
  batchId: z.string().nullable().default(null),
  credentialId: z.string().nullable().default(null),
  action: z.string().max(40),
  target: z.string().max(120),
  detail: z.string().max(300).default(''),
})

/** 源码变更影响分析（AI，只读结果不落表）。 */
export const sourceAnalysisSchema = z.object({
  summary: z.string().min(1).max(2000),
  risks: z.array(z.string().min(1).max(300)).min(1).max(10),
  testSuggestions: z.array(z.string().min(1).max(300)).min(1).max(10),
})
export const sourceAnalyzeRequest = z.object({
  hint: z.string().max(500).optional(),
  commit: z.string().trim().min(1).max(120).optional(),
})

/** 环境变量批量导入（可含密钥，走 credentials）。 */
export const environmentImportRequest = z.object({
  environmentId: z.string().regex(/^ENV-\d{3,}$/),
  variables: z.array(environmentImportVariableSchema).min(1).max(100),
})

/** 密钥轮换。 */
export const rotateSecretRequest = z.object({
  key: z.string().trim().min(1).max(80),
  value: z.string().min(1).max(2000),
})

export const newmanImportRequest = z.object({
  fileName: z.string().max(200).optional(),
  content: z.string().min(2).max(5_000_000),
})
export const defectCreate = z.object({
  title: z.string().trim().min(1).max(200).optional(),
  severity: DEFECT_SEVERITY.optional(),
  status: DEFECT_STATUS.optional(),
  description: z.string().max(4000).optional(),
  expected: z.string().max(2000).optional(),
  actual: z.string().max(2000).optional(),
  steps: z.array(z.string().max(2000)).max(30).optional(),
  runId: z
    .string()
    .regex(/^RUN-\d{3,}$/)
    .nullable()
    .optional(),
  assignee: z.string().max(40).optional(),
  milestone: z.string().max(80).optional(),
  externalRepo: z.string().max(120).optional(),
})

export const defectPatch = z.object({
  title: z.string().trim().min(1).max(200).optional(),
  severity: DEFECT_SEVERITY.optional(),
  status: DEFECT_STATUS.optional(),
  description: z.string().max(4000).optional(),
  expected: z.string().max(2000).optional(),
  actual: z.string().max(2000).optional(),
  steps: z.array(z.string().max(2000)).max(30).optional(),
  assignee: z.string().max(40).optional(),
  milestone: z.string().max(80).optional(),
  externalRepo: z.string().max(120).optional(),
  /** 关联或解除关联运行（传 null 解除关联）。 */
  runId: z
    .string()
    .regex(/^RUN-\d{3,}$/)
    .nullable()
    .optional(),
})

export const testCasePatch = z.object({
  title: z.string().trim().min(1).max(200).optional(),
  /** 关联测试点（TP-###）；传 null 表示解除关联。 */
  testPointId: z
    .string()
    .regex(/^TP-\d{3,}$/)
    .nullable()
    .optional(),
  kind: CASE_KIND.optional(),
  protocol: CASE_PROTOCOL.nullable().optional(),
  priority: CASE_PRIORITY.optional(),
  preconditions: z.string().max(2000).optional(),
  testData: z.string().max(4000).optional(),
  tags: z.array(z.string().max(40)).max(20).optional(),
  steps: z.array(z.string().max(500)).max(100).optional(),
  sharedStepIds: z
    .array(z.string().regex(/^SSTEP-\d{3,}$/))
    .max(20)
    .optional(),
  structuredSteps: z
    .array(z.object({ seq: z.number().int().min(1), action: z.string().max(500), expected: z.string().max(500) }))
    .max(100)
    .optional(),
  status: CASE_STATUS.optional(),
  moduleId: z
    .string()
    .regex(/^MOD-\d{3,}$/)
    .nullable()
    .optional(),
  interfaceId: z
    .string()
    .regex(/^API-\d{3,}$/)
    .nullable()
    .optional(),
  scenarioId: z
    .string()
    .regex(/^SCN-\d{3,}$/)
    .nullable()
    .optional(),
  review: CASE_REVIEW.optional(),
  reviewStage: z.enum(['draft', 'pending_review', 'approved', 'rejected', 'deprecated']).optional(),
  rejectReason: z.string().max(1000).optional(),
  executionDisposition: z.enum(['normal', 'not_sent', 'blocked_missing_basis']).optional(),
  dispositionReason: z.string().max(500).optional(),
})

/** A10：从用例库按关联接口/节点流真实运行一条用例。 */
export const runCaseRequest = z.object({
  environmentId: z.string().regex(/^ENV-\d{3,}$/),
  variables: z.record(z.string(), z.string()).optional(),
  timeoutMs: z.number().int().min(1000).max(60000).optional(),
})

/** 批量操作撤销：按前端快照精确回写 status / review / updatedAt（#90）。 */
export const testCaseRestore = z.object({
  items: z
    .array(
      z.object({
        id: z.string().regex(/^CASE-\d{3,}$/),
        status: CASE_STATUS,
        review: CASE_REVIEW,
        updatedAt: z.string().min(1).max(64).optional(),
      }),
    )
    .min(1)
    .max(200),
})

export const functionModuleCreate = z.object({
  name: z.string().trim().min(1).max(120),
  description: z.string().max(4000).optional(),
  requirementDocId: z
    .string()
    .regex(/^DOC-\d{3,}$/)
    .nullable()
    .optional(),
  requirementText: z.string().max(200_000).optional(),
})

export const functionModulePatch = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  description: z.string().max(4000).optional(),
  status: FUNCTION_MODULE_STATUS.optional(),
  requirementDocId: z
    .string()
    .regex(/^DOC-\d{3,}$/)
    .nullable()
    .optional(),
  requirementText: z.string().max(200_000).optional(),
})

export const businessRuleCreate = z.object({
  moduleId: z
    .string()
    .regex(/^MOD-\d{3,}$/)
    .nullable()
    .optional(),
  title: z.string().trim().min(1).max(200),
  content: z.string().max(4000).optional(),
  priority: TP_PRIORITY.optional(),
  status: z.enum(['draft', 'confirmed']).optional(),
})

export const businessRulePatch = z.object({
  moduleId: z
    .string()
    .regex(/^MOD-\d{3,}$/)
    .nullable()
    .optional(),
  title: z.string().trim().min(1).max(200).optional(),
  content: z.string().max(4000).optional(),
  priority: TP_PRIORITY.optional(),
  status: z.enum(['draft', 'confirmed', 'deprecated']).optional(),
})

export const publicSpecCreate = z.object({
  title: z.string().trim().min(1).max(200),
  content: z.string().max(20_000).optional(),
  moduleId: z
    .string()
    .regex(/^MOD-\d{3,}$/)
    .nullable()
    .optional(),
  source: z.enum(['manual', 'ai', 'doc']).optional(),
  sourceRef: z.string().max(300).optional(),
  status: z.enum(['draft', 'confirmed']).optional(),
})
export const publicSpecPatch = z.object({
  title: z.string().trim().min(1).max(200).optional(),
  content: z.string().max(20_000).optional(),
  moduleId: z
    .string()
    .regex(/^MOD-\d{3,}$/)
    .nullable()
    .optional(),
  sourceRef: z.string().max(300).optional(),
  status: z.enum(['draft', 'confirmed', 'deprecated']).optional(),
})

export const knowledgeFolderCreate = z.object({
  name: z.string().trim().min(1).max(120),
  parentId: z
    .string()
    .regex(/^KFOLDER-\d{3,}$/)
    .nullable()
    .optional(),
})
export const knowledgeFolderPatch = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  parentId: z
    .string()
    .regex(/^KFOLDER-\d{3,}$/)
    .nullable()
    .optional(),
})

export const sourceArchiveCreate = z.object({
  name: z.string().trim().min(1).max(160),
  version: z.string().trim().max(120).optional(),
  fileName: z.string().trim().min(1).max(240),
  remark: z.string().max(1000).optional(),
  base64: z.string().min(1),
})
export const sourceArchiveAnalyze = z.object({
  name: z.string().trim().max(160).optional(),
  hint: z.string().max(500).optional(),
})
export const sourceReportCreate = z.object({
  kind: z.enum(['version', 'regression']).optional(),
  archiveId: z
    .string()
    .regex(/^SRCA-\d{3,}$/)
    .nullable()
    .optional(),
  changedFiles: z.array(z.string().max(500)).max(5000).optional(),
  hint: z.string().max(500).optional(),
  markPendingUpdate: z.boolean().optional(),
})
export const sourceReportConfirm = z.object({
  reportId: z
    .string()
    .regex(/^SANA-\d{3,}$/)
    .optional(),
})

export const workspaceSettingsPatch = z.object({
  // null 表示显式删除该键、回退默认值（子菜单默认可见、模块默认开启），用于精确回滚。
  modules: z.record(z.string(), z.boolean().nullable()).optional(),
  submenus: z.record(z.string(), z.boolean().nullable()).optional(),
})

/** 源码与版本：分析目录、基线版本与保存时间；目录为空时自动使用当前测试工作区路径。 */
export const sourceConfig = z.object({
  sourceDir: z.string().trim().max(1000).default(''),
  sourceBaseline: z.string().trim().max(120).default(''),
  sourceBaselineAt: z.string().max(40).default(''),
})

export const sourceConfigPatch = z.object({
  sourceDir: z.string().trim().max(1000).optional(),
  baseline: z.string().trim().max(120).optional(),
})

/**
 * 运行产物根目录（#122）：空字符串表示跟随当前测试工作区根目录下的 `artifacts/`；
 * 填写后作为全局根目录（`TP_ARTIFACTS_DIR` 环境变量仍优先），运行证据统一写入 `<根>/runs/<runId>/`。
 */
export const runsConfig = z.object({
  artifactsDir: z.string().trim().max(1000).default(''),
})

export const runsConfigPatch = z.object({
  artifactsDir: z.string().trim().max(1000),
})

/* ---------------- 团队用例规范资产（#100）：草稿经人工确认后保存为新版本，旧版本保留 ---------------- */

export const CASE_SPEC_STATUS = z.enum(['draft', 'confirmed'])

/** 接口测试规范分类（A17）。 */
export const API_SPEC_CATEGORIES = [
  'response_status',
  'assertions',
  'auth_dependency',
  'signing_encryption',
  'general_business',
] as const

export const API_SPEC_CATEGORY_LABELS: Record<(typeof API_SPEC_CATEGORIES)[number], string> = {
  response_status: '响应与状态码',
  assertions: '断言约定',
  auth_dependency: '认证与依赖',
  signing_encryption: '签名与加密',
  general_business: '通用业务约定',
}

export const API_SPEC_STATUS = z.enum(['draft', 'published', 'superseded'])

export const apiSpecSourceRefSchema = z.object({
  kind: z.enum(['doc', 'experience', 'rule']),
  id: z.string().trim().min(1).max(80),
  title: z.string().trim().max(200).default(''),
  excerpt: z.string().max(500).default(''),
})

export const apiSpecSchema = z.object({
  id: z.string().regex(/^ASPEC-\d{3,}$/),
  projectId: z.string(),
  /** 版本谱系：同一份规范的各版本共享首个版本的编号。 */
  lineage: z.string().regex(/^ASPEC-\d{3,}$/),
  title: z.string().trim().min(1).max(120),
  category: z.enum(API_SPEC_CATEGORIES),
  content: z.string().max(50000),
  /** 适用范围，空表示全部接口；支持逗号/顿号/空白分隔多个模块。 */
  scope: z.string().max(500).default(''),
  status: API_SPEC_STATUS,
  source: z.enum(['manual', 'knowledge']),
  sourceRefs: z.array(apiSpecSourceRefSchema).max(20).default([]),
  publishedAt: z.string().nullable().default(null),
  supersededAt: z.string().nullable().default(null),
  ...meta,
  version: z.number().int().min(1),
})

export const apiSpecCreate = z.object({
  title: z.string().trim().min(1).max(120),
  category: z.enum(API_SPEC_CATEGORIES),
  content: z.string().trim().min(1).max(50000),
  scope: z.string().trim().max(500).optional(),
  source: z.enum(['manual', 'knowledge']).optional(),
  sourceRefs: z.array(apiSpecSourceRefSchema).max(20).optional(),
})

export const apiSpecPatch = apiSpecCreate.partial()
export const apiSpecNewVersion = apiSpecPatch

const caseSpecField = z.object({
  /** 该字段是否必填。 */
  required: z.boolean().default(false),
  /** 字段级书写规范（来自样例归纳或人工整理）。 */
  rule: z.string().max(4000).default(''),
  /** 样例片段中该字段的原文，便于生成时对齐风格。 */
  sample: z.string().max(2000).default(''),
})

const emptyField = { required: false, rule: '', sample: '' }

export const caseSpecFieldSet = z.object({
  title: caseSpecField.default(emptyField),
  precondition: caseSpecField.default(emptyField),
  steps: caseSpecField.default(emptyField),
  expected: caseSpecField.default(emptyField),
  priority: caseSpecField.default(emptyField),
  tags: caseSpecField.default(emptyField),
  module: caseSpecField.default(emptyField),
  dataSetup: caseSpecField.default(emptyField),
  cleanup: caseSpecField.default(emptyField),
  forbidden: caseSpecField.default(emptyField),
})

const caseSpecFieldPatch = caseSpecField.partial()

/** 新建/编辑入参：字段可只给需要覆盖的子项（required/rule/sample 均可省略）。 */
export const caseSpecFieldSetPatch = z.object({
  title: caseSpecFieldPatch.optional(),
  precondition: caseSpecFieldPatch.optional(),
  steps: caseSpecFieldPatch.optional(),
  expected: caseSpecFieldPatch.optional(),
  priority: caseSpecFieldPatch.optional(),
  tags: caseSpecFieldPatch.optional(),
  module: caseSpecFieldPatch.optional(),
  dataSetup: caseSpecFieldPatch.optional(),
  cleanup: caseSpecFieldPatch.optional(),
  forbidden: caseSpecFieldPatch.optional(),
})

export const caseSpecSchema = z.object({
  id: z.string().regex(/^CSPEC-\d{3,}$/),
  projectId: z.string(),
  /** 版本谱系：同一份规范的各版本共享首个版本的编号。 */
  lineage: z.string().regex(/^CSPEC-\d{3,}$/),
  title: z.string().trim().min(1).max(120),
  status: CASE_SPEC_STATUS,
  /** 来源：人工整理或 AI 从样例解析。 */
  source: z.enum(['manual', 'ai']),
  /** 样例文件（落盘后的绝对路径，仅登记路径不传内容）。 */
  sourceFiles: z.array(z.string().max(500)).max(20).default([]),
  notes: z.string().max(2000).default(''),
  /** AI 解析置信度（0–1），人工整理时为 null。 */
  confidence: z.number().min(0).max(1).nullable().default(null),
  fields: caseSpecFieldSet,
  ...meta,
  version: z.number().int().min(1),
})

export const caseSpecCreate = z.object({
  title: z.string().trim().min(1).max(120),
  /** 基于已有规范新建草稿时传入其编号，新版本号自动递增。 */
  lineage: z
    .string()
    .regex(/^CSPEC-\d{3,}$/)
    .optional(),
  source: z.enum(['manual', 'ai']).optional(),
  sourceFiles: z.array(z.string().max(500)).max(20).optional(),
  notes: z.string().max(2000).optional(),
  confidence: z.number().min(0).max(1).nullable().optional(),
  fields: caseSpecFieldSetPatch.optional(),
})

export const caseSpecPatch = z.object({
  title: z.string().trim().min(1).max(120).optional(),
  sourceFiles: z.array(z.string().max(500)).max(20).optional(),
  notes: z.string().max(2000).optional(),
  confidence: z.number().min(0).max(1).nullable().optional(),
  fields: caseSpecFieldSetPatch.optional(),
})

/** AI 规范解析的入参：样例文件内容（仅用于当次解析，不落库）。 */
export const caseSpecParseRequest = z.object({
  files: z
    .array(
      z.object({
        name: z.string().trim().min(1).max(200),
        content: z.string().min(1).max(200000),
      }),
    )
    .min(1)
    .max(5),
  title: z.string().trim().max(120).optional(),
})

/** AI 从样例用例中提炼出的规范草案（未确认，不直接落库）。 */
export const caseSpecDraftSchema = z.object({
  title: z.string().trim().min(1).max(120),
  notes: z.string().max(2000).default(''),
  confidence: z.number().min(0).max(1).default(0.6),
  fields: z.partialRecord(
    z.enum(CASE_SPEC_FIELD_KEYS),
    z.object({
      rule: z.string().max(4000).default(''),
      sample: z.string().max(2000).default(''),
    }),
  ),
  evidence: z
    .array(
      z.object({
        field: z.string().max(40).optional(),
        file: z.string().max(200),
        excerpt: z.string().max(400),
      }),
    )
    .max(20)
    .default([]),
})

export type CaseSpec = z.infer<typeof caseSpecSchema>

/** 用例规范建议状态（#106）：待处理 / 已接受 / 已忽略 / 失败可重试 / 跳过（人工已确认用例）。 */
export const CASE_SPEC_SUGGESTION_STATUS = z.enum(['pending', 'accepted', 'ignored', 'failed', 'skipped'])

/** 用例规范版本差异建议（批量重新生成的差异条目，不直接改写用例内容）。 */
export const caseSpecSuggestionSchema = z.object({
  id: z.string().regex(/^CSUG-\d{3,}$/),
  projectId: z.string(),
  specId: z.string().regex(/^CSPEC-\d{3,}$/),
  specVersion: z.number().int().min(1),
  caseId: z.string().regex(/^CASE-\d{3,}$/),
  fromSpecId: z
    .string()
    .regex(/^CSPEC-\d{3,}$/)
    .nullable()
    .default(null),
  fromVersion: z.number().int().nonnegative().default(0),
  status: CASE_SPEC_SUGGESTION_STATUS.default('pending'),
  changes: z
    .array(
      z.object({
        field: z.string().max(40),
        label: z.string().max(40),
        reason: z.string().max(2000),
      }),
    )
    .min(1)
    .max(20),
  failureReason: z.string().max(500).default(''),
  ...meta,
})

/** 批量重新生成请求（#106）：按模块 / 测试点 / 现有用例圈定范围，dryRun 仅预估影响。 */
export const caseSpecRegenerateRequest = z.object({
  scopeKind: z.enum(['module', 'testpoint', 'case']),
  ids: z.array(z.string().trim().min(1).max(40)).min(1).max(200),
  dryRun: z.boolean().default(false),
  limit: z.number().int().min(1).max(100).default(50),
})

/** 用例规范建议批量处理（#106）：accept 仅更新用例规范来源；ignore 关闭建议。 */
export const caseSpecSuggestionApply = z.object({
  ids: z
    .array(z.string().regex(/^CSUG-\d{3,}$/))
    .min(1)
    .max(100),
  action: z.enum(['accept', 'ignore']),
})

export type CaseSpecSuggestion = z.infer<typeof caseSpecSuggestionSchema>

export type Project = z.infer<typeof projectSchema>
export type Doc = z.infer<typeof docSchema>
export type TestPoint = z.infer<typeof testPointSchema>
export type TestCase = z.infer<typeof testCaseSchema>

/** 仅携带旧版字符串步骤时，按原顺序无损补出结构化步骤（#279）。 */
export function structuredStepsFromLegacySteps(
  steps: readonly string[],
): Array<{ seq: number; action: string; expected: string }> {
  return steps.map((action, index) => ({ seq: index + 1, action, expected: '' }))
}
export type FunctionModule = z.infer<typeof functionModuleSchema>
export type BusinessRule = z.infer<typeof businessRuleSchema>
export type WorkspaceSettings = z.infer<typeof workspaceSettingsSchema>
export type Assertion = z.infer<typeof assertionSchema>
export type ExtractRule = z.infer<typeof extractRuleSchema>
export type Interface = z.infer<typeof interfaceSchema>
export type Environment = z.infer<typeof environmentSchema>
export type Run = z.infer<typeof runSchema>
export type WebScript = z.infer<typeof webScriptSchema>
export type RunAnalysis = z.infer<typeof runAnalysisSchema>
/* ---------------- 接口模块资产（v1.2）：测试夹具 / 测试套件 / 执行计划 ---------------- */

export const fixtureSchema = z.object({
  id: z.string().regex(/^FIX-\d{3,}$/),
  projectId: z.string(),
  name: z.string().min(1).max(120),
  description: z.string().max(2_000).default(''),
  /** 前置步骤（每行一条，人类可读说明）。 */
  before: z.string().max(20_000).default(''),
  /** 后置/清理步骤（每行一条，人类可读说明）。 */
  after: z.string().max(20_000).default(''),
  /** 可执行夹具步骤：节点流引用夹具时先串行执行（v1.2.5）。 */
  steps: z.array(scenarioStepSchema).max(15).default([]),
  /** 可执行后置清理步骤：无论节点流成功或失败，结束后均在 finally 中执行（T1、T2…）。 */
  afterSteps: z.array(scenarioStepSchema).max(15).default([]),
  /** 夹具对外产出变量名；执行时由步骤 extracts 或脚本写入同一运行变量表（A13）。 */
  outputs: z.array(z.string().min(1).max(80)).max(30).default([]),
  /** 公共夹具状态：AI 产出默认草稿，经界面人工确认后才可被引用和执行（A13）。 */
  status: z.enum(['draft', 'confirmed']).default('confirmed'),
  ...meta,
})

export const fixtureCreate = z.object({
  name: z.string().min(1).max(120),
  description: z.string().max(2_000).optional(),
  before: z.string().max(20_000).optional(),
  after: z.string().max(20_000).optional(),
  steps: z.array(scenarioStepInput).max(15).optional(),
  afterSteps: z.array(scenarioStepInput).max(15).optional(),
  outputs: z.array(z.string().min(1).max(80)).max(30).optional(),
  status: z.enum(['draft', 'confirmed']).optional(),
})

export const fixturePatch = z.object({
  name: z.string().min(1).max(120).optional(),
  description: z.string().max(2_000).optional(),
  before: z.string().max(20_000).optional(),
  after: z.string().max(20_000).optional(),
  steps: z.array(scenarioStepInput).max(15).optional(),
  afterSteps: z.array(scenarioStepInput).max(15).optional(),
  outputs: z.array(z.string().min(1).max(80)).max(30).optional(),
})

export const SUITE_KIND = z.enum(['scenario', 'web', 'app'])
export const SUITE_EXECUTION_MODE = z.enum(['serial', 'parallel'])

export const WEB_TRACE_MODE = z.enum(['always', 'on-failure', 'on-first-retry'])
export type WebTraceMode = z.infer<typeof WEB_TRACE_MODE>

export const suiteSchema = z.object({
  id: z.string().regex(/^SUITE-\d{3,}$/),
  projectId: z.string(),
  name: z.string().min(1).max(120),
  description: z.string().max(2_000).default(''),
  /** 套件类型：节点流套件 / Web 脚本套件（v1.2.3）/ APP 串行套件（v1.14，执行依赖 Appium）。 */
  kind: SUITE_KIND.default('scenario'),
  /** 组合的节点流（按顺序执行，kind=scenario 使用）。 */
  scenarioIds: z
    .array(z.string().regex(/^SCN-\d{3,}$/))
    .max(20)
    .default([]),
  /** 组合的 Web 自动化用例（按顺序执行，kind=web 使用）。 */
  webScriptIds: z
    .array(z.string().regex(/^WEB-\d{3,}$/))
    .max(20)
    .default([]),
  /** Web 套件 Trace 录制保留策略（#448，默认 always）。 */
  traceMode: WEB_TRACE_MODE.optional(),
  /** Web 套件多浏览器兼容性矩阵（#460，默认 ['chromium']）。 */
  browsers: z.array(WEB_BROWSER).min(1).max(3).optional(),
  /** 组合的 APP 自动化脚本（按顺序执行，kind=app 使用；通过 Appium 回放）。 */
  appScriptIds: z
    .array(z.string().regex(/^APP-\d{3,}$/))
    .max(20)
    .default([]),
  /** 套件单条失败自动重试次数（0–3 次，重试通过标注 flaky=true）。 */
  retryCount: z.number().int().min(0).max(3).default(0),
  /** 成员执行方式：串行（默认，兼容既有套件）/ 并行。 */
  executionMode: SUITE_EXECUTION_MODE.default('serial'),
  /** 并行执行的最大并发成员数（1–10，串行模式忽略）。 */
  concurrency: z.number().int().min(1).max(10).default(1),
  /** 套件编排中主动停用的成员 ID（保留成员与顺序，执行与调度时跳过）。 */
  disabledIds: z
    .array(z.string().regex(/^(SCN|WEB|APP)-\d{3,}$/))
    .max(60)
    .default([]),
  ...meta,
})

export const suiteCreate = z.object({
  name: z.string().min(1).max(120),
  description: z.string().max(2_000).optional(),
  kind: SUITE_KIND.optional(),
  scenarioIds: z
    .array(z.string().regex(/^SCN-\d{3,}$/))
    .max(20)
    .optional(),
  webScriptIds: z
    .array(z.string().regex(/^WEB-\d{3,}$/))
    .max(20)
    .optional(),
  traceMode: WEB_TRACE_MODE.optional(),
  browsers: z.array(WEB_BROWSER).min(1).max(3).optional(),
  appScriptIds: z
    .array(z.string().regex(/^APP-\d{3,}$/))
    .max(20)
    .optional(),
  retryCount: z.number().int().min(0).max(3).optional(),
  executionMode: SUITE_EXECUTION_MODE.optional(),
  concurrency: z.number().int().min(1).max(10).optional(),
  disabledIds: z
    .array(z.string().regex(/^(SCN|WEB|APP)-\d{3,}$/))
    .max(60)
    .optional(),
})

export const suitePatch = z.object({
  name: z.string().min(1).max(120).optional(),
  description: z.string().max(2_000).optional(),
  kind: SUITE_KIND.optional(),
  scenarioIds: z
    .array(z.string().regex(/^SCN-\d{3,}$/))
    .max(20)
    .optional(),
  webScriptIds: z
    .array(z.string().regex(/^WEB-\d{3,}$/))
    .max(20)
    .optional(),
  traceMode: WEB_TRACE_MODE.optional(),
  browsers: z.array(WEB_BROWSER).min(1).max(3).optional(),
  appScriptIds: z
    .array(z.string().regex(/^APP-\d{3,}$/))
    .max(20)
    .optional(),
  retryCount: z.number().int().min(0).max(3).optional(),
  executionMode: SUITE_EXECUTION_MODE.optional(),
  concurrency: z.number().int().min(1).max(10).optional(),
  disabledIds: z
    .array(z.string().regex(/^(SCN|WEB|APP)-\d{3,}$/))
    .max(60)
    .optional(),
})

export const planSchema = z.object({
  id: z.string().regex(/^PLAN-\d{3,}$/),
  projectId: z.string(),
  name: z.string().min(1).max(120),
  description: z.string().max(500).default(''),
  suiteId: z
    .string()
    .regex(/^SUITE-\d{3,}$/)
    .nullable(),
  /** A20：按顺序绑定的多个同类型套件；suiteId 保留为首个套件以兼容旧读取方。 */
  suiteIds: z
    .array(z.string().regex(/^SUITE-\d{3,}$/))
    .max(20)
    .optional(),
  /** 定时执行时使用的测试环境（v1.2.1 起启用调度必须绑定）。 */
  environmentId: z
    .string()
    .regex(/^ENV-\d{3,}$/)
    .nullable()
    .default(null),
  /** 计划执行时间（cron 表达式，宿主进程内调度器在插件存活期间触发）。 */
  cron: z.string().max(120).default('0 9 * * 1-5'),
  enabled: z.boolean().default(false),
  paused: z.boolean().default(false).optional(),
  authCredentialId: z.string().nullable().optional(),
  appProfileId: z.string().nullable().optional(),
  deviceId: z.string().nullable().optional(),
  concurrency: z.number().int().min(1).max(500).optional(),
  lastRunId: z.string().nullable().default(null),
  lastRunAt: z.string().nullable().default(null),
  lastError: z.string().max(2_000).nullable().default(null),
  ...meta,
})

export const planCreate = z.object({
  name: z.string().min(1).max(120),
  description: z.string().max(500).optional(),
  suiteIds: z
    .array(z.string().regex(/^SUITE-\d{3,}$/))
    .max(20)
    .optional(),
  suiteId: z
    .string()
    .regex(/^SUITE-\d{3,}$/)
    .nullable()
    .optional(),
  environmentId: z
    .string()
    .regex(/^ENV-\d{3,}$/)
    .nullable()
    .optional(),
  cron: z.string().max(120).optional(),
  enabled: z.boolean().optional(),
  authCredentialId: z.string().nullable().optional(),
  appProfileId: z.string().nullable().optional(),
  deviceId: z.string().nullable().optional(),
  concurrency: z.number().int().min(1).max(500).optional(),
})

export const planPatch = z.object({
  name: z.string().min(1).max(120).optional(),
  description: z.string().max(500).optional(),
  suiteIds: z
    .array(z.string().regex(/^SUITE-\d{3,}$/))
    .max(20)
    .optional(),
  suiteId: z
    .string()
    .regex(/^SUITE-\d{3,}$/)
    .nullable()
    .optional(),
  environmentId: z
    .string()
    .regex(/^ENV-\d{3,}$/)
    .nullable()
    .optional(),
  cron: z.string().max(120).optional(),
  enabled: z.boolean().optional(),
  paused: z.boolean().optional(),
  authCredentialId: z.string().nullable().optional(),
  appProfileId: z.string().nullable().optional(),
  deviceId: z.string().nullable().optional(),
  concurrency: z.number().int().min(1).max(500).optional(),
  expectedVersion: z.number().int().min(1).optional(),
})

/* ---------------- 功能测试：待澄清事项 ---------------- */

export const CLARIFICATION_STATUS = z.enum(['open', 'resolved'])

export const clarificationOptionSchema = z.object({
  label: z.string().min(1).max(300),
  description: z.string().max(1000).optional(),
  recommended: z.boolean().optional(),
})

export const clarificationSchema = z.object({
  id: z.string().regex(/^CLAR-\d{3,}$/),
  projectId: z.string(),
  moduleId: z
    .string()
    .regex(/^MOD-\d{3,}$/)
    .nullable(),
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
  sourceRefs: z.array(z.string().max(300)).max(20).optional(),
  detail: z.string().max(20_000).default(''),
  /** 为什么问 / 问题背景说明（#314 结构化升级）。 */
  background: z.string().max(10_000).optional(),
  /** 影响范围（涉及的模块、规则或场景）。 */
  impact: z.string().max(5_000).optional(),
  /** 可供用户直接点选的候选方案列表。 */
  options: z.array(clarificationOptionSchema).max(12).optional(),
  /** 用户选中的候选方案标题。 */
  selectedOption: z.string().max(500).nullable().optional(),
  /** 用户确认的最终结论或补充说明。 */
  answer: z.string().max(10_000).optional(),
  /** 确认已澄清的时间戳。 */
  resolvedAt: z.string().nullable().optional(),
  status: CLARIFICATION_STATUS.default('open'),
  ...meta,
})

export const clarificationCreate = z.object({
  moduleId: z
    .string()
    .regex(/^MOD-\d{3,}$/)
    .nullable()
    .optional(),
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
  sourceRefs: z.array(z.string().max(300)).max(20).optional(),
  detail: z.string().max(20_000).optional(),
  background: z.string().max(10_000).optional(),
  impact: z.string().max(5_000).optional(),
  options: z.array(clarificationOptionSchema).max(12).optional(),
})

export const clarificationPatch = z.object({
  moduleId: z
    .string()
    .regex(/^MOD-\d{3,}$/)
    .nullable()
    .optional(),
  title: z.string().min(1).max(200).optional(),
  detail: z.string().max(20_000).optional(),
  background: z.string().max(10_000).optional(),
  impact: z.string().max(5_000).optional(),
  options: z.array(clarificationOptionSchema).max(12).optional(),
  selectedOption: z.string().max(500).nullable().optional(),
  answer: z.string().max(10_000).optional(),
  status: CLARIFICATION_STATUS.optional(),
})

export type Defect = z.infer<typeof defectSchema>
export type DefectStatus = z.infer<typeof DEFECT_STATUS>
export type RunStep = z.infer<typeof runStepSchema>
export type WebFlow = z.infer<typeof webFlowSchema>

export type DbFieldMapping = z.infer<typeof dbFieldMappingSchema>
export type DbConnection = z.infer<typeof dbConnectionSchema>
export type SqlSnippet = z.infer<typeof sqlSnippetSchema>
export type Scenario = z.infer<typeof scenarioSchema>
export type ScenarioStep = z.infer<typeof scenarioStepSchema>
export type ScenarioStepInput = z.infer<typeof scenarioStepInput>
export type DependencyMappingRecord = z.infer<typeof dependencyMappingSchema>
export type ExperienceRecord = z.infer<typeof experienceSchema>
export type AuditLogRecord = z.infer<typeof auditLogSchema>
export type Fixture = z.infer<typeof fixtureSchema>
export type Suite = z.infer<typeof suiteSchema>
export type Plan = z.infer<typeof planSchema>
export type Clarification = z.infer<typeof clarificationSchema>
export type ApiTestSpec = z.infer<typeof apiSpecSchema>
export type ApiSpecSourceRef = z.infer<typeof apiSpecSourceRefSchema>
