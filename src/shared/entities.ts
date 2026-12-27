/**
 * testpilot 共享实体、输入契约与编号规则（host/client 单一来源）。
 *
 * 规则（docs/architecture/data-model.md）：
 * - AI 产出先 draft，人工确认后生效（ADR-0011）。
 * - 编号 PROJ-/DOC-/TP-/CASE-/API-/RUN-/BUG-（ADR-0004 推导，v1 只用到前四种）。
 * - 时间统一 ISO 字符串；v1 单机单进程，不做乐观锁。
 */

import { z } from 'zod'
import { CASE_SPEC_FIELD_KEYS } from './case-spec-fields.js'
import { DOC_NORMALIZED_KEYS } from './utils.js'

export { CASE_SPEC_FIELD_KEYS, CASE_SPEC_FIELD_LABELS } from './case-spec-fields.js'
export { DOC_NORMALIZED_KEYS, DOC_NORMALIZED_LABELS } from './utils.js'

// 全局启用 Zod v4 中文校验文案，避免缺参/类型错误/枚举不匹配等场景向用户裸露英文原始错误。
z.config(z.locales.zhCN())

export const CREATED_BY = z.enum(['human', 'ai'])
export const DOC_SOURCE = z.enum(['paste', 'file', 'openapi'])
export const DOC_FORMAT = z.enum(['md', 'txt', 'json', 'yaml', 'docx', 'pdf', 'image', 'link', 'design'])
export const DOC_STATUS = z.enum(['draft', 'confirmed'])
export const DOC_SOURCE_TYPE = z.enum(['file', 'paste', 'pdf', 'image', 'link', 'design'])
export const DOC_DESIGN_PLATFORM = z.enum(['figma', 'lanhu', 'other'])
export const NORMALIZE_STATUS = z.enum(['draft', 'confirmed'])
export const docNormalizedSection = z.object({
  text: z.string().max(20_000).default(''),
  refs: z.array(z.string().max(400)).max(20).default([]),
})
export const docNormalizedSchema = z.partialRecord(z.enum(DOC_NORMALIZED_KEYS), docNormalizedSection)
export const TP_CATEGORY = z.enum(['functional', 'api', 'web', 'perf', 'security', 'compat'])
export const TP_PRIORITY = z.enum(['P0', 'P1', 'P2', 'P3'])
export const TP_STATUS = z.enum(['draft', 'confirmed', 'deprecated'])
export const CASE_KIND = z.enum(['manual', 'api', 'web', 'app'])
export const CASE_PRIORITY = z.enum(['P0', 'P1', 'P2', 'P3'])
export const CASE_STATUS = z.enum(['draft', 'confirmed', 'deprecated'])
export const HTTP_METHOD = z.enum(['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'])
export const INTERFACE_SOURCE = z.enum(['openapi', 'manual'])
export const RUN_STATUS = z.enum(['queued', 'running', 'passed', 'failed', 'error', 'canceled', 'interrupted'])
export const ASSERTION_TYPE = z.enum([
  'status',
  'jsonpath',
  'contains',
  'max_ms',
  'schema',
  'header',
  'regex',
  'exists',
  'not_equals',
  'gt',
  'lt',
  'gte',
  'lte',
])
export const EXTRACT_FROM = z.enum(['jsonpath', 'regex', 'header'])
export const RUN_STEP_KIND = z.enum(['request', 'wait', 'web', 'app', 'condition', 'loop', 'db_assert'])

const meta = {
  createdAt: z.string().min(1),
  updatedAt: z.string().min(1),
  createdBy: CREATED_BY,
  version: z.number().int().min(1).optional(),
}

export const projectSchema = z.object({
  id: z.string().regex(/^PROJ-\d{3,}$/),
  key: z.string().regex(/^[A-Z][A-Z0-9]{1,7}$/),
  name: z.string().min(1).max(80),
  counters: z.object({
    doc: z.number().int().nonnegative(),
    tp: z.number().int().nonnegative(),
    case: z.number().int().nonnegative(),
    mod: z.number().int().nonnegative().default(0),
    br: z.number().int().nonnegative().default(0),
    api: z.number().int().nonnegative().default(0),
    env: z.number().int().nonnegative().default(0),
    scenario: z.number().int().nonnegative().default(0),
    run: z.number().int().nonnegative().default(0),
    bug: z.number().int().nonnegative().default(0),
    web: z.number().int().nonnegative().default(0),
    db: z.number().int().nonnegative().default(0),
    flow: z.number().int().nonnegative().default(0),
    perf: z.number().int().nonnegative().default(0),
    device: z.number().int().nonnegative().default(0),
    app: z.number().int().nonnegative().default(0),
    fixture: z.number().int().nonnegative().default(0),
    suite: z.number().int().nonnegative().default(0),
    plan: z.number().int().nonnegative().default(0),
    exp: z.number().int().nonnegative().default(0),
    clar: z.number().int().nonnegative().default(0),
    /** 团队用例规范编号（#100）：CSPEC-### 由全局计数器分配。 */
    cspec: z.number().int().nonnegative().default(0),
    csug: z.number().int().nonnegative().default(0),
    sql: z.number().int().nonnegative().default(0),
    pdata: z.number().int().nonnegative().default(0),
    pplan: z.number().int().nonnegative().default(0),
    pcoll: z.number().int().nonnegative().default(0),
    aflow: z.number().int().nonnegative().default(0),
    aigen: z.number().int().nonnegative().default(0),
    aicall: z.number().int().nonnegative().default(0),
    view: z.number().int().nonnegative().default(0),
    abatch: z.number().int().nonnegative().default(0),
    pbase: z.number().int().nonnegative().default(0),
    csrc: z.number().int().nonnegative().default(0),
    cimp: z.number().int().nonnegative().default(0),
  }),
  ...meta,
})

export const docSchema = z.object({
  id: z.string().regex(/^DOC-\d{3,}$/),
  projectId: z.string(),
  /** 引用的功能级共享步骤 ID 列表（SSTEP-###，#445）。 */
  sharedStepIds: z.array(z.string().regex(/^SSTEP-\d{3,}$/)).max(20).optional(),
  /** 关联的 Web 自动化脚本（WEB-###，#187）。 */
  webScriptId: z.string().regex(/^WEB-\d{3,}$/).nullable().optional(),
  /** 关联的 APP 自动化脚本（APP-###，#189）。 */
  appScriptId: z.string().regex(/^APP-\d{3,}$/).nullable().optional(),
  /** 一对多跨端自动化脚本关联（PRD 3.3）。 */
  linkedScenarios: z.array(z.string().regex(/^SCN-\d{3,}$/)).optional(),
  linkedWebScripts: z.array(z.string().regex(/^WEB-\d{3,}$/)).optional(),
  linkedAppScripts: z.array(z.string().regex(/^APP-\d{3,}$/)).optional(),
  pendingUpdate: z.boolean().optional(),
  aggregatedStatus: z.enum(['passed', 'failed', 'incomplete', 'unlinked']).optional(),
  title: z.string().min(1).max(200),
  content: z.string().max(200_000),
  format: DOC_FORMAT,
  source: DOC_SOURCE,
  status: DOC_STATUS,
  /** 需求接入方式（v1.19 #98）。 */
  sourceType: DOC_SOURCE_TYPE.default('file'),
  /** 来源文件绝对路径（上传/链接引用，便于追溯）。 */
  sourceFiles: z.array(z.string().max(500)).max(20).default([]),
  /** 设计稿平台（#104，仅 sourceType=design 时写入）。 */
  designPlatform: DOC_DESIGN_PLATFORM.nullable().optional(),
  /** 规范化结果：10 个固定章节，含原文片段引用。 */
  normalized: docNormalizedSchema.default({}),
  /** 规范化状态：草稿可编辑，确认后作为正式需求文档。 */
  normalizeStatus: NORMALIZE_STATUS.default('draft'),
  /** 迭代需求标记（#99）。 */
  isIteration: z.boolean().default(false),
  /** 迭代需求来源文档（可选）。 */
  sourceDocId: z.string().regex(/^DOC-\d{3,}$/).nullable().default(null),
  ...meta,
  /** 规范化版本：每次确认 +1。 */
  version: z.number().int().nonnegative().default(0),
})

export const testPointSchema = z.object({
  id: z.string().regex(/^TP-\d{3,}$/),
  projectId: z.string(),
  docId: z.string().nullable(),
  /** 关联功能模块（v1.8 覆盖率口径用）。 */
  moduleId: z.string().regex(/^MOD-\d{3,}$/).nullable().default(null),
  /** 引用的功能级共享步骤 ID 列表（SSTEP-###，#445）。 */
  sharedStepIds: z.array(z.string().regex(/^SSTEP-\d{3,}$/)).max(20).optional(),
  /** 关联的 Web 自动化脚本（WEB-###，#187）。 */
  webScriptId: z.string().regex(/^WEB-\d{3,}$/).nullable().optional(),
  /** 关联的 APP 自动化脚本（APP-###，#189）。 */
  appScriptId: z.string().regex(/^APP-\d{3,}$/).nullable().optional(),
  /** 一对多跨端自动化脚本关联（PRD 3.3）。 */
  linkedScenarios: z.array(z.string().regex(/^SCN-\d{3,}$/)).optional(),
  linkedWebScripts: z.array(z.string().regex(/^WEB-\d{3,}$/)).optional(),
  linkedAppScripts: z.array(z.string().regex(/^APP-\d{3,}$/)).optional(),
  pendingUpdate: z.boolean().optional(),
  aggregatedStatus: z.enum(['passed', 'failed', 'incomplete', 'unlinked']).optional(),
  title: z.string().min(1).max(200),
  category: TP_CATEGORY,
  priority: TP_PRIORITY,
  description: z.string().max(4000),
  status: TP_STATUS,
  ...meta,
})

export const CASE_REVIEW = z.enum(['pending', 'passed', 'rejected'])

export const testCaseSchema = z.object({
  id: z.string().regex(/^CASE-\d{3,}$/),
  projectId: z.string(),
  testPointId: z.string().nullable(),
  /** 功能测试模块（MOD-###）；接口/Web 用例为 null。 */
  moduleId: z.string().regex(/^MOD-\d{3,}$/).nullable().default(null),
  /** 来源接口（API-###）：接口生成用例回链到接口详情；功能/Web 用例为 null。 */
  interfaceId: z.string().regex(/^API-\d{3,}$/).nullable().default(null),
  /** 来源节点流（SCN-###）：按场景生成的用例回链；单接口/手工用例为 null。 */
  scenarioId: z.string().regex(/^SCN-\d{3,}$/).nullable().default(null),
  /** 生成用例时应用的团队用例规范（CSPEC-###）；未绑定团队规范时为 null。 */
  caseSpecId: z.string().regex(/^CSPEC-\d{3,}$/).nullable().default(null),
  /** 生成用例时应用的规范版本；0 表示使用内置规范。 */
  caseSpecVersion: z.number().int().nonnegative().default(0),
  /** 生成用例时团队规范实际覆盖的字段键（CASE_SPEC_FIELD_KEYS 子集）；空数组表示未应用团队规范或全部回退内置规范（v1.19 #112）。 */
  caseSpecCoveredFields: z.array(z.enum(CASE_SPEC_FIELD_KEYS)).max(CASE_SPEC_FIELD_KEYS.length).default([]),
  /** 引用的功能级共享步骤 ID 列表（SSTEP-###，#445）。 */
  sharedStepIds: z.array(z.string().regex(/^SSTEP-\d{3,}$/)).max(20).optional(),
  /** 关联的 Web 自动化脚本（WEB-###，#187）。 */
  webScriptId: z.string().regex(/^WEB-\d{3,}$/).nullable().optional(),
  /** 关联的 APP 自动化脚本（APP-###，#189）。 */
  appScriptId: z.string().regex(/^APP-\d{3,}$/).nullable().optional(),
  /** 一对多跨端自动化脚本关联（PRD 3.3）。 */
  linkedScenarios: z.array(z.string().regex(/^SCN-\d{3,}$/)).optional(),
  linkedWebScripts: z.array(z.string().regex(/^WEB-\d{3,}$/)).optional(),
  linkedAppScripts: z.array(z.string().regex(/^APP-\d{3,}$/)).optional(),
  pendingUpdate: z.boolean().optional(),
  aggregatedStatus: z.enum(['passed', 'failed', 'incomplete', 'unlinked']).optional(),
  title: z.string().min(1).max(200),
  kind: CASE_KIND,
  priority: CASE_PRIORITY,
  preconditions: z.string().max(2000).optional(),
  testData: z.string().max(4000).optional(),
  tags: z.array(z.string().max(40)).max(20).optional(),
  steps: z.array(z.string().max(500)).max(100),
  structuredSteps: z.array(z.object({ seq: z.number().int().min(1), action: z.string().max(500), expected: z.string().max(500) })).max(100).optional(),
  status: CASE_STATUS,
  /** 评审结论：待评审 / 评审通过 / 评审不通过。 */
  review: CASE_REVIEW.default('pending'),
  reviewStage: z.enum(['draft', 'pending_review', 'approved', 'rejected', 'deprecated']).optional(),
  rejectReason: z.string().max(1000).optional(),
  aiPreReview: z.object({
    coverageOk: z.boolean(),
    noDuplicate: z.boolean(),
    specCompliant: z.boolean(),
    summary: z.string().max(1000),
    at: z.string(),
  }).optional(),
  lastApprovedSnapshot: z.object({
    title: z.string(),
    preconditions: z.string().optional(),
    testData: z.string().optional(),
    steps: z.array(z.string()),
    approvedAt: z.string(),
  }).optional(),
  ...meta,
})

/** 功能测试·功能模块。 */
export const FUNCTION_MODULE_STATUS = z.enum(['draft', 'confirmed', 'deprecated'])

export const functionModuleSchema = z.object({
  id: z.string().regex(/^MOD-\d{3,}$/),
  projectId: z.string(),
  name: z.string().min(1).max(120),
  description: z.string().max(4000).default(''),
  status: FUNCTION_MODULE_STATUS.default('draft'),
  ...meta,
})

/** 功能测试·业务规则。 */
export const businessRuleSchema = z.object({
  id: z.string().regex(/^BR-\d{3,}$/),
  projectId: z.string(),
  moduleId: z.string().regex(/^MOD-\d{3,}$/).nullable().default(null),
  /** 引用的功能级共享步骤 ID 列表（SSTEP-###，#445）。 */
  sharedStepIds: z.array(z.string().regex(/^SSTEP-\d{3,}$/)).max(20).optional(),
  /** 关联的 Web 自动化脚本（WEB-###，#187）。 */
  webScriptId: z.string().regex(/^WEB-\d{3,}$/).nullable().optional(),
  /** 关联的 APP 自动化脚本（APP-###，#189）。 */
  appScriptId: z.string().regex(/^APP-\d{3,}$/).nullable().optional(),
  /** 一对多跨端自动化脚本关联（PRD 3.3）。 */
  linkedScenarios: z.array(z.string().regex(/^SCN-\d{3,}$/)).optional(),
  linkedWebScripts: z.array(z.string().regex(/^WEB-\d{3,}$/)).optional(),
  linkedAppScripts: z.array(z.string().regex(/^APP-\d{3,}$/)).optional(),
  pendingUpdate: z.boolean().optional(),
  aggregatedStatus: z.enum(['passed', 'failed', 'incomplete', 'unlinked']).optional(),
  title: z.string().min(1).max(200),
  content: z.string().max(4000).default(''),
  status: z.enum(['draft', 'confirmed', 'deprecated']).default('draft'),
  ...meta,
})

/** 平台设置：顶部模块与左侧子菜单显隐（功能测试/接口测试锁定开启）。 */
export const WORKSPACE_SETTINGS_KEY = 'workspace'
export const LOCKED_MODULES = ['functional'] as const

/** 已登记为测试目录的 DSH 工作区清单（全局设置，不分工作区；只记录 workspaceId）。 */
export const REGISTERED_WORKSPACES_KEY = 'registered-workspaces'

export const registeredWorkspacesPut = z.object({
  workspaceIds: z
    .array(z.string().trim().min(1, '工作区标识不能为空').max(200))
    .min(1, '至少保留一个测试工作区')
    .max(200, '登记的工作区数量过多'),
})

export const KNOWN_WORKSPACE_MODULE_KEYS = ['functional', 'api', 'web', 'app', 'perf', 'db', 'defect'] as const
export const KNOWN_WORKSPACE_MODULE_KEY_SET: ReadonlySet<string> = new Set(KNOWN_WORKSPACE_MODULE_KEYS)

export const KNOWN_WORKSPACE_SUBMENU_KEYS = [
  'testsuite:overview',
  'testsuite:docs',
  'testsuite:experience',
  'testsuite:function-modules',
  'testsuite:business-rules',
  'testsuite:testpoints',
  'testsuite:case-specs',
  'testsuite:cases',
  'testsuite:clarifications',
  'testsuite:change-impact',
  'testsuite:traceability',
  'testsuite:settings-data',
  'api:overview',
  'api:interfaces',
  'api:dependency-graph',
  'api:cases',
  'api:fixtures',
  'api:environments',
  'api:suites',
  'api:plans',
  'api:reports',
  'web:overview',
  'web:env',
  'web:cases',
  'web:flow',
  'web:suite',
  'web:plans',
  'web:report',
  'app:quickstart',
  'app:devices',
  'app:device-workbench',
  'app:env-simulator',
  'app:cases',
  'app:flows',
  'app:serial-suites',
  'app:plans',
  'app:reports',
  'perf:overview',
  'perf:environments',
  'perf:collectors',
  'perf:datasets',
  'perf:scenarios',
  'perf:plans',
  'perf:records',
  'db:quickstart',
  'db:connections',
  'db:schema',
  'db:sql-query',
  'defect:quickstart',
  'defect:defects',
] as const
export const KNOWN_WORKSPACE_SUBMENU_KEY_SET: ReadonlySet<string> = new Set(KNOWN_WORKSPACE_SUBMENU_KEYS)

export const workspaceSettingsSchema = z.object({
  modules: z.record(z.string(), z.boolean()).default({}),
  submenus: z.record(z.string(), z.boolean()).default({}),
  /** 设置数据结构版本；v2 起 7 个顶部模块默认全部显示（ADR-0017 修订）。 */
  version: z.number().int().optional(),
})

export const assertionSchema = z.object({
  type: ASSERTION_TYPE,
  /** jsonpath 断言的路径（$.data.items[0].id 子集语法） */
  path: z.string().max(300).optional(),
  expected: z.unknown(),
  message: z.string().max(200).optional(),
})

export const extractRuleSchema = z.object({
  name: z.string().regex(/^[A-Za-z_][A-Za-z0-9_]{0,40}$/),
  from: EXTRACT_FROM,
  expr: z.string().min(1).max(300),
})

/** 接口参数位置（依赖图谱的「参数位置」筛选）。 */
export const PARAM_IN = z.enum(['path', 'query', 'header', 'body'])

export const paramSchema = z.object({
  name: z.string().min(1).max(160),
  in: PARAM_IN,
  /** OpenAPI 导入时解析出的字段类型与必填标记，用于请求体字段提示。 */
  type: z.enum(['string', 'number', 'integer', 'boolean', 'object', 'array']).optional(),
  required: z.boolean().optional(),
})

/** 接口错误码定义：状态码 + 业务错误码 + 说明，来源为 OpenAPI 文档或人工补充。 */
export const errorCodeSchema = z.object({
  code: z.string().trim().min(1).max(80),
  status: z.number().int().min(100).max(599).optional(),
  description: z.string().max(1000).default(''),
})

/** 接口定义的来源文档（OpenAPI / Postman 导入时写入，手工接口为空）。 */
export const docSourceSchema = z.object({
  title: z.string().max(200),
  version: z.string().max(80).optional(),
  fileName: z.string().max(200).optional(),
  sourceId: z.string().regex(/^CSRC-\d{3,}$/).optional(),
  definitionHash: z.string().max(128).optional(),
  lastImportedAt: z.string().optional(),
  reviewRequired: z.boolean().optional(),
})

/** 表单字段（multipart / urlencoded 请求体）：文件字段只记录字段名与类型，值在执行时由调试请求体提供。 */
export const FORM_FIELD_TYPE = z.enum(['text', 'file'])
export const formFieldSchema = z.object({
  name: z.string().trim().min(1).max(120),
  type: FORM_FIELD_TYPE.default('text'),
  required: z.boolean().default(false),
})

/** 表单字段定义（运行期以本机文件路径填充文件字段）。 */
export type FormField = z.infer<typeof formFieldSchema>

/** 失败重试策略（#156，默认 maxAttempts=1 即不重试）。 */
export const retryPolicySchema = z.object({
  maxAttempts: z.number().int().min(1).max(5).default(1),
  backoffMs: z.number().int().min(100).max(30_000).default(500),
  backoffFactor: z.number().min(1).max(4).default(2),
  maxBackoffMs: z.number().int().min(100).max(60_000).default(10_000),
  retryOn: z
    .object({
      networkError: z.boolean().default(true),
      status5xx: z.boolean().default(true),
      statusCodes: z.array(z.number().int().min(100).max(599)).max(10).default([]),
      assertionFailed: z.boolean().default(false),
    })
    .default({ networkError: true, status5xx: true, statusCodes: [], assertionFailed: false }),
})
export type RetryPolicy = z.infer<typeof retryPolicySchema>

export const interfaceSchema = z.object({
  id: z.string().regex(/^API-\d{3,}$/),
  projectId: z.string(),
  name: z.string().min(1).max(200),
  method: HTTP_METHOD,
  path: z.string().min(1).max(500),
  module: z.string().max(80),
  summary: z.string().max(2000),
  headers: z.record(z.string(), z.string()).default({}),
  /** 接口定义的请求体原文（JSON 或文本，支持 {{变量}} 替换）；空串表示不发送请求体。 */
  body: z.string().max(200_000).default(''),
  assertions: z.array(assertionSchema).max(20).default([]),
  extracts: z.array(extractRuleSchema).max(20).default([]),
  /** OpenAPI 导入时解析出的请求参数（用于依赖图谱推断；手工接口可为空）。 */
  params: z.array(paramSchema).max(100).default([]),
  /** OpenAPI 导入时解析出的响应字段（形如 token、items[].product_id；用于依赖图谱推断）。 */
  responseFields: z.array(z.string().max(160)).max(100).default([]),
  /** 来源文档信息（OpenAPI / Postman 导入时写入，用于追溯定义出处）。 */
  docSource: docSourceSchema.nullable().default(null),
  /** OpenAPI 2xx 响应示例（已脱敏，最多 3 条；二进制响应以「[二进制响应 media/type]」占位）。 */
  responseExamples: z.array(z.string().max(2000)).max(5).default([]),
  /** 错误码定义（OpenAPI 非 2xx 响应解析，手工接口可为空）。 */
  errorCodes: z.array(errorCodeSchema).max(50).default([]),
  /** 请求内容类型；默认 JSON，导入 multipart / urlencoded 接口时按文档写入。 */
  contentType: z.string().max(120).default('application/json'),
  /** 表单字段（multipart / urlencoded）；JSON 请求体为空。 */
  formData: z.array(formFieldSchema).max(50).default([]),
  /** 失败重试策略（#156，默认不重试）。 */
  retry: retryPolicySchema.nullable().optional(),
  /** 本机轻量 Mock 自定义 HTTP 状态码覆写（100–599，留空默认 200）。 */
  mockStatus: z.number().int().min(100).max(599).nullable().optional(),
  /** 本机轻量 Mock 自定义响应体（留空按 responseFields 自动生成）。 */
  mockBody: z.string().max(100_000).nullable().optional(),
  /** 本机轻量 Mock 弱网延迟模拟（毫秒，0–30000）。 */
  mockDelayMs: z.number().int().min(0).max(30_000).nullable().optional(),
  source: INTERFACE_SOURCE,
  status: z.enum(['draft', 'confirmed']),
  ...meta,
})

export const ENV_SCOPE = z.enum(['api', 'web', 'perf'])

export const environmentSchema = z.object({
  id: z.string().regex(/^ENV-\d{3,}$/),
  projectId: z.string(),
  scope: ENV_SCOPE.default('api'),
  name: z.string().min(1).max(80),
  baseUrl: z.string().url().max(500),
  variables: z
    .array(
      z.object({
        key: z.string().regex(/^[A-Za-z_][A-Za-z0-9_]{0,40}$/),
        value: z.string().max(2000),
        secret: z.boolean().default(false),
      }),
    )
    .max(50)
    .default([]),
  authConfig: z.object({
    type: z.enum(['none', 'api_key', 'bearer', 'login_fixture']).default('none'),
    headerName: z.string().max(80).optional(),
    tokenRef: z.string().max(120).optional(),
    fixtureId: z.string().regex(/^FIX-\d{3,}$/).nullable().optional(),
  }).optional(),
  defaultDbConnectionId: z.string().regex(/^DB-\d{3,}$/).nullable().optional(),
  ...meta,
})

export const runStepAttemptSchema = z.object({
  attempt: z.number().int().min(1),
  status: RUN_STATUS,
  statusCode: z.number().int().nullable(),
  ms: z.number(),
  error: z.string().nullable(),
  at: z.string(),
})
export type RunStepAttempt = z.infer<typeof runStepAttemptSchema>

/** 节点流（用例编排）步骤：request 调接口，wait 等待。 */
export const SCENARIO_STEP_KIND = z.enum(['request', 'wait', 'condition', 'loop', 'db_assert'])

export const scenarioStepSchema = z.object({
  nodeId: z.string().regex(/^[NPT]\d{1,3}$/),
  name: z.string().min(1).max(120),
  kind: SCENARIO_STEP_KIND,
  interfaceId: z.string().regex(/^API-\d{3,}$/).nullable().default(null),
  waitMs: z.number().int().min(0).max(10_000).default(0),
  conditionExpr: z.string().max(500).optional(),
  loopCount: z.number().int().min(1).max(100).optional(),
  dbConnectionId: z.string().regex(/^DB-\d{3,}$/).nullable().optional(),
  sqlSnippetId: z.string().regex(/^SQL-\d{3,}$/).nullable().optional(),
  expectedRowCount: z.number().int().nonnegative().optional(),
  /** 步骤级请求头覆盖（与接口定义合并，步骤优先，支持 {{变量}} 替换）。 */
  headers: z.record(z.string(), z.string()).optional(),
  /** 步骤级请求体覆盖；为空时沿用接口定义，支持 {{变量}} 替换。 */
  body: z.string().max(200_000).nullable().default(null),
  /** 步骤失败后是否继续执行后续步骤（默认 false，失败即停）。 */
  continueOnError: z.boolean().optional(),
  /** 步骤所属分组名称（用于长链路折叠展示）。 */
  group: z.string().max(80).optional(),
  /** 是否禁用该步骤（执行时跳过不中断流程）。 */
  disabled: z.boolean().optional(),
  assertions: z.array(assertionSchema).max(20).default([]),
  extracts: z.array(extractRuleSchema).max(20).default([]),
  retry: retryPolicySchema.optional(),
  /** 步骤级前后置 JS 脚本（#163）。 */
  preScript: z.string().max(20_000).optional(),
  postScript: z.string().max(20_000).optional(),
  postScriptAlways: z.boolean().optional(),
})

export const SCRIPT_SYNC_STATUS = z.enum(['synced', 'upstream_warning', 'pending_sync', 'upstream_deprecated'])
export const TRIAGE_CONCLUSION = z.enum(['unassigned', 'env_or_flaky', 'script_or_contract', 'real_defect'])

export const scenarioSchema = z.object({
  id: z.string().regex(/^SCN-\d{3,}$/),
  projectId: z.string(),
  name: z.string().min(1).max(120),
  description: z.string().max(2000).default(''),
  /** 测试夹具（FIX-###）：执行时先跑夹具步骤，再跑本节点流步骤（v1.2.5）。 */
  fixtureId: z.string().regex(/^FIX-\d{3,}$/).nullable().default(null),
  /** 场景级整体超时（ms，#156）。 */
  timeoutMs: z.number().int().min(1000).max(600_000).nullable().optional(),
  steps: z.array(scenarioStepSchema).max(30).default([]),
  status: z.enum(['draft', 'confirmed', 'deprecated']).default('draft'),
  syncStatus: SCRIPT_SYNC_STATUS.optional(),
  ...meta,
})

/** 节点流执行后写入 Run 的单节点结果。 */
export const runStepSchema = z.object({
  index: z.number().int().min(0),
  nodeId: z.string(),
  name: z.string(),
  kind: RUN_STEP_KIND,
  status: RUN_STATUS,
  /** 步骤是否因禁用或条件不满足而被跳过。 */
  skipped: z.boolean().optional(),
  statusCode: z.number().int().nullable(),
  ms: z.number(),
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
    .max(30)
    .default([]),
  extracted: z.record(z.string(), z.string()).default({}),
  request: z
    .object({
      method: z.string(),
      url: z.string(),
      headers: z.record(z.string(), z.string()).default({}),
      body: z.string().nullable().default(null),
    })
    .nullable()
    .optional(),
  response: z
    .object({
      status: z.number().int().nullable(),
      headers: z.record(z.string(), z.string()).default({}),
      bodyPreview: z.string().default(''),
    })
    .nullable()
    .optional(),
  attempts: z.array(runStepAttemptSchema).max(10).optional(),
  scriptLogs: z.array(z.string().max(500)).max(200).optional(),
  error: z.string().nullable().default(null),
  /** 中文主文案对应的原始底层错误，供运行详情折叠查看（#133；旧记录可缺省）。 */
  errorDetail: z.string().max(4000).nullable().optional(),
})

export const WEB_BROWSER = z.enum(['chromium', 'firefox', 'webkit'])
export type WebBrowser = z.infer<typeof WEB_BROWSER>

export const webScriptSchema = z.object({
  id: z.string().regex(/^WEB-\d{3,}$/),
  projectId: z.string(),
  name: z.string().min(1).max(120),
  description: z.string().max(2000).default(''),
  source: z.string().min(1).max(200_000),
  status: z.enum(['draft', 'confirmed', 'deprecated']).optional(),
  syncStatus: SCRIPT_SYNC_STATUS.optional(),
  headless: z.boolean().default(true),
  /** 默认执行浏览器内核（#460，默认 chromium）。 */
  browser: WEB_BROWSER.optional(),
  lastRunId: z.string().nullable().default(null),
  /** 来源功能用例（CASE-###，#187）。 */
  sourceCaseId: z.string().regex(/^CASE-\d{3,}$/).nullable().optional(),
  /** 来源批量生成批次（ABATCH-###，#188）。 */
  batchId: z.string().regex(/^ABATCH-\d{3,}$/).nullable().optional(),
  ...meta,
})

export const webScriptCreate = z.object({
  name: z.string().trim().min(1).max(120),
  description: z.string().max(2000).optional(),
  source: z.string().min(1).max(200_000),
  status: z.enum(['draft', 'confirmed', 'deprecated']).optional(),
  headless: z.boolean().optional(),
  browser: WEB_BROWSER.optional(),
  sourceCaseId: z.string().regex(/^CASE-\d{3,}$/).nullable().optional(),
  batchId: z.string().regex(/^ABATCH-\d{3,}$/).nullable().optional(),
  rebind: z.boolean().optional(),
})

export const webScriptPatch = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  description: z.string().max(2000).optional(),
  source: z.string().min(1).max(200_000).optional(),
  status: z.enum(['draft', 'confirmed', 'deprecated']).optional(),
  headless: z.boolean().optional(),
  browser: WEB_BROWSER.optional(),
  expectedVersion: z.number().int().min(1).optional(),
})

export const DEFECT_SEVERITY = z.enum(['blocker', 'critical', 'normal', 'minor'])
export const DEFECT_STATUS = z.enum(['draft', 'open', 'in_progress', 'resolved', 'closed', 'rejected', 'duplicate', 'cannot_reproduce'])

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
  runId: z.string().regex(/^RUN-\d{3,}$/).nullable().default(null),
  /** 引用的功能级共享步骤 ID 列表（SSTEP-###，#445）。 */
  sharedStepIds: z.array(z.string().regex(/^SSTEP-\d{3,}$/)).max(20).optional(),
  /** 关联的 Web 自动化脚本（WEB-###，#187）。 */
  webScriptId: z.string().regex(/^WEB-\d{3,}$/).nullable().optional(),
  /** 关联的 APP 自动化脚本（APP-###，#189）。 */
  appScriptId: z.string().regex(/^APP-\d{3,}$/).nullable().optional(),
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
  scenarioId: z.string().regex(/^SCN-\d{3,}$/).nullable().optional(),
  durationSec: z.number().int().min(1).max(120).default(10),
  /** 绑定的压测数据集（v1.13）：请求按数据行轮换替换 {{key}} 占位符。 */
  datasetId: z.string().regex(/^PDATA-\d{3,}$/).nullable().default(null),
  /** 变量注入环境（#113）：请求头、请求体与 URL 中的 {{变量}} 从该环境解析，密钥变量运行时读取 DSH credentials。 */
  environmentId: z.string().regex(/^ENV-\d{3,}$/).nullable().default(null),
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
  meta: z.object({ createdAt: z.string(), updatedAt: z.string(), createdBy: z.enum(['human', 'ai']).default('human'), version: z.number().int().min(1).optional() }),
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
  scenarioId: z.string().regex(/^SCN-\d{3,}$/).nullable().optional(),
  durationSec: z.number().int().min(1).max(120).optional(),
  datasetId: z.string().regex(/^PDATA-\d{3,}$/).nullable().optional(),
  environmentId: z.string().regex(/^ENV-\d{3,}$/).nullable().optional(),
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
  scenarioId: z.string().regex(/^SCN-\d{3,}$/).nullable().optional(),
  durationSec: z.number().int().min(1).max(120).optional(),
  datasetId: z.string().regex(/^PDATA-\d{3,}$/).nullable().optional(),
  environmentId: z.string().regex(/^ENV-\d{3,}$/).nullable().optional(),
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
  lastRunId: z.string().regex(/^RUN-\d{3,}$/).nullable().default(null),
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
  scenarioId: z.string().regex(/^PERF-\d{3,}$/).optional(),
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

/** Android/iOS 设备登记（v1.7）：v1 只做资产登记与 adb 探测，不执行真机自动化。 */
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

/** APP 自动化用例（v1.7）：Appium/WebdriverIO 脚本资产；执行推迟到 v2（需 adb/模拟器）。 */
export const appScriptSchema = z.object({
  id: z.string().regex(/^APP-\d{3,}$/),
  projectId: z.string().nullable().optional(),
  name: z.string().trim().min(1).max(120),
  platform: DEVICE_PLATFORM.default('android'),
  description: z.string().max(500).default(''),
  source: z.string().max(200_000).default(''),
  /** 来源功能用例（CASE-###，#189）。 */
  sourceCaseId: z.string().regex(/^CASE-\d{3,}$/).nullable().optional(),
  status: z.enum(['draft', 'confirmed', 'deprecated']).optional(),
  syncStatus: SCRIPT_SYNC_STATUS.optional(),
  lastRunId: z.string().regex(/^RUN-\d{3,}$/).nullable().default(null),
  meta: z.object({ createdAt: z.string(), updatedAt: z.string(), createdBy: z.enum(['human', 'ai']).default('human'), version: z.number().int().min(1).optional() }),
})
export const appScriptCreate = z.object({
  name: z.string().trim().min(1).max(120),
  platform: DEVICE_PLATFORM.optional(),
  description: z.string().max(500).optional(),
  source: z.string().max(200_000).optional(),
  status: z.enum(['draft', 'confirmed', 'deprecated']).optional(),
  sourceCaseId: z.string().regex(/^CASE-\d{3,}$/).nullable().optional(),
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

/** APP 公共流程（v1.14）：可复用的步骤片段，供串行套件/批量回归引用；执行依赖 Appium（v2）。 */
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
  sourceCaseId: z.string().regex(/^CASE-\d{3,}$/).nullable().optional(),
  batchId: z.string().regex(/^ABATCH-\d{3,}$/).nullable().optional(),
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
  sourceCaseId: z.string().regex(/^CASE-\d{3,}$/).nullable().optional(),
  dataRow: z
    .object({ name: z.string().max(120), index: z.number().int().min(1) })
    .nullable()
    .optional(),
  request: z.object({
    method: HTTP_METHOD,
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
  steps: z.array(runStepSchema).max(60).default([]),
  /** Web 执行证据相对路径（截图 / trace.zip），由 /tp/api/artifacts 提供。 */
  artifacts: z.array(z.string().max(500)).max(50).default([]),
  /** Web 沙箱审计（#152）：脚本来源、权限模式与实际网络访问情况。 */
  webAudit: webRunAuditSchema.nullable().optional(),
  /** Web 执行所使用的浏览器内核（#460）。 */
  browser: WEB_BROWSER.optional(),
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
      scriptId: z.string().regex(/^APP-\d{3,}$/).nullable().default(null),
      appPackage: z.string().max(200).optional(),
      appActivity: z.string().max(200).optional(),
    })
    .nullable()
    .optional(),
  /** 一键建缺陷后回填的缺陷编号。 */
  defectId: z.string().regex(/^BUG-\d{3,}$/).nullable().default(null),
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

export const projectCreate = z.object({
  key: z.string().trim().regex(/^[A-Z][A-Z0-9]{1,7}$/),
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
  sourceDocId: z.string().regex(/^DOC-\d{3,}$/).nullable().optional(),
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
  sourceDocId: z.string().regex(/^DOC-\d{3,}$/).nullable().optional(),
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
  moduleId: z.string().regex(/^MOD-\d{3,}$/).nullable().optional(),
})

export const testPointPatch = z.object({
  moduleId: z.string().regex(/^MOD-\d{3,}$/).nullable().optional(),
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
  caseSpecId: z.string().regex(/^CSPEC-\d{3,}$/).optional(),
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
  priority: CASE_PRIORITY.optional(),
  preconditions: z.string().max(2000).optional(),
  testData: z.string().max(4000).optional(),
  tags: z.array(z.string().max(40)).max(20).optional(),
  steps: z.array(z.string().max(500)).max(100).optional(),
  sharedStepIds: z.array(z.string().regex(/^SSTEP-\d{3,}$/)).max(20).optional(),
  structuredSteps: z.array(z.object({ seq: z.number().int().min(1), action: z.string().max(500), expected: z.string().max(500) })).max(100).optional(),
  testPointId: z.string().nullable().optional(),
  moduleId: z.string().regex(/^MOD-\d{3,}$/).nullable().optional(),
  interfaceId: z.string().regex(/^API-\d{3,}$/).nullable().optional(),
  scenarioId: z.string().regex(/^SCN-\d{3,}$/).nullable().optional(),
  caseSpecId: z.string().regex(/^CSPEC-\d{3,}$/).nullable().optional(),
  caseSpecVersion: z.number().int().nonnegative().optional(),
  /** 团队规范覆盖字段（可选透传；不传按空数组落库，v1.19 #112）。 */
  caseSpecCoveredFields: z.array(z.enum(CASE_SPEC_FIELD_KEYS)).max(CASE_SPEC_FIELD_KEYS.length).optional(),
})

export const interfaceCreate = z.object({
  name: z.string().trim().min(1).max(200),
  method: HTTP_METHOD,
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
  method: HTTP_METHOD.optional(),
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
  authConfig: environmentSchema.shape.authConfig,
  defaultDbConnectionId: environmentSchema.shape.defaultDbConnectionId,
})

export const environmentPatch = z.object({
  scope: ENV_SCOPE.optional(),
  name: z.string().trim().min(1).max(80).optional(),
  baseUrl: z.string().trim().min(1, '请填写请求基础地址 base_url').max(500).optional(),
  variables: environmentSchema.shape.variables.removeDefault().optional(),
  authConfig: environmentSchema.shape.authConfig,
  defaultDbConnectionId: environmentSchema.shape.defaultDbConnectionId,
})

/** 调试执行请求（M2）：可直接给 url，也可由 interfaceId + environmentId 推导。 */
export const executeRequest = z.object({
  interfaceId: z.string().regex(/^API-\d{3,}$/).nullable().optional(),
  environmentId: z.string().regex(/^ENV-\d{3,}$/).nullable().optional(),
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


/** 数据库连接（数据库测试模块）：v1 仅本机 SQLite 文件，只读访问。 */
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
  connectionId: z.string().regex(/^DB-\d{3,}$/).nullable(),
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
  connectionId: z.string().regex(/^DB-\d{3,}$/).nullable().optional(),
  sql: z.string().trim().min(1).max(20_000),
})
export const sqlSnippetPatch = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  description: z.string().max(500).optional(),
  connectionId: z.string().regex(/^DB-\d{3,}$/).nullable().optional(),
  sql: z.string().trim().min(1).max(20_000).optional(),
})


/** Web 公共流程（v1.5）：可复用的步骤片段，v1 仅做资产登记与复制使用。 */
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
  interfaceId: z.string().regex(/^API-\d{3,}$/).nullable().optional(),
  waitMs: z.number().int().min(0).max(10_000).optional(),
  conditionExpr: z.string().max(500).optional(),
  loopCount: z.number().int().min(1).max(100).optional(),
  dbConnectionId: z.string().regex(/^DB-\d{3,}$/).nullable().optional(),
  sqlSnippetId: z.string().regex(/^SQL-\d{3,}$/).nullable().optional(),
  expectedRowCount: z.number().int().nonnegative().optional(),
  /** 步骤级请求头覆盖（与接口定义合并，步骤优先）。 */
  headers: z.record(z.string(), z.string()).optional(),
  /** 步骤级请求体覆盖；为空时沿用接口定义。 */
  body: z.string().max(200_000).nullable().optional(),
  /** 步骤失败后是否继续执行后续步骤。 */
  continueOnError: z.boolean().optional(),
  group: z.string().max(80).optional(),
  disabled: z.boolean().optional(),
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
  fixtureId: z.string().regex(/^FIX-\d{3,}$/).nullable().optional(),
  timeoutMs: z.number().int().min(1000).max(600_000).optional(),
  steps: z.array(scenarioStepInput).max(30).optional(),
})

export const scenarioPatch = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  description: z.string().max(2000).optional(),
  fixtureId: z.string().regex(/^FIX-\d{3,}$/).nullable().optional(),
  timeoutMs: z.number().int().min(1000).max(600_000).nullable().optional(),
  steps: z.array(scenarioStepInput).max(30).optional(),
  status: z.enum(['draft', 'confirmed']).optional(),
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
  meta: z.object({ createdAt: z.string(), updatedAt: z.string(), createdBy: z.enum(['human', 'ai']).default('human') }),
})
export const experienceCreate = z.object({
  title: z.string().trim().min(1).max(120),
  content: z.string().max(50_000).optional(),
  tags: z.array(z.string().max(24)).max(10).optional(),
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
  variables: z
    .array(
      z.object({
        key: z.string().trim().min(1).max(80),
        value: z.string().max(2000),
        secret: z.boolean().optional(),
      }),
    )
    .min(1)
    .max(100),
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
  runId: z.string().regex(/^RUN-\d{3,}$/).nullable().optional(),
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
})



export const testCasePatch = z.object({
  title: z.string().trim().min(1).max(200).optional(),
  /** 关联测试点（TP-###）；传 null 表示解除关联。 */
  testPointId: z.string().regex(/^TP-\d{3,}$/).nullable().optional(),
  kind: CASE_KIND.optional(),
  priority: CASE_PRIORITY.optional(),
  preconditions: z.string().max(2000).optional(),
  testData: z.string().max(4000).optional(),
  tags: z.array(z.string().max(40)).max(20).optional(),
  steps: z.array(z.string().max(500)).max(100).optional(),
  sharedStepIds: z.array(z.string().regex(/^SSTEP-\d{3,}$/)).max(20).optional(),
  structuredSteps: z.array(z.object({ seq: z.number().int().min(1), action: z.string().max(500), expected: z.string().max(500) })).max(100).optional(),
  status: CASE_STATUS.optional(),
  moduleId: z.string().regex(/^MOD-\d{3,}$/).nullable().optional(),
  interfaceId: z.string().regex(/^API-\d{3,}$/).nullable().optional(),
  scenarioId: z.string().regex(/^SCN-\d{3,}$/).nullable().optional(),
  review: CASE_REVIEW.optional(),
  reviewStage: z.enum(['draft', 'pending_review', 'approved', 'rejected', 'deprecated']).optional(),
  rejectReason: z.string().max(1000).optional(),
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
})

export const functionModulePatch = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  description: z.string().max(4000).optional(),
  status: FUNCTION_MODULE_STATUS.optional(),
})

export const businessRuleCreate = z.object({
  moduleId: z.string().regex(/^MOD-\d{3,}$/).nullable().optional(),
  title: z.string().trim().min(1).max(200),
  content: z.string().max(4000).optional(),
  status: z.enum(['draft', 'confirmed']).optional(),
})

export const businessRulePatch = z.object({
  moduleId: z.string().regex(/^MOD-\d{3,}$/).nullable().optional(),
  title: z.string().trim().min(1).max(200).optional(),
  content: z.string().max(4000).optional(),
  status: z.enum(['draft', 'confirmed', 'deprecated']).optional(),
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
  lineage: z.string().regex(/^CSPEC-\d{3,}$/).optional(),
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
  fromSpecId: z.string().regex(/^CSPEC-\d{3,}$/).nullable().default(null),
  fromVersion: z.number().int().nonnegative().default(0),
  status: CASE_SPEC_SUGGESTION_STATUS.default('pending'),
  changes: z.array(z.object({
    field: z.string().max(40),
    label: z.string().max(40),
    reason: z.string().max(2000),
  })).min(1).max(20),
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
  ids: z.array(z.string().regex(/^CSUG-\d{3,}$/)).min(1).max(100),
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
  ...meta,
})

export const fixtureCreate = z.object({
  name: z.string().min(1).max(120),
  description: z.string().max(2_000).optional(),
  before: z.string().max(20_000).optional(),
  after: z.string().max(20_000).optional(),
  steps: z.array(scenarioStepInput).max(15).optional(),
  afterSteps: z.array(scenarioStepInput).max(15).optional(),
})

export const fixturePatch = z.object({
  name: z.string().min(1).max(120).optional(),
  description: z.string().max(2_000).optional(),
  before: z.string().max(20_000).optional(),
  after: z.string().max(20_000).optional(),
  steps: z.array(scenarioStepInput).max(15).optional(),
  afterSteps: z.array(scenarioStepInput).max(15).optional(),
})

export const SUITE_KIND = z.enum(['scenario', 'web', 'app'])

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
  scenarioIds: z.array(z.string().regex(/^SCN-\d{3,}$/)).max(20).default([]),
  /** 组合的 Web 自动化用例（按顺序执行，kind=web 使用）。 */
  webScriptIds: z.array(z.string().regex(/^WEB-\d{3,}$/)).max(20).default([]),
  /** Web 套件 Trace 录制保留策略（#448，默认 always）。 */
  traceMode: WEB_TRACE_MODE.optional(),
  /** Web 套件多浏览器兼容性矩阵（#460，默认 ['chromium']）。 */
  browsers: z.array(WEB_BROWSER).min(1).max(3).optional(),
  /** 组合的 APP 自动化脚本（按顺序执行，kind=app 使用；执行链路属 v2）。 */
  appScriptIds: z.array(z.string().regex(/^APP-\d{3,}$/)).max(20).default([]),
  /** 套件单条失败自动重试次数（0–3 次，重试通过标注 flaky=true）。 */
  retryCount: z.number().int().min(0).max(3).default(0),
  ...meta,
})

export const suiteCreate = z.object({
  name: z.string().min(1).max(120),
  description: z.string().max(2_000).optional(),
  kind: SUITE_KIND.optional(),
  scenarioIds: z.array(z.string().regex(/^SCN-\d{3,}$/)).max(20).optional(),
  webScriptIds: z.array(z.string().regex(/^WEB-\d{3,}$/)).max(20).optional(),
  traceMode: WEB_TRACE_MODE.optional(),
  browsers: z.array(WEB_BROWSER).min(1).max(3).optional(),
  appScriptIds: z.array(z.string().regex(/^APP-\d{3,}$/)).max(20).optional(),
  retryCount: z.number().int().min(0).max(3).optional(),
})

export const suitePatch = z.object({
  name: z.string().min(1).max(120).optional(),
  description: z.string().max(2_000).optional(),
  kind: SUITE_KIND.optional(),
  scenarioIds: z.array(z.string().regex(/^SCN-\d{3,}$/)).max(20).optional(),
  webScriptIds: z.array(z.string().regex(/^WEB-\d{3,}$/)).max(20).optional(),
  traceMode: WEB_TRACE_MODE.optional(),
  browsers: z.array(WEB_BROWSER).min(1).max(3).optional(),
  appScriptIds: z.array(z.string().regex(/^APP-\d{3,}$/)).max(20).optional(),
  retryCount: z.number().int().min(0).max(3).optional(),
})

export const planSchema = z.object({
  id: z.string().regex(/^PLAN-\d{3,}$/),
  projectId: z.string(),
  name: z.string().min(1).max(120),
  suiteId: z.string().regex(/^SUITE-\d{3,}$/).nullable(),
  /** 定时执行时使用的测试环境（v1.2.1 起启用调度必须绑定）。 */
  environmentId: z.string().regex(/^ENV-\d{3,}$/).nullable().default(null),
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
  suiteId: z.string().regex(/^SUITE-\d{3,}$/).nullable().optional(),
  environmentId: z.string().regex(/^ENV-\d{3,}$/).nullable().optional(),
  cron: z.string().max(120).optional(),
  enabled: z.boolean().optional(),
  authCredentialId: z.string().nullable().optional(),
  appProfileId: z.string().nullable().optional(),
  deviceId: z.string().nullable().optional(),
  concurrency: z.number().int().min(1).max(500).optional(),
})

export const planPatch = z.object({
  name: z.string().min(1).max(120).optional(),
  suiteId: z.string().regex(/^SUITE-\d{3,}$/).nullable().optional(),
  environmentId: z.string().regex(/^ENV-\d{3,}$/).nullable().optional(),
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
  moduleId: z.string().regex(/^MOD-\d{3,}$/).nullable(),
  /** 引用的功能级共享步骤 ID 列表（SSTEP-###，#445）。 */
  sharedStepIds: z.array(z.string().regex(/^SSTEP-\d{3,}$/)).max(20).optional(),
  /** 关联的 Web 自动化脚本（WEB-###，#187）。 */
  webScriptId: z.string().regex(/^WEB-\d{3,}$/).nullable().optional(),
  /** 关联的 APP 自动化脚本（APP-###，#189）。 */
  appScriptId: z.string().regex(/^APP-\d{3,}$/).nullable().optional(),
  /** 一对多跨端自动化脚本关联（PRD 3.3）。 */
  linkedScenarios: z.array(z.string().regex(/^SCN-\d{3,}$/)).optional(),
  linkedWebScripts: z.array(z.string().regex(/^WEB-\d{3,}$/)).optional(),
  linkedAppScripts: z.array(z.string().regex(/^APP-\d{3,}$/)).optional(),
  pendingUpdate: z.boolean().optional(),
  aggregatedStatus: z.enum(['passed', 'failed', 'incomplete', 'unlinked']).optional(),
  title: z.string().min(1).max(200),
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
  moduleId: z.string().regex(/^MOD-\d{3,}$/).nullable().optional(),
  /** 引用的功能级共享步骤 ID 列表（SSTEP-###，#445）。 */
  sharedStepIds: z.array(z.string().regex(/^SSTEP-\d{3,}$/)).max(20).optional(),
  /** 关联的 Web 自动化脚本（WEB-###，#187）。 */
  webScriptId: z.string().regex(/^WEB-\d{3,}$/).nullable().optional(),
  /** 关联的 APP 自动化脚本（APP-###，#189）。 */
  appScriptId: z.string().regex(/^APP-\d{3,}$/).nullable().optional(),
  /** 一对多跨端自动化脚本关联（PRD 3.3）。 */
  linkedScenarios: z.array(z.string().regex(/^SCN-\d{3,}$/)).optional(),
  linkedWebScripts: z.array(z.string().regex(/^WEB-\d{3,}$/)).optional(),
  linkedAppScripts: z.array(z.string().regex(/^APP-\d{3,}$/)).optional(),
  pendingUpdate: z.boolean().optional(),
  aggregatedStatus: z.enum(['passed', 'failed', 'incomplete', 'unlinked']).optional(),
  title: z.string().min(1).max(200),
  detail: z.string().max(20_000).optional(),
  background: z.string().max(10_000).optional(),
  impact: z.string().max(5_000).optional(),
  options: z.array(clarificationOptionSchema).max(12).optional(),
})

export const clarificationPatch = z.object({
  moduleId: z.string().regex(/^MOD-\d{3,}$/).nullable().optional(),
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
  method: HTTP_METHOD,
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
  docId: z.string().regex(/^DOC-\d{3,}$/).nullable().default(null),
  caseIds: z.array(z.string().regex(/^CASE-\d{3,}$/)).min(1),
  status: z.enum(['active', 'finished']).default('active'),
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

export const AI_WRITE_BATCH_STATUS = z.enum(['in_progress', 'completed', 'partial_failed', 'reverted', 'partial_reverted'])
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
  counts: z.object({
    total: z.number().int().nonnegative().default(0),
    passed: z.number().int().nonnegative().default(0),
    failed: z.number().int().nonnegative().default(0),
    canceled: z.number().int().nonnegative().default(0),
    interrupted: z.number().int().nonnegative().default(0),
  }).default({ total: 0, passed: 0, failed: 0, canceled: 0, interrupted: 0 }),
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

export const ID_WIDTH = 3

export function formatId(
  prefix:
    | 'PROJ' | 'DOC' | 'TP' | 'CASE' | 'MOD' | 'BR' | 'API' | 'ENV' | 'SCN'
    | 'RUN' | 'BUG' | 'WEB' | 'FIX' | 'SUITE' | 'PLAN' | 'CLAR' | 'DB' | 'FLOW'
    | 'PERF' | 'DEV' | 'APP' | 'EXP' | 'SQL' | 'PDATA' | 'PPLAN' | 'PCOLL' | 'AFLOW' | 'CSPEC' | 'CSUG' | 'AIGEN' | 'AICALL' | 'VIEW' | 'ABATCH' | 'PBASE' | 'CSRC' | 'CIMP',
  n: number): string {
  return `${prefix}-${String(n).padStart(ID_WIDTH, '0')}`
}

/** 解析编号尾部数字；非法返回 null。 */
export function parseIdNumber(id: string): number | null {
  const m = /^[A-Z]+-(\d{3,})$/.exec(id)
  return m ? Number(m[1]) : null
}
