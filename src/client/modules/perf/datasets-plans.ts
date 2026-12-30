/** 性能测试：压测数据集与定时计划页面。 */
import type React from 'react'
import type { ClientKit } from '../../kit.js'
import { toErrorMessage } from '../../../shared/utils.js'
import {
  parsePerfRows,
  type PerfDatasetItem,
  type PerfPlanItem,
  type PerfResultData,
  type PerfScenarioItem,
} from './types.js'

export function createPerfDatasetsPlansSection(
  kit: ClientKit,
  shared: { PerfResultPanel: (props: { result: PerfResultData; runId?: string; title?: string }) => JSX.Element },
) {
  const {
    h,
    useState,
    call,
    useLoad,
    navigateWorkbench,
    confirmDialog,
    nowText,
    Button,
    Select,
    Modal,
    PageHead,
    ErrorBanner,
    Drawer,
    DrawerSection,
    Empty,
    StatCard,
    CsvImportButton,
    EntityRef,
    RowActions,
    FilterBar,
    TableFrame,
    Pager,
    usePaged,
  } = kit
  const { PerfResultPanel } = shared

  function PerfDatasetsPage(): JSX.Element {
    const list = useLoad<{ items: PerfDatasetItem[] }>(() => call('/tp/api/perf/datasets'), [])
    const scenarios = useLoad<{ items: PerfScenarioItem[] }>(() => call('/tp/api/perf/scenarios'), [])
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
    const [query, setQuery] = useState('')
    /** 清除单个字段的行内错误（用户修改该字段时调用）。 */
    const clearFieldError = (key: string): void => setFieldErrors((prev) => (prev[key] ? { ...prev, [key]: '' } : prev))
    const items = list.data?.items ?? []
    const scenarioItems = scenarios.data?.items ?? []
    const kw = query.trim().toLowerCase()
    const filteredItems = items.filter(
      (d) => !kw || `${d.id} ${d.name} ${d.description ?? ''}`.toLowerCase().includes(kw),
    )
    const pagedItems = usePaged(filteredItems)
    const opened = detailId ? (items.find((item) => item.id === detailId) ?? null) : null
    const totalRows = items.reduce((sum, item) => sum + item.rows.length, 0)
    const referenced = items.filter((item) => scenarioItems.some((scenario) => scenario.datasetId === item.id)).length
    const refScenarios = (id: string): PerfScenarioItem[] =>
      scenarioItems.filter((scenario) => scenario.datasetId === id)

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
        nextErrors.rows = toErrorMessage(cause)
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
        if (editingId) await call('/tp/api/perf/datasets/' + editingId, { method: 'PATCH', body })
        else await call('/tp/api/perf/datasets', { method: 'POST', body })
        setShowForm(false)
        list.reload()
      } catch (cause) {
        setFormError(toErrorMessage(cause))
      } finally {
        setBusy(false)
      }
    }

    const remove = async (dataset: PerfDatasetItem): Promise<void> => {
      if (!(await confirmDialog('删除压测数据集「' + dataset.name + '」？', { title: '删除压测数据集' }))) return
      setBusy(true)
      setError(null)
      try {
        await call('/tp/api/perf/datasets/' + dataset.id, { method: 'DELETE' })
        if (detailId === dataset.id) setDetailId(null)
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
      h(ErrorBanner, { error: error ?? list.error ?? scenarios.error }),
      h(PageHead, {
        title: '压测数据集',
        moduleId: 'perf',
        subtitle: '每行是一组 {{变量}} 值，压测场景按请求轮换使用；支持 JSON 数组或从 CSV 导入。',
        actions: [
          h(Button, { key: 's', size: 'sm', onClick: () => navigateWorkbench('perf', 'scenarios') }, '压测场景'),
          h(Button, { key: 'refresh', size: 'sm', onClick: () => list.reload() }, '刷新'),
          h(Button, { key: 'new', size: 'sm', variant: 'primary', onClick: openCreate }, '新建数据集'),
        ],
      }),
      h(
        'div',
        { className: 'tp-kpis' },
        h(StatCard, { label: '数据集', value: items.length }),
        h(StatCard, { label: '总数据行', value: totalRows }),
        h(StatCard, { label: '被引用', value: referenced }),
      ),
      h(
        'div',
        { className: 'tp-panel' },
        h(
          'div',
          { className: 'tp-panel-head' },
          h('h3', null, '压测数据集'),
          h(
            'span',
            { className: 'tp-hint' },
            `${filteredItems.length}${filteredItems.length !== items.length ? `/${items.length}` : ''} 个数据集`,
          ),
        ),
        h(
          FilterBar,
          { activeCount: query ? 1 : 0, onReset: () => setQuery('') },
          h('input', {
            className: 'tp-input tp-filter-search',

            value: query,
            onChange: (event: React.ChangeEvent<HTMLInputElement>) => setQuery(event.target.value),
            placeholder: '搜索数据集名称、编号或说明…',
            'aria-label': '搜索压测数据集',
          }),
        ),
        items.length === 0
          ? h(Empty, {
              text: '暂无压测数据集',
              hint: '录入用户名、密码或关键词等参数，压测时按行轮换请求。',
              action: h(Button, { onClick: openCreate }, '新建数据集'),
            })
          : filteredItems.length === 0
            ? h(Empty, { text: '暂无匹配的压测数据集', hint: '请调整搜索词。' })
            : h(
                TableFrame,
                {
                  className: 'tp-table',
                  tableId: 'perf-datasets-list',
                  columns: [
                    { label: '编号', width: '11%', align: 'left', compact: true, narrow: 'secondary' },
                    { label: '名称', width: '20%', align: 'left', narrow: 'primary' },
                    { label: '行数', width: '8%', align: 'right', compact: true, narrow: 'secondary' },
                    { label: '字段', width: '18%', align: 'left', narrow: 'hidden' },
                    { label: '引用场景', width: '16%', align: 'left', narrow: 'hidden' },
                    {
                      label: '更新时间',
                      width: '14%',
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
                  pagedItems.items.map((dataset) => {
                    const refs = refScenarios(dataset.id)
                    return h(
                      'tr',
                      { key: dataset.id },
                      h('td', { className: 'tp-mono' }, dataset.id),
                      h(
                        'td',
                        null,
                        h(
                          'div',
                          null,
                          h('div', null, dataset.name),
                          dataset.description ? h('div', { className: 'tp-hint' }, dataset.description) : null,
                        ),
                      ),
                      h('td', { className: 'tp-mono' }, String(dataset.rows.length)),
                      h(
                        'td',
                        { className: 'tp-mono' },
                        Object.keys(dataset.rows[0] ?? {})
                          .slice(0, 4)
                          .join('、') || '—',
                      ),
                      h(
                        'td',
                        null,
                        refs.length > 0
                          ? h(
                              'div',
                              { className: 'tp-row tp-gap-1 tp-flex-wrap' },
                              refs
                                .slice(0, 2)
                                .map((scenario) =>
                                  h(EntityRef, { key: scenario.id, id: scenario.id, name: scenario.name }),
                                ),
                              refs.length > 2 ? h('span', { className: 'tp-hint' }, `等 ${refs.length} 个`) : null,
                            )
                          : h('span', { className: 'tp-hint' }, '—'),
                      ),
                      h('td', { className: 'tp-mono' }, nowText(dataset.meta.updatedAt)),
                      h(
                        'td',
                        { className: 'tp-table-actions' },
                        h(RowActions, {
                          direct: [
                            { label: '查看', onClick: () => setDetailId(dataset.id) },
                            { label: '编辑', onClick: () => openEdit(dataset) },
                          ],
                          overflow: [
                            {
                              label: '删除',
                              danger: true,
                              disabled: busy,
                              onClick: () => {
                                void remove(dataset)
                              },
                            },
                          ],
                        }),
                      ),
                    )
                  }),
                ),
              ),
        h(Pager, { page: pagedItems.page, total: filteredItems.length, onPage: pagedItems.setPage }),
      ),
      showForm
        ? h(
            Modal,
            {
              title: editingId ? '编辑压测数据集' : '新建压测数据集',
              description: '数据行是 JSON 对象数组；压测时按行轮换，把 {{字段名}} 替换成对应值。',
              onClose: () => setShowForm(false),
              footer: h(
                'div',
                { className: 'tp-row tp-flex-end' },
                h(Button, { onClick: () => setShowForm(false) }, '取消'),
                h(
                  Button,
                  {
                    variant: 'primary',
                    disabled: busy,
                    onClick: () => {
                      const form = document.getElementById('tp-perf-dataset-form')
                      if (form instanceof HTMLFormElement) form.requestSubmit()
                    },
                  },
                  busy ? '保存中…' : '保存数据集',
                ),
              ),
            },
            h(
              'form',
              { id: 'tp-perf-dataset-form', className: 'tp-form', noValidate: true, onSubmit: submit },
              h(
                'label',
                null,
                '数据集名称',
                h('input', {
                  value: name,
                  className: fieldErrors.name ? 'tp-input-err' : undefined,
                  onChange: (event: React.ChangeEvent<HTMLInputElement>) => {
                    setName(event.target.value)
                    clearFieldError('name')
                  },
                  placeholder: '例如：关键词样本',
                }),
                fieldErrors.name ? h('div', { className: 'tp-field-err' }, fieldErrors.name) : null,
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
              h(
                'div',
                { className: 'tp-row tp-flex-between' },
                h('span', { className: 'tp-hint' }, '数据行（JSON 数组，每行一个对象）'),
                h(CsvImportButton, {
                  onRows: (rows: Array<Record<string, string>>) => {
                    setRowsText(JSON.stringify(rows, null, 2))
                    clearFieldError('rows')
                  },
                  onError: setFormError,
                }),
              ),
              h('textarea', {
                value: rowsText,
                rows: 10,
                className: fieldErrors.rows ? 'tp-input-err' : undefined,
                onChange: (event: React.ChangeEvent<HTMLTextAreaElement>) => {
                  setRowsText(event.target.value)
                  clearFieldError('rows')
                },
                placeholder: '[{"keyword": "手机"}, {"keyword": "耳机"}]',
              }),
              fieldErrors.rows ? h('div', { className: 'tp-field-err' }, fieldErrors.rows) : null,
              h('div', { className: 'tp-hint' }, 'CSV 第一行是表头，导入后可继续手工编辑 JSON；最多 500 行。'),
              formError ? h('p', { className: 'tp-error' }, formError) : null,
            ),
          )
        : null,
      opened
        ? h(
            Drawer,
            {
              title: opened.name,
              subtitle:
                opened.id + ' · ' + opened.rows.length + ' 行 · ' + refScenarios(opened.id).length + ' 个场景引用',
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
                    '编辑数据集',
                  ),
                  h(
                    Button,
                    { variant: 'primary', onClick: () => navigateWorkbench('perf', 'scenarios') },
                    '去压测场景',
                  ),
                ),
              ),
            },
            h(
              'div',
              { className: 'tp-stack' },
              opened.description ? h('p', { className: 'tp-hint' }, opened.description) : null,
              h(
                DrawerSection,
                { title: '数据行（前 20 行）' },
                h(
                  TableFrame,
                  {
                    className: 'tp-table',
                    tableId: 'perf-dataset-detail-rows',
                    narrowMode: 'table',
                    columns: Object.keys(opened.rows[0] ?? {}).map((key) => ({ label: key, align: 'left' as const })),
                  },
                  h(
                    'tbody',
                    null,
                    opened.rows.slice(0, 20).map((row, index) =>
                      h(
                        'tr',
                        { key: index },
                        Object.keys(row).map((key) => h('td', { key, className: 'tp-mono' }, row[key])),
                      ),
                    ),
                  ),
                ),
              ),
              h(
                DrawerSection,
                { title: '使用方式' },
                h(
                  'p',
                  { className: 'tp-hint' },
                  '到「压测场景」新建或编辑场景时选择本数据集，并在 URL/请求体/请求头里写 {{字段名}}；压测时每条请求按行轮换参数。',
                ),
              ),
            ),
          )
        : null,
    )
  }

  function PerfPlansPage(): JSX.Element {
    const list = useLoad<{ items: PerfPlanItem[] }>(() => call('/tp/api/perf/plans'), [])
    const scenarios = useLoad<{ items: PerfScenarioItem[] }>(() => call('/tp/api/perf/scenarios'), [])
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
    const [query, setQuery] = useState('')
    const [enabledFilter, setEnabledFilter] = useState<'' | 'enabled' | 'disabled'>('')
    /** 清除单个字段的行内错误（用户修改该字段时调用）。 */
    const clearFieldError = (key: string): void => setFieldErrors((prev) => (prev[key] ? { ...prev, [key]: '' } : prev))
    const items = list.data?.items ?? []
    const scenarioItems = scenarios.data?.items ?? []
    const scenarioName = (id: string): string => scenarioItems.find((item) => item.id === id)?.name ?? id
    const kw = query.trim().toLowerCase()
    const filteredItems = items.filter((plan) => {
      if (enabledFilter === 'enabled' && !plan.enabled) return false
      if (enabledFilter === 'disabled' && plan.enabled) return false
      if (
        kw &&
        !`${plan.id} ${plan.name} ${plan.scenarioId} ${scenarioName(plan.scenarioId)} ${plan.cron}`
          .toLowerCase()
          .includes(kw)
      )
        return false
      return true
    })
    const pagedItems = usePaged(filteredItems)
    const enabledCount = items.filter((item) => item.enabled).length
    const nextRun =
      items
        .map((item) => item.nextRunAt)
        .filter((value): value is string => Boolean(value))
        .sort()[0] ?? null
    const lastRun =
      items
        .map((item) => item.lastRunAt)
        .filter((value): value is string => Boolean(value))
        .sort()
        .at(-1) ?? null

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
        if (editingId) await call('/tp/api/perf/plans/' + editingId, { method: 'PATCH', body })
        else await call('/tp/api/perf/plans', { method: 'POST', body })
        setShowForm(false)
        list.reload()
      } catch (cause) {
        setFormError(toErrorMessage(cause))
      } finally {
        setBusy(false)
      }
    }

    const toggle = async (plan: PerfPlanItem): Promise<void> => {
      setBusy(true)
      setError(null)
      try {
        await call('/tp/api/perf/plans/' + plan.id, {
          method: 'PATCH',
          body: JSON.stringify({ enabled: !plan.enabled }),
        })
        list.reload()
      } catch (cause) {
        setError(toErrorMessage(cause))
      } finally {
        setBusy(false)
      }
    }

    const runNow = async (plan: PerfPlanItem): Promise<void> => {
      setBusy(true)
      setError(null)
      setMessage(null)
      try {
        const response = (await call('/tp/api/perf/plans/' + plan.id + '/run', {
          method: 'POST',
          body: JSON.stringify({}),
        })) as { run: { id: string; status: string }; result: PerfResultData }
        setMessage(
          '已执行「' +
            plan.name +
            '」：' +
            response.run.id +
            '（' +
            (response.run.status === 'passed' ? '通过' : '未通过') +
            '）',
        )
        setReport({ planName: plan.name, runId: response.run.id, data: response.result })
        list.reload()
      } catch (cause) {
        setError(toErrorMessage(cause))
      } finally {
        setBusy(false)
      }
    }

    const remove = async (plan: PerfPlanItem): Promise<void> => {
      if (!(await confirmDialog('删除压测计划「' + plan.name + '」？', { title: '删除压测计划' }))) return
      setBusy(true)
      setError(null)
      try {
        await call('/tp/api/perf/plans/' + plan.id, { method: 'DELETE' })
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
      h(ErrorBanner, { error: error ?? list.error ?? scenarios.error }),
      h(PageHead, {
        title: '压测计划',
        moduleId: 'perf',
        subtitle: '按 cron 定时执行压测场景（插件存活期间生效）；也可立即执行一次并查看报告。',
        actions: [
          h(Button, { key: 's', size: 'sm', onClick: () => navigateWorkbench('perf', 'scenarios') }, '压测场景'),
          h(Button, { key: 'refresh', size: 'sm', onClick: () => list.reload() }, '刷新'),
          h(Button, { key: 'new', size: 'sm', variant: 'primary', onClick: openCreate }, '新建计划'),
        ],
      }),
      message ? h('p', { className: 'tp-hint' }, message) : null,
      h(
        'div',
        { className: 'tp-kpis' },
        h(StatCard, { label: '压测计划', value: items.length }),
        h(StatCard, { label: '已启用', value: enabledCount }),
        h(StatCard, { label: '下次执行', value: nextRun ? nowText(nextRun) : '—' }),
        h(StatCard, { label: '最近执行', value: lastRun ? nowText(lastRun) : '—' }),
      ),
      h(
        'div',
        { className: 'tp-panel' },
        h(
          'div',
          { className: 'tp-panel-head' },
          h('h3', null, '压测计划'),
          h(
            'span',
            { className: 'tp-hint' },
            `${filteredItems.length}${filteredItems.length !== items.length ? `/${items.length}` : ''} 个计划`,
          ),
        ),
        h(
          FilterBar,
          {
            activeCount: [query, enabledFilter].filter(Boolean).length,
            onReset: () => {
              setQuery('')
              setEnabledFilter('')
            },
          },
          h('input', {
            className: 'tp-input tp-filter-search',

            value: query,
            onChange: (event: React.ChangeEvent<HTMLInputElement>) => setQuery(event.target.value),
            placeholder: '搜索计划名称、场景或 cron…',
            'aria-label': '搜索压测计划',
          }),
          h(
            Select,
            {
              className: 'tp-select',
              value: enabledFilter,
              onChange: (event: React.ChangeEvent<HTMLSelectElement>) =>
                setEnabledFilter(event.target.value as '' | 'enabled' | 'disabled'),
              'aria-label': '按计划状态筛选',
            },
            h('option', { value: '' }, '全部状态'),
            h('option', { value: 'enabled' }, '已启用'),
            h('option', { value: 'disabled' }, '已停用'),
          ),
        ),
        items.length === 0
          ? h(Empty, {
              text: '暂无压测计划',
              hint: '为常用压测场景配置 cron 定时执行，如每个工作日 9 点运行基线压测。',
              action: h(Button, { onClick: openCreate }, '新建计划'),
            })
          : filteredItems.length === 0
            ? h(Empty, { text: '暂无匹配的压测计划', hint: '请调整搜索词或状态筛选。' })
            : h(
                TableFrame,
                {
                  className: 'tp-table',
                  tableId: 'perf-plans-list',
                  columns: [
                    { label: '编号', width: '10%', align: 'left', compact: true, narrow: 'secondary' },
                    { label: '名称', width: '20%', align: 'left', narrow: 'primary' },
                    { label: '压测场景', width: '18%', align: 'left', narrow: 'secondary' },
                    { label: '执行时间', width: '13%', align: 'left', compact: true, narrow: 'hidden' },
                    { label: '状态', width: '9%', align: 'center', compact: true, narrow: 'badge' },
                    {
                      label: '最近执行',
                      width: '14%',
                      align: 'right',
                      optional: true,
                      compact: true,
                      narrow: 'hidden',
                    },
                    { label: '操作', width: '16%', align: 'center' },
                  ],
                },
                h(
                  'tbody',
                  null,
                  pagedItems.items.map((plan) =>
                    h(
                      'tr',
                      { key: plan.id },
                      h('td', { className: 'tp-mono' }, plan.id),
                      h(
                        'td',
                        null,
                        h(
                          'div',
                          null,
                          h('div', null, plan.name),
                          plan.lastError ? h('div', { className: 'tp-hint tp-text-danger' }, plan.lastError) : null,
                        ),
                      ),
                      h('td', null, h(EntityRef, { id: plan.scenarioId, name: scenarioName(plan.scenarioId) })),
                      h('td', { className: 'tp-mono' }, plan.cron),
                      h(
                        'td',
                        null,
                        plan.enabled
                          ? h('span', { className: 'tp-badge tp-badge-confirmed' }, '已启用')
                          : h('span', { className: 'tp-badge tp-badge-draft' }, '已停用'),
                      ),
                      h(
                        'td',
                        { className: 'tp-hint' },
                        plan.lastRunAt ? nowText(plan.lastRunAt) + (plan.lastRunId ? ' · ' + plan.lastRunId : '') : '—',
                      ),
                      h(
                        'td',
                        { className: 'tp-table-actions' },
                        h(RowActions, {
                          direct: [
                            {
                              label: '立即执行',
                              disabled: busy,
                              onClick: () => {
                                void runNow(plan)
                              },
                            },
                            {
                              label: plan.enabled ? '停用' : '启用',
                              disabled: busy,
                              onClick: () => {
                                void toggle(plan)
                              },
                            },
                          ],
                          overflow: [
                            { label: '编辑', disabled: busy, onClick: () => openEdit(plan) },
                            {
                              label: '删除',
                              danger: true,
                              disabled: busy,
                              onClick: () => {
                                void remove(plan)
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
            Modal,
            {
              title: editingId ? '编辑压测计划' : '新建压测计划',
              description: '执行时间用 5 段 cron（分 时 日 月 周），例如 0 9 * * 1-5 表示工作日 9:00。',
              onClose: () => setShowForm(false),
              footer: h(
                'div',
                { className: 'tp-row tp-flex-end' },
                h(Button, { onClick: () => setShowForm(false) }, '取消'),
                h(
                  Button,
                  {
                    variant: 'primary',
                    disabled: busy,
                    onClick: () => {
                      const form = document.getElementById('tp-perf-plan-form')
                      if (form instanceof HTMLFormElement) form.requestSubmit()
                    },
                  },
                  busy ? '保存中…' : '保存计划',
                ),
              ),
            },
            h(
              'form',
              { id: 'tp-perf-plan-form', className: 'tp-form', noValidate: true, onSubmit: submit },
              h(
                'label',
                null,
                '计划名称',
                h('input', {
                  value: name,
                  className: fieldErrors.name ? 'tp-input-err' : undefined,
                  onChange: (event: React.ChangeEvent<HTMLInputElement>) => {
                    setName(event.target.value)
                    clearFieldError('name')
                  },
                  placeholder: '例如：每日基线压测',
                }),
                fieldErrors.name ? h('div', { className: 'tp-field-err' }, fieldErrors.name) : null,
              ),
              h(
                'label',
                null,
                '压测场景',
                h(
                  Select,
                  {
                    value: scenarioId,
                    className: fieldErrors.scenarioId ? 'tp-input-err' : undefined,
                    onChange: (event: React.ChangeEvent<HTMLSelectElement>) => {
                      setScenarioId(event.target.value)
                      clearFieldError('scenarioId')
                    },
                  },
                  h('option', { value: '' }, '选择压测场景'),
                  scenarioItems.map((scenario) =>
                    h('option', { key: scenario.id, value: scenario.id }, scenario.id + ' · ' + scenario.name),
                  ),
                ),
                fieldErrors.scenarioId ? h('div', { className: 'tp-field-err' }, fieldErrors.scenarioId) : null,
              ),
              h(
                'label',
                null,
                '执行时间（5 段 cron）',
                h('input', {
                  value: cron,
                  className: fieldErrors.cron ? 'tp-input-err' : undefined,
                  onChange: (event: React.ChangeEvent<HTMLInputElement>) => {
                    setCron(event.target.value)
                    clearFieldError('cron')
                  },
                  placeholder: '0 9 * * 1-5',
                }),
                fieldErrors.cron ? h('div', { className: 'tp-field-err' }, fieldErrors.cron) : null,
              ),
              h(
                'label',
                { style: { flexDirection: 'row', alignItems: 'center', gap: 8 } },
                h('input', {
                  type: 'checkbox',
                  checked: enabled,
                  onChange: (event: React.ChangeEvent<HTMLInputElement>) => setEnabled(event.target.checked),
                }),
                '启用计划（插件存活期间按 cron 自动执行）',
              ),
              formError ? h('p', { className: 'tp-error' }, formError) : null,
            ),
          )
        : null,
      report
        ? h(
            Drawer,
            {
              title: '压测报告 · ' + report.planName,
              subtitle: report.runId,
              wide: true,
              backdropDismiss: true,
              onClose: () => setReport(null),
            },
            h('div', { className: 'tp-stack' }, h(PerfResultPanel, { result: report.data, runId: report.runId })),
          )
        : null,
    )
  }

  return { PerfDatasetsPage, PerfPlansPage }
}
