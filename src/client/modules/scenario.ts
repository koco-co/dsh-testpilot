/**
 * 接口自动化「测试用例（节点流）」模块：节点流列表、分组视图、编排抽屉、执行与历史结果抽屉。
 */
import type React from 'react'
import type { ClientKit } from '../kit.js'
import { isRunActive } from '../workbench-config.js'
import { buildScriptSyncAiTask } from '../prompts.js'
import { createScenarioDrawers } from './scenario-drawers.js'
import {
  API_ACTIONS,
  type ApiAssertion,
  type ApiCaseFilterPayload,
  type ApiExtract,
  type ApiItem,
  type EnvItem,
  type FixtureItem,
  type RunRecord,
} from './api/types.js'
import type { RunAssertion } from './run-types.js'
import {
  assertionDraftsOf,
  extractDraftsOf,
  validateRules,
  type AssertionDraft,
  type ExtractDraft,
} from '../rules-editor.js'
import { toErrorMessage } from '../../shared/utils.js'
import { caseSpecCoverageLabel } from '../../shared/case-spec-fields.js'

export interface StepDraft {
  kind: 'request' | 'wait' | 'condition' | 'loop' | 'db_assert'
  interfaceId: string
  name: string
  waitMs: string
  /** 步骤级请求体覆盖（request）或内联只读 SQL（db_assert）。 */
  body: string
  conditionExpr?: string
  loopCount?: string
  dbConnectionId?: string
  sqlSnippetId?: string
  expectedRowCount?: string
  /** 步骤级断言；为空时沿用接口定义。 */
  assertions: AssertionDraft[]
  /** 步骤级变量提取；为空时沿用接口定义。 */
  extracts: ExtractDraft[]
  /** A6 多协议请求步骤：动作、等待消息、QoS 与 retain。 */
  protocolAction?: string
  protocolWaitMessage?: boolean
  protocolQos?: 0 | 1
  protocolRetain?: boolean
  /** 前置 / 后置 JS 脚本（#163）。 */
  preScript?: string
  postScript?: string
  postScriptAlways?: boolean
  /** 分组名称与禁用跳过开关（#452）。 */
  group?: string
  disabled?: boolean
}

export const WAIT_MAX_MS = 10_000

export const emptyStepDraft = (): StepDraft => ({
  kind: 'request',
  interfaceId: '',
  name: '',
  waitMs: '0',
  body: '',
  conditionExpr: '',
  loopCount: '2',
  dbConnectionId: '',
  sqlSnippetId: '',
  expectedRowCount: '',
  assertions: [],
  extracts: [],
  protocolAction: '',
  protocolWaitMessage: false,
  protocolQos: 0,
  protocolRetain: false,
  preScript: '',
  postScript: '',
  postScriptAlways: false,
  group: '',
  disabled: false,
})

export const clampWaitMs = (text: string): number => {
  const value = Number(text)
  if (!Number.isFinite(value)) return 0
  return Math.max(0, Math.min(WAIT_MAX_MS, Math.round(value)))
}

/** 步骤记录转编辑草稿：兼容接口快照中的断言与变量提取。 */
export const stepDraftOf = (step: {
  kind?: string | null
  interfaceId?: string | null
  name?: string | null
  waitMs?: number | null
  body?: string | null
  conditionExpr?: string | null
  loopCount?: number | null
  dbConnectionId?: string | null
  sqlSnippetId?: string | null
  expectedRowCount?: number | null
  assertions?: unknown
  extracts?: unknown
  protocolAction?: string | null
  protocolWaitMessage?: boolean | null
  protocolQos?: number | null
  protocolRetain?: boolean | null
  preScript?: string | null
  postScript?: string | null
  postScriptAlways?: boolean | null
  group?: string | null
  disabled?: boolean | null
}): StepDraft => ({
  kind:
    step.kind === 'wait' || step.kind === 'condition' || step.kind === 'loop' || step.kind === 'db_assert'
      ? step.kind
      : 'request',
  interfaceId: step.interfaceId ?? '',
  name: step.name ?? '',
  waitMs: String(step.waitMs ?? 0),
  body: step.body ?? '',
  conditionExpr: step.conditionExpr ?? '',
  loopCount: String(step.loopCount ?? 2),
  dbConnectionId: step.dbConnectionId ?? '',
  sqlSnippetId: step.sqlSnippetId ?? '',
  expectedRowCount:
    step.expectedRowCount !== undefined && step.expectedRowCount !== null ? String(step.expectedRowCount) : '',
  assertions: assertionDraftsOf(step.assertions),
  extracts: extractDraftsOf(step.extracts),
  protocolAction: step.protocolAction ?? '',
  protocolWaitMessage: Boolean(step.protocolWaitMessage),
  protocolQos: step.protocolQos === 1 ? 1 : 0,
  protocolRetain: Boolean(step.protocolRetain),
  preScript: step.preScript ?? '',
  postScript: step.postScript ?? '',
  postScriptAlways: Boolean(step.postScriptAlways),
  group: step.group ?? '',
  disabled: Boolean(step.disabled),
})

export const stepDraftPayload = (step: StepDraft): Record<string, unknown> => {
  const payload: Record<string, unknown> = { kind: step.kind }
  const name = step.name.trim()
  if (name) payload.name = name
  const group = (step.group ?? '').trim()
  if (group) payload.group = group
  if (step.disabled) payload.disabled = true
  if (step.kind === 'wait') {
    payload.interfaceId = null
    payload.waitMs = clampWaitMs(step.waitMs)
  } else if (step.kind === 'condition') {
    payload.interfaceId = null
    payload.waitMs = 0
    payload.conditionExpr = (step.conditionExpr ?? '').trim() || 'true'
  } else if (step.kind === 'loop') {
    payload.interfaceId = null
    payload.waitMs = 0
    const parsedLoop = Number(step.loopCount ?? '1')
    payload.loopCount = Number.isFinite(parsedLoop) ? Math.min(Math.max(Math.round(parsedLoop), 1), 100) : 1
  } else if (step.kind === 'db_assert') {
    payload.interfaceId = null
    payload.waitMs = 0
    payload.dbConnectionId = step.dbConnectionId?.trim() || null
    payload.sqlSnippetId = step.sqlSnippetId?.trim() || null
    payload.body = step.body.trim() ? step.body : null
    if (step.expectedRowCount?.trim()) {
      const parsedCount = Number(step.expectedRowCount.trim())
      if (Number.isFinite(parsedCount) && parsedCount >= 0) payload.expectedRowCount = Math.round(parsedCount)
    }
  } else {
    payload.interfaceId = step.interfaceId || null
    payload.waitMs = 0
    payload.body = step.body.trim() ? step.body : null
    if (step.protocolAction?.trim()) payload.protocolAction = step.protocolAction.trim()
    if (step.protocolWaitMessage) payload.protocolWaitMessage = true
    if (step.protocolQos === 1) payload.protocolQos = 1
    if (step.protocolRetain) payload.protocolRetain = true
    const validated = validateRules({ assertions: step.assertions ?? [], extracts: step.extracts ?? [] })
    payload.assertions = validated.values.assertions
    payload.extracts = validated.values.extracts
    if (step.preScript?.trim()) payload.preScript = step.preScript
    if (step.postScript?.trim()) payload.postScript = step.postScript
    if (step.postScriptAlways) payload.postScriptAlways = true
  }
  return payload
}

export interface ScenarioStepRecord {
  nodeId: string
  name: string
  kind: 'request' | 'wait' | 'condition' | 'loop' | 'db_assert'
  interfaceId: string | null
  waitMs: number
  body?: string | null
  conditionExpr?: string
  loopCount?: number
  dbConnectionId?: string | null
  sqlSnippetId?: string | null
  expectedRowCount?: number
  assertions: ApiAssertion[]
  extracts: ApiExtract[]
}

export interface ScenarioRecord {
  id: string
  name: string
  description: string
  fixtureId: string | null
  steps: ScenarioStepRecord[]
  status: string
  updatedAt: string
}

export interface ScenarioRunStep {
  index: number
  nodeId: string
  name: string
  kind: string
  status: string
  statusCode: number | null
  ms: number
  assertions: RunAssertion[]
  extracted: Record<string, string>
  request?: {
    method: string
    url: string
    headers?: Record<string, string>
    body?: string | null
  } | null
  response?: {
    status: number | null
    headers?: Record<string, string>
    bodyPreview?: string
  } | null
  /** A6：WebSocket/MQTT 交互日志。 */
  protocolLogs?: string[]
  error: string | null
}

export interface ScenarioRunRecord extends RunRecord {
  environmentId: string | null
  steps: ScenarioRunStep[]
}

export interface ScenarioResultData {
  runId: string
  status: string
  error: string | null
  ms: number
  environmentId: string | null
  steps: ScenarioRunStep[]
}

export function createScenarioModule(kit: ClientKit) {
  const {
    React,
    h,
    useState,
    call,
    useLoad,
    useRunPolling,
    nowText,
    Badge,
    StatCard,
    Select,
    ErrorBanner,
    Drawer,
    Kv,
    Empty,
    RunCancelButton,
    GenerateCasesDrawer,
    RowActions,
    ActionMenu,
    BatchBar,
    FilterBar,
    TableFrame,
    Pager,
    usePaged,
    downloadFile,
    navigateWorkbench,
    requestPageAction,
    usePageAction,
  } = kit

  const {
    MethodPill,
    ScenarioResultView,
    ScenarioHistory,
    ScenarioExecuteDrawer,
    ScenarioResultDrawer,
    ScenarioEditor,
  } = createScenarioDrawers(kit)

  /** 与 host 的 scenarioStepInput 上限一致（steps.max(30)）。 */

  /** 「测试用例」页：节点流列表 + 新建 / 编排 / 执行 / 查看结果。 */
  function ScenarioPage(): JSX.Element {
    const list = useLoad<{ items: ScenarioRecord[] }>(() => call('/tp/api/scenarios?limit=100'), [])
    const interfaces = useLoad<{ items: ApiItem[] }>(() => call('/tp/api/interfaces'), [])
    const fixtures = useLoad<{ items: FixtureItem[] }>(() => call('/tp/api/fixtures'), [])
    const envs = useLoad<{ items: EnvItem[] }>(() => call('/tp/api/environments'), [])
    const runs = useLoad<{ items: ScenarioRunRecord[] }>(() => call('/tp/api/runs?kind=scenario&limit=100'), [])
    const cases = useLoad<{ items: Array<Record<string, any>> }>(() => call('/tp/api/cases'), [])
    /** #102：当前工作区已确认的最新团队用例规范（无则为内置规范）。 */
    const teamSpecs = useLoad<{ items: Array<Record<string, any>> }>(
      () => call('/tp/api/case-specs?status=confirmed'),
      [],
    )
    const teamSpec = (teamSpecs.data?.items ?? [])[0] ?? null
    const [editor, setEditor] = useState<{ mode: 'create' } | { mode: 'edit'; id: string } | null>(null)
    const [executeTarget, setExecuteTarget] = useState<ScenarioRecord | null>(null)
    const [resultId, setResultId] = kit.useHashEntity('api', 'cases')
    const resultTarget = resultId ? ((list.data?.items ?? []).find((item) => item.id === resultId) ?? null) : null
    const [generateTargetId, setGenerateTargetId] = useState<string>('')
    const [generateOpen, setGenerateOpen] = useState(false)
    const [query, setQuery] = useState('')
    const [statusFilter, setStatusFilter] = useState<'all' | 'confirmed' | 'draft'>('all')
    const [error, setError] = useState<string | null>(null)
    /** 后台执行：本页会话内启动的 run 即时列表；服务端 active 运行在下方合并展示。 */
    const [bgRuns, setBgRuns] = useState<Record<string, ScenarioRunRecord>>({})
    const [bgNotice, setBgNotice] = useState<string | null>(null)
    /** 用例库：搜索、来源/类型/验证状态筛选与详情。 */
    const [caseQuery, setCaseQuery] = useState('')
    const [caseSource, setCaseSource] = useState<'all' | 'scenario' | 'interface' | 'manual'>('all')
    const [caseKind, setCaseKind] = useState<'all' | 'api' | 'web' | 'manual'>('all')
    const [caseVerify, setCaseVerify] = useState<'all' | 'verified' | 'pending' | 'disabled'>('all')
    const [caseDetailId, setCaseDetailId] = useState<string | null>(null)
    const [caseContext, setCaseContext] = useState<{ scenarioId?: string; interfaceId?: string; label: string } | null>(
      null,
    )
    const [caseBusy, setCaseBusy] = useState(false)
    const [caseError, setCaseError] = useState<string | null>(null)
    const [caseSelected, setCaseSelected] = useState<string[]>([])
    /** 批量操作撤销快照（#90）：仅保留最近一次批量成功操作，20 秒内可用。 */
    const [undoSnapshot, setUndoSnapshot] = useState<{
      items: Array<{ id: string; status: string; review: string; updatedAt?: string }>
      label: string
    } | null>(null)
    const [undoBusy, setUndoBusy] = useState(false)
    const undoTimerRef = React.useRef<number | null>(null)

    usePageAction<ApiCaseFilterPayload>(API_ACTIONS.filterCases, (payload) => {
      if (!payload) return
      const label =
        payload.label ??
        (payload.scenarioId
          ? `节点流：${payload.scenarioId}`
          : payload.interfaceId
            ? `接口：${payload.interfaceId}`
            : '')
      setCaseQuery('')
      setCaseKind('all')
      setCaseVerify('all')
      setCaseSelected([])
      setCaseSource(payload.scenarioId ? 'scenario' : payload.interfaceId ? 'interface' : 'all')
      setCaseContext(
        payload.scenarioId || payload.interfaceId
          ? { scenarioId: payload.scenarioId, interfaceId: payload.interfaceId, label }
          : null,
      )
      setCaseDetailId(payload.openId ?? null)
    })

    const items = list.data?.items ?? []
    const apiMap = new Map<string, ApiItem>((interfaces.data?.items ?? []).map((item) => [item.id, item]))
    const fixtureMap = new Map<string, FixtureItem>((fixtures.data?.items ?? []).map((item) => [item.id, item]))
    const keyword = query.trim().toLowerCase()
    const filteredItems = items.filter((item) => {
      if (statusFilter !== 'all' && item.status !== statusFilter) return false
      if (keyword) {
        const hay = `${item.id} ${item.name} ${item.description ?? ''}`.toLowerCase()
        if (!hay.includes(keyword)) return false
      }
      return true
    })
    const pagedScenarios = usePaged(filteredItems)
    const allRuns = runs.data?.items ?? []
    // 后台执行面板：服务端未结束的节点流运行 + 本页刚启动的运行（保留已取消/完成行做即时反馈）。
    const liveById = new Map<string, ScenarioRunRecord>()
    for (const run of allRuns) if (isRunActive(run.status)) liveById.set(run.id, run)
    for (const run of Object.values(bgRuns)) liveById.set(run.id, run)
    const liveRuns = Array.from(liveById.values()).sort((a, b) =>
      String(b.startedAt).localeCompare(String(a.startedAt)),
    )
    const liveIds = liveRuns.filter((run) => isRunActive(run.status)).map((run) => run.id)
    useRunPolling(
      liveIds,
      (run: ScenarioRunRecord) => {
        setBgRuns((prev) => ({ ...prev, [run.id]: run }))
        if (!isRunActive(run.status)) runs.reload()
      },
      {
        intervalMs: 1500,
        timeoutMs: 300000,
        onTimeout: () => setBgNotice('轮询超时，可到测试报告查看结果'),
      },
    )
    const onAsyncStarted = (run: ScenarioRunRecord): void => {
      setBgRuns((prev) => ({ ...prev, [run.id]: run }))
      setBgNotice(null)
      runs.reload()
    }
    const onCanceledRun = (run: ScenarioRunRecord): void => {
      setBgRuns((prev) => ({ ...prev, [run.id]: run }))
      setBgNotice(null)
      runs.reload()
    }
    const confirmed = items.filter((item) => item.status === 'confirmed').length
    const weekStart = Date.now() - 7 * 24 * 60 * 60 * 1000
    const weekRuns = allRuns.filter((run) => {
      const at = new Date(run.startedAt).getTime()
      return !Number.isNaN(at) && at >= weekStart
    })
    const latestByScenario = new Map<string, ScenarioRunRecord>()
    for (const run of allRuns) {
      const url = run.request?.url ?? ''
      if (!url.startsWith('scenario://')) continue
      const id = url.slice('scenario://'.length)
      if (!latestByScenario.has(id)) latestByScenario.set(id, run)
    }
    const envName = (id: string | null): string => {
      if (!id) return '—'
      const env = (envs.data?.items ?? []).find((item) => item.id === id)
      return env ? env.name : id
    }
    const reloadAll = (): void => {
      list.reload()
      runs.reload()
    }
    const caseItems = cases.data?.items ?? []
    const caseKeyword = caseQuery.trim().toLowerCase()
    const filteredCases = caseItems.filter((item) => {
      if (caseContext?.scenarioId && item.scenarioId !== caseContext.scenarioId) return false
      if (caseContext?.interfaceId && item.interfaceId !== caseContext.interfaceId) return false
      if (caseSource === 'scenario' && !item.scenarioId) return false
      if (caseSource === 'interface' && !item.interfaceId) return false
      if (caseSource === 'manual' && (item.scenarioId || item.interfaceId)) return false
      if (caseKind !== 'all' && item.kind !== caseKind) return false
      if (caseVerify === 'verified' && item.review !== 'passed') return false
      if (caseVerify === 'pending' && (item.status === 'deprecated' || item.review === 'passed')) return false
      if (caseVerify === 'disabled' && item.status !== 'deprecated') return false
      if (caseKeyword) {
        const hay = `${item.id} ${item.title} ${(item.steps ?? []).join(' ')}`.toLowerCase()
        if (!hay.includes(caseKeyword)) return false
      }
      return true
    })
    const pagedCases = usePaged(filteredCases)
    const scenarioNameMap = new Map(items.map((item) => [item.id, item.name]))
    const caseSourceLabel = (item: Record<string, any>): string =>
      item.scenarioId
        ? `节点流用例 · ${item.scenarioId} · ${scenarioNameMap.get(item.scenarioId) ?? item.scenarioId}`
        : item.interfaceId
          ? `接口用例 · ${item.interfaceId} · ${apiMap.get(item.interfaceId)?.name ?? item.interfaceId}`
          : '手工用例'
    const caseVerifyLabel = (item: Record<string, any>): string => {
      if (item.status === 'deprecated') return '已停用'
      if (item.review === 'passed') return '已验证'
      if (item.review === 'rejected') return '评审不通过'
      return '待验证'
    }
    const caseStatusLabel = (item: Record<string, any>): string =>
      item.status === 'confirmed' ? '启用' : item.status === 'deprecated' ? '已停用' : '草稿'
    const caseVerifyClass = (item: Record<string, any>): string =>
      item.status === 'deprecated'
        ? 'tp-badge-deprecated'
        : item.review === 'passed'
          ? 'tp-badge-confirmed'
          : item.review === 'rejected'
            ? 'tp-badge-failed'
            : 'tp-badge-draft'
    const caseStatusClass = (item: Record<string, any>): string =>
      item.status === 'confirmed'
        ? 'tp-badge-confirmed'
        : item.status === 'deprecated'
          ? 'tp-badge-deprecated'
          : 'tp-badge-draft'
    const caseSelectedSet = new Set(caseSelected)
    const visibleCaseIds = filteredCases.map((item) => String(item.id))
    const allVisibleCaseSelected = visibleCaseIds.length > 0 && visibleCaseIds.every((id) => caseSelectedSet.has(id))
    const toggleCaseSelected = (id: string): void => {
      setCaseSelected((prev) => (prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]))
    }
    const toggleAllVisibleCases = (): void => {
      setCaseSelected((prev) => {
        if (allVisibleCaseSelected) return prev.filter((id) => !visibleCaseIds.includes(id))
        const merged = new Set(prev)
        for (const id of visibleCaseIds) merged.add(id)
        return Array.from(merged)
      })
    }
    const clearUndoTimer = (): void => {
      if (undoTimerRef.current !== null) {
        window.clearTimeout(undoTimerRef.current)
        undoTimerRef.current = null
      }
    }
    const scheduleUndoExpiry = (): void => {
      clearUndoTimer()
      undoTimerRef.current = window.setTimeout(() => {
        undoTimerRef.current = null
        setUndoSnapshot(null)
      }, 20_000)
    }
    React.useEffect(() => () => clearUndoTimer(), [])
    const batchPatchCases = async (body: Record<string, unknown>, message: string): Promise<void> => {
      if (caseSelected.length === 0) return
      const targets = [...caseSelected]
      const itemById = new Map(caseItems.map((item) => [String(item.id), item]))
      const undoItems = targets.flatMap((id) => {
        const item = itemById.get(id)
        if (!item || typeof item.status !== 'string' || typeof item.review !== 'string') return []
        return [
          {
            id,
            status: item.status,
            review: item.review,
            updatedAt: typeof item.updatedAt === 'string' && item.updatedAt ? item.updatedAt : undefined,
          },
        ]
      })
      setCaseBusy(true)
      setCaseError(null)
      try {
        const results = await Promise.allSettled(
          targets.map((id) =>
            call(`/tp/api/cases/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(body) }),
          ),
        )
        const failedIds = targets.filter((_, index) => results[index]?.status === 'rejected')
        const succeeded = targets.length - failedIds.length
        setCaseSelected(failedIds)
        cases.reload()
        if (succeeded > 0) {
          setBgNotice(
            `${message}（成功 ${succeeded} 条${failedIds.length > 0 ? `，失败 ${failedIds.length} 条` : ''}）`,
          )
          const succeededSet = new Set(targets.filter((_, index) => results[index]?.status === 'fulfilled'))
          const restorable = undoItems.filter((entry) => succeededSet.has(entry.id))
          if (restorable.length > 0) {
            setUndoSnapshot({ items: restorable, label: message })
            scheduleUndoExpiry()
          }
        }
        if (failedIds.length > 0) {
          const reason = results.find((result) => result.status === 'rejected')
          const detail = reason && reason.status === 'rejected' ? reason.reason : '未知错误'
          setCaseError(`${failedIds.length} 条用例更新失败：${toErrorMessage(detail)}`)
        }
      } finally {
        setCaseBusy(false)
      }
    }
    const undoBatchPatch = async (): Promise<void> => {
      const snapshot = undoSnapshot
      if (!snapshot) return
      setUndoBusy(true)
      setCaseError(null)
      try {
        const result = (await call('/tp/api/cases/restore', {
          method: 'POST',
          body: JSON.stringify({ items: snapshot.items }),
        })) as { ok: boolean; restored: number; failures?: Array<{ id: string; reason: string }> }
        cases.reload()
        clearUndoTimer()
        setUndoSnapshot(null)
        const failures = result.failures ?? []
        setBgNotice(
          `已撤销${snapshot.label}：恢复 ${result.restored} 条${failures.length > 0 ? `，失败 ${failures.length} 条` : ''}`,
        )
        if (failures.length > 0) {
          setCaseError(
            `撤销失败 ${failures.length} 条：${failures.map((item) => `${item.id}（${item.reason}）`).join('、')}`,
          )
        }
      } catch (error) {
        setCaseError(`撤销失败：${toErrorMessage(error)}`)
      } finally {
        setUndoBusy(false)
      }
    }
    const caseExportRows = (selectedOnly: boolean): Array<Record<string, any>> =>
      selectedOnly ? caseItems.filter((item) => caseSelectedSet.has(String(item.id))) : filteredCases
    const caseExportRecord = (item: Record<string, any>): Record<string, unknown> => ({
      id: item.id,
      title: item.title,
      kind: item.kind === 'api' ? '接口用例' : item.kind === 'web' ? 'Web 用例' : '手工用例',
      source: caseSourceLabel(item),
      priority: item.priority ?? '',
      verify: caseVerifyLabel(item),
      status: caseStatusLabel(item),
      steps: item.steps ?? [],
      updatedAt: nowText(item.updatedAt),
    })
    const exportCasesCsv = (selectedOnly: boolean): void => {
      const rows = caseExportRows(selectedOnly)
      const escape = (value: unknown): string => `"${String(value ?? '').replace(/"/g, '""')}"`
      const header = [
        '用例编号',
        '用例标题',
        '用例类型',
        '来源',
        '优先级',
        '验证状态',
        '启用状态',
        '步骤数',
        '更新时间',
        '步骤',
      ]
      const lines = rows.map((item) =>
        [
          item.id,
          item.title,
          item.kind === 'api' ? '接口用例' : item.kind === 'web' ? 'Web 用例' : '手工用例',
          caseSourceLabel(item),
          item.priority ?? '',
          caseVerifyLabel(item),
          caseStatusLabel(item),
          String((item.steps ?? []).length),
          nowText(item.updatedAt),
          (item.steps ?? []).join(' | '),
        ]
          .map(escape)
          .join(','),
      )
      const content = `\ufeff${[header.map(escape).join(','), ...lines].join('\r\n')}\r\n`
      downloadFile(`测试用例-${new Date().toISOString().slice(0, 10)}.csv`, content, 'text/csv;charset=utf-8')
      setBgNotice(`已导出 ${rows.length} 条用例（CSV）`)
    }
    const exportCasesJson = (): void => {
      const rows = caseExportRows(false).map(caseExportRecord)
      downloadFile(
        `测试用例-${new Date().toISOString().slice(0, 10)}.json`,
        JSON.stringify({ exportedAt: new Date().toISOString(), count: rows.length, items: rows }, null, 2),
        'application/json;charset=utf-8',
      )
      setBgNotice(`已导出 ${rows.length} 条用例（JSON）`)
    }
    const patchCase = async (id: string, body: Record<string, unknown>, message = '用例状态已更新'): Promise<void> => {
      setCaseBusy(true)
      setCaseError(null)
      try {
        await call(`/tp/api/cases/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(body) })
        setBgNotice(message)
        cases.reload()
      } catch (err) {
        setCaseError(toErrorMessage(err))
      } finally {
        setCaseBusy(false)
      }
    }
    const removeCase = async (item: Record<string, any>): Promise<void> => {
      setCaseBusy(true)
      setCaseError(null)
      try {
        await call(`/tp/api/cases/${encodeURIComponent(item.id)}`, { method: 'DELETE' })
        if (caseDetailId === item.id) setCaseDetailId(null)
        setCaseSelected((prev) => prev.filter((id) => id !== item.id))
        cases.reload()
      } catch (err) {
        setCaseError(toErrorMessage(err))
      } finally {
        setCaseBusy(false)
      }
    }
    const caseDetail = caseDetailId ? (caseItems.find((item) => item.id === caseDetailId) ?? null) : null
    const confirmScenario = async (scenario: ScenarioRecord): Promise<void> => {
      setError(null)
      try {
        await call(`/tp/api/scenarios/${scenario.id}`, {
          method: 'PATCH',
          body: JSON.stringify({ status: 'confirmed' }),
        })
        list.reload()
      } catch (err) {
        setError(toErrorMessage(err))
      }
    }

    const bgNoticeNode =
      bgNotice === null
        ? null
        : h(
            'div',
            { className: 'tp-run-live-notice tp-flex-row tp-gap-2 tp-flex-wrap' },
            h('span', null, bgNotice),
            undoSnapshot
              ? h(
                  'button',
                  {
                    type: 'button',
                    className: 'tp-btn',
                    disabled: undoBusy,
                    onClick: () => {
                      void undoBatchPatch()
                    },
                  },
                  undoBusy ? '撤销中…' : '撤销',
                )
              : null,
          )

    return h(
      'div',
      { className: 'tp-stack' },
      h(ErrorBanner, {
        error: list.error ?? runs.error ?? cases.error ?? envs.error ?? interfaces.error ?? caseError ?? error ?? null,
      }),
      resultId && list.data !== null && !resultTarget
        ? h(
            'div',
            { className: 'tp-alert-bar', role: 'alert' },
            `节点流 ${resultId} 不存在或已被删除，当前链接已失效，请返回列表重新选择。`,
          )
        : null,
      h(
        'div',
        { className: 'tp-panel' },
        h(
          'div',
          { className: 'tp-panel-head tp-flex-wrap tp-gap-2' },
          h(
            'div',
            null,
            h(
              'h3',
              null,
              `用例库（${filteredCases.length}${filteredCases.length !== caseItems.length ? ` / ${caseItems.length}` : ''}）`,
            ),
            h(
              'div',
              { className: 'tp-hint', style: { marginTop: 2 } },
              '统一查看单接口用例、节点流用例与手工用例；支持搜索、来源/类型/验证状态筛选与评审。',
            ),
            h(
              'div',
              { className: 'tp-row tp-gap-2 tp-items-center tp-mt-1' },
              h(
                'span',
                { className: 'tp-hint' },
                teamSpec
                  ? `当前团队用例规范：${String(teamSpec.id)}（v${String(teamSpec.version)}）${teamSpec.title ? ` · ${String(teamSpec.title)}` : ''}；生成用例按「团队规范优先、内置兜底」的字段级规则执行。`
                  : '当前工作区尚未配置已确认的团队用例规范，生成用例按内置规范执行。',
              ),
              h(
                'button',
                {
                  className: 'tp-btn tp-btn-sm',
                  type: 'button',
                  onClick: () => navigateWorkbench('testsuite', 'case-specs'),
                },
                teamSpec ? '查看/切换规范' : '去配置规范',
              ),
            ),
          ),
          h(
            'div',
            { className: 'tp-row tp-gap-2 tp-flex-wrap tp-items-center' },
            h(ActionMenu, {
              label: '导出',
              size: 'sm',
              disabled: caseBusy || filteredCases.length === 0,
              items: [
                { key: 'csv-filtered', label: '导出当前筛选 CSV', onClick: () => exportCasesCsv(false) },
                { key: 'json-filtered', label: '导出当前筛选 JSON', onClick: exportCasesJson },
                caseSelected.length > 0
                  ? {
                      key: 'csv-selected',
                      label: `仅导出选中 ${caseSelected.length} 条`,
                      onClick: () => exportCasesCsv(true),
                    }
                  : null,
              ],
            }),
            h('button', { className: 'tp-btn', onClick: () => cases.reload() }, '刷新'),
          ),
        ),
        h(
          FilterBar,
          {
            activeCount: [
              caseQuery,
              caseSource !== 'all' ? caseSource : '',
              caseKind !== 'all' ? caseKind : '',
              caseVerify !== 'all' ? caseVerify : '',
              caseContext ? 'context' : '',
            ].filter(Boolean).length,
            onReset: () => {
              setCaseQuery('')
              setCaseSource('all')
              setCaseKind('all')
              setCaseVerify('all')
              setCaseContext(null)
            },
          },
          caseContext
            ? h(
                'span',
                { className: 'tp-filter-chip', title: caseContext.label },
                caseContext.label,
                h(
                  'button',
                  {
                    type: 'button',
                    className: 'tp-filter-chip-close',
                    'aria-label': '清除用例来源上下文',
                    onClick: () => {
                      setCaseContext(null)
                      setCaseSource('all')
                    },
                  },
                  '×',
                ),
              )
            : null,
          h('input', {
            className: 'tp-input',
            style: { flex: '1 1 240px', maxWidth: 360 },
            value: caseQuery,
            onChange: (event: React.ChangeEvent<HTMLInputElement>) => setCaseQuery(event.target.value),
            placeholder: '搜索用例名称、编号或步骤…',
            'aria-label': '搜索测试用例',
          }),
          h(
            Select,
            {
              className: 'tp-select',
              value: caseSource,
              onChange: (event: React.ChangeEvent<HTMLSelectElement>) =>
                setCaseSource(event.target.value as 'all' | 'scenario' | 'interface' | 'manual'),
              'aria-label': '按用例来源筛选',
            },
            h('option', { value: 'all' }, '全部来源'),
            h('option', { value: 'scenario' }, '节点流用例'),
            h('option', { value: 'interface' }, '接口用例'),
            h('option', { value: 'manual' }, '手工用例'),
          ),
          h(
            Select,
            {
              className: 'tp-select',
              value: caseKind,
              onChange: (event: React.ChangeEvent<HTMLSelectElement>) =>
                setCaseKind(event.target.value as 'all' | 'api' | 'web' | 'manual'),
              'aria-label': '按用例类型筛选',
            },
            h('option', { value: 'all' }, '全部用例类型'),
            h('option', { value: 'api' }, '接口用例'),
            h('option', { value: 'web' }, 'Web 用例'),
            h('option', { value: 'manual' }, '手工用例'),
          ),
          h(
            Select,
            {
              className: 'tp-select',
              value: caseVerify,
              onChange: (event: React.ChangeEvent<HTMLSelectElement>) =>
                setCaseVerify(event.target.value as 'all' | 'verified' | 'pending' | 'disabled'),
              'aria-label': '按验证状态筛选',
            },
            h('option', { value: 'all' }, '全部验证状态'),
            h('option', { value: 'verified' }, '已验证'),
            h('option', { value: 'pending' }, '待验证'),
            h('option', { value: 'disabled' }, '已停用'),
          ),
        ),
        h(
          BatchBar,
          { selectedCount: caseSelected.length, onClear: () => setCaseSelected([]) },
          h(
            'button',
            {
              className: 'tp-btn tp-btn-sm',
              type: 'button',
              disabled: caseBusy,
              onClick: () => {
                void batchPatchCases({ status: 'confirmed' }, '已批量确认')
              },
            },
            '批量确认',
          ),
          h(
            'button',
            {
              className: 'tp-btn tp-btn-sm',
              type: 'button',
              disabled: caseBusy,
              onClick: () => {
                void batchPatchCases({ review: 'passed' }, '已批量评审通过')
              },
            },
            '批量评审通过',
          ),
          h(
            'button',
            { className: 'tp-btn tp-btn-sm', type: 'button', disabled: caseBusy, onClick: () => exportCasesCsv(true) },
            '仅导出选中',
          ),
        ),
        cases.loading && caseItems.length === 0
          ? h(Empty, { text: '加载中…' })
          : caseItems.length === 0
            ? h(Empty, { text: '暂无测试用例', hint: '可通过接口详情「生成用例」或节点流「按场景生成用例」生成草稿。' })
            : filteredCases.length === 0
              ? h(Empty, { text: '暂无匹配的测试用例', hint: '请调整搜索词或筛选条件。' })
              : h(
                  React.Fragment,
                  null,
                  h(
                    TableFrame,
                    {
                      className: 'tp-table',
                      tableId: 'api-cases-list',
                      columns: [
                        {
                          label: '',
                          width: '4%',
                          align: 'center',
                          compact: true,
                          header: h('input', {
                            type: 'checkbox',
                            checked: allVisibleCaseSelected,
                            onChange: toggleAllVisibleCases,
                            'aria-label': '全选当前筛选用例',
                          }),
                        },
                        { label: '用例名称', width: '24%', align: 'left', narrow: 'primary' },
                        { label: '用例类型', width: '9%', align: 'center', compact: true, narrow: 'secondary' },
                        { label: '来源', width: '14%', align: 'left', optional: true, narrow: 'hidden' },
                        { label: '步骤数', width: '7%', align: 'right', compact: true, narrow: 'secondary' },
                        { label: '验证状态', width: '9%', align: 'center', compact: true, narrow: 'badge' },
                        { label: '启用状态', width: '9%', align: 'center', compact: true, narrow: 'badge' },
                        {
                          label: '更新时间',
                          width: '11%',
                          align: 'right',
                          optional: true,
                          compact: true,
                          narrow: 'hidden',
                        },
                        { label: '操作', width: '13%', align: 'center' },
                      ],
                    },
                    h(
                      'tbody',
                      null,
                      pagedCases.items.map((item) =>
                        h(
                          'tr',
                          { key: item.id },
                          h(
                            'td',
                            null,
                            h('input', {
                              type: 'checkbox',
                              checked: caseSelectedSet.has(String(item.id)),
                              onChange: () => toggleCaseSelected(String(item.id)),
                              'aria-label': `选择用例 ${item.id}`,
                            }),
                          ),
                          h(
                            'td',
                            { className: 'tp-col-title' },
                            h(
                              'div',
                              { className: 'tp-row-title-wrap' },
                              h('div', { className: 'tp-row-title-text tp-fw-500', title: item.title }, item.title),
                              h('div', { className: 'tp-hint tp-mono' }, item.id),
                            ),
                          ),
                          h(
                            'td',
                            { className: 'tp-nowrap' },
                            item.kind === 'api' ? '接口用例' : item.kind === 'web' ? 'Web 用例' : '手工用例',
                          ),
                          h(
                            'td',
                            { className: 'tp-hint tp-nowrap' },
                            h(
                              'span',
                              {
                                className: 'tp-ellipsis tp-block',
                                style: { maxWidth: 220 },
                                title: caseSourceLabel(item),
                              },
                              caseSourceLabel(item),
                            ),
                          ),
                          h(
                            'td',
                            { className: 'tp-mono tp-nowrap', 'data-tp-xs-label': '步骤' },
                            String((item.steps ?? []).length),
                          ),
                          h(
                            'td',
                            { className: 'tp-nowrap' },
                            h('span', { className: 'tp-badge ' + caseVerifyClass(item) }, caseVerifyLabel(item)),
                          ),
                          h(
                            'td',
                            { className: 'tp-nowrap' },
                            h('span', { className: 'tp-badge ' + caseStatusClass(item) }, caseStatusLabel(item)),
                          ),
                          h('td', { className: 'tp-hint tp-nowrap' }, nowText(item.updatedAt)),
                          h(
                            'td',
                            { className: 'tp-table-actions' },
                            h(RowActions, {
                              direct: [
                                { label: '查看', onClick: () => setCaseDetailId(item.id) },
                                item.status === 'draft'
                                  ? {
                                      label: '确认',
                                      disabled: caseBusy,
                                      onClick: () => {
                                        void patchCase(item.id, { status: 'confirmed' })
                                      },
                                    }
                                  : item.status === 'confirmed'
                                    ? {
                                        label: '停用',
                                        disabled: caseBusy,
                                        onClick: () => {
                                          void patchCase(item.id, { status: 'deprecated' }, '用例已停用')
                                        },
                                      }
                                    : null,
                              ],
                              overflow: [
                                item.review !== 'passed'
                                  ? {
                                      label: '评审通过',
                                      disabled: caseBusy,
                                      onClick: () => {
                                        void patchCase(item.id, { review: 'passed' }, '评审已通过')
                                      },
                                    }
                                  : null,
                                {
                                  label: '删除',
                                  danger: true,
                                  disabled: caseBusy,
                                  onClick: () => {
                                    void removeCase(item)
                                  },
                                },
                              ],
                            }),
                          ),
                        ),
                      ),
                    ),
                  ),
                  h(Pager, { page: pagedCases.page, total: filteredCases.length, onPage: pagedCases.setPage }),
                ),
      ),
      caseDetail
        ? h(
            Drawer,
            {
              title: caseDetail.title,
              subtitle: `${caseDetail.id} · ${caseVerifyLabel(caseDetail)} · ${caseStatusLabel(caseDetail)}`,
              wide: true,
              backdropDismiss: true,
              onClose: () => setCaseDetailId(null),
              footer: h(
                'div',
                { className: 'tp-drawer-foot-split' },
                h('span', { className: 'tp-hint tp-mono' }, caseDetail.id),
                h(
                  'div',
                  { className: 'tp-drawer-foot-group' },
                  h('button', { type: 'button', className: 'tp-btn', onClick: () => setCaseDetailId(null) }, '关闭'),
                  caseDetail.review !== 'passed'
                    ? h(
                        'button',
                        {
                          type: 'button',
                          className: 'tp-btn',
                          disabled: caseBusy,
                          onClick: () => {
                            void patchCase(caseDetail.id, { review: 'passed' }, '评审已通过')
                          },
                        },
                        '评审通过',
                      )
                    : null,
                  caseDetail.status === 'draft'
                    ? h(
                        'button',
                        {
                          type: 'button',
                          className: 'tp-btn tp-btn-primary',
                          disabled: caseBusy,
                          onClick: () => {
                            void patchCase(caseDetail.id, { status: 'confirmed' })
                          },
                        },
                        '确认启用',
                      )
                    : null,
                ),
              ),
            },
            h(
              'dl',
              { className: 'tp-kv' },
              h(Kv, { label: '来源' }, caseSourceLabel(caseDetail)),
              h(
                Kv,
                { label: '类型' },
                caseDetail.kind === 'api' ? '接口用例' : caseDetail.kind === 'web' ? 'Web 用例' : '手工用例',
              ),
              h(Kv, { label: '优先级' }, caseDetail.priority ?? '—'),
              h(
                Kv,
                { label: '规范来源' },
                caseDetail.caseSpecId
                  ? `${String(caseDetail.caseSpecId)}（v${Number(caseDetail.caseSpecVersion) || 0}）`
                  : '内置规范',
              ),
              h(Kv, { label: '团队覆盖' }, caseSpecCoverageLabel(caseDetail)),
              h(Kv, { label: '更新时间' }, nowText(caseDetail.updatedAt)),
              h(
                Kv,
                { label: '步骤' },
                (caseDetail.steps ?? []).length > 0
                  ? h(
                      'ol',
                      { className: 'tp-defect-steps' },
                      (caseDetail.steps ?? []).map((step: string, index: number) => h('li', { key: index }, step)),
                    )
                  : '暂无步骤',
              ),
            ),
          )
        : null,
      generateOpen && generateTargetId
        ? h(GenerateCasesDrawer, {
            target: 'scenario',
            targetId: generateTargetId,
            targetName: items.find((item) => item.id === generateTargetId)?.name ?? generateTargetId,
            onClose: () => {
              setGenerateOpen(false)
              runs.reload()
            },
          })
        : null,
      h(
        'div',
        { className: 'tp-row tp-flex-between' },
        h('span', { className: 'tp-hint' }, '选执行环境运行节点流，失败节点会展开断言明细。'),
        h(
          'div',
          { className: 'tp-row tp-gap-2' },
          h(
            Select,
            {
              className: 'tp-select',
              value: generateTargetId,
              onChange: (event: React.ChangeEvent<HTMLSelectElement>) => setGenerateTargetId(event.target.value),
              'aria-label': '选择节点流',
            },
            h('option', { value: '' }, '选择节点流…'),
            items.map((item) => h('option', { key: item.id, value: item.id }, `${item.id} ${item.name}`)),
          ),
          h(
            'button',
            {
              className: 'tp-btn',
              disabled: !generateTargetId,
              title: !generateTargetId ? '先选择要生成用例的节点流' : undefined,
              onClick: () => setGenerateOpen(true),
            },
            '按场景生成用例',
          ),
          h(
            'button',
            { className: 'tp-btn tp-btn-primary', onClick: () => setEditor({ mode: 'create' }) },
            '新建节点流',
          ),
        ),
      ),
      h(
        'div',
        { className: 'tp-kpis' },
        h(StatCard, { label: '节点流数量', value: items.length }),
        h(StatCard, { label: '已确认', value: confirmed }),
        h(StatCard, { label: '近 7 天执行次数', value: weekRuns.length }),
      ),
      liveRuns.length > 0
        ? h(
            'div',
            { className: 'tp-panel' },
            h(
              'div',
              { className: 'tp-panel-head' },
              h('h3', null, `后台执行（${liveRuns.length}）`),
              h('span', { className: 'tp-run-poll-note' }, liveIds.length > 0 ? '每 1.5 秒刷新状态' : '已结束'),
            ),
            bgNoticeNode,
            h(
              'div',
              { className: 'tp-run-live' },
              liveRuns.map((run) => {
                const url = run.request?.url ?? ''
                const scenarioId = url.startsWith('scenario://') ? url.slice('scenario://'.length) : ''
                const scenarioName = items.find((item) => item.id === scenarioId)?.name ?? scenarioId
                return h(
                  'div',
                  { key: run.id, className: 'tp-run-live-row' },
                  h('span', { className: 'tp-run-live-id' }, run.id),
                  h('span', { className: 'tp-run-live-name' }, scenarioName || '—'),
                  h(Badge, { status: run.status }),
                  h('span', { className: 'tp-run-live-time' }, `开始于 ${nowText(run.startedAt)}`),
                  isRunActive(run.status)
                    ? h(RunCancelButton, {
                        runId: run.id,
                        onCanceled: (canceled) =>
                          onCanceledRun({
                            ...run,
                            status: canceled.status,
                            finishedAt: canceled.finishedAt ?? run.finishedAt,
                            error: canceled.error ?? run.error,
                          }),
                        onError: setBgNotice,
                      })
                    : null,
                )
              }),
            ),
          )
        : bgNoticeNode,
      h(
        'div',
        { className: 'tp-panel' },
        h(
          'div',
          { className: 'tp-panel-head tp-flex-wrap tp-gap-2' },
          h(
            'h3',
            null,
            `节点流（${filteredItems.length}${filteredItems.length !== items.length ? ` / ${items.length}` : ''}）`,
          ),
          h('button', { className: 'tp-btn', onClick: reloadAll }, '刷新'),
        ),
        h(
          FilterBar,
          {
            activeCount: [query, statusFilter !== 'all' ? statusFilter : ''].filter(Boolean).length,
            onReset: () => {
              setQuery('')
              setStatusFilter('all')
            },
          },
          h('input', {
            className: 'tp-input tp-filter-search',

            value: query,
            onChange: (event: React.ChangeEvent<HTMLInputElement>) => setQuery(event.target.value),
            placeholder: '搜索节点流编号、名称或说明…',
            'aria-label': '搜索节点流',
          }),
          h(
            Select,
            {
              value: statusFilter,
              onChange: (event: React.ChangeEvent<HTMLSelectElement>) =>
                setStatusFilter(event.target.value as 'all' | 'confirmed' | 'draft'),
              'aria-label': '筛选节点流状态',
            },
            h('option', { value: 'all' }, '全部状态'),
            h('option', { value: 'confirmed' }, '已确认'),
            h('option', { value: 'draft' }, '草稿'),
          ),
        ),
        list.loading && items.length === 0
          ? h(Empty, { text: '加载中…' })
          : items.length === 0
            ? h(Empty, { text: '暂无节点流', hint: '点击「新建节点流」，从编排两个关联接口开始。' })
            : filteredItems.length === 0
              ? h(Empty, { text: '暂无匹配的节点流', hint: '请调整搜索词或状态筛选。' })
              : h(
                  TableFrame,
                  {
                    className: 'tp-table',
                    tableId: 'api-scenarios-list',
                    columns: [
                      { label: '编号', width: '11%', align: 'left', compact: true, narrow: 'secondary' },
                      { label: '节点流与链路预览', width: '36%', align: 'left', narrow: 'primary' },
                      { label: '步骤', width: '8%', align: 'right', compact: true, narrow: 'secondary' },
                      {
                        label: '最近执行',
                        width: '16%',
                        align: 'right',
                        optional: true,
                        compact: true,
                        narrow: 'hidden',
                      },
                      { label: '状态', width: '11%', align: 'center', compact: true, narrow: 'badge' },
                      { label: '操作', width: '18%', align: 'center' },
                    ],
                  },
                  h(
                    'tbody',
                    null,
                    pagedScenarios.items.map((scenario) => {
                      const latest = latestByScenario.get(scenario.id)
                      const boundFixture = scenario.fixtureId ? fixtureMap.get(scenario.fixtureId) : null
                      const chainNodes: Array<{ method: string; label: string }> = []
                      if (boundFixture) chainNodes.push({ method: 'FIX', label: boundFixture.name })
                      for (const st of scenario.steps.slice(0, 4)) {
                        if (st.kind === 'wait') {
                          chainNodes.push({ method: 'WAIT', label: `${st.waitMs}ms` })
                        } else if (st.kind === 'condition') {
                          chainNodes.push({ method: 'IF', label: st.conditionExpr || st.name || '条件分支' })
                        } else if (st.kind === 'loop') {
                          chainNodes.push({ method: 'LOOP', label: `${st.loopCount ?? 1}次` })
                        } else if (st.kind === 'db_assert') {
                          chainNodes.push({ method: 'DB', label: st.sqlSnippetId || st.name || 'DB 断言' })
                        } else {
                          const api = st.interfaceId ? apiMap.get(st.interfaceId) : null
                          chainNodes.push({
                            method: api?.method ?? 'REQ',
                            label: api?.path ?? st.name ?? '未绑定接口',
                          })
                        }
                      }
                      const overflow = scenario.steps.length - 4
                      return h(
                        'tr',
                        { key: scenario.id },
                        h('td', { className: 'tp-mono' }, scenario.id),
                        h(
                          'td',
                          null,
                          h(
                            'div',
                            { className: 'tp-row-title-wrap' },
                            h('div', { className: 'tp-row-title-text tp-fw-500', title: scenario.name }, scenario.name),
                            scenario.description ? h('div', { className: 'tp-hint' }, scenario.description) : null,
                            chainNodes.length > 0
                              ? h(
                                  'div',
                                  { className: 'tp-flow-chain' },
                                  chainNodes.map((node, idx) =>
                                    h(
                                      React.Fragment,
                                      { key: idx },
                                      idx > 0 ? h('span', { className: 'tp-flow-arrow' }, '→') : null,
                                      h(
                                        'span',
                                        { className: 'tp-flow-chip', title: `${node.method} ${node.label}` },
                                        h(MethodPill, { method: node.method }),
                                        h('span', { className: 'tp-flow-chip-text' }, node.label),
                                      ),
                                    ),
                                  ),
                                  overflow > 0 ? h('span', { className: 'tp-hint' }, `+${overflow} 步`) : null,
                                )
                              : null,
                          ),
                        ),
                        h('td', { className: 'tp-hint' }, `${scenario.steps.length} 步`),
                        h(
                          'td',
                          null,
                          latest
                            ? h(
                                'div',
                                { className: 'tp-row tp-items-center tp-gap-1' },
                                h(Badge, { status: latest.status }),
                                h('span', { className: 'tp-hint' }, nowText(latest.startedAt)),
                              )
                            : h('span', { className: 'tp-hint' }, '未执行'),
                        ),
                        h(
                          'td',
                          null,
                          h(
                            'div',
                            { className: 'tp-flex-row tp-flex-wrap tp-gap-1' },
                            h(Badge, { status: scenario.status }),
                            (scenario as ScenarioRecord & { syncStatus?: string }).syncStatus &&
                              (scenario as ScenarioRecord & { syncStatus?: string }).syncStatus !== 'synced'
                              ? h(
                                  'span',
                                  { className: 'tp-pill tp-pill-amber' },
                                  (scenario as ScenarioRecord & { syncStatus?: string }).syncStatus === 'pending_sync'
                                    ? '待同步'
                                    : (scenario as ScenarioRecord & { syncStatus?: string }).syncStatus ===
                                        'upstream_deprecated'
                                      ? '上游已废弃'
                                      : '上游变更预警',
                                )
                              : null,
                          ),
                        ),
                        h(
                          'td',
                          { className: 'tp-table-actions' },
                          h(RowActions, {
                            direct: [
                              { label: '打开编排', onClick: () => setEditor({ mode: 'edit', id: scenario.id }) },
                              { label: '执行', onClick: () => setExecuteTarget(scenario) },
                            ],
                            overflow: [
                              {
                                label: '查看关联用例',
                                onClick: () =>
                                  requestPageAction('api', 'cases', API_ACTIONS.filterCases, {
                                    scenarioId: scenario.id,
                                    label: `节点流：${scenario.name}`,
                                  }),
                              },
                              (scenario as ScenarioRecord & { syncStatus?: string }).syncStatus === 'pending_sync' ||
                              (scenario as ScenarioRecord & { syncStatus?: string }).syncStatus === 'upstream_warning'
                                ? {
                                    label: 'AI 对比更新',
                                    onClick: () => {
                                      void buildScriptSyncAiTask(call, 'scenario', {
                                        id: scenario.id,
                                        name: scenario.name,
                                        syncStatus: (scenario as ScenarioRecord & { syncStatus?: string }).syncStatus,
                                      }).then((task) => kit.startTestModeAiTask(task))
                                    },
                                  }
                                : null,
                              latest ? { label: '查看结果', onClick: () => setResultId(scenario.id) } : null,
                              scenario.status === 'draft'
                                ? {
                                    label: '确认',
                                    onClick: () => {
                                      void confirmScenario(scenario)
                                    },
                                  }
                                : null,
                            ],
                          }),
                        ),
                      )
                    }),
                  ),
                ),
        h(Pager, { page: pagedScenarios.page, total: filteredItems.length, onPage: pagedScenarios.setPage }),
      ),
      editor
        ? h(ScenarioEditor, {
            scenarioId: editor.mode === 'edit' ? editor.id : null,
            onClose: () => setEditor(null),
            onChanged: reloadAll,
          })
        : null,
      executeTarget
        ? h(ScenarioExecuteDrawer, {
            scenario: executeTarget,
            onClose: () => setExecuteTarget(null),
            onChanged: reloadAll,
            onAsyncStarted,
          })
        : null,
      resultTarget
        ? h(ScenarioResultDrawer, {
            scenario: resultTarget,
            runs: allRuns,
            loading: runs.loading,
            error: runs.error,
            envName,
            onClose: () => setResultId(null),
          })
        : null,
    )
  }

  return {
    ScenarioResultView,
    ScenarioHistory,
    ScenarioExecuteDrawer,
    ScenarioResultDrawer,
    ScenarioEditor,
    ScenarioPage,
  }
}
