/**
 * 功能测试概览视图。
 */
import type { ClientKit } from '../../kit.js'
import { FUNCTIONAL_ACTIONS, type OverviewData, type DocItem } from './types.js'
import { MODULES, isDefectModuleVisible, moduleHostKey, normalizeSettings, submenuKey } from '../../workbench-config.js'
import { toErrorMessage } from '../../../shared/utils.js'

type HiddenPlanModuleId = 'api' | 'web' | 'app' | 'perf'

interface HiddenPlanAlertItem {
  planId: string
  planType: 'plan' | 'perfplan'
  moduleId: HiddenPlanModuleId
  moduleName: string
  planName: string
  cron: string
  running: boolean
  inconsistent: boolean
  autoPaused: boolean
  failed: boolean
  missed: boolean
  missedCount: number
  missedCountCapped: boolean
  missedSince: string | null
  lastError: string | null
  lastRunAt: string | null
  lastRunId: string | null
  nextRunAt: string | null
  scheduleError: string | null
  suiteId: string | null
  suiteName: string | null
  scenarioId: string | null
  scenarioName: string | null
}

interface HiddenPlanAlertsData {
  hiddenModules: HiddenPlanModuleId[]
  totals: {
    plans: number
    running: number
    failed: number
    autoPaused: number
    missedPlans: number
    missedRuns: number
    attention: number
  }
  modules: Array<{
    moduleId: HiddenPlanModuleId
    moduleName: string
    planCount: number
    runningCount: number
    failedCount: number
    missedPlanCount: number
    missedRunCount: number
    attentionCount: number
  }>
  items: HiddenPlanAlertItem[]
  generatedAt: string
}

export function createOverviewSection(kit: ClientKit) {
  const {
    h,
    useState,
    call,
    useLoad,
    navigateWorkbench,
    requestPageAction,
    startTestModeAiTask,
    nowText,
    Badge,
    ActionMenu,
    Button,
    Modal,
    NavButton,
    QuickStartGrid,
    PageHead,
    ErrorBanner,
    Empty,
    StatCard,
    ProgressRow,
    RunDrawer,
    EntityRef,
    TableFrame,
    buildRequirementOrganizeTask,
    getSharedSettingsSnap,
    publishSharedSettings,
    Pager,
    usePaged,
  } = kit

  /** 近 N 天运行趋势折线图：Y 轴刻度、水平网格线、逐点 Tooltip 与峰值标注。 */
  function TrendLineChart(props: { days: Array<{ date: string; passed: number; failed: number }> }): JSX.Element {
    const days = props.days
    const width = 560
    const height = 176
    const padL = 34
    const padR = 14
    const padT = 16
    const padB = 26
    const plotW = width - padL - padR
    const plotH = height - padT - padB
    const rawMax = Math.max(1, ...days.map((day) => Math.max(day.passed, day.failed)))
    const magnitude = Math.pow(10, Math.floor(Math.log10(rawMax)))
    const ratio = rawMax / magnitude
    const step = ratio <= 2 ? magnitude / 2 : ratio <= 5 ? magnitude : magnitude * 2
    const yMax = Math.max(step, Math.ceil(rawMax / step) * step)
    const xAt = (index: number): number => padL + (days.length <= 1 ? plotW / 2 : (index * plotW) / (days.length - 1))
    const yAt = (value: number): number => padT + plotH - (value / yMax) * plotH
    const tickValues = [0, yMax / 2, yMax]
    const pointsOf = (pick: (day: { passed: number; failed: number }) => number): string =>
      days.map((day, index) => `${xAt(index)},${yAt(pick(day))}`).join(' ')
    const areaOf = (pick: (day: { passed: number; failed: number }) => number): string => {
      if (days.length === 0) return ''
      const baseline = padT + plotH
      const pts = days.map((day, index) => `${xAt(index)},${yAt(pick(day))}`).join(' ')
      return `${xAt(0)},${baseline} ${pts} ${xAt(days.length - 1)},${baseline}`
    }
    const peakIndex = days.reduce(
      (best, day, index) => (day.passed + day.failed > days[best].passed + days[best].failed ? index : best),
      0,
    )
    const peak = days[peakIndex]
    const totalPassed = days.reduce((sum, day) => sum + day.passed, 0)
    const totalFailed = days.reduce((sum, day) => sum + day.failed, 0)
    const peakText = `峰值 ${peak.date.slice(5)}：通过 ${peak.passed} · 失败 ${peak.failed}`
    return h(
      'div',
      { className: 'tp-trend-chart' },
      h(
        'div',
        { className: 'tp-legend' },
        h(
          'span',
          { className: 'tp-legend-item' },
          h('span', { className: 'tp-legend-dot tp-legend-dot-pass' }),
          `通过 ${totalPassed}`,
        ),
        h(
          'span',
          { className: 'tp-legend-item' },
          h('span', { className: 'tp-legend-dot tp-legend-dot-fail' }),
          `失败 ${totalFailed}`,
        ),
      ),
      h(
        'svg',
        {
          viewBox: `0 0 ${width} ${height}`,
          role: 'img',
          'aria-label': `近 ${days.length} 天运行趋势：通过 ${totalPassed} 次，失败 ${totalFailed} 次，${peakText}`,
          className: 'tp-w-full tp-block',
          style: { height: 'auto' },
        },
        tickValues.map((tick) =>
          h(
            'g',
            { key: `tick-${tick}` },
            h('line', {
              x1: padL,
              y1: yAt(tick),
              x2: width - padR,
              y2: yAt(tick),
              stroke: 'var(--tp-border-1)',
              strokeWidth: 1,
              strokeDasharray: tick === 0 ? undefined : '3 4',
            }),
            h(
              'text',
              {
                x: padL - 8,
                y: yAt(tick) + 3.5,
                textAnchor: 'end',
                fontSize: 'var(--tp-fs-sm)',
                fill: 'var(--tp-text-tertiary)',
              },
              String(Math.round(tick)),
            ),
          ),
        ),
        h('line', {
          x1: xAt(peakIndex),
          y1: yAt(Math.max(peak.passed, peak.failed)),
          x2: xAt(peakIndex),
          y2: padT + plotH,
          stroke: 'var(--tp-border-3)',
          strokeDasharray: '2 3',
          strokeWidth: 1,
        }),
        h(
          'defs',
          null,
          h(
            'linearGradient',
            { id: 'tpTrendPassGrad', x1: '0', y1: '0', x2: '0', y2: '1' },
            h('stop', { offset: '0%', stopColor: 'var(--tp-chart-pass)', stopOpacity: '0.20' }),
            h('stop', { offset: '100%', stopColor: 'var(--tp-chart-pass)', stopOpacity: '0.01' }),
          ),
          h(
            'linearGradient',
            { id: 'tpTrendFailGrad', x1: '0', y1: '0', x2: '0', y2: '1' },
            h('stop', { offset: '0%', stopColor: 'var(--tp-chart-fail)', stopOpacity: '0.16' }),
            h('stop', { offset: '100%', stopColor: 'var(--tp-chart-fail)', stopOpacity: '0.01' }),
          ),
        ),
        h('polygon', { points: areaOf((day) => day.passed), fill: 'url(#tpTrendPassGrad)' }),
        h('polygon', { points: areaOf((day) => day.failed), fill: 'url(#tpTrendFailGrad)' }),
        h('polyline', {
          points: pointsOf((day) => day.passed),
          fill: 'none',
          stroke: 'var(--tp-chart-pass)',
          strokeWidth: 2,
          strokeLinejoin: 'round',
          strokeLinecap: 'round',
        }),
        h('polyline', {
          points: pointsOf((day) => day.failed),
          fill: 'none',
          stroke: 'var(--tp-chart-fail)',
          strokeWidth: 2,
          strokeLinejoin: 'round',
          strokeLinecap: 'round',
        }),
        days.map((day, index) =>
          h(
            'g',
            { key: day.date },
            h('title', null, `${day.date}：通过 ${day.passed} 次，失败 ${day.failed} 次`),
            h('circle', {
              cx: xAt(index),
              cy: yAt(day.passed),
              r: 3.2,
              fill: 'var(--tp-chart-pass)',
              stroke: 'var(--tp-bg-card)',
              strokeWidth: 1.4,
            }),
            h('circle', {
              cx: xAt(index),
              cy: yAt(day.failed),
              r: 3.2,
              fill: 'var(--tp-chart-fail)',
              stroke: 'var(--tp-bg-card)',
              strokeWidth: 1.4,
            }),
            h(
              'text',
              {
                x: xAt(index),
                y: height - 8,
                textAnchor: 'middle',
                fontSize: 'var(--tp-fs-sm)',
                fill: 'var(--tp-text-tertiary)',
              },
              day.date.slice(5),
            ),
          ),
        ),
        h('text', { x: padL, y: padT - 2, fontSize: 'var(--tp-fs-sm)', fill: 'var(--tp-text-tertiary)' }, peakText),
      ),
    )
  }

  function OverviewTab(): JSX.Element {
    // 隐藏/恢复模块会更新共享设置；概览须随之重取，才能即时显示或收起隐藏模块的计划提醒。
    const sharedSettings = getSharedSettingsSnap()
    const overview = useLoad<OverviewData>(() => call('/tp/api/overview'), [sharedSettings.data])
    const docs = useLoad<{ items: DocItem[] }>(() => call('/tp/api/docs'), [])
    const aiBatches = useLoad<{
      items: Array<{
        id: string
        skill: string
        objectType: string
        totalCount: number
        status: string
        createdAt: string
      }>
    }>(() => call('/tp/api/ai-batches').catch(() => ({ items: [] })), [])
    const [recordsOpen, setRecordsOpen] = useState(false)
    const [versionsOpen, setVersionsOpen] = useState(false)
    const [versionLabel, setVersionLabel] = useState('')
    const [versionNote, setVersionNote] = useState('')
    const [versionBusy, setVersionBusy] = useState(false)
    const [versionError, setVersionError] = useState<string | null>(null)
    const workspaceVersions = useLoad<{
      currentLabel: string
      items: Array<{
        id: string
        label: string
        note?: string
        createdAt: string
        counts?: Record<string, number>
      }>
    }>(() => call('/tp/api/workspace-versions').catch(() => ({ currentLabel: '当前工作版', items: [] })), [])
    const [openRunId, setOpenRunId] = useState<string | null>(null)
    const [aiBusy, setAiBusy] = useState(false)
    const [aiError, setAiError] = useState<string | null>(null)
    const [aiSessionId, setAiSessionId] = useState<string | null>(null)
    const [restoringHiddenModule, setRestoringHiddenModule] = useState<HiddenPlanModuleId | null>(null)
    const [restoreHiddenError, setRestoreHiddenError] = useState<string | null>(null)
    const counts = overview.data?.counts
    const progress = overview.data?.progress
    const modules = overview.data?.modules ?? []
    const recentRuns = overview.data?.recentRuns ?? []
    const recentAiBatches = (aiBatches.data?.items ?? []).slice(0, 3)
    const hiddenPlanAlerts = (overview.data as (OverviewData & { hiddenPlanAlerts?: HiddenPlanAlertsData }) | null)
      ?.hiddenPlanAlerts
    const docItems = docs.data?.items ?? []
    const openClarifications = counts?.openClarifications ?? 0
    const draftRules = progress ? progress.rules.total - progress.rules.confirmed : 0
    const draftTps = progress ? progress.testpoints.total - progress.testpoints.confirmed : 0
    const draftCases = progress ? progress.cases.total - progress.cases.confirmed : 0
    const failedRuns = recentRuns.filter((item) => item.status === 'failed' || item.status === 'error')
    const trendFailed = (overview.data?.runsTrend ?? []).reduce((sum: number, day: any) => sum + (day.failed ?? 0), 0)
    const refreshAll = (): void => {
      overview.reload()
      docs.reload()
      aiBatches.reload()
      workspaceVersions.reload()
    }
    const saveWorkspaceVersion = async (): Promise<void> => {
      setVersionBusy(true)
      setVersionError(null)
      try {
        await call('/tp/api/workspace-versions', {
          method: 'POST',
          body: JSON.stringify({ label: versionLabel.trim(), note: versionNote.trim() }),
        })
        setVersionLabel('')
        setVersionNote('')
        workspaceVersions.reload()
      } catch (err) {
        setVersionError(toErrorMessage(err))
      } finally {
        setVersionBusy(false)
      }
    }
    const organize = async (): Promise<void> => {
      setAiBusy(true)
      setAiError(null)
      setAiSessionId(null)
      try {
        const task = await buildRequirementOrganizeTask()
        const sessionId = await startTestModeAiTask(task)
        setAiSessionId(sessionId)
      } catch (cause) {
        setAiError(toErrorMessage(cause))
      } finally {
        setAiBusy(false)
      }
    }
    /** 恢复隐藏模块并直达其计划页：先 PATCH 设置（含共享设置同步），再导航；否则隐藏模块会被路由回退到功能测试。 */
    const restoreHiddenModule = async (moduleId: HiddenPlanModuleId): Promise<void> => {
      setRestoringHiddenModule(moduleId)
      setRestoreHiddenError(null)
      try {
        const mod = MODULES.find((item) => item.id === moduleId)
        // 隐藏父模块会同步关闭其全部子菜单；经提醒恢复时一并复位，避免只剩「执行计划」可见。
        const submenusPatch: Record<string, null> = {}
        for (const page of mod?.groups.flatMap((group) => group.items) ?? [])
          submenusPatch[submenuKey(moduleId, page.id)] = null
        const patch = { modules: { [moduleHostKey(moduleId)]: true }, submenus: submenusPatch }
        const data = await call('/tp/api/settings', { method: 'PATCH', body: JSON.stringify(patch) })
        const current = getSharedSettingsSnap().data ?? normalizeSettings(undefined)
        const fallback = normalizeSettings({
          modules: { ...current.modules, ...patch.modules },
          submenus: { ...current.submenus },
        })
        publishSharedSettings({
          data: data?.settings ? normalizeSettings(data.settings) : fallback,
          flash: '已恢复模块显示',
          error: null,
        })
        navigateWorkbench(moduleId, 'plans')
        overview.reload()
      } catch (err) {
        setRestoreHiddenError(toErrorMessage(err))
      } finally {
        setRestoringHiddenModule(null)
      }
    }
    const pagedModules = usePaged(modules)
    return h(
      'div',
      { className: 'tp-grid', style: { gridTemplateColumns: '1fr' } },
      h(ErrorBanner, { error: overview.error ?? aiError }),
      h(PageHead, {
        title: '快速开始',
        moduleId: 'testsuite',
        subtitle: '聚焦功能测试全流程：从需求文档拆解业务规则、测试点与功能用例，并在下方查看当前设计进度。',
        actions: [
          h(
            'button',
            {
              key: 'workspace-version',
              type: 'button',
              className: 'tp-btn tp-btn-sm',
              'aria-label': '项目版本',
              title: '查看已保存的工作版快照或保存当前工作版',
              onClick: () => setVersionsOpen(true),
            },
            `项目版本：${workspaceVersions.data?.currentLabel || '当前工作版'}`,
          ),
          h(Button, { key: 'refresh', size: 'sm', onClick: refreshAll, title: '重新拉取功能测试资产与文档' }, '刷新'),
          h(
            Button,
            {
              key: 'organize',
              size: 'sm',
              onClick: () => {
                void organize()
              },
              disabled: aiBusy,
              title: '新开测试模式会话并发送提示词，把需求文档拆解为业务规则与测试点草稿',
            },
            aiBusy ? '准备中…' : '整理需求',
          ),
          h(ActionMenu, {
            key: 'more',
            label: '更多',
            items: [
              { key: 'records', label: '需求整理记录', onClick: () => setRecordsOpen(true) },
              { key: 'experience', label: '经验沉淀', onClick: () => navigateWorkbench('testsuite', 'experience') },
            ],
          }),
          h(NavButton, { key: 'testpoints', moduleId: 'testsuite', pageId: 'testpoints', size: 'sm' }, '查看测试点'),
        ],
      }),
      aiSessionId ? h('div', { className: 'tp-hint' }, '已打开测试模式新会话并发送提示词，AI 正在拆解需求。') : null,
      h(QuickStartGrid, {
        subtitle: '可任选入口；测试设计以需求为主，代码分析仅作辅助参考。',
        cards: [
          {
            title: '接入需求',
            tag: '项目文档',
            desc: '上传文件、粘贴文本或登记外部链接，沉淀为功能测试设计的统一依据。',
            status: (counts?.docs ?? 0) > 0 ? `已接入 ${counts?.docs ?? 0} 篇需求` : '未接入需求',
            cta: '前往项目文档 →',
            onClick: () => navigateWorkbench('testsuite', 'docs'),
          },
          {
            title: '整理需求与测试点',
            tag: '测试模式',
            desc: '携带需求上下文进入测试模式，由你确认后生成业务规则与测试点草稿。',
            status: (counts?.testpoints ?? 0) > 0 ? `已有 ${counts?.testpoints ?? 0} 个测试点` : '待整理',
            cta: '打开测试模式 →',
            disabled: aiBusy,
            onClick: () => {
              void organize()
            },
          },
          {
            title: '校准用例规范',
            tag: '用例规范',
            desc: '上传团队样例用例，由 AI 提炼字段级规范草案作为生成依据。',
            status: '推荐 · 可跳过',
            cta: '配置用例规范 →',
            onClick: () => navigateWorkbench('testsuite', 'case-specs'),
          },
          {
            title: '生成与评审用例',
            tag: '测试设计',
            desc: '按「团队规范 > 内置规范」生成用例草稿，评审确认后进入用例库。',
            status: (counts?.cases ?? 0) > 0 ? `已有 ${counts?.cases ?? 0} 条用例` : '暂无用例',
            cta: '进入测试用例 →',
            onClick: () => navigateWorkbench('testsuite', 'cases'),
          },
        ],
      }),
      h(
        'div',
        { className: 'tp-qs-aux' },
        h('span', { className: 'tp-qs-aux-label' }, '辅助分析（可选）'),
        h(
          'button',
          {
            type: 'button',
            className: 'tp-qs-aux-link',
            onClick: () => navigateWorkbench('testsuite', 'change-impact'),
          },
          '查看代码变更影响',
        ),
        h(
          'button',
          {
            type: 'button',
            className: 'tp-qs-aux-link',
            onClick: () =>
              requestPageAction('testsuite', 'change-impact', FUNCTIONAL_ACTIONS.openChangeImpact, {
                tab: 'regression',
              }),
          },
          '整理回归清单',
        ),
        recentAiBatches.length > 0
          ? h(
              'button',
              {
                type: 'button',
                className: 'tp-qs-aux-link',
                onClick: () =>
                  requestPageAction('testsuite', 'settings-data', FUNCTIONAL_ACTIONS.openSettingsData, {
                    tab: 'batches',
                  }),
              },
              `近期 AI 写入批次（${aiBatches.data?.items?.length ?? recentAiBatches.length}）`,
            )
          : null,
      ),
      hiddenPlanAlerts && hiddenPlanAlerts.items.length > 0
        ? h(
            'div',
            { className: 'tp-panel tp-hidden-alert-panel', 'data-tp-hidden-plan-alerts': 'true' },
            h(
              'div',
              { className: 'tp-panel-head tp-flex-wrap tp-gap-2' },
              h('h3', null, `隐藏模块后台计划提醒（${hiddenPlanAlerts.items.length}）`),
              h(
                'span',
                { className: 'tp-hint' },
                `后台运行 ${hiddenPlanAlerts.totals.running} · 失败 ${hiddenPlanAlerts.totals.failed} · 已错过 ${hiddenPlanAlerts.totals.missedRuns} 次`,
              ),
            ),
            h(
              'div',
              { className: 'tp-p-4 tp-flex-col tp-gap-3' },
              h(
                'div',
                { className: 'tp-hint tp-m-0' },
                '以下模块已从左侧隐藏，但其中仍有启用中的定时 / 压测计划会在后台触发。请恢复模块查看与管理，或到计划页暂停这些计划；校验失败被自动暂停的计划与最近失败也会保留在这里。',
              ),
              restoreHiddenError
                ? h(
                    'div',
                    { className: 'tp-error tp-text-sm', 'data-tp-restore-error': 'true' },
                    `恢复模块失败：${restoreHiddenError}`,
                  )
                : null,
              hiddenPlanAlerts.items.map((item) =>
                h(
                  'div',
                  {
                    key: `${item.planType}:${item.planId}`,
                    'data-tp-hidden-plan': item.planId,
                    'data-tp-hidden-plan-module': item.moduleId,
                    className: 'tp-surface-box tp-flex-col',
                    style: { gap: 5 },
                  },
                  h(
                    'div',
                    { className: 'tp-flex-row tp-flex-wrap' },
                    h('span', { className: 'tp-badge tp-badge-deprecated' }, item.moduleName),
                    h('strong', { className: 'tp-text-base' }, item.planName),
                    h('span', { className: 'tp-mono tp-hint' }, item.planId),
                    item.missed
                      ? h(
                          'span',
                          { className: 'tp-badge tp-badge-failed' },
                          item.missedCountCapped ? `已错过 ${item.missedCount}+ 次` : `已错过 ${item.missedCount} 次`,
                        )
                      : null,
                    item.failed ? h('span', { className: 'tp-badge tp-badge-failed' }, '最近运行失败') : null,
                    item.inconsistent ? h('span', { className: 'tp-badge tp-badge-rejected' }, '状态不一致') : null,
                    item.scheduleError ? h('span', { className: 'tp-badge tp-badge-failed' }, '调度条件未满足') : null,
                    !item.running && item.autoPaused
                      ? h('span', { className: 'tp-badge tp-badge-rejected' }, '已自动暂停')
                      : null,
                  ),
                  h(
                    'div',
                    { className: 'tp-flex-row tp-gap-3 tp-flex-wrap tp-text-sm' },
                    h('span', { className: 'tp-hint' }, `cron ${item.cron}`),
                    item.running
                      ? h(
                          'span',
                          { className: 'tp-hint' },
                          item.nextRunAt ? `下次触发 ${nowText(item.nextRunAt)}` : '下次触发时间未知',
                        )
                      : h(
                          'span',
                          { className: 'tp-hint' },
                          item.autoPaused ? '已自动暂停，不会自动恢复' : '已暂停，不再后台运行',
                        ),
                    h(
                      'span',
                      { className: 'tp-hint' },
                      item.lastRunAt ? `最近运行 ${nowText(item.lastRunAt)}` : '尚无运行记录',
                    ),
                    item.suiteName ? h('span', { className: 'tp-hint' }, `套件 ${item.suiteName}`) : null,
                    item.scenarioName ? h('span', { className: 'tp-hint' }, `场景 ${item.scenarioName}`) : null,
                  ),
                  item.lastError
                    ? h('div', { className: 'tp-error tp-text-sm tp-m-0 tp-break-word' }, `最近错误：${item.lastError}`)
                    : null,
                  item.missed
                    ? h(
                        'div',
                        { className: 'tp-hint tp-m-0 tp-text-sm' },
                        `按 cron 推算，自 ${item.missedSince ? nowText(item.missedSince) : '上次运行/启停'} 起有 ${item.missedCount}${item.missedCountCapped ? '+' : ''} 次到达触发时间但未见运行记录（可能被暂停、错过或宿主未启动）。`,
                      )
                    : null,
                  item.scheduleError
                    ? h('div', { className: 'tp-hint tp-m-0 tp-text-sm' }, `调度检查：${item.scheduleError}`)
                    : null,
                  h(
                    'div',
                    { className: 'tp-flex-row tp-flex-wrap', style: { marginTop: 2 } },
                    h(
                      Button,
                      {
                        size: 'sm',
                        variant: 'primary',
                        disabled: restoringHiddenModule !== null,
                        onClick: () => {
                          void restoreHiddenModule(item.moduleId)
                        },
                      },
                      restoringHiddenModule === item.moduleId ? '正在恢复…' : '恢复模块并查看计划',
                    ),
                    h(
                      Button,
                      { size: 'sm', onClick: () => navigateWorkbench('settings', 'general') },
                      '去设置恢复模块',
                    ),
                  ),
                ),
              ),
            ),
          )
        : null,
      h('h2', { className: 'tp-section-heading' }, '测试概览'),
      h(
        'div',
        { className: 'tp-grid' },
        h(StatCard, { label: '来源文档', value: counts?.docs ?? '—' }),
        h(StatCard, { label: '功能模块', value: counts?.functionModules ?? '—' }),
        h(StatCard, { label: '业务规则', value: counts?.businessRules ?? '—' }),
        h(StatCard, { label: '测试点', value: counts?.testpoints ?? '—' }),
      ),
      h(
        'div',
        { className: 'tp-dash-grid' },
        h(
          'div',
          { className: 'tp-panel' },
          h('div', { className: 'tp-panel-head' }, h('h3', null, '测试设计进度')),
          h(
            'div',
            { className: 'tp-progress-body' },
            progress
              ? [
                  h(ProgressRow, {
                    key: 'rules',
                    label: '已确认业务规则',
                    current: progress.rules.confirmed,
                    total: progress.rules.total,
                  }),
                  h(ProgressRow, {
                    key: 'tps',
                    label: '已确认测试点',
                    current: progress.testpoints.confirmed,
                    total: progress.testpoints.total,
                  }),
                  h(ProgressRow, {
                    key: 'cases',
                    label: '已确认测试用例',
                    current: progress.cases.confirmed,
                    total: progress.cases.total,
                  }),
                ]
              : h(Empty, {
                  text: overview.loading ? '加载中…' : '暂无进度数据',
                  hint: overview.loading ? undefined : '加载失败时可点击右上角「刷新」重试。',
                }),
          ),
        ),
        h(
          'div',
          { className: 'tp-panel' },
          h(
            'div',
            { className: 'tp-panel-head tp-followup-panel-head' },
            h('h3', null, '需要跟进'),
            h(NavButton, { moduleId: 'api', pageId: 'reports', size: 'sm' }, '查看测试报告'),
          ),
          h(
            'div',
            { className: 'tp-p-4 tp-flex-col tp-gap-3' },
            h(
              'div',
              { className: 'tp-grid-2' },
              [
                {
                  label: '待确认测试点',
                  count: draftTps,
                  pageId: 'testpoints',
                  action: FUNCTIONAL_ACTIONS.filterTestpoints,
                  payload: { status: 'draft', label: '仅看待确认测试点' },
                },
                {
                  label: '待确认用例',
                  count: draftCases,
                  pageId: 'cases',
                  action: FUNCTIONAL_ACTIONS.filterCases,
                  payload: { status: 'draft', label: '仅看待确认用例' },
                },
                {
                  label: '草稿业务规则',
                  count: draftRules,
                  pageId: 'business-rules',
                  action: FUNCTIONAL_ACTIONS.filterRules,
                  payload: { status: 'draft', label: '仅看草稿业务规则' },
                },
                {
                  label: '待澄清事项',
                  count: openClarifications,
                  pageId: 'clarifications',
                  action: FUNCTIONAL_ACTIONS.filterClarifications,
                  payload: { status: 'open', label: '仅看待澄清事项' },
                },
              ].map((metric) =>
                h(
                  'button',
                  {
                    key: metric.label,
                    type: 'button',
                    className: 'tp-metric-tile',
                    onClick: () => requestPageAction('testsuite', metric.pageId, metric.action, metric.payload),
                  },
                  h('span', { className: 'tp-metric-tile-label' }, metric.label),
                  h(
                    'strong',
                    {
                      className:
                        metric.count > 0 ? 'tp-metric-tile-val tp-metric-tile-val-accent' : 'tp-metric-tile-val',
                    },
                    String(metric.count),
                  ),
                ),
              ),
            ),
            failedRuns.length > 0
              ? h(
                  'div',
                  { className: 'tp-divider-top tp-flex-col tp-gap-1' },
                  h(
                    'div',
                    { className: 'tp-text-sm tp-text-secondary tp-fw-500' },
                    `最近失败运行（${failedRuns.length}）`,
                  ),
                  failedRuns.slice(0, 3).map((run) =>
                    h(
                      'button',
                      {
                        key: run.id,
                        type: 'button',
                        className: 'tp-run-mini-row',
                        onClick: () => setOpenRunId(run.id),
                      },
                      h(
                        'span',
                        { className: 'tp-inline-flex tp-gap-2' },
                        h('span', { className: 'tp-mono' }, run.id),
                        h('span', { className: 'tp-hint' }, run.kind),
                        h(Badge, { status: run.status }),
                      ),
                      h('span', { className: 'tp-hint' }, nowText(run.startedAt)),
                    ),
                  ),
                )
              : h(
                  'div',
                  { className: 'tp-hint tp-divider-top' },
                  trendFailed > 0
                    ? `近 7 天失败 ${trendFailed} 次；最近 3 条运行已无失败。`
                    : isDefectModuleVisible()
                      ? `近期无失败运行 · 当前未关闭缺陷 ${counts?.openDefects ?? 0} 个。`
                      : '近期无失败运行。',
                ),
          ),
        ),
      ),
      h(
        'div',
        { className: 'tp-panel' },
        h(
          'div',
          { className: 'tp-panel-head' },
          h(
            'div',
            { className: 'tp-row tp-gap-2 tp-flex-wrap', style: { alignItems: 'baseline' } },
            h('h3', null, `功能模块进度（${counts?.functionModules ?? modules.length}）`),
            (counts?.functionModules ?? modules.length) > modules.length
              ? h('span', { className: 'tp-hint' }, `仅展示最近更新的 ${modules.length} 个`)
              : null,
          ),
          h(NavButton, { moduleId: 'testsuite', pageId: 'function-modules', size: 'sm' }, '查看全部模块'),
        ),
        modules.length > 0
          ? h(
              TableFrame,
              {
                tableId: 'func-overview-modules',
                className: 'tp-table',
                columns: [
                  { label: '功能模块', narrow: 'primary' },
                  { label: '业务规则', compact: true, narrow: 'secondary' },
                  { label: '测试点', compact: true, narrow: 'secondary' },
                  { label: '待澄清', compact: true, narrow: 'secondary' },
                  { label: '状态', compact: true, narrow: 'badge' },
                  { label: '操作' },
                ],
              },
              h(
                'tbody',
                null,
                pagedModules.items.map((module: any) =>
                  h(
                    'tr',
                    { key: module.id },
                    h(
                      'td',
                      null,
                      h(EntityRef, {
                        id: module.id,
                        name: module.name,
                        onClick: () =>
                          requestPageAction('testsuite', 'function-modules', FUNCTIONAL_ACTIONS.filterModules, {
                            openId: module.id,
                          }),
                      }),
                    ),
                    h('td', { className: 'tp-mono', 'data-label': '业务规则' }, String(module.ruleCount)),
                    h('td', { className: 'tp-mono', 'data-label': '测试点' }, String(module.testpointCount ?? 0)),
                    h(
                      'td',
                      { className: 'tp-mono', 'data-label': '待澄清' },
                      String(module.openClarificationCount ?? 0),
                    ),
                    h('td', null, h(Badge, { status: module.status })),
                    h(
                      'td',
                      { className: 'tp-table-actions' },
                      h(
                        Button,
                        {
                          size: 'sm',
                          onClick: () =>
                            requestPageAction('testsuite', 'testpoints', FUNCTIONAL_ACTIONS.filterTestpoints, {
                              moduleId: module.id,
                              label: `模块：${module.name}`,
                            }),
                        },
                        '查看测试点',
                      ),
                    ),
                  ),
                ),
              ),
            )
          : h(Empty, {
              text: '从第一份需求文档开始',
              hint: '在「项目文档」粘贴 PRD，或先新建功能模块；再用右上角「整理需求」让 AI 生成规则与测试点草稿。',
              action: h(
                'div',
                { className: 'tp-row' },
                h(NavButton, { moduleId: 'testsuite', pageId: 'docs', variant: 'default', size: 'sm' }, '去项目文档'),
                h(NavButton, { moduleId: 'testsuite', pageId: 'function-modules', size: 'sm' }, '新建功能模块'),
              ),
            }),
        h(Pager, { page: pagedModules.page, total: modules.length, onPage: pagedModules.setPage }),
      ),
      h(
        'div',
        { className: 'tp-dash-grid' },
        h(
          'div',
          { className: 'tp-panel' },
          h('div', { className: 'tp-panel-head' }, h('h3', null, '近 7 天运行趋势')),
          (() => {
            const trend = overview.data?.runsTrend ?? []
            const totals = trend.reduce((sum: number, day: any) => sum + day.passed + day.failed, 0)
            if (trend.length === 0 || totals === 0)
              return h(Empty, { text: '近 7 天暂无运行记录，执行用例或接口回放后这里会出现趋势。' })
            return h(TrendLineChart, { days: trend })
          })(),
        ),
        isDefectModuleVisible()
          ? h(
              'div',
              { className: 'tp-panel' },
              h('div', { className: 'tp-panel-head' }, h('h3', null, '缺陷严重级分布')),
              (() => {
                const severity = overview.data?.defectSeverity ?? {}
                const rows = [
                  { key: 'blocker', label: '阻断', color: 'var(--tp-danger-text)' },
                  { key: 'critical', label: '严重', color: 'var(--tp-warning-text)' },
                  { key: 'normal', label: '一般', color: 'var(--tp-info-text)' },
                  { key: 'minor', label: '轻微', color: 'var(--tp-text-tertiary)' },
                ]
                const total = rows.reduce((sum, row) => sum + (severity[row.key] ?? 0), 0)
                if (total === 0) return h(Empty, { text: '暂无缺陷记录' })
                return h(
                  'div',
                  { className: 'tp-sev-list' },
                  rows.map((row) =>
                    h(
                      'div',
                      { key: row.key, className: 'tp-sev-row' },
                      h('span', { className: 'tp-sev-name' }, row.label),
                      h(
                        'div',
                        { className: 'tp-sev-bar' },
                        h('div', {
                          style: {
                            width: String(Math.round(((severity[row.key] ?? 0) / total) * 100)) + '%',
                            background: row.color,
                          },
                        }),
                      ),
                      h('span', { className: 'tp-sev-num' }, String(severity[row.key] ?? 0)),
                    ),
                  ),
                )
              })(),
            )
          : null,
      ),
      openRunId ? h(RunDrawer, { runId: openRunId, onClose: () => setOpenRunId(null) }) : null,
      recordsOpen
        ? h(
            Modal,
            {
              title: '需求整理记录',
              description: '最近的需求文档与整理结果；业务规则、测试点、待澄清分别记录在对应资产页。',
              wide: true,
              onClose: () => setRecordsOpen(false),
              footer: [
                h(Button, { key: 'close', onClick: () => setRecordsOpen(false) }, '关闭'),
                h(NavButton, { key: 'docs', moduleId: 'testsuite', pageId: 'docs', variant: 'primary' }, '去项目文档'),
              ],
            },
            docItems.length === 0
              ? h(Empty, {
                  text: '暂无需求文档',
                  hint: '在「项目文档」粘贴 PRD 或上传文件，再用「整理需求」生成草稿。',
                })
              : h(
                  TableFrame,
                  {
                    className: 'tp-table',
                    tableId: 'functional-overview-docs',
                    columns: [
                      { label: '编号', width: '14%', align: 'left', compact: true, narrow: 'secondary' },
                      { label: '标题', width: '44%', align: 'left', narrow: 'primary' },
                      { label: '格式', width: '12%', align: 'center', compact: true, narrow: 'hidden' },
                      { label: '状态', width: '12%', align: 'center', compact: true, narrow: 'badge' },
                      {
                        label: '更新时间',
                        width: '18%',
                        align: 'right',
                        optional: true,
                        compact: true,
                        narrow: 'hidden',
                      },
                    ],
                  },
                  h(
                    'tbody',
                    null,
                    docItems
                      .slice(0, 20)
                      .map((doc) =>
                        h(
                          'tr',
                          { key: doc.id },
                          h('td', { className: 'tp-mono' }, doc.id),
                          h('td', null, doc.title),
                          h('td', { className: 'tp-hint' }, doc.format),
                          h('td', null, h(Badge, { status: doc.status })),
                          h('td', { className: 'tp-hint' }, nowText(doc.updatedAt)),
                        ),
                      ),
                  ),
                ),
          )
        : null,
      versionsOpen
        ? h(
            Modal,
            {
              title: '项目版本',
              description: '查看当前工作区已保存的工作版快照，或保存当前资产计数作为基线版本。',
              onClose: () => setVersionsOpen(false),
              footer: [
                h(
                  Button,
                  { key: 'close', onClick: () => setVersionsOpen(false) },
                  '关闭',
                ),
              ],
            },
            h(
              'div',
              { className: 'tp-flex-col tp-gap-3' },
              h(
                'div',
                { className: 'tp-surface-box tp-flex-col tp-gap-2' },
                h('div', { className: 'tp-text-sm' }, '保存当前工作版快照'),
                h('input', {
                  className: 'tp-input',
                  'aria-label': '版本名称',
                  placeholder: '例如：V1 · 商城初始基线（留空自动编号）',
                  value: versionLabel,
                  onChange: (e: React.ChangeEvent<HTMLInputElement>) => setVersionLabel(e.target.value),
                }),
                h('textarea', {
                  className: 'tp-input',
                  rows: 2,
                  'aria-label': '版本备注',
                  placeholder: '备注（可选）：记录本次版本范围或里程碑',
                  value: versionNote,
                  onChange: (e: React.ChangeEvent<HTMLTextAreaElement>) => setVersionNote(e.target.value),
                }),
                versionError ? h('div', { className: 'tp-error tp-text-sm', role: 'alert' }, versionError) : null,
                h(
                  'div',
                  { className: 'tp-flex-row' },
                  h(
                    Button,
                    {
                      size: 'sm',
                      disabled: versionBusy,
                      onClick: () => {
                        void saveWorkspaceVersion()
                      },
                    },
                    versionBusy ? '保存中…' : '保存当前工作版',
                  ),
                ),
              ),
              (workspaceVersions.data?.items ?? []).length === 0
                ? h(Empty, { text: '暂无已保存的版本快照', hint: '点击上方「保存当前工作版」留存资产基线。' })
                : h(
                    'div',
                    { className: 'tp-flex-col tp-gap-2' },
                    (workspaceVersions.data?.items ?? []).map((item) =>
                      h(
                        'div',
                        { key: item.id, className: 'tp-surface-box tp-flex-col', style: { gap: 4 } },
                        h(
                          'div',
                          { className: 'tp-flex-row tp-flex-wrap' },
                          h('span', { className: 'tp-mono tp-hint' }, item.id),
                          h('strong', { className: 'tp-text-sm' }, item.label),
                          h('span', { className: 'tp-hint tp-text-sm' }, nowText(item.createdAt)),
                        ),
                        item.note ? h('div', { className: 'tp-hint tp-text-sm' }, item.note) : null,
                        item.counts
                          ? h(
                              'div',
                              { className: 'tp-hint tp-text-sm' },
                              `文档 ${item.counts.docs ?? 0} · 模块 ${item.counts.functionModules ?? 0} · 规则 ${item.counts.businessRules ?? 0} · 用例 ${item.counts.cases ?? 0} · 接口 ${item.counts.interfaces ?? 0} · 场景 ${item.counts.scenarios ?? 0} · 套件 ${item.counts.suites ?? 0} · 计划 ${item.counts.plans ?? 0}`,
                            )
                          : null,
                      ),
                    ),
                  ),
            ),
          )
        : null,
    )
  }

  return { OverviewTab }
}
