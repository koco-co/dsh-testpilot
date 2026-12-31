/** Host AI 服务：模型调用失败翻译、JSON 输出重试、运行失败归因与用例草稿生成。 */

import { randomUUID } from 'node:crypto'
import {
  generatedCasesSchema,
  runAnalysisSchema,
  selfHealProposalSchema,
  type CaseSpec,
  type Environment,
  type Interface,
  type Run,
  type RunAnalysis,
  type Scenario,
  type SelfHealProposal,
  type TestCase,
} from '../../shared/entities.js'
import { toErrorMessage } from '../../shared/utils.js'
import { redactText } from '../redact.js'
import { DEFAULT_PROJECT_ID, HttpError, extractJsonObject, nowIso } from './http.js'
import { failingAssertionEvidence } from './reports.js'
import type { AgentDefaultModelFacility, LlmFacility, LlmStreamChunkLike } from './route-context.js'
import {
  caseSpecPromptLines,
  collect,
  coveredCaseSpecFields,
  createScopedDomain,
  nextEntityId,
  type Domain,
} from './storage.js'

export interface AiServiceDeps {
  getDomain: () => Domain | null
  llm?: LlmFacility
  agentDefaultModel?: AgentDefaultModelFacility
}

export function createAiService(deps: AiServiceDeps) {
  const ctx = deps

  const formatLlmFailure = (rawMessage: string): string => {
    const raw = rawMessage.trim()
    const lower = raw.toLowerCase()
    if (lower.includes('missingsessionid') || lower.includes('x-opencode-session')) {
      return '模型服务缺少有效会话上下文，请在宿主设置中检查模型供应商配置或切换默认模型后重试'
    }
    if (
      lower.includes('401') ||
      lower.includes('403') ||
      lower.includes('unauthorized') ||
      lower.includes('invalid api key') ||
      lower.includes('authentication')
    ) {
      return '模型供应商鉴权失败，请在宿主设置中检查 API 密钥或账号登录状态'
    }
    if (
      lower.includes('429') ||
      lower.includes('rate limit') ||
      lower.includes('quota') ||
      lower.includes('too many requests')
    ) {
      return '模型调用频率或额度受限，请稍后重试或切换默认模型'
    }
    if (lower.includes('timeout') || lower.includes('aborted') || lower.includes('etimedout')) {
      return '模型响应超时，请稍后重试或更换响应更快的默认模型'
    }
    if (
      lower.includes('fetch failed') ||
      lower.includes('econnrefused') ||
      lower.includes('enotfound') ||
      lower.includes('network')
    ) {
      return '无法连接到模型服务，请检查网络连接与供应商地址配置'
    }
    if (
      lower.includes('500') ||
      lower.includes('502') ||
      lower.includes('503') ||
      lower.includes('504') ||
      lower.includes('overloaded')
    ) {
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
        const raw = toErrorMessage(error)
        console.warn('[dsh-testpilot] llm stream error:', redactText(raw) ?? raw)
        throw new HttpError(502, formatLlmFailure(raw))
      }
      if (!finish || (finish.kind !== 'stop' && finish.kind !== 'tool-calls')) {
        const raw = finish?.failure?.message ?? finish?.kind ?? '未收到完成事件'
        console.warn('[dsh-testpilot] llm finish failure:', redactText(raw) ?? raw)
        throw new HttpError(502, formatLlmFailure(raw))
      }
      const parsed = options.schema.safeParse(extractJsonObject(text))
      if (parsed.success) return parsed.data
    }
    throw new HttpError(
      502,
      `模型输出无法解析为${options.label} JSON：已自动重试一次仍未得到合法结果，请稍后重试；若持续失败可更换默认模型。`,
    )
  }

  /** 用当前默认模型做一次失败归因；只读执行证据，不修改运行记录。 */
  const analyzeRun = async (run: Run): Promise<RunAnalysis> => {
    if (!ctx.llm || !ctx.agentDefaultModel) {
      throw new HttpError(503, '当前宿主未提供 llm/agentDefaultModel 服务，无法执行失败归因')
    }
    const domain = deps.getDomain()
    if (!domain) throw new HttpError(503, '测试资产存储尚未就绪，请稍后重试')
    const selection = ctx.agentDefaultModel.currentSelection()
    if (!selection?.provider || !selection?.model) {
      throw new HttpError(503, '未配置默认模型，请先在 DSH 设置中选择模型后再试')
    }
    const scoped = createScopedDomain(deps.getDomain()!, run.projectId || DEFAULT_PROJECT_ID)
    const iface = run.interfaceId ? await scoped.table<Interface>('interfaces').get(run.interfaceId) : null
    const env = run.environmentId ? await scoped.table<Environment>('environments').get(run.environmentId) : null
    const truncateDetail = (raw: string | null | undefined, max = 1000): string | null => {
      if (!raw) return null
      const safe = (redactText(String(raw)) ?? '').trim()
      if (!safe) return null
      return safe.length > max ? `${safe.slice(0, max)}…` : safe
    }
    const evidence = {
      runId: run.id,
      kind: run.kind,
      status: run.status,
      error: run.error,
      errorDetail: truncateDetail(run.errorDetail),
      artifacts: Array.isArray(run.artifacts) ? run.artifacts : [],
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
        errorDetail: truncateDetail(step.errorDetail, 600),
        extracted: step.extracted,
      })),
      extracted: run.extracted,
    }
    const system =
      '你是一名资深软件测试工程师，负责根据真实执行证据做失败归因。只输出一个 JSON 对象，不要 Markdown 代码围栏、不要额外解释；不要臆测证据里不存在的接口、字段或数据。'
    const prompt = [
      `请分析下面这次测试运行为什么失败，并给出可执行的排查建议。`,
      `要求：`,
      `1. cause：失败三因归类，只能是 "case"（用例/断言/定位器本身写错或过期）、"env"（环境、服务不可达、数据、网络、配置问题）、"product"（被测系统缺陷）；若 errorDetail 显示已打开页面但在等待某个选择器/定位器超时（如 waitForSelector / locator timeout），优先归类为 "case"（除非同时出现网络不可达/5xx/连接拒绝）；`,
      `2. summary：一句话概括失败现象；`,
      `3. rootCause：最可能的根因，必须优先引用 errorDetail 与步骤证据，无法确定时明确写「证据不足」；`,
      `4. evidence：逐条引用关键证据（errorDetail、请求、响应、断言差异、步骤状态），不要编造；`,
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
    const domain = deps.getDomain()
    if (!domain) return null
    const scoped = createScopedDomain(deps.getDomain()!, workspaceId)
    const specTable = scoped.table<CaseSpec>('casespecs')
    if (requestedId) {
      const found = await specTable.get(requestedId)
      if (!found || found.projectId !== workspaceId) throw new HttpError(422, `用例规范 ${requestedId} 不存在`)
      if (found.status !== 'confirmed') throw new HttpError(422, `用例规范 ${requestedId} 尚未确认，不能用于生成`)
      return { spec: found, from: 'requested' }
    }
    const all = await collect(specTable)
    const latest = all
      .filter((item) => item.status === 'confirmed')
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0]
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
    const domain = deps.getDomain()
    if (!domain) throw new HttpError(503, '测试资产存储尚未就绪，请稍后重试')
    const scoped = createScopedDomain(deps.getDomain()!, workspaceId)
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
      ...(teamSpec
        ? caseSpecPromptLines(teamSpec.spec)
        : ['团队用例规范：当前工作区未配置已确认的规范，按内置规范生成。']),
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
      const id = await nextEntityId(deps.getDomain()!, DEFAULT_PROJECT_ID, 'case')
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
    const domain = deps.getDomain()
    if (!domain) throw new HttpError(503, '测试资产存储尚未就绪，请稍后重试')
    const teamSpec = await resolveTeamCaseSpec(workspaceId, input.caseSpecId)
    const scoped = createScopedDomain(deps.getDomain()!, workspaceId)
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
          ? {
              id: iface.id,
              name: iface.name,
              method: iface.method,
              path: iface.path,
              module: iface.module || null,
              assertions: iface.assertions,
            }
          : null,
        assertions: step.assertions ?? [],
        extracts: step.extracts ?? [],
      })
    }
    const definition = {
      id: scenario.id,
      name: scenario.name,
      description: scenario.description || null,
      steps: evidenceSteps,
    }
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
      const id = await nextEntityId(deps.getDomain()!, DEFAULT_PROJECT_ID, 'case')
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

  /** A22：基于真实执行证据提出自愈修复方案；只返回结构化补丁，不在这里改资产或伪造复跑结果。 */
  const proposeSelfHeal = async (input: {
    target: 'scenario' | 'interface'
    run: Run
    scenario?: Scenario
    iface?: Interface
    interfaces?: Interface[]
  }): Promise<{ proposal: SelfHealProposal; model: string }> => {
    if (!ctx.llm || !ctx.agentDefaultModel) {
      throw new HttpError(503, '当前宿主未提供 llm/agentDefaultModel 服务，无法执行 AI 自愈')
    }
    const selection = ctx.agentDefaultModel.currentSelection()
    if (!selection?.provider || !selection?.model) {
      throw new HttpError(503, '未配置默认模型，请先在 DSH 设置中选择模型后再试')
    }
    const clip = (value: unknown, max = 4000): string => {
      const text = typeof value === 'string' ? value : JSON.stringify(value ?? null)
      const redacted = redactText(text) ?? text
      return redacted.length > max ? `${redacted.slice(0, max)}…` : redacted
    }
    const safeIface = (iface: Interface): Record<string, unknown> => ({
      id: iface.id,
      name: iface.name,
      method: iface.method,
      path: iface.path,
      headers: Object.keys(iface.headers ?? {}),
      body: clip(iface.body, 3000),
      assertions: iface.assertions,
      extracts: iface.extracts,
      responseFields: iface.responseFields,
    })
    const safeScenario = input.scenario
      ? {
          id: input.scenario.id,
          name: input.scenario.name,
          description: input.scenario.description,
          timeoutMs: input.scenario.timeoutMs ?? null,
          steps: input.scenario.steps.map((step) => ({
            nodeId: step.nodeId,
            name: step.name,
            kind: step.kind,
            interfaceId: step.interfaceId,
            disabled: step.disabled ?? false,
            locked: step.locked ?? false,
            headers: Object.keys(step.headers ?? {}),
            body: clip(step.body, 3000),
            assertions: step.assertions,
            extracts: step.extracts,
          })),
        }
      : null
    const evidence = {
      runId: input.run.id,
      kind: input.run.kind,
      status: input.run.status,
      error: clip(input.run.error, 1500),
      errorDetail: clip(input.run.errorDetail, 2000),
      request: {
        method: input.run.request.method,
        url: input.run.request.url,
        body: clip(input.run.request.body, 3000),
      },
      response: input.run.response
        ? {
            status: input.run.response.status,
            ms: input.run.response.ms,
            bodyPreview: clip(input.run.response.bodyPreview, 4000),
          }
        : null,
      failedAssertions: failingAssertionEvidence(input.run),
      steps: input.run.steps.map((step) => ({
        nodeId: step.nodeId,
        name: step.name,
        status: step.status,
        statusCode: step.statusCode,
        error: clip(step.error, 1000),
        errorDetail: clip(step.errorDetail, 1500),
        request: step.request
          ? { method: step.request.method, url: step.request.url, body: clip(step.request.body, 2000) }
          : null,
        response: step.response
          ? { status: step.response.status, bodyPreview: clip(step.response.bodyPreview, 3000) }
          : null,
        assertions: step.assertions,
      })),
    }
    const system =
      '你是一名资深接口自动化测试工程师，负责基于真实执行证据提出自愈修复方案。只输出一个 JSON 对象，不要 Markdown 代码围栏、不要额外解释；不编造证据里不存在的接口、字段、响应或业务规则；不得降低或删除断言。'
    const targetRule =
      input.target === 'scenario'
        ? `本次目标是节点流场景 ${input.scenario?.id ?? ''}。只能通过 stepPatches 按已有 nodeId 修改该步骤的 assertions / headers / body / extracts；不得增删步骤、改写步骤类型/接口绑定/禁用状态；每个被修改步骤的 assertions 必须返回完整新数组（数量不得少于原断言数，前 N 条类型必须与原断言一致，可调整 expected/message 或追加断言）；extracts 不得删减；需至少返回一条实际变化的 stepPatches。`
        : `本次目标是接口 ${input.iface?.id ?? ''}。只能通过 interfacePatch 修改 assertions / headers / body / extracts；assertions 必须返回完整新数组（不得少于原断言数，前 N 条类型一致），extracts 不得删减。`
    const prompt = [
      '请分析下面失败运行的真实执行证据，决定是否可通过修复用例脚本/断言/请求定义来修复；并输出严格 JSON。',
      '字段要求：',
      '- fixable: boolean，仅当失败明确由用例脚本、断言过期或请求定义与真实契约不一致导致时为 true；',
      '- classification: 只能是 "script_or_contract"（脚本/契约漂移可修复）、"env_or_flaky"（环境/数据/网络/鉴权问题，不应改断言）、"real_defect"（被测接口真实缺陷或与业务规则不符）、"blocked"（证据不足/无法确定）；只有 script_or_contract 才允许 fixable=true；',
      '- summary：一句话失败现象；rootCause：根因，必须引用真实响应/断言证据；evidence：证据条目数组；suggestions：下一步建议数组；',
      '- patchDescription：修复说明（修改了哪个步骤/断言/请求定义）；blockedReason：不可修复或未执行的原因（必须具体，例如"接口实际返回 404 且业务定义为缺失资源，属于真实缺陷"）；',
      '- stepPatches：节点流补丁数组（仅场景目标使用，每项含 nodeId 及要修改的字段）；interfacePatch：接口补丁对象（仅接口目标使用，含要修改字段）；',
      '- 禁止删除/禁用步骤或断言，禁止把真实缺陷、5xx、业务数值错误伪装成通过；对 404/5xx/业务缺陷优先 fixable=false, classification="real_defect"；环境不可达/缺少密钥优先 env_or_flaky；',
      '- 断言必须保持合法结构：每条含 type、expected、message；jsonpath/not_equals/exists/gt/lt/gte/lte/header 断言必须带非空 path 字段（例如 {"type":"jsonpath","path":"$.code","expected":0,"message":"..."}）。',
      '- 修复应最小化：优先只调整导致失败的原断言 expected/message 或明确错误的请求字段；原有断言已足够时不要额外追加新断言，追加断言必须由证据直接支持且不得改变原断言语义。',
      targetRule,
      '',
      `AI 已读取的目标信息：${clip({ target: input.target, scenario: safeScenario, iface: input.iface ? safeIface(input.iface) : null, interfaces: (input.interfaces ?? []).map(safeIface) }, 20000)}`,
      '',
      `真实执行证据：${clip(evidence, 20000)}`,
      '',
      '严格只输出 JSON：{"fixable":true,"classification":"script_or_contract","summary":"...","rootCause":"...","evidence":["..."],"suggestions":["..."],"patchDescription":"...","blockedReason":"","stepPatches":[],"interfacePatch":{}}',
    ].join('\n')
    const proposal = await callModelForJson({
      selection: { provider: selection.provider, model: selection.model },
      system,
      prompt,
      temperature: 0,
      schema: selfHealProposalSchema,
      label: '自愈修复',
    })
    return { proposal, model: `${selection.provider}/${selection.model}` }
  }

  return {
    formatLlmFailure,
    callModelForJson,
    analyzeRun,
    proposeSelfHeal,
    resolveTeamCaseSpec,
    generateCasesForInterface,
    generateCasesForScenario,
  }
}
