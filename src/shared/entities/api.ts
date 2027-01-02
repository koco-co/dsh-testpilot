/**
 * 接口、环境、节点流、运行步骤与 Web 脚本实体 Schema（由 entities.ts 拆分）。
 */
import { z } from 'zod'
import {
  ASSERTION_TYPE,
  EXTRACT_FROM,
  INTERFACE_METHOD,
  PROTOCOL_ACTION,
  INTERFACE_SOURCE,
  PROTOCOL_KIND,
  meta,
  RUN_STATUS,
  RUN_STEP_KIND,
} from './base.js'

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
  sourceId: z
    .string()
    .regex(/^CSRC-\d{3,}$/)
    .optional(),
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

/** 协议文档键值条目（连接与鉴权、主题属性等）。 */
export const protocolValueSchema = z.object({
  label: z.string().trim().max(80),
  value: z.string().max(2000).default(''),
})

/** 消息/主题条目（WebSocket 客户端/服务端消息、订阅主题等）。 */
export const protocolMessageSchema = z.object({
  name: z.string().trim().max(200),
  description: z.string().max(1000).default(''),
  fields: z.array(z.string().max(300)).max(100).default([]),
})

/** WebSocket 关闭码条目。 */
export const protocolCloseCodeSchema = z.object({
  code: z.string().max(40),
  meaning: z.string().max(500).default(''),
  action: z.string().max(500).default(''),
})

/** 协议文档结构（A5：由 MQTT/WebSocket 文档解析写入接口资产，供详情页文档子页签展示）。 */
export const protocolDocSchema = z.object({
  protocol: z.enum(['websocket', 'mqtt']),
  title: z.string().max(200).default(''),
  version: z.string().max(80).default(''),
  connection: z.array(protocolValueSchema).max(50).default([]),
  clientMessages: z.array(protocolMessageSchema).max(100).default([]),
  serverMessages: z.array(protocolMessageSchema).max(100).default([]),
  subscribeTopics: z.array(protocolMessageSchema).max(100).default([]),
  closeCodes: z.array(protocolCloseCodeSchema).max(100).default([]),
  /** MQTT 主题属性（主题/QoS/Retain/模块/说明/参数/响应字段等原始条目）。 */
  attributes: z.array(protocolValueSchema).max(50).default([]),
  /** 来源章节名（如「通道：统一消息通道」「发布主题 / 发货通知」）。 */
  sourceSection: z.string().max(300).default(''),
  sourceFile: z.string().max(200).default(''),
})
export type ProtocolDoc = z.infer<typeof protocolDocSchema>

export const interfaceSchema = z.object({
  id: z.string().regex(/^API-\d{3,}$/),
  projectId: z.string(),
  name: z.string().min(1).max(200),
  method: INTERFACE_METHOD,
  /** 协议类型：默认 HTTP；MQTT / WebSocket 文档导入时写入。 */
  protocol: PROTOCOL_KIND.optional(),
  /** 协议文档内容（A5）：仅 WebSocket / MQTT 资产存在。 */
  protocolDoc: protocolDocSchema.nullable().optional(),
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

export const ENV_VARIABLE_TYPE = z.enum(['text', 'number', 'boolean', 'secret'])

const envVariableKeySchema = z.string().regex(/^[A-Za-z_][A-Za-z0-9_]{0,40}$/)

export const envAccountSchema = z.object({
  id: z
    .string()
    .regex(/^EA-\d{1,4}$/)
    .optional(),
  role: z.string().trim().min(1).max(80),
  username: z.string().trim().min(1).max(120),
  passwordVariable: envVariableKeySchema.optional(),
  tokenVariable: envVariableKeySchema.optional(),
  note: z.string().trim().max(200).optional(),
})

export const environmentWebsocketSchema = z.object({
  url: z.string().trim().max(500).default(''),
  subprotocol: z.string().trim().max(120).default(''),
  connectTimeoutMs: z.number().int().min(100).max(120_000).default(10_000),
  reconnect: z.number().int().min(0).max(10).default(3),
})

export const environmentMqttSchema = z.object({
  brokerUrl: z.string().trim().max(500).default(''),
  clientIdPrefix: z.string().trim().max(120).default(''),
  keepaliveSec: z.number().int().min(0).max(3600).default(60),
  qos: z.union([z.literal(0), z.literal(1), z.literal(2)]).default(1),
  cleanSession: z.boolean().default(true),
})

/** 环境导入接口的变量条目：type 为 secret 时与 secret=true 等价。 */
export const environmentImportVariableSchema = z.object({
  key: z.string().trim().min(1).max(80),
  value: z.string().max(2000),
  secret: z.boolean().optional(),
  type: ENV_VARIABLE_TYPE.optional(),
})

export const environmentSchema = z.object({
  id: z.string().regex(/^ENV-\d{3,}$/),
  projectId: z.string(),
  scope: ENV_SCOPE.default('api'),
  name: z.string().min(1).max(80),
  baseUrl: z.string().url().max(500),
  /** 默认环境：列表单独标记；默认环境不可直接删除。 */
  isDefault: z.boolean().optional(),
  variables: z
    .array(
      z.object({
        key: envVariableKeySchema,
        value: z.string().max(2000),
        secret: z.boolean().default(false),
        type: ENV_VARIABLE_TYPE.optional(),
      }),
    )
    .max(50)
    .default([]),
  accounts: z.array(envAccountSchema).max(20).optional(),
  websocket: environmentWebsocketSchema.optional(),
  mqtt: environmentMqttSchema.optional(),
  authConfig: z
    .object({
      type: z.enum(['none', 'api_key', 'bearer', 'login_fixture']).default('none'),
      headerName: z.string().max(80).optional(),
      tokenRef: z.string().max(120).optional(),
      fixtureId: z
        .string()
        .regex(/^FIX-\d{3,}$/)
        .nullable()
        .optional(),
    })
    .optional(),
  defaultDbConnectionId: z
    .string()
    .regex(/^DB-\d{3,}$/)
    .nullable()
    .optional(),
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
export const SCENARIO_STEP_KIND = z.enum(['request', 'wait', 'condition', 'loop', 'db_assert', 'fixture_ref'])

export const scenarioStepSchema = z.object({
  nodeId: z.string().regex(/^[NPT]\d{1,3}$/),
  name: z.string().min(1).max(120),
  kind: SCENARIO_STEP_KIND,
  interfaceId: z
    .string()
    .regex(/^API-\d{3,}$/)
    .nullable()
    .default(null),
  /** 夹具引用步骤：执行时递归展开目标夹具的前置与清理步骤（仅夹具允许）。 */
  fixtureId: z
    .string()
    .regex(/^FIX-\d{3,}$/)
    .nullable()
    .optional(),
  waitMs: z.number().int().min(0).max(10_000).default(0),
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
  /** 步骤级请求头覆盖（与接口定义合并，步骤优先，支持 {{变量}} 替换）。 */
  headers: z.record(z.string(), z.string()).optional(),
  /** 步骤级请求体覆盖；为空时沿用接口定义，支持 {{变量}} 替换。 */
  body: z.string().max(200_000).nullable().default(null),
  /** 步骤失败后是否继续执行后续步骤（默认 false，失败即停）。 */
  continueOnError: z.boolean().optional(),
  /** 与相邻下一步并行发送（A11，仅普通可执行步骤；控制流步骤不支持）。 */
  parallel_with_next: z.boolean().optional(),
  /** 步骤所属分组名称（用于长链路折叠展示）。 */
  group: z.string().max(80).optional(),
  /** 是否禁用该步骤（执行时跳过不中断流程）。 */
  disabled: z.boolean().optional(),
  /** 业务流程编排锁定（A14）：锁定后编辑界面只读，解锁前不可修改步骤。 */
  locked: z.boolean().optional(),
  assertions: z.array(assertionSchema).max(20).default([]),
  extracts: z.array(extractRuleSchema).max(20).default([]),
  retry: retryPolicySchema.optional(),
  /** 多协议（WebSocket/MQTT）请求步骤的执行动作与参数（A6）。 */
  protocolAction: PROTOCOL_ACTION.optional(),
  protocolWaitMessage: z.boolean().optional(),
  protocolQos: z.union([z.literal(0), z.literal(1)]).optional(),
  protocolRetain: z.boolean().optional(),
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
  fixtureId: z
    .string()
    .regex(/^FIX-\d{3,}$/)
    .nullable()
    .default(null),
  /** 场景级整体超时（ms，#156）。 */
  timeoutMs: z.number().int().min(1000).max(600_000).nullable().optional(),
  /** 所属业务模块（A14）：用于业务流程列表的模块筛选。 */
  module: z.string().max(80).optional(),
  steps: z.array(scenarioStepSchema).max(30).default([]),
  status: z.enum(['draft', 'confirmed', 'deprecated']).default('draft'),
  syncStatus: SCRIPT_SYNC_STATUS.optional(),
  /** 预执行/高风险处置标记（ADR-0080）：not_sent 时执行器绝不发网络请求。 */
  executionDisposition: z.enum(['normal', 'not_sent', 'blocked_missing_basis']).optional(),
  dispositionReason: z.string().max(500).optional(),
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
  /** 多协议步骤的事件日志（连接、收发消息、断开等，A6）。 */
  protocolLogs: z.array(z.string().max(1000)).max(200).optional(),
  /** W7：Web 步骤动作、目标元素、操作前后 URL、双截图、耗时拆分与本步日志。 */
  actionKind: z.string().max(60).optional(),
  targetElement: z.string().max(500).optional(),
  beforeUrl: z.string().max(2000).optional(),
  afterUrl: z.string().max(2000).optional(),
  beforeScreenshot: z.string().max(500).nullable().optional(),
  afterScreenshot: z.string().max(500).nullable().optional(),
  timing: z.object({ waitMs: z.number(), actionMs: z.number(), screenshotMs: z.number() }).optional(),
  stepLogs: z.array(z.string().max(1000)).max(100).optional(),
  error: z.string().nullable().default(null),
  /** 中文主文案对应的原始底层错误，供运行详情折叠查看（#133；旧记录可缺省）。 */
  errorDetail: z.string().max(4000).nullable().optional(),
})

export const WEB_BROWSER = z.enum(['chromium', 'firefox', 'webkit'])
export type WebBrowser = z.infer<typeof WEB_BROWSER>

export const WEB_ORIGIN_KIND = z.enum(['manual', 'manual_record', 'ai_record', 'autonomous', 'case_sync'])
export type WebOriginKind = z.infer<typeof WEB_ORIGIN_KIND>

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
  sourceCaseId: z
    .string()
    .regex(/^CASE-\d{3,}$/)
    .nullable()
    .optional(),
  /** 来源批量生成批次（ABATCH-###，#188）。 */
  batchId: z
    .string()
    .regex(/^ABATCH-\d{3,}$/)
    .nullable()
    .optional(),
  /** W2：所属功能模块、来源类型、默认环境、默认登录态与回收站软删时间戳。 */
  moduleId: z.string().nullable().optional(),
  originKind: WEB_ORIGIN_KIND.optional(),
  environmentId: z.string().nullable().optional(),
  loginStateId: z.string().nullable().optional(),
  deletedAt: z.string().nullable().optional(),
  ...meta,
})

export const webScriptCreate = z.object({
  name: z.string().trim().min(1).max(120),
  description: z.string().max(2000).optional(),
  source: z.string().min(1).max(200_000),
  status: z.enum(['draft', 'confirmed', 'deprecated']).optional(),
  headless: z.boolean().optional(),
  browser: WEB_BROWSER.optional(),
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
  moduleId: z.string().nullable().optional(),
  originKind: WEB_ORIGIN_KIND.optional(),
  environmentId: z.string().nullable().optional(),
  loginStateId: z.string().nullable().optional(),
  rebind: z.boolean().optional(),
})

export const webScriptPatch = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  description: z.string().max(2000).optional(),
  source: z.string().min(1).max(200_000).optional(),
  status: z.enum(['draft', 'confirmed', 'deprecated']).optional(),
  headless: z.boolean().optional(),
  browser: WEB_BROWSER.optional(),
  moduleId: z.string().nullable().optional(),
  originKind: WEB_ORIGIN_KIND.optional(),
  environmentId: z.string().nullable().optional(),
  loginStateId: z.string().nullable().optional(),
  deletedAt: z.string().nullable().optional(),
  expectedVersion: z.number().int().min(1).optional(),
})

/* ---------- W2/W3/W4/W5：Web 可复用登录态与自主测试任务/运行（v30） ---------- */
export const WEB_LOGIN_STATE_STATUS = z.enum(['unverified', 'valid', 'expired'])
export const webLoginStateSchema = z.object({
  id: z.string().regex(/^WSTATE-\d{3,}$/),
  projectId: z.string(),
  name: z.string().trim().min(1).max(120),
  roleLabel: z.string().max(80).default(''),
  environmentId: z.string().nullable().default(null),
  loginUrl: z.string().max(2000).default(''),
  /** 仅存展示用账号提示（如 user01），严禁落明文密码/Cookie/Token。 */
  accountHint: z.string().max(120).default(''),
  secretCredentialRef: z.string().max(200).nullable().default(null),
  /** 落在 <artifactsRoot>/web-states/<id>.json 的相对文件名（0o600）。 */
  storageStateFile: z.string().max(200).nullable().default(null),
  verifiedStatus: WEB_LOGIN_STATE_STATUS.default('unverified'),
  verifiedAt: z.string().nullable().default(null),
  ...meta,
})
export type WebLoginState = z.infer<typeof webLoginStateSchema>

export const webLoginStateCreate = z.object({
  name: z.string().trim().min(1).max(120),
  roleLabel: z.string().max(80).optional(),
  environmentId: z.string().nullable().optional(),
  loginUrl: z.string().max(2000).optional(),
  accountHint: z.string().max(120).optional(),
  /** 仅用于写入 DSH credentials 引用，不落数据库明文。 */
  password: z.string().max(500).optional(),
})

export const webLoginStatePatch = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  roleLabel: z.string().max(80).optional(),
  environmentId: z.string().nullable().optional(),
  loginUrl: z.string().max(2000).optional(),
  accountHint: z.string().max(120).optional(),
  password: z.string().max(500).optional(),
  verifiedStatus: WEB_LOGIN_STATE_STATUS.optional(),
})

export const WEB_DEVICE_MODE = z.enum(['pc', 'h5-webkit'])
export type WebDeviceMode = z.infer<typeof WEB_DEVICE_MODE>

export const webAutoTaskSettingsSchema = z.object({
  entryPath: z.string().max(500).default('/'),
  maxDurationSec: z.number().int().min(15).max(1800).default(180),
  maxSteps: z.number().int().min(3).max(100).default(20),
  headless: z.boolean().default(true),
  deviceMode: WEB_DEVICE_MODE.default('pc'),
  viewportWidth: z.number().int().min(320).max(2560).default(1440),
  viewportHeight: z.number().int().min(480).max(1600).default(900),
  preFlowId: z.string().nullable().default(null),
  variables: z.record(z.string(), z.string()).default({}),
  recordVideo: z.boolean().default(true),
})

export const webAutoTaskSchema = z.object({
  id: z.string().regex(/^WTASK-\d{3,}$/),
  projectId: z.string(),
  name: z.string().trim().min(1).max(160),
  goal: z.string().trim().min(1).max(4000),
  moduleIds: z.array(z.string()).default([]),
  testPointIds: z.array(z.string()).default([]),
  environmentId: z.string().nullable().default(null),
  loginStateId: z.string().nullable().default(null),
  settings: webAutoTaskSettingsSchema.default({
    entryPath: '/',
    maxDurationSec: 180,
    maxSteps: 20,
    headless: true,
    deviceMode: 'pc',
    viewportWidth: 1440,
    viewportHeight: 900,
    preFlowId: null,
    variables: {},
    recordVideo: true,
  }),
  schedule: z
    .object({
      enabled: z.boolean().default(false),
      cron: z.string().max(120).default(''),
    })
    .default({ enabled: false, cron: '' }),
  runCount: z.number().int().nonnegative().default(0),
  lastAutoRunId: z.string().nullable().default(null),
  lastStatus: z.string().nullable().default(null),
  ...meta,
})
export type WebAutoTask = z.infer<typeof webAutoTaskSchema>

export const webAutoTaskSettingsInputSchema = z.object({
  entryPath: z.string().max(500).optional(),
  maxDurationSec: z.number().int().min(15).max(1800).optional(),
  maxSteps: z.number().int().min(3).max(100).optional(),
  headless: z.boolean().optional(),
  deviceMode: WEB_DEVICE_MODE.optional(),
  viewportWidth: z.number().int().min(320).max(2560).optional(),
  viewportHeight: z.number().int().min(480).max(1600).optional(),
  preFlowId: z.string().nullable().optional(),
  variables: z.record(z.string(), z.string()).optional(),
  recordVideo: z.boolean().optional(),
})

export const webAutoTaskCreate = z.object({
  name: z.string().trim().min(1).max(160),
  goal: z.string().trim().min(1).max(4000),
  moduleIds: z.array(z.string()).optional(),
  testPointIds: z.array(z.string()).optional(),
  environmentId: z.string().nullable().optional(),
  loginStateId: z.string().nullable().optional(),
  settings: webAutoTaskSettingsInputSchema.optional(),
  schedule: z.object({ enabled: z.boolean().optional(), cron: z.string().max(120).optional() }).optional(),
})

export const webAutoTaskPatch = webAutoTaskCreate.partial()

export const webAutoRunSchema = z.object({
  id: z.string().regex(/^WRUN-\d{3,}$/),
  projectId: z.string(),
  taskId: z.string(),
  artifactRunId: z.string().nullable().default(null),
  goal: z.string().max(4000).default(''),
  environmentId: z.string().nullable().default(null),
  loginStateId: z.string().nullable().default(null),
  deviceMode: WEB_DEVICE_MODE.default('pc'),
  phase: z.enum(['planning', 'executing', 'verifying', 'done', 'failed', 'paused', 'stopped']).default('planning'),
  status: z.enum(['queued', 'running', 'paused', 'passed', 'failed', 'error', 'stopped']).default('queued'),
  stepBudget: z.object({ used: z.number().int().nonnegative(), max: z.number().int().positive() }).default({
    used: 0,
    max: 20,
  }),
  liveUrl: z.string().max(2000).default(''),
  lastEvidenceAt: z.string().nullable().default(null),
  liveScreenshot: z.string().max(500).nullable().default(null),
  plannedScenarios: z.array(z.record(z.string(), z.unknown())).default([]),
  testPointResults: z.array(z.record(z.string(), z.unknown())).default([]),
  findings: z.array(z.record(z.string(), z.unknown())).default([]),
  screenshots: z.array(z.record(z.string(), z.unknown())).default([]),
  dataSummary: z.record(z.string(), z.number()).default({}),
  logs: z.array(z.record(z.string(), z.unknown())).default([]),
  summary: z.string().max(10_000).default(''),
  model: z.string().max(200).default(''),
  startedAt: z.string(),
  finishedAt: z.string().nullable().default(null),
  error: z.string().max(4000).nullable().default(null),
  ...meta,
})
export type WebAutoRun = z.infer<typeof webAutoRunSchema>
