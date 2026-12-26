/**
 * 接口详情与分栏调试工作台抽屉（含一键生成断言 / 提取变量）。
 */
import type React from 'react'
import type { ClientKit } from '../../kit.js'
import { copyText } from '../../ui/clipboard.js'
import { API_ACTIONS } from './types.js'
import type { ApiItem, EnvItem, RunRecord } from './types.js'
import { SOURCE_LABEL } from '../../workbench-config.js'
import {
  assertionDraftsOf,
  createRulesEditor,
  extractDraftsOf,
  validateRules,
  type AssertionDraft,
  type ExtractDraft,
  type RulesErrors,
} from '../../rules-editor.js'
import { bodyFieldWarnings, topLevelBodyFields } from './interfaces-form.js'
import { toErrorMessage } from '../../../shared/utils.js'
import { buildCurlCommand, parseCurlCommands } from '../../../shared/curl.js'
import {
  collectEnvVarSuggestions,
  createVarAutocomplete,
  type EnvVarSuggestion,
} from './env-var-autocomplete.js'
import { extractJsonLeaves, filterJsonLeaves } from './response-json-picker.js'
import { inferJsonSchema } from '../../../shared/json-schema.js'

export function createInterfacesWorkbenchSection(
  kit: ClientKit,
  deps: {
    GenerateCasesDrawer: (props: { target: 'interface' | 'scenario'; targetId: string; targetName: string; onClose: () => void }) => JSX.Element
  },
) {
  const { GenerateCasesDrawer } = deps
  const {
    React,
    h,
    useState,
    useEffect,
    call,
    useLoad,
    confirmDialog,
    requestPageAction,
    nowText,
    methodClass,
    Badge,
    Button,
    Select,
    showToast,
    Modal,
    ErrorBanner,
    Drawer,
    DrawerSection,
    Kv,
    Empty,
    Field,
    AssertionsTable,
    CsvImportButton,
    Pager,
    usePaged,
    DrawerNav,
  } = kit

  const rulesEditor = createRulesEditor(kit)
  const { VarAutocompleteField, VarPreviewStrip } = createVarAutocomplete(kit)

  function parseFlatJsonObject(text: string): Array<{ key: string; value: string }> | null {
    const trimmed = text.trim()
    if (!trimmed) return []
    try {
      const parsed = JSON.parse(trimmed)
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null
      const rows: Array<{ key: string; value: string }> = []
      for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
        if (v !== null && typeof v === 'object') return null
        rows.push({ key: k, value: v === undefined || v === null ? '' : String(v) })
      }
      return rows
    } catch {
      return null
    }
  }

  function KvJsonEditor(props: {
    value: string
    onChange: (next: string) => void
    placeholder?: string
    rows?: number
    textareaRef?: React.RefObject<HTMLTextAreaElement | null>
    hasError?: boolean
    keyPlaceholder?: string
    valuePlaceholder?: string
    suggestions?: EnvVarSuggestion[]
  }): JSX.Element {
    const parsedRows = parseFlatJsonObject(props.value)
    const [mode, setMode] = useState<'kv' | 'json'>(() => (parsedRows !== null ? 'kv' : 'json'))
    const effectiveMode = parsedRows === null ? 'json' : mode
    const [draftRows, setDraftRows] = useState<Array<{ key: string; value: string }>>(() => parsedRows ?? [])
    const lastCommittedRef = React.useRef<string>(props.value)
    const pendingFocusIdxRef = React.useRef<number | null>(null)
    const keyInputRefs = React.useRef<Array<HTMLInputElement | null>>([])

    useEffect(() => {
      if (props.value === lastCommittedRef.current) return
      lastCommittedRef.current = props.value
      const nextParsed = parseFlatJsonObject(props.value)
      if (nextParsed !== null) setDraftRows(nextParsed)
    }, [props.value])

    useEffect(() => {
      const targetIdx = pendingFocusIdxRef.current
      if (targetIdx === null) return
      pendingFocusIdxRef.current = null
      keyInputRefs.current[targetIdx]?.focus()
    }, [draftRows.length])

    const rows = draftRows

    const commitRows = (nextRows: Array<{ key: string; value: string }>): void => {
      setDraftRows(nextRows)
      const obj: Record<string, string> = {}
      for (const r of nextRows) {
        const k = r.key.trim()
        if (k) obj[k] = r.value
      }
      const serialized = JSON.stringify(obj, null, 2)
      lastCommittedRef.current = serialized
      props.onChange(serialized)
    }

    const addEmptyRow = (): void => {
      const nextRows = [...rows, { key: '', value: '' }]
      pendingFocusIdxRef.current = nextRows.length - 1
      setDraftRows(nextRows)
    }

    return h(
      'div',
      { className: 'tp-kv-editor' },
      h(
        'div',
        { className: 'tp-kv-editor-head' },
        h(
          'div',
          { className: 'tp-seg', role: 'tablist', 'aria-label': '编辑模式' },
          h(
            'button',
            {
              type: 'button',
              role: 'tab',
              'aria-selected': effectiveMode === 'kv',
              disabled: parsedRows === null,
              className: `tp-seg-item tp-kv-seg-btn${effectiveMode === 'kv' ? ' tp-seg-item-active' : ''}`,
              onClick: () => {
                if (parsedRows !== null) setDraftRows(parsedRows)
                setMode('kv')
              },
            },
            'KV 表格',
          ),
          h(
            'button',
            {
              type: 'button',
              role: 'tab',
              'aria-selected': effectiveMode === 'json',
              className: `tp-seg-item tp-kv-seg-btn${effectiveMode === 'json' ? ' tp-seg-item-active' : ''}`,
              onClick: () => setMode('json'),
            },
            'JSON',
          ),
        ),
        effectiveMode === 'kv'
          ? h(
              'button',
              {
                type: 'button',
                className: 'tp-btn tp-btn-sm',
                onClick: addEmptyRow,
              },
              '+ 添加项',
            )
          : null,
      ),
      effectiveMode === 'kv'
        ? h(
            'div',
            { className: 'tp-kv-editor-rows' },
            rows.length === 0
              ? h('div', { className: 'tp-hint', style: { padding: '4px 2px' } }, '暂无条目，点击右上角「+ 添加项」或切换到 JSON 模式直接输入。')
              : rows.map((row, idx) =>
                  h(
                    'div',
                    { key: idx, className: 'tp-kv-editor-row' },
                    h('input', {
                      ref: (node: HTMLInputElement | null) => { keyInputRefs.current[idx] = node },
                      className: 'tp-input tp-mono',
                      value: row.key,
                      placeholder: props.keyPlaceholder ?? 'Key',
                      'aria-label': `键名 ${idx + 1}`,
                      onChange: (e: React.ChangeEvent<HTMLInputElement>) => {
                        const next = rows.slice()
                        next[idx] = { ...row, key: e.target.value }
                        commitRows(next)
                      },
                    }),
                    h(VarAutocompleteField, {
                      as: 'input',
                      className: 'tp-input tp-mono',
                      value: row.value,
                      placeholder: props.valuePlaceholder ?? 'Value',
                      ariaLabel: `值 ${idx + 1}`,
                      suggestions: props.suggestions ?? [],
                      onChange: (nextValue: string) => {
                        const next = rows.slice()
                        next[idx] = { ...row, value: nextValue }
                        commitRows(next)
                      },
                    }),
                    h(
                      'button',
                      {
                        type: 'button',
                        className: 'tp-btn tp-btn-sm',
                        'aria-label': `删除第 ${idx + 1} 项`,
                        onClick: () => commitRows(rows.filter((_, i) => i !== idx)),
                      },
                      '×',
                    ),
                  ),
                ),
          )
        : h(VarAutocompleteField, {
            as: 'textarea',
            value: props.value,
            rows: props.rows ?? 3,
            textareaRef: props.textareaRef,
            className: props.hasError ? 'tp-input-err' : undefined,
            suggestions: props.suggestions ?? [],
            onChange: (nextValue: string) => props.onChange(nextValue),
            placeholder: props.placeholder,
          }),
    )
  }

  /** 接口详情抽屉：只读信息 + 草稿确认 + 调试执行。 */
  function InterfaceDrawer(props: {
    apiId: string
    /** 外部编辑保存后递增，用于让详情重新拉取接口定义。 */
    refreshKey?: number
    nav?: { index: number; total: number; onPrev: () => void; onNext: () => void }
    onClose: () => void
    onChanged: () => void
    onEdit?: (item: ApiItem) => void
    onDeleted?: (item: ApiItem) => void
  }): JSX.Element {
    const detail = useLoad<{ item: ApiItem }>(() => call(`/tp/api/interfaces/${props.apiId}`), [props.apiId, props.refreshKey ?? 0])
    const envs = useLoad<{ items: EnvItem[] }>(() => call('/tp/api/environments?scope=api'), [])
    const [environmentId, setEnvironmentId] = useState('')
    const [running, setRunning] = useState(false)
    const [confirming, setConfirming] = useState(false)
    const [actionError, setActionError] = useState<string | null>(null)
    const [execResult, setExecResult] = useState<RunRecord | null>(null)
    /** 执行前置校验：把问题定位到具体字段，避免点击后界面毫无反应。 */
    const [execFieldError, setExecFieldError] = useState<{ field: 'env' | 'headers' | 'variables' | 'body'; message: string } | null>(null)
    /** 执行结束后结果区高亮 2 秒，帮助用户定位到刚产生的记录。 */
    const [execFlash, setExecFlash] = useState(false)
    const [execCopied, setExecCopied] = useState(false)
    const envRowRef = React.useRef<HTMLDivElement | null>(null)
    const headersAreaRef = React.useRef<HTMLTextAreaElement | null>(null)
    const variablesAreaRef = React.useRef<HTMLTextAreaElement | null>(null)
    const variablesFieldRef = React.useRef<HTMLDivElement | null>(null)
    const bodyAreaRef = React.useRef<HTMLTextAreaElement | null>(null)
    const resultAnchorRef = React.useRef<HTMLDivElement | null>(null)
    const flashTimerRef = React.useRef<number | null>(null)
    const [dataRowsText, setDataRowsText] = useState('')
    const [dataBusy, setDataBusy] = useState(false)
    const [dataRunId, setDataRunId] = useState<string | null>(null)
    const [dataConfirmStop, setDataConfirmStop] = useState(false)
    const [dataResult, setDataResult] = useState<{
      runId?: string
      status?: string
      summary: { total: number; passed: number; failed: number; skipped?: number }
      rows: Array<{ index: number; name: string; runId: string; status: string; statusCode: number | null; ms: number; error: string | null }>
    } | null>(null)
    const [tab, setTab] = useState<'doc' | 'debug' | 'cases'>('doc')
    const cases = useLoad<{ items: Array<{ id: string; title: string; priority: string; status: string; updatedAt: string; interfaceId?: string | null }> }>(() => call('/tp/api/cases'), [props.apiId])
    const linkedCases = (cases.data?.items ?? []).filter((entry) => entry.interfaceId === props.apiId)
    const pagedDataRows = usePaged(dataResult?.rows ?? [])
    const pagedLinkedCases = usePaged(linkedCases)
    /** 引用本接口的节点流，供「按场景生成用例」选择场景。 */
    const scenarios = useLoad<{ items: Array<{ id: string; name: string; steps?: Array<{ interfaceId?: string | null }> }> }>(() => call('/tp/api/scenarios'), [])
    const relatedScenarios = (scenarios.data?.items ?? []).filter((entry) => (entry.steps ?? []).some((step) => step.interfaceId === props.apiId))
    /** 调试请求覆盖项：请求头 / 请求体 / 变量以文本编辑，执行时覆盖接口定义。 */
    const [headersText, setHeadersText] = useState('{}')
    const [bodyText, setBodyText] = useState('')
    const [variablesText, setVariablesText] = useState('{}')
    const [requestError, setRequestError] = useState<string | null>(null)
    const [bodyError, setBodyError] = useState<string | null>(null)
    const [savingBody, setSavingBody] = useState(false)
    /** 文档标签的断言与变量提取编辑草稿，保存后写入接口定义。 */
    const [assertionDrafts, setAssertionDrafts] = useState<AssertionDraft[]>([])
    const [extractDrafts, setExtractDrafts] = useState<ExtractDraft[]>([])
    const [rulesErrors, setRulesErrors] = useState<RulesErrors | null>(null)
    const [rulesMessage, setRulesMessage] = useState<string | null>(null)
    const [rulesSaving, setRulesSaving] = useState(false)
    const [headersError, setHeadersError] = useState<string | null>(null)
    const [headersMessage, setHeadersMessage] = useState<string | null>(null)
    const [headersSaving, setHeadersSaving] = useState(false)
    /** 详情页动作区：生成用例、按场景生成、更多菜单与删除确认。 */
    const [generateInterfaceOpen, setGenerateInterfaceOpen] = useState(false)
    const [generateScenario, setGenerateScenario] = useState<{ id: string; name: string } | null>(null)
    const [scenarioPickerOpen, setScenarioPickerOpen] = useState(false)
    const [moreOpen, setMoreOpen] = useState(false)
    const [actionMessage, setActionMessage] = useState<string | null>(null)
    const [curlModalOpen, setCurlModalOpen] = useState(false)
    const [curlPasteText, setCurlPasteText] = useState('')
    const [curlPasteError, setCurlPasteError] = useState<string | null>(null)
    const [mockOpen, setMockOpen] = useState(false)
    const [mockBusy, setMockBusy] = useState(false)
    const [mockSaving, setMockSaving] = useState(false)
    const [mockStatusDraft, setMockStatusDraft] = useState('')
    const [mockBodyDraft, setMockBodyDraft] = useState('')
    const [mockDelayDraft, setMockDelayDraft] = useState('')
    const [mockPreview, setMockPreview] = useState<{ mockPath: string; status: number; custom: boolean; delayMs: number; payload: unknown } | null>(null)
    const loadMockPreview = async (interfaceId: string): Promise<void> => {
      setMockBusy(true)
      try {
        const res = (await call(`/tp/api/mock-preview?interfaceId=${encodeURIComponent(interfaceId)}`)) as {
          mockPath?: string
          status?: number
          custom?: boolean
          delayMs?: number
          payload?: unknown
        }
        setMockPreview({
          mockPath: res.mockPath ?? `/tp/api/mock`,
          status: typeof res.status === 'number' ? res.status : 200,
          custom: Boolean(res.custom),
          delayMs: typeof res.delayMs === 'number' ? res.delayMs : 0,
          payload: res.payload ?? {},
        })
      } catch (err) {
        setActionMessage(toErrorMessage(err))
      } finally {
        setMockBusy(false)
      }
    }
    const saveMockRule = async (interfaceId: string, clear = false): Promise<void> => {
      let parsedStatus: number | null = null
      let parsedDelay: number | null = null
      if (!clear && mockStatusDraft.trim()) {
        const num = Number(mockStatusDraft.trim())
        if (!Number.isInteger(num) || num < 100 || num > 599) {
          setActionMessage('Mock HTTP 状态码需为 100–599 之间的整数')
          return
        }
        parsedStatus = num
      }
      if (!clear && mockDelayDraft.trim()) {
        const ms = Number(mockDelayDraft.trim())
        if (!Number.isInteger(ms) || ms < 0 || ms > 30_000) {
          setActionMessage('Mock 延迟需为 0–30000 之间的整数毫秒')
          return
        }
        parsedDelay = ms
      }
      const nextBody = clear ? null : mockBodyDraft.trim() ? mockBodyDraft : null
      setMockSaving(true)
      try {
        await call(`/tp/api/interfaces/${encodeURIComponent(interfaceId)}`, {
          method: 'PATCH',
          body: JSON.stringify({ mockStatus: clear ? null : parsedStatus, mockBody: nextBody, mockDelayMs: clear ? null : parsedDelay }),
        })
        if (clear) {
          setMockStatusDraft('')
          setMockBodyDraft('')
          setMockDelayDraft('')
        }
        setActionMessage(clear ? '已恢复按契约自动生成 Mock' : '已保存自定义 Mock 规则')
        detail.reload()
        await loadMockPreview(interfaceId)
      } catch (err) {
        setActionMessage(toErrorMessage(err))
      } finally {
        setMockSaving(false)
      }
    }
    const moreRef = React.useRef<HTMLDivElement | null>(null)
    useEffect(() => {
      if (!moreOpen) return undefined
      const onMouseDown = (event: MouseEvent): void => {
        const node = moreRef.current
        if (node && event.target instanceof Node && node.contains(event.target)) return
        setMoreOpen(false)
      }
      document.addEventListener('mousedown', onMouseDown)
      return () => document.removeEventListener('mousedown', onMouseDown)
    }, [moreOpen])
    useEffect(() => {
      const current = detail.data?.item
      if (!current) return
      const curWithMock = current as typeof current & { mockStatus?: number | null; mockBody?: string | null; mockDelayMs?: number | null }
      setMockStatusDraft(typeof curWithMock.mockStatus === 'number' ? String(curWithMock.mockStatus) : '')
      setMockBodyDraft(typeof curWithMock.mockBody === 'string' ? curWithMock.mockBody : '')
      setMockDelayDraft(typeof curWithMock.mockDelayMs === 'number' && curWithMock.mockDelayMs > 0 ? String(curWithMock.mockDelayMs) : '')
      setHeadersText(JSON.stringify(current.headers ?? {}, null, 2))
      const definedBody = (current.body ?? '').trim()
      if (definedBody) {
        let pretty = definedBody
        try {
          pretty = JSON.stringify(JSON.parse(definedBody), null, 2)
        } catch {
          pretty = definedBody
        }
        setBodyText(pretty)
      } else {
        const bodyParams = (current.params ?? []).filter((param) => param.in === 'body')
        setBodyText(bodyParams.length > 0 ? JSON.stringify(Object.fromEntries(bodyParams.map((param) => [param.name, ''])), null, 2) : '')
      }
      setVariablesText('{}')
      setRequestError(null)
      setBodyError(null)
      setAssertionDrafts(assertionDraftsOf(current.assertions))
      setExtractDrafts(extractDraftsOf(current.extracts))
      setRulesErrors(null)
      setRulesMessage(null)
      setHeadersError(null)
      setHeadersMessage(null)
    }, [detail.data?.item?.id])

    /** 仅当文本看起来是 JSON（以 { 或 [ 开头）时才校验，普通文本请求体保持原样发送。 */
    const validateBodyText = (text: string): string | null => {
      const trimmed = text.trim()
      if (!trimmed || (!trimmed.startsWith('{') && !trimmed.startsWith('['))) return null
      try {
        JSON.parse(trimmed)
        return null
      } catch (err) {
        return `请求体不是合法 JSON：${toErrorMessage(err)}`
      }
    }

    const formatBodyText = (): void => {
      const trimmed = bodyText.trim()
      if (!trimmed) {
        setBodyError(null)
        return
      }
      try {
        setBodyText(JSON.stringify(JSON.parse(trimmed), null, 2))
        setBodyError(null)
      } catch (err) {
        setBodyError(`请求体不是合法 JSON，无法格式化：${toErrorMessage(err)}`)
      }
    }

    const runToDataResult = (run: any, totalRows: number) => {
      const steps = Array.isArray(run?.steps) ? run.steps : []
      const rows = steps.map((s: any, idx: number) => ({
        index: typeof s.index === 'number' ? s.index + 1 : idx + 1,
        name: String(s.name ?? `第 ${idx + 1} 行`),
        runId: String(s.nodeId ?? `ROW-${idx + 1}`),
        status: String(s.status ?? 'pending'),
        statusCode: typeof s.statusCode === 'number' ? s.statusCode : null,
        ms: typeof s.ms === 'number' ? s.ms : 0,
        error: typeof s.error === 'string' ? s.error : null,
      }))
      const passed = rows.filter((r: any) => r.status === 'passed').length
      const failed = rows.filter((r: any) => r.status === 'failed' || r.status === 'error').length
      const skipped = rows.filter((r: any) => r.status === 'skipped').length
      return {
        runId: String(run?.id ?? ''),
        status: String(run?.status ?? 'running'),
        summary: { total: totalRows || rows.length, passed, failed, skipped },
        rows,
      }
    }

    const executeDataDriven = async (overrideRows?: Array<{ name?: string; variables: Record<string, string> }>): Promise<void> => {
      setDataBusy(true)
      setActionError(null)
      setDataResult(null)
      setDataRunId(null)
      try {
        let dataRows: Array<{ name?: string; variables: Record<string, string> }>
        if (overrideRows) {
          dataRows = overrideRows
        } else {
          const parsed = JSON.parse(dataRowsText) as unknown
          if (!Array.isArray(parsed)) throw new Error('数据行必须是 JSON 数组，例如 [{"username":"demo"}]')
          dataRows = parsed.map((row, index) => {
            if (!row || typeof row !== 'object' || Array.isArray(row)) throw new Error(`第 ${index + 1} 行不是对象`)
            const variables: Record<string, string> = {}
            for (const [key, value] of Object.entries(row as Record<string, unknown>)) {
              if (typeof value !== 'string') throw new Error(`第 ${index + 1} 行的变量 ${key} 必须是字符串`)
              variables[key] = value
            }
            return { variables }
          })
        }
        if (dataRows.length === 0) throw new Error('至少需要一行数据')
        const startData = await call('/tp/api/execute/data-driven', {
          method: 'POST',
          body: JSON.stringify({ interfaceId: props.apiId, environmentId, dataRows }),
        })
        const runId = String(startData?.runId ?? startData?.run?.id ?? '')
        const totalRows = Number(startData?.totalRows ?? dataRows.length)
        setDataRunId(runId)
        setDataResult(runToDataResult(startData?.run, totalRows))

        // 轮询直到终态（兼容无 SSE 环境与真实宿主）
        let finished = false
        for (let tick = 0; tick < 400; tick += 1) {
          await new Promise((r) => window.setTimeout(r, 800))
          const polled = await call(`/tp/api/runs/${encodeURIComponent(runId)}`)
          const run = polled?.item
          if (!run) break
          setDataResult(runToDataResult(run, totalRows))
          if (!['queued', 'running'].includes(String(run.status))) {
            finished = true
            break
          }
        }
        if (finished) props.onChanged()
      } catch (err) {
        setActionError(toErrorMessage(err))
      } finally {
        setDataBusy(false)
        setDataConfirmStop(false)
      }
    }

    const stopDataDriven = async (): Promise<void> => {
      if (!dataRunId) return
      try {
        await call(`/tp/api/runs/${encodeURIComponent(dataRunId)}/cancel`, { method: 'POST' })
      } catch (err) {
        setActionError(toErrorMessage(err))
      } finally {
        setDataConfirmStop(false)
      }
    }

    const item = detail.data?.item
    const isDraft = item?.status === 'draft'

    const confirmItem = async (): Promise<void> => {
      setConfirming(true)
      setActionError(null)
      try {
        await call(`/tp/api/interfaces/${props.apiId}`, { method: 'PATCH', body: JSON.stringify({ status: 'confirmed' }) })
        detail.reload()
        props.onChanged()
      } catch (err) {
        setActionError(toErrorMessage(err))
      } finally {
        setConfirming(false)
      }
    }

    /** 把调试覆盖项解析成对象；空文本视为不覆盖。 */
    const parseOverrideObject = (text: string, label: string): Record<string, string> | undefined => {
      const trimmed = text.trim()
      if (!trimmed) return undefined
      let parsed: unknown
      try {
        parsed = JSON.parse(trimmed)
      } catch {
        throw new Error(`${label}不是合法 JSON：${trimmed.slice(0, 80)}`)
      }
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error(`${label}必须是 JSON 对象`)
      const result: Record<string, string> = {}
      for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
        if (typeof value !== 'string') throw new Error(`${label}的 ${key} 必须是字符串`)
        result[key] = value
      }
      return result
    }
    /** 执行结束后把结果区滚到可视范围并高亮 2 秒。 */
    const revealResult = (): void => {
      window.setTimeout(() => {
        const anchor = resultAnchorRef.current
        if (!anchor) return
        anchor.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
        setExecFlash(true)
        if (flashTimerRef.current) window.clearTimeout(flashTimerRef.current)
        flashTimerRef.current = window.setTimeout(() => setExecFlash(false), 2000)
      }, 40)
    }
    /** 把校验失败的字段滚动到可视位置并聚焦，用户能立刻改。 */
    const focusExecField = (field: 'env' | 'headers' | 'variables' | 'body'): void => {
      const target =
        field === 'env'
          ? envRowRef.current
          : field === 'headers'
            ? headersAreaRef.current
            : field === 'variables'
              ? variablesAreaRef.current
              : bodyAreaRef.current
      if (!target) return
      target.scrollIntoView({ block: 'center', behavior: 'smooth' })
      if (target instanceof HTMLTextAreaElement) target.focus()
      else target.querySelector('button')?.focus()
    }
    /** 点击执行的统一前置校验：返回第一处问题，没有问题时返回 null。 */
    const validateExecInput = (): { field: 'env' | 'headers' | 'variables' | 'body'; message: string } | null => {
      if (!environmentId) {
        return { field: 'env', message: '请先选择运行环境：请求地址由环境 baseUrl 拼接，未选环境无法确定目标地址。' }
      }
      for (const [field, text, label] of [
        ['headers', headersText, '请求头'],
        ['variables', variablesText, '变量'],
      ] as const) {
        try {
          parseOverrideObject(text, label)
        } catch (err) {
          return { field, message: toErrorMessage(err) }
        }
      }
      const bodyInvalid = validateBodyText(bodyText)
      if (bodyInvalid) return { field: 'body', message: bodyInvalid }
      return null
    }
    const execute = async (): Promise<void> => {
      const issue = validateExecInput()
      if (issue) {
        setExecFieldError(issue)
        showToast.error(issue.message)
        setRequestError(null)
        if (issue.field === 'body') setBodyError(issue.message)
        focusExecField(issue.field)
        return
      }
      setExecFieldError(null)
      setBodyError(null)
      setRunning(true)
      setActionError(null)
      setRequestError(null)
      setExecCopied(false)
      try {
        const headers = parseOverrideObject(headersText, '请求头')
        const variables = parseOverrideObject(variablesText, '变量')
        const data = await call('/tp/api/execute', {
          method: 'POST',
          body: JSON.stringify({
            interfaceId: props.apiId,
            environmentId: environmentId || null,
            headers,
            variables,
            body: bodyText.trim() ? bodyText.trim() : null,
          }),
        })
        setExecResult(data.run as RunRecord)
        revealResult()
      } catch (err) {
        setRequestError(toErrorMessage(err))
        revealResult()
      } finally {
        setRunning(false)
      }
    }

    /** 复制本次执行的失败信息，便于贴到缺陷或对话里。 */
    const copyExecError = async (): Promise<void> => {
      const failed = (execResult?.assertions ?? [])
        .filter((entry) => !entry.passed)
        .map((entry) => `断言 ${entry.name ?? entry.type ?? ''}：期望 ${String(entry.expected ?? '—')}，实际 ${String(entry.actual ?? '—')}${entry.message ? `（${entry.message}）` : ''}`)
      const text =
        [execResult?.error, requestError, ...failed].filter((line): line is string => Boolean(line && String(line).trim())).join('\n') ||
        '本次执行没有可复制的错误信息。'
      if (await copyText(text)) {
        setExecCopied(true)
        showToast.success('已复制错误信息')
        window.setTimeout(() => setExecCopied(false), 2000)
      } else {
        showToast.error('浏览器未允许写入剪贴板，请手动选择错误文本复制。')
      }
    }

    /** 把调试区当前请求体保存为接口定义，供批量运行与节点流执行复用。 */
    const saveInterfaceBody = async (): Promise<void> => {
      const bodyInvalid = validateBodyText(bodyText)
      if (bodyInvalid) {
        setBodyError(bodyInvalid)
        setActionError(null)
        return
      }
      setSavingBody(true)
      setActionError(null)
      try {
        await call(`/tp/api/interfaces/${props.apiId}`, { method: 'PATCH', body: JSON.stringify({ body: bodyText.trim() }) })
        detail.reload()
        props.onChanged()
      } catch (err) {
        setActionError(toErrorMessage(err))
      } finally {
        setSavingBody(false)
      }
    }

    const [adoptNotice, setAdoptNotice] = useState<string | null>(null)
    const [adoptingKey, setAdoptingKey] = useState<string | null>(null)
    const [leafFilter, setLeafFilter] = useState('')

    const adoptAssertionFromResponse = async (path: string, value: unknown): Promise<void> => {
      if (!item) return
      const existingAssertions = item.assertions ?? []
      if (existingAssertions.some((a) => a.type === 'jsonpath' && a.path === path && JSON.stringify(a.expected) === JSON.stringify(value))) {
        setAdoptNotice(`已存在相同断言：${path} == ${JSON.stringify(value)}`)
        return
      }
      const key = `assert:${path}`
      setAdoptingKey(key)
      setAdoptNotice(null)
      try {
        const nextAssertions = [
          ...existingAssertions,
          { type: 'jsonpath' as const, path, expected: value },
        ]
        await call(`/tp/api/interfaces/${props.apiId}`, {
          method: 'PATCH',
          body: JSON.stringify({ assertions: nextAssertions }),
        })
        setAdoptNotice(`已添加断言：${path} == ${JSON.stringify(value)}`)
        detail.reload()
        props.onChanged()
      } catch (err) {
        setActionError(toErrorMessage(err))
      } finally {
        setAdoptingKey(null)
      }
    }

    const adoptExistsAssertionFromResponse = async (path: string): Promise<void> => {
      if (!item) return
      const existingAssertions = item.assertions ?? []
      if (existingAssertions.some((a) => a.type === 'exists' && a.path === path)) {
        setAdoptNotice(`已存在非空断言：${path}`)
        return
      }
      const key = `exists:${path}`
      setAdoptingKey(key)
      setAdoptNotice(null)
      try {
        const nextAssertions = [
          ...existingAssertions,
          { type: 'exists' as const, path, expected: true },
        ]
        await call(`/tp/api/interfaces/${props.apiId}`, {
          method: 'PATCH',
          body: JSON.stringify({ assertions: nextAssertions }),
        })
        setAdoptNotice(`已添加存在性断言：${path} 存在且非空`)
        detail.reload()
        props.onChanged()
      } catch (err) {
        setActionError(toErrorMessage(err))
      } finally {
        setAdoptingKey(null)
      }
    }

    const adoptSchemaAssertionFromResponse = async (): Promise<void> => {
      if (!item || !execResult?.response?.bodyPreview) return
      let parsed: unknown
      try {
        parsed = JSON.parse(execResult.response.bodyPreview)
      } catch {
        setAdoptNotice('当前响应不是合法 JSON，无法生成 Schema 断言')
        return
      }
      const schema = inferJsonSchema(parsed)
      const existingAssertions = item.assertions ?? []
      if (existingAssertions.some((a) => a.type === 'schema' && !a.path && JSON.stringify(a.expected) === JSON.stringify(schema))) {
        setAdoptNotice('已存在相同的整包 JSON Schema 断言')
        return
      }
      setAdoptingKey('schema:$')
      setAdoptNotice(null)
      try {
        const nextAssertions = [
          ...existingAssertions,
          { type: 'schema' as const, expected: schema },
        ]
        await call(`/tp/api/interfaces/${props.apiId}`, {
          method: 'PATCH',
          body: JSON.stringify({ assertions: nextAssertions }),
        })
        setAdoptNotice('已根据当前响应生成并添加 JSON Schema 契约断言')
        detail.reload()
        props.onChanged()
      } catch (err) {
        setActionError(toErrorMessage(err))
      } finally {
        setAdoptingKey(null)
      }
    }

    const adoptExtractFromResponse = async (path: string, varName: string): Promise<void> => {
      if (!item) return
      const key = `extract:${path}`
      setAdoptingKey(key)
      setAdoptNotice(null)
      try {
        const existingNames = new Set((item.extracts ?? []).map((e) => e.name))
        let finalName = varName
        let suffix = 2
        while (existingNames.has(finalName)) {
          finalName = `${varName}_${suffix}`
          suffix += 1
        }
        const nextExtracts = [
          ...(item.extracts ?? []),
          { name: finalName, from: 'jsonpath' as const, expr: path },
        ]
        await call(`/tp/api/interfaces/${props.apiId}`, {
          method: 'PATCH',
          body: JSON.stringify({ extracts: nextExtracts }),
        })
        setAdoptNotice(`已添加变量提取：{{${finalName}}} ← ${path}`)
        detail.reload()
        props.onChanged()
      } catch (err) {
        setActionError(toErrorMessage(err))
      } finally {
        setAdoptingKey(null)
      }
    }

    /** 校验并保存断言与变量提取：写入接口定义，调试、批量执行与节点流执行共用。 */
    const saveRules = async (): Promise<void> => {
      const validation = validateRules({ assertions: assertionDrafts, extracts: extractDrafts })
      setRulesErrors(validation.errors)
      setRulesMessage(null)
      if (!validation.ok) return
      setRulesSaving(true)
      setActionError(null)
      try {
        await call(`/tp/api/interfaces/${props.apiId}`, {
          method: 'PATCH',
          body: JSON.stringify({ assertions: validation.values.assertions, extracts: validation.values.extracts }),
        })
        setRulesMessage('断言与变量提取已保存')
        detail.reload()
        props.onChanged()
      } catch (err) {
        setActionError(toErrorMessage(err))
      } finally {
        setRulesSaving(false)
      }
    }

    /** 把文档标签的请求头文本保存为接口定义，供批量运行与节点流执行复用。 */
    const saveHeaders = async (): Promise<void> => {
      setHeadersError(null)
      setHeadersMessage(null)
      let headers: Record<string, string> | undefined
      try {
        headers = parseOverrideObject(headersText, '请求头')
      } catch (err) {
        setHeadersError(toErrorMessage(err))
        return
      }
      if (!headers) {
        setHeadersError('请求头不能为空；如需清空请填写 {}。')
        return
      }
      setHeadersSaving(true)
      setActionError(null)
      try {
        await call(`/tp/api/interfaces/${props.apiId}`, { method: 'PATCH', body: JSON.stringify({ headers }) })
        setHeadersMessage('请求头已保存')
        detail.reload()
        props.onChanged()
      } catch (err) {
        setHeadersError(toErrorMessage(err))
      } finally {
        setHeadersSaving(false)
      }
    }

    /** 复制接口路径到剪贴板，供联调或粘贴到其他工具。 */
    const copyPath = async (): Promise<void> => {
      if (!item) return
      setMoreOpen(false)
      if (await copyText(item.path)) {
        setActionMessage('已复制接口路径')
        setActionError(null)
      } else {
        setActionMessage(null)
        setActionError('复制失败：浏览器未授权剪贴板写入')
      }
    }

    const removeInterface = async (): Promise<void> => {
      if (!item) return
      setMoreOpen(false)
      const confirmed = await confirmDialog(`删除接口「${item.name}」？删除后其请求定义与错误码一并移除，已生成的用例与节点流不会被级联删除；若仍有用例或节点流引用它，会提示你先处理。`, {
        title: '删除接口',
        confirmLabel: '删除接口',
        danger: true,
      })
      if (!confirmed) return
      setActionError(null)
      try {
        await call(`/tp/api/interfaces/${encodeURIComponent(item.id)}`, { method: 'DELETE' })
        props.onDeleted?.(item)
        props.onClose()
      } catch (err) {
        setActionError(`删除失败：${toErrorMessage(err)}`)
      }
    }

    /** 按场景生成用例：仅有一个关联节点流时直接打开生成弹窗，多个时先让用户选择。 */
    const openScenarioGenerate = (): void => {
      setMoreOpen(false)
      setActionError(null)
      if (scenarios.loading) {
        setActionError('正在加载节点流，请稍后再试。')
        return
      }
      if (relatedScenarios.length === 0) {
        setActionError('该接口还没有被任何节点流引用；先在「业务流程」页把接口编排为节点流，再按场景生成用例。')
        return
      }
      if (relatedScenarios.length === 1) {
        setGenerateScenario({ id: relatedScenarios[0].id, name: relatedScenarios[0].name })
      } else {
        setScenarioPickerOpen(true)
      }
    }

    const confirmButton = isDraft
      ? h('button', { className: 'tp-btn tp-btn-primary', disabled: confirming, onClick: confirmItem }, confirming ? '确认中…' : '确认')
      : null
    const selectedEnv = (envs.data?.items ?? []).find((env) => env.id === environmentId)
    const envVarSuggestions = React.useMemo(
      () =>
        collectEnvVarSuggestions(selectedEnv, variablesText, {
          extracted: execResult?.extracted,
          extractRules: item?.extracts,
        }),
      [selectedEnv, variablesText, execResult?.extracted, item?.extracts],
    )
    const envOnlySuggestions = React.useMemo(
      () =>
        collectEnvVarSuggestions(selectedEnv, '', {
          extracted: execResult?.extracted,
          extractRules: item?.extracts,
        }),
      [selectedEnv, execResult?.extracted, item?.extracts],
    )
    const quickAddDebugVariable = (varKey: string): void => {
      const key = varKey.trim()
      if (!key) return
      const trimmed = variablesText.trim()
      let obj: Record<string, string> = {}
      if (trimmed) {
        try {
          const parsed = JSON.parse(trimmed)
          if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
            showToast.error('当前「变量」不是有效的 JSON 对象，请先修正后再补齐。')
            return
          }
          for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
            obj[k] = v === undefined || v === null ? '' : String(v)
          }
        } catch {
          showToast.error('当前「变量」JSON 格式有误，请先修正后再补齐。')
          return
        }
      }
      if (!Object.prototype.hasOwnProperty.call(obj, key)) {
        obj[key] = ''
        setVariablesText(JSON.stringify(obj, null, 2))
        if (execFieldError?.field === 'variables') setExecFieldError(null)
        showToast.info(`已在调试变量中新增 {{${key}}}，可继续填写变量值`)
      }
      requestAnimationFrame(() => {
        variablesFieldRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
      })
    }

    const assertions = item?.assertions ?? []
    const extracts = item?.extracts ?? []
    const bodyFields = topLevelBodyFields(item?.params)
    const bodyWarnings = bodyFieldWarnings(bodyText, item?.params)
    const requestParams = (item?.params ?? []).filter((param) => param.in !== 'body')
    const responseExamples = item?.responseExamples ?? []
    const responseFields = item?.responseFields ?? []
    type ErrorCodeEntry = { code?: string | number; status?: number; description?: string; message?: string; reason?: string }
    const errorCodes = ((item as (ApiItem & { errorCodes?: ErrorCodeEntry[] }) | null)?.errorCodes ?? []).slice(0, 20)

    return h(
      React.Fragment,
      null,
      h(
      Drawer,
      {
        title: item ? `${item.id} 接口详情` : '接口详情',
        subtitle: item ? `${item.method} ${item.path}` : props.apiId,
        wide: true,
        headerExtra: h(
          React.Fragment,
          null,
          props.nav ? h(DrawerNav, { ...props.nav, label: '切换接口' }) : null,
          item ? h(Badge, { status: item.status }) : null,
          confirmButton,
        ),
        onClose: props.onClose,
      },
      h(ErrorBanner, { error: detail.error ?? actionError }),
      item
        ? h(
            React.Fragment,
            null,
            h(
              'div',
              { className: 'tp-row', style: { justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' } },
              h(
                'nav',
                {
                  'aria-label': '面包屑',
                  className: 'tp-breadcrumb',
                },
                h(
                  'button',
                  { type: 'button', className: 'tp-breadcrumb-btn', onClick: props.onClose },
                  '接口管理',
                ),
                h('span', { 'aria-hidden': 'true' }, '/'),
                h('span', null, item.module || '默认'),
                h('span', { 'aria-hidden': 'true' }, '/'),
                h('span', { className: 'tp-mono tp-breadcrumb-cur' }, `${item.method} ${item.path}`),
              ),
            ),
            h(
              'div',
              { className: 'tp-panel', style: { padding: '12px 14px', marginTop: 4 } },
              h(
                'div',
                { className: 'tp-row', style: { alignItems: 'center', gap: 10, flexWrap: 'wrap' } },
                h('span', { className: `tp-method tp-method-${methodClass(item.method)}` }, item.method),
                h('span', { className: 'tp-mono', style: { fontSize: 'var(--tp-fs-md)', fontWeight: 600, wordBreak: 'break-all' } }, item.path),
                h('span', { style: { fontSize: 'var(--tp-fs-md)', fontWeight: 600 } }, item.name),
              ),
              h(
                'div',
                { className: 'tp-row', style: { alignItems: 'center', gap: 12, marginTop: 6, flexWrap: 'wrap' } },
                h('span', { className: 'tp-hint', style: { margin: 0 } }, `所属模块：${item.module || '默认'}`),
                h('span', { className: 'tp-hint', style: { margin: 0 } }, `来源：${item.source ? SOURCE_LABEL[item.source] ?? item.source : '—'}`),
                h('span', { className: 'tp-hint', style: { margin: 0 } }, `更新时间：${nowText(item.updatedAt)}`),
                h(Badge, { status: item.status }),
                item.docSource?.reviewRequired
                  ? h('span', { className: 'tp-pill tp-pill-amber', 'data-testid': 'interface-detail-review-required' }, '契约已变更 · 待复核')
                  : null,
              ),
              h(
                'div',
                { className: 'tp-row', style: { alignItems: 'center', justifyContent: 'space-between', gap: 10, marginTop: 10, flexWrap: 'wrap' } },
                h(
                  'div',
                  { className: 'tp-row', style: { gap: 8, flexWrap: 'wrap' } },
                  h(Button, { variant: 'primary', onClick: () => setGenerateInterfaceOpen(true) }, '生成用例'),
                  h(Button, { onClick: openScenarioGenerate }, '按场景生成用例'),
                  props.onEdit ? h(Button, { onClick: () => props.onEdit?.(item) }, '编辑接口') : null,
                  h(
                    Button,
                    {
                      onClick: () => {
                        const next = !mockOpen
                        setMockOpen(next)
                        if (next) void loadMockPreview(item.id)
                      },
                      title: '查看本机轻量 Mock 地址并预览自动生成的响应 JSON',
                    },
                    mockOpen ? '收起 Mock' : 'Mock 预览',
                  ),
                  h(
                    'div',
                    { ref: moreRef, style: { position: 'relative' } },
                    h(Button, { onClick: () => setMoreOpen((open) => !open), title: '更多操作' }, '更多 ▾'),
                    moreOpen
                      ? h(
                          'div',
                          {
                            role: 'menu',
                            className: 'tp-action-menu',
                            style: { left: 0, right: 'auto' },
                          },
                          h('button', { type: 'button', role: 'menuitem', className: 'tp-row-actions-item', onClick: () => { void copyPath() } }, '复制接口路径'),
                          h('button', { type: 'button', role: 'menuitem', className: 'tp-row-actions-item tp-row-actions-item-danger', onClick: () => { void removeInterface() } }, '删除接口'),
                        )
                      : null,
                  ),
                ),
                h(
                  'div',
                  { className: 'tp-row', style: { alignItems: 'center', gap: 8 }, ref: envRowRef },
                  h('span', { className: 'tp-hint', style: { margin: 0 } }, '运行环境'),
                  h(
                    Select,
                    { className: 'tp-select', value: environmentId, onChange: (event: React.ChangeEvent<HTMLSelectElement>) => { setEnvironmentId(event.target.value); if (execFieldError?.field === 'env') setExecFieldError(null) }, 'aria-label': '运行环境' },
                    h('option', { value: '' }, '不使用环境'),
                    (envs.data?.items ?? []).map((env) => h('option', { key: env.id, value: env.id }, `${env.id} ${env.name}`)),
                  ),
                ),
                execFieldError?.field === 'env' ? h('div', { className: 'tp-field-err', style: { marginTop: 6 } }, execFieldError.message) : null,
              ),
              actionMessage ? h('div', { className: 'tp-hint', style: { marginTop: 8 } }, actionMessage) : null,
              mockOpen
                ? h(
                    'div',
                    { className: 'tp-surface-box', 'data-testid': 'interface-mock-panel', style: { marginTop: 10 } },
                    h(
                      'div',
                      { className: 'tp-row', style: { justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 } },
                      h(
                        'div',
                        { className: 'tp-row', style: { gap: 8, alignItems: 'center', flexWrap: 'wrap' } },
                        h('strong', { style: { fontSize: 13 } }, '本机轻量 Mock'),
                        h('span', { className: `tp-pill ${mockPreview?.custom ? 'tp-pill-amber' : 'tp-pill-green'}` }, `HTTP ${mockPreview?.status ?? 200}${mockPreview?.delayMs ? ` · 延迟 ${mockPreview.delayMs}ms` : ''}${mockPreview?.custom ? ' · 自定义规则' : ' · 契约自动生成'}`),
                        h(
                          'code',
                          { className: 'tp-mono', style: { fontSize: 12 } },
                          `${typeof window !== 'undefined' ? window.location.origin : ''}${mockPreview?.mockPath ?? `/tp/api/mock${item.path.startsWith('/') ? item.path : `/${item.path}`}`}`,
                        ),
                      ),
                      h(
                        'div',
                        { className: 'tp-row', style: { gap: 6 } },
                        h(
                          'button',
                          {
                            type: 'button',
                            className: 'tp-btn tp-btn-sm',
                            onClick: () => {
                              const fullUrl = `${typeof window !== 'undefined' ? window.location.origin : ''}${mockPreview?.mockPath ?? `/tp/api/mock${item.path.startsWith('/') ? item.path : `/${item.path}`}`}`
                              void navigator.clipboard?.writeText(fullUrl).then(() => setActionMessage('已复制本机 Mock 地址'))
                            },
                          },
                          '复制 Mock 地址',
                        ),
                        h(
                          'button',
                          {
                            type: 'button',
                            className: 'tp-btn tp-btn-sm',
                            disabled: mockBusy,
                            onClick: () => { void loadMockPreview(item.id) },
                          },
                          mockBusy ? '生成中…' : '重新生成',
                        ),
                      ),
                    ),
                    h(
                      'div',
                      { className: 'tp-row', style: { gap: 8, marginTop: 8, alignItems: 'center', flexWrap: 'wrap' } },
                      h('input', {
                        className: 'tp-input',
                        style: { width: 130 },
                        value: mockStatusDraft,
                        placeholder: '状态码（默认 200）',
                        'aria-label': 'Mock 自定义状态码',
                        onChange: (event: React.ChangeEvent<HTMLInputElement>) => setMockStatusDraft(event.target.value),
                      }),
                      h('input', {
                        className: 'tp-input',
                        style: { width: 120 },
                        value: mockDelayDraft,
                        placeholder: '延迟 ms（0–30000）',
                        'aria-label': 'Mock 弱网延迟毫秒',
                        onChange: (event: React.ChangeEvent<HTMLInputElement>) => setMockDelayDraft(event.target.value),
                      }),
                      h('input', {
                        className: 'tp-input',
                        style: { flex: 1, minWidth: 220 },
                        value: mockBodyDraft,
                        placeholder: '自定义响应体 JSON（留空则按契约自动生成）',
                        'aria-label': 'Mock 自定义响应体',
                        onChange: (event: React.ChangeEvent<HTMLInputElement>) => setMockBodyDraft(event.target.value),
                      }),
                      h(
                        'button',
                        {
                          type: 'button',
                          className: 'tp-btn tp-btn-sm',
                          disabled: mockSaving,
                          onClick: () => { void saveMockRule(item.id, false) },
                        },
                        mockSaving ? '保存中…' : '保存 Mock 规则',
                      ),
                      h(
                        'button',
                        {
                          type: 'button',
                          className: 'tp-btn tp-btn-sm',
                          disabled: mockSaving,
                          onClick: () => { void saveMockRule(item.id, true) },
                        },
                        '恢复自动生成',
                      ),
                    ),
                    h(
                      'pre',
                      { className: 'tp-code', style: { marginTop: 8, maxHeight: 200 } },
                      mockPreview
                        ? typeof mockPreview.payload === 'string'
                          ? mockPreview.payload
                          : JSON.stringify(mockPreview.payload, null, 2)
                        : '正在生成 Mock 响应预览…',
                    ),
                  )
                : null,
            ),
            h(
              'div',
              { className: 'tp-tabs', role: 'tablist', 'aria-label': '接口详情视图' },
              h('button', { type: 'button', role: 'tab', 'aria-selected': tab === 'doc', className: `tp-seg-item${tab === 'doc' ? ' tp-seg-item-active' : ''}`, onClick: () => setTab('doc') }, '文档'),
              h('button', { type: 'button', role: 'tab', 'aria-selected': tab === 'debug', className: `tp-seg-item${tab === 'debug' ? ' tp-seg-item-active' : ''}`, onClick: () => setTab('debug') }, '调试'),
              h('button', { type: 'button', role: 'tab', 'aria-selected': tab === 'cases', className: `tp-seg-item${tab === 'cases' ? ' tp-seg-item-active' : ''}`, onClick: () => setTab('cases') }, `用例（${linkedCases.length}）`),
            ),
            h(
              'div',
              { style: { display: tab === 'doc' ? undefined : 'none' } },
              h(
                DrawerSection,
                { title: '基本信息' },
              h(
                'dl',
                { className: 'tp-kv' },
                h(Kv, { label: '编号' }, h('span', { className: 'tp-mono' }, item.id)),
                h(Kv, { label: '名称' }, item.name),
                h(Kv, { label: '方法 / 路径' }, h('span', { className: 'tp-mono' }, `${item.method} ${item.path}`)),
                h(Kv, { label: '模块' }, item.module || '—'),
                h(Kv, { label: '来源' }, item.source ? (SOURCE_LABEL[item.source] ?? item.source) : '—'),
                h(Kv, { label: '状态' }, h(Badge, { status: item.status })),
                h(Kv, { label: '说明' }, item.summary || '—'),
                h(Kv, { label: '更新时间' }, nowText(item.updatedAt)),
              ),
            ),
            h(
              DrawerSection,
              { title: '请求定义' },
              h(
                Field,
                { label: '请求头（JSON 对象）' },
                h('textarea', {
                  value: headersText,
                  rows: 3,
                  className: headersError ? 'tp-input-err' : undefined,
                  onChange: (event: React.ChangeEvent<HTMLTextAreaElement>) => {
                    setHeadersText(event.target.value)
                    setHeadersError(null)
                    setHeadersMessage(null)
                  },
                  placeholder: '{"Authorization":"Bearer {{token}}"}',
                }),
                headersError ? h('div', { className: 'tp-field-err' }, headersError) : null,
                h(
                  'div',
                  { className: 'tp-row', style: { gap: 8, marginTop: 6, alignItems: 'center' } },
                  h('button', { type: 'button', className: 'tp-btn tp-btn-sm', disabled: headersSaving, onClick: () => { void saveHeaders() } }, headersSaving ? '保存中…' : '保存请求头'),
                  h('span', { className: 'tp-hint' }, '支持 {{变量}}，如 Authorization: Bearer {{token}}。'),
                  headersMessage ? h('span', { className: 'tp-success' }, headersMessage) : null,
                ),
              ),
              h('div', { className: 'tp-hint', style: { marginTop: 6 } }, '请求体'),
              h(
                'dl',
                { className: 'tp-kv', style: { marginTop: 4 } },
                h(Kv, { label: '内容类型' }, h('span', { className: 'tp-mono' }, item.contentType ?? 'application/json')),
              ),
              (item.formData ?? []).length > 0
                ? h(
                    'div',
                    { style: { marginTop: 6 } },
                    h('div', { className: 'tp-hint' }, '表单字段'),
                    h(
                      'ul',
                      { style: { margin: '4px 0 0 18px', padding: 0 } },
                      (item.formData ?? []).slice(0, 30).map((field) =>
                        h(
                          'li',
                          { key: field.name },
                          h('span', { className: 'tp-mono' }, field.name),
                          field.type === 'file' ? '（文件）' : '（文本）',
                          field.required ? '必填' : '可选',
                        ),
                      ),
                    ),
                  )
                : null,
              item.body && item.body.trim()
                ? h('pre', { className: 'tp-code' }, item.body)
                : h('div', { className: 'tp-hint' }, '该接口未配置请求体；可在「调试」标签编辑后保存为接口请求体，节点流执行时会自动发送。'),
              (item.contentType ?? '').includes('multipart/form-data')
                ? h('div', { className: 'tp-hint', style: { marginTop: 6 } }, '文件字段的值在调试请求体中填写本机绝对路径（单个文件不超过 5 MB），例如 {"file":"/tmp/avatar.png"}；执行时按 multipart/form-data 上传，路径不会入库。')
                : null,
              (item.contentType ?? '').includes('x-www-form-urlencoded')
                ? h('div', { className: 'tp-hint', style: { marginTop: 6 } }, '表单字段在调试请求体中按 JSON 对象填写，例如 {"username":"demo","password":"pass"}，执行时按 application/x-www-form-urlencoded 发送。')
                : null,
              h(
                'div',
                { style: { marginTop: 14 } },
                rulesEditor.renderRules({
                  drafts: { assertions: assertionDrafts, extracts: extractDrafts },
                  errors: rulesErrors,
                  onChange: (next) => {
                    setAssertionDrafts(next.assertions)
                    setExtractDrafts(next.extracts)
                    setRulesErrors(null)
                    setRulesMessage(null)
                  },
                }),
              ),
              h(
                'div',
                { className: 'tp-row', style: { marginTop: 10, alignItems: 'center' } },
                h('button', { type: 'button', className: 'tp-btn tp-btn-primary', disabled: rulesSaving, onClick: () => { void saveRules() } }, rulesSaving ? '保存中…' : '保存断言与提取'),
                rulesMessage ? h('span', { className: 'tp-success' }, rulesMessage) : null,
              ),
              h('div', { className: 'tp-hint', style: { marginTop: 6 } }, '保存后对接口调试、批量执行与节点流执行生效；节点流步骤未单独配置时沿用此处的断言与提取规则。'),
            ),
            ),
            h(
              'div',
              { style: { display: tab === 'doc' ? undefined : 'none' } },
              h(
                DrawerSection,
                { title: '响应说明' },
                item.docSource
                  ? h(
                      'dl',
                      { className: 'tp-kv' },
                      h(Kv, { label: '来源文档' }, item.docSource.title),
                      item.docSource.version ? h(Kv, { label: '文档版本' }, item.docSource.version) : null,
                      item.docSource.fileName ? h(Kv, { label: '文件名' }, h('span', { className: 'tp-mono' }, item.docSource.fileName)) : null,
                      item.docSource.sourceId ? h(Kv, { label: '契约来源' }, h('span', { className: 'tp-mono' }, item.docSource.sourceId)) : null,
                      item.docSource.lastImportedAt ? h(Kv, { label: '上次同步' }, nowText(item.docSource.lastImportedAt)) : null,
                      item.docSource.reviewRequired ? h(Kv, { label: '契约状态' }, h('span', { className: 'tp-badge tp-badge-draft' }, '契约已变更，相关用例待复核')) : null,
                    )
                  : h('div', { className: 'tp-hint' }, '手工登记的接口没有来源文档信息。'),
                h('div', { className: 'tp-hint', style: { marginTop: 10 } }, '请求参数（路径 / 查询 / 请求头）'),
                requestParams.length > 0
                  ? h(
                      'ul',
                      { style: { margin: '4px 0 0 18px', padding: 0 } },
                      requestParams.slice(0, 30).map((param) =>
                        h(
                          'li',
                          { key: `${param.in}:${param.name}` },
                          h('span', { className: 'tp-mono' }, param.name),
                          `（${param.in === 'path' ? '路径' : param.in === 'query' ? '查询' : '请求头'}）`,
                          param.required ? '必填' : '可选',
                          param.type ? `，类型 ${param.type}` : '',
                        ),
                      ),
                    )
                  : h('div', { className: 'tp-hint' }, item.source === 'manual' ? '手工接口未登记参数。' : '文档未解析到路径 / 查询 / 请求头参数。'),
                h('div', { className: 'tp-hint', style: { marginTop: 10 } }, '响应字段'),
                responseFields.length > 0
                  ? h('div', { className: 'tp-hint' }, responseFields.slice(0, 40).join('、') + (responseFields.length > 40 ? ' 等' : ''))
                  : h('div', { className: 'tp-hint' }, '文档未解析到响应字段。'),
                h('div', { className: 'tp-hint', style: { marginTop: 10 } }, '响应示例'),
                responseExamples.length > 0
                  ? responseExamples.map((example, index) =>
                      h(
                        'div',
                        { key: `example-${index}`, style: { marginTop: 6 } },
                        h('div', { className: 'tp-hint' }, `示例 ${index + 1}`),
                        h('pre', { className: 'tp-code' }, example),
                      ),
                    )
                  : h('div', { className: 'tp-hint' }, '文档未提供 2xx 响应示例；可切到「调试」查看真实响应。'),
                h('div', { className: 'tp-hint', style: { marginTop: 10 } }, '错误码'),
                errorCodes.length > 0
                  ? h(
                      'ul',
                      { style: { margin: '4px 0 0 18px', padding: 0 } },
                      errorCodes.map((entry, index) =>
                        h(
                          'li',
                          { key: `${entry.code ?? entry.status ?? index}` },
                          h('span', { className: 'tp-mono' }, entry.status && entry.code && String(entry.code) !== String(entry.status) ? `${entry.status} · ${entry.code}` : String(entry.status ?? entry.code ?? '—')),
                          entry.description || entry.message || entry.reason ? `：${entry.description ?? entry.message ?? entry.reason}` : '',
                        ),
                      ),
                    )
                  : h(
                      'div',
                      { className: 'tp-hint' },
                      item.source === 'manual'
                        ? '手工登记的接口暂未提供错误码定义；可在「调试」中执行异常用例后查看真实状态码。'
                        : '接口文档未解析到错误码定义；可参考响应示例与「调试」返回的状态码。',
                    ),
                h('div', { className: 'tp-hint', style: { marginTop: 10 } }, `当前配置：断言 ${assertions.length} 条，变量提取 ${extracts.length} 条。`),
                h('div', { className: 'tp-hint' }, '断言与变量提取在上方「请求定义」中配置并保存；运行详情会展示每条断言的预期值与实际值，以及本次提取到的变量。'),
              ),
            ),
            h(
              'div',
              { style: { display: tab === 'debug' ? undefined : 'none' } },
              h(
                DrawerSection,
                { title: '调试工作台' },
              h(
                'div',
                { className: 'tp-split-workbench' },
                h(
                  'div',
                  { className: 'tp-split-pane' },
              h(
                'div',
                { className: 'tp-row', style: { alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' } },
                h(
                  'span',
                  { className: 'tp-hint', style: { margin: 0 } },
                  `运行环境：${environmentId ? (envs.data?.items ?? []).find((env) => env.id === environmentId)?.name ?? environmentId : '未选择（使用接口相对路径）'}`,
                ),
                h(
                  'div',
                  { className: 'tp-row', style: { gap: 6, flexWrap: 'wrap' } },
                  h(
                    'button',
                    {
                      type: 'button',
                      className: 'tp-btn tp-btn-sm',
                      onClick: () => {
                        setCurlPasteText('')
                        setCurlPasteError(null)
                        setCurlModalOpen(true)
                      },
                    },
                    '粘贴 cURL',
                  ),
                  h(
                    'button',
                    {
                      type: 'button',
                      className: 'tp-btn tp-btn-sm',
                      onClick: () => {
                        const selectedEnv = (envs.data?.items ?? []).find((env) => env.id === environmentId)
                        const baseUrl = (selectedEnv?.baseUrl ?? '').replace(/\/$/, '')
                        const fullUrl = baseUrl ? `${baseUrl}${item.path.startsWith('/') ? '' : '/'}${item.path}` : item.path
                        let parsedHeaders: Record<string, string> = {}
                        try {
                          parsedHeaders = JSON.parse(headersText || '{}')
                        } catch {
                          parsedHeaders = {}
                        }
                        const cmd = buildCurlCommand({ method: item.method, url: fullUrl, headers: parsedHeaders, body: bodyText })
                        void copyText(cmd).then((ok) => {
                          if (ok) showToast.success('已复制为 cURL 命令')
                          else showToast.error('复制 cURL 失败，请检查剪贴板权限')
                        })
                      },
                    },
                    '复制 cURL',
                  ),
                  h('button', { className: 'tp-btn tp-btn-primary', disabled: running || Boolean(bodyError), onClick: () => { void execute() } }, running ? '执行中…' : '执行'),
                ),
              ),
              execFieldError && execFieldError.field !== 'env' ? h('div', { className: 'tp-field-err' }, execFieldError.message) : null,
              running ? h('div', { className: 'tp-hint', style: { margin: 0 } }, '正在发送请求，完成后会自动定位到结果区…') : null,
              h('div', { className: 'tp-hint' }, '运行环境在详情顶部统一选择；切换后调试与数据驱动执行都会使用该环境。'),
              h('div', { className: 'tp-hint' }, '接口 path 拼到环境 baseUrl 后，变量以 {{name}} 替换；路径参数 {name} 可用同名变量填充；执行结果写入运行记录。'),
              h(
                Field,
                { label: '请求头（覆盖接口定义）' },
                h(KvJsonEditor, {
                  value: headersText,
                  rows: 3,
                  textareaRef: headersAreaRef,
                  hasError: execFieldError?.field === 'headers',
                  placeholder: '{"token":"demo"}',
                  keyPlaceholder: 'Header 名称',
                  valuePlaceholder: 'Header 值（输入 {{ 补全变量）',
                  suggestions: envVarSuggestions,
                  onChange: (next) => {
                    setHeadersText(next)
                    if (execFieldError?.field === 'headers') setExecFieldError(null)
                  },
                }),
                h(VarPreviewStrip, { text: headersText, suggestions: envVarSuggestions, onQuickAddMissing: quickAddDebugVariable }),
                execFieldError?.field === 'headers' ? h('div', { className: 'tp-field-err' }, execFieldError.message) : null,
                h('div', { className: 'tp-hint', style: { marginTop: 4 } }, '请求头以本面板为准：留空或 {} 表示不携带接口默认请求头。'),
              ),
              h(
                Field,
                { label: '请求体（JSON / 文本，可空）' },
                h(VarAutocompleteField, {
                  as: 'textarea',
                  value: bodyText,
                  rows: 4,
                  textareaRef: bodyAreaRef,
                  className: bodyError ? 'tp-input-err' : undefined,
                  suggestions: envVarSuggestions,
                  onChange: (nextValue: string) => {
                    setBodyText(nextValue)
                    setBodyError(validateBodyText(nextValue))
                  },
                  placeholder: '{"product_id":"P-1001","quantity":1}（输入 {{ 补全变量）',
                }),
                h(VarPreviewStrip, { text: bodyText, suggestions: envVarSuggestions, onQuickAddMissing: quickAddDebugVariable }),
                bodyError ? h('div', { className: 'tp-field-err' }, bodyError) : null,
                bodyFields.length > 0
                  ? h(
                      'div',
                      { className: 'tp-hint' },
                      `接口字段：${bodyFields
                        .slice(0, 12)
                        .map((param) => `${param.name}${param.required ? '（必填）' : ''}${param.type ? `：${param.type}` : ''}`)
                        .join('、')}${bodyFields.length > 12 ? ' 等' : ''}`,
                    )
                  : null,
                bodyWarnings.length > 0 ? h('div', { className: 'tp-field-warn' }, bodyWarnings.join('；')) : null,
              ),
              h(
                'div',
                { ref: variablesFieldRef },
                h(
                  Field,
                  { label: '变量（可选）' },
                  h(KvJsonEditor, {
                    value: variablesText,
                    rows: 2,
                    textareaRef: variablesAreaRef,
                    hasError: execFieldError?.field === 'variables',
                    placeholder: '{"username":"demo"}',
                    keyPlaceholder: '变量名',
                    valuePlaceholder: '变量值（输入 {{ 补全变量）',
                    suggestions: envOnlySuggestions,
                    onChange: (next) => {
                      setVariablesText(next)
                      if (execFieldError?.field === 'variables') setExecFieldError(null)
                    },
                  }),
                  execFieldError?.field === 'variables' ? h('div', { className: 'tp-field-err' }, execFieldError.message) : null,
                ),
              ),
              h(
                'div',
                { className: 'tp-row', style: { justifyContent: 'space-between', alignItems: 'center' } },
                h('span', { className: 'tp-hint' }, '调试请求体默认带出接口定义；修改后可保存回接口，批量运行与节点流执行都会复用。'),
                h(
                  'div',
                  { className: 'tp-row', style: { gap: 8 } },
                  h(
                    'button',
                    { type: 'button', className: 'tp-btn tp-btn-sm', disabled: !bodyText.trim(), onClick: formatBodyText },
                    '格式化 JSON',
                  ),
                  h(
                    'button',
                    { type: 'button', className: 'tp-btn tp-btn-sm', disabled: savingBody || Boolean(bodyError), onClick: () => { void saveInterfaceBody() } },
                    savingBody ? '保存中…' : '保存为接口请求体',
                  ),
                ),
              ),
              requestError ? h('div', { className: 'tp-error' }, requestError) : null,
              h('div', { className: 'tp-hint' }, '请求体按原始文本发送（JSON 建议格式化）；请求头 / 变量为空时沿用接口定义与环境变量。'),
              (item?.contentType ?? '').includes('multipart/form-data')
                ? h('div', { className: 'tp-hint' }, '当前接口为 multipart/form-data：请求体填 JSON 对象，文件字段值为本机绝对路径（≤ 5 MB），例如 {"file":"/tmp/a.png","note":"hello"}。')
                : null,
              (item?.contentType ?? '').includes('x-www-form-urlencoded')
                ? h('div', { className: 'tp-hint' }, '当前接口为 x-www-form-urlencoded：请求体填 JSON 对象，执行时按表单字段发送。')
                : null,
              h('div', { className: 'tp-hint' }, '数据驱动：每行对象的键名作为 {{变量}} 值，逐行执行同一接口，每行各记一条运行记录。'),
              h(
                Field,
                { label: '数据行（JSON 数组，可导入 CSV）' },
                h(
                  'div',
                  { className: 'tp-row', style: { justifyContent: 'space-between', alignItems: 'center' } },
                  h('span', { className: 'tp-hint' }, 'CSV 第一行是表头，每行生成一组 {{变量}}；导入后可继续手工编辑 JSON。'),
                  h(CsvImportButton, {
                    disabled: dataBusy,
                    onRows: (rows: Array<Record<string, string>>) => setDataRowsText(JSON.stringify(rows, null, 2)),
                    onError: setActionError,
                  }),
                ),
                h('textarea', {
                  value: dataRowsText,
                  onChange: (event: React.ChangeEvent<HTMLTextAreaElement>) => setDataRowsText(event.target.value),
                  placeholder: '[{"username":"demo","password":"demo123"},{"username":"bad","password":"x"}]',
                }),
              ),
              h(
                'div',
                { className: 'tp-row', style: { gap: 8, flexWrap: 'wrap' } },
                h(
                  'button',
                  { type: 'button', className: 'tp-btn', disabled: dataBusy || environmentId === '', onClick: () => { void executeDataDriven() } },
                  dataBusy ? '异步执行中…' : '数据驱动执行',
                ),
                dataBusy && dataRunId
                  ? h(
                      'button',
                      { type: 'button', className: 'tp-btn tp-btn-danger', onClick: () => setDataConfirmStop(true) },
                      '停止',
                    )
                  : null,
              ),
              dataConfirmStop
                ? h(
                    Modal,
                    {
                      title: '停止数据驱动执行',
                      description: '将在当前行完成后终止后续行，已执行的结果会保留。',
                      onClose: () => setDataConfirmStop(false),
                      footer: h(
                        React.Fragment,
                        null,
                        h('button', { type: 'button', className: 'tp-btn', onClick: () => setDataConfirmStop(false) }, '继续执行'),
                        h('button', { type: 'button', className: 'tp-btn tp-btn-danger', onClick: () => { void stopDataDriven() } }, '确认停止'),
                      ),
                    },
                  )
                : null,
              dataResult
                ? h(
                    'div',
                    { className: 'tp-exec-box' },
                    h(
                      'div',
                      { className: 'tp-hint' },
                      `进度 ${dataResult.rows.length}/${dataResult.summary.total} 行 · 通过 ${dataResult.summary.passed} · 失败 ${dataResult.summary.failed}${dataResult.summary.skipped ? ` · 跳过 ${dataResult.summary.skipped}` : ''}`,
                    ),
                    h(
                      'div',
                      { className: 'tp-table-scroll' },
                      h(
                        'table',
                        { className: 'tp-table' },
                        h('thead', null, h('tr', null, h('th', null, '行'), h('th', null, '数据'), h('th', null, '状态'), h('th', null, '状态码'), h('th', null, '耗时'), h('th', null, '步骤'))),
                        h(
                          'tbody',
                          null,
                          pagedDataRows.items.map((row) =>
                            h(
                              'tr',
                              { key: row.runId },
                              h('td', null, String(row.index)),
                              h('td', null, row.name),
                              h('td', null, h(Badge, { status: row.status })),
                              h('td', { className: 'tp-mono' }, row.statusCode === null ? '—' : String(row.statusCode)),
                              h('td', { className: 'tp-mono' }, `${row.ms}ms`),
                              h('td', { className: 'tp-mono' }, row.runId),
                            ),
                          ),
                        ),
                      ),
                    ),
                    h(Pager, { page: pagedDataRows.page, total: dataResult.rows.length, onPage: pagedDataRows.setPage }),
                  )
                : null,
                ),
                h(
                  'div',
                  { className: 'tp-split-pane tp-split-pane-resp' },
              running
                ? h('div', { className: 'tp-exec-box tp-exec-running', ref: resultAnchorRef }, h('span', { className: 'tp-hint', style: { margin: 0 } }, '正在执行请求…'))
                : null,
              requestError
                ? h(
                    'div',
                    { className: `tp-exec-box tp-exec-failed${execFlash ? ' tp-exec-flash' : ''}`, ref: resultAnchorRef },
                    h(
                      'div',
                      { className: 'tp-row', style: { alignItems: 'center', justifyContent: 'space-between', gap: 8 } },
                      h('span', null, '执行失败'),
                      h('button', { type: 'button', className: 'tp-btn tp-btn-sm', onClick: () => { void copyExecError() } }, execCopied ? '已复制' : '复制错误'),
                    ),
                    h('div', { className: 'tp-error' }, requestError),
                    h('div', { className: 'tp-hint' }, '可先确认运行环境地址与请求头 / 变量是否符合接口要求，再重新执行。'),
                  )
                : null,
              !running && execResult
                ? (() => {
                    const leaves = extractJsonLeaves(execResult.response?.bodyPreview)
                    return h(
                      'div',
                      { className: `tp-exec-box${execResult.status === 'passed' ? ' tp-exec-passed' : ' tp-exec-failed'}${execFlash ? ' tp-exec-flash' : ''}`, ref: resultAnchorRef },
                      h(
                        'div',
                        { className: 'tp-row', style: { alignItems: 'center', gap: 8, justifyContent: 'space-between', flexWrap: 'wrap' } },
                        h(
                          'div',
                          { className: 'tp-resp-pills' },
                          h('span', { className: 'tp-mono' }, `${execResult.request.method} ${execResult.request.url}`),
                          h(
                            'span',
                            {
                              className: `tp-pill ${(execResult.response?.status ?? 0) >= 200 && (execResult.response?.status ?? 0) < 400 ? 'tp-pill-green' : 'tp-pill-red'} tp-mono`,
                            },
                            `HTTP ${execResult.response?.status ?? '—'}`,
                          ),
                          h('span', { className: 'tp-pill tp-pill-gray tp-mono' }, `${execResult.response?.ms ?? 0}ms`),
                          execResult.response?.bodyPreview
                            ? h(
                                'span',
                                { className: 'tp-pill tp-pill-gray tp-mono' },
                                execResult.response.bodyPreview.length >= 1024
                                  ? `${(execResult.response.bodyPreview.length / 1024).toFixed(1)} KB`
                                  : `${execResult.response.bodyPreview.length} B`,
                              )
                            : null,
                          h(Badge, { status: execResult.status }),
                        ),
                        h(
                          'div',
                          { className: 'tp-row', style: { gap: 6 } },
                          execResult.response?.bodyPreview
                            ? h(
                                'button',
                                {
                                  type: 'button',
                                  className: 'tp-btn tp-btn-sm',
                                  onClick: () => {
                                    void copyText(execResult.response?.bodyPreview ?? '').then((ok) => {
                                      if (ok) showToast.success('已复制响应体')
                                    })
                                  },
                                },
                                '复制响应体',
                              )
                            : null,
                          execResult.status === 'passed'
                            ? null
                            : h('button', { type: 'button', className: 'tp-btn tp-btn-sm', onClick: () => { void copyExecError() } }, execCopied ? '已复制' : '复制错误'),
                        ),
                      ),
                      execResult.error ? h('div', { className: 'tp-error' }, execResult.error) : null,
                      adoptNotice ? h('div', { className: 'tp-hint tp-text-success' }, adoptNotice) : null,
                      h(AssertionsTable, { items: execResult.assertions ?? [] }),
                      h(
                        'div',
                        { className: 'tp-hint' },
                        `提取变量：${Object.keys(execResult.extracted ?? {}).length > 0 ? Object.entries(execResult.extracted ?? {}).map(([key, value]) => `${key}=${value}`).join('，') : '无'}`,
                      ),
                      leaves.length > 0
                        ? (() => {
                            const visibleLeaves = filterJsonLeaves(leaves, leafFilter)
                            return h(
                              'div',
                              { className: 'tp-resp-picks' },
                              h(
                                'div',
                                { className: 'tp-resp-picks-head', style: { gap: 8, flexWrap: 'wrap' } },
                                h('span', null, `响应字段速采（${visibleLeaves.length}/${leaves.length}）`),
                                h('input', {
                                  className: 'tp-input',
                                  style: { width: 180, height: 24, fontSize: 'var(--tp-fs-sm)', padding: '2px 8px' },
                                  value: leafFilter,
                                  placeholder: '筛选字段路径或值…',
                                  'aria-label': '筛选响应字段',
                                  onChange: (event: React.ChangeEvent<HTMLInputElement>) => setLeafFilter(event.target.value),
                                }),
                                h(
                                  'button',
                                  {
                                    type: 'button',
                                    className: 'tp-btn tp-btn-sm',
                                    disabled: adoptingKey !== null,
                                    title: '根据当前 JSON 响应自动推断并添加整包 JSON Schema 契约断言',
                                    onClick: () => { void adoptSchemaAssertionFromResponse() },
                                  },
                                  adoptingKey === 'schema:$' ? '生成中…' : '+ 生成 Schema 断言',
                                ),
                                h('span', { className: 'tp-hint', style: { margin: 0, fontSize: 'var(--tp-fs-sm)' } }, '一键写入接口断言、存在性校验或变量提取'),
                              ),
                              h(
                                'div',
                                { className: 'tp-resp-picks-list' },
                                visibleLeaves.map((leaf) =>
                                  h(
                                    'div',
                                    { key: leaf.path, className: 'tp-resp-pick-row' },
                                    h(
                                      'div',
                                      { className: 'tp-resp-pick-meta', title: `${leaf.path} = ${leaf.display}` },
                                      h('span', { className: 'tp-resp-pick-path' }, leaf.path),
                                      h('span', { className: 'tp-resp-pick-val' }, leaf.display),
                                    ),
                                    h(
                                      'div',
                                      { className: 'tp-resp-pick-actions' },
                                      h(
                                        'button',
                                        {
                                          type: 'button',
                                          className: 'tp-btn tp-btn-sm',
                                          disabled: adoptingKey !== null,
                                          title: `添加断言 ${leaf.path} == ${leaf.display}`,
                                          onClick: () => { void adoptAssertionFromResponse(leaf.path, leaf.value) },
                                        },
                                        adoptingKey === `assert:${leaf.path}` ? '保存…' : '+ 断言',
                                      ),
                                      h(
                                        'button',
                                        {
                                          type: 'button',
                                          className: 'tp-btn tp-btn-sm',
                                          disabled: adoptingKey !== null,
                                          title: `添加存在性断言 ${leaf.path} 存在且非空`,
                                          onClick: () => { void adoptExistsAssertionFromResponse(leaf.path) },
                                        },
                                        adoptingKey === `exists:${leaf.path}` ? '保存…' : '+ 存在',
                                      ),
                                      h(
                                        'button',
                                        {
                                          type: 'button',
                                          className: 'tp-btn tp-btn-sm',
                                          disabled: adoptingKey !== null,
                                          title: `提取为变量 {{${leaf.varName}}}`,
                                          onClick: () => { void adoptExtractFromResponse(leaf.path, leaf.varName) },
                                        },
                                        adoptingKey === `extract:${leaf.path}` ? '保存…' : '+ 提取',
                                      ),
                                    ),
                                  ),
                                ),
                              ),
                            )
                          })()
                        : null,
                      h('pre', { className: 'tp-code' }, (() => {
                        const raw = execResult.response?.bodyPreview
                        if (!raw) return '（空响应体）'
                        const trimmed = raw.trim()
                        if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
                          try {
                            return JSON.stringify(JSON.parse(trimmed), null, 2).slice(0, 6000)
                          } catch {
                            // 非完整或非标准 JSON 时保留原文展示
                          }
                        }
                        return raw.slice(0, 4000)
                      })()),
                    )
                  })()
                : null,
              !running && !execResult && !requestError
                ? h('div', { className: 'tp-exec-box', ref: resultAnchorRef }, h('div', { className: 'tp-hint', style: { margin: 0 } }, '在左侧配置请求并点击「执行」，响应体、断言结果与一键字段采纳会实时显示在这里。'))
                : null,
                ),
              ),
              ),
            ),
            h(
              'div',
              { style: { display: tab === 'cases' ? undefined : 'none' } },
              h(
                DrawerSection,
                { title: `关联用例（${linkedCases.length}）` },
                h(
                  'div',
                  { className: 'tp-row', style: { justifyContent: 'space-between', alignItems: 'center', gap: 8, marginBottom: 8, flexWrap: 'wrap' } },
                  h('span', { className: 'tp-hint', style: { margin: 0 } }, '用例由 AI 生成或手工新建后与本接口关联，可在「测试用例」页统一维护。'),
                  h(
                    'div',
                    { className: 'tp-row', style: { gap: 8 } },
                    h(Button, { size: 'sm', variant: 'primary', onClick: () => setGenerateInterfaceOpen(true) }, '生成用例'),
                    h(
                      Button,
                      {
                        size: 'sm',
                        onClick: () => {
                          props.onClose()
                          requestPageAction('api', 'cases', API_ACTIONS.filterCases, {
                            interfaceId: props.apiId,
                            label: `接口：${item.name}`,
                          })
                        },
                      },
                      '在测试用例页查看',
                    ),
                  ),
                ),
                linkedCases.length === 0
                  ? h(Empty, {
                      text: '暂无关联用例',
                      hint: '可点击下方「生成用例」，或在「测试用例」页新建用例后关联本接口。',
                      action: h(Button, { size: 'sm', variant: 'default', onClick: () => setGenerateInterfaceOpen(true) }, '生成用例'),
                    })
                  : h(
                      'div',
                      null,
                      h(
                      'table',
                      { className: 'tp-table' },
                      h('thead', null, h('tr', null, h('th', null, '用例编号'), h('th', null, '标题'), h('th', null, '优先级'), h('th', null, '状态'), h('th', null, '操作'))),
                      h(
                        'tbody',
                        null,
                        pagedLinkedCases.items.map((entry) =>
                          h(
                            'tr',
                            { key: entry.id },
                            h('td', { className: 'tp-mono' }, entry.id),
                            h('td', null, entry.title),
                            h('td', { className: 'tp-mono' }, entry.priority),
                            h('td', null, h(Badge, { status: entry.status })),
                            h(
                              'td',
                              null,
                              h(
                                'button',
                                {
                                  type: 'button',
                                  className: 'tp-btn tp-btn-sm',
                                  onClick: () => {
                                    props.onClose()
                                    requestPageAction('api', 'cases', API_ACTIONS.filterCases, {
                                      interfaceId: props.apiId,
                                      openId: entry.id,
                                      label: `接口：${item.name}`,
                                    })
                                  },
                                },
                                '查看',
                              ),
                            ),
                          ),
                        ),
                      ),
                    ),
                      h(Pager, { page: pagedLinkedCases.page, total: linkedCases.length, onPage: pagedLinkedCases.setPage }),
                    ),
              ),
            ),
          )
        : h(Empty, { text: detail.loading ? '加载中…' : '加载不到接口详情。' }),
      ),
      generateInterfaceOpen && item
        ? h(GenerateCasesDrawer, {
            target: 'interface',
            targetId: item.id,
            targetName: item.name,
            onClose: () => {
              setGenerateInterfaceOpen(false)
              detail.reload()
              props.onChanged()
            },
          })
        : null,
      generateScenario
        ? h(GenerateCasesDrawer, {
            target: 'scenario',
            targetId: generateScenario.id,
            targetName: generateScenario.name,
            onClose: () => setGenerateScenario(null),
          })
        : null,
      scenarioPickerOpen
        ? h(
            Modal,
            {
              title: '选择生成用例的节点流',
              description: `${item ? `${item.method} ${item.path}` : props.apiId} 被以下节点流引用，选择后进入生成用例流程。`,
              onClose: () => setScenarioPickerOpen(false),
              footer: h(
                'div',
                { className: 'tp-row', style: { justifyContent: 'flex-end' } },
                h(Button, { onClick: () => setScenarioPickerOpen(false) }, '取消'),
              ),
            },
            relatedScenarios.length === 0
              ? h(Empty, { text: '没有引用本接口的节点流。' })
              : h(
                  'div',
                  { className: 'tp-stack', style: { gap: 8 } },
                  relatedScenarios.map((entry) =>
                    h(
                      'button',
                      {
                        key: entry.id,
                        type: 'button',
                        className: 'tp-card',
                        style: { textAlign: 'left', cursor: 'pointer', padding: '10px 12px' },
                        onClick: () => {
                          setScenarioPickerOpen(false)
                          setGenerateScenario({ id: entry.id, name: entry.name })
                        },
                      },
                      h('div', { style: { fontWeight: 600 } }, entry.name),
                      h('div', { className: 'tp-hint' }, entry.id),
                    ),
                  ),
                ),
          )
        : null,
      curlModalOpen
        ? h(
            Modal,
            {
              title: '粘贴 cURL 填充调试参数',
              description: '解析 curl 中的请求头、请求体与查询参数并自动填入调试面板，不会覆盖已确认接口定义。',
              onClose: () => setCurlModalOpen(false),
              footer: h(
                React.Fragment,
                null,
                h('button', { type: 'button', className: 'tp-btn', onClick: () => setCurlModalOpen(false) }, '取消'),
                h(
                  'button',
                  {
                    type: 'button',
                    className: 'tp-btn tp-btn-primary',
                    disabled: !curlPasteText.trim(),
                    onClick: () => {
                      const list = parseCurlCommands(curlPasteText)
                      if (list.length === 0) {
                        setCurlPasteError('未能识别有效的 cURL 命令，请检查格式（需包含 curl 与请求地址）。')
                        return
                      }
                      const first = list[0]
                      setHeadersText(JSON.stringify(first.headers, null, 2))
                      if (first.body) {
                        let pretty = first.body
                        try {
                          pretty = JSON.stringify(JSON.parse(first.body), null, 2)
                        } catch {
                          pretty = first.body
                        }
                        setBodyText(pretty)
                        setBodyError(validateBodyText(pretty))
                      }
                      if (first.queryParams.length > 0) {
                        const varsObj: Record<string, string> = {}
                        for (const q of first.queryParams) varsObj[q.name] = q.value
                        setVariablesText(JSON.stringify(varsObj, null, 2))
                      }
                      setCurlModalOpen(false)
                      showToast.success('已解析 cURL 并填充到调试请求')
                    },
                  },
                  '解析并填充',
                ),
              ),
            },
            curlPasteError ? h(ErrorBanner, { error: curlPasteError }) : null,
            h(
              Field,
              { label: 'cURL 命令' },
              h('textarea', {
                className: 'tp-input tp-textarea tp-mono',
                rows: 6,
                value: curlPasteText,
                placeholder: "curl -X POST 'https://api.example.com/v1/login' -H 'Content-Type: application/json' -d '{\"username\":\"demo\"}'",
                onChange: (e: React.ChangeEvent<HTMLTextAreaElement>) => {
                  setCurlPasteText(e.target.value)
                  if (curlPasteError) setCurlPasteError(null)
                },
              }),
            ),
          )
        : null,
    )
  }

  return { InterfaceDrawer }
}
