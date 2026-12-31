/**
 * 接口详情与分栏调试工作台抽屉（含一键生成断言 / 提取变量）。
 */
import type React from 'react'
import type { ClientKit } from '../../kit.js'
import { copyText } from '../../ui/clipboard.js'
import { SOURCE_LABEL } from '../../workbench-config.js'
import type { ApiItem, EnvItem, RunRecord } from './types.js'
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
import { collectEnvVarSuggestions, createVarAutocomplete } from './env-var-autocomplete.js'
import { createInterfacesWorkbenchParts, type MockPreviewData } from './interfaces-workbench-parts.js'
import { createInterfaceWorkbenchTabs } from './interfaces-workbench-tabs.js'
import { inferJsonSchema } from '../../../shared/json-schema.js'

export function createInterfacesWorkbenchSection(
  kit: ClientKit,
  deps: {
    GenerateCasesDrawer: (props: {
      target: 'interface' | 'scenario'
      targetId: string
      targetName: string
      onClose: () => void
    }) => JSX.Element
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
    nowText,
    methodClass,
    Badge,
    Button,
    Select,
    showToast,
    ErrorBanner,
    Drawer,
    Empty,
    usePaged,
    DrawerNav,
  } = kit

  const rulesEditor = createRulesEditor(kit)
  const { VarAutocompleteField, VarPreviewStrip } = createVarAutocomplete(kit)
  const { KvJsonEditor, MockPreviewPanel, ScenarioPickerModal, CurlImportModal } = createInterfacesWorkbenchParts(kit)
  const { renderDocTab, renderDebugTab, renderCasesTab, renderDependencyTab } = createInterfaceWorkbenchTabs(kit, {
    rulesEditor,
    VarAutocompleteField,
    VarPreviewStrip,
    KvJsonEditor,
  })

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
    onRunAll?: () => void | Promise<void>
    runningId?: string | null
  }): JSX.Element {
    const detail = useLoad<{ item: ApiItem }>(
      () => call(`/tp/api/interfaces/${props.apiId}`),
      [props.apiId, props.refreshKey ?? 0],
    )
    const envs = useLoad<{ items: EnvItem[] }>(() => call('/tp/api/environments?scope=api'), [])
    const [environmentId, setEnvironmentId] = useState('')
    const [running, setRunning] = useState(false)
    const [confirming, setConfirming] = useState(false)
    const [actionError, setActionError] = useState<string | null>(null)
    const [execResult, setExecResult] = useState<RunRecord | null>(null)
    /** 执行前置校验：把问题定位到具体字段，避免点击后界面毫无反应。 */
    const [execFieldError, setExecFieldError] = useState<{
      field: 'env' | 'headers' | 'variables' | 'body'
      message: string
    } | null>(null)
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
      rows: Array<{
        index: number
        name: string
        runId: string
        status: string
        statusCode: number | null
        ms: number
        error: string | null
      }>
    } | null>(null)
    const [tab, setTab] = useState<'doc' | 'debug' | 'cases' | 'deps'>('doc')
    const cases = useLoad<{
      items: Array<{
        id: string
        title: string
        priority: string
        status: string
        updatedAt: string
        interfaceId?: string | null
        scenarioId?: string | null
      }>
    }>(() => call('/tp/api/cases?limit=1000'), [props.apiId])
    const linkedCases = (cases.data?.items ?? []).filter((entry) => entry.interfaceId === props.apiId)
    const pagedDataRows = usePaged(dataResult?.rows ?? [])
    const pagedLinkedCases = usePaged(linkedCases)
    /** 引用本接口的节点流，供「按场景生成用例」选择场景。 */
    const scenarios = useLoad<{
      items: Array<{ id: string; name: string; steps?: Array<{ interfaceId?: string | null }> }>
    }>(() => call('/tp/api/scenarios'), [])
    const dependencyGraph = useLoad<{
      nodes: Array<{ id: string; name: string; method: string; path: string }>
      mappings: Array<{
        id: string
        sourceInterfaceId: string
        sourceField: string
        targetInterfaceId: string
        targetParam: string
        targetIn: string
        basis: string
        status: string
        origin?: string
        confidence?: string
        note?: string
      }>
    }>(() => call('/tp/api/dependencies'), [props.apiId])
    const relatedScenarios = (scenarios.data?.items ?? []).filter((entry) =>
      (entry.steps ?? []).some((step) => step.interfaceId === props.apiId),
    )
    const runnableLinkedCases = (cases.data?.items ?? []).filter(
      (entry) => entry.scenarioId && relatedScenarios.some((scenario) => scenario.id === entry.scenarioId),
    )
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
    const [mockPreview, setMockPreview] = useState<MockPreviewData | null>(null)
    /** A6 多协议调试参数（WebSocket / MQTT）。 */
    const [protocolAction, setProtocolAction] = useState('connect')
    const [protocolWaitMessage, setProtocolWaitMessage] = useState(false)
    const [protocolQos, setProtocolQos] = useState<0 | 1>(0)
    const [protocolRetain, setProtocolRetain] = useState(false)
    const [protocolTimeoutMs, setProtocolTimeoutMs] = useState('5000')
    /** A8 参数依赖详情：在抽屉内维护映射并同步回依赖图谱。 */
    const [dependencyBusy, setDependencyBusy] = useState<string | null>(null)
    const [dependencyMessage, setDependencyMessage] = useState<string | null>(null)
    const [dependencyError, setDependencyError] = useState<string | null>(null)
    const [dependencyFormOpen, setDependencyFormOpen] = useState(false)
    const [dependencyDirection, setDependencyDirection] = useState<'source' | 'target'>('source')
    const [dependencyOtherId, setDependencyOtherId] = useState('')
    const [dependencySourceField, setDependencySourceField] = useState('')
    const [dependencyTargetParam, setDependencyTargetParam] = useState('')
    const [dependencyTargetIn, setDependencyTargetIn] = useState<'path' | 'query' | 'header' | 'body'>('body')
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
          body: JSON.stringify({
            mockStatus: clear ? null : parsedStatus,
            mockBody: nextBody,
            mockDelayMs: clear ? null : parsedDelay,
          }),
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
    const resetDependencyForm = (): void => {
      setDependencyFormOpen(false)
      setDependencyDirection('source')
      setDependencyOtherId('')
      setDependencySourceField('')
      setDependencyTargetParam('')
      setDependencyTargetIn('body')
      setDependencyError(null)
    }
    const createDependencyMapping = async (): Promise<void> => {
      if (!dependencyOtherId || !dependencySourceField.trim() || !dependencyTargetParam.trim()) {
        setDependencyError('请选择关联接口并填写源响应字段与目标请求参数')
        setDependencyMessage(null)
        return
      }
      if (dependencyOtherId === props.apiId) {
        setDependencyError('源接口与目标接口不能相同')
        setDependencyMessage(null)
        return
      }
      setDependencyBusy('create')
      setDependencyError(null)
      setDependencyMessage(null)
      try {
        await call('/tp/api/dependencies/mappings', {
          method: 'POST',
          body: JSON.stringify({
            sourceInterfaceId: dependencyDirection === 'source' ? props.apiId : dependencyOtherId,
            sourceField: dependencySourceField.trim(),
            targetInterfaceId: dependencyDirection === 'source' ? dependencyOtherId : props.apiId,
            targetParam: dependencyTargetParam.trim(),
            targetIn: dependencyTargetIn,
            note: '',
          }),
        })
        resetDependencyForm()
        setDependencyMessage('手工映射已保存（已确认），并已回写依赖图谱。')
        dependencyGraph.reload()
      } catch (err) {
        setDependencyError(toErrorMessage(err))
      } finally {
        setDependencyBusy(null)
      }
    }
    const confirmDependencyMapping = async (id: string): Promise<void> => {
      setDependencyBusy(id)
      setDependencyError(null)
      setDependencyMessage(null)
      try {
        await call(`/tp/api/dependencies/drafts/${encodeURIComponent(id)}/confirm`, { method: 'POST' })
        setDependencyMessage('依赖映射已确认，并已回写依赖图谱。')
        dependencyGraph.reload()
      } catch (err) {
        setDependencyError(toErrorMessage(err))
      } finally {
        setDependencyBusy(null)
      }
    }
    const deleteDependencyMapping = async (id: string, status: string): Promise<void> => {
      const isDraft = status === 'draft'
      const confirmed = await confirmDialog(
        isDraft
          ? '确认丢弃该条依赖映射草稿吗？丢弃后不会计入依赖关系。'
          : '确认删除该条手工映射吗？删除后需重新登记源字段与目标参数。',
        { title: isDraft ? '丢弃草稿映射' : '删除手工映射', confirmLabel: isDraft ? '丢弃草稿' : '确认删除' },
      )
      if (!confirmed) return
      setDependencyBusy(id)
      setDependencyError(null)
      setDependencyMessage(null)
      try {
        await call(`/tp/api/dependencies/mappings/${encodeURIComponent(id)}`, { method: 'DELETE' })
        setDependencyMessage(isDraft ? '草稿映射已丢弃，并已回写依赖图谱。' : '手工映射已删除，并已回写依赖图谱。')
        dependencyGraph.reload()
      } catch (err) {
        setDependencyError(toErrorMessage(err))
      } finally {
        setDependencyBusy(null)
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
      const curWithMock = current as typeof current & {
        mockStatus?: number | null
        mockBody?: string | null
        mockDelayMs?: number | null
      }
      setMockStatusDraft(typeof curWithMock.mockStatus === 'number' ? String(curWithMock.mockStatus) : '')
      setMockBodyDraft(typeof curWithMock.mockBody === 'string' ? curWithMock.mockBody : '')
      setMockDelayDraft(
        typeof curWithMock.mockDelayMs === 'number' && curWithMock.mockDelayMs > 0
          ? String(curWithMock.mockDelayMs)
          : '',
      )
      setHeadersText(JSON.stringify(current.headers ?? {}, null, 2))
      const definedBody = (current.body ?? '').trim()
      if (definedBody) {
        let pretty: string
        try {
          pretty = JSON.stringify(JSON.parse(definedBody), null, 2)
        } catch {
          pretty = definedBody
        }
        setBodyText(pretty)
      } else {
        const bodyParams = (current.params ?? []).filter((param) => param.in === 'body')
        setBodyText(
          bodyParams.length > 0
            ? JSON.stringify(Object.fromEntries(bodyParams.map((param) => [param.name, ''])), null, 2)
            : '',
        )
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
      const currentProtocol =
        current.protocol ??
        (current.method === 'WS'
          ? 'websocket'
          : current.method === 'PUBLISH' || current.method === 'SUBSCRIBE'
            ? 'mqtt'
            : 'http')
      setProtocolAction(
        currentProtocol === 'websocket' ? 'connect' : current.method === 'SUBSCRIBE' ? 'subscribe' : 'publish',
      )
      setProtocolWaitMessage(false)
      setProtocolQos(0)
      setProtocolRetain(false)
      setProtocolTimeoutMs('5000')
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

    const executeDataDriven = async (
      overrideRows?: Array<{ name?: string; variables: Record<string, string> }>,
    ): Promise<void> => {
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
        await call(`/tp/api/interfaces/${props.apiId}`, {
          method: 'PATCH',
          body: JSON.stringify({ status: 'confirmed' }),
        })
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
      const currentProtocol = item?.protocol ?? 'http'
      const bodyInvalid = currentProtocol === 'http' ? validateBodyText(bodyText) : null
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
        const currentProtocol = item?.protocol ?? 'http'
        const timeout = Math.min(Math.max(Math.round(Number(protocolTimeoutMs) || 5000), 1000), 60000)
        const data = await call('/tp/api/execute', {
          method: 'POST',
          body: JSON.stringify({
            interfaceId: props.apiId,
            environmentId: environmentId || null,
            headers,
            variables,
            body: bodyText.trim() ? bodyText.trim() : null,
            ...(currentProtocol !== 'http'
              ? {
                  protocolAction,
                  protocolWaitMessage,
                  protocolQos,
                  protocolRetain,
                  timeoutMs: timeout,
                }
              : {}),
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
        .map(
          (entry) =>
            `断言 ${entry.name ?? entry.type ?? ''}：期望 ${String(entry.expected ?? '—')}，实际 ${String(entry.actual ?? '—')}${entry.message ? `（${entry.message}）` : ''}`,
        )
      const text =
        [execResult?.error, requestError, ...failed]
          .filter((line): line is string => Boolean(line && String(line).trim()))
          .join('\n') || '本次执行没有可复制的错误信息。'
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
        await call(`/tp/api/interfaces/${props.apiId}`, {
          method: 'PATCH',
          body: JSON.stringify({ body: bodyText.trim() }),
        })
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
      if (
        existingAssertions.some(
          (a) => a.type === 'jsonpath' && a.path === path && JSON.stringify(a.expected) === JSON.stringify(value),
        )
      ) {
        setAdoptNotice(`已存在相同断言：${path} == ${JSON.stringify(value)}`)
        return
      }
      const key = `assert:${path}`
      setAdoptingKey(key)
      setAdoptNotice(null)
      try {
        const nextAssertions = [...existingAssertions, { type: 'jsonpath' as const, path, expected: value }]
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
        const nextAssertions = [...existingAssertions, { type: 'exists' as const, path, expected: true }]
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
      if (
        existingAssertions.some(
          (a) => a.type === 'schema' && !a.path && JSON.stringify(a.expected) === JSON.stringify(schema),
        )
      ) {
        setAdoptNotice('已存在相同的整包 JSON Schema 断言')
        return
      }
      setAdoptingKey('schema:$')
      setAdoptNotice(null)
      try {
        const nextAssertions = [...existingAssertions, { type: 'schema' as const, expected: schema }]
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
        const nextExtracts = [...(item.extracts ?? []), { name: finalName, from: 'jsonpath' as const, expr: path }]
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
      const confirmed = await confirmDialog(
        `删除接口「${item.name}」？删除后其请求定义与错误码一并移除，已生成的用例与节点流不会被级联删除；若仍有用例或节点流引用它，会提示你先处理。`,
        {
          title: '删除接口',
          confirmLabel: '删除接口',
          danger: true,
        },
      )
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
      ? h(
          'button',
          { className: 'tp-btn tp-btn-primary', disabled: confirming, onClick: confirmItem },
          confirming ? '确认中…' : '确认',
        )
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
      const obj: Record<string, string> = {}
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
    type ErrorCodeEntry = {
      code?: string | number
      status?: number
      description?: string
      message?: string
      reason?: string
    }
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
                { className: 'tp-row tp-flex-between tp-gap-2 tp-flex-wrap' },
                h(
                  'nav',
                  {
                    'aria-label': '面包屑',
                    className: 'tp-breadcrumb',
                  },
                  h('button', { type: 'button', className: 'tp-breadcrumb-btn', onClick: props.onClose }, '接口管理'),
                  h('span', { 'aria-hidden': 'true' }, '/'),
                  h('span', null, item.module || '默认'),
                  h('span', { 'aria-hidden': 'true' }, '/'),
                  h('span', { className: 'tp-mono tp-breadcrumb-cur' }, `${item.method} ${item.path}`),
                ),
              ),
              h(
                'div',
                { className: 'tp-panel tp-mt-1', style: { padding: '12px 14px' } },
                h(
                  'div',
                  { className: 'tp-row tp-items-center tp-gap-2 tp-flex-wrap' },
                  h('span', { className: `tp-method tp-method-${methodClass(item.method)}` }, item.method),
                  h('span', { className: 'tp-mono tp-text-md tp-fw-600 tp-break-all' }, item.path),
                  h('span', { className: 'tp-text-md tp-fw-600' }, item.name),
                ),
                h(
                  'div',
                  { className: 'tp-row tp-items-center tp-gap-3 tp-mt-1 tp-flex-wrap' },
                  h('span', { className: 'tp-hint tp-m-0' }, `所属模块：${item.module || '默认'}`),
                  h(
                    'span',
                    { className: 'tp-hint tp-m-0' },
                    `来源：${item.source ? (SOURCE_LABEL[item.source] ?? item.source) : '—'}`,
                  ),
                  h('span', { className: 'tp-hint tp-m-0' }, `更新时间：${nowText(item.updatedAt)}`),
                  h(Badge, { status: item.status }),
                  item.docSource?.reviewRequired
                    ? h(
                        'span',
                        { className: 'tp-pill tp-pill-amber', 'data-testid': 'interface-detail-review-required' },
                        '契约已变更 · 待复核',
                      )
                    : null,
                ),
                h(
                  'div',
                  { className: 'tp-row tp-flex-between tp-gap-2 tp-mt-2 tp-flex-wrap' },
                  h(
                    'div',
                    { className: 'tp-row tp-gap-2 tp-flex-wrap' },
                    h(Button, { onClick: () => setGenerateInterfaceOpen(true) }, '生成用例'),
                    h(Button, { onClick: openScenarioGenerate }, '按场景生成用例'),
                    props.onEdit && (item.protocol ?? 'http') === 'http'
                      ? h(Button, { onClick: () => props.onEdit?.(item) }, '编辑接口')
                      : null,
                    h(
                      Button,
                      {
                        onClick: () => {
                          detail.reload()
                          cases.reload()
                          scenarios.reload()
                          dependencyGraph.reload()
                          props.onChanged()
                          setActionMessage('已刷新接口详情与关联用例')
                        },
                        title: '重新读取接口契约、关联用例与引用场景',
                      },
                      '刷新接口',
                    ),
                    (item.protocol ?? 'http') === 'http'
                      ? h(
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
                        )
                      : null,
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
                            h(
                              'button',
                              {
                                type: 'button',
                                role: 'menuitem',
                                className: 'tp-row-actions-item',
                                onClick: () => {
                                  void copyPath()
                                },
                              },
                              '复制接口路径',
                            ),
                            h(
                              'button',
                              {
                                type: 'button',
                                role: 'menuitem',
                                className: 'tp-row-actions-item tp-row-actions-item-danger',
                                onClick: () => {
                                  void removeInterface()
                                },
                              },
                              '删除接口',
                            ),
                          )
                        : null,
                    ),
                  ),
                  h(
                    'div',
                    { className: 'tp-row tp-items-center tp-gap-2', ref: envRowRef },
                    h('span', { className: 'tp-hint tp-m-0' }, '运行环境'),
                    h(
                      Select,
                      {
                        className: 'tp-select',
                        value: environmentId,
                        onChange: (event: React.ChangeEvent<HTMLSelectElement>) => {
                          setEnvironmentId(event.target.value)
                          if (execFieldError?.field === 'env') setExecFieldError(null)
                        },
                        'aria-label': '运行环境',
                      },
                      h('option', { value: '' }, '不使用环境'),
                      (envs.data?.items ?? []).map((env) =>
                        h('option', { key: env.id, value: env.id }, `${env.id} ${env.name}`),
                      ),
                    ),
                  ),
                  execFieldError?.field === 'env'
                    ? h('div', { className: 'tp-field-err tp-mt-1' }, execFieldError.message)
                    : null,
                ),
                actionMessage ? h('div', { className: 'tp-hint tp-mt-2' }, actionMessage) : null,
                mockOpen
                  ? h(MockPreviewPanel, {
                      interfaceId: item.id,
                      interfacePath: item.path,
                      mockPreview,
                      mockBusy,
                      mockSaving,
                      mockStatusDraft,
                      mockDelayDraft,
                      mockBodyDraft,
                      onStatusChange: setMockStatusDraft,
                      onDelayChange: setMockDelayDraft,
                      onBodyChange: setMockBodyDraft,
                      onReload: () => {
                        void loadMockPreview(item.id)
                      },
                      onSave: (clear) => {
                        void saveMockRule(item.id, clear)
                      },
                      onCopied: setActionMessage,
                    })
                  : null,
              ),
              h(
                'div',
                { className: 'tp-tabs', role: 'tablist', 'aria-label': '接口详情视图' },
                h(
                  'button',
                  {
                    type: 'button',
                    role: 'tab',
                    'aria-selected': tab === 'doc',
                    className: `tp-seg-item${tab === 'doc' ? ' tp-seg-item-active' : ''}`,
                    onClick: () => setTab('doc'),
                  },
                  '文档',
                ),
                h(
                  'button',
                  {
                    type: 'button',
                    role: 'tab',
                    'aria-selected': tab === 'debug',
                    className: `tp-seg-item${tab === 'debug' ? ' tp-seg-item-active' : ''}`,
                    onClick: () => setTab('debug'),
                  },
                  '调试',
                ),
                h(
                  'button',
                  {
                    type: 'button',
                    role: 'tab',
                    'aria-selected': tab === 'cases',
                    className: `tp-seg-item${tab === 'cases' ? ' tp-seg-item-active' : ''}`,
                    onClick: () => setTab('cases'),
                  },
                  `用例（${linkedCases.length}）`,
                ),
                h(
                  'button',
                  {
                    type: 'button',
                    role: 'tab',
                    'aria-selected': tab === 'deps',
                    className: `tp-seg-item${tab === 'deps' ? ' tp-seg-item-active' : ''}`,
                    onClick: () => setTab('deps'),
                  },
                  '参数依赖',
                ),
              ),
              renderDocTab({
                visible: tab === 'doc',
                item,
                headersText,
                setHeadersText,
                headersError,
                setHeadersError,
                headersMessage,
                setHeadersMessage,
                headersSaving,
                saveHeaders,
                assertionDrafts,
                extractDrafts,
                rulesErrors,
                rulesSaving,
                rulesMessage,
                setAssertionDrafts,
                setExtractDrafts,
                setRulesErrors,
                setRulesMessage,
                saveRules,
                requestParams,
                responseFields,
                responseExamples,
                errorCodes,
                assertions,
                extracts,
              }),
              renderDebugTab({
                visible: tab === 'debug',
                item,
                envs: envs.data?.items ?? [],
                environmentId,
                headersText,
                setHeadersText,
                bodyText,
                setBodyText,
                bodyError,
                setBodyError,
                validateBodyText,
                bodyFields,
                bodyWarnings,
                variablesText,
                setVariablesText,
                headersAreaRef,
                bodyAreaRef,
                variablesAreaRef,
                variablesFieldRef,
                resultAnchorRef,
                envVarSuggestions,
                envOnlySuggestions,
                quickAddDebugVariable,
                execFieldError,
                setExecFieldError,
                running,
                execute,
                formatBodyText,
                savingBody,
                saveInterfaceBody,
                requestError,
                setActionError,
                setCurlPasteText,
                setCurlPasteError,
                setCurlModalOpen,
                dataRowsText,
                setDataRowsText,
                dataBusy,
                dataRunId,
                dataConfirmStop,
                setDataConfirmStop,
                executeDataDriven,
                stopDataDriven,
                dataResult,
                pagedDataRows,
                execResult,
                execFlash,
                execCopied,
                copyExecError,
                adoptNotice,
                leafFilter,
                setLeafFilter,
                adoptingKey,
                adoptSchemaAssertionFromResponse,
                adoptAssertionFromResponse,
                adoptExistsAssertionFromResponse,
                adoptExtractFromResponse,
                protocolAction,
                setProtocolAction,
                protocolWaitMessage,
                setProtocolWaitMessage,
                protocolQos,
                setProtocolQos,
                protocolRetain,
                setProtocolRetain,
                protocolTimeoutMs,
                setProtocolTimeoutMs,
              }),
              renderCasesTab({
                visible: tab === 'cases',
                apiId: props.apiId,
                item,
                linkedCases,
                pagedLinkedCases,
                onClose: props.onClose,
                onOpenGenerate: () => setGenerateInterfaceOpen(true),
                onRefresh: () => {
                  cases.reload()
                  scenarios.reload()
                  props.onChanged()
                  setActionMessage('已刷新接口的关联用例')
                },
                onRunAll: props.onRunAll,
                running: Boolean(props.runningId && props.runningId === props.apiId),
                runnableCount: runnableLinkedCases.length,
              }),
              renderDependencyTab({
                visible: tab === 'deps',
                item,
                loading: dependencyGraph.loading,
                graph: dependencyGraph.data ?? null,
                onRefresh: () => dependencyGraph.reload(),
                busy: dependencyBusy,
                message: dependencyMessage,
                error: dependencyError,
                formOpen: dependencyFormOpen,
                direction: dependencyDirection,
                otherId: dependencyOtherId,
                sourceField: dependencySourceField,
                targetParam: dependencyTargetParam,
                targetIn: dependencyTargetIn,
                onToggleForm: () => {
                  setDependencyError(null)
                  setDependencyMessage(null)
                  if (dependencyFormOpen) resetDependencyForm()
                  else setDependencyFormOpen(true)
                },
                onCancelForm: resetDependencyForm,
                setDirection: setDependencyDirection,
                setOtherId: setDependencyOtherId,
                setSourceField: setDependencySourceField,
                setTargetParam: setDependencyTargetParam,
                setTargetIn: setDependencyTargetIn,
                onCreate: () => {
                  void createDependencyMapping()
                },
                onConfirm: (id) => {
                  void confirmDependencyMapping(id)
                },
                onDelete: (id, status) => {
                  void deleteDependencyMapping(id, status)
                },
              }),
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
        ? h(ScenarioPickerModal, {
            titleTarget: item ? `${item.method} ${item.path}` : props.apiId,
            scenarios: relatedScenarios,
            onClose: () => setScenarioPickerOpen(false),
            onSelect: (entry) => {
              setScenarioPickerOpen(false)
              setGenerateScenario({ id: entry.id, name: entry.name })
            },
          })
        : null,
      curlModalOpen
        ? h(CurlImportModal, {
            curlText: curlPasteText,
            curlError: curlPasteError,
            onTextChange: setCurlPasteText,
            onErrorChange: setCurlPasteError,
            onClose: () => setCurlModalOpen(false),
            onApply: (first) => {
              setHeadersText(JSON.stringify(first.headers, null, 2))
              if (first.body) {
                let pretty: string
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
            },
          })
        : null,
    )
  }

  return { InterfaceDrawer }
}
