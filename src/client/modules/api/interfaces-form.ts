/**
 * 接口表单、行内调试与 AI 生成用例弹窗。
 */
import type React from 'react'
import type { ClientKit } from '../../kit.js'
import type { ApiItem, EnvItem, RunRecord } from './types.js'
import type { DbConnectionItem } from '../db.js'
import { toErrorMessage } from '../../../shared/utils.js'
import { groupDbConnectionOptions } from './database-options.js'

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
    /** 「AI 自动分析测试范围」开关：默认开启，关闭后跳过范围分析与覆盖核对。 */
    const [analyzeScope, setAnalyzeScope] = useState(true)
    const [aiBusy, setAiBusy] = useState(false)
    const [aiError, setAiError] = useState<string | null>(null)
    const envs = useLoad<{ items: EnvItem[] }>(() => call('/tp/api/environments?scope=api'), [])
    const dbs = useLoad<{ items: DbConnectionItem[] }>(() => call('/tp/api/db/connections'), [])
    /** #102：生成用例自动应用当前工作区已确认的最新团队规范。 */
    const specs = useLoad<{ items: Array<Record<string, any>> }>(() => call('/tp/api/case-specs?status=confirmed'), [])
    const envItems = envs.data?.items ?? []
    const dbItems = dbs.data?.items ?? []
    const dbOptionGroups = groupDbConnectionOptions(dbItems)
    const teamSpec = (specs.data?.items ?? [])[0] ?? null

    const launchAiSession = async (): Promise<void> => {
      setAiBusy(true)
      setAiError(null)
      try {
        const baseTask =
          props.target === 'interface'
            ? await buildInterfaceAiTask(props.targetId, props.targetName)
            : await buildScenarioAiTask(props.targetId, props.targetName)
        const selectedEnv = envItems.find((e) => e.id === envId) ?? null
        const selectedDb = dbItems.find((d) => d.id === dbId) ?? null
        const extraCtx = [
          selectedEnv
            ? `- 预执行环境：${selectedEnv.id} ${selectedEnv.name}（${selectedEnv.baseUrl}）`
            : '- 预执行环境：未指定（仅生成用例草稿，不发起接口请求）',
          selectedDb
            ? `- 项目数据库：${selectedDb.id} ${selectedDb.name}（可结合表结构补充数据库断言）`
            : '- 项目数据库：仅接口测试',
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
        await startTestModeAiTask({
          ...baseTask,
          instruction: `${baseTask.instruction}${scopeInstruction}`,
          context: `${baseTask.context}\n${extraCtx}`,
        })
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
              disabled: aiBusy,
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
            ? '接口分析 → 自动整理测试范围 → 用例生成 → 预执行验证'
            : '用例生成 → 预执行验证（已跳过接口分析与范围整理）',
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
            h('option', { value: '' }, envItems.length > 0 ? '未选择环境（仅生成草稿）' : '未配置环境'),
            envItems.map((item) =>
              h('option', { key: item.id, value: item.id }, `${item.id} · ${item.name} · ${item.baseUrl}`),
            ),
          ),
        ),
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
            '可先完成分析和用例生成；未配置或无法读取环境时，不执行接口请求，也不切换到其他环境。',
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
