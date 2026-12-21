/**
 * 知识库、业务分析、变更影响与回归清单视图。
 */
import type React from 'react'
import type { ClientKit } from '../../kit.js'
import { CATEGORY_LABEL, isDefectModuleVisible } from '../../workbench-config.js'
import { DEFECT_SEVERITY_LABEL, DEFECT_STATUS_LABEL } from '../defect.js'
import type { DefectRecord } from '../defect.js'
import {
  FUNCTIONAL_ACTIONS,
  type OverviewData,
  type DocItem,
  type CaseItem,
  type ClarificationItem,
  type FunctionalFilterPayload,
  type SourceOverviewItem,
  type ExperienceItem,
  type RunRecord,
} from './types.js'
import { toErrorMessage } from '../../../shared/utils.js'

export function createKnowledgeSection(kit: ClientKit) {
  const {
    h,
    useState,
    call,
    useLoad,
    useEffect,
    usePageAction,
    requestPageAction,
    navigateWorkbench,
    confirmDialog,
    startTestModeAiTask,
    nowText,
    formatDate,
    shortRepoPath,
    statusMeta,
    Badge,
    Select,
    Seg,
    RowActions,
    EntityRef,
    QuickLinks,
    ErrorBanner,
    Kv,
    Empty,
    Field,
    StatCard,
    buildSourceAiTask,
    InfoTip,
    Pager,
    TableFrame,
    usePaged,
  } = kit

  interface KnowledgeModuleItem {
    id: string
    name: string
    description: string
    status: string
    ruleCount: number
    caseCount: number
    updatedAt: string
  }

  interface AnalysisTpItem {
    id: string
    title: string
    moduleId: string | null
    category: string
    priority: string
    status: string
    updatedAt: string
  }

  interface AnalysisRuleItem {
    id: string
    moduleId: string | null
    title: string
    content: string
    status: string
    updatedAt: string
  }

  interface SourceAnalyzeResult {
    summary: string
    risks: string[]
    testSuggestions: string[]
    model: string
    range?: string
    commit?: string
  }

  /** 知识库：把需求文档、功能模块、业务规则、测试点与经验沉淀汇总为只读视图。 */
  function KnowledgePage(): JSX.Element {
    const overview = useLoad<OverviewData>(() => call('/tp/api/overview'), [])
    const docs = useLoad<{ items: DocItem[] }>(() => call('/tp/api/docs'), [])
    const modules = useLoad<{ items: KnowledgeModuleItem[] }>(() => call('/tp/api/function-modules'), [])
    const experiences = useLoad<{ items: ExperienceItem[] }>(() => call('/tp/api/experiences'), [])
    const counts = overview.data?.counts
    const docItems = docs.data?.items ?? []
    const moduleItems = modules.data?.items ?? []
    const experienceItems = experiences.data?.items ?? []
    return h(
      'div',
      { className: 'tp-stack' },
      h(ErrorBanner, { error: overview.error ?? docs.error ?? modules.error ?? experiences.error }),
      h(
        'div',
        { className: 'tp-grid' },
        h(StatCard, { label: '需求文档', value: counts?.docs ?? docItems.length }),
        h(StatCard, { label: '功能模块', value: counts?.functionModules ?? moduleItems.length }),
        h(StatCard, { label: '业务规则', value: counts?.businessRules ?? '—' }),
        h(StatCard, { label: '测试点', value: counts?.testpoints ?? '—' }),
        h(StatCard, { label: '经验沉淀', value: experienceItems.length }),
      ),
      h('div', { className: 'tp-analysis-muted' }, '知识库汇总文档、功能模块、业务规则、测试点与经验沉淀；正文编辑在「项目文档」，模块与规则分别在「功能模块」「业务规则」维护。'),
      h(QuickLinks, {
        links: [
          { label: '维护项目文档', moduleId: 'testsuite', pageId: 'docs' },
          { label: '维护功能模块', moduleId: 'testsuite', pageId: 'function-modules' },
          { label: '维护业务规则', moduleId: 'testsuite', pageId: 'business-rules' },
          { label: '维护测试点', moduleId: 'testsuite', pageId: 'testpoints' },
          { label: '记经验', moduleId: 'testsuite', pageId: 'experience' },
        ],
      }),
      h(
        'div',
        { className: 'tp-panel' },
        h('div', { className: 'tp-panel-head' }, h('h3', null, '模块知识卡片（' + moduleItems.length + '）')),
        moduleItems.length === 0
          ? h(Empty, { text: '暂无功能模块', hint: '先在「功能模块」新建，或由 AI 从需求文档生成草稿。' })
          : h(
              'div',
              { className: 'tp-grid' },
              moduleItems.map((mod) =>
                h(
                  'div',
                  { key: mod.id, className: 'tp-card' },
                  h('div', { className: 'tp-row', style: { justifyContent: 'space-between', gap: 8, alignItems: 'center' } }, h('strong', null, mod.name), h(Badge, { status: mod.status })),
                  h('div', { className: 'tp-hint' }, mod.id + ' · 业务规则 ' + mod.ruleCount + ' · 用例 ' + mod.caseCount),
                  mod.description ? h('div', { className: 'tp-hint tp-ellipsis', title: mod.description }, mod.description) : null,
                ),
              ),
            ),
      ),
      h(
        'div',
        { className: 'tp-panel' },
        h('div', { className: 'tp-panel-head' }, h('h3', null, '需求文档（' + docItems.length + '）')),
        docItems.length === 0
          ? h(Empty, { text: '暂无需求文档', hint: '前往「项目文档」粘贴 PRD 文本或上传文件。' })
          : h(
              'table',
              { className: 'tp-table' },
              h('thead', null, h('tr', null, h('th', null, '编号'), h('th', null, '标题'), h('th', null, '格式'), h('th', null, '状态'), h('th', null, '更新时间'))),
              h(
                'tbody',
                null,
                docItems.map((doc) =>
                  h(
                    'tr',
                    { key: doc.id },
                    h('td', { className: 'tp-mono' }, doc.id),
                    h('td', { className: 'tp-ellipsis', title: doc.title }, doc.title),
                    h('td', null, doc.format),
                    h('td', null, h(Badge, { status: doc.status })),
                    h('td', { className: 'tp-hint' }, nowText(doc.updatedAt)),
                  ),
                ),
              ),
            ),
      ),
      h(
        'div',
        { className: 'tp-panel' },
        h('div', { className: 'tp-panel-head' }, h('h3', null, '经验沉淀（' + experienceItems.length + '）')),
        experienceItems.length === 0
          ? h(Empty, { text: '暂无经验沉淀', hint: '记录排障经验与可复用的测试方法，便于团队共享。' })
          : h(
              'table',
              { className: 'tp-table' },
              h('thead', null, h('tr', null, h('th', null, '编号'), h('th', null, '标题'), h('th', null, '标签'), h('th', null, '更新时间'))),
              h(
                'tbody',
                null,
                experienceItems.slice(0, 10).map((item) =>
                  h(
                    'tr',
                    { key: item.id },
                    h('td', { className: 'tp-mono' }, item.id),
                    h('td', { className: 'tp-ellipsis', title: item.title }, item.title),
                    h('td', { className: 'tp-hint' }, item.tags.length > 0 ? item.tags.join(' · ') : '—'),
                    h('td', { className: 'tp-hint' }, nowText(item.meta.updatedAt)),
                  ),
                ),
              ),
            ),
      ),
    )
  }

  /** 业务分析：按功能模块查看测试点/规则/梳理范围，并可对当前源码版本发起 AI 分析（视频演示页）。 */
  function BusinessAnalysisPage(): JSX.Element {
    const modules = useLoad<{ items: KnowledgeModuleItem[] }>(() => call('/tp/api/function-modules'), [])
    const testpoints = useLoad<{ items: AnalysisTpItem[] }>(() => call('/tp/api/testpoints'), [])
    const rules = useLoad<{ items: AnalysisRuleItem[] }>(() => call('/tp/api/business-rules'), [])
    const cases = useLoad<{ items: CaseItem[] }>(() => call('/tp/api/cases'), [])
    const clarifications = useLoad<{ items: ClarificationItem[] }>(() => call('/tp/api/clarifications'), [])
    const source = useLoad<SourceOverviewItem>(() => call('/tp/api/source/overview'), [])
    const [selectedId, setSelectedId] = useState('')
    const [tab, setTab] = useState('testpoints')
    const [busy, setBusy] = useState(false)
    const [analysis, setAnalysis] = useState<SourceAnalyzeResult | null>(null)
    const [error, setError] = useState<string | null>(null)
    const [selectedVersion, setSelectedVersion] = useState('')
    // AI 会话联动：把当前源码版本上下文带到「测试模式」会话里，由 Agent 边分析边写草稿。
    const [aiBusy, setAiBusy] = useState(false)
    const [aiError, setAiError] = useState<string | null>(null)
    const [aiSessionId, setAiSessionId] = useState<string | null>(null)
    const moduleItems = modules.data?.items ?? []
    const selected = moduleItems.filter((item) => item.id === selectedId)[0] ?? moduleItems[0] ?? null
    const activeId = selected ? selected.id : ''
    const tpItems = (testpoints.data?.items ?? []).filter((item) => item.moduleId === activeId)
    const ruleItems = (rules.data?.items ?? []).filter((item) => item.moduleId === activeId)
    const caseCount = (cases.data?.items ?? []).filter((item) => item.moduleId === activeId).length
    const openClarifications = (clarifications.data?.items ?? []).filter((item) => item.moduleId === activeId && item.status === 'open')
    const sourceReady = Boolean(source.data && source.data.available !== false)
    const latestCommit = sourceReady ? ((source.data?.commits ?? [])[0] ?? null) : null
    const commits = sourceReady ? (source.data?.commits ?? []) : []
    const selectedCommit = commits.find((commit) => commit.hash === selectedVersion) ?? commits[0] ?? null
    const analyze = async (): Promise<void> => {
      setBusy(true)
      setError(null)
      try {
        const data = await call('/tp/api/source/analyze', {
          method: 'POST',
          body: JSON.stringify({
            hint: selected ? '重点分析功能模块：' + selected.name : undefined,
            commit: selectedCommit ? selectedCommit.hash : undefined,
          }),
        })
        setAnalysis(data as SourceAnalyzeResult)
      } catch (err) {
        setError(toErrorMessage(err))
      } finally {
        setBusy(false)
      }
    }
    const launchAiSession = async (): Promise<void> => {
      setAiBusy(true)
      setAiError(null)
      setAiSessionId(null)
      try {
        const task = await buildSourceAiTask(selectedCommit ? selectedCommit.hash : undefined)
        task.instruction = selected ? task.instruction + '\n本次重点关注功能模块：' + selected.name + '（' + selected.id + '）。' : task.instruction
        const sessionId = await startTestModeAiTask(task)
        setAiSessionId(sessionId)
      } catch (err) {
        setAiError(toErrorMessage(err))
      } finally {
        setAiBusy(false)
      }
    }

    return h(
      'div',
      { className: 'tp-stack' },
      h(ErrorBanner, { error: modules.error ?? error ?? aiError }),
      h(
        'div',
        { className: 'tp-grid' },
        h(StatCard, { label: '功能模块', value: moduleItems.length }),
        h(StatCard, { label: '测试点', value: testpoints.data?.items.length ?? '—' }),
        h(StatCard, { label: '业务规则', value: rules.data?.items.length ?? '—' }),
        h(StatCard, { label: '待澄清', value: (clarifications.data?.items ?? []).filter((item) => item.status === 'open').length }),
      ),
      h(
        'div',
        { className: 'tp-panel' },
        h(
          'div',
          { className: 'tp-panel-head' },
          h('h3', null, '源码版本'),
          h(
            'div',
            { className: 'tp-row', style: { gap: 8, alignItems: 'center' } },
            h('span', { className: 'tp-hint' }, source.data?.branch ?? (source.loading ? '读取中…' : '源码不可用')),
            h(
              Select,
              {
                value: selectedCommit ? selectedCommit.hash : '',
                'aria-label': '源码版本',
                title: selectedCommit ? `${selectedCommit.hash} ${selectedCommit.date} ${selectedCommit.subject}` : '暂无可分析的提交',
                disabled: !selectedCommit,
                className: 'tp-select',
                style: { minWidth: 240, flex: '1 1 300px' },
                onChange: (event: React.ChangeEvent<HTMLSelectElement>) => {
                  setSelectedVersion(event.target.value)
                  setAnalysis(null)
                },
              },
              ...commits.map((commit) => h('option', { key: commit.hash, value: commit.hash }, `${commit.hash} · ${commit.date} · ${commit.subject}`)),
            ),
            h('button', {
              className: 'tp-btn tp-btn-primary',
              disabled: busy || !selectedCommit,
              title: !selectedCommit ? '当前工作区源码不可用或暂无提交，请先在「源码与版本」登记 Git 仓库' : undefined,
              onClick: () => { void analyze() },
            }, busy ? '分析中…' : 'AI 分析此版本'),
            h('button', {
              className: 'tp-btn',
              disabled: aiBusy || !selectedCommit,
              title: !selectedCommit ? '当前工作区源码不可用或暂无提交，请先在「源码与版本」登记 Git 仓库' : undefined,
              onClick: () => { void launchAiSession() },
            }, aiBusy ? '正在新开会话…' : '在会话中分析此版本'),
          ),
        ),
        aiSessionId ? h('div', { className: 'tp-hint' }, '已新开「测试模式」会话：' + aiSessionId + '，可在左侧会话列表查看进度；写回的是草稿测试点/规则。') : null,
        analysis
          ? h(
              'div',
              { className: 'tp-analysis-panel' },
              h('div', { className: 'tp-analysis-title' }, 'AI 变更影响分析'),
              h('p', { className: 'tp-analysis-summary' }, analysis.summary),
              h('div', { className: 'tp-analysis-block' }, h('h5', null, '风险'), h('ul', { className: 'tp-analysis-list' }, analysis.risks.map((item, index) => h('li', { key: index }, item)))),
              h('div', { className: 'tp-analysis-block' }, h('h5', null, '建议补充的测试'), h('ul', { className: 'tp-analysis-list' }, analysis.testSuggestions.map((item, index) => h('li', { key: index }, item)))),
              h('div', { className: 'tp-analysis-foot' }, '分析模型：' + analysis.model + (analysis.range ? ' · 分析范围：' + analysis.range : '') + ' · 只读分析，不写数据'),
            )
          : h('div', { className: 'tp-analysis-muted' }, selectedCommit ? '点击「AI 分析此版本」，会基于所选源码版本（' + selectedCommit.hash + '）相对其父提交的 diff 给出变更摘要、风险与建议补充的测试。' : '当前工作区源码不可用，请先在「源码与版本」登记 Git 仓库后再执行变更影响分析。'),
      ),
      h(
        'div',
        { className: 'tp-analysis-layout' },
        h(
          'div',
          { className: 'tp-panel' },
          h('div', { className: 'tp-panel-head' }, h('h3', null, '功能模块（' + moduleItems.length + '）')),
          moduleItems.length === 0
            ? h(Empty, { text: '暂无功能模块', hint: '先在「功能模块」页新建模块。' })
            : h(
                'div',
                { style: { display: 'flex', flexDirection: 'column', gap: 2, padding: '6px 8px 10px' } },
                moduleItems.map((mod) => {
                  const active = mod.id === activeId
                  return h(
                    'button',
                    {
                      key: mod.id,
                      type: 'button',
                      onClick: () => setSelectedId(mod.id),
                      'aria-pressed': active,
                      style: {
                        textAlign: 'left',
                        border: 0,
                        borderRadius: 8,
                        padding: '8px 10px',
                        cursor: 'pointer',
                        color: 'inherit',
                        font: 'inherit',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: 2,
                        background: active ? 'var(--tp-fill-hover)' : 'transparent',
                      },
                    },
                    h('span', { style: { fontSize: 'var(--tp-fs-base)', fontWeight: active ? 600 : 400 } }, mod.name),
                    h('span', { className: 'tp-hint', style: { fontSize: 'var(--tp-fs-sm)' } }, mod.id + ' · ' + (testpoints.data?.items ?? []).filter((item) => item.moduleId === mod.id).length + ' 个测试点'),
                  )
                }),
              ),
        ),
        selected
          ? h(
              'div',
              { className: 'tp-panel' },
              h(
                'div',
                { className: 'tp-panel-head' },
                h('div', null, h('h3', null, selected.name), h('span', { className: 'tp-hint' }, selected.id + ' · 规则 ' + selected.ruleCount + ' · 用例 ' + selected.caseCount + ' · 待澄清 ' + openClarifications.length)),
                h(Badge, { status: selected.status }),
              ),
              h(
                'div',
                { className: 'tp-tabs', role: 'tablist', 'aria-label': '业务分析视图', style: { margin: '0 0 8px' } },
                h('button', { type: 'button', role: 'tab', 'aria-selected': tab === 'testpoints', tabIndex: tab === 'testpoints' ? 0 : -1, className: 'tp-tab' + (tab === 'testpoints' ? ' tp-tab-active' : ''), onClick: () => setTab('testpoints') }, '测试点（' + tpItems.length + '）'),
                h('button', { type: 'button', role: 'tab', 'aria-selected': tab === 'rules', tabIndex: tab === 'rules' ? 0 : -1, className: 'tp-tab' + (tab === 'rules' ? ' tp-tab-active' : ''), onClick: () => setTab('rules') }, '规则与证据（' + ruleItems.length + '）'),
                h('button', { type: 'button', role: 'tab', 'aria-selected': tab === 'scope', tabIndex: tab === 'scope' ? 0 : -1, className: 'tp-tab' + (tab === 'scope' ? ' tp-tab-active' : ''), onClick: () => setTab('scope') }, '梳理范围'),
              ),
              tab === 'testpoints'
                ? tpItems.length === 0
                  ? h(Empty, { text: '该模块暂无测试点', hint: '前往「测试点」新建，或由 AI 生成草稿。' })
                  : h(
                      'table',
                      { className: 'tp-table' },
                      h('thead', null, h('tr', null, h('th', null, '编号'), h('th', null, '标题'), h('th', null, '分类'), h('th', null, '优先级'), h('th', null, '状态'))),
                      h(
                        'tbody',
                        null,
                        tpItems.map((tp) =>
                          h(
                            'tr',
                            { key: tp.id },
                            h('td', { className: 'tp-mono' }, tp.id),
                            h('td', { className: 'tp-ellipsis', title: tp.title }, tp.title),
                            h('td', null, CATEGORY_LABEL[tp.category] ?? tp.category),
                            h('td', null, tp.priority),
                            h('td', null, h(Badge, { status: tp.status })),
                          ),
                        ),
                      ),
                    )
                : null,
              tab === 'rules'
                ? ruleItems.length === 0
                  ? h(Empty, { text: '该模块暂无业务规则', hint: '前往「业务规则」新建规则。' })
                  : h(
                      'div',
                      { className: 'tp-stack' },
                      h(
                        'table',
                        { className: 'tp-table' },
                        h('thead', null, h('tr', null, h('th', null, '编号'), h('th', null, '规则'), h('th', null, '状态'), h('th', null, '更新时间'))),
                        h(
                          'tbody',
                          null,
                          ruleItems.map((rule) =>
                            h(
                              'tr',
                              { key: rule.id },
                              h('td', { className: 'tp-mono' }, rule.id),
                              h('td', { className: 'tp-ellipsis', title: rule.title }, rule.title),
                              h('td', null, h(Badge, { status: rule.status })),
                              h('td', { className: 'tp-hint' }, nowText(rule.updatedAt)),
                            ),
                          ),
                        ),
                      ),
                      h(
                        'div',
                        { className: 'tp-analysis-panel' },
                        h('div', { className: 'tp-analysis-title' }, '代码证据'),
                        h('div', { className: 'tp-analysis-muted' }, '当前版本未接入代码索引，暂以「源码与版本」页的最近提交作为版本线索；接入代码检索后再补充逐条规则的文件/行号证据。'),
                        latestCommit ? h('div', { className: 'tp-mono', style: { fontSize: 'var(--tp-fs-sm)' } }, latestCommit.hash + ' ' + latestCommit.subject) : null,
                      ),
                    )
                : null,
              tab === 'scope'
                ? h(
                    'div',
                    { className: 'tp-stack' },
                    h('p', { className: 'tp-analysis-summary' }, selected.description ? selected.description : '该模块还没有填写说明。'),
                    h(
                      'dl',
                      { className: 'tp-kv' },
                      h(Kv, { label: '模块编号' }, selected.id),
                      h(Kv, { label: '业务规则' }, String(selected.ruleCount)),
                      h(Kv, { label: '测试用例' }, String(selected.caseCount) + '（当前模块 ' + caseCount + '）'),
                      h(Kv, { label: '测试点' }, String(tpItems.length)),
                      h(Kv, { label: '待澄清' }, String(openClarifications.length)),
                      h(Kv, { label: '最近更新' }, nowText(selected.updatedAt)),
                    ),
                    openClarifications.length > 0
                      ? h(
                          'div',
                          { className: 'tp-analysis-block' },
                          h('h5', null, '待澄清事项'),
                          h('ul', { className: 'tp-gap-list' }, openClarifications.map((item) => h('li', { key: item.id }, item.title + (item.detail ? '：' + item.detail : '')))),
                        )
                      : h('div', { className: 'tp-analysis-muted' }, '该模块没有待澄清事项。'),
                  )
                : null,
            )
          : h('div', { className: 'tp-panel' }, h(Empty, { text: '先在「功能模块」建立功能模块，业务分析会按模块汇总测试点、规则与待澄清。' })),
      ),
    )
  }

  /** 变更影响：3 标签收口（变更影响分析 / 回归清单与批次 / 仓库与基线配置）。 */
  function ChangeImpactPage(): JSX.Element {
    const [activeTab, setActiveTab] = useState<'impact' | 'regression' | 'config'>('impact')
    const [selectedVersion, setSelectedVersion] = useState('')
    const source = useLoad<SourceOverviewItem>(() => call('/tp/api/source/overview'), [])
    const modules = useLoad<{ items: KnowledgeModuleItem[] }>(() => call('/tp/api/function-modules'), [])
    const webScripts = useLoad<{ items: Array<{ id: string; name: string }> }>(() => call('/tp/api/webscripts?limit=200').catch(() => ({ items: [] })), [])
    const batchRuns = useLoad<{
      items: Array<{
        id: string
        kind: string
        scope?: string
        status: string
        childRunIds: string[]
        counts: { total: number; passed: number; failed: number }
        createdAt: string
      }>
    }>(() => call('/tp/api/batch-runs'), [])
    const [hint, setHint] = useState('')
    const [busy, setBusy] = useState(false)
    const [analysis, setAnalysis] = useState<SourceAnalyzeResult | null>(null)
    const [error, setError] = useState<string | null>(null)
    const [dirDraft, setDirDraft] = useState('')
    const [configBusy, setConfigBusy] = useState(false)
    const [configMsg, setConfigMsg] = useState('')
    const [regPlanBusy, setRegPlanBusy] = useState(false)
    const [regConfirmBusy, setRegConfirmBusy] = useState(false)
    const [regPlan, setRegPlan] = useState<{ confirmedWebIds: string[]; skippedDraftWebIds: string[] } | null>(null)
    const [selectedScripts, setSelectedScripts] = useState<string[]>([])
    const [regNotice, setRegNotice] = useState<string | null>(null)

    usePageAction<FunctionalFilterPayload>(FUNCTIONAL_ACTIONS.openChangeImpact, (payload) => {
      if (payload?.tab === 'regression' || payload?.tab === 'config' || payload?.tab === 'impact') {
        setActiveTab(payload.tab)
      }
    })
    useEffect(() => {
      if (source.data?.sourceDir) setDirDraft(source.data.sourceDir)
    }, [source.data?.sourceDir])

    const webScriptMap = new Map((webScripts.data?.items ?? []).map((s) => [s.id, s.name]))

    const buildRegressionPlan = async (): Promise<void> => {
      setRegPlanBusy(true)
      setError(null)
      setRegNotice(null)
      try {
        const res = (await call('/tp/api/source/regression-plan', {
          method: 'POST',
          body: JSON.stringify({ changedFilesCount: source.data?.status?.length ?? 0 }),
        })) as { confirmedWebIds: string[]; skippedDraftWebIds: string[] }
        setRegPlan(res)
        setSelectedScripts(res.confirmedWebIds ?? [])
        setRegNotice(`已生成回归范围：${(res.confirmedWebIds ?? []).length} 个已确认脚本纳入候选，已跳过 ${(res.skippedDraftWebIds ?? []).length} 个草稿脚本。`)
      } catch (err) {
        setError(toErrorMessage(err))
      } finally {
        setRegPlanBusy(false)
      }
    }
    const confirmRegressionBatch = async (): Promise<void> => {
      const ok = await confirmDialog(
        `确认执行合并 L2 回归确认？将创建变更回归父批次（共 ${selectedScripts.length} 个已确认脚本）并写入审计日志。`,
        { title: '合并 L2 确认：变更精准回归', confirmLabel: '确认并创建回归批次' },
      )
      if (!ok) return
      setRegConfirmBusy(true)
      setError(null)
      try {
        const res = (await call('/tp/api/source/regression-confirm', {
          method: 'POST',
          body: JSON.stringify({ scriptIds: selectedScripts }),
        })) as { batch?: { id: string } }
        setRegNotice(`已通过合并 L2 确认创建回归批次 ${res.batch?.id ?? ''}，可前往「测试报告」查看父子批次汇总。`)
        batchRuns.reload()
      } catch (err) {
        setError(toErrorMessage(err))
      } finally {
        setRegConfirmBusy(false)
      }
    }
    const regressionBatches = (batchRuns.data?.items ?? []).filter((b) => b.kind === 'regression')
    const saveSourceDir = async (): Promise<void> => {
      setConfigBusy(true)
      setError(null)
      setConfigMsg('')
      try {
        const data = (await call('/tp/api/source/config', { method: 'PATCH', body: JSON.stringify({ sourceDir: dirDraft.trim() }) })) as { sourceDir?: string }
        setConfigMsg('源码目录已保存：' + (data.sourceDir ?? dirDraft.trim()))
        source.reload()
      } catch (err) {
        setError(toErrorMessage(err))
      } finally {
        setConfigBusy(false)
      }
    }
    const saveBaseline = async (commitHash?: string): Promise<void> => {
      setConfigBusy(true)
      setError(null)
      setConfigMsg('')
      try {
        const data = (await call('/tp/api/source/baseline', {
          method: 'POST',
          body: JSON.stringify(commitHash ? { commit: commitHash } : {}),
        })) as { baseline?: string }
        setConfigMsg('已设置分析基线：' + (data.baseline ?? commitHash ?? ''))
        source.reload()
      } catch (err) {
        setError(toErrorMessage(err))
      } finally {
        setConfigBusy(false)
      }
    }
    const analyze = async (): Promise<void> => {
      setBusy(true)
      setError(null)
      try {
        const data = await call('/tp/api/source/analyze', { method: 'POST', body: JSON.stringify({ hint: hint.trim() ? hint.trim() : undefined, commit: selectedCommit?.hash }) })
        setAnalysis(data as SourceAnalyzeResult)
      } catch (err) {
        setError(toErrorMessage(err))
      } finally {
        setBusy(false)
      }
    }
    const sourceReady = Boolean(source.data && source.data.available !== false)
    const commits = sourceReady ? (source.data?.commits ?? []) : []
    const selectedCommit = commits.find((commit) => commit.hash === selectedVersion) ?? commits[0] ?? null
    const moduleItems = modules.data?.items ?? []
    const analysisText = analysis ? [analysis.summary].concat(analysis.risks, analysis.testSuggestions, hint.trim() ? [hint.trim()] : []).join(' ') : ''
    const affected = analysis ? moduleItems.filter((mod) => analysisText.indexOf(mod.name) >= 0 || analysisText.indexOf(mod.id) >= 0) : []
    const latest = commits[0] ?? null

    return h(
      'div',
      { className: 'tp-stack' },
      h(ErrorBanner, { error: modules.error ?? error }),
      configMsg
        ? h(
            'div',
            { className: 'tp-callout tp-callout-success', role: 'status' },
            h('span', null, configMsg),
            h('button', { type: 'button', className: 'tp-btn tp-btn-sm', onClick: () => setConfigMsg('') }, '知道了'),
          )
        : null,
      h(
        'div',
        { className: 'tp-toolbar tp-toolbar-spread' },
        h(Seg, {
          value: activeTab,
          items: [
            { value: 'impact', label: '影响分析' },
            { value: 'regression', label: '回归清单与批次' },
            { value: 'config', label: '仓库与基线' },
          ],
          onChange: (v: string) => setActiveTab(v as 'impact' | 'regression' | 'config'),
        }),
        h(
          'div',
          { className: 'tp-toolbar' },
          sourceReady && source.data
            ? h('span', { className: 'tp-hint tp-mono' }, `${source.data.branch}${source.data.baseline ? ` · 基线 ${source.data.baseline.slice(0, 8)}` : ''}`)
            : h('span', { className: 'tp-pill tp-pill-amber' }, '源码未配置'),
          h('button', { type: 'button', className: 'tp-btn tp-btn-sm', disabled: source.loading, onClick: () => source.reload() }, source.loading ? '刷新中…' : '刷新'),
        ),
      ),

      activeTab === 'impact'
        ? h(
            'div',
            { className: 'tp-stack' },
            h(
              'div',
              { className: 'tp-panel' },
              h(
                'div',
                { className: 'tp-panel-head' },
                h('h3', null, 'AI 变更影响分析'),
                h('span', { className: 'tp-hint' }, selectedCommit ? `已选 ${selectedCommit.hash.slice(0, 8)} · 基于所选提交相对其父提交的 diff` : '暂无可分析的源码版本'),
              ),
              h(
                'div',
                { className: 'tp-row', style: { alignItems: 'flex-end', flexWrap: 'wrap', padding: '0 16px 12px', gap: 10 } },
                h(
                  'div',
                  { className: 'tp-row', style: { alignItems: 'flex-end', flexWrap: 'wrap', gap: 8, flex: '1 1 100%', minWidth: 0, width: '100%' } },
                  h(
                    Field,
                    { label: '源码版本' },
                    h(Select, {
                      'aria-label': '源码版本',
                      className: 'tp-select',
                      value: selectedCommit?.hash ?? '',
                      disabled: commits.length === 0,
                      title: '选择用于分析变更影响的提交',
                      style: { minWidth: 0, width: '100%', flex: '1 1 200px' },
                      onChange: (event: React.ChangeEvent<HTMLSelectElement>) => {
                        setSelectedVersion(event.target.value)
                        setAnalysis(null)
                      },
                    }, ...commits.map((commit) => h('option', { key: commit.hash, value: commit.hash }, `${commit.hash} · ${commit.date} · ${commit.subject}`))),
                  ),
                ),
                h(
                  'div',
                  { style: { flex: '1 1 280px', maxWidth: 420, minWidth: 0 } },
                  h(Field, { label: '补充说明（可选）' }, h('input', { className: 'tp-input', value: hint, placeholder: '例如重点关注订单与支付链路', onChange: (event: React.ChangeEvent<HTMLInputElement>) => setHint(event.target.value) })),
                ),
                h(
                  'button',
                  {
                    type: 'button',
                    className: 'tp-btn tp-btn-primary',
                    disabled: busy || !selectedCommit,
                    title: !sourceReady ? '请先到「仓库与基线」登记 Git 仓库目录' : !selectedCommit ? '当前仓库暂无可分析的提交' : undefined,
                    onClick: () => { void analyze() },
                  },
                  busy ? '分析中…' : '分析变更影响',
                ),
                !sourceReady
                  ? h('button', { type: 'button', className: 'tp-btn', onClick: () => setActiveTab('config') }, '去配置源码目录')
                  : null,
              ),
              analysis
                ? h(
                    'div',
                    { className: 'tp-analysis-panel' },
                    h('p', { className: 'tp-analysis-summary' }, analysis.summary),
                    h('div', { className: 'tp-analysis-block' }, h('h5', null, '风险'), h('ul', { className: 'tp-analysis-list' }, analysis.risks.map((item, index) => h('li', { key: index }, item)))),
                    h('div', { className: 'tp-analysis-block' }, h('h5', null, '建议补充的测试'), h('ul', { className: 'tp-analysis-list' }, analysis.testSuggestions.map((item, index) => h('li', { key: index }, item)))),
                    h('div', { className: 'tp-analysis-foot' }, `分析模型：${analysis.model}${analysis.range ? ` · 分析范围：${analysis.range}` : ''} · 结果只读，不回写用例`),
                  )
                : h('div', { className: 'tp-analysis-muted' }, sourceReady ? '选择源码版本后点击「分析变更影响」，查看该提交相对其父提交的变更摘要、风险与建议补充的测试。' : '当前工作区源码不可用，请先切换到「仓库与基线」登记 Git 目录。'),
            ),
            h(
              'div',
              { className: 'tp-panel' },
              h('div', { className: 'tp-panel-head' }, h('h3', null, `可能受影响的模块（${affected.length}）`)),
              analysis === null
                ? h(Empty, { text: '完成一次变更分析后，这里会列出命中名称或编号的功能模块。' })
                : affected.length === 0
                  ? h(Empty, { text: '本次分析文本没有命中已有功能模块。' })
                  : h(
                      'table',
                      { className: 'tp-table' },
                      h('thead', null, h('tr', null, h('th', null, '功能模块'), h('th', null, '业务规则'), h('th', null, '测试用例'), h('th', null, '状态'), h('th', null, '操作'))),
                      h(
                        'tbody',
                        null,
                        affected.map((mod) =>
                          h(
                            'tr',
                            { key: mod.id },
                            h('td', null, h(EntityRef, { id: mod.id, name: mod.name })),
                            h('td', { className: 'tp-mono' }, String(mod.ruleCount)),
                            h('td', { className: 'tp-mono' }, String(mod.caseCount)),
                            h('td', null, h(Badge, { status: mod.status })),
                            h(
                              'td',
                              null,
                              h(RowActions, {
                                direct: [
                                  {
                                    label: '测试点',
                                    onClick: () => requestPageAction('testsuite', 'testpoints', FUNCTIONAL_ACTIONS.filterTestpoints, { moduleId: mod.id, label: `受影响模块：${mod.name}` }),
                                  },
                                  {
                                    label: '用例',
                                    onClick: () => requestPageAction('testsuite', 'cases', FUNCTIONAL_ACTIONS.filterCases, { moduleId: mod.id, label: `受影响模块：${mod.name}` }),
                                  },
                                ],
                              }),
                            ),
                          ),
                        ),
                      ),
                    ),
            ),
          )
        : null,

      activeTab === 'regression'
        ? h(
            'div',
            { className: 'tp-stack' },
            h(
              'div',
              { className: 'tp-panel' },
              h(
                'div',
                { className: 'tp-panel-head' },
                h('h3', null, '变更精准回归（合并 L2 确认与批次汇总）', h(InfoTip, { text: '自动过滤草稿脚本，经人工 L2 确认后生成跨端回归批次。' })),
                h(
                  'div',
                  { className: 'tp-row', style: { gap: 8, flexWrap: 'wrap' } },
                  h('button', { type: 'button', className: 'tp-btn tp-btn-sm', disabled: regPlanBusy, onClick: () => { void buildRegressionPlan() } }, regPlanBusy ? '计算中…' : '生成回归计划'),
                  h(
                    'button',
                    {
                      type: 'button',
                      className: 'tp-btn tp-btn-sm tp-btn-primary',
                      disabled: regConfirmBusy || !regPlan,
                      title: !regPlan ? '请先点击「生成回归计划」筛选已确认脚本' : undefined,
                      onClick: () => { void confirmRegressionBatch() },
                    },
                    regConfirmBusy ? '确认中…' : `合并 L2 确认触发回归（${selectedScripts.length}）`,
                  ),
                  h('button', { type: 'button', className: 'tp-btn tp-btn-sm', onClick: () => navigateWorkbench('api', 'reports') }, '批次汇总报告 →'),
                ),
              ),
              regNotice ? h('div', { className: 'tp-callout tp-callout-info', style: { margin: '0 16px 12px' } }, h('span', null, regNotice)) : null,
              regPlan
                ? h(
                    'div',
                    { className: 'tp-stack', style: { padding: '0 16px 12px' } },
                    h(
                      'div',
                      { className: 'tp-row', style: { gap: 8, flexWrap: 'wrap', alignItems: 'center' } },
                      h('span', { className: 'tp-pill tp-pill-green' }, `已确认候选 ${regPlan.confirmedWebIds.length}`),
                      h('span', { className: 'tp-pill tp-pill-amber' }, `已跳过草稿 ${regPlan.skippedDraftWebIds.length}`),
                    ),
                    regPlan.confirmedWebIds.length > 0
                      ? h(
                          'div',
                          { className: 'tp-row', style: { gap: 10, flexWrap: 'wrap' } },
                          ...regPlan.confirmedWebIds.map((sid) =>
                            h(
                              'label',
                              { key: sid, className: 'tp-check-inline' },
                              h('input', {
                                type: 'checkbox',
                                checked: selectedScripts.includes(sid),
                                onChange: (e: React.ChangeEvent<HTMLInputElement>) =>
                                  setSelectedScripts((prev) => (e.target.checked ? Array.from(new Set([...prev, sid])) : prev.filter((id) => id !== sid))),
                              }),
                              h(EntityRef, { id: sid, name: webScriptMap.get(sid) ?? null }),
                            ),
                          ),
                        )
                      : h('div', { className: 'tp-hint' }, '当前工作区暂无已确认的自动化脚本可纳入精准回归。'),
                  )
                : h('div', { className: 'tp-hint', style: { padding: '0 16px 12px' } }, '点击「生成回归计划」按变更上限筛选已确认脚本，草稿脚本自动跳过。'),
              regressionBatches.length > 0
                ? h(
                    'table',
                    { className: 'tp-table' },
                    h('thead', null, h('tr', null, h('th', null, '批次编号'), h('th', null, '范围'), h('th', null, '状态'), h('th', null, '脚本数'), h('th', null, '创建时间'), h('th', null, '操作'))),
                    h(
                      'tbody',
                      null,
                      regressionBatches.slice(0, 6).map((b) =>
                        h(
                          'tr',
                          { key: b.id },
                          h('td', { className: 'tp-mono' }, b.id),
                          h('td', null, b.scope ?? 'cross_end'),
                          h('td', null, h(Badge, { status: b.status })),
                          h('td', { className: 'tp-mono' }, `${b.counts?.passed ?? 0}/${b.counts?.total ?? b.childRunIds.length}`),
                          h('td', { className: 'tp-mono' }, nowText(b.createdAt)),
                          h('td', null, h('button', { type: 'button', className: 'tp-btn tp-btn-sm', onClick: () => navigateWorkbench('api', 'reports') }, '查看汇总')),
                        ),
                      ),
                    ),
                  )
                : null,
            ),
            h(RegressionPage, null),
          )
        : null,

      activeTab === 'config'
        ? h(
            'div',
            { className: 'tp-panel' },
            h('div', { className: 'tp-panel-head' }, h('h3', null, '源码仓库与基线配置')),
            h(
              'div',
              { className: 'tp-row', style: { gap: 8, alignItems: 'center', padding: '0 16px 12px', flexWrap: 'wrap' } },
              h('input', {
                className: 'tp-input',
                style: { flex: '1 1 320px' },
                value: dirDraft,
                placeholder: '源码目录（留空则使用当前测试工作区路径）',
                onChange: (event: React.ChangeEvent<HTMLInputElement>) => setDirDraft(event.target.value),
              }),
              h('button', { type: 'button', className: 'tp-btn', disabled: configBusy, onClick: () => { void saveSourceDir() } }, configBusy ? '保存中…' : '保存目录'),
              h(
                'button',
                {
                  type: 'button',
                  className: 'tp-btn tp-btn-primary',
                  disabled: configBusy || !sourceReady,
                  title: !sourceReady ? '请先登记有效 Git 仓库目录' : undefined,
                  onClick: () => { void saveBaseline() },
                },
                configBusy ? '保存中…' : '保存 HEAD 为基线',
              ),
            ),
            source.loading
              ? h('div', { className: 'tp-hint', style: { padding: '0 16px 14px' } }, '加载中…')
              : sourceReady && source.data
                ? h(
                    'div',
                    { className: 'tp-stack', style: { padding: '0 16px 16px' } },
                    h(
                      'dl',
                      { className: 'tp-kv' },
                      h(Kv, { label: '仓库' }, h('span', { title: source.data.repo }, shortRepoPath(source.data.repo))),
                      h(Kv, { label: '分支' }, source.data.branch),
                      h(Kv, { label: '当前基线' }, source.data.baseline ? source.data.baseline.slice(0, 10) : '未设置（默认分析最近一次提交）'),
                      h(Kv, { label: '工作区变更' }, `${source.data.status.length} 个文件`),
                      h(Kv, { label: '最新提交' }, latest ? `${latest.hash} · ${latest.date} · ${latest.subject}` : '暂无提交'),
                    ),
                    commits.length > 0
                      ? h(
                          'table',
                          { className: 'tp-table' },
                          h('thead', null, h('tr', null, h('th', null, '提交'), h('th', null, '日期'), h('th', null, '作者'), h('th', null, '说明'), h('th', { style: { width: 112 } }, '操作'))),
                          h(
                            'tbody',
                            null,
                            commits.slice(0, 10).map((commit) =>
                              h(
                                'tr',
                                { key: commit.hash },
                                h('td', { className: 'tp-mono' }, commit.hash),
                                h('td', null, formatDate(commit.date)),
                                h('td', null, commit.author),
                                h('td', { className: 'tp-ellipsis', title: commit.subject }, commit.subject),
                                h(
                                  'td',
                                  null,
                                  h(
                                    'button',
                                    {
                                      type: 'button',
                                      className: 'tp-btn tp-btn-sm',
                                      disabled: configBusy,
                                      onClick: () => { void saveBaseline(commit.hash) },
                                    },
                                    '设为基线',
                                  ),
                                ),
                              ),
                            ),
                          ),
                        )
                      : null,
                  )
                : h(Empty, { text: '源码不可用', hint: `${source.data?.reason || source.error || '当前工作区不是 Git 仓库或未登记源码目录'}；可在上方填写 Git 仓库路径并保存。` }),
          )
        : null,
    )
  }

  interface RegressionListEntry {
    key: string
    kind: string
    objectId: string
    title: string
    moduleId: string
    reason: string
  }

  /** 回归清单：由未关闭缺陷、最近失败运行、无对应用例的测试点/规则派生（只读，不写库）。 */
  function RegressionPage(): JSX.Element {
    const testpoints = useLoad<{ items: AnalysisTpItem[] }>(() => call('/tp/api/testpoints'), [])
    const rules = useLoad<{ items: AnalysisRuleItem[] }>(() => call('/tp/api/business-rules'), [])
    const runs = useLoad<{ items: RunRecord[] }>(() => call('/tp/api/runs?limit=100'), [])
    const defects = useLoad<{ items: DefectRecord[] }>(() => call('/tp/api/defects'), [])
    const modules = useLoad<{ items: KnowledgeModuleItem[] }>(() => call('/tp/api/function-modules'), [])
    const [kindFilter, setKindFilter] = useState('')
    const [moduleFilter, setModuleFilter] = useState('')
    const tpItems = testpoints.data?.items ?? []
    const ruleItems = rules.data?.items ?? []
    const runItems = runs.data?.items ?? []
    const defectItems = defects.data?.items ?? []
    const moduleItems = modules.data?.items ?? []
    const caseCountByModule: Record<string, number> = {}
    moduleItems.forEach((mod) => { caseCountByModule[mod.id] = mod.caseCount })
    const cutoff = Date.now() - 14 * 24 * 60 * 60 * 1000
    const entries: RegressionListEntry[] = []
    if (isDefectModuleVisible()) {
      defectItems.forEach((defect) => {
        if (defect.status === 'closed') return
        entries.push({ key: 'defect:' + defect.id, kind: '缺陷', objectId: defect.id, title: defect.title, moduleId: '', reason: '未关闭（' + DEFECT_STATUS_LABEL[defect.status] + '）：' + (DEFECT_SEVERITY_LABEL[defect.severity] ?? defect.severity) + (defect.runId ? ' · 关联运行 ' + defect.runId : '') })
      })
    }
    runItems.forEach((run) => {
      if (run.status !== 'failed' && run.status !== 'error') return
      const started = Date.parse(run.startedAt)
      if (Number.isFinite(started) && started < cutoff) return
      entries.push({ key: 'run:' + run.id, kind: '运行', objectId: run.id, title: run.request.method + ' ' + run.request.url, moduleId: '', reason: '最近执行 ' + statusMeta(run.status).label + (run.error ? '：' + run.error.slice(0, 80) : '') })
    })
    tpItems.forEach((tp) => {
      if (tp.status !== 'confirmed') return
      if ((caseCountByModule[tp.moduleId ?? ''] ?? 0) > 0) return
      entries.push({ key: 'tp:' + tp.id, kind: '测试点', objectId: tp.id, title: tp.title, moduleId: tp.moduleId ?? '', reason: '所在模块还没有测试用例，回归时需人工确认' })
    })
    ruleItems.forEach((rule) => {
      if (rule.status !== 'confirmed') return
      if ((caseCountByModule[rule.moduleId ?? ''] ?? 0) > 0) return
      entries.push({ key: 'rule:' + rule.id, kind: '业务规则', objectId: rule.id, title: rule.title, moduleId: rule.moduleId ?? '', reason: '所在模块还没有测试用例，规则未被覆盖' })
    })
    const kinds = entries.map((item) => item.kind).filter((value, index, list) => list.indexOf(value) === index)
    const filtered = entries.filter((item) => (kindFilter ? item.kind === kindFilter : true) && (moduleFilter ? (item.moduleId || 'none') === moduleFilter : true))
    const pagedEntries = usePaged(filtered)
    const moduleName = (id: string): string => {
      if (!id) return '—'
      const hit = moduleItems.filter((mod) => mod.id === id)[0]
      return hit ? hit.name : id
    }
    return h(
      'div',
      { className: 'tp-stack' },
      h(ErrorBanner, { error: testpoints.error ?? rules.error ?? runs.error ?? (isDefectModuleVisible() ? defects.error : null) ?? modules.error }),
      h(
        'div',
        { className: 'tp-grid' },
        h(StatCard, { label: '回归条目', value: entries.length }),
        isDefectModuleVisible() ? h(StatCard, { label: '未关闭缺陷', value: defectItems.filter((item) => item.status !== 'closed').length }) : null,
        h(StatCard, { label: '失败运行', value: runItems.filter((item) => (item.status === 'failed' || item.status === 'error') && Date.parse(item.startedAt) >= cutoff).length }),
        h(StatCard, { label: '未覆盖测试点', value: entries.filter((item) => item.kind === '测试点').length }),
      ),
      h(
        'div',
        { className: 'tp-panel' },
        h(
          'div',
          { className: 'tp-panel-head' },
          h('h3', null, '回归清单（' + filtered.length + '）', h(InfoTip, { text: isDefectModuleVisible() ? '只读派生：聚合未关闭缺陷、近 14 天失败运行及无用例模块已确认资产。' : '只读派生：聚合近 14 天失败运行及无用例模块已确认资产。' })),
          h(
            'div',
            { className: 'tp-row', style: { gap: 8, alignItems: 'center' } },
            h(Select, { value: kindFilter, 'aria-label': '按类型筛选', onChange: (event: React.ChangeEvent<HTMLSelectElement>) => setKindFilter(event.target.value) }, h('option', { value: '' }, '全部类型'), kinds.map((kind) => h('option', { key: kind, value: kind }, kind))),
            h(
              Select,
              { value: moduleFilter, 'aria-label': '按模块筛选', onChange: (event: React.ChangeEvent<HTMLSelectElement>) => setModuleFilter(event.target.value) },
              h('option', { value: '' }, '全部模块'),
              h('option', { value: 'none' }, '未关联模块'),
              moduleItems.map((mod) => h('option', { key: mod.id, value: mod.id }, mod.name)),
            ),
            h('button', { className: 'tp-btn', onClick: () => { testpoints.reload(); rules.reload(); runs.reload(); defects.reload(); modules.reload() } }, '刷新'),
          ),
        ),
        filtered.length === 0
          ? h(Empty, { text: entries.length === 0 && tpItems.length === 0 && moduleItems.length === 0 ? '还没有测试点与功能模块，暂无可回归的条目。' : entries.length === 0 ? (isDefectModuleVisible() ? '当前没有需要回归的条目：缺陷全已关闭、最近 14 天没有失败运行，测试点与规则都有用例覆盖。' : '当前没有需要回归的条目：最近 14 天没有失败运行，测试点与规则都有用例覆盖。') : '当前筛选条件下没有条目，试试切换类型或模块。' })
          : h(
              TableFrame,
              {
                className: 'tp-table tp-table-fixed tp-table-cols-fixed',
                tableId: 'functional-regression',
                columns: [
                  { label: '类型', width: '10%', compact: true, align: 'center' },
                  { label: '对象', width: '12%', compact: true },
                  { label: '说明', width: '30%' },
                  { label: '功能模块', width: '14%', optional: true },
                  { label: '回归依据', width: '34%' },
                ],
              },
              h(
                'tbody',
                null,
                pagedEntries.items.map((item: RegressionListEntry) =>
                  h(
                    'tr',
                    { key: item.key },
                    h('td', { className: 'tp-nowrap' }, h('span', { className: 'tp-pill' }, item.kind)),
                    h('td', { className: 'tp-mono tp-nowrap' }, item.objectId),
                    h('td', { className: 'tp-col-title' }, h('div', { className: 'tp-clamp-2', title: item.title }, item.title)),
                    h('td', { className: 'tp-hint tp-ellipsis', title: moduleName(item.moduleId) }, moduleName(item.moduleId)),
                    h('td', { className: 'tp-hint' }, h('div', { className: 'tp-clamp-2', title: item.reason }, item.reason)),
                  ),
                ),
              ),
            ),
        h(Pager, { page: pagedEntries.page, total: filtered.length, onPage: pagedEntries.setPage }),
      ),
    )
  }

  /** APP 自动化「快速开始」：新手引导 + 资产概览。 */


  return { KnowledgePage, BusinessAnalysisPage, ChangeImpactPage, RegressionPage }
}
