/** 性能测试：服务器数据采集器（Prometheus 兼容 HTTP 数据源）。 */
import type React from 'react'
import type { ClientKit } from '../../kit.js'
import { toErrorDetail, toErrorMessage } from '../../../shared/utils.js'

export interface PerfPanelItem {
  id: string
  name: string
  expr: string
  category: string
  unit: string
}

export interface PerfCollectorItem {
  id: string
  name: string
  baseUrl: string
  description: string
  panels: PerfPanelItem[]
  meta: { createdAt: string; updatedAt: string }
}

export function createPerfCollectorsSection(kit: ClientKit) {
  const {
    h,
    useState,
    call,
    useLoad,
    confirmDialog,
    nowText,
    Button,
    TableFrame,
    Select,
    Modal,
    PageHead,
    ErrorBanner,
    Empty,
    Field,
    StatCard,
    RowActions,
    FilterBar,
    Pager,
    usePaged,
  } = kit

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

  const PERF_PANEL_CATEGORY_LABEL: Record<string, string> = {
    network: '网卡/主机',
    mysql: 'MySQL',
    redis: 'Redis',
    custom: '自定义',
  }

  /** 采集查询结果的极简折线图（纯 SVG，不引图表库）；用于面板与性能概览迷你曲线。 */
  function PerfLineChart(props: { series: PerfSeriesItem[]; height?: number }): JSX.Element {
    const height = props.height ?? 150
    const width = 600
    const all = props.series.flatMap((item) => item.points.map((point) => point.v))
    const min = all.length > 0 ? Math.min(...all) : 0
    const max = all.length > 0 ? Math.max(...all) : 1
    const span = max - min || 1
    const colors = [
      'var(--tp-fill-primary)',
      'var(--tp-success-text)',
      'var(--tp-warning-text)',
      'var(--tp-danger-text)',
      'var(--tp-text-secondary)',
    ]
    return h(
      'div',
      { className: 'tp-stack tp-px-4 tp-pb-3' },
      h(
        'svg',
        {
          viewBox: '0 0 ' + width + ' ' + height,
          width: '100%',
          height: String(height),
          role: 'img',
          'aria-label': '采集查询结果折线图',
          className: 'tp-block',
        },
        h('line', { x1: 0, y1: height - 1, x2: width, y2: height - 1, stroke: 'var(--tp-border-2)', strokeWidth: 1 }),
        props.series.map((item, index) => {
          const points = item.points
            .map((point, pointIndex) => {
              const x = item.points.length > 1 ? (pointIndex / (item.points.length - 1)) * width : width
              const y = height - 8 - ((point.v - min) / span) * (height - 24)
              return x.toFixed(1) + ',' + y.toFixed(1)
            })
            .join(' ')
          return h('polyline', {
            key: 'line-' + index,
            points,
            fill: 'none',
            stroke: colors[index % colors.length],
            strokeWidth: 1.6,
            strokeLinejoin: 'round',
          })
        }),
      ),
      h(
        'div',
        { className: 'tp-hint' },
        '最小 ' + min.toFixed(2) + ' / 最大 ' + max.toFixed(2) + ' · ' + props.series.length + ' 条序列',
      ),
    )
  }

  /** 性能概览里的采集器迷你曲线：取该采集器第一个面板查询 15 分钟。 */
  function PerfSparkline(props: { collectorId: string; panel: PerfPanelItem }): JSX.Element {
    const query = useLoad<PerfQueryResponse>(
      () =>
        call('/tp/api/perf/collectors/' + props.collectorId + '/query', {
          method: 'POST',
          body: JSON.stringify({ expr: props.panel.expr, rangeSeconds: 900, stepSeconds: 60 }),
        }),
      [props.collectorId, props.panel.id, props.panel.expr],
    )
    if (query.loading) return h('div', { className: 'tp-hint' }, '加载面板曲线…')
    if (query.error || !query.data)
      return h('div', { className: 'tp-hint' }, '面板查询失败：' + (query.error ?? '未知错误'))
    return h(
      'div',
      { className: 'tp-stack' },
      h('div', { className: 'tp-hint' }, props.panel.name + ' · ' + props.panel.expr),
      h(PerfLineChart, { series: query.data.series, height: 90 }),
    )
  }

  function PerfCollectorsPage(): JSX.Element {
    const list = useLoad<{ items: PerfCollectorItem[] }>(() => call('/tp/api/perf/collectors'), [])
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
    const [errorDetail, setErrorDetail] = useState<string | null>(null)
    /** #217：表单提交错误必须显示在弹窗内部，不能继续复用页面顶部的 error。 */
    const [formError, setFormError] = useState<string | null>(null)
    const [formErrorDetail, setFormErrorDetail] = useState<string | null>(null)
    const [message, setMessage] = useState<string | null>(null)
    const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({})
    const [panelName, setPanelName] = useState('')
    const [query, setQuery] = useState('')
    const selected = collectors.find((item) => item.id === selectedId) ?? collectors[0] ?? null
    const panelCount = collectors.reduce((sum, item) => sum + item.panels.length, 0)
    const kw = query.trim().toLowerCase()
    const filteredCollectors = collectors.filter(
      (c) => !kw || `${c.id} ${c.name} ${c.baseUrl} ${c.description ?? ''}`.toLowerCase().includes(kw),
    )
    const pagedCollectors = usePaged(filteredCollectors)
    /** 清除单个字段的行内错误（用户修改该字段时调用）。 */
    const clearFieldError = (key: string): void => setFieldErrors((prev) => (prev[key] ? { ...prev, [key]: '' } : prev))

    const refresh = (): void => {
      list.reload()
    }

    const openCreate = (): void => {
      setEditId(null)
      setFormName('')
      setFormBaseUrl('http://127.0.0.1:9090')
      setFormDescription('')
      setFieldErrors({})
      setFormError(null)
      setFormErrorDetail(null)
      setFormOpen(true)
    }

    const openEdit = (item: PerfCollectorItem): void => {
      setEditId(item.id)
      setFormName(item.name)
      setFormBaseUrl(item.baseUrl)
      setFormDescription(item.description)
      setFieldErrors({})
      setFormError(null)
      setFormErrorDetail(null)
      setFormOpen(true)
    }

    const saveCollector = async (event: React.FormEvent): Promise<void> => {
      event.preventDefault()
      setFormError(null)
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
      setErrorDetail(null)
      setMessage(null)
      try {
        const body = JSON.stringify({ name: formName, baseUrl: formBaseUrl, description: formDescription })
        if (editId) await call('/tp/api/perf/collectors/' + editId, { method: 'PATCH', body })
        else await call('/tp/api/perf/collectors', { method: 'POST', body })
        setFormOpen(false)
        setMessage(editId ? '采集器已更新。' : '采集器已创建。')
        list.reload()
      } catch (cause) {
        setFormError(toErrorMessage(cause))
        setFormErrorDetail(toErrorDetail(cause))
      } finally {
        setBusy(false)
      }
    }

    const removeCollector = async (item: PerfCollectorItem): Promise<void> => {
      if (
        !(await confirmDialog('删除采集器「' + item.name + '」？已保存的面板会一并删除。', { title: '删除数据采集器' }))
      )
        return
      setBusy(true)
      setError(null)
      setErrorDetail(null)
      try {
        await call('/tp/api/perf/collectors/' + item.id, { method: 'DELETE' })
        setResult(null)
        setMessage('已删除采集器：' + item.id)
        list.reload()
      } catch (cause) {
        setError(toErrorMessage(cause))
        setErrorDetail(toErrorDetail(cause))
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
      setErrorDetail(null)
      setMessage(null)
      try {
        const data = (await call('/tp/api/perf/collectors/' + target.id + '/query', {
          method: 'POST',
          body: JSON.stringify({ expr: queryExpr, rangeSeconds, stepSeconds }),
        })) as PerfQueryResponse
        setResult(data)
        setMessage('查询成功：' + data.series.length + ' 条序列 / ' + data.stats.count + ' 个采样点。')
      } catch (cause) {
        setResult(null)
        setError(toErrorMessage(cause))
        setErrorDetail(toErrorDetail(cause))
      } finally {
        setBusy(false)
      }
    }

    const testCollector = async (target: PerfCollectorItem): Promise<void> => {
      setBusy(true)
      setError(null)
      setErrorDetail(null)
      setMessage(null)
      try {
        const data = (await call('/tp/api/perf/collectors/' + target.id + '/test', { method: 'POST' })) as {
          latencyMs: number
          samples: number
          series: number
        }
        setMessage(
          '连接成功：' + data.series + ' 条序列 / ' + data.samples + ' 个采样点，耗时 ' + data.latencyMs + 'ms。',
        )
      } catch (cause) {
        setError(toErrorMessage(cause))
        setErrorDetail(toErrorDetail(cause))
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
      const nextIndex =
        selected.panels.reduce((max, panel) => {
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
      setErrorDetail(null)
      try {
        await call('/tp/api/perf/collectors/' + selected.id, {
          method: 'PATCH',
          body: JSON.stringify({ panels: [...selected.panels, panel] }),
        })
        setPanelName('')
        setMessage('已保存面板：' + panel.id + ' · ' + panel.name)
        list.reload()
      } catch (cause) {
        setError(toErrorMessage(cause))
        setErrorDetail(toErrorDetail(cause))
      } finally {
        setBusy(false)
      }
    }

    const removePanel = async (panel: PerfPanelItem): Promise<void> => {
      if (!selected) return
      setBusy(true)
      setError(null)
      setErrorDetail(null)
      try {
        await call('/tp/api/perf/collectors/' + selected.id, {
          method: 'PATCH',
          body: JSON.stringify({ panels: selected.panels.filter((item) => item.id !== panel.id) }),
        })
        setMessage('已删除面板：' + panel.id)
        list.reload()
      } catch (cause) {
        setError(toErrorMessage(cause))
        setErrorDetail(toErrorDetail(cause))
      } finally {
        setBusy(false)
      }
    }

    return h(
      'div',
      { className: 'tp-stack' },
      h(ErrorBanner, { error: error ?? list.error, detail: error ? errorDetail : list.errorDetail }),
      h(PageHead, {
        title: '服务器数据采集',
        moduleId: 'perf',
        subtitle: 'Prometheus 兼容 HTTP 数据源：配置采集器、运行 PromQL、保存面板，用于压测期间观察服务器指标。',
        actions: [
          h(Button, { key: 'new', size: 'sm', variant: 'primary', onClick: openCreate }, '新建采集器'),
          h(Button, { key: 'refresh', size: 'sm', onClick: refresh, disabled: busy }, '刷新'),
        ],
      }),
      message ? h('div', { className: 'tp-hint' }, message) : null,
      h(
        'div',
        { className: 'tp-kpis' },
        h(StatCard, { label: '采集器', value: collectors.length }),
        h(StatCard, { label: '已保存面板', value: panelCount }),
        h(StatCard, {
          label: '当前数据源',
          value: selected ? selected.name : '—',
          hint: selected ? selected.baseUrl : '还没有选择采集器',
        }),
      ),
      collectors.length === 0
        ? h(Empty, {
            text: '暂无服务器数据采集器',
            hint: '支持 Prometheus 兼容 HTTP 数据源；默认地址 http://127.0.0.1:9090，也可直接填完整 .../api/v1/query_range。',
            action: h(Button, { variant: 'default', onClick: openCreate }, '新建采集器'),
          })
        : h(
            'div',
            { className: 'tp-panel' },
            h(
              'div',
              { className: 'tp-panel-head' },
              h('h3', null, '采集器'),
              h(
                'span',
                { className: 'tp-hint' },
                `${filteredCollectors.length}${filteredCollectors.length !== collectors.length ? `/${collectors.length}` : ''} 个 · 只允许本机/白名单地址`,
              ),
            ),
            h(
              FilterBar,
              { activeCount: query ? 1 : 0, onReset: () => setQuery('') },
              h('input', {
                className: 'tp-input tp-filter-search',

                value: query,
                onChange: (event: React.ChangeEvent<HTMLInputElement>) => setQuery(event.target.value),
                placeholder: '搜索采集器名称、编号或地址…',
                'aria-label': '搜索采集器',
              }),
            ),
            filteredCollectors.length === 0
              ? h(Empty, { text: '暂无匹配的采集器', hint: '请调整搜索词。' })
              : h(
                  TableFrame,
                  {
                    tableId: 'perf-collectors',
                    className: 'tp-table',
                    columns: [
                      { label: '编号', compact: true },
                      { label: '名称' },
                      { label: '地址' },
                      { label: '面板', compact: true },
                      { label: '更新时间', optional: true },
                      { label: '操作' },
                    ],
                  },
                  h(
                    'tbody',
                    null,
                    pagedCollectors.items.map((item) =>
                      h(
                        'tr',
                        { key: item.id },
                        h('td', { className: 'tp-mono' }, item.id),
                        h(
                          'td',
                          null,
                          h('div', null, item.name),
                          item.description ? h('div', { className: 'tp-hint' }, item.description) : null,
                        ),
                        h('td', { className: 'tp-mono tp-ellipsis', title: item.baseUrl }, item.baseUrl),
                        h('td', { className: 'tp-mono' }, String(item.panels.length)),
                        h('td', { className: 'tp-mono tp-hint' }, nowText(item.meta.updatedAt)),
                        h(
                          'td',
                          { className: 'tp-table-actions' },
                          h(RowActions, {
                            direct: [
                              {
                                label: '查询',
                                disabled: busy,
                                onClick: () => {
                                  setSelectedId(item.id)
                                  void runQuery(item)
                                },
                              },
                              {
                                label: '测试连接',
                                disabled: busy,
                                onClick: () => {
                                  void testCollector(item)
                                },
                              },
                            ],
                            overflow: [
                              { label: '编辑', onClick: () => openEdit(item) },
                              {
                                label: '删除',
                                danger: true,
                                disabled: busy,
                                onClick: () => {
                                  void removeCollector(item)
                                },
                              },
                            ],
                          }),
                        ),
                      ),
                    ),
                  ),
                ),
            h(Pager, { page: pagedCollectors.page, total: filteredCollectors.length, onPage: pagedCollectors.setPage }),
          ),
      selected
        ? h(
            'div',
            { className: 'tp-panel' },
            h(
              'div',
              { className: 'tp-panel-head' },
              h('h3', null, 'PromQL 查询'),
              h('span', { className: 'tp-hint' }, selected.id + ' · ' + selected.name),
            ),
            h(
              'div',
              { className: 'tp-stack tp-px-4 tp-py-3' },
              h(
                'div',
                { className: 'tp-row tp-flex-wrap tp-gap-2 tp-items-end' },
                h(
                  Field,
                  { label: '数据源' },
                  h(
                    Select,
                    {
                      className: 'tp-select',
                      value: selected.id,
                      onChange: (event: React.ChangeEvent<HTMLSelectElement>) => {
                        setSelectedId(event.target.value)
                        setResult(null)
                      },
                    },
                    collectors.map((item) =>
                      h('option', { key: item.id, value: item.id }, item.id + ' · ' + item.name),
                    ),
                  ),
                ),
                h(
                  Field,
                  { label: '时间范围' },
                  h(
                    Select,
                    {
                      className: 'tp-select',
                      value: String(rangeSeconds),
                      onChange: (event: React.ChangeEvent<HTMLSelectElement>) =>
                        setRangeSeconds(Number(event.target.value)),
                    },
                    h('option', { value: '900' }, '最近 15 分钟'),
                    h('option', { value: '3600' }, '最近 1 小时'),
                    h('option', { value: '10800' }, '最近 3 小时'),
                  ),
                ),
                h(
                  Field,
                  { label: '步长' },
                  h(
                    Select,
                    {
                      className: 'tp-select',
                      value: String(stepSeconds),
                      onChange: (event: React.ChangeEvent<HTMLSelectElement>) =>
                        setStepSeconds(Number(event.target.value)),
                    },
                    h('option', { value: '30' }, '30 秒'),
                    h('option', { value: '60' }, '60 秒'),
                    h('option', { value: '300' }, '5 分钟'),
                  ),
                ),
              ),
              h(
                Field,
                { label: 'PromQL 表达式' },
                h('textarea', {
                  className: fieldErrors.expr ? 'tp-textarea tp-mono tp-input-err' : 'tp-textarea tp-mono',
                  rows: 3,
                  value: expr,
                  placeholder: '例如：rate(node_network_receive_bytes_total[5m])',
                  onChange: (event: React.ChangeEvent<HTMLTextAreaElement>) => {
                    setExpr(event.target.value)
                    clearFieldError('expr')
                  },
                }),
                fieldErrors.expr ? h('div', { className: 'tp-field-err' }, fieldErrors.expr) : null,
              ),
              h(
                Field,
                { label: '面板名称（保存时默认取表达式）' },
                h('input', {
                  className: 'tp-input',
                  placeholder: '输入面板名称…',
                  value: panelName,
                  onChange: (event: React.ChangeEvent<HTMLInputElement>) => setPanelName(event.target.value),
                  style: { maxWidth: 320 },
                }),
              ),
              h(
                'div',
                { className: 'tp-row tp-gap-2' },
                h(
                  Button,
                  {
                    onClick: () => {
                      if (selected) void runQuery(selected)
                    },
                    disabled: busy,
                  },
                  busy ? '查询中…' : '运行查询',
                ),
                h(
                  Button,
                  {
                    onClick: () => {
                      void savePanel()
                    },
                    disabled: busy || !result,
                  },
                  '保存为面板',
                ),
              ),
            ),
            result
              ? h(
                  'div',
                  { className: 'tp-stack tp-px-4 tp-pb-3' },
                  h(
                    'div',
                    { className: 'tp-grid' },
                    h(StatCard, { label: '采样点', value: result.stats.count }),
                    h(StatCard, { label: '最小', value: result.stats.min.toFixed(2) }),
                    h(StatCard, { label: '平均', value: result.stats.avg.toFixed(2) }),
                    h(StatCard, { label: '最大', value: result.stats.max.toFixed(2) }),
                    h(StatCard, { label: '最新', value: result.stats.last.toFixed(2) }),
                  ),
                  h(PerfLineChart, { series: result.series }),
                )
              : h(
                  'div',
                  { className: 'tp-hint tp-px-4 tp-pb-3' },
                  '填写表达式后点「运行查询」；查询经宿主代理到采集器，只允许本机/白名单地址。',
                ),
            h(
              'div',
              { className: 'tp-panel-head' },
              h('h3', null, '已保存面板'),
              h('span', { className: 'tp-hint' }, selected.panels.length + ' 个'),
            ),
            selected.panels.length === 0
              ? h(
                  'div',
                  { className: 'tp-hint tp-px-4 tp-py-3' },
                  '还没有保存面板。运行查询后点「保存为面板」，性能概览会展示迷你曲线。',
                )
              : h(
                  TableFrame,
                  {
                    tableId: 'perf-panels',
                    className: 'tp-table',
                    columns: [
                      { label: '面板', narrow: 'primary' },
                      { label: '表达式', narrow: 'secondary' },
                      { label: '分类', compact: true, narrow: 'badge' },
                      { label: '操作' },
                    ],
                  },
                  h(
                    'tbody',
                    null,
                    selected.panels.map((panel) =>
                      h(
                        'tr',
                        { key: panel.id },
                        h(
                          'td',
                          null,
                          h(
                            'div',
                            { className: 'tp-row-title-wrap' },
                            h('div', { className: 'tp-row-title-text', title: panel.name }, panel.name),
                            h('div', { className: 'tp-mono tp-hint' }, panel.id),
                          ),
                        ),
                        h('td', { className: 'tp-mono tp-ellipsis', title: panel.expr }, panel.expr),
                        h('td', null, PERF_PANEL_CATEGORY_LABEL[panel.category] ?? panel.category),
                        h(
                          'td',
                          null,
                          h(
                            'div',
                            { className: 'tp-row' },
                            h(
                              Button,
                              {
                                size: 'sm',
                                onClick: () => {
                                  setExpr(panel.expr)
                                  if (selected) void runQuery(selected, panel.expr)
                                },
                                disabled: busy,
                              },
                              '运行',
                            ),
                            h(
                              Button,
                              {
                                size: 'sm',
                                variant: 'danger',
                                onClick: () => {
                                  void removePanel(panel)
                                },
                                disabled: busy,
                              },
                              '删除',
                            ),
                          ),
                        ),
                      ),
                    ),
                  ),
                ),
          )
        : null,
      formOpen
        ? h(Modal, {
            title: editId ? '编辑采集器' : '新建采集器',
            description: '支持 Prometheus 兼容 HTTP 数据源；只允许本机或白名单地址，查询由宿主代理。',
            onClose: () => {
              setFormError(null)
              setFormOpen(false)
            },
            footer: [
              h(
                Button,
                {
                  key: 'cancel',
                  onClick: () => {
                    setFormError(null)
                    setFormOpen(false)
                  },
                },
                '取消',
              ),
              h(
                Button,
                {
                  key: 'save',
                  variant: 'primary',
                  disabled: busy,
                  onClick: () => {
                    const form = document.getElementById('tp-perf-collector-form') as HTMLFormElement | null
                    form?.requestSubmit()
                  },
                },
                '保存',
              ),
            ],
            children: h(
              'form',
              {
                id: 'tp-perf-collector-form',
                className: 'tp-form',
                noValidate: true,
                onSubmit: (event: React.FormEvent) => {
                  void saveCollector(event)
                },
              },
              formError ? h(ErrorBanner, { error: formError, detail: formErrorDetail }) : null,
              h(
                'label',
                null,
                '名称',
                h('input', {
                  className: fieldErrors.name ? 'tp-input tp-input-err' : 'tp-input',
                  value: formName,
                  placeholder: '例如：本机被测服务指标',
                  onChange: (event: React.ChangeEvent<HTMLInputElement>) => {
                    setFormName(event.target.value)
                    clearFieldError('name')
                  },
                }),
                fieldErrors.name ? h('div', { className: 'tp-field-err' }, fieldErrors.name) : null,
              ),
              h(
                'label',
                null,
                '地址（Prometheus 兼容数据源）',
                h('input', {
                  className: fieldErrors.baseUrl ? 'tp-input tp-mono tp-input-err' : 'tp-input tp-mono',
                  value: formBaseUrl,
                  placeholder: 'http://127.0.0.1:9090（也可直接填完整 .../api/v1/query_range）',
                  onChange: (event: React.ChangeEvent<HTMLInputElement>) => {
                    setFormBaseUrl(event.target.value)
                    clearFieldError('baseUrl')
                  },
                }),
                fieldErrors.baseUrl ? h('div', { className: 'tp-field-err' }, fieldErrors.baseUrl) : null,
              ),
              h(
                'label',
                null,
                '说明（可选）',
                h('input', {
                  className: 'tp-input',
                  value: formDescription,
                  placeholder: '例如：演示对照环境所在主机',
                  onChange: (event: React.ChangeEvent<HTMLInputElement>) => setFormDescription(event.target.value),
                }),
              ),
            ),
          })
        : null,
    )
  }

  return { PerfCollectorsPage, PerfSparkline }
}
