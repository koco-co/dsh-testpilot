/**
 * 接口自动化概览与覆盖率视图。
 */
import type React from 'react'
import type { ClientKit } from '../../kit.js'
import type { ApiItem, EnvItem, RunItem, RunRecord, TrendDay, OverviewData } from './types.js'
import { formatPercent } from '../../../shared/utils.js'

export function createOverviewSection(kit: ClientKit) {
  const {
    h,
    useState,
    call,
    useLoad,
    useAutoRefresh,
    requestPageAction,
    navigateWorkbench,
    nowText,
    isRunActive,
    dayKey,
    buildWeekTrend,
    Badge,
    Button,
    Select,
    Seg,
    NavButton,
    QuickStartGrid,
    PageHead,
    ErrorBanner,
    Empty,
    StatCard,
    RunDrawer,
    TableFrame,
    Pager,
    usePaged,
  } = kit

  function ApiOverviewPage(): JSX.Element {
    const overview = useLoad<OverviewData>(() => call('/tp/api/overview'), [])
    const runs = useLoad<{ items: RunItem[] }>(() => call('/tp/api/runs?limit=100&excludeKind=web,app,perf'), [])
    const apis = useLoad<{ items: ApiItem[] }>(() => call('/tp/api/interfaces'), [])
    const cases = useLoad<{ items: Array<Record<string, any>> }>(() => call('/tp/api/cases?limit=1000'), [])
    const scenarios = useLoad<{ items: Array<Record<string, any>> }>(() => call('/tp/api/scenarios?limit=200'), [])
    const envs = useLoad<{ items: EnvItem[] }>(() => call('/tp/api/environments?scope=api'), [])
    const deps = useLoad<{ nodes?: unknown[]; relations?: unknown[]; mappings?: unknown[] }>(
      () => call('/tp/api/dependencies'),
      [],
    )
    const [progressRunId, setProgressRunId] = useState<string | null>(null)
    const [rangeDays, setRangeDays] = useState(7)
    const [envFilter, setEnvFilter] = useState('')
    const counts = overview.data?.counts
    // 接口自动化概览只统计接口调试与节点流运行，Web / APP / 性能运行归各自模块，避免跨模块串数据。
    const items = (runs.data?.items ?? []).filter(
      (run) => run.kind !== 'app' && run.kind !== 'web' && run.kind !== 'perf',
    )
    const envItems = envs.data?.items ?? []
    // 排队中/执行中还没有最终结果、已取消没有结论，都不参与通过率、趋势与环形图的统计。
    const finished = items.filter((item) => !isRunActive(item.status))
    const allSettled = finished.filter(
      (item) => item.status === 'passed' || item.status === 'failed' || item.status === 'error',
    )
    // 环境下拉只影响执行类指标（趋势 / 分布 / 通过率），接口数量与依赖关系仍是当前总量。
    const scopedSettled = envFilter ? allSettled.filter((item) => item.environmentId === envFilter) : allSettled
    const days: TrendDay[] = buildWeekTrend(scopedSettled, rangeDays)
    const rangeKeys = new Set(days.map((day) => day.key))
    const inRange = (run: RunItem): boolean => rangeKeys.has(dayKey(new Date(run.startedAt)))
    const settled = scopedSettled.filter(inRange)
    const passed = settled.filter((item) => item.status === 'passed').length
    const failed = settled.length - passed
    const passRate = formatPercent(settled.length > 0 ? passed / settled.length : null)
    const trendTotal = days.reduce((sum, day) => sum + day.passed + day.failed, 0)
    const trendMax = Math.max(1, ...days.map((day) => day.passed + day.failed))
    const passRatio = settled.length > 0 ? passed / settled.length : 0
    const failRatio = settled.length > 0 ? failed / settled.length : 0
    const donutRadius = 44
    const donutCircumference = 2 * Math.PI * donutRadius
    const apiMap = new Map((apis.data?.items ?? []).map((api) => [api.id, api]))
    const apiItems = apis.data?.items ?? []
    const caseItems = cases.data?.items ?? []
    const scenarioItems = scenarios.data?.items ?? []
    const singleCases = caseItems.filter((item) => item.kind === 'api' && !item.scenarioId && item.interfaceId)
    const flowCases = caseItems.filter((item) => item.kind === 'api' && !!item.scenarioId)
    const coveredInterfaces = new Set(
      singleCases.map((item) => String(item.interfaceId)).filter((id) => apiMap.has(id)),
    )
    const uncoveredInterfaces = Math.max(0, apiItems.length - coveredInterfaces.size)
    const interfaceCoverage = apiItems.length > 0 ? coveredInterfaces.size / apiItems.length : null
    const danglingLinks =
      singleCases.filter((item) => item.interfaceId && !apiMap.has(String(item.interfaceId))).length +
      flowCases.filter((item) => item.scenarioId && !scenarioItems.some((scn) => scn.id === item.scenarioId)).length
    const scenariosWithCases = new Set(flowCases.map((item) => String(item.scenarioId)))
    const flowCoverage =
      scenarioItems.length > 0
        ? scenarioItems.filter((scn) => scenariosWithCases.has(String(scn.id))).length / scenarioItems.length
        : null
    const moduleCoverage = new Map<string, { total: number; covered: number }>()
    for (const api of apiItems) {
      const key = api.module || '未分组'
      const bucket = moduleCoverage.get(key) ?? { total: 0, covered: 0 }
      bucket.total += 1
      if (coveredInterfaces.has(api.id)) bucket.covered += 1
      moduleCoverage.set(key, bucket)
    }
    const moduleCoverageRows = [...moduleCoverage.entries()]
      .map(([name, bucket]) => ({ name, ...bucket, rate: bucket.total > 0 ? bucket.covered / bucket.total : 0 }))
      .sort((a, b) => b.total - a.total || a.name.localeCompare(b.name))
    const settledMs = settled.reduce((sum, run) => sum + Number(run.response?.ms ?? run.response?.durationMs ?? 0), 0)
    const avgMs = settled.length > 0 ? Math.round(settledMs / settled.length) : null
    const flakyCount = settled.filter((run) => (run as RunRecord & { flaky?: boolean }).flaky === true).length
    const stableRate = settled.length > 0 ? Math.max(0, settled.length - failed - flakyCount) / settled.length : null
    const moduleQuality = new Map<string, { total: number; passed: number; ms: number }>()
    for (const run of settled) {
      if (!run.interfaceId) continue
      const api = apiMap.get(run.interfaceId)
      if (!api) continue
      const key = api.module || '未分组'
      const bucket = moduleQuality.get(key) ?? { total: 0, passed: 0, ms: 0 }
      bucket.total += 1
      if (run.status === 'passed') bucket.passed += 1
      bucket.ms += Number(run.response?.ms ?? 0)
      moduleQuality.set(key, bucket)
    }
    const moduleQualityRows = [...moduleQuality.entries()]
      .map(([name, bucket]) => ({
        name,
        ...bucket,
        rate: bucket.total > 0 ? bucket.passed / bucket.total : 0,
        avgMs: bucket.total > 0 ? Math.round(bucket.ms / bucket.total) : 0,
      }))
      .sort((a, b) => b.total - a.total)
      .slice(0, 8)
    const failureReasonOf = (run: RunItem): string => {
      const raw = [
        run.error ?? '',
        String((run as RunRecord & { errorDetail?: string | null }).errorDetail ?? ''),
        ...(run.steps ?? []).map((step) => step.error ?? ''),
      ].join(' ')
      const status = Number(run.response?.status ?? 0)
      if (/timeout|超时|timed out|abort/i.test(raw)) return '超时'
      if (/assert|断言/i.test(raw)) return '断言失败'
      if (/network|fetch|ECONN|ENOTFOUND|socket|请求失败/i.test(raw)) return '网络错误'
      if (status >= 500) return '服务端 5xx'
      if (status >= 400) return '客户端 4xx'
      return raw.trim() ? '其他错误' : '未分类失败'
    }
    const failureBuckets = new Map<string, number>()
    for (const run of settled) {
      if (run.status !== 'failed' && run.status !== 'error') continue
      const reason = failureReasonOf(run)
      failureBuckets.set(reason, (failureBuckets.get(reason) ?? 0) + 1)
    }
    const failureRows = [...failureBuckets.entries()]
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => b.count - a.count)
    const runName = (run: RunItem): string => {
      const api = run.interfaceId ? apiMap.get(run.interfaceId) : undefined
      if (api) return api.id + ' ' + api.method + ' ' + api.path
      const url = run.request?.url ?? ''
      if (url.startsWith('scenario://')) return run.id + ' 节点流 ' + url.slice('scenario://'.length)
      if (url.startsWith('web://')) return run.id + ' Web 用例 ' + url.slice('web://'.length)
      return url ? (run.id + ' ' + (run.request?.method ?? '') + ' ' + url).trim() : run.id
    }
    const slowBuckets = new Map<string, { total: number; ms: number }>()
    for (const run of settled) {
      const ms = Number(run.response?.ms ?? run.response?.durationMs ?? 0)
      if (!(ms > 0)) continue
      const key = runName(run)
      const bucket = slowBuckets.get(key) ?? { total: 0, ms: 0 }
      bucket.total += 1
      bucket.ms += ms
      slowBuckets.set(key, bucket)
    }
    const slowRows = [...slowBuckets.entries()]
      .map(([name, bucket]) => ({ name, avgMs: Math.round(bucket.ms / bucket.total), count: bucket.total }))
      .sort((a, b) => b.avgMs - a.avgMs)
      .slice(0, 5)
    const flowStatusRows = [
      { name: '已确认', count: scenarioItems.filter((scn) => scn.status === 'confirmed').length, tone: 'pass' },
      { name: '草稿', count: scenarioItems.filter((scn) => scn.status === 'draft').length, tone: 'fail' },
      { name: '已停用', count: scenarioItems.filter((scn) => scn.status === 'deprecated').length, tone: 'muted' },
    ]
    const flowStatusMax = Math.max(1, ...flowStatusRows.map((row) => row.count))
    const activity = items.slice(0, 10)
    const activeRuns = items.filter((item) => isRunActive(item.status))
    const envName = new Map(envItems.map((env) => [env.id, env.name]))
    const envBuckets = new Map<string, { total: number; passed: number; ms: number }>()
    for (const run of allSettled) {
      const envId = run.environmentId ?? ''
      if (!envId) continue
      const bucket = envBuckets.get(envId) ?? { total: 0, passed: 0, ms: 0 }
      bucket.total += 1
      if (run.status === 'passed') bucket.passed += 1
      bucket.ms += Number(run.response?.ms ?? 0)
      envBuckets.set(envId, bucket)
    }
    const envStats = [...envBuckets.entries()]
      .map(([envId, bucket]) => ({
        envId,
        name: envName.get(envId) ?? envId,
        total: bucket.total,
        passRate: formatPercent(bucket.total > 0 ? bucket.passed / bucket.total : null),
        avgMs: bucket.total > 0 ? Math.round(bucket.ms / bucket.total) : 0,
      }))
      .sort((a, b) => b.total - a.total)
    const pagedEnvStats = usePaged(envStats)
    useAutoRefresh(
      items.some((item) => isRunActive(item.status)),
      runs.reload,
      3000,
    )
    const refreshAll = (): void => {
      overview.reload()
      runs.reload()
      apis.reload()
      cases.reload()
      scenarios.reload()
      envs.reload()
      deps.reload()
    }
    const runKindLabel = (run: RunItem): string =>
      run.kind === 'scenario'
        ? '节点流'
        : run.kind === 'web'
          ? 'Web 用例'
          : run.kind === 'app'
            ? 'APP 用例'
            : '接口调试'
    return h(
      'div',
      { className: 'tp-stack' },
      h(ErrorBanner, {
        error: overview.error ?? runs.error ?? apis.error ?? cases.error ?? scenarios.error ?? deps.error,
      }),
      h(PageHead, {
        title: '快速开始',
        moduleId: 'api',
        subtitle: '从常用接口测试步骤快速上手，或在下方查看执行趋势、通过率与环境表现。',
        actions: [
          h(Seg, {
            key: 'range',
            value: String(rangeDays),
            items: [
              { value: '7', label: '近 7 天' },
              { value: '14', label: '近 14 天' },
              { value: '30', label: '近 30 天' },
            ],
            onChange: (value: string) => setRangeDays(Number(value)),
          }),
          h(
            Select,
            {
              key: 'env',
              className: 'tp-select',
              value: envFilter,
              onChange: (event: React.ChangeEvent<HTMLSelectElement>) => setEnvFilter(event.target.value),
              'aria-label': '按测试环境筛选执行指标',
              title: '按测试环境筛选执行次数、通过率与趋势',
            },
            h('option', { value: '' }, '全部测试环境'),
            envItems.map((env) => h('option', { key: env.id, value: env.id }, env.id + ' ' + env.name)),
          ),
          h(
            Button,
            { key: 'refresh', size: 'sm', onClick: refreshAll, title: '重新拉取概览、运行、接口与环境' },
            '刷新',
          ),
        ],
      }),
      h(QuickStartGrid, {
        subtitle: '首次使用，从导入接口文档开始。',
        cards: [
          {
            title: '导入接口文档',
            desc: '上传本地文件或粘贴在线文档地址，由 AI 解析登记。',
            cta: '导入文档',
            onClick: () => requestPageAction('api', 'interfaces', 'api:import'),
          },
          {
            title: '配置测试环境',
            desc: '维护请求基础地址 baseUrl、环境变量与密钥。',
            cta: '配置测试环境',
            onClick: () => navigateWorkbench('api', 'environments'),
          },
          {
            title: '分析接口依赖',
            desc: '查看接口间的响应字段到请求参数传递关系。',
            cta: '解析依赖图谱',
            onClick: () => navigateWorkbench('api', 'dependency-graph'),
          },
          {
            title: '生成测试用例',
            desc: '选择单个接口或跨接口业务流程生成自动化用例。',
            cta: '生成单接口用例',
            extraAction: { label: '场景编排', onClick: () => navigateWorkbench('api', 'cases') },
            onClick: () => navigateWorkbench('api', 'interfaces'),
          },
          {
            title: '查看结果报告',
            desc: '选择环境运行用例，逐步核对断言结果与趋势报告。',
            cta: '运行用例',
            extraAction: { label: '查看测试报告', onClick: () => navigateWorkbench('api', 'reports') },
            onClick: () => navigateWorkbench('api', 'cases'),
          },
        ],
      }),
      h('h2', { className: 'tp-section-heading' }, '资产总览'),
      h(
        'div',
        { className: 'tp-grid' },
        h(StatCard, { label: '接口数量', value: counts ? counts.interfaces : '—', hint: '已登记接口资产' }),
        h(StatCard, { label: '单接口用例', value: singleCases.length, hint: '由接口生成并回链的用例' }),
        h(StatCard, { label: '业务流用例', value: flowCases.length, hint: '按业务流程生成的用例' }),
        h(StatCard, { label: '公共夹具', value: counts ? counts.fixtures : '—' }),
        h(StatCard, { label: '测试套件', value: counts ? counts.suites : '—' }),
        h(StatCard, { label: '执行计划', value: counts ? counts.plans : '—' }),
      ),
      h('h2', { className: 'tp-section-heading' }, '本期执行概况'),
      h(
        'div',
        { className: 'tp-grid' },
        h(StatCard, { label: '执行次数', value: settled.length, hint: '最近 ' + rangeDays + ' 天已结束运行' }),
        h(StatCard, {
          label: '执行通过率',
          value: passRate,
          hint: settled.length > 0 ? '最近 ' + rangeDays + ' 天 ' + settled.length + ' 次运行' : '暂无执行记录',
        }),
        h(StatCard, { label: '失败次数', value: failed, hint: '失败与执行错误' }),
        h(StatCard, {
          label: '平均耗时',
          value: avgMs === null ? '—' : avgMs + 'ms',
          hint: envFilter ? '当前环境筛选生效' : '全部测试环境',
        }),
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
            h('h3', null, '回放执行趋势（' + rangeDays + ' 天）'),
            envFilter ? h('span', { className: 'tp-hint' }, '环境：' + (envName.get(envFilter) ?? envFilter)) : null,
          ),
          runs.loading
            ? h(Empty, { text: '加载中…' })
            : allSettled.length === 0
              ? h(Empty, { text: items.length > 0 ? '排队中/执行中的运行结束后会出现在趋势中' : '暂无回放数据' })
              : trendTotal === 0
                ? h(Empty, { text: '最近 ' + rangeDays + ' 天暂无回放数据' })
                : h(
                    'div',
                    { className: 'tp-chart-body' },
                    h(
                      'div',
                      { className: 'tp-legend' },
                      h(
                        'span',
                        { className: 'tp-legend-item' },
                        h('span', { className: 'tp-legend-dot tp-legend-dot-pass' }),
                        '通过 ' + days.reduce((sum, day) => sum + day.passed, 0),
                      ),
                      h(
                        'span',
                        { className: 'tp-legend-item' },
                        h('span', { className: 'tp-legend-dot tp-legend-dot-fail' }),
                        '失败 ' + days.reduce((sum, day) => sum + day.failed, 0),
                      ),
                    ),
                    h(
                      'div',
                      { className: 'tp-bars' },
                      days.map((day) => {
                        const total = day.passed + day.failed
                        const stackPx = total > 0 ? Math.max(4, Math.round((total / trendMax) * 130)) : 0
                        const passPx = total > 0 ? Math.round((day.passed / total) * stackPx) : 0
                        const failPx = Math.max(0, stackPx - passPx)
                        return h(
                          'div',
                          {
                            key: day.key,
                            className: 'tp-bar-col',
                            title: day.key + '：通过 ' + day.passed + '，失败 ' + day.failed,
                          },
                          h('div', { className: 'tp-bar-total' }, total > 0 ? String(total) : ''),
                          h(
                            'div',
                            { className: 'tp-bar-track' },
                            total > 0
                              ? h(
                                  'div',
                                  { className: 'tp-bar-stack', style: { height: stackPx } },
                                  passPx > 0 ? h('div', { className: 'tp-bar-pass', style: { height: passPx } }) : null,
                                  failPx > 0 ? h('div', { className: 'tp-bar-fail', style: { height: failPx } }) : null,
                                )
                              : null,
                          ),
                          h('div', { className: 'tp-bar-label' }, day.label),
                        )
                      }),
                    ),
                  ),
        ),
        h(
          'div',
          { className: 'tp-panel' },
          h('div', { className: 'tp-panel-head' }, h('h3', null, '回放结果分布')),
          runs.loading
            ? h(Empty, { text: '加载中…' })
            : items.length === 0
              ? h(Empty, { text: '暂无回放数据' })
              : h(
                  'div',
                  { className: 'tp-donut-body' },
                  h(
                    'svg',
                    { width: 132, height: 132, viewBox: '0 0 132 132', role: 'img', 'aria-label': '回放结果分布' },
                    h('circle', {
                      cx: 66,
                      cy: 66,
                      r: donutRadius,
                      fill: 'none',
                      stroke: 'var(--tp-bg-table-head)',
                      strokeWidth: 14,
                    }),
                    failed > 0
                      ? h('circle', {
                          cx: 66,
                          cy: 66,
                          r: donutRadius,
                          fill: 'none',
                          stroke: 'var(--tp-chart-fail)',
                          strokeWidth: 14,
                          strokeDasharray: donutCircumference * failRatio + ' ' + donutCircumference,
                          transform: 'rotate(-90 66 66)',
                        })
                      : null,
                    passed > 0
                      ? h('circle', {
                          cx: 66,
                          cy: 66,
                          r: donutRadius,
                          fill: 'none',
                          stroke: 'var(--tp-chart-pass)',
                          strokeWidth: 14,
                          strokeDasharray: donutCircumference * passRatio + ' ' + donutCircumference,
                          transform: 'rotate(-90 66 66)',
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
                      String(settled.length),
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
                      '已完成回放',
                    ),
                  ),
                  h(
                    'div',
                    { className: 'tp-donut-legend' },
                    h(
                      'span',
                      { className: 'tp-legend-item' },
                      h('span', { className: 'tp-legend-dot tp-legend-dot-pass' }),
                      '通过 ' + passed,
                    ),
                    h(
                      'span',
                      { className: 'tp-legend-item' },
                      h('span', { className: 'tp-legend-dot tp-legend-dot-fail' }),
                      '失败 ' + failed,
                    ),
                    h(
                      'div',
                      { className: 'tp-hint' },
                      '通过率 ' + formatPercent(settled.length > 0 ? passRatio : null),
                    ),
                  ),
                ),
        ),
      ),
      h(
        'div',
        { className: 'tp-chart-grid' },
        h(
          'div',
          { className: 'tp-panel' },
          h('div', { className: 'tp-panel-head' }, h('h3', null, '自动化覆盖率')),
          !cases.data && cases.loading
            ? h(Empty, { text: '加载中…' })
            : h(
                'div',
                { className: 'tp-donut-body' },
                h(
                  'svg',
                  { width: 132, height: 132, viewBox: '0 0 132 132', role: 'img', 'aria-label': '接口自动化覆盖率' },
                  h('circle', {
                    cx: 66,
                    cy: 66,
                    r: donutRadius,
                    fill: 'none',
                    stroke: 'var(--tp-bg-table-head)',
                    strokeWidth: 14,
                  }),
                  interfaceCoverage && interfaceCoverage > 0
                    ? h('circle', {
                        cx: 66,
                        cy: 66,
                        r: donutRadius,
                        fill: 'none',
                        stroke: 'var(--tp-chart-pass)',
                        strokeWidth: 14,
                        strokeDasharray: donutCircumference * interfaceCoverage + ' ' + donutCircumference,
                        transform: 'rotate(-90 66 66)',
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
                    formatPercent(interfaceCoverage),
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
                    '单接口覆盖率',
                  ),
                ),
                h(
                  'div',
                  { className: 'tp-donut-legend' },
                  h(
                    'span',
                    { className: 'tp-legend-item' },
                    h('span', { className: 'tp-legend-dot tp-legend-dot-pass' }),
                    '已生成 ' + coveredInterfaces.size,
                  ),
                  h(
                    'span',
                    { className: 'tp-legend-item' },
                    h('span', { className: 'tp-legend-dot tp-legend-dot-fail' }),
                    '未生成 ' + uncoveredInterfaces,
                  ),
                  h('div', { className: 'tp-hint' }, '关联待核对 ' + danglingLinks),
                  h('div', { className: 'tp-hint' }, '业务流覆盖率 ' + formatPercent(flowCoverage)),
                ),
              ),
          moduleCoverageRows.length > 0
            ? h(
                'div',
                { className: 'tp-progress-body' },
                moduleCoverageRows
                  .slice(0, 8)
                  .map((row) =>
                    h(
                      'div',
                      { key: row.name, className: 'tp-progress-row' },
                      h(
                        'div',
                        { className: 'tp-progress-label' },
                        h('span', null, row.name),
                        h(
                          'span',
                          { className: 'tp-mono' },
                          Math.round(row.rate * 100) + '% · ' + row.covered + '/' + row.total,
                        ),
                      ),
                      h(
                        'div',
                        { className: 'tp-progress' },
                        h('div', { className: 'tp-progress-fill', style: { width: Math.round(row.rate * 100) + '%' } }),
                      ),
                    ),
                  ),
              )
            : h(Empty, { text: '登记接口后展示模块覆盖率。' }),
        ),
        h(
          'div',
          { className: 'tp-panel' },
          h('div', { className: 'tp-panel-head' }, h('h3', null, '失败原因分布')),
          failureRows.length === 0
            ? h(Empty, { text: failed > 0 ? '失败运行未提供可分类的错误信息' : '本周期暂无失败运行' })
            : h(
                'div',
                { className: 'tp-progress-body' },
                failureRows.map((row) =>
                  h(
                    'div',
                    { key: row.name, className: 'tp-progress-row' },
                    h(
                      'div',
                      { className: 'tp-progress-label' },
                      h('span', null, row.name),
                      h(
                        'span',
                        { className: 'tp-mono' },
                        row.count + ' 次 · ' + formatPercent(failed > 0 ? row.count / failed : null),
                      ),
                    ),
                    h(
                      'div',
                      { className: 'tp-progress' },
                      h('div', {
                        className: 'tp-progress-fill',
                        style: { width: Math.round((failed > 0 ? row.count / failed : 0) * 100) + '%' },
                      }),
                    ),
                  ),
                ),
              ),
        ),
      ),
      h(
        'div',
        { className: 'tp-chart-grid' },
        h(
          'div',
          { className: 'tp-panel' },
          h('div', { className: 'tp-panel-head' }, h('h3', null, '模块质量')),
          moduleQualityRows.length === 0
            ? h(Empty, { text: '执行单接口用例后展示各模块通过率与平均耗时。' })
            : h(
                'div',
                { className: 'tp-progress-body' },
                moduleQualityRows.map((row) =>
                  h(
                    'div',
                    { key: row.name, className: 'tp-progress-row' },
                    h(
                      'div',
                      { className: 'tp-progress-label' },
                      h('span', null, row.name),
                      h(
                        'span',
                        { className: 'tp-mono' },
                        formatPercent(row.rate) + ' · ' + row.total + ' 次 · ' + row.avgMs + 'ms',
                      ),
                    ),
                    h(
                      'div',
                      { className: 'tp-progress' },
                      h('div', { className: 'tp-progress-fill', style: { width: Math.round(row.rate * 100) + '%' } }),
                    ),
                  ),
                ),
              ),
        ),
        h(
          'div',
          { className: 'tp-panel' },
          h('div', { className: 'tp-panel-head' }, h('h3', null, '慢用例 TOP5')),
          slowRows.length === 0
            ? h(Empty, { text: '暂无带耗时的完成运行' })
            : h(
                'div',
                { className: 'tp-progress-body' },
                slowRows.map((row, index) => {
                  const maxMs = Math.max(1, ...slowRows.map((item) => item.avgMs))
                  return h(
                    'div',
                    { key: row.name, className: 'tp-progress-row' },
                    h(
                      'div',
                      { className: 'tp-progress-label' },
                      h('span', null, index + 1 + '. ' + row.name),
                      h('span', { className: 'tp-mono' }, row.avgMs + 'ms · ' + row.count + ' 次'),
                    ),
                    h(
                      'div',
                      { className: 'tp-progress' },
                      h('div', {
                        className: 'tp-progress-fill',
                        style: { width: Math.round((row.avgMs / maxMs) * 100) + '%' },
                      }),
                    ),
                  )
                }),
              ),
        ),
      ),
      h(
        'div',
        { className: 'tp-chart-grid' },
        h(
          'div',
          { className: 'tp-panel' },
          h('div', { className: 'tp-panel-head' }, h('h3', null, '稳定性')),
          settled.length === 0
            ? h(Empty, { text: '暂无已结束运行，无法计算稳定率。' })
            : h(
                'div',
                { className: 'tp-progress-body' },
                h(
                  'div',
                  { className: 'tp-progress-row' },
                  h(
                    'div',
                    { className: 'tp-progress-label' },
                    h('span', null, '稳定率（排除失败与波动运行）'),
                    h('span', { className: 'tp-mono' }, formatPercent(stableRate)),
                  ),
                  h(
                    'div',
                    { className: 'tp-progress' },
                    h('div', {
                      className: 'tp-progress-fill',
                      style: { width: Math.round((stableRate ?? 0) * 100) + '%' },
                    }),
                  ),
                ),
                h(
                  'div',
                  { className: 'tp-hint' },
                  '通过 ' + passed + ' · 失败/错误 ' + failed + ' · 波动运行（flaky）' + flakyCount,
                ),
              ),
        ),
        h(
          'div',
          { className: 'tp-panel' },
          h('div', { className: 'tp-panel-head' }, h('h3', null, '业务流状态')),
          h(
            'div',
            { className: 'tp-progress-body' },
            flowStatusRows.map((row) =>
              h(
                'div',
                { key: row.name, className: 'tp-progress-row' },
                h(
                  'div',
                  { className: 'tp-progress-label' },
                  h('span', null, row.name),
                  h('span', { className: 'tp-mono' }, row.count),
                ),
                h(
                  'div',
                  { className: 'tp-progress' },
                  h('div', {
                    className: 'tp-progress-fill',
                    style: { width: Math.round((row.count / flowStatusMax) * 100) + '%' },
                  }),
                ),
              ),
            ),
            h(
              'div',
              { className: 'tp-hint' },
              '业务流 ' +
                scenarioItems.length +
                ' 条 · 业务流用例 ' +
                flowCases.length +
                ' 条 · 已生成用例的业务流 ' +
                scenariosWithCases.size,
            ),
          ),
        ),
      ),
      h(
        'div',
        { className: 'tp-grid' },
        h(
          'div',
          { className: 'tp-panel tp-col-span-full' },
          h(
            'div',
            { className: 'tp-panel-head' },
            h('h3', null, '执行进度（' + activeRuns.length + '）'),
            h(
              'span',
              { className: 'tp-hint' },
              activeRuns.length > 0 ? '运行中每 3 秒自动刷新' : '当前没有进行中的运行',
            ),
          ),
          activeRuns.length === 0
            ? h(Empty, {
                text: '当前没有排队或执行中的运行。',
                hint: '节点流 / Web 用例支持后台执行，结束后会写入运行记录。',
              })
            : h(
                TableFrame,
                {
                  className: 'tp-table',
                  tableId: 'api-overview-active-runs',
                  columns: [
                    { label: '运行', width: '28%', align: 'left', narrow: 'primary' },
                    { label: '执行方式', width: '18%', align: 'center', compact: true, narrow: 'hidden' },
                    { label: '状态', width: '16%', align: 'center', compact: true, narrow: 'badge' },
                    {
                      label: '开始时间',
                      width: '22%',
                      align: 'right',
                      optional: true,
                      compact: true,
                      narrow: 'secondary',
                    },
                    { label: '操作', width: '16%', align: 'center' },
                  ],
                },
                h(
                  'tbody',
                  null,
                  activeRuns.map((run) =>
                    h(
                      'tr',
                      { key: run.id },
                      h('td', null, h('span', { className: 'tp-mono' }, runName(run))),
                      h('td', { className: 'tp-hint' }, runKindLabel(run)),
                      h('td', null, h(Badge, { status: run.status })),
                      h('td', { className: 'tp-hint' }, nowText(run.startedAt)),
                      h(
                        'td',
                        null,
                        h('button', { className: 'tp-btn', onClick: () => setProgressRunId(run.id) }, '查看'),
                      ),
                    ),
                  ),
                ),
              ),
        ),
        h(
          'div',
          { className: 'tp-panel tp-col-span-full' },
          h(
            'div',
            { className: 'tp-panel-head' },
            h('h3', null, '环境表现'),
            h(
              'div',
              { className: 'tp-flex-row tp-gap-2' },
              h('span', { className: 'tp-hint' }, '按最近运行统计，仅包含已结束的接口调试/节点流运行'),
            ),
          ),
          envStats.length === 0
            ? h(Empty, { text: '暂无环境执行数据：选择环境执行一次接口调试。' })
            : h(
                TableFrame,
                {
                  className: 'tp-table tp-env-table',
                  tableId: 'api-overview-env-stats',
                  narrowMode: 'table',
                  columns: [
                    { label: '环境', width: '36%', align: 'left' },
                    { label: '运行次数', width: '20%', align: 'right', compact: true },
                    { label: '通过率', width: '22%', align: 'right', compact: true },
                    { label: '平均耗时', width: '22%', align: 'right', compact: true },
                  ],
                },
                h(
                  'tbody',
                  null,
                  pagedEnvStats.items.map((stat) =>
                    h(
                      'tr',
                      { key: stat.envId },
                      h(
                        'td',
                        null,
                        h(
                          'div',
                          { className: 'tp-env-name-row' },
                          h('span', { className: 'tp-env-name', title: stat.name }, stat.name),
                          stat.envId && stat.envId !== stat.name && stat.name.indexOf(stat.envId) < 0
                            ? h('span', { className: 'tp-hint tp-env-id' }, stat.envId)
                            : null,
                        ),
                      ),
                      h('td', { className: 'tp-mono' }, stat.total),
                      h('td', { className: 'tp-mono' }, stat.passRate),
                      h('td', { className: 'tp-mono' }, stat.avgMs + 'ms'),
                    ),
                  ),
                ),
              ),
          h(Pager, { page: pagedEnvStats.page, total: envStats.length, onPage: pagedEnvStats.setPage }),
        ),
      ),
      h(
        'div',
        { className: 'tp-panel' },
        h(
          'div',
          { className: 'tp-panel-head' },
          h('h3', null, '最近测试活动（' + items.length + '）'),
          h(
            'span',
            { className: 'tp-hint' },
            items.length > 10 ? '共 ' + items.length + ' 条 · 显示最近 10 条' : '共 ' + items.length + ' 条',
          ),
        ),
        items.length === 0
          ? h(Empty, {
              text: '暂无测试活动。',
              hint: '到「接口管理」选择一个接口调试，或到「测试用例」执行节点流。',
              action: h(
                NavButton,
                { moduleId: 'api', pageId: 'interfaces', variant: 'default', size: 'sm' },
                '去接口管理',
              ),
            })
          : h(
              TableFrame,
              {
                className: 'tp-table',
                tableId: 'api-overview-activity',
                narrowMode: 'table',
                columns: [
                  { label: '名称', width: '40%', align: 'left' },
                  { label: '执行方式', width: '20%', align: 'center', compact: true },
                  { label: '结果', width: '16%', align: 'center', compact: true },
                  { label: '开始时间', width: '24%', align: 'right', optional: true, compact: true },
                ],
              },
              h(
                'tbody',
                null,
                activity.map((run) =>
                  h(
                    'tr',
                    { key: run.id },
                    h('td', null, h('span', { className: 'tp-mono' }, runName(run))),
                    h('td', { className: 'tp-hint' }, runKindLabel(run)),
                    h('td', null, h(Badge, { status: run.status })),
                    h('td', { className: 'tp-hint' }, nowText(run.startedAt)),
                  ),
                ),
              ),
            ),
      ),
      progressRunId
        ? h(RunDrawer, {
            runId: progressRunId,
            onClose: () => setProgressRunId(null),
            onRunChange: () => runs.reload(),
          })
        : null,
    )
  }

  return { ApiOverviewPage }
}
