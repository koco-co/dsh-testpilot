/**
 * dsh-testpilot host 入口（版本号读取 package.json，不在此维护）。
 *
 * 职责：
 * - 打开 testpilot 存储域（storageDomain v22，按工作区隔离 JSON per-record）；
 * - 向 Web GUI 暴露本机 API（/tp/api/*，仅监听 127.0.0.1 + 本机令牌校验），各业务域由 routes/* 承接；
 * - 提供接口/节点流/Web/压测执行器、多引擎只读数据库查询、SSE 实时事件流与 48 个 TestPilot 工具。
 *
 * 约束：禁止引入原生 Node 模块；环境与数据库密钥仅以 DSH credentials 引用保存。
 */

import { randomBytes, randomUUID } from "node:crypto"
import { spawn } from "node:child_process"
import { existsSync } from "node:fs"
import { readdir, readFile, realpath, stat, writeFile } from "node:fs/promises"
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path"
import { sanitizeTraceZipBuffer } from "../shared/zip-redact.js"
import type { IncomingMessage, ServerResponse } from "node:http"
import {
  ANDROID_TOOLCHAIN_SETTINGS_KEY,
  createAndroidToolchainService,
  type AndroidToolchainService,
  type AndroidToolchainState,
} from "./android/toolchain.js"
import { createAndroidImagesService, type AndroidImagesService } from "./android/images.js"
import { createAndroidAvdsService, type AndroidAvdsService } from "./android/avds.js"
import { createAndroidSessionsService, type AndroidSessionsService } from "./android/sessions.js"
import { createAndroidRemoteService, type AndroidRemoteService } from "./android/remote.js"
import { createAndroidStreamService, type AndroidStreamService } from "./android/stream.js"
import { createAndroidAppsService, type AndroidAppsService } from "./android/apps.js"
import {
  generatedCasesSchema,
  runAnalysisSchema,
  runsConfig,
  sourceConfig,
  type Assertion,
  type AuditLogRecord,
  type BusinessRule,
  type CaseSpec,
  type CaseSpecSuggestion,
  type Clarification,
  type DbConnection,
  type Defect,
  type DependencyMappingRecord,
  type DeviceRecord,
  type Doc,
  type Environment,
  type ExtractRule,
  type Fixture,
  type FormField,
  type FunctionModule,
  type GenerationRecord,
  type AiGeneration,
  type AiGenerationKind,
  type ImportRecord,
  type Interface,
  type PerfCollector,
  type PerfDataset,
  type PerfPlan,
  type PerfResult,
  type PerfScenario,
  type Plan,
  type Project,
  type Run,
  type RunAnalysis,
  type Scenario,
  type ScenarioStep,
  type SqlSnippet,
  type Suite,
  type TestCase,
  type TestPoint,
  type WebFlow,
  type WebScript,
  type AppFlow,
  type AppScript,
} from "../shared/entities.js"
import { domainSpec } from "./domain.js"
import { humanizeHostError } from "./errors.js"
import { executeApi, executeWithRetry } from "./executor.js"
import { joinUrl, substitutePathParams } from "./http-util.js"
import { runPerf } from "./perf.js"
import { SENSITIVE_HEADERS, redactAssertions, redactExtracted, redactHeaders, redactRunSteps, redactText } from "./redact.js"
import { executeScenario } from "./scenario.js"
import { TOOL_NAMES, registerTools } from "./tools.js"
import { artifactsRoot, cleanupStaleWebJobs, legacyArtifactsRoot, prepareArtifactDir, probeWritableDir, resolveArtifact, writeRunLog } from "./web.js"
import { cronNext } from "./core/cron.js"
import { RUN_LEASE_MS, isRunTerminalStatus } from "./core/run-lifecycle.js"
import {
  DEFAULT_PROJECT_ID,
  HttpError,
  PLUGIN_VERSION,
  errorText,
  extractJsonObject,
  isLoopback,
  nowIso,
  repoDir,
  send,
  sendFile,
  substituteOrHttpError,
} from "./core/http.js"
import {
  CREDENTIAL_PREFIX,
  RUNS_CONFIG_KEY,
  SOURCE_CONFIG_KEY,
  caseSpecPromptLines,
  collect,
  coveredCaseSpecFields,
  createScopedDomain,
  credentialRef,
  ensureDefaultProject,
  migrateRenamedData,
  nextEntityId,
  resolveActiveProjectId,
  type Domain,
  type DomainFacility,
  type KvTable,
  type SettingsRow,
  type SourceConfig,
} from "./core/storage.js"
import { clearAllRunEventChannels, emitRunEvent } from "./core/run-events.js"
import { failingAssertionEvidence } from "./core/reports.js"
import type { AgentDefaultModelFacility, LlmFacility, LlmStreamChunkLike, RouteContext } from "./core/route-context.js"
import { handleFunctionalRoutes } from "./routes/functional.js"
import { handleApiRoutes } from "./routes/api.js"
import { handleDbRoutes } from "./routes/db.js"
import { handlePerfRoutes } from "./routes/perf.js"
import { handleAppRoutes } from "./routes/app.js"
import { handleWebRoutes } from "./routes/web.js"
import { handleRunsRoutes } from "./routes/runs.js"

export { cronNext }

export const name = "testpilot"
export const inject = [
  "webServer",
  "storageDomain",
  "tools",
  "agentPresets",
  "llm",
  "agentDefaultModel",
  "subprocess",
  "credentials",
  "workspaceRegistry",
]

interface PresetFacility {
  list(): Promise<Array<{ id: string; name?: string; description?: string; order?: number; broken?: string }>>
}

interface ToolFacility {
  register(definition: unknown, options?: unknown): () => void
}

export function apply(ctx: {
  webServer: { register(route: unknown): () => void; getOrigin?(): string }
  storageDomain: DomainFacility
  tools?: ToolFacility
  agentPresets?: PresetFacility
  llm?: LlmFacility
  agentDefaultModel?: AgentDefaultModelFacility
  subprocess?: {
    resolveExecutable(command: string): Promise<string>
    spawn(spec: unknown): unknown
  }
  credentials?: {
    resolve(ref: string): Promise<{ value: string; source?: string } | undefined>
    describe(ref: string): Promise<{ configured: boolean; masked?: string | null }>
    set(ref: string, value: string): Promise<void>
    unset(ref: string): Promise<void>
  }
  workspaceRegistry?: {
    get?(id: string): { id: string; title: string; path: string } | undefined | Promise<{ id: string; title: string; path: string } | undefined>
    resolveByPath(path: string): Promise<{ id: string; title: string } | undefined>
  }
  effect(fn: () => void | (() => void)): void
}): void {
  const token = randomBytes(24).toString('hex')
  let domain: Domain | null = null
  let consistencyTimer: ReturnType<typeof setInterval> | null = null
  let schedulerInfo: () => { scheduledTimers: number } = () => ({ scheduledTimers: 0 })
  let openError: Error | null = null
  let disposeTools: (() => void) | null = null

  const origin = (): string | null => {
    try {
      const value = ctx.webServer.getOrigin?.()
      return typeof value === 'string' && value.length > 0 ? value.replace(/\/+$/, '') : null
    } catch {
      return null
    }
  }

  /**
   * TestPilot 工具的工作区归属：AI 会话由测试工作区拉起，SessionHeader.cwd 即工作区目录。
   * 用 DSH 工作区登记反查 id，再按页面同一套 x-tp-workspace 头透传给本机 API。
   */
  const resolveToolWorkspace = async (exec: unknown): Promise<{ id: string; title?: string } | null> => {
    try {
      const header = (exec as { agent?: { session?: { header?: { cwd?: unknown; workspaceId?: unknown } } } } | undefined)?.agent
        ?.session?.header
      // 优先使用会话显式携带的工作区标识；旧会话可能只有 cwd，再按目录反查注册表。
      if (typeof header?.workspaceId === 'string' && header.workspaceId.trim() && ctx.workspaceRegistry?.get) {
        const direct = await ctx.workspaceRegistry.get(header.workspaceId)
        if (direct?.id) return { id: String(direct.id), ...(direct.title ? { title: direct.title } : {}) }
      }
      const cwd = header?.cwd
      if (typeof cwd !== 'string' || cwd.trim().length === 0) return null
      const workspace = await ctx.workspaceRegistry?.resolveByPath(cwd)
      if (!workspace?.id) return null
      return {
        id: String(workspace.id),
        ...(typeof workspace.title === 'string' && workspace.title.length > 0 ? { title: workspace.title } : {}),
      }
    } catch {
      return null
    }
  }

  /** 环境密钥：明文不进存储域，只存 DSH credentials 引用（F10）。 */
  const MAX_ACTIVE_RUNS = 3
  const credentialName = (environmentId: string, key: string): string =>
    credentialRef(CREDENTIAL_PREFIX, environmentId, key)

  const describeEnvironment = async (env: Environment): Promise<Environment> => {
    if (!env.variables.some((item) => item.secret)) return env
    const variables: Environment['variables'] = []
    for (const item of env.variables) {
      if (!item.secret) {
        variables.push(item)
        continue
      }
      // 只回传「是否已配置」这一个事实，绝不透出凭据内容（含 DSH 返回的 masked 前缀）。
      let configured = false
      try {
        const info = await ctx.credentials?.describe(credentialName(env.id, item.key))
        configured = Boolean(info?.configured)
      } catch {
        configured = false
      }
      variables.push({ ...item, value: '', ...(configured ? { masked: '已配置' } : {}) } as Environment['variables'][number])
    }
    return { ...env, variables }
  }

  const resolveEnvironment = async (env: Environment): Promise<Environment> => {
    if (!env.variables.some((item) => item.secret)) return env
    if (!ctx.credentials) throw new HttpError(503, '当前宿主未提供 credentials 服务，无法解析环境密钥')
    const variables: Environment['variables'] = []
    for (const item of env.variables) {
      if (!item.secret) {
        variables.push(item)
        continue
      }
      const resolved = await ctx.credentials.resolve(credentialName(env.id, item.key))
      if (!resolved || !resolved.value) {
        throw new HttpError(422, `环境变量 ${item.key} 的密钥未配置（环境 ${env.id}）`)
      }
      variables.push({ ...item, value: resolved.value })
    }
    return { ...env, variables }
  }

  // 敏感头、口令、JWT 与环境变量密钥统一由 ./redact.ts 脱敏。

  const presetState: { state: 'pending' | 'ok' | 'error' | 'skipped'; error: string | null } = {
    state: 'pending',
    error: null,
  }
  const toolNames: string[] = []
  let toolError: string | null = null

  const formatLlmFailure = (rawMessage: string): string => {
    const raw = rawMessage.trim()
    const lower = raw.toLowerCase()
    if (lower.includes('missingsessionid') || lower.includes('x-opencode-session')) {
      return '模型服务缺少有效会话上下文，请在宿主设置中检查模型供应商配置或切换默认模型后重试'
    }
    if (lower.includes('401') || lower.includes('403') || lower.includes('unauthorized') || lower.includes('invalid api key') || lower.includes('authentication')) {
      return '模型供应商鉴权失败，请在宿主设置中检查 API 密钥或账号登录状态'
    }
    if (lower.includes('429') || lower.includes('rate limit') || lower.includes('quota') || lower.includes('too many requests')) {
      return '模型调用频率或额度受限，请稍后重试或切换默认模型'
    }
    if (lower.includes('timeout') || lower.includes('aborted') || lower.includes('etimedout')) {
      return '模型响应超时，请稍后重试或更换响应更快的默认模型'
    }
    if (lower.includes('fetch failed') || lower.includes('econnrefused') || lower.includes('enotfound') || lower.includes('network')) {
      return '无法连接到模型服务，请检查网络连接与供应商地址配置'
    }
    if (lower.includes('500') || lower.includes('502') || lower.includes('503') || lower.includes('504') || lower.includes('overloaded')) {
      return '模型服务暂时不可用，请稍后重试或切换默认模型'
    }
    return '模型调用失败，请稍后重试或在宿主设置中切换默认模型'
  }

  /** 调用默认模型并解析 JSON：解析失败自动重试一次（追加更严格的「只输出 JSON」提示），最终错误用中文，不暴露底层英文校验信息。 */
  const callModelForJson = async <T>(options: {
    selection: { provider: string; model: string }
    system: string
    prompt: string
    temperature: number
    schema: { safeParse: (input: unknown) => { success: true; data: T } | { success: false } }
    label: string
  }): Promise<T> => {
    if (!ctx.llm) throw new HttpError(503, '当前宿主未提供 llm 服务，无法执行 AI 分析')
    const sessionId = `tp-${randomUUID()}`
    for (let attempt = 1; attempt <= 2; attempt += 1) {
      const prompt =
        attempt === 1
          ? options.prompt
          : `${options.prompt}\n\n重要：上一次输出没有解析成目标 JSON。请严格只输出一个 JSON 对象：不要 Markdown 代码围栏，不要任何解释文字，不要省略引号。`
      let text = ''
      let finish: LlmStreamChunkLike['reason'] | null = null
      try {
        const stream = ctx.llm.stream({
          provider: options.selection.provider,
          model: options.selection.model,
          system: options.system,
          messages: [{ role: 'user', content: [{ type: 'text', text: prompt }] }],
          temperature: options.temperature,
          sessionId,
        })
        for await (const chunk of stream) {
          if (chunk.type === 'text-delta' && typeof chunk.text === 'string') text += chunk.text
          if (chunk.type === 'finish') finish = chunk.reason ?? null
        }
      } catch (error) {
        const raw = error instanceof Error ? error.message : String(error)
        console.warn('[dsh-testpilot] llm stream error:', raw)
        throw new HttpError(502, formatLlmFailure(raw))
      }
      if (!finish || (finish.kind !== 'stop' && finish.kind !== 'tool-calls')) {
        const raw = finish?.failure?.message ?? finish?.kind ?? '未收到完成事件'
        console.warn('[dsh-testpilot] llm finish failure:', raw)
        throw new HttpError(502, formatLlmFailure(raw))
      }
      const parsed = options.schema.safeParse(extractJsonObject(text))
      if (parsed.success) return parsed.data
    }
    throw new HttpError(502, `模型输出无法解析为${options.label} JSON：已自动重试一次仍未得到合法结果，请稍后重试；若持续失败可更换默认模型。`)
  }

  /** 用当前默认模型做一次失败归因；只读执行证据，不修改运行记录。 */
  const analyzeRun = async (run: Run): Promise<RunAnalysis> => {
    if (!ctx.llm || !ctx.agentDefaultModel) {
      throw new HttpError(503, '当前宿主未提供 llm/agentDefaultModel 服务，无法执行失败归因')
    }
    if (!domain) throw new HttpError(503, '测试资产存储尚未就绪，请稍后重试')
    const selection = ctx.agentDefaultModel.currentSelection()
    if (!selection?.provider || !selection?.model) {
      throw new HttpError(503, '未配置默认模型，请先在 DSH 设置中选择模型后再试')
    }
    const scoped = createScopedDomain(domain, run.projectId || DEFAULT_PROJECT_ID)
    const iface = run.interfaceId ? await scoped.table<Interface>('interfaces').get(run.interfaceId) : null
    const env = run.environmentId ? await scoped.table<Environment>('environments').get(run.environmentId) : null
    const evidence = {
      runId: run.id,
      kind: run.kind,
      status: run.status,
      error: run.error,
      interface: iface ? { id: iface.id, name: iface.name, method: iface.method, path: iface.path } : null,
      environment: env ? { id: env.id, name: env.name, baseUrl: env.baseUrl } : null,
      request: run.request,
      response: run.response,
      failingAssertions: failingAssertionEvidence(run),
      steps: run.steps.map((step) => ({
        nodeId: step.nodeId,
        name: step.name,
        kind: step.kind,
        status: step.status,
        statusCode: step.statusCode,
        ms: step.ms,
        error: step.error,
        extracted: step.extracted,
      })),
      extracted: run.extracted,
    }
    const system =
      '你是一名资深软件测试工程师，负责根据真实执行证据做失败归因。只输出一个 JSON 对象，不要 Markdown 代码围栏、不要额外解释；不要臆测证据里不存在的接口、字段或数据。'
    const prompt = [
      `请分析下面这次测试运行为什么失败，并给出可执行的排查建议。`,
      `要求：`,
      `1. cause：失败三因归类，只能是 "case"（用例/断言本身写错）、"env"（环境、数据、网络、配置问题）、"product"（被测系统缺陷）；`,
      `2. summary：一句话概括失败现象；`,
      `3. rootCause：最可能的根因，必须引用证据，无法确定时明确写「证据不足」；`,
      `4. evidence：逐条引用关键证据（请求、响应、断言差异、步骤状态），不要编造；`,
      `5. suggestions：1-4 条下一步动作，不得建议降低或删除断言；`,
      `6. 只输出 JSON：{"cause":"case|env|product","summary":"...","rootCause":"...","evidence":["..."],"suggestions":["..."]}`,
      ``,
      `执行证据：`,
      JSON.stringify(evidence, null, 2),
    ].join('\n')

    const data = await callModelForJson({
      selection: { provider: selection.provider, model: selection.model },
      system,
      prompt,
      temperature: 0,
      schema: runAnalysisSchema.omit({ model: true, at: true }),
      label: '归因',
    })
    return { ...data, model: `${selection.provider}/${selection.model}`, at: nowIso() }
  }

  /** #102：解析本次生成要应用的团队用例规范（显式优先，其次当前工作区已确认的最新版本）。 */
  const resolveTeamCaseSpec = async (
    workspaceId: string,
    requestedId?: string,
  ): Promise<{ spec: CaseSpec; from: 'requested' | 'latest' } | null> => {
    if (!domain) return null
    const scoped = createScopedDomain(domain, workspaceId)
    const specTable = scoped.table<CaseSpec>('casespecs')
    if (requestedId) {
      const found = await specTable.get(requestedId)
      if (!found || found.projectId !== workspaceId) throw new HttpError(422, `用例规范 ${requestedId} 不存在`)
      if (found.status !== 'confirmed') throw new HttpError(422, `用例规范 ${requestedId} 尚未确认，不能用于生成`)
      return { spec: found, from: 'requested' }
    }
    const all = await collect(specTable)
    const latest = all.filter((item) => item.status === 'confirmed').sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0]
    return latest ? { spec: latest, from: 'latest' } : null
  }

  /** #112：确定性推导团队规范实际覆盖的字段键（rule 或 sample 非空即视为覆盖），其余字段按内置规范兜底。 */
  const generateCasesForInterface = async (
    iface: Interface,
    input: { count?: number; focus?: string; caseSpecId?: string },
    workspaceId: string = DEFAULT_PROJECT_ID,
  ): Promise<{ created: TestCase[]; model: string; notes: string | null }> => {
    if (!ctx.llm || !ctx.agentDefaultModel) {
      throw new HttpError(503, '当前宿主未提供 llm/agentDefaultModel 服务，无法生成测试用例')
    }
    const teamSpec = await resolveTeamCaseSpec(workspaceId, input.caseSpecId)
    if (!domain) throw new HttpError(503, '测试资产存储尚未就绪，请稍后重试')
    const scoped = createScopedDomain(domain, workspaceId)
    const caseTable = scoped.table<TestCase>('cases')
    const selection = ctx.agentDefaultModel.currentSelection()
    if (!selection?.provider || !selection?.model) {
      throw new HttpError(503, '未配置默认模型，请先在 DSH 设置中选择模型后再试')
    }
    const count = input.count ?? 3
    const definition = {
      id: iface.id,
      name: iface.name,
      method: iface.method,
      path: iface.path,
      module: iface.module || null,
      summary: iface.summary || null,
      headers: iface.headers,
      params: iface.params,
      responseFields: iface.responseFields,
      existingAssertions: iface.assertions,
    }
    const system =
      '你是一名资深软件测试工程师，负责根据接口定义生成测试用例草稿。只输出一个 JSON 对象，不要 Markdown 代码围栏、不要额外解释；不要编造接口定义里不存在的路径、参数或字段。'
    const prompt = [
      `请为下面这个接口设计 ${count} 条高价值测试用例，覆盖正常、边界与异常场景。`,
      `要求：`,
      `1. 每条用例 title 用中文、以「验证」或「请求」开头，一语说明场景与预期；`,
      `2. priority 取 P0/P1/P2/P3；kind 取 api；`,
      `3. steps 为可执行步骤数组（每条一句话，含请求参数与预期结果），2-8 步；`,
      `4. 中文输出；不要重复覆盖同一场景；`,
      `5. 只输出 JSON：{"cases":[{"title":"...","priority":"P1","kind":"api","steps":["..."],"summary":"..."}],"notes":"可选说明"}`,
      input.focus ? `额外关注点：${input.focus}` : '',
      teamSpec ? `` : '',
      ...(teamSpec ? caseSpecPromptLines(teamSpec.spec) : ['团队用例规范：当前工作区未配置已确认的规范，按内置规范生成。']),
      ``,
      `接口定义：`,
      JSON.stringify(definition, null, 2),
    ]
      .filter((line) => line !== '')
      .join('\n')

    const data = await callModelForJson({
      selection: { provider: selection.provider, model: selection.model },
      system,
      prompt,
      temperature: 0.3,
      schema: generatedCasesSchema,
      label: '用例',
    })
    const created: TestCase[] = []
    for (const item of data.cases.slice(0, count)) {
      const at = nowIso()
      const id = await nextEntityId(domain, DEFAULT_PROJECT_ID, 'case')
      const testCase: TestCase = {
        id,
        projectId: workspaceId,
        testPointId: null,
        moduleId: null,
        interfaceId: iface.id,
        scenarioId: null,
        caseSpecId: teamSpec?.spec.id ?? null,
        caseSpecVersion: teamSpec?.spec.version ?? 0,
        caseSpecCoveredFields: coveredCaseSpecFields(teamSpec?.spec),
        title: item.title,
        kind: 'api',
        priority: item.priority ?? 'P2',
        steps: item.steps,
        status: 'draft',
        review: 'pending',
        createdAt: at,
        updatedAt: at,
        createdBy: 'ai',
      }
      await caseTable.put(id, testCase)
      created.push(testCase)
    }
    return { created, model: `${selection.provider}/${selection.model}`, notes: data.notes ?? null }
  }

  /** 根据节点流步骤用当前默认模型生成端到端用例草稿（只写 draft，回链 scenarioId，ADR-0023）。 */
  const generateCasesForScenario = async (
    scenario: Scenario,
    input: { count?: number; focus?: string; caseSpecId?: string },
    workspaceId: string = DEFAULT_PROJECT_ID,
  ): Promise<{ created: TestCase[]; model: string; notes: string | null }> => {
    if (!ctx.llm || !ctx.agentDefaultModel) {
      throw new HttpError(503, '当前宿主未提供 llm/agentDefaultModel 服务，无法生成测试用例')
    }
    if (!domain) throw new HttpError(503, '测试资产存储尚未就绪，请稍后重试')
    const teamSpec = await resolveTeamCaseSpec(workspaceId, input.caseSpecId)
    const scoped = createScopedDomain(domain, workspaceId)
    const interfaceTable = scoped.table<Interface>('interfaces')
    const caseTable = scoped.table<TestCase>('cases')
    const selection = ctx.agentDefaultModel.currentSelection()
    if (!selection?.provider || !selection?.model) {
      throw new HttpError(503, '未配置默认模型，请先在 DSH 设置中选择模型后再试')
    }
    const count = input.count ?? 3
    const evidenceSteps: Array<Record<string, unknown>> = []
    for (const step of scenario.steps) {
      const iface = step.interfaceId ? await Promise.resolve(interfaceTable.get(step.interfaceId)) : null
      evidenceSteps.push({
        nodeId: step.nodeId,
        name: step.name,
        kind: step.kind,
        waitMs: step.waitMs ?? null,
        interface: iface
          ? { id: iface.id, name: iface.name, method: iface.method, path: iface.path, module: iface.module || null, assertions: iface.assertions }
          : null,
        assertions: step.assertions ?? [],
        extracts: step.extracts ?? [],
      })
    }
    const definition = { id: scenario.id, name: scenario.name, description: scenario.description || null, steps: evidenceSteps }
    const system =
      '你是一名资深软件测试工程师，负责根据业务流程（节点流）生成端到端测试用例草稿。只输出一个 JSON 对象，不要 Markdown 代码围栏、不要额外解释；不要编造流程里不存在的接口、参数或字段。'
    const prompt = [
      `请为下面这个业务流程设计 ${count} 条端到端测试用例，覆盖主流程、失败中断与边界条件。`,
      `要求：`,
      `1. 每条用例 title 用中文、以「验证」或「流程」开头，说明流程目标与预期；`,
      `2. priority 取 P0/P1/P2/P3；kind 取 api；`,
      `3. steps 为可执行步骤数组（按节点顺序，每条一句话，含请求与预期结果），2-10 步；`,
      `4. 中文输出；用例之间不要重复同一流程；`,
      `5. 只输出 JSON：{"cases":[{"title":"...","priority":"P1","kind":"api","steps":["..."],"summary":"..."}],"notes":"可选说明"}`,
      input.focus ? `额外关注点：${input.focus}` : '',
      ``,
      `业务流程定义：`,
      JSON.stringify(definition, null, 2),
    ]
      .filter((line) => line !== '')
      .join('\n')

    const data = await callModelForJson({
      selection: { provider: selection.provider, model: selection.model },
      system,
      prompt,
      temperature: 0.3,
      schema: generatedCasesSchema,
      label: '用例',
    })
    const created: TestCase[] = []
    for (const item of data.cases.slice(0, count)) {
      const at = nowIso()
      const id = await nextEntityId(domain, DEFAULT_PROJECT_ID, 'case')
      const testCase: TestCase = {
        id,
        projectId: workspaceId,
        testPointId: null,
        moduleId: null,
        interfaceId: null,
        scenarioId: scenario.id,
        caseSpecId: teamSpec?.spec.id ?? null,
        caseSpecVersion: teamSpec?.spec.version ?? 0,
        caseSpecCoveredFields: coveredCaseSpecFields(teamSpec?.spec),
        title: item.title,
        kind: 'api',
        priority: item.priority ?? 'P2',
        steps: item.steps,
        status: 'draft',
        review: 'pending',
        createdAt: at,
        updatedAt: at,
        createdBy: 'ai',
      }
      await caseTable.put(id, testCase)
      created.push(testCase)
    }
    return { created, model: `${selection.provider}/${selection.model}`, notes: data.notes ?? null }
  }

  /** 合并节点流绑定的测试夹具步骤：前置步骤在前（P1…），后置清理步骤返回于 teardownSteps（T1…，在 finally 中执行）。 */
  const scenarioWithFixture = async (
    scenario: Scenario,
    workspaceId: string = scenario.projectId || DEFAULT_PROJECT_ID,
  ): Promise<{ scenario: Scenario; teardownSteps: ScenarioStep[] }> => {
    if (!scenario.fixtureId || !domain) return { scenario, teardownSteps: [] }
    const fixture = (await createScopedDomain(domain, workspaceId).table<Fixture>('fixtures').get(scenario.fixtureId)) ?? null
    if (!fixture) return { scenario, teardownSteps: [] }
    const fixtureSteps: ScenarioStep[] = fixture.steps.map((step, index) => ({
      ...step,
      nodeId: `P${index + 1}`,
      name: step.name.startsWith('夹具') ? step.name : `夹具·${step.name}`,
    }))
    const teardownSteps: ScenarioStep[] = (fixture.afterSteps ?? []).map((step, index) => ({
      ...step,
      nodeId: `T${index + 1}`,
      name: step.name.startsWith('清理') ? step.name : `清理·${step.name}`,
    }))
    return {
      scenario: fixtureSteps.length > 0 ? { ...scenario, steps: [...fixtureSteps, ...scenario.steps] } : scenario,
      teardownSteps,
    }
  }

  /** 同步执行一条节点流并落 Run 记录（场景执行与「生成并运行」共用，统一脱敏）。 */
  const executeScenarioAndRecord = async (
    scenario: Scenario,
    env: Environment,
    input: { variables?: Record<string, string>; timeoutMs?: number; stopAfterStep?: number; dataRow?: { name: string; index: number } },
    workspaceId: string = DEFAULT_PROJECT_ID,
  ): Promise<{ run: Run; result: Awaited<ReturnType<typeof executeScenario>> }> => {
    if (!domain) throw new HttpError(503, '测试资产存储尚未就绪，请稍后重试')
    const scoped = createScopedDomain(domain, workspaceId)
    const interfaceTable = scoped.table<Interface>('interfaces')
    const runTable = scoped.table<Run>('runs')
    const envSecrets = env.variables.filter((item) => item.secret).map((item) => item.value)
    const startedAt = nowIso()
    const { scenario: effective, teardownSteps } = await scenarioWithFixture(scenario, workspaceId)
    const prefixCount = effective.steps.length - scenario.steps.length
    const adjustedStopAfter =
      typeof input.stopAfterStep === 'number' ? input.stopAfterStep + prefixCount : undefined
    const outcome = await executeScenario({
      scenario: effective,
      environment: env,
      lookupInterface: (key) => Promise.resolve(interfaceTable.get(key)).then((v) => v ?? null),
      variables: input.variables,
      timeoutMs: input.timeoutMs,
      teardownSteps,
      stopAfterStep: adjustedStopAfter,
    })
    const finishedAt = nowIso()
    const runId = await nextEntityId(domain, DEFAULT_PROJECT_ID, 'run')
    const artifactRoot = await resolveArtifactPaths(workspaceId)
      .then((paths) => paths.root)
      .catch(() => artifactsRoot())
    const run: Run = {
      id: runId,
      projectId: workspaceId,
      kind: 'scenario',
      artifactsDir: artifactRoot,
      interfaceId: null,
      environmentId: env.id,
      dataRow: input.dataRow ?? null,
      request: { method: 'GET', url: `scenario://${scenario.id}`, headers: {}, body: null },
      response: null,
      assertions: [],
      extracted: redactExtracted(outcome.extracted, envSecrets),
      steps: redactRunSteps(outcome.steps, envSecrets),
      artifacts: [],
      defectId: null,
      analysis: null,
      status: outcome.status,
      error: redactText(outcome.error, envSecrets),
      startedAt,
      finishedAt,
      createdAt: startedAt,
      updatedAt: finishedAt,
      createdBy: 'human',
    }
    await runTable.put(runId, run)
    try {
      await writeRunLog(artifactRoot, runId, run)
    } catch {
      /* 产物目录不可写时保持运行结果可用 */
    }
    return {
      run,
      result: {
        ...outcome,
        steps: run.steps,
        extracted: run.extracted,
        error: run.error,
      },
    }
  }

  /** 写一条审计日志（只读展示用；写失败不影响主流程）。 */
  const writeAudit = async (action: string, target: string, detail = ''): Promise<void> => {
    if (!domain) return
    try {
      const at = nowIso()
      const id = `AUD-${Date.now()}-${randomBytes(3).toString('hex')}`
      await domain.table<AuditLogRecord>('auditlogs').put(id, { id, at, action, target, detail })
    } catch {
      // 审计是旁路，失败不阻断业务动作。
    }
  }

  const tableOf = <T>(tableName: string): KvTable<T> => {
    if (!domain) throw new HttpError(503, '测试资产存储尚未就绪')
    return domain.table<T>(tableName)
  }

  interface ConsistencyReport {
    at: string
    trigger: 'startup' | 'scheduled' | 'manual'
    cleanedMappings: number
    prunedSuiteRefs: number
    updatedSuites: number
    disabledPlans: number
    checkedSuites: number
    checkedPlans: number
    reconciledRuns: number
  }

  let lastConsistencyReport: ConsistencyReport | null = null

  /**
   * 一致性巡检：清理悬空依赖映射，并修剪套件/计划中指向已删除资产的引用，
   * 同时对悬挂的 queued/running 运行记录执行对账回收（#154）。
   * 手动触发与启动/每 6 小时定时执行共用同一实现。
   */
  const runConsistencyAudit = async (trigger: ConsistencyReport['trigger']): Promise<ConsistencyReport> => {
    const at = nowIso()
    const report: ConsistencyReport = {
      at,
      trigger,
      cleanedMappings: 0,
      prunedSuiteRefs: 0,
      updatedSuites: 0,
      disabledPlans: 0,
      checkedSuites: 0,
      checkedPlans: 0,
      reconciledRuns: 0,
    }
    const interfaces = tableOf<Interface>('interfaces')
    const mappingTable = tableOf<DependencyMappingRecord>('dependencymaps')
    for (const mapping of await collect(mappingTable)) {
      const [source, target] = await Promise.all([interfaces.get(mapping.sourceInterfaceId), interfaces.get(mapping.targetInterfaceId)])
      if (!source || !target) {
        await mappingTable.delete?.(mapping.id)
        report.cleanedMappings += 1
      }
    }

    const [scenarioIds, webScriptIds, appScriptIds, suiteIds, environmentIds] = await Promise.all([
      collect(tableOf<Scenario>('scenarios')).then((rows) => new Set(rows.map((item) => item.id))),
      collect(tableOf<WebScript>('webscripts')).then((rows) => new Set(rows.map((item) => item.id))),
      collect(tableOf<AppScript>('appscripts')).then((rows) => new Set(rows.map((item) => item.id))),
      collect(tableOf<Suite>('suites')).then((rows) => new Set(rows.map((item) => item.id))),
      collect(tableOf<Environment>('environments')).then((rows) => new Set(rows.map((item) => item.id))),
    ])

    const suites = tableOf<Suite>('suites')
    for (const suite of await collect(suites)) {
      report.checkedSuites += 1
      const nextScenarioIds = suite.scenarioIds.filter((id) => scenarioIds.has(id))
      const nextWebScriptIds = suite.webScriptIds.filter((id) => webScriptIds.has(id))
      const nextAppScriptIds = suite.appScriptIds.filter((id) => appScriptIds.has(id))
      const pruned = suite.scenarioIds.length + suite.webScriptIds.length + suite.appScriptIds.length - nextScenarioIds.length - nextWebScriptIds.length - nextAppScriptIds.length
      if (pruned > 0) {
        report.prunedSuiteRefs += pruned
        report.updatedSuites += 1
        await suites.put(suite.id, {
          ...suite,
          scenarioIds: nextScenarioIds,
          webScriptIds: nextWebScriptIds,
          appScriptIds: nextAppScriptIds,
          updatedAt: at,
        })
      }
    }

    const plans = tableOf<Plan>('plans')
    for (const plan of await collect(plans)) {
      report.checkedPlans += 1
      const missingSuite = Boolean(plan.suiteId && !suiteIds.has(plan.suiteId))
      const missingEnvironment = Boolean(plan.environmentId && !environmentIds.has(plan.environmentId))
      if (!missingSuite && !missingEnvironment) continue
      report.disabledPlans += 1
      await plans.put(plan.id, {
        ...plan,
        suiteId: missingSuite ? null : plan.suiteId,
        environmentId: missingEnvironment ? null : plan.environmentId,
        enabled: false,
        lastError: missingSuite
          ? `关联套件不存在：${plan.suiteId}`
          : `关联测试环境不存在：${plan.environmentId}`,
        updatedAt: at,
      })
    }

    const runsTable = tableOf<Run>('runs')
    const nowMs = Date.now()
    for (const run of await collect(runsTable)) {
      if (run.status === 'queued' || run.status === 'running') {
        if (activeRuns.has(run.id)) continue
        const lastBeatMs = Date.parse(run.heartbeatAt || run.updatedAt || run.startedAt || run.createdAt)
        const expired = trigger === 'startup' || !Number.isFinite(lastBeatMs) || nowMs - lastBeatMs > RUN_LEASE_MS
        if (!expired) continue
        await runsTable.put(run.id, {
          ...run,
          status: 'error',
          error: '宿主重启导致中断',
          interruptedReason: trigger === 'startup' ? 'host_restart' : 'lease_expired',
          finishedAt: at,
          updatedAt: at,
        })
        report.reconciledRuns += 1
      } else if (isRunTerminalStatus(run.status) && !run.finishedAt) {
        await runsTable.put(run.id, {
          ...run,
          finishedAt: run.updatedAt || at,
        })
        report.reconciledRuns += 1
      }
    }

    lastConsistencyReport = report
    return report
  }

  /**
   * #113 变量注入与请求校验：压测场景的 URL、请求头与请求体支持 {{变量}}，
   * 变量值来自场景绑定的测试环境（密钥由 DSH credentials 在运行时解析，不落库）。
   */
  const PERF_HEADER_NAME_RE = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/
  const PERF_PLACEHOLDER_RE = /\{\{\s*([A-Za-z_][A-Za-z0-9_]{0,40})\s*\}\}/

  /** 用环境变量替换 {{name}}；未定义的占位符原样保留（可能由压测数据集在引擎层替换）。 */
  const applyEnvironmentVariables = (template: string, variables: Record<string, string>): string =>
    template.replace(/\{\{\s*([A-Za-z_][A-Za-z0-9_]{0,40})\s*\}\}/g, (raw, name: string) => (variables[name] === undefined ? raw : variables[name]))

  /** 收集文本里仍未解析的占位符名称（去重，保持出现顺序）。 */
  const collectUnresolvedPlaceholders = (texts: string[]): string[] => {
    const names = new Set<string>()
    for (const text of texts) {
      for (const match of text.matchAll(/\{\{\s*([A-Za-z_][A-Za-z0-9_]{0,40})\s*\}\}/g)) names.add(match[1] as string)
    }
    return [...names]
  }

  /** 校验请求头（#113）：数量/名称/长度/换行；敏感头默认要求引用变量占位符，避免明文保存。 */
  const validatePerfHeaders = (
    headers: Record<string, string>,
    options: { requirePlaceholderForSensitive?: boolean } = {},
  ): void => {
    const entries = Object.entries(headers)
    if (entries.length > 30) throw new HttpError(422, '自定义请求头最多 30 个')
    for (const [name, value] of entries) {
      const key = name.trim()
      if (!key) throw new HttpError(422, '请求头名称不能为空')
      if (key.length > 100) throw new HttpError(422, '请求头名称不能超过 100 个字符')
      if (!PERF_HEADER_NAME_RE.test(key)) throw new HttpError(422, `请求头名称不合法：${key}`)
      if (value.length > 2000) throw new HttpError(422, `请求头 ${key} 的值不能超过 2000 个字符`)
      if (/[\r\n]/.test(value)) throw new HttpError(422, `请求头 ${key} 的值不能包含换行符`)
      if (options.requirePlaceholderForSensitive !== false && SENSITIVE_HEADERS.has(key.toLowerCase()) && !PERF_PLACEHOLDER_RE.test(value)) {
        throw new HttpError(422, `敏感请求头 ${key} 需用变量占位符（如 {{token}}）引用环境变量，避免明文保存`)
      }
    }
  }

  /** 校验请求体（#113）：GET/HEAD 不允许带体；声明 JSON 时体必须是合法 JSON（占位符按 null 预校验）。 */
  const validatePerfBody = (httpMethod: string, body: string | null, headers: Record<string, string>): void => {
    if (!body || body.trim() === '') return
    if (httpMethod === 'GET' || httpMethod === 'HEAD') throw new HttpError(422, `${httpMethod} 请求不能携带请求体`)
    if (body.length > 200_000) throw new HttpError(422, '请求体不能超过 200000 个字符')
    const contentType = (Object.entries(headers).find(([key]) => key.toLowerCase() === 'content-type')?.[1] ?? '').toLowerCase()
    if (!contentType.includes('json')) return
    try {
      JSON.parse(body.replace(/\{\{\s*[A-Za-z_][A-Za-z0-9_]{0,40}\s*\}\}/g, 'null'))
    } catch {
      throw new HttpError(422, '请求体不是合法 JSON')
    }
  }

  /** 场景绑定的变量注入环境必须存在（#113）。 */
  const assertPerfEnvironment = async (environmentId: string | null | undefined): Promise<void> => {
    if (!environmentId) return
    const env = (await tableOf<Environment>('environments').get(environmentId)) ?? null
    if (!env) throw new HttpError(422, `变量注入环境不存在：${environmentId}`)
  }

  /**
   * 执行一个压测场景并落 RUN 记录（v1.13 抽出）：手动压测路由与压测计划调度共用同一实现。
   * 场景绑定数据集时按行轮换替换 {{变量}}；每一行拼出的 URL 都会先做回环/白名单校验。
   */
  const runPerfScenarioShared = async (
    scenario: PerfScenario,
    workspaceId: string = DEFAULT_PROJECT_ID,
    signal?: AbortSignal,
    existingRunId?: string,
  ): Promise<{ run: Run; result: PerfResult }> => {
    if (!domain) throw new HttpError(503, '测试资产存储尚未就绪')
    const scoped = createScopedDomain(domain, workspaceId)
    let rows: Array<Record<string, string>> = []
    if (scenario.datasetId) {
      const dataset = (await scoped.table<PerfDataset>('perfdatasets').get(scenario.datasetId)) ?? null
      if (!dataset) throw new HttpError(404, `压测数据集不存在：${scenario.datasetId}`)
      rows = dataset.rows
    }
    const secrets: string[] = []
    let variables: Record<string, string> = {}
    if (scenario.environmentId) {
      const stored = (await scoped.table<Environment>('environments').get(scenario.environmentId)) ?? null
      if (!stored) throw new HttpError(404, `压测场景绑定的环境不存在：${scenario.environmentId}`)
      const env = await resolveEnvironment(stored)
      variables = Object.fromEntries(env.variables.map((item) => [item.key, item.value]))
      for (const item of env.variables) if (item.secret && item.value) secrets.push(item.value)
    }
    const url = applyEnvironmentVariables(scenario.url, variables)
    const headers: Record<string, string> = {}
    for (const [key, value] of Object.entries(scenario.headers)) headers[key] = applyEnvironmentVariables(value, variables)
    const body = scenario.body ? applyEnvironmentVariables(scenario.body, variables) : null
    validatePerfHeaders(headers, { requirePlaceholderForSensitive: false })
    validatePerfBody(scenario.method, body, headers)
    if (rows.length === 0) {
      const unresolved = collectUnresolvedPlaceholders([url, ...Object.values(headers), body ?? ''])
      if (unresolved.length > 0) {
        throw new HttpError(422, `变量未解析：${unresolved.join('、')}；请为场景绑定环境并补充变量，或绑定压测数据集提供取值`)
      }
    }
    const startedAt = nowIso()
    let outcome: { perf: PerfResult; canceled?: boolean }
    try {
      outcome = await runPerf(
        {
          method: scenario.method,
          url,
          headers,
          body,
          vus: scenario.vus,
          durationSec: scenario.durationSec,
          rows,
        },
        signal,
        existingRunId
          ? (partial, elapsedMs) => {
              emitRunEvent(existingRunId, { type: 'perf', runId: existingRunId, perf: partial, elapsedMs, at: nowIso() })
            }
          : undefined,
      )
    } catch (error) {
      throw new HttpError(422, error instanceof Error ? error.message : '压测执行失败')
    }
    const perf: PerfResult = { ...outcome.perf, injectedHeaders: Object.keys(headers) }
    const redactedPerfErrors: Record<string, number> = {}
    for (const [key, count] of Object.entries(perf.errors)) redactedPerfErrors[redactText(key, secrets) ?? key] = count
    perf.errors = redactedPerfErrors
    perf.scenarioId = scenario.id
    const finishedAt = nowIso()
    const runId = existingRunId ?? (await nextEntityId(domain, DEFAULT_PROJECT_ID, 'run'))
    const artifactRoot = await resolveArtifactPaths(workspaceId)
      .then((paths) => paths.root)
      .catch(() => artifactsRoot())
    const { comparePerfMetrics, evaluatePerfSla, resolveEffectiveSla } = await import('../shared/perf-sla.js')
    const baselinesTable = tableOf<import('../shared/entities.js').PerfBaseline>('perfbaselines')
    let activeBaseline: import('../shared/entities.js').PerfBaseline | undefined
    for await (const [, b] of baselinesTable.entries()) {
      if (b.scenarioId === scenario.id && (b.environmentId ?? null) === (scenario.environmentId ?? null)) {
        activeBaseline = b
        break
      }
    }
    const baseRun = activeBaseline ? await tableOf<Run>('runs').get(activeBaseline.runId) : undefined
    const effSla = resolveEffectiveSla(scenario.sla)
    const baselineDiff =
      baseRun?.perf ? comparePerfMetrics(perf, baseRun.perf, effSla.degradeThresholdPct, false) : null
    const slaViolations = evaluatePerfSla(perf, scenario.sla, baselineDiff)
    const status: Run['status'] = outcome.canceled
      ? 'canceled'
      : perf.total === 0
        ? 'error'
        : slaViolations.length > 0
          ? 'failed'
          : scenario.sla
            ? 'passed'
            : perf.failed === 0
              ? 'passed'
              : 'failed'
    const run: Run = {
      id: runId,
      projectId: workspaceId,
      kind: 'perf',
      artifactsDir: artifactRoot,
      interfaceId: null,
      environmentId: scenario.environmentId,
      dataRow: null,
      request: {
        method: scenario.method,
        url: redactText(url, secrets) ?? url,
        headers: redactHeaders(headers, secrets),
        body: redactText(body, secrets),
      },
      response: null,
      assertions: [],
      extracted: {},
      steps: [],
      artifacts: [],
      defectId: null,
      analysis: null,
      perf,
      status,
      error: outcome.canceled
        ? '压测已取消'
        : perf.total === 0
          ? '压测未发出任何请求'
          : slaViolations.length > 0
            ? slaViolations.join('；')
            : null,
      startedAt,
      finishedAt,
      createdAt: startedAt,
      updatedAt: finishedAt,
      createdBy: 'human',
    }
    await scoped.table<Run>('runs').put(runId, run)
    try {
      await writeRunLog(artifactRoot, runId, run)
    } catch {
      /* 产物目录不可写时保持运行结果可用 */
    }
    return { run, result: perf }
  }

  const runSuiteScenariosShared = async (
    scenarioIds: string[],
    environmentId: string,
    variables: Record<string, string> | undefined,
    timeoutMs: number | undefined,
    workspaceId: string,
  ): Promise<Array<{ scenarioId: string; runId: string; status: string }>> => {
    if (!environmentId) throw new HttpError(400, '执行套件需要提供环境 environmentId')
    const env = (await tableOf<Environment>('environments').get(environmentId)) ?? null
    if (!env) throw new HttpError(404, `测试环境不存在：${environmentId}`)
    const resolved = await resolveEnvironment(env)
    const results: Array<{ scenarioId: string; runId: string; status: string }> = []
    for (const scenarioId of scenarioIds) {
      const scenario = (await tableOf<Scenario>('scenarios').get(scenarioId)) ?? null
      if (!scenario) throw new HttpError(404, `节点流不存在：${scenarioId}`)
      const executed = await executeScenarioAndRecord(scenario, resolved, { variables, timeoutMs }, workspaceId)
      results.push({ scenarioId, runId: executed.run.id, status: executed.run.status })
    }
    return results
  }

  /** Web 脚本套件的执行入口：逐个调用本机 webscript execute 路由，保证与单品执行同一套证据链。 */
  const runSuiteWebScriptsShared = async (
    webScriptIds: string[],
    environmentId: string,
    variables: Record<string, string> | undefined,
    timeoutMs: number | undefined,
    workspaceId: string,
  ): Promise<Array<{ scriptId: string; runId: string; status: string }>> => {
    if (!environmentId) throw new HttpError(400, '执行 Web 套件需要提供环境 environmentId')
    const base = origin()
    if (!base) throw new HttpError(503, '宿主服务地址尚未就绪，稍后重试')
    const results: Array<{ scriptId: string; runId: string; status: string }> = []
    for (const scriptId of webScriptIds) {
      const response = await fetch(`${base}/tp/api/webscripts/${encodeURIComponent(scriptId)}/execute`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-tp-token': token,
          // 套件批量执行同样按套件所属工作区透传，避免内部请求落回默认工作区导致 404。
          ...(workspaceId ? { 'x-tp-workspace': workspaceId } : {}),
        },
        body: JSON.stringify({ environmentId, variables, timeoutMs }),
      })
      const data = (await response.json().catch(() => ({}))) as { error?: string; run?: Run }
      if (!response.ok || !data.run) {
        throw new HttpError(response.status >= 400 ? response.status : 502, data.error ?? 'Web 用例执行失败')
      }
      results.push({ scriptId, runId: data.run.id, status: data.run.status })
    }
    return results
  }

    /* ---------------- 执行计划调度（v1.2.1）：进程内定时触发 ---------------- */

    const planTimers = new Map<string, ReturnType<typeof setTimeout>>()
    const MAX_PLAN_TIMER_DELAY = 24 * 60 * 60 * 1000

    const planScheduleError = (plan: Plan): string | null => {
      if (!plan.enabled) return null
      if (!plan.suiteId) return '尚未绑定测试套件'
      if (!plan.environmentId) return '尚未选择执行环境'
      try {
        cronNext(plan.cron)
        return null
      } catch (error) {
        return errorText(error)
      }
    }

    const planNextRunAt = (plan: Plan): Date | null => {
      if (!plan.enabled) return null
      if (planScheduleError(plan)) return null
      try {
        return cronNext(plan.cron)
      } catch {
        return null
      }
    }

    const clearPlanTimer = (planId: string): void => {
      const timer = planTimers.get(planId)
      if (timer) {
        clearTimeout(timer)
        planTimers.delete(planId)
      }
    }

    const schedulePlan = (plan: Plan): void => {
      clearPlanTimer(plan.id)
      const nextAt = planNextRunAt(plan)
      if (!nextAt) return
      const targetAtMs = nextAt.getTime()
      const delay = Math.max(1_000, Math.min(targetAtMs - Date.now(), MAX_PLAN_TIMER_DELAY))
      const timer = setTimeout(() => {
        void tickPlan(plan.id, targetAtMs)
      }, delay)
      timer.unref?.()
      planTimers.set(plan.id, timer)
    }

    const tickPlan = async (planId: string, targetAtMs: number): Promise<void> => {
      planTimers.delete(planId)
      try {
        const plan = (await tableOf<Plan>('plans').get(planId)) ?? null
        if (!plan || !plan.enabled) return
        const error = planScheduleError(plan)
        if (error) {
          await tableOf<Plan>('plans').put(planId, { ...plan, lastError: error, updatedAt: nowIso() })
          return
        }
        if (Date.now() + 2_000 < targetAtMs) {
          schedulePlan(plan)
          return
        }
        try {
          const suite = plan.suiteId ? (await tableOf<Suite>('suites').get(plan.suiteId)) ?? null : null
          if (!suite) throw new HttpError(422, `测试套件不存在：${plan.suiteId}？`)
          let lastRunId: string | null = null
          if (suite.kind === 'web') {
            if (suite.webScriptIds.length === 0) throw new HttpError(422, '绑定的测试套件还没有 Web 用例')
            if (!plan.environmentId) throw new HttpError(422, 'Web 套件计划需要绑定测试环境')
            const webResults = await runSuiteWebScriptsShared(suite.webScriptIds, plan.environmentId, undefined, undefined, suite.projectId)
            lastRunId = webResults.at(-1)?.runId ?? null
          } else {
            if (suite.scenarioIds.length === 0) throw new HttpError(422, '绑定的测试套件还没有节点流')
            const results = await runSuiteScenariosShared(suite.scenarioIds, plan.environmentId as string, undefined, undefined, suite.projectId)
            lastRunId = results.at(-1)?.runId ?? null
          }
          await tableOf<Plan>('plans').put(planId, {
            ...plan,
            lastRunId,
            lastRunAt: nowIso(),
            lastError: null,
            updatedAt: nowIso(),
          })
        } catch (tickError) {
          await tableOf<Plan>('plans').put(planId, {
            ...plan,
            lastRunAt: nowIso(),
            lastError: errorText(tickError),
            updatedAt: nowIso(),
          })
        }
        const fresh = (await tableOf<Plan>('plans').get(planId)) ?? null
        if (fresh) schedulePlan(fresh)
      } catch (outerError) {
        console.warn('[testpilot] tickPlan 调度异常:', errorText(outerError))
      }
    }

    const startScheduler = async (): Promise<void> => {
      schedulerInfo = () => ({ scheduledTimers: planTimers.size + perfPlanTimers.size })
      if (!domain) return
      for (const plan of await collect(tableOf<Plan>('plans'))) {
        if (plan.enabled) schedulePlan(plan)
      }
      for (const plan of await collect(tableOf<PerfPlan>('perfplans'))) {
        if (plan.enabled) schedulePerfPlan(plan)
      }
    }

    /* ---------------- 压测计划调度（v1.13）：cron 到点执行压测场景 ---------------- */

    const perfPlanTimers = new Map<string, ReturnType<typeof setTimeout>>()

    const perfPlanScheduleError = (plan: PerfPlan): string | null => {
      if (!plan.enabled) return null
      if (!plan.scenarioId) return '尚未绑定压测场景'
      try {
        cronNext(plan.cron)
        return null
      } catch (error) {
        return errorText(error)
      }
    }

    const perfPlanNextRunAt = (plan: PerfPlan): Date | null => {
      if (!plan.enabled) return null
      if (perfPlanScheduleError(plan)) return null
      try {
        return cronNext(plan.cron)
      } catch {
        return null
      }
    }

    const clearPerfPlanTimer = (planId: string): void => {
      const timer = perfPlanTimers.get(planId)
      if (timer) {
        clearTimeout(timer)
        perfPlanTimers.delete(planId)
      }
    }

    const schedulePerfPlan = (plan: PerfPlan): void => {
      clearPerfPlanTimer(plan.id)
      const nextAt = perfPlanNextRunAt(plan)
      if (!nextAt) return
      const targetAtMs = nextAt.getTime()
      const delay = Math.max(1_000, Math.min(targetAtMs - Date.now(), MAX_PLAN_TIMER_DELAY))
      const timer = setTimeout(() => {
        void tickPerfPlan(plan.id, targetAtMs)
      }, delay)
      timer.unref?.()
      perfPlanTimers.set(plan.id, timer)
    }

    const tickPerfPlan = async (planId: string, targetAtMs: number): Promise<void> => {
      perfPlanTimers.delete(planId)
      try {
        const plan = (await tableOf<PerfPlan>('perfplans').get(planId)) ?? null
        if (!plan || !plan.enabled) return
        const error = perfPlanScheduleError(plan)
        if (error) {
          await tableOf<PerfPlan>('perfplans').put(planId, { ...plan, lastError: error, updatedAt: nowIso() })
          return
        }
        if (Date.now() + 2_000 < targetAtMs) {
          schedulePerfPlan(plan)
          return
        }
        try {
          const scenario = (await tableOf<PerfScenario>('perfscenarios').get(plan.scenarioId)) ?? null
          if (!scenario) throw new HttpError(422, `压测场景不存在：${plan.scenarioId}`)
          if (scenario.status === 'draft') throw new HttpError(422, `压测场景 ${scenario.id} 为草稿，确认后才能执行计划`)
          const executed = await runPerfScenarioShared(scenario, plan.projectId || DEFAULT_PROJECT_ID)
          await tableOf<PerfPlan>('perfplans').put(planId, {
            ...plan,
            lastRunId: executed.run.id,
            lastRunAt: nowIso(),
            lastError: null,
            updatedAt: nowIso(),
          })
        } catch (tickError) {
          await tableOf<PerfPlan>('perfplans').put(planId, {
            ...plan,
            lastRunAt: nowIso(),
            lastError: errorText(tickError),
            updatedAt: nowIso(),
          })
        }
        const fresh = (await tableOf<PerfPlan>('perfplans').get(planId)) ?? null
        if (fresh) schedulePerfPlan(fresh)
      } catch (outerError) {
        console.warn('[testpilot] tickPerfPlan 调度异常:', errorText(outerError))
      }
    }

  if (ctx.tools) {
    try {
      disposeTools = registerTools(ctx.tools, { token, getOrigin: origin, resolveWorkspace: resolveToolWorkspace })
      toolNames.push(...TOOL_NAMES)
    } catch (error) {
      toolError = error instanceof Error ? error.message : String(error)
    }
  }

  /** 后台运行中的取消控制器：runId -> controller */
  const activeRuns = new Map<string, AbortController>()

  const ready = (async () => {
    try {
      domain = await ctx.storageDomain.open(domainSpec)
      await ensureDefaultProject(domain)
      await migrateRenamedData(domain, ctx.credentials)
      await startScheduler()
      void cleanupStaleWebJobs().catch(() => { /* 启动阶段清理残留作业失败不影响服务可用 */ })
      void runConsistencyAudit('startup').catch(() => { /* 启动一致性自检失败不阻塞初始化 */ })
      consistencyTimer = setInterval(() => {
        void runConsistencyAudit('scheduled').catch(() => { /* 定时一致性自检失败待下周期重试 */ })
      }, 6 * 60 * 60 * 1000)
      consistencyTimer.unref?.()
    } catch (error) {
      openError = error instanceof Error ? error : new Error(String(error))
    }

    if (!ctx.agentPresets) {
      presetState.state = 'skipped'
      return
    }
    try {
      // 预设由本 bundle 的 cordis.patch.yml 声明，宿主只校验是否已进入注册表。
      // 声明可能在 testpilot 之后才完成挂载，因此短暂重试几次。
      let declared: { id: string; broken?: string } | undefined
      for (let attempt = 0; attempt < 20 && !declared; attempt += 1) {
        const roster = await ctx.agentPresets.list()
        declared = roster.find((item) => item.id === 'test-mode')
        if (!declared) await new Promise((resolve) => setTimeout(resolve, 100))
      }
      if (!declared) {
        presetState.state = 'error'
        presetState.error = '未找到 test-mode 预设声明，请重新安装或升级 dsh-testpilot bundle'
      } else if (declared.broken) {
        presetState.state = 'error'
        presetState.error = declared.broken
      } else {
        presetState.state = 'ok'
      }
    } catch (error) {
      presetState.state = 'error'
      presetState.error = error instanceof Error ? error.message : String(error)
    }
  })()

  ctx.effect(() => () => {
    for (const controller of activeRuns.values()) controller.abort()
    activeRuns.clear()
    for (const planId of [...planTimers.keys()]) clearPlanTimer(planId)
    for (const planId of [...perfPlanTimers.keys()]) clearPerfPlanTimer(planId)
    clearAllRunEventChannels()
    disposeTools?.()
    void domain?.close?.()
  })

  const readSourceConfig = async (): Promise<SourceConfig> => {
    if (!domain) return { sourceDir: '', sourceBaseline: '', sourceBaselineAt: '' }
    const row = await domain.table<SettingsRow>('settings').get(SOURCE_CONFIG_KEY)
    const parsed = sourceConfig.safeParse(row?.value ?? {})
    return parsed.success ? parsed.data : { sourceDir: '', sourceBaseline: '', sourceBaselineAt: '' }
  }

  const saveSourceConfig = async (next: SourceConfig): Promise<SourceConfig> => {
    if (!domain) throw new HttpError(503, '存储尚未就绪')
    await domain.table<SettingsRow>('settings').put(SOURCE_CONFIG_KEY, { key: SOURCE_CONFIG_KEY, value: next })
    return next
  }

  /* ---------- 运行产物根目录（#122） ---------- */

  /**
   * 产物根目录解析优先级：
   * 1. `TP_ARTIFACTS_DIR` 环境变量（运维级覆盖，最高优先）；
   * 2. 系统设置里的「运行产物根目录」；
   * 3. 当前测试工作区根目录下的 `artifacts/`；
   * 4. 无工作区路径时回退旧全局缓存目录，保证功能不中断。
   */
  const workspaceRootOf = async (workspaceId: string): Promise<string | null> => {
    const readPath = (value: object | null | undefined): string | null => {
      const path = (value as { path?: unknown } | null | undefined)?.path
      return typeof path === 'string' && path.trim().length > 0 ? resolve(path) : null
    }
    try {
      if (ctx.workspaceRegistry?.get) {
        const direct = readPath(await ctx.workspaceRegistry.get(workspaceId))
        if (direct) return direct
      }
      // 默认工作区（本插件仓库）在 DSH 注册表里可能没有直接别名，按插件仓库路径反查一次。
      if (workspaceId === DEFAULT_PROJECT_ID && ctx.workspaceRegistry?.resolveByPath) {
        const byPath = readPath(await ctx.workspaceRegistry.resolveByPath(repoDir()))
        if (byPath) return byPath
      }
      return null
    } catch {
      return null
    }
  }

  const readRunsConfig = async (): Promise<{ artifactsDir: string }> => {
    if (!domain) return { artifactsDir: '' }
    const row = await domain.table<SettingsRow>('settings').get(RUNS_CONFIG_KEY)
    const parsed = runsConfig.safeParse(row?.value ?? {})
    return parsed.success ? parsed.data : { artifactsDir: '' }
  }

  const saveRunsConfig = async (next: { artifactsDir: string }): Promise<{ artifactsDir: string }> => {
    if (!domain) throw new HttpError(503, '存储尚未就绪')
    await domain.table<SettingsRow>('settings').put(RUNS_CONFIG_KEY, { key: RUNS_CONFIG_KEY, value: next })
    return next
  }

  const resolveArtifactPaths = async (
    workspaceId: string,
  ): Promise<{
    root: string
    source: 'env' | 'setting' | 'workspace' | 'legacy'
    legacyRoot: string
    workspaceRoot: string | null
  }> => {
    const legacyRoot = legacyArtifactsRoot()
    const workspaceRoot = await workspaceRootOf(workspaceId)
    const envDir = process.env.TP_ARTIFACTS_DIR?.trim()
    if (envDir) return { root: resolve(envDir), source: 'env', legacyRoot, workspaceRoot }
    const config = await readRunsConfig()
    if (config.artifactsDir) {
      // 设置项存的是相对工作区根的路径（历史数据可能是绝对路径），两种都兼容（#122 返修）。
      const base = workspaceRoot ?? repoDir()
      const root = isAbsolute(config.artifactsDir) ? resolve(config.artifactsDir) : resolve(base, config.artifactsDir)
      return { root, source: 'setting', legacyRoot, workspaceRoot }
    }
    if (workspaceRoot) return { root: join(workspaceRoot, 'artifacts'), source: 'workspace', legacyRoot, workspaceRoot }
    return { root: legacyRoot, source: 'legacy', legacyRoot, workspaceRoot }
  }

  /** 找到最深的已存在祖先目录，用于在创建前做 realpath 比对。 */
  const nearestExistingAncestor = (target: string): string => {
    let probe = resolve(target)
    while (!existsSync(probe)) {
      const parent = dirname(probe)
      if (parent === probe) return probe
      probe = parent
    }
    return probe
  }

  const insideWorkspace = (target: string, realBase: string): boolean =>
    target === realBase || target.startsWith(realBase + sep)

  /**
   * 设置项校验（#122 返修）：产物根目录只允许落在当前测试工作区内。
   * - 相对路径按工作区根解析，绝对路径必须仍在工作区根之内；
   * - 创建前用已存在祖先的 realpath 比对，创建后再比对一次，挡住符号链接逃逸；
   * - 保存前做一次 mkdir + 写入探针，不可写直接拒绝（/etc 这类当场拦下）。
   * 成功时返回归一化的「工作区相对路径」，便于切换工作区后继续跟随。
   */
  const normalizeArtifactsDir = async (
    raw: string,
    workspaceId: string,
  ): Promise<{ ok: true; value: string } | { ok: false; error: string }> => {
    const value = raw.trim()
    if (!value) return { ok: true, value: '' }
    const base = (await workspaceRootOf(workspaceId)) ?? repoDir()
    const realBase = await realpath(base).catch(() => base)
    const target = isAbsolute(value) ? resolve(value) : resolve(base, value)
    const outsideHint = `产物目录必须位于当前工作区内（${base}）；要放到工作区外请用 TP_ARTIFACTS_DIR 环境变量`
    const ancestor = nearestExistingAncestor(target)
    const realAncestor = await realpath(ancestor).catch(() => ancestor)
    if (!insideWorkspace(target, base) || !insideWorkspace(realAncestor, realBase)) {
      return { ok: false, error: outsideHint }
    }
    if (existsSync(target)) {
      const info = await stat(target).catch(() => null)
      if (!info || !info.isDirectory()) return { ok: false, error: '该路径已存在但不是目录，请换一个目录' }
    }
    let probeDir: string
    try {
      probeDir = await probeWritableDir(target)
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      if (message.includes('不可写')) {
        return { ok: false, error: `${message}；请换一个可写目录，或留空使用工作区的 artifacts/` }
      }
      return { ok: false, error: message }
    }
    const realTarget = await realpath(probeDir).catch(() => probeDir)
    if (!insideWorkspace(realTarget, realBase)) return { ok: false, error: outsideHint }
    const rel = relative(realBase, realTarget)
    return { ok: true, value: rel === '' ? '.' : rel }
  }

  /**
   * 一次运行的产物目录信息：优先使用记录里固化的根目录（#122 返修），
   * 其次当前根目录，最后回退旧缓存目录（只读兼容）。
   */
  const describeRunArtifacts = async (
    workspaceId: string,
    runId: string,
    recordDir?: string | null,
  ): Promise<{ dir: string; exists: boolean; legacy: boolean; root: string; pinned: boolean }> => {
    if (recordDir && recordDir.trim()) {
      const pinnedRoot = resolve(recordDir.trim())
      const dir = join(pinnedRoot, 'runs', runId)
      return { dir, exists: existsSync(dir), legacy: false, root: pinnedRoot, pinned: true }
    }
    const paths = await resolveArtifactPaths(workspaceId)
    const current = join(paths.root, 'runs', runId)
    if (existsSync(current)) return { dir: current, exists: true, legacy: false, root: paths.root, pinned: false }
    const former = join(paths.legacyRoot, 'runs', runId)
    if (existsSync(former)) return { dir: former, exists: true, legacy: true, root: paths.legacyRoot, pinned: false }
    return { dir: current, exists: false, legacy: false, root: paths.root, pinned: false }
  }

  /** 在系统文件管理器里打开目录；失败给明确提示。 */
  const revealInFileManager = async (dir: string): Promise<void> => {
    const command = process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'explorer' : 'xdg-open'
    await new Promise<void>((resolvePromise, rejectPromise) => {
      const child = spawn(command, [dir], { stdio: 'ignore', detached: false })
      child.once('error', (error) => rejectPromise(new HttpError(422, `无法打开目录：${error.message}`)))
      child.once('exit', (code) => {
        if (code === 0) resolvePromise()
        else rejectPromise(new HttpError(422, `打开目录失败（${command} 退出码 ${String(code)}）`))
      })
    })
  }

  /** Android 运行环境设置（全局，不随测试工作区隔离；#108）。 */
  let androidToolchain: AndroidToolchainService | null = null
  const readAndroidToolchainState = async (): Promise<AndroidToolchainState> => {
    if (!domain) return {}
    const row = await domain.table<SettingsRow>('settings').get(ANDROID_TOOLCHAIN_SETTINGS_KEY)
    const value = row?.value
    return value && typeof value === 'object' ? (value as AndroidToolchainState) : {}
  }
  const saveAndroidToolchainState = async (patch: Partial<AndroidToolchainState>): Promise<void> => {
    if (!domain) throw new HttpError(503, '存储尚未就绪')
    const current = await readAndroidToolchainState()
    const nextValue: AndroidToolchainState = { ...current, ...patch }
    await domain.table<SettingsRow>('settings').put(ANDROID_TOOLCHAIN_SETTINGS_KEY, {
      key: ANDROID_TOOLCHAIN_SETTINGS_KEY,
      value: nextValue,
    })
  }
  const getAndroidToolchain = (): AndroidToolchainService => {
    if (!androidToolchain) {
      androidToolchain = createAndroidToolchainService({
        readState: readAndroidToolchainState,
        saveState: saveAndroidToolchainState,
      })
    }
    return androidToolchain
  }
  /** Android 系统镜像目录（#109）：复用工具链探测结果，任务模型与 #108 一致。 */
  let androidImages: AndroidImagesService | null = null
  const getAndroidImages = (): AndroidImagesService => {
    if (!androidImages) {
      androidImages = createAndroidImagesService({ probe: () => getAndroidToolchain().probe() })
    }
    return androidImages
  }
  /** Android 虚拟设备（#110）：AVD 属本机全局资源，默认 AVD 按测试工作区偏好保存。 */
  let androidAvds: AndroidAvdsService | null = null
  const getAndroidAvds = (): AndroidAvdsService => {
    if (!androidAvds) {
      androidAvds = createAndroidAvdsService({ probe: () => getAndroidToolchain().probe() })
    }
    return androidAvds
  }
  /** Android 模拟器会话（#111）：启动 / 停止 AVD，并把运行中的模拟器并入设备探测。 */
  let androidSessions: AndroidSessionsService | null = null
  const getAndroidSessions = (): AndroidSessionsService => {
    if (!androidSessions) {
      androidSessions = createAndroidSessionsService({
        probe: () => getAndroidToolchain().probe(),
        listAvds: async () => (await getAndroidAvds().list()).avds,
      })
    }
    return androidSessions
  }
  /** Android 设备投屏 / 触控 / 截图（#43）：单链路复用插件自管 adb，截图落在 artifacts 目录。 */
  let androidRemote: AndroidRemoteService | null = null
  const getAndroidRemote = (): AndroidRemoteService => {
    if (!androidRemote) {
      androidRemote = createAndroidRemoteService({
        probe: () => getAndroidToolchain().probe(),
        screenshotDir: () => join(artifactsRoot(), 'android', 'screenshots'),
      })
    }
    return androidRemote
  }
  /** Android scrcpy 高帧率投屏流（#150）。 */
  let androidStream: AndroidStreamService | null = null
  const getAndroidStream = (): AndroidStreamService => {
    if (!androidStream) {
      androidStream = createAndroidStreamService({
        probe: () => getAndroidToolchain().probe(),
      })
    }
    return androidStream
  }
  /** Android APK 安装、URL 下载安装与卸载（#147）。 */
  let androidApps: AndroidAppsService | null = null
  const getAndroidApps = (): AndroidAppsService => {
    if (!androidApps) {
      androidApps = createAndroidAppsService({
        probe: () => getAndroidToolchain().probe(),
      })
    }
    return androidApps
  }
  const ANDROID_DEFAULT_AVD_KEY = 'android-default-avd'
  const readAndroidDefaultAvd = async (workspaceId: string): Promise<string | null> => {
    if (!domain) return null
    const row = await domain.table<SettingsRow>('settings').get(ANDROID_DEFAULT_AVD_KEY)
    const value = row?.value
    if (!value || typeof value !== 'object') return null
    const defaults = (value as { defaults?: unknown }).defaults
    if (!defaults || typeof defaults !== 'object') return null
    const name = (defaults as Record<string, unknown>)[workspaceId]
    return typeof name === 'string' && name ? name : null
  }
  const saveAndroidDefaultAvd = async (workspaceId: string, name: string): Promise<void> => {
    if (!domain) throw new HttpError(503, '存储尚未就绪')
    const row = await domain.table<SettingsRow>('settings').get(ANDROID_DEFAULT_AVD_KEY)
    const previous = row?.value && typeof row.value === 'object' ? (row.value as { defaults?: unknown }) : {}
    const defaults =
      previous.defaults && typeof previous.defaults === 'object'
        ? ({ ...(previous.defaults as Record<string, unknown>), [workspaceId]: name } as Record<string, string>)
        : { [workspaceId]: name }
    await domain.table<SettingsRow>('settings').put(ANDROID_DEFAULT_AVD_KEY, {
      key: ANDROID_DEFAULT_AVD_KEY,
      value: { defaults, updatedAt: nowIso() },
    })
  }
  /** 删除虚拟设备后清理指向它的工作区默认偏好，避免列表头出现已失效的默认项。 */
  const clearAndroidDefaultAvd = async (workspaceId: string, name: string): Promise<void> => {
    if (!domain) return
    const row = await domain.table<SettingsRow>('settings').get(ANDROID_DEFAULT_AVD_KEY)
    if (!row?.value || typeof row.value !== 'object') return
    const defaults = (row.value as { defaults?: unknown }).defaults
    if (!defaults || typeof defaults !== 'object') return
    if ((defaults as Record<string, unknown>)[workspaceId] !== name) return
    const next = { ...(defaults as Record<string, unknown>) }
    delete next[workspaceId]
    await domain.table<SettingsRow>('settings').put(ANDROID_DEFAULT_AVD_KEY, {
      key: ANDROID_DEFAULT_AVD_KEY,
      value: { defaults: next, updatedAt: nowIso() },
    })
  }
  /** 源码目录优先级：手动登记目录 > 当前测试工作区路径 > 插件仓库。 */
  const resolveSourceDir = async (workspaceId: string): Promise<string> => {
    const config = await readSourceConfig()
    if (config.sourceDir) return config.sourceDir
    if (workspaceId !== DEFAULT_PROJECT_ID && ctx.workspaceRegistry?.get) {
      try {
        const workspace = await ctx.workspaceRegistry.get(workspaceId)
        if (workspace?.path) return workspace.path
      } catch {
        /* 工作区已移除时回退到插件仓库 */
      }
    }
    return repoDir()
  }

  const handle = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1')
    const path = url.pathname.replace(/\/+$/, '') || '/'
    const method = req.method ?? 'GET'

    if (path === '/tp/api/health') {
      if (!isLoopback(req)) throw new HttpError(403, '仅允许本机访问')
      const storage = !domain
        ? { state: openError ? 'error' : 'opening', error: openError?.message ?? null, tables: {} }
        : {
            state: 'open' as const,
            domain: domainSpec.name,
            version: domainSpec.version,
            tables: {
              projects: domain.table<Project>('projects').size,
              docs: domain.table<Doc>('docs').size,
              testpoints: domain.table<TestPoint>('testpoints').size,
              cases: domain.table<TestCase>('cases').size,
              functionModules: domain.table<FunctionModule>('functionmodules').size,
              businessRules: domain.table<BusinessRule>('businessrules').size,
              interfaces: domain.table<Interface>('interfaces').size,
              environments: domain.table<Environment>('environments').size,
              scenarios: domain.table<Scenario>('scenarios').size,
              runs: domain.table<Run>('runs').size,
              defects: domain.table<Defect>('defects').size,
              webScripts: domain.table<WebScript>('webscripts').size,
              fixtures: domain.table<Fixture>('fixtures').size,
              suites: domain.table<Suite>('suites').size,
              plans: domain.table<Plan>('plans').size,
              clarifications: domain.table<Clarification>('clarifications').size,
              dbConnections: domain.table<DbConnection>('dbconnections').size,
              sqlSnippets: domain.table<SqlSnippet>('sqlsnippets').size,
              webFlows: domain.table<WebFlow>('webflows').size,
              perfScenarios: domain.table<PerfScenario>('perfscenarios').size,
              perfDatasets: domain.table<PerfDataset>('perfdatasets').size,
              perfPlans: domain.table<PerfPlan>('perfplans').size,
              perfCollectors: domain.table<PerfCollector>('perfcollectors').size,
              devices: domain.table<DeviceRecord>('devices').size,
              appScripts: domain.table<AppScript>('appscripts').size,
              appFlows: domain.table<AppFlow>('appflows').size,
              smoke: domain.table<unknown>('smoke').size,
            },
          }
      send(res, 200, {
        ok: true,
        name,
        version: PLUGIN_VERSION,
        auth: 'loopback',
        storage,
        tools: { count: toolNames.length, names: toolNames, error: toolError },
        preset: presetState,
        activeRuns: activeRuns.size,
        scheduler: schedulerInfo(),
        limits: { maxActiveRuns: MAX_ACTIVE_RUNS },
      })
      return
    }

    if (path === '/tp/api/bootstrap') {
      if (!isLoopback(req)) throw new HttpError(403, '仅允许本机访问')
      send(res, 200, { ok: true, token })
      return
    }


    /* ---------- M3：执行证据（截图 / trace）---------- */

    if (path.startsWith('/tp/api/artifacts/')) {
      if (!isLoopback(req)) throw new HttpError(403, '仅允许本机访问')
      const provided = url.searchParams.get('token') ?? String(req.headers['x-tp-token'] ?? '')
      if (provided !== token) throw new HttpError(401, '缺少或无效的本机令牌')
      const rest = path.slice('/tp/api/artifacts/'.length)
      const slash = rest.indexOf('/')
      if (slash <= 0) throw new HttpError(404, '证据文件不存在')
      let file: string | null = null
      try {
        // 优先用运行记录里固化的产物根目录，其次当前设置，最后旧版缓存（#122 返修）。
        const requestProject = resolveActiveProjectId(req, url)
        const paths = await resolveArtifactPaths(requestProject)
        const roots = [paths.root, paths.legacyRoot]
        if (domain) {
          try {
            const record = await createScopedDomain(domain, requestProject)
              .table<Run>('runs')
              .get(decodeURIComponent(rest.slice(0, slash)))
            if (record?.artifactsDir) roots.unshift(record.artifactsDir)
          } catch {
            // 记录读不到时按默认解析继续，不影响证据下载。
          }
        }
        file = resolveArtifact(decodeURIComponent(rest.slice(0, slash)), decodeURIComponent(rest.slice(slash + 1)), roots)
      } catch {
        throw new HttpError(404, '证据文件不存在')
      }
      if (!file) throw new HttpError(404, '证据文件不存在')
      if (file.endsWith('trace.zip')) {
        const rawZip = await readFile(file)
        const cleanZip = sanitizeTraceZipBuffer(rawZip)
        res.writeHead(200, {
          'content-type': 'application/zip',
          'content-length': String(cleanZip.length),
          'cache-control': 'no-store',
        })
        res.end(cleanZip)
        return
      }
      await sendFile(res, file)
      return
    }

    if (method === 'POST' && path === '/tp/api/artifacts/sanitize-traces') {
      if (!isLoopback(req)) throw new HttpError(403, '仅允许本机访问')
      const provided = String(req.headers['x-tp-token'] ?? '')
      if (provided !== token) throw new HttpError(401, '缺少或无效的本机令牌')
      await ready
      const requestProject = resolveActiveProjectId(req, url)
      const paths = await resolveArtifactPaths(requestProject)
      const runsDir = join(paths.root, 'runs')
      let scanned = 0
      let sanitized = 0
      if (existsSync(runsDir)) {
        const entries = await readdir(runsDir, { withFileTypes: true })
        for (const entry of entries) {
          if (!entry.isDirectory()) continue
          const traceFile = join(runsDir, entry.name, 'trace.zip')
          if (!existsSync(traceFile)) continue
          scanned += 1
          try {
            const rawZip = await readFile(traceFile)
            const cleanZip = sanitizeTraceZipBuffer(rawZip)
            if (cleanZip !== rawZip) {
              await writeFile(traceFile, cleanZip)
              sanitized += 1
            }
          } catch {
            /* 单个损坏 trace 不阻塞批量处理 */
          }
        }
      }
      send(res, 200, { ok: true, scanned, sanitized })
      return
    }

    if (!isLoopback(req)) throw new HttpError(403, '仅允许本机访问')
    const isRunSse = method === 'GET' && /^\/tp\/api\/runs\/RUN-\d{3,}\/events$/.test(path)
    const providedToken = isRunSse
      ? (url.searchParams.get('token') ?? String(req.headers['x-tp-token'] ?? ''))
      : String(req.headers['x-tp-token'] ?? '')
    if (providedToken !== token) throw new HttpError(401, '缺少或无效的本机令牌')
    await ready
    if (!domain) throw new HttpError(503, `存储域不可用：${openError?.message ?? '未知错误'}`)

    if (path === '/tp/api/maintenance/consistency') {
      if (method === 'GET') {
        send(res, 200, { ok: true, last: lastConsistencyReport })
        return
      }
      if (method === 'POST') {
        const report = await runConsistencyAudit('manual')
        send(res, 200, { ok: true, report })
        return
      }
    }
    const activeProjectId = resolveActiveProjectId(req, url)
    const store = createScopedDomain(domain, activeProjectId)
    const tableOf = <T>(tableName: string): KvTable<T> => store.table<T>(tableName)

    const projects = store.table<Project>('projects')
    const docs = store.table<Doc>('docs')
    const testpoints = store.table<TestPoint>('testpoints')
    const cases = store.table<TestCase>('cases')
    const functionModules = store.table<FunctionModule>('functionmodules')
    const businessRules = store.table<BusinessRule>('businessrules')
    const interfaces = store.table<Interface>('interfaces')
    const environments = store.table<Environment>('environments')
    const webscripts = store.table<WebScript>('webscripts')
    const scenarios = store.table<Scenario>('scenarios')
    const runs = store.table<Run>('runs')
    const fixtures = store.table<Fixture>('fixtures')
    const suites = store.table<Suite>('suites')
    const plans = store.table<Plan>('plans')
    const clarifications = store.table<Clarification>('clarifications')
    const defects = store.table<Defect>('defects')
    const caseSpecs = store.table<CaseSpec>('casespecs')
    const caseSpecSuggestions = store.table<CaseSpecSuggestion>('casespecsuggestions')
    const importRecords = store.table<ImportRecord>('importrecords')
    const generationRecords = store.table<GenerationRecord>('generationrecords')
    const aiGenerations = store.table<AiGeneration>('aigenerations')
    const smoke = store.table<{ id: string; at: string; note: string }>('smoke')

    /**
     * #121 & #169：记录本轮 AI 生成结果（按会话累积，覆盖 10 类资产）。
     * 只有携带 x-tp-session 的调用（即 TestPilot 工具）才登记，页面手工新建不产生生成摘要。
     */
    const recordGenerated = async (
      kind: AiGenerationKind,
      ids: string[],
      meta?: { op?: 'create' | 'update'; model?: string; skill?: string; promptVersion?: string },
    ): Promise<void> => {
      const sessionId = String(req.headers['x-tp-session'] ?? '').trim()
      if (!sessionId || ids.length === 0) return
      const at = nowIso()
      const merge = (current: string[]): string[] => Array.from(new Set([...current, ...ids]))

      // 1. 兼容旧 generationrecords（前 3 类资产）
      if (kind === 'rule' || kind === 'point' || kind === 'clarification') {
        const key = `GEN-${sessionId}`
        const existing = (await generationRecords.get(key)) ?? null
        const record: GenerationRecord = existing
          ? {
              ...existing,
              ruleIds: kind === 'rule' ? merge(existing.ruleIds) : existing.ruleIds,
              pointIds: kind === 'point' ? merge(existing.pointIds) : existing.pointIds,
              clarificationIds: kind === 'clarification' ? merge(existing.clarificationIds) : existing.clarificationIds,
              updatedAt: at,
            }
          : {
              id: key,
              projectId: activeProjectId,
              sessionId,
              ruleIds: kind === 'rule' ? ids : [],
              pointIds: kind === 'point' ? ids : [],
              clarificationIds: kind === 'clarification' ? ids : [],
              createdAt: at,
              updatedAt: at,
            }
        await generationRecords.put(key, record)
      }

      // 2. 统一写入 aigenerations（10 类资产统一审阅闭环）
      const existingAll = await collect(aiGenerations)
      const matched = existingAll.find((g) => g.sessionId === sessionId && g.kind === kind) ?? null
      const op = meta?.op ?? 'create'
      if (matched) {
        const existingIds = new Set(matched.items.map((i) => i.assetId))
        const appended = ids
          .filter((assetId) => !existingIds.has(assetId))
          .map((assetId) => ({ assetType: kind, assetId, op, status: 'draft' as const }))
        if (appended.length > 0) {
          await aiGenerations.put(matched.id, {
            ...matched,
            items: [...matched.items, ...appended],
            updatedAt: at,
          })
        }
      } else {
        const aigenId = await nextEntityId(store, DEFAULT_PROJECT_ID, 'aigen')
        await aiGenerations.put(aigenId, {
          id: aigenId,
          projectId: activeProjectId,
          sessionId,
          kind,
          items: ids.map((assetId) => ({ assetType: kind, assetId, op, status: 'draft' as const })),
          model: meta?.model ?? String(req.headers['x-tp-model'] ?? ''),
          skill: meta?.skill ?? String(req.headers['x-tp-skill'] ?? ''),
          promptVersion: meta?.promptVersion ?? '',
          createdAt: at,
          updatedAt: at,
        })
      }
    }

    /** 汇总一条生成记录里各类资产的最新状态，供页面横幅展示「待确认」实时值。 */
    const describeGeneration = async (record: GenerationRecord): Promise<{ pending: { rules: number; points: number; clarifications: number }; total: number }> => {
      const [ruleRows, pointRows, clarificationRows] = await Promise.all([
        Promise.all(record.ruleIds.map((id) => businessRules.get(id))),
        Promise.all(record.pointIds.map((id) => testpoints.get(id))),
        Promise.all(record.clarificationIds.map((id) => clarifications.get(id))),
      ])
      const pending = {
        rules: ruleRows.filter((item) => item && item.status === 'draft').length,
        points: pointRows.filter((item) => item && item.status === 'draft').length,
        clarifications: clarificationRows.filter((item) => item && item.status === 'open').length,
      }
      return { pending, total: record.ruleIds.length + record.pointIds.length + record.clarificationIds.length }
    }

    const idMatch = (base: string): string | null => {
      if (!path.startsWith(`${base}/`)) return null
      const rest = path.slice(base.length + 1)
      return rest.length > 0 && !rest.includes('/') ? decodeURIComponent(rest) : null
    }

    /** 执行一次接口并落 Run（调试 / 数据驱动共用）。 */
    const runInterfaceAttempt = async (options: {
      iface: Interface | null
      env: Environment | null
      variables?: Record<string, string>
      method?: string
      url?: string
      headers?: Record<string, string>
      replaceHeaders?: boolean
      body?: string | null
      contentType?: string
      formData?: FormField[]
      assertions?: Assertion[]
      extracts?: ExtractRule[]
      timeoutMs?: number
      dataRow?: { name: string; index: number } | null
    }): Promise<{ run: Run; outcome: Awaited<ReturnType<typeof executeApi>> }> => {
      const data = options
      const iface = data.iface
      const env = data.env
      let urlText = data.url
      if (!urlText) {
        if (!iface) throw new HttpError(422, '缺少 url：未选择接口时必须给完整 URL')
        if (!env) throw new HttpError(422, '缺少 url：未选择环境时无法拼接接口路径，请直接给完整 URL')
        urlText = joinUrl(env.baseUrl, iface.path)
      }
      const variables: Record<string, string> = {}
      for (const item of env?.variables ?? []) variables[item.key] = item.value
      Object.assign(variables, data.variables ?? {})
      urlText = substitutePathParams(substituteOrHttpError(urlText, variables), variables)
      const headers: Record<string, string> = data.replaceHeaders
        ? { ...(data.headers ?? {}) }
        : { ...(iface?.headers ?? {}), ...(data.headers ?? {}) }
      for (const key of Object.keys(headers)) headers[key] = substituteOrHttpError(headers[key], variables)
      const definedBody = data.body === undefined ? (iface?.body?.trim() ? iface.body : null) : data.body
      const body = definedBody === null ? null : substituteOrHttpError(definedBody, variables)
      const method = (data.method ?? iface?.method ?? 'GET').toUpperCase()
      const assertions = data.assertions ?? iface?.assertions ?? []
      const extracts = data.extracts ?? iface?.extracts ?? []
      const contentType = data.contentType ?? iface?.contentType ?? 'application/json'
      const formData = data.formData ?? iface?.formData ?? []
      // #122 返修：开跑前确认产物根目录可写，避免跑完才发现证据丢失。
      const artifactRoot = await resolveArtifactPaths(activeProjectId)
        .then((paths) => paths.root)
        .catch(() => artifactsRoot())
      try {
        await probeWritableDir(artifactRoot)
      } catch (error) {
        throw new HttpError(422, error instanceof Error ? error.message : String(error))
      }
      const startedAt = nowIso()
      const { outcome } = await executeWithRetry(
        {
          method,
          url: urlText,
          headers,
          body,
          contentType,
          formData,
          assertions,
          extracts,
          timeoutMs: data.timeoutMs,
        },
        iface?.retry,
      )
      const finishedAt = nowIso()
      const runId = await nextEntityId(store, DEFAULT_PROJECT_ID, 'run')
      const runStatus: Run['status'] = outcome.ok ? 'passed' : outcome.error && outcome.status === null ? 'error' : 'failed'
      const secrets = (env?.variables ?? []).filter((item) => item.secret).map((item) => item.value)
      // 二进制响应（图片/视频/PDF 等）落盘为运行产物，供页面内联预览或下载。
      const artifacts: string[] = []
      if (outcome.binary) {
        try {
          const artifactDir = await prepareArtifactDir(artifactRoot, 'runs', runId)
          await writeFile(join(artifactDir, 'response.bin'), outcome.binary.data, { mode: 0o600 })
          artifacts.push('response.bin')
        } catch {
          // 产物落盘失败不影响运行结果（含目录越界被拒绝的情况），正文仍保留二进制占位说明。
        }
      }
      const run: Run = {
        id: runId,
        projectId: activeProjectId,
        kind: 'debug',
        artifactsDir: artifactRoot,
        interfaceId: data.iface?.id ?? null,
        environmentId: data.env?.id ?? null,
        dataRow: data.dataRow ?? null,
        request: {
          method: method as Run['request']['method'],
          url: redactText(urlText, secrets) ?? urlText,
          headers: redactHeaders(headers, secrets),
          body: redactText(body, secrets),
        },
        response:
          outcome.status === null
            ? null
            : { status: outcome.status, ms: outcome.ms, bodyPreview: redactText(outcome.bodyPreview, secrets) ?? '' },
        assertions: redactAssertions(outcome.assertions, secrets),
        extracted: redactExtracted(outcome.extracted, secrets),
        steps: [],
        artifacts,
        defectId: null,
        analysis: null,
        status: runStatus,
        error: redactText(outcome.error, secrets),
        startedAt,
        finishedAt,
        createdAt: startedAt,
        updatedAt: finishedAt,
        createdBy: 'human',
      }
      await runs.put(runId, run)
      try {
        await writeRunLog(artifactRoot, runId, run)
      } catch {
        /* 产物目录不可写时保持运行结果可用 */
      }
      const safeOutcome = {
        ...outcome,
        responseHeaders: redactHeaders(outcome.responseHeaders, secrets),
        bodyPreview: redactText(outcome.bodyPreview, secrets) ?? '',
        assertions: run.assertions,
        extracted: run.extracted,
        error: run.error,
      }
      return { run, outcome: safeOutcome }
    }

    if (method === 'GET' && path === '/tp/api') {
      send(res, 200, {
        ok: true,
        routes: [
          'GET /tp/api/health',
          'GET|POST /tp/api/maintenance/consistency',
          'GET /tp/api/bootstrap',
          'GET /tp/api/overview',
          'POST /tp/api/ai/chat',
          'GET /tp/api/source/overview',
          'PATCH /tp/api/source/config',
          'POST /tp/api/source/baseline',
          'POST /tp/api/source/analyze',
          'GET|POST /tp/api/experiences',
          'GET|PATCH|DELETE /tp/api/experiences/:id',
          'GET /tp/api/coverage/requirements',
          'GET /tp/api/audit',
          'POST /tp/api/environments/import',
          'POST /tp/api/environments/:id/rotate-secret',
          'GET|POST /tp/api/projects',
          'GET|PUT /tp/api/workspace-registry',
          'GET|POST /tp/api/docs',
          'POST /tp/api/docs/import',
          'POST /tp/api/docs/:id/normalize',
          'POST /tp/api/docs/:id/normalize/confirm',
          'GET|PATCH|DELETE /tp/api/docs/:id',
          'GET|POST /tp/api/testpoints',
          'PATCH /tp/api/testpoints/:id',
          'GET|POST /tp/api/cases',
          'PATCH|DELETE /tp/api/cases/:id',
          'GET|POST /tp/api/function-modules',
          'PATCH /tp/api/function-modules/:id',
          'GET|POST /tp/api/business-rules',
          'PATCH /tp/api/business-rules/:id',
          'GET|PATCH /tp/api/settings',
          'GET|POST /tp/api/interfaces',
          'POST /tp/api/uploads',
          'POST /tp/api/interfaces/import',
          'GET|PATCH|DELETE /tp/api/interfaces/:id',
          'GET /tp/api/dependencies',
          'POST /tp/api/dependencies/mappings',
          'DELETE /tp/api/dependencies/mappings/:id',
          'PATCH /tp/api/testpoints/bulk',
          'PATCH /tp/api/cases/bulk',
          'POST /tp/api/cases/restore',
          'GET|POST /tp/api/case-specs',
          'GET|PATCH /tp/api/case-specs/:id',
          'POST /tp/api/case-specs/:id/confirm',
          'POST /tp/api/case-specs/parse',
          'POST /tp/api/case-specs/:id/regenerate',
          'GET /tp/api/case-spec-suggestions',
          'POST /tp/api/case-spec-suggestions/apply',
          'POST /tp/api/case-spec-suggestions/:id/retry',
          'POST /tp/api/newman/import',
          'GET|POST /tp/api/environments',
          'PATCH /tp/api/environments/:id',
          'POST /tp/api/execute',
          'POST /tp/api/execute/data-driven',
          'GET|POST /tp/api/scenarios',
          'GET|PATCH /tp/api/scenarios/:id',
          'POST /tp/api/scenarios/:id/execute',
          'GET /tp/api/runs',
          'POST /tp/api/runs/batch-delete',
          'GET /tp/api/reports/summary?days=&format=md|json|html',
          'GET|DELETE /tp/api/runs/:id',
          'GET /tp/api/runs/:id/report?format=md|json|html|pdf',
          'POST /tp/api/runs/:id/analyze',
          'POST /tp/api/runs/:id/cancel',
          'GET|POST /tp/api/fixtures',
          'PATCH /tp/api/fixtures/:id',
          'DELETE /tp/api/fixtures/:id',
          'GET|POST /tp/api/suites',
          'PATCH|DELETE /tp/api/suites/:id',
          'POST /tp/api/suites/:id/run',
          'GET|POST /tp/api/plans',
          'PATCH|DELETE /tp/api/plans/:id',
          'POST /tp/api/plans/:id/run',
          'GET|POST /tp/api/clarifications',
          'PATCH /tp/api/clarifications/:id',
          'GET|POST /tp/api/defects',
          'GET /tp/api/defects/export',
          'GET /tp/api/assets/export',
          'PATCH|DELETE /tp/api/defects/:id',
          'GET|POST /tp/api/webscripts',
          'GET|PATCH /tp/api/webscripts/:id',
          'POST /tp/api/webscripts/:id/execute',
          'GET /tp/api/artifacts/:runId/*',
          'GET|POST /tp/api/db/connections',
          'POST /tp/api/db/connections/test',
          'DELETE /tp/api/db/connections/:id',
          'GET /tp/api/db/connections/:id/tables',
          'GET /tp/api/db/connections/:id/tables/:table',
          'POST /tp/api/db/query',
          'GET|POST /tp/api/sqlsnippets',
          'GET|PATCH|DELETE /tp/api/sqlsnippets/:id',
          'GET|POST /tp/api/weflows',
          'GET|PATCH|DELETE /tp/api/weflows/:id',
          'GET|POST /tp/api/perf/scenarios',
          'GET|PATCH|DELETE /tp/api/perf/scenarios/:id',
          'POST /tp/api/perf/scenarios/:id/run',
          'GET|POST /tp/api/perf/datasets',
          'GET|PATCH|DELETE /tp/api/perf/datasets/:id',
          'GET|POST /tp/api/perf/plans',
          'GET|PATCH|DELETE /tp/api/perf/plans/:id',
          'POST /tp/api/perf/plans/:id/run',
          'GET|POST /tp/api/perf/collectors',
          'GET|PATCH|DELETE /tp/api/perf/collectors/:id',
          'POST /tp/api/perf/collectors/:id/query',
          'POST /tp/api/perf/collectors/:id/test',
          'GET|POST /tp/api/devices',
          'GET /tp/api/devices/detect',
          'GET|PATCH|DELETE /tp/api/devices/:id',
          'GET /tp/api/android/toolchain',
          'POST /tp/api/android/toolchain/preferences',
          'POST /tp/api/android/sdk/bootstrap',
          'GET /tp/api/android/images',
          'POST /tp/api/android/images/:id/install',
          'DELETE /tp/api/android/images/:id',
          'GET|POST /tp/api/android/avds',
          'PATCH|DELETE /tp/api/android/avds/:name',
          'POST /tp/api/android/avds/:name/default',
          'POST /tp/api/android/avds/:name/start',
          'POST /tp/api/android/avds/:name/stop',
          'GET /tp/api/android/sessions',
          'GET /tp/api/android/sessions/:name/log',
          'GET /tp/api/android/screen',
          'POST /tp/api/android/input',
          'POST /tp/api/android/screenshot',
          'POST /tp/api/android/apps/install',
          'POST /tp/api/android/apps/uninstall',
          'GET /tp/api/android/device-profiles',
          'GET /tp/api/android/jobs/:id',
          'POST /tp/api/android/jobs/:id/cancel',
          'GET|POST /tp/api/appscripts',
          'GET|PATCH|DELETE /tp/api/appscripts/:id',
          'GET|POST /tp/api/appflows',
          'GET|PATCH|DELETE /tp/api/appflows/:id',
          'POST /tp/api/smoke',
        ],
      })
      return
    }


    const rc: RouteContext = {
      req,
      res,
      url,
      path,
      method,
      token,
      activeProjectId,
      domain,
      store,
      ctx: ctx as RouteContext["ctx"],
      activeRuns,
      maxActiveRuns: MAX_ACTIVE_RUNS,
      idMatch,
      tableOf,
      tables: {
        projects,
        docs,
        testpoints,
        cases,
        functionModules,
        businessRules,
        interfaces,
        environments,
        webscripts,
        scenarios,
        runs,
        fixtures,
        suites,
        plans,
        clarifications,
        defects,
        caseSpecs,
        caseSpecSuggestions,
        importRecords,
        generationRecords,
        smoke,
      },
      services: {
        credentialName,
        describeEnvironment,
        resolveEnvironment,
        formatLlmFailure,
        callModelForJson,
        analyzeRun,
        resolveTeamCaseSpec,
        generateCasesForInterface,
        generateCasesForScenario,
        scenarioWithFixture,
        executeScenarioAndRecord,
        runInterfaceAttempt,
        writeAudit,
        applyEnvironmentVariables,
        collectUnresolvedPlaceholders,
        validatePerfHeaders,
        validatePerfBody,
        assertPerfEnvironment,
        runPerfScenarioShared,
        runSuiteScenariosShared,
        runSuiteWebScriptsShared,
        schedulePlan,
        clearPlanTimer,
        planNextRunAt,
        planScheduleError,
        schedulePerfPlan,
        clearPerfPlanTimer,
        perfPlanNextRunAt,
        perfPlanScheduleError,
        readSourceConfig,
        saveSourceConfig,
        resolveSourceDir,
        readRunsConfig,
        saveRunsConfig,
        resolveArtifactPaths,
        normalizeArtifactsDir,
        describeRunArtifacts,
        revealInFileManager,
        readAndroidToolchainState,
        saveAndroidToolchainState,
        getAndroidToolchain,
        getAndroidImages,
        getAndroidAvds,
        getAndroidSessions,
        getAndroidRemote,
        getAndroidStream,
        getAndroidApps,
        readAndroidDefaultAvd,
        saveAndroidDefaultAvd,
        clearAndroidDefaultAvd,
        recordGenerated,
        describeGeneration,
      },
    }

    const routeHandlers = [
      handleFunctionalRoutes,
      handleApiRoutes,
      handleDbRoutes,
      handlePerfRoutes,
      handleAppRoutes,
      handleWebRoutes,
      handleRunsRoutes,
    ]
    for (const handler of routeHandlers) {
      if (await handler(rc)) return
    }

    throw new HttpError(404, `无此路由：${method} ${path}`)
  }

  const dispose = ctx.webServer.register({
    kind: 'prefix',
    path: '/tp/api',
    handler: async (req: IncomingMessage, res: ServerResponse) => {
      try {
        await ready
        await handle(req, res)
      } catch (error) {
        const status = error instanceof HttpError ? error.status : 500
        send(res, status, {
          ok: false,
          error: error instanceof HttpError ? error.message : humanizeHostError(error, { fallback: '服务内部异常，请稍后重试' }),
          ...(error instanceof HttpError && error.code ? { code: error.code } : {}),
        })
      }
    },
  })
  ctx.effect(() => dispose)
  ctx.effect(() => () => {
    if (consistencyTimer) clearInterval(consistencyTimer)
    consistencyTimer = null
  })
}
