/**
 * 接口表单、行内调试与 AI 生成用例弹窗。
 */
import type React from 'react'
import type { ClientKit } from '../../kit.js'
import type { AiSessionTask } from '../../prompts.js'
import type { ApiItem, EnvItem, RunRecord } from './types.js'
import type { DbConnectionItem } from '../db.js'
import { toErrorMessage } from '../../../shared/utils.js'
import { groupDbConnectionOptions } from './database-options.js'
import { splitGenerationShards } from './generation-batch.js'

/** 手工登记与编辑接口时可选用的方法（HTTP 方法 + 多协议资产方法，与 INTERFACE_METHOD 对齐）。 */
const HTTP_METHOD_OPTIONS = [
  'GET',
  'POST',
  'PUT',
  'PATCH',
  'DELETE',
  'HEAD',
  'OPTIONS',
  'WS',
  'PUBLISH',
  'SUBSCRIBE',
] as const

type BodyFieldParam = { name: string; in: string; type?: string; required?: boolean }

/** 顶层请求体字段（嵌套字段以 . 或 [] 标记，暂不做逐层校验）。 */
export const topLevelBodyFields = (params: BodyFieldParam[] | undefined): BodyFieldParam[] =>
  (params ?? []).filter((param) => param.in === 'body' && !param.name.includes('.') && !param.name.includes('['))

const matchesParamType = (value: unknown, type: string | undefined): boolean => {
  if (!type) return true
  if (type === 'string') return typeof value === 'string'
  if (type === 'integer') return typeof value === 'number' && Number.isInteger(value)
  if (type === 'number') return typeof value === 'number' && Number.isFinite(value)
  if (type === 'boolean') return typeof value === 'boolean'
  if (type === 'array') return Array.isArray(value)
  if (type === 'object') return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
  return true
}

/** 按 OpenAPI 导入的字段类型与必填标记生成提示（不阻断执行，避免部分更新被误判）。 */
export function bodyFieldWarnings(text: string, params: BodyFieldParam[] | undefined): string[] {
  const trimmed = text.trim()
  if (!trimmed.startsWith('{')) return []
  let parsed: unknown
  try {
    parsed = JSON.parse(trimmed)
  } catch {
    return []
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return []
  const record = parsed as Record<string, unknown>
  const warnings: string[] = []
  for (const param of topLevelBodyFields(params)) {
    const present = Object.prototype.hasOwnProperty.call(record, param.name)
    if (!present) {
      if (param.required) warnings.push(`缺少必填字段「${param.name}」`)
      continue
    }
    if (!matchesParamType(record[param.name], param.type)) warnings.push(`字段「${param.name}」应为 ${param.type}`)
  }
  return warnings
}

export function createInterfacesFormSection(kit: ClientKit) {
  const {
    h,
    useState,
    call,
    useLoad,
    navigateWorkbench,
    startTestModeAiTask,
    Badge,
    Button,
    Select,
    Modal,
    ErrorBanner,
    Drawer,
    Field,
    showToast,
    AssertionsTable,
    buildInterfaceAiTask,
    buildInterfaceBatchAiTask,
    buildScenarioAiTask,
  } = kit

  /** 接口行内调试：选择环境执行一次，结果内联展示（与详情抽屉的调试区一致）。 */
  function InterfaceInlineDebug(props: { apiId: string }): JSX.Element {
    const envs = useLoad<{ items: EnvItem[] }>(() => call('/tp/api/environments?scope=api'), [])
    const [environmentId, setEnvironmentId] = useState('')
    const [running, setRunning] = useState(false)
    const [error, setError] = useState<string | null>(null)
    const [result, setResult] = useState<RunRecord | null>(null)
    const execute = async (): Promise<void> => {
      setRunning(true)
      setError(null)
      try {
        const data = await call('/tp/api/execute', {
          method: 'POST',
          body: JSON.stringify({ interfaceId: props.apiId, environmentId: environmentId || null }),
        })
        setResult(data.run as RunRecord)
      } catch (err) {
        setError(toErrorMessage(err))
      } finally {
        setRunning(false)
      }
    }
    return h(
      'div',
      { className: 'tp-inline-debug' },
      h(ErrorBanner, { error: envs.error ?? error }),
      h(
        'div',
        { className: 'tp-row tp-items-end' },
        h(
          Field,
          { label: '调试环境' },
          h(
            Select,
            {
              className: 'tp-select',
              value: environmentId,
              onChange: (event: React.ChangeEvent<HTMLSelectElement>) => setEnvironmentId(event.target.value),
              'aria-label': '调试环境',
            },
            h('option', { value: '' }, '不使用环境'),
            (envs.data?.items ?? []).map((env) => h('option', { key: env.id, value: env.id }, `${env.id} ${env.name}`)),
          ),
        ),
        h(
          'button',
          {
            type: 'button',
            className: 'tp-btn tp-btn-primary',
            disabled: running,
            onClick: () => {
              void execute()
            },
          },
          running ? '执行中…' : '执行',
        ),
      ),
      h('div', { className: 'tp-hint' }, '接口 path 拼到环境 baseUrl 后，变量以 {{name}} 替换；执行结果写入运行记录。'),
      result
        ? h(
            'div',
            { className: 'tp-exec-box' },
            h(
              'div',
              { className: 'tp-row tp-items-center tp-gap-2' },
              h('span', { className: 'tp-mono' }, `${result.request.method} ${result.request.url}`),
              h('span', { className: 'tp-mono' }, `${result.response?.status ?? '—'} · ${result.response?.ms ?? 0}ms`),
              h(Badge, { status: result.status }),
            ),
            result.error ? h('div', { className: 'tp-error' }, result.error) : null,
            h(AssertionsTable, { items: result.assertions ?? [] }),
            h(
              'pre',
              { className: 'tp-code' },
              result.response?.bodyPreview ? result.response.bodyPreview.slice(0, 4000) : '（空响应体）',
            ),
          )
        : null,
    )
  }

  /**
   * 手工登记 / 编辑接口抽屉：新建调用 POST /tp/api/interfaces（宿主固定 source=manual、status=draft），
   * 编辑调用 PATCH /tp/api/interfaces/:id；校验一律使用行内 .tp-input-err / .tp-field-err。
   */
  function InterfaceEditorDrawer(props: {
    mode: 'create' | 'edit'
    item?: ApiItem | null
    modules: string[]
    onClose: () => void
    onSaved: (message: string) => void
  }): JSX.Element {
    /** edit 模式下带出接口定义；create 模式全部为空。 */
    const source = props.mode === 'edit' ? (props.item ?? null) : null
    const [name, setName] = useState(source?.name ?? '')
    const [method, setMethod] = useState(source?.method ?? 'GET')
    const [path, setPath] = useState(source?.path ?? '')
    const [module, setModule] = useState(source?.module ?? '')
    const [summary, setSummary] = useState(source?.summary ?? '')
    const [contentType] = useState(source?.contentType ?? 'application/json')
    const [headersText, setHeadersText] = useState(() => {
      const headers = source?.headers ?? {}
      return Object.keys(headers).length > 0 ? JSON.stringify(headers, null, 2) : ''
    })
    const [body, setBody] = useState(source?.body ?? '')
    const [saving, setSaving] = useState(false)
    const [error, setError] = useState<string | null>(null)
    const [fieldErrors, setFieldErrors] = useState<{ name?: string; method?: string; path?: string; headers?: string }>(
      {},
    )
    const moduleOptionsId = 'tp-interface-module-options'

    /** 解析请求头文本：空文本表示不设置请求头，返回字符串即校验错误。 */
    const parseHeaders = (): Record<string, string> | string => {
      const trimmed = headersText.trim()
      if (!trimmed) return {}
      let parsed: unknown
      try {
        parsed = JSON.parse(trimmed)
      } catch (err) {
        return `请求头不是合法 JSON：${toErrorMessage(err)}`
      }
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed))
        return '请求头必须是 JSON 对象，例如 {"Authorization":"Bearer token"}'
      const headers: Record<string, string> = {}
      for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
        if (typeof value !== 'string') return `请求头的 ${key} 必须是字符串`
        headers[key] = value
      }
      return headers
    }

    const validate = (): boolean => {
      const next: typeof fieldErrors = {}
      if (!name.trim()) next.name = '请填写接口名称'
      if (!method) next.method = '请选择请求方法'
      if (!path.trim()) next.path = '请填写接口路径'
      else if (!path.trim().startsWith('/')) next.path = '接口路径必须以 / 开头，例如 /api/products'
      const headers = parseHeaders()
      if (typeof headers === 'string') next.headers = headers
      setFieldErrors(next)
      return Object.keys(next).length === 0
    }

    const save = async (): Promise<void> => {
      setError(null)
      if (!validate()) return
      const headers = parseHeaders()
      if (typeof headers === 'string') return
      setSaving(true)
      try {
        const payload = {
          name: name.trim(),
          method,
          path: path.trim(),
          module: module.trim(),
          summary: summary.trim(),
          headers,
          body,
          contentType,
        }
        if (source) {
          await call(`/tp/api/interfaces/${encodeURIComponent(source.id)}`, {
            method: 'PATCH',
            body: JSON.stringify(payload),
          })
          showToast.success(`已保存接口 ${source.id}`)
          props.onSaved(`接口 ${source.id} 已保存`)
        } else {
          // 宿主路由会固定写入 source='manual' 与 status='draft'，无需前端传来源。
          await call('/tp/api/interfaces', { method: 'POST', body: JSON.stringify(payload) })
          showToast.success('已新建接口（草稿）')
          props.onSaved('接口已登记（来源：手工），可继续调试或生成用例')
        }
        props.onClose()
      } catch (err) {
        setError(toErrorMessage(err))
      } finally {
        setSaving(false)
      }
    }

    return h(
      Drawer,
      {
        title: source ? '编辑接口' : '新建接口',
        subtitle: source ? `${source.id} · 手工维护接口定义` : '手动登记接口定义；保存后可调试、生成用例',
        wide: true,
        dirty: source
          ? Boolean(
              name !== source.name ||
              method !== source.method ||
              path !== source.path ||
              module !== (source.module ?? '') ||
              summary !== (source.summary ?? ''),
            )
          : Boolean(name.trim() || path.trim() || summary.trim() || body.trim()),
        onClose: props.onClose,
        footer: h(
          'div',
          { className: 'tp-drawer-foot-split' },
          h('span', { className: 'tp-hint' }, source ? `ID：${source.id}` : '手工维护接口定义'),
          h(
            'div',
            { className: 'tp-drawer-foot-group' },
            h(Button, { onClick: props.onClose }, '取消'),
            h(
              Button,
              {
                variant: 'primary',
                disabled: saving,
                onClick: () => {
                  void save()
                },
              },
              saving ? '保存中…' : source ? '保存修改' : '登记接口',
            ),
          ),
        ),
      },
      h(ErrorBanner, { error }),
      h(
        'div',
        { className: 'tp-stack tp-gap-3' },
        h(
          'div',
          { className: 'tp-field' },
          h('label', null, '接口名称 *'),
          h('input', {
            className: `tp-input${fieldErrors.name ? ' tp-input-err' : ''}`,
            value: name,
            onChange: (event: React.ChangeEvent<HTMLInputElement>) => {
              setName(event.target.value)
              if (fieldErrors.name) setFieldErrors((prev) => ({ ...prev, name: undefined }))
            },
            placeholder: '例如：商品列表',
            'aria-label': '接口名称',
          }),
          fieldErrors.name ? h('div', { className: 'tp-field-err' }, fieldErrors.name) : null,
        ),
        h(
          'div',
          { className: 'tp-row tp-items-start tp-gap-3' },
          h(
            'div',
            { className: 'tp-field', style: { flex: '0 0 132px' } },
            h('label', null, '请求方法 *'),
            h(
              Select,
              {
                className: 'tp-select',
                value: method,
                onChange: (event: React.ChangeEvent<HTMLSelectElement>) => {
                  setMethod(event.target.value)
                  if (fieldErrors.method) setFieldErrors((prev) => ({ ...prev, method: undefined }))
                },
                'aria-label': '请求方法',
              },
              HTTP_METHOD_OPTIONS.map((entry) => h('option', { key: entry, value: entry }, entry)),
            ),
            fieldErrors.method ? h('div', { className: 'tp-field-err' }, fieldErrors.method) : null,
          ),
          h(
            'div',
            { className: 'tp-field tp-flex-1' },
            h('label', null, '接口路径 *'),
            h('input', {
              className: `tp-input tp-mono${fieldErrors.path ? ' tp-input-err' : ''}`,
              value: path,
              onChange: (event: React.ChangeEvent<HTMLInputElement>) => {
                setPath(event.target.value)
                if (fieldErrors.path) setFieldErrors((prev) => ({ ...prev, path: undefined }))
              },
              placeholder: '/api/products',
              'aria-label': '接口路径',
            }),
            fieldErrors.path
              ? h('div', { className: 'tp-field-err' }, fieldErrors.path)
              : h('div', { className: 'tp-hint' }, '路径以 / 开头，执行时拼接到运行环境 baseUrl 之后。'),
          ),
        ),
        h(
          'div',
          { className: 'tp-field' },
          h('label', null, '所属模块'),
          h('input', {
            className: 'tp-input',
            value: module,
            list: moduleOptionsId,
            onChange: (event: React.ChangeEvent<HTMLInputElement>) => setModule(event.target.value),
            placeholder: '例如：商品 / 用户（可输入，也可从已有模块中选择）',
            'aria-label': '所属模块',
          }),
          h(
            'datalist',
            { id: moduleOptionsId },
            props.modules.map((entry) => h('option', { key: entry, value: entry })),
          ),
          h('div', { className: 'tp-hint' }, '可从已有模块中选择，也可直接输入新模块名；留空时归入「默认」模块。'),
        ),
        h(
          'div',
          { className: 'tp-field' },
          h('label', null, '接口说明'),
          h('textarea', {
            className: 'tp-input tp-textarea',
            style: { minHeight: 72 },
            value: summary,
            onChange: (event: React.ChangeEvent<HTMLTextAreaElement>) => setSummary(event.target.value),
            placeholder: '简要说明接口用途、业务约束或前置条件',
          }),
        ),
        h(
          'div',
          { className: 'tp-field' },
          h('label', null, '请求头（JSON 对象，可选）'),
          h('textarea', {
            className: `tp-input tp-textarea tp-mono${fieldErrors.headers ? ' tp-input-err' : ''}`,
            style: { minHeight: 86 },
            value: headersText,
            onChange: (event: React.ChangeEvent<HTMLTextAreaElement>) => {
              setHeadersText(event.target.value)
              if (fieldErrors.headers) setFieldErrors((prev) => ({ ...prev, headers: undefined }))
            },
            placeholder: '{\n  "Authorization": "Bearer {{token}}"\n}',
          }),
          fieldErrors.headers
            ? h('div', { className: 'tp-field-err' }, fieldErrors.headers)
            : h('div', { className: 'tp-hint' }, '支持 {{变量}}，执行时按运行环境变量替换；留空表示不设置请求头。'),
        ),
        h(
          'div',
          { className: 'tp-field' },
          h('label', null, '请求体（原文，可选）'),
          h('textarea', {
            className: 'tp-input tp-textarea tp-mono',
            style: { minHeight: 120 },
            value: body,
            onChange: (event: React.ChangeEvent<HTMLTextAreaElement>) => setBody(event.target.value),
            placeholder: '{"product_id":"P-1001","quantity":1}',
          }),
          h(
            'div',
            { className: 'tp-hint' },
            '按原文保存与发送；JSON 建议保留合法结构，保存后可在「调试」标签继续调整。',
          ),
        ),
      ),
    )
  }

  /** 「生成用例」弹窗：AI 自动分析测试范围 + 预执行环境 + 可选项目数据库。 */
  function GenerateCasesDrawer(props: {
    target: 'interface' | 'scenario'
    targetId: string
    targetName: string
    onClose: () => void
  }): JSX.Element {
    const [envId, setEnvId] = useState('')
    const [dbId, setDbId] = useState('')
    /** A9：生成对象范围（当前接口 / 勾选接口 / 全部接口）。 */
    const [scope, setScope] = useState<'current' | 'selected' | 'all'>('current')
    const [selectedIds, setSelectedIds] = useState<Record<string, boolean>>(() => ({ [props.targetId]: true }))
    const [interfaceSearch, setInterfaceSearch] = useState('')
    /** A9：并行子代理会话数量（超出目标数时按目标数收敛）。 */
    const [shards, setShards] = useState('2')
    /** A9：预执行范围（仅生成草稿 / 仅只读接口 / 全部接口）。 */
    const [preExec, setPreExec] = useState<'draft' | 'readonly' | 'all'>('readonly')
    /** G2：高风险接口确认卡处置（默认拒绝发请求，标记「未发请求」）。 */
    const [highRiskPolicy, setHighRiskPolicy] = useState<'reject_not_sent' | 'allow_execute'>('reject_not_sent')
    /** 「AI 自动分析测试范围」开关：默认开启，关闭后跳过范围分析与覆盖核对。 */
    const [analyzeScope, setAnalyzeScope] = useState(true)
    const [aiBusy, setAiBusy] = useState(false)
    const [aiError, setAiError] = useState<string | null>(null)
    const envs = useLoad<{ items: EnvItem[] }>(() => call('/tp/api/environments?scope=api'), [])
    const dbs = useLoad<{ items: DbConnectionItem[] }>(() => call('/tp/api/db/connections'), [])
    const interfaces = useLoad<{ items: ApiItem[] }>(
      () => (props.target === 'interface' ? call('/tp/api/interfaces?limit=1000') : Promise.resolve({ items: [] })),
      [],
    )
    /** #102：生成用例自动应用当前工作区已确认的最新团队规范。 */
    const specs = useLoad<{ items: Array<Record<string, any>> }>(() => call('/tp/api/case-specs?status=confirmed'), [])
    /** A17：已发布生效的接口测试规范，生成任务按目标模块适用范围自动引用对应版本。 */
    const apiSpecs = useLoad<{ items: Array<Record<string, any>> }>(
      () => call('/tp/api/api-specs?status=published'),
      [],
    )
    const envItems = envs.data?.items ?? []
    const dbItems = dbs.data?.items ?? []
    const interfaceItems = interfaces.data?.items ?? []
    const dbOptionGroups = groupDbConnectionOptions(dbItems)
    const teamSpec = (specs.data?.items ?? [])[0] ?? null
    const publishedApiSpecs = apiSpecs.data?.items ?? []
    const normalizedSearch = interfaceSearch.trim().toLowerCase()
    const visibleInterfaces = interfaceItems.filter((item) => {
      if (!normalizedSearch) return true
      return [item.id, item.name, item.method, item.path, item.module]
        .join(' ')
        .toLowerCase()
        .includes(normalizedSearch)
    })
    const selectedInterfaceItems = interfaceItems.filter((item) => selectedIds[item.id])
    const multiScope = props.target === 'interface' && scope !== 'current'
    const targetCount =
      props.target !== 'interface' || scope === 'current'
        ? 1
        : scope === 'all'
          ? interfaceItems.length
          : selectedInterfaceItems.length
    const isHighRiskApi = (item: { method?: string; path?: string; name?: string }): boolean => {
      const text = `${item.path ?? ''} ${item.name ?? ''}`
      return /\/reset|\/dev\/|重置|改密|password|停用|disable|批量|上限|造数/i.test(text)
    }
    const targetApiCandidates =
      props.target === 'scenario'
        ? [{ method: '', path: '', name: props.targetName }]
        : scope === 'current'
          ? interfaceItems.filter((item) => item.id === props.targetId)
          : scope === 'all'
            ? interfaceItems
            : selectedInterfaceItems
    const highRiskTargets = targetApiCandidates.filter(isHighRiskApi)
    const shardOptions = Array.from({ length: Math.max(1, Math.min(4, targetCount || 1)) }, (_, index) =>
      String(index + 1),
    )
    const shardCount = multiScope ? Math.max(1, Math.min(Number(shards) || 1, targetCount || 1)) : 1
    const preExecHint =
      preExec === 'draft'
        ? '只生成/复用草稿，不执行任何接口请求；全部预执行项单列未执行。'
        : preExec === 'readonly'
          ? '仅对 HTTP GET/HEAD 只读接口执行预执行；写请求、其他协议、缺少变量/凭据或不可达时单列未执行。'
          : '全部接口可按所选环境预执行；写请求/删除/重置等高风险动作需在会话内由你明确确认范围，未确认或被拒绝时单列未执行。'

    const launchAiSession = async (): Promise<void> => {
      setAiBusy(true)
      setAiError(null)
      try {
        const selectedEnv = envItems.find((e) => e.id === envId) ?? null
        const selectedDb = dbItems.find((d) => d.id === dbId) ?? null
        const extraCtx = [
          selectedEnv
            ? `- 预执行环境：${selectedEnv.id} ${selectedEnv.name}（${selectedEnv.baseUrl}）`
            : '- 预执行环境：未选择（未选择时所有预执行项列为未执行，不发起请求）',
          selectedDb
            ? `- 项目数据库（可选，只读）：${selectedDb.id} ${selectedDb.name}（${selectedDb.kind ?? '数据库'}${selectedDb.database ? ` / ${selectedDb.database}` : ''}）；仅可使用只读查询核对表结构与数据（如 tp db schema / tp db sql），禁止写库；连接失败或缺少只读权限时列入缺依据/未执行，不得写入凭据。可结合表结构补充数据库断言。`
            : '- 项目数据库：仅接口测试',
          `- 预执行范围：${
            preExec === 'draft'
              ? '仅生成草稿（不执行接口请求）'
              : preExec === 'readonly'
                ? '仅只读接口预执行（HTTP GET/HEAD）'
                : '全部接口预执行（写操作/高风险动作必须在会话内明确确认）'
          }`,
          analyzeScope
            ? '- 测试范围分析：开启（先核对文档与已有覆盖，整理范围后再生成）'
            : '- 测试范围分析：跳过（不执行范围分析与覆盖率核对，直接生成）',
        ].join('\n')
        const scopeInstruction = analyzeScope
          ? [
              '',
              '5. **测试范围分析**（已开启）：先核对接口文档、请求参数与已有关联用例，整理本次测试范围（正常 / 边界 / 异常 / 安全），再按该范围生成用例草稿；结果汇总需注明本次覆盖范围与未覆盖点。',
            ].join('\n')
          : [
              '',
              '5. **测试范围分析**（已跳过）：不要执行接口分析、范围整理与覆盖率核对，直接依据当前接口 / 节点流定义生成用例草稿；结果汇总需注明本次未执行测试范围分析。',
            ].join('\n')
        const summaryInstruction = [
          '',
          '6. **结果汇总分类**：完成后必须严格按「已生成/复用」「预执行结果」「缺依据项」「未执行项」四节汇总；每个接口/节点流都列出新增用例编号、复用用例编号、覆盖点与缺依据点。缺少接口文档、字段示例或预期依据的用例列入「缺依据项」并说明缺什么；预执行失败的真实运行编号与断言明细列入「预执行结果」，未执行或受阻的项列入「未执行项」并写明原因。缺依据或未执行的用例一律不得标为通过，预执行结论必须来自平台真实运行结果，不得伪造编号、请求或结果。草稿由人在界面确认后才能正式保存，AI 不得自动确认。',
        ].join('\n')
        const preExecInstruction = [
          '',
          preExec === 'draft'
            ? '7. **预执行**：本次预执行范围为「仅生成草稿」，不调用 `tp api run` / `tp run scenario`，也不发起任何接口请求；全部预执行项列入「未执行项（仅生成草稿）」，不得标为通过。'
            : !selectedEnv
              ? '7. **预执行**：本次未选择预执行环境，全部预执行项列入「未执行项（未选择预执行环境）」，不得发起任何接口请求或标为通过；仅完成草稿生成/复用。'
              : preExec === 'readonly'
                ? `7. **预执行验证（仅只读）**：${
                    props.target === 'interface'
                      ? `仅对 HTTP GET/HEAD 接口，在说明目标后使用 \`tp api run <API-###> --env ${selectedEnv.id}\` 真实预执行，并以返回的 runId 与断言明细回报`
                      : `仅当节点流全部步骤为只读 HTTP GET/HEAD 时，在说明目标后使用 \`tp run scenario <SCN-###> --env ${selectedEnv.id}\` 真实预执行，并按返回结果汇总`
                  }；写接口/写步骤、WS/MQTT 或其他非只读项、缺少变量/凭据或环境不可达时列入「未执行项」并说明原因。严禁调用任何写接口或破坏性接口，严禁伪造请求头/凭据或修改环境白名单。`
                : `7. **预执行验证（全部接口）**：草稿资产可直接按技能使用 \`${props.target === 'interface' ? 'tp api run <API-###> --env ' + selectedEnv.id : 'tp run scenario <SCN-###> --env ' + selectedEnv.id}\` 真实预执行（草稿本身仍保留 draft 标识供界面确认）。${
                    highRiskTargets.length > 0 && highRiskPolicy === 'reject_not_sent'
                      ? `**高风险确认结果：已拒绝向高风险接口发起真实请求**（命中：${highRiskTargets
                          .map((i) => i.path || i.name)
                          .slice(0, 8)
                          .join(
                            '、',
                          )}），请保留用例草稿并写入 \`executionDisposition: "not_sent"\` 与 \`dispositionReason\`，列入「未执行项（未发请求）」。`
                      : highRiskTargets.length > 0 && highRiskPolicy === 'allow_execute'
                        ? '**高风险确认结果：用户已在确认卡显式授权执行高风险接口**；请仅按约定参数范围执行，执行后如实汇报结果。'
                        : '遇到重置、改密、停用、上限造数等破坏性动作须先在会话内明确列出接口、环境与影响范围并向我确认，被拒绝项保留草稿并标 `executionDisposition: "not_sent"`（未发请求）。'
                  }`,
        ].join('\n')
        let tasks: AiSessionTask[] = []
        if (props.target === 'scenario') {
          const baseTask = await buildScenarioAiTask(props.targetId, props.targetName)
          tasks = [
            {
              ...baseTask,
              instruction: `${baseTask.instruction}${scopeInstruction}${summaryInstruction}${preExecInstruction}`,
              context: `${baseTask.context}\n${extraCtx}`,
            },
          ]
        } else if (scope === 'current') {
          const baseTask = await buildInterfaceAiTask(props.targetId, props.targetName)
          tasks = [
            {
              ...baseTask,
              instruction: `${baseTask.instruction}${scopeInstruction}${summaryInstruction}${preExecInstruction}`,
              context: `${baseTask.context}\n${extraCtx}`,
            },
          ]
        } else {
          const targets = scope === 'all' ? interfaceItems : selectedInterfaceItems
          if (targets.length === 0) throw new Error('请至少选择一个接口后再开始生成')
          const groups = splitGenerationShards(targets, shardCount)
          for (const [groupIndex, slice] of groups.entries()) {
            const baseTask = await buildInterfaceBatchAiTask(
              slice.map((item) => ({
                id: item.id,
                name: item.name,
                method: item.method,
                path: item.path,
                module: item.module,
                protocol: item.protocol,
              })),
            )
            tasks.push({
              ...baseTask,
              title: `${baseTask.title.slice(0, -1)}（第 ${groupIndex + 1}/${groups.length} 组，共 ${slice.length} 个）：`,
              instruction: `${baseTask.instruction}${scopeInstruction}${summaryInstruction}${preExecInstruction}`,
              context: `${baseTask.context}\n${extraCtx}`,
            })
          }
        }
        let sent = 0
        try {
          for (const task of tasks) {
            await startTestModeAiTask(task)
            sent += 1
          }
        } catch (error) {
          if (sent > 0) {
            throw new Error(
              `已发送 ${sent} 个会话，后续会话启动失败：${toErrorMessage(error)}。请先查看已启动会话，避免重复发送已覆盖的目标。`,
              { cause: error },
            )
          }
          throw error
        }
        props.onClose()
      } catch (err) {
        setAiError(toErrorMessage(err))
      } finally {
        setAiBusy(false)
      }
    }

    return h(
      Modal,
      {
        title: '生成用例',
        description: `${props.targetId} · ${props.targetName}`,
        wide: true,
        onClose: props.onClose,
        footer: h(
          'div',
          { className: 'tp-row tp-flex-end' },
          h(Button, { onClick: props.onClose }, '暂不生成'),
          h(
            Button,
            {
              variant: 'primary',
              disabled: aiBusy || (multiScope && targetCount === 0),
              onClick: () => {
                void launchAiSession()
              },
            },
            aiBusy ? '正在进入对话…' : '开始 AI 生成',
          ),
        ),
      },
      h(
        'div',
        { className: 'tp-stack tp-gap-3' },
        h(ErrorBanner, { error: aiError }),
        h(
          'div',
          {
            className: 'tp-text-sm tp-text-secondary tp-pb-2',
            style: { borderBottom: '.5px solid var(--tp-border-1)' },
          },
          analyzeScope
            ? `接口分析 → 自动整理测试范围 → 用例生成 → ${preExec === 'draft' || !envId ? '结果汇总（不预执行）' : '预执行验证'}`
            : `用例生成 → ${preExec === 'draft' || !envId ? '结果汇总（不预执行）' : '预执行验证'}（已跳过接口分析与范围整理）`,
        ),
        h(
          'div',
          { className: 'tp-hint tp-pb-2', style: { borderBottom: '.5px solid var(--tp-border-1)' } },
          teamSpec
            ? `团队用例规范：${String(teamSpec.id)}（v${String(teamSpec.version)}）${teamSpec.title ? ` · ${String(teamSpec.title)}` : ''}；本次生成按「团队规范优先、内置兜底」的字段级规则执行，结果将记录规范编号与版本。`
            : '团队用例规范：当前工作区未配置已确认的规范，本次生成按内置规范执行（结果规范来源记为内置规范）。',
        ),
        h(
          'div',
          { className: 'tp-hint tp-pb-2', 'data-testid': 'generate-api-specs' },
          publishedApiSpecs.length > 0
            ? `接口测试规范：已发布生效 ${publishedApiSpecs.length} 条（${publishedApiSpecs
                .map(
                  (item) =>
                    `${String(item.id)} v${String(item.version)}${item.title ? ` ${String(item.title)}` : ''}${item.scope ? ` · 适用于 ${String(item.scope)}` : ' · 全部接口'}`,
                )
                .join('；')}）；本次任务将按目标模块适用范围自动引用对应版本。`
            : '接口测试规范：当前工作区暂无已发布生效的规范，本次生成按技能内置约定执行。',
        ),
        props.target === 'interface'
          ? h(
              'div',
              { className: 'tp-field' },
              h('label', null, '生成对象'),
              h(
                Select,
                {
                  value: scope,
                  'aria-label': '生成对象',
                  onChange: (event: React.ChangeEvent<HTMLSelectElement>) =>
                    setScope(event.target.value as 'current' | 'selected' | 'all'),
                },
                h('option', { value: 'current' }, `当前接口（${props.targetId}）`),
                h('option', { value: 'selected' }, `选定接口（已选 ${selectedInterfaceItems.length} 个）`),
                h('option', { value: 'all' }, `全部接口（${interfaceItems.length} 个）`),
              ),
              scope === 'selected'
                ? h(
                    'div',
                    { className: 'tp-stack tp-gap-2' },
                    h('input', {
                      type: 'search',
                      className: 'tp-input',
                      'aria-label': '搜索接口',
                      placeholder: '搜索接口编号 / 名称 / 方法 / 路径',
                      value: interfaceSearch,
                      onChange: (event: React.ChangeEvent<HTMLInputElement>) => setInterfaceSearch(event.target.value),
                    }),
                    h(
                      'div',
                      { className: 'tp-row tp-gap-2 tp-flex-wrap' },
                      h(
                        Button,
                        {
                          size: 'sm',
                          onClick: () => {
                            setSelectedIds((previous) => {
                              const next = { ...previous }
                              for (const item of visibleInterfaces) next[item.id] = true
                              return next
                            })
                          },
                        },
                        '全选当前结果',
                      ),
                      h(Button, { size: 'sm', onClick: () => setSelectedIds({}) }, '清空选择'),
                    ),
                    interfaces.loading
                      ? h('div', { className: 'tp-hint' }, '正在加载接口列表…')
                      : interfaces.error
                        ? h(ErrorBanner, { error: interfaces.error })
                        : visibleInterfaces.length === 0
                          ? h('div', { className: 'tp-hint' }, '没有匹配的接口')
                          : h(
                              'div',
                              { className: 'tp-check-list', 'aria-label': '接口选择列表' },
                              visibleInterfaces.map((item) =>
                                h(
                                  'label',
                                  { key: item.id, className: 'tp-check-item' },
                                  h('input', {
                                    type: 'checkbox',
                                    checked: Boolean(selectedIds[item.id]),
                                    'aria-label': `${item.id} ${item.name}`,
                                    onChange: (event: React.ChangeEvent<HTMLInputElement>) =>
                                      setSelectedIds((previous) => ({
                                        ...previous,
                                        [item.id]: event.target.checked,
                                      })),
                                  }),
                                  `${item.id} · ${item.method} ${item.path} · ${item.name} · ${item.module}`,
                                ),
                              ),
                            ),
                  )
                : null,
              scope === 'all'
                ? h(
                    'div',
                    { className: 'tp-hint tp-m-0' },
                    `全部 ${interfaceItems.length} 个接口会平均分配给并行子代理会话，每个会话按顺序逐个处理。${
                      interfaceItems.length > 20 ? '目标较多，建议提高并行会话数并预留足够时长。' : ''
                    }`,
                  )
                : null,
            )
          : null,
        multiScope
          ? h(
              'div',
              { className: 'tp-field' },
              h('label', null, '并行子代理会话'),
              h(
                Select,
                {
                  value: String(Math.min(Number(shards) || 1, shardOptions.length)),
                  'aria-label': '并行子代理会话',
                  onChange: (event: React.ChangeEvent<HTMLSelectElement>) => setShards(event.target.value),
                },
                shardOptions.map((count) => h('option', { key: count, value: count }, `${count} 个会话`)),
              ),
              h(
                'div',
                { className: 'tp-hint tp-m-0' },
                `本次将启动 ${shardCount} 个并行子代理会话，处理 ${targetCount} 个接口；每个会话独立运行、按顺序处理分配到的接口。`,
              ),
            )
          : null,
        h(
          'div',
          { className: 'tp-flex-col tp-gap-1' },
          h(
            'div',
            { className: 'tp-row tp-flex-between' },
            h(
              'strong',
              { className: 'tp-text-base', style: { color: 'var(--tp-text-primary)' } },
              'AI 自动分析测试范围',
            ),
            h(
              'button',
              {
                type: 'button',
                role: 'switch',
                'aria-checked': analyzeScope,
                'aria-label': 'AI 自动分析测试范围',
                className: `tp-switch${analyzeScope ? ' tp-switch-on' : ''}`,
                onClick: () => setAnalyzeScope((enabled) => !enabled),
              },
              h('span', { className: 'tp-switch-thumb' }),
            ),
          ),
          h(
            'div',
            { className: 'tp-hint tp-m-0' },
            analyzeScope
              ? '开启后，AI 先核对接口文档与已有覆盖并整理测试范围（正常 / 边界 / 异常 / 安全），再生成用例草稿并支持按所选环境预执行。'
              : '已关闭范围分析：AI 跳过接口分析与覆盖核对，直接依据当前定义生成用例草稿，结果汇总会注明未执行测试范围分析。',
          ),
        ),
        h(
          'div',
          { className: 'tp-field' },
          h('label', null, '预执行环境'),
          h(
            Select,
            {
              value: envId,
              onChange: (event: React.ChangeEvent<HTMLSelectElement>) => setEnvId(event.target.value),
              'aria-label': '预执行环境',
            },
            h('option', { value: '' }, envItems.length > 0 ? '未选择环境（不执行预执行）' : '未配置环境'),
            envItems.map((item) =>
              h('option', { key: item.id, value: item.id }, `${item.id} · ${item.name} · ${item.baseUrl}`),
            ),
          ),
        ),
        h(
          'div',
          { className: 'tp-field' },
          h('label', null, '预执行范围'),
          h(
            Select,
            {
              value: preExec,
              'aria-label': '预执行范围',
              onChange: (event: React.ChangeEvent<HTMLSelectElement>) =>
                setPreExec(event.target.value as 'draft' | 'readonly' | 'all'),
            },
            h('option', { value: 'draft' }, '仅生成草稿（不执行）'),
            h('option', { value: 'readonly' }, '仅只读接口（GET/HEAD，推荐）'),
            h('option', { value: 'all' }, '全部接口（写操作需会话内确认）'),
          ),
          h(
            'div',
            { className: 'tp-hint tp-m-0' },
            preExecHint,
            preExec !== 'draft' && !envId
              ? ' 未选择预执行环境：预执行项将列入「未执行项」，不发起请求、不标为通过。'
              : '',
          ),
        ),
        preExec === 'all' && highRiskTargets.length > 0
          ? h(
              'div',
              {
                className: 'tp-surface-box tp-flex-col tp-gap-2',
                'data-testid': 'high-risk-confirm-card',
                style: { borderColor: 'var(--tp-danger-border)', background: 'var(--tp-danger-fill)' },
              },
              h(
                'strong',
                { className: 'tp-text-sm' },
                `高风险操作确认卡（命中 ${highRiskTargets.length} 个高风险目标）`,
              ),
              h(
                'div',
                { className: 'tp-hint tp-text-sm' },
                highRiskTargets
                  .slice(0, 6)
                  .map((i) => `${i.method ? i.method + ' ' : ''}${i.path || i.name}`)
                  .join('；'),
              ),
              h(
                'label',
                { className: 'tp-flex-row tp-gap-2 tp-text-sm' },
                h('input', {
                  type: 'radio',
                  name: 'tp-high-risk-policy',
                  checked: highRiskPolicy === 'reject_not_sent',
                  onChange: () => setHighRiskPolicy('reject_not_sent'),
                }),
                '拒绝向高风险接口发请求，保留用例并标为「未发请求」（推荐）',
              ),
              h(
                'label',
                { className: 'tp-flex-row tp-gap-2 tp-text-sm' },
                h('input', {
                  type: 'radio',
                  name: 'tp-high-risk-policy',
                  checked: highRiskPolicy === 'allow_execute',
                  onChange: () => setHighRiskPolicy('allow_execute'),
                }),
                '我已确认风险，允许向上述高风险目标发送真实请求',
              ),
            )
          : null,
        h(
          'div',
          { className: 'tp-field' },
          h('label', null, '项目数据库（可选）'),
          h(
            Select,
            {
              value: dbId,
              onChange: (event: React.ChangeEvent<HTMLSelectElement>) => setDbId(event.target.value),
              'aria-label': '项目数据库',
              searchable: true,
            },
            h('option', { value: '' }, '仅接口测试'),
            dbOptionGroups.map((group) =>
              h(
                'optgroup',
                { key: group.kind, label: group.label },
                group.items.map((item) =>
                  h(
                    'option',
                    { key: item.value, value: item.value, disabled: item.disabled, title: item.reason },
                    item.label,
                  ),
                ),
              ),
            ),
          ),
        ),
        h(
          'div',
          { className: 'tp-row tp-flex-between tp-flex-wrap tp-gap-2' },
          h(
            'span',
            { className: 'tp-hint tp-field-flex-lg' },
            '可先完成分析和用例生成；AI 只写入草稿，由人在界面确认后才正式保存。结果汇总须分列「已生成/复用」「预执行结果」「缺依据项」「未执行项」，缺依据或未执行不得标为通过；未配置或无法读取环境时，不执行接口请求，也不切换到其他环境。',
          ),
          h(
            Button,
            {
              size: 'sm',
              onClick: () => {
                props.onClose()
                navigateWorkbench('api', 'environments')
              },
            },
            '配置测试环境',
          ),
        ),
      ),
    )
  }

  return { InterfaceInlineDebug, InterfaceEditorDrawer, GenerateCasesDrawer }
}
