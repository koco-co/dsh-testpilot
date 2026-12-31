/**
 * dsh-testpilot 性能测试模块（聚合入口：场景管理 + 共享结果面板 + 子模块聚合）。
 */
import type React from 'react'
import type { ClientKit } from '../kit.js'
import { resolveEffectiveSla, validatePerfBodyText, type PerfSlaConfig } from '../../shared/perf-sla.js'
import { toErrorDetail, toErrorMessage } from '../../shared/utils.js'
import {
  PERF_HEADER_NAME_RE,
  PERF_PLACEHOLDER_RE,
  PERF_SENSITIVE_HEADERS,
  formatLatency,
  type EnvItem,
  type PerfDatasetItem,
  type PerfHeaderRow,
  type PerfResultData,
  type PerfScenarioItem,
  type RunRecord,
} from './perf/types.js'
import { createPerfDatasetsPlansSection } from './perf/datasets-plans.js'
import { createPerfRecordsOverviewSection } from './perf/records-overview.js'
import { createPerfCollectorsSection } from './perf/collectors.js'
import { collectEnvVarSuggestions, createVarAutocomplete, type EnvVarSuggestion } from './api/env-var-autocomplete.js'

export type { PerfResultData }

export function createPerfModule(kit: ClientKit) {
  const {
    h,
    useState,
    call,
    useLoad,
    useRunPolling,
    usePageAction,
    requestPageAction,
    navigateWorkbench,
    startTestModeAiTask,
    showToast,
    confirmDialog,
    nowText,
    isRunActive,
    Badge,
    Button,
    TableFrame,
    Select,
    RowActions,
    PageHead,
    ErrorBanner,
    Drawer,
    DrawerSection,
    Empty,
    StatCard,
    EntityRef,
    FilterBar,
    Pager,
    usePaged,
    buildPerfScenarioAiTask,
  } = kit
  const { VarAutocompleteField, VarPreviewStrip } = createVarAutocomplete(kit)

  function PerfRunBadge(props: { status: string }): JSX.Element {
    return h(Badge, { status: props.status })
  }

  function PerfResultPanel(props: { result: PerfResultData; runId?: string; title?: string }): JSX.Element {
    const { result } = props
    const avgMs = result.avgMs ?? 0
    const p95 = result.p95Ms ?? avgMs
    const p50 = result.p50Ms ?? avgMs
    const p90 = result.p90Ms ?? p95
    const p99 = result.p99Ms ?? p95
    const maxMs = result.maxMs ?? Math.max(p99, p95)
    const tps = result.tps ?? result.rps ?? 0
    const errorRate = result.errorRate ?? 0
    const total = result.total ?? 0
    const success = result.success ?? 0
    const failed = result.failed ?? 0
    const errorsMap = result.errors ?? {}
    const latencyMax = Math.max(1, maxMs)
    const latencyRows = [
      { key: 'p50', label: 'P50', value: p50, color: 'var(--tp-success-text)' },
      { key: 'p90', label: 'P90', value: p90, color: 'var(--tp-info-text)' },
      { key: 'p95', label: 'P95', value: p95, color: 'var(--tp-warning-text)' },
      { key: 'p99', label: 'P99', value: p99, color: 'var(--tp-danger-text)' },
      { key: 'max', label: '最大', value: maxMs, color: 'var(--tp-text-tertiary)' },
    ]
    const effectiveSla = resolveEffectiveSla((result as PerfResultData & { sla?: PerfSlaConfig }).sla)
    const slaRows = [
      {
        metric: 'P95 延迟',
        target: '≤ ' + effectiveSla.maxP95Ms + ' ms',
        actual: formatLatency(p95),
        pass: p95 <= effectiveSla.maxP95Ms,
      },
      {
        metric: 'P99 延迟',
        target: '≤ ' + effectiveSla.maxP99Ms + ' ms',
        actual: formatLatency(p99),
        pass: p99 <= effectiveSla.maxP99Ms,
      },
      {
        metric: '错误率',
        target: '≤ ' + (effectiveSla.maxErrorRate * 100).toFixed(2) + '%',
        actual: (errorRate * 100).toFixed(2) + '%',
        pass: errorRate <= effectiveSla.maxErrorRate,
      },
    ]
    // 旧记录可能因一次时钟混用含负 sec（schema 已容忍）；展示时按相对秒数归零并排序，避免出现负标签。
    const series = (result.series ?? [])
      .map((point) => ({ ...point, sec: Math.max(0, point.sec) }))
      .sort((a, b) => a.sec - b.sec)
    const seriesMax = Math.max(1, ...series.map((point) => point.total))
    return h(
      'div',
      { className: 'tp-panel tp-stack' },
      h(
        'div',
        { className: 'tp-panel-head' },
        h('h3', null, props.title ?? '压测报告'),
        h(
          'span',
          { className: 'tp-hint' },
          (props.runId ? '运行 ' + props.runId + ' · ' : '') +
            '执行引擎：内置 HTTP · ' +
            result.vus +
            ' 并发' +
            (result.rampUpSec ? '（阶梯 ' + result.rampUpSec + 's）' : '') +
            ' · ' +
            result.durationSec +
            's' +
            (result.linkedScenarioId ? ' · 链路 ' + result.linkedScenarioId : '') +
            (result.datasetRows ? ' · 数据行 ' + result.datasetRows : '') +
            (result.injectedHeaders && result.injectedHeaders.length > 0
              ? ' · 已注入请求头 ' + result.injectedHeaders.join('、')
              : ''),
        ),
      ),
      result.capped
        ? h(
            'div',
            { className: 'tp-alert-bar', role: 'status' },
            '本次压测已达到单次 ' +
              (result.capLimit ?? 0).toLocaleString() +
              ' 请求上限，提前结束，实际时长未跑满 ' +
              result.durationSec +
              's；如需更长压测请拆分场景或降低并发。',
          )
        : null,
      h(
        'div',
        { className: 'tp-grid tp-kpis-5' },
        h(StatCard, { label: '请求数', value: total.toLocaleString(), hint: '成功 ' + success + ' / 失败 ' + failed }),
        h(StatCard, { label: 'TPS', value: tps.toFixed(1) }),
        h(StatCard, { label: 'P95 延迟', value: formatLatency(p95), hint: '平均 ' + formatLatency(avgMs) }),
        h(StatCard, { label: 'P99 延迟', value: formatLatency(p99), hint: '最大 ' + formatLatency(maxMs) }),
        h(StatCard, { label: '错误率', value: (errorRate * 100).toFixed(2) + '%', hint: '失败 ' + failed + ' 个请求' }),
      ),
      h(
        'div',
        { className: 'tp-panel' },
        h(
          'div',
          { className: 'tp-panel-head' },
          h('h3', null, 'SLA 判定'),
          h(
            'span',
            { className: 'tp-hint' },
            effectiveSla.isDefault ? '内置默认阈值（P95 2000ms / P99 5000ms / 错误率 1%）' : '使用场景自定义 SLA 阈值',
          ),
        ),
        h(
          TableFrame,
          {
            className: 'tp-table',
            tableId: 'perf-sla-verdict',
            narrowMode: 'table',
            columns: [
              { label: '指标', width: '28%', align: 'left' },
              { label: '目标', width: '24%', align: 'right' },
              { label: '实测', width: '24%', align: 'right' },
              { label: '判定', width: '24%', align: 'center', compact: true },
            ],
          },
          h(
            'tbody',
            null,
            slaRows.map((row) =>
              h(
                'tr',
                { key: row.metric },
                h('td', null, row.metric),
                h('td', { className: 'tp-mono' }, row.target),
                h('td', { className: 'tp-mono' }, row.actual),
                h(
                  'td',
                  null,
                  h(
                    'span',
                    { className: row.pass ? 'tp-badge tp-badge-confirmed' : 'tp-badge tp-badge-rejected' },
                    row.pass ? '达标' : '未达标',
                  ),
                ),
              ),
            ),
          ),
        ),
      ),
      h(
        'div',
        { className: 'tp-panel' },
        h('div', { className: 'tp-panel-head' }, h('h3', null, '分位延迟')),
        h(
          'div',
          { className: 'tp-sev-list', style: { padding: '4px 2px' } },
          latencyRows.map((row) =>
            h(
              'div',
              { key: row.key, className: 'tp-sev-row' },
              h('span', { className: 'tp-sev-name' }, row.label),
              h(
                'div',
                { className: 'tp-sev-bar' },
                h('div', {
                  style: {
                    width: Math.max(2, Math.round((row.value / latencyMax) * 100)) + '%',
                    background: row.color,
                  },
                }),
              ),
              h('span', { className: 'tp-sev-num', style: { width: 64 } }, formatLatency(row.value)),
            ),
          ),
        ),
      ),
      series.length > 0
        ? h(
            'div',
            { className: 'tp-panel' },
            h('div', { className: 'tp-panel-head' }, h('h3', null, '吞吐与并发')),
            h(
              'div',
              { className: 'tp-bars' },
              series.map((point) => {
                const stackPx = point.total > 0 ? Math.max(3, Math.round((point.total / seriesMax) * 110)) : 0
                const passPx = point.total > 0 ? Math.round((point.success / point.total) * stackPx) : 0
                const failPx = Math.max(0, stackPx - passPx)
                return h(
                  'div',
                  {
                    key: point.sec,
                    className: 'tp-bar-col',
                    title:
                      '第 ' +
                      point.sec +
                      ' 秒：请求 ' +
                      point.total +
                      '，成功 ' +
                      point.success +
                      '，失败 ' +
                      point.failed +
                      '，平均 ' +
                      point.avgMs +
                      ' ms' +
                      (point.p95Ms != null ? '，P95 ' + point.p95Ms + ' ms' : '') +
                      (point.p99Ms != null ? '，P99 ' + point.p99Ms + ' ms' : ''),
                  },
                  h('div', { className: 'tp-bar-total' }, point.total > 0 ? String(point.total) : ''),
                  h(
                    'div',
                    { className: 'tp-bar-track' },
                    point.total > 0
                      ? h(
                          'div',
                          { className: 'tp-bar-stack', style: { height: stackPx } },
                          passPx > 0 ? h('div', { className: 'tp-bar-pass', style: { height: passPx } }) : null,
                          failPx > 0 ? h('div', { className: 'tp-bar-fail', style: { height: failPx } }) : null,
                        )
                      : null,
                  ),
                  h('div', { className: 'tp-bar-label' }, point.sec + 's'),
                )
              }),
            ),
          )
        : h('p', { className: 'tp-hint' }, '该运行记录来自旧版本，没有逐秒序列；重新执行一次压测即可生成吞吐图。'),
      series.some((p) => p.p50Ms != null || p.p95Ms != null || p.p99Ms != null)
        ? (() => {
            const w = 560
            const ht = 150
            const padL = 36
            const padR = 12
            const padT = 12
            const padB = 22
            const plotW = w - padL - padR
            const plotH = ht - padT - padB
            const maxLat = Math.max(
              1,
              ...series.map((p) => Math.max(p.p99Ms ?? 0, p.p95Ms ?? 0, p.p50Ms ?? 0, p.avgMs ?? 0)),
            )
            const xAt = (idx: number): number =>
              series.length <= 1 ? padL + plotW / 2 : padL + (idx / (series.length - 1)) * plotW
            const yAt = (val: number): number => padT + plotH - (Math.max(0, val) / maxLat) * plotH
            const toPoints = (pick: (p: (typeof series)[number]) => number): string =>
              series.map((p, idx) => `${xAt(idx).toFixed(1)},${yAt(pick(p)).toFixed(1)}`).join(' ')
            const p50Pts = toPoints((p) => p.p50Ms ?? p.avgMs)
            const p95Pts = toPoints((p) => p.p95Ms ?? p.avgMs)
            const p99Pts = toPoints((p) => p.p99Ms ?? p.p95Ms ?? p.avgMs)
            return h(
              'div',
              { className: 'tp-panel', 'data-testid': 'perf-percentile-series' },
              h(
                'div',
                { className: 'tp-panel-head' },
                h('h3', null, '逐秒分位曲线（P50 / P95 / P99）'),
                h('span', { className: 'tp-hint' }, `峰值 ${formatLatency(maxLat)} · 蓝 P50 / 橙 P95 / 红 P99`),
              ),
              h(
                'svg',
                {
                  viewBox: `0 0 ${w} ${ht}`,
                  className: 'tp-w-full tp-block',
                  style: { height: 'auto', maxHeight: 170 },
                  role: 'img',
                  'aria-label': '逐秒分位延迟曲线图',
                },
                h('line', {
                  x1: padL,
                  y1: padT,
                  x2: padL,
                  y2: padT + plotH,
                  stroke: 'var(--tp-border-1)',
                  strokeWidth: 1,
                }),
                h('line', {
                  x1: padL,
                  y1: padT + plotH,
                  x2: w - padR,
                  y2: padT + plotH,
                  stroke: 'var(--tp-border-1)',
                  strokeWidth: 1,
                }),
                h(
                  'text',
                  { x: 4, y: padT + 10, fontSize: 'var(--tp-fs-sm)', fill: 'var(--tp-text-secondary)' },
                  `${Math.round(maxLat)}ms`,
                ),
                h(
                  'text',
                  { x: 4, y: padT + plotH, fontSize: 'var(--tp-fs-sm)', fill: 'var(--tp-text-secondary)' },
                  '0ms',
                ),
                h(
                  'text',
                  { x: padL, y: ht - 5, fontSize: 'var(--tp-fs-sm)', fill: 'var(--tp-text-secondary)' },
                  `${series[0]?.sec ?? 0}s`,
                ),
                h(
                  'text',
                  { x: w - padR - 22, y: ht - 5, fontSize: 'var(--tp-fs-sm)', fill: 'var(--tp-text-secondary)' },
                  `${series[series.length - 1]?.sec ?? 0}s`,
                ),
                h('polyline', { fill: 'none', stroke: 'var(--tp-info-text)', strokeWidth: 1.8, points: p50Pts }),
                h('polyline', { fill: 'none', stroke: 'var(--tp-warning-text)', strokeWidth: 2, points: p95Pts }),
                h('polyline', { fill: 'none', stroke: 'var(--tp-danger-text)', strokeWidth: 2, points: p99Pts }),
              ),
            )
          })()
        : null,
      result.monitorSnapshot
        ? h(
            'div',
            { className: 'tp-panel' },
            h(
              'div',
              { className: 'tp-panel-head' },
              h('h3', null, '固化监控快照'),
              h(
                'span',
                { className: 'tp-hint' },
                `采集源：${result.monitorSnapshot.source ?? 'host'} · 采样于 ${nowText(result.monitorSnapshot.capturedAt)}`,
              ),
            ),
            h(
              'div',
              { className: 'tp-grid tp-kpis-5' },
              h(StatCard, {
                label: 'CPU 负载率',
                value: result.monitorSnapshot.cpuLoadPct != null ? `${result.monitorSnapshot.cpuLoadPct}%` : '—',
                hint: result.monitorSnapshot.cpuCores
                  ? `${result.monitorSnapshot.cpuCores} 核 · 1m 负载 ${result.monitorSnapshot.loadAvg1m ?? '—'}`
                  : undefined,
              }),
              h(StatCard, {
                label: '内存占用',
                value: result.monitorSnapshot.memUsedPct != null ? `${result.monitorSnapshot.memUsedPct}%` : '—',
              }),
              h(StatCard, {
                label: '进程 RSS',
                value: result.monitorSnapshot.rssMb != null ? `${result.monitorSnapshot.rssMb} MB` : '—',
              }),
              h(StatCard, {
                label: 'JS 堆内存',
                value: result.monitorSnapshot.heapUsedMb != null ? `${result.monitorSnapshot.heapUsedMb} MB` : '—',
              }),
              h(StatCard, {
                label: '扩展面板',
                value: result.monitorSnapshot.panels?.length ?? 0,
              }),
            ),
            result.monitorSnapshot.degradeReason
              ? h('div', { className: 'tp-hint' }, `降级说明：${result.monitorSnapshot.degradeReason}`)
              : null,
            result.monitorSnapshot.panels && result.monitorSnapshot.panels.length > 0
              ? h(
                  TableFrame,
                  {
                    className: 'tp-table',
                    tableId: 'perf-monitor-snapshot',
                    columns: [
                      { label: 'Prometheus 面板', width: '22%', align: 'left', narrow: 'primary' },
                      { label: 'PromQL', width: '36%', align: 'left', narrow: 'hidden' },
                      { label: '均值', width: '14%', align: 'right', compact: true, narrow: 'secondary' },
                      { label: '峰值', width: '14%', align: 'right', compact: true, narrow: 'secondary' },
                      { label: '末值', width: '14%', align: 'right', compact: true, narrow: 'hidden' },
                    ],
                  },
                  h(
                    'tbody',
                    null,
                    result.monitorSnapshot.panels.map((p, idx) =>
                      h(
                        'tr',
                        { key: idx },
                        h('td', null, p.title),
                        h('td', { className: 'tp-mono tp-hint' }, p.expr),
                        h('td', { className: 'tp-mono' }, `${p.avg}${p.unit ? ' ' + p.unit : ''}`),
                        h('td', { className: 'tp-mono' }, `${p.max}${p.unit ? ' ' + p.unit : ''}`),
                        h('td', { className: 'tp-mono' }, `${p.last}${p.unit ? ' ' + p.unit : ''}`),
                      ),
                    ),
                  ),
                )
              : null,
          )
        : null,
      Object.keys(errorsMap).length > 0
        ? h(
            'div',
            { className: 'tp-hint' },
            '错误分布：' +
              Object.entries(errorsMap)
                .map(([key, value]) => key + ' × ' + value)
                .join('；'),
          )
        : h('div', { className: 'tp-hint' }, '全部请求成功。'),
    )
  }

  function PerfScenariosPage(): JSX.Element {
    const list = useLoad<{ items: PerfScenarioItem[] }>(() => call('/tp/api/perf/scenarios'), [])
    const datasets = useLoad<{ items: PerfDatasetItem[] }>(() => call('/tp/api/perf/datasets'), [])
    const envs = useLoad<{ items: EnvItem[] }>(() => call('/tp/api/environments'), [])
    const apiScenarios = useLoad<{ items: Array<{ id: string; name: string; steps?: Array<{ kind?: string }> }> }>(
      () => call('/tp/api/scenarios'),
      [],
    )
    const [showForm, setShowForm] = useState(false)
    const [editingId, setEditingId] = useState<string | null>(null)
    const [name, setName] = useState('')
    const [url, setUrl] = useState('http://127.0.0.1:4173/health')
    const [vus, setVus] = useState('5')
    const [rampUpSec, setRampUpSec] = useState('0')
    const [linkedScenarioId, setLinkedScenarioId] = useState('')
    const [durationSec, setDurationSec] = useState('10')
    const [slaP95, setSlaP95] = useState('')
    const [slaP99, setSlaP99] = useState('')
    const [slaErrPct, setSlaErrPct] = useState('')
    const [description, setDescription] = useState('')
    const [datasetId, setDatasetId] = useState('')
    /** #113：请求方法、请求头、请求体与变量注入环境。 */
    const [method, setMethod] = useState('GET')
    const [headersRows, setHeadersRows] = useState<PerfHeaderRow[]>([])
    const [body, setBody] = useState('')
    const [environmentId, setEnvironmentId] = useState('')
    const [busy, setBusy] = useState(false)
    const [error, setError] = useState<string | null>(null)
    /** #217：场景表单提交错误显示在抽屉内部；页面级 error 留给列表/执行/删除等操作。 */
    const [formError, setFormError] = useState<string | null>(null)
    const [formErrorDetail, setFormErrorDetail] = useState<string | null>(null)
    const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({})
    const [runningId, setRunningId] = useState<string | null>(null)
    const activeScenarioIdRef = kit.React.useRef<string | null>(null)
    const [detailId, setDetailId] = useState<string | null>(null)
    const [query, setQuery] = useState('')
    const [statusFilter, setStatusFilter] = useState<'' | 'draft' | 'confirmed'>('')
    const [result, setResult] = useState<{ scenarioId: string; runId: string; data: PerfResultData } | null>(null)
    /** 清除单个字段的行内错误（用户修改该字段时调用）。 */
    const clearFieldError = (key: string): void => setFieldErrors((prev) => (prev[key] ? { ...prev, [key]: '' } : prev))
    const items = list.data?.items ?? []
    const datasetItems = datasets.data?.items ?? []
    const envItems = envs.data?.items ?? []
    const selectedPerfEnv = environmentId ? envItems.find((e) => e.id === environmentId) : undefined
    const selectedPerfDataset = datasetId ? datasetItems.find((d) => d.id === datasetId) : undefined
    const perfDatasetVars: EnvVarSuggestion[] = (() => {
      const firstRow = selectedPerfDataset?.rows?.[0]
      if (!firstRow || typeof firstRow !== 'object') return []
      return Object.entries(firstRow).map(([key, val]) => ({
        key,
        preview: String(val ?? '') || '（空值）',
        source: `数据集 ${selectedPerfDataset?.name || selectedPerfDataset?.id || ''}`.trim(),
      }))
    })()
    const perfVarSuggestions = collectEnvVarSuggestions(selectedPerfEnv, '', { extraVars: perfDatasetVars })
    const jumpToPerfEnvForMissingVar = (varKey: string): void => {
      setFormError(null)
      setShowForm(false)
      const envScope = (selectedPerfEnv as (EnvItem & { scope?: 'api' | 'web' | 'perf' }) | undefined)?.scope
      if (selectedPerfEnv && envScope === 'api') {
        requestPageAction('api', 'environments', 'env:quick-add-var', {
          envId: selectedPerfEnv.id,
          varKey,
          targetScope: 'api',
        })
      } else if (selectedPerfEnv && envScope === 'web') {
        requestPageAction('web', 'env', 'env:quick-add-var', { envId: selectedPerfEnv.id, varKey, targetScope: 'web' })
      } else {
        requestPageAction('perf', 'environments', 'env:quick-add-var', {
          envId: selectedPerfEnv?.id,
          varKey,
          targetScope: 'perf',
        })
      }
    }
    const apiScenarioItems = (apiScenarios.data?.items ?? []).filter(
      (sc) => !(sc.steps ?? []).some((st) => st.kind === 'condition' || st.kind === 'loop'),
    )
    const apiScenarioById = new Map((apiScenarios.data?.items ?? []).map((sc) => [sc.id, sc.name]))
    const kw = query.trim().toLowerCase()
    const filteredItems = items.filter((sc) => {
      if (statusFilter && sc.status !== statusFilter) return false
      if (kw && !`${sc.id} ${sc.name} ${sc.method} ${sc.url} ${sc.description ?? ''}`.toLowerCase().includes(kw))
        return false
      return true
    })
    const pagedItems = usePaged(filteredItems)
    const opened = detailId ? (items.find((item) => item.id === detailId) ?? null) : null
    const openedResult = result && opened && result.scenarioId === opened.id ? result : null
    const datasetOf = (id: string | null): PerfDatasetItem | null =>
      id ? (datasetItems.find((item) => item.id === id) ?? null) : null
    const environmentOf = (id: string | null): EnvItem | null =>
      id ? (envItems.find((item) => item.id === id) ?? null) : null
    const environmentLabelOf = (scenario: PerfScenarioItem): string => {
      const env = environmentOf(scenario.environmentId ?? null)
      if (!env) return '未绑定'
      const names = (env.variables ?? []).map((item) => item.key + (item.secret ? '（密钥）' : ''))
      return env.id + ' · ' + env.name + (names.length > 0 ? '（变量：' + names.join('、') + '）' : '（无变量）')
    }

    const openCreate = (): void => {
      setEditingId(null)
      setName('')
      setUrl('http://127.0.0.1:4173/health')
      setVus('5')
      setRampUpSec('0')
      setLinkedScenarioId('')
      setDurationSec('10')
      setDescription('')
      setDatasetId('')
      setMethod('GET')
      setHeadersRows([])
      setBody('')
      setEnvironmentId('')
      setError(null)
      setFormError(null)
      setFormErrorDetail(null)
      setFieldErrors({})
      setShowForm(true)
    }

    const openEdit = (scenario: PerfScenarioItem): void => {
      setEditingId(scenario.id)
      setName(scenario.name)
      setUrl(scenario.url)
      setVus(String(scenario.vus))
      setRampUpSec(String(scenario.rampUpSec ?? 0))
      setLinkedScenarioId(scenario.scenarioId ?? '')
      setDurationSec(String(scenario.durationSec))
      setSlaP95(scenario.sla?.maxP95Ms !== undefined ? String(scenario.sla.maxP95Ms) : '')
      setSlaP99(scenario.sla?.maxP99Ms !== undefined ? String(scenario.sla.maxP99Ms) : '')
      setSlaErrPct(
        scenario.sla?.maxErrorRate !== undefined ? String(Math.round(scenario.sla.maxErrorRate * 10000) / 100) : '',
      )
      setDescription(scenario.description)
      setDatasetId(scenario.datasetId ?? '')
      setMethod(scenario.method)
      setHeadersRows(Object.entries(scenario.headers ?? {}).map(([key, value]) => ({ key, value })))
      setBody(scenario.body ?? '')
      setEnvironmentId(scenario.environmentId ?? '')
      setError(null)
      setFormError(null)
      setFormErrorDetail(null)
      setFieldErrors({})
      setShowForm(true)
    }

    usePageAction('perf:new-scenario', openCreate)

    const submit = async (event: React.FormEvent): Promise<void> => {
      event.preventDefault()
      setFormError(null)
      setFormErrorDetail(null)
      const nextErrors: Record<string, string> = {}
      if (name.trim() === '') nextErrors.name = '请填写场景名称'
      if (url.trim() === '') nextErrors.url = '请填写目标 URL'
      const vusNumber = Number(vus)
      const rampUpNumber = Number(rampUpSec || '0')
      const durationNumber = Number(durationSec)
      if (!Number.isInteger(vusNumber) || vusNumber < 1 || vusNumber > 500) nextErrors.vus = '并发需为 1-500 的整数'
      if (!Number.isInteger(rampUpNumber) || rampUpNumber < 0 || rampUpNumber > 600)
        nextErrors.rampUpSec = '阶梯加压需为 0-600 的整数秒'
      if (!Number.isInteger(durationNumber) || durationNumber < 1 || durationNumber > 120)
        nextErrors.durationSec = '时长需为 1-120 的整数'
      // #113：请求头逐行校验（名称、重复、长度、换行；敏感头必须引用变量占位符）。
      const headers: Record<string, string> = {}
      const headerErrors: string[] = []
      for (const row of headersRows) {
        const key = row.key.trim()
        if (!key && row.value.trim() === '') continue
        if (!key) {
          headerErrors.push('请填写请求头名称')
          continue
        }
        if (key.length > 100) {
          headerErrors.push('请求头名称不能超过 100 个字符')
          continue
        }
        if (!PERF_HEADER_NAME_RE.test(key)) {
          headerErrors.push('请求头名称不合法：' + key)
          continue
        }
        if (row.value.length > 2000) {
          headerErrors.push('请求头 ' + key + ' 的值不能超过 2000 个字符')
          continue
        }
        if (/[\r\n]/.test(row.value)) {
          headerErrors.push('请求头 ' + key + ' 的值不能包含换行符')
          continue
        }
        if (headers[key] !== undefined) {
          headerErrors.push('请求头重复：' + key)
          continue
        }
        headers[key] = row.value
      }
      if (Object.keys(headers).length > 30) headerErrors.push('自定义请求头最多 30 个')
      for (const [key, value] of Object.entries(headers)) {
        if (PERF_SENSITIVE_HEADERS.has(key.toLowerCase()) && !PERF_PLACEHOLDER_RE.test(value)) {
          headerErrors.push('敏感请求头 ' + key + ' 需用变量占位符（如 {{token}}）引用环境变量，避免明文保存')
        }
      }
      if (headerErrors.length > 0) nextErrors.headers = headerErrors.join('；')
      // #113：请求体校验（GET/HEAD 不允许带体；声明 JSON 时必须是合法 JSON，占位符按 null 预校验）。
      const trimmedBody = body.trim()
      const bodyError = validatePerfBodyText(method, body, headers)
      if (bodyError) nextErrors.body = bodyError
      if (Object.keys(nextErrors).length > 0) {
        setFieldErrors(nextErrors)
        return
      }
      setFieldErrors({})
      setBusy(true)
      setError(null)
      try {
        const payloadText = JSON.stringify({
          name,
          method,
          url,
          headers,
          body: trimmedBody === '' ? null : body,
          environmentId: environmentId === '' ? null : environmentId,
          vus: vusNumber,
          rampUpSec: rampUpNumber,
          scenarioId: linkedScenarioId === '' ? null : linkedScenarioId,
          durationSec: durationNumber,
          description,
          datasetId: datasetId === '' ? null : datasetId,
          sla: {
            ...(slaP95.trim() && Number(slaP95) > 0 ? { maxP95Ms: Number(slaP95) } : {}),
            ...(slaP99.trim() && Number(slaP99) > 0 ? { maxP99Ms: Number(slaP99) } : {}),
            ...(slaErrPct.trim() && Number(slaErrPct) >= 0
              ? { maxErrorRate: Math.min(1, Number(slaErrPct) / 100) }
              : {}),
          },
        })
        if (editingId) await call('/tp/api/perf/scenarios/' + editingId, { method: 'PATCH', body: payloadText })
        else await call('/tp/api/perf/scenarios', { method: 'POST', body: payloadText })
        showToast.success(editingId ? `已保存压测场景 ${editingId}` : '已新建压测场景')
        setFormError(null)
        setShowForm(false)
        list.reload()
      } catch (cause) {
        setFormError(toErrorMessage(cause))
        setFormErrorDetail(toErrorDetail(cause))
      } finally {
        setBusy(false)
      }
    }

    const confirmScenario = async (scenario: PerfScenarioItem): Promise<void> => {
      setError(null)
      try {
        await call('/tp/api/perf/scenarios/' + scenario.id, {
          method: 'PATCH',
          body: JSON.stringify({ status: 'confirmed' }),
        })
        showToast.success(`已确认压测场景 ${scenario.id}`)
        list.reload()
      } catch (cause) {
        setError(toErrorMessage(cause))
      }
    }

    const start = async (scenario: PerfScenarioItem): Promise<void> => {
      if (scenario.status === 'draft') {
        setError('场景「' + scenario.name + '」为草稿，请先确认后再开始压测。')
        return
      }
      setRunningId(scenario.id)
      activeScenarioIdRef.current = scenario.id
      setError(null)
      setResult(null)
      setDetailId(scenario.id)
      try {
        const response = (await call('/tp/api/perf/scenarios/' + scenario.id + '/run?async=1', {
          method: 'POST',
          body: JSON.stringify({}),
        })) as { run: { id: string } }
        setActiveRunId(response.run.id)
      } catch (cause) {
        setError(toErrorMessage(cause))
        setRunningId(null)
        activeScenarioIdRef.current = null
      }
    }

    const [activeRunId, setActiveRunId] = useState<string | null>(null)
    useRunPolling(
      activeRunId ? [activeRunId] : [],
      (run: RunRecord) => {
        const targetScenarioId = activeScenarioIdRef.current ?? runningId
        const perf = (run as { perf?: PerfResultData | null }).perf
        if (perf && targetScenarioId) {
          setResult({ scenarioId: targetScenarioId, runId: run.id, data: perf })
        }
        if (!isRunActive(run.status)) {
          const finalRunId = run.id
          setActiveRunId(null)
          setRunningId(null)
          if (run.error) setError(run.error)
          // 终态再拉一次完整记录，确保达到 20,000 请求上限提前结束时抽屉展示最终统计与 capped 提示
          void call('/tp/api/runs/' + encodeURIComponent(finalRunId))
            .then((res: { item?: RunRecord }) => {
              const full = res?.item
              const fullPerf = (full as { perf?: PerfResultData | null } | undefined)?.perf
              if (full && fullPerf && targetScenarioId) {
                setResult({ scenarioId: targetScenarioId, runId: full.id, data: fullPerf })
                if (fullPerf.capped) {
                  showToast.info(
                    `压测已达单次 ${(fullPerf.capLimit ?? 20000).toLocaleString()} 请求上限提前结束（已展示完整结果）`,
                  )
                } else {
                  showToast.success(`压测已完成：${fullPerf.total} 请求`)
                }
              }
            })
            .catch(() => {
              // SSE 终态数据已在上方写入，兜底拉取失败不覆盖既有结果
            })
            .finally(() => {
              if (activeScenarioIdRef.current === targetScenarioId) {
                activeScenarioIdRef.current = null
              }
            })
        }
      },
      { intervalMs: 1000 },
    )

    const remove = async (scenario: PerfScenarioItem): Promise<void> => {
      if (
        !(await confirmDialog('删除压测场景「' + scenario.name + '」？历史运行记录会保留。', { title: '删除压测场景' }))
      )
        return
      setBusy(true)
      setError(null)
      try {
        await call('/tp/api/perf/scenarios/' + scenario.id, { method: 'DELETE' })
        if (detailId === scenario.id) setDetailId(null)
        list.reload()
      } catch (cause) {
        setError(toErrorMessage(cause))
      } finally {
        setBusy(false)
      }
    }

    return h(
      'div',
      { className: 'tp-stack' },
      h(ErrorBanner, { error: error ?? list.error ?? datasets.error }),
      h(PageHead, {
        title: '压测场景',
        moduleId: 'perf',
        subtitle: '内置 HTTP 压测（1-50 并发、1-120 秒，仅回环/白名单地址），支持绑定数据集轮换请求。',
        actions: [
          h(Button, { key: 'd', size: 'sm', onClick: () => navigateWorkbench('perf', 'datasets') }, '压测数据集'),
          h(
            Button,
            {
              key: 'refresh',
              size: 'sm',
              onClick: () => {
                list.reload()
                datasets.reload()
              },
            },
            '刷新',
          ),
          h(
            Button,
            {
              key: 'ai-gen',
              size: 'sm',
              onClick: () => {
                setError(null)
                void startTestModeAiTask(buildPerfScenarioAiTask(items.length, envItems)).catch((err: unknown) =>
                  setError(toErrorMessage(err)),
                )
              },
              title: '新开测试模式会话并发送上下文，让 AI 设计压测场景草稿',
            },
            'AI 生成场景',
          ),
          h(Button, { key: 'new', size: 'sm', variant: 'primary', onClick: openCreate }, '新建场景'),
        ],
      }),
      h(
        'div',
        { className: 'tp-panel' },
        h(
          'div',
          { className: 'tp-panel-head' },
          h('h3', null, '压测场景'),
          h(
            'span',
            { className: 'tp-hint' },
            `${filteredItems.length}${filteredItems.length !== items.length ? `/${items.length}` : ''} 个场景`,
          ),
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
            placeholder: '搜索场景名称、编号、URL 或说明…',
            'aria-label': '搜索压测场景',
          }),
          h(
            Select,
            {
              className: 'tp-select',
              value: statusFilter,
              onChange: (event: React.ChangeEvent<HTMLSelectElement>) =>
                setStatusFilter(event.target.value as '' | 'draft' | 'confirmed'),
              'aria-label': '按场景状态筛选',
            },
            h('option', { value: '' }, '全部状态'),
            h('option', { value: 'confirmed' }, '已确认'),
            h('option', { value: 'draft' }, '草稿'),
          ),
        ),
        items.length === 0
          ? h(Empty, {
              text: '暂无压测场景',
              hint: '定义目标 URL、并发与时长；绑定数据集后可按行轮换参数压测。',
              action: h(Button, { onClick: openCreate }, '新建场景'),
            })
          : filteredItems.length === 0
            ? h(Empty, { text: '暂无匹配的压测场景', hint: '请调整搜索词。' })
            : h(
                TableFrame,
                {
                  tableId: 'perf-scenarios',
                  className: 'tp-table tp-table-fixed tp-table-cols-fixed',
                  columns: [
                    { label: '场景名称', narrow: 'primary' },
                    { label: '数据集', width: '17%', narrow: 'secondary' },
                    { label: '执行引擎', width: '88px', align: 'center', narrow: 'hidden' },
                    { label: '负载', width: '12%', compact: true, align: 'center', narrow: 'secondary' },
                    { label: '来源', width: '7%', compact: true, align: 'center', narrow: 'hidden' },
                    { label: '操作', width: '220px', align: 'center' },
                  ],
                },
                h(
                  'tbody',
                  null,
                  pagedItems.items.map((scenario) =>
                    h(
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
                            { className: 'tp-flex-row tp-flex-nowrap tp-gap-1' },
                            h('span', { className: 'tp-row-title-text', title: scenario.name }, scenario.name),
                            scenario.status === 'draft'
                              ? h('span', { className: 'tp-badge tp-badge-draft' }, '草稿')
                              : h('span', { className: 'tp-badge tp-badge-confirmed' }, '已确认'),
                          ),
                          h(
                            'div',
                            { className: 'tp-mono tp-hint tp-overflow-anywhere' },
                            scenario.id + ' · ' + scenario.method + ' ' + scenario.url,
                          ),
                        ),
                      ),
                      h(
                        'td',
                        null,
                        datasetOf(scenario.datasetId)
                          ? h(
                              'span',
                              null,
                              datasetOf(scenario.datasetId)?.name +
                                '（' +
                                (datasetOf(scenario.datasetId)?.rows.length ?? 0) +
                                ' 行）',
                            )
                          : h('span', { className: 'tp-hint' }, '未绑定'),
                      ),
                      h('td', null, h('span', { className: 'tp-ellipsis tp-block', title: '内置 HTTP' }, '内置 HTTP')),
                      h(
                        'td',
                        null,
                        h(
                          'div',
                          { className: 'tp-mono' },
                          scenario.vus +
                            ' 并发' +
                            (scenario.rampUpSec ? ' / 阶梯 ' + scenario.rampUpSec + 's' : '') +
                            ' · ' +
                            scenario.durationSec +
                            's',
                        ),
                        scenario.scenarioId
                          ? h(EntityRef, {
                              id: scenario.scenarioId,
                              name: apiScenarioById.get(scenario.scenarioId) ?? scenario.scenarioId,
                            })
                          : null,
                      ),
                      h(
                        'td',
                        null,
                        scenario.source === 'ai'
                          ? h(
                              'span',
                              { className: 'tp-pill tp-pill-amber', title: '由 AI 生成，确认后才能开始压测' },
                              'AI',
                            )
                          : h('span', { className: 'tp-pill tp-pill-gray' }, '人工'),
                      ),
                      h(
                        'td',
                        null,
                        h(RowActions, {
                          direct: [
                            { key: 'view', label: '查看', onClick: () => setDetailId(scenario.id) },
                            scenario.status === 'draft'
                              ? {
                                  key: 'confirm',
                                  label: '确认',
                                  onClick: () => {
                                    void confirmScenario(scenario)
                                  },
                                }
                              : {
                                  key: 'start',
                                  label: runningId === scenario.id ? '压测中…' : '开始压测',
                                  disabled: runningId !== null,
                                  onClick: () => {
                                    void start(scenario)
                                  },
                                },
                          ],
                          overflow: [
                            { key: 'edit', label: '编辑', onClick: () => openEdit(scenario) },
                            {
                              key: 'delete',
                              label: '删除',
                              danger: true,
                              disabled: busy,
                              onClick: () => {
                                void remove(scenario)
                              },
                            },
                          ],
                        }),
                      ),
                    ),
                  ),
                ),
              ),
        h(Pager, { page: pagedItems.page, total: filteredItems.length, onPage: pagedItems.setPage }),
      ),
      showForm
        ? h(
            Drawer,
            {
              title: editingId ? '编辑压测场景' : '新建压测场景',
              subtitle: '内置 HTTP 引擎对目标地址做固定并发压测；地址必须在回环或白名单内。',
              wide: true,
              dirty: (() => {
                const orig = editingId ? (list.data?.items ?? []).find((x) => x.id === editingId) : null
                return orig
                  ? name !== orig.name ||
                      url !== orig.url ||
                      description !== orig.description ||
                      body !== (orig.body ?? '') ||
                      method !== orig.method
                  : Boolean(
                      name.trim() ||
                      description.trim() ||
                      body.trim() ||
                      headersRows.length > 0 ||
                      url.trim() !== 'http://127.0.0.1:4173/health',
                    )
              })(),
              onClose: () => {
                setFormError(null)
                setShowForm(false)
              },
              footer: h(
                'div',
                { className: 'tp-drawer-foot-split' },
                h(
                  'span',
                  { className: 'tp-hint' },
                  editingId ? `场景编号：${editingId}` : '支持环境变量与数据集按行轮换',
                ),
                h(
                  'div',
                  { className: 'tp-drawer-foot-group' },
                  h(
                    Button,
                    {
                      onClick: () => {
                        setFormError(null)
                        setShowForm(false)
                      },
                    },
                    '取消',
                  ),
                  h(
                    Button,
                    {
                      variant: 'primary',
                      disabled: busy,
                      onClick: () => {
                        const form = document.getElementById('tp-perf-form')
                        if (form instanceof HTMLFormElement) form.requestSubmit()
                      },
                    },
                    busy ? '保存中…' : '保存场景',
                  ),
                ),
              ),
            },
            h(
              'form',
              { id: 'tp-perf-form', className: 'tp-form', noValidate: true, onSubmit: submit },
              formError ? h(ErrorBanner, { error: formError, detail: formErrorDetail }) : null,
              h(
                'label',
                null,
                '场景名称',
                h('input', {
                  value: name,
                  className: fieldErrors.name ? 'tp-input-err' : undefined,
                  onChange: (event: React.ChangeEvent<HTMLInputElement>) => {
                    setName(event.target.value)
                    clearFieldError('name')
                  },
                  placeholder: '例如：健康检查基线压测',
                }),
                fieldErrors.name ? h('div', { className: 'tp-field-err' }, fieldErrors.name) : null,
              ),
              h(
                'div',
                { className: 'tp-row tp-gap-3 tp-items-start' },
                h(
                  'label',
                  { style: { flex: '0 0 140px' } },
                  '请求方法',
                  h(
                    Select,
                    {
                      value: method,
                      onChange: (event: React.ChangeEvent<HTMLSelectElement>) => {
                        setMethod(event.target.value)
                        clearFieldError('body')
                      },
                    },
                    ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'].map((item) =>
                      h('option', { key: item, value: item }, item),
                    ),
                  ),
                ),
                h(
                  'label',
                  { className: 'tp-field-flex' },
                  '目标 URL（可用 {{变量}}）',
                  h(VarAutocompleteField, {
                    as: 'input',
                    value: url,
                    className: fieldErrors.url ? 'tp-input-err' : undefined,
                    suggestions: perfVarSuggestions,
                    onChange: (nextVal: string) => {
                      setUrl(nextVal)
                      clearFieldError('url')
                    },
                    placeholder: 'http://127.0.0.1:4173/api/search?q={{keyword}}',
                  }),
                  h(VarPreviewStrip, {
                    text: url,
                    suggestions: perfVarSuggestions,
                    onQuickAddMissing: jumpToPerfEnvForMissingVar,
                    quickAddLabel: '去环境配置 →',
                    quickAddTitle: (k) => `点击前往压测环境配置，补充变量 {{${k}}}`,
                  }),
                  fieldErrors.url ? h('div', { className: 'tp-field-err' }, fieldErrors.url) : null,
                ),
              ),
              h(
                'label',
                null,
                '变量注入环境（可选）',
                h(
                  Select,
                  {
                    value: environmentId,
                    onChange: (event: React.ChangeEvent<HTMLSelectElement>) => setEnvironmentId(event.target.value),
                  },
                  h('option', { value: '' }, '不使用环境变量（仅数据集或内置请求）'),
                  envItems.map((env) =>
                    h(
                      'option',
                      { key: env.id, value: env.id },
                      env.id +
                        ' · ' +
                        env.name +
                        (env.variables && env.variables.length > 0
                          ? '（变量：' + env.variables.map((item) => item.key).join('、') + '）'
                          : '（无变量）'),
                    ),
                  ),
                ),
                h(
                  'p',
                  { className: 'tp-hint' },
                  '请求头、请求体与 URL 中的 {{变量}} 会从所选环境解析；密钥变量在运行时从 DSH 凭据读取，压测记录只保存占位符。',
                ),
              ),
              h(
                'div',
                { className: 'tp-field' },
                h(
                  'div',
                  { className: 'tp-row tp-flex-between' },
                  h('span', null, '自定义请求头（可选）'),
                  h(
                    'button',
                    {
                      type: 'button',
                      className: 'tp-btn tp-btn-sm',
                      onClick: () => setHeadersRows((prev) => [...prev, { key: '', value: '' }]),
                    },
                    '添加请求头',
                  ),
                ),
                headersRows.length === 0
                  ? h(
                      'p',
                      { className: 'tp-hint' },
                      '例如 Authorization: Bearer {{token}}；敏感值必须使用变量占位符，避免明文保存。',
                    )
                  : null,
                headersRows.map((row, index) =>
                  h(
                    'div',
                    { key: index, className: 'tp-row tp-gap-2 tp-mt-1 tp-flex-nowrap' },
                    h('input', {
                      value: row.key,
                      placeholder: 'Authorization',
                      style: { flex: '0 0 200px' },
                      onChange: (event: React.ChangeEvent<HTMLInputElement>) => {
                        setHeadersRows((prev) =>
                          prev.map((item, i) => (i === index ? { ...item, key: event.target.value } : item)),
                        )
                        clearFieldError('headers')
                      },
                    }),
                    h(VarAutocompleteField, {
                      as: 'input',
                      value: row.value,
                      placeholder: 'Bearer {{token}}',
                      style: { flex: '1 1 150px', minWidth: 0 },
                      suggestions: perfVarSuggestions,
                      onChange: (nextVal: string) => {
                        setHeadersRows((prev) =>
                          prev.map((item, i) => (i === index ? { ...item, value: nextVal } : item)),
                        )
                        clearFieldError('headers')
                      },
                    }),
                    h(
                      'button',
                      {
                        type: 'button',
                        className: 'tp-btn tp-btn-sm tp-btn-danger',
                        onClick: () => setHeadersRows((prev) => prev.filter((_, i) => i !== index)),
                      },
                      '删除',
                    ),
                  ),
                ),
                fieldErrors.headers ? h('div', { className: 'tp-field-err' }, fieldErrors.headers) : null,
              ),
              h(
                'label',
                null,
                '请求体（POST/PUT/PATCH 等可用，支持 {{变量}}）',
                h(VarAutocompleteField, {
                  as: 'textarea',
                  rows: 4,
                  value: body,
                  className: fieldErrors.body ? 'tp-input-err' : undefined,
                  suggestions: perfVarSuggestions,
                  onChange: (nextVal: string) => {
                    setBody(nextVal)
                    clearFieldError('body')
                  },
                  placeholder: '{"product_id": "P-1"}',
                }),
                h(VarPreviewStrip, {
                  text: body,
                  suggestions: perfVarSuggestions,
                  onQuickAddMissing: jumpToPerfEnvForMissingVar,
                  quickAddLabel: '去环境配置 →',
                  quickAddTitle: (k) => `点击前往压测环境配置，补充变量 {{${k}}}`,
                }),
                fieldErrors.body ? h('div', { className: 'tp-field-err' }, fieldErrors.body) : null,
              ),
              h(
                'label',
                null,
                '压测数据集（可选）',
                h(
                  Select,
                  {
                    value: datasetId,
                    onChange: (event: React.ChangeEvent<HTMLSelectElement>) => setDatasetId(event.target.value),
                  },
                  h('option', { value: '' }, '不使用数据集（单 URL 固定压测）'),
                  datasetItems.map((dataset) =>
                    h(
                      'option',
                      { key: dataset.id, value: dataset.id },
                      dataset.id + ' · ' + dataset.name + '（' + dataset.rows.length + ' 行）',
                    ),
                  ),
                ),
              ),
              h(
                'label',
                null,
                '有限步接口链路（可选）',
                h(
                  Select,
                  {
                    value: linkedScenarioId,
                    onChange: (event: React.ChangeEvent<HTMLSelectElement>) => setLinkedScenarioId(event.target.value),
                  },
                  h('option', { value: '' }, '不关联接口场景（单请求压测）'),
                  apiScenarioItems.map((sc) =>
                    h('option', { key: sc.id, value: sc.id }, `${sc.id} · ${sc.name}（${sc.steps?.length ?? 0} 步）`),
                  ),
                ),
                h('p', { className: 'tp-hint' }, '仅列出不含条件分支与循环的线性接口场景，可用于有限步链路压测。'),
              ),
              h(
                'div',
                { className: 'tp-row tp-gap-3' },
                h(
                  'label',
                  { className: 'tp-field-flex-sm' },
                  '并发',
                  h('input', {
                    type: 'number',
                    min: 1,
                    max: 500,
                    value: vus,
                    className: fieldErrors.vus ? 'tp-input-err' : undefined,
                    onChange: (event: React.ChangeEvent<HTMLInputElement>) => {
                      setVus(event.target.value)
                      clearFieldError('vus')
                    },
                  }),
                  fieldErrors.vus ? h('div', { className: 'tp-field-err' }, fieldErrors.vus) : null,
                ),
                h(
                  'label',
                  { className: 'tp-field-flex-sm' },
                  '阶梯加压（秒）',
                  h('input', {
                    type: 'number',
                    min: 0,
                    max: 600,
                    value: rampUpSec,
                    className: fieldErrors.rampUpSec ? 'tp-input-err' : undefined,
                    onChange: (event: React.ChangeEvent<HTMLInputElement>) => {
                      setRampUpSec(event.target.value)
                      clearFieldError('rampUpSec')
                    },
                  }),
                  fieldErrors.rampUpSec ? h('div', { className: 'tp-field-err' }, fieldErrors.rampUpSec) : null,
                ),
                h(
                  'label',
                  { className: 'tp-field-flex-sm' },
                  '时长（秒）',
                  h('input', {
                    type: 'number',
                    min: 1,
                    max: 120,
                    value: durationSec,
                    className: fieldErrors.durationSec ? 'tp-input-err' : undefined,
                    onChange: (event: React.ChangeEvent<HTMLInputElement>) => {
                      setDurationSec(event.target.value)
                      clearFieldError('durationSec')
                    },
                  }),
                  fieldErrors.durationSec ? h('div', { className: 'tp-field-err' }, fieldErrors.durationSec) : null,
                ),
              ),
              h(
                'div',
                { className: 'tp-row' },
                h(
                  'label',
                  { className: 'tp-field-flex' },
                  'P95 上限（ms，可选）',
                  h('input', {
                    type: 'number',
                    min: 1,
                    max: 60000,
                    value: slaP95,
                    placeholder: '默认 2000',
                    onChange: (e: React.ChangeEvent<HTMLInputElement>) => setSlaP95(e.target.value),
                  }),
                ),
                h(
                  'label',
                  { className: 'tp-field-flex' },
                  'P99 上限（ms，可选）',
                  h('input', {
                    type: 'number',
                    min: 1,
                    max: 120000,
                    value: slaP99,
                    placeholder: '默认 5000',
                    onChange: (e: React.ChangeEvent<HTMLInputElement>) => setSlaP99(e.target.value),
                  }),
                ),
                h(
                  'label',
                  { className: 'tp-field-flex' },
                  '错误率上限（%，可选）',
                  h('input', {
                    type: 'number',
                    min: 0,
                    max: 100,
                    step: '0.1',
                    value: slaErrPct,
                    placeholder: '默认 1',
                    onChange: (e: React.ChangeEvent<HTMLInputElement>) => setSlaErrPct(e.target.value),
                  }),
                ),
              ),
              h(
                'label',
                null,
                '说明',
                h('input', {
                  value: description,
                  onChange: (event: React.ChangeEvent<HTMLInputElement>) => setDescription(event.target.value),
                  placeholder: '可选',
                }),
              ),
            ),
          )
        : null,
      opened
        ? h(
            Drawer,
            {
              title: opened.name,
              subtitle: opened.id + ' · 内置 HTTP · ' + opened.vus + ' 并发 · ' + opened.durationSec + 's',
              wide: true,
              backdropDismiss: true,
              onClose: () => setDetailId(null),
              footer: h(
                'div',
                { className: 'tp-drawer-foot-split' },
                h('span', { className: 'tp-hint tp-mono' }, opened.id),
                h(
                  'div',
                  { className: 'tp-drawer-foot-group' },
                  h(Button, { onClick: () => setDetailId(null) }, '关闭'),
                  h(
                    Button,
                    {
                      onClick: () => {
                        setDetailId(null)
                        openEdit(opened)
                      },
                    },
                    '编辑场景',
                  ),
                  h(
                    Button,
                    {
                      variant: 'primary',
                      disabled: runningId !== null,
                      onClick: () => {
                        void start(opened)
                      },
                    },
                    runningId === opened.id ? '压测中…' : '开始压测',
                  ),
                ),
              ),
            },
            h(
              'div',
              { className: 'tp-stack' },
              error ? h(ErrorBanner, { error }) : null,
              h(
                DrawerSection,
                { title: '场景定义' },
                h(
                  'div',
                  { className: 'tp-kv' },
                  h('span', null, '目标'),
                  h('code', { className: 'tp-mono' }, opened.method + ' ' + opened.url),
                ),
                h(
                  'div',
                  { className: 'tp-kv' },
                  h('span', null, '阶梯加压'),
                  h('span', null, opened.rampUpSec ? `${opened.rampUpSec} 秒线性爬坡` : '立即满载（0 秒）'),
                ),
                h(
                  'div',
                  { className: 'tp-kv' },
                  h('span', null, '关联接口链路'),
                  opened.scenarioId
                    ? h(EntityRef, {
                        id: opened.scenarioId,
                        name: apiScenarioById.get(opened.scenarioId) ?? opened.scenarioId,
                      })
                    : h('span', { className: 'tp-hint' }, '未绑定（单请求压测）'),
                ),
                h(
                  'div',
                  { className: 'tp-kv' },
                  h('span', null, '压测数据集'),
                  h(
                    'span',
                    null,
                    datasetOf(opened.datasetId)
                      ? datasetOf(opened.datasetId)?.id + ' · ' + datasetOf(opened.datasetId)?.name
                      : '未绑定',
                  ),
                ),
                h(
                  'div',
                  { className: 'tp-kv' },
                  h('span', null, '变量环境'),
                  h('span', null, environmentLabelOf(opened)),
                ),
                h(
                  'div',
                  { className: 'tp-kv' },
                  h('span', null, '请求头'),
                  h(
                    'code',
                    { className: 'tp-mono tp-pre-wrap' },
                    Object.keys(opened.headers ?? {}).length > 0
                      ? Object.entries(opened.headers ?? {})
                          .map(
                            ([key, value]) =>
                              key + ': ' + (PERF_SENSITIVE_HEADERS.has(key.toLowerCase()) ? '***' : value),
                          )
                          .join('\n')
                      : '无',
                  ),
                ),
                h(
                  'div',
                  { className: 'tp-kv' },
                  h('span', null, '请求体'),
                  h('code', { className: 'tp-mono tp-pre-wrap' }, opened.body ?? '无'),
                ),
                opened.description ? h('p', { className: 'tp-hint' }, opened.description) : null,
              ),
              opened.datasetId && datasetOf(opened.datasetId)
                ? h(
                    DrawerSection,
                    { title: '数据行（前 5 行）' },
                    h(
                      TableFrame,
                      {
                        className: 'tp-table',
                        tableId: 'perf-scenario-dataset-preview',
                        narrowMode: 'table',
                        columns: Object.keys(datasetOf(opened.datasetId)?.rows[0] ?? {}).map((key) => ({
                          label: key,
                          align: 'left' as const,
                        })),
                      },
                      h(
                        'tbody',
                        null,
                        (datasetOf(opened.datasetId)?.rows ?? []).slice(0, 5).map((row, index) =>
                          h(
                            'tr',
                            { key: index },
                            Object.keys(row).map((key) => h('td', { key, className: 'tp-mono' }, row[key])),
                          ),
                        ),
                      ),
                    ),
                  )
                : null,
              openedResult
                ? h(PerfResultPanel, { result: openedResult.data, runId: openedResult.runId })
                : h(
                    'p',
                    { className: 'tp-hint' },
                    '本次打开还没有压测结果。点「开始压测」后在这里查看报告；历史报告在「压测记录」页。',
                  ),
            ),
          )
        : null,
    )
  }

  const { PerfDatasetsPage, PerfPlansPage } = createPerfDatasetsPlansSection(kit, { PerfResultPanel })
  const { PerfCollectorsPage, PerfSparkline } = createPerfCollectorsSection(kit)
  const { PerfRecordsPage, PerfOverviewPage } = createPerfRecordsOverviewSection(kit, {
    PerfRunBadge,
    PerfResultPanel,
    PerfSparkline,
  })

  return {
    PerfRunBadge,
    PerfResultPanel,
    PerfScenariosPage,
    PerfDatasetsPage,
    PerfPlansPage,
    PerfRecordsPage,
    PerfOverviewPage,
    PerfCollectorsPage,
  }
}
