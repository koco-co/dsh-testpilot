/**
 * 待澄清、覆盖审计、需求覆盖与追溯矩阵视图。
 */
import type React from 'react'
import type { ClientKit } from '../../kit.js'
import type { CaseItem, FunctionModuleItem, BusinessRuleItem, ClarificationItem, TpItem } from './types.js'
import { createGenerationBanner, GENERATION_META, type GenerationFilterState } from '../../summary.js'
import { toErrorMessage } from '../../../shared/utils.js'

export function createQualitySection(kit: ClientKit) {
  const {
    h,
    useState,
    call,
    useLoad,
    usePageAction,
    requestPageAction,
    startTestModeAiTask,
    Badge,
    Select,
    Seg,
    NavButton,
    QuickLinks,
    ErrorBanner,
    Drawer,
    Empty,
    Field,
    StatCard,
    TableFrame,
    Pager,
    usePaged,
  } = kit

  const { GenerationBanner } = createGenerationBanner(kit)

  function ClarificationsPage(): JSX.Element {
    const list = useLoad<{ items: ClarificationItem[]; counts: { total: number; open: number } }>(() => call('/tp/api/clarifications'), [])
    const modules = useLoad<{ items: FunctionModuleItem[] }>(() => call('/tp/api/function-modules'), [])
    const [query, setQuery] = useState('')
    const [status, setStatus] = useState('')
    const [genFilter, setGenFilter] = useState<GenerationFilterState | null>(null)
    usePageAction<GenerationFilterState>(GENERATION_META.clarification.action, (payload) => {
      if (payload && Array.isArray(payload.ids)) {
        setQuery('')
        setStatus('')
        setGenFilter(payload)
      }
    })
    const [open, setOpen] = useState(false)
    const [title, setTitle] = useState('')
    const [moduleId, setModuleId] = useState('')
    const [detail, setDetail] = useState('')
    const [busy, setBusy] = useState(false)
    const [error, setError] = useState<string | null>(null)
    const items = list.data?.items ?? []
    const moduleItems = modules.data?.items ?? []
    const counts = list.data?.counts ?? { total: 0, open: 0 }
    const keyword = query.trim().toLowerCase()
    const genIdSet = genFilter ? new Set(genFilter.ids) : null
    const filtered = items.filter((item) => {
      if (genIdSet && !genIdSet.has(item.id)) return false
      if (genFilter?.mode === 'pending' && item.status !== 'open') return false
      if (genFilter?.mode === 'confirmed' && item.status === 'open') return false
      if (!genFilter && status && item.status !== status) return false
      if (keyword && !item.title.toLowerCase().includes(keyword) && !item.id.toLowerCase().includes(keyword)) return false
      return true
    })
    const pagedClarifications = usePaged(filtered)
    const submit = async (event: React.FormEvent): Promise<void> => {
      event.preventDefault()
      setBusy(true)
      setError(null)
      try {
        await call('/tp/api/clarifications', {
          method: 'POST',
          body: JSON.stringify({ title: title.trim(), moduleId: moduleId || null, detail }),
        })
        setOpen(false)
        setTitle('')
        setDetail('')
        await list.reload()
      } catch (err) {
        setError(toErrorMessage(err))
      } finally {
        setBusy(false)
      }
    }
    const resolve = async (item: ClarificationItem): Promise<void> => {
      try {
        await call(`/tp/api/clarifications/${item.id}`, {
          method: 'PATCH',
          body: JSON.stringify({
            status: item.status === 'open' ? 'resolved' : 'open',
            ...(typeof item.version === 'number' ? { expectedVersion: item.version } : {}),
          }),
        })
        await list.reload()
      } catch (err) {
        const msg = toErrorMessage(err)
        setError(msg)
        if (msg.includes('已被他处修改')) await list.reload()
      }
    }
    return h(
      'div',
      { className: 'tp-stack' },
      h(ErrorBanner, { error: list.error ?? error }),
      h(GenerationBanner, {
        kind: 'clarification',
        activeFilter: genFilter,
        onFilter: (next) => {
          setGenFilter(next)
          if (next) {
            setQuery('')
            setStatus('')
          }
        },
        onShowDrafts: () => setStatus('open'),
        onConfirmed: () => list.reload(),
      }),
      h(
        'div',
        { className: 'tp-grid' },
        h(StatCard, { label: '待澄清事项', value: counts.total, hint: '全部记录' }),
        h(StatCard, { label: '待澄清', value: counts.open, hint: '尚未解决' }),
        h(StatCard, { label: '已澄清', value: counts.total - counts.open, hint: '已解决' }),
      ),
      h(
        'div',
        { className: 'tp-toolbar tp-toolbar-spread' },
        h('div', { className: 'tp-toolbar-info' },
          h('input', { className: 'tp-input tp-filter-search', value: query, onChange: (e: React.ChangeEvent<HTMLInputElement>) => setQuery(e.target.value), placeholder: '搜索事项编号或标题', 'aria-label': '搜索待澄清事项' }),
          h(Select, { className: 'tp-select', value: status, onChange: (e: React.ChangeEvent<HTMLSelectElement>) => { setGenFilter(null); setStatus(e.target.value) } },
            h('option', { value: '' }, '全部状态'),
            h('option', { value: 'open' }, '待澄清'),
            h('option', { value: 'resolved' }, '已澄清'),
          ),
          genFilter
            ? h(
                'span',
                { className: 'tp-filter-chip' },
                `仅看本轮${genFilter.mode === 'pending' ? '待确认' : genFilter.mode === 'confirmed' ? '已确认' : ''}（${filtered.length} 条）`,
                h('button', { type: 'button', className: 'tp-filter-chip-close', 'aria-label': '清除本轮筛选', onClick: () => setGenFilter(null) }, '×'),
              )
            : null,
        ),
        h('button', { className: 'tp-btn tp-btn-primary', onClick: () => setOpen(true) }, '新建待澄清'),
      ),
      filtered.length === 0
        ? h(Empty, { text: items.length === 0 ? '还没有待澄清事项。' : '没有匹配的待澄清事项。' })
        : h(
            'table',
            { className: 'tp-table' },
            h('thead', null, h('tr', null, h('th', null, '编号'), h('th', null, '事项'), h('th', null, '功能模块'), h('th', null, '状态'), h('th', null, '操作'))),
            h(
              'tbody',
              null,
              pagedClarifications.items.map((item) =>
                h(
                  'tr',
                  { key: item.id },
                  h('td', { className: 'tp-mono' }, item.id),
                  h('td', null, item.title, item.detail ? h('div', { className: 'tp-hint' }, item.detail) : null),
                  h('td', { className: 'tp-mono' }, item.moduleId ?? '—'),
                  h('td', null, h(Badge, { status: item.status })),
                  h('td', null, h('button', { className: 'tp-btn tp-btn-sm', onClick: () => resolve(item) }, item.status === 'open' ? '标记已澄清' : '重新打开')),
                ),
              ),
            ),
          ),
      filtered.length > 0 ? h(Pager, { page: pagedClarifications.page, total: filtered.length, onPage: pagedClarifications.setPage }) : null,
      open
        ? h(
            Drawer,
            { title: '新建待澄清事项', onClose: () => setOpen(false) },
            h(
              'form',
              { onSubmit: submit },
              h(Field, { label: '事项' }, h('input', { value: title, onChange: (e: React.ChangeEvent<HTMLInputElement>) => setTitle(e.target.value), required: true, className: 'tp-input' })),
              h(Field, { label: '功能模块' }, h(Select, { value: moduleId, onChange: (e: React.ChangeEvent<HTMLSelectElement>) => setModuleId(e.target.value), className: 'tp-select' },
                h('option', { value: '' }, '不关联模块'),
                ...moduleItems.map((mod) => h('option', { key: mod.id, value: mod.id }, `${mod.id} · ${mod.name}`)),
              )),
              h(Field, { label: '说明' }, h('textarea', { value: detail, onChange: (e: React.ChangeEvent<HTMLTextAreaElement>) => setDetail(e.target.value), rows: 3, className: 'tp-input' })),
              h('div', { className: 'tp-form-actions' }, h('button', { className: 'tp-btn tp-btn-primary', disabled: busy }, busy ? '保存中…' : '保存')),
            ),
          )
        : null,
    )
  }

  /** 覆盖审计：按功能模块聚合业务规则/测试点/用例，列出缺口（只读派生）。 */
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
    for (const rule of ruleItems) if (rule.moduleId) ruleByModule.set(rule.moduleId, (ruleByModule.get(rule.moduleId) ?? 0) + 1)
    const caseByModule = new Map<string, CaseItem[]>()
    for (const item of caseItems) {
      if (!item.moduleId) continue
      caseByModule.set(item.moduleId, [...(caseByModule.get(item.moduleId) ?? []), item])
    }
    const rulesWithoutCase = ruleItems.filter((rule) => {
      const moduleCases = rule.moduleId ? caseByModule.get(rule.moduleId) ?? [] : []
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
          { label: '去功能需求', moduleId: 'testsuite', pageId: 'function-modules' },
          { label: '去业务规则', moduleId: 'testsuite', pageId: 'business-rules' },
          { label: '去测试点', moduleId: 'testsuite', pageId: 'testpoints' },
          { label: '去测试用例', moduleId: 'testsuite', pageId: 'cases' },
        ],
      }),
      h(
        'div',
        { className: 'tp-grid' },
        h(StatCard, { label: '业务规则', value: ruleItems.length, hint: '已登记规则总数' }),
        h(StatCard, { label: '测试点', value: tpItems.length, hint: '功能测试点' }),
        h(StatCard, { label: '测试用例', value: caseItems.length, hint: '含草稿与已就绪' }),
        h(StatCard, { label: '草稿用例', value: pendingCases.length, hint: '待评审' }),
      ),
      h(
        'div',
        { className: 'tp-panel' },
        h('div', { className: 'tp-panel-head' }, h('h3', null, '模块覆盖'), h('span', { className: 'tp-hint' }, '按功能模块聚合规则与用例')),
        moduleItems.length === 0
          ? h(Empty, { text: '还没有功能模块。' })
          : h(
              'table',
              // 覆盖审计只有四列，且每列都参与缺口判断，窄屏下不折叠。
              { className: 'tp-table', 'data-tp-no-fold': true },
              h('thead', null, h('tr', null, h('th', null, '功能模块'), h('th', null, '业务规则'), h('th', null, '测试用例'), h('th', null, '覆盖状态'))),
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
                    h('td', null, h('span', { className: 'tp-mono' }, mod.id), h('span', { className: 'tp-hint', style: { marginLeft: 6 } }, mod.name)),
                    h('td', { className: 'tp-mono' }, ruleCount),
                    h('td', { className: 'tp-mono' }, moduleCases.length),
                    h('td', null, h('span', { className: state === '已覆盖' ? 'tp-pill tp-pill-green' : 'tp-pill tp-pill-amber' }, state)),
                  )
                }),
              ),
            ),
      ),
      h(
        'div',
        { className: 'tp-panel' },
        h('div', { className: 'tp-panel-head' }, h('h3', null, `缺口清单（${rulesWithoutCase.length}）`), h('span', { className: 'tp-hint' }, '尚无对应用例的业务规则（按模块聚合判断）')),
        rulesWithoutCase.length === 0
          ? h('div', { className: 'tp-positive-state' }, h('span', { className: 'tp-pill tp-pill-green' }, '无缺口'), h('span', { className: 'tp-hint' }, '当前所有业务规则都有用例覆盖；新增规则或调整用例后这里会自动更新。'))
          : h(
              'table',
              { className: 'tp-table' },
              h('thead', null, h('tr', null, h('th', null, '规则'), h('th', null, '功能模块'), h('th', null, '状态'))),
              h(
                'tbody',
                null,
                rulesWithoutCase.slice(0, 20).map((rule) =>
                  h(
                    'tr',
                    { key: rule.id },
                    h('td', null, h('span', { className: 'tp-mono' }, rule.id), h('span', { className: 'tp-hint', style: { marginLeft: 6 } }, rule.title)),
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
      summary: { docs: number; docsWithTestPoints: number; rules: number; coveredRules: number; testPoints: number; coveredTestPoints: number; cases: number }
      modules: Array<{ moduleId: string; name: string; rules: number; testPoints: number; coveredTestPoints: number; cases: number; confirmedCases: number }>
    }>(() => call('/tp/api/coverage/requirements'), [])
    const summary = data.data?.summary
    const percent = (current: number, total: number): string => (total > 0 ? `${Math.round((current / total) * 100)}%` : '—')
    return h(
      'div',
      { className: 'tp-stack' },
      h(ErrorBanner, { error: data.error }),
      summary
        ? h(
            'div',
            { className: 'tp-grid' },
            h(StatCard, { label: '文档覆盖', value: `${summary.docsWithTestPoints}/${summary.docs}`, hint: '已有测试点的需求文档' }),
            h(StatCard, { label: '规则覆盖', value: `${summary.coveredRules}/${summary.rules}`, hint: '已有测试点的业务规则' }),
            h(StatCard, { label: '测试点覆盖', value: `${summary.coveredTestPoints}/${summary.testPoints}`, hint: '已有测试用例的测试点' }),
            h(StatCard, { label: '用例总数', value: summary.cases, hint: '含草稿与已就绪' }),
          )
        : null,
      h(QuickLinks, {
        hint: '覆盖率为只读派生：通过给业务规则/测试点补测试用例提升。',
        links: [
          { label: '去功能需求', moduleId: 'testsuite', pageId: 'function-modules' },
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
                    .map((m) => `${m.moduleId} ${m.name}（规则 ${m.rules}，测试点 ${m.coveredTestPoints}/${m.testPoints}，用例 ${m.cases}）`)
                  void startTestModeAiTask({
                    title: '请补全当前项目的需求覆盖缺口（生成测试点与用例草稿）：',
                    skill: 'requirement-design',
                    instruction:
                      '请依据 `requirement-design` 技能补全下方模块的覆盖缺口：\n1. 先调用 `list_case_specs` 与现有规则/测试点/用例列表对齐规范并去重。\n2. 为未覆盖的业务规则与测试点生成草稿（全部保持 draft）。\n3. 汇报新增编号与待澄清边界。',
                    context: gaps.length > 0 ? `- 待补全模块（${gaps.length} 个）：\n${gaps.map((g) => `  - ${g}`).join('\n')}` : '- 请扫描当前工作区全部功能模块与业务规则，补全缺失的测试点与用例草稿。',
                  })
                },
              },
              'AI 补全缺口',
            ),
          ),
        ),
        h(
          'table',
          { className: 'tp-table' },
          h('thead', null, h('tr', null, h('th', null, '功能模块'), h('th', null, '业务规则'), h('th', null, '测试点'), h('th', null, '已覆盖测试点'), h('th', null, '测试点覆盖率'), h('th', null, '用例数'))),
          h(
            'tbody',
            null,
            (data.data?.modules ?? []).map((mod) =>
              h(
                'tr',
                { key: mod.moduleId },
                h('td', null, `${mod.moduleId} ${mod.name}`),
                h('td', null, mod.rules),
                h('td', null, mod.testPoints),
                h('td', null, mod.coveredTestPoints),
                h('td', null, percent(mod.coveredTestPoints, mod.testPoints)),
                h('td', null, `${mod.cases}（已就绪 ${mod.confirmedCases}）`),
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

  /** 追溯矩阵：按功能模块把来源文档 / 业务规则 / 测试点 / 测试用例串起来，只读派生不写库。 */
  function TraceabilityPage(): JSX.Element {
    const [tab, setTab] = useState<'matrix' | 'cases'>('matrix')
    const [moduleFilter, setModuleFilter] = useState('')
    const [stateFilter, setStateFilter] = useState('')
    const [query, setQuery] = useState('')
    const modules = useLoad<{ items: TraceModuleItem[] }>(() => call('/tp/api/function-modules'), [])
    const rules = useLoad<{ items: TraceRuleItem[] }>(() => call('/tp/api/business-rules'), [])
    const points = useLoad<{ items: TracePointItem[] }>(() => call('/tp/api/testpoints'), [])
    const cases = useLoad<{ items: TraceCaseItem[] }>(() => call('/tp/api/cases'), [])
    const docs = useLoad<{ items: TraceDocItem[] }>(() => call('/tp/api/docs'), [])
    const error = modules.error ?? rules.error ?? points.error ?? cases.error ?? docs.error

    const moduleList = modules.data?.items ?? []
    const ruleList = rules.data?.items ?? []
    const pointList = points.data?.items ?? []
    const caseList = cases.data?.items ?? []
    const docMap = new Map((docs.data?.items ?? []).map((doc) => [doc.id, doc]))
    const pointMap = new Map(pointList.map((point) => [point.id, point]))
    const casesByPoint = new Map<string, TraceCaseItem[]>()
    for (const item of caseList) {
      if (!item.testPointId) continue
      const bucket = casesByPoint.get(item.testPointId) ?? []
      bucket.push(item)
      casesByPoint.set(item.testPointId, bucket)
    }
    const moduleIdOfCase = (item: TraceCaseItem): string => item.moduleId ?? (item.testPointId ? pointMap.get(item.testPointId)?.moduleId ?? '' : '')
    const groupBy = <T,>(list: T[], key: (item: T) => string): Map<string, T[]> => {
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
    const stateOf = (pointCount: number, linkedPoints: number, ruleCount: number): { key: TraceMatrixRow['stateKey']; label: string } => {
      if (pointCount === 0) return ruleCount > 0 ? { key: 'missing', label: '缺测试点' } : { key: 'no-design', label: '无测试设计' }
      if (linkedPoints === 0) return { key: 'missing', label: '缺用例' }
      if (linkedPoints >= pointCount) return { key: 'complete', label: '完整' }
      return { key: 'partial', label: '部分' }
    }
    const buildRow = (key: string, id: string, name: string): TraceMatrixRow => {
      const modulePoints = pointsByModule.get(key) ?? []
      const moduleRules = rulesByModule.get(key) ?? []
      const moduleCases = casesByModule.get(key) ?? []
      const docIds = Array.from(new Set(modulePoints.map((point) => point.docId).filter((docId): docId is string => Boolean(docId))))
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
    const unassigned = buildRow('', '—', '未归属模块')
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
    const modulesWithoutPoints = rows.filter((row) => row.points === 0 && (row.rules > 0 || row.cases > 0)).length
    const casesWithPoint = caseList.filter((item) => Boolean(item.testPointId)).length
    const caseCoverage = caseList.length > 0 ? `${Math.round((casesWithPoint / caseList.length) * 100)}%` : '—'
    const filteredCases = caseList.filter((item) => {
      const moduleId = moduleIdOfCase(item)
      if (moduleFilter && moduleId !== moduleFilter) return false
      if (!query.trim()) return true
      const moduleName = moduleList.find((mod) => mod.id === moduleId)?.name ?? ''
      const pointTitle = item.testPointId ? pointMap.get(item.testPointId)?.title ?? '' : ''
      const text = `${item.id} ${item.title} ${moduleId} ${moduleName} ${pointTitle}`.toLowerCase()
      return text.includes(query.trim().toLowerCase())
    })
    const percent = (current: number, total: number): number => (total > 0 ? Math.round((current / total) * 100) : 0)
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
        { className: 'tp-trace-summary' },
        h(StatCard, { label: '功能模块', value: moduleList.length, hint: '参与追溯的功能模块' }),
        h(StatCard, { label: '测试点关联用例', value: `${linkedTotal}/${totalPoints}`, hint: '已有测试用例的测试点' }),
        h(StatCard, { label: '缺测试设计模块', value: modulesWithoutPoints, hint: '有规则或用例但没有测试点' }),
        h(StatCard, { label: '用例关联测试点', value: caseCoverage, hint: `${casesWithPoint}/${caseList.length} 条用例带测试点` }),
      ),
      h(
        'div',
        { className: 'tp-panel' },
        h(
          'div',
          { className: 'tp-panel-head' },
          h('h3', null, '追溯矩阵'),
          h(
            'div',
            { className: 'tp-row', style: { gap: 8, flexWrap: 'wrap', justifyContent: 'flex-end', maxWidth: '100%' } },
            h(Seg, {
              value: tab,
              items: [
                { value: 'matrix' as const, label: '模块矩阵' },
                { value: 'cases' as const, label: '用例追溯' },
              ],
              onChange: (next: string) => setTab(next === 'cases' ? 'cases' : 'matrix'),
            }),
            h(
              Select,
              { className: 'tp-select', value: moduleFilter, 'aria-label': '按功能模块筛选', style: { width: 210 }, onChange: (event: React.ChangeEvent<HTMLSelectElement>) => setModuleFilter(event.target.value) },
              h('option', { value: '' }, '全部模块'),
              moduleList.map((mod) => h('option', { key: mod.id, value: mod.id }, `${mod.id} ${mod.name}`)),
            ),
            tab === 'matrix'
              ? h(
                  Select,
                  { className: 'tp-select', value: stateFilter, 'aria-label': '按追溯状态筛选', style: { width: 170 }, onChange: (event: React.ChangeEvent<HTMLSelectElement>) => setStateFilter(event.target.value) },
                  h('option', { value: '' }, '全部追溯状态'),
                  h('option', { value: 'complete' }, '完整'),
                  h('option', { value: 'partial' }, '部分'),
                  h('option', { value: 'missing' }, '缺测试点/用例'),
                  h('option', { value: 'no-design' }, '无测试设计'),
                )
              : null,
            h('input', {
              className: 'tp-input',
              value: query,
              placeholder: tab === 'matrix' ? '搜索模块或文档…' : '搜索用例/测试点…',
              'aria-label': '搜索追溯对象',
              onChange: (event: React.ChangeEvent<HTMLInputElement>) => setQuery(event.target.value),
              style: { width: 200 },
            }),
          ),
        ),
        tab === 'matrix'
          ? filteredRows.length === 0
            ? h(Empty, { text: '没有符合筛选条件的追溯数据。', hint: '先建功能模块与测试点，或在「功能需求」「测试点」页补齐。', action: h(NavButton, { moduleId: 'testsuite', pageId: 'function-modules', size: 'sm' }, '去功能需求') })
            : h(
                TableFrame,
                // 追溯矩阵：来源文档为辅助信息，窄屏优先保留各环节数量与追溯状态。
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
                      { key: row.key || '__unassigned', className: row.key ? undefined : 'tp-trace-unattributed' },
                      h('td', null, h('div', null, row.name), h('div', { className: 'tp-hint tp-mono' }, row.id)),
                      h('td', { className: 'tp-trace-docs', title: row.docs.join('、') }, row.docs.length > 0 ? `${row.docs.length} 份 · ${row.docs.slice(0, 2).join('、')}${row.docs.length > 2 ? '…' : ''}` : '—'),
                      h('td', null, row.rules),
                      h('td', null, row.points),
                      h('td', null, row.cases),
                      h('td', null, h('div', { className: 'tp-trace-bar' }, h('div', { className: 'tp-trace-bar-track' }, h('div', { className: 'tp-trace-bar-fill', style: { width: `${percent(row.linkedPoints, row.points)}%` } })), h('span', { className: 'tp-hint' }, `${row.linkedPoints}/${row.points}`))),
                      h('td', null, h('span', { className: stateClass[row.stateKey] }, row.stateLabel)),
                      h('td', null, h('div', { className: 'tp-row', style: { gap: 6 } },
                        h(NavButton, { moduleId: 'testsuite', pageId: 'testpoints', size: 'sm' }, '查看测试点'),
                        h(NavButton, { moduleId: 'testsuite', pageId: 'cases', size: 'sm' }, '查看用例'),
                      )),
                    ),
                  ),
                ),
              )
          : filteredCases.length === 0
            ? h(Empty, { text: '还没有可追溯的测试用例。', hint: '在「测试用例」页新建用例并关联测试点后，这里会自动出现。', action: h(NavButton, { moduleId: 'testsuite', pageId: 'cases', size: 'sm' }, '去测试用例') })
            : h(
                TableFrame,
                // 用例追溯：关联接口/节点流为辅助定位，窄屏优先保留编号、标题、模块与状态。
                {
                  tableId: 'traceability-cases',
                  className: 'tp-table',
                  columns: [
                    { label: '用例编号', compact: true },
                    { label: '用例标题' },
                    { label: '功能模块' },
                    { label: '关联测试点', compact: true },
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
                  filteredCases.map((item) =>
                    h(
                      'tr',
                      { key: item.id },
                      h('td', { className: 'tp-mono tp-nowrap' }, item.id),
                      h('td', { className: 'tp-ellipsis', title: item.title }, item.title),
                      h('td', null, (() => { const moduleId = moduleIdOfCase(item); return moduleId ? `${moduleId} ${moduleList.find((mod) => mod.id === moduleId)?.name ?? ''}` : '未归属' })()),
                      h('td', { className: 'tp-mono tp-nowrap' }, item.testPointId ?? '—'),
                      h('td', { className: 'tp-mono tp-nowrap' }, item.interfaceId ?? '—'),
                      h(
                        'td',
                        null,
                        item.linkedScriptSummaries && item.linkedScriptSummaries.length > 0
                          ? h(
                              'div',
                              { style: { display: 'flex', flexWrap: 'wrap', gap: 4 } },
                              ...item.linkedScriptSummaries.map((s) =>
                                h(
                                  'span',
                                  {
                                    key: `${s.kind}-${s.id}`,
                                    className: s.syncStatus === 'synced' ? 'tp-pill tp-pill-green' : 'tp-pill tp-pill-amber',
                                    title: `同步状态：${s.syncStatus} / 最近运行：${s.latestRunStatus ?? '未运行'}`,
                                  },
                                  `${s.id}${s.syncStatus === 'upstream_warning' ? '(预警)' : s.syncStatus === 'pending_sync' ? '(待同步)' : s.syncStatus === 'upstream_deprecated' ? '(废弃)' : ''}`,
                                ),
                              ),
                            )
                          : h('span', { className: 'tp-mono tp-nowrap' }, item.scenarioId ?? '—'),
                      ),
                      h('td', null, item.priority || '—'),
                      h(
                        'td',
                        null,
                        h(
                          'div',
                          { style: { display: 'flex', flexWrap: 'wrap', gap: 4, alignItems: 'center' } },
                          h(Badge, { status: item.status }),
                          item.pendingUpdate ? h('span', { className: 'tp-pill tp-pill-amber' }, '待更新') : null,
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
                      h('td', null, h('div', { className: 'tp-row', style: { gap: 6 } },
                        item.testPointId ? h(NavButton, { moduleId: 'testsuite', pageId: 'testpoints', size: 'sm' }, '测试点') : null,
                        item.interfaceId ? h('button', { className: 'tp-btn tp-btn-sm', onClick: () => requestPageAction('api', 'interfaces', 'api:open-interface', { interfaceId: item.interfaceId }) }, '查看接口') : null,
                        item.scenarioId ? h(NavButton, { moduleId: 'api', pageId: 'cases', size: 'sm' }, '节点流') : null,
                      )),
                    ),
                  ),
                ),
              ),
      ),
      h(QuickLinks, {
        hint: '追溯矩阵为只读派生：补齐测试点或用例关联即可提升完整度。',
        links: [
          { label: '去功能需求', moduleId: 'testsuite', pageId: 'function-modules' },
          { label: '去测试点', moduleId: 'testsuite', pageId: 'testpoints' },
          { label: '去测试用例', moduleId: 'testsuite', pageId: 'cases' },
        ],
      }),
    )
  }


  return { ClarificationsPage, CoverageAuditPage, RequirementCoveragePage, TraceabilityPage }
}
