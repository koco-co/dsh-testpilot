/**
 * 接口自动化：接口覆盖率。
 *
 * 统计口径由 Host 聚合接口 `/tp/api/interfaces/coverage` 统一给出，本页只负责展示、筛选与跨页下钻：
 * - 业务流用例覆盖率：被“已生成业务流用例的场景步骤”引用到的接口数 / 已登记接口数；
 * - 单接口用例覆盖率：至少有一条有效单接口用例的接口数 / 已登记接口数；
 * - 执行验证：单接口调试/运行与节点流运行中最新一次已结束结果（可通过验证环境筛选）；
 * - 关联待核对：用例引用了已不存在的接口或业务流（悬空引用）。该项口径视频未明确，先按可回退最小实现展示。
 */
import type React from 'react'
import type { ClientKit } from '../../kit.js'
import type { EnvItem } from './types.js'
import { API_ACTIONS } from './types.js'
import { formatDate, formatPercent } from '../../../shared/utils.js'

interface ValidationInfo {
  status: 'passed' | 'failed' | 'unverified'
  passCount: number
  failCount: number
  lastRunId: string | null
  lastAt: string | null
}

interface CoverageRow {
  id: string
  name: string
  method: string
  path: string
  module: string
  status: string
  generation: 'generated' | 'missing'
  singleCaseCount: number
  flowCovered: boolean
  validation: ValidationInfo
}

interface CoverageSummary {
  total: number
  singleCovered: number
  singleRate: number | null
  missing: number
  flowCovered: number
  flowRate: number | null
  flowUncovered: number
  flowCaseCount: number
  flowScenarioCount: number
  danglingLinks: number
  verifiedCount: number
  failedCount: number
}

interface DanglingLink {
  kind: 'single' | 'flow'
  caseId: string
  title: string
  interfaceId: string | null
  scenarioId: string | null
  reason: string
}

interface CoverageData {
  generatedAt: string
  environmentId: string | null
  summary: CoverageSummary
  interfaces: CoverageRow[]
  modules: Array<{ name: string; total: number; generated: number; verified: number }>
  methods: Array<{ method: string; total: number; generated: number }>
  dangling: DanglingLink[]
}

const INTERFACE_STATUS_LABEL: Record<string, string> = {
  draft: '草稿',
  confirmed: '已确认',
  deprecated: '已废弃',
}

const VALIDATION_META: Record<string, { label: string; className: string }> = {
  passed: { label: '通过', className: 'tp-badge tp-badge-confirmed' },
  failed: { label: '失败', className: 'tp-badge tp-badge-failed' },
  unverified: { label: '未验证', className: 'tp-badge tp-badge-queued' },
}

const GENERATION_META: Record<string, { label: string; className: string }> = {
  generated: { label: '已生成', className: 'tp-badge tp-badge-confirmed' },
  missing: { label: '未生成', className: 'tp-badge tp-badge-draft' },
}

function percentWidth(rate: number | null | undefined): string {
  const safe = Math.min(1, Math.max(0, rate ?? 0))
  return Math.round(safe * 100) + '%'
}

export function createCoverageSection(kit: ClientKit) {
  const { h, useState, call, useLoad, requestPageAction, Button, Select, PageHead, ErrorBanner, Empty, TableFrame } =
    kit

  function ApiCoveragePage(): JSX.Element {
    const envs = useLoad<{ items: EnvItem[] }>(() => call('/tp/api/environments?scope=api'), [])
    const [envId, setEnvId] = useState('')
    const coverage = useLoad<CoverageData>(
      () => call('/tp/api/interfaces/coverage' + (envId ? '?environmentId=' + encodeURIComponent(envId) : '')),
      [envId],
    )

    const [search, setSearch] = useState('')
    const [moduleFilter, setModuleFilter] = useState('')
    const [methodFilter, setMethodFilter] = useState('')
    const [generationFilter, setGenerationFilter] = useState('')
    const [statusFilter, setStatusFilter] = useState('')
    const [validationFilter, setValidationFilter] = useState('')
    const [pendingOnly, setPendingOnly] = useState(false)
    const [flowExpanded, setFlowExpanded] = useState(false)
    const [singleExpanded, setSingleExpanded] = useState(false)

    const data = coverage.data
    const summary = data?.summary
    const allRows = data?.interfaces ?? []
    const moduleRows = data?.modules ?? []
    const methods = data?.methods ?? []
    const dangling = data?.dangling ?? []
    const envItems = envs.data?.items ?? []
    const total = summary?.total ?? 0
    const singleCovered = summary?.singleCovered ?? 0
    const flowCovered = summary?.flowCovered ?? 0
    const flowUncovered = summary?.flowUncovered ?? 0
    const missing = summary?.missing ?? 0
    const pendingCount = summary?.danglingLinks ?? 0
    const singleRate = summary?.singleRate ?? null
    const flowRate = summary?.flowRate ?? null

    const flowUncoveredRows = allRows.filter((row) => !row.flowCovered)
    const singleUncoveredRows = allRows.filter((row) => row.generation === 'missing')

    const keyword = search.trim().toLowerCase()
    const filteredRows = allRows.filter((row) => {
      if (keyword && !(row.name.toLowerCase().includes(keyword) || row.path.toLowerCase().includes(keyword))) {
        return false
      }
      if (moduleFilter && row.module !== moduleFilter) return false
      if (methodFilter && row.method !== methodFilter) return false
      if (generationFilter && row.generation !== generationFilter) return false
      if (statusFilter && row.status !== statusFilter) return false
      if (validationFilter && row.validation.status !== validationFilter) return false
      return true
    })

    const hasFilters = Boolean(
      search.trim() ||
      moduleFilter ||
      methodFilter ||
      generationFilter ||
      statusFilter ||
      validationFilter ||
      pendingOnly,
    )
    const resetFilters = (): void => {
      setSearch('')
      setModuleFilter('')
      setMethodFilter('')
      setGenerationFilter('')
      setStatusFilter('')
      setValidationFilter('')
      setPendingOnly(false)
    }

    const selectGeneration = (value: string): void => {
      setGenerationFilter(value)
      setPendingOnly(false)
    }

    const refresh = (): void => {
      envs.reload()
      coverage.reload()
    }

    const openInterface = (interfaceId: string): void => {
      requestPageAction('api', 'interfaces', 'api:open-interface', { interfaceId })
    }
    const openInterfaceCases = (row: CoverageRow): void => {
      requestPageAction('api', 'cases', API_ACTIONS.filterCases, {
        interfaceId: row.id,
        label: '接口：' + row.name,
      })
    }
    const openCase = (caseId: string): void => {
      requestPageAction('api', 'cases', API_ACTIONS.filterCases, { openId: caseId })
    }

    const activeLegend = pendingOnly
      ? 'pending'
      : generationFilter === 'generated' || generationFilter === 'missing'
        ? generationFilter
        : ''
    const selectLegend = (which: 'generated' | 'missing' | 'pending'): void => {
      if (which === 'pending') {
        setPendingOnly(true)
        setGenerationFilter('')
        setValidationFilter('')
        setStatusFilter('')
        setSearch('')
        setModuleFilter('')
        setMethodFilter('')
        return
      }
      setPendingOnly(false)
      setGenerationFilter(which)
    }

    const donutRadius = 44
    const donutCircumference = 2 * Math.PI * donutRadius
    const generatedRatio = total > 0 ? singleCovered / total : 0
    const missingRatio = total > 0 ? missing / total : 0
    const pendingRatio = total > 0 ? Math.min(Math.max(1 - generatedRatio - missingRatio, 0), pendingCount / total) : 0

    return h(
      'div',
      { className: 'tp-stack' },
      h(ErrorBanner, { error: coverage.error ?? envs.error }),
      h(PageHead, {
        title: '接口覆盖率',
        moduleId: 'api',
        subtitle: '查看业务流与单接口用例对已登记接口的覆盖、各模块覆盖进度和执行验证状态。',
        experimental: true,
        actions: [
          h('span', { key: 'env-label', className: 'tp-hint' }, '验证环境'),
          h(
            Select,
            {
              key: 'env-select',
              value: envId,
              'aria-label': '验证环境',
              onChange: (event: React.ChangeEvent<HTMLSelectElement>) => setEnvId(event.target.value),
            },
            h('option', { key: 'all', value: '' }, '全部测试环境'),
            ...envItems.map((env) => h('option', { key: env.id, value: env.id }, env.name)),
          ),
          h(Button, { key: 'refresh', size: 'sm', onClick: refresh, title: '重新加载覆盖率统计' }, '刷新'),
        ],
      }),
      h(
        'div',
        { className: 'tp-cov-cards' },
        h(
          'div',
          { className: 'tp-panel tp-cov-card' },
          h(
            'div',
            { className: 'tp-cov-card-main' },
            h(
              'div',
              { className: 'tp-cov-card-head' },
              h(
                'div',
                { className: 'tp-cov-card-summary' },
                h('div', { className: 'tp-cov-card-title' }, '业务流用例覆盖率'),
                h('div', { className: 'tp-cov-card-rate' }, formatPercent(flowRate)),
                h('div', { className: 'tp-hint' }, '已覆盖 ' + flowCovered + ' / ' + total),
              ),
              h(
                'div',
                { className: 'tp-cov-card-side' },
                h('span', { className: 'tp-hint' }, '未覆盖接口 ' + flowUncovered + ' 个'),
                flowUncovered > 0
                  ? h(
                      'button',
                      {
                        type: 'button',
                        className: 'tp-link tp-cov-card-link',
                        onClick: () => setFlowExpanded((value) => !value),
                      },
                      flowExpanded ? '收起' : '查看全部',
                    )
                  : null,
              ),
            ),
            h(
              'div',
              { className: 'tp-progress tp-cov-bar' },
              h('div', { className: 'tp-progress-fill', style: { width: percentWidth(flowRate) } }),
            ),
            h(
              'button',
              {
                type: 'button',
                className: 'tp-cov-disclosure',
                'aria-expanded': flowExpanded,
                onClick: () => setFlowExpanded((value) => !value),
              },
              (flowExpanded ? '▾ ' : '▸ ') + '未覆盖接口列表（' + flowUncovered + ' 个）',
            ),
          ),
          flowExpanded
            ? h(
                'div',
                { className: 'tp-cov-uncovered' },
                flowUncoveredRows.length === 0
                  ? h('span', { className: 'tp-hint' }, '暂无未覆盖接口。')
                  : flowUncoveredRows.map((row) =>
                      h(
                        'div',
                        { key: row.id, className: 'tp-cov-unc-row' },
                        h('span', { className: 'tp-cov-unc-name' }, row.name),
                        h('span', { className: 'tp-mono' }, row.method + ' ' + row.path),
                      ),
                    ),
              )
            : null,
        ),
        h(
          'div',
          { className: 'tp-panel tp-cov-card' },
          h(
            'div',
            { className: 'tp-cov-card-main' },
            h(
              'div',
              { className: 'tp-cov-card-head' },
              h(
                'div',
                { className: 'tp-cov-card-summary' },
                h('div', { className: 'tp-cov-card-title' }, '单接口用例覆盖率'),
                h('div', { className: 'tp-cov-card-rate' }, formatPercent(singleRate)),
                h('div', { className: 'tp-hint' }, '已覆盖 ' + singleCovered + ' / ' + total),
              ),
              h(
                'div',
                { className: 'tp-cov-card-side' },
                h('span', { className: 'tp-hint' }, '未覆盖接口 ' + missing + ' 个'),
                missing > 0
                  ? h(
                      'button',
                      {
                        type: 'button',
                        className: 'tp-link tp-cov-card-link',
                        onClick: () => setSingleExpanded((value) => !value),
                      },
                      singleExpanded ? '收起' : '查看全部',
                    )
                  : null,
              ),
            ),
            h(
              'div',
              { className: 'tp-progress tp-cov-bar' },
              h('div', { className: 'tp-progress-fill', style: { width: percentWidth(singleRate) } }),
            ),
            h(
              'button',
              {
                type: 'button',
                className: 'tp-cov-disclosure',
                'aria-expanded': singleExpanded,
                onClick: () => setSingleExpanded((value) => !value),
              },
              (singleExpanded ? '▾ ' : '▸ ') + '未覆盖接口列表（' + missing + ' 个）',
            ),
          ),
          singleExpanded
            ? h(
                'div',
                { className: 'tp-cov-uncovered' },
                singleUncoveredRows.length === 0
                  ? h('span', { className: 'tp-hint' }, '所有已登记接口均已生成单接口用例。')
                  : singleUncoveredRows.map((row) =>
                      h(
                        'div',
                        { key: row.id, className: 'tp-cov-unc-row' },
                        h('span', { className: 'tp-cov-unc-name' }, row.name),
                        h('span', { className: 'tp-mono' }, row.method + ' ' + row.path),
                      ),
                    ),
              )
            : null,
        ),
      ),
      h(
        'div',
        { className: 'tp-chart-grid' },
        h(
          'div',
          { className: 'tp-panel' },
          h(
            'div',
            { className: 'tp-panel-head' },
            h('h3', null, '单接口用例生成情况'),
            h('span', { className: 'tp-hint' }, '点击图例筛选接口'),
          ),
          !data && coverage.loading
            ? h(Empty, { text: '加载中…' })
            : h(
                'div',
                { className: 'tp-donut-body tp-cov-donut-body' },
                h(
                  'svg',
                  {
                    width: 132,
                    height: 132,
                    viewBox: '0 0 132 132',
                    role: 'img',
                    'aria-label':
                      '单接口用例生成情况：已生成 ' +
                      singleCovered +
                      '，未生成 ' +
                      missing +
                      '，关联待核对 ' +
                      pendingCount,
                  },
                  h('circle', {
                    cx: 66,
                    cy: 66,
                    r: donutRadius,
                    fill: 'none',
                    stroke: 'var(--tp-bg-table-head)',
                    strokeWidth: 14,
                  }),
                  generatedRatio > 0
                    ? h('circle', {
                        cx: 66,
                        cy: 66,
                        r: donutRadius,
                        fill: 'none',
                        stroke: 'var(--tp-chart-pass)',
                        strokeWidth: 14,
                        strokeDasharray: donutCircumference * generatedRatio + ' ' + donutCircumference,
                        transform: 'rotate(-90 66 66)',
                      })
                    : null,
                  pendingRatio > 0
                    ? h('circle', {
                        cx: 66,
                        cy: 66,
                        r: donutRadius,
                        fill: 'none',
                        stroke: 'var(--tp-warning-text)',
                        strokeWidth: 14,
                        strokeDasharray: donutCircumference * pendingRatio + ' ' + donutCircumference,
                        transform: 'rotate(' + (-90 + generatedRatio * 360) + ' 66 66)',
                      })
                    : null,
                  h(
                    'text',
                    {
                      x: 66,
                      y: 64,
                      textAnchor: 'middle',
                      fontSize: 'var(--tp-fs-lg)',
                      fontWeight: 600,
                      fill: 'var(--tp-text-primary)',
                    },
                    String(total),
                  ),
                  h(
                    'text',
                    {
                      x: 66,
                      y: 82,
                      textAnchor: 'middle',
                      fontSize: 'var(--tp-fs-sm)',
                      fill: 'var(--tp-text-secondary)',
                    },
                    '登记接口',
                  ),
                ),
                h(
                  'div',
                  { className: 'tp-cov-legend' },
                  h(
                    'button',
                    {
                      type: 'button',
                      className: 'tp-cov-legend-item' + (activeLegend === 'generated' ? ' is-active' : ''),
                      'aria-pressed': activeLegend === 'generated',
                      'aria-label': '筛选已生成接口',
                      onClick: () => selectLegend('generated'),
                    },
                    h('span', { className: 'tp-legend-dot tp-legend-dot-pass' }),
                    h('span', { className: 'tp-cov-legend-label' }, '已生成'),
                    h('span', { className: 'tp-cov-legend-count' }, String(singleCovered)),
                    h(
                      'span',
                      { className: 'tp-cov-legend-pct' },
                      formatPercent(total > 0 ? singleCovered / total : null),
                    ),
                  ),
                  h(
                    'button',
                    {
                      type: 'button',
                      className: 'tp-cov-legend-item' + (activeLegend === 'missing' ? ' is-active' : ''),
                      'aria-pressed': activeLegend === 'missing',
                      'aria-label': '筛选未生成接口',
                      onClick: () => selectLegend('missing'),
                    },
                    h('span', { className: 'tp-legend-dot tp-cov-dot-muted' }),
                    h('span', { className: 'tp-cov-legend-label' }, '未生成'),
                    h('span', { className: 'tp-cov-legend-count' }, String(missing)),
                    h('span', { className: 'tp-cov-legend-pct' }, formatPercent(total > 0 ? missing / total : null)),
                  ),
                  h(
                    'button',
                    {
                      type: 'button',
                      className: 'tp-cov-legend-item' + (activeLegend === 'pending' ? ' is-active' : ''),
                      'aria-pressed': activeLegend === 'pending',
                      'aria-label': '查看关联待核对用例',
                      title: '推测口径：关联待核对暂按引用失效（悬空）的用例数展示',
                      onClick: () => selectLegend('pending'),
                    },
                    h('span', { className: 'tp-legend-dot tp-cov-dot-warn' }),
                    h('span', { className: 'tp-cov-legend-label' }, '关联待核对'),
                    h('span', { className: 'tp-cov-legend-count' }, String(pendingCount)),
                    h(
                      'span',
                      { className: 'tp-cov-legend-pct' },
                      formatPercent(total > 0 ? pendingCount / total : null),
                    ),
                  ),
                  h(
                    'div',
                    { className: 'tp-cov-legend-item tp-cov-legend-total' },
                    h('span', { className: 'tp-cov-legend-blank' }),
                    h('span', { className: 'tp-cov-legend-label' }, '合计'),
                    h('span', { className: 'tp-cov-legend-count' }, String(total)),
                    h('span', { className: 'tp-cov-legend-pct' }, formatPercent(total > 0 ? 1 : null)),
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
            h('h3', null, '各模块接口覆盖'),
            h('span', { className: 'tp-hint' }, '已生成接口 / 全部接口'),
          ),
          !data && coverage.loading
            ? h(Empty, { text: '加载中…' })
            : moduleRows.length === 0
              ? h(Empty, { text: '暂无模块数据。' })
              : h(
                  'div',
                  { className: 'tp-progress-body' },
                  moduleRows.slice(0, 5).map((row) =>
                    h(
                      'div',
                      { key: row.name, className: 'tp-cov-module-row' },
                      h(
                        'div',
                        { className: 'tp-cov-module-info' },
                        h('span', { className: 'tp-cov-module-name' }, row.name),
                        h(
                          'span',
                          { className: 'tp-hint' },
                          '已生成 ' + row.generated + ' / ' + row.total + ' · 验证通过 ' + row.verified,
                        ),
                      ),
                      h(
                        'div',
                        { className: 'tp-cov-module-bar' },
                        h(
                          'div',
                          { className: 'tp-progress' },
                          h('div', {
                            className: 'tp-progress-fill',
                            style: { width: percentWidth(row.total > 0 ? row.generated / row.total : null) },
                          }),
                        ),
                        h(
                          'span',
                          { className: 'tp-cov-module-pct' },
                          formatPercent(row.total > 0 ? row.generated / row.total : null),
                        ),
                      ),
                    ),
                  ),
                  h('div', { className: 'tp-hint' }, '按模块接口数量展示前 5 项，可在列表筛选全部模块。'),
                ),
        ),
      ),
      pendingOnly
        ? h(
            'div',
            { className: 'tp-panel tp-cov-detail' },
            h(
              'div',
              { className: 'tp-panel-head' },
              h('h3', null, '关联待核对用例'),
              h('span', { className: 'tp-hint' }, '共 ' + dangling.length + ' 条'),
            ),
            dangling.length === 0
              ? h(Empty, {
                  text: '暂无关联待核对用例。',
                  hint: '用例引用的接口或业务流仍然有效。',
                })
              : h(
                  'div',
                  { className: 'tp-cov-detail-body' },
                  h(
                    'div',
                    { className: 'tp-hint' },
                    '这些用例引用的接口或业务流已不存在，无法归属到当前覆盖率分母；请核对后重新关联或删除。',
                  ),
                  h(
                    TableFrame,
                    {
                      className: 'tp-table',
                      tableId: 'api-coverage-dangling',
                      columns: [
                        { label: '用例', width: '32%', align: 'left', narrow: 'primary' },
                        { label: '类型', width: '14%', align: 'center', compact: true, narrow: 'hidden' },
                        { label: '关联对象', width: '22%', align: 'left', narrow: 'secondary' },
                        { label: '问题', width: '20%', align: 'left', narrow: 'hidden' },
                        { label: '操作', width: '12%', align: 'center' },
                      ],
                    },
                    h(
                      'tbody',
                      null,
                      dangling.map((item) =>
                        h(
                          'tr',
                          { key: item.kind + ':' + item.caseId },
                          h('td', null, h('div', null, item.title), h('span', { className: 'tp-mono' }, item.caseId)),
                          h('td', null, item.kind === 'single' ? '单接口用例' : '业务流用例'),
                          h('td', { className: 'tp-mono' }, item.interfaceId ?? item.scenarioId ?? '—'),
                          h('td', null, item.reason),
                          h(
                            'td',
                            { className: 'tp-cell-actions' },
                            h(Button, { size: 'sm', onClick: () => openCase(item.caseId) }, '查看用例'),
                          ),
                        ),
                      ),
                    ),
                  ),
                ),
          )
        : h(
            'div',
            { className: 'tp-panel tp-cov-detail' },
            h(
              'div',
              { className: 'tp-panel-head' },
              h('h3', null, '单接口用例覆盖明细'),
              h('span', { className: 'tp-hint' }, filteredRows.length + ' / ' + total + ' 个接口'),
            ),
            h(
              'div',
              { className: 'tp-cov-detail-body' },
              h(
                'details',
                { className: 'tp-cov-methods' },
                h('summary', null, '按请求方法统计'),
                h(
                  'div',
                  { className: 'tp-cov-method-list' },
                  methods.length === 0
                    ? h('span', { className: 'tp-hint' }, '暂无接口数据。')
                    : methods.map((item) =>
                        h(
                          'span',
                          { key: item.method, className: 'tp-cov-method-chip' },
                          h('span', { className: 'tp-mono' }, item.method),
                          ' ' + item.generated + ' / ' + item.total + ' 已生成',
                        ),
                      ),
                ),
              ),
              h(
                'div',
                { className: 'tp-cov-filters' },
                h('input', {
                  className: 'tp-input tp-filter-search',
                  type: 'search',
                  placeholder: '搜索接口名称或路径',
                  'aria-label': '搜索接口名称或路径',
                  value: search,
                  onChange: (event: React.ChangeEvent<HTMLInputElement>) => setSearch(event.target.value),
                }),
                h(
                  Select,
                  {
                    value: moduleFilter,
                    'aria-label': '全部模块',
                    onChange: (event: React.ChangeEvent<HTMLSelectElement>) => setModuleFilter(event.target.value),
                  },
                  h('option', { value: '' }, '全部模块'),
                  ...moduleRows.map((item) => h('option', { key: item.name, value: item.name }, item.name)),
                ),
                h(
                  Select,
                  {
                    value: methodFilter,
                    'aria-label': '全部方法',
                    onChange: (event: React.ChangeEvent<HTMLSelectElement>) => setMethodFilter(event.target.value),
                  },
                  h('option', { value: '' }, '全部方法'),
                  ...methods.map((item) => h('option', { key: item.method, value: item.method }, item.method)),
                ),
                h(
                  Select,
                  {
                    value: generationFilter,
                    'aria-label': '全部生成状态',
                    onChange: (event: React.ChangeEvent<HTMLSelectElement>) => selectGeneration(event.target.value),
                  },
                  h('option', { value: '' }, '全部生成状态'),
                  h('option', { value: 'generated' }, '已生成'),
                  h('option', { value: 'missing' }, '未生成'),
                ),
                h(
                  Select,
                  {
                    value: statusFilter,
                    'aria-label': '全部接口状态',
                    onChange: (event: React.ChangeEvent<HTMLSelectElement>) => setStatusFilter(event.target.value),
                  },
                  h('option', { value: '' }, '全部接口状态'),
                  ...Object.entries(INTERFACE_STATUS_LABEL).map(([value, label]) =>
                    h('option', { key: value, value }, label),
                  ),
                ),
                h(
                  Select,
                  {
                    value: validationFilter,
                    'aria-label': '全部验证状态',
                    onChange: (event: React.ChangeEvent<HTMLSelectElement>) => setValidationFilter(event.target.value),
                  },
                  h('option', { value: '' }, '全部验证状态'),
                  h('option', { value: 'passed' }, '通过'),
                  h('option', { value: 'failed' }, '失败'),
                  h('option', { value: 'unverified' }, '未验证'),
                ),
                h(Button, { size: 'sm', disabled: !hasFilters, onClick: resetFilters }, '重置'),
              ),
              coverage.loading && !data
                ? h(Empty, { text: '加载中…' })
                : coverage.error && !data
                  ? h(Empty, { text: '覆盖率数据加载失败，请点击右上角「刷新」重试。' })
                  : filteredRows.length === 0
                    ? h(Empty, {
                        text: '没有符合筛选条件的接口。',
                        hint: '调整筛选条件或点击「重置」。',
                      })
                    : h(
                        TableFrame,
                        {
                          className: 'tp-table',
                          tableId: 'api-coverage-table',
                          columns: [
                            { label: '接口', width: '28%', align: 'left', narrow: 'primary' },
                            { label: '模块', width: '13%', align: 'left', narrow: 'secondary' },
                            { label: '单接口用例', width: '11%', align: 'center', compact: true, narrow: 'secondary' },
                            { label: '生成状态', width: '11%', align: 'center', compact: true, narrow: 'secondary' },
                            { label: '执行验证', width: '14%', align: 'center', compact: true, narrow: 'secondary' },
                            { label: '操作', width: '23%', align: 'center' },
                          ],
                        },
                        h(
                          'tbody',
                          null,
                          filteredRows.map((row) => {
                            const validationMeta = VALIDATION_META[row.validation.status] ?? VALIDATION_META.unverified
                            const generationMeta = GENERATION_META[row.generation] ?? GENERATION_META.missing
                            const validationTitle =
                              '通过 ' +
                              row.validation.passCount +
                              ' 次 / 失败 ' +
                              row.validation.failCount +
                              ' 次' +
                              (row.validation.lastRunId
                                ? '；最近 ' +
                                  row.validation.lastRunId +
                                  (row.validation.lastAt
                                    ? '（' + formatDate(row.validation.lastAt, { withTime: true }) + '）'
                                    : '')
                                : '')
                            return h(
                              'tr',
                              { key: row.id },
                              h(
                                'td',
                                null,
                                h(
                                  'button',
                                  {
                                    type: 'button',
                                    className: 'tp-link tp-cov-interface-link',
                                    title:
                                      row.name +
                                      ' · ' +
                                      (INTERFACE_STATUS_LABEL[row.status] ?? row.status) +
                                      ' · ' +
                                      row.method +
                                      ' ' +
                                      row.path,
                                    onClick: () => openInterface(row.id),
                                  },
                                  row.name,
                                ),
                                h('div', { className: 'tp-mono tp-cov-path' }, row.method + ' ' + row.path),
                              ),
                              h('td', null, row.module),
                              h(
                                'td',
                                { className: 'tp-cov-count' },
                                row.singleCaseCount > 0 ? row.singleCaseCount + ' 条' : '—',
                              ),
                              h('td', null, h('span', { className: generationMeta.className }, generationMeta.label)),
                              h(
                                'td',
                                null,
                                h(
                                  'span',
                                  { className: validationMeta.className, title: validationTitle },
                                  validationMeta.label,
                                ),
                              ),
                              h(
                                'td',
                                { className: 'tp-cell-actions' },
                                h(Button, { size: 'sm', onClick: () => openInterface(row.id) }, '查看接口'),
                                h(Button, { size: 'sm', onClick: () => openInterfaceCases(row) }, '查看用例'),
                              ),
                            )
                          }),
                        ),
                      ),
            ),
          ),
    )
  }

  return { ApiCoveragePage }
}
