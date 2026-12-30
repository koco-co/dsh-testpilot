/** 性能测试：压测记录与模块概览页面。 */
import type React from 'react'
import type { ClientKit } from '../../kit.js'
import { isDefectModuleVisible, runStatusLabel } from '../../workbench-config.js'
import { toErrorMessage } from '../../../shared/utils.js'
import {
  formatLatency,
  type EnvItem,
  type PerfDatasetItem,
  type PerfPlanItem,
  type PerfResultData,
  type PerfScenarioItem,
  type RunRecord,
} from './types.js'
import type { PerfCollectorItem, PerfPanelItem } from './collectors.js'

type PerfSeriesList = NonNullable<PerfResultData['series']>

/** 两次压测的逐秒曲线叠加：横轴为运行秒数，纵轴按两组数据的最大值归一化。 */
function makePerfCompareSeriesChart(h: ClientKit['h']) {
  return function PerfCompareSeriesChart(props: {
    title: string
    unit: string
    baseline: PerfSeriesList
    current: PerfSeriesList
    pick: (point: PerfSeriesList[number]) => number
  }): JSX.Element {
    const baseline = props.baseline
      .map((point) => ({ ...point, sec: Math.max(0, point.sec) }))
      .sort((a, b) => a.sec - b.sec)
    const current = props.current
      .map((point) => ({ ...point, sec: Math.max(0, point.sec) }))
      .sort((a, b) => a.sec - b.sec)
    if (baseline.length === 0 && current.length === 0) {
      return h(
        'div',
        { className: 'tp-panel' },
        h('div', { className: 'tp-panel-head' }, h('h3', null, props.title)),
        h('p', { className: 'tp-hint' }, '两次运行均为旧版本记录，没有逐秒序列可比。'),
      )
    }
    const maxSec = Math.max(1, ...baseline.map((point) => point.sec), ...current.map((point) => point.sec))
    const maxValue = Math.max(1, ...baseline.map(props.pick), ...current.map(props.pick))
    const left = 28
    const right = 590
    const top = 10
    const bottom = 132
    const x = (sec: number): number => left + (Math.max(0, sec) / maxSec) * (right - left)
    const y = (value: number): number => bottom - (Math.max(0, value) / maxValue) * (bottom - top)
    const points = (list: PerfSeriesList): string =>
      list.map((point) => `${x(point.sec).toFixed(1)},${y(props.pick(point)).toFixed(1)}`).join(' ')
    return h(
      'div',
      { className: 'tp-panel tp-compare-chart-panel' },
      h(
        'div',
        { className: 'tp-panel-head' },
        h('h3', null, props.title),
        h('span', { className: 'tp-hint' }, `峰值 ${maxValue.toLocaleString()} ${props.unit}`),
      ),
      h(
        'div',
        { className: 'tp-compare-legend' },
        h('span', null, h('i', { className: 'tp-compare-dot tp-compare-dot-baseline' }), '基线'),
        h('span', null, h('i', { className: 'tp-compare-dot tp-compare-dot-current' }), '当前'),
      ),
      h(
        'svg',
        {
          className: 'tp-compare-chart',
          viewBox: '0 0 620 155',
          role: 'img',
          'aria-label': `${props.title}：基线与当前运行的逐秒曲线`,
        },
        h('line', { x1: left, y1: bottom, x2: right, y2: bottom, className: 'tp-compare-axis' }),
        h('line', { x1: left, y1: top, x2: left, y2: bottom, className: 'tp-compare-axis' }),
        baseline.length > 0
          ? h('polyline', { className: 'tp-compare-line tp-compare-line-baseline', points: points(baseline) })
          : null,
        current.length > 0
          ? h('polyline', { className: 'tp-compare-line tp-compare-line-current', points: points(current) })
          : null,
        baseline.map((point) =>
          h(
            'circle',
            {
              key: `b-${point.sec}`,
              cx: x(point.sec),
              cy: y(props.pick(point)),
              r: 2.7,
              className: 'tp-compare-point-baseline',
            },
            h('title', null, `基线第 ${point.sec} 秒：${props.pick(point)} ${props.unit}`),
          ),
        ),
        current.map((point) =>
          h(
            'circle',
            {
              key: `c-${point.sec}`,
              cx: x(point.sec),
              cy: y(props.pick(point)),
              r: 2.7,
              className: 'tp-compare-point-current',
            },
            h('title', null, `当前第 ${point.sec} 秒：${props.pick(point)} ${props.unit}`),
          ),
        ),
        h('text', { x: left, y: 150, className: 'tp-compare-axis-label' }, '0s'),
        h('text', { x: right, y: 150, textAnchor: 'end', className: 'tp-compare-axis-label' }, `${maxSec}s`),
      ),
    )
  }
}

export interface PerfMetricDiffRow {
  label: string
  baseText: string
  targetText: string
  deltaText: string
  sentiment: 'better' | 'worse' | 'neutral'
}

function pctDelta(baseVal: number, targetVal: number): string {
  if (baseVal === 0) return targetVal === 0 ? '0.0%' : '+∞'
  const pct = ((targetVal - baseVal) / Math.abs(baseVal)) * 100
  return `${pct >= 0 ? '+' : ''}${pct.toFixed(1)}%`
}

/** 计算两次压测记录的核心指标差值与优化/退化语义（TPS 升高为正向，延迟与错误率升高为负向）。 */
export function computePerfRecordDiff(baseRun: RunRecord, targetRun: RunRecord): PerfMetricDiffRow[] {
  const b = baseRun.perf
  const t = targetRun.perf
  if (!b || !t) return []
  const bTps = b.tps ?? 0
  const tTps = t.tps ?? 0
  const bP50 = b.p50Ms ?? 0
  const tP50 = t.p50Ms ?? 0
  const bP95 = b.p95Ms ?? 0
  const tP95 = t.p95Ms ?? 0
  const bP99 = b.p99Ms ?? 0
  const tP99 = t.p99Ms ?? 0
  const bErr = b.errorRate ?? 0
  const tErr = t.errorRate ?? 0
  const tpsBetter = tTps > bTps * 1.01 ? 'better' : tTps < bTps * 0.99 ? 'worse' : 'neutral'
  const latSentiment = (bv: number, tv: number): 'better' | 'worse' | 'neutral' =>
    tv < bv * 0.99 ? 'better' : tv > bv * 1.01 ? 'worse' : 'neutral'
  const errSentiment = tErr < bErr ? 'better' : tErr > bErr ? 'worse' : 'neutral'
  return [
    {
      label: '吞吐量 (TPS)',
      baseText: `${bTps.toFixed(1)}`,
      targetText: `${tTps.toFixed(1)}`,
      deltaText: pctDelta(bTps, tTps),
      sentiment: tpsBetter,
    },
    {
      label: 'P50 延迟',
      baseText: `${bP50.toFixed(2)} ms`,
      targetText: `${tP50.toFixed(2)} ms`,
      deltaText: pctDelta(bP50, tP50),
      sentiment: latSentiment(bP50, tP50),
    },
    {
      label: 'P95 延迟',
      baseText: `${bP95.toFixed(2)} ms`,
      targetText: `${tP95.toFixed(2)} ms`,
      deltaText: pctDelta(bP95, tP95),
      sentiment: latSentiment(bP95, tP95),
    },
    {
      label: 'P99 延迟',
      baseText: `${bP99.toFixed(2)} ms`,
      targetText: `${tP99.toFixed(2)} ms`,
      deltaText: pctDelta(bP99, tP99),
      sentiment: latSentiment(bP99, tP99),
    },
    {
      label: '错误率',
      baseText: `${(bErr * 100).toFixed(2)}%`,
      targetText: `${(tErr * 100).toFixed(2)}%`,
      deltaText: `${(tErr - bErr) * 100 >= 0 ? '+' : ''}${((tErr - bErr) * 100).toFixed(2)}pp`,
      sentiment: errSentiment,
    },
  ]
}

export function createPerfRecordsOverviewSection(
  kit: ClientKit,
  shared: {
    PerfRunBadge: (props: { status: string }) => JSX.Element
    PerfResultPanel: (props: { result: PerfResultData; runId?: string; title?: string }) => JSX.Element
    PerfSparkline: (props: { collectorId: string; panel: PerfPanelItem }) => JSX.Element
  },
) {
  const {
    React,
    h,
    useState,
    useEffect,
    call,
    useLoad,
    useAutoRefresh,
    requestPageAction,
    navigateWorkbench,
    startTestModeAiTask,
    confirmDialog,
    downloadFile,
    nowText,
    isRunActive,
    Button,
    Modal,
    QuickStartGrid,
    PageHead,
    ErrorBanner,
    Drawer,
    DrawerSection,
    Empty,
    StatCard,
    Select,
    RowActions,
    ActionMenu,
    BatchBar,
    FilterBar,
    TableFrame,
    Pager,
    usePaged,
    buildPerfAiTask,
  } = kit
  const { PerfRunBadge, PerfResultPanel, PerfSparkline } = shared
  const PerfCompareSeriesChart = makePerfCompareSeriesChart(h)

  function PerfRecordsPage(): JSX.Element {
    const list = useLoad<{ items: RunRecord[] }>(() => call('/tp/api/runs?kind=perf&limit=200'), [])
    const runs = (list.data?.items ?? []).filter((run) => run.kind === 'perf')
    const [openId, setOpenId] = useState<string | null>(null)
    const opened = openId ? (runs.find((run) => run.id === openId) ?? null) : null
    const exportOpened = (format: 'md' | 'json'): void => {
      if (!opened?.perf) return
      const perf = opened.perf as PerfResultData
      if (format === 'json') {
        downloadFile(
          `${opened.id}-perf.json`,
          JSON.stringify({ run: { id: opened.id, status: opened.status, request: opened.request }, perf }, null, 2),
          'application/json',
        )
        return
      }
      const lines = [
        `# 压测报告 ${opened.id}`,
        '',
        `- 目标：${opened.request.method} ${opened.request.url}`,
        `- 状态：${opened.status}`,
        `- 请求数：${perf.total}`,
        `- TPS：${perf.tps ?? perf.rps}`,
        `- P95：${perf.p95Ms}ms`,
        `- P99：${perf.p99Ms ?? perf.p95Ms}ms`,
        `- 错误率：${((perf.errorRate ?? 0) * 100).toFixed(2)}%`,
      ]
      downloadFile(`${opened.id}-perf.md`, lines.join('\n'), 'text/markdown;charset=utf-8')
    }
    const analyzeOpened = async (): Promise<void> => {
      if (!opened?.perf) return
      const perf = opened.perf as PerfResultData
      const snap = perf.monitorSnapshot
      try {
        await startTestModeAiTask({
          title: `请结合监控快照诊断压测记录 ${opened.id} 的性能瓶颈并给出调优建议：`,
          skill: 'perf-analysis',
          instruction: `请依据 \`perf-analysis\` 技能分析该次压测：\n1. 执行 \`tp run get ${opened.id}\` 读取完整压测结果与固化监控快照；\n2. 结合 P95/P99、错误率与 CPU/内存快照定位瓶颈；\n3. 给出 SLA 阈值、负载梯度与是否需要起草性能缺陷的建议。`,
          context: [
            `- 运行：${opened.id}（${opened.status}）`,
            `- 目标：${opened.request.method} ${opened.request.url}`,
            `- 指标：请求数 ${perf.total}，TPS ${perf.tps ?? perf.rps}，P95 ${perf.p95Ms}ms，P99 ${perf.p99Ms ?? perf.p95Ms}ms，错误率 ${((perf.errorRate ?? 0) * 100).toFixed(2)}%`,
            snap
              ? `- 监控快照（${snap.capturedAt}）：CPU 负载 ${snap.cpuLoadPct ?? '—'}%，内存占用 ${snap.memUsedPct ?? '—'}%，进程 RSS ${snap.rssMb ?? '—'}MB，JS 堆 ${snap.heapUsedMb ?? '—'}MB`
              : '- 监控快照：暂无',
          ].join('\n'),
        })
        setDeleteMessage('已打开测试模式新会话并预填压测瓶颈诊断与监控快照上下文')
      } catch (cause) {
        setDeleteError(toErrorMessage(cause))
      }
    }
    const [defectBusy, setDefectBusy] = useState(false)
    const draftPerfDefect = async (): Promise<void> => {
      if (!opened?.perf) return
      const perf = opened.perf as PerfResultData
      const snap = perf.monitorSnapshot
      setDefectBusy(true)
      setDeleteError(null)
      try {
        const res = (await call('/tp/api/defects', {
          method: 'POST',
          body: JSON.stringify({
            runId: opened.id,
            status: 'draft',
            severity: perf.errorRate > 0.05 ? 'critical' : 'normal',
            title:
              `[性能瓶颈] ${opened.request.method} ${opened.request.url}（P95 ${Math.round(perf.p95Ms)}ms / 错误率 ${(perf.errorRate * 100).toFixed(2)}%）`.slice(
                0,
                190,
              ),
            description: [
              `来源于压测运行 ${opened.id}（${perf.vus} 并发${perf.rampUpSec ? ` / 阶梯 ${perf.rampUpSec}s` : ''} / ${perf.durationSec}s）。`,
              `核心指标：请求数 ${perf.total}，TPS ${perf.tps ?? perf.rps}，P95 ${perf.p95Ms}ms，P99 ${perf.p99Ms ?? perf.p95Ms}ms，错误率 ${(perf.errorRate * 100).toFixed(2)}%。`,
              snap
                ? `监控快照：CPU ${snap.cpuLoadPct ?? '—'}%，内存 ${snap.memUsedPct ?? '—'}%，RSS ${snap.rssMb ?? '—'}MB，Heap ${snap.heapUsedMb ?? '—'}MB。`
                : '',
            ]
              .filter(Boolean)
              .join('\n'),
            expected: '压测响应延迟与错误率满足 SLA 阈值要求',
            actual: opened.error || `P95=${perf.p95Ms}ms, 错误率=${(perf.errorRate * 100).toFixed(2)}%`,
          }),
        })) as { item?: { id: string } }
        setDeleteMessage(`已基于压测记录 ${opened.id} 起草性能缺陷 ${res.item?.id ?? ''}，可在「缺陷管理」中确认入库。`)
      } catch (cause) {
        setDeleteError(toErrorMessage(cause))
      } finally {
        setDefectBusy(false)
      }
    }
    const [refreshing, setRefreshing] = useState(false)
    const [selectedIds, setSelectedIds] = useState<string[]>([])
    const [deleteTargetIds, setDeleteTargetIds] = useState<string[] | null>(null)
    const [deleteArtifacts, setDeleteArtifacts] = useState(false)
    const [deleteBusy, setDeleteBusy] = useState(false)
    const [deleteError, setDeleteError] = useState<string | null>(null)
    const [deleteMessage, setDeleteMessage] = useState<string | null>(null)
    const [compareRunId, setCompareRunId] = useState<string | null>(null)
    const [compareBaselineId, setCompareBaselineId] = useState<string | null>(null)
    const [compareData, setCompareData] = useState<any>(null)
    const [compareError, setCompareError] = useState<string | null>(null)
    const [compareLoading, setCompareLoading] = useState(false)
    const compareCurrentRun = compareRunId ? (runs.find((run) => run.id === compareRunId) ?? null) : null
    const compareCurrentScenarioId = compareCurrentRun?.perf?.scenarioId ?? null
    const [query, setQuery] = useState('')
    const [statusFilter, setStatusFilter] = useState('')
    const kw = query.trim().toLowerCase()
    const filteredRuns = runs.filter((run) => {
      if (statusFilter && run.status !== statusFilter) return false
      if (
        kw &&
        !`${run.id} ${run.request.method} ${run.request.url} ${run.perf?.scenarioId ?? ''}`.toLowerCase().includes(kw)
      )
        return false
      return true
    })
    const pagedRuns = usePaged(filteredRuns)
    const setAsBaseline = async (run: { id: string; perf?: PerfResultData | null }): Promise<void> => {
      const scenarioId = run.perf?.scenarioId
      if (!scenarioId) return
      const ok = await confirmDialog(`将 ${run.id} 设为场景 ${scenarioId} 的性能基线？若当前环境已有基线将被替换。`, {
        title: '设为性能基线',
        confirmLabel: '设为基线',
      })
      if (!ok) return
      try {
        await call(`/tp/api/perf/scenarios/${encodeURIComponent(scenarioId)}/baseline`, {
          method: 'POST',
          body: JSON.stringify({ runId: run.id }),
        })
        setDeleteMessage(`已将 ${run.id} 设为 ${scenarioId} 的基线`)
      } catch (err) {
        setDeleteError(toErrorMessage(err))
      }
    }
    const clearBaseline = async (scenarioId: string): Promise<void> => {
      const ok = await confirmDialog(`清除场景 ${scenarioId} 的性能基线？清除后需重新指定基线才能对比。`, {
        title: '清除性能基线',
        confirmLabel: '清除基线',
        danger: true,
      })
      if (!ok) return
      try {
        await call(`/tp/api/perf/scenarios/${encodeURIComponent(scenarioId)}/baseline`, { method: 'DELETE' })
        setDeleteMessage(`已清除场景 ${scenarioId} 的性能基线`)
        setCompareRunId(null)
      } catch (err) {
        setDeleteError(toErrorMessage(err))
      }
    }
    const openCompare = async (runId: string, baselineRunId?: string | null): Promise<void> => {
      setCompareRunId(runId)
      setCompareBaselineId(baselineRunId ?? null)
      setCompareData(null)
      setCompareError(null)
      setCompareLoading(true)
      try {
        const query = baselineRunId ? `?baselineRunId=${encodeURIComponent(baselineRunId)}` : ''
        const res = await call(`/tp/api/perf/runs/${encodeURIComponent(runId)}/compare${query}`)
        setCompareData(res)
        setCompareBaselineId(res?.hasBaseline ? (res.baseline?.id ?? null) : null)
      } catch (err) {
        const message = toErrorMessage(err)
        if (message.includes('基线运行记录不存在或已删除')) {
          setCompareData({ hasBaseline: false, baselineMissing: true, message: `无可用基线：${message}` })
        } else {
          setCompareError(message)
        }
      } finally {
        setCompareLoading(false)
      }
    }
    useEffect(() => {
      if (!deleteMessage) return undefined
      const timer = window.setTimeout(() => setDeleteMessage(null), 6000)
      return () => window.clearTimeout(timer)
    }, [deleteMessage])
    const deletableIds = runs.filter((run) => !isRunActive(run.status)).map((run) => run.id)
    const deletableSet = new Set(deletableIds)
    const validSelectedIds = selectedIds.filter((id) => deletableSet.has(id))
    const allSelected = deletableIds.length > 0 && deletableIds.every((id) => validSelectedIds.includes(id))
    const toggleRowSelect = (id: string, checked: boolean): void => {
      setSelectedIds((prev) => (checked ? Array.from(new Set([...prev, id])) : prev.filter((item) => item !== id)))
    }
    const toggleAllSelect = (): void => {
      setSelectedIds(allSelected ? [] : deletableIds)
    }
    const openDeleteConfirm = (ids: string[]): void => {
      if (ids.length === 0) return
      setDeleteError(null)
      setDeleteArtifacts(false)
      setDeleteTargetIds(ids)
    }
    const confirmDelete = async (): Promise<void> => {
      if (!deleteTargetIds || deleteTargetIds.length === 0) return
      setDeleteBusy(true)
      setDeleteError(null)
      try {
        if (deleteTargetIds.length === 1) {
          const id = deleteTargetIds[0]
          const data = await call(
            `/tp/api/runs/${encodeURIComponent(id)}?deleteArtifacts=${deleteArtifacts ? '1' : '0'}`,
            { method: 'DELETE' },
          )
          setDeleteMessage(`已删除压测记录 ${id}${data.artifactsDeleted ? '（已同步清理产物目录）' : ''}`)
          setSelectedIds((prev) => prev.filter((item) => item !== id))
          if (openId === id) setOpenId(null)
        } else {
          const data = await call('/tp/api/runs/batch-delete', {
            method: 'POST',
            body: JSON.stringify({ ids: deleteTargetIds, deleteArtifacts }),
          })
          const deletedCount = Array.isArray(data.deletedIds) ? data.deletedIds.length : 0
          const skippedCount = Array.isArray(data.skipped) ? data.skipped.length : 0
          const cleaned = Number(data.artifactsDeletedCount ?? 0)
          setDeleteMessage(
            `已删除 ${deletedCount} 条压测记录${cleaned > 0 ? `（清理 ${cleaned} 个产物目录）` : ''}${skippedCount > 0 ? `，跳过 ${skippedCount} 条` : ''}`,
          )
          const deletedSet = new Set<string>(Array.isArray(data.deletedIds) ? data.deletedIds : [])
          setSelectedIds((prev) => prev.filter((id) => !deletedSet.has(id)))
          if (openId && deletedSet.has(openId)) setOpenId(null)
        }
        setDeleteTargetIds(null)
        list.reload()
      } catch (err) {
        setDeleteError(toErrorMessage(err))
      } finally {
        setDeleteBusy(false)
      }
    }
    const refresh = (): void => {
      setRefreshing(true)
      list.reload()
      setTimeout(() => setRefreshing(false), 300)
    }
    return h(
      'div',
      { className: 'tp-stack' },
      h(ErrorBanner, { error: list.error }),
      h(PageHead, {
        title: '压测记录',
        moduleId: 'perf',
        subtitle: '每条执行记录都带完整压测报告（SLA 判定、分位延迟、逐秒吞吐），数据来自内置 HTTP 引擎。',
        actions: h(Button, { size: 'sm', onClick: refresh, disabled: refreshing }, refreshing ? '刷新中…' : '刷新'),
      }),
      h(
        'div',
        { className: 'tp-panel' },
        h(
          'div',
          { className: 'tp-panel-head' },
          h(
            'h3',
            null,
            `压测记录（${filteredRuns.length}${filteredRuns.length !== runs.length ? `/${runs.length}` : ''}）`,
          ),
          h('span', { className: 'tp-hint' }, runs.length + ' 条'),
        ),
        h(
          FilterBar,
          {
            activeCount: [query, statusFilter].filter(Boolean).length,
            onReset: () => {
              setQuery('')
              setStatusFilter('')
            },
          },
          h('input', {
            className: 'tp-input tp-filter-search',

            value: query,
            onChange: (event: React.ChangeEvent<HTMLInputElement>) => setQuery(event.target.value),
            placeholder: '搜索运行编号、URL 或场景编号…',
            'aria-label': '搜索压测记录',
          }),
          h(
            Select,
            {
              className: 'tp-select',
              value: statusFilter,
              onChange: (event: React.ChangeEvent<HTMLSelectElement>) => setStatusFilter(event.target.value),
              'aria-label': '按状态筛选',
            },
            h('option', { value: '' }, '全部状态'),
            h('option', { value: 'passed' }, '通过'),
            h('option', { value: 'failed' }, '失败'),
            h('option', { value: 'error' }, '异常'),
            h('option', { value: 'running' }, '运行中'),
          ),
        ),
        h(
          BatchBar,
          { selectedCount: validSelectedIds.length, onClear: () => setSelectedIds([]) },
          h(
            'button',
            {
              type: 'button',
              className: 'tp-btn tp-btn-sm tp-btn-danger',
              onClick: () => openDeleteConfirm(validSelectedIds),
            },
            `批量删除（${validSelectedIds.length}）`,
          ),
        ),
        validSelectedIds.length === 2
          ? (() => {
              const pair = validSelectedIds
                .map((id) => runs.find((r) => r.id === id))
                .filter((r): r is RunRecord => Boolean(r && r.perf))
                .sort((a, b) => a.startedAt.localeCompare(b.startedAt))
              if (pair.length !== 2) return null
              const [baseRun, targetRun] = pair
              const rows = computePerfRecordDiff(baseRun, targetRun)
              return h(
                'div',
                { className: 'tp-surface-box', 'data-testid': 'perf-record-compare', style: { margin: '0 16px 12px' } },
                h(
                  'div',
                  { className: 'tp-row tp-flex-between tp-mb-2 tp-flex-wrap tp-gap-2' },
                  h('strong', null, `双次压测同屏对比：${baseRun.id}（基准）→ ${targetRun.id}（目标）`),
                  h(
                    'button',
                    { type: 'button', className: 'tp-btn tp-btn-sm', onClick: () => setSelectedIds([]) },
                    '关闭对比',
                  ),
                ),
                h(
                  TableFrame,
                  {
                    className: 'tp-table',
                    tableId: 'perf-records-pair-compare',
                    narrowMode: 'table',
                    columns: [
                      { label: '指标', width: '28%', align: 'left' },
                      { label: `基准 (${baseRun.id})`, width: '24%', align: 'right' },
                      { label: `目标 (${targetRun.id})`, width: '24%', align: 'right' },
                      { label: '变化', width: '24%', align: 'right', compact: true },
                    ],
                  },
                  h(
                    'tbody',
                    null,
                    rows.map((row) =>
                      h(
                        'tr',
                        { key: row.label },
                        h('td', null, row.label),
                        h('td', { className: 'tp-mono' }, row.baseText),
                        h('td', { className: 'tp-mono' }, row.targetText),
                        h(
                          'td',
                          null,
                          h(
                            'span',
                            {
                              className: `tp-pill ${row.sentiment === 'better' ? 'tp-pill-green' : row.sentiment === 'worse' ? 'tp-pill-red' : 'tp-pill-gray'}`,
                            },
                            row.deltaText,
                          ),
                        ),
                      ),
                    ),
                  ),
                ),
              )
            })()
          : null,
        (() => {
          const trendRuns = filteredRuns
            .filter((r) => r.perf)
            .slice(0, 12)
            .reverse()
          if (trendRuns.length < 2) return null
          const maxP95 = Math.max(...trendRuns.map((r) => r.perf?.p95Ms ?? 0), 1)
          const maxTps = Math.max(...trendRuns.map((r) => r.perf?.tps ?? 0), 1)
          const w = 360
          const hSvg = 64
          const stepX = w / Math.max(trendRuns.length - 1, 1)
          const p95Points = trendRuns
            .map(
              (r, i) =>
                `${(i * stepX).toFixed(1)},${(hSvg - 8 - ((r.perf?.p95Ms ?? 0) / maxP95) * (hSvg - 16)).toFixed(1)}`,
            )
            .join(' ')
          const tpsPoints = trendRuns
            .map(
              (r, i) =>
                `${(i * stepX).toFixed(1)},${(hSvg - 8 - ((r.perf?.tps ?? 0) / maxTps) * (hSvg - 16)).toFixed(1)}`,
            )
            .join(' ')
          return h(
            'div',
            { className: 'tp-surface-box', 'data-testid': 'perf-record-trend', style: { margin: '0 16px 12px' } },
            h(
              'div',
              { className: 'tp-row tp-flex-between tp-mb-1 tp-flex-wrap tp-gap-2' },
              h('strong', { className: 'tp-text-base' }, `近期压测趋势（最近 ${trendRuns.length} 次）`),
              h(
                'span',
                { className: 'tp-hint tp-m-0' },
                `P95 峰值 ${formatLatency(maxP95)} · TPS 峰值 ${maxTps.toFixed(1)}（勾选 2 条记录可同屏对比）`,
              ),
            ),
            h(
              'svg',
              {
                viewBox: `0 0 ${w} ${hSvg}`,
                className: 'tp-w-full tp-block',
                style: { maxWidth: 460, height: 64 },
                role: 'img',
                'aria-label': '近期压测 P95 与 TPS 趋势图',
              },
              h('polyline', { fill: 'none', stroke: 'var(--tp-warning-text)', strokeWidth: 2, points: p95Points }),
              h('polyline', {
                fill: 'none',
                stroke: 'var(--tp-success-text)',
                strokeWidth: 1.5,
                strokeDasharray: '4 3',
                points: tpsPoints,
              }),
            ),
          )
        })(),
        deleteMessage ? h('div', { className: 'tp-hint tp-px-4 tp-pb-3' }, deleteMessage) : null,
        list.loading
          ? h(Empty, { text: '加载中…' })
          : runs.length === 0
            ? h(Empty, { text: '暂无压测记录', hint: '先在「压测场景」页发起压测。' })
            : filteredRuns.length === 0
              ? h(Empty, { text: '暂无匹配的压测记录', hint: '请调整搜索词或状态筛选。' })
              : h(
                  TableFrame,
                  {
                    className: 'tp-table',
                    tableId: 'perf-records-list',
                    columns: [
                      {
                        label: '',
                        width: '4%',
                        align: 'center',
                        compact: true,
                        header: h('input', {
                          type: 'checkbox',
                          'aria-label': '全选可删除压测记录',
                          disabled: deletableIds.length === 0,
                          checked: allSelected,
                          onChange: toggleAllSelect,
                        }),
                      },
                      { label: '执行对象', width: '30%', align: 'left', narrow: 'primary' },
                      { label: '引擎', width: '10%', align: 'center', compact: true, narrow: 'hidden' },
                      { label: '状态', width: '10%', align: 'center', compact: true, narrow: 'badge' },
                      { label: '请求数', width: '9%', align: 'right', compact: true, narrow: 'secondary' },
                      { label: 'P95', width: '9%', align: 'right', compact: true, narrow: 'secondary' },
                      {
                        label: '开始时间',
                        width: '14%',
                        align: 'right',
                        optional: true,
                        compact: true,
                        narrow: 'hidden',
                      },
                      { label: '操作', width: '14%', align: 'center' },
                    ],
                  },
                  h(
                    'tbody',
                    null,
                    pagedRuns.items.map((run) =>
                      h(
                        'tr',
                        { key: run.id },
                        h(
                          'td',
                          null,
                          h('input', {
                            type: 'checkbox',
                            'aria-label': `选择压测记录 ${run.id}`,
                            disabled: isRunActive(run.status),
                            checked: validSelectedIds.includes(run.id),
                            onChange: (event: React.ChangeEvent<HTMLInputElement>) =>
                              toggleRowSelect(run.id, event.target.checked),
                          }),
                        ),
                        h(
                          'td',
                          null,
                          h(
                            'div',
                            null,
                            h('div', null, run.request.method + ' ' + run.request.url),
                            h('div', { className: 'tp-mono tp-hint' }, run.id),
                          ),
                        ),
                        h('td', null, '内置 HTTP'),
                        h('td', null, h(PerfRunBadge, { status: run.status })),
                        h('td', { className: 'tp-mono' }, run.perf ? String(run.perf.total) : '—'),
                        h('td', { className: 'tp-mono' }, run.perf ? formatLatency(run.perf.p95Ms) : '—'),
                        h('td', { className: 'tp-mono' }, nowText(run.startedAt)),
                        h(
                          'td',
                          { className: 'tp-table-actions' },
                          h(RowActions, {
                            direct: [
                              { label: '查看报告', onClick: () => setOpenId(run.id) },
                              run.perf?.scenarioId
                                ? {
                                    label: '对比基线',
                                    onClick: () => {
                                      void openCompare(run.id)
                                    },
                                  }
                                : null,
                            ],
                            overflow: [
                              run.perf?.scenarioId
                                ? {
                                    label: '设为基线',
                                    onClick: () => {
                                      void setAsBaseline(run)
                                    },
                                  }
                                : null,
                              run.perf?.scenarioId
                                ? {
                                    label: '清除基线',
                                    danger: true,
                                    onClick: () => {
                                      void clearBaseline(run.perf!.scenarioId!)
                                    },
                                  }
                                : null,
                              isRunActive(run.status)
                                ? null
                                : { label: '删除', danger: true, onClick: () => openDeleteConfirm([run.id]) },
                            ],
                          }),
                        ),
                      ),
                    ),
                  ),
                ),
        h(Pager, { page: pagedRuns.page, total: filteredRuns.length, onPage: pagedRuns.setPage }),
      ),
      deleteTargetIds
        ? h(
            Modal,
            {
              title:
                deleteTargetIds.length === 1
                  ? `删除压测记录 ${deleteTargetIds[0]}`
                  : `批量删除 ${deleteTargetIds.length} 条压测记录`,
              description: isDefectModuleVisible()
                ? '删除后记录不可恢复；关联的缺陷记录会保留并自动解除运行关联。'
                : '删除后记录不可恢复。',
              onClose: () => {
                if (!deleteBusy) setDeleteTargetIds(null)
              },
              footer: h(
                React.Fragment,
                null,
                h(
                  'button',
                  {
                    type: 'button',
                    className: 'tp-btn',
                    disabled: deleteBusy,
                    onClick: () => setDeleteTargetIds(null),
                  },
                  '取消',
                ),
                h(
                  'button',
                  { type: 'button', className: 'tp-btn tp-btn-danger', disabled: deleteBusy, onClick: confirmDelete },
                  deleteBusy ? '删除中…' : '确认删除',
                ),
              ),
            },
            h(ErrorBanner, { error: deleteError }),
            deleteTargetIds.length > 1
              ? h(
                  'div',
                  { className: 'tp-hint' },
                  `待删除：${deleteTargetIds.slice(0, 6).join('、')}${deleteTargetIds.length > 6 ? ` 等 ${deleteTargetIds.length} 条` : ''}`,
                )
              : null,
            h(
              'label',
              { className: 'tp-row tp-gap-2 tp-items-center tp-cursor-pointer' },
              h('input', {
                type: 'checkbox',
                checked: deleteArtifacts,
                disabled: deleteBusy,
                onChange: (event: React.ChangeEvent<HTMLInputElement>) => setDeleteArtifacts(event.target.checked),
              }),
              h('span', null, '同步删除磁盘上的运行产物目录（默认仅删除记录，保留本地运行日志）'),
            ),
          )
        : null,
      compareRunId
        ? h(
            Drawer,
            {
              title: `基线对比 · ${compareRunId}`,
              subtitle: '选择两次运行，并排查看关键指标与逐秒曲线',
              wide: true,
              backdropDismiss: true,
              onClose: () => setCompareRunId(null),
              footer: h(
                'div',
                { className: 'tp-drawer-foot-split' },
                compareData?.storedBaselineRunId && compareCurrentScenarioId
                  ? h(
                      'button',
                      {
                        type: 'button',
                        className: 'tp-btn tp-btn-danger',
                        onClick: () => {
                          void clearBaseline(compareCurrentScenarioId)
                        },
                      },
                      '清除当前基线',
                    )
                  : h('span', { className: 'tp-hint' }, '基线对比视图'),
                h('button', { type: 'button', className: 'tp-btn', onClick: () => setCompareRunId(null) }, '关闭'),
              ),
            },
            h(
              'div',
              { className: 'tp-stack' },
              h(
                DrawerSection,
                { title: '选择对比运行' },
                h(
                  'div',
                  { className: 'tp-compare-selectors' },
                  h(
                    'label',
                    { className: 'tp-field' },
                    h('span', null, '当前运行'),
                    h(
                      Select,
                      {
                        value: compareRunId,
                        'aria-label': '当前运行',
                        onChange: (event: React.ChangeEvent<HTMLSelectElement>) => {
                          const nextRunId = event.target.value
                          if (!nextRunId) return
                          void openCompare(nextRunId, compareBaselineId)
                        },
                      },
                      runs.map((run) =>
                        h(
                          'option',
                          { key: run.id, value: run.id },
                          `${run.id} · ${run.perf?.scenarioId ?? '无场景'} · P95 ${formatLatency(run.perf?.p95Ms ?? 0)} · ${runStatusLabel(run.status)}${run.id === compareData?.storedBaselineRunId ? '（场景基线）' : ''}`,
                        ),
                      ),
                    ),
                  ),
                  h(
                    'label',
                    { className: 'tp-field' },
                    h('span', null, '基线运行'),
                    h(
                      Select,
                      {
                        value: compareBaselineId ?? compareData?.storedBaselineRunId ?? '',
                        'aria-label': '基线运行',
                        disabled: compareLoading,
                        onChange: (event: React.ChangeEvent<HTMLSelectElement>) => {
                          const nextBaselineId = event.target.value
                          if (!nextBaselineId) return
                          setCompareBaselineId(nextBaselineId)
                          void openCompare(compareRunId, nextBaselineId)
                        },
                      },
                      h('option', { value: '' }, '请选择基线运行'),
                      ...(compareData?.storedBaselineRunId &&
                      !runs.some((r) => r.id === compareData.storedBaselineRunId)
                        ? [
                            h(
                              'option',
                              { key: compareData.storedBaselineRunId, value: compareData.storedBaselineRunId },
                              `${compareData.storedBaselineRunId} · 历史记录（场景基线）`,
                            ),
                          ]
                        : []),
                      runs.map((run) =>
                        h(
                          'option',
                          { key: run.id, value: run.id },
                          `${run.id} · ${run.perf?.scenarioId ?? '无场景'} · P95 ${formatLatency(run.perf?.p95Ms ?? 0)} · ${runStatusLabel(run.status)}${run.id === compareData?.storedBaselineRunId ? '（场景基线）' : ''}`,
                        ),
                      ),
                    ),
                  ),
                ),
                h(
                  'p',
                  { className: 'tp-hint', style: { margin: '8px 0 0' } },
                  '默认使用场景当前基线；也可直接选择任意两次性能记录对照。跨场景或跨环境的结果仅作指标参考。',
                ),
              ),
              compareError
                ? h(ErrorBanner, { error: compareError })
                : compareLoading || !compareData
                  ? h('div', { className: 'tp-hint' }, '加载对比数据中…')
                  : !compareData.hasBaseline
                    ? h(Empty, {
                        text: compareData.baselineMissing ? '无可用基线' : compareData.message || '尚未设置基线',
                        hint: compareData.baselineMissing
                          ? compareData.message
                          : '可在上方选择一次运行作为基线，或在压测记录中将该运行设为场景基线。',
                      })
                    : h(
                        React.Fragment,
                        null,
                        compareData.diff?.scenarioMismatch
                          ? h('div', { className: 'tp-error' }, '两次运行来自不同场景，仅作指标对照，不用于劣化判定。')
                          : null,
                        compareData.diff?.envMismatch
                          ? h('div', { className: 'tp-error' }, '当前运行与基线环境不一致，结论仅供参考。')
                          : null,
                        h(
                          DrawerSection,
                          { title: `基线 ${compareData.baseline.id} vs 当前 ${compareData.current.id}` },
                          h(
                            'div',
                            { className: 'tp-compare-table-wrap' },
                            h(
                              TableFrame,
                              {
                                className: 'tp-table',
                                tableId: 'perf-baseline-compare',
                                narrowMode: 'table',
                                columns: [
                                  { label: '指标', width: '28%', align: 'left' },
                                  { label: '基线', width: '22%', align: 'right' },
                                  { label: '当前', width: '22%', align: 'right' },
                                  { label: '变化', width: '28%', align: 'right' },
                                ],
                              },
                              h(
                                'tbody',
                                null,
                                h(
                                  'tr',
                                  null,
                                  h('td', null, 'P95 延迟'),
                                  h('td', { className: 'tp-mono' }, formatLatency(compareData.baseline.perf.p95Ms)),
                                  h('td', { className: 'tp-mono' }, formatLatency(compareData.current.perf.p95Ms)),
                                  h(
                                    'td',
                                    { className: 'tp-mono' },
                                    `${compareData.diff.p95DeltaMs > 0 ? '+' : ''}${compareData.diff.p95DeltaMs} ms (${compareData.diff.p95DeltaPct > 0 ? '+' : ''}${compareData.diff.p95DeltaPct}%)`,
                                  ),
                                ),
                                h(
                                  'tr',
                                  null,
                                  h('td', null, 'P99 延迟'),
                                  h(
                                    'td',
                                    { className: 'tp-mono' },
                                    formatLatency(compareData.baseline.perf.p99Ms ?? compareData.baseline.perf.p95Ms),
                                  ),
                                  h(
                                    'td',
                                    { className: 'tp-mono' },
                                    formatLatency(compareData.current.perf.p99Ms ?? compareData.current.perf.p95Ms),
                                  ),
                                  h(
                                    'td',
                                    { className: 'tp-mono' },
                                    `${compareData.diff.p99DeltaMs > 0 ? '+' : ''}${compareData.diff.p99DeltaMs} ms`,
                                  ),
                                ),
                                h(
                                  'tr',
                                  null,
                                  h('td', null, 'TPS'),
                                  h('td', { className: 'tp-mono' }, (compareData.baseline.perf.tps ?? 0).toFixed(1)),
                                  h('td', { className: 'tp-mono' }, (compareData.current.perf.tps ?? 0).toFixed(1)),
                                  h(
                                    'td',
                                    { className: 'tp-mono' },
                                    `${compareData.diff.tpsDelta > 0 ? '+' : ''}${compareData.diff.tpsDelta}`,
                                  ),
                                ),
                                h(
                                  'tr',
                                  null,
                                  h('td', null, '错误率'),
                                  h(
                                    'td',
                                    { className: 'tp-mono' },
                                    `${(compareData.baseline.perf.errorRate * 100).toFixed(2)}%`,
                                  ),
                                  h(
                                    'td',
                                    { className: 'tp-mono' },
                                    `${(compareData.current.perf.errorRate * 100).toFixed(2)}%`,
                                  ),
                                  h(
                                    'td',
                                    { className: 'tp-mono' },
                                    `${compareData.diff.errorRateDelta > 0 ? '+' : ''}${(compareData.diff.errorRateDelta * 100).toFixed(2)}%`,
                                  ),
                                ),
                              ),
                            ),
                          ),
                        ),
                        h(
                          DrawerSection,
                          { title: '逐秒曲线' },
                          h(
                            'div',
                            { className: 'tp-compare-charts' },
                            h(PerfCompareSeriesChart, {
                              title: '逐秒请求量',
                              unit: '次',
                              baseline: compareData.baseline.perf.series ?? [],
                              current: compareData.current.perf.series ?? [],
                              pick: (point) => point.total,
                            }),
                            h(PerfCompareSeriesChart, {
                              title: '逐秒 P95 延迟',
                              unit: 'ms',
                              baseline: compareData.baseline.perf.series ?? [],
                              current: compareData.current.perf.series ?? [],
                              pick: (point) => point.p95Ms ?? point.avgMs,
                            }),
                            h(PerfCompareSeriesChart, {
                              title: '逐秒平均延迟',
                              unit: 'ms',
                              baseline: compareData.baseline.perf.series ?? [],
                              current: compareData.current.perf.series ?? [],
                              pick: (point) => point.avgMs,
                            }),
                            h(PerfCompareSeriesChart, {
                              title: '逐秒失败请求',
                              unit: '个',
                              baseline: compareData.baseline.perf.series ?? [],
                              current: compareData.current.perf.series ?? [],
                              pick: (point) => point.failed,
                            }),
                          ),
                        ),
                      ),
            ),
          )
        : null,
      opened
        ? h(
            Drawer,
            {
              title: '压测报告',
              subtitle: opened.id + ' · ' + opened.request.method + ' ' + opened.request.url,
              wide: true,
              backdropDismiss: true,
              onClose: () => setOpenId(null),
              footer: h(
                'div',
                { className: 'tp-drawer-foot-split' },
                h(ActionMenu, {
                  label: '导出与更多',
                  size: 'sm',
                  items: [
                    { key: 'md', label: '导出 Markdown', disabled: !opened.perf, onClick: () => exportOpened('md') },
                    { key: 'json', label: '导出 JSON', disabled: !opened.perf, onClick: () => exportOpened('json') },
                    isDefectModuleVisible() && opened.status !== 'passed'
                      ? {
                          key: 'defect',
                          label: defectBusy ? '起草中…' : '一键起草缺陷',
                          disabled: !opened.perf || defectBusy,
                          onClick: () => {
                            void draftPerfDefect()
                          },
                        }
                      : null,
                  ],
                }),
                h(
                  'div',
                  { className: 'tp-drawer-foot-group' },
                  h('button', { type: 'button', className: 'tp-btn', onClick: () => setOpenId(null) }, '关闭'),
                  h(
                    'button',
                    {
                      type: 'button',
                      className: 'tp-btn tp-btn-primary',
                      disabled: !opened.perf,
                      onClick: () => {
                        void analyzeOpened()
                      },
                    },
                    'AI 瓶颈诊断',
                  ),
                ),
              ),
            },
            deleteError ? h(ErrorBanner, { error: deleteError }) : null,
            deleteMessage ? h('div', { className: 'tp-alert-bar tp-mb-3', role: 'status' }, deleteMessage) : null,
            opened.perf
              ? h(PerfResultPanel, { result: opened.perf as PerfResultData, runId: opened.id })
              : h(Empty, { text: '这条运行没有压测数据（可能执行失败或运行记录来自旧版本）。' }),
          )
        : null,
    )
  }
  function PerfOverviewPage(): JSX.Element {
    const scenarios = useLoad<{ items: PerfScenarioItem[] }>(() => call('/tp/api/perf/scenarios'), [])
    const runs = useLoad<{ items: RunRecord[] }>(() => call('/tp/api/runs?kind=perf&limit=200'), [])
    const envs = useLoad<{ items: EnvItem[] }>(() => call('/tp/api/environments?scope=perf'), [])
    const datasets = useLoad<{ items: PerfDatasetItem[] }>(() => call('/tp/api/perf/datasets'), [])
    const plans = useLoad<{ items: PerfPlanItem[] }>(() => call('/tp/api/perf/plans'), [])
    const collectors = useLoad<{ items: PerfCollectorItem[] }>(() => call('/tp/api/perf/collectors'), [])
    const [reportId, setReportId] = useState<string | null>(null)
    const [aiBusy, setAiBusy] = useState(false)
    const [aiError, setAiError] = useState<string | null>(null)
    const [aiSessionId, setAiSessionId] = useState<string | null>(null)
    const perfRuns = (runs.data?.items ?? []).filter((run) => run.kind === 'perf')
    const activeRuns = perfRuns.filter((run) => isRunActive(run.status))
    const last = perfRuns[0]
    const opened = reportId ? (perfRuns.find((run) => run.id === reportId) ?? null) : null
    useAutoRefresh(activeRuns.length > 0, () => runs.reload(), 3000)
    const refresh = (): void => {
      scenarios.reload()
      runs.reload()
      envs.reload()
      datasets.reload()
      plans.reload()
      collectors.reload()
    }
    const launchAi = async (): Promise<void> => {
      setAiBusy(true)
      setAiError(null)
      let timer: ReturnType<typeof setTimeout> | null = null
      try {
        const timeoutPromise = new Promise<never>((_, reject) => {
          timer = setTimeout(
            () => reject(new Error('启动 AI 瓶颈分析超时（15 秒），请检查测试模式会话服务后重试。')),
            15_000,
          )
        })
        const sessionId = await Promise.race([
          buildPerfAiTask().then((task) => startTestModeAiTask(task)),
          timeoutPromise,
        ])
        setAiSessionId(sessionId)
      } catch (cause) {
        setAiError(toErrorMessage(cause))
      } finally {
        if (timer) clearTimeout(timer)
        setAiBusy(false)
      }
    }
    return h(
      'div',
      { className: 'tp-stack' },
      h(ErrorBanner, {
        error: aiError ?? scenarios.error ?? runs.error ?? envs.error ?? datasets.error ?? plans.error,
      }),
      h(PageHead, {
        title: '快速开始',
        moduleId: 'perf',
        subtitle: '快速创建压测场景、配置监控采集或发起性能瓶颈分析，并在下方查看压测概览。',
        actions: [
          h(
            'button',
            {
              key: 'refresh',
              type: 'button',
              className: 'tp-btn tp-btn-sm',
              onClick: refresh,
              title: '重新拉取场景、数据集、计划、运行与环境',
              'aria-label': '刷新压测概览',
            },
            '刷新',
          ),
          h(
            'button',
            {
              key: 'ai',
              type: 'button',
              className: 'tp-btn tp-btn-sm',
              disabled: aiBusy,
              onClick: () => {
                void launchAi()
              },
              title: '新开测试模式会话并预填压测上下文，确认后分析性能瓶颈',
              'aria-label': '使用 AI 分析压测瓶颈',
              'data-testid': 'perf-quick-ai-analysis',
            },
            aiBusy ? '准备中…' : 'AI 分析瓶颈',
          ),
          h(ActionMenu, {
            key: 'more',
            label: '更多',
            items: [
              { key: 'datasets', label: '压测数据集', onClick: () => navigateWorkbench('perf', 'datasets') },
              { key: 'plans', label: '压测计划', onClick: () => navigateWorkbench('perf', 'plans') },
            ],
          }),
          h(
            'button',
            {
              key: 'new',
              type: 'button',
              className: 'tp-btn tp-btn-sm',
              onClick: () => requestPageAction('perf', 'scenarios', 'perf:new-scenario'),
              title: '打开新建压测场景',
              'aria-label': '打开新建压测场景',
              'data-testid': 'perf-quick-new-scenario',
            },
            '新建场景',
          ),
        ],
      }),
      aiSessionId
        ? h('p', { className: 'tp-hint' }, '已打开测试模式新会话并预填好压测上下文，确认或补充后即可发送分析。')
        : null,
      h(QuickStartGrid, {
        cards: [
          {
            title: '配置压测环境与数据',
            tag: '准备阶段',
            desc: '复用测试环境地址并准备参数化数据集，支持绑定 Prometheus 监控采集。',
            cta: '去配置环境 →',
            onClick: () => navigateWorkbench('perf', 'environments'),
          },
          {
            title: '编排压测场景',
            tag: 'HTTP 压测',
            desc: '设置目标接口、并发用户数与持续时长，或进入测试模式生成压测方案。',
            cta: '新建压测场景 →',
            onClick: () => requestPageAction('perf', 'scenarios', 'perf:new-scenario'),
          },
          {
            title: '发起压测与分析',
            tag: '瓶颈诊断',
            desc: '查看吞吐量、P95/P99 与错误率趋势，一键带入测试模式分析瓶颈。',
            cta: 'AI 分析瓶颈 →',
            disabled: aiBusy,
            onClick: () => {
              void launchAi()
            },
          },
        ],
      }),
      h('h2', { className: 'tp-section-heading' }, '测试概览'),
      h(
        'div',
        { className: 'tp-kpis tp-kpis-5' },
        h(StatCard, { label: '压测环境', value: envs.data?.items.length ?? 0 }),
        h(StatCard, { label: '压测数据集', value: datasets.data?.items.length ?? 0 }),
        h(StatCard, { label: '压测场景', value: scenarios.data?.items.length ?? 0 }),
        h(StatCard, { label: '压测计划', value: plans.data?.items.length ?? 0 }),
        h(StatCard, { label: '服务器数据采集', value: collectors.data?.items.length ?? 0 }),
      ),
      activeRuns.length === 0
        ? h(
            'div',
            { className: 'tp-idle-strip' },
            h(
              'div',
              { className: 'tp-flex-row tp-gap-2' },
              h('strong', null, '当前执行'),
              h('span', { className: 'tp-hint tp-m-0' }, '当前没有排队或执行中的压测。'),
            ),
            h('span', { className: 'tp-pill tp-pill-gray' }, '0 个进行中'),
          )
        : h(
            'div',
            { className: 'tp-panel' },
            h(
              'div',
              { className: 'tp-panel-head' },
              h('h3', null, '当前执行'),
              h('span', { className: 'tp-hint' }, activeRuns.length + ' 个进行中'),
            ),
            h(
              'div',
              { className: 'tp-stack tp-px-4 tp-py-3' },
              activeRuns.map((run) =>
                h(
                  'div',
                  { key: run.id, className: 'tp-kv' },
                  h('span', null, '内置 HTTP · ' + run.request.method + ' ' + run.request.url),
                  h('span', null, nowText(run.startedAt)),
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
          h('h3', null, '最近完成'),
          last ? h('span', { className: 'tp-hint' }, last.id) : null,
        ),
        last && last.perf
          ? h(
              'div',
              null,
              h(
                'div',
                { className: 'tp-perf-metric-grid' },
                h(
                  'div',
                  { className: 'tp-perf-metric-tile' },
                  h('span', { className: 'tp-perf-metric-label' }, '请求数'),
                  h('span', { className: 'tp-perf-metric-val' }, String(last.perf.total)),
                ),
                h(
                  'div',
                  { className: 'tp-perf-metric-tile' },
                  h('span', { className: 'tp-perf-metric-label' }, 'TPS'),
                  h('span', { className: 'tp-perf-metric-val' }, (last.perf.tps ?? last.perf.rps).toFixed(1)),
                ),
                h(
                  'div',
                  { className: 'tp-perf-metric-tile' },
                  h('span', { className: 'tp-perf-metric-label' }, 'P95'),
                  h('span', { className: 'tp-perf-metric-val' }, formatLatency(last.perf.p95Ms)),
                ),
                h(
                  'div',
                  { className: 'tp-perf-metric-tile' },
                  h('span', { className: 'tp-perf-metric-label' }, 'P99'),
                  h('span', { className: 'tp-perf-metric-val' }, formatLatency(last.perf.p99Ms ?? last.perf.p95Ms)),
                ),
                h(
                  'div',
                  {
                    className: `tp-perf-metric-tile${last.perf.errorRate > 0.05 ? ' is-danger' : last.perf.errorRate === 0 ? ' is-ok' : ''}`,
                  },
                  h('span', { className: 'tp-perf-metric-label' }, '错误率'),
                  h('span', { className: 'tp-perf-metric-val' }, (last.perf.errorRate * 100).toFixed(2) + '%'),
                ),
              ),
              h(
                'div',
                { className: 'tp-flex-row tp-flex-end tp-px-4 tp-pb-3' },
                h(Button, { size: 'sm', onClick: () => setReportId(last.id) }, '查看报告'),
              ),
            )
          : h(Empty, { text: '暂无已完成的压测' }),
      ),
      h(
        'div',
        { className: 'tp-panel' },
        h('div', { className: 'tp-panel-head' }, h('h3', null, '最近执行')),
        perfRuns.length === 0
          ? h(Empty, { text: '暂无压测执行记录', hint: '前往「压测场景」新建场景并运行。' })
          : h(
              TableFrame,
              {
                className: 'tp-table',
                tableId: 'perf-overview-recent',
                columns: [
                  { label: '执行对象', width: '32%', align: 'left', narrow: 'primary' },
                  { label: '引擎', width: '10%', align: 'center', compact: true, narrow: 'hidden' },
                  { label: '状态', width: '10%', align: 'center', compact: true, narrow: 'badge' },
                  { label: '请求数', width: '9%', align: 'right', compact: true, narrow: 'secondary' },
                  { label: 'P95', width: '10%', align: 'right', compact: true, narrow: 'secondary' },
                  { label: '开始时间', width: '15%', align: 'right', optional: true, compact: true, narrow: 'hidden' },
                  { label: '操作', width: '14%', align: 'center' },
                ],
              },
              h(
                'tbody',
                null,
                perfRuns
                  .slice(0, 8)
                  .map((run) =>
                    h(
                      'tr',
                      { key: run.id },
                      h(
                        'td',
                        null,
                        h(
                          'div',
                          null,
                          h('div', null, run.request.method + ' ' + run.request.url),
                          h('div', { className: 'tp-mono tp-hint' }, run.id),
                        ),
                      ),
                      h('td', null, '内置 HTTP'),
                      h('td', null, h(PerfRunBadge, { status: run.status })),
                      h('td', { className: 'tp-mono' }, run.perf ? String(run.perf.total) : '—'),
                      h('td', { className: 'tp-mono' }, run.perf ? formatLatency(run.perf.p95Ms) : '—'),
                      h('td', { className: 'tp-mono' }, nowText(run.startedAt)),
                      h('td', null, h(Button, { size: 'sm', onClick: () => setReportId(run.id) }, '查看报告')),
                    ),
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
          h('h3', null, '服务器数据采集'),
          h(
            'span',
            { className: 'tp-hint' },
            collectors.loading ? '加载中…' : (collectors.data?.items.length ?? 0) + ' 个 Prometheus 兼容数据源',
          ),
        ),
        (collectors.data?.items.length ?? 0) === 0
          ? h(Empty, {
              text: '暂无服务器数据采集器',
              hint: '支持 Prometheus 兼容 HTTP 数据源；默认地址 http://127.0.0.1:9090，也可直接填完整 .../api/v1/query_range。',
              action: h(
                Button,
                { variant: 'default', onClick: () => requestPageAction('perf', 'collectors', 'perf:new-collector') },
                '新建采集器',
              ),
            })
          : h(
              'div',
              { className: 'tp-stack tp-px-4 tp-py-3' },
              (collectors.data?.items ?? [])
                .slice(0, 3)
                .map((collector) =>
                  h(
                    'div',
                    { key: collector.id, className: 'tp-card tp-stack' },
                    h(
                      'div',
                      { className: 'tp-flex-between' },
                      h('strong', null, collector.name),
                      h('span', { className: 'tp-hint' }, collector.panels.length + ' 个面板'),
                    ),
                    h('div', { className: 'tp-hint tp-ellipsis', title: collector.baseUrl }, collector.baseUrl),
                    collector.panels.length > 0
                      ? h(PerfSparkline, { collectorId: collector.id, panel: collector.panels[0] })
                      : h('div', { className: 'tp-hint' }, '还没有保存面板；到「服务器数据采集」运行 PromQL 并保存。'),
                  ),
                ),
              h(
                'div',
                { className: 'tp-row' },
                h(Button, { size: 'sm', onClick: () => navigateWorkbench('perf', 'collectors') }, '查看服务器数据采集'),
              ),
            ),
      ),
      opened
        ? h(
            Drawer,
            {
              title: '压测报告',
              subtitle: opened.id,
              wide: true,
              backdropDismiss: true,
              onClose: () => setReportId(null),
            },
            opened.perf
              ? h(PerfResultPanel, {
                  title: '性能指标与 SLA 判定',
                  result: opened.perf as PerfResultData,
                  runId: opened.id,
                })
              : h(Empty, { text: '这条运行没有压测数据。' }),
          )
        : null,
    )
  }

  return { PerfRecordsPage, PerfOverviewPage }
}
