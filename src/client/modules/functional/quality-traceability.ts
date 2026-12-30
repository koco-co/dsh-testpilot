/**
 * 覆盖审计、需求覆盖与追溯矩阵视图（由 quality.ts 按职责拆分）。
 */
import type React from 'react'
import type { ClientKit } from '../../kit.js'
import {
  FUNCTIONAL_ACTIONS,
  type BusinessRuleItem,
  type CaseItem,
  type FunctionModuleItem,
  type TpItem,
} from './types.js'
import { formatPercent } from '../../../shared/utils.js'

export function createQualityTraceabilitySection(kit: ClientKit) {
  const {
    h,
    call,
    useLoad,
    usePageMemory,
    requestPageAction,
    startTestModeAiTask,
    buildCoverageGapAiTask,
    Badge,
    Select,
    Seg,
    FilterBar,
    RowActions,
    EntityRef,
    NavButton,
    QuickLinks,
    ErrorBanner,
    Empty,
    StatCard,
    TableFrame,
    Pager,
    usePaged,
  } = kit

  function CoverageAuditPage(): JSX.Element {
    const modules = useLoad<{ items: FunctionModuleItem[] }>(() => call('/tp/api/function-modules'), [])
    const rules = useLoad<{ items: BusinessRuleItem[] }>(() => call('/tp/api/business-rules'), [])
    const testpoints = useLoad<{ items: TpItem[] }>(() => call('/tp/api/testpoints'), [])
    const cases = useLoad<{ items: CaseItem[] }>(() => call('/tp/api/cases'), [])
    const moduleItems = modules.data?.items ?? []
    const ruleItems = rules.data?.items ?? []
    const tpItems = testpoints.data?.items ?? []
    const caseItems = cases.data?.items ?? []
    const ruleByModule = new Map<string, number>()
    for (const rule of ruleItems)
      if (rule.moduleId) ruleByModule.set(rule.moduleId, (ruleByModule.get(rule.moduleId) ?? 0) + 1)
    const caseByModule = new Map<string, CaseItem[]>()
    for (const item of caseItems) {
      if (!item.moduleId) continue
      caseByModule.set(item.moduleId, [...(caseByModule.get(item.moduleId) ?? []), item])
    }
    const rulesWithoutCase = ruleItems.filter((rule) => {
      const moduleCases = rule.moduleId ? (caseByModule.get(rule.moduleId) ?? []) : []
      return moduleCases.length === 0
    })
    const pendingCases = caseItems.filter((item) => item.status === 'draft')
    return h(
      'div',
      { className: 'tp-stack' },
      h(ErrorBanner, { error: modules.error ?? rules.error ?? testpoints.error ?? cases.error }),
      h(QuickLinks, {
        hint: '审计只读：缺口按模块汇总，补规则/测试点/用例请到对应页面。',
        links: [
          { label: '去功能模块', moduleId: 'testsuite', pageId: 'function-modules' },
          { label: '去业务规则', moduleId: 'testsuite', pageId: 'business-rules' },
          { label: '去测试点', moduleId: 'testsuite', pageId: 'testpoints' },
          { label: '去测试用例', moduleId: 'testsuite', pageId: 'cases' },
        ],
      }),
      h(
        'div',
        { className: 'tp-grid' },
        h(StatCard, { label: '业务规则', value: ruleItems.length }),
        h(StatCard, { label: '测试点', value: tpItems.length }),
        h(StatCard, { label: '测试用例', value: caseItems.length }),
        h(StatCard, { label: '草稿用例', value: pendingCases.length }),
      ),
      h(
        'div',
        { className: 'tp-panel' },
        h('div', { className: 'tp-panel-head' }, h('h3', null, '模块覆盖')),
        moduleItems.length === 0
          ? h(Empty, { text: '暂无功能模块' })
          : h(
              TableFrame,
              {
                className: 'tp-table',
                tableId: 'functional-coverage-modules',
                // 覆盖审计只有四列，且每列都参与缺口判断，窄屏下不折叠。
                noFold: true,
                narrowMode: 'table',
                columns: [
                  { label: '功能模块', width: '44%', align: 'left' },
                  { label: '业务规则', width: '18%', align: 'right', compact: true },
                  { label: '测试用例', width: '18%', align: 'right', compact: true },
                  { label: '覆盖状态', width: '20%', align: 'center', compact: true },
                ],
              },
              h(
                'tbody',
                null,
                moduleItems.map((mod) => {
                  const ruleCount = ruleByModule.get(mod.id) ?? 0
                  const moduleCases = caseByModule.get(mod.id) ?? []
                  const state = ruleCount === 0 ? '待补规则' : moduleCases.length === 0 ? '待补用例' : '已覆盖'
                  return h(
                    'tr',
                    { key: mod.id },
                    h(
                      'td',
                      null,
                      h('span', { className: 'tp-mono' }, mod.id),
                      h('span', { className: 'tp-hint tp-ml-1' }, mod.name),
                    ),
                    h('td', { className: 'tp-mono' }, ruleCount),
                    h('td', { className: 'tp-mono' }, moduleCases.length),
                    h(
                      'td',
                      null,
                      h(
                        'span',
                        { className: state === '已覆盖' ? 'tp-pill tp-pill-green' : 'tp-pill tp-pill-amber' },
                        state,
                      ),
                    ),
                  )
                }),
              ),
            ),
      ),
      h(
        'div',
        { className: 'tp-panel' },
        h('div', { className: 'tp-panel-head' }, h('h3', null, `缺口清单（${rulesWithoutCase.length}）`)),
        ruleItems.length === 0
          ? h(Empty, {
              text: '暂无业务规则',
              hint: '先新建或整理业务规则，系统将自动计算覆盖缺口。',
              action: h(NavButton, { moduleId: 'testsuite', pageId: 'business-rules', size: 'sm' }, '去业务规则'),
            })
          : rulesWithoutCase.length === 0
            ? h(
                'div',
                { className: 'tp-positive-state' },
                h('span', { className: 'tp-pill tp-pill-green' }, '无缺口'),
                h(
                  'span',
                  { className: 'tp-hint' },
                  '当前所有业务规则都有用例覆盖；新增规则或调整用例后这里会自动更新。',
                ),
              )
            : h(
                TableFrame,
                {
                  className: 'tp-table',
                  tableId: 'functional-coverage-gaps',
                  narrowMode: 'table',
                  columns: [
                    { label: '规则', width: '58%', align: 'left' },
                    { label: '功能模块', width: '24%', align: 'left', compact: true },
                    { label: '状态', width: '18%', align: 'center', compact: true },
                  ],
                },
                h(
                  'tbody',
                  null,
                  rulesWithoutCase
                    .slice(0, 20)
                    .map((rule) =>
                      h(
                        'tr',
                        { key: rule.id },
                        h(
                          'td',
                          null,
                          h('span', { className: 'tp-mono' }, rule.id),
                          h('span', { className: 'tp-hint tp-ml-1' }, rule.title),
                        ),
                        h('td', { className: 'tp-mono' }, rule.moduleId ?? '—'),
                        h('td', null, h(Badge, { status: rule.status })),
                      ),
                    ),
                ),
              ),
      ),
    )
  }

  /** 数据与知识库：展示已导入的项目文档（只读索引）。 */
  function RequirementCoveragePage(): JSX.Element {
    const data = useLoad<{
      summary: {
        docs: number
        docsWithTestPoints: number
        rules: number
        coveredRules: number
        rulesWithCases?: number
        testPoints: number
        coveredTestPoints: number
        cases: number
      }
      modules: Array<{
        moduleId: string
        name: string
        rules: number
        testPoints: number
        coveredTestPoints: number
        cases: number
        confirmedCases: number
      }>
    }>(() => call('/tp/api/coverage/requirements'), [])
    const summary = data.data?.summary
    const percent = (current: number, total: number): string => formatPercent(total > 0 ? current / total : null)
    return h(
      'div',
      { className: 'tp-stack' },
      h(ErrorBanner, { error: data.error }),
      summary
        ? h(
            'div',
            { className: 'tp-grid' },
            h(StatCard, { label: '文档覆盖', value: `${summary.docsWithTestPoints}/${summary.docs}` }),
            h(StatCard, { label: '规则已拆测试点', value: `${summary.coveredRules}/${summary.rules}` }),
            h(StatCard, { label: '规则已覆盖用例', value: `${summary.rulesWithCases ?? 0}/${summary.rules}` }),
            h(StatCard, { label: '测试点覆盖', value: `${summary.coveredTestPoints}/${summary.testPoints}` }),
            h(StatCard, { label: '用例总数', value: summary.cases }),
          )
        : null,
      h(QuickLinks, {
        hint: '覆盖率为只读派生：通过给业务规则/测试点补测试用例提升。',
        links: [
          { label: '去功能模块', moduleId: 'testsuite', pageId: 'function-modules' },
          { label: '去测试点', moduleId: 'testsuite', pageId: 'testpoints' },
          { label: '去测试用例', moduleId: 'testsuite', pageId: 'cases' },
        ],
      }),
      h(
        'div',
        { className: 'tp-panel' },
        h(
          'div',
          { className: 'tp-panel-head' },
          h('h3', null, '模块覆盖明细'),
          h(
            'div',
            { className: 'tp-toolbar-actions' },
            h(
              'button',
              {
                type: 'button',
                className: 'tp-btn tp-btn-primary tp-btn-sm',
                onClick: () => {
                  const gaps = (data.data?.modules ?? [])
                    .filter((m) => m.rules === 0 || m.testPoints === 0 || m.coveredTestPoints < m.testPoints)
                    .map(
                      (m) =>
                        `${m.moduleId} ${m.name}（规则 ${m.rules}，测试点 ${m.coveredTestPoints}/${m.testPoints}，用例 ${m.cases}）`,
                    )
                  void startTestModeAiTask(buildCoverageGapAiTask({ moduleGaps: gaps }))
                },
              },
              'AI 补全缺口',
            ),
          ),
        ),
        (data.data?.modules ?? []).length === 0
          ? h(Empty, {
              text: '暂无功能模块覆盖明细',
              hint: '先在「功能模块」中维护功能模块，或点击右上角「AI 补全缺口」生成业务规则、测试点与用例草稿。',
            })
          : h(
              TableFrame,
              {
                tableId: 'trace-req-coverage',
                className: 'tp-table',
                columns: [
                  { label: '功能模块', width: '28%' },
                  { label: '业务规则', width: '12%', compact: true, align: 'center' },
                  { label: '测试点', width: '12%', compact: true, align: 'center' },
                  { label: '已覆盖', width: '12%', compact: true, align: 'center' },
                  { label: '覆盖率', width: '14%', compact: true, align: 'center' },
                  { label: '用例数', width: '22%', align: 'right' },
                ],
              },
              h(
                'tbody',
                null,
                (data.data?.modules ?? []).map((mod) =>
                  h(
                    'tr',
                    { key: mod.moduleId },
                    h('td', null, h(EntityRef, { id: mod.moduleId, name: mod.name })),
                    h('td', { className: 'tp-text-center' }, mod.rules),
                    h('td', { className: 'tp-text-center' }, mod.testPoints),
                    h('td', { className: 'tp-text-center' }, mod.coveredTestPoints),
                    h('td', { className: 'tp-text-center' }, percent(mod.coveredTestPoints, mod.testPoints)),
                    h('td', { className: 'tp-text-right' }, `${mod.cases}（已就绪 ${mod.confirmedCases}）`),
                  ),
                ),
              ),
            ),
      ),
    )
  }

  // ---------------------------------------------------------------------
  // 追溯矩阵（v1.16）：需求文档 → 功能模块 → 规则 / 测试点 → 用例 的只读追溯视图
  // ---------------------------------------------------------------------

  interface TraceDocItem {
    id: string
    title: string
    status: string
  }

  interface TraceModuleItem {
    id: string
    name: string
    status: string
  }

  interface TraceRuleItem {
    id: string
    moduleId: string | null
    title: string
    status: string
  }

  interface TracePointItem {
    id: string
    title: string
    moduleId: string | null
    docId?: string | null
    category: string
    priority: string
    status: string
  }

  interface TraceCaseItem {
    id: string
    title: string
    moduleId: string | null
    testPointId?: string | null
    interfaceId?: string | null
    scenarioId?: string | null
    status: string
    priority: string
    pendingUpdate?: boolean
    aggregatedStatus?: 'passed' | 'failed' | 'incomplete' | 'unlinked'
    linkedScriptSummaries?: Array<{
      kind: 'scenario' | 'web' | 'app'
      id: string
      status: string
      syncStatus: string
      latestRunStatus: string | null
      triageConclusion: string | null
    }>
  }

  interface TraceMatrixRow {
    key: string
    id: string
    name: string
    docs: string[]
    rules: number
    points: number
    cases: number
    linkedPoints: number
    stateKey: 'complete' | 'partial' | 'missing' | 'no-design'
    stateLabel: string
  }

  /** 追溯矩阵：4 标签页整合模块矩阵、用例追溯、模块覆盖审计与需求覆盖率（含 AI 补全缺口）。 */
  function TraceabilityPage(): JSX.Element {
    const [tab, setTab] = usePageMemory<'matrix' | 'cases' | 'audit' | 'coverage'>('traceability:tab', 'matrix')
    const [moduleFilter, setModuleFilter] = usePageMemory('traceability:module', '')
    const [stateFilter, setStateFilter] = usePageMemory('traceability:state', '')
    const [query, setQuery] = usePageMemory('traceability:query', '')
    const modules = useLoad<{ items: TraceModuleItem[] }>(() => call('/tp/api/function-modules'), [])
    const rules = useLoad<{ items: TraceRuleItem[] }>(() => call('/tp/api/business-rules'), [])
    const points = useLoad<{ items: TracePointItem[] }>(() => call('/tp/api/testpoints?limit=1000'), [])
    const cases = useLoad<{ items: TraceCaseItem[] }>(() => call('/tp/api/cases?limit=1000'), [])
    const docs = useLoad<{ items: TraceDocItem[] }>(() => call('/tp/api/docs'), [])
    const error = modules.error ?? rules.error ?? points.error ?? cases.error ?? docs.error

    const moduleList = modules.data?.items ?? []
    const ruleList = rules.data?.items ?? []
    const pointList = points.data?.items ?? []
    const caseList = cases.data?.items ?? []
    const docMap = new Map((docs.data?.items ?? []).map((doc) => [doc.id, doc]))
    const pointMap = new Map(pointList.map((point) => [point.id, point]))
    const moduleMap = new Map(moduleList.map((mod) => [mod.id, mod.name]))
    const casesByPoint = new Map<string, TraceCaseItem[]>()
    for (const item of caseList) {
      if (!item.testPointId) continue
      const bucket = casesByPoint.get(item.testPointId) ?? []
      bucket.push(item)
      casesByPoint.set(item.testPointId, bucket)
    }
    const moduleIdOfCase = (item: TraceCaseItem): string =>
      item.moduleId ?? (item.testPointId ? (pointMap.get(item.testPointId)?.moduleId ?? '') : '')
    const groupBy = <T>(list: T[], key: (item: T) => string): Map<string, T[]> => {
      const map = new Map<string, T[]>()
      for (const item of list) {
        const groupKey = key(item)
        const bucket = map.get(groupKey) ?? []
        bucket.push(item)
        map.set(groupKey, bucket)
      }
      return map
    }
    const pointsByModule = groupBy(pointList, (point) => point.moduleId ?? '')
    const rulesByModule = groupBy(ruleList, (rule) => rule.moduleId ?? '')
    const casesByModule = groupBy(caseList, moduleIdOfCase)
    const stateOf = (
      pointCount: number,
      linkedPoints: number,
      ruleCount: number,
    ): { key: TraceMatrixRow['stateKey']; label: string } => {
      if (pointCount === 0)
        return ruleCount > 0 ? { key: 'missing', label: '缺测试点' } : { key: 'no-design', label: '无测试设计' }
      if (linkedPoints === 0) return { key: 'missing', label: '缺用例' }
      if (linkedPoints >= pointCount) return { key: 'complete', label: '完整' }
      return { key: 'partial', label: '部分' }
    }
    const buildRow = (key: string, id: string, name: string): TraceMatrixRow => {
      const modulePoints = pointsByModule.get(key) ?? []
      const moduleRules = rulesByModule.get(key) ?? []
      const moduleCases = casesByModule.get(key) ?? []
      const docIds = Array.from(
        new Set(modulePoints.map((point) => point.docId).filter((docId): docId is string => Boolean(docId))),
      )
      const linkedPoints = modulePoints.filter((point) => (casesByPoint.get(point.id)?.length ?? 0) > 0).length
      const state = stateOf(modulePoints.length, linkedPoints, moduleRules.length)
      return {
        key,
        id,
        name,
        docs: docIds.map((docId) => docMap.get(docId)?.title ?? docId),
        rules: moduleRules.length,
        points: modulePoints.length,
        cases: moduleCases.length,
        linkedPoints,
        stateKey: state.key,
        stateLabel: state.label,
      }
    }
    const rows: TraceMatrixRow[] = moduleList.map((mod) => buildRow(mod.id, mod.id, mod.name))
    const unassigned = buildRow('', '—', '未指定模块')
    if (unassigned.rules + unassigned.points + unassigned.cases > 0) rows.push(unassigned)
    const filteredRows = rows.filter((row) => {
      if (moduleFilter && row.key !== moduleFilter) return false
      if (stateFilter && row.stateKey !== stateFilter) return false
      if (!query.trim()) return true
      const text = `${row.id} ${row.name} ${row.docs.join(' ')}`.toLowerCase()
      return text.includes(query.trim().toLowerCase())
    })
    const totalPoints = rows.reduce((sum, row) => sum + row.points, 0)
    const linkedTotal = rows.reduce((sum, row) => sum + row.linkedPoints, 0)
    const modulesWithoutDesign = rows.filter((row) => row.key && row.points === 0).length
    const casesWithPoint = caseList.filter((item) => Boolean(item.testPointId)).length
    const caseCoverage = formatPercent(caseList.length > 0 ? casesWithPoint / caseList.length : null)
    const filteredCases = caseList.filter((item) => {
      const moduleId = moduleIdOfCase(item)
      if (moduleFilter && moduleId !== moduleFilter) return false
      if (!query.trim()) return true
      const moduleName = moduleMap.get(moduleId) ?? ''
      const pointTitle = item.testPointId ? (pointMap.get(item.testPointId)?.title ?? '') : ''
      const text = `${item.id} ${item.title} ${moduleId} ${moduleName} ${pointTitle}`.toLowerCase()
      return text.includes(query.trim().toLowerCase())
    })
    const pagedTraceCases = usePaged(filteredCases)
    const barWidth = (current: number, total: number): number =>
      total > 0 ? Math.min(100, (current / total) * 100) : 0
    const stateClass: Record<TraceMatrixRow['stateKey'], string> = {
      complete: 'tp-badge tp-badge-confirmed',
      partial: 'tp-badge tp-badge-running',
      missing: 'tp-badge tp-badge-draft',
      'no-design': 'tp-badge tp-badge-deprecated',
    }
    return h(
      'div',
      { className: 'tp-stack' },
      h(ErrorBanner, { error }),
      h(
        'div',
        { className: 'tp-toolbar tp-toolbar-spread' },
        h(Seg, {
          value: tab,
          items: [
            { value: 'matrix', label: '模块矩阵' },
            { value: 'cases', label: '用例追溯' },
            { value: 'audit', label: '覆盖审计' },
            { value: 'coverage', label: '需求覆盖率' },
          ],
          onChange: (next: string) => setTab(next as 'matrix' | 'cases' | 'audit' | 'coverage'),
        }),
      ),
      tab === 'audit'
        ? h(CoverageAuditPage, null)
        : tab === 'coverage'
          ? h(RequirementCoveragePage, null)
          : h(
              'div',
              { className: 'tp-stack' },
              h(
                'div',
                { className: 'tp-trace-summary' },
                h(StatCard, { label: '功能模块', value: moduleList.length }),
                h(StatCard, { label: '测试点关联用例', value: `${linkedTotal}/${totalPoints}` }),
                h(StatCard, { label: '缺测试设计模块', value: modulesWithoutDesign }),
                h(StatCard, {
                  label: '用例关联测试点',
                  value: caseCoverage,
                  hint: `${casesWithPoint}/${caseList.length} 条用例带测试点`,
                }),
              ),
              h(
                'div',
                { className: 'tp-panel' },
                h('div', { className: 'tp-panel-head' }, h('h3', null, '追溯矩阵')),
                h(
                  FilterBar,
                  {
                    activeCount: [moduleFilter, stateFilter, query.trim()].filter(Boolean).length,
                    onReset: () => {
                      setModuleFilter('')
                      setStateFilter('')
                      setQuery('')
                    },
                  },
                  h('input', {
                    className: 'tp-input tp-filter-search',
                    value: query,
                    placeholder: tab === 'matrix' ? '搜索模块或文档…' : '搜索用例或测试点…',
                    'aria-label': '搜索追溯对象',
                    onChange: (event: React.ChangeEvent<HTMLInputElement>) => setQuery(event.target.value),
                  }),
                  h(
                    Select,
                    {
                      className: 'tp-select',
                      value: moduleFilter,
                      'aria-label': '按功能模块筛选',
                      onChange: (event: React.ChangeEvent<HTMLSelectElement>) => setModuleFilter(event.target.value),
                    },
                    h('option', { value: '' }, '全部模块'),
                    ...moduleList.map((mod) => h('option', { key: mod.id, value: mod.id }, `${mod.name}（${mod.id}）`)),
                  ),
                  tab === 'matrix'
                    ? h(
                        Select,
                        {
                          className: 'tp-select',
                          value: stateFilter,
                          'aria-label': '按追溯状态筛选',
                          onChange: (event: React.ChangeEvent<HTMLSelectElement>) => setStateFilter(event.target.value),
                        },
                        h('option', { value: '' }, '全部追溯状态'),
                        h('option', { value: 'complete' }, '完整'),
                        h('option', { value: 'partial' }, '部分'),
                        h('option', { value: 'missing' }, '缺测试点/用例'),
                        h('option', { value: 'no-design' }, '无测试设计'),
                      )
                    : null,
                ),
                tab === 'matrix'
                  ? filteredRows.length === 0
                    ? h(Empty, {
                        text: '暂无符合筛选条件的追溯数据',
                        hint: '先新建功能模块与测试点，或在「功能模块」「测试点」页补齐。',
                        action: h(
                          NavButton,
                          { moduleId: 'testsuite', pageId: 'function-modules', size: 'sm' },
                          '去功能模块',
                        ),
                      })
                    : h(
                        TableFrame,
                        {
                          tableId: 'traceability-matrix',
                          className: 'tp-table',
                          columns: [
                            { label: '功能模块' },
                            { label: '来源文档', optional: true },
                            { label: '业务规则' },
                            { label: '测试点' },
                            { label: '测试用例' },
                            { label: '测试点→用例' },
                            { label: '追溯状态', compact: true },
                            { label: '操作' },
                          ],
                        },
                        h(
                          'tbody',
                          null,
                          filteredRows.map((row) =>
                            h(
                              'tr',
                              {
                                key: row.key || '__unassigned',
                                className: row.key ? undefined : 'tp-trace-unattributed',
                              },
                              h('td', null, h(EntityRef, { id: row.key || null, name: row.name })),
                              h(
                                'td',
                                { className: 'tp-trace-docs', title: row.docs.join('、') },
                                row.docs.length > 0
                                  ? `${row.docs.length} 份 · ${row.docs.slice(0, 2).join('、')}${row.docs.length > 2 ? '…' : ''}`
                                  : '—',
                              ),
                              h('td', { className: 'tp-mono' }, String(row.rules)),
                              h('td', { className: 'tp-mono' }, String(row.points)),
                              h('td', { className: 'tp-mono' }, String(row.cases)),
                              h(
                                'td',
                                null,
                                h(
                                  'div',
                                  { className: 'tp-trace-bar' },
                                  h(
                                    'div',
                                    { className: 'tp-trace-bar-track' },
                                    h('div', {
                                      className: 'tp-trace-bar-fill',
                                      style: { width: `${barWidth(row.linkedPoints, row.points)}%` },
                                    }),
                                  ),
                                  h('span', { className: 'tp-hint' }, `${row.linkedPoints}/${row.points}`),
                                ),
                              ),
                              h('td', null, h('span', { className: stateClass[row.stateKey] }, row.stateLabel)),
                              h(
                                'td',
                                null,
                                h(RowActions, {
                                  direct: [
                                    {
                                      label: '测试点',
                                      onClick: () =>
                                        requestPageAction(
                                          'testsuite',
                                          'testpoints',
                                          FUNCTIONAL_ACTIONS.filterTestpoints,
                                          {
                                            moduleId: row.key || '__none__',
                                            label: `模块：${row.name}`,
                                          },
                                        ),
                                    },
                                    {
                                      label: '用例',
                                      onClick: () =>
                                        requestPageAction('testsuite', 'cases', FUNCTIONAL_ACTIONS.filterCases, {
                                          moduleId: row.key || '__none__',
                                          label: `模块：${row.name}`,
                                        }),
                                    },
                                  ],
                                }),
                              ),
                            ),
                          ),
                        ),
                      )
                  : filteredCases.length === 0
                    ? h(Empty, {
                        text: '暂无可追溯的测试用例',
                        hint: '在「测试用例」页新建用例并关联测试点后，将自动展示追溯关系。',
                        action: h(NavButton, { moduleId: 'testsuite', pageId: 'cases', size: 'sm' }, '去测试用例'),
                      })
                    : h(
                        TableFrame,
                        {
                          tableId: 'traceability-cases',
                          className: 'tp-table',
                          columns: [
                            { label: '用例编号', compact: true },
                            { label: '用例标题' },
                            { label: '功能模块' },
                            { label: '关联测试点' },
                            { label: '关联接口', optional: true },
                            { label: '关联自动化', optional: true },
                            { label: '优先级', compact: true },
                            { label: '聚合与状态', compact: true },
                            { label: '操作' },
                          ],
                        },
                        h(
                          'tbody',
                          null,
                          pagedTraceCases.items.map((item) => {
                            const modId = moduleIdOfCase(item)
                            const tpInfo = item.testPointId ? pointMap.get(item.testPointId) : null
                            return h(
                              'tr',
                              { key: item.id },
                              h('td', { className: 'tp-mono tp-nowrap' }, item.id),
                              h(
                                'td',
                                null,
                                h(
                                  'button',
                                  {
                                    type: 'button',
                                    className: 'tp-row-title-btn',
                                    title: item.title,
                                    onClick: () =>
                                      requestPageAction('testsuite', 'cases', FUNCTIONAL_ACTIONS.filterCases, {
                                        openId: item.id,
                                      }),
                                  },
                                  h('span', { className: 'tp-row-title-text' }, item.title),
                                ),
                              ),
                              h(
                                'td',
                                null,
                                h(EntityRef, {
                                  id: modId || null,
                                  name: modId ? moduleMap.get(modId) : null,
                                  fallback: '未归属',
                                }),
                              ),
                              h(
                                'td',
                                null,
                                h(EntityRef, {
                                  id: item.testPointId,
                                  name: tpInfo?.title ?? null,
                                  onClick: item.testPointId
                                    ? () =>
                                        requestPageAction(
                                          'testsuite',
                                          'testpoints',
                                          FUNCTIONAL_ACTIONS.filterTestpoints,
                                          { openId: item.testPointId ?? undefined },
                                        )
                                    : undefined,
                                }),
                              ),
                              h('td', { className: 'tp-mono tp-nowrap' }, item.interfaceId ?? '—'),
                              h(
                                'td',
                                null,
                                item.linkedScriptSummaries && item.linkedScriptSummaries.length > 0
                                  ? h(
                                      'div',
                                      { className: 'tp-flex-row tp-flex-wrap tp-gap-1' },
                                      ...item.linkedScriptSummaries.map((s) =>
                                        h(
                                          'span',
                                          {
                                            key: `${s.kind}-${s.id}`,
                                            className:
                                              s.syncStatus === 'synced'
                                                ? 'tp-pill tp-pill-green'
                                                : 'tp-pill tp-pill-amber',
                                            title: `同步状态：${s.syncStatus} / 最近运行：${s.latestRunStatus ?? '未运行'}`,
                                          },
                                          `${s.id}${s.syncStatus === 'upstream_warning' ? '(预警)' : s.syncStatus === 'pending_sync' ? '(待同步)' : s.syncStatus === 'upstream_deprecated' ? '(废弃)' : ''}`,
                                        ),
                                      ),
                                    )
                                  : h('span', { className: 'tp-mono tp-nowrap' }, item.scenarioId ?? '—'),
                              ),
                              h('td', { className: 'tp-mono' }, item.priority || '—'),
                              h(
                                'td',
                                null,
                                h(
                                  'div',
                                  { className: 'tp-flex-row tp-flex-wrap tp-gap-1' },
                                  h(Badge, { status: item.status }),
                                  item.pendingUpdate
                                    ? h('span', { className: 'tp-pill tp-pill-amber' }, '待更新')
                                    : null,
                                  item.aggregatedStatus && item.aggregatedStatus !== 'unlinked'
                                    ? h(
                                        'span',
                                        {
                                          className:
                                            item.aggregatedStatus === 'passed'
                                              ? 'tp-pill tp-pill-green'
                                              : item.aggregatedStatus === 'failed'
                                                ? 'tp-pill tp-pill-red'
                                                : 'tp-pill tp-pill-amber',
                                        },
                                        item.aggregatedStatus === 'passed'
                                          ? '已通过'
                                          : item.aggregatedStatus === 'failed'
                                            ? '已失败'
                                            : '未完全验证',
                                      )
                                    : null,
                                ),
                              ),
                              h(
                                'td',
                                null,
                                h(RowActions, {
                                  direct: [
                                    {
                                      label: '打开用例',
                                      onClick: () =>
                                        requestPageAction('testsuite', 'cases', FUNCTIONAL_ACTIONS.filterCases, {
                                          openId: item.id,
                                        }),
                                    },
                                  ],
                                  overflow: [
                                    item.testPointId
                                      ? {
                                          label: '查看测试点',
                                          onClick: () =>
                                            requestPageAction(
                                              'testsuite',
                                              'testpoints',
                                              FUNCTIONAL_ACTIONS.filterTestpoints,
                                              { openId: item.testPointId ?? undefined },
                                            ),
                                        }
                                      : null,
                                    item.interfaceId
                                      ? {
                                          label: '查看接口',
                                          onClick: () =>
                                            requestPageAction('api', 'interfaces', 'api:open-interface', {
                                              interfaceId: item.interfaceId,
                                            }),
                                        }
                                      : null,
                                  ],
                                }),
                              ),
                            )
                          }),
                        ),
                      ),
                tab === 'cases' && filteredCases.length > 0
                  ? h(Pager, {
                      page: pagedTraceCases.page,
                      total: filteredCases.length,
                      onPage: pagedTraceCases.setPage,
                    })
                  : null,
              ),
              h(QuickLinks, {
                hint: '追溯矩阵为只读派生：补齐测试点或用例关联即可提升完整度。',
                links: [
                  { label: '去功能模块', moduleId: 'testsuite', pageId: 'function-modules' },
                  { label: '去测试点', moduleId: 'testsuite', pageId: 'testpoints' },
                  { label: '去测试用例', moduleId: 'testsuite', pageId: 'cases' },
                ],
              }),
            ),
    )
  }

  return { CoverageAuditPage, RequirementCoveragePage, TraceabilityPage }
}
