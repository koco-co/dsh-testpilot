/**
 * 接口自动化「测试用例（节点流）」抽屉与结果视图：执行结果、历史对比、执行参数抽屉与步骤编排抽屉。
 */
import type React from 'react'
import type { ClientKit } from '../kit.js'
import { isRunActive, runStatusLabel } from '../workbench-config.js'
import {
  assertionDraftsOf,
  createRulesEditor,
  extractDraftsOf,
  rulesDirty,
  validateRules,
  type RulesErrors,
} from '../rules-editor.js'
import {
  WAIT_MAX_MS,
  clampWaitMs,
  emptyStepDraft,
  stepDraftOf,
  stepDraftPayload,
  type ScenarioRecord,
  type ScenarioResultData,
  type ScenarioRunRecord,
  type ScenarioRunStep,
  type StepDraft,
} from './scenario.js'
import { formatBodyPreview, mergeExtracted, runToResultData, runsOfScenario, scenarioRunUrl } from './scenario-shared.js'

type ApiItem = any
type EnvItem = any
type FixtureItem = any

export function createScenarioDrawers(kit: ClientKit) {
  const {
    React,
    h,
    useState,
    useEffect,
    call,
    useLoad,
    useRunPolling,
    nowText,
    Badge,
    QaButton,
    QaSelect,
    QaInfoTip,
    ErrorBanner,
    Drawer,
    DrawerSection,
    Kv,
    Empty,
    Field,
    AssertionsTable,
    CsvImportButton,
    RunCancelButton,
  } = kit

  const rulesEditor = createRulesEditor(kit)
  const STEP_KIND_LABEL: Record<string, string> = { request: '调用接口', wait: '等待' }
  const MAX_SCENARIO_STEPS = 30

  function MethodPill({ method }: { method: string }): JSX.Element {
    const upper = String(method || 'GET').toUpperCase()
    const key = upper === 'FIX' || upper === 'WAIT' || upper === 'GET' || upper === 'POST' || upper === 'PUT' || upper === 'PATCH' || upper === 'DELETE'
      ? upper.toLowerCase()
      : 'wait'
    return h('span', { className: `qa-method-pill qa-method-${key}` }, upper)
  }

  /** 执行结果：总状态 + 逐节点进度流水（点击单步展开断言、原始请求头/请求体与响应体 JSON）。 */
  function ScenarioResultView(props: { data: ScenarioResultData; envName: string }): JSX.Element {
    const data = props.data
    const [expanded, setExpanded] = useState<Record<string, boolean>>({})
    const [stepTab, setStepTab] = useState<Record<string, 'assert' | 'request' | 'response'>>({})
    const [copiedKey, setCopiedKey] = useState<string | null>(null)
    const extracted = mergeExtracted(data.steps)
    const isOpen = (step: ScenarioRunStep, index: number): boolean => {
      const key = `${step.nodeId}-${index}`
      const saved = expanded[key]
      return typeof saved === 'boolean' ? saved : step.status !== 'passed'
    }
    const toggleStep = (step: ScenarioRunStep, index: number): void => {
      const key = `${step.nodeId}-${index}`
      setExpanded((prev) => {
        const current = typeof prev[key] === 'boolean' ? prev[key] : step.status !== 'passed'
        return { ...prev, [key]: !current }
      })
    }
    const copyText = (key: string, text: string): void => {
      if (!text) return
      const nav = typeof navigator !== 'undefined' ? navigator : null
      if (nav?.clipboard?.writeText) {
        void nav.clipboard.writeText(text).then(() => {
          setCopiedKey(key)
          setTimeout(() => setCopiedKey((prev) => (prev === key ? null : prev)), 1500)
        }).catch(() => undefined)
      }
    }
    const renderHeadersTable = (headers: Record<string, string> | undefined, emptyText: string): JSX.Element => {
      const entries = Object.entries(headers ?? {})
      if (entries.length === 0) return h('div', { className: 'qa-hint' }, emptyText)
      return h(
        'table',
        { className: 'qa-table qa-step-kv-table' },
        h('thead', null, h('tr', null, h('th', null, 'Header'), h('th', null, '值'))),
        h(
          'tbody',
          null,
          entries.map(([k, v]) => h('tr', { key: k }, h('td', { className: 'qa-mono' }, k), h('td', { className: 'qa-mono qa-break' }, v))),
        ),
      )
    }
    return h(
      'div',
      { className: 'qa-stack' },
      h(
        'div',
        { className: 'qa-run-summary' },
        h(Badge, { status: data.status }),
        h('span', { className: 'qa-hint' }, '总耗时 ', h('span', { className: 'qa-run-total' }, `${data.ms}ms`)),
        h('span', { className: 'qa-hint' }, '执行环境 ', h('span', { className: 'qa-mono' }, props.envName || '—')),
        h('span', { className: 'qa-hint' }, '运行编号 ', h('span', { className: 'qa-mono' }, data.runId)),
      ),
      data.error ? h('div', { className: 'qa-error' }, data.error) : null,
      data.steps.length === 0
        ? h(Empty, { text: '本次执行没有产生节点结果。' })
        : h(
            'div',
            { className: 'qa-flow' },
            data.steps.map((step, index) => {
              const key = `${step.nodeId}-${index}`
              const open = isOpen(step, index)
              const hasHttpDetail = Boolean(step.request || step.response)
              const activeTab = stepTab[key] ?? 'assert'
              const reqBody = formatBodyPreview(step.request?.body)
              const resBody = formatBodyPreview(step.response?.bodyPreview)
              return h(
                'div',
                { key, className: 'qa-flow-item' },
                h(
                  'div',
                  { className: 'qa-flow-rail' },
                  h('span', { className: `qa-flow-node${step.status === 'passed' ? ' qa-flow-node-pass' : ' qa-flow-node-fail'}` }, step.nodeId),
                  index === data.steps.length - 1 ? null : h('span', { className: 'qa-flow-connector' }),
                ),
                h(
                  'div',
                  { className: 'qa-flow-body' },
                  h(
                    'div',
                    {
                      className: 'qa-flow-line qa-flow-line-clickable',
                      role: 'button',
                      tabIndex: 0,
                      onClick: () => toggleStep(step, index),
                      onKeyDown: (e: React.KeyboardEvent) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault()
                          toggleStep(step, index)
                        }
                      },
                    },
                    step.request?.method ? h(MethodPill, { method: step.request.method }) : null,
                    h('span', { className: 'qa-flow-title' }, step.name || step.nodeId),
                    h('span', { className: 'qa-hint' }, STEP_KIND_LABEL[step.kind] ?? step.kind),
                    h(Badge, { status: step.status }),
                    h('span', { className: 'qa-flow-meta' }, '状态码 ', h('span', { className: 'qa-mono' }, step.statusCode == null ? '—' : String(step.statusCode))),
                    h('span', { className: 'qa-flow-meta' }, '耗时 ', h('span', { className: 'qa-mono' }, `${Math.round(step.ms)}ms`)),
                    h(
                      'button',
                      {
                        type: 'button',
                        className: 'qa-flow-toggle',
                        onClick: (e: React.MouseEvent) => {
                          e.stopPropagation()
                          toggleStep(step, index)
                        },
                      },
                      open ? '收起' : '查看明细',
                    ),
                  ),
                  open
                    ? h(
                        'div',
                        { className: 'qa-flow-detail' },
                        step.kind === 'request'
                          ? h(
                              'div',
                              { className: 'qa-step-detail-tabs' },
                              h(
                                'button',
                                {
                                  type: 'button',
                                  className: `qa-step-detail-tab${activeTab === 'assert' ? ' qa-step-detail-tab-active' : ''}`,
                                  onClick: () => setStepTab((prev) => ({ ...prev, [key]: 'assert' })),
                                },
                                `断言与变量${step.assertions.length > 0 ? ` (${step.assertions.length})` : ''}`,
                              ),
                              h(
                                'button',
                                {
                                  type: 'button',
                                  className: `qa-step-detail-tab${activeTab === 'request' ? ' qa-step-detail-tab-active' : ''}`,
                                  onClick: () => setStepTab((prev) => ({ ...prev, [key]: 'request' })),
                                },
                                '请求详情',
                              ),
                              h(
                                'button',
                                {
                                  type: 'button',
                                  className: `qa-step-detail-tab${activeTab === 'response' ? ' qa-step-detail-tab-active' : ''}`,
                                  onClick: () => setStepTab((prev) => ({ ...prev, [key]: 'response' })),
                                },
                                '响应详情',
                              ),
                            )
                          : null,
                        activeTab === 'assert' || step.kind !== 'request'
                          ? h(
                              React.Fragment,
                              null,
                              step.error ? h('div', { className: 'qa-error' }, step.error) : null,
                              step.assertions.length > 0
                                ? h(
                                    React.Fragment,
                                    null,
                                    h('div', { className: 'qa-hint' }, `断言（${step.assertions.length}）`),
                                    h(AssertionsTable, { items: step.assertions }),
                                  )
                                : h('div', { className: 'qa-hint' }, '本次节点没有断言。'),
                              Object.keys(step.extracted ?? {}).length > 0
                                ? h(
                                    React.Fragment,
                                    null,
                                    h('div', { className: 'qa-hint' }, '提取变量'),
                                    h(
                                      'dl',
                                      { className: 'qa-kv' },
                                      Object.entries(step.extracted ?? {}).map(([k, v]) => h(Kv, { key: k, label: k }, h('span', { className: 'qa-mono' }, String(v)))),
                                    ),
                                  )
                                : null,
                            )
                          : activeTab === 'request'
                            ? !hasHttpDetail || !step.request
                              ? h('div', { className: 'qa-hint' }, '该历史执行记录未采集原始请求明细，重新执行节点流后即可查看。')
                              : h(
                                  'div',
                                  { className: 'qa-step-http-panel' },
                                  h(
                                    'div',
                                    { className: 'qa-step-url-bar' },
                                    h(MethodPill, { method: step.request.method }),
                                    h('span', { className: 'qa-mono qa-break' }, step.request.url),
                                  ),
                                  h('div', { className: 'qa-step-subhead' }, '请求头（Headers）'),
                                  renderHeadersTable(step.request.headers, '无自定义请求头。'),
                                  h(
                                    'div',
                                    { className: 'qa-step-subhead-row' },
                                    h('span', { className: 'qa-step-subhead' }, `请求体${reqBody.isJson ? '（JSON）' : ''}`),
                                    reqBody.text
                                      ? h(
                                          'button',
                                          { type: 'button', className: 'qa-btn qa-btn-sm', onClick: () => copyText(`req-${key}`, reqBody.text) },
                                          copiedKey === `req-${key}` ? '已复制' : '复制',
                                        )
                                      : null,
                                  ),
                                  reqBody.text
                                    ? h('pre', { className: 'qa-code qa-step-pre' }, reqBody.text)
                                    : h('div', { className: 'qa-hint' }, '（无请求体）'),
                                )
                            : !hasHttpDetail || !step.response
                              ? h('div', { className: 'qa-hint' }, '该历史执行记录未采集原始响应明细，重新执行节点流后即可查看。')
                              : h(
                                  'div',
                                  { className: 'qa-step-http-panel' },
                                  h(
                                    'div',
                                    { className: 'qa-step-url-bar' },
                                    h('span', { className: 'qa-hint' }, 'HTTP 状态码'),
                                    h('span', { className: 'qa-mono' }, step.response.status == null ? '—' : String(step.response.status)),
                                    h('span', { className: 'qa-hint' }, '耗时'),
                                    h('span', { className: 'qa-mono' }, `${Math.round(step.ms)}ms`),
                                  ),
                                  h('div', { className: 'qa-step-subhead' }, '响应头（Headers）'),
                                  renderHeadersTable(step.response.headers, '无响应头记录。'),
                                  h(
                                    'div',
                                    { className: 'qa-step-subhead-row' },
                                    h('span', { className: 'qa-step-subhead' }, `响应体${resBody.isJson ? '（JSON）' : ''}`),
                                    resBody.text
                                      ? h(
                                          'button',
                                          { type: 'button', className: 'qa-btn qa-btn-sm', onClick: () => copyText(`res-${key}`, resBody.text) },
                                          copiedKey === `res-${key}` ? '已复制' : resBody.isJson ? '复制 JSON' : '复制',
                                        )
                                      : null,
                                  ),
                                  resBody.text
                                    ? h('pre', { className: 'qa-code qa-step-pre' }, resBody.text)
                                    : h('div', { className: 'qa-hint' }, '（空响应体）'),
                                ),
                      )
                    : null,
                ),
              )
            }),
          ),
      extracted.length > 0
        ? h(
            'div',
            null,
            h('div', { className: 'qa-hint' }, '提取变量'),
            h(
              'table',
              { className: 'qa-table' },
              h('thead', null, h('tr', null, h('th', null, '变量'), h('th', null, '值'))),
              h(
                'tbody',
                null,
                extracted.map(([key, value]) => h('tr', { key }, h('td', { className: 'qa-mono' }, key), h('td', { className: 'qa-mono qa-break' }, value))),
              ),
            ),
          )
        : null,
    )
  }

  /** 历史执行：最近 5 条记录，点击展开对应执行结果。 */
  function ScenarioHistory(props: {
    scenarioId: string
    runs: ScenarioRunRecord[]
    envName: (environmentId: string | null) => string
  }): JSX.Element {
    const [openId, setOpenId] = useState<string | null>(null)
    const items = runsOfScenario(props.runs, props.scenarioId).slice(0, 5)
    const openRun = items.find((run) => run.id === openId) ?? null
    return h(
      'div',
      { className: 'qa-stack' },
      items.length === 0
        ? h('div', { className: 'qa-hint' }, '还没有执行记录。')
        : h(
            'table',
            { className: 'qa-table' },
            h('thead', null, h('tr', null, h('th', null, '节点流'), h('th', null, '运行'), h('th', null, '状态'), h('th', null, '时间'), h('th', null, '操作'))),
            h(
              'tbody',
              null,
              items.map((run) =>
                h(
                  'tr',
                  { key: run.id },
                  h('td', { className: 'qa-mono' }, props.scenarioId),
                  h('td', { className: 'qa-mono' }, run.id),
                  h('td', null, h(Badge, { status: run.status })),
                  h('td', { className: 'qa-hint' }, nowText(run.startedAt)),
                  h(
                    'td',
                    null,
                    h('button', { className: 'qa-btn', onClick: () => setOpenId(openId === run.id ? null : run.id) }, openId === run.id ? '收起' : '查看'),
                  ),
                ),
              ),
            ),
          ),
      openRun ? h(ScenarioResultView, { data: runToResultData(openRun), envName: props.envName(openRun.environmentId ?? null) }) : null,
    )
  }

  /** 列表「执行」：选环境执行节点流，展示逐节点执行进度。 */
  function ScenarioExecuteDrawer(props: {
    scenario: ScenarioRecord
    onClose: () => void
    onChanged: () => void
    /** 后台执行 202 返回后把新 run 交给页面运行列表并关闭抽屉。 */
    onAsyncStarted: (run: ScenarioRunRecord) => void
  }): JSX.Element {
    const envs = useLoad<{ items: EnvItem[] }>(() => call('/qa/api/environments'), [])
    const [environmentId, setEnvironmentId] = useState('')
    const [background, setBackground] = useState(false)
    const [stopAfterStep, setStopAfterStep] = useState('')
    const [busy, setBusy] = useState(false)
    const [error, setError] = useState<string | null>(null)
    const [outcome, setOutcome] = useState<ScenarioRunRecord | null>(null)
    const [dataRowsText, setDataRowsText] = useState('')
    const [rowOutcome, setRowOutcome] = useState<{ summary: { total: number; passed: number; failed: number }; rows: Array<Record<string, any>> } | null>(null)
    const parseDataRows = (): Array<{ name?: string; variables: Record<string, string> }> | null => {
      if (!dataRowsText.trim()) return null
      let parsed: unknown
      try {
        parsed = JSON.parse(dataRowsText)
      } catch {
        throw new Error('数据行不是合法 JSON')
      }
      if (!Array.isArray(parsed) || parsed.length === 0) throw new Error('数据行必须是至少一行的 JSON 数组')
      return parsed.map((row, index) => {
        const record = row as Record<string, unknown>
        if (!record || typeof record.variables !== 'object' || record.variables === null) {
          throw new Error(`第 ${index + 1} 行缺少 variables 对象`)
        }
        return { name: typeof record.name === 'string' ? record.name : undefined, variables: record.variables as Record<string, string> }
      })
    }
    const envList = envs.data?.items ?? []
    const envName = (id: string | null): string => {
      if (!id) return '—'
      const env = envList.find((item) => item.id === id)
      return env ? env.name : id
    }
    const execute = async (): Promise<void> => {
      setBusy(true)
      setError(null)
      try {
        const dataRows = parseDataRows()
        if (dataRows && background) {
          setError('数据驱动执行暂不支持后台模式，请取消勾选「后台执行」')
          return
        }
        const stopIdx = stopAfterStep === '' ? undefined : Number(stopAfterStep)
        const data = await call(`/qa/api/scenarios/${props.scenario.id}/execute${background ? '?async=1' : ''}`, {
          method: 'POST',
          body: JSON.stringify({
            environmentId,
            ...(dataRows ? { dataRows } : {}),
            ...(typeof stopIdx === 'number' && Number.isInteger(stopIdx) && stopIdx >= 0 ? { stopAfterStep: stopIdx } : {}),
          }),
        })
        if (data.summary && Array.isArray(data.rows)) {
          setRowOutcome(data as { summary: { total: number; passed: number; failed: number }; rows: Array<Record<string, any>> })
          setOutcome(null)
          props.onChanged()
          return
        }
        if (background) {
          // 202 立即返回 queued 运行：插入页面后台执行列表，轮询交给页面统一处理。
          props.onAsyncStarted(data.run as ScenarioRunRecord)
          props.onClose()
          return
        }
        setOutcome(data.run as ScenarioRunRecord)
        props.onChanged()
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err))
      } finally {
        setBusy(false)
      }
    }
    return h(
      Drawer,
      {
        title: `${props.scenario.id} 执行`,
        subtitle: props.scenario.name,
        flow: true,
        headerExtra: h(Badge, { status: props.scenario.status }),
        onClose: props.onClose,
      },
      h(ErrorBanner, { error: envs.error ?? error }),
      h(
        DrawerSection,
        { title: '执行' },
        envList.length === 0 ? h('div', { className: 'qa-hint' }, '还没有测试环境，先去「执行分析 → 测试环境」创建一个。') : null,
        h(
          'div',
          { className: 'qa-row', style: { alignItems: 'flex-end' } },
          h(
            Field,
            { label: '执行环境' },
            h(
              QaSelect,
              { value: environmentId, onChange: (event: React.ChangeEvent<HTMLSelectElement>) => setEnvironmentId(event.target.value), 'aria-label': '执行环境' },
              h('option', { value: '' }, '选择执行环境…'),
              envList.map((env) => h('option', { key: env.id, value: env.id }, `${env.id} ${env.name}`)),
            ),
          ),
          h(
            Field,
            { label: '执行范围（可选断点）' },
            h(
              QaSelect,
              {
                value: stopAfterStep,
                onChange: (event: React.ChangeEvent<HTMLSelectElement>) => setStopAfterStep(event.target.value),
                'aria-label': '执行范围',
              },
              h('option', { value: '' }, `全部步骤（共 ${props.scenario.steps.length} 步）`),
              props.scenario.steps.map((step, idx) =>
                h('option', { key: step.nodeId || idx, value: String(idx) }, `执行至第 ${idx + 1} 步：${step.name}`),
              ),
            ),
          ),
          h(
            'button',
            { className: 'qa-btn qa-btn-primary', disabled: busy || !environmentId, onClick: () => { void execute() } },
            busy ? (background ? '启动中…' : '执行中…') : background ? '后台执行' : outcome ? '再次执行' : '执行',
          ),
        ),
        h(
          'label',
          { className: 'qa-check' },
          h('input', {
            type: 'checkbox',
            checked: background,
            disabled: dataRowsText.trim().length > 0,
            onChange: (event: React.ChangeEvent<HTMLInputElement>) => setBackground(event.target.checked),
          }),
          '后台执行（可离开此页）',
        ),
        h(
          Field,
          { label: '数据行（JSON 数组，可选；可导入 CSV）' },
          h(
            'div',
            { className: 'qa-row', style: { justifyContent: 'space-between', alignItems: 'center' } },
            h('span', { className: 'qa-hint' }, 'CSV 第一行是表头，每行转成一组 variables；name 取同名列，没有则按行号命名。'),
            h(CsvImportButton, {
              onRows: (rows: Array<Record<string, string>>) => {
                setDataRowsText(
                  JSON.stringify(
                    rows.map((row: Record<string, string>, index: number) => ({ name: row.name ?? row.username ?? '第 ' + String(index + 1) + ' 行', variables: row })),
                    null,
                    2,
                  ),
                )
                setBackground(false)
              },
              onError: setError,
            }),
          ),
          h('textarea', {
            rows: 4,
            value: dataRowsText,
            placeholder: '例如：[{"name":"普通用户","variables":{"username":"demo","password":"demo123"}}]',
            onChange: (event: React.ChangeEvent<HTMLTextAreaElement>) => {
              setDataRowsText(event.target.value)
              if (event.target.value.trim()) setBackground(false)
            },
          }),
        ),
        h('div', { className: 'qa-hint' }, '填写数据行后逐行执行节点流（同一环境，变量在每行内覆盖）；数据行模式下不可后台执行。'),
        h('div', { className: 'qa-hint' }, `${props.scenario.steps.length} 个步骤按顺序执行，遇到失败停止；变量以 {{name}} 替换。`),
        background
          ? h('div', { className: 'qa-hint' }, '勾选后立即返回页面，运行在后台排队/执行；可在节点流页「后台执行」中查看状态或取消。')
          : h('div', { className: 'qa-hint' }, '不勾选为同步执行：需要停留在此抽屉等待结果。'),
      ),
      outcome ? h(DrawerSection, { title: '执行结果' }, h(ScenarioResultView, { data: runToResultData(outcome), envName: envName(outcome.environmentId) })) : null,
      rowOutcome
        ? h(
            DrawerSection,
            { title: `数据行执行结果（${rowOutcome.summary.passed}/${rowOutcome.summary.total} 通过）` },
            h(
              'table',
              { className: 'qa-table' },
              h('thead', null, h('tr', null, h('th', null, '序号'), h('th', null, '数据名'), h('th', null, '运行'), h('th', null, '状态'), h('th', null, '耗时'))),
              h(
                'tbody',
                null,
                rowOutcome.rows.map((row) =>
                  h(
                    'tr',
                    { key: String(row.runId) },
                    h('td', null, String(row.index)),
                    h('td', null, String(row.name ?? '—')),
                    h('td', { className: 'qa-mono' }, String(row.runId)),
                    h('td', null, h(Badge, { status: String(row.status) })),
                    h('td', null, `${Number(row.ms ?? 0)}ms`),
                  ),
                ),
              ),
            ),
          )
        : null,
    )
  }

  /** 列表「查看结果」：最近一次执行结果 + 历史执行。 */
  function ScenarioResultDrawer(props: {
    scenario: ScenarioRecord
    runs: ScenarioRunRecord[]
    loading: boolean
    error: string | null
    envName: (environmentId: string | null) => string
    onClose: () => void
  }): JSX.Element {
    const latest = runsOfScenario(props.runs, props.scenario.id)[0]
    return h(
      Drawer,
      {
        title: `${props.scenario.id} 执行结果`,
        subtitle: props.scenario.name,
        flow: true,
        headerExtra: latest ? h(Badge, { status: latest.status }) : null,
        onClose: props.onClose,
      },
      h(ErrorBanner, { error: props.error }),
      !latest
        ? h(Empty, { text: props.loading ? '加载中…' : '还没有执行记录，先执行一次。' })
        : h(
            React.Fragment,
            null,
            h(DrawerSection, { title: '执行结果' }, h(ScenarioResultView, { data: runToResultData(latest), envName: props.envName(latest.environmentId ?? null) })),
            h(DrawerSection, { title: '历史执行' }, h(ScenarioHistory, { scenarioId: props.scenario.id, runs: props.runs, envName: props.envName })),
          ),
    )
  }

  /** 节点流编排抽屉：基本信息 + 步骤编排 + 执行 + 执行结果 + 历史执行。 */
  function ScenarioEditor(props: { scenarioId: string | null; onClose: () => void; onChanged: () => void }): JSX.Element {
    const detail = useLoad<{ item: ScenarioRecord } | null>(
      () => (props.scenarioId ? call(`/qa/api/scenarios/${props.scenarioId}`) : Promise.resolve(null)),
      [props.scenarioId],
    )
    const envs = useLoad<{ items: EnvItem[] }>(() => call('/qa/api/environments'), [])
    const runs = useLoad<{ items: ScenarioRunRecord[] }>(() => call('/qa/api/runs?kind=scenario&limit=100'), [])
    const apis = useLoad<{ items: ApiItem[] }>(() => call('/qa/api/interfaces'), [])
    const fixtures = useLoad<{ items: FixtureItem[] }>(() => call('/qa/api/fixtures'), [])
    const [current, setCurrent] = useState<ScenarioRecord | null>(null)
    const [initialized, setInitialized] = useState<string | null>(null)
    const [name, setName] = useState('')
    const [description, setDescription] = useState('')
    const [steps, setSteps] = useState<StepDraft[]>([])
    const [fixtureId, setFixtureId] = useState('')
    const [busy, setBusy] = useState(false)
    const [confirming, setConfirming] = useState(false)
    const [running, setRunning] = useState(false)
    const [environmentId, setEnvironmentId] = useState('')
    const [error, setError] = useState<string | null>(null)
    const [message, setMessage] = useState<string | null>(null)
    const [outcome, setOutcome] = useState<ScenarioRunRecord | null>(null)
    const [stepErrors, setStepErrors] = useState<Record<number, RulesErrors>>({})
    const [scriptTestOut, setScriptTestOut] = useState<Record<number, { ok: boolean; logs: string[]; error?: string }>>({})

    const SCRIPT_TEMPLATES = {
      hmac: {
        phase: 'pre' as const,
        code: `const ts = String(Date.now());\nconst sig = crypto.hmacSha256(environment.get('SECRET') || 'demo', request.method + ':' + ts);\nrequest.headers['X-Timestamp'] = ts;\nrequest.headers['X-Signature'] = sig;\nvariables.set('lastSig', sig);\nconsole.log('已生成签名', sig);`,
      },
      bearer: {
        phase: 'pre' as const,
        code: `const tok = variables.get('token') || environment.get('TOKEN') || '';\nif (tok) request.headers['Authorization'] = 'Bearer ' + tok;\nconsole.log('注入 Bearer 令牌');`,
      },
      cleanup: {
        phase: 'post' as const,
        code: `console.log('响应状态', response.status);\nvariables.set('cleanupDone', '1');`,
      },
    }

    const testStepScript = async (idx: number, phase: 'pre' | 'post', code: string): Promise<void> => {
      try {
        const res = await call('/qa/api/scenarios/test-script', {
          method: 'POST',
          body: JSON.stringify({ phase, script: code }),
        })
        setScriptTestOut((prev) => ({ ...prev, [idx]: res.result }))
      } catch (err) {
        setScriptTestOut((prev) => ({
          ...prev,
          [idx]: { ok: false, logs: [], error: err instanceof Error ? err.message : String(err) },
        }))
      }
    }

    useEffect(() => {
      const item = detail.data?.item
      if (!item || initialized === item.id) return
      setInitialized(item.id)
      setCurrent(item)
      setName(item.name)
      setDescription(item.description ?? '')
      setFixtureId(item.fixtureId ?? '')
      setSteps(item.steps.map(stepDraftOf))
    }, [detail.data, initialized])

    const clearStepErrors = (): void => setStepErrors({})
    const updateStep = (index: number, patch: Partial<StepDraft>): void => {
      setSteps((prev) => prev.map((step, at) => (at === index ? { ...step, ...patch } : step)))
      setStepErrors((prev) => {
        if (!prev[index]) return prev
        const next = { ...prev }
        delete next[index]
        return next
      })
    }
    const addStep = (): void => {
      clearStepErrors()
      setSteps((prev) => (prev.length >= MAX_SCENARIO_STEPS ? prev : [...prev, emptyStepDraft()]))
    }
    const removeStep = (index: number): void => {
      clearStepErrors()
      setSteps((prev) => prev.filter((_, at) => at !== index))
    }
    const moveStep = (index: number, offset: number): void => {
      clearStepErrors()
      setSteps((prev) => {
        const target = index + offset
        if (target < 0 || target >= prev.length) return prev
        const next = prev.slice()
        const tmp = next[index]
        next[index] = next[target]
        next[target] = tmp
        return next
      })
    }

    const savedSteps = current?.steps ?? []
    const dirty = current
      ? name.trim() !== current.name ||
        description.trim() !== (current.description ?? '') ||
        (current.fixtureId ?? '') !== fixtureId ||
        savedSteps.length !== steps.length ||
        steps.some((step, index) => {
          const saved = savedSteps[index]
          if (!saved) return true
          if (saved.kind !== step.kind) return true
          if (step.kind === 'request') {
            if ((saved.interfaceId ?? '') !== step.interfaceId || (saved.body ?? '') !== step.body) return true
            return rulesDirty({ assertions: step.assertions ?? [], extracts: step.extracts ?? [] }, saved)
          }
          return (saved.waitMs ?? 0) !== clampWaitMs(step.waitMs)
        })
      : false

    const [nameError, setNameError] = useState('')
    const [editorTab, setEditorTab] = useState<'flow' | 'config' | 'runs'>(props.scenarioId ? 'flow' : 'config')
    const duplicateStep = (index: number): void => {
      clearStepErrors()
      setSteps((prev) => {
        if (prev.length >= MAX_SCENARIO_STEPS) return prev
        const target = prev[index]
        if (!target) return prev
        const copy: StepDraft = {
          ...target,
          name: target.name ? `${target.name}（副本）` : '',
          assertions: (target.assertions ?? []).map((item) => ({ ...item })),
          extracts: (target.extracts ?? []).map((item) => ({ ...item })),
        }
        const next = prev.slice()
        next.splice(index + 1, 0, copy)
        return next
      })
    }
    const save = async (): Promise<void> => {
      setError(null)
      setMessage(null)
      setNameError('')
      const trimmedName = name.trim()
      if (!trimmedName) {
        setEditorTab('config')
        setNameError('请填写节点流名称')
        return
      }
      for (let index = 0; index < steps.length; index += 1) {
        if (steps[index].kind === 'request' && !steps[index].interfaceId) {
          setEditorTab('flow')
          setError(`第 ${index + 1} 步是调用接口，请选择接口。`)
          return
        }
      }
      const nextStepErrors: Record<number, RulesErrors> = {}
      let firstBadStep = -1
      for (let index = 0; index < steps.length; index += 1) {
        const step = steps[index]
        if (step.kind !== 'request') continue
        const validated = validateRules({ assertions: step.assertions ?? [], extracts: step.extracts ?? [] })
        if (validated.ok) continue
        nextStepErrors[index] = validated.errors
        if (firstBadStep < 0) firstBadStep = index
      }
      if (firstBadStep >= 0) {
        setStepErrors(nextStepErrors)
        setEditorTab('flow')
        setError(`第 ${firstBadStep + 1} 步的断言或变量提取配置有误，请按行内提示修正。`)
        return
      }
      setStepErrors({})
      if (!current && props.scenarioId) {
        setError('节点流还在加载，请稍候再保存。')
        return
      }
      setBusy(true)
      try {
        const payload = JSON.stringify({
          name: trimmedName,
          description: description.trim(),
          fixtureId: fixtureId || null,
          steps: steps.map(stepDraftPayload),
        })
        const data = current
          ? await call(`/qa/api/scenarios/${current.id}`, { method: 'PATCH', body: payload })
          : await call('/qa/api/scenarios', { method: 'POST', body: payload })
        const item = data.item as ScenarioRecord
        setCurrent(item)
        setInitialized(item.id)
        setMessage('已保存')
        props.onChanged()
        runs.reload()
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err))
      } finally {
        setBusy(false)
      }
    }

    const confirmScenario = async (): Promise<void> => {
      if (!current) return
      setConfirming(true)
      setError(null)
      try {
        const data = await call(`/qa/api/scenarios/${current.id}`, { method: 'PATCH', body: JSON.stringify({ status: 'confirmed' }) })
        setCurrent(data.item as ScenarioRecord)
        setMessage('已确认')
        props.onChanged()
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err))
      } finally {
        setConfirming(false)
      }
    }

    const execute = async (): Promise<void> => {
      if (!current || !environmentId || dirty) return
      setRunning(true)
      setError(null)
      try {
        const data = await call(`/qa/api/scenarios/${current.id}/execute`, {
          method: 'POST',
          body: JSON.stringify({ environmentId }),
        })
        setOutcome(data.run as ScenarioRunRecord)
        runs.reload()
        props.onChanged()
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err))
      } finally {
        setRunning(false)
      }
    }

    const apiItems = apis.data?.items ?? []
    const apiMap = new Map<string, ApiItem>(apiItems.map((item) => [item.id, item]))
    const envItems = envs.data?.items ?? []
    const fixtureItems = fixtures.data?.items ?? []
    const activeFixture = fixtureId ? fixtureItems.find((f) => f.id === fixtureId) ?? null : null
    const historyRuns = current ? runsOfScenario(runs.data?.items ?? [], current.id) : []
    const envName = (id: string | null | undefined): string => {
      if (!id) return '—'
      const env = envItems.find((item) => item.id === id)
      return env ? env.name : id
    }
    const headerExtra = h(
      React.Fragment,
      null,
      current ? h(Badge, { status: current.status }) : null,
      current && current.status === 'draft'
        ? h(
            'button',
            { className: 'qa-btn qa-btn-primary', disabled: confirming || dirty || busy, onClick: () => { void confirmScenario() } },
            confirming ? '确认中…' : '确认',
          )
        : null,
    )

    return h(
      Drawer,
      {
        title: current ? `${current.id} 节点流编排` : '新建节点流',
        subtitle: current ? current.name : '给节点流起名，再按顺序编排接口步骤。',
        flow: true,
        headerExtra,
        onClose: props.onClose,
      },
      h(ErrorBanner, { error: detail.error ?? envs.error ?? runs.error ?? apis.error ?? error ?? null }),
      message ? h('div', { className: 'qa-hint' }, message) : null,
      props.scenarioId && !current
        ? h(Empty, { text: detail.loading ? '加载中…' : '加载不到节点流。' })
        : h(
            React.Fragment,
            null,
            h(
              'div',
              { className: 'qa-tabs', role: 'tablist', style: { marginBottom: 4 } },
              h(
                'button',
                { type: 'button', role: 'tab', 'aria-selected': editorTab === 'config', className: `qa-tab${editorTab === 'config' ? ' qa-tab-active' : ''}`, onClick: () => setEditorTab('config') },
                '用例配置',
              ),
              h(
                'button',
                { type: 'button', role: 'tab', 'aria-selected': editorTab === 'flow', className: `qa-tab${editorTab === 'flow' ? ' qa-tab-active' : ''}`, onClick: () => setEditorTab('flow') },
                `节点流（${steps.length}）`,
              ),
              h(
                'button',
                { type: 'button', role: 'tab', 'aria-selected': editorTab === 'runs', className: `qa-tab${editorTab === 'runs' ? ' qa-tab-active' : ''}`, onClick: () => setEditorTab('runs') },
                `运行记录（${historyRuns.length}）`,
              ),
            ),
            editorTab === 'config'
              ? h(
                  DrawerSection,
                  { title: '基本信息' },
                  h(
                    Field,
                    { label: '名称' },
                    h('input', {
                      className: `qa-input${nameError ? ' qa-input-err' : ''}`,
                      value: name,
                      maxLength: 120,
                      onChange: (event: React.ChangeEvent<HTMLInputElement>) => { setName(event.target.value); if (nameError) setNameError('') },
                      placeholder: '例如：登录后修改收货地址',
                    }),
                    nameError ? h('div', { className: 'qa-field-err' }, nameError) : null,
                  ),
                  h(
                    Field,
                    { label: '说明（可选）' },
                    h('textarea', { value: description, maxLength: 2000, onChange: (event: React.ChangeEvent<HTMLTextAreaElement>) => setDescription(event.target.value), placeholder: '节点流用途 / 前置条件…' }),
                  ),
                  h(
                    Field,
                    { label: '测试夹具（可选）' },
                    h(
                      QaSelect,
                      { value: fixtureId, onChange: (event: React.ChangeEvent<HTMLSelectElement>) => setFixtureId(event.target.value), 'aria-label': '测试夹具' },
                      h('option', { value: '' }, '不使用夹具'),
                      fixtureItems.map((fixture) => h('option', { key: fixture.id, value: fixture.id }, `${fixture.id} ${fixture.name}`)),
                    ),
                  ),
                )
              : null,
            editorTab === 'flow'
              ? h(
                  React.Fragment,
                  null,
                  current
                    ? h(
                        DrawerSection,
                        { title: '快速调试' },
                        envItems.length === 0 ? h('div', { className: 'qa-hint' }, '还没有测试环境，先去「执行分析 → 测试环境」创建一个。') : null,
                        h(
                          'div',
                          { className: 'qa-row', style: { alignItems: 'flex-end' } },
                          h(
                            Field,
                            { label: '执行环境' },
                            h(
                              QaSelect,
                              { value: environmentId, onChange: (event: React.ChangeEvent<HTMLSelectElement>) => setEnvironmentId(event.target.value), 'aria-label': '执行环境' },
                              h('option', { value: '' }, '选择执行环境…'),
                              envItems.map((env) => h('option', { key: env.id, value: env.id }, `${env.id} ${env.name}`)),
                            ),
                          ),
                          h(
                            'button',
                            { type: 'button', className: 'qa-btn qa-btn-primary', disabled: running || !environmentId || dirty, onClick: () => { void execute() } },
                            running ? '执行中…' : outcome ? '再次执行' : '运行节点流',
                          ),
                        ),
                        dirty
                          ? h('div', { className: 'qa-hint' }, '检测到未保存修改，请先点击底部「保存」后再执行。')
                          : h('div', { className: 'qa-hint' }, '按节点顺序串行执行，失败即停，变量以 {{name}} 自动传递。'),
                      )
                    : null,
                  h(
                    DrawerSection,
                    { title: `步骤编排（${steps.length}）` },
                    activeFixture
                      ? h(
                          React.Fragment,
                          null,
                          h(
                            'div',
                            { className: 'qa-fixture-card' },
                            h(
                              'div',
                              { className: 'qa-row', style: { alignItems: 'center', gap: 8 } },
                              h(MethodPill, { method: 'FIX' }),
                              h('strong', { style: { fontSize: 13 } }, `${activeFixture.id} ${activeFixture.name}`),
                              h('span', { className: 'qa-hint' }, `前置夹具（${Array.isArray(activeFixture.steps) ? activeFixture.steps.length : 0} 步）`),
                            ),
                            h('button', { type: 'button', className: 'qa-btn qa-btn-sm', onClick: () => setEditorTab('config') }, '切换夹具'),
                          ),
                          steps.length > 0 ? h('div', { className: 'qa-flow-connector' }, '↓') : null,
                        )
                      : null,
                    steps.length === 0
                      ? h('div', { className: 'qa-hint' }, '还没有步骤，点击「添加步骤」开始编排。')
                      : h(
                          'div',
                          { className: 'qa-stack', style: { gap: 0 } },
                          steps.map((step, index) => {
                            const boundApi = step.kind === 'request' && step.interfaceId ? apiMap.get(step.interfaceId) : null
                            return h(
                              React.Fragment,
                              { key: index },
                              h(
                                'div',
                                { className: 'qa-step-editor' },
                                h(
                                  'div',
                                  { className: 'qa-step-editor-head' },
                                  h('span', { className: 'qa-flow-node' }, `N${index + 1}`),
                                  h(MethodPill, { method: step.kind === 'wait' ? 'WAIT' : boundApi?.method ?? 'REQ' }),
                                  boundApi
                                    ? h('span', { className: 'qa-mono qa-hint qa-ellipsis', style: { maxWidth: 200 }, title: boundApi.path }, boundApi.path)
                                    : null,
                                  h(
                                    QaSelect,
                                    {
                                      value: step.kind,
                                      onChange: (event: React.ChangeEvent<HTMLSelectElement>) =>
                                        updateStep(index, { kind: event.target.value === 'wait' ? 'wait' : 'request' }),
                                      'aria-label': `第 ${index + 1} 步类型`,
                                    },
                                    h('option', { value: 'request' }, '调用接口'),
                                    h('option', { value: 'wait' }, '等待'),
                                  ),
                                  h(
                                    'div',
                                    { className: 'qa-flow-actions' },
                                    h('button', { type: 'button', className: 'qa-btn', disabled: steps.length >= MAX_SCENARIO_STEPS, onClick: () => duplicateStep(index) }, '复制'),
                                    h('button', { type: 'button', className: 'qa-btn', disabled: index === 0, onClick: () => moveStep(index, -1) }, '上移'),
                                    h('button', { type: 'button', className: 'qa-btn', disabled: index === steps.length - 1, onClick: () => moveStep(index, 1) }, '下移'),
                                    h('button', { type: 'button', className: 'qa-btn', onClick: () => removeStep(index) }, '删除'),
                                  ),
                                ),
                                step.kind === 'request'
                                  ? h(
                                      'div',
                                      { className: 'qa-step-grid' },
                                      h(
                                        Field,
                                        { label: '接口' },
                                        h(
                                          QaSelect,
                                          {
                                            value: step.interfaceId,
                                            onChange: (event: React.ChangeEvent<HTMLSelectElement>) => updateStep(index, { interfaceId: event.target.value }),
                                            'aria-label': `第 ${index + 1} 步接口`,
                                            searchable: true,
                                          },
                                          h('option', { value: '' }, apiItems.length > 0 ? '选择接口…' : '还没有接口'),
                                          apiItems.map((api) => h('option', { key: api.id, value: api.id }, `${api.id} · ${api.method} ${api.path}`)),
                                        ),
                                      ),
                                      h(
                                        Field,
                                        { label: '步骤名（可空，留空自动）' },
                                        h('input', {
                                          value: step.name,
                                          maxLength: 120,
                                          onChange: (event: React.ChangeEvent<HTMLInputElement>) => updateStep(index, { name: event.target.value }),
                                          placeholder: '例如：前置 用户登录',
                                        }),
                                      ),
                                    )
                                  : h(
                                      Field,
                                      { label: '等待毫秒（0–10000）' },
                                      h('input', {
                                        type: 'number',
                                        min: 0,
                                        max: WAIT_MAX_MS,
                                        step: 100,
                                        value: step.waitMs,
                                        onChange: (event: React.ChangeEvent<HTMLInputElement>) => updateStep(index, { waitMs: event.target.value }),
                                        'aria-label': `第 ${index + 1} 步等待毫秒`,
                                      }),
                                    ),
                                step.kind === 'request'
                                  ? h(
                                      Field,
                                      { label: '请求体覆盖（可选，留空沿用接口定义）' },
                                      h('textarea', {
                                        value: step.body,
                                        rows: 3,
                                        placeholder: '{"username":"demo"}；支持 {{变量}} 替换',
                                        onChange: (event: React.ChangeEvent<HTMLTextAreaElement>) => updateStep(index, { body: event.target.value }),
                                        'aria-label': `第 ${index + 1} 步请求体`,
                                      }),
                                      h(
                                        'div',
                                        { className: 'qa-row', style: { gap: 8, marginTop: 6, alignItems: 'center' } },
                                        h(
                                          'button',
                                          {
                                            type: 'button',
                                            className: 'qa-btn qa-btn-sm',
                                            disabled: !boundApi?.body?.trim(),
                                            onClick: () => updateStep(index, { body: boundApi?.body ?? '' }),
                                          },
                                          '载入接口请求体',
                                        ),
                                        h(
                                          'button',
                                          {
                                            type: 'button',
                                            className: 'qa-btn qa-btn-sm',
                                            disabled: !step.body,
                                            onClick: () => updateStep(index, { body: '' }),
                                          },
                                          '清空覆盖',
                                        ),
                                        h(
                                          'span',
                                          { className: 'qa-hint' },
                                          boundApi?.body?.trim()
                                            ? '载入后可在本步骤单独修改，不影响接口定义。'
                                            : '接口定义暂无请求体，可直接填写本步骤覆盖。',
                                        ),
                                      ),
                                    )
                                  : null,
                                step.kind === 'request'
                                  ? h(
                                      'div',
                                      { style: { marginTop: 10 } },
                                      rulesEditor.renderRules({
                                        drafts: { assertions: step.assertions ?? [], extracts: step.extracts ?? [] },
                                        errors: stepErrors[index] ?? null,
                                        title: '本步骤断言与变量提取',
                                        hint: boundApi
                                          ? '留空时沿用接口定义中的断言与变量提取；配置后仅对本步骤生效。'
                                          : '选择接口后，可用「同步接口断言」把接口定义复制到本步骤。',
                                        onChange: (next) => updateStep(index, { assertions: next.assertions, extracts: next.extracts }),
                                      }),
                                      h(
                                        'div',
                                        { className: 'qa-row', style: { gap: 8, marginTop: 6, alignItems: 'center' } },
                                        h(
                                          'button',
                                          {
                                            type: 'button',
                                            className: 'qa-btn qa-btn-sm',
                                            disabled: !boundApi,
                                            onClick: () =>
                                              updateStep(index, {
                                                assertions: assertionDraftsOf(boundApi?.assertions),
                                                extracts: extractDraftsOf(boundApi?.extracts),
                                              }),
                                          },
                                          '同步接口断言',
                                        ),
                                        h('span', { className: 'qa-hint' }, '覆盖本步骤当前配置，保存后对本步骤生效。'),
                                      ),
                                      h(
                                        'details',
                                        { style: { marginTop: 10 } },
                                        h('summary', { className: 'qa-hint', style: { cursor: 'pointer', fontWeight: 500 } }, '前置 / 后置 JS 脚本（签名、令牌注入、清理）'),
                                        h(
                                          'div',
                                          { className: 'qa-stack', style: { marginTop: 8 } },
                                          h(
                                            'div',
                                            { className: 'qa-row', style: { gap: 6, flexWrap: 'wrap' } },
                                            h('button', { type: 'button', className: 'qa-btn qa-btn-sm', onClick: () => updateStep(index, { preScript: SCRIPT_TEMPLATES.hmac.code }) }, '插入 HMAC 签名模板'),
                                            h('button', { type: 'button', className: 'qa-btn qa-btn-sm', onClick: () => updateStep(index, { preScript: SCRIPT_TEMPLATES.bearer.code }) }, '插入 Bearer 注入模板'),
                                            h('button', { type: 'button', className: 'qa-btn qa-btn-sm', onClick: () => updateStep(index, { postScript: SCRIPT_TEMPLATES.cleanup.code, postScriptAlways: true }) }, '插入数据清理模板'),
                                          ),
                                          h(
                                            Field,
                                            { label: '前置脚本（preScript，可改写 request.headers/body 与 variables）' },
                                            h('textarea', {
                                              className: 'qa-mono',
                                              rows: 3,
                                              value: step.preScript ?? '',
                                              placeholder: "例如：request.headers['X-Trace'] = String(Date.now());",
                                              onChange: (e: React.ChangeEvent<HTMLTextAreaElement>) => updateStep(index, { preScript: e.target.value }),
                                            }),
                                          ),
                                          h(
                                            Field,
                                            { label: '后置脚本（postScript，可读取 response.status/body 与写 variables）' },
                                            h('textarea', {
                                              className: 'qa-mono',
                                              rows: 3,
                                              value: step.postScript ?? '',
                                              placeholder: "例如：console.log('status=', response.status);",
                                              onChange: (e: React.ChangeEvent<HTMLTextAreaElement>) => updateStep(index, { postScript: e.target.value }),
                                            }),
                                          ),
                                          h(
                                            'div',
                                            { className: 'qa-row', style: { justifyContent: 'space-between', alignItems: 'center' } },
                                            h(
                                              'label',
                                              { className: 'qa-row', style: { gap: 6, alignItems: 'center', cursor: 'pointer' } },
                                              h('input', {
                                                type: 'checkbox',
                                                checked: Boolean(step.postScriptAlways),
                                                onChange: (e: React.ChangeEvent<HTMLInputElement>) => updateStep(index, { postScriptAlways: e.target.checked }),
                                              }),
                                              h('span', { className: 'qa-hint' }, '请求失败也执行后置脚本'),
                                            ),
                                            h(
                                              'div',
                                              { className: 'qa-row', style: { gap: 6 } },
                                              h('button', { type: 'button', className: 'qa-btn qa-btn-sm', disabled: !(step.preScript ?? '').trim(), onClick: () => { void testStepScript(index, 'pre', step.preScript ?? '') } }, '试跑前置'),
                                              h('button', { type: 'button', className: 'qa-btn qa-btn-sm', disabled: !(step.postScript ?? '').trim(), onClick: () => { void testStepScript(index, 'post', step.postScript ?? '') } }, '试跑后置'),
                                            ),
                                          ),
                                          scriptTestOut[index]
                                            ? h(
                                                'div',
                                                { className: scriptTestOut[index].ok ? 'qa-hint' : 'qa-field-err' },
                                                scriptTestOut[index].ok
                                                  ? `试跑通过；日志：${scriptTestOut[index].logs.join(' | ') || '（无输出）'}`
                                                  : `试跑失败：${scriptTestOut[index].error ?? '未知错误'}`,
                                              )
                                            : null,
                                        ),
                                      ),
                                    )
                                  : null,
                                step.kind === 'request' && apiItems.length === 0
                                  ? h('div', { className: 'qa-hint' }, '还没有接口，先去「接口资产 → 接口管理」导入或登记接口。')
                                  : null,
                              ),
                              index < steps.length - 1 ? h('div', { className: 'qa-flow-connector' }, '↓') : null,
                            )
                          }),
                        ),
                    h(
                      'div',
                      { className: 'qa-row', style: { marginTop: 10 } },
                      h(
                        'button',
                        { type: 'button', className: 'qa-btn', disabled: steps.length >= MAX_SCENARIO_STEPS, onClick: addStep },
                        '添加步骤',
                      ),
                      h('span', { className: 'qa-hint' }, `步骤按 N1、N2… 顺序串行执行（最多 ${MAX_SCENARIO_STEPS} 个）。`),
                    ),
                  ),
                  outcome
                    ? h(DrawerSection, { title: '执行结果' }, h(ScenarioResultView, { data: runToResultData(outcome), envName: envName(outcome.environmentId) }))
                    : null,
                )
              : null,
            editorTab === 'runs'
              ? h(
                  React.Fragment,
                  null,
                  outcome
                    ? h(DrawerSection, { title: '本次执行结果' }, h(ScenarioResultView, { data: runToResultData(outcome), envName: envName(outcome.environmentId) }))
                    : null,
                  current
                    ? h(DrawerSection, { title: '历史执行' }, h(ScenarioHistory, { scenarioId: current.id, runs: historyRuns, envName }))
                    : h(Empty, { text: '保存节点流并执行后，将在此展示历史运行记录。' }),
                )
              : null,
          ),
      h(
        'div',
        { className: 'qa-form-actions' },
        h('button', { type: 'button', className: 'qa-btn', onClick: props.onClose }, '取消'),
        h('button', { type: 'button', className: 'qa-btn qa-btn-primary', disabled: busy, onClick: () => { void save() } }, busy ? '保存中…' : '保存'),
      ),
    )
  }


  return {
    ScenarioResultView,
    ScenarioHistory,
    ScenarioExecuteDrawer,
    ScenarioResultDrawer,
    ScenarioEditor,
  }
}
