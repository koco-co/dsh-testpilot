/**
 * 功能测试概览视图。
 */
import type React from 'react'
import type { ClientKit } from '../../kit.js'
import type { AiSessionTask } from '../../prompts.js'
import type { OverviewData, DocItem } from './types.js'
import { isDefectModuleVisible } from '../../workbench-config.js'

export function createOverviewSection(kit: ClientKit) {
  const {
    React,
    h,
    useState,
    call,
    useLoad,
    navigateWorkbench,
    startTestModeAiTask,
    nowText,
    Badge,
    QaButton,
    QaModal,
    QaNavButton,
    QuickStartGrid,
    PageHead,
    ErrorBanner,
    Empty,
    ProgressRow,
    buildRequirementOrganizeTask,
    buildFailureTriageAiTask,
  } = kit

  /** 近 N 天运行趋势折线图：Y 轴刻度、水平网格线、逐点 Tooltip 与峰值标注。 */
  function TrendLineChart(props: { days: Array<{ date: string; passed: number; failed: number }> }): JSX.Element {
    const days = props.days
    const width = 560
    const height = 176
    const padL = 34
    const padR = 14
    const padT = 16
    const padB = 26
    const plotW = width - padL - padR
    const plotH = height - padT - padB
    const rawMax = Math.max(1, ...days.map((day) => Math.max(day.passed, day.failed)))
    const magnitude = Math.pow(10, Math.floor(Math.log10(rawMax)))
    const ratio = rawMax / magnitude
    const step = ratio <= 2 ? magnitude / 2 : ratio <= 5 ? magnitude : magnitude * 2
    const yMax = Math.max(step, Math.ceil(rawMax / step) * step)
    const xAt = (index: number): number => padL + (days.length <= 1 ? plotW / 2 : (index * plotW) / (days.length - 1))
    const yAt = (value: number): number => padT + plotH - (value / yMax) * plotH
    const tickValues = [0, yMax / 2, yMax]
    const pointsOf = (pick: (day: { passed: number; failed: number }) => number): string => days.map((day, index) => `${xAt(index)},${yAt(pick(day))}`).join(' ')
    const peakIndex = days.reduce((best, day, index) => (day.passed + day.failed > days[best].passed + days[best].failed ? index : best), 0)
    const peak = days[peakIndex]
    const totalPassed = days.reduce((sum, day) => sum + day.passed, 0)
    const totalFailed = days.reduce((sum, day) => sum + day.failed, 0)
    const peakText = `峰值 ${peak.date.slice(5)}：通过 ${peak.passed} · 失败 ${peak.failed}`
    return h(
      'div',
      { className: 'qa-trend-chart' },
      h(
        'div',
        { className: 'qa-legend' },
        h('span', { className: 'qa-legend-item' }, h('span', { className: 'qa-legend-dot qa-legend-dot-pass' }), `通过 ${totalPassed}`),
        h('span', { className: 'qa-legend-item' }, h('span', { className: 'qa-legend-dot qa-legend-dot-fail' }), `失败 ${totalFailed}`),
      ),
      h(
        'svg',
        {
          viewBox: `0 0 ${width} ${height}`,
          role: 'img',
          'aria-label': `近 ${days.length} 天运行趋势：通过 ${totalPassed} 次，失败 ${totalFailed} 次，${peakText}`,
          style: { width: '100%', height: 'auto', display: 'block' },
        },
        tickValues.map((tick) =>
          h(
            'g',
            { key: `tick-${tick}` },
            h('line', {
              x1: padL,
              y1: yAt(tick),
              x2: width - padR,
              y2: yAt(tick),
              stroke: 'var(--dsw-alias-border-l1,#eef0f3)',
              strokeWidth: 1,
              strokeDasharray: tick === 0 ? undefined : '3 4',
            }),
            h('text', { x: padL - 8, y: yAt(tick) + 3.5, textAnchor: 'end', fontSize: 10.5, fill: 'var(--dsw-alias-label-tertiary,#8a94a6)' }, String(Math.round(tick))),
          ),
        ),
        h('line', {
          x1: xAt(peakIndex),
          y1: yAt(peak.passed + peak.failed),
          x2: xAt(peakIndex),
          y2: padT + plotH,
          stroke: 'var(--dsw-alias-border-l3,#cfcfcf)',
          strokeDasharray: '2 3',
          strokeWidth: 1,
        }),
        h('polyline', { points: pointsOf((day) => day.passed), fill: 'none', stroke: 'var(--dsw-alias-state-success-primary,#1f9d63)', strokeWidth: 1.8, strokeLinejoin: 'round', strokeLinecap: 'round' }),
        h('polyline', { points: pointsOf((day) => day.failed), fill: 'none', stroke: 'var(--dsw-alias-state-error-primary,#d64545)', strokeWidth: 1.8, strokeLinejoin: 'round', strokeLinecap: 'round' }),
        days.map((day, index) =>
          h(
            'g',
            { key: day.date },
            h('title', null, `${day.date}：通过 ${day.passed} 次，失败 ${day.failed} 次`),
            h('circle', { cx: xAt(index), cy: yAt(day.passed), r: 2.8, fill: 'var(--dsw-alias-state-success-primary,#1f9d63)' }),
            h('circle', { cx: xAt(index), cy: yAt(day.failed), r: 2.8, fill: 'var(--dsw-alias-state-error-primary,#d64545)' }),
            h('text', { x: xAt(index), y: height - 8, textAnchor: 'middle', fontSize: 10.5, fill: 'var(--dsw-alias-label-tertiary,#8a94a6)' }, day.date.slice(5)),
          ),
        ),
        h('text', { x: padL, y: padT - 2, fontSize: 10.5, fill: 'var(--dsw-alias-label-tertiary,#8a94a6)' }, peakText),
      ),
    )
  }

  function OverviewTab(): JSX.Element {
    const overview = useLoad<OverviewData>(() => call('/qa/api/overview'), [])
    const docs = useLoad<{ items: DocItem[] }>(() => call('/qa/api/docs'), [])
    const clarifications = useLoad<{ items: Array<{ id: string; moduleId: string | null; status: string }> }>(() => call('/qa/api/clarifications'), [])
    const [recordsOpen, setRecordsOpen] = useState(false)
    const [aiBusy, setAiBusy] = useState(false)
    const [aiError, setAiError] = useState<string | null>(null)
    const [aiSessionId, setAiSessionId] = useState<string | null>(null)
    const counts = overview.data?.counts
    const progress = overview.data?.progress
    const modules = overview.data?.modules ?? []
    const recentRuns = overview.data?.recentRuns ?? []
    const docItems = docs.data?.items ?? []
    const openClarifications = counts?.openClarifications ?? 0
    const draftRules = progress ? progress.rules.total - progress.rules.confirmed : 0
    const draftTps = progress ? progress.testpoints.total - progress.testpoints.confirmed : 0
    const draftCases = progress ? progress.cases.total - progress.cases.confirmed : 0
    const failedRuns = recentRuns.filter((item) => item.status === 'failed' || item.status === 'error')
    const trendFailed = (overview.data?.runsTrend ?? []).reduce((sum: number, day: any) => sum + (day.failed ?? 0), 0)
    const clarificationByModule = new Map<string, number>()
    for (const item of clarifications.data?.items ?? []) {
      if (item.status !== 'open' || !item.moduleId) continue
      clarificationByModule.set(item.moduleId, (clarificationByModule.get(item.moduleId) ?? 0) + 1)
    }
    const card = (label: string, value: number | undefined, hint: string): JSX.Element =>
      h('div', { className: 'qa-card' }, h('h3', null, label), h('div', { className: 'qa-num' }, value === undefined ? '—' : value), h('div', { className: 'qa-hint' }, hint))
    const refreshAll = (): void => {
      overview.reload()
      docs.reload()
      clarifications.reload()
    }
    const organize = async (): Promise<void> => {
      setAiBusy(true)
      setAiError(null)
      setAiSessionId(null)
      try {
        const task = await buildRequirementOrganizeTask()
        const sessionId = await startTestModeAiTask(task)
        setAiSessionId(sessionId)
      } catch (cause) {
        setAiError(cause instanceof Error ? cause.message : String(cause))
      } finally {
        setAiBusy(false)
      }
    }
    const startFreeTestChat = async (): Promise<void> => {
      setAiBusy(true)
      setAiError(null)
      setAiSessionId(null)
      try {
        const latestFailed = failedRuns[0]
        const task: AiSessionTask = latestFailed
          ? buildFailureTriageAiTask(latestFailed)
          : {
              title: '请结合当前工作区测试资产协助完成以下测试任务：',
              skill: 'qa-requirement-design',
              instruction: [
                '请依据 `qa-requirement-design` 技能的工作流协助处理，具体要求如下：',
                '',
                '1. **资产复用**：优先结合当前工作区已有的文档、规则、测试点与接口资产进行分析。',
                '2. **草稿沉淀**：涉及新增规则、测试点或用例时，统一以草稿形式写入，等待人工确认。',
                '',
                '测试目标：（请补充具体任务，例如：将新需求拆解为测试点、为登录接口设计异常用例或排查某次运行报错）',
              ].join('\n'),
              context: [
                `- 当前资产：需求文档 ${counts?.docs ?? 0} 份、功能模块 ${counts?.functionModules ?? 0} 个、业务规则 ${counts?.businessRules ?? 0} 条、测试点 ${counts?.testpoints ?? 0} 个、接口 ${counts?.interfaces ?? 0} 个`,
              ].join('\n'),
            }
        const sessionId = await startTestModeAiTask(task)
        setAiSessionId(sessionId)
      } catch (cause) {
        setAiError(cause instanceof Error ? cause.message : String(cause))
      } finally {
        setAiBusy(false)
      }
    }
    return h(
      'div',
      { className: 'qa-grid', style: { gridTemplateColumns: '1fr' } },
      h(ErrorBanner, { error: overview.error ?? aiError }),
      h(PageHead, {
        title: '快速开始',
        subtitle: '聚焦功能测试全流程：从需求文档拆解业务规则、测试点与功能用例，并在下方查看当前设计进度。',
        actions: [
          h(QaButton, { key: 'refresh', size: 'sm', onClick: refreshAll, title: '重新拉取功能测试资产与文档' }, '刷新'),
          h(QaButton, {
            key: 'organize',
            size: 'sm',
            onClick: () => { void organize() },
            disabled: aiBusy,
            title: '新开测试模式会话并预填提示词，把需求文档拆解为业务规则与测试点草稿',
          }, aiBusy ? '准备中…' : '整理需求'),
          h(QaButton, { key: 'records', size: 'sm', onClick: () => setRecordsOpen(true), title: '查看最近的需求文档与整理结果' }, '需求整理记录'),
          h(QaNavButton, { key: 'knowledge', moduleId: 'testsuite', pageId: 'knowledge', size: 'sm' }, '知识库'),
          h(QaNavButton, { key: 'testpoints', moduleId: 'testsuite', pageId: 'testpoints', size: 'sm', variant: 'primary' }, '查看测试点'),
        ],
      }),
      aiSessionId ? h('div', { className: 'qa-hint' }, '已打开测试模式新会话并预填好提示词，你可以在输入框审阅或补充要求后发送。') : null,
      h(QuickStartGrid, {
        title: '推荐路径',
        subtitle: '可任选入口；测试设计以需求为主，代码分析仅作辅助参考。',
        cards: [
          {
            title: '接入需求',
            tag: '项目文档',
            desc: '上传文件、粘贴文本或登记外部链接，沉淀为功能测试设计的统一依据。',
            status: (counts?.docs ?? 0) > 0 ? `已接入 ${counts?.docs ?? 0} 篇需求` : '未接入需求',
            cta: '前往项目文档 →',
            onClick: () => navigateWorkbench('testsuite', 'docs'),
          },
          {
            title: '整理需求与测试点',
            tag: '测试模式',
            desc: '携带需求上下文进入测试模式，由你确认后生成业务规则与测试点草稿。',
            status: (counts?.testpoints ?? 0) > 0 ? `已有 ${counts?.testpoints ?? 0} 个测试点` : '待整理',
            cta: '打开测试模式 →',
            disabled: aiBusy,
            onClick: () => { void organize() },
          },
          {
            title: '校准用例规范（推荐，可跳过）',
            tag: '用例规范',
            desc: '上传团队高质量样例用例，AI 提取字段级规范，确认后作为后续生成用例的依据。',
            status: '上传样例用例，由 AI 提炼规范草案',
            cta: '上传样例，解析规范 →',
            extraAction: { label: '查看用例规范', onClick: () => navigateWorkbench('testsuite', 'case-specs') },
            onClick: () => navigateWorkbench('testsuite', 'case-specs'),
          },
          {
            title: '生成与评审用例',
            tag: '测试设计',
            desc: '按「团队规范 > 内置规范」生成用例草稿，评审确认后进入用例库。',
            status: (counts?.cases ?? 0) > 0 ? `已有 ${counts?.cases ?? 0} 条用例` : '暂无用例',
            cta: '进入测试用例 →',
            onClick: () => navigateWorkbench('testsuite', 'cases'),
          },
        ],
      }),
      h(
        'div',
        { className: 'qa-qs-aux' },
        h('span', { className: 'qa-qs-aux-label' }, '辅助分析（可选）'),
        h('button', { type: 'button', className: 'qa-qs-aux-link', onClick: () => navigateWorkbench('testsuite', 'change-impact') }, '查看代码变更影响'),
        h('button', { type: 'button', className: 'qa-qs-aux-link', onClick: () => navigateWorkbench('testsuite', 'regression') }, '整理回归清单'),
        h('span', { className: 'qa-qs-aux-hint' }, '代码分析不进入主引导，按需使用。'),
      ),
      h('h2', { className: 'qa-section-heading' }, '测试概览'),
      h(
        'div',
        { className: 'qa-grid' },
        card('来源文档', counts?.docs, '项目文档中的 PRD / 接口说明'),
        card('功能模块', counts?.functionModules, '按业务域拆分的功能模块'),
        card('业务规则', counts?.businessRules, '按模块维护的核心业务规则'),
        card('测试点', counts?.testpoints, '从需求与规则拆出的验证点'),
      ),
      h(
        'div',
        { className: 'qa-dash-grid' },
        h(
          'div',
          { className: 'qa-panel' },
          h('div', { className: 'qa-panel-head' }, h('h3', null, '测试设计进度')),
          h(
            'div',
            { className: 'qa-progress-body' },
            progress
              ? [
                  h(ProgressRow, { key: 'rules', label: '已确认业务规则', current: progress.rules.confirmed, total: progress.rules.total }),
                  h(ProgressRow, { key: 'tps', label: '已确认测试点', current: progress.testpoints.confirmed, total: progress.testpoints.total }),
                  h(ProgressRow, { key: 'cases', label: '已确认测试用例', current: progress.cases.confirmed, total: progress.cases.total }),
                ]
              : h(Empty, { text: '加载中…' }),
          ),
        ),
        h(
          'div',
          { className: 'qa-panel' },
          h(
            'div',
            { className: 'qa-panel-head qa-followup-panel-head' },
            h('h3', null, '需要跟进'),
            h(QaNavButton, { moduleId: 'api', pageId: 'reports', size: 'sm' }, '查看测试报告'),
          ),
          h(
            'div',
            { style: { padding: '14px 18px 16px', display: 'flex', flexDirection: 'column', gap: 14 } },
            h(
              'div',
              { style: { display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 10 } },
              [
                { label: '待确认测试点', count: draftTps, moduleId: 'testsuite', pageId: 'testpoints' },
                { label: '待确认用例', count: draftCases, moduleId: 'testsuite', pageId: 'cases' },
                { label: '草稿业务规则', count: draftRules, moduleId: 'testsuite', pageId: 'business-rules' },
                { label: '待澄清事项', count: openClarifications, moduleId: 'testsuite', pageId: 'clarifications' },
              ].map((metric) =>
                h(
                  'button',
                  {
                    key: metric.label,
                    type: 'button',
                    onClick: () => navigateWorkbench(metric.moduleId, metric.pageId),
                    style: {
                      border: '.5px solid var(--dsw-alias-border-l2,#e5e7eb)',
                      borderRadius: 12,
                      background: 'var(--dsw-alias-bg-layer-1,#fafafa)',
                      padding: '10px 14px',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      cursor: 'pointer',
                      font: 'inherit',
                      textAlign: 'left',
                    },
                  },
                  h('span', { style: { fontSize: 13, color: 'var(--dsw-alias-label-secondary,#555)' } }, metric.label),
                  h('strong', { style: { fontSize: 16, fontWeight: 600, color: metric.count > 0 ? 'var(--dsw-alias-state-business-primary,#d97757)' : 'var(--dsw-alias-label-primary,#161616)' } }, String(metric.count)),
                ),
              ),
            ),
            failedRuns.length > 0
              ? h(
                  'div',
                  { style: { display: 'flex', flexDirection: 'column', gap: 6, borderTop: '.5px solid var(--dsw-alias-border-l1,#eceef2)', paddingTop: 10 } },
                  h('div', { style: { fontSize: 12.5, fontWeight: 500, color: 'var(--dsw-alias-label-secondary,#555)' } }, `最近失败运行（${failedRuns.length}）`),
                  failedRuns.slice(0, 3).map((run) =>
                    h(
                      'div',
                      {
                        key: run.id,
                        style: {
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: 8,
                          padding: '6px 10px',
                          borderRadius: 8,
                          background: 'var(--dsw-alias-bg-layer-1,#fafafa)',
                          fontSize: 12.5,
                        },
                      },
                      h('span', { style: { display: 'inline-flex', alignItems: 'center', gap: 8 } }, h('span', { className: 'qa-mono' }, run.id), h('span', { className: 'qa-hint' }, run.kind), h(Badge, { status: run.status })),
                      h('span', { className: 'qa-hint' }, nowText(run.startedAt)),
                    ),
                  ),
                )
              : h(
                  'div',
                  { className: 'qa-hint', style: { borderTop: '.5px solid var(--dsw-alias-border-l1,#eceef2)', paddingTop: 10 } },
                  trendFailed > 0
                    ? `近 7 天失败 ${trendFailed} 次；最近 3 条运行已无失败。`
                    : isDefectModuleVisible()
                      ? `近期无失败运行 · 当前未关闭缺陷 ${counts?.openDefects ?? 0} 个。`
                      : '近期无失败运行。',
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
          h('h3', null, '功能需求进度（' + modules.length + '）'),
          h('span', { className: 'qa-hint' }, '规则 / 测试点 / 待澄清按功能模块统计'),
        ),
        modules.length > 0
          ? h(
              'table',
              { className: 'qa-table' },
              h('thead', null, h('tr', null, h('th', null, '功能模块'), h('th', null, '业务规则'), h('th', null, '测试点'), h('th', null, '待澄清'), h('th', null, '状态'), h('th', null, '操作'))),
              h(
                'tbody',
                null,
                modules.map((module: any) =>
                  h(
                    'tr',
                    { key: module.id },
                    h('td', null, h('div', null, module.name), h('div', { className: 'qa-mono qa-hint' }, module.id)),
                    h('td', { className: 'qa-mono' }, String(module.ruleCount)),
                    h('td', { className: 'qa-mono' }, String(module.testpointCount ?? 0)),
                    h('td', { className: 'qa-mono' }, String(clarificationByModule.get(module.id) ?? 0)),
                    h('td', null, h(Badge, { status: module.status })),
                    h('td', null, h(QaNavButton, { moduleId: 'testsuite', pageId: 'testpoints', size: 'sm' }, '查看测试点')),
                  ),
                ),
              ),
            )
          : h(Empty, {
              text: '从第一份需求文档开始',
              hint: '在「项目文档」粘贴 PRD，或先新建功能模块；再用右上角「整理需求」让 AI 生成规则与测试点草稿。',
              action: h(
                'div',
                { className: 'qa-row' },
                h(QaNavButton, { moduleId: 'testsuite', pageId: 'docs', variant: 'primary', size: 'sm' }, '去项目文档'),
                h(QaNavButton, { moduleId: 'testsuite', pageId: 'function-modules', size: 'sm' }, '新建功能模块'),
              ),
            }),
      ),
      h(
        'div',
        { className: 'qa-dash-grid' },
        h(
          'div',
          { className: 'qa-panel' },
          h('div', { className: 'qa-panel-head' }, h('h3', null, '近 7 天运行趋势'), h('span', { className: 'qa-hint' }, '按天统计通过 / 失败')),
          (() => {
            const trend = overview.data?.runsTrend ?? []
            const totals = trend.reduce((sum: number, day: any) => sum + day.passed + day.failed, 0)
            if (trend.length === 0 || totals === 0) return h(Empty, { text: '近 7 天暂无运行记录，执行用例或接口回放后这里会出现趋势。' })
            return h(TrendLineChart, { days: trend })
          })(),
        ),
        isDefectModuleVisible()
          ? h(
              'div',
              { className: 'qa-panel' },
              h('div', { className: 'qa-panel-head' }, h('h3', null, '缺陷严重级分布'), h('span', { className: 'qa-hint' }, '未关闭与已关闭合计')),
              (() => {
                const severity = overview.data?.defectSeverity ?? {}
                const rows = [
                  { key: 'blocker', label: '阻断', color: '#b42318' },
                  { key: 'critical', label: '严重', color: '#d64545' },
                  { key: 'normal', label: '一般', color: '#e08a00' },
                  { key: 'minor', label: '轻微', color: '#8a94a6' },
                ]
                const total = rows.reduce((sum, row) => sum + (severity[row.key] ?? 0), 0)
                if (total === 0) return h(Empty, { text: '还没有缺陷记录。' })
                return h(
                  'div',
                  { className: 'qa-sev-list' },
                  rows.map((row) =>
                    h(
                      'div',
                      { key: row.key, className: 'qa-sev-row' },
                      h('span', { className: 'qa-sev-name' }, row.label),
                      h('div', { className: 'qa-sev-bar' }, h('div', { style: { width: String(Math.round(((severity[row.key] ?? 0) / total) * 100)) + '%', background: row.color } })),
                      h('span', { className: 'qa-sev-num' }, String(severity[row.key] ?? 0)),
                    ),
                  ),
                )
              })(),
            )
          : null,
      ),
      h('div', { className: 'qa-hint' }, 'AI 生成的规则、测试点与用例默认以草稿保存，确认后才生效；敏感密钥加密托管，执行日志自动脱敏。'),
      recordsOpen
        ? h(
            QaModal,
            {
              title: '需求整理记录',
              description: '最近的需求文档与整理结果；业务规则、测试点、待澄清分别记录在对应资产页。',
              wide: true,
              onClose: () => setRecordsOpen(false),
              footer: [
                h(QaButton, { key: 'close', onClick: () => setRecordsOpen(false) }, '关闭'),
                h(QaNavButton, { key: 'docs', moduleId: 'testsuite', pageId: 'docs', variant: 'primary' }, '去项目文档'),
              ],
            },
            docItems.length === 0
              ? h(Empty, { text: '还没有需求文档。', hint: '先在「项目文档」粘贴 PRD 或上传文档，再用「整理需求」生成草稿。' })
              : h(
                  'table',
                  { className: 'qa-table' },
                  h('thead', null, h('tr', null, h('th', null, '编号'), h('th', null, '标题'), h('th', null, '格式'), h('th', null, '状态'), h('th', null, '更新时间'))),
                  h(
                    'tbody',
                    null,
                    docItems.slice(0, 20).map((doc) =>
                      h(
                        'tr',
                        { key: doc.id },
                        h('td', { className: 'qa-mono' }, doc.id),
                        h('td', null, doc.title),
                        h('td', { className: 'qa-hint' }, doc.format),
                        h('td', null, h(Badge, { status: doc.status })),
                        h('td', { className: 'qa-hint' }, nowText(doc.updatedAt)),
                      ),
                    ),
                  ),
                ),
          )
        : null,
    )
  }


  return { OverviewTab }
}
