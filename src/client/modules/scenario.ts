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
import { caseRunResultData } from './scenario-shared.js'
import { caseSpecCoverageLabel } from '../../shared/case-spec-fields.js'
import type { ScenarioInventory, ScenarioMatchResult } from '../../shared/scenario-discovery.js'

interface FlowBatchStep {
  index: number
  name: string
  kind: string
  status: string
  statusCode: number | null
  ms: number
  skipped: boolean
  error: string | null
}

interface FlowBatchTarget {
  id: string
  title: string
  kind?: string
  status: string
  runId?: string | null
  stepSummary?: { total: number; passed: number; failed: number; skipped: number; running: number } | null
  steps?: FlowBatchStep[]
  error?: string | null
}

interface FlowBatchRun {
  id: string
  status: string
  counts?: { total?: number; passed?: number; failed?: number; canceled?: number; interrupted?: number }
  currentTitle?: string | null
  currentTargetId?: string | null
  targets?: Array<{ id: string; title: string; kind?: string }>
  error?: string | null
  childRunIds?: string[]
}

export interface StepDraft {
  kind: 'request' | 'wait' | 'condition' | 'loop' | 'db_assert' | 'fixture_ref'
  interfaceId: string
  /** 夹具引用步骤（仅测试夹具）：被引用的夹具 ID。 */
  fixtureId?: string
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
  /** 锁定步骤（A14）：锁定后只读，避免 AI/人为误改已验证请求。 */
  locked?: boolean
  /** 与相邻下一步并行发送（A11）。 */
  parallelWithNext?: boolean
}

export const WAIT_MAX_MS = 10_000

export const emptyStepDraft = (): StepDraft => ({
  kind: 'request',
  interfaceId: '',
  fixtureId: '',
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
  locked: false,
  parallelWithNext: false,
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
  fixtureId?: string | null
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
  locked?: boolean | null
  parallel_with_next?: boolean | null
}): StepDraft => ({
  kind:
    step.kind === 'wait' ||
    step.kind === 'condition' ||
    step.kind === 'loop' ||
    step.kind === 'db_assert' ||
    step.kind === 'fixture_ref'
      ? step.kind
      : 'request',
  interfaceId: step.interfaceId ?? '',
  fixtureId: step.fixtureId ?? '',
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
  locked: Boolean(step.locked),
  parallelWithNext: Boolean(step.parallel_with_next),
})

export const stepDraftPayload = (step: StepDraft): Record<string, unknown> => {
  const payload: Record<string, unknown> = { kind: step.kind }
  const name = step.name.trim()
  if (name) payload.name = name
  const group = (step.group ?? '').trim()
  if (group) payload.group = group
  if (step.disabled) payload.disabled = true
  if (step.locked) payload.locked = true
  if (step.parallelWithNext && step.kind !== 'fixture_ref') payload.parallel_with_next = true
  if (step.kind === 'fixture_ref') {
    payload.interfaceId = null
    payload.waitMs = 0
    payload.fixtureId = step.fixtureId?.trim() || null
  } else if (step.kind === 'wait') {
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
  kind: 'request' | 'wait' | 'condition' | 'loop' | 'db_assert' | 'fixture_ref'
  interfaceId: string | null
  fixtureId?: string | null
  waitMs: number
  body?: string | null
  conditionExpr?: string
  loopCount?: number
  dbConnectionId?: string | null
  sqlSnippetId?: string | null
  expectedRowCount?: number
  assertions: ApiAssertion[]
  extracts: ApiExtract[]
  disabled?: boolean
  locked?: boolean
  parallel_with_next?: boolean
}

export interface ScenarioRecord {
  id: string
  name: string
  description: string
  fixtureId: string | null
  module?: string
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
  /** A12：执行日志与原始错误明细。 */
  scriptLogs?: string[]
  errorDetail?: string | null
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
    Modal,
    FilterBar,
    TableFrame,
    Pager,
    usePaged,
    downloadFile,
    navigateWorkbench,
    requestPageAction,
    usePageAction,
    showToast,
    confirmDialog,
    startTestModeAiTask,
    buildFlowInventoryAiTask,
    buildFlowScenarioAiTask,
    buildScenarioFlowGenerateAiTask,
  } = kit

  const {
    MethodPill,
    ScenarioResultView,
    ScenarioHistory,
    ScenarioExecuteDrawer,
    ScenarioResultDrawer,
    ScenarioEditor,
  } = createScenarioDrawers(kit)

  /** A10：用例库「运行」抽屉（选择环境 → 真实执行 → 复用统一结果视图）。 */
  function CaseRunDrawer(props: {
    item: Record<string, any>
    envs: EnvItem[]
    onClose: () => void
    onRan: () => void
  }): JSX.Element {
    const { h, useState, Select, ErrorBanner, Drawer, Empty, Kv, call } = kit
    const [envId, setEnvId] = useState<string>(() => {
      const first = props.envs.find((item) => item.id === 'ENV-001') ?? props.envs[0]
      return first?.id ?? ''
    })
    const [busy, setBusy] = useState(false)
    const [error, setError] = useState<string | null>(null)
    const [run, setRun] = useState<ScenarioRunRecord | null>(null)
    const env = props.envs.find((item) => item.id === envId) ?? null
    const canRun =
      !busy &&
      envId !== '' &&
      props.item.status === 'confirmed' &&
      Boolean(props.item.interfaceId || props.item.scenarioId)
    const runCase = async (): Promise<void> => {
      setBusy(true)
      setError(null)
      try {
        const res = await call<{ run: ScenarioRunRecord }>(
          `/tp/api/cases/${encodeURIComponent(String(props.item.id))}/run`,
          { method: 'POST', body: JSON.stringify({ environmentId: envId }) },
        )
        setRun(res.run)
        props.onRan()
      } catch (err) {
        setError(toErrorMessage(err))
      } finally {
        setBusy(false)
      }
    }
    const caseType =
      props.item.protocol === 'websocket'
        ? 'WebSocket 用例'
        : props.item.protocol === 'mqtt'
          ? 'MQTT 用例'
          : props.item.kind === 'api'
            ? '接口用例'
            : props.item.kind === 'web'
              ? 'Web 用例'
              : '手工用例'
    const envName = env ? env.name : envId || '—'
    return h(
      Drawer,
      {
        title: '运行用例',
        subtitle: `${String(props.item.id)} · ${String(props.item.title)}`,
        wide: true,
        backdropDismiss: true,
        onClose: props.onClose,
        footer: h(
          'div',
          { className: 'tp-drawer-foot-split' },
          h('span', { className: 'tp-hint tp-mono' }, String(props.item.id)),
          h(
            'div',
            { className: 'tp-drawer-foot-group' },
            h('button', { type: 'button', className: 'tp-btn', onClick: props.onClose }, '关闭'),
            run
              ? h(
                  'button',
                  {
                    type: 'button',
                    className: 'tp-btn',
                    onClick: () => kit.navigateWorkbench('api', 'reports'),
                  },
                  '查看测试报告',
                )
              : null,
            h(
              'button',
              {
                type: 'button',
                className: 'tp-btn tp-btn-primary',
                disabled: !canRun,
                onClick: () => {
                  void runCase()
                },
              },
              busy ? '运行中…' : run ? '重新运行' : '运行',
            ),
          ),
        ),
      },
      h(ErrorBanner, { error }),
      h(
        'dl',
        { className: 'tp-kv' },
        h(Kv, { label: '用例' }, `${String(props.item.id)} · ${String(props.item.title)}`),
        h(Kv, { label: '类型' }, caseType),
        h(
          Kv,
          { label: '关联对象' },
          props.item.scenarioId
            ? `节点流 ${String(props.item.scenarioId)}`
            : props.item.interfaceId
              ? `接口 ${String(props.item.interfaceId)}`
              : '未关联接口或节点流',
        ),
        h(
          Kv,
          { label: '启用状态' },
          props.item.status === 'confirmed' ? '启用' : props.item.status === 'deprecated' ? '已停用' : '草稿',
        ),
      ),
      props.item.status === 'deprecated'
        ? h('div', { className: 'tp-alert-bar', role: 'alert' }, '该用例已停用，不能运行。')
        : null,
      props.item.status !== 'confirmed' && props.item.status !== 'deprecated'
        ? h(
            'div',
            { className: 'tp-alert-bar', role: 'alert' },
            '该用例尚未确认启用，草稿用例不提供执行。请先在用例库确认。',
          )
        : null,
      !props.item.interfaceId && !props.item.scenarioId
        ? h(
            'div',
            { className: 'tp-alert-bar', role: 'alert' },
            '该用例未关联接口或节点流，暂时无法运行。请先新建关联接口/节点流的用例。',
          )
        : null,
      props.envs.length === 0
        ? h(Empty, {
            text: '暂无可运行的测试环境',
            hint: '请先在接口自动化「环境配置」创建并确认环境。',
            action: h(
              'button',
              { type: 'button', className: 'tp-btn', onClick: () => kit.navigateWorkbench('api', 'environments') },
              '去配置环境',
            ),
          })
        : h(
            'div',
            { className: 'tp-field' },
            h('label', { className: 'tp-field-label' }, '运行环境'),
            h(
              Select,
              {
                className: 'tp-select',
                value: envId,
                onChange: (event: React.ChangeEvent<HTMLSelectElement>) => setEnvId(event.target.value),
                'aria-label': '选择运行环境',
              },
              props.envs.map((item) => h('option', { key: item.id, value: item.id }, `${item.id} · ${item.name}`)),
            ),
            h(
              'div',
              { className: 'tp-hint' },
              '将按用例关联的接口或节点流在当前环境真实执行；草稿、停用与敏感配置仍受既有执行约束。',
            ),
          ),
      run
        ? h(
            'div',
            { className: 'tp-stack' },
            h('h4', null, '执行结果'),
            h(ScenarioResultView, { data: caseRunResultData(run), envName }),
          )
        : null,
    )
  }

  /** A10：新建 WebSocket / MQTT 协议用例。 */
  function NewProtocolCaseDrawer(props: {
    interfaces: ApiItem[]
    onClose: () => void
    onCreated: (id: string) => void
  }): JSX.Element {
    const { h, useState, Select, ErrorBanner, Drawer, call } = kit
    const [title, setTitle] = useState('')
    const [protocol, setProtocol] = useState<'websocket' | 'mqtt'>('websocket')
    const [interfaceId, setInterfaceId] = useState('')
    const [stepsText, setStepsText] = useState('')
    const [busy, setBusy] = useState(false)
    const [error, setError] = useState<string | null>(null)
    const protocolIfaces = props.interfaces.filter((item) => item.protocol === protocol)
    const submit = async (): Promise<void> => {
      const titleText = title.trim()
      const steps = stepsText
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter((line) => line !== '')
      if (!titleText) {
        setError('请输入协议用例名称')
        return
      }
      if (steps.length === 0) {
        setError('请输入至少一个协议用例步骤（每行一个步骤）')
        return
      }
      setBusy(true)
      setError(null)
      try {
        const res = await call<{ item: Record<string, any> }>('/tp/api/cases', {
          method: 'POST',
          body: JSON.stringify({
            title: titleText,
            kind: 'api',
            protocol,
            interfaceId: interfaceId || null,
            steps,
          }),
        })
        props.onCreated(String(res.item.id))
      } catch (err) {
        setError(toErrorMessage(err))
      } finally {
        setBusy(false)
      }
    }
    return h(
      Drawer,
      {
        title: '新建协议用例',
        subtitle: 'WebSocket / MQTT 用例将复用接口执行与报告通道',
        backdropDismiss: true,
        onClose: props.onClose,
        footer: h(
          'div',
          { className: 'tp-drawer-foot-split' },
          h('span', { className: 'tp-hint' }, '新建后为草稿，可在列表确认启用'),
          h(
            'div',
            { className: 'tp-drawer-foot-group' },
            h('button', { type: 'button', className: 'tp-btn', onClick: props.onClose }, '取消'),
            h(
              'button',
              {
                type: 'button',
                className: 'tp-btn tp-btn-primary',
                disabled: busy,
                onClick: () => {
                  void submit()
                },
              },
              busy ? '保存中…' : '保存协议用例',
            ),
          ),
        ),
      },
      h(ErrorBanner, { error }),
      h(
        'div',
        { className: 'tp-field' },
        h('label', { className: 'tp-field-label' }, '用例名称'),
        h('input', {
          className: 'tp-input',
          value: title,
          onChange: (event: React.ChangeEvent<HTMLInputElement>) => setTitle(event.target.value),
          placeholder: '例如：商品下单 MQTT 消息校验',
          'aria-label': '协议用例名称',
        }),
      ),
      h(
        'div',
        { className: 'tp-field' },
        h('label', { className: 'tp-field-label' }, '协议类型'),
        h(
          Select,
          {
            className: 'tp-select',
            value: protocol,
            onChange: (event: React.ChangeEvent<HTMLSelectElement>) => {
              setProtocol(event.target.value as 'websocket' | 'mqtt')
              setInterfaceId('')
            },
            'aria-label': '协议用例类型',
          },
          h('option', { value: 'websocket' }, 'WebSocket 用例'),
          h('option', { value: 'mqtt' }, 'MQTT 用例'),
        ),
      ),
      h(
        'div',
        { className: 'tp-field' },
        h('label', { className: 'tp-field-label' }, '关联协议接口（可选）'),
        h(
          Select,
          {
            className: 'tp-select',
            value: interfaceId,
            onChange: (event: React.ChangeEvent<HTMLSelectElement>) => setInterfaceId(event.target.value),
            'aria-label': '关联协议接口',
          },
          h('option', { value: '' }, protocolIfaces.length > 0 ? '不关联协议接口' : '当前没有可用协议接口'),
          protocolIfaces.map((item) =>
            h('option', { key: item.id, value: item.id }, `${item.id} · ${item.name} · ${item.path}`),
          ),
        ),
        h(
          'div',
          { className: 'tp-hint' },
          protocolIfaces.length > 0
            ? '关联后可在「运行」时直接按该接口的协议定义真实执行。'
            : `当前工作区尚无 ${protocol === 'websocket' ? 'WebSocket' : 'MQTT'} 接口，可先保存协议用例并在后续关联。`,
        ),
      ),
      h(
        'div',
        { className: 'tp-field' },
        h('label', { className: 'tp-field-label' }, '用例步骤'),
        h('textarea', {
          className: 'tp-input',
          rows: 4,
          value: stepsText,
          onChange: (event: React.ChangeEvent<HTMLTextAreaElement>) => setStepsText(event.target.value),
          placeholder: '每行一个步骤，例如：\n建立连接并校验鉴权\n发送 subscribe 消息并校验响应',
          'aria-label': '协议用例步骤',
        }),
        h('div', { className: 'tp-hint' }, '每行一个步骤，至少填写一个步骤。'),
      ),
    )
  }

  /** 与 host 的 scenarioStepInput 上限一致（steps.max(30)）。 */

  /** 「测试用例」页：节点流列表 + 新建 / 编排 / 执行 / 查看结果。 */
  function ScenarioPage(props: { flowOnly?: boolean } = {}): JSX.Element {
    const flowOnly = Boolean(props.flowOnly)
    const list = useLoad<{ items: ScenarioRecord[] }>(() => call('/tp/api/scenarios?limit=100'), [])
    const interfaces = useLoad<{ items: ApiItem[] }>(() => call('/tp/api/interfaces?limit=1000'), [])
    const fixtures = useLoad<{ items: FixtureItem[] }>(() => call('/tp/api/fixtures'), [])
    const envs = useLoad<{ items: EnvItem[] }>(() => call('/tp/api/environments'), [])
    const runs = useLoad<{ items: ScenarioRunRecord[] }>(() => call('/tp/api/runs?kind=scenario&limit=100'), [])
    const cases = useLoad<{ items: Array<Record<string, any>> }>(() => call('/tp/api/cases?limit=1000'), [])
    const testpoints = useLoad<{ items: Array<Record<string, any>> }>(() => call('/tp/api/testpoints?limit=1000'), [])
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
    const [moduleFilter, setModuleFilter] = useState('all')
    const [flowEnvId, setFlowEnvId] = useState('')
    const [flowBatch, setFlowBatch] = useState<FlowBatchRun | null>(null)
    const [flowTargets, setFlowTargets] = useState<FlowBatchTarget[]>([])
    const [flowExpandedRunIds, setFlowExpandedRunIds] = useState<Record<string, boolean>>({})
    const [flowProgressOpen, setFlowProgressOpen] = useState(false)
    const [flowAiMode, setFlowAiMode] = useState<'inventory' | 'scenario' | null>(null)
    const [flowAiText, setFlowAiText] = useState('')
    const [flowAiBusy, setFlowAiBusy] = useState(false)
    const [flowSceneOpen, setFlowSceneOpen] = useState(false)
    const [flowSceneText, setFlowSceneText] = useState('')
    const [flowSceneBusy, setFlowSceneBusy] = useState(false)
    const [flowNotice, setFlowNotice] = useState<string | null>(null)
    const [flowBusy, setFlowBusy] = useState(false)
    const [error, setError] = useState<string | null>(null)
    /** 后台执行：本页会话内启动的 run 即时列表；服务端 active 运行在下方合并展示。 */
    const [bgRuns, setBgRuns] = useState<Record<string, ScenarioRunRecord>>({})
    const [bgNotice, setBgNotice] = useState<string | null>(null)
    /** 用例库：搜索、来源/类型/验证状态筛选与详情。 */
    const [caseQuery, setCaseQuery] = useState('')
    const [caseSource, setCaseSource] = useState<'all' | 'scenario' | 'interface' | 'manual'>('all')
    const [caseKind, setCaseKind] = useState<'all' | 'api' | 'web' | 'manual' | 'websocket' | 'mqtt'>('all')
    const [caseStatus, setCaseStatus] = useState<'all' | 'confirmed' | 'draft' | 'deprecated'>('all')
    const [caseVerify, setCaseVerify] = useState<'all' | 'verified' | 'pending' | 'disabled'>('all')
    const [caseDetailId, setCaseDetailId] = useState<string | null>(null)
    const [caseContext, setCaseContext] = useState<{ scenarioId?: string; interfaceId?: string; label: string } | null>(
      null,
    )
    const [caseBusy, setCaseBusy] = useState(false)
    const [caseError, setCaseError] = useState<string | null>(null)
    const [caseSelected, setCaseSelected] = useState<string[]>([])
    const [caseLinkTarget, setCaseLinkTarget] = useState<Record<string, any> | null>(null)
    const [caseLinkKind, setCaseLinkKind] = useState<'testpoint' | 'interface' | 'scenario'>('testpoint')
    const [caseLinkValue, setCaseLinkValue] = useState('')
    const [caseLinkNewTitle, setCaseLinkNewTitle] = useState('')
    const [caseLinkBusy, setCaseLinkBusy] = useState(false)
    const [caseLinkError, setCaseLinkError] = useState<string | null>(null)
    const [caseRunTarget, setCaseRunTarget] = useState<Record<string, any> | null>(null)
    const [protocolCaseOpen, setProtocolCaseOpen] = useState(false)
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
      setCaseStatus('all')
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
      if (flowOnly && moduleFilter !== 'all' && (item.module ?? '').trim() !== moduleFilter) return false
      if (keyword) {
        const hay = `${item.id} ${item.name} ${item.description ?? ''}`.toLowerCase()
        if (!hay.includes(keyword)) return false
      }
      return true
    })
    const pagedScenarios = usePaged(filteredItems)
    const flowModules = Array.from(
      new Set(items.map((item) => (item.module ?? '').trim()).filter((value) => value.length > 0)),
    ).sort((a, b) => a.localeCompare(b, 'zh-CN'))
    const flowConfirmed = items.filter((item) => item.status === 'confirmed')
    const flowRunnable = filteredItems.filter((item) => item.status === 'confirmed')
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
    const flowLinkedCases = new Set(
      caseItems.map((item) => (typeof item.scenarioId === 'string' ? item.scenarioId : '')).filter(Boolean),
    ).size
    const caseKeyword = caseQuery.trim().toLowerCase()
    const caseKindKey = (item: Record<string, any>): string =>
      item.protocol === 'websocket' || item.protocol === 'mqtt' ? item.protocol : String(item.kind ?? 'manual')
    const caseKindLabel = (item: Record<string, any>): string => {
      if (item.protocol === 'websocket') return 'WebSocket 用例'
      if (item.protocol === 'mqtt') return 'MQTT 用例'
      return item.kind === 'api' ? '接口用例' : item.kind === 'web' ? 'Web 用例' : '手工用例'
    }
    const caseStatusLabel = (item: Record<string, any>): string =>
      item.status === 'confirmed' ? '启用' : item.status === 'deprecated' ? '已停用' : '草稿'
    const caseVerifyLabel = (item: Record<string, any>): string => {
      if (item.status === 'deprecated') return '已停用'
      if (item.review === 'passed') return '已验证'
      if (item.review === 'rejected') return '评审不通过'
      return '待验证'
    }
    const caseStats = (() => {
      const total = caseItems.length
      const api = caseItems.filter((item) => item.kind === 'api').length
      const websocket = caseItems.filter((item) => item.protocol === 'websocket').length
      const mqtt = caseItems.filter((item) => item.protocol === 'mqtt').length
      const web = caseItems.filter((item) => item.kind === 'web').length
      const manual = total - api - web
      const verified = caseItems.filter((item) => item.status !== 'deprecated' && item.review === 'passed').length
      const pending = caseItems.filter((item) => item.status !== 'deprecated' && item.review !== 'passed').length
      const disabled = caseItems.filter((item) => item.status === 'deprecated').length
      const confirmed = caseItems.filter((item) => item.status === 'confirmed').length
      const draft = total - confirmed - disabled
      return { total, api, websocket, mqtt, web, manual, verified, pending, disabled, confirmed, draft }
    })()
    const reloadCaseLibrary = (): void => {
      cases.reload()
      testpoints.reload()
      interfaces.reload()
    }
    const selectCaseStat = (stat: 'total' | 'api' | 'web' | 'verified' | 'pending' | 'disabled'): void => {
      setCaseQuery('')
      setCaseSelected([])
      if (stat === 'total') {
        setCaseKind('all')
        setCaseStatus('all')
        setCaseVerify('all')
        setCaseSource('all')
        setCaseContext(null)
        return
      }
      if (stat === 'api') {
        setCaseKind('api')
        setCaseStatus('all')
        setCaseVerify('all')
        setCaseSource('all')
        setCaseContext(null)
        return
      }
      if (stat === 'web') {
        setCaseKind('web')
        setCaseStatus('all')
        setCaseVerify('all')
        setCaseSource('all')
        setCaseContext(null)
        return
      }
      setCaseKind('all')
      setCaseStatus('all')
      setCaseSource('all')
      setCaseContext(null)
      setCaseVerify(stat === 'disabled' ? 'disabled' : stat === 'verified' ? 'verified' : 'pending')
    }
    const filteredCases = caseItems.filter((item) => {
      if (caseContext?.scenarioId && item.scenarioId !== caseContext.scenarioId) return false
      if (caseContext?.interfaceId && item.interfaceId !== caseContext.interfaceId) return false
      if (caseSource === 'scenario' && !item.scenarioId) return false
      if (caseSource === 'interface' && !item.interfaceId) return false
      if (caseSource === 'manual' && (item.scenarioId || item.interfaceId)) return false
      if (caseKind !== 'all' && caseKindKey(item) !== caseKind) return false
      if (caseStatus !== 'all' && (item.status ?? 'draft') !== caseStatus) return false
      if (caseVerify === 'verified' && (item.status === 'deprecated' || item.review !== 'passed')) return false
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
    React.useEffect(() => {
      if (flowEnvId) return
      const envItems = envs.data?.items ?? []
      if (envItems.length === 0) return
      const preferred = envItems.find((item) => item.id === 'ENV-001') ?? envItems[0]
      if (preferred) setFlowEnvId(preferred.id)
    }, [envs.data, flowEnvId])
    React.useEffect(() => {
      const batch = flowBatch
      if (!batch || !isRunActive(batch.status)) return
      let cancelled = false
      const timer = window.setInterval(() => {
        void call<{ batch?: FlowBatchRun; targets?: FlowBatchTarget[] }>(
          `/tp/api/batch-runs/${encodeURIComponent(batch.id)}`,
        )
          .then((res) => {
            if (cancelled || !res.batch) return
            const next = res.batch
            setFlowBatch((prev) => (prev && prev.id === next.id ? { ...prev, ...next } : prev))
            if (Array.isArray(res.targets)) setFlowTargets(res.targets)
            if (!isRunActive(next.status)) {
              window.clearInterval(timer)
              list.reload()
              runs.reload()
              const notRun = (res.targets ?? []).filter((target) => target.status === 'not_run').length
              setFlowNotice(
                `批量执行已结束：通过 ${next.counts?.passed ?? 0} 条，失败 ${next.counts?.failed ?? 0} 条${
                  notRun > 0 ? `，未执行 ${notRun} 条` : ''
                }。`,
              )
            }
          })
          .catch(() => undefined)
      }, 1500)
      return () => {
        cancelled = true
        window.clearInterval(timer)
      }
    }, [flowBatch?.id, flowBatch?.status])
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
      kind: caseKindLabel(item),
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
          caseKindLabel(item),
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
    const openCaseLink = (item: Record<string, any>): void => {
      setCaseLinkTarget(item)
      setCaseLinkError(null)
      setCaseLinkNewTitle('')
      if (item.testPointId) {
        setCaseLinkKind('testpoint')
        setCaseLinkValue(String(item.testPointId))
      } else if (item.interfaceId) {
        setCaseLinkKind('interface')
        setCaseLinkValue(String(item.interfaceId))
      } else if (item.scenarioId) {
        setCaseLinkKind('scenario')
        setCaseLinkValue(String(item.scenarioId))
      } else {
        setCaseLinkKind('testpoint')
        setCaseLinkValue('')
      }
    }
    const submitCaseLink = async (unlink = false): Promise<void> => {
      const target = caseLinkTarget
      if (!target) return
      setCaseLinkBusy(true)
      setCaseLinkError(null)
      try {
        if (unlink) {
          const field =
            caseLinkKind === 'testpoint' ? 'testPointId' : caseLinkKind === 'interface' ? 'interfaceId' : 'scenarioId'
          await call(`/tp/api/cases/${encodeURIComponent(String(target.id))}`, {
            method: 'PATCH',
            body: JSON.stringify({ [field]: null }),
          })
          setBgNotice('已解除关联')
        } else if (caseLinkKind === 'testpoint') {
          let pointId = caseLinkValue
          if (pointId === '__new__') {
            const newTitle = caseLinkNewTitle.trim()
            if (!newTitle) {
              setCaseLinkError('请输入新建测试点标题')
              setCaseLinkBusy(false)
              return
            }
            const created = await call<{ item: Record<string, any> }>('/tp/api/testpoints', {
              method: 'POST',
              body: JSON.stringify({ title: newTitle, category: 'functional', priority: 'P2' }),
            })
            pointId = String(created.item.id)
          }
          if (!pointId) {
            setCaseLinkError('请选择要关联的测试点，或选择新建测试点')
            setCaseLinkBusy(false)
            return
          }
          await call(`/tp/api/cases/${encodeURIComponent(String(target.id))}`, {
            method: 'PATCH',
            body: JSON.stringify({ testPointId: pointId }),
          })
          setBgNotice(`已关联测试点 ${pointId}`)
        } else if (caseLinkKind === 'interface') {
          if (!caseLinkValue) {
            setCaseLinkError('请选择要关联的接口')
            setCaseLinkBusy(false)
            return
          }
          await call(`/tp/api/cases/${encodeURIComponent(String(target.id))}`, {
            method: 'PATCH',
            body: JSON.stringify({ interfaceId: caseLinkValue, scenarioId: null, kind: 'api' }),
          })
          setBgNotice(`已关联接口 ${caseLinkValue}`)
        } else {
          if (!caseLinkValue) {
            setCaseLinkError('请选择要关联的节点流')
            setCaseLinkBusy(false)
            return
          }
          await call(`/tp/api/cases/${encodeURIComponent(String(target.id))}`, {
            method: 'PATCH',
            body: JSON.stringify({ scenarioId: caseLinkValue, interfaceId: null, kind: 'api' }),
          })
          setBgNotice(`已关联节点流 ${caseLinkValue}`)
        }
        reloadCaseLibrary()
        setCaseLinkTarget(null)
      } catch (err) {
        setCaseLinkError(toErrorMessage(err))
      } finally {
        setCaseLinkBusy(false)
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
    const copyScenario = async (scenario: ScenarioRecord): Promise<void> => {
      setError(null)
      try {
        const created = await call<{ item: ScenarioRecord }>(
          `/tp/api/scenarios/${encodeURIComponent(scenario.id)}/copy`,
          { method: 'POST' },
        )
        showToast.success(`已复制为流程 ${created.item.id}`)
        reloadAll()
      } catch (err) {
        setError(toErrorMessage(err))
      }
    }
    const removeScenario = async (scenario: ScenarioRecord): Promise<void> => {
      const ok = await confirmDialog(`确认删除业务流程「${scenario.name}」吗？删除后不可恢复。`, {
        title: '删除业务流程',
        confirmLabel: '确认删除',
        danger: true,
      })
      if (!ok) return
      setError(null)
      try {
        await call(`/tp/api/scenarios/${encodeURIComponent(scenario.id)}`, { method: 'DELETE' })
        showToast.success(`已删除流程 ${scenario.id}`)
        if (resultId === scenario.id) setResultId(null)
        reloadAll()
      } catch (err) {
        setError(toErrorMessage(err))
      }
    }
    const runAllScenarios = async (): Promise<void> => {
      if (!flowEnvId) {
        setError('请选择批量运行环境')
        return
      }
      const scenarioIds = flowRunnable.map((item) => item.id)
      if (scenarioIds.length === 0) {
        setError('没有可运行的已确认业务流程；请先完成编排并在列表确认流程。')
        return
      }
      setFlowBusy(true)
      setError(null)
      try {
        const res = await call<{ batchRun: FlowBatchRun | null }>('/tp/api/scenarios/run-all', {
          method: 'POST',
          body: JSON.stringify({ environmentId: flowEnvId, scenarioIds }),
        })
        if (res.batchRun) {
          setFlowBatch(res.batchRun)
          const planned =
            res.batchRun.targets ??
            scenarioIds.map((id) => ({
              id,
              title: flowRunnable.find((item) => item.id === id)?.name ?? id,
              kind: 'scenario',
            }))
          setFlowTargets(
            planned.map((target) => ({
              ...target,
              status: target.id === res.batchRun?.currentTargetId ? 'running' : 'pending',
              runId: null,
              stepSummary: null,
              steps: [],
              error: null,
            })),
          )
          setFlowExpandedRunIds({})
        }
        setFlowNotice(`已启动批量执行：共 ${scenarioIds.length} 条业务流程。`)
      } catch (err) {
        setError(toErrorMessage(err))
      } finally {
        setFlowBusy(false)
      }
    }
    const openFlowAi = async (mode: 'inventory' | 'scenario'): Promise<void> => {
      setError(null)
      const task =
        mode === 'inventory'
          ? await buildFlowInventoryAiTask({
              modules: flowModules,
              interfaceCount: interfaces.data?.items?.length ?? 0,
              scenarioCount: items.length,
            })
          : await buildFlowScenarioAiTask({ modules: flowModules, scenarioNames: items.map((item) => item.name) })
      setFlowAiMode(mode)
      setFlowAiText(task.instruction)
    }
    const submitFlowAi = async (): Promise<void> => {
      const mode = flowAiMode
      const instruction = flowAiText.trim()
      if (!mode) return
      if (!instruction) {
        setError('请输入要发送给 AI 的提示词')
        return
      }
      setFlowAiBusy(true)
      setError(null)
      try {
        const base =
          mode === 'inventory'
            ? await buildFlowInventoryAiTask({
                modules: flowModules,
                interfaceCount: interfaces.data?.items?.length ?? 0,
                scenarioCount: items.length,
              })
            : await buildFlowScenarioAiTask({ modules: flowModules, scenarioNames: items.map((item) => item.name) })
        const sessionId = await startTestModeAiTask({ ...base, instruction })
        setFlowAiMode(null)
        setFlowNotice(
          `已开启测试模式 AI 会话并发送提示词${sessionId ? `（${sessionId}）` : ''}；完成后点击刷新查看业务流程草稿。`,
        )
        showToast.success('已开启测试模式 AI 会话并发送提示词')
      } catch (err) {
        setError(toErrorMessage(err))
      } finally {
        setFlowAiBusy(false)
      }
    }
    const submitFlowSceneGenerate = async (): Promise<void> => {
      const scenarioText = flowSceneText.trim()
      if (!scenarioText) {
        setError('请输入测试场景')
        return
      }
      setFlowSceneBusy(true)
      setError(null)
      try {
        const [match, inventory] = await Promise.all([
          call<ScenarioMatchResult>('/tp/api/scenarios/match', {
            method: 'POST',
            body: JSON.stringify({ text: scenarioText }),
          }),
          call<ScenarioInventory>('/tp/api/scenarios/inventory'),
        ])
        const task = await buildScenarioFlowGenerateAiTask({ scenario: scenarioText, match, inventory })
        const sessionId = await startTestModeAiTask(task)
        setFlowSceneOpen(false)
        setFlowSceneText('')
        setFlowNotice(
          `已开启测试模式 AI 会话并发送场景生成提示词${sessionId ? `（${sessionId}）` : ''}；完成后点击刷新查看业务流程与用例草稿。`,
        )
        showToast.success('已开启测试模式 AI 会话并发送场景生成提示词')
      } catch (err) {
        setError(toErrorMessage(err))
      } finally {
        setFlowSceneBusy(false)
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

    const flowBatchSummary = (() => {
      const counted = flowTargets.length > 0
      const count = (status: string): number => flowTargets.filter((target) => target.status === status).length
      const passed = counted ? count('passed') : (flowBatch?.counts?.passed ?? 0)
      const failed = counted ? count('failed') + count('error') : (flowBatch?.counts?.failed ?? 0)
      const canceled = counted ? count('canceled') : (flowBatch?.counts?.canceled ?? 0)
      const interrupted = counted ? count('interrupted') : (flowBatch?.counts?.interrupted ?? 0)
      const pending = counted ? count('pending') : 0
      const running = counted ? count('running') : 0
      const notRun = counted ? count('not_run') : 0
      const total = counted ? flowTargets.length : (flowBatch?.counts?.total ?? 0)
      const done = passed + failed + canceled + interrupted + notRun
      return {
        counted,
        passed,
        failed,
        canceled,
        interrupted,
        pending,
        running,
        notRun,
        total,
        percent: total > 0 ? Math.min(100, Math.round((done / total) * 100)) : 0,
      }
    })()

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
      flowOnly
        ? null
        : h(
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
                h(
                  'button',
                  { className: 'tp-btn', type: 'button', onClick: () => setProtocolCaseOpen(true) },
                  '新建协议用例',
                ),
                h('button', { className: 'tp-btn', type: 'button', onClick: reloadCaseLibrary }, '重新读取'),
              ),
            ),
            h(
              'div',
              { className: 'tp-kpis' },
              h(
                'button',
                {
                  type: 'button',
                  className: 'tp-card tp-stat-btn',
                  'data-testid': 'case-stat-total',
                  'aria-pressed': caseKind === 'all' && caseStatus === 'all' && caseVerify === 'all' && !caseContext,
                  onClick: () => selectCaseStat('total'),
                },
                h('h3', null, '用例总数'),
                h('div', { className: 'tp-num' }, String(caseStats.total)),
                h('div', { className: 'tp-hint' }, `启用 ${caseStats.confirmed} · 草稿 ${caseStats.draft}`),
              ),
              h(
                'button',
                {
                  type: 'button',
                  className: 'tp-card tp-stat-btn',
                  'data-testid': 'case-stat-api',
                  'aria-pressed': caseKind === 'api' && caseStatus === 'all' && caseVerify === 'all' && !caseContext,
                  onClick: () => selectCaseStat('api'),
                },
                h('h3', null, '接口用例'),
                h('div', { className: 'tp-num' }, String(caseStats.api)),
                h('div', { className: 'tp-hint' }, `WebSocket ${caseStats.websocket} · MQTT ${caseStats.mqtt}`),
              ),
              h(
                'button',
                {
                  type: 'button',
                  className: 'tp-card tp-stat-btn',
                  'data-testid': 'case-stat-web',
                  'aria-pressed': caseKind === 'web' && caseStatus === 'all' && caseVerify === 'all' && !caseContext,
                  onClick: () => selectCaseStat('web'),
                },
                h('h3', null, 'Web 用例'),
                h('div', { className: 'tp-num' }, String(caseStats.web)),
                h('div', { className: 'tp-hint' }, `手工用例 ${caseStats.manual}`),
              ),
              h(
                'button',
                {
                  type: 'button',
                  className: 'tp-card tp-stat-btn',
                  'data-testid': 'case-stat-verified',
                  'aria-pressed': caseVerify === 'verified' && !caseContext,
                  onClick: () => selectCaseStat('verified'),
                },
                h('h3', null, '已验证'),
                h('div', { className: 'tp-num' }, String(caseStats.verified)),
                h('div', { className: 'tp-hint' }, '评审通过且未停用'),
              ),
              h(
                'button',
                {
                  type: 'button',
                  className: 'tp-card tp-stat-btn',
                  'data-testid': 'case-stat-pending',
                  'aria-pressed': caseVerify === 'pending' && !caseContext,
                  onClick: () => selectCaseStat('pending'),
                },
                h('h3', null, '待验证'),
                h('div', { className: 'tp-num' }, String(caseStats.pending)),
                h('div', { className: 'tp-hint' }, '含草稿与评审不通过'),
              ),
              h(
                'button',
                {
                  type: 'button',
                  className: 'tp-card tp-stat-btn',
                  'data-testid': 'case-stat-disabled',
                  'aria-pressed': caseVerify === 'disabled' && !caseContext,
                  onClick: () => selectCaseStat('disabled'),
                },
                h('h3', null, '已停用'),
                h('div', { className: 'tp-num' }, String(caseStats.disabled)),
                h('div', { className: 'tp-hint' }, '停用后不提供执行'),
              ),
            ),
            h(
              FilterBar,
              {
                activeCount: [
                  caseQuery,
                  caseSource !== 'all' ? caseSource : '',
                  caseKind !== 'all' ? caseKind : '',
                  caseStatus !== 'all' ? caseStatus : '',
                  caseVerify !== 'all' ? caseVerify : '',
                  caseContext ? 'context' : '',
                ].filter(Boolean).length,
                onReset: () => {
                  setCaseQuery('')
                  setCaseSource('all')
                  setCaseKind('all')
                  setCaseStatus('all')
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
                    setCaseKind(event.target.value as 'all' | 'api' | 'web' | 'manual' | 'websocket' | 'mqtt'),
                  'aria-label': '按用例类型筛选',
                },
                h('option', { value: 'all' }, '全部用例类型'),
                h('option', { value: 'api' }, '接口用例'),
                h('option', { value: 'websocket' }, 'WebSocket 用例'),
                h('option', { value: 'mqtt' }, 'MQTT 用例'),
                h('option', { value: 'web' }, 'Web 用例'),
                h('option', { value: 'manual' }, '手工用例'),
              ),
              h(
                Select,
                {
                  className: 'tp-select',
                  value: caseStatus,
                  onChange: (event: React.ChangeEvent<HTMLSelectElement>) =>
                    setCaseStatus(event.target.value as 'all' | 'confirmed' | 'draft' | 'deprecated'),
                  'aria-label': '按启用状态筛选',
                },
                h('option', { value: 'all' }, '全部启用状态'),
                h('option', { value: 'confirmed' }, '启用'),
                h('option', { value: 'draft' }, '草稿'),
                h('option', { value: 'deprecated' }, '已停用'),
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
                {
                  className: 'tp-btn tp-btn-sm',
                  type: 'button',
                  disabled: caseBusy,
                  onClick: () => exportCasesCsv(true),
                },
                '仅导出选中',
              ),
            ),
            cases.loading && caseItems.length === 0
              ? h(Empty, { text: '加载中…' })
              : caseItems.length === 0
                ? h(Empty, {
                    text: '暂无测试用例',
                    hint: '可通过接口详情「生成用例」或节点流「按场景生成用例」生成草稿。',
                  })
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
                              h('td', { className: 'tp-nowrap' }, caseKindLabel(item)),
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
                                    item.status === 'confirmed' && (item.interfaceId || item.scenarioId)
                                      ? {
                                          label: '运行',
                                          disabled: caseBusy,
                                          onClick: () => setCaseRunTarget(item),
                                        }
                                      : null,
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
                                    {
                                      label: '关联',
                                      disabled: caseBusy,
                                      onClick: () => openCaseLink(item),
                                    },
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
      !flowOnly && caseDetail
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
                  h(
                    'button',
                    {
                      type: 'button',
                      className: 'tp-btn',
                      disabled: caseBusy,
                      onClick: () => openCaseLink(caseDetail),
                    },
                    '关联',
                  ),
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
                  caseDetail.status === 'confirmed' && (caseDetail.interfaceId || caseDetail.scenarioId)
                    ? h(
                        'button',
                        {
                          type: 'button',
                          className: 'tp-btn tp-btn-primary',
                          disabled: caseBusy,
                          onClick: () => setCaseRunTarget(caseDetail),
                        },
                        '运行',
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
              h(Kv, { label: '类型' }, caseKindLabel(caseDetail)),
              h(
                Kv,
                { label: '关联对象' },
                caseDetail.scenarioId
                  ? `节点流 ${String(caseDetail.scenarioId)} · ${scenarioNameMap.get(caseDetail.scenarioId) ?? caseDetail.scenarioId}`
                  : caseDetail.interfaceId
                    ? `接口 ${String(caseDetail.interfaceId)} · ${apiMap.get(caseDetail.interfaceId)?.name ?? caseDetail.interfaceId}`
                    : '未关联接口或节点流',
              ),
              h(
                Kv,
                { label: '关联测试点' },
                caseDetail.testPointId
                  ? `${String(caseDetail.testPointId)} · ${
                      (testpoints.data?.items ?? []).find((point) => point.id === caseDetail.testPointId)?.title ??
                      caseDetail.testPointId
                    }`
                  : '未关联测试点',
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
      flowOnly
        ? h(
            React.Fragment,
            null,
            h(
              'div',
              { className: 'tp-row tp-flex-between tp-flex-wrap tp-gap-2' },
              h(
                'div',
                null,
                h('h2', { style: { margin: 0 } }, '业务流程'),
                h(
                  'span',
                  { className: 'tp-hint' },
                  '将多个接口编排为可运行、可复用的业务流程；支持模块筛选、批量运行与 AI 草稿生成。',
                ),
              ),
              h(
                'div',
                { className: 'tp-row tp-gap-2 tp-flex-wrap' },
                h('button', { className: 'tp-btn', onClick: reloadAll }, '刷新'),
                h(
                  'button',
                  {
                    className: 'tp-btn',
                    onClick: () => {
                      setError(null)
                      setFlowSceneOpen(true)
                    },
                  },
                  '场景生成',
                ),
                h('button', { className: 'tp-btn', onClick: () => void openFlowAi('inventory') }, 'AI 盘点业务流程'),
                h('button', { className: 'tp-btn', onClick: () => void openFlowAi('scenario') }, 'AI 生成测试场景'),
                h(
                  'button',
                  { className: 'tp-btn tp-btn-primary', onClick: () => setEditor({ mode: 'create' }) },
                  '新建流程',
                ),
              ),
            ),
            h(
              'div',
              { className: 'tp-row tp-gap-2 tp-flex-wrap tp-items-center' },
              h('span', { className: 'tp-hint' }, '批量运行环境'),
              h(
                Select,
                {
                  className: 'tp-select',
                  value: flowEnvId,
                  'aria-label': '批量运行环境',
                  onChange: (event: React.ChangeEvent<HTMLSelectElement>) => setFlowEnvId(event.target.value),
                },
                h('option', { value: '' }, '选择环境…'),
                (envs.data?.items ?? []).map((env) => h('option', { key: env.id, value: env.id }, env.name)),
              ),
              h(
                'button',
                {
                  className: 'tp-btn',
                  disabled: flowBusy || !flowEnvId || flowRunnable.length === 0,
                  title: flowRunnable.length === 0 ? '当前筛选下没有已确认流程' : undefined,
                  onClick: () => void runAllScenarios(),
                },
                flowBusy ? '批量运行中…' : `批量运行（${flowRunnable.length}）`,
              ),
              flowBatch
                ? h(
                    'button',
                    { className: 'tp-btn', onClick: () => setFlowProgressOpen(true) },
                    `查看批量进度（${flowBatch.counts?.total ?? 0}）`,
                  )
                : null,
            ),
            flowNotice ? h('div', { className: 'tp-run-live-notice' }, flowNotice) : null,
            h(
              'div',
              { className: 'tp-kpis' },
              h(StatCard, { label: '业务流程', value: items.length }),
              h(StatCard, { label: '已配置', value: flowConfirmed.length }),
              h(StatCard, { label: '待配置', value: items.length - flowConfirmed.length }),
              h(StatCard, { label: '关联用例', value: flowLinkedCases }),
            ),
          )
        : h(
            React.Fragment,
            null,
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
      flowOnly
        ? null
        : h(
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
                                h(
                                  'div',
                                  { className: 'tp-row-title-text tp-fw-500', title: scenario.name },
                                  scenario.name,
                                ),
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
                                      (scenario as ScenarioRecord & { syncStatus?: string }).syncStatus ===
                                        'pending_sync'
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
                                  (scenario as ScenarioRecord & { syncStatus?: string }).syncStatus ===
                                    'pending_sync' ||
                                  (scenario as ScenarioRecord & { syncStatus?: string }).syncStatus ===
                                    'upstream_warning'
                                    ? {
                                        label: 'AI 对比更新',
                                        onClick: () => {
                                          void buildScriptSyncAiTask(call, 'scenario', {
                                            id: scenario.id,
                                            name: scenario.name,
                                            syncStatus: (scenario as ScenarioRecord & { syncStatus?: string })
                                              .syncStatus,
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
      flowOnly
        ? h(
            'div',
            { className: 'tp-panel' },
            h(
              'div',
              { className: 'tp-panel-head tp-flex-wrap tp-gap-2' },
              h(
                'h3',
                null,
                `业务流程（${filteredItems.length}${filteredItems.length !== items.length ? ` / ${items.length}` : ''}）`,
              ),
              h('button', { className: 'tp-btn', onClick: reloadAll }, '刷新'),
            ),
            h(
              FilterBar,
              {
                activeCount: [
                  query,
                  statusFilter !== 'all' ? statusFilter : '',
                  moduleFilter !== 'all' ? moduleFilter : '',
                ].filter(Boolean).length,
                onReset: () => {
                  setQuery('')
                  setStatusFilter('all')
                  setModuleFilter('all')
                },
              },
              h('input', {
                className: 'tp-input tp-filter-search',
                value: query,
                onChange: (event: React.ChangeEvent<HTMLInputElement>) => setQuery(event.target.value),
                placeholder: '搜索业务流程名称或说明…',
                'aria-label': '搜索业务流程',
              }),
              h(
                Select,
                {
                  value: statusFilter,
                  onChange: (event: React.ChangeEvent<HTMLSelectElement>) =>
                    setStatusFilter(event.target.value as 'all' | 'confirmed' | 'draft'),
                  'aria-label': '筛选业务流程状态',
                },
                h('option', { value: 'all' }, '全部状态'),
                h('option', { value: 'confirmed' }, '已配置'),
                h('option', { value: 'draft' }, '待配置'),
              ),
              h(
                Select,
                {
                  value: moduleFilter,
                  onChange: (event: React.ChangeEvent<HTMLSelectElement>) => setModuleFilter(event.target.value),
                  'aria-label': '筛选业务流程模块',
                },
                h('option', { value: 'all' }, '全部模块'),
                flowModules.map((moduleName) => h('option', { key: moduleName, value: moduleName }, moduleName)),
              ),
            ),
            flowBatch
              ? h(
                  'div',
                  { className: 'tp-run-live-notice tp-flex-row tp-gap-2 tp-flex-wrap' },
                  h(Badge, { status: flowBatch.status }),
                  h(
                    'span',
                    null,
                    `批量执行：通过 ${flowBatch.counts?.passed ?? 0} / 共 ${flowBatch.counts?.total ?? 0}，失败 ${
                      flowBatch.counts?.failed ?? 0
                    }${flowBatch.currentTitle ? ` · 当前 ${flowBatch.currentTitle}` : ''}`,
                  ),
                )
              : null,
            list.loading && items.length === 0
              ? h(Empty, { text: '加载中…' })
              : items.length === 0
                ? h(Empty, {
                    text: '暂无业务流程',
                    hint: '点击「新建流程」编排第一个业务流程，或使用 AI 盘点现有接口资产。',
                  })
                : filteredItems.length === 0
                  ? h(Empty, { text: '暂无匹配的业务流程', hint: '请调整搜索词、状态或模块筛选。' })
                  : h(
                      TableFrame,
                      {
                        className: 'tp-table',
                        tableId: 'api-flow-list',
                        columns: [
                          { label: '流程名称', width: '30%', align: 'left', narrow: 'primary' },
                          { label: '接口节点', width: '10%', align: 'right', compact: true, narrow: 'secondary' },
                          { label: '配置状态', width: '13%', align: 'center', compact: true, narrow: 'badge' },
                          {
                            label: '公共夹具',
                            width: '18%',
                            align: 'left',
                            optional: true,
                            compact: true,
                            narrow: 'hidden',
                          },
                          { label: '用例数', width: '10%', align: 'right', compact: true, narrow: 'hidden' },
                          { label: '操作', width: '19%', align: 'center' },
                        ],
                      },
                      h(
                        'tbody',
                        null,
                        pagedScenarios.items.map((scenario) => {
                          const latest = latestByScenario.get(scenario.id)
                          const fixture = scenario.fixtureId ? fixtureMap.get(scenario.fixtureId) : null
                          const moduleName = (scenario.module ?? '').trim()
                          const linkedCases = caseItems.filter((item) => item.scenarioId === scenario.id).length
                          return h(
                            'tr',
                            { key: scenario.id },
                            h(
                              'td',
                              null,
                              h(
                                'div',
                                { className: 'tp-row-title-wrap' },
                                h(
                                  'div',
                                  { className: 'tp-row-title-text tp-fw-500', title: scenario.name },
                                  scenario.name,
                                ),
                                moduleName ? h('span', { className: 'tp-pill tp-pill-gray' }, moduleName) : null,
                                scenario.description ? h('div', { className: 'tp-hint' }, scenario.description) : null,
                                h(
                                  'div',
                                  { className: 'tp-hint tp-mono' },
                                  `${scenario.id} · ${scenario.steps.length} 步`,
                                ),
                              ),
                            ),
                            h('td', { className: 'tp-hint tp-mono' }, scenario.steps.length),
                            h(
                              'td',
                              null,
                              h(
                                'span',
                                {
                                  className:
                                    scenario.status === 'confirmed'
                                      ? 'tp-badge tp-badge-confirmed'
                                      : 'tp-badge tp-badge-draft',
                                },
                                scenario.status === 'confirmed' ? '已配置' : '待配置',
                              ),
                            ),
                            h('td', null, fixture ? `${fixture.id} ${fixture.name}` : '—'),
                            h('td', { className: 'tp-hint' }, linkedCases),
                            h(
                              'td',
                              { className: 'tp-table-actions' },
                              h(RowActions, {
                                direct: [
                                  { label: '运行', onClick: () => setExecuteTarget(scenario) },
                                  {
                                    label: '详情',
                                    onClick: () => setEditor({ mode: 'edit', id: scenario.id }),
                                  },
                                ],
                                overflow: [
                                  {
                                    label: '打开编排',
                                    onClick: () => setEditor({ mode: 'edit', id: scenario.id }),
                                  },
                                  scenario.status === 'draft'
                                    ? { label: '确认流程', onClick: () => void confirmScenario(scenario) }
                                    : null,
                                  { label: '复制流程', onClick: () => void copyScenario(scenario) },
                                  { label: '删除流程', danger: true, onClick: () => void removeScenario(scenario) },
                                  latest ? { label: '查看结果', onClick: () => setResultId(scenario.id) } : null,
                                ],
                              }),
                            ),
                          )
                        }),
                      ),
                    ),
            h(Pager, {
              page: pagedScenarios.page,
              total: filteredItems.length,
              onPage: pagedScenarios.setPage,
            }),
          )
        : null,
      editor
        ? h(ScenarioEditor, {
            scenarioId: editor.mode === 'edit' ? editor.id : null,
            onClose: () => setEditor(null),
            onChanged: reloadAll,
            onGenerateCases: (scenarioId: string, scenarioName: string) => {
              setEditor(null)
              setGenerateTargetId(scenarioId)
              setGenerateOpen(true)
              showToast.success(`已保存流程「${scenarioName}」，请生成配套用例`)
            },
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
      caseLinkTarget
        ? h(
            Drawer,
            {
              title: '关联资源',
              subtitle: `${String(caseLinkTarget.id)} · ${String(caseLinkTarget.title)}`,
              backdropDismiss: true,
              onClose: () => setCaseLinkTarget(null),
              footer: h(
                'div',
                { className: 'tp-drawer-foot-split' },
                h('span', { className: 'tp-hint' }, '关联接口/节点流后可直接运行用例'),
                h(
                  'div',
                  { className: 'tp-drawer-foot-group' },
                  h(
                    'button',
                    {
                      type: 'button',
                      className: 'tp-btn',
                      disabled: caseLinkBusy,
                      onClick: () => setCaseLinkTarget(null),
                    },
                    '取消',
                  ),
                  h(
                    'button',
                    {
                      type: 'button',
                      className: 'tp-btn',
                      disabled: caseLinkBusy || !caseLinkValue,
                      onClick: () => {
                        void submitCaseLink(true)
                      },
                    },
                    '解除当前关联',
                  ),
                  h(
                    'button',
                    {
                      type: 'button',
                      className: 'tp-btn tp-btn-primary',
                      disabled: caseLinkBusy,
                      onClick: () => {
                        void submitCaseLink(false)
                      },
                    },
                    caseLinkBusy ? '保存中…' : '保存关联',
                  ),
                ),
              ),
            },
            h(ErrorBanner, { error: caseLinkError }),
            h(
              'div',
              { className: 'tp-field' },
              h('label', { className: 'tp-field-label' }, '关联类型'),
              h(
                Select,
                {
                  className: 'tp-select',
                  value: caseLinkKind,
                  onChange: (event: React.ChangeEvent<HTMLSelectElement>) => {
                    setCaseLinkKind(event.target.value as 'testpoint' | 'interface' | 'scenario')
                    setCaseLinkValue('')
                    setCaseLinkNewTitle('')
                  },
                  'aria-label': '关联类型',
                },
                h('option', { value: 'testpoint' }, '测试点'),
                h('option', { value: 'interface' }, '接口'),
                h('option', { value: 'scenario' }, '节点流'),
              ),
            ),
            caseLinkKind === 'testpoint'
              ? h(
                  React.Fragment,
                  null,
                  h(
                    'div',
                    { className: 'tp-field' },
                    h('label', { className: 'tp-field-label' }, '测试点'),
                    h(
                      Select,
                      {
                        className: 'tp-select',
                        value: caseLinkValue,
                        onChange: (event: React.ChangeEvent<HTMLSelectElement>) => setCaseLinkValue(event.target.value),
                        'aria-label': '选择关联测试点',
                      },
                      h('option', { value: '' }, '选择测试点…'),
                      (testpoints.data?.items ?? []).map((point) =>
                        h('option', { key: point.id, value: point.id }, `${String(point.id)} · ${String(point.title)}`),
                      ),
                      h('option', { value: '__new__' }, '＋ 新建测试点…'),
                    ),
                  ),
                  caseLinkValue === '__new__'
                    ? h(
                        'div',
                        { className: 'tp-field' },
                        h('label', { className: 'tp-field-label' }, '新建测试点标题'),
                        h('input', {
                          className: 'tp-input',
                          value: caseLinkNewTitle,
                          onChange: (event: React.ChangeEvent<HTMLInputElement>) =>
                            setCaseLinkNewTitle(event.target.value),
                          placeholder: '例如：商品下单幂等校验',
                          'aria-label': '新建测试点标题',
                        }),
                        h('div', { className: 'tp-hint' }, '新建测试点为草稿，并立即关联到当前用例。'),
                      )
                    : null,
                )
              : caseLinkKind === 'interface'
                ? h(
                    'div',
                    { className: 'tp-field' },
                    h('label', { className: 'tp-field-label' }, '接口'),
                    h(
                      Select,
                      {
                        className: 'tp-select',
                        value: caseLinkValue,
                        onChange: (event: React.ChangeEvent<HTMLSelectElement>) => setCaseLinkValue(event.target.value),
                        'aria-label': '选择关联接口',
                      },
                      h('option', { value: '' }, '选择接口…'),
                      (interfaces.data?.items ?? []).map((iface) =>
                        h('option', { key: iface.id, value: iface.id }, `${iface.id} · ${iface.name} · ${iface.path}`),
                      ),
                    ),
                  )
                : h(
                    'div',
                    { className: 'tp-field' },
                    h('label', { className: 'tp-field-label' }, '节点流'),
                    h(
                      Select,
                      {
                        className: 'tp-select',
                        value: caseLinkValue,
                        onChange: (event: React.ChangeEvent<HTMLSelectElement>) => setCaseLinkValue(event.target.value),
                        'aria-label': '选择关联节点流',
                      },
                      h('option', { value: '' }, '选择节点流…'),
                      items.map((scenarioItem) =>
                        h(
                          'option',
                          { key: scenarioItem.id, value: scenarioItem.id },
                          `${scenarioItem.id} · ${scenarioItem.name}`,
                        ),
                      ),
                    ),
                  ),
            h(
              'div',
              { className: 'tp-hint' },
              caseLinkKind === 'testpoint'
                ? '同一用例只保留一个测试点关联；选择其他测试点会替换当前关联。'
                : caseLinkKind === 'interface'
                  ? '关联接口会把用例类型调整为接口用例，并清空节点流关联。'
                  : '关联节点流会把用例类型调整为接口用例，并清空接口关联。',
            ),
          )
        : null,
      caseRunTarget
        ? h(CaseRunDrawer, {
            item: caseRunTarget,
            envs: envs.data?.items ?? [],
            onClose: () => setCaseRunTarget(null),
            onRan: () => {
              reloadCaseLibrary()
              if (caseRunTarget.id === caseDetailId || !caseDetailId) setBgNotice('用例执行已完成')
            },
          })
        : null,
      protocolCaseOpen
        ? h(NewProtocolCaseDrawer, {
            interfaces: interfaces.data?.items ?? [],
            onClose: () => setProtocolCaseOpen(false),
            onCreated: (id) => {
              setProtocolCaseOpen(false)
              reloadCaseLibrary()
              setBgNotice(`已新建协议用例 ${id}`)
              setCaseDetailId(id)
            },
          })
        : null,
      flowProgressOpen && flowBatch
        ? h(Modal, {
            title: '业务流程批量执行进度',
            description: `批次 ${flowBatch.id}；后台串行执行，关闭本弹窗不会中断任务。`,
            wide: true,
            onClose: () => setFlowProgressOpen(false),
            footer: h(
              React.Fragment,
              null,
              h(
                'button',
                {
                  type: 'button',
                  className: 'tp-btn',
                  onClick: () => {
                    setFlowProgressOpen(false)
                    navigateWorkbench('api', 'reports')
                  },
                },
                '查看测试报告',
              ),
              h(
                'button',
                {
                  type: 'button',
                  className: 'tp-btn',
                  onClick: () => {
                    setFlowProgressOpen(false)
                    navigateWorkbench('api', 'coverage')
                  },
                },
                '查看接口覆盖率',
              ),
              h('button', { type: 'button', className: 'tp-btn', onClick: () => setFlowProgressOpen(false) }, '关闭'),
            ),
            children: h(
              'div',
              { className: 'tp-stack' },
              h(
                'div',
                { className: 'tp-row tp-gap-2 tp-items-center' },
                h(Badge, { status: flowBatch.status }),
                h(
                  'span',
                  { 'data-testid': 'flow-batch-summary' },
                  `通过 ${flowBatch.counts?.passed ?? 0} / 共 ${flowBatch.counts?.total ?? 0}，失败 ${
                    flowBatch.counts?.failed ?? 0
                  }，取消 ${flowBatch.counts?.canceled ?? 0}，中断 ${flowBatch.counts?.interrupted ?? 0}`,
                ),
              ),
              flowBatch.currentTitle ? h('div', { className: 'tp-hint' }, `当前执行：${flowBatch.currentTitle}`) : null,
              flowBatch.error ? h('div', { className: 'tp-alert-bar', role: 'alert' }, flowBatch.error) : null,
              h(
                'div',
                { className: 'tp-progress' },
                h('div', {
                  className: 'tp-progress-fill',
                  style: {
                    width: `${flowBatchSummary.percent}%`,
                  },
                }),
              ),
              h(
                'div',
                { className: 'tp-row tp-gap-2 tp-flex-wrap', 'data-testid': 'flow-batch-target-summary' },
                h('span', null, `流程 ${flowBatchSummary.total}`),
                h('span', null, `成功 ${flowBatchSummary.passed}`),
                h('span', null, `失败 ${flowBatchSummary.failed}`),
                h('span', null, `未执行 ${flowBatchSummary.notRun}`),
                flowBatchSummary.pending > 0 ? h('span', null, `待执行 ${flowBatchSummary.pending}`) : null,
                flowBatchSummary.running > 0 ? h('span', null, `执行中 ${flowBatchSummary.running}`) : null,
                flowBatchSummary.canceled > 0 ? h('span', null, `已取消 ${flowBatchSummary.canceled}`) : null,
                flowBatchSummary.interrupted > 0 ? h('span', null, `已中断 ${flowBatchSummary.interrupted}`) : null,
              ),
              h(
                'div',
                { className: 'tp-hint' },
                '运行期间每 1.5 秒刷新；可展开流程查看步骤结果，或前往测试报告与接口覆盖率查看联动数据。',
              ),
              flowTargets.length === 0
                ? h('div', { className: 'tp-hint' }, '正在加载逐流程明细…')
                : h(
                    'div',
                    { className: 'tp-batch-targets', 'data-testid': 'flow-batch-targets' },
                    flowTargets.map((target) => {
                      const expanded = Boolean(flowExpandedRunIds[target.id])
                      const steps = target.steps ?? []
                      const summary = target.stepSummary
                      const summaryText = summary
                        ? `步骤 ${summary.passed}/${summary.total} 通过${summary.failed > 0 ? ` · ${summary.failed} 失败` : ''}${summary.skipped > 0 ? ` · ${summary.skipped} 跳过` : ''}`
                        : ''
                      return h(
                        'div',
                        {
                          key: target.id,
                          className: 'tp-batch-target',
                          'data-testid': `flow-batch-target-${target.id}`,
                        },
                        h(
                          'div',
                          { className: 'tp-row tp-gap-2 tp-items-center tp-flex-wrap' },
                          h(Badge, { status: target.status }),
                          h(
                            'div',
                            { className: 'tp-batch-target-main' },
                            h('div', { className: 'tp-batch-target-title' }, target.title),
                            h(
                              'div',
                              { className: 'tp-hint' },
                              [target.id, target.runId, summaryText].filter(Boolean).join(' · '),
                            ),
                          ),
                          steps.length > 0
                            ? h(
                                'button',
                                {
                                  type: 'button',
                                  className: 'tp-btn tp-btn-sm',
                                  'aria-label': `${expanded ? '收起' : '展开'}步骤 ${target.title}`,
                                  'aria-expanded': expanded,
                                  'data-testid': `flow-batch-toggle-${target.id}`,
                                  onClick: () =>
                                    setFlowExpandedRunIds((prev) => ({ ...prev, [target.id]: !prev[target.id] })),
                                },
                                expanded ? '收起步骤' : `展开步骤（${steps.length}）`,
                              )
                            : null,
                        ),
                        target.error
                          ? h('div', { className: 'tp-batch-target-error', role: 'alert' }, target.error)
                          : null,
                        expanded && steps.length > 0
                          ? h(
                              'div',
                              {
                                className: 'tp-batch-steps',
                                'data-testid': `flow-batch-steps-${target.id}`,
                              },
                              steps.map((step) =>
                                h(
                                  'div',
                                  {
                                    key: `${target.id}-${step.index}`,
                                    className: 'tp-batch-step',
                                    'data-testid': `flow-batch-step-${target.id}-${step.index}`,
                                  },
                                  h(Badge, { status: step.skipped ? 'canceled' : step.status }),
                                  h(
                                    'span',
                                    { className: 'tp-batch-step-name' },
                                    `${step.index + 1}. ${step.name || step.kind}${step.skipped ? '（跳过）' : ''}`,
                                  ),
                                  h(
                                    'span',
                                    { className: 'tp-hint' },
                                    `${step.kind}${step.statusCode !== null ? ` · HTTP ${step.statusCode}` : ''} · ${step.ms}ms`,
                                  ),
                                  step.error ? h('span', { className: 'tp-batch-step-error' }, step.error) : null,
                                ),
                              ),
                            )
                          : null,
                      )
                    }),
                  ),
            ),
          })
        : null,
      flowSceneOpen
        ? h(Modal, {
            title: '按场景生成业务流用例',
            description: '自动匹配或新建业务流，生成并保存用例，暂不运行。',
            wide: true,
            onClose: () => {
              if (!flowSceneBusy) setFlowSceneOpen(false)
            },
            footer: h(
              React.Fragment,
              null,
              h(
                'button',
                {
                  type: 'button',
                  className: 'tp-btn',
                  disabled: flowSceneBusy,
                  onClick: () => setFlowSceneOpen(false),
                },
                '取消',
              ),
              h(
                'button',
                {
                  type: 'button',
                  className: 'tp-btn tp-btn-primary',
                  disabled: flowSceneBusy || !flowSceneText.trim(),
                  onClick: () => void submitFlowSceneGenerate(),
                },
                flowSceneBusy ? '生成中…' : '生成用例',
              ),
            ),
            children: h(
              'div',
              { className: 'tp-field' },
              h('label', { className: 'tp-field-label', htmlFor: 'tp-flow-scene-text' }, '测试场景'),
              h('textarea', {
                id: 'tp-flow-scene-text',
                className: 'tp-input tp-textarea',
                value: flowSceneText,
                rows: 6,
                placeholder:
                  '例如：大促前并发探活，先检查商城健康状态，再查询商品列表确认可售商品；只做只读检查，不修改数据。',
                'aria-label': '测试场景',
                onChange: (event: React.ChangeEvent<HTMLTextAreaElement>) => setFlowSceneText(event.target.value),
              }),
              h(
                'div',
                { className: 'tp-hint' },
                'AI 将先盘点真实接口、依赖与已有业务流程，优先复用匹配流程；必要时创建草稿流程和草稿用例，需人工确认后才可执行。',
              ),
            ),
          })
        : null,
      flowAiMode
        ? h(Modal, {
            title: flowAiMode === 'inventory' ? 'AI 盘点业务流程' : 'AI 生成测试场景',
            description: '将开启测试模式 AI 新会话并发送以下提示词；AI 产出默认保存为业务流程或用例草稿。',
            wide: true,
            onClose: () => {
              if (!flowAiBusy) setFlowAiMode(null)
            },
            footer: h(
              React.Fragment,
              null,
              h(
                'button',
                {
                  type: 'button',
                  className: 'tp-btn',
                  disabled: flowAiBusy,
                  onClick: () => setFlowAiMode(null),
                },
                '取消',
              ),
              h(
                'button',
                {
                  type: 'button',
                  className: 'tp-btn tp-btn-primary',
                  disabled: flowAiBusy || !flowAiText.trim(),
                  onClick: () => void submitFlowAi(),
                },
                flowAiBusy ? '发送中…' : '开启测试模式会话并发送',
              ),
            ),
            children: h(
              'div',
              { className: 'tp-field' },
              h('label', { className: 'tp-field-label', htmlFor: 'tp-flow-ai-prompt' }, '发送给 AI 的提示词'),
              h('textarea', {
                id: 'tp-flow-ai-prompt',
                className: 'tp-input tp-textarea',
                value: flowAiText,
                rows: 14,
                'aria-label': '业务流程 AI 提示词',
                onChange: (event: React.ChangeEvent<HTMLTextAreaElement>) => setFlowAiText(event.target.value),
              }),
              h(
                'div',
                { className: 'tp-hint' },
                '技能：api-case-orchestration。AI 会话写入仍受草稿、确认与权限约束，请核对新建的 SCN 草稿。',
              ),
            ),
          })
        : null,
    )
  }

  function ScenarioFlowsPage(): JSX.Element {
    return ScenarioPage({ flowOnly: true })
  }

  return {
    ScenarioResultView,
    ScenarioHistory,
    ScenarioExecuteDrawer,
    ScenarioResultDrawer,
    ScenarioEditor,
    ScenarioPage,
    ScenarioFlowsPage,
  }
}
