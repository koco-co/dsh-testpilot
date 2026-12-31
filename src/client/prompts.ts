/**
 * dsh-testpilot 测试模式 AI 会话预填提示词构造器（规范中文书面语 + 明确技能名）。
 */
import type { ScenarioInventory, ScenarioMatchResult } from '../shared/scenario-discovery.js'

export interface AiSessionTask {
  title: string
  skill?: string
  instruction: string
  context: string
}

/** 把任务拼成一条自然、正式且明确指定技能的预填对话草稿：目的 → 关键信息 → 技能与分条要求。 */
export function aiTaskPrompt(task: AiSessionTask): string {
  const parts: string[] = []
  const rawTitle = task.title.trim()
  const rawContext = task.context.trim()
  const rawInstruction = task.instruction.trim()
  const combined = `${rawTitle}\n${rawInstruction}`
  const skillPrefix =
    task.skill && !combined.includes(task.skill) ? `请依据 \`${task.skill}\` 技能的标准流程处理以下任务：\n\n` : ''
  if (rawTitle) parts.push(`${skillPrefix}${rawTitle}`)
  else if (skillPrefix) parts.push(skillPrefix.trim())
  if (rawContext) parts.push(rawContext)
  if (rawInstruction) parts.push(rawInstruction)
  return parts.join('\n\n')
}

export const DEFAULT_IMPORT_PROMPT = [
  '请依据 `api-case-orchestration` 技能的导入流程处理上述文档，并在当前工作区完成接口登记，具体要求如下：',
  '',
  '1. **优先直接解析**：OpenAPI 3 与 Postman Collection 先执行 `tp api import --file <文档绝对路径>` 直接解析入库，以保留请求参数的必填与类型、响应字段、鉴权请求头占位与请求体示例。',
  '2. **增量补全**：仅对标准解析无法覆盖或文档中缺失的部分，再用 `tp draft interfaces --stdin` 补登记；补登记时必须同时传入 body、params 与 responseFields，不要只登记名称与路径。',
  '3. **字段保留与安全**：不覆盖已人工编辑的字段；鉴权信息统一使用 {{TP_TOKEN}}、{{TP_API_KEY}} 等占位符，严禁写入真实令牌、口令或 Cookie。',
  '4. **结果汇总**：登记完成后分类汇总新增、跳过与待确认的接口，并列出文档中缺失示例或需人工确认的字段，由我决定后续处理方式。',
].join('\n')

type ApiRecord = Record<string, unknown>
type ApiCallFn = (path: string, init?: RequestInit) => Promise<unknown>

function asRecord(value: unknown): ApiRecord {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as ApiRecord) : {}
}

function asItems(value: unknown): ApiRecord[] {
  const items = asRecord(value).items
  return Array.isArray(items) ? items.map(asRecord) : []
}

function asItem(value: unknown): ApiRecord {
  return asRecord(asRecord(value).item)
}

export function createPromptBuilders(call: ApiCallFn) {
  function buildFailureTriageAiTask(run: {
    id: string
    kind?: string
    status: string
    interfaceId?: string | null
    request?: { url?: string; method?: string } | null
    response?: { status?: number | null } | null
    error?: string | null
    assertions?: Array<{
      ok?: boolean
      type?: string
      target?: string
      expected?: unknown
      actual?: unknown
      message?: string
    }>
  }): AiSessionTask {
    const failedAssertions = (run.assertions ?? []).filter((a) => !a.ok)
    const lines = [
      `- 运行编号：${run.id}（${run.kind ?? 'api'} / ${run.status}）`,
      run.interfaceId ? `- 关联接口：${run.interfaceId}` : '',
      run.request?.url ? `- 请求信息：${run.request.method ? `${run.request.method} ` : ''}${run.request.url}` : '',
      run.response?.status != null ? `- 响应状态码：${String(run.response.status)}` : '',
      run.error ? `- 错误信息：${run.error}` : '',
      failedAssertions.length > 0
        ? `- 失败断言：\n${failedAssertions
            .slice(0, 8)
            .map(
              (a) =>
                `  - ${a.target || a.type || '断言'}：期望 ${String(a.expected ?? '—')}，实际 ${String(a.actual ?? '—')}${a.message ? `（${a.message}）` : ''}`,
            )
            .join('\n')}`
        : '',
    ].filter(Boolean)
    return {
      title: `请分析以下运行失败记录（${run.id}），定位故障根因：`,
      skill: 'failure-triage',
      instruction: [
        '请依据 `failure-triage` 技能的失败排查流程处理上述记录，具体要求如下：',
        '',
        '1. **证据读取**：调取本次运行的完整请求、响应、断言及日志明细。',
        '2. **根因归类**：判断失败原因属于环境凭据、前置数据、用例断言或系统缺陷，并给出复现步骤与修复建议。',
        '3. **提单确认**：如确认为系统缺陷，先向我确认后再创建缺陷单。',
      ].join('\n'),
      context: lines.join('\n'),
    }
  }

  /** 构造自然语言生成 SQL 任务上下文。 */
  function buildDbSqlAiTask(connection: { id: string; name: string } | null, currentSql: string): AiSessionTask {
    return {
      title: '请根据查询需求编写并验证只读 SQL：',
      skill: 'db-sql-assistant',
      instruction: [
        '请依据 `db-sql-assistant` 技能的数据查询流程完成编写，具体要求如下：',
        '',
        '1. **结构核对**：先查看当前数据库的表结构与字段定义，确保表名及字段准确无误。',
        '2. **只读执行**：编写只读 SQL 语句并执行验证，严禁执行任何写入或变更操作。',
        '3. **结果汇总**：返回查询结果摘要及关键数据说明。',
        '',
        '查询需求：（请补充具体查询目标，例如：查询最近 10 条状态异常的订单）',
      ].join('\n'),
      context: [
        connection
          ? `- 数据库连接：${connection.id}（${connection.name}）`
          : '- 数据库连接：未指定（请先查看当前工作区已配置的连接）',
        currentSql.trim() ? `- 当前编辑器 SQL：\n\`\`\`sql\n${currentSql.trim()}\n\`\`\`` : '',
      ]
        .filter(Boolean)
        .join('\n'),
    }
  }

  /** 构造 AI 生成压测场景任务上下文。 */
  function buildPerfScenarioAiTask(
    existingCount: number,
    envs?: Array<{ id: string; name?: string; baseUrl?: string; scope?: string }>,
  ): AiSessionTask {
    const envList = (envs ?? []).filter((e) => e && e.id).slice(0, 8)
    const envLines =
      envList.length > 0
        ? `- 已配置测试环境（${envList.length} 个）：\n${envList.map((e) => `  - ${e.id}${e.name ? ` ${e.name}` : ''}${e.baseUrl ? `（${e.baseUrl}）` : ''}`).join('\n')}`
        : '- 已配置测试环境：暂无（请先确认目标回环或白名单地址）'
    return {
      title: '请结合当前工作区资产设计性能压测场景草稿：',
      skill: 'perf-analysis',
      instruction: [
        '请依据 `perf-analysis` 技能的压测设计流程完成规划，具体要求如下：',
        '',
        '1. **资产梳理**：结合已有接口、上方已带入的测试环境与现有压测场景制定合理方案（可按需执行 `tp query interfaces` / `tp query perf`）。',
        '2. **参数设定**：明确并发用户数、持续时长及 SLA 阈值（P95、P99、错误率）。',
        '3. **草稿保存**：将方案保存为压测场景草稿（`tp draft perf --stdin`），暂不自动发起压测。',
        '',
        '压测目标：（请补充目标接口、预期并发量及重点关注指标）',
      ].join('\n'),
      context: [`- 当前已有压测场景：${existingCount} 个`, envLines].join('\n'),
    }
  }

  /** 构造批量生成 Web Playwright 脚本的 AI 任务（单会话顺序生成，#188）。 */
  function buildBatchWebScriptsAiTask(
    batch: { id: string; name: string; docId?: string | null },
    cases: Array<{
      id: string
      title: string
      steps?: string[]
      moduleId?: string | null
      webScriptId?: string | null
    }>,
  ): AiSessionTask {
    const listText = cases
      .map((c, idx) => {
        const steps = (c.steps ?? []).slice(0, 6).join('；') || '无步骤'
        return `${idx + 1}. ${c.id}｜${c.title}${c.moduleId ? `｜模块 ${c.moduleId}` : ''}${c.webScriptId ? `｜已有脚本 ${c.webScriptId}（需传 rebind: true）` : ''}\n   步骤：${steps}`
      })
      .join('\n')
    return {
      title: `请为批次 ${batch.id}（${batch.name}）顺序生成 ${cases.length} 条 Web 自动化（Playwright）脚本：`,
      skill: 'web-automation',
      instruction: [
        '请依据 `web-automation` 技能按顺序逐条处理以下用例（不要并发，依次生成并保存）：',
        '',
        `1. **保存与批次关联**：每条用例通过 \`tp draft web --stdin\` 写入时务必传入 \`sourceCaseId\` 与 \`batchId: "${batch.id}"\`（若用例已有旧脚本则同时传 \`rebind: true\`）。`,
        '2. **顺序执行**：将按顺序逐条生成，用例较多时预计耗时较长；若某条缺少目标 URL 等关键信息，请明确标注并继续下一条。',
      ].join('\n'),
      context: [
        `- 批次编号：${batch.id}（${batch.name}）`,
        batch.docId ? `- 来源需求文档：${batch.docId}` : '',
        `- 目标用例（共 ${cases.length} 条）：\n${listText}`,
      ]
        .filter(Boolean)
        .join('\n'),
    }
  }

  /** 构造从功能用例生成 Web Playwright 脚本的 AI 任务（#187）。 */
  function buildWebScriptFromCaseAiTask(item: {
    id: string
    title: string
    steps?: string[]
    moduleId?: string | null
    rebind?: boolean
  }): AiSessionTask {
    const stepsText =
      (item.steps ?? []).map((s, idx) => `${idx + 1}. ${s}`).join('\n') ||
      '（暂无步骤，请按用例标题补充关键操作与断言）'
    return {
      title: `请为功能用例 ${item.id} 生成 Web 自动化（Playwright）脚本：`,
      skill: 'web-automation',
      instruction: [
        '请依据 `web-automation` 技能完成脚本编写并建立双向关联：',
        '',
        `1. **保存并关联**：通过 \`tp draft web --stdin\` 写入时务必传入 \`sourceCaseId: "${item.id}"\`${item.rebind ? ' 及 `rebind: true`' : ''}，一次调用完成建脚本与改绑。`,
        '2. **脚本质量**：优先使用语义化定位器并补充断言；若有欢迎弹窗/Cookie 条等遮罩，务必先关闭全屏模态层并等待遮罩消失，再处理底部提示条。',
        '3. **运行验证**：可通过 `tp run web <WEB-xxx>` 在平台无头上下文中实际回放验证；未实际调用平台回放通过前，禁止在 description 中声称「已实测通过/全绿」。',
      ].join('\n'),
      context: [
        `- 来源用例：${item.id} ${item.title}`,
        item.moduleId ? `- 所属模块：${item.moduleId}` : '',
        `- 用例步骤：\n${stepsText}`,
      ]
        .filter(Boolean)
        .join('\n'),
    }
  }

  /** 构造「评审不通过 → 交 AI 修订」的功能用例任务（#279）。 */
  function buildCaseRevisionAiTask(item: {
    id: string
    version?: number
    title: string
    moduleId?: string | null
    testPointId?: string | null
    preconditions?: string
    testData?: string
    tags?: string[]
    steps?: string[]
    structuredSteps?: Array<{ seq: number; action: string; expected: string }>
    rejectReason?: string
  }): AiSessionTask {
    const structuredText = (item.structuredSteps ?? [])
      .map((step) => `${step.seq}. 操作：${step.action || '（缺失）'}；预期：${step.expected || '（未填写）'}`)
      .join('\n')
    const legacyText = (item.steps ?? []).map((step, index) => `${index + 1}. ${step}`).join('\n')
    return {
      title: `请按打回意见修订被退回的功能用例 ${item.id}：`,
      skill: 'requirement-design',
      instruction: [
        '请依据 `requirement-design` 技能的标准流程，逐条核对打回原因并修订上述功能用例：',
        '',
        `1. **先读最新内容**：执行 \`tp query cases --id ${item.id}\`，确认当前版本、打回原因、归属与完整步骤；不要另建重复用例。`,
        `2. **原地修订**：用 \`tp update cases --id ${item.id} --version <最新version> --stdin\` 写回修订内容；至少传入 \`title\`、\`steps\` 和按 1..N 编号的 \`structuredSteps\`（每项包含 action 与 expected），并补齐或修正缺失的前置条件、测试数据、标签及 moduleId/testPointId。若收到版本冲突，先重新读取最新 version 再重试，禁止绕过并发保护。`,
        '3. **保持草稿待审**：只修订内容字段，不传 review/status/approved，不自行确认通过；保持原编号、来源与团队用例规范引用，并让人工在界面复核后再提交评审。',
        '4. **汇报变更**：列出逐条打回意见对应的改动、仍存在的疑点及当前版本号。',
      ].join('\n'),
      context: [
        `- 被打回用例：${item.id} · ${item.title}（当前版本 ${String(item.version ?? '未知')}）`,
        item.rejectReason ? `- 打回原因：${item.rejectReason}` : '- 打回原因：未记录，请先核对用例与最新评审要求',
        item.moduleId ? `- 所属模块：${item.moduleId}` : '- 所属模块：未关联（请按需补充）',
        item.testPointId ? `- 关联测试点：${item.testPointId}` : '',
        item.preconditions ? `- 前置条件：${item.preconditions}` : '',
        item.testData ? `- 测试数据：${item.testData}` : '',
        item.tags?.length ? `- 标签：${item.tags.join('、')}` : '',
        `- 当前步骤（结构化）：\n${structuredText || legacyText || '（暂无步骤，请依据标题与打回意见补齐）'}`,
      ]
        .filter(Boolean)
        .join('\n'),
    }
  }

  /** 构造从功能用例生成 APP Appium/WebdriverIO 脚本的 AI 任务（#189）。 */
  function buildAppScriptFromCaseAiTask(item: {
    id: string
    title: string
    steps?: string[]
    moduleId?: string | null
    rebind?: boolean
  }): AiSessionTask {
    const stepsText =
      (item.steps ?? []).map((s, idx) => `${idx + 1}. ${s}`).join('\n') ||
      '（暂无步骤，请按用例标题补充关键操作与断言）'
    return {
      title: `请为功能用例 ${item.id} 生成 APP 自动化（Appium）脚本：`,
      skill: 'app-automation',
      instruction: [
        '请依据 `app-automation` 技能完成脚本编写并建立双向关联：',
        '',
        `1. **保存并关联**：通过 \`tp draft app --stdin\` 写入时务必传入 \`sourceCaseId: "${item.id}"\`${item.rebind ? ' 及 `rebind: true`' : ''}，一次调用完成建脚本与改绑。`,
        '2. **脚本契约**：通过 `export default async function ({ driver, step, assert }) { ... }` 导出执行函数，优先使用 accessibility id (`~id`) 或 resource-id。',
        '3. **运行验证**：保存后可提示用户在功能用例页或 APP 自动化页通过 Appium 回放验证。',
      ].join('\n'),
      context: [
        `- 来源用例：${item.id} ${item.title}`,
        item.moduleId ? `- 所属模块：${item.moduleId}` : '',
        `- 用例步骤：\n${stepsText}`,
      ]
        .filter(Boolean)
        .join('\n'),
    }
  }

  /** 构造 AI 生成 Web Playwright 脚本任务上下文。 */
  function buildWebScriptAiTask(
    existingCount: number,
    envs?: Array<{ id: string; name?: string; baseUrl?: string }>,
  ): AiSessionTask {
    const envList = (envs ?? []).filter((e) => e && e.id).slice(0, 8)
    const firstEnvId = envList[0]?.id
    const envLines =
      envList.length > 0
        ? `- 已配置 Web 环境（${envList.length} 个）：\n${envList.map((e) => `  - ${e.id}${e.name ? ` ${e.name}` : ''}${e.baseUrl ? `（${e.baseUrl}）` : ''}`).join('\n')}`
        : '- 已配置 Web 环境：暂无（请先在「环境配置」添加 baseUrl）'
    return {
      title: '请为目标页面流程编写 Web 自动化（Playwright）脚本草稿：',
      skill: 'web-automation',
      instruction: [
        '请依据 `web-automation` 技能的脚本编写规范完成设计，具体要求如下：',
        '',
        '1. **资产参考**：结合当前工作区已有 Web 脚本与测试点（`tp query web` / `tp query cases`），避免重复编写。',
        '2. **脚本质量**：优先采用语义化定位器并补充清晰断言；若有欢迎弹窗/Cookie 条等遮罩，务必先关闭模态层并等待遮罩消失，确保全新无头会话稳定可回放。',
        `3. **真实验证与保存**：通过 \`tp draft web --stdin\` 保存后，可按需执行 \`tp run web <WEB-xxx>${firstEnvId ? ` --env ${firstEnvId}` : ' --env <ENV-xxx>'}\` 实际回放验证；未通过平台实际回放前，禁止在脚本描述中自称「已实测全绿」。`,
        '',
        '目标页面与操作步骤：（请补充页面路径及需验证的核心交互，默认复用上方已配置环境）',
      ].join('\n'),
      context: [`- 当前已有 Web 脚本：${existingCount} 条`, envLines].join('\n'),
    }
  }

  /** 构造接口生成用例的上下文：只带关键事实，过滤空 JSON 字段。 */
  const CASE_SPEC_FIELD_LABELS: Record<string, string> = {
    title: '标题',
    precondition: '前置条件',
    steps: '操作步骤',
    expected: '预期结果',
    priority: '优先级',
    tags: '标签',
    module: '模块归属',
    dataSetup: '数据构造',
    cleanup: '清理步骤',
    forbidden: '禁止模式',
  }

  /** #102：读取当前工作区已确认的最新团队用例规范，生成「团队优先、内置兜底」的字段级要求。 */
  async function loadTeamCaseSpec(): Promise<{ id: string; version: number; title: string; lines: string[] } | null> {
    try {
      const data = await call('/tp/api/case-specs?status=confirmed')
      const first = asItems(data)[0] ?? null
      if (!first) return null
      const fields = asRecord(first.fields) as Record<
        string,
        { required?: boolean; rule?: string; sample?: string } | undefined
      >
      const lines: string[] = []
      for (const key of Object.keys(CASE_SPEC_FIELD_LABELS)) {
        const field = fields[key]
        if (!field || (!field.rule && !field.sample)) continue
        const parts = [field.rule, field.sample ? `示例：${field.sample}` : ''].filter(Boolean)
        lines.push(`${CASE_SPEC_FIELD_LABELS[key]}：${parts.join('；')}${field.required ? '（必填）' : ''}`)
      }
      return { id: String(first.id), version: Number(first.version) || 0, title: String(first.title ?? ''), lines }
    } catch {
      return null
    }
  }

  interface PublishedApiSpec {
    id: string
    version: number
    title: string
    category: string
    scope: string
    content: string
  }

  const API_SPEC_CATEGORY_TEXT: Record<string, string> = {
    response_status: '响应与状态码',
    assertions: '断言约定',
    auth_dependency: '认证与依赖',
    signing_encryption: '签名与加密',
    general_business: '通用业务约定',
  }

  function apiSpecApplies(scope: string, moduleName: string): boolean {
    const rawScope = scope.trim()
    if (!rawScope || rawScope.includes('全部') || rawScope === '*') return true
    const target = moduleName.trim().toLowerCase()
    if (!target) return false
    return rawScope
      .split(/[,，、;；\s]+/)
      .map((token) => token.trim().toLowerCase())
      .filter(Boolean)
      .some((token) => token === '*' || token === target || target.includes(token) || token.includes(target))
  }

  /** A17：读取已发布生效的接口测试规范；调用失败时按“无适用规范”降级，不阻断 AI 任务创建。 */
  async function loadPublishedApiSpecs(): Promise<PublishedApiSpec[]> {
    try {
      const data = await call('/tp/api/api-specs?status=published')
      const published = asItems(data)
        .filter((item) => item.status === 'published')
        .map((item) => ({
          id: String(item.id ?? ''),
          version: Number(item.version) || 0,
          title: String(item.title ?? ''),
          category: String(item.category ?? ''),
          scope: String(item.scope ?? ''),
          content: String(item.content ?? ''),
        }))
        .filter((item) => item.id)
      const publicSpecs = await call('/tp/api/public-specs?status=confirmed')
        .then((res) =>
          asItems(res)
            .filter((item) => item.status === 'confirmed')
            .map((item) => ({
              id: String(item.id ?? ''),
              version: Number(item.version) || 1,
              title: String(item.title ?? ''),
              category: '公共规范',
              scope: '*',
              content: `${String(item.content ?? '')}${item.moduleId ? `\n（所属模块：${String(item.moduleId)}）` : ''}`,
            }))
            .filter((item) => item.id),
        )
        .catch(() => [])
      return [...published, ...publicSpecs]
    } catch {
      return []
    }
  }

  function apiSpecsForModules(specs: PublishedApiSpec[], modules: string[]): PublishedApiSpec[] {
    return specs.filter((spec) => modules.some((moduleName) => apiSpecApplies(spec.scope, moduleName)))
  }

  function apiSpecInstruction(specs: PublishedApiSpec[], flexibleScope = false): string {
    if (specs.length === 0) {
      return '**接口测试规范**：当前工作区没有适用于本任务的已发布生效规范，按技能内置约定设计。'
    }
    return [
      flexibleScope
        ? `**接口测试规范**：以下是当前工作区已发布生效的版本：${specs
            .map((spec) => `${spec.id} v${spec.version}`)
            .join('、')}。请按每条流程/模块的适用范围引用对应版本，不适用的规范不要引用。`
        : `**接口测试规范**：本次任务必须引用以下已发布生效版本：${specs
            .map((spec) => `${spec.id} v${spec.version}`)
            .join('、')}。`,
      '按对应版本内容设计请求、断言与数据校验；规范与团队用例规范同时存在时都需满足，未覆盖处回退技能内置约定。不得在会话内修改或发布规范，也不得把草稿当作生效规范引用。',
      '在结果汇总中明确列出引用的规范编号与版本，并在生成的用例草稿说明中标注引用的规范编号与版本。',
    ].join('\n')
  }

  function apiSpecContext(specs: PublishedApiSpec[]): string {
    if (specs.length === 0) return '- 已发布接口测试规范：无适用规范'
    return [
      '- 已发布接口测试规范（按版本固定引用）：',
      ...specs.map(
        (spec) =>
          `  - ${spec.id} v${spec.version}｜${spec.title}｜分类：${API_SPEC_CATEGORY_TEXT[spec.category] ?? spec.category}｜适用范围：${spec.scope || '全部接口'}\n    规范内容：\n${spec.content
            .split('\n')
            .map((line) => `    ${line}`)
            .join('\n')}`,
      ),
    ].join('\n')
  }

  async function buildInterfaceAiTask(interfaceId: string, name?: string): Promise<AiSessionTask> {
    const spec = await loadTeamCaseSpec()
    const detail = await call(`/tp/api/interfaces/${encodeURIComponent(interfaceId)}`)
    const item = asItem(detail)
    const publishedSpecs = await loadPublishedApiSpecs()
    const moduleName = String(item.module ?? '').trim()
    const apiSpecs = apiSpecsForModules(publishedSpecs, [moduleName])
    const cases = await call('/tp/api/cases')
    const linked = asItems(cases).filter((entry) => entry.interfaceId === interfaceId)
    const idText = String(item.id ?? interfaceId)
    const nameText = String(item.name ?? name ?? '').trim()
    const methodPath = `${String(item.method ?? '?')} ${String(item.path ?? '')}`.trim()
    const headers = item.headers && typeof item.headers === 'object' ? (item.headers as Record<string, unknown>) : {}
    const assertions = Array.isArray(item.assertions) ? item.assertions : []
    const extracts = Array.isArray(item.extracts) ? item.extracts : []
    const contextLines = [
      `- 所属模块：${String(item.module ?? '未归属')}`,
      `- 已有关联用例：${linked.length} 条${
        linked.length > 0
          ? `（${linked
              .slice(0, 6)
              .map((e) => `${String(e.id)} ${String(e.title)}`)
              .join('；')}${linked.length > 6 ? '…' : ''}）`
          : ''
      }`,
      Object.keys(headers).length > 0 ? `- 默认请求头：${JSON.stringify(headers)}` : '',
      assertions.length > 0 ? `- 已有断言：${assertions.length} 条` : '',
      extracts.length > 0 ? `- 变量提取：${extracts.length} 条` : '',
    ].filter(Boolean)
    return {
      title: `请为接口 ${idText}${nameText ? `（${nameText}，${methodPath}）` : `（${methodPath}）`}生成测试用例草稿：`,
      skill: 'api-case-orchestration',
      instruction: [
        '请依据 `api-case-orchestration` 技能的用例设计流程完成生成，具体要求如下：',
        '',
        '1. **场景覆盖**：系统覆盖正常、边界、异常及安全场景，避免与已有关联用例重复。',
        `2. **草稿写入**：以草稿状态写入用例并关联至 ${idText}，不修改既有接口定义，亦不直接确认草稿。`,
        '3. **结果汇总**：完成后汇总本次新增的用例编号及核心覆盖点。',
        spec
          ? `4. **团队用例规范**：本次生成应用已确认规范 ${spec.id}（v${spec.version}${spec.title ? `，${spec.title}` : ''}）。字段级优先级：团队规范已覆盖的字段必须按团队要求书写，未覆盖字段回退内置规范，不做整体替换；通过 \`tp draft cases --stdin\` 写入时传入 caseSpecId: "${spec.id}"。`
          : '4. **团队用例规范**：当前工作区未配置已确认的团队规范，按内置规范生成。',
        '',
        apiSpecInstruction(apiSpecs),
      ].join('\n'),
      context: [
        ...contextLines,
        spec ? `- 团队用例规范摘要（字段级）：${spec.lines.join('；')}` : '- 团队用例规范：未配置（使用内置规范）',
        apiSpecContext(apiSpecs),
      ].join('\n'),
    }
  }

  /** A9：批量生成/复用用例提示词。环境、数据库与预执行范围由弹窗追加，便于多个并行会话复用同一构造器。 */
  async function buildInterfaceBatchAiTask(
    targets: Array<{
      id: string
      name?: string
      method?: string
      path?: string
      module?: string
      protocol?: string
    }>,
  ): Promise<AiSessionTask> {
    const spec = await loadTeamCaseSpec()
    const publishedSpecs = await loadPublishedApiSpecs()
    const cases = await call('/tp/api/cases')
    const allCases = asItems(cases)
    const validTargets = targets.filter((target) => target && target.id)
    const targetLines = validTargets.map((target) => {
      const idText = String(target.id)
      const nameText = String(target.name ?? '').trim()
      const methodPath = `${String(target.method ?? '?')} ${String(target.path ?? '')}`.trim()
      const linked = allCases.filter((entry) => entry.interfaceId === idText)
      const linkedTitles = linked
        .slice(0, 4)
        .map((entry) => `${String(entry.id)} ${String(entry.title)}`)
        .join('；')
      const targetSpecs = apiSpecsForModules(publishedSpecs, [String(target.module ?? '')])
      const targetSpecText =
        targetSpecs.length > 0
          ? `｜适用接口规范 ${targetSpecs.map((item) => `${item.id} v${item.version}`).join('、')}`
          : '｜适用接口规范 无'
      return `- ${idText}${nameText ? `（${nameText}）` : ''}｜${methodPath}｜模块 ${String(target.module ?? '未归属')}｜协议 ${String(target.protocol ?? 'http')}｜已有关联用例 ${linked.length} 条${linkedTitles ? `（${linkedTitles}${linked.length > 4 ? '…' : ''}）` : ''}${targetSpecText}`
    })
    const apiSpecs = apiSpecsForModules(
      publishedSpecs,
      validTargets.map((target) => String(target.module ?? '')),
    )
    return {
      title: `请为以下 ${validTargets.length} 个接口批量生成或复用测试用例草稿：`,
      skill: 'api-case-orchestration',
      instruction: [
        '请依据 `api-case-orchestration` 技能的用例设计流程逐个接口处理，具体要求如下：',
        '',
        '1. **复用与覆盖**：先按 `tp query cases --interface <API-###>` 核对已有关联用例；已有覆盖的场景优先复用并列出复用用例编号，只新增缺失场景，不重复创建。逐接口系统覆盖正常、边界、异常及安全场景。',
        '2. **草稿写入**：以草稿状态写入用例并关联至对应接口，不修改既有接口定义，也不直接确认草稿；每个接口的用例都必须带有对应 interfaceId。',
        '3. **结果汇总**：完成后严格按「已生成/复用」「预执行结果」「缺依据项」「未执行项」四节汇总；每个接口都列出新增用例编号、复用用例编号、覆盖点与缺依据点。',
        spec
          ? `4. **团队用例规范**：本次生成应用已确认规范 ${spec.id}（v${spec.version}${spec.title ? `，${spec.title}` : ''}）。字段级优先级：团队规范已覆盖的字段必须按团队要求书写，未覆盖字段回退内置规范，不做整体替换；通过 \`tp draft cases --stdin\` 写入时传入 caseSpecId: "${spec.id}"。`
          : '4. **团队用例规范**：当前工作区未配置已确认的团队规范，按内置规范生成。',
        '',
        apiSpecInstruction(apiSpecs),
      ].join('\n'),
      context: [
        `- 目标接口（共 ${validTargets.length} 个，按顺序逐个处理）：\n${targetLines.join('\n')}`,
        spec ? `- 团队用例规范摘要（字段级）：${spec.lines.join('；')}` : '- 团队用例规范：未配置（使用内置规范）',
        apiSpecContext(apiSpecs),
      ].join('\n'),
    }
  }

  /** 构造节点流生成用例的上下文：只保留步骤摘要。 */
  async function buildScenarioAiTask(scenarioId: string, name?: string): Promise<AiSessionTask> {
    const spec = await loadTeamCaseSpec()
    const publishedSpecs = await loadPublishedApiSpecs()
    const detail = await call(`/tp/api/scenarios/${encodeURIComponent(scenarioId)}`)
    const item = asItem(detail)
    const steps = Array.isArray(item.steps) ? item.steps.map(asRecord) : []
    let scenarioModules = [String(item.module ?? '').trim()]
    try {
      const interfaceData = await call('/tp/api/interfaces?limit=1000')
      const interfaceModules = new Map<string, string>()
      for (const entry of asItems(interfaceData)) {
        interfaceModules.set(String(entry.id ?? ''), String(entry.module ?? '').trim())
      }
      scenarioModules.push(
        ...steps.map((step) => interfaceModules.get(String(step.interfaceId ?? '')) ?? '').filter(Boolean),
      )
    } catch {
      // 无接口清单时仅按流程自身模块匹配。
    }
    scenarioModules = Array.from(new Set(scenarioModules))
    const apiSpecs = apiSpecsForModules(publishedSpecs, scenarioModules)
    const idText = String(item.id ?? scenarioId)
    const nameText = String(item.name ?? name ?? '').trim()
    const stepLines = steps.map((step, index) => {
      const label = String(step.name ?? step.title ?? `步骤 ${index + 1}`)
      const ep = step.method || step.path ? `（${String(step.method ?? '')} ${String(step.path ?? '')}）`.trim() : ''
      return `- 步骤 ${index + 1}：${label}${ep}`
    })
    return {
      title: `请为节点流 ${idText}${nameText ? `（${nameText}，共 ${steps.length} 步）` : `（共 ${steps.length} 步）`}生成端到端测试用例草稿：`,
      skill: 'api-case-orchestration',
      instruction: [
        '请依据 `api-case-orchestration` 技能的场景编排流程完成设计，具体要求如下：',
        '',
        '1. **场景覆盖**：完整覆盖主流程、失败中断及关键边界条件。',
        `2. **草稿写入**：以草稿状态写入用例并关联至 ${idText}，不修改既有节点流定义，亦不直接确认草稿。`,
        '3. **结果汇总**：完成后汇总本次新增的用例编号及验证重点。',
        spec
          ? `4. **团队用例规范**：本次生成应用已确认规范 ${spec.id}（v${spec.version}${spec.title ? `，${spec.title}` : ''}）。字段级优先级：团队规范已覆盖的字段必须按团队要求书写，未覆盖字段回退内置规范，不做整体替换；通过 \`tp draft cases --stdin\` 写入时传入 caseSpecId: "${spec.id}"。`
          : '4. **团队用例规范**：当前工作区未配置已确认的团队规范，按内置规范生成。',
        '',
        apiSpecInstruction(apiSpecs),
      ].join('\n'),
      context: [
        ...stepLines,
        spec ? `- 团队用例规范摘要（字段级）：${spec.lines.join('；')}` : '- 团队用例规范：未配置（使用内置规范）',
        apiSpecContext(apiSpecs),
      ].join('\n'),
    }
  }

  /** 构造 AI 生成公共夹具草稿任务：接口范围 + 环境 + 期望产出变量 + 用途约束 + 参数澄清（A13）。 */
  function buildFixtureAiTask(input: {
    name?: string
    interfaces: Array<{ id: string; method?: string; path?: string; name?: string }>
    environment?: { id: string; name?: string; baseUrl?: string } | null
    expectedOutputs?: string[]
    constraints?: string
    clarification?: string
    existingFixture?: { id: string; name: string; outputs?: string[]; stepCount?: number } | null
  }): AiSessionTask {
    const ifaceLines = input.interfaces.slice(0, 30).map((iface) => {
      const title = [iface.name, iface.method, iface.path].filter(Boolean).join(' · ')
      return `- ${iface.id}：${title}`
    })
    const outputs = (input.expectedOutputs ?? []).map((item) => item.trim()).filter(Boolean)
    return {
      title: `请根据所选接口与约束生成公共测试夹具${input.name?.trim() ? `「${input.name.trim()}」` : ''}草稿：`,
      skill: 'api-case-orchestration',
      instruction: [
        '请依据 `api-case-orchestration` 技能的夹具编排流程完成设计，具体要求如下：',
        '',
        '1. **先澄清再生成**：若目标地址、凭据引用、测试数据或关键参数不足以安全执行，请先列出需要我补充确认的问题，不要编造真实令牌或敏感数据。',
        '2. **统一写入草稿**：仅使用 `tp draft fixtures --stdin` 创建或更新夹具草稿（CLI 会强制 status 为 draft），由我在界面人工确认后生效；不得直接确认、删除或改动安全配置。',
        '3. **可执行步骤**：`steps` 为准备步骤、`afterSteps` 为清理步骤，支持 `request`（必须关联已存在接口）、`wait` 与 `fixture_ref`（引用已确认的其他夹具）。请求地址与参数只使用工作区白名单内的目标和环境/变量占位符。',
        '4. **产出变量与清理**：每个期望产出变量都必须在步骤中通过 `extracts` 或脚本写入运行变量，并在 `outputs` 中声明；清理步骤须可重复执行且不得破坏共享数据。',
        '5. **引用关系**：`fixture_ref` 仅能引用已确认夹具且不得形成循环；草稿夹具可复用已确认夹具，但人工确认前不能被节点流或其他夹具引用或执行。写入前查询现有夹具，存在同名/相似夹具时先说明复用或新建理由。',
        '6. **结果汇总**：完成后汇总夹具编号、步骤、产出变量、引用关系及需人工确认的参数或未完成项。',
      ].join('\n'),
      context: [
        input.existingFixture
          ? `- 当前夹具：${input.existingFixture.id}（${input.existingFixture.name}，${input.existingFixture.stepCount ?? 0} 步，已声明产出 ${(input.existingFixture.outputs ?? []).join('、') || '无'}）；如需修改请通过 \`tp update fixtures --id ${input.existingFixture.id} --version <版本> --stdin\` 写入草稿修订。`
          : '- 当前夹具：新建',
        `- 所选接口（${input.interfaces.length}）：\n${ifaceLines.join('\n') || '- 未选择接口（可按用途约束从现有接口中挑选）'}`,
        input.environment
          ? `- 目标环境：${input.environment.id}（${input.environment.name ?? '未命名'}${input.environment.baseUrl ? ` · ${input.environment.baseUrl}` : ''}）`
          : '- 目标环境：未指定（请先询问或从工作区环境选择）',
        `- 期望产出变量：${outputs.length > 0 ? outputs.join('、') : '未指定（按登录/鉴权或数据准备需要设计）'}`,
        `- 用途约束：${input.constraints?.trim() || '未补充（请根据接口用途设计可复用、可清理的准备夹具）'}`,
        `- 参数澄清：${input.clarification?.trim() || '无额外说明'}`,
      ].join('\n'),
    }
  }

  /** 构造「整理需求」的上下文：文档索引与现有资产统计。 */
  async function buildRequirementOrganizeTask(): Promise<AiSessionTask> {
    const [docData, moduleData, ruleData, tpData, clarData] = await Promise.all([
      call('/tp/api/docs'),
      call('/tp/api/function-modules'),
      call('/tp/api/business-rules'),
      call('/tp/api/testpoints'),
      call('/tp/api/clarifications'),
    ])
    const docs = asItems(docData)
    const modules = asItems(moduleData)
    const rules = asItems(ruleData)
    const points = asItems(tpData)
    const clarifications = asItems(clarData)
    const contextLines = [
      docs.length === 0
        ? '- 需求文档：暂无（请先在「项目文档」上传或新增需求文档）'
        : `- 需求文档（${docs.length} 篇）：\n${docs.map((d) => `  - ${String(d.id)} ${String(d.title)}（${String(d.format)}）`).join('\n')}`,
      modules.length > 0
        ? `- 已有功能模块（${modules.length} 个）：${modules.map((m) => `${String(m.id)} ${String(m.name)}`).join('、')}`
        : '- 已有功能模块：0 个',
      `- 已有资产：业务规则 ${rules.length} 条、测试点 ${points.length} 条、待澄清 ${clarifications.length} 项`,
    ]
    return {
      title: '请整理当前项目的需求文档，拆解业务规则与测试点草稿：',
      skill: 'requirement-design',
      instruction: [
        '请依据 `requirement-design` 技能的需求分析流程处理上述文档，具体要求如下：',
        '',
        '1. **全文解析**：读取需求文档全文，按功能模块拆解业务规则与测试点。',
        '2. **去重入库**：以草稿形式补充规则与测试点，避免与已有条目重复，不修改已确认条目。',
        '3. **疑点梳理**：将文档中存在歧义或缺失的细节整理为待澄清清单并在回复中列出。',
      ].join('\n'),
      context: contextLines.join('\n'),
    }
  }

  /** 构造性能分析的上下文：压测场景与最近压测结果摘要（含 10s 超时兜底，避免慢响应阻塞会话启动）。 */
  async function buildPerfAiTask(): Promise<AiSessionTask> {
    const withTimeout = <T>(p: Promise<T>, fallback: T, ms = 10_000): Promise<T> =>
      Promise.race([p.catch(() => fallback), new Promise<T>((resolve) => setTimeout(() => resolve(fallback), ms))])
    const [scenarioData, runData] = await Promise.all([
      withTimeout(call('/tp/api/perf/scenarios'), { items: [] }),
      withTimeout(call('/tp/api/runs?limit=100'), { items: [] }),
    ])
    const scenarios = asItems(scenarioData)
    const perfRuns = asItems(runData)
      .filter((run) => run.kind === 'perf')
      .slice(0, 6)
    const contextLines = [
      scenarios.length === 0
        ? '- 压测场景：暂无'
        : `- 压测场景（${scenarios.length} 个）：\n${scenarios.map((s) => `  - ${String(s.id)} ${String(s.name)}（${String(s.method ?? 'GET')} ${String(s.url ?? '')}，${String(s.vus ?? '?')} 并发 / ${String(s.durationSec ?? '?')}s）`).join('\n')}`,
      perfRuns.length === 0
        ? '- 最近压测记录：暂无'
        : `- 最近压测结果：\n${perfRuns
            .map((run) => {
              const perf = asRecord(run.perf)
              const errRate = perf.errorRate === undefined ? '—' : `${(Number(perf.errorRate) * 100).toFixed(2)}%`
              return `  - ${String(run.id)}（${String(run.status)}）：请求 ${String(perf.total ?? '—')}，TPS ${String(perf.tps ?? perf.rps ?? '—')}，P95 ${String(perf.p95Ms ?? '—')}ms，P99 ${String(perf.p99Ms ?? '—')}ms，错误率 ${errRate}`
            })
            .join('\n')}`,
    ]
    return {
      title: '请分析当前性能压测结果，并提出下一轮压测建议：',
      skill: 'perf-analysis',
      instruction: [
        '请依据 `perf-analysis` 技能的结果分析流程输出报告，具体要求如下：',
        '',
        '1. **瓶颈诊断**：优先复用上方已附带的压测摘要；如需补充详情，最多调用 1–3 次 CLI（`tp run get <runId>` / `tp query perf-collectors`），禁止反复轮询或空转。',
        '2. **阈值与梯度**：给出建议的 SLA 阈值（P95、P99、错误率）以及下一轮压测的负载梯度方案。',
        '3. **超时与缺数据兜底**：若暂无压测记录或监控采集器不可达，立即在单轮内基于已有信息输出阶段性结论与待验证假设，严禁编造未采集的监控指标。',
      ].join('\n'),
      context: contextLines.join('\n'),
    }
  }

  /** 构造「覆盖缺口 AI 补全」任务：针对未覆盖模块/规则直接生成测试点与用例草稿。 */
  function buildCoverageGapAiTask(
    summary: {
      moduleName?: string
      uncoveredRules?: string[]
      uncoveredTestPoints?: string[]
      moduleGaps?: string[]
    } = {},
  ): AiSessionTask {
    const contextLines = summary.moduleGaps
      ? [
          summary.moduleGaps.length > 0
            ? `- 待补全模块（${summary.moduleGaps.length} 个）：\n${summary.moduleGaps.map((g) => `  - ${g}`).join('\n')}`
            : '- 请扫描当前工作区全部功能模块与业务规则，补全缺失的测试点与用例草稿。',
        ]
      : [
          summary.moduleName ? `- 目标模块：${summary.moduleName}` : '- 范围：当前工作区全部未覆盖项',
          summary.uncoveredRules && summary.uncoveredRules.length > 0
            ? `- 缺少测试点的业务规则（${summary.uncoveredRules.length} 条）：${summary.uncoveredRules.slice(0, 12).join('；')}`
            : '- 业务规则缺口：请先执行 `tp query rules` 与 `tp query testpoints` 核对',
          summary.uncoveredTestPoints && summary.uncoveredTestPoints.length > 0
            ? `- 缺少用例的测试点（${summary.uncoveredTestPoints.length} 条）：${summary.uncoveredTestPoints.slice(0, 12).join('；')}`
            : '- 测试点缺口：请核对未关联用例的已确认测试点',
        ]
    return {
      title: '请补全当前项目的需求覆盖缺口（生成测试点与用例草稿）：',
      skill: 'requirement-design',
      instruction: [
        '请依据 `requirement-design` 技能补全上述覆盖缺口：',
        '',
        '1. **对齐规范**：先执行 `tp query case-specs --status confirmed`、`tp query rules` 与 `tp query testpoints` 对齐生效规范并去重。',
        '2. **补齐缺口**：通过 `tp draft testpoints --stdin` / `tp draft cases --stdin` 为未覆盖的业务规则与测试点生成草稿（全部保持 draft）。',
        '3. **总结覆盖**：列出新增的编号清单及仍需人工澄清的边界条件。',
      ].join('\n'),
      context: contextLines.join('\n'),
    }
  }

  /** 构造「从接口依赖链路生成节点流」任务。 */
  function buildDependencyToScenarioAiTask(chainSummary: string, options?: { title?: string }): AiSessionTask {
    return {
      title: options?.title ?? '请根据以下接口依赖链路自动编排一条可执行节点流草稿：',
      skill: 'api-case-orchestration',
      instruction: [
        '请依据 `api-case-orchestration` 技能完成节点流编排：',
        '',
        '1. **核对接口**：执行 `tp query interfaces` 与 `tp query dependencies` 确认链路中每个接口的入参、请求体、响应字段与提取路径。',
        '2. **生成节点流**：通过 `tp draft scenarios --stdin` 创建节点流草稿，自动串联各步的 `extracts` 与 `{{变量}}` 注入，并补充核心断言。',
        '3. **给出说明**：汇报节点流编号、变量传递路径与建议的测试数据。',
      ].join('\n'),
      context: chainSummary,
    }
  }

  /** 构造「接口依赖深度分析并提交待确认草稿」任务。 */
  function buildDependencyAnalysisAiTask(graphSummary: string, options?: { title?: string }): AiSessionTask {
    return {
      title: options?.title ?? '请根据当前接口依赖图谱深度分析上下游字段关系，并通过 CLI 提交待人工确认的映射草稿：',
      skill: 'api-case-orchestration',
      instruction: [
        '请依据 `api-case-orchestration` 技能完成依赖分析，具体要求如下：',
        '',
        '1. **核对资产**：执行 `tp query interfaces` 与 `tp query dependencies`，核对接口 params、headers、responseFields 与已有映射。',
        '2. **语义分析**：重点识别未被现有推断覆盖的鉴权依赖（响应 token / accessToken 等 → 目标 Authorization / X-API-Key 头）与同义业务字段（goods/product、member/customer/user、trade/order、class/category），并给出依据与置信度。',
        '3. **提交草稿**：通过 `tp api deps-draft --stdin` 提交 JSON 数组草稿，每项包含 sourceInterfaceId、sourceField、targetInterfaceId、targetParam、targetIn、basis、confidence、note；只能生成待确认草稿，不要执行确认/删除，不要修改接口定义，不得写入任何真实凭据。',
        '4. **汇总说明**：汇报提交条数、被跳过项原因与需要人工重点确认的映射。',
      ].join('\n'),
      context: graphSummary,
    }
  }

  /** 构造「缺陷智能分析与回归建议」任务。 */
  function buildDefectTriageAiTask(
    defect: {
      id?: string
      title?: string
      severity?: string
      status?: string
      runId?: string | null
      expected?: string | null
      actual?: string | null
      description?: string | null
    },
    labels?: { severityLabel?: string; statusLabel?: string },
  ): AiSessionTask {
    const runId = defect.runId ? String(defect.runId) : ''
    const sevText = labels?.severityLabel ?? String(defect.severity ?? 'normal')
    const statusText = labels?.statusLabel ?? String(defect.status ?? 'open')
    const contextLines = [
      `- 缺陷：${String(defect.id ?? '')} ${String(defect.title ?? '')}（严重级 ${sevText}，状态 ${statusText}）`,
      runId ? `- 关联运行：${runId}` : '- 关联运行：无',
      defect.expected ? `- 期望结果：${String(defect.expected)}` : '',
      defect.actual ? `- 实际结果：${String(defect.actual)}` : '',
      defect.description ? `- 详细描述：${String(defect.description).slice(0, 600)}` : '',
    ].filter(Boolean)
    return {
      title: `请排查缺陷 ${String(defect.id ?? '')} 的根因并给出回归验证建议：`,
      skill: 'failure-triage',
      instruction: [
        '请依据 `failure-triage` 技能分析上述缺陷：',
        '',
        `1. **证据核查**：${runId ? `关联了运行记录，请先执行 \`tp run get ${runId}\` 读取完整请求、响应与步骤日志。` : '如需补充运行证据，请先执行 `tp query runs` 或 `tp run get <runId>`。'}`,
        '2. **根因与影响面**：结合仓库源码定位可能触发该问题的代码路径与受影响功能模块。',
        '3. **回归补充**：给出最小复现步骤与建议补充的回归测试用例草稿。',
      ].join('\n'),
      context: contextLines.join('\n'),
    }
  }

  /** 构造「AI 盘点业务流程」任务（A14）：基于接口资产产出业务流程草稿。 */
  async function buildFlowInventoryAiTask(input: {
    modules: string[]
    interfaceCount: number
    scenarioCount: number
  }): Promise<AiSessionTask> {
    const publishedSpecs = await loadPublishedApiSpecs()
    const apiSpecs = input.modules.length > 0 ? apiSpecsForModules(publishedSpecs, input.modules) : publishedSpecs
    const flexibleScope = input.modules.length !== 1
    return {
      title: '请依据当前接口资产盘点业务流程，并通过 CLI 创建业务流程草稿：',
      skill: 'api-case-orchestration',
      instruction: [
        '请依据 `api-case-orchestration` 技能扫描当前工作区接口资产并盘点可编排的业务流程：',
        '',
        '1. **核对资产**：先执行 `tp query interfaces --limit 200` 与 `tp query scenarios --limit 200`，读取接口的 method、path、params、body、responseFields、authType 与已有流程，避免重复。',
        '2. **识别业务流程**：按登录鉴权、查询、创建、状态流转、清理等用户旅程归并接口；优先补齐当前尚无覆盖的关键业务链路。',
        '3. **创建草稿**：每条流程单独执行 `tp draft scenarios --stdin`，传入 JSON 对象 { name, description, module, steps }；steps 仅使用已存在的接口 ID，按顺序包含 request 步骤、必要的变量提取和关键断言。module 使用已有模块名称，或从接口名称/路径归纳一个简短模块名。',
        '4. **边界与汇总**：全部保持草稿，禁止确认、删除或修改已有流程与接口；不得写入真实凭据。完成后列出每条新增流程的 SCN 编号、名称、模块、接口节点数及依赖的接口编号。',
        '',
        apiSpecInstruction(apiSpecs, flexibleScope),
      ].join('\n'),
      context: [
        `- 当前接口总数：${input.interfaceCount}`,
        `- 当前流程总数：${input.scenarioCount}`,
        `- 已登记模块：${input.modules.length > 0 ? input.modules.join('、') : '尚无模块字段，请按业务语义归纳'}`,
        apiSpecContext(apiSpecs),
      ].join('\n'),
    }
  }

  /** 构造「AI 生成测试场景」任务（A14）：生成业务流程及配套用例草稿。 */
  async function buildFlowScenarioAiTask(input: {
    modules: string[]
    scenarioNames: string[]
  }): Promise<AiSessionTask> {
    const publishedSpecs = await loadPublishedApiSpecs()
    const apiSpecs = input.modules.length > 0 ? apiSpecsForModules(publishedSpecs, input.modules) : publishedSpecs
    const flexibleScope = input.modules.length !== 1
    return {
      title: '请针对当前接口资产生成新的业务流程测试场景，并写入流程与用例草稿：',
      skill: 'api-case-orchestration',
      instruction: [
        '请依据 `api-case-orchestration` 技能生成端到端业务流程测试场景：',
        '',
        '1. **盘点现状**：执行 `tp query interfaces --limit 200`、`tp query scenarios --limit 200` 与 `tp query cases --limit 200`，避免与已有流程和用例重复。',
        '2. **设计场景**：覆盖主流程、关键数据校验与失败类场景；流程要具备明确的前置变量、接口顺序、断言或提取、必要的公共夹具引用。',
        '3. **写入流程草稿**：每条流程单独执行 `tp draft scenarios --stdin`，提供 name、description、module、steps；steps 中的 request 步骤必须关联现有 interfaceId，module 请使用已登记模块或按业务归纳。',
        '4. **生成配套用例草稿**：流程创建成功后执行 `tp cases generate --scenario <SCN-ID>` 为每条新流程生成用例草稿，仅保留草稿，不要确认或删除任何资产。',
        '5. **汇总**：列出新增流程编号、模块、接口节点数，以及每个流程生成的用例数量与编号。',
        '',
        apiSpecInstruction(apiSpecs, flexibleScope),
      ].join('\n'),
      context: [
        `- 已登记模块：${input.modules.length > 0 ? input.modules.join('、') : '尚无，请按业务语义归纳'}`,
        `- 现有流程名称：${input.scenarioNames.length > 0 ? input.scenarioNames.slice(0, 30).join('、') : '暂无'}`,
        apiSpecContext(apiSpecs),
      ].join('\n'),
    }
  }

  /** 构造「按场景生成业务流」任务（A15）：盘点真实资产，匹配或新建流程并生成配套用例草稿，不自动运行。 */
  async function buildScenarioFlowGenerateAiTask(input: {
    scenario: string
    match: ScenarioMatchResult
    inventory: ScenarioInventory
  }): Promise<AiSessionTask> {
    const { scenario, match, inventory } = input
    const publishedSpecs = await loadPublishedApiSpecs()
    const matchedModules = Array.from(
      new Set(
        [
          ...match.candidates.map((item) => String(item.module ?? '').trim()),
          ...match.suggestedInterfaces.map((item) => String(item.module ?? '').trim()),
        ].filter(Boolean),
      ),
    )
    const apiSpecs = matchedModules.length > 0 ? apiSpecsForModules(publishedSpecs, matchedModules) : publishedSpecs
    const candidateLines =
      match.candidates.length > 0
        ? match.candidates
            .slice(0, 3)
            .map(
              (item) =>
                `- ${item.scenarioId}「${item.name}」状态=${item.status} 模块=${item.module} 得分=${item.score} 覆盖率=${item.coverage}；${item.reason}`,
            )
        : ['- 暂无候选匹配']
    const suggestedLines =
      match.suggestedInterfaces.length > 0
        ? match.suggestedInterfaces.map(
            (item) =>
              `- ${item.id} ${item.method} ${item.path}「${item.name}」（模块 ${item.module}，状态 ${item.status}）；params=[${item.params.join(', ')}]；responseFields=[${item.responseFields.join(', ')}]；errorCodes=[${item.errorCodes.join(', ')}]`,
          )
        : ['- 无直接命中的接口，请从完整盘点中按真实定义选择']
    return {
      title: '请按自然语言测试场景生成业务流程与配套用例草稿：',
      skill: 'api-case-orchestration',
      instruction: [
        '请依据 `api-case-orchestration` 技能，把下面的测试场景交给真实业务资产处理；不得凭空编造接口、字段或流程。',
        '',
        `**用户测试场景**：${scenario}`,
        '',
        '1. **先盘点再动手**：执行 `tp api inventory` 读取接口、依赖、已有业务流程、夹具与用例摘要；再执行 `tp api match-scenario --text <用户测试场景>` 核对匹配结果。下方“预匹配参考”仅作导航，必须用 CLI 结果核实。',
        '2. **匹配或新建**：若候选流程的业务目标、接口链路与用户场景一致，必须复用该已有流程（记录其 SCN 编号），不得新建重复流程；若用户明确要求新建独立流程，或确实没有合适候选，才通过 `tp draft scenarios --stdin` 新建流程草稿。新建时只使用盘点结果中真实存在的 interfaceId、params 与 responseFields，并选择真实已确认的夹具（fixtureId，可为空）；禁止编造接口编号、字段名或不存在的夹具。',
        '3. **并发表述**：用户要求并发/同时执行时，把相邻的非控制流 request 步骤通过 `parallel_with_next: true` 关联；失败处理与清理步骤按顺序编排。响应字段依据不足时不要虚构 JSON 路径，保留接口真实断言并在“缺依据项”说明。',
        '4. **生成配套用例**：流程创建或匹配成功后，执行 `tp cases generate --scenario <SCN-ID>` 生成草稿用例；若生成器失败，再用 `tp draft cases --stdin` 手工写入关联该 scenarioId 的草稿用例（仅引用真实接口与字段）。',
        '5. **草稿与边界**：全部保持草稿；本任务“暂不运行”，禁止带 `--env` 生成并运行、禁止执行任何接口、禁止确认/删除/启用流程或修改接口与夹具；不要写入真实凭据。',
        '6. **必须汇总**：盘点数量与模块；最终选择复用的已有流程编号或新建流程编号及原因；关联/生成的用例编号；使用的夹具（如有）；已发现但缺失的真实接口/字段依据（缺依据项）；所有产出均为草稿，需在界面人工确认后才能正式执行。',
        '',
        apiSpecInstruction(apiSpecs, matchedModules.length !== 1),
      ].join('\n'),
      context: [
        `- 实时盘点摘要：接口 ${inventory.counts.interfaces}（已确认 ${inventory.counts.confirmedInterfaces}）、依赖 ${inventory.counts.dependencies}、流程 ${inventory.counts.scenarios}（已确认 ${inventory.counts.confirmedScenarios}/草稿 ${inventory.counts.draftScenarios}）、夹具 ${inventory.counts.fixtures}（已确认 ${inventory.counts.confirmedFixtures}）、用例 ${inventory.counts.cases}。`,
        `- 服务端预匹配建议：${match.recommendation === 'match' ? '优先核对是否复用已有流程' : '倾向新建流程'}（置信度 ${match.confidence}）`,
        '- 预匹配候选（仅参考，最终以 CLI 核对为准）：',
        ...candidateLines,
        '- 预匹配相关接口（字段仅来自现有接口定义）：',
        ...suggestedLines,
        apiSpecContext(apiSpecs),
      ].join('\n'),
    }
  }

  return {
    buildFailureTriageAiTask,
    buildDbSqlAiTask,
    buildPerfScenarioAiTask,
    buildWebScriptAiTask,
    buildWebScriptFromCaseAiTask,
    buildCaseRevisionAiTask,
    buildAppScriptFromCaseAiTask,
    buildBatchWebScriptsAiTask,
    buildInterfaceAiTask,
    buildInterfaceBatchAiTask,
    buildScenarioAiTask,
    buildFixtureAiTask,
    buildRequirementOrganizeTask,
    buildPerfAiTask,
    buildCoverageGapAiTask,
    buildDependencyToScenarioAiTask,
    buildDependencyAnalysisAiTask,
    buildDefectTriageAiTask,
    buildFlowInventoryAiTask,
    buildFlowScenarioAiTask,
    buildScenarioFlowGenerateAiTask,
  }
}

/** 构造「待同步 / 上游变更预警」脚本一键交 AI 对比上游功能用例快照更新的提示词任务。 */
export async function buildScriptSyncAiTask(
  call: ApiCallFn,
  kind: 'web' | 'app' | 'scenario',
  script: { id: string; name: string; sourceCaseId?: string | null; syncStatus?: string },
): Promise<AiSessionTask> {
  const casesRes = await call('/tp/api/cases?limit=200').catch(() => ({ items: [] }))
  const allCases = asItems(casesRes)
  const linkedCases = allCases.filter((tc) => {
    if (script.sourceCaseId && tc.id === script.sourceCaseId) return true
    if (kind === 'web')
      return (
        tc.webScriptId === script.id || (Array.isArray(tc.linkedWebScripts) && tc.linkedWebScripts.includes(script.id))
      )
    if (kind === 'app')
      return (
        tc.appScriptId === script.id || (Array.isArray(tc.linkedAppScripts) && tc.linkedAppScripts.includes(script.id))
      )
    return tc.scenarioId === script.id || (Array.isArray(tc.linkedScenarios) && tc.linkedScenarios.includes(script.id))
  })
  const skill = kind === 'web' ? 'web-automation' : kind === 'app' ? 'app-automation' : 'api-case-orchestration'
  const cliRes = kind === 'web' ? 'web' : kind === 'app' ? 'app' : 'scenarios'
  const kindLabel = kind === 'web' ? 'Web 自动化脚本' : kind === 'app' ? 'APP 自动化脚本' : '接口节点流'

  const diffLines: string[] = []
  for (const tc of linkedCases.slice(0, 3)) {
    const snap = tc.lastApprovedSnapshot as
      { title?: string; preconditions?: string; steps?: string[]; approvedAt?: string } | undefined
    diffLines.push(`### 上游功能用例 ${String(tc.id)}：${String(tc.title ?? '')}`)
    if (snap) {
      diffLines.push(
        `- 旧版评审快照（${String(snap.approvedAt ?? '历史')}）：标题「${String(snap.title ?? '')}」，步骤：${(snap.steps ?? []).join(' → ') || '无'}`,
      )
    } else {
      diffLines.push('- 旧版评审快照：无（请直接对齐当前用例）')
    }
    diffLines.push(
      `- 当前最新版本：标题「${String(tc.title ?? '')}」，步骤：${Array.isArray(tc.steps) ? tc.steps.join(' → ') : '无'}`,
    )
  }

  return {
    title: `请对比上游功能用例快照差异，更新${kindLabel} ${script.id}（${script.name}）：`,
    skill,
    instruction: [
      `该${kindLabel}当前同步状态为「${script.syncStatus === 'pending_sync' ? '待同步' : '上游变更预警'}」，请依据 \`${skill}\` 技能完成同步修订：`,
      '',
      '1. **核对差异**：对比下方上游功能用例的旧版 `lastApprovedSnapshot` 与当前最新版本，找出变更的步骤、前置条件或预期断言。',
      `2. **写回更新**：通过 \`tp update ${cliRes} --id ${script.id} --stdin\` 更新脚本内容（保持安全边界，不硬编码明文凭据）。`,
      '3. **收尾汇报**：列出修改点及建议验证方式。',
    ].join('\n'),
    context:
      diffLines.length > 0
        ? diffLines.join('\n')
        : `- 关联脚本：${script.id}（${script.name}），暂未找到带快照的上游功能用例，请先查询最新用例列表对齐。`,
  }
}
