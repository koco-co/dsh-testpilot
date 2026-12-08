/**
 * dsh-testpilot 性能测试模块（场景、数据集、定时计划、压测记录、概览、监控采集器）。
 */
import type React from 'react'
import type { ClientKit } from '../kit.js'
import { isDefectModuleVisible } from '../workbench-config.js'
import { resolveEffectiveSla, type PerfSlaConfig } from '../../shared/perf-sla.js'

export interface PerfResultData {
  scenarioId?: string
  vus: number
  durationSec: number
  total: number
  success: number
  failed: number
  avgMs: number
  p50Ms?: number
  p90Ms?: number
  p95Ms: number
  p99Ms?: number
  maxMs?: number
  tps?: number
  rps: number
  errorRate: number
  errors: Record<string, number>
  series?: Array<{ sec: number; total: number; success: number; failed: number; avgMs: number }>
  datasetRows?: number
  /** 本次请求实际注入的请求头名称（#113）：只展示名称，值不回传。 */
  injectedHeaders?: string[]
  /** 达到单次请求上限而提前结束。 */
  capped?: boolean
  capLimit?: number
}

interface RunRecord {
  id: string
  kind: string
  status: string
  startedAt: string
  durationMs: number | null
  error: string | null
  request: { method: string; url: string }
  meta: { createdAt: string; updatedAt: string }
  perf?: PerfResultData | null
}

interface EnvVariableItem {
  key: string
  value: string
  secret: boolean
  masked?: string | null
}

interface EnvItem {
  id: string
  name: string
  baseUrl: string
  variables?: EnvVariableItem[]
}

export function createPerfModule(kit: ClientKit) {
  const {
    React,
    h,
    useState,
    useEffect,
    useCallback,
    call,
    useLoad,
    useAutoRefresh,
    useRunPolling,
    usePageAction,
    requestPageAction,
    navigateWorkbench,
    startTestModeAiTask,
    qaConfirm,
    downloadFile,
    nowText,
    formatMs,
    isRunActive,
    Badge,
    QaButton,
    QaTableFrame,
    QaSelect,
    QaModal,
    QaInfoTip,
    QaNavButton,
    QaRowActions,
    QuickStartGrid,
    PageHead,
    ErrorBanner,
    Drawer,
    DrawerSection,
    Empty,
    Field,
    StatCard,
    CsvImportButton,
    RunCancelButton,
    buildPerfScenarioAiTask,
    buildPerfAiTask,
  } = kit

  interface PerfScenarioItem {
    id: string
    name: string
    description: string
    method: string
    url: string
    headers: Record<string, string>
    body: string | null
    vus: number
    durationSec: number
    datasetId: string | null
    /** 变量注入环境（#113）：请求头、请求体与 URL 中的 {{变量}} 从该环境解析，旧场景缺省为 null。 */
    environmentId?: string | null
    /** 场景状态与来源（#83）：旧数据可能缺省，按已确认 / 人工处理。 */
    status?: 'draft' | 'confirmed'
    source?: 'manual' | 'ai'
    sla?: PerfSlaConfig
    meta: { createdAt: string; updatedAt: string }
  }

  interface PerfDatasetItem {
    id: string
    name: string
    description: string
    rows: Array<Record<string, string>>
    meta: { createdAt: string; updatedAt: string }
  }

  interface PerfPlanItem {
    id: string
    name: string
    scenarioId: string
    cron: string
    enabled: boolean
    lastRunAt: string | null
    lastRunId: string | null
    lastError: string | null
    nextRunAt?: string | null
    meta: { createdAt: string; updatedAt: string }
  }

  /** #113：场景请求头命名与敏感头校验（与宿主侧保持一致，避免前端放过非法输入）。 */
  const PERF_SENSITIVE_HEADERS = new Set(['authorization', 'cookie', 'set-cookie', 'token', 'x-api-key', 'x-qa-token'])
  const PERF_HEADER_NAME_RE = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/
  const PERF_PLACEHOLDER_RE = /\{\{\s*[A-Za-z_][A-Za-z0-9_]{0,40}\s*\}\}/

  interface PerfHeaderRow {
    key: string
    value: string
  }

  /** 亚毫秒级延迟保留两位小数，避免 0.29ms 被四舍五入成 0ms 丢失精度。 */
  function formatLatency(ms: number): string {
    if (!Number.isFinite(ms)) return '—'
    if (ms >= 100) return Math.round(ms) + ' ms'
    if (ms >= 10) return ms.toFixed(1) + ' ms'
    return ms.toFixed(2) + ' ms'
  }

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
      { key: 'p50', label: 'P50', value: p50, color: 'var(--dsw-alias-state-success-primary,#34a86b)' },
      { key: 'p90', label: 'P90', value: p90, color: 'var(--dsw-alias-state-business-primary,#247bbf)' },
      { key: 'p95', label: 'P95', value: p95, color: 'var(--dsw-alias-state-warn-primary,#f59e0b)' },
      { key: 'p99', label: 'P99', value: p99, color: 'var(--dsw-alias-state-error-primary,#ef4444)' },
      { key: 'max', label: '最大', value: maxMs, color: 'var(--dsw-alias-label-tertiary,#9ca3af)' },
    ]
    const effectiveSla = resolveEffectiveSla((result as PerfResultData & { sla?: PerfSlaConfig }).sla)
    const slaRows = [
      { metric: 'P95 延迟', target: '≤ ' + effectiveSla.maxP95Ms + ' ms', actual: formatLatency(p95), pass: p95 <= effectiveSla.maxP95Ms },
      { metric: 'P99 延迟', target: '≤ ' + effectiveSla.maxP99Ms + ' ms', actual: formatLatency(p99), pass: p99 <= effectiveSla.maxP99Ms },
      { metric: '错误率', target: '≤ ' + (effectiveSla.maxErrorRate * 100).toFixed(2) + '%', actual: (errorRate * 100).toFixed(2) + '%', pass: errorRate <= effectiveSla.maxErrorRate },
    ]
    // 旧记录可能因一次时钟混用含负 sec（schema 已容忍）；展示时按相对秒数归零并排序，避免出现负标签。
    const series = (result.series ?? [])
      .map((point) => ({ ...point, sec: Math.max(0, point.sec) }))
      .sort((a, b) => a.sec - b.sec)
    const seriesMax = Math.max(1, ...series.map((point) => point.total))
    return h(
      'div',
      { className: 'qa-panel qa-stack' },
      h(
        'div',
        { className: 'qa-panel-head' },
        h('h3', null, props.title ?? '压测报告'),
        h('span', { className: 'qa-hint' }, (props.runId ? '运行 ' + props.runId + ' · ' : '') + '执行引擎：内置 HTTP · ' + result.vus + ' 并发 · ' + result.durationSec + 's' + (result.datasetRows ? ' · 数据行 ' + result.datasetRows : '') + (result.injectedHeaders && result.injectedHeaders.length > 0 ? ' · 已注入请求头 ' + result.injectedHeaders.join('、') : '')),
      ),
      result.capped
        ? h(
            'div',
            { className: 'qa-alert-bar', role: 'status' },
            '本次压测已达到单次 ' + (result.capLimit ?? 0).toLocaleString() + ' 请求上限，提前结束，实际时长未跑满 ' + result.durationSec + 's；如需更长压测请拆分场景或降低并发。',
          )
        : null,
      h(
        'div',
        { className: 'qa-grid qa-kpis-5' },
        h(StatCard, { label: '请求数', value: total.toLocaleString(), hint: '成功 ' + success + ' / 失败 ' + failed }),
        h(StatCard, { label: 'TPS', value: tps.toFixed(1), hint: '每秒成功请求数' }),
        h(StatCard, { label: 'P95 延迟', value: formatLatency(p95), hint: '平均 ' + formatLatency(avgMs) }),
        h(StatCard, { label: 'P99 延迟', value: formatLatency(p99), hint: '最大 ' + formatLatency(maxMs) }),
        h(StatCard, { label: '错误率', value: (errorRate * 100).toFixed(2) + '%', hint: '失败 ' + failed + ' 个请求' }),
      ),
      h(
        'div',
        { className: 'qa-panel' },
        h('div', { className: 'qa-panel-head' }, h('h3', null, 'SLA 判定'), h('span', { className: 'qa-hint' }, effectiveSla.isDefault ? '内置默认阈值（P95 2000ms / P99 5000ms / 错误率 1%）' : '使用场景自定义 SLA 阈值')),
        h(
          'table',
          { className: 'qa-table' },
          h('thead', null, h('tr', null, h('th', null, '指标'), h('th', null, '目标'), h('th', null, '实测'), h('th', null, '判定'))),
          h('tbody', null, slaRows.map((row) => h('tr', { key: row.metric },
            h('td', null, row.metric),
            h('td', { className: 'qa-mono' }, row.target),
            h('td', { className: 'qa-mono' }, row.actual),
            h('td', null, h('span', { className: row.pass ? 'qa-badge qa-badge-confirmed' : 'qa-badge qa-badge-rejected' }, row.pass ? '达标' : '未达标')),
          ))),
        ),
      ),
      h(
        'div',
        { className: 'qa-panel' },
        h('div', { className: 'qa-panel-head' }, h('h3', null, '分位延迟'), h('span', { className: 'qa-hint' }, '相对最大值比例')),
        h('div', { className: 'qa-sev-list', style: { padding: '4px 2px' } }, latencyRows.map((row) => h('div', { key: row.key, className: 'qa-sev-row' },
          h('span', { className: 'qa-sev-name' }, row.label),
          h('div', { className: 'qa-sev-bar' }, h('div', { style: { width: Math.max(2, Math.round((row.value / latencyMax) * 100)) + '%', background: row.color } })),
          h('span', { className: 'qa-sev-num', style: { width: 64 } }, formatLatency(row.value)),
        ))),
      ),
      series.length > 0
        ? h(
            'div',
            { className: 'qa-panel' },
            h('div', { className: 'qa-panel-head' }, h('h3', null, '吞吐与并发'), h('span', { className: 'qa-hint' }, '按秒统计请求数，绿色成功 / 红色失败')),
            h(
              'div',
              { className: 'qa-bars' },
              series.map((point) => {
                const stackPx = point.total > 0 ? Math.max(3, Math.round((point.total / seriesMax) * 110)) : 0
                const passPx = point.total > 0 ? Math.round((point.success / point.total) * stackPx) : 0
                const failPx = Math.max(0, stackPx - passPx)
                return h('div', { key: point.sec, className: 'qa-bar-col', title: '第 ' + point.sec + ' 秒：请求 ' + point.total + '，成功 ' + point.success + '，失败 ' + point.failed + '，平均 ' + point.avgMs + ' ms' },
                  h('div', { className: 'qa-bar-total' }, point.total > 0 ? String(point.total) : ''),
                  h('div', { className: 'qa-bar-track' },
                    point.total > 0 ? h('div', { className: 'qa-bar-stack', style: { height: stackPx } },
                      passPx > 0 ? h('div', { className: 'qa-bar-pass', style: { height: passPx } }) : null,
                      failPx > 0 ? h('div', { className: 'qa-bar-fail', style: { height: failPx } }) : null,
                    ) : null,
                  ),
                  h('div', { className: 'qa-bar-label' }, point.sec + 's'),
                )
              }),
            ),
          )
        : h('p', { className: 'qa-hint' }, '该运行记录来自旧版本，没有逐秒序列；重新执行一次压测即可生成吞吐图。'),
      Object.keys(errorsMap).length > 0
        ? h('div', { className: 'qa-hint' }, '错误分布：' + Object.entries(errorsMap).map(([key, value]) => key + ' × ' + value).join('；'))
        : h('div', { className: 'qa-hint' }, '全部请求成功。'),
    )
  }
  /** 解析压测数据行文本（JSON 数组），每行转成字符串值对象。 */
  function parsePerfRows(text: string): Array<Record<string, string>> {
    const trimmed = text.trim()
    if (!trimmed) throw new Error('请填写数据行 JSON 数组')
    let parsed: unknown
    try {
      parsed = JSON.parse(trimmed)
    } catch (err) {
      throw new Error('数据行不是合法 JSON：' + (err instanceof Error ? err.message : String(err)))
    }
    if (!Array.isArray(parsed)) throw new Error('数据行必须是 JSON 数组')
    const rows: Array<Record<string, string>> = []
    for (const [index, item] of parsed.entries()) {
      if (!item || typeof item !== 'object' || Array.isArray(item)) throw new Error('第 ' + (index + 1) + ' 行不是对象')
      const row: Record<string, string> = {}
      for (const [key, value] of Object.entries(item as Record<string, unknown>)) row[key] = String(value ?? '')
      if (Object.keys(row).length === 0) throw new Error('第 ' + (index + 1) + ' 行没有任何字段')
      rows.push(row)
    }
    if (rows.length === 0) throw new Error('至少需要一行数据')
    return rows
  }

  function PerfScenariosPage(): JSX.Element {
    const list = useLoad<{ items: PerfScenarioItem[] }>(() => call('/qa/api/perf/scenarios'), [])
    const datasets = useLoad<{ items: PerfDatasetItem[] }>(() => call('/qa/api/perf/datasets'), [])
    const envs = useLoad<{ items: EnvItem[] }>(() => call('/qa/api/environments'), [])
    const [showForm, setShowForm] = useState(false)
    const [editingId, setEditingId] = useState<string | null>(null)
    const [name, setName] = useState('')
    const [url, setUrl] = useState('http://127.0.0.1:4173/health')
    const [vus, setVus] = useState('5')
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
    const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({})
    const [runningId, setRunningId] = useState<string | null>(null)
    const [detailId, setDetailId] = useState<string | null>(null)
    const [result, setResult] = useState<{ scenarioId: string; runId: string; data: PerfResultData } | null>(null)
    /** 清除单个字段的行内错误（用户修改该字段时调用）。 */
    const clearFieldError = (key: string): void => setFieldErrors((prev) => (prev[key] ? { ...prev, [key]: '' } : prev))
    const items = list.data?.items ?? []
    const datasetItems = datasets.data?.items ?? []
    const envItems = envs.data?.items ?? []
    const opened = detailId ? items.find((item) => item.id === detailId) ?? null : null
    const openedResult = result && opened && result.scenarioId === opened.id ? result : null
    const datasetOf = (id: string | null): PerfDatasetItem | null => (id ? datasetItems.find((item) => item.id === id) ?? null : null)
    const environmentOf = (id: string | null): EnvItem | null => (id ? envItems.find((item) => item.id === id) ?? null : null)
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
      setDurationSec('10')
      setDescription('')
      setDatasetId('')
      setMethod('GET')
      setHeadersRows([])
      setBody('')
      setEnvironmentId('')
      setError(null)
      setFieldErrors({})
      setShowForm(true)
    }

    const openEdit = (scenario: PerfScenarioItem): void => {
      setEditingId(scenario.id)
      setName(scenario.name)
      setUrl(scenario.url)
      setVus(String(scenario.vus))
      setDurationSec(String(scenario.durationSec))
      setSlaP95(scenario.sla?.maxP95Ms !== undefined ? String(scenario.sla.maxP95Ms) : '')
      setSlaP99(scenario.sla?.maxP99Ms !== undefined ? String(scenario.sla.maxP99Ms) : '')
      setSlaErrPct(scenario.sla?.maxErrorRate !== undefined ? String(Math.round(scenario.sla.maxErrorRate * 10000) / 100) : '')
      setDescription(scenario.description)
      setDatasetId(scenario.datasetId ?? '')
      setMethod(scenario.method)
      setHeadersRows(Object.entries(scenario.headers ?? {}).map(([key, value]) => ({ key, value })))
      setBody(scenario.body ?? '')
      setEnvironmentId(scenario.environmentId ?? '')
      setError(null)
      setFieldErrors({})
      setShowForm(true)
    }

    usePageAction('perf:new-scenario', openCreate)

    const submit = async (event: React.FormEvent): Promise<void> => {
      event.preventDefault()
      const nextErrors: Record<string, string> = {}
      if (name.trim() === '') nextErrors.name = '请填写场景名称'
      if (url.trim() === '') nextErrors.url = '请填写目标 URL'
      const vusNumber = Number(vus)
      const durationNumber = Number(durationSec)
      if (!Number.isInteger(vusNumber) || vusNumber < 1 || vusNumber > 50) nextErrors.vus = '并发需为 1-50 的整数'
      if (!Number.isInteger(durationNumber) || durationNumber < 1 || durationNumber > 120) nextErrors.durationSec = '时长需为 1-120 的整数'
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
      if (trimmedBody !== '') {
        if (method === 'GET' || method === 'HEAD') nextErrors.body = method + ' 请求不能携带请求体'
        else if (body.length > 200000) nextErrors.body = '请求体不能超过 200000 个字符'
        else {
          const contentType = (Object.entries(headers).find(([key]) => key.toLowerCase() === 'content-type')?.[1] ?? '').toLowerCase()
          if (contentType.includes('json')) {
            try {
              JSON.parse(body.replace(/\{\{\s*[A-Za-z_][A-Za-z0-9_]{0,40}\s*\}\}/g, 'null'))
            } catch {
              nextErrors.body = '请求体不是合法 JSON'
            }
          }
        }
      }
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
          durationSec: durationNumber,
          description,
          datasetId: datasetId === '' ? null : datasetId,
          sla: {
            ...(slaP95.trim() && Number(slaP95) > 0 ? { maxP95Ms: Number(slaP95) } : {}),
            ...(slaP99.trim() && Number(slaP99) > 0 ? { maxP99Ms: Number(slaP99) } : {}),
            ...(slaErrPct.trim() && Number(slaErrPct) >= 0 ? { maxErrorRate: Math.min(1, Number(slaErrPct) / 100) } : {}),
          },
        })
        if (editingId) await call('/qa/api/perf/scenarios/' + editingId, { method: 'PATCH', body: payloadText })
        else await call('/qa/api/perf/scenarios', { method: 'POST', body: payloadText })
        setShowForm(false)
        list.reload()
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : String(cause))
      } finally {
        setBusy(false)
      }
    }

    const confirmScenario = async (scenario: PerfScenarioItem): Promise<void> => {
      setError(null)
      try {
        await call('/qa/api/perf/scenarios/' + scenario.id, { method: 'PATCH', body: JSON.stringify({ status: 'confirmed' }) })
        list.reload()
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : String(cause))
      }
    }

    const start = async (scenario: PerfScenarioItem): Promise<void> => {
      if (scenario.status === 'draft') {
        setError('场景「' + scenario.name + '」为草稿，请先确认后再开始压测。')
        return
      }
      setRunningId(scenario.id)
      setError(null)
      setResult(null)
      setDetailId(scenario.id)
      try {
        const response = (await call('/qa/api/perf/scenarios/' + scenario.id + '/run?async=1', { method: 'POST', body: JSON.stringify({}) })) as { run: { id: string } }
        setActiveRunId(response.run.id)
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : String(cause))
        setRunningId(null)
      }
    }

    const [activeRunId, setActiveRunId] = useState<string | null>(null)
    useRunPolling(
      activeRunId ? [activeRunId] : [],
      (run: RunRecord) => {
        const perf = (run as unknown as { perf?: PerfResultData | null }).perf
        if (perf && runningId) {
          setResult({ scenarioId: runningId, runId: run.id, data: perf })
        }
        if (!isRunActive(run.status)) {
          setActiveRunId(null)
          setRunningId(null)
          if (run.error) setError(run.error)
        }
      },
      { intervalMs: 1000 },
    )

    const remove = async (scenario: PerfScenarioItem): Promise<void> => {
      if (!(await qaConfirm('删除压测场景「' + scenario.name + '」？历史运行记录会保留。', { title: '删除压测场景' }))) return
      setBusy(true)
      setError(null)
      try {
        await call('/qa/api/perf/scenarios/' + scenario.id, { method: 'DELETE' })
        if (detailId === scenario.id) setDetailId(null)
        list.reload()
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : String(cause))
      } finally {
        setBusy(false)
      }
    }

    return h(
      'div',
      { className: 'qa-stack' },
      h(ErrorBanner, { error: error ?? list.error ?? datasets.error }),
      h(PageHead, {
        title: '压测场景',
        subtitle: '执行引擎：内置并发 HTTP 客户端（1-50 并发，1-120 秒，仅回环/白名单地址）。可绑定压测数据集按行轮换请求。',
        actions: [
          h(QaButton, { key: 'd', size: 'sm', onClick: () => navigateWorkbench('perf', 'datasets') }, '压测数据集'),
          h(QaButton, { key: 'refresh', size: 'sm', onClick: () => { list.reload(); datasets.reload() } }, '刷新'),
          h(
            QaButton,
            {
              key: 'ai-gen',
              size: 'sm',
              onClick: () => {
                setError(null)
                void startTestModeAiTask(buildPerfScenarioAiTask(items.length)).catch((err: unknown) =>
                  setError(err instanceof Error ? err.message : String(err)),
                )
              },
              title: '新开测试模式会话并预填上下文，让 AI 设计压测场景草稿',
            },
            'AI 生成场景',
          ),
          h(QaButton, { key: 'new', size: 'sm', variant: 'primary', onClick: openCreate }, '新建场景'),
        ],
      }),
      h(
        'div',
        { className: 'qa-panel' },
        h('div', { className: 'qa-panel-head' }, h('h3', null, '压测场景'), h('span', { className: 'qa-hint' }, items.length + ' 个场景')),
        items.length === 0
          ? h(Empty, { text: '还没有压测场景', hint: '定义目标 URL、并发与时长；绑定数据集后可按不同参数轮换压测。', action: h(QaButton, { onClick: openCreate }, '新建场景') })
          : h(
              QaTableFrame,
              {
                tableId: 'perf-scenarios',
                className: 'qa-table',
                columns: [
                  { label: '场景名称', width: '31%' },
                  { label: '数据集', width: '20%' },
                  { label: '执行引擎', width: '10%', compact: true, align: 'center' },
                  { label: '负载', width: '12%', compact: true, align: 'center' },
                  { label: '来源', width: '9%', compact: true, align: 'center' },
                  { label: '操作', width: '18%', align: 'center' },
                ],
              },
              h('tbody', null, items.map((scenario) => h('tr', { key: scenario.id },
                h('td', null, h('div', null, h('div', null, scenario.name, ' ', scenario.status === 'draft'
                  ? h('span', { className: 'qa-badge qa-badge-draft' }, '草稿')
                  : h('span', { className: 'qa-badge qa-badge-confirmed' }, '已确认')), h('div', { className: 'qa-mono qa-hint' }, scenario.id + ' · ' + scenario.method + ' ' + scenario.url))),
                h('td', null, datasetOf(scenario.datasetId) ? h('span', null, datasetOf(scenario.datasetId)?.name + '（' + (datasetOf(scenario.datasetId)?.rows.length ?? 0) + ' 行）') : h('span', { className: 'qa-hint' }, '未绑定')),
                h('td', null, '内置 HTTP'),
                h('td', { className: 'qa-mono' }, scenario.vus + ' 并发 · ' + scenario.durationSec + 's'),
                h('td', null, scenario.source === 'ai'
                  ? h('span', { className: 'qa-pill qa-pill-amber', title: '由 AI 生成，确认后才能开始压测' }, 'AI')
                  : h('span', { className: 'qa-pill qa-pill-gray' }, '人工')),
                h('td', null, h(QaRowActions, {
                  direct: [
                    { key: 'view', label: '查看', onClick: () => setDetailId(scenario.id) },
                    scenario.status === 'draft'
                      ? { key: 'confirm', label: '确认', onClick: () => { void confirmScenario(scenario) } }
                      : { key: 'start', label: runningId === scenario.id ? '压测中…' : '开始压测', disabled: runningId !== null, onClick: () => { void start(scenario) } },
                  ],
                  overflow: [
                    { key: 'edit', label: '编辑', onClick: () => openEdit(scenario) },
                    { key: 'delete', label: '删除', danger: true, disabled: busy, onClick: () => { void remove(scenario) } },
                  ],
                })),
              ))),
            ),
      ),
      showForm
        ? h(QaModal, {
            title: editingId ? '编辑压测场景' : '新建压测场景',
            description: '内置 HTTP 引擎对目标地址做固定并发压测；地址必须在回环或白名单内。可自定义请求头、请求体并绑定变量注入环境，{{变量}} 在运行时解析；绑定数据集后请求会按行轮换。',
            onClose: () => setShowForm(false),
            footer: h('div', { className: 'qa-row', style: { justifyContent: 'flex-end' } },
              h(QaButton, { onClick: () => setShowForm(false) }, '取消'),
              h(QaButton, { variant: 'primary', disabled: busy, onClick: () => { const form = document.getElementById('qa-perf-form'); if (form instanceof HTMLFormElement) form.requestSubmit() } }, busy ? '保存中…' : '保存场景'),
            ),
          },
          h('form', { id: 'qa-perf-form', className: 'qa-form', noValidate: true, onSubmit: submit },
            h('label', null, '场景名称',
              h('input', {
                value: name,
                className: fieldErrors.name ? 'qa-input-err' : undefined,
                onChange: (event: React.ChangeEvent<HTMLInputElement>) => { setName(event.target.value); clearFieldError('name') },
                placeholder: '例如：健康检查基线压测',
              }),
              fieldErrors.name ? h('div', { className: 'qa-field-err' }, fieldErrors.name) : null,
            ),
            h('div', { className: 'qa-row', style: { gap: 12, alignItems: 'flex-start' } },
              h('label', { style: { flex: '0 0 140px' } }, '请求方法',
                h(QaSelect, {
                  value: method,
                  onChange: (event: React.ChangeEvent<HTMLSelectElement>) => { setMethod(event.target.value); clearFieldError('body') },
                },
                  ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'].map((item) => h('option', { key: item, value: item }, item)),
                ),
              ),
              h('label', { style: { flex: '1 1 150px', minWidth: 0 } }, '目标 URL（可用 {{变量}}）',
                h('input', {
                  value: url,
                  className: fieldErrors.url ? 'qa-input-err' : undefined,
                  onChange: (event: React.ChangeEvent<HTMLInputElement>) => { setUrl(event.target.value); clearFieldError('url') },
                  placeholder: 'http://127.0.0.1:4173/api/search?q={{keyword}}',
                }),
                fieldErrors.url ? h('div', { className: 'qa-field-err' }, fieldErrors.url) : null,
              ),
            ),
            h('label', null, '变量注入环境（可选）',
              h(QaSelect, { value: environmentId, onChange: (event: React.ChangeEvent<HTMLSelectElement>) => setEnvironmentId(event.target.value) },
                h('option', { value: '' }, '不使用环境变量（仅数据集或内置请求）'),
                envItems.map((env) => h('option', { key: env.id, value: env.id }, env.id + ' · ' + env.name + (env.variables && env.variables.length > 0 ? '（变量：' + env.variables.map((item) => item.key).join('、') + '）' : '（无变量）'))),
              ),
              h('p', { className: 'qa-hint' }, '请求头、请求体与 URL 中的 {{变量}} 会从所选环境解析；密钥变量在运行时从 DSH 凭据读取，压测记录只保存占位符。'),
            ),
            h('div', { className: 'qa-field' },
              h('div', { className: 'qa-row', style: { justifyContent: 'space-between', alignItems: 'center' } },
                h('span', null, '自定义请求头（可选）'),
                h('button', { type: 'button', className: 'qa-btn qa-btn-sm', onClick: () => setHeadersRows((prev) => [...prev, { key: '', value: '' }]) }, '添加请求头'),
              ),
              headersRows.length === 0
                ? h('p', { className: 'qa-hint' }, '例如 Authorization: Bearer {{token}}；敏感值必须使用变量占位符，避免明文保存。')
                : null,
              headersRows.map((row, index) => h('div', { key: index, className: 'qa-row', style: { gap: 8, marginTop: 6, flexWrap: 'nowrap' } },
                h('input', {
                  value: row.key,
                  placeholder: 'Authorization',
                  style: { flex: '0 0 200px' },
                  onChange: (event: React.ChangeEvent<HTMLInputElement>) => {
                    setHeadersRows((prev) => prev.map((item, i) => (i === index ? { ...item, key: event.target.value } : item)))
                    clearFieldError('headers')
                  },
                }),
                h('input', {
                  value: row.value,
                  placeholder: 'Bearer {{token}}',
                  style: { flex: '1 1 150px', minWidth: 0 },
                  onChange: (event: React.ChangeEvent<HTMLInputElement>) => {
                    setHeadersRows((prev) => prev.map((item, i) => (i === index ? { ...item, value: event.target.value } : item)))
                    clearFieldError('headers')
                  },
                }),
                h('button', { type: 'button', className: 'qa-btn qa-btn-sm qa-btn-danger', onClick: () => setHeadersRows((prev) => prev.filter((_, i) => i !== index)) }, '删除'),
              )),
              fieldErrors.headers ? h('div', { className: 'qa-field-err' }, fieldErrors.headers) : null,
            ),
            h('label', null, '请求体（POST/PUT/PATCH 等可用，支持 {{变量}}）',
              h('textarea', {
                rows: 4,
                value: body,
                className: fieldErrors.body ? 'qa-input-err' : undefined,
                onChange: (event: React.ChangeEvent<HTMLTextAreaElement>) => { setBody(event.target.value); clearFieldError('body') },
                placeholder: '{"product_id": "P-1"}',
              }),
              fieldErrors.body ? h('div', { className: 'qa-field-err' }, fieldErrors.body) : null,
            ),
            h('label', null, '压测数据集（可选）', h(QaSelect, { value: datasetId, onChange: (event: React.ChangeEvent<HTMLSelectElement>) => setDatasetId(event.target.value) },
              h('option', { value: '' }, '不使用数据集（单 URL 固定压测）'),
              datasetItems.map((dataset) => h('option', { key: dataset.id, value: dataset.id }, dataset.id + ' · ' + dataset.name + '（' + dataset.rows.length + ' 行）')),
            )),
            h('div', { className: 'qa-row', style: { gap: 12 } },
              h('label', { style: { flex: '1 1 150px', minWidth: 0 } }, '并发',
                h('input', {
                  type: 'number',
                  min: 1,
                  max: 50,
                  value: vus,
                  className: fieldErrors.vus ? 'qa-input-err' : undefined,
                  onChange: (event: React.ChangeEvent<HTMLInputElement>) => { setVus(event.target.value); clearFieldError('vus') },
                }),
                fieldErrors.vus ? h('div', { className: 'qa-field-err' }, fieldErrors.vus) : null,
              ),
              h('label', { style: { flex: '1 1 150px', minWidth: 0 } }, '时长（秒）',
                h('input', {
                  type: 'number',
                  min: 1,
                  max: 120,
                  value: durationSec,
                  className: fieldErrors.durationSec ? 'qa-input-err' : undefined,
                  onChange: (event: React.ChangeEvent<HTMLInputElement>) => { setDurationSec(event.target.value); clearFieldError('durationSec') },
                }),
                fieldErrors.durationSec ? h('div', { className: 'qa-field-err' }, fieldErrors.durationSec) : null,
              ),
            ),
            h(
              'div',
              { className: 'qa-row' },
              h('label', { style: { flex: '1 1 150px', minWidth: 0 } }, 'P95 上限（ms，可选）', h('input', { type: 'number', min: 1, max: 60000, value: slaP95, placeholder: '默认 2000', onChange: (e: React.ChangeEvent<HTMLInputElement>) => setSlaP95(e.target.value) })),
              h('label', { style: { flex: '1 1 150px', minWidth: 0 } }, 'P99 上限（ms，可选）', h('input', { type: 'number', min: 1, max: 120000, value: slaP99, placeholder: '默认 5000', onChange: (e: React.ChangeEvent<HTMLInputElement>) => setSlaP99(e.target.value) })),
              h('label', { style: { flex: '1 1 150px', minWidth: 0 } }, '错误率上限（%，可选）', h('input', { type: 'number', min: 0, max: 100, step: '0.1', value: slaErrPct, placeholder: '默认 1', onChange: (e: React.ChangeEvent<HTMLInputElement>) => setSlaErrPct(e.target.value) })),
            ),
            h('label', null, '说明', h('input', { value: description, onChange: (event: React.ChangeEvent<HTMLInputElement>) => setDescription(event.target.value), placeholder: '可选' })),
          ),
        )
        : null,
      opened
        ? h(Drawer, { title: opened.name, subtitle: opened.id + ' · 内置 HTTP · ' + opened.vus + ' 并发 · ' + opened.durationSec + 's', wide: true, onClose: () => setDetailId(null) },
            h('div', { className: 'qa-stack' },
              error ? h(ErrorBanner, { error }) : null,
              h(DrawerSection, { title: '场景定义' },
                h('div', { className: 'qa-kv' }, h('span', null, '目标'), h('code', { className: 'qa-mono' }, opened.method + ' ' + opened.url)),
                h('div', { className: 'qa-kv' }, h('span', null, '压测数据集'), h('span', null, datasetOf(opened.datasetId) ? datasetOf(opened.datasetId)?.id + ' · ' + datasetOf(opened.datasetId)?.name : '未绑定')),
                h('div', { className: 'qa-kv' }, h('span', null, '变量环境'), h('span', null, environmentLabelOf(opened))),
                h('div', { className: 'qa-kv' }, h('span', null, '请求头'), h('code', { className: 'qa-mono', style: { whiteSpace: 'pre-wrap' } }, Object.keys(opened.headers ?? {}).length > 0
                  ? Object.entries(opened.headers ?? {}).map(([key, value]) => key + ': ' + (PERF_SENSITIVE_HEADERS.has(key.toLowerCase()) ? '***' : value)).join('\n')
                  : '无')),
                h('div', { className: 'qa-kv' }, h('span', null, '请求体'), h('code', { className: 'qa-mono', style: { whiteSpace: 'pre-wrap' } }, opened.body ?? '无')),
                opened.description ? h('p', { className: 'qa-hint' }, opened.description) : null,
                h('div', { className: 'qa-row' },
                  h(QaButton, { variant: 'primary', disabled: runningId !== null, onClick: () => { void start(opened) } }, runningId === opened.id ? '压测中…' : '开始压测'),
                  h(QaButton, { onClick: () => { setDetailId(null); openEdit(opened) } }, '编辑场景'),
                ),
              ),
              opened.datasetId && datasetOf(opened.datasetId)
                ? h(DrawerSection, { title: '数据行（前 5 行）' },
                    h('table', { className: 'qa-table' },
                      h('thead', null, h('tr', null, Object.keys((datasetOf(opened.datasetId)?.rows[0] ?? {})).map((key) => h('th', { key }, key)))),
                      h('tbody', null, (datasetOf(opened.datasetId)?.rows ?? []).slice(0, 5).map((row, index) => h('tr', { key: index }, Object.keys(row).map((key) => h('td', { key, className: 'qa-mono' }, row[key]))))),
                    ),
                  )
                : null,
              openedResult
                ? h(PerfResultPanel, { result: openedResult.data, runId: openedResult.runId })
                : h('p', { className: 'qa-hint' }, '本次打开还没有压测结果。点「开始压测」后在这里查看报告；历史报告在「压测记录」页。'),
            ),
          )
        : null,
    )
  }

  function PerfDatasetsPage(): JSX.Element {
    const list = useLoad<{ items: PerfDatasetItem[] }>(() => call('/qa/api/perf/datasets'), [])
    const scenarios = useLoad<{ items: PerfScenarioItem[] }>(() => call('/qa/api/perf/scenarios'), [])
    const [showForm, setShowForm] = useState(false)
    const [editingId, setEditingId] = useState<string | null>(null)
    const [name, setName] = useState('')
    const [description, setDescription] = useState('')
    const [rowsText, setRowsText] = useState('[{"username": "demo", "password": "demo123"}]')
    const [formError, setFormError] = useState<string | null>(null)
    const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({})
    const [busy, setBusy] = useState(false)
    const [error, setError] = useState<string | null>(null)
    const [detailId, setDetailId] = useState<string | null>(null)
    /** 清除单个字段的行内错误（用户修改该字段时调用）。 */
    const clearFieldError = (key: string): void => setFieldErrors((prev) => (prev[key] ? { ...prev, [key]: '' } : prev))
    const items = list.data?.items ?? []
    const scenarioItems = scenarios.data?.items ?? []
    const opened = detailId ? items.find((item) => item.id === detailId) ?? null : null
    const totalRows = items.reduce((sum, item) => sum + item.rows.length, 0)
    const referenced = items.filter((item) => scenarioItems.some((scenario) => scenario.datasetId === item.id)).length
    const refScenarios = (id: string): PerfScenarioItem[] => scenarioItems.filter((scenario) => scenario.datasetId === id)

    const openCreate = (): void => {
      setEditingId(null)
      setName('')
      setDescription('')
      setRowsText('[{"username": "demo", "password": "demo123"}]')
      setFormError(null)
      setFieldErrors({})
      setShowForm(true)
    }

    const openEdit = (dataset: PerfDatasetItem): void => {
      setEditingId(dataset.id)
      setName(dataset.name)
      setDescription(dataset.description)
      setRowsText(JSON.stringify(dataset.rows, null, 2))
      setFormError(null)
      setFieldErrors({})
      setShowForm(true)
    }

    const submit = async (event: React.FormEvent): Promise<void> => {
      event.preventDefault()
      const nextErrors: Record<string, string> = {}
      if (name.trim() === '') nextErrors.name = '请填写数据集名称'
      let rows: Array<Record<string, string>> = []
      try {
        rows = parsePerfRows(rowsText)
      } catch (cause) {
        nextErrors.rows = cause instanceof Error ? cause.message : String(cause)
      }
      if (Object.keys(nextErrors).length > 0) {
        setFieldErrors(nextErrors)
        return
      }
      setFieldErrors({})
      setBusy(true)
      setFormError(null)
      try {
        const body = JSON.stringify({ name, description, rows })
        if (editingId) await call('/qa/api/perf/datasets/' + editingId, { method: 'PATCH', body })
        else await call('/qa/api/perf/datasets', { method: 'POST', body })
        setShowForm(false)
        list.reload()
      } catch (cause) {
        setFormError(cause instanceof Error ? cause.message : String(cause))
      } finally {
        setBusy(false)
      }
    }

    const remove = async (dataset: PerfDatasetItem): Promise<void> => {
      if (!(await qaConfirm('删除压测数据集「' + dataset.name + '」？', { title: '删除压测数据集' }))) return
      setBusy(true)
      setError(null)
      try {
        await call('/qa/api/perf/datasets/' + dataset.id, { method: 'DELETE' })
        if (detailId === dataset.id) setDetailId(null)
        list.reload()
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : String(cause))
      } finally {
        setBusy(false)
      }
    }

    return h(
      'div',
      { className: 'qa-stack' },
      h(ErrorBanner, { error: error ?? list.error ?? scenarios.error }),
      h(PageHead, {
        title: '压测数据集',
        subtitle: '每行是一组 {{变量}} 值，压测场景按请求轮换使用；支持 JSON 数组或从 CSV 导入。',
        actions: [
          h(QaButton, { key: 's', size: 'sm', onClick: () => navigateWorkbench('perf', 'scenarios') }, '压测场景'),
          h(QaButton, { key: 'refresh', size: 'sm', onClick: () => list.reload() }, '刷新'),
          h(QaButton, { key: 'new', size: 'sm', variant: 'primary', onClick: openCreate }, '新建数据集'),
        ],
      }),
      h(
        'div',
        { className: 'qa-kpis' },
        h(StatCard, { label: '数据集', value: items.length, hint: '可在压测场景中绑定' }),
        h(StatCard, { label: '总数据行', value: totalRows, hint: '所有数据集的行数合计' }),
        h(StatCard, { label: '被引用', value: referenced, hint: '已被压测场景绑定的数据集' }),
      ),
      h(
        'div',
        { className: 'qa-panel' },
        h('div', { className: 'qa-panel-head' }, h('h3', null, '压测数据集'), h('span', { className: 'qa-hint' }, items.length + ' 个数据集')),
        items.length === 0
          ? h(Empty, { text: '还没有压测数据集', hint: '录入用户名/密码/关键词等参数，让压测按不同数据轮换请求。', action: h(QaButton, { onClick: openCreate }, '新建数据集') })
          : h(
              'table',
              { className: 'qa-table' },
              h('thead', null, h('tr', null, h('th', null, '编号'), h('th', null, '名称'), h('th', null, '行数'), h('th', null, '字段'), h('th', null, '引用场景'), h('th', null, '更新时间'), h('th', null, '操作'))),
              h('tbody', null, items.map((dataset) => h('tr', { key: dataset.id },
                h('td', { className: 'qa-mono' }, dataset.id),
                h('td', null, h('div', null, h('div', null, dataset.name), dataset.description ? h('div', { className: 'qa-hint' }, dataset.description) : null)),
                h('td', { className: 'qa-mono' }, String(dataset.rows.length)),
                h('td', { className: 'qa-mono' }, Object.keys(dataset.rows[0] ?? {}).slice(0, 4).join('、') || '—'),
                h('td', null, refScenarios(dataset.id).length > 0 ? refScenarios(dataset.id).map((scenario) => scenario.id).join('、') : h('span', { className: 'qa-hint' }, '—')),
                h('td', { className: 'qa-mono' }, nowText(dataset.meta.updatedAt)),
                h('td', null, h('div', { className: 'qa-row', style: { flexWrap: 'nowrap' } },
                  h(QaButton, { size: 'sm', onClick: () => setDetailId(dataset.id) }, '查看'),
                  h(QaButton, { size: 'sm', onClick: () => openEdit(dataset) }, '编辑'),
                  h(QaButton, { size: 'sm', variant: 'danger', disabled: busy, onClick: () => { void remove(dataset) } }, '删除'),
                )),
              ))),
            ),
      ),
      showForm
        ? h(QaModal, {
            title: editingId ? '编辑压测数据集' : '新建压测数据集',
            description: '数据行是 JSON 对象数组；压测时按行轮换，把 {{字段名}} 替换成对应值。',
            onClose: () => setShowForm(false),
            footer: h('div', { className: 'qa-row', style: { justifyContent: 'flex-end' } },
              h(QaButton, { onClick: () => setShowForm(false) }, '取消'),
              h(QaButton, { variant: 'primary', disabled: busy, onClick: () => { const form = document.getElementById('qa-perf-dataset-form'); if (form instanceof HTMLFormElement) form.requestSubmit() } }, busy ? '保存中…' : '保存数据集'),
            ),
          },
          h('form', { id: 'qa-perf-dataset-form', className: 'qa-form', noValidate: true, onSubmit: submit },
            h('label', null, '数据集名称',
              h('input', {
                value: name,
                className: fieldErrors.name ? 'qa-input-err' : undefined,
                onChange: (event: React.ChangeEvent<HTMLInputElement>) => { setName(event.target.value); clearFieldError('name') },
                placeholder: '例如：关键词样本',
              }),
              fieldErrors.name ? h('div', { className: 'qa-field-err' }, fieldErrors.name) : null,
            ),
            h('label', null, '说明', h('input', { value: description, onChange: (event: React.ChangeEvent<HTMLInputElement>) => setDescription(event.target.value), placeholder: '可选' })),
            h('div', { className: 'qa-row', style: { justifyContent: 'space-between', alignItems: 'center' } },
              h('span', { className: 'qa-hint' }, '数据行（JSON 数组，每行一个对象）'),
              h(CsvImportButton, {
                onRows: (rows: Array<Record<string, string>>) => { setRowsText(JSON.stringify(rows, null, 2)); clearFieldError('rows') },
                onError: setFormError,
              }),
            ),
            h('textarea', {
              value: rowsText,
              rows: 10,
              className: fieldErrors.rows ? 'qa-input-err' : undefined,
              onChange: (event: React.ChangeEvent<HTMLTextAreaElement>) => { setRowsText(event.target.value); clearFieldError('rows') },
              placeholder: '[{"keyword": "手机"}, {"keyword": "耳机"}]',
            }),
            fieldErrors.rows ? h('div', { className: 'qa-field-err' }, fieldErrors.rows) : null,
            h('div', { className: 'qa-hint' }, 'CSV 第一行是表头，导入后可继续手工编辑 JSON；最多 500 行。'),
            formError ? h('p', { className: 'qa-error' }, formError) : null,
          ),
        )
        : null,
      opened
        ? h(Drawer, { title: opened.name, subtitle: opened.id + ' · ' + opened.rows.length + ' 行 · ' + refScenarios(opened.id).length + ' 个场景引用', wide: true, onClose: () => setDetailId(null) },
            h('div', { className: 'qa-stack' },
              opened.description ? h('p', { className: 'qa-hint' }, opened.description) : null,
              h(DrawerSection, { title: '数据行（前 20 行）' },
                h('table', { className: 'qa-table' },
                  h('thead', null, h('tr', null, Object.keys(opened.rows[0] ?? {}).map((key) => h('th', { key }, key)))),
                  h('tbody', null, opened.rows.slice(0, 20).map((row, index) => h('tr', { key: index }, Object.keys(row).map((key) => h('td', { key, className: 'qa-mono' }, row[key]))))),
                ),
              ),
              h(DrawerSection, { title: '使用方式' },
                h('p', { className: 'qa-hint' }, '到「压测场景」新建或编辑场景时选择本数据集，并在 URL/请求体/请求头里写 {{字段名}}；压测时每条请求按行轮换参数。'),
                h('div', { className: 'qa-row' },
                  h(QaButton, { onClick: () => { setDetailId(null); openEdit(opened) } }, '编辑数据集'),
                  h(QaButton, { variant: 'primary', onClick: () => navigateWorkbench('perf', 'scenarios') }, '去压测场景'),
                ),
              ),
            ),
          )
        : null,
    )
  }

  function PerfPlansPage(): JSX.Element {
    const list = useLoad<{ items: PerfPlanItem[] }>(() => call('/qa/api/perf/plans'), [])
    const scenarios = useLoad<{ items: PerfScenarioItem[] }>(() => call('/qa/api/perf/scenarios'), [])
    const [showForm, setShowForm] = useState(false)
    const [editingId, setEditingId] = useState<string | null>(null)
    const [name, setName] = useState('')
    const [scenarioId, setScenarioId] = useState('')
    const [cron, setCron] = useState('0 9 * * 1-5')
    const [enabled, setEnabled] = useState(true)
    const [formError, setFormError] = useState<string | null>(null)
    const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({})
    const [busy, setBusy] = useState(false)
    const [error, setError] = useState<string | null>(null)
    const [message, setMessage] = useState<string | null>(null)
    const [report, setReport] = useState<{ planName: string; runId: string; data: PerfResultData } | null>(null)
    /** 清除单个字段的行内错误（用户修改该字段时调用）。 */
    const clearFieldError = (key: string): void => setFieldErrors((prev) => (prev[key] ? { ...prev, [key]: '' } : prev))
    const items = list.data?.items ?? []
    const scenarioItems = scenarios.data?.items ?? []
    const scenarioName = (id: string): string => scenarioItems.find((item) => item.id === id)?.name ?? id
    const enabledCount = items.filter((item) => item.enabled).length
    const nextRun = items.map((item) => item.nextRunAt).filter((value): value is string => Boolean(value)).sort()[0] ?? null
    const lastRun = items.map((item) => item.lastRunAt).filter((value): value is string => Boolean(value)).sort().at(-1) ?? null

    const openCreate = (): void => {
      setEditingId(null)
      setName('')
      setScenarioId(scenarioItems[0]?.id ?? '')
      setCron('0 9 * * 1-5')
      setEnabled(true)
      setFormError(null)
      setFieldErrors({})
      setShowForm(true)
    }

    const openEdit = (plan: PerfPlanItem): void => {
      setEditingId(plan.id)
      setName(plan.name)
      setScenarioId(plan.scenarioId)
      setCron(plan.cron)
      setEnabled(plan.enabled)
      setFormError(null)
      setFieldErrors({})
      setShowForm(true)
    }

    const submit = async (event: React.FormEvent): Promise<void> => {
      event.preventDefault()
      const nextErrors: Record<string, string> = {}
      if (name.trim() === '') nextErrors.name = '请填写计划名称'
      if (scenarioId === '') nextErrors.scenarioId = '请选择压测场景'
      if (cron.trim() === '') nextErrors.cron = '请填写执行时间（5 段 cron）'
      if (Object.keys(nextErrors).length > 0) {
        setFieldErrors(nextErrors)
        return
      }
      setFieldErrors({})
      setBusy(true)
      setFormError(null)
      try {
        const body = JSON.stringify({ name, scenarioId, cron, enabled })
        if (editingId) await call('/qa/api/perf/plans/' + editingId, { method: 'PATCH', body })
        else await call('/qa/api/perf/plans', { method: 'POST', body })
        setShowForm(false)
        list.reload()
      } catch (cause) {
        setFormError(cause instanceof Error ? cause.message : String(cause))
      } finally {
        setBusy(false)
      }
    }

    const toggle = async (plan: PerfPlanItem): Promise<void> => {
      setBusy(true)
      setError(null)
      try {
        await call('/qa/api/perf/plans/' + plan.id, { method: 'PATCH', body: JSON.stringify({ enabled: !plan.enabled }) })
        list.reload()
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : String(cause))
      } finally {
        setBusy(false)
      }
    }

    const runNow = async (plan: PerfPlanItem): Promise<void> => {
      setBusy(true)
      setError(null)
      setMessage(null)
      try {
        const response = (await call('/qa/api/perf/plans/' + plan.id + '/run', { method: 'POST', body: JSON.stringify({}) })) as { run: { id: string; status: string }; result: PerfResultData }
        setMessage('已执行「' + plan.name + '」：' + response.run.id + '（' + (response.run.status === 'passed' ? '通过' : '未通过') + '）')
        setReport({ planName: plan.name, runId: response.run.id, data: response.result })
        list.reload()
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : String(cause))
      } finally {
        setBusy(false)
      }
    }

    const remove = async (plan: PerfPlanItem): Promise<void> => {
      if (!(await qaConfirm('删除压测计划「' + plan.name + '」？', { title: '删除压测计划' }))) return
      setBusy(true)
      setError(null)
      try {
        await call('/qa/api/perf/plans/' + plan.id, { method: 'DELETE' })
        list.reload()
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : String(cause))
      } finally {
        setBusy(false)
      }
    }

    return h(
      'div',
      { className: 'qa-stack' },
      h(ErrorBanner, { error: error ?? list.error ?? scenarios.error }),
      h(PageHead, {
        title: '压测计划',
        subtitle: '按 cron 定时执行压测场景（插件存活期间生效）；也可立即执行一次并查看报告。',
        actions: [
          h(QaButton, { key: 's', size: 'sm', onClick: () => navigateWorkbench('perf', 'scenarios') }, '压测场景'),
          h(QaButton, { key: 'refresh', size: 'sm', onClick: () => list.reload() }, '刷新'),
          h(QaButton, { key: 'new', size: 'sm', variant: 'primary', onClick: openCreate }, '新建计划'),
        ],
      }),
      message ? h('p', { className: 'qa-hint' }, message) : null,
      h(
        'div',
        { className: 'qa-kpis' },
        h(StatCard, { label: '压测计划', value: items.length, hint: '定时执行的压测任务' }),
        h(StatCard, { label: '已启用', value: enabledCount, hint: '按 cron 自动执行' }),
        h(StatCard, { label: '下次执行', value: nextRun ? nowText(nextRun) : '—', hint: '最近的定时触发时间' }),
        h(StatCard, { label: '最近执行', value: lastRun ? nowText(lastRun) : '—', hint: '计划最近一次触发时间' }),
      ),
      h(
        'div',
        { className: 'qa-panel' },
        h('div', { className: 'qa-panel-head' }, h('h3', null, '压测计划'), h('span', { className: 'qa-hint' }, items.length + ' 个计划')),
        items.length === 0
          ? h(Empty, { text: '还没有压测计划', hint: '把常用压测场景按 cron 定时执行，例如每个工作日 9 点跑一次基线压测。', action: h(QaButton, { onClick: openCreate }, '新建计划') })
          : h(
              'table',
              { className: 'qa-table' },
              h('thead', null, h('tr', null, h('th', null, '编号'), h('th', null, '名称'), h('th', null, '压测场景'), h('th', null, '执行时间'), h('th', null, '状态'), h('th', null, '最近执行'), h('th', null, '操作'))),
              h('tbody', null, items.map((plan) => h('tr', { key: plan.id },
                h('td', { className: 'qa-mono' }, plan.id),
                h('td', null, h('div', null, h('div', null, plan.name), plan.lastError ? h('div', { className: 'qa-hint', style: { color: 'var(--dsw-alias-state-error-primary)' } }, plan.lastError) : null)),
                h('td', null, h('div', null, h('div', null, scenarioName(plan.scenarioId)), h('div', { className: 'qa-mono qa-hint' }, plan.scenarioId))),
                h('td', { className: 'qa-mono' }, plan.cron),
                h('td', null, plan.enabled ? h('span', { className: 'qa-badge qa-badge-confirmed' }, '已启用') : h('span', { className: 'qa-badge qa-badge-draft' }, '已停用')),
                h('td', { className: 'qa-hint' }, plan.lastRunAt ? nowText(plan.lastRunAt) + (plan.lastRunId ? ' · ' + plan.lastRunId : '') : '—'),
                h('td', null, h('div', { className: 'qa-row', style: { flexWrap: 'nowrap' } },
                  h(QaButton, { size: 'sm', disabled: busy, onClick: () => { void runNow(plan) } }, '立即执行'),
                  h(QaButton, { size: 'sm', disabled: busy, onClick: () => openEdit(plan) }, '编辑'),
                  h(QaButton, { size: 'sm', disabled: busy, onClick: () => { void toggle(plan) } }, plan.enabled ? '停用' : '启用'),
                  h(QaButton, { size: 'sm', variant: 'danger', disabled: busy, onClick: () => { void remove(plan) } }, '删除'),
                )),
              ))),
            ),
      ),
      showForm
        ? h(QaModal, {
            title: editingId ? '编辑压测计划' : '新建压测计划',
            description: '执行时间用 5 段 cron（分 时 日 月 周），例如 0 9 * * 1-5 表示工作日 9:00。',
            onClose: () => setShowForm(false),
            footer: h('div', { className: 'qa-row', style: { justifyContent: 'flex-end' } },
              h(QaButton, { onClick: () => setShowForm(false) }, '取消'),
              h(QaButton, { variant: 'primary', disabled: busy, onClick: () => { const form = document.getElementById('qa-perf-plan-form'); if (form instanceof HTMLFormElement) form.requestSubmit() } }, busy ? '保存中…' : '保存计划'),
            ),
          },
          h('form', { id: 'qa-perf-plan-form', className: 'qa-form', noValidate: true, onSubmit: submit },
            h('label', null, '计划名称',
              h('input', {
                value: name,
                className: fieldErrors.name ? 'qa-input-err' : undefined,
                onChange: (event: React.ChangeEvent<HTMLInputElement>) => { setName(event.target.value); clearFieldError('name') },
                placeholder: '例如：每日基线压测',
              }),
              fieldErrors.name ? h('div', { className: 'qa-field-err' }, fieldErrors.name) : null,
            ),
            h('label', null, '压测场景',
              h(QaSelect, {
                value: scenarioId,
                className: fieldErrors.scenarioId ? 'qa-input-err' : undefined,
                onChange: (event: React.ChangeEvent<HTMLSelectElement>) => { setScenarioId(event.target.value); clearFieldError('scenarioId') },
              },
                h('option', { value: '' }, '选择压测场景'),
                scenarioItems.map((scenario) => h('option', { key: scenario.id, value: scenario.id }, scenario.id + ' · ' + scenario.name)),
              ),
              fieldErrors.scenarioId ? h('div', { className: 'qa-field-err' }, fieldErrors.scenarioId) : null,
            ),
            h('label', null, '执行时间（5 段 cron）',
              h('input', {
                value: cron,
                className: fieldErrors.cron ? 'qa-input-err' : undefined,
                onChange: (event: React.ChangeEvent<HTMLInputElement>) => { setCron(event.target.value); clearFieldError('cron') },
                placeholder: '0 9 * * 1-5',
              }),
              fieldErrors.cron ? h('div', { className: 'qa-field-err' }, fieldErrors.cron) : null,
            ),
            h('label', { style: { flexDirection: 'row', alignItems: 'center', gap: 8 } }, h('input', { type: 'checkbox', checked: enabled, onChange: (event: React.ChangeEvent<HTMLInputElement>) => setEnabled(event.target.checked) }), '启用计划（插件存活期间按 cron 自动执行）'),
            formError ? h('p', { className: 'qa-error' }, formError) : null,
          ),
        )
        : null,
      report
        ? h(Drawer, { title: '压测报告 · ' + report.planName, subtitle: report.runId, wide: true, onClose: () => setReport(null) },
            h('div', { className: 'qa-stack' }, h(PerfResultPanel, { result: report.data, runId: report.runId })),
          )
        : null,
    )
  }

  function PerfRecordsPage(): JSX.Element {
    const list = useLoad<{ items: RunRecord[] }>(() => call('/qa/api/runs?limit=200'), [])
    const runs = (list.data?.items ?? []).filter((run) => run.kind === 'perf')
    const [openId, setOpenId] = useState<string | null>(null)
    const opened = openId ? runs.find((run) => run.id === openId) ?? null : null
    const exportOpened = (format: 'md' | 'json'): void => {
      if (!opened?.perf) return
      const perf = opened.perf as PerfResultData
      if (format === 'json') {
        downloadFile(`${opened.id}-perf.json`, JSON.stringify({ run: { id: opened.id, status: opened.status, request: opened.request }, perf }, null, 2), 'application/json')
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
      try {
        await startTestModeAiTask({
          title: `请分析压测记录 ${opened.id} 的结果并给出下一轮压测建议：`,
          skill: 'qa-perf-analysis',
          instruction: '请依据 `qa-perf-analysis` 技能分析该次压测：1. 调用 `qa_get_run` 读取完整压测结果；2. 诊断瓶颈并给出 SLA 阈值与负载梯度建议；3. 标注证据不足的部分。',
          context: [
            `- 运行：${opened.id}（${opened.status}）`,
            `- 目标：${opened.request.method} ${opened.request.url}`,
            `- 请求数 ${perf.total}，TPS ${perf.tps ?? perf.rps}，P95 ${perf.p95Ms}ms，P99 ${perf.p99Ms ?? perf.p95Ms}ms，错误率 ${((perf.errorRate ?? 0) * 100).toFixed(2)}%`,
          ].join('\n'),
        })
        setDeleteMessage('已打开测试模式新会话并预填压测报告分析上下文')
      } catch (cause) {
        setDeleteError(cause instanceof Error ? cause.message : String(cause))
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
    const [compareData, setCompareData] = useState<any>(null)
    const [compareError, setCompareError] = useState<string | null>(null)
    const setAsBaseline = async (run: { id: string; perf?: PerfResultData | null }): Promise<void> => {
      const scenarioId = run.perf?.scenarioId
      if (!scenarioId) return
      const ok = await qaConfirm(`将 ${run.id} 设为场景 ${scenarioId} 的性能基线？若当前环境已有基线将被替换。`, { title: '设为性能基线', confirmLabel: '设为基线' })
      if (!ok) return
      await call(`/qa/api/perf/scenarios/${encodeURIComponent(scenarioId)}/baseline`, {
        method: 'POST',
        body: JSON.stringify({ runId: run.id }),
      })
      setDeleteMessage(`已将 ${run.id} 设为 ${scenarioId} 的基线`)
    }
    const openCompare = async (runId: string): Promise<void> => {
      setCompareRunId(runId)
      setCompareData(null)
      setCompareError(null)
      try {
        const res = await call(`/qa/api/perf/runs/${encodeURIComponent(runId)}/compare`)
        setCompareData(res)
      } catch (err) {
        setCompareError(err instanceof Error ? err.message : String(err))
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
          const data = await call(`/qa/api/runs/${encodeURIComponent(id)}?deleteArtifacts=${deleteArtifacts ? '1' : '0'}`, { method: 'DELETE' })
          setDeleteMessage(`已删除压测记录 ${id}${data.artifactsDeleted ? '（已同步清理产物目录）' : ''}`)
          setSelectedIds((prev) => prev.filter((item) => item !== id))
          if (openId === id) setOpenId(null)
        } else {
          const data = await call('/qa/api/runs/batch-delete', {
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
        setDeleteError(err instanceof Error ? err.message : String(err))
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
      { className: 'qa-stack' },
      h(ErrorBanner, { error: list.error }),
      h(PageHead, {
        title: '压测记录',
        subtitle: '每条执行记录都带完整压测报告（SLA 判定、分位延迟、逐秒吞吐），数据来自内置 HTTP 引擎。',
        actions: h(QaButton, { size: 'sm', onClick: refresh, disabled: refreshing }, refreshing ? '刷新中…' : '刷新'),
      }),
      h(
        'div',
        { className: 'qa-panel' },
        h(
          'div',
          { className: 'qa-panel-head' },
          h('h3', null, '压测记录'),
          h(
            'div',
            { className: 'qa-table-actions' },
            h('span', { className: 'qa-hint' }, runs.length + ' 条'),
            deletableIds.length > 0
              ? h('button', { type: 'button', className: 'qa-btn', onClick: toggleAllSelect }, allSelected ? '取消全选' : '全选')
              : null,
            validSelectedIds.length > 0
              ? h(
                  'button',
                  { type: 'button', className: 'qa-btn qa-btn-danger', onClick: () => openDeleteConfirm(validSelectedIds) },
                  `批量删除（${validSelectedIds.length}）`,
                )
              : null,
          ),
        ),
        deleteMessage ? h('div', { className: 'qa-hint', style: { padding: '0 16px 10px' } }, deleteMessage) : null,
        list.loading
          ? h(Empty, { text: '加载中…' })
          : runs.length === 0
            ? h(Empty, { text: '还没有压测记录。到「压测场景」页点「开始压测」。' })
            : h(
                'table',
                { className: 'qa-table' },
                h('thead', null, h('tr', null, h('th', null, '选择'), h('th', null, '执行对象'), h('th', null, '引擎'), h('th', null, '状态'), h('th', null, '请求数'), h('th', null, 'P95'), h('th', null, '开始时间'), h('th', null, '操作'))),
                h('tbody', null, runs.map((run) => h('tr', { key: run.id },
                  h(
                    'td',
                    null,
                    h('input', {
                      type: 'checkbox',
                      'aria-label': `选择压测记录 ${run.id}`,
                      disabled: isRunActive(run.status),
                      checked: validSelectedIds.includes(run.id),
                      onChange: (event: React.ChangeEvent<HTMLInputElement>) => toggleRowSelect(run.id, event.target.checked),
                    }),
                  ),
                  h('td', null, h('div', null, h('div', null, run.request.method + ' ' + run.request.url), h('div', { className: 'qa-mono qa-hint' }, run.id))),
                  h('td', null, '内置 HTTP'),
                  h('td', null, h(PerfRunBadge, { status: run.status })),
                  h('td', { className: 'qa-mono' }, run.perf ? String(run.perf.total) : '—'),
                  h('td', { className: 'qa-mono' }, run.perf ? formatLatency(run.perf.p95Ms) : '—'),
                  h('td', { className: 'qa-mono' }, nowText(run.startedAt)),
                  h(
                    'td',
                    null,
                    h(
                      'div',
                      { className: 'qa-table-actions' },
                      h(QaButton, { size: 'sm', onClick: () => setOpenId(run.id) }, '查看报告'),
                      run.perf?.scenarioId
                        ? h(QaButton, { size: 'sm', onClick: () => { void setAsBaseline(run) } }, '设为基线')
                        : null,
                      run.perf?.scenarioId
                        ? h(QaButton, { size: 'sm', onClick: () => { void openCompare(run.id) } }, '对比基线')
                        : null,
                      isRunActive(run.status)
                        ? null
                        : h('button', { type: 'button', className: 'qa-btn qa-btn-danger', onClick: () => openDeleteConfirm([run.id]) }, '删除'),
                    ),
                  ),
                ))),
              ),
      ),
      deleteTargetIds
        ? h(
            QaModal,
            {
              title: deleteTargetIds.length === 1 ? `删除压测记录 ${deleteTargetIds[0]}` : `批量删除 ${deleteTargetIds.length} 条压测记录`,
              description: isDefectModuleVisible() ? '删除后记录不可恢复；关联的缺陷记录会保留并自动解除运行关联。' : '删除后记录不可恢复。',
              onClose: () => {
                if (!deleteBusy) setDeleteTargetIds(null)
              },
              footer: h(
                React.Fragment,
                null,
                h('button', { type: 'button', className: 'qa-btn', disabled: deleteBusy, onClick: () => setDeleteTargetIds(null) }, '取消'),
                h('button', { type: 'button', className: 'qa-btn qa-btn-danger', disabled: deleteBusy, onClick: confirmDelete }, deleteBusy ? '删除中…' : '确认删除'),
              ),
            },
            h(ErrorBanner, { error: deleteError }),
            deleteTargetIds.length > 1
              ? h('div', { className: 'qa-hint' }, `待删除：${deleteTargetIds.slice(0, 6).join('、')}${deleteTargetIds.length > 6 ? ` 等 ${deleteTargetIds.length} 条` : ''}`)
              : null,
            h(
              'label',
              { className: 'qa-row', style: { gap: 8, alignItems: 'center', cursor: 'pointer' } },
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
              subtitle: '对比当前运行与场景基线的关键延迟、吞吐与错误率变化',
              wide: true,
              onClose: () => setCompareRunId(null),
            },
            compareError
              ? h(ErrorBanner, { error: compareError })
              : !compareData
                ? h('div', { className: 'qa-hint' }, '加载对比数据中…')
                : !compareData.hasBaseline
                  ? h(Empty, { text: compareData.message || '尚未设置基线', hint: '先在压测记录中选一次运行点击「设为基线」。' })
                  : h(
                      'div',
                      { className: 'qa-stack' },
                      compareData.diff?.envMismatch ? h('div', { className: 'qa-error' }, '当前运行与基线环境不一致，结论仅供参考。') : null,
                      h(
                        DrawerSection,
                        { title: `基线 ${compareData.baseline.id} vs 当前 ${compareData.current.id}` },
                        h(
                          'table',
                          { className: 'qa-table' },
                          h('thead', null, h('tr', null, h('th', null, '指标'), h('th', null, '基线'), h('th', null, '当前'), h('th', null, '变化'))),
                          h(
                            'tbody',
                            null,
                            h('tr', null, h('td', null, 'P95 延迟'), h('td', { className: 'qa-mono' }, formatLatency(compareData.baseline.perf.p95Ms)), h('td', { className: 'qa-mono' }, formatLatency(compareData.current.perf.p95Ms)), h('td', { className: 'qa-mono' }, `${compareData.diff.p95DeltaMs > 0 ? '+' : ''}${compareData.diff.p95DeltaMs} ms (${compareData.diff.p95DeltaPct > 0 ? '+' : ''}${compareData.diff.p95DeltaPct}%)`)),
                            h('tr', null, h('td', null, 'TPS'), h('td', { className: 'qa-mono' }, (compareData.baseline.perf.tps ?? 0).toFixed(1)), h('td', { className: 'qa-mono' }, (compareData.current.perf.tps ?? 0).toFixed(1)), h('td', { className: 'qa-mono' }, `${compareData.diff.tpsDelta > 0 ? '+' : ''}${compareData.diff.tpsDelta}`)),
                            h('tr', null, h('td', null, '错误率'), h('td', { className: 'qa-mono' }, `${(compareData.baseline.perf.errorRate * 100).toFixed(2)}%`), h('td', { className: 'qa-mono' }, `${(compareData.current.perf.errorRate * 100).toFixed(2)}%`), h('td', { className: 'qa-mono' }, `${compareData.diff.errorRateDelta > 0 ? '+' : ''}${(compareData.diff.errorRateDelta * 100).toFixed(2)}%`)),
                          ),
                        ),
                      ),
                    ),
          )
        : null,
      opened
        ? h(Drawer, {
            title: '压测报告',
            subtitle: opened.id + ' · ' + opened.request.method + ' ' + opened.request.url,
            wide: true,
            onClose: () => setOpenId(null),
            headerExtra: h(React.Fragment, null,
              h('button', { type: 'button', className: 'qa-btn qa-btn-sm', onClick: () => exportOpened('md') }, '导出 MD'),
              h('button', { type: 'button', className: 'qa-btn qa-btn-sm', onClick: () => exportOpened('json') }, '导出 JSON'),
              h('button', { type: 'button', className: 'qa-btn qa-btn-sm qa-btn-primary', disabled: !opened.perf, onClick: () => { void analyzeOpened() } }, 'AI 分析'),
            ),
          },
            opened.perf
              ? h(PerfResultPanel, { result: opened.perf as PerfResultData, runId: opened.id })
              : h(Empty, { text: '这条运行没有压测数据（可能执行失败或运行记录来自旧版本）。' }),
          )
        : null,
    )
  }
  function PerfOverviewPage(): JSX.Element {
    const scenarios = useLoad<{ items: PerfScenarioItem[] }>(() => call('/qa/api/perf/scenarios'), [])
    const runs = useLoad<{ items: RunRecord[] }>(() => call('/qa/api/runs?limit=200'), [])
    const envs = useLoad<{ items: EnvItem[] }>(() => call('/qa/api/environments'), [])
    const datasets = useLoad<{ items: PerfDatasetItem[] }>(() => call('/qa/api/perf/datasets'), [])
    const plans = useLoad<{ items: PerfPlanItem[] }>(() => call('/qa/api/perf/plans'), [])
    const collectors = useLoad<{ items: PerfCollectorItem[] }>(() => call('/qa/api/perf/collectors'), [])
    const [reportId, setReportId] = useState<string | null>(null)
    const [aiBusy, setAiBusy] = useState(false)
    const [aiError, setAiError] = useState<string | null>(null)
    const [aiSessionId, setAiSessionId] = useState<string | null>(null)
    const perfRuns = (runs.data?.items ?? []).filter((run) => run.kind === 'perf')
    const activeRuns = perfRuns.filter((run) => isRunActive(run.status))
    const last = perfRuns[0]
    const opened = reportId ? perfRuns.find((run) => run.id === reportId) ?? null : null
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
      try {
        const task = await buildPerfAiTask()
        setAiSessionId(await startTestModeAiTask(task))
      } catch (cause) {
        setAiError(cause instanceof Error ? cause.message : String(cause))
      } finally {
        setAiBusy(false)
      }
    }
    return h(
      'div',
      { className: 'qa-stack' },
      h(ErrorBanner, { error: aiError ?? scenarios.error ?? runs.error ?? envs.error ?? datasets.error ?? plans.error }),
      h(PageHead, {
        title: '快速开始',
        subtitle: '快速创建压测场景、配置监控采集或发起性能瓶颈分析，并在下方查看压测概览。',
        actions: [
          h('button', { key: 'new', type: 'button', className: 'qa-btn qa-btn-primary qa-btn-sm', onClick: () => requestPageAction('perf', 'scenarios', 'perf:new-scenario'), title: '打开新建压测场景', 'aria-label': '打开新建压测场景', 'data-testid': 'perf-quick-new-scenario' }, '新建场景'),
          h('button', { key: 'ai', type: 'button', className: 'qa-btn qa-btn-sm', disabled: aiBusy, onClick: () => { void launchAi() }, title: '新开测试模式会话并预填压测上下文，确认后分析性能瓶颈', 'aria-label': '使用 AI 分析压测瓶颈', 'data-testid': 'perf-quick-ai-analysis' }, aiBusy ? '准备中…' : 'AI 分析瓶颈'),
          h('button', { key: 'datasets', type: 'button', className: 'qa-btn qa-btn-sm', onClick: () => navigateWorkbench('perf', 'datasets'), 'aria-label': '打开压测数据集', 'data-testid': 'perf-quick-datasets' }, '压测数据集'),
          h('button', { key: 'plans', type: 'button', className: 'qa-btn qa-btn-sm', onClick: () => navigateWorkbench('perf', 'plans'), 'aria-label': '打开压测计划', 'data-testid': 'perf-quick-plans' }, '压测计划'),
          h('button', { key: 'refresh', type: 'button', className: 'qa-btn qa-btn-sm', onClick: refresh, title: '重新拉取场景、数据集、计划、运行与环境', 'aria-label': '刷新压测概览' }, '刷新'),
        ],
      }),
      aiSessionId ? h('p', { className: 'qa-hint' }, '已打开测试模式新会话并预填好压测上下文，确认或补充后即可发送分析。') : null,
      h(QuickStartGrid, {
        cards: [
          { title: '配置压测环境与数据', tag: '准备阶段', desc: '复用测试环境地址并准备参数化数据集，支持绑定 Prometheus 监控采集。', cta: '去配置环境 →', onClick: () => navigateWorkbench('perf', 'environments') },
          { title: '编排压测场景', tag: 'HTTP 压测', desc: '设置目标接口、并发用户数与持续时长，或进入测试模式生成压测方案。', cta: '新建压测场景 →', onClick: () => requestPageAction('perf', 'scenarios', 'perf:new-scenario') },
          { title: '发起压测与分析', tag: '瓶颈诊断', desc: '查看吞吐量、P95/P99 与错误率趋势，一键带入测试模式分析瓶颈。', cta: 'AI 分析瓶颈 →', disabled: aiBusy, onClick: () => { void launchAi() } },
        ],
      }),
      h('h2', { className: 'qa-section-heading' }, '测试概览'),
      h(
        'div',
        { className: 'qa-kpis qa-kpis-5' },
        h(StatCard, { label: '压测环境', value: envs.data?.items.length ?? 0, hint: '复用接口测试环境' }),
        h(StatCard, { label: '压测数据集', value: datasets.data?.items.length ?? 0, hint: '数据驱动压测的数据行集合' }),
        h(StatCard, { label: '压测场景', value: scenarios.data?.items.length ?? 0, hint: '内置 HTTP 引擎场景' }),
        h(StatCard, { label: '压测计划', value: plans.data?.items.length ?? 0, hint: '按 cron 定时执行场景' }),
        h(StatCard, { label: '服务器数据采集', value: collectors.data?.items.length ?? 0, hint: 'Prometheus 兼容 HTTP 数据源' }),
      ),
      h(
        'div',
        { className: 'qa-chart-grid' },
        h(
          'div',
          { className: 'qa-panel' },
          h('div', { className: 'qa-panel-head' }, h('h3', null, '当前执行'), h('span', { className: 'qa-hint' }, activeRuns.length + ' 个进行中')),
          activeRuns.length === 0
            ? h(Empty, { text: '当前没有排队或执行中的压测。' })
            : h('div', { className: 'qa-stack', style: { padding: '12px 16px' } }, activeRuns.map((run) => h('div', { key: run.id, className: 'qa-kv' },
                h('span', null, '内置 HTTP · ' + run.request.method + ' ' + run.request.url),
                h('span', null, nowText(run.startedAt)),
              ))),
        ),
        h(
          'div',
          { className: 'qa-panel' },
          h('div', { className: 'qa-panel-head' }, h('h3', null, '最近完成'), last ? h('span', { className: 'qa-hint' }, last.id) : null),
          last && last.perf
            ? h('div', { className: 'qa-stack', style: { padding: '12px 16px' } },
                h('div', { className: 'qa-kv' }, h('span', null, '请求数'), h('span', { className: 'qa-mono' }, String(last.perf.total))),
                h('div', { className: 'qa-kv' }, h('span', null, 'TPS'), h('span', { className: 'qa-mono' }, (last.perf.tps ?? last.perf.rps).toFixed(1))),
                h('div', { className: 'qa-kv' }, h('span', null, 'P95'), h('span', { className: 'qa-mono' }, formatLatency(last.perf.p95Ms))),
                h('div', { className: 'qa-kv' }, h('span', null, 'P99'), h('span', { className: 'qa-mono' }, formatLatency(last.perf.p99Ms ?? last.perf.p95Ms))),
                h('div', { className: 'qa-kv' }, h('span', null, '错误率'), h('span', { className: 'qa-mono' }, (last.perf.errorRate * 100).toFixed(2) + '%')),
                h('div', { className: 'qa-row' }, h(QaButton, { size: 'sm', onClick: () => setReportId(last.id) }, '查看报告')),
              )
            : h(Empty, { text: '还没有已完成的压测。' }),
        ),
      ),
      h(
        'div',
        { className: 'qa-panel' },
        h('div', { className: 'qa-panel-head' }, h('h3', null, '最近执行'), h('span', { className: 'qa-hint' }, '执行对象 / 引擎 / 状态 / 请求数 / P95 / 开始时间')),
        perfRuns.length === 0
          ? h(Empty, { text: '还没有压测执行。到「压测场景」新建场景并运行。' })
          : h(
              'table',
              { className: 'qa-table' },
              h('thead', null, h('tr', null, h('th', null, '执行对象'), h('th', null, '引擎'), h('th', null, '状态'), h('th', null, '请求数'), h('th', null, 'P95'), h('th', null, '开始时间'), h('th', null, '操作'))),
              h('tbody', null, perfRuns.slice(0, 8).map((run) => h('tr', { key: run.id },
                h('td', null, h('div', null, h('div', null, run.request.method + ' ' + run.request.url), h('div', { className: 'qa-mono qa-hint' }, run.id))),
                h('td', null, '内置 HTTP'),
                h('td', null, h(PerfRunBadge, { status: run.status })),
                h('td', { className: 'qa-mono' }, run.perf ? String(run.perf.total) : '—'),
                h('td', { className: 'qa-mono' }, run.perf ? formatLatency(run.perf.p95Ms) : '—'),
                h('td', { className: 'qa-mono' }, nowText(run.startedAt)),
                h('td', null, h(QaButton, { size: 'sm', onClick: () => setReportId(run.id) }, '查看报告')),
              ))),
            ),
      ),
      h(
        'div',
        { className: 'qa-panel' },
        h('div', { className: 'qa-panel-head' },
          h('h3', null, '服务器数据采集'),
          h('span', { className: 'qa-hint' }, collectors.loading ? '加载中…' : (collectors.data?.items.length ?? 0) + ' 个 Prometheus 兼容数据源'),
        ),
        (collectors.data?.items.length ?? 0) === 0
          ? h(Empty, {
              text: '还没有配置服务器数据采集器。',
              hint: '支持 Prometheus 兼容 HTTP 数据源；默认地址 http://127.0.0.1:9090，也可直接填完整 .../api/v1/query_range。',
              action: h(QaButton, { variant: 'primary', onClick: () => requestPageAction('perf', 'collectors', 'perf:new-collector') }, '新建采集器'),
            })
          : h('div', { className: 'qa-stack', style: { padding: '12px 16px' } },
              (collectors.data?.items ?? []).slice(0, 3).map((collector) => h('div', { key: collector.id, className: 'qa-card qa-stack' },
                h('div', { className: 'qa-row', style: { justifyContent: 'space-between' } },
                  h('strong', null, collector.name),
                  h('span', { className: 'qa-hint' }, collector.panels.length + ' 个面板'),
                ),
                h('div', { className: 'qa-hint qa-ellipsis', title: collector.baseUrl }, collector.baseUrl),
                collector.panels.length > 0
                  ? h(PerfSparkline, { collectorId: collector.id, panel: collector.panels[0] })
                  : h('div', { className: 'qa-hint' }, '还没有保存面板；到「服务器数据采集」运行 PromQL 并保存。'),
              )),
              h('div', { className: 'qa-row' }, h(QaButton, { size: 'sm', onClick: () => navigateWorkbench('perf', 'collectors') }, '查看服务器数据采集')),
            ),
      ),
      opened
        ? h(Drawer, { title: '压测报告', subtitle: opened.id, wide: true, onClose: () => setReportId(null) },
            opened.perf ? h(PerfResultPanel, { title: '性能指标与 SLA 判定', result: opened.perf as PerfResultData, runId: opened.id }) : h(Empty, { text: '这条运行没有压测数据。' }),
          )
        : null,
    )
  }

  /* ---------------- v1.15：服务器数据采集（Prometheus 兼容 HTTP 数据源） ---------------- */

  interface PerfPanelItem {
    id: string
    name: string
    expr: string
    category: string
    unit: string
  }

  interface PerfCollectorItem {
    id: string
    name: string
    description: string
    baseUrl: string
    panels: PerfPanelItem[]
    meta: { createdAt: string; updatedAt: string }
  }

  interface PerfSeriesItem {
    metric: Record<string, string>
    points: Array<{ t: number; v: number }>
  }

  interface PerfQueryResponse {
    series: PerfSeriesItem[]
    stats: { count: number; min: number; max: number; avg: number; last: number }
    query?: { expr: string; start: number; end: number; step: number }
    fetchedAt?: string
  }

  const PERF_PANEL_CATEGORY_LABEL: Record<string, string> = { network: '网卡/主机', mysql: 'MySQL', redis: 'Redis', custom: '自定义' }

  /** 采集查询结果的极简折线图（纯 SVG，不引图表库）；用于面板与性能概览迷你曲线。 */
  function PerfLineChart(props: { series: PerfSeriesItem[]; height?: number }): JSX.Element {
    const height = props.height ?? 150
    const width = 600
    const all = props.series.flatMap((item) => item.points.map((point) => point.v))
    const min = all.length > 0 ? Math.min(...all) : 0
    const max = all.length > 0 ? Math.max(...all) : 1
    const span = max - min || 1
    const colors = [
      'var(--dsw-alias-state-business-primary,#d97757)',
      'var(--dsw-alias-state-success-primary,#22c55e)',
      'var(--dsw-alias-state-warn-primary,#f59e0b)',
      'var(--dsw-alias-state-error-primary,#ef4444)',
      'var(--dsw-alias-label-secondary,#70696b)',
    ]
    return h('div', { className: 'qa-stack', style: { padding: '0 16px 12px' } },
      h('svg', { viewBox: '0 0 ' + width + ' ' + height, width: '100%', height: String(height), role: 'img', 'aria-label': '采集查询结果折线图', style: { display: 'block' } },
        h('line', { x1: 0, y1: height - 1, x2: width, y2: height - 1, stroke: 'var(--dsw-alias-border-l2,#dedede)', strokeWidth: 1 }),
        props.series.map((item, index) => {
          const points = item.points.map((point, pointIndex) => {
            const x = item.points.length > 1 ? (pointIndex / (item.points.length - 1)) * width : width
            const y = height - 8 - ((point.v - min) / span) * (height - 24)
            return x.toFixed(1) + ',' + y.toFixed(1)
          }).join(' ')
          return h('polyline', { key: 'line-' + index, points, fill: 'none', stroke: colors[index % colors.length], strokeWidth: 1.6, strokeLinejoin: 'round' })
        }),
      ),
      h('div', { className: 'qa-hint' }, '最小 ' + min.toFixed(2) + ' / 最大 ' + max.toFixed(2) + ' · ' + props.series.length + ' 条序列'),
    )
  }

  /** 性能概览里的采集器迷你曲线：取该采集器第一个面板查询 15 分钟。 */
  function PerfSparkline(props: { collectorId: string; panel: PerfPanelItem }): JSX.Element {
    const query = useLoad<PerfQueryResponse>(() => call('/qa/api/perf/collectors/' + props.collectorId + '/query', {
      method: 'POST',
      body: JSON.stringify({ expr: props.panel.expr, rangeSeconds: 900, stepSeconds: 60 }),
    }), [props.collectorId, props.panel.id, props.panel.expr])
    if (query.loading) return h('div', { className: 'qa-hint' }, '加载面板曲线…')
    if (query.error || !query.data) return h('div', { className: 'qa-hint' }, '面板查询失败：' + (query.error ?? '未知错误'))
    return h('div', { className: 'qa-stack' },
      h('div', { className: 'qa-hint' }, props.panel.name + ' · ' + props.panel.expr),
      h(PerfLineChart, { series: query.data.series, height: 90 }),
    )
  }

  function PerfCollectorsPage(): JSX.Element {
    const list = useLoad<{ items: PerfCollectorItem[] }>(() => call('/qa/api/perf/collectors'), [])
    const collectors = list.data?.items ?? []
    const [selectedId, setSelectedId] = useState('')
    const [formOpen, setFormOpen] = useState(false)
    const [editId, setEditId] = useState<string | null>(null)
    const [formName, setFormName] = useState('')
    const [formBaseUrl, setFormBaseUrl] = useState('http://127.0.0.1:9090')
    const [formDescription, setFormDescription] = useState('')
    const [expr, setExpr] = useState('up')
    const [rangeSeconds, setRangeSeconds] = useState(900)
    const [stepSeconds, setStepSeconds] = useState(60)
    const [result, setResult] = useState<PerfQueryResponse | null>(null)
    const [busy, setBusy] = useState(false)
    const [error, setError] = useState<string | null>(null)
    const [message, setMessage] = useState<string | null>(null)
    const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({})
    const [panelName, setPanelName] = useState('')
    const selected = collectors.find((item) => item.id === selectedId) ?? collectors[0] ?? null
    const panelCount = collectors.reduce((sum, item) => sum + item.panels.length, 0)
    /** 清除单个字段的行内错误（用户修改该字段时调用）。 */
    const clearFieldError = (key: string): void => setFieldErrors((prev) => (prev[key] ? { ...prev, [key]: '' } : prev))

    const refresh = (): void => { list.reload() }

    const openCreate = (): void => {
      setEditId(null)
      setFormName('')
      setFormBaseUrl('http://127.0.0.1:9090')
      setFormDescription('')
      setFieldErrors({})
      setFormOpen(true)
    }

    const openEdit = (item: PerfCollectorItem): void => {
      setEditId(item.id)
      setFormName(item.name)
      setFormBaseUrl(item.baseUrl)
      setFormDescription(item.description)
      setFieldErrors({})
      setFormOpen(true)
    }

    const saveCollector = async (event: React.FormEvent): Promise<void> => {
      event.preventDefault()
      const nextErrors: Record<string, string> = {}
      if (formName.trim() === '') nextErrors.name = '请填写采集器名称'
      if (formBaseUrl.trim() === '') nextErrors.baseUrl = '请填写采集器地址'
      if (Object.keys(nextErrors).length > 0) {
        setFieldErrors(nextErrors)
        return
      }
      setFieldErrors({})
      setBusy(true)
      setError(null)
      setMessage(null)
      try {
        const body = JSON.stringify({ name: formName, baseUrl: formBaseUrl, description: formDescription })
        if (editId) await call('/qa/api/perf/collectors/' + editId, { method: 'PATCH', body })
        else await call('/qa/api/perf/collectors', { method: 'POST', body })
        setFormOpen(false)
        setMessage(editId ? '采集器已更新。' : '采集器已创建。')
        list.reload()
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : String(cause))
      } finally {
        setBusy(false)
      }
    }

    const removeCollector = async (item: PerfCollectorItem): Promise<void> => {
      if (!(await qaConfirm('删除采集器「' + item.name + '」？已保存的面板会一并删除。', { title: '删除数据采集器' }))) return
      setBusy(true)
      setError(null)
      try {
        await call('/qa/api/perf/collectors/' + item.id, { method: 'DELETE' })
        setResult(null)
        setMessage('已删除采集器：' + item.id)
        list.reload()
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : String(cause))
      } finally {
        setBusy(false)
      }
    }

    const runQuery = async (target: PerfCollectorItem, nextExpr?: string): Promise<void> => {
      const queryExpr = (nextExpr ?? expr).trim()
      if (!queryExpr) {
        setFieldErrors((prev) => ({ ...prev, expr: '请填写 PromQL 表达式' }))
        return
      }
      clearFieldError('expr')
      setBusy(true)
      setError(null)
      setMessage(null)
      try {
        const data = await call('/qa/api/perf/collectors/' + target.id + '/query', {
          method: 'POST',
          body: JSON.stringify({ expr: queryExpr, rangeSeconds, stepSeconds }),
        }) as PerfQueryResponse
        setResult(data)
        setMessage('查询成功：' + data.series.length + ' 条序列 / ' + data.stats.count + ' 个采样点。')
      } catch (cause) {
        setResult(null)
        setError(cause instanceof Error ? cause.message : String(cause))
      } finally {
        setBusy(false)
      }
    }

    const testCollector = async (target: PerfCollectorItem): Promise<void> => {
      setBusy(true)
      setError(null)
      setMessage(null)
      try {
        const data = await call('/qa/api/perf/collectors/' + target.id + '/test', { method: 'POST' }) as { latencyMs: number; samples: number; series: number }
        setMessage('连接成功：' + data.series + ' 条序列 / ' + data.samples + ' 个采样点，耗时 ' + data.latencyMs + 'ms。')
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : String(cause))
      } finally {
        setBusy(false)
      }
    }

    const savePanel = async (): Promise<void> => {
      if (!selected) return
      if (!result) {
        setError('先运行一次查询，再保存为面板。')
        return
      }
      const name = panelName.trim() || (result.query?.expr ?? expr).slice(0, 60)
      const nextIndex = selected.panels.reduce((max, panel) => {
        const matched = /^PANEL-(\d+)$/.exec(panel.id)
        return matched ? Math.max(max, Number(matched[1])) : max
      }, 0) + 1
      const panel: PerfPanelItem = {
        id: 'PANEL-' + String(nextIndex).padStart(3, '0'),
        name,
        expr: result.query?.expr ?? expr.trim(),
        category: 'custom',
        unit: '',
      }
      setBusy(true)
      setError(null)
      try {
        await call('/qa/api/perf/collectors/' + selected.id, {
          method: 'PATCH',
          body: JSON.stringify({ panels: [...selected.panels, panel] }),
        })
        setPanelName('')
        setMessage('已保存面板：' + panel.id + ' · ' + panel.name)
        list.reload()
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : String(cause))
      } finally {
        setBusy(false)
      }
    }

    const removePanel = async (panel: PerfPanelItem): Promise<void> => {
      if (!selected) return
      setBusy(true)
      setError(null)
      try {
        await call('/qa/api/perf/collectors/' + selected.id, {
          method: 'PATCH',
          body: JSON.stringify({ panels: selected.panels.filter((item) => item.id !== panel.id) }),
        })
        setMessage('已删除面板：' + panel.id)
        list.reload()
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : String(cause))
      } finally {
        setBusy(false)
      }
    }

    return h(
      'div',
      { className: 'qa-stack' },
      h(ErrorBanner, { error: error ?? list.error }),
      h(PageHead, {
        title: '服务器数据采集',
        subtitle: 'Prometheus 兼容 HTTP 数据源：配置采集器、运行 PromQL、保存面板，用于压测期间观察服务器指标。',
        actions: [
          h(QaButton, { key: 'new', size: 'sm', variant: 'primary', onClick: openCreate }, '新建采集器'),
          h(QaButton, { key: 'refresh', size: 'sm', onClick: refresh, disabled: busy }, '刷新'),
        ],
      }),
      message ? h('div', { className: 'qa-hint' }, message) : null,
      h(
        'div',
        { className: 'qa-kpis' },
        h(StatCard, { label: '采集器', value: collectors.length, hint: 'Prometheus 兼容 HTTP 数据源' }),
        h(StatCard, { label: '已保存面板', value: panelCount, hint: '可直接复用的 PromQL 面板' }),
        h(StatCard, { label: '当前数据源', value: selected ? selected.name : '—', hint: selected ? selected.baseUrl : '还没有选择采集器' }),
      ),
      collectors.length === 0
        ? h(Empty, {
            text: '还没有配置服务器数据采集器。',
            hint: '支持 Prometheus 兼容 HTTP 数据源；默认地址 http://127.0.0.1:9090，也可直接填完整 .../api/v1/query_range。',
            action: h(QaButton, { variant: 'primary', onClick: openCreate }, '新建采集器'),
          })
        : h(
            'div',
            { className: 'qa-panel' },
            h('div', { className: 'qa-panel-head' }, h('h3', null, '采集器'), h('span', { className: 'qa-hint' }, collectors.length + ' 个 · 只允许本机/白名单地址')),
            h(
              QaTableFrame,
              {
                tableId: 'perf-collectors',
                className: 'qa-table',
                columns: [
                  { label: '编号', compact: true },
                  { label: '名称' },
                  { label: '地址' },
                  { label: '面板', compact: true },
                  { label: '更新时间', optional: true },
                  { label: '操作' },
                ],
              },
              h('tbody', null, collectors.map((item) => h('tr', { key: item.id },
                h('td', { className: 'qa-mono' }, item.id),
                h('td', null, h('div', null, item.name), item.description ? h('div', { className: 'qa-hint' }, item.description) : null),
                h('td', { className: 'qa-mono qa-ellipsis', title: item.baseUrl }, item.baseUrl),
                h('td', { className: 'qa-mono' }, String(item.panels.length)),
                h('td', { className: 'qa-mono qa-hint' }, nowText(item.meta.updatedAt)),
                h('td', null, h('div', { className: 'qa-row' },
                  h(QaButton, { size: 'sm', onClick: () => { setSelectedId(item.id); void runQuery(item) }, disabled: busy }, '查询'),
                  h(QaButton, { size: 'sm', onClick: () => { void testCollector(item) }, disabled: busy }, '测试连接'),
                  h(QaButton, { size: 'sm', onClick: () => openEdit(item) }, '编辑'),
                  h(QaButton, { size: 'sm', variant: 'danger', onClick: () => { void removeCollector(item) }, disabled: busy }, '删除'),
                )),
              ))),
            ),
          ),
      selected
        ? h(
            'div',
            { className: 'qa-panel' },
            h('div', { className: 'qa-panel-head' }, h('h3', null, 'PromQL 查询'), h('span', { className: 'qa-hint' }, selected.id + ' · ' + selected.name)),
            h(
              'div',
              { className: 'qa-stack', style: { padding: '12px 16px' } },
              h('div', { className: 'qa-row', style: { flexWrap: 'wrap', gap: 8, alignItems: 'flex-end' } },
                h(Field, { label: '数据源' }, h(QaSelect, { className: 'qa-select', value: selected.id, onChange: (event: React.ChangeEvent<HTMLSelectElement>) => { setSelectedId(event.target.value); setResult(null) } }, collectors.map((item) => h('option', { key: item.id, value: item.id }, item.id + ' · ' + item.name)))),
                h(Field, { label: '时间范围' }, h(QaSelect, { className: 'qa-select', value: String(rangeSeconds), onChange: (event: React.ChangeEvent<HTMLSelectElement>) => setRangeSeconds(Number(event.target.value)) },
                  h('option', { value: '900' }, '最近 15 分钟'), h('option', { value: '3600' }, '最近 1 小时'), h('option', { value: '10800' }, '最近 3 小时'))),
                h(Field, { label: '步长' }, h(QaSelect, { className: 'qa-select', value: String(stepSeconds), onChange: (event: React.ChangeEvent<HTMLSelectElement>) => setStepSeconds(Number(event.target.value)) },
                  h('option', { value: '30' }, '30 秒'), h('option', { value: '60' }, '60 秒'), h('option', { value: '300' }, '5 分钟'))),
              ),
              h(Field, { label: 'PromQL 表达式' },
                h('textarea', {
                  className: fieldErrors.expr ? 'qa-textarea qa-mono qa-input-err' : 'qa-textarea qa-mono',
                  rows: 3,
                  value: expr,
                  placeholder: '例如：rate(node_network_receive_bytes_total[5m])',
                  onChange: (event: React.ChangeEvent<HTMLTextAreaElement>) => { setExpr(event.target.value); clearFieldError('expr') },
                }),
                fieldErrors.expr ? h('div', { className: 'qa-field-err' }, fieldErrors.expr) : null,
              ),
              h(Field, { label: '面板名称（保存时默认取表达式）' },
                h('input', { className: 'qa-input', placeholder: '输入面板名称…', value: panelName, onChange: (event: React.ChangeEvent<HTMLInputElement>) => setPanelName(event.target.value), style: { maxWidth: 320 } }),
              ),
              h('div', { className: 'qa-row', style: { gap: 8 } },
                h(QaButton, { variant: 'primary', onClick: () => { if (selected) void runQuery(selected) }, disabled: busy }, busy ? '查询中…' : '运行查询'),
                h(QaButton, { onClick: () => { void savePanel() }, disabled: busy || !result }, '保存为面板'),
              ),
            ),
            result
              ? h('div', { className: 'qa-stack', style: { padding: '0 16px 12px' } },
                  h('div', { className: 'qa-grid' },
                    h(StatCard, { label: '采样点', value: result.stats.count, hint: '查询窗口内全部序列' }),
                    h(StatCard, { label: '最小', value: result.stats.min.toFixed(2), hint: '所有序列最小值' }),
                    h(StatCard, { label: '平均', value: result.stats.avg.toFixed(2), hint: '所有序列平均值' }),
                    h(StatCard, { label: '最大', value: result.stats.max.toFixed(2), hint: '所有序列最大值' }),
                    h(StatCard, { label: '最新', value: result.stats.last.toFixed(2), hint: '最后一个采样点' }),
                  ),
                  h(PerfLineChart, { series: result.series }),
                )
              : h('div', { className: 'qa-hint', style: { padding: '0 16px 12px' } }, '填写表达式后点「运行查询」；查询经宿主代理到采集器，只允许本机/白名单地址。'),
            h('div', { className: 'qa-panel-head' }, h('h3', null, '已保存面板'), h('span', { className: 'qa-hint' }, selected.panels.length + ' 个')),
            selected.panels.length === 0
              ? h('div', { className: 'qa-hint', style: { padding: '0 16px 12px' } }, '还没有保存面板。运行查询后点「保存为面板」，性能概览会展示迷你曲线。')
              : h(QaTableFrame, {
                  tableId: 'perf-panels',
                  className: 'qa-table',
                  columns: [
                    { label: '面板' },
                    { label: '表达式' },
                    { label: '分类', compact: true },
                    { label: '操作' },
                  ],
                },
                  h('tbody', null, selected.panels.map((panel) => h('tr', { key: panel.id },
                    h('td', null, h('div', null, panel.name), h('div', { className: 'qa-mono qa-hint' }, panel.id)),
                    h('td', { className: 'qa-mono qa-ellipsis', title: panel.expr }, panel.expr),
                    h('td', null, PERF_PANEL_CATEGORY_LABEL[panel.category] ?? panel.category),
                    h('td', null, h('div', { className: 'qa-row' },
                      h(QaButton, { size: 'sm', onClick: () => { setExpr(panel.expr); if (selected) void runQuery(selected, panel.expr) }, disabled: busy }, '运行'),
                      h(QaButton, { size: 'sm', variant: 'danger', onClick: () => { void removePanel(panel) }, disabled: busy }, '删除'),
                    )),
                  ))),
                ),
          )
        : null,
      formOpen
        ? h(QaModal, {
            title: editId ? '编辑采集器' : '新建采集器',
            description: '支持 Prometheus 兼容 HTTP 数据源；只允许本机或白名单地址，查询由宿主代理。',
            onClose: () => setFormOpen(false),
            footer: [h(QaButton, { key: 'cancel', onClick: () => setFormOpen(false) }, '取消'), h(QaButton, { key: 'save', variant: 'primary', disabled: busy, onClick: () => { const form = document.getElementById('qa-perf-collector-form') as HTMLFormElement | null; form?.requestSubmit() } }, '保存')],
            children: h('form', { id: 'qa-perf-collector-form', className: 'qa-form', noValidate: true, onSubmit: (event: React.FormEvent) => { void saveCollector(event) } },
              h('label', null, '名称',
                h('input', {
                  className: fieldErrors.name ? 'qa-input qa-input-err' : 'qa-input',
                  value: formName,
                  placeholder: '例如：本机靶场指标',
                  onChange: (event: React.ChangeEvent<HTMLInputElement>) => { setFormName(event.target.value); clearFieldError('name') },
                }),
                fieldErrors.name ? h('div', { className: 'qa-field-err' }, fieldErrors.name) : null,
              ),
              h('label', null, '地址（Prometheus 兼容数据源）',
                h('input', {
                  className: fieldErrors.baseUrl ? 'qa-input qa-mono qa-input-err' : 'qa-input qa-mono',
                  value: formBaseUrl,
                  placeholder: 'http://127.0.0.1:9090（也可直接填完整 .../api/v1/query_range）',
                  onChange: (event: React.ChangeEvent<HTMLInputElement>) => { setFormBaseUrl(event.target.value); clearFieldError('baseUrl') },
                }),
                fieldErrors.baseUrl ? h('div', { className: 'qa-field-err' }, fieldErrors.baseUrl) : null,
              ),
              h('label', null, '说明（可选）', h('input', { className: 'qa-input', value: formDescription, placeholder: '例如：演示对照环境所在主机', onChange: (event: React.ChangeEvent<HTMLInputElement>) => setFormDescription(event.target.value) })),
            ),
          })
        : null,
    )
  }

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
