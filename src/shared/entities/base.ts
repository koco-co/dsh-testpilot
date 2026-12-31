/**
 * 实体基础枚举、工作区设置、功能测试核心实体与 ID 工具（由 entities.ts 拆分）。
 */
import { z } from 'zod'
import { CASE_SPEC_FIELD_KEYS } from '../case-spec-fields.js'
import { DOC_NORMALIZED_KEYS } from '../utils.js'
export { CASE_SPEC_FIELD_KEYS, CASE_SPEC_FIELD_LABELS } from '../case-spec-fields.js'
export { DOC_NORMALIZED_KEYS, DOC_NORMALIZED_LABELS } from '../utils.js'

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
/** 接口资产方法：HTTP 方法 + 多协议（A5：WebSocket 通道、MQTT 发布/订阅主题）。 */
export const INTERFACE_METHOD = z.enum([...HTTP_METHOD.options, 'WS', 'PUBLISH', 'SUBSCRIBE'])
/** 判断接口方法是否属于可走 HTTP 执行器的标准 HTTP 方法（WS/PUBLISH/SUBSCRIBE 不走 HTTP 执行）。 */
export function isHttpMethod(method: string): method is z.infer<typeof HTTP_METHOD> {
  return (HTTP_METHOD.options as readonly string[]).includes(method)
}
/** 接口协议类型：HTTP 为默认，协议文档导入后为 websocket / mqtt。 */
export const PROTOCOL_KIND = z.enum(['http', 'websocket', 'mqtt'])
/** 多协议调试动作：WebSocket 连接/发送/等待/接收，MQTT 发布/订阅/等待/接收。 */
export const PROTOCOL_ACTION = z.enum(['connect', 'send', 'receive', 'publish', 'subscribe'])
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
  'protocol_code',
  'close_code',
])
export const EXTRACT_FROM = z.enum(['jsonpath', 'regex', 'header'])
export const RUN_STEP_KIND = z.enum(['request', 'wait', 'web', 'app', 'condition', 'loop', 'db_assert'])

export const meta = {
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
    aspec: z.number().int().nonnegative().default(0),
  }),
  ...meta,
})

export const docSchema = z.object({
  id: z.string().regex(/^DOC-\d{3,}$/),
  projectId: z.string(),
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
  sourceDocId: z
    .string()
    .regex(/^DOC-\d{3,}$/)
    .nullable()
    .default(null),
  ...meta,
  /** 规范化版本：每次确认 +1。 */
  version: z.number().int().nonnegative().default(0),
})

export const testPointSchema = z.object({
  id: z.string().regex(/^TP-\d{3,}$/),
  projectId: z.string(),
  docId: z.string().nullable(),
  /** 关联功能模块（v1.8 覆盖率口径用）。 */
  moduleId: z
    .string()
    .regex(/^MOD-\d{3,}$/)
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
  category: TP_CATEGORY,
  priority: TP_PRIORITY,
  description: z.string().max(4000),
  status: TP_STATUS,
  ...meta,
})

export const CASE_REVIEW = z.enum(['pending', 'passed', 'rejected'])
/** 多协议用例类型（A10）：WebSocket / MQTT 用例复用接口用例的执行通道。 */
export const CASE_PROTOCOL = z.enum(['websocket', 'mqtt'])

export const testCaseSchema = z.object({
  id: z.string().regex(/^CASE-\d{3,}$/),
  projectId: z.string(),
  testPointId: z.string().nullable(),
  /** 功能测试模块（MOD-###）；接口/Web 用例为 null。 */
  moduleId: z
    .string()
    .regex(/^MOD-\d{3,}$/)
    .nullable()
    .default(null),
  /** 来源接口（API-###）：接口生成用例回链到接口详情；功能/Web 用例为 null。 */
  interfaceId: z
    .string()
    .regex(/^API-\d{3,}$/)
    .nullable()
    .default(null),
  /** 来源节点流（SCN-###）：按场景生成的用例回链；单接口/手工用例为 null。 */
  scenarioId: z
    .string()
    .regex(/^SCN-\d{3,}$/)
    .nullable()
    .default(null),
  /** 生成用例时应用的团队用例规范（CSPEC-###）；未绑定团队规范时为 null。 */
  caseSpecId: z
    .string()
    .regex(/^CSPEC-\d{3,}$/)
    .nullable()
    .default(null),
  /** 生成用例时应用的规范版本；0 表示使用内置规范。 */
  caseSpecVersion: z.number().int().nonnegative().default(0),
  /** 生成用例时团队规范实际覆盖的字段键（CASE_SPEC_FIELD_KEYS 子集）；空数组表示未应用团队规范或全部回退内置规范（v1.19 #112）。 */
  caseSpecCoveredFields: z.array(z.enum(CASE_SPEC_FIELD_KEYS)).max(CASE_SPEC_FIELD_KEYS.length).default([]),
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
  kind: CASE_KIND,
  protocol: CASE_PROTOCOL.nullable().optional(),
  priority: CASE_PRIORITY,
  preconditions: z.string().max(2000).optional(),
  testData: z.string().max(4000).optional(),
  tags: z.array(z.string().max(40)).max(20).optional(),
  steps: z.array(z.string().max(500)).max(100),
  structuredSteps: z
    .array(z.object({ seq: z.number().int().min(1), action: z.string().max(500), expected: z.string().max(500) }))
    .max(100)
    .optional(),
  status: CASE_STATUS,
  /** 评审结论：待评审 / 评审通过 / 评审不通过。 */
  review: CASE_REVIEW.default('pending'),
  reviewStage: z.enum(['draft', 'pending_review', 'approved', 'rejected', 'deprecated']).optional(),
  rejectReason: z.string().max(1000).optional(),
  aiPreReview: z
    .object({
      coverageOk: z.boolean(),
      noDuplicate: z.boolean(),
      specCompliant: z.boolean(),
      summary: z.string().max(1000),
      at: z.string(),
    })
    .optional(),
  lastApprovedSnapshot: z
    .object({
      title: z.string(),
      preconditions: z.string().optional(),
      testData: z.string().optional(),
      steps: z.array(z.string()),
      approvedAt: z.string(),
    })
    .optional(),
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
  moduleId: z
    .string()
    .regex(/^MOD-\d{3,}$/)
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
  content: z.string().max(4000).default(''),
  status: z.enum(['draft', 'confirmed', 'deprecated']).default('draft'),
  ...meta,
})

/** 平台设置：顶部模块与左侧子菜单显隐（仅功能测试锁定开启）。 */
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

export const ID_WIDTH = 3

export function formatId(
  prefix:
    | 'PROJ'
    | 'DOC'
    | 'TP'
    | 'CASE'
    | 'MOD'
    | 'BR'
    | 'API'
    | 'ENV'
    | 'SCN'
    | 'RUN'
    | 'BUG'
    | 'WEB'
    | 'FIX'
    | 'SUITE'
    | 'PLAN'
    | 'CLAR'
    | 'DB'
    | 'FLOW'
    | 'PERF'
    | 'DEV'
    | 'APP'
    | 'EXP'
    | 'SQL'
    | 'PDATA'
    | 'PPLAN'
    | 'PCOLL'
    | 'AFLOW'
    | 'CSPEC'
    | 'CSUG'
    | 'AIGEN'
    | 'AICALL'
    | 'VIEW'
    | 'ABATCH'
    | 'PBASE'
    | 'CSRC'
    | 'CIMP'
    | 'ASPEC',
  n: number,
): string {
  return `${prefix}-${String(n).padStart(ID_WIDTH, '0')}`
}

/** 解析编号尾部数字；非法返回 null。 */
export function parseIdNumber(id: string): number | null {
  const m = /^[A-Z]+-(\d{3,})$/.exec(id)
  return m ? Number(m[1]) : null
}
