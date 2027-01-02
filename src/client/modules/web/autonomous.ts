/** Web 自动化：自主测试任务（W3）、实时执行现场（W4）与页面+API 交叉核对结果（W5）。 */
import type React from 'react'
import type { ClientKit } from '../../kit.js'
import { toErrorMessage } from '../../../shared/utils.js'
import type { EnvItem, WebLoginStateItem } from './types.js'

interface FuncModuleItem {
  id: string
  name: string
  parentId?: string | null
}

interface TestPointItem {
  id: string
  title: string
  moduleId?: string | null
  type?: string
}

interface WebAutoTaskItem {
  id: string
  name: string
  goal: string
  moduleIds: string[]
  testPointIds: string[]
  environmentId: string | null
  loginStateId: string | null
  settings: {
    entryPath: string
    maxDurationSec: number
    maxSteps: number
    headless: boolean
    deviceMode: 'pc' | 'h5-webkit'
    viewportWidth: number
    viewportHeight: number
    preFlowId: string | null
    variables: Record<string, string>
    recordVideo: boolean
  }
  schedule: {
    enabled: boolean
    cron: string
  }
  runCount: number
  lastAutoRunId: string | null
  lastStatus: string | null
  createdAt: string
  updatedAt: string
}

interface AutoRunScenario {
  id?: string
  title?: string
  expected?: string
  action?: string
  target?: string
  path?: string
  status?: string
  ms?: number
  url?: string
  error?: string | null
  screenshotPath?: string | null
}

interface AutoRunResult {
  id?: string
  title?: string
  expected?: string
  actualPage?: string
  actualApi?: string
  crossCheck?: 'match' | 'mismatch' | 'unverified'
  status?: 'passed' | 'failed'
  stepIndex?: number
  reason?: string
  screenshotPath?: string | null
  convertedScriptId?: string | null
  apiRecords?: Array<{ method?: string; url?: string; status?: number; excerpt?: string }>
}

interface AutoRunFinding {
  severity?: 'high' | 'medium' | 'low'
  kind?: string
  title?: string
  detail?: string
  evidencePath?: string | null
}

interface AutoRunShot {
  stepIndex?: number
  label?: string
  path?: string
  at?: string
}

interface AutoRunLog {
  at?: string
  level?: string
  phase?: string
  message?: string
  scriptId?: string
}

interface WebAutoRunItem {
  id: string
  taskId: string
  artifactRunId: string | null
  goal: string
  environmentId: string | null
  loginStateId: string | null
  deviceMode: 'pc' | 'h5-webkit'
  phase: 'planning' | 'executing' | 'verifying' | 'done' | 'failed' | 'paused' | 'stopped'
  status: 'queued' | 'running' | 'paused' | 'passed' | 'failed' | 'error' | 'stopped'
  stepBudget: { used: number; max: number }
  liveUrl: string
  lastEvidenceAt: string | null
  liveScreenshot: string | null
  plannedScenarios: AutoRunScenario[]
  testPointResults: AutoRunResult[]
  findings: AutoRunFinding[]
  screenshots: AutoRunShot[]
  dataSummary: Record<string, number>
  logs: AutoRunLog[]
  summary: string
  model: string
  startedAt: string
  finishedAt: string | null
  updatedAt?: string
  error: string | null
}

const PHASE_LABEL: Record<string, string> = {
  planning: '规划中',
  executing: '执行中',
  verifying: '交叉核对中',
  done: '已完成',
  failed: '存在失败',
  paused: '已暂停',
  stopped: '已停止',
}

const CROSS_LABEL: Record<string, { label: string; cls: string }> = {
  match: { label: '一致', cls: 'tp-pill tp-pill-green' },
  mismatch: { label: '不一致', cls: 'tp-pill tp-pill-red' },
  unverified: { label: '待确认', cls: 'tp-pill tp-pill-gray' },
}

export function createWebAutonomousSection(
  kit: ClientKit,
  shared: { useArtifactToken: () => string },
) {
  const {
    h,
    useState,
    useEffect,
    call,
    useLoad,
    useAutoRefresh,
    confirmDialog,
    showToast,
    nowText,
    Badge,
    Button,
    Select,
    Seg,
    Field,
    Kv,
    Empty,
    ErrorBanner,
    Modal,
    RowActions,
    StatCard,
    TableFrame,
  } = kit
  const { useArtifactToken } = shared

  function WebAutonomousPage(): JSX.Element {
    const token = useArtifactToken()
    const [viewMode, setViewMode] = useState<'list' | 'live' | 'result'>('list')
    const [liveTab, setLiveTab] = useState<'logs' | 'shots' | 'scenarios' | 'checks' | 'findings' | 'summary'>('logs')
    const [selectedRunId, setSelectedRunId] = useState<string>('')
    const [busy, setBusy] = useState(false)
    const [formError, setFormError] = useState<string | null>(null)
    const [showAdvanced, setShowAdvanced] = useState(false)
    const [editingTaskId, setEditingTaskId] = useState<string | null>(null)
    const [previewShot, setPreviewShot] = useState<{ runId: string; path: string; title: string } | null>(null)

    // Form state (W3)
    const [taskName, setTaskName] = useState('')
    const [taskGoal, setTaskGoal] = useState('')
    const [environmentId, setEnvironmentId] = useState('')
    const [loginStateId, setLoginStateId] = useState('')
    const [selectedModuleIds, setSelectedModuleIds] = useState<string[]>([])
    const [selectedTpIds, setSelectedTpIds] = useState<string[]>([])
    const [entryPath, setEntryPath] = useState('/')
    const [deviceMode, setDeviceMode] = useState<'pc' | 'h5-webkit'>('pc')
    const [viewportWidth, setViewportWidth] = useState(1440)
    const [viewportHeight, setViewportHeight] = useState(900)
    const [maxSteps, setMaxSteps] = useState(12)
    const [maxDurationSec, setMaxDurationSec] = useState(180)
    const [headless, setHeadless] = useState(true)
    const [recordVideo, setRecordVideo] = useState(true)
    const [scheduleEnabled, setScheduleEnabled] = useState(false)
    const [scheduleCron, setScheduleCron] = useState('')

    const tasksQ = useLoad<{ items: WebAutoTaskItem[] }>(() => call('/tp/api/web/auto-tasks'), [])
    const runsQ = useLoad<{ items: WebAutoRunItem[] }>(() => call('/tp/api/web/auto-runs'), [])
    const envsQ = useLoad<{ items: EnvItem[] }>(() => call('/tp/api/environments'), [])
    const statesQ = useLoad<{ items: WebLoginStateItem[] }>(() => call('/tp/api/web/login-states'), [])
    const modsQ = useLoad<{ items: FuncModuleItem[] }>(() => call('/tp/api/function-modules'), [])
    const tpsQ = useLoad<{ items: TestPointItem[] }>(() => call('/tp/api/testpoints'), [])

    const tasks = tasksQ.data?.items ?? []
    const autoRuns = runsQ.data?.items ?? []
    const envs = envsQ.data?.items ?? []
    const loginStates = statesQ.data?.items ?? []
    const modules = modsQ.data?.items ?? []
    const testPoints = tpsQ.data?.items ?? []

    useEffect(() => {
      if (!environmentId && envs[0]?.id) setEnvironmentId(envs[0].id)
    }, [environmentId, envs])

    useEffect(() => {
      if (!selectedRunId && autoRuns[0]?.id) setSelectedRunId(autoRuns[0].id)
    }, [selectedRunId, autoRuns])

    useEffect(() => {
      if (viewMode === 'live' || viewMode === 'result') {
        runsQ.reload()
      }
    }, [viewMode])

    const activeRun = autoRuns.find((r) => r.id === selectedRunId) ?? autoRuns[0] ?? null
    const hasActiveRuns = autoRuns.some(
      (r) => r.status === 'running' || r.status === 'queued' || r.status === 'paused',
    )
    useAutoRefresh(
      hasActiveRuns,
      () => {
        runsQ.reload()
        tasksQ.reload()
      },
      2000,
    )

    const artifactUrl = (artifactRunId: string | null, relPath: string | null | undefined, cacheKey?: string): string => {
      if (!artifactRunId || !relPath) return ''
      const encoded = relPath
        .split('/')
        .filter((p) => p.length > 0)
        .map((p) => encodeURIComponent(p))
        .join('/')
      const q = cacheKey ? `&v=${encodeURIComponent(cacheKey)}` : ''
      return `/tp/api/artifacts/${encodeURIComponent(artifactRunId)}/${encoded}?token=${encodeURIComponent(token)}&workspaceId=${encodeURIComponent(kit.activeWorkspaceId())}${q}`
    }

    const resetForm = (): void => {
      setEditingTaskId(null)
      setTaskName('')
      setTaskGoal('')
      setSelectedModuleIds([])
      setSelectedTpIds([])
      setEntryPath('/')
      setDeviceMode('pc')
      setViewportWidth(1440)
      setViewportHeight(900)
      setMaxSteps(12)
      setMaxDurationSec(180)
      setHeadless(true)
      setRecordVideo(true)
      setScheduleEnabled(false)
      setScheduleCron('')
      setFormError(null)
    }

    const loadTaskIntoForm = (t: WebAutoTaskItem): void => {
      setEditingTaskId(t.id)
      setTaskName(t.name)
      setTaskGoal(t.goal)
      setEnvironmentId(t.environmentId ?? '')
      setLoginStateId(t.loginStateId ?? '')
      setSelectedModuleIds(t.moduleIds ?? [])
      setSelectedTpIds(t.testPointIds ?? [])
      setEntryPath(t.settings.entryPath ?? '/')
      setDeviceMode(t.settings.deviceMode ?? 'pc')
      setViewportWidth(t.settings.viewportWidth ?? (t.settings.deviceMode === 'h5-webkit' ? 390 : 1440))
      setViewportHeight(t.settings.viewportHeight ?? (t.settings.deviceMode === 'h5-webkit' ? 844 : 900))
      setMaxSteps(t.settings.maxSteps ?? 12)
      setMaxDurationSec(t.settings.maxDurationSec ?? 180)
      setHeadless(t.settings.headless ?? true)
      setRecordVideo(t.settings.recordVideo ?? true)
      setScheduleEnabled(t.schedule?.enabled ?? false)
      setScheduleCron(t.schedule?.cron ?? '')
      setShowAdvanced(true)
      setFormError(null)
    }

    const handleDeviceModeChange = (next: 'pc' | 'h5-webkit'): void => {
      setDeviceMode(next)
      if (next === 'h5-webkit') {
        setViewportWidth(390)
        setViewportHeight(844)
      } else {
        setViewportWidth(1440)
        setViewportHeight(900)
      }
    }

    const saveTask = async (e: React.FormEvent): Promise<void> => {
      e.preventDefault()
      if (!taskName.trim() || !taskGoal.trim()) {
        setFormError('请填写任务名称与自然语言测试目标')
        return
      }
      setBusy(true)
      setFormError(null)
      try {
        const payload = {
          name: taskName.trim(),
          goal: taskGoal.trim(),
          moduleIds: selectedModuleIds,
          testPointIds: selectedTpIds,
          environmentId: environmentId || null,
          loginStateId: loginStateId || null,
          settings: {
            entryPath: entryPath.trim() || '/',
            deviceMode,
            viewportWidth: Number(viewportWidth) || (deviceMode === 'h5-webkit' ? 390 : 1440),
            viewportHeight: Number(viewportHeight) || (deviceMode === 'h5-webkit' ? 844 : 900),
            maxSteps: Number(maxSteps) || 12,
            maxDurationSec: Number(maxDurationSec) || 180,
            headless,
            recordVideo,
          },
          schedule: { enabled: scheduleEnabled, cron: scheduleCron.trim() },
        }
        if (editingTaskId) {
          await call(`/tp/api/web/auto-tasks/${encodeURIComponent(editingTaskId)}`, {
            method: 'PATCH',
            body: JSON.stringify(payload),
          })
          showToast.success(`已更新自主测试任务 ${editingTaskId}`)
        } else {
          await call('/tp/api/web/auto-tasks', { method: 'POST', body: JSON.stringify(payload) })
          showToast.success('已创建自主测试任务')
        }
        resetForm()
        tasksQ.reload()
      } catch (err) {
        setFormError(toErrorMessage(err))
      } finally {
        setBusy(false)
      }
    }

    const startTask = async (taskId: string, onlyTestPointIds?: string[]): Promise<void> => {
      setBusy(true)
      setFormError(null)
      try {
        const res = (await call(`/tp/api/web/auto-tasks/${encodeURIComponent(taskId)}/start`, {
          method: 'POST',
          body: JSON.stringify(onlyTestPointIds?.length ? { onlyTestPointIds } : {}),
        })) as { item?: WebAutoRunItem }
        if (res.item?.id) {
          setSelectedRunId(res.item.id)
          setViewMode('live')
          setLiveTab('logs')
          showToast.success(`已启动自主测试 ${res.item.id}`)
        }
        runsQ.reload()
        tasksQ.reload()
      } catch (err) {
        setFormError(toErrorMessage(err))
        showToast.error(toErrorMessage(err))
      } finally {
        setBusy(false)
      }
    }

    const deleteTask = async (t: WebAutoTaskItem): Promise<void> => {
      const ok = await confirmDialog(`确认删除自主测试任务 ${t.id}「${t.name}」？此操作需界面授权且不可恢复。`, {
        title: `删除自主测试任务 ${t.id}`,
        confirmLabel: '确认删除',
        danger: true,
      })
      if (!ok) return
      try {
        await call(`/tp/api/web/auto-tasks/${encodeURIComponent(t.id)}`, { method: 'DELETE' })
        showToast.success(`已删除任务 ${t.id}`)
        tasksQ.reload()
      } catch (err) {
        showToast.error(toErrorMessage(err))
      }
    }

    const controlRun = async (runId: string, action: 'pause' | 'resume' | 'stop'): Promise<void> => {
      try {
        await call(`/tp/api/web/auto-runs/${encodeURIComponent(runId)}/control`, {
          method: 'POST',
          body: JSON.stringify({ action }),
        })
        showToast.success(action === 'pause' ? '已请求暂停' : action === 'resume' ? '已恢复执行' : '已请求停止')
        runsQ.reload()
      } catch (err) {
        showToast.error(toErrorMessage(err))
      }
    }

    const convertToCase = async (run: WebAutoRunItem, resultIndex?: number, titleHint?: string): Promise<void> => {
      setBusy(true)
      try {
        const res = (await call(`/tp/api/web/auto-runs/${encodeURIComponent(run.id)}/convert-case`, {
          method: 'POST',
          body: JSON.stringify({
            ...(typeof resultIndex === 'number' ? { resultIndex } : {}),
            ...(titleHint ? { name: `自主探索 · ${titleHint}` } : {}),
          }),
        })) as { item?: { id?: string } }
        showToast.success(`已转为自动化用例草稿 ${res.item?.id ?? ''}`)
        runsQ.reload()
      } catch (err) {
        showToast.error(toErrorMessage(err))
      } finally {
        setBusy(false)
      }
    }

    const visibleTestPoints = selectedModuleIds.length
      ? testPoints.filter((tp) => tp.moduleId && selectedModuleIds.includes(tp.moduleId))
      : testPoints

    const listView = h(
      'div',
      { className: 'tp-stack' },
      h(
        'form',
        { className: 'tp-panel tp-p-4 tp-stack', onSubmit: (e: React.FormEvent) => void saveTask(e) },
        h(
          'div',
          { className: 'tp-flex-between tp-flex-wrap tp-gap-2' },
          h('strong', null, editingTaskId ? `编辑自主测试任务 · ${editingTaskId}` : '新建自主测试任务'),
          h(
            'div',
            { className: 'tp-row tp-gap-2' },
            editingTaskId
              ? h(Button, { size: 'sm', onClick: resetForm }, '取消编辑')
              : null,
            h(
              'button',
              {
                type: 'button',
                className: 'tp-btn tp-btn-sm',
                onClick: () => setShowAdvanced((v) => !v),
                'data-testid': 'w3-toggle-advanced',
              },
              showAdvanced ? '收起更多设置' : '更多设置',
            ),
          ),
        ),
        h(
          'div',
          { className: 'tp-grid' },
          h(
            Field,
            { label: '任务名称' },
            h('input', {
              className: 'tp-input',
              value: taskName,
              placeholder: '如：商城首页商品浏览与接口核对',
              onChange: (e: React.ChangeEvent<HTMLInputElement>) => setTaskName(e.target.value),
            }),
          ),
          h(
            Field,
            { label: '目标环境' },
            h(
              Select,
              {
                className: 'tp-select',
                value: environmentId,
                onChange: (e: React.ChangeEvent<HTMLSelectElement>) => setEnvironmentId(e.target.value),
              },
              h('option', { value: '' }, '请选择环境…'),
              envs.map((env) => h('option', { key: env.id, value: env.id }, `${env.id} · ${env.name}（${env.baseUrl}）`)),
            ),
          ),
          h(
            Field,
            { label: '复用登录状态' },
            h(
              Select,
              {
                className: 'tp-select',
                value: loginStateId,
                onChange: (e: React.ChangeEvent<HTMLSelectElement>) => setLoginStateId(e.target.value),
              },
              h('option', { value: '' }, '匿名访问'),
              loginStates.map((st) => h('option', { key: st.id, value: st.id }, `${st.id} · ${st.name}`)),
            ),
          ),
        ),
        h(
          Field,
          { label: '自然语言测试目标' },
          h('textarea', {
            className: 'tp-textarea',
            rows: 3,
            value: taskGoal,
            placeholder: '描述要探索和交叉核对的业务路径，例如：打开首页检查导航与商品列表展示，核对页面内容与同源 /api/* 响应一致（只读验证，不做重置或删除）。',
            onChange: (e: React.ChangeEvent<HTMLTextAreaElement>) => setTaskGoal(e.target.value),
          }),
        ),
        modules.length > 0 || visibleTestPoints.length > 0
          ? h(
              'div',
              { className: 'tp-surface-box tp-stack' },
              h('div', { className: 'tp-hint' }, '可选：从功能模块筛选并勾选本次重点覆盖的测试点'),
              modules.length > 0
                ? h(
                    'div',
                    { className: 'tp-flex-row tp-gap-2 tp-flex-wrap' },
                    modules.slice(0, 12).map((m) => {
                      const active = selectedModuleIds.includes(m.id)
                      return h(
                        'button',
                        {
                          key: m.id,
                          type: 'button',
                          className: active ? 'tp-pill tp-pill-blue' : 'tp-pill tp-pill-gray',
                          onClick: () =>
                            setSelectedModuleIds((prev) =>
                              active ? prev.filter((x) => x !== m.id) : [...prev, m.id],
                            ),
                        },
                        `${m.id} · ${m.name}`,
                      )
                    }),
                  )
                : null,
              visibleTestPoints.length > 0
                ? h(
                    'div',
                    { className: 'tp-flex-row tp-gap-2 tp-flex-wrap' },
                    visibleTestPoints.slice(0, 16).map((tp) => {
                      const active = selectedTpIds.includes(tp.id)
                      return h(
                        'button',
                        {
                          key: tp.id,
                          type: 'button',
                          className: active ? 'tp-pill tp-pill-green' : 'tp-pill tp-pill-gray',
                          onClick: () =>
                            setSelectedTpIds((prev) => (active ? prev.filter((x) => x !== tp.id) : [...prev, tp.id])),
                        },
                        `${tp.id} ${tp.title.slice(0, 18)}`,
                      )
                    }),
                  )
                : null,
            )
          : null,
        showAdvanced
          ? h(
              'div',
              { className: 'tp-surface-box tp-stack', 'data-testid': 'w3-advanced-panel' },
              h(
                'div',
                { className: 'tp-grid' },
                h(
                  Field,
                  { label: '入口路径' },
                  h('input', {
                    className: 'tp-input',
                    value: entryPath,
                    placeholder: '/',
                    onChange: (e: React.ChangeEvent<HTMLInputElement>) => setEntryPath(e.target.value),
                  }),
                ),
                h(
                  Field,
                  { label: '设备与引擎模式' },
                  h(
                    Select,
                    {
                      className: 'tp-select',
                      value: deviceMode,
                      onChange: (e: React.ChangeEvent<HTMLSelectElement>) =>
                        handleDeviceModeChange(e.target.value as 'pc' | 'h5-webkit'),
                    },
                    h('option', { value: 'pc' }, 'PC 网页（Chromium · 1440×900）'),
                    h('option', { value: 'h5-webkit' }, 'H5 手机端（WebKit · 390×844 触摸）'),
                  ),
                ),
                h(
                  Field,
                  { label: '视口宽 × 高' },
                  h(
                    'div',
                    { className: 'tp-row tp-gap-2' },
                    h('input', {
                      type: 'number',
                      className: 'tp-input',
                      value: viewportWidth,
                      min: 320,
                      max: 2560,
                      onChange: (e: React.ChangeEvent<HTMLInputElement>) => setViewportWidth(Number(e.target.value)),
                    }),
                    h('input', {
                      type: 'number',
                      className: 'tp-input',
                      value: viewportHeight,
                      min: 480,
                      max: 1600,
                      onChange: (e: React.ChangeEvent<HTMLInputElement>) => setViewportHeight(Number(e.target.value)),
                    }),
                  ),
                ),
                h(
                  Field,
                  { label: '步骤预算上限' },
                  h('input', {
                    type: 'number',
                    className: 'tp-input',
                    value: maxSteps,
                    min: 3,
                    max: 100,
                    onChange: (e: React.ChangeEvent<HTMLInputElement>) => setMaxSteps(Number(e.target.value)),
                  }),
                ),
                h(
                  Field,
                  { label: '最大时长（秒）' },
                  h('input', {
                    type: 'number',
                    className: 'tp-input',
                    value: maxDurationSec,
                    min: 15,
                    max: 1800,
                    onChange: (e: React.ChangeEvent<HTMLInputElement>) => setMaxDurationSec(Number(e.target.value)),
                  }),
                ),
                h(
                  Field,
                  { label: '定时 Cron（启用须界面授权）' },
                  h('input', {
                    className: 'tp-input tp-mono',
                    value: scheduleCron,
                    placeholder: '0 2 * * *',
                    onChange: (e: React.ChangeEvent<HTMLInputElement>) => setScheduleCron(e.target.value),
                  }),
                ),
              ),
              h(
                'div',
                { className: 'tp-row tp-gap-3 tp-flex-wrap' },
                h(
                  'label',
                  { className: 'tp-check' },
                  h('input', {
                    type: 'checkbox',
                    checked: headless,
                    onChange: (e: React.ChangeEvent<HTMLInputElement>) => setHeadless(e.target.checked),
                  }),
                  '无头模式运行',
                ),
                h(
                  'label',
                  { className: 'tp-check' },
                  h('input', {
                    type: 'checkbox',
                    checked: recordVideo,
                    onChange: (e: React.ChangeEvent<HTMLInputElement>) => setRecordVideo(e.target.checked),
                  }),
                  '保留过程录屏证据',
                ),
                h(
                  'label',
                  { className: 'tp-check' },
                  h('input', {
                    type: 'checkbox',
                    checked: scheduleEnabled,
                    onChange: (e: React.ChangeEvent<HTMLInputElement>) => setScheduleEnabled(e.target.checked),
                  }),
                  '启用定时调度（须人工 uiNonce 确认）',
                ),
              ),
            )
          : null,
        h(ErrorBanner, { error: formError }),
        h(
          'div',
          { className: 'tp-flex-between tp-flex-wrap tp-gap-2' },
          h('span', { className: 'tp-hint' }, '自主测试仅做只读探索与交叉核对，执行期间自动硬拦 /api/dev/reset 等破坏性请求。'),
          h(
            'button',
            { type: 'submit', className: 'tp-btn tp-btn-primary', disabled: busy },
            busy ? '保存中…' : editingTaskId ? '保存修改' : '保存任务',
          ),
        ),
      ),
      h(
        'div',
        { className: 'tp-panel' },
        h(
          'div',
          { className: 'tp-panel-head' },
          h('h3', null, `自主测试任务（${tasks.length}）`),
          h(
            Button,
            {
              size: 'sm',
              onClick: () => {
                tasksQ.reload()
                runsQ.reload()
              },
            },
            '刷新',
          ),
        ),
        tasks.length === 0
          ? h(Empty, { text: '暂无自主测试任务', hint: '在上方填写测试目标并保存任务后即可启动真实浏览器探索。' })
          : h(
              TableFrame,
              {
                className: 'tp-table',
                tableId: 'web-auto-tasks',
                columns: [
                  { label: '任务编号', width: '12%', align: 'left', compact: true, narrow: 'secondary' },
                  { label: '名称与目标', width: '36%', align: 'left', narrow: 'primary' },
                  { label: '设备模式', width: '16%', align: 'center', compact: true, narrow: 'secondary' },
                  { label: '最近状态', width: '12%', align: 'center', compact: true, narrow: 'badge' },
                  { label: '执行次数', width: '8%', align: 'right', compact: true, narrow: 'hidden' },
                  { label: '操作', width: '16%', align: 'center' },
                ],
              },
              h(
                'tbody',
                null,
                tasks.map((t) =>
                  h(
                    'tr',
                    { key: t.id },
                    h('td', { className: 'tp-mono' }, t.id),
                    h(
                      'td',
                      null,
                      h('div', { className: 'tp-cell-title' }, t.name),
                      h(
                        'div',
                        { className: 'tp-cell-sub' },
                        [t.schedule?.enabled ? `定时 ${t.schedule.cron}` : '', t.goal].filter(Boolean).join(' · '),
                      ),
                    ),
                    h(
                      'td',
                      null,
                      h(
                        'span',
                        { className: t.settings.deviceMode === 'h5-webkit' ? 'tp-pill tp-pill-blue' : 'tp-pill tp-pill-gray' },
                        t.settings.deviceMode === 'h5-webkit'
                          ? `H5 WebKit ${t.settings.viewportWidth}×${t.settings.viewportHeight}`
                          : `PC ${t.settings.viewportWidth}×${t.settings.viewportHeight}`,
                      ),
                    ),
                    h('td', null, t.lastStatus ? h(Badge, { status: t.lastStatus }) : h('span', { className: 'tp-hint' }, '未运行')),
                    h('td', { className: 'tp-mono' }, t.runCount ?? 0),
                    h(
                      'td',
                      { className: 'tp-table-actions' },
                      h(RowActions, {
                        direct: [
                          {
                            label: '启动',
                            disabled: busy,
                            onClick: () => {
                              void startTask(t.id)
                            },
                          },
                          ...(t.lastAutoRunId
                            ? [
                                {
                                  label: '结果',
                                  onClick: () => {
                                    setSelectedRunId(t.lastAutoRunId as string)
                                    setViewMode('result')
                                  },
                                },
                              ]
                            : []),
                        ],
                        overflow: [
                          {
                            label: '编辑',
                            onClick: () => loadTaskIntoForm(t),
                          },
                          {
                            label: '删除',
                            danger: true,
                            onClick: () => {
                              void deleteTask(t)
                            },
                          },
                        ],
                      }),
                    ),
                  ),
                ),
              ),
            ),
      ),
    )

    const liveView = !activeRun
      ? h(Empty, { text: '暂无自主测试运行记录', hint: '请先在「测试任务」页创建并启动一次自主测试。' })
      : h(
          'div',
          { className: 'tp-stack', 'data-testid': 'w4-live-panel' },
          h(
            'div',
            { className: 'tp-panel tp-p-3 tp-flex-between tp-flex-wrap tp-gap-2' },
            h(
              'div',
              { className: 'tp-row tp-gap-2 tp-flex-wrap' },
              h(
                Select,
                {
                  className: 'tp-select',
                  value: activeRun.id,
                  'aria-label': '选择自主测试运行',
                  onChange: (e: React.ChangeEvent<HTMLSelectElement>) => setSelectedRunId(e.target.value),
                },
                autoRuns.map((r) =>
                  h('option', { key: r.id, value: r.id }, `${r.id} · ${r.taskId} · ${PHASE_LABEL[r.phase] ?? r.phase}`),
                ),
              ),
              h(Badge, { status: activeRun.status }),
              h('span', { className: 'tp-pill tp-pill-blue' }, PHASE_LABEL[activeRun.phase] ?? activeRun.phase),
              h(
                'span',
                { className: 'tp-pill tp-pill-gray tp-mono' },
                `步数 ${activeRun.stepBudget.used}/${activeRun.stepBudget.max}`,
              ),
              h(
                'span',
                { className: 'tp-pill tp-pill-gray' },
                activeRun.deviceMode === 'h5-webkit' ? 'H5 WebKit' : 'PC Chromium',
              ),
            ),
            h(
              'div',
              { className: 'tp-row tp-gap-2' },
              activeRun.status === 'running'
                ? h(Button, { size: 'sm', onClick: () => void controlRun(activeRun.id, 'pause') }, '暂停')
                : null,
              activeRun.status === 'paused'
                ? h(Button, { size: 'sm', onClick: () => void controlRun(activeRun.id, 'resume') }, '继续')
                : null,
              activeRun.status === 'running' || activeRun.status === 'queued' || activeRun.status === 'paused'
                ? h(
                    'button',
                    {
                      type: 'button',
                      className: 'tp-btn tp-btn-sm tp-btn-danger',
                      onClick: () => void controlRun(activeRun.id, 'stop'),
                    },
                    '停止',
                  )
                : null,
              h(Button, { size: 'sm', onClick: () => setViewMode('result') }, '查看核对结果'),
            ),
          ),
          h(
            'div',
            { className: 'tp-web-live-grid' },
            h(
              'div',
              { className: 'tp-panel tp-p-3 tp-stack' },
              h('strong', null, `业务路径（${activeRun.plannedScenarios.length}）`),
              activeRun.plannedScenarios.length === 0
                ? h('div', { className: 'tp-hint' }, '正在分析页面 DOM 并生成探索路径…')
                : activeRun.plannedScenarios.map((sc, idx) =>
                    h(
                      'div',
                      { key: `${sc.id ?? idx}`, className: 'tp-surface-box' },
                      h(
                        'div',
                        { className: 'tp-flex-between tp-gap-1' },
                        h('span', { className: 'tp-text-sm' }, `${idx + 1}. ${sc.title ?? '探索步骤'}`),
                        sc.status ? h(Badge, { status: sc.status === 'pending' ? 'queued' : sc.status }) : null,
                      ),
                      h('div', { className: 'tp-hint' }, `${sc.action ?? 'inspect'}${sc.target ? ` · ${sc.target}` : sc.path ? ` · ${sc.path}` : ''}`),
                    ),
                  ),
              h(
                'div',
                { className: 'tp-hint' },
                '清理计划：全程只读浏览与接口比对，已启用 /api/dev/reset 硬拦保护。',
              ),
            ),
            h(
              'div',
              { className: 'tp-panel tp-p-3 tp-stack' },
              h(
                'div',
                { className: 'tp-flex-between tp-flex-wrap tp-gap-2' },
                h('strong', null, '实时浏览器帧'),
                h('span', { className: 'tp-mono tp-hint' }, activeRun.liveUrl || '—'),
              ),
              activeRun.artifactRunId && activeRun.liveScreenshot
                ? h('img', {
                    className: 'tp-evidence-img',
                    src: artifactUrl(activeRun.artifactRunId, activeRun.liveScreenshot, activeRun.lastEvidenceAt ?? activeRun.updatedAt),
                    alt: `自主测试 ${activeRun.id} 实时浏览器帧`,
                    style: { maxHeight: 420, objectFit: 'contain' },
                  })
                : h(Empty, { text: '等待浏览器首帧截图…' }),
              h(
                'div',
                { className: 'tp-hint tp-mono' },
                `模型：${activeRun.model || '待绑定'} · 最近取证：${activeRun.lastEvidenceAt ? nowText(activeRun.lastEvidenceAt) : '—'}`,
              ),
            ),
          ),
          h(
            'div',
            { className: 'tp-panel tp-p-3 tp-stack' },
            h(Seg, {
              value: liveTab,
              items: [
                { value: 'logs', label: `执行日志（${activeRun.logs.length}）` },
                { value: 'shots', label: `截图时间线（${activeRun.screenshots.length}）` },
                { value: 'scenarios', label: `计划场景（${activeRun.plannedScenarios.length}）` },
                { value: 'checks', label: `核对明细（${activeRun.testPointResults.length}）` },
                { value: 'findings', label: `发现问题（${activeRun.findings.length}）` },
                { value: 'summary', label: '数据摘要' },
              ],
              onChange: (val: string) =>
                setLiveTab(val as 'logs' | 'shots' | 'scenarios' | 'checks' | 'findings' | 'summary'),
            }),
            liveTab === 'logs'
              ? activeRun.logs.length === 0
                ? h(Empty, { text: '暂无执行日志。' })
                : h(
                    'div',
                    { className: 'tp-code', style: { maxHeight: 280, overflowY: 'auto' } },
                    activeRun.logs.map((l, idx) =>
                      h(
                        'div',
                        { key: idx },
                        `[${l.phase ?? 'run'}] ${l.at ? nowText(l.at) : ''} · ${l.message ?? ''}`,
                      ),
                    ),
                  )
              : null,
            liveTab === 'shots'
              ? activeRun.screenshots.length === 0
                ? h(Empty, { text: '暂无过程截图。' })
                : h(
                    'div',
                    { className: 'tp-evidence-grid' },
                    activeRun.screenshots.map((sh, idx) =>
                      h(
                        'div',
                        { key: idx, className: 'tp-evidence-item' },
                        activeRun.artifactRunId && sh.path
                          ? h('img', {
                              className: 'tp-evidence-img',
                              src: artifactUrl(activeRun.artifactRunId, sh.path),
                              alt: sh.label ?? `步骤 ${idx}`,
                            })
                          : null,
                        h('div', { className: 'tp-evidence-caption' }, `${sh.label ?? `步骤 ${idx}`}`),
                      ),
                    ),
                  )
              : null,
            liveTab === 'scenarios'
              ? h(
                  'div',
                  { className: 'tp-stack' },
                  activeRun.plannedScenarios.map((sc, idx) =>
                    h(
                      'div',
                      { key: idx, className: 'tp-surface-box' },
                      h('strong', null, `${idx + 1}. ${sc.title ?? ''}`),
                      h('div', { className: 'tp-hint' }, `预期：${sc.expected ?? '—'}`),
                      sc.error ? h(ErrorBanner, { error: sc.error }) : null,
                    ),
                  ),
                )
              : null,
            liveTab === 'checks'
              ? activeRun.testPointResults.length === 0
                ? h(Empty, { text: '执行结束后将由真实模型完成页面+API 交叉核对。' })
                : h(
                    'div',
                    { className: 'tp-stack' },
                    activeRun.testPointResults.map((r, idx) =>
                      h(
                        'div',
                        { key: idx, className: 'tp-surface-box' },
                        h(
                          'div',
                          { className: 'tp-flex-between tp-gap-2' },
                          h('strong', null, r.title ?? `核对项 ${idx + 1}`),
                          h(Badge, { status: r.status ?? 'pending' }),
                        ),
                        h('div', { className: 'tp-hint' }, `页面：${r.actualPage ?? '—'}`),
                        h('div', { className: 'tp-hint' }, `API：${r.actualApi ?? '—'}`),
                      ),
                    ),
                  )
              : null,
            liveTab === 'findings'
              ? activeRun.findings.length === 0
                ? h(Empty, { text: '暂无异常发现。' })
                : h(
                    'div',
                    { className: 'tp-stack' },
                    activeRun.findings.map((f, idx) =>
                      h(
                        'div',
                        { key: idx, className: 'tp-surface-box' },
                        h(
                          'div',
                          { className: 'tp-row tp-gap-2' },
                          h('span', { className: `tp-pill ${f.severity === 'high' ? 'tp-pill-red' : 'tp-pill-amber'}` }, f.severity ?? 'low'),
                          h('strong', null, f.title ?? ''),
                        ),
                        h('div', { className: 'tp-hint' }, f.detail ?? ''),
                      ),
                    ),
                  )
              : null,
            liveTab === 'summary'
              ? h(
                  'dl',
                  { className: 'tp-kv' },
                  Object.entries(activeRun.dataSummary ?? {}).map(([k, v]) =>
                    h(Kv, { key: k, label: k }, h('span', { className: 'tp-mono' }, String(v))),
                  ),
                )
              : null,
          ),
        )

    const resultView = !activeRun
      ? h(Empty, { text: '暂无可核对的自主测试结果', hint: '启动并完成一次自主测试后在此查看页面+API 交叉核对详情。' })
      : h(
          'div',
          { className: 'tp-stack', 'data-testid': 'w5-result-panel' },
          h(
            'div',
            { className: 'tp-panel tp-p-3 tp-flex-between tp-flex-wrap tp-gap-2' },
            h(
              'div',
              { className: 'tp-row tp-gap-2 tp-flex-wrap' },
              h(
                Select,
                {
                  className: 'tp-select',
                  value: activeRun.id,
                  'aria-label': '选择历史运行',
                  onChange: (e: React.ChangeEvent<HTMLSelectElement>) => setSelectedRunId(e.target.value),
                },
                autoRuns.map((r) =>
                  h('option', { key: r.id, value: r.id }, `${r.id} · ${r.taskId} · ${r.status} · ${nowText(r.startedAt)}`),
                ),
              ),
              h(Badge, { status: activeRun.status }),
            ),
            h(
              'div',
              { className: 'tp-row tp-gap-2 tp-flex-wrap' },
              h(
                Button,
                {
                  size: 'sm',
                  disabled: busy,
                  onClick: () => void startTask(activeRun.taskId),
                },
                '复验全部',
              ),
              h(
                'button',
                {
                  type: 'button',
                  className: 'tp-btn tp-btn-sm',
                  disabled: busy,
                  onClick: () => void convertToCase(activeRun),
                  'data-testid': 'w5-convert-btn',
                },
                '转为自动化用例',
              ),
            ),
          ),
          h(
            'div',
            { className: 'tp-grid' },
            h(StatCard, { label: '核对项总数', value: activeRun.testPointResults.length }),
            h(StatCard, { label: '交叉核对一致', value: activeRun.dataSummary?.crossMatchCount ?? 0 }),
            h(StatCard, { label: '不一致项', value: activeRun.dataSummary?.crossMismatchCount ?? 0 }),
            h(StatCard, { label: '发现问题', value: activeRun.findings.length }),
          ),
          activeRun.summary
            ? h('div', { className: 'tp-panel tp-p-3' }, h('strong', null, '总结论：'), activeRun.summary)
            : null,
          h(
            'div',
            { className: 'tp-panel tp-p-3 tp-stack' },
            h('h3', null, '页面与 API 交叉核对结果'),
            activeRun.testPointResults.length === 0
              ? h(Empty, { text: '该运行暂无交叉核对条目。' })
              : h(
                  'div',
                  { className: 'tp-stack' },
                  activeRun.testPointResults.map((r, idx) => {
                    const cross = CROSS_LABEL[r.crossCheck ?? 'unverified'] ?? CROSS_LABEL.unverified
                    return h(
                      'div',
                      { key: idx, className: 'tp-surface-box tp-stack', style: { gap: 10 } },
                      h(
                        'div',
                        { className: 'tp-flex-between tp-flex-wrap tp-gap-2' },
                        h(
                          'div',
                          { className: 'tp-row tp-gap-2 tp-flex-wrap' },
                          h('strong', null, `${idx + 1}. ${r.title ?? `核对项 ${idx + 1}`}`),
                          r.status ? h(Badge, { status: r.status }) : null,
                          h('span', { className: cross.cls }, `交叉核对：${cross.label}`),
                          r.convertedScriptId
                            ? h('span', { className: 'tp-pill tp-pill-blue tp-mono' }, r.convertedScriptId)
                            : null,
                        ),
                        h(
                          'div',
                          { className: 'tp-row tp-gap-1 tp-flex-wrap' },
                          activeRun.artifactRunId && r.screenshotPath
                            ? h(
                                Button,
                                {
                                  size: 'sm',
                                  onClick: () =>
                                    setPreviewShot({
                                      runId: activeRun.artifactRunId as string,
                                      path: r.screenshotPath as string,
                                      title: r.title ?? `步骤 ${idx + 1}`,
                                    }),
                                },
                                '查看证据',
                              )
                            : null,
                          h(
                            Button,
                            {
                              size: 'sm',
                              disabled: busy,
                              onClick: () => void convertToCase(activeRun, idx, r.title),
                            },
                            r.convertedScriptId ? '再转一份' : '转用例',
                          ),
                        ),
                      ),
                      h(
                        'div',
                        {
                          style: {
                            display: 'grid',
                            gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
                            gap: 10,
                          },
                        },
                        h(
                          'div',
                          { className: 'tp-stack', style: { gap: 4 } },
                          h('div', { className: 'tp-hint', style: { fontWeight: 600 } }, '预期结果'),
                          h(
                            'div',
                            { className: 'tp-text-sm', style: { overflowWrap: 'anywhere', lineHeight: 1.5 } },
                            r.expected ?? '—',
                          ),
                        ),
                        h(
                          'div',
                          { className: 'tp-stack', style: { gap: 4 } },
                          h('div', { className: 'tp-hint', style: { fontWeight: 600 } }, '实际页面表现'),
                          h(
                            'div',
                            { className: 'tp-text-sm', style: { overflowWrap: 'anywhere', lineHeight: 1.5 } },
                            r.actualPage ?? '—',
                          ),
                        ),
                        h(
                          'div',
                          { className: 'tp-stack', style: { gap: 4 } },
                          h('div', { className: 'tp-hint', style: { fontWeight: 600 } }, '实际 API 响应'),
                          h(
                            'div',
                            { className: 'tp-text-sm tp-mono', style: { overflowWrap: 'anywhere', lineHeight: 1.5 } },
                            r.actualApi ?? '—',
                          ),
                        ),
                      ),
                      r.reason
                        ? h(
                            'div',
                            { className: 'tp-hint', style: { overflowWrap: 'anywhere' } },
                            `判定依据：${r.reason}`,
                          )
                        : null,
                    )
                  }),
                ),
          ),
          activeRun.findings.length > 0
            ? h(
                'div',
                { className: 'tp-panel tp-p-3 tp-stack' },
                h('h3', null, `发现问题与提示（${activeRun.findings.length}）`),
                activeRun.findings.map((f, idx) =>
                  h(
                    'div',
                    { key: idx, className: 'tp-surface-box tp-stack', style: { gap: 4 } },
                    h(
                      'div',
                      { className: 'tp-row tp-gap-2 tp-flex-wrap' },
                      h(
                        'span',
                        { className: `tp-pill ${f.severity === 'high' ? 'tp-pill-red' : 'tp-pill-amber'}` },
                        f.severity ?? 'low',
                      ),
                      f.kind ? h('span', { className: 'tp-pill tp-pill-gray' }, f.kind) : null,
                      h('strong', null, f.title ?? ''),
                    ),
                    h('div', { className: 'tp-hint', style: { overflowWrap: 'anywhere' } }, f.detail ?? ''),
                  ),
                ),
              )
            : null,
        )

    return h(
      'div',
      { className: 'tp-stack' },
      h(
        'div',
        { className: 'tp-flex-between tp-flex-wrap tp-gap-2' },
        h(Seg, {
          value: viewMode,
          items: [
            { value: 'list', label: `测试任务（${tasks.length}）` },
            { value: 'live', label: `执行现场${hasActiveRuns ? ' · 运行中' : ''}` },
            { value: 'result', label: `核对结果（${autoRuns.length}）` },
          ],
          onChange: (val: string) => setViewMode(val as 'list' | 'live' | 'result'),
        }),
        h(
          'span',
          { className: 'tp-hint' },
          '真实浏览器探索 + 同源 /api/* 响应捕获 + 真实模型交叉核对',
        ),
      ),
      h(ErrorBanner, { error: tasksQ.error ?? runsQ.error }),
      viewMode === 'list' ? listView : viewMode === 'live' ? liveView : resultView,
      previewShot
        ? h(
            Modal,
            {
              title: `证据截图 · ${previewShot.title}`,
              onClose: () => setPreviewShot(null),
              footer: h(Button, { onClick: () => setPreviewShot(null) }, '关闭'),
            },
            h('img', {
              className: 'tp-evidence-img',
              src: artifactUrl(previewShot.runId, previewShot.path),
              alt: previewShot.title,
            }),
          )
        : null,
    )
  }

  return { WebAutonomousPage }
}
