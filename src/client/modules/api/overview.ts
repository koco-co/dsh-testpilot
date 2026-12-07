/**
 * 接口自动化概览与覆盖率视图。
 */
import type React from 'react'
import type { ClientKit } from '../../kit.js'
import type { ApiItem, EnvItem, CaseItem, RunItem, TrendDay, OverviewData } from './types.js'

export function createOverviewSection(kit: ClientKit) {
  const {
    React,
    h,
    useState,
    call,
    useLoad,
    useAutoRefresh,
    requestPageAction,
    navigateWorkbench,
    nowText,
    methodClass,
    isRunActive,
    dayKey,
    buildWeekTrend,
    Badge,
    QaButton,
    QaSelect,
    QaSeg,
    QaNavButton,
    QaQuickLinks,
    QuickStartGrid,
    PageHead,
    ErrorBanner,
    Empty,
    StatCard,
    RunDrawer,
  } = kit

  function ApiOverviewPage(): JSX.Element {
    const overview = useLoad<OverviewData>(() => call('/qa/api/overview'), [])
    const runs = useLoad<{ items: RunItem[] }>(() => call('/qa/api/runs?limit=100'), [])
    const apis = useLoad<{ items: ApiItem[] }>(() => call('/qa/api/interfaces'), [])
    const envs = useLoad<{ items: EnvItem[] }>(() => call('/qa/api/environments'), [])
    const deps = useLoad<{ nodes?: unknown[]; relations?: unknown[]; mappings?: unknown[] }>(() => call('/qa/api/dependencies'), [])
    const [progressRunId, setProgressRunId] = useState<string | null>(null)
    const [rangeDays, setRangeDays] = useState(7)
    const [envFilter, setEnvFilter] = useState('')
    const [showFlow, setShowFlow] = useState(true)
    const [showAllEnvs, setShowAllEnvs] = useState(false)
    const counts = overview.data?.counts
    // 接口自动化概览只统计接口调试与节点流运行，Web / APP 运行归各自模块，避免跨模块串数据。
    const items = (runs.data?.items ?? []).filter((run) => run.kind !== 'app' && run.kind !== 'web')
    const envItems = envs.data?.items ?? []
    // 排队中/执行中还没有最终结果、已取消没有结论，都不参与通过率、趋势与环形图的统计。
    const finished = items.filter((item) => !isRunActive(item.status))
    const allSettled = finished.filter((item) => item.status === 'passed' || item.status === 'failed' || item.status === 'error')
    // 环境下拉只影响执行类指标（趋势 / 分布 / 通过率），接口数量与依赖关系仍是当前总量。
    const scopedSettled = envFilter ? allSettled.filter((item) => item.environmentId === envFilter) : allSettled
    const days: TrendDay[] = buildWeekTrend(scopedSettled, rangeDays)
    const rangeKeys = new Set(days.map((day) => day.key))
    const inRange = (run: RunItem): boolean => rangeKeys.has(dayKey(new Date(run.startedAt)))
    const settled = scopedSettled.filter(inRange)
    const passed = settled.filter((item) => item.status === 'passed').length
    const failed = settled.length - passed
    const passRate = settled.length > 0 ? ((passed / settled.length) * 100).toFixed(1) + '%' : '—'
    const trendTotal = days.reduce((sum, day) => sum + day.passed + day.failed, 0)
    const trendMax = Math.max(1, ...days.map((day) => day.passed + day.failed))
    const passRatio = settled.length > 0 ? passed / settled.length : 0
    const failRatio = settled.length > 0 ? failed / settled.length : 0
    const donutRadius = 44
    const donutCircumference = 2 * Math.PI * donutRadius
    const apiMap = new Map((apis.data?.items ?? []).map((api) => [api.id, api]))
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
        passRate: bucket.total > 0 ? ((bucket.passed / bucket.total) * 100).toFixed(1) + '%' : '—',
        avgMs: bucket.total > 0 ? Math.round(bucket.ms / bucket.total) : 0,
      }))
      .sort((a, b) => b.total - a.total)
    useAutoRefresh(items.some((item) => isRunActive(item.status)), runs.reload, 3000)
    const refreshAll = (): void => {
      overview.reload()
      runs.reload()
      apis.reload()
      envs.reload()
      deps.reload()
    }
    const depCount = deps.data ? ((deps.data.relations ?? []).length || (deps.data.mappings ?? []).length) : null
    const runName = (run: RunItem): string => {
      const api = run.interfaceId ? apiMap.get(run.interfaceId) : undefined
      if (api) return api.id + ' ' + api.method + ' ' + api.path
      const url = run.request?.url ?? ''
      if (url.startsWith('scenario://')) return run.id + ' 节点流 ' + url.slice('scenario://'.length)
      if (url.startsWith('web://')) return run.id + ' Web 用例 ' + url.slice('web://'.length)
      return url ? (run.id + ' ' + (run.request?.method ?? '') + ' ' + url).trim() : run.id
    }
    const runKindLabel = (run: RunItem): string => (run.kind === 'scenario' ? '节点流' : run.kind === 'web' ? 'Web 用例' : run.kind === 'app' ? 'APP 用例' : '接口调试')
    const stepAction = (label: string, onClick: () => void, primary?: boolean): JSX.Element =>
      h(QaButton, { size: 'sm', variant: primary ? 'primary' : 'default', onClick }, label)
    return h(
      'div',
      { className: 'qa-stack' },
      h(ErrorBanner, { error: overview.error ?? runs.error ?? apis.error ?? deps.error }),
      h(PageHead, {
        title: '快速开始',
        subtitle: '从常用接口测试步骤快速上手，或在下方查看执行趋势、通过率与环境表现。',
        actions: [
          h(QaSeg, {
            key: 'range',
            value: String(rangeDays),
            items: [
              { value: '7', label: '近 7 天' },
              { value: '14', label: '近 14 天' },
              { value: '30', label: '近 30 天' },
            ],
            onChange: (value: string) => setRangeDays(Number(value)),
          }),
          h(QaSelect, {
            key: 'env',
            className: 'qa-select',
            value: envFilter,
            onChange: (event: React.ChangeEvent<HTMLSelectElement>) => setEnvFilter(event.target.value),
            'aria-label': '按测试环境筛选执行指标',
            title: '按测试环境筛选执行次数、通过率与趋势',
          }, h('option', { value: '' }, '全部测试环境'), envItems.map((env) => h('option', { key: env.id, value: env.id }, env.id + ' ' + env.name))),
          h(QaButton, { key: 'refresh', size: 'sm', onClick: refreshAll, title: '重新拉取概览、运行、接口与环境' }, '刷新'),
        ],
      }),
      h(QuickStartGrid, {
        subtitle: '首次使用，从导入接口文档开始。',
        cards: [
          { title: '导入接口文档', desc: '上传本地文件或粘贴在线文档地址，由 AI 解析登记。', cta: '导入文档', onClick: () => requestPageAction('api', 'interfaces', 'api:import') },
          { title: '配置测试环境', desc: '维护请求基础地址 baseUrl、环境变量与密钥。', cta: '配置测试环境', onClick: () => navigateWorkbench('api', 'environments') },
          { title: '分析接口依赖', desc: '查看接口间的响应字段到请求参数传递关系。', cta: '解析依赖图谱', onClick: () => navigateWorkbench('api', 'dependency-graph') },
          { title: '生成测试用例', desc: '选择单个接口或跨接口业务流程生成自动化用例。', cta: '生成单接口用例', extraAction: { label: '盘点业务流', onClick: () => navigateWorkbench('api', 'business-flows') }, onClick: () => navigateWorkbench('api', 'interfaces') },
          { title: '查看结果报告', desc: '选择环境运行用例，逐步核对断言结果与趋势报告。', cta: '运行用例', extraAction: { label: '查看测试报告', onClick: () => navigateWorkbench('api', 'reports') }, onClick: () => navigateWorkbench('api', 'cases') },
        ],
      }),
      h('h2', { className: 'qa-section-heading' }, '测试概览'),
      h(
        'div',
        { className: 'qa-grid' },
        h(StatCard, { label: '接口数量', value: counts ? counts.interfaces : '—', hint: '已登记的接口' }),
        h(StatCard, { label: '自动化用例', value: counts ? counts.cases : '—', hint: '已生成的接口/节点流用例' }),
        h(StatCard, { label: '执行次数', value: settled.length, hint: '最近 ' + rangeDays + ' 天已结束运行' }),
        h(StatCard, { label: '执行通过率', value: passRate, hint: settled.length > 0 ? '最近 ' + rangeDays + ' 天 ' + settled.length + ' 次运行' : '暂无执行记录' }),
      ),
      h(
        'div',
        { className: 'qa-chart-grid' },
        h(
          'div',
          { className: 'qa-panel' },
          h('div', { className: 'qa-panel-head' }, h('h3', null, '回放执行趋势（' + rangeDays + ' 天）'), h('span', { className: 'qa-hint' }, envFilter ? '环境：' + (envName.get(envFilter) ?? envFilter) : '全部环境 · 按开始日期统计')),
          runs.loading
            ? h(Empty, { text: '加载中…' })
            : allSettled.length === 0
              ? h(Empty, { text: items.length > 0 ? '排队中/执行中的运行结束后会出现在趋势中' : '暂无回放数据' })
              : trendTotal === 0
                ? h(Empty, { text: '最近 ' + rangeDays + ' 天暂无回放数据' })
                : h(
                  'div',
                  { className: 'qa-chart-body' },
                  h(
                    'div',
                    { className: 'qa-legend' },
                    h('span', { className: 'qa-legend-item' }, h('span', { className: 'qa-legend-dot qa-legend-dot-pass' }), '通过 ' + days.reduce((sum, day) => sum + day.passed, 0)),
                    h('span', { className: 'qa-legend-item' }, h('span', { className: 'qa-legend-dot qa-legend-dot-fail' }), '失败 ' + days.reduce((sum, day) => sum + day.failed, 0)),
                  ),
                  h(
                    'div',
                    { className: 'qa-bars' },
                    days.map((day) => {
                      const total = day.passed + day.failed
                      const stackPx = total > 0 ? Math.max(4, Math.round((total / trendMax) * 130)) : 0
                      const passPx = total > 0 ? Math.round((day.passed / total) * stackPx) : 0
                      const failPx = Math.max(0, stackPx - passPx)
                      return h(
                        'div',
                        { key: day.key, className: 'qa-bar-col', title: day.key + '：通过 ' + day.passed + '，失败 ' + day.failed },
                        h('div', { className: 'qa-bar-total' }, total > 0 ? String(total) : ''),
                        h(
                          'div',
                          { className: 'qa-bar-track' },
                          total > 0
                            ? h(
                                'div',
                                { className: 'qa-bar-stack', style: { height: stackPx } },
                                passPx > 0 ? h('div', { className: 'qa-bar-pass', style: { height: passPx } }) : null,
                                failPx > 0 ? h('div', { className: 'qa-bar-fail', style: { height: failPx } }) : null,
                              )
                            : null,
                        ),
                        h('div', { className: 'qa-bar-label' }, day.label),
                      )
                    }),
                  ),
                ),
        ),
        h(
          'div',
          { className: 'qa-panel' },
          h('div', { className: 'qa-panel-head' }, h('h3', null, '回放结果分布'), h('span', { className: 'qa-hint' }, '通过率 = 通过 ÷ (通过+失败)')),
          runs.loading
            ? h(Empty, { text: '加载中…' })
            : items.length === 0
              ? h(Empty, { text: '暂无回放数据' })
              : h(
                  'div',
                  { className: 'qa-donut-body' },
                  h(
                    'svg',
                    { width: 132, height: 132, viewBox: '0 0 132 132', role: 'img', 'aria-label': '回放结果分布' },
                    h('circle', { cx: 66, cy: 66, r: donutRadius, fill: 'none', stroke: '#eef0f3', strokeWidth: 14 }),
                    failed > 0
                      ? h('circle', {
                          cx: 66,
                          cy: 66,
                          r: donutRadius,
                          fill: 'none',
                          stroke: '#ef4444',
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
                          stroke: '#34a86b',
                          strokeWidth: 14,
                          strokeDasharray: donutCircumference * passRatio + ' ' + donutCircumference,
                          transform: 'rotate(-90 66 66)',
                        })
                      : null,
                    h('text', { x: 66, y: 64, textAnchor: 'middle', fontSize: 22, fontWeight: 600, fill: '#1f2328' }, String(settled.length)),
                    h('text', { x: 66, y: 82, textAnchor: 'middle', fontSize: 11, fill: '#6b7280' }, '已完成回放'),
                  ),
                  h(
                    'div',
                    { className: 'qa-donut-legend' },
                    h('span', { className: 'qa-legend-item' }, h('span', { className: 'qa-legend-dot qa-legend-dot-pass' }), '通过 ' + passed),
                    h('span', { className: 'qa-legend-item' }, h('span', { className: 'qa-legend-dot qa-legend-dot-fail' }), '失败 ' + failed),
                    h('div', { className: 'qa-hint' }, '通过率 ' + (passRatio * 100).toFixed(1) + '%'),
                  ),
                ),
        ),
      ),
      h(
        'div',
        { className: 'qa-grid' },
        h(
          'div',
          { className: 'qa-panel', style: { gridColumn: '1 / -1' } },
          h(
            'div',
            { className: 'qa-panel-head' },
            h('h3', null, '执行进度（' + activeRuns.length + '）'),
            h('span', { className: 'qa-hint' }, activeRuns.length > 0 ? '运行中每 3 秒自动刷新' : '当前没有进行中的运行'),
          ),
          activeRuns.length === 0
            ? h(Empty, { text: '当前没有排队或执行中的运行。', hint: '节点流 / Web 用例支持后台执行，结束后会写入运行记录。' })
            : h(
                'table',
                { className: 'qa-table' },
                h('thead', null, h('tr', null, h('th', null, '运行'), h('th', null, '执行方式'), h('th', null, '状态'), h('th', null, '开始时间'), h('th', null, '操作'))),
                h(
                  'tbody',
                  null,
                  activeRuns.map((run) =>
                    h(
                      'tr',
                      { key: run.id },
                      h('td', null, h('span', { className: 'qa-mono' }, runName(run))),
                      h('td', { className: 'qa-hint' }, runKindLabel(run)),
                      h('td', null, h(Badge, { status: run.status })),
                      h('td', { className: 'qa-hint' }, nowText(run.startedAt)),
                      h('td', null, h('button', { className: 'qa-btn', onClick: () => setProgressRunId(run.id) }, '查看')),
                    ),
                  ),
                ),
              ),
        ),
        h(
          'div',
          { className: 'qa-panel', style: { gridColumn: '1 / -1' } },
          h(
            'div',
            { className: 'qa-panel-head' },
            h('h3', null, '环境表现'),
            h(
              'div',
              { className: 'qa-row', style: { gap: 8, alignItems: 'center' } },
              h('span', { className: 'qa-hint' }, '按最近运行统计，仅包含已结束的接口调试/节点流运行'),
              envStats.length > 6
                ? h(QaButton, { size: 'sm', onClick: () => setShowAllEnvs((v) => !v) }, showAllEnvs ? '收起' : `查看全部 (${envStats.length})`)
                : null,
            ),
          ),
          envStats.length === 0
            ? h(Empty, { text: '暂无环境执行数据：选择环境执行一次接口调试。' })
            : h(
                'table',
                { className: 'qa-table' },
                h('thead', null, h('tr', null, h('th', null, '环境'), h('th', null, '运行次数'), h('th', null, '通过率'), h('th', null, '平均耗时'))),
                h(
                  'tbody',
                  null,
                  (showAllEnvs ? envStats : envStats.slice(0, 6)).map((stat) =>
                    h(
                      'tr',
                      { key: stat.envId },
                      h(
                        'td',
                        null,
                        h('span', null, stat.name),
                        stat.envId && stat.envId !== stat.name && stat.name.indexOf(stat.envId) < 0
                          ? h('span', { className: 'qa-hint', style: { marginLeft: 6 } }, stat.envId)
                          : null,
                      ),
                      h('td', { className: 'qa-mono' }, stat.total),
                      h('td', { className: 'qa-mono' }, stat.passRate),
                      h('td', { className: 'qa-mono' }, stat.avgMs + 'ms'),
                    ),
                  ),
                ),
              ),
        ),
      ),
      h(
        'div',
        { className: 'qa-panel' },
        h(
          'div',
          { className: 'qa-panel-head' },
          h('h3', null, '最近测试活动（' + items.length + '）'),
          h('span', { className: 'qa-hint' }, items.length > 10 ? '共 ' + items.length + ' 条 · 显示最近 10 条' : '共 ' + items.length + ' 条'),
        ),
        items.length === 0
          ? h(Empty, {
              text: '暂无测试活动。',
              hint: '到「接口管理」选择一个接口调试，或到「测试用例」执行节点流。',
              action: h(QaNavButton, { moduleId: 'api', pageId: 'interfaces', variant: 'primary', size: 'sm' }, '去接口管理'),
            })
          : h(
              'table',
              { className: 'qa-table' },
              h('thead', null, h('tr', null, h('th', null, '名称'), h('th', null, '执行方式'), h('th', null, '结果'), h('th', null, '开始时间'))),
              h(
                'tbody',
                null,
                activity.map((run) =>
                  h(
                    'tr',
                    { key: run.id },
                    h('td', null, h('span', { className: 'qa-mono' }, runName(run))),
                    h('td', { className: 'qa-hint' }, runKindLabel(run)),
                    h('td', null, h(Badge, { status: run.status })),
                    h('td', { className: 'qa-hint' }, nowText(run.startedAt)),
                  ),
                ),
              ),
            ),
      ),
      progressRunId ? h(RunDrawer, { runId: progressRunId, onClose: () => setProgressRunId(null), onRunChange: () => runs.reload() }) : null,
    )
  }

  /** 接口覆盖率：按「已执行接口 / 接口总数」统计，附模块明细与待补清单（只读派生指标）。 */
  function CoveragePage(): JSX.Element {
    const apis = useLoad<{ items: ApiItem[] }>(() => call('/qa/api/interfaces'), [])
    const runs = useLoad<{ items: RunItem[] }>(() => call('/qa/api/runs?limit=100'), [])
    const cases = useLoad<{ items: CaseItem[] }>(() => call('/qa/api/cases'), [])
    const apiItems = apis.data?.items ?? []
    const runItems = (runs.data?.items ?? []).filter((item) => !isRunActive(item.status))
    const caseItems = cases.data?.items ?? []
    const executed = new Set(runItems.map((item) => item.interfaceId).filter((id): id is string => Boolean(id)))
    const caseCount = new Map<string, number>()
    for (const item of caseItems) {
      if (!item.interfaceId) continue
      caseCount.set(item.interfaceId, (caseCount.get(item.interfaceId) ?? 0) + 1)
    }
    const covered = apiItems.filter((item) => executed.has(item.id))
    const total = apiItems.length
    const rate = total > 0 ? covered.length / total : 0
    const moduleRows = [...new Set(apiItems.map((item) => item.module || '默认'))]
      .map((module) => {
        const list = apiItems.filter((item) => (item.module || '默认') === module)
        const hit = list.filter((item) => executed.has(item.id))
        return {
          module,
          total: list.length,
          covered: hit.length,
          rate: list.length > 0 ? hit.length / list.length : 0,
          cases: list.reduce((sum, item) => sum + (caseCount.get(item.id) ?? 0), 0),
        }
      })
      .sort((a, b) => b.total - a.total)
    const uncovered = apiItems.filter((item) => !executed.has(item.id)).slice(0, 20)
    const donutRadius = 44
    const donutCircumference = 2 * Math.PI * donutRadius
    return h(
      'div',
      { className: 'qa-stack' },
      h(ErrorBanner, { error: apis.error ?? runs.error ?? cases.error }),
      h(
        'div',
        { className: 'qa-grid' },
        h(StatCard, { label: '接口总数', value: total, hint: '已登记的接口' }),
        h(StatCard, { label: '已执行接口', value: covered.length, hint: '最近运行出现过' }),
        h(StatCard, { label: '接口覆盖率', value: total > 0 ? `${(rate * 100).toFixed(1)}%` : '—', hint: '已执行 / 总数' }),
        h(StatCard, { label: '待补接口', value: total - covered.length, hint: '还没有执行记录' }),
      ),
      h(QaQuickLinks, {
        hint: '覆盖率靠执行记录累积：导入接口后先在「接口管理」调试一次，或生成用例后批量回放。',
        links: [
          { label: '去接口管理', moduleId: 'api', pageId: 'interfaces' },
          { label: '去测试用例', moduleId: 'api', pageId: 'cases' },
          { label: '看测试报告', moduleId: 'api', pageId: 'reports' },
        ],
      }),
      h(
        'div',
        { className: 'qa-chart-grid' },
        h(
          'div',
          { className: 'qa-panel' },
          h('div', { className: 'qa-panel-head' }, h('h3', null, '覆盖分布'), h('span', { className: 'qa-hint' }, '按接口执行记录统计')),
          apis.loading
            ? h(Empty, { text: '加载中…' })
            : total === 0
              ? h(Empty, { text: '还没有登记接口：先在「接口管理」导入 OpenAPI 文档。' })
              : h(
                  'div',
                  { className: 'qa-chart-body' },
                  h(
                    'div',
                    { className: 'qa-donut-body' },
                    h(
                      'svg',
                      { width: 140, height: 140, viewBox: '0 0 120 120', role: 'img', 'aria-label': '接口覆盖率' },
                      h('circle', { cx: 60, cy: 60, r: donutRadius, fill: 'none', strokeWidth: 14, style: { stroke: 'var(--dsw-alias-border-l1,#e9e9e9)' } }),
                      h('circle', {
                        cx: 60,
                        cy: 60,
                        r: donutRadius,
                        fill: 'none',
                        style: { stroke: 'var(--qa-success-text)' },
                        strokeWidth: 14,
                        strokeLinecap: 'round',
                        strokeDasharray: `${(rate * donutCircumference).toFixed(2)} ${(donutCircumference * (1 - rate)).toFixed(2)}`,
                        transform: 'rotate(-90 60 60)',
                      }),
                      h('text', { x: 60, y: 57, textAnchor: 'middle', fontSize: 20, fontWeight: 600, style: { fill: 'var(--dsw-alias-label-primary,#161616)' } }, `${(rate * 100).toFixed(1)}%`),
                      h('text', { x: 60, y: 76, textAnchor: 'middle', fontSize: 11, style: { fill: 'var(--dsw-alias-label-secondary,#70696b)' } }, `${covered.length} / ${total}`),
                    ),
                    h(
                      'div',
                      { className: 'qa-donut-legend' },
                      h('span', { className: 'qa-legend-item' }, h('span', { className: 'qa-legend-dot qa-legend-dot-pass' }), `已覆盖 ${covered.length}`),
                      h('span', { className: 'qa-legend-item' }, h('span', { className: 'qa-legend-dot qa-legend-dot-idle' }), `未覆盖 ${total - covered.length}`),
                    ),
                  ),
                  h('div', { className: 'qa-hint' }, '覆盖口径：至少一次已结束运行（调试/节点流/Web）关联到该接口；只读推断，不写数据。'),
                ),
        ),
        h(
          'div',
          { className: 'qa-panel', style: { gridColumn: '1 / -1' } },
          h('div', { className: 'qa-panel-head' }, h('h3', null, '模块覆盖'), h('span', { className: 'qa-hint' }, '按接口所属模块聚合')),
          moduleRows.length === 0
            ? h(Empty, { text: '暂无模块数据。' })
            : h(
                'table',
                { className: 'qa-table' },
                h('thead', null, h('tr', null, h('th', null, '模块'), h('th', null, '接口数'), h('th', null, '已覆盖'), h('th', null, '覆盖率'), h('th', null, '接口用例数'))),
                h(
                  'tbody',
                  null,
                  moduleRows.map((row) =>
                    h(
                      'tr',
                      { key: row.module },
                      h('td', null, row.module),
                      h('td', { className: 'qa-mono' }, row.total),
                      h('td', { className: 'qa-mono' }, row.covered),
                      h('td', { className: 'qa-mono' }, `${(row.rate * 100).toFixed(1)}%`),
                      h('td', { className: 'qa-mono' }, row.cases),
                    ),
                  ),
                ),
              ),
        ),
      ),
      h(
        'div',
        { className: 'qa-panel' },
        h(
          'div',
          { className: 'qa-panel-head' },
          h('h3', null, `待补接口（${Math.max(0, total - covered.length)}）`),
          h('span', { className: 'qa-hint' }, '还没有执行记录的接口，按登记顺序展示前 20 条'),
        ),
        uncovered.length === 0
          ? h(Empty, { text: total === 0 ? '先登记接口。' : '所有接口都已有执行记录。' })
          : h(
              'table',
              { className: 'qa-table' },
              h('thead', null, h('tr', null, h('th', null, '接口'), h('th', null, '方法'), h('th', null, '路径'), h('th', null, '模块'), h('th', null, '状态'))),
              h(
                'tbody',
                null,
                uncovered.map((item) =>
                  h(
                    'tr',
                    { key: item.id },
                    h('td', null, h('span', { className: 'qa-mono' }, item.id), h('span', { className: 'qa-hint', style: { display: 'block', marginTop: 2, wordBreak: 'break-all' } }, item.name)),
                    h('td', null, h('span', { className: `qa-method qa-method-${methodClass(item.method)}` }, item.method)),
                    h('td', { className: 'qa-hint' }, item.path),
                    h('td', { className: 'qa-hint' }, item.module),
                    h('td', null, h(Badge, { status: item.status })),
                  ),
                ),
              ),
            ),
      ),
    )
  }

  return { ApiOverviewPage, CoveragePage }
}
