/**
 * qa.* 工具（M1 生成能力）。
 *
 * AI 会话通过本机 API（/qa/api/*，loopback + 令牌）读写测试资产：工具本身只做
 * 参数整形与调用，编号、草稿态、校验都由宿主路由统一负责，避免两套逻辑漂移。
 * 工具注册在宿主全局作用域（v1 所有会话可见；scope 化留待 preset 隔离修订）。
 */

import { AsyncLocalStorage } from 'node:async_hooks'
import { coveredCaseSpecFields } from './core/storage.js'
import { redactText } from '../shared/redact.js'

export interface QaToolWorkspace {
  id: string
  title?: string
}

export interface QaToolDeps {
  token: string
  getOrigin: () => string | null
  /**
   * 解析本次工具调用所属的测试工作区：由宿主根据会话 cwd 反查 DSH 工作区登记。
   * 返回 null 表示无法判定（回退到默认工作区，与历史行为一致）。
   */
  resolveWorkspace?: (exec: unknown) => Promise<QaToolWorkspace | null>
}

export interface QaToolDefinition {
  name: string
  description: string
  parameters: Record<string, unknown>
  output: {
    schema: Record<string, unknown>
    render: (args: unknown, value: unknown) => { type: 'text'; text: string }[]
  }
  execute: (args: unknown, exec: unknown) => Promise<unknown>
}

export interface QaToolHost {
  register(definition: QaToolDefinition, options?: { when?: (context: unknown) => boolean | Promise<boolean> }): () => void
}

const asRecord = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {}

const readString = (value: unknown, field: string): string => {
  if (typeof value === 'string' && value.trim().length > 0) return value.trim()
  throw new Error(`参数 ${field} 必须是非空字符串`)
}

const readOptionalString = (value: unknown): string | undefined =>
  typeof value === 'string' && value.trim().length > 0 ? value.trim() : undefined

const readArray = (value: unknown, field: string): unknown[] => {
  if (Array.isArray(value) && value.length > 0) return value
  throw new Error(`参数 ${field} 必须是非空数组`)
}

const readLimit = (value: unknown, fallback = 20): number => {
  const n = typeof value === 'number' ? value : Number(value)
  if (!Number.isFinite(n)) return fallback
  return Math.min(Math.max(Math.trunc(n), 1), 100)
}

export class ToolError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly recoverable = true,
    readonly hint?: string,
  ) {
    super(message)
  }
  toJSON() {
    return {
      ok: false,
      code: this.code,
      message: this.message,
      recoverable: this.recoverable,
      ...(this.hint ? { hint: this.hint } : {}),
    }
  }
}

const textView = (value: unknown): { type: 'text'; text: string }[] => [
  { type: 'text', text: JSON.stringify(value, null, 2) },
]

/** 超过 10 条的批量返回只输出摘要与前 3 条示例，避免撑爆模型上下文（#172）。 */
const summaryView = (value: unknown): { type: 'text'; text: string }[] => {
  const rec = asRecord(value)
  const items = Array.isArray(rec.items) ? rec.items : null
  if (!items || items.length <= 10) return textView(value)
  const ids = items.map((item) => (asRecord(item).id ? String(asRecord(item).id) : '')).filter(Boolean)
  return textView({
    ok: rec.ok ?? true,
    count: items.length,
    ...(rec.idempotentReplay !== undefined ? { idempotentReplay: rec.idempotentReplay } : {}),
    ...(rec.dryRun !== undefined ? { dryRun: rec.dryRun } : {}),
    ids,
    sample: items.slice(0, 3),
    note: `共 ${items.length} 条记录，已省略其余 ${items.length - 3} 条完整正文；可通过对应 qa_list_* 按需读取。`,
  })
}

const okSchema = {
  type: 'object',
  properties: { ok: { type: 'boolean' } },
  required: ['ok'],
  additionalProperties: true,
} as const

const listSchema = (itemName: string) =>
  ({
    type: 'object',
    properties: {
      ok: { type: 'boolean' },
      [itemName]: { type: 'array', items: { type: 'object', additionalProperties: true } },
    },
    required: ['ok', itemName],
    additionalProperties: true,
  }) as Record<string, unknown>

/** 生成一组 qa.* 工具定义；纯函数，便于冒烟直接断言。 */
export function buildQaTools(deps: Omit<QaToolDeps, 'getOrigin'> & { getOrigin: () => string | null }): QaToolDefinition[] {
  /** 单次工具调用所属工作区（并发安全：不同工具调用互不串扰）。 */
  const workspaceScope = new AsyncLocalStorage<QaToolWorkspace | null>()
  /** #121：单次工具调用所属 AI 会话，用于把生成结果按会话汇总后回流页面。 */
  const sessionScope = new AsyncLocalStorage<string>()

  /** 尽力读取会话标识：优先 session.id，其次 header.id，最后用会话目录兜底。 */
  const readSessionId = (exec: unknown): string => {
    const session = (
      exec as
        | { agent?: { session?: { id?: unknown; sessionId?: unknown; header?: { id?: unknown; cwd?: unknown } } } }
        | undefined
    )?.agent?.session
    if (typeof session?.id === 'string' && session.id.trim()) return session.id.trim()
    if (typeof session?.sessionId === 'string' && session.sessionId.trim()) return session.sessionId.trim()
    if (typeof session?.header?.id === 'string' && session.header.id.trim()) return session.header.id.trim()
    const cwd = typeof session?.header?.cwd === 'string' ? session.header.cwd.trim() : ''
    return cwd ? `cwd:${cwd}` : ''
  }

  const request = async (path: string, init: RequestInit = {}): Promise<Record<string, unknown>> => {
    const origin = deps.getOrigin()
    if (!origin) throw new Error('QA API 尚未就绪（无法解析宿主 address）')
    const workspace = workspaceScope.getStore() ?? null
    const sessionId = sessionScope.getStore() ?? ''
    const res = await fetch(`${origin}${path}`, {
      ...init,
      headers: {
        'content-type': 'application/json',
        'x-qa-token': deps.token,
        ...(sessionId ? { 'x-qa-session': sessionId } : {}),
        ...(workspace?.id
          ? {
              'x-qa-workspace': workspace.id,
              ...(workspace.title ? { 'x-qa-workspace-name': encodeURIComponent(workspace.title) } : {}),
            }
          : {}),
        ...((init.headers as Record<string, string> | undefined) ?? {}),
      },
    })
    const body = (await res.json().catch(() => ({}))) as Record<string, unknown>
    if (!res.ok) {
      const code = typeof body.code === 'string' ? body.code : `HTTP_${res.status}`
      const msg = String(body.error ?? body.message ?? res.statusText)
      const recoverable = typeof body.recoverable === 'boolean' ? body.recoverable : res.status >= 400 && res.status < 500
      const hint = typeof body.hint === 'string' ? body.hint : undefined
      throw new ToolError(code, `QA API ${res.status} [${code}]：${msg}${hint ? `（提示：${hint}）` : ''}`, recoverable, hint)
    }
    return body
  }

  const listQuery = (filters: Record<string, string | undefined>): string => {
    const query = Object.entries(filters)
      .filter(([, value]) => value !== undefined)
      .map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(value as string)}`)
      .join('&')
    return query ? `?${query}` : ''
  }

  const definitions: QaToolDefinition[] = [
    {
      name: 'qa_list_documents',
      description: '列出知识库需求文档（id/标题/状态/更新时间），生成测试点前先调用它确认文档。',
      parameters: {
        type: 'object',
        properties: { limit: { type: 'number', description: '返回条数，1–100，默认 20' } },
        additionalProperties: false,
      },
      output: {
        schema: listSchema('items'),
        render: (_args, value) => textView(value),
      },
      execute: async (rawArgs) => {
        const args = asRecord(rawArgs)
        const body = (await request('/qa/api/docs')) as { items?: unknown[] }
        const items = Array.isArray(body.items) ? body.items.slice(0, readLimit(args.limit)) : []
        return { ok: true, items }
      },
    },
    {
      name: 'qa_read_document',
      description: '读取一篇需求文档的正文与元数据，用于归纳业务规则与测试点。',
      parameters: {
        type: 'object',
        properties: { docId: { type: 'string', description: '文档编号，例如 DOC-001' } },
        required: ['docId'],
        additionalProperties: false,
      },
      output: {
        schema: {
          type: 'object',
          properties: { ok: { type: 'boolean' }, item: { type: 'object', additionalProperties: true } },
          required: ['ok', 'item'],
          additionalProperties: true,
        },
        render: (_args, value) => textView(value),
      },
      execute: async (rawArgs) => {
        const args = asRecord(rawArgs)
        const docId = readString(args.docId, 'docId')
        const body = await request(`/qa/api/docs/${encodeURIComponent(docId)}`)
        return { ok: true, item: body.item }
      },
    },
    {
      name: 'qa_list_test_points',
      description: '列出测试点，可按文档过滤；用于去重和查看已有覆盖。',
      parameters: {
        type: 'object',
        properties: {
          docId: { type: 'string', description: '只返回某文档关联的测试点' },
          limit: { type: 'number', description: '返回条数，1–100，默认 50' },
        },
        additionalProperties: false,
      },
      output: {
        schema: listSchema('items'),
        render: (_args, value) => textView(value),
      },
      execute: async (rawArgs) => {
        const args = asRecord(rawArgs)
        const docId = readOptionalString(args.docId)
        const body = (await request('/qa/api/testpoints')) as { items?: Array<Record<string, unknown>> }
        const items = (body.items ?? [])
          .filter((item) => !docId || item.docId === docId)
          .slice(0, readLimit(args.limit, 50))
        return { ok: true, items }
      },
    },
    {
      name: 'qa_create_test_points',
      description:
        '批量创建测试点（草稿态，等待人工确认）。每个测试点包含标题与可选分类/优先级/说明；编号由系统分配。',
      parameters: {
        type: 'object',
        properties: {
          docId: { type: 'string', description: '关联的需求文档编号' },
          moduleId: { type: 'string', description: '所属功能模块编号（MOD-001），用于业务分析与覆盖审计' },
          clientRequestId: { type: 'string', description: '可选幂等请求标识（15 分钟内重复调用不重复写入）' },
          dryRun: { type: 'boolean', description: '设为 true 时仅执行全量校验，不写入存储' },
          points: {
            type: 'array',
            description: '1–20 个测试点',
            items: {
              type: 'object',
              properties: {
                title: { type: 'string', description: '一句话测试点' },
                category: { type: 'string', enum: ['functional', 'api', 'web', 'perf', 'security', 'compat'] },
                priority: { type: 'string', enum: ['P0', 'P1', 'P2', 'P3'] },
                moduleId: { type: 'string', description: '该测试点所属功能模块编号（覆盖顶层 moduleId）' },
                description: { type: 'string', description: '补充说明/前置条件' },
              },
              required: ['title'],
              additionalProperties: false,
            },
          },
        },
        required: ['points'],
        additionalProperties: false,
      },
      output: {
        schema: listSchema('items'),
        render: (_args, value) => summaryView(value),
      },
      execute: async (rawArgs) => {
        const args = asRecord(rawArgs)
        const points = readArray(args.points, 'points').slice(0, 20)
        const docId = readOptionalString(args.docId)
        const moduleId = readOptionalString(args.moduleId)
        const clientRequestId = readOptionalString(args.clientRequestId)
        const dryRun = args.dryRun === true
        const items = points.map((raw) => {
          const point = asRecord(raw)
          return {
            docId: docId ?? null,
            moduleId: readOptionalString(point.moduleId) ?? moduleId ?? null,
            title: readString(point.title, 'title'),
            category: readOptionalString(point.category),
            priority: readOptionalString(point.priority),
            description: readOptionalString(point.description) ?? '',
          }
        })
        const body = await request('/qa/api/testpoints/batch', {
          method: 'POST',
          body: JSON.stringify({ items, ...(clientRequestId ? { clientRequestId } : {}), ...(dryRun ? { dryRun } : {}) }),
        })
        return {
          ok: body.ok !== false,
          count: Number(body.count ?? 0),
          items: Array.isArray(body.items) ? body.items : [],
          ...(body.idempotentReplay ? { idempotentReplay: true } : {}),
          ...(body.dryRun ? { dryRun: true, results: body.results } : {}),
        }
      },
    },
    {
      name: 'qa_list_test_cases',
      description: '列出测试用例，可按测试点过滤；用于查看已有用例与步骤。',
      parameters: {
        type: 'object',
        properties: {
          testPointId: { type: 'string', description: '只返回某测试点下的用例' },
          limit: { type: 'number', description: '返回条数，1–100，默认 50' },
        },
        additionalProperties: false,
      },
      output: {
        schema: listSchema('items'),
        render: (_args, value) => textView(value),
      },
      execute: async (rawArgs) => {
        const args = asRecord(rawArgs)
        const testPointId = readOptionalString(args.testPointId)
        const body = (await request('/qa/api/cases')) as { items?: Array<Record<string, unknown>> }
        const items = (body.items ?? [])
          .filter((item) => !testPointId || item.testPointId === testPointId)
          .slice(0, readLimit(args.limit, 50))
        return { ok: true, items }
      },
    },
    {
      name: 'qa_create_test_cases',
      description:
        '批量创建测试用例（草稿态，等待人工确认）。用例含标题、手工/接口/Web 类型、优先级与步骤列表；编号由系统分配。',
      parameters: {
        type: 'object',
        properties: {
          testPointId: { type: 'string', description: '关联测试点编号，例如 TP-001' },
          interfaceId: { type: 'string', description: '关联接口编号（API-001），接口用例填写；不填则用例不归属任何接口' },
          scenarioId: { type: 'string', description: '关联节点流编号（SCN-001），编排用例填写' },
          caseSpecId: { type: 'string', description: '应用的团队用例规范编号（CSPEC-001）；不传时使用当前工作区已确认的最新版本' },
          clientRequestId: { type: 'string', description: '可选幂等请求标识（15 分钟内重复调用不重复写入）' },
          dryRun: { type: 'boolean', description: '设为 true 时仅执行全量校验，不写入存储' },
          cases: {
            type: 'array',
            description: '1–20 个用例',
            items: {
              type: 'object',
              properties: {
                title: { type: 'string', description: '用例标题' },
                moduleId: { type: 'string', description: '功能模块编号（MOD-001），功能测试用例填写' },
                interfaceId: { type: 'string', description: '该用例关联的接口编号（覆盖顶层 interfaceId）' },
                scenarioId: { type: 'string', description: '该用例关联的节点流编号（覆盖顶层 scenarioId）' },
                kind: { type: 'string', enum: ['manual', 'api', 'web', 'app'] },
                priority: { type: 'string', enum: ['P0', 'P1', 'P2', 'P3'] },
                steps: { type: 'array', items: { type: 'string' }, description: '操作与断言步骤' },
              },
              required: ['title'],
              additionalProperties: false,
            },
          },
        },
        required: ['cases'],
        additionalProperties: false,
      },
      output: {
        schema: listSchema('items'),
        render: (_args, value) => summaryView(value),
      },
      execute: async (rawArgs) => {
        const args = asRecord(rawArgs)
        const cases = readArray(args.cases, 'cases').slice(0, 20)
        const testPointId = readOptionalString(args.testPointId)
        const interfaceId = readOptionalString(args.interfaceId)
        const scenarioId = readOptionalString(args.scenarioId)
        const clientRequestId = readOptionalString(args.clientRequestId)
        const dryRun = args.dryRun === true
        // #102：生成用例默认应用当前工作区已确认的最新团队规范；显式指定时校验并锁定版本。
        let caseSpecId: string | null = null
        let caseSpecVersion = 0
        let caseSpecCoveredFields: string[] = []
        const explicitSpecId = readOptionalString(args.caseSpecId)
        if (explicitSpecId) {
          const one = (await request(`/qa/api/case-specs/${encodeURIComponent(explicitSpecId)}`)) as {
            item?: { status?: string; version?: number; fields?: unknown }
          }
          if (one?.item?.status !== 'confirmed') throw new ToolError('CASE_SPEC_UNCONFIRMED', `用例规范 ${explicitSpecId} 尚未确认，不能用于生成`, true, '请先在页面确认该用例规范')
          caseSpecId = explicitSpecId
          caseSpecVersion = Number(one.item?.version) || 0
          caseSpecCoveredFields = coveredCaseSpecFields(one.item?.fields)
        } else {
          const specs = (await request('/qa/api/case-specs?status=confirmed')) as {
            items?: Array<{ id?: unknown; version?: unknown; fields?: unknown }>
          }
          const latest = Array.isArray(specs?.items) ? specs.items[0] : null
          if (latest) {
            caseSpecId = String(latest.id)
            caseSpecVersion = Number(latest.version) || 0
            caseSpecCoveredFields = coveredCaseSpecFields(latest.fields)
          }
        }
        const items = cases.map((raw) => {
          const item = asRecord(raw)
          const steps = Array.isArray(item.steps)
            ? item.steps.filter((step): step is string => typeof step === 'string').slice(0, 30)
            : []
          return {
            testPointId: testPointId ?? null,
            moduleId: readOptionalString(item.moduleId) ?? null,
            interfaceId: readOptionalString(item.interfaceId) ?? interfaceId ?? null,
            scenarioId: readOptionalString(item.scenarioId) ?? scenarioId ?? null,
            title: readString(item.title, 'title'),
            kind: readOptionalString(item.kind),
            priority: readOptionalString(item.priority),
            steps,
            caseSpecId,
            caseSpecVersion,
            caseSpecCoveredFields,
          }
        })
        const body = await request('/qa/api/cases/batch', {
          method: 'POST',
          body: JSON.stringify({ items, ...(clientRequestId ? { clientRequestId } : {}), ...(dryRun ? { dryRun } : {}) }),
        })
        return {
          ok: body.ok !== false,
          count: Number(body.count ?? 0),
          items: Array.isArray(body.items) ? body.items : [],
          ...(body.idempotentReplay ? { idempotentReplay: true } : {}),
          ...(body.dryRun ? { dryRun: true, results: body.results } : {}),
        }
      },
    },
    {
      name: 'qa_set_status',
      description: '把文档/测试点/用例从草稿改为已确认或废弃；AI 只能提交草稿，确认动作应留给人工复核后执行。',
      parameters: {
        type: 'object',
        properties: {
          entity: { type: 'string', enum: ['doc', 'testpoint', 'case'] },
          id: { type: 'string', description: '实体编号，例如 DOC-001 / TP-001 / CASE-001' },
          status: { type: 'string', enum: ['draft', 'confirmed', 'deprecated'] },
        },
        required: ['entity', 'id', 'status'],
        additionalProperties: false,
      },
      output: {
        schema: {
          type: 'object',
          properties: { ok: { type: 'boolean' }, item: { type: 'object', additionalProperties: true } },
          required: ['ok', 'item'],
          additionalProperties: true,
        },
        render: (_args, value) => textView(value),
      },
      execute: async (rawArgs) => {
        const args = asRecord(rawArgs)
        const entity = readString(args.entity, 'entity')
        const base = entity === 'doc' ? 'docs' : entity === 'testpoint' ? 'testpoints' : 'cases'
        const body = await request(`/qa/api/${base}/${encodeURIComponent(readString(args.id, 'id'))}`, {
          method: 'PATCH',
          body: JSON.stringify({ status: readString(args.status, 'status') }),
        })
        return { ok: true, item: body.item }
      },
    },
    {
      name: 'qa_list_interfaces',
      description: '列出已导入或手建的接口（编号/方法/路径/模块/状态），可按模块与状态过滤；用于确认接口是否已存在。',
      parameters: {
        type: 'object',
        properties: {
          module: { type: 'string', description: '只返回某模块的接口' },
          status: { type: 'string', enum: ['draft', 'confirmed'] },
          limit: { type: 'number', description: '返回条数，1–100，默认 50' },
        },
        additionalProperties: false,
      },
      output: {
        schema: listSchema('items'),
        render: (_args, value) => textView(value),
      },
      execute: async (rawArgs) => {
        const args = asRecord(rawArgs)
        const module = readOptionalString(args.module)
        const status = readOptionalString(args.status)
        const body = (await request('/qa/api/interfaces')) as { items?: Array<Record<string, unknown>> }
        const items = (body.items ?? [])
          .filter((item) => (!module || item.module === module) && (!status || item.status === status))
          .slice(0, readLimit(args.limit, 50))
        return { ok: true, items }
      },
    },
    {
      name: 'qa_create_interfaces',
      description:
        '批量登记接口（草稿态，等待人工确认）。字段：名称/方法/路径/模块/说明，可选请求头；断言与变量提取可在接口调试页补。编号由系统分配。',
      parameters: {
        type: 'object',
        properties: {
          interfaces: {
            type: 'array',
            description: '1–20 个接口',
            items: {
              type: 'object',
              properties: {
                name: { type: 'string' },
                method: { type: 'string', enum: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'] },
                path: { type: 'string', description: '路径，例如 /api/auth/login' },
                module: { type: 'string' },
                summary: { type: 'string' },
                headers: { type: 'object', additionalProperties: { type: 'string' } },
                body: { type: 'string', description: '请求体原文（JSON 或文本，支持 {{变量}} 替换）' },
                params: {
                  type: 'array',
                  description: '请求参数（含位置、类型与必填标记）',
                  items: {
                    type: 'object',
                    properties: {
                      name: { type: 'string' },
                      in: { type: 'string', enum: ['path', 'query', 'header', 'body'] },
                      type: { type: 'string', enum: ['string', 'number', 'integer', 'boolean', 'object', 'array'] },
                      required: { type: 'boolean' },
                    },
                    required: ['name', 'in'],
                    additionalProperties: false,
                  },
                },
                responseFields: { type: 'array', items: { type: 'string' }, description: '响应字段名，例如 token、items[].id' },
                contentType: {
                  type: 'string',
                  description: '请求内容类型，默认 application/json；文件上传用 multipart/form-data，表单用 application/x-www-form-urlencoded',
                },
                formData: {
                  type: 'array',
                  description: 'multipart / urlencoded 表单字段；文件字段在执行时由请求体给出本机绝对路径',
                  items: {
                    type: 'object',
                    properties: {
                      name: { type: 'string' },
                      type: { type: 'string', enum: ['text', 'file'] },
                      required: { type: 'boolean' },
                    },
                    required: ['name'],
                    additionalProperties: false,
                  },
                },
              },
              required: ['name', 'method', 'path'],
              additionalProperties: false,
            },
          },
        },
        required: ['interfaces'],
        additionalProperties: false,
      },
      output: {
        schema: listSchema('items'),
        render: (_args, value) => textView(value),
      },
      execute: async (rawArgs) => {
        const args = asRecord(rawArgs)
        const items = readArray(args.interfaces, 'interfaces').slice(0, 20)
        const created: unknown[] = []
        for (const raw of items) {
          const item = asRecord(raw)
          const body = await request('/qa/api/interfaces', {
            method: 'POST',
            body: JSON.stringify({
              name: readString(item.name, 'name'),
              method: readString(item.method, 'method'),
              path: readString(item.path, 'path'),
              module: readOptionalString(item.module),
              summary: readOptionalString(item.summary),
              headers: asRecord(item.headers),
              body: typeof item.body === 'string' ? item.body : undefined,
              params: Array.isArray(item.params) ? item.params : undefined,
              responseFields: Array.isArray(item.responseFields) ? item.responseFields : undefined,
              contentType: readOptionalString(item.contentType),
              formData: Array.isArray(item.formData) ? item.formData : undefined,
            }),
          })
          created.push(body.item)
        }
        return { ok: true, count: created.length, items: created }
      },
    },
    {
      name: 'qa_import_interfaces',
      description:
        '直接解析 OpenAPI 3 或 Postman Collection 文档并登记为接口草稿（保留请求参数必填与类型、响应字段、鉴权请求头占位与请求体示例）；已存在的接口只补空字段。文件路径与文档内容二选一。',
      parameters: {
        type: 'object',
        properties: {
          filePath: { type: 'string', description: '文档绝对路径（推荐传入工作区中已落盘的文档路径）' },
          content: { type: 'string', description: '文档原文（JSON/YAML）；与 filePath 二选一' },
        },
        additionalProperties: false,
      },
      output: {
        schema: {
          type: 'object',
          properties: {
            ok: { type: 'boolean' },
            imported: { type: 'number' },
            enriched: { type: 'number' },
            skippedExisting: { type: 'number' },
            items: { type: 'array', items: { type: 'object', additionalProperties: true } },
          },
          required: ['ok', 'imported'],
          additionalProperties: true,
        },
        render: (_args, value) => textView(value),
      },
      execute: async (rawArgs) => {
        const args = asRecord(rawArgs)
        const filePath = readOptionalString(args.filePath)
        const content = typeof args.content === 'string' && args.content.trim() ? args.content : undefined
        if (!filePath && !content) throw new Error('参数 filePath 与 content 至少提供一个')
        const body = await request('/qa/api/interfaces/import', {
          method: 'POST',
          body: JSON.stringify(filePath ? { filePath } : { content }),
        })
        return { ok: true, ...body }
      },
    },
    {
      name: 'qa_run_interface',
      description:
        '按接口编号执行一次调试请求（仅回环地址），返回状态码、断言结果、耗时与提取变量；可选环境与变量覆盖。执行会生成 RUN 记录。',
      parameters: {
        type: 'object',
        properties: {
          interfaceId: { type: 'string', description: '接口编号，例如 API-001' },
          environmentId: { type: 'string', description: '环境编号，用于拼接 baseUrl 与变量' },
          variables: { type: 'object', additionalProperties: { type: 'string' }, description: '覆盖环境变量' },
        },
        required: ['interfaceId'],
        additionalProperties: false,
      },
      output: {
        schema: {
          type: 'object',
          properties: {
            ok: { type: 'boolean' },
            run: { type: 'object', additionalProperties: true },
            result: { type: 'object', additionalProperties: true },
          },
          required: ['ok', 'run'],
          additionalProperties: true,
        },
        render: (_args, value) => textView(value),
      },
      execute: async (rawArgs) => {
        const args = asRecord(rawArgs)
        const body = await request('/qa/api/execute', {
          method: 'POST',
          body: JSON.stringify({
            interfaceId: readString(args.interfaceId, 'interfaceId'),
            environmentId: readOptionalString(args.environmentId) ?? null,
            variables: asRecord(args.variables),
          }),
        })
        return { ok: true, run: body.run, result: body.result }
      },
    },
    {
      name: 'qa_generate_cases_for_interface',
      description:
        '根据接口定义用 AI 生成测试用例草稿（只写 draft，不自动确认；可在「接口自动化 → 接口管理 → 生成用例」查看）。生成结果需要人工在测试用例页确认。',
      parameters: {
        type: 'object',
        properties: {
          interfaceId: { type: 'string', description: '接口编号，例如 API-001' },
          count: { type: 'number', description: '期望生成数量 1–10，默认 3' },
          focus: { type: 'string', description: '关注点或约束，例如「优先覆盖异常与边界」' },
          environmentId: {
            type: 'string',
            description: '可选：填环境编号时改为「生成并运行」（先建一条草稿节点流并立即执行），需提供环境',
          },
        },
        required: ['interfaceId'],
        additionalProperties: false,
      },
      output: {
        schema: {
          type: 'object',
          properties: {
            ok: { type: 'boolean' },
            created: { type: 'array', items: { type: 'object', additionalProperties: true } },
            model: { type: 'string' },
            notes: { type: 'string' },
            run: { type: 'object', additionalProperties: true },
            scenario: { type: 'object', additionalProperties: true },
          },
          required: ['ok', 'created', 'model'],
          additionalProperties: true,
        },
        render: (_args, value) => textView(value),
      },
      execute: async (rawArgs) => {
        const args = asRecord(rawArgs)
        const interfaceId = readString(args.interfaceId, 'interfaceId')
        const count = typeof args.count === 'number' ? args.count : undefined
        const environmentId = readOptionalString(args.environmentId)
        const suffix = environmentId ? 'generate-and-run' : 'generate-cases'
        const body = await request(`/qa/api/interfaces/${encodeURIComponent(interfaceId)}/${suffix}`, {
          method: 'POST',
          body: JSON.stringify({
            count,
            focus: readOptionalString(args.focus),
            environmentId: environmentId ?? undefined,
          }),
        })
        return body
      },
    },
    {
      name: 'qa_generate_cases_for_scenario',
      description:
        '根据节点流（业务流程）步骤用 AI 生成端到端测试用例草稿（只写 draft，不自动确认；可在「接口自动化 → 用例编排 → 测试用例 → 按场景生成用例」查看）。',
      parameters: {
        type: 'object',
        properties: {
          scenarioId: { type: 'string', description: '节点流编号，例如 SCN-001' },
          count: { type: 'number', description: '期望生成数量 1–10，默认 3' },
          focus: { type: 'string', description: '关注点或约束' },
          environmentId: {
            type: 'string',
            description: '可选：填环境编号时改为「生成并运行」（生成后立即执行该节点流），需提供环境',
          },
        },
        required: ['scenarioId'],
        additionalProperties: false,
      },
      output: {
        schema: {
          type: 'object',
          properties: {
            ok: { type: 'boolean' },
            created: { type: 'array', items: { type: 'object', additionalProperties: true } },
            model: { type: 'string' },
            notes: { type: 'string' },
          },
          required: ['ok', 'created', 'model'],
          additionalProperties: true,
        },
        render: (_args, value) => textView(value),
      },
      execute: async (rawArgs) => {
        const args = asRecord(rawArgs)
        const scenarioId = readString(args.scenarioId, 'scenarioId')
        const count = typeof args.count === 'number' ? args.count : undefined
        const environmentId = readOptionalString(args.environmentId)
        const suffix = environmentId ? 'generate-and-run' : 'generate-cases'
        const body = await request(`/qa/api/scenarios/${encodeURIComponent(scenarioId)}/${suffix}`, {
          method: 'POST',
          body: JSON.stringify({
            count,
            focus: readOptionalString(args.focus),
            environmentId: environmentId ?? undefined,
          }),
        })
        return body
      },
    },
    {
      name: 'qa_list_function_modules',
      description: '列出功能测试的功能模块（MOD-编号/名称/状态/业务规则数/用例数），生成业务规则与用例前先查看。',
      parameters: {
        type: 'object',
        properties: { limit: { type: 'number', description: '返回条数，1–100，默认 50' } },
        additionalProperties: false,
      },
      output: {
        schema: listSchema('items'),
        render: (_args, value) => textView(value),
      },
      execute: async (rawArgs) => {
        const args = asRecord(rawArgs)
        const body = (await request('/qa/api/function-modules')) as { items?: unknown[] }
        const items = Array.isArray(body.items) ? body.items.slice(0, readLimit(args.limit, 50)) : []
        return { ok: true, items }
      },
    },
    {
      name: 'qa_list_business_rules',
      description: '列出业务规则（BR-编号/所属模块/规则/状态），用于去重与文档驱动的用例设计。',
      parameters: {
        type: 'object',
        properties: {
          moduleId: { type: 'string', description: '只返回某功能模块的规则，例如 MOD-001' },
          limit: { type: 'number', description: '返回条数，1–100，默认 50' },
        },
        additionalProperties: false,
      },
      output: {
        schema: listSchema('items'),
        render: (_args, value) => textView(value),
      },
      execute: async (rawArgs) => {
        const args = asRecord(rawArgs)
        const moduleId = readOptionalString(args.moduleId)
        const body = (await request(`/qa/api/business-rules${listQuery({ moduleId })}`)) as {
          items?: unknown[]
        }
        const items = Array.isArray(body.items) ? body.items.slice(0, readLimit(args.limit, 50)) : []
        return { ok: true, items }
      },
    },
    {
      name: 'qa_create_business_rules',
      description: '批量创建业务规则（草稿态，等待人工确认）。先 qa_list_function_modules 选模块；规则编号由系统分配。',
      parameters: {
        type: 'object',
        properties: {
          moduleId: { type: 'string', description: '所属功能模块编号，例如 MOD-001' },
          clientRequestId: { type: 'string', description: '可选幂等请求标识' },
          dryRun: { type: 'boolean', description: '设为 true 时仅校验不写入' },
          rules: {
            type: 'array',
            description: '1–20 条业务规则',
            items: {
              type: 'object',
              properties: {
                title: { type: 'string', description: '规则标题/一句话规则' },
                content: { type: 'string', description: '规则细节、边界与异常说明' },
              },
              required: ['title'],
              additionalProperties: false,
            },
          },
        },
        required: ['rules'],
        additionalProperties: false,
      },
      output: {
        schema: listSchema('items'),
        render: (_args, value) => summaryView(value),
      },
      execute: async (rawArgs) => {
        const args = asRecord(rawArgs)
        const moduleId = readOptionalString(args.moduleId) ?? null
        const rules = readArray(args.rules, 'rules').slice(0, 20)
        const clientRequestId = readOptionalString(args.clientRequestId)
        const dryRun = args.dryRun === true
        const items = rules.map((raw) => {
          const item = asRecord(raw)
          return {
            moduleId,
            title: readString(item.title, 'title'),
            content: readOptionalString(item.content) ?? '',
          }
        })
        const body = await request('/qa/api/business-rules/batch', {
          method: 'POST',
          body: JSON.stringify({ items, ...(clientRequestId ? { clientRequestId } : {}), ...(dryRun ? { dryRun } : {}) }),
        })
        return {
          ok: body.ok !== false,
          count: Number(body.count ?? 0),
          items: Array.isArray(body.items) ? body.items : [],
          ...(body.idempotentReplay ? { idempotentReplay: true } : {}),
          ...(body.dryRun ? { dryRun: true, results: body.results } : {}),
        }
      },
    },
    {
      name: 'qa_list_clarifications',
      description: '列出待澄清事项（默认仅 open）。用于迭代需求梳理前查重，避免重复提问。',
      parameters: {
        type: 'object',
        properties: {
          status: { type: 'string', enum: ['open', 'closed', 'all'], description: '筛选状态，默认 open' },
          moduleId: { type: 'string', description: '只查某功能模块（MOD-001）' },
        },
        additionalProperties: false,
      },
      output: { schema: listSchema('items'), render: (_args, value) => textView(value) },
      execute: async (rawArgs) => {
        const args = asRecord(rawArgs)
        const status = readOptionalString(args.status) ?? 'open'
        const moduleId = readOptionalString(args.moduleId)
        const query = new URLSearchParams()
        if (status !== 'all') query.set('status', status)
        if (moduleId) query.set('moduleId', moduleId)
        const body = await request(`/qa/api/clarifications${query.size > 0 ? `?${query.toString()}` : ''}`)
        return { ok: true, items: Array.isArray(body.items) ? body.items : [] }
      },
    },
    {
      name: 'qa_create_clarifications',
      description: '批量创建待澄清事项（草稿即 open 状态）。迭代需求梳理时必须使用：每次最多 5 条，detail 写清「为什么问 / 影响哪个模块 / 可选答案」。先 qa_list_clarifications 查重。',
      parameters: {
        type: 'object',
        properties: {
          moduleId: { type: 'string', description: '所属功能模块编号（可选）' },
          clientRequestId: { type: 'string', description: '可选幂等请求标识' },
          dryRun: { type: 'boolean', description: '设为 true 时仅校验不写入' },
          items: {
            type: 'array',
            description: '1–5 条待澄清事项',
            items: {
              type: 'object',
              properties: {
                title: { type: 'string', description: '问题标题（一句话）' },
                detail: { type: 'string', description: '为什么问 / 影响哪个模块 / 可选答案' },
              },
              required: ['title'],
              additionalProperties: false,
            },
          },
        },
        required: ['items'],
        additionalProperties: false,
      },
      output: { schema: listSchema('items'), render: (_args, value) => summaryView(value) },
      execute: async (rawArgs) => {
        const args = asRecord(rawArgs)
        const moduleId = readOptionalString(args.moduleId) ?? null
        const items = readArray(args.items, 'items').slice(0, 5).map((raw) => {
          const item = asRecord(raw)
          return {
            moduleId,
            title: readString(item.title, 'title'),
            detail: readOptionalString(item.detail) ?? '',
          }
        })
        const clientRequestId = readOptionalString(args.clientRequestId)
        const dryRun = args.dryRun === true
        const body = await request('/qa/api/clarifications/batch', {
          method: 'POST',
          body: JSON.stringify({ items, ...(clientRequestId ? { clientRequestId } : {}), ...(dryRun ? { dryRun } : {}) }),
        })
        return {
          ok: body.ok !== false,
          count: Number(body.count ?? 0),
          items: Array.isArray(body.items) ? body.items : [],
          ...(body.idempotentReplay ? { idempotentReplay: true } : {}),
          ...(body.dryRun ? { dryRun: true, results: body.results } : {}),
        }
      },
    },
    {
      name: 'qa_analyze_run',
      description:
        '对一次失败/错误的运行做 AI 失败归因（只引用执行证据，不改断言）。需要先拿到运行编号，通常来自 qa_run_interface 或页面上的运行记录。',
      parameters: {
        type: 'object',
        properties: { runId: { type: 'string', description: '运行编号，例如 RUN-001' } },
        required: ['runId'],
        additionalProperties: false,
      },
      output: {
        schema: { type: 'object', properties: { analysis: { type: 'object' } }, required: ['analysis'], additionalProperties: true },
        render: (_args, value) => textView(value),
      },
      execute: async (rawArgs) => {
        const args = asRecord(rawArgs)
        const runId = readString(args.runId, 'runId')
        const body = await request(`/qa/api/runs/${encodeURIComponent(runId)}/analyze`, { method: 'POST' })
        return { analysis: body.analysis ?? body }
      },
    },
    {
      name: 'qa_list_defects',
      description: '列出缺陷（编号/标题/严重级/状态/关联运行），可按状态过滤。',
      parameters: {
        type: 'object',
        properties: {
          status: { type: 'string', enum: ['open', 'in_progress', 'resolved', 'closed'] },
          limit: { type: 'number', description: '返回条数，1–100，默认 50' },
        },
        additionalProperties: false,
      },
      output: {
        schema: listSchema('items'),
        render: (_args, value) => textView(value),
      },
      execute: async (rawArgs) => {
        const args = asRecord(rawArgs)
        const status = readOptionalString(args.status)
        const body = await request(`/qa/api/defects${listQuery({ status, limit: String(readLimit(args.limit, 50)) })}`)
        return { ok: true, count: (body.items as unknown[] | undefined)?.length ?? 0, items: body.items ?? [], counts: body.counts }
      },
    },
    {
      name: 'qa_create_defect',
      description:
        '从失败运行一键创建缺陷（草稿即缺陷本身，状态 open）。给 runId 时标题/期望/实际/步骤可从运行证据自动派生，也可显式覆盖。',
      parameters: {
        type: 'object',
        properties: {
          runId: { type: 'string', description: '关联运行编号，例如 RUN-001' },
          title: { type: 'string', description: '缺陷标题；省略时从运行证据派生' },
          severity: { type: 'string', enum: ['blocker', 'critical', 'normal', 'minor'] },
          description: { type: 'string' },
          expected: { type: 'string' },
          actual: { type: 'string' },
          steps: { type: 'array', items: { type: 'string' } },
        },
        additionalProperties: false,
      },
      output: {
        schema: { type: 'object', properties: { item: { type: 'object' } }, required: ['item'], additionalProperties: true },
        render: (_args, value) => textView(value),
      },
      execute: async (rawArgs) => {
        const args = asRecord(rawArgs)
        const steps = Array.isArray(args.steps) ? args.steps.filter((item): item is string => typeof item === 'string').slice(0, 30) : undefined
        const body = await request('/qa/api/defects', {
          method: 'POST',
          body: JSON.stringify({
            runId: readOptionalString(args.runId),
            title: readOptionalString(args.title),
            severity: readOptionalString(args.severity),
            description: readOptionalString(args.description),
            expected: readOptionalString(args.expected),
            actual: readOptionalString(args.actual),
            steps,
          }),
        })
        return { ok: true, item: body.item, run: body.run }
      },
    },
    {
      name: 'qa_update_defect_status',
      description:
        '流转缺陷状态：open → in_progress → resolved → closed；resolved 可退回 open 重新排查，closed 不可再改。',
      parameters: {
        type: 'object',
        properties: {
          defectId: { type: 'string', description: '缺陷编号，例如 BUG-001' },
          status: { type: 'string', enum: ['open', 'in_progress', 'resolved', 'closed'] },
        },
        required: ['defectId', 'status'],
        additionalProperties: false,
      },
      output: {
        schema: { type: 'object', properties: { item: { type: 'object' } }, required: ['item'], additionalProperties: true },
        render: (_args, value) => textView(value),
      },
      execute: async (rawArgs) => {
        const args = asRecord(rawArgs)
        const defectId = readString(args.defectId, 'defectId')
        const status = readString(args.status, 'status')
        const body = await request(`/qa/api/defects/${encodeURIComponent(defectId)}`, {
          method: 'PATCH',
          body: JSON.stringify({ status }),
        })
        return { ok: true, item: body.item }
      },
    },
    {
      name: 'qa_get_source_overview',
      description: '读取工作区源码仓库的当前分支、最近提交记录与变更概览，用于需求分析与变更影响评估。',
      parameters: {
        type: 'object',
        properties: {},
        additionalProperties: false,
      },
      output: {
        schema: okSchema,
        render: (_args, value) => textView(value),
      },
      execute: async () => {
        const body = await request('/qa/api/source/overview')
        return { ok: true, ...body }
      },
    },
    {
      name: 'qa_list_environments',
      description: '列出接口与自动化测试环境（名称、baseUrl、变量名，密钥值自动脱敏）。',
      parameters: {
        type: 'object',
        properties: {},
        additionalProperties: false,
      },
      output: {
        schema: listSchema('items'),
        render: (_args, value) => textView(value),
      },
      execute: async () => {
        const body = (await request('/qa/api/environments')) as { items?: unknown[] }
        return { ok: true, items: Array.isArray(body.items) ? body.items : [] }
      },
    },
    {
      name: 'qa_list_dependencies',
      description: '读取接口依赖图谱与参数映射关系（上游响应字段 → 下游请求参数），用于编排前置步骤。',
      parameters: {
        type: 'object',
        properties: {},
        additionalProperties: false,
      },
      output: {
        schema: okSchema,
        render: (_args, value) => textView(value),
      },
      execute: async () => {
        const body = await request('/qa/api/dependencies')
        return { ok: true, ...body }
      },
    },
    {
      name: 'qa_list_runs',
      description: '列出近期测试运行记录（接口、节点流、Web 与压测），可按状态或条数筛选。',
      parameters: {
        type: 'object',
        properties: {
          limit: { type: 'number', description: '返回条数，1–100，默认 20' },
          status: { type: 'string', description: '可选状态过滤，如 failed / passed' },
        },
        additionalProperties: false,
      },
      output: {
        schema: listSchema('items'),
        render: (_args, value) => textView(value),
      },
      execute: async (rawArgs) => {
        const args = asRecord(rawArgs)
        const body = (await request('/qa/api/runs')) as { items?: Array<Record<string, unknown>> }
        const status = readOptionalString(args.status)
        let items = Array.isArray(body.items) ? body.items : []
        if (status) items = items.filter((entry) => entry.status === status)
        return { ok: true, items: items.slice(0, readLimit(args.limit)) }
      },
    },
    {
      name: 'qa_get_run',
      description: '读取单次运行记录的完整证据（请求、响应、断言预期/实际值、提取变量与执行日志）。',
      parameters: {
        type: 'object',
        properties: {
          runId: { type: 'string', description: '运行记录编号，如 RUN-001' },
        },
        required: ['runId'],
        additionalProperties: false,
      },
      output: {
        schema: okSchema,
        render: (_args, value) => textView(value),
      },
      execute: async (rawArgs) => {
        const args = asRecord(rawArgs)
        const runId = readString(args.runId, 'runId')
        const body = await request(`/qa/api/runs/${encodeURIComponent(runId)}`)
        return { ok: true, item: body.item ?? body }
      },
    },
    {
      name: 'qa_list_experiences',
      description: '列出团队沉淀的测试经验与踩坑记录。',
      parameters: {
        type: 'object',
        properties: { limit: { type: 'number', description: '返回条数，1–100，默认 20' } },
        additionalProperties: false,
      },
      output: {
        schema: listSchema('items'),
        render: (_args, value) => textView(value),
      },
      execute: async (rawArgs) => {
        const args = asRecord(rawArgs)
        const body = (await request('/qa/api/experiences')) as { items?: unknown[] }
        return { ok: true, items: Array.isArray(body.items) ? body.items.slice(0, readLimit(args.limit)) : [] }
      },
    },
    {
      name: 'qa_save_experience',
      description: '将排查结论或可复用测试经验保存到项目经验库。',
      parameters: {
        type: 'object',
        properties: {
          title: { type: 'string', description: '经验标题' },
          content: { type: 'string', description: '详细说明与复现/规避方法' },
          tags: { type: 'array', items: { type: 'string' }, description: '标签列表' },
        },
        required: ['title', 'content'],
        additionalProperties: false,
      },
      output: {
        schema: okSchema,
        render: (_args, value) => textView(value),
      },
      execute: async (rawArgs) => {
        const args = asRecord(rawArgs)
        const tags = Array.isArray(args.tags) ? args.tags.filter((v): v is string => typeof v === 'string' && v.trim().length > 0) : []
        const body = await request('/qa/api/experiences', {
          method: 'POST',
          body: JSON.stringify({
            title: readString(args.title, 'title'),
            content: readString(args.content, 'content'),
            tags,
          }),
        })
        return { ok: true, item: body.item }
      },
    },
    {
      name: 'qa_list_db_connections',
      description: '列出平台已登记的数据库连接（SQLite / MySQL / PostgreSQL 只读连接）。',
      parameters: {
        type: 'object',
        properties: {},
        additionalProperties: false,
      },
      output: {
        schema: listSchema('items'),
        render: (_args, value) => textView(value),
      },
      execute: async () => {
        const body = (await request('/qa/api/db/connections')) as { items?: unknown[] }
        return { ok: true, items: Array.isArray(body.items) ? body.items : [] }
      },
    },
    {
      name: 'qa_inspect_db_schema',
      description: '查看指定数据库连接的表清单，或传入 table 查看单表的列结构与主键信息。',
      parameters: {
        type: 'object',
        properties: {
          connectionId: { type: 'string', description: '数据库连接编号，如 DB-001' },
          table: { type: 'string', description: '可选表名；不传时返回全部表清单' },
        },
        required: ['connectionId'],
        additionalProperties: false,
      },
      output: {
        schema: okSchema,
        render: (_args, value) => textView(value),
      },
      execute: async (rawArgs) => {
        const args = asRecord(rawArgs)
        const connectionId = readString(args.connectionId, 'connectionId')
        const table = readOptionalString(args.table)
        const path = table
          ? `/qa/api/db/connections/${encodeURIComponent(connectionId)}/tables/${encodeURIComponent(table)}`
          : `/qa/api/db/connections/${encodeURIComponent(connectionId)}/tables`
        const body = await request(path)
        return { ok: true, ...body }
      },
    },
    {
      name: 'qa_run_sql',
      description: '在指定数据库连接上执行只读 SQL 查询（仅允许 SELECT/WITH/EXPLAIN/PRAGMA）。',
      parameters: {
        type: 'object',
        properties: {
          connectionId: { type: 'string', description: '数据库连接编号，如 DB-001' },
          sql: { type: 'string', description: '只读 SQL 语句' },
          limit: { type: 'number', description: '最多返回行数，默认 50' },
        },
        required: ['connectionId', 'sql'],
        additionalProperties: false,
      },
      output: {
        schema: okSchema,
        render: (_args, value) => textView(value),
      },
      execute: async (rawArgs) => {
        const args = asRecord(rawArgs)
        const body = await request('/qa/api/db/query', {
          method: 'POST',
          body: JSON.stringify({
            connectionId: readString(args.connectionId, 'connectionId'),
            sql: readString(args.sql, 'sql'),
            limit: readLimit(args.limit, 50),
          }),
        })
        return { ok: true, ...body }
      },
    },
    {
      name: 'qa_save_sql_snippet',
      description: '将验证通过的只读 SQL 存入公共 SQL 模板库，便于后续复用与接口断言核对。',
      parameters: {
        type: 'object',
        properties: {
          name: { type: 'string', description: '模板名称' },
          sql: { type: 'string', description: '只读 SQL 语句' },
          description: { type: 'string', description: '用途说明' },
          connectionId: { type: 'string', description: '可选关联数据库连接编号' },
        },
        required: ['name', 'sql'],
        additionalProperties: false,
      },
      output: {
        schema: okSchema,
        render: (_args, value) => textView(value),
      },
      execute: async (rawArgs) => {
        const args = asRecord(rawArgs)
        const body = await request('/qa/api/sqlsnippets', {
          method: 'POST',
          body: JSON.stringify({
            name: readString(args.name, 'name'),
            sql: readString(args.sql, 'sql'),
            description: readOptionalString(args.description) ?? '',
            connectionId: readOptionalString(args.connectionId) ?? null,
          }),
        })
        return { ok: true, item: body.item }
      },
    },
    {
      name: 'qa_list_perf_scenarios',
      description: '列出已配置的性能压测场景（目标 URL、并发 VUs、持续时长等）。',
      parameters: {
        type: 'object',
        properties: {},
        additionalProperties: false,
      },
      output: {
        schema: listSchema('items'),
        render: (_args, value) => textView(value),
      },
      execute: async () => {
        const body = (await request('/qa/api/perf/scenarios')) as { items?: unknown[] }
        return { ok: true, items: Array.isArray(body.items) ? body.items : [] }
      },
    },
    {
      name: 'qa_create_perf_scenario',
      description: '创建性能压测场景草稿（来源记为 AI、状态为草稿；人工确认后才允许发起压测；目标地址须符合白名单）。',
      parameters: {
        type: 'object',
        properties: {
          name: { type: 'string', description: '场景名称' },
          url: { type: 'string', description: '目标 URL（本机或白名单地址）' },
          method: { type: 'string', enum: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'] },
          description: { type: 'string', description: '场景与 SLA 说明' },
          vus: { type: 'number', description: '并发虚拟用户数（1–50）' },
          durationSec: { type: 'number', description: '持续时长秒数（1–120）' },
        },
        required: ['name', 'url'],
        additionalProperties: false,
      },
      output: {
        schema: okSchema,
        render: (_args, value) => textView(value),
      },
      execute: async (rawArgs) => {
        const args = asRecord(rawArgs)
        const body = await request('/qa/api/perf/scenarios', {
          method: 'POST',
          body: JSON.stringify({
            name: readString(args.name, 'name'),
            url: readString(args.url, 'url'),
            method: readOptionalString(args.method) ?? 'GET',
            description: readOptionalString(args.description) ?? '',
            vus: typeof args.vus === 'number' ? args.vus : 5,
            durationSec: typeof args.durationSec === 'number' ? args.durationSec : 15,
            status: 'draft',
            source: 'ai',
          }),
        })
        return { ok: true, item: body.item }
      },
    },
    {
      name: 'qa_list_web_cases',
      description: '列出 Web 自动化 Playwright 脚本资产。',
      parameters: {
        type: 'object',
        properties: {},
        additionalProperties: false,
      },
      output: {
        schema: listSchema('items'),
        render: (_args, value) => textView(value),
      },
      execute: async () => {
        const body = (await request('/qa/api/webscripts')) as { items?: unknown[] }
        return { ok: true, items: Array.isArray(body.items) ? body.items : [] }
      },
    },
    {
      name: 'qa_create_web_case',
      description: '保存一条新的 Web 自动化 Playwright 脚本草稿；传入 sourceCaseId 可与功能用例双向关联。',
      parameters: {
        type: 'object',
        properties: {
          name: { type: 'string', description: '脚本名称' },
          description: { type: 'string', description: '测试目标与覆盖路径说明' },
          source: { type: 'string', description: 'Playwright 脚本代码' },
          headless: { type: 'boolean', description: '是否无头执行，默认 true' },
          sourceCaseId: { type: 'string', description: '可选：来源功能用例编号（CASE-###）' },
          batchId: { type: 'string', description: '可选：来源批量生成批次编号（ABATCH-###）' },
          rebind: { type: 'boolean', description: '可选：用例已关联脚本时是否改绑为新脚本' },
        },
        required: ['name', 'source'],
        additionalProperties: false,
      },
      output: {
        schema: okSchema,
        render: (_args, value) => textView(value),
      },
      execute: async (rawArgs) => {
        const args = asRecord(rawArgs)
        const sourceCaseId = readOptionalString(args.sourceCaseId)
        const batchId = readOptionalString(args.batchId)
        const body = await request('/qa/api/webscripts', {
          method: 'POST',
          body: JSON.stringify({
            name: readString(args.name, 'name'),
            description: readOptionalString(args.description) ?? '',
            source: readString(args.source, 'source'),
            headless: typeof args.headless === 'boolean' ? args.headless : true,
            ...(sourceCaseId ? { sourceCaseId } : {}),
            ...(batchId ? { batchId } : {}),
            ...(typeof args.rebind === 'boolean' ? { rebind: args.rebind } : {}),
          }),
        })
        return { ok: true, item: body.item }
      },
    },
    {
      name: 'qa_create_app_case',
      description: '保存一条新的 APP 自动化 Appium/WebdriverIO 脚本；传入 sourceCaseId 可与功能用例双向关联。',
      parameters: {
        type: 'object',
        properties: {
          name: { type: 'string', description: '脚本名称' },
          platform: { type: 'string', enum: ['android', 'ios'], description: '目标平台，默认 android' },
          description: { type: 'string', description: '测试目标与覆盖路径说明' },
          source: { type: 'string', description: 'Appium / WebdriverIO 脚本代码' },
          sourceCaseId: { type: 'string', description: '可选：来源功能用例编号（CASE-###）' },
          rebind: { type: 'boolean', description: '可选：用例已关联脚本时是否改绑为新脚本' },
        },
        required: ['name', 'source'],
        additionalProperties: false,
      },
      output: {
        schema: okSchema,
        render: (_args, value) => textView(value),
      },
      execute: async (rawArgs) => {
        const args = asRecord(rawArgs)
        const sourceCaseId = readOptionalString(args.sourceCaseId)
        const platform = readOptionalString(args.platform)
        const body = await request('/qa/api/appscripts', {
          method: 'POST',
          body: JSON.stringify({
            name: readString(args.name, 'name'),
            platform: platform === 'ios' ? 'ios' : 'android',
            description: readOptionalString(args.description) ?? '',
            source: readString(args.source, 'source'),
            ...(sourceCaseId ? { sourceCaseId } : {}),
            ...(typeof args.rebind === 'boolean' ? { rebind: args.rebind } : {}),
          }),
        })
        return { ok: true, item: body.item }
      },
    },
    {
      name: 'qa_update_web_case',
      description: '更新已有 Playwright Web 自动化脚本（用于修复失败定位器、补充断言或调整步骤）。',
      parameters: {
        type: 'object',
        properties: {
          scriptId: { type: 'string', description: 'Web 脚本编号，例如 WEB-001' },
          name: { type: 'string', description: '脚本名称（可选）' },
          description: { type: 'string', description: '脚本说明（可选）' },
          source: { type: 'string', description: '更新后的 Playwright 脚本源码（可选）' },
          headless: { type: 'boolean', description: '是否无头执行（可选）' },
        },
        required: ['scriptId'],
        additionalProperties: false,
      },
      output: {
        schema: okSchema,
        render: (_args, value) => textView(value),
      },
      execute: async (rawArgs) => {
        const args = asRecord(rawArgs)
        const scriptId = readString(args.scriptId, 'scriptId')
        const patch: Record<string, unknown> = {}
        if (typeof args.name === 'string') patch.name = args.name
        if (typeof args.description === 'string') patch.description = args.description
        if (typeof args.source === 'string') patch.source = args.source
        if (typeof args.headless === 'boolean') patch.headless = args.headless
        const body = await request(`/qa/api/webscripts/${encodeURIComponent(scriptId)}`, {
          method: 'PATCH',
          body: JSON.stringify(patch),
        })
        return { ok: true, item: body.item }
      },
    },
    {
      name: 'qa_run_web_case',
      description: '执行指定的 Playwright Web 自动化脚本并返回运行记录与截图/trace 产物列表（仅限回环目标；执行前须先向用户说明目标）。',
      parameters: {
        type: 'object',
        properties: {
          scriptId: { type: 'string', description: 'Web 脚本编号，例如 WEB-001' },
          environmentId: { type: 'string', description: '测试环境编号，例如 ENV-001（可选，未传时使用 baseUrl）' },
          baseUrl: { type: 'string', description: '覆盖被测地址（仅回环，可选）' },
          headless: { type: 'boolean', description: '是否无头执行（可选）' },
        },
        required: ['scriptId'],
        additionalProperties: false,
      },
      output: {
        schema: okSchema,
        render: (_args, value) => textView(value),
      },
      execute: async (rawArgs) => {
        const args = asRecord(rawArgs)
        const scriptId = readString(args.scriptId, 'scriptId')
        const payload: Record<string, unknown> = {}
        if (typeof args.environmentId === 'string' && args.environmentId.trim()) payload.environmentId = args.environmentId.trim()
        if (typeof args.baseUrl === 'string' && args.baseUrl.trim()) payload.baseUrl = args.baseUrl.trim()
        if (typeof args.headless === 'boolean') payload.headless = args.headless
        const body = await request(`/qa/api/webscripts/${encodeURIComponent(scriptId)}/execute`, {
          method: 'POST',
          body: JSON.stringify(payload),
        })
        return { ok: true, run: body.run, result: body.result }
      },
    },
    {
      name: 'qa_list_scenarios',
      description: '列出接口节点流（多步骤编排场景，含编号、名称、步骤数、状态与夹具绑定）。',
      parameters: {
        type: 'object',
        properties: {},
        additionalProperties: false,
      },
      output: {
        schema: listSchema('items'),
        render: (_args, value) => textView(value),
      },
      execute: async () => {
        const body = (await request('/qa/api/scenarios')) as { items?: unknown[] }
        return { ok: true, items: Array.isArray(body.items) ? body.items : [] }
      },
    },
    {
      name: 'qa_create_scenario',
      description: '创建接口节点流草稿（按顺序编排多个 API-* 请求步骤或 wait 步骤，支持步骤级请求头/请求体覆盖、断言与变量提取）。',
      parameters: {
        type: 'object',
        properties: {
          name: { type: 'string', description: '节点流名称' },
          description: { type: 'string', description: '业务流说明' },
          fixtureId: { type: 'string', description: '可选前置/清理测试夹具编号（FIX-###）' },
          steps: {
            type: 'array',
            description: '步骤数组：每项含 kind(request|wait)、name、interfaceId、body、headers、assertions、extracts、waitMs',
            items: { type: 'object' },
          },
        },
        required: ['name'],
        additionalProperties: false,
      },
      output: {
        schema: okSchema,
        render: (_args, value) => textView(value),
      },
      execute: async (rawArgs) => {
        const args = asRecord(rawArgs)
        const body = await request('/qa/api/scenarios', {
          method: 'POST',
          body: JSON.stringify({
            name: readString(args.name, 'name'),
            description: readOptionalString(args.description) ?? '',
            ...(typeof args.fixtureId === 'string' && args.fixtureId.trim() ? { fixtureId: args.fixtureId.trim() } : {}),
            steps: Array.isArray(args.steps) ? args.steps : [],
          }),
        })
        return { ok: true, item: body.item }
      },
    },
    {
      name: 'qa_update_scenario',
      description: '更新已有接口节点流的名称、说明、夹具或步骤编排。',
      parameters: {
        type: 'object',
        properties: {
          scenarioId: { type: 'string', description: '节点流编号，例如 SCN-001' },
          name: { type: 'string', description: '新名称（可选）' },
          description: { type: 'string', description: '新说明（可选）' },
          fixtureId: { type: 'string', description: '夹具编号或空串解除绑定（可选）' },
          steps: { type: 'array', description: '完整步骤数组（可选）', items: { type: 'object' } },
        },
        required: ['scenarioId'],
        additionalProperties: false,
      },
      output: {
        schema: okSchema,
        render: (_args, value) => textView(value),
      },
      execute: async (rawArgs) => {
        const args = asRecord(rawArgs)
        const scenarioId = readString(args.scenarioId, 'scenarioId')
        const patch: Record<string, unknown> = {}
        if (typeof args.name === 'string') patch.name = args.name
        if (typeof args.description === 'string') patch.description = args.description
        if (typeof args.fixtureId === 'string') patch.fixtureId = args.fixtureId.trim() || null
        if (Array.isArray(args.steps)) patch.steps = args.steps
        const body = await request(`/qa/api/scenarios/${encodeURIComponent(scenarioId)}`, {
          method: 'PATCH',
          body: JSON.stringify(patch),
        })
        return { ok: true, item: body.item }
      },
    },
    {
      name: 'qa_run_scenario',
      description: '在指定测试环境执行接口节点流，支持 stopAfterStep 单步/断点调试；执行前须先征得用户同意。',
      parameters: {
        type: 'object',
        properties: {
          scenarioId: { type: 'string', description: '节点流编号，例如 SCN-001' },
          environmentId: { type: 'string', description: '测试环境编号，例如 ENV-001' },
          variables: { type: 'object', description: '覆盖变量键值对（可选）' },
          stopAfterStep: { type: 'number', description: '仅执行到第 N 步（0-based，可选）' },
        },
        required: ['scenarioId', 'environmentId'],
        additionalProperties: false,
      },
      output: {
        schema: okSchema,
        render: (_args, value) => textView(value),
      },
      execute: async (rawArgs) => {
        const args = asRecord(rawArgs)
        const scenarioId = readString(args.scenarioId, 'scenarioId')
        const payload: Record<string, unknown> = {
          environmentId: readString(args.environmentId, 'environmentId'),
        }
        if (args.variables && typeof args.variables === 'object') payload.variables = args.variables
        if (typeof args.stopAfterStep === 'number') payload.stopAfterStep = args.stopAfterStep
        const body = await request(`/qa/api/scenarios/${encodeURIComponent(scenarioId)}/execute`, {
          method: 'POST',
          body: JSON.stringify(payload),
        })
        return { ok: true, run: body.run, result: body.result }
      },
    },
    {
      name: 'qa_update_interface',
      description: '更新已有接口定义的请求头、请求体、断言或变量提取规则（用于补全接口自动化配置）。',
      parameters: {
        type: 'object',
        properties: {
          interfaceId: { type: 'string', description: '接口编号，例如 API-001' },
          name: { type: 'string', description: '接口名称（可选）' },
          summary: { type: 'string', description: '接口说明（可选）' },
          headers: { type: 'object', description: '请求头对象（可选）' },
          body: { type: 'string', description: '请求体 JSON/文本（可选）' },
          assertions: { type: 'array', description: '断言规则数组（可选）', items: { type: 'object' } },
          extracts: { type: 'array', description: '变量提取规则数组（可选）', items: { type: 'object' } },
        },
        required: ['interfaceId'],
        additionalProperties: false,
      },
      output: {
        schema: okSchema,
        render: (_args, value) => textView(value),
      },
      execute: async (rawArgs) => {
        const args = asRecord(rawArgs)
        const interfaceId = readString(args.interfaceId, 'interfaceId')
        const patch: Record<string, unknown> = {}
        if (typeof args.name === 'string') patch.name = args.name
        if (typeof args.summary === 'string') patch.summary = args.summary
        if (args.headers && typeof args.headers === 'object') patch.headers = args.headers
        if (typeof args.body === 'string') patch.body = args.body
        if (Array.isArray(args.assertions)) patch.assertions = args.assertions
        if (Array.isArray(args.extracts)) patch.extracts = args.extracts
        const body = await request(`/qa/api/interfaces/${encodeURIComponent(interfaceId)}`, {
          method: 'PATCH',
          body: JSON.stringify(patch),
        })
        return { ok: true, item: body.item }
      },
    },
    {
      name: 'qa_create_function_module',
      description: '在当前工作区创建功能模块（MOD-###），用于归属业务规则、测试点与功能用例。',
      parameters: {
        type: 'object',
        properties: {
          name: { type: 'string', description: '模块名称' },
          description: { type: 'string', description: '模块职责说明（可选）' },
        },
        required: ['name'],
        additionalProperties: false,
      },
      output: {
        schema: okSchema,
        render: (_args, value) => textView(value),
      },
      execute: async (rawArgs) => {
        const args = asRecord(rawArgs)
        const body = await request('/qa/api/function-modules', {
          method: 'POST',
          body: JSON.stringify({
            name: readString(args.name, 'name'),
            description: readOptionalString(args.description) ?? '',
          }),
        })
        return { ok: true, item: body.item }
      },
    },
    {
      name: 'qa_list_case_specs',
      description: '列出当前工作区的团队用例规范（含生效中的默认规范字段定义），编写用例前可据此对齐团队格式。',
      parameters: {
        type: 'object',
        properties: {},
        additionalProperties: false,
      },
      output: {
        schema: listSchema('items'),
        render: (_args, value) => textView(value),
      },
      execute: async () => {
        const body = (await request('/qa/api/case-specs')) as { items?: unknown[] }
        return { ok: true, items: Array.isArray(body.items) ? body.items : [] }
      },
    },
    {
      name: 'qa_save_doc_normalized_draft',
      description: '直接将需求文档规范化结果写入文档草稿（background/goal/roles/scope/mainFlow/rules/exceptions/acceptance/openQuestions/sources），无需用户手工复制粘贴 JSON。',
      parameters: {
        type: 'object',
        properties: {
          docId: { type: 'string', description: '文档编号，例如 DOC-001' },
          normalized: {
            type: 'object',
            description: '规范化章节对象，每个键的值为 { text: string, refs: string[] }',
          },
        },
        required: ['docId', 'normalized'],
        additionalProperties: false,
      },
      output: {
        schema: okSchema,
        render: (_args, value) => textView(value),
      },
      execute: async (rawArgs) => {
        const args = asRecord(rawArgs)
        const docId = readString(args.docId, 'docId')
        if (!args.normalized || typeof args.normalized !== 'object') {
          throw new Error('normalized 必须是对象')
        }
        const body = await request(`/qa/api/docs/${encodeURIComponent(docId)}/normalize`, {
          method: 'POST',
          body: JSON.stringify({ normalized: args.normalized }),
        })
        return { ok: true, item: body.item }
      },
    },
  ]

  // 每次工具执行前解析会话所属测试工作区，并通过 AsyncLocalStorage 传给 request()，
  // 确保全部 qa_* 读写落在当前工作区，而不是默认工作区，同时采集 AI 调用 provenance（#170）。
  const isWriteTool = (toolName: string): boolean =>
    /^qa_(create|update|save|set|import|generate|run|analyze)_/.test(toolName)

  return definitions.map((definition) => ({
    ...definition,
    execute: async (args, exec) => {
      let workspace: QaToolWorkspace | null = null
      try {
        workspace = deps.resolveWorkspace ? await deps.resolveWorkspace(exec) : null
      } catch {
        workspace = null
      }
      const sessionId = readSessionId(exec)
      const startedMs = Date.now()
      return workspaceScope.run(workspace, () =>
        sessionScope.run(sessionId, async () => {
          let status: 'success' | 'failed' = 'success'
          let errorCode: string | undefined
          let resultCount = 0
          let createdIds: string[] = []
          try {
            const result = await definition.execute(args, exec)
            const rec = asRecord(result)
            if (Array.isArray(rec.items)) {
              resultCount = rec.items.length
              createdIds = rec.items.map((x) => String(asRecord(x).id ?? '')).filter(Boolean).slice(0, 20)
            } else if (asRecord(rec.item).id) {
              resultCount = 1
              createdIds = [String(asRecord(rec.item).id)]
            }
            return result
          } catch (error) {
            status = 'failed'
            errorCode = error instanceof ToolError ? error.code : 'TOOL_ERROR'
            throw error
          } finally {
            const rawSummary = JSON.stringify(args ?? {}).slice(0, 300)
            const paramsSummary = redactText(rawSummary) ?? rawSummary
            void request('/qa/api/ai/invocations', {
              method: 'POST',
              body: JSON.stringify({
                source: 'tool',
                toolName: definition.name,
                sessionId,
                paramsSummary,
                resultSummary: { createdIds, count: resultCount, status },
                ms: Date.now() - startedMs,
                status,
                ...(errorCode ? { errorCode } : {}),
                isWrite: isWriteTool(definition.name),
              }),
            }).catch(() => undefined)
          }
        }),
      )
    },
  }))
}

/** 工具名清单（顺序与 buildQaTools 一致），供 health 与文档使用。 */
export const QA_TOOL_NAMES = [
  'qa_list_documents',
  'qa_read_document',
  'qa_list_test_points',
  'qa_create_test_points',
  'qa_list_test_cases',
  'qa_create_test_cases',
  'qa_set_status',
  'qa_list_interfaces',
  'qa_create_interfaces',
  'qa_import_interfaces',
  'qa_run_interface',
  'qa_generate_cases_for_interface',
  'qa_generate_cases_for_scenario',
  'qa_list_function_modules',
  'qa_list_business_rules',
  'qa_create_business_rules',
  'qa_list_clarifications',
  'qa_create_clarifications',
  'qa_analyze_run',
  'qa_list_defects',
  'qa_create_defect',
  'qa_update_defect_status',
  'qa_get_source_overview',
  'qa_list_environments',
  'qa_list_dependencies',
  'qa_list_runs',
  'qa_get_run',
  'qa_list_experiences',
  'qa_save_experience',
  'qa_list_db_connections',
  'qa_inspect_db_schema',
  'qa_run_sql',
  'qa_save_sql_snippet',
  'qa_list_perf_scenarios',
  'qa_create_perf_scenario',
  'qa_list_web_cases',
  'qa_create_web_case',
  'qa_create_app_case',
  'qa_update_web_case',
  'qa_run_web_case',
  'qa_list_scenarios',
  'qa_create_scenario',
  'qa_update_scenario',
  'qa_run_scenario',
  'qa_update_interface',
  'qa_create_function_module',
  'qa_list_case_specs',
  'qa_save_doc_normalized_draft',
] as const

/** 在宿主 ctx 上注册全部 qa.* 工具；返回集合销毁函数。 */
export function registerQaTools(ctx: QaToolHost, deps: QaToolDeps): () => void {
  const disposers = buildQaTools(deps).map((definition) => ctx.register(definition))
  return () => {
    for (const dispose of disposers) dispose()
  }
}
