/**
 * 知识库、业务分析、变更影响与回归清单视图。
 */
import type React from 'react'
import type { ClientKit } from '../../kit.js'
import { isDefectModuleVisible } from '../../workbench-config.js'
import { DEFECT_SEVERITY_LABEL, DEFECT_STATUS_LABEL } from '../defect.js'
import type { DefectRecord } from '../defect.js'
import { FUNCTIONAL_ACTIONS, type FunctionalFilterPayload, type SourceOverviewItem, type RunRecord } from './types.js'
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
    nowText,
    formatDate,
    shortRepoPath,
    statusMeta,
    Badge,
    Select,
    Seg,
    RowActions,
    EntityRef,
    ErrorBanner,
    Kv,
    Empty,
    Field,
    StatCard,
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

  /** 变更影响：3 标签收口（变更影响分析 / 回归清单与批次 / 仓库与基线配置）。 */
  function ChangeImpactPage(): JSX.Element {
    const [activeTab, setActiveTab] = useState<'impact' | 'regression' | 'config'>('impact')
    const [selectedVersion, setSelectedVersion] = useState('')
    const source = useLoad<SourceOverviewItem>(() => call('/tp/api/source/overview'), [])
    const modules = useLoad<{ items: KnowledgeModuleItem[] }>(() => call('/tp/api/function-modules'), [])
    const webScripts = useLoad<{ items: Array<{ id: string; name: string }> }>(
      () => call('/tp/api/webscripts?limit=200').catch(() => ({ items: [] })),
      [],
    )
    const batchRuns = useLoad<{
      items: Array<{
        id: string
        kind: string
        scope?: string
        milestone?: string | null
        status: string
        childRunIds: string[]
        counts: { total: number; passed: number; failed: number }
        createdAt: string
      }>
      milestones?: Array<{
        milestone: string
        batchCount: number
        total: number
        passed: number
        failed: number
        canceled: number
        interrupted: number
        passRate: number
        readiness: 'ready' | 'blocked' | 'in_progress'
        latestAt: string
      }>
    }>(() => call('/tp/api/batch-runs'), [])
    const [milestoneDraft, setMilestoneDraft] = useState('')
    const [milestoneFilter, setMilestoneFilter] = useState('')
    const readinessQuery = useLoad<{
      report: {
        milestone: string | null
        generatedAt: string
        decision: 'READY' | 'CONDITIONAL' | 'BLOCKED'
        reasons: string[]
        regression: { batchCount: number; total: number; passed: number; failed: number; passRate: number }
        automation: {
          api: { total: number; passed: number; passRate: number; latestStatus: string | null }
          web: { total: number; passed: number; passRate: number; latestStatus: string | null }
          app: { total: number; passed: number; passRate: number; latestStatus: string | null }
        }
        performance: { recentCount: number; passedCount: number; failedCount: number; latestStatus: string | null }
        defects: {
          openTotal: number
          blockingCount: number
          blockingItems: Array<{ id: string; title: string; severity: string; status: string }>
        }
      }
    }>(
      () =>
        call(`/tp/api/release-readiness${milestoneFilter ? `?milestone=${encodeURIComponent(milestoneFilter)}` : ''}`),
      [milestoneFilter],
    )
    const readiness = readinessQuery.data?.report ?? null
    const exportReadinessReport = async (format: 'markdown' | 'html'): Promise<void> => {
      try {
        const qs = new URLSearchParams({ format, envelope: '1' })
        if (milestoneFilter) qs.set('milestone', milestoneFilter)
        const res = (await call(`/tp/api/release-readiness?${qs.toString()}`)) as {
          content?: string
          filename?: string
          contentType?: string
        }
        const text = String(res?.content ?? '')
        const blob = new Blob([text], {
          type: res?.contentType ?? (format === 'html' ? 'text/html;charset=utf-8' : 'text/markdown;charset=utf-8'),
        })
        const href = URL.createObjectURL(blob)
        const a = document.createElement('a')
        a.href = href
        a.download =
          res?.filename ??
          `release-readiness${milestoneFilter ? `-${milestoneFilter}` : ''}.${format === 'html' ? 'html' : 'md'}`
        document.body.appendChild(a)
        a.click()
        a.remove()
        URL.revokeObjectURL(href)
      } catch (err) {
        setError(toErrorMessage(err))
      }
    }
    const [hint, setHint] = useState('')
    const [busy, setBusy] = useState(false)
    const [analysis, setAnalysis] = useState<SourceAnalyzeResult | null>(null)
    const [error, setError] = useState<string | null>(null)
    const [dirDraft, setDirDraft] = useState('')
    const [configBusy, setConfigBusy] = useState(false)
    const [configMsg, setConfigMsg] = useState('')
    const [regPlanBusy, setRegPlanBusy] = useState(false)
    const [regConfirmBusy, setRegConfirmBusy] = useState(false)
    const [regPlan, setRegPlan] = useState<{
      affectedCases?: Array<{ id: string; title: string; moduleId: string | null; pendingUpdate: boolean }>
      candidates?: Array<{
        id: string
        name: string
        domain: 'api' | 'web' | 'app'
        status: 'confirmed' | 'draft'
        selectable: boolean
      }>
      confirmedIds?: string[]
      skippedDraftIds?: string[]
      confirmedWebIds: string[]
      skippedDraftWebIds: string[]
    } | null>(null)
    const [selectedScripts, setSelectedScripts] = useState<string[]>([])
    const [regNotice, setRegNotice] = useState<string | null>(null)
    const [selectedBatchId, setSelectedBatchId] = useState<string | null>(null)
    const [batchDetail, setBatchDetail] = useState<{
      batch: {
        id: string
        status: string
        credentialId?: string
        counts: { total: number; passed: number; failed: number; canceled: number; interrupted: number }
      }
      childRuns: Array<{
        id: string
        kind: string
        status: string
        target: string
        error: string | null
        startedAt: string
      }>
    } | null>(null)
    const [batchDetailLoading, setBatchDetailLoading] = useState(false)
    const [batchTriageBusy, setBatchTriageBusy] = useState(false)
    const [batchTriageSummary, setBatchTriageSummary] = useState<string | null>(null)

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
        const changedFiles = (source.data?.status ?? [])
          .map((line) => line.replace(/^[A-Z? ]+\s+/, '').trim())
          .filter(Boolean)
        const res = (await call('/tp/api/source/regression-plan', {
          method: 'POST',
          body: JSON.stringify({
            changedFilesCount: changedFiles.length,
            changedFiles,
            affectedModuleIds: affected.map((m) => m.id),
            markPendingUpdate: true,
          }),
        })) as NonNullable<typeof regPlan>
        setRegPlan(res)
        const nextConfirmed = res.confirmedIds ?? res.confirmedWebIds ?? []
        const nextDrafts = res.skippedDraftIds ?? res.skippedDraftWebIds ?? []
        setSelectedScripts(nextConfirmed)
        setRegNotice(
          `已生成回归范围：${(res.affectedCases ?? []).length} 条受影响用例已标「待更新」，${nextConfirmed.length} 个已确认跨端脚本纳入候选，${nextDrafts.length} 个草稿脚本已置灰不可勾选。`,
        )
      } catch (err) {
        setError(toErrorMessage(err))
      } finally {
        setRegPlanBusy(false)
      }
    }
    const openBatchSummary = async (batchId: string): Promise<void> => {
      setSelectedBatchId(batchId)
      setBatchDetailLoading(true)
      setBatchTriageSummary(null)
      setError(null)
      try {
        const res = await call(`/tp/api/batch-runs/${encodeURIComponent(batchId)}`)
        setBatchDetail(res)
      } catch (err) {
        setError(toErrorMessage(err))
      } finally {
        setBatchDetailLoading(false)
      }
    }
    const triggerBatchAiTriage = async (batchId: string): Promise<void> => {
      setBatchTriageBusy(true)
      setBatchTriageSummary(null)
      setError(null)
      try {
        const res = await call('/tp/api/runs/batch-triage', {
          method: 'POST',
          body: JSON.stringify({ batchRunId: batchId }),
        })
        if ((res.totalFailed ?? 0) === 0) {
          setBatchTriageSummary(`批次 ${batchId} 暂无失败子运行，无需归因。`)
        } else {
          setBatchTriageSummary(
            `批次 ${batchId} 共 ${res.totalFailed} 条失败，聚类为 ${res.clusterCount} 组根因：${(res.clusters ?? []).map((c: any) => `${c.clusterId}(${c.label}×${c.count})`).join('；')}`,
          )
        }
      } catch (err) {
        setError(toErrorMessage(err))
      } finally {
        setBatchTriageBusy(false)
      }
    }
    const jumpToDomainReport = (kind: string, runId: string): void => {
      if (kind === 'web') {
        navigateWorkbench('web', 'report')
      } else if (kind === 'app') {
        navigateWorkbench('app', 'reports')
      } else if (typeof window !== 'undefined') {
        window.location.hash = `#/api/reports?id=${encodeURIComponent(runId)}`
      } else {
        navigateWorkbench('api', 'reports')
      }
    }
    const confirmRegressionBatch = async (): Promise<void> => {
      const ok = await confirmDialog(
        `确认执行合并 L2 回归确认？将签发一次性 L2 硬凭证并触发跨端回归父批次（共 ${selectedScripts.length} 个已确认脚本），全流程写入审计日志。`,
        { title: '合并 L2 确认：变更精准回归', confirmLabel: '签发 L2 凭证并触发回归' },
      )
      if (!ok) return
      setRegConfirmBusy(true)
      setError(null)
      try {
        const milestone = milestoneDraft.trim() || null
        const res = (await call('/tp/api/source/regression-confirm', {
          method: 'POST',
          body: JSON.stringify({ scriptIds: selectedScripts, ...(milestone ? { milestone } : {}) }),
        })) as { credentialId?: string; batch?: { id: string } }
        const bid = res.batch?.id ?? ''
        setRegNotice(
          `已签发 L2 凭证 ${res.credentialId ?? ''} 并完成跨端回归批次 ${bid}${milestone ? `（里程碑 ${milestone}）` : ''}，下方「批次汇总视图」可直接查看各端状态并跳转本域报告。`,
        )
        batchRuns.reload()
        if (bid) void openBatchSummary(bid)
      } catch (err) {
        setError(toErrorMessage(err))
      } finally {
        setRegConfirmBusy(false)
      }
    }
    const allRegressionBatches = (batchRuns.data?.items ?? []).filter((b) => b.kind === 'regression')
    const regressionMilestones = batchRuns.data?.milestones ?? []
    const regressionBatches = milestoneFilter
      ? allRegressionBatches.filter((b) => (b.milestone ?? '').trim() === milestoneFilter)
      : allRegressionBatches
    const saveSourceDir = async (): Promise<void> => {
      setConfigBusy(true)
      setError(null)
      setConfigMsg('')
      try {
        const data = (await call('/tp/api/source/config', {
          method: 'PATCH',
          body: JSON.stringify({ sourceDir: dirDraft.trim() }),
        })) as { sourceDir?: string }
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
        const data = await call('/tp/api/source/analyze', {
          method: 'POST',
          body: JSON.stringify({ hint: hint.trim() ? hint.trim() : undefined, commit: selectedCommit?.hash }),
        })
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
    const analysisText = analysis
      ? [analysis.summary].concat(analysis.risks, analysis.testSuggestions, hint.trim() ? [hint.trim()] : []).join(' ')
      : ''
    const affected = analysis
      ? moduleItems.filter((mod) => analysisText.indexOf(mod.name) >= 0 || analysisText.indexOf(mod.id) >= 0)
      : []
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
            ? h(
                'span',
                { className: 'tp-hint tp-mono' },
                `${source.data.branch}${source.data.baseline ? ` · 基线 ${source.data.baseline.slice(0, 8)}` : ''}`,
              )
            : h('span', { className: 'tp-pill tp-pill-amber' }, '源码未配置'),
          h(
            'button',
            { type: 'button', className: 'tp-btn tp-btn-sm', disabled: source.loading, onClick: () => source.reload() },
            source.loading ? '刷新中…' : '刷新',
          ),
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
                h(
                  'span',
                  { className: 'tp-hint' },
                  selectedCommit
                    ? `已选 ${selectedCommit.hash.slice(0, 8)} · 基于所选提交相对其父提交的 diff`
                    : '暂无可分析的源码版本',
                ),
              ),
              h(
                'div',
                { className: 'tp-row tp-items-end tp-flex-wrap tp-px-4 tp-py-3 tp-gap-2' },
                h(
                  'div',
                  { className: 'tp-row tp-items-end tp-flex-wrap tp-gap-2 tp-w-full tp-min-w-0' },
                  h(
                    Field,
                    { label: '源码版本' },
                    h(
                      Select,
                      {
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
                      },
                      ...commits.map((commit) =>
                        h(
                          'option',
                          { key: commit.hash, value: commit.hash },
                          `${commit.hash} · ${commit.date} · ${commit.subject}`,
                        ),
                      ),
                    ),
                  ),
                ),
                h(
                  'div',
                  { className: 'tp-field-flex-lg' },
                  h(
                    Field,
                    { label: '补充说明（可选）' },
                    h('input', {
                      className: 'tp-input',
                      value: hint,
                      placeholder: '例如重点关注订单与支付链路',
                      onChange: (event: React.ChangeEvent<HTMLInputElement>) => setHint(event.target.value),
                    }),
                  ),
                ),
                h(
                  'button',
                  {
                    type: 'button',
                    className: 'tp-btn tp-btn-primary',
                    disabled: busy || !selectedCommit,
                    title: !sourceReady
                      ? '请先到「仓库与基线」登记 Git 仓库目录'
                      : !selectedCommit
                        ? '当前仓库暂无可分析的提交'
                        : undefined,
                    onClick: () => {
                      void analyze()
                    },
                  },
                  busy ? '分析中…' : '分析变更影响',
                ),
                !sourceReady
                  ? h(
                      'button',
                      { type: 'button', className: 'tp-btn', onClick: () => setActiveTab('config') },
                      '去配置源码目录',
                    )
                  : null,
              ),
              analysis
                ? h(
                    'div',
                    { className: 'tp-analysis-panel' },
                    h('p', { className: 'tp-analysis-summary' }, analysis.summary),
                    h(
                      'div',
                      { className: 'tp-analysis-block' },
                      h('h5', null, '风险'),
                      h(
                        'ul',
                        { className: 'tp-analysis-list' },
                        analysis.risks.map((item, index) => h('li', { key: index }, item)),
                      ),
                    ),
                    h(
                      'div',
                      { className: 'tp-analysis-block' },
                      h('h5', null, '建议补充的测试'),
                      h(
                        'ul',
                        { className: 'tp-analysis-list' },
                        analysis.testSuggestions.map((item, index) => h('li', { key: index }, item)),
                      ),
                    ),
                    h(
                      'div',
                      { className: 'tp-analysis-foot' },
                      `分析模型：${analysis.model}${analysis.range ? ` · 分析范围：${analysis.range}` : ''} · 结果只读，不回写用例`,
                    ),
                  )
                : h(
                    'div',
                    { className: 'tp-analysis-muted' },
                    sourceReady
                      ? '选择源码版本后点击「分析变更影响」，查看该提交相对其父提交的变更摘要、风险与建议补充的测试。'
                      : '当前工作区源码不可用，请先切换到「仓库与基线」登记 Git 目录。',
                  ),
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
                      TableFrame,
                      {
                        className: 'tp-table',
                        tableId: 'functional-change-affected',
                        columns: [
                          { label: '功能模块', width: '40%', align: 'left', narrow: 'primary' },
                          { label: '业务规则', width: '12%', align: 'right', compact: true, narrow: 'secondary' },
                          { label: '测试用例', width: '12%', align: 'right', compact: true, narrow: 'secondary' },
                          { label: '状态', width: '14%', align: 'center', compact: true, narrow: 'badge' },
                          { label: '操作', width: '22%', align: 'center' },
                        ],
                      },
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
                                    onClick: () =>
                                      requestPageAction(
                                        'testsuite',
                                        'testpoints',
                                        FUNCTIONAL_ACTIONS.filterTestpoints,
                                        { moduleId: mod.id, label: `受影响模块：${mod.name}` },
                                      ),
                                  },
                                  {
                                    label: '用例',
                                    onClick: () =>
                                      requestPageAction('testsuite', 'cases', FUNCTIONAL_ACTIONS.filterCases, {
                                        moduleId: mod.id,
                                        label: `受影响模块：${mod.name}`,
                                      }),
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
                h(
                  'h3',
                  null,
                  '变更精准回归（合并 L2 确认与批次汇总）',
                  h(InfoTip, { text: '自动过滤草稿脚本，经人工 L2 确认后生成跨端回归批次。' }),
                ),
                h(
                  'div',
                  { className: 'tp-row tp-gap-2 tp-flex-wrap' },
                  h('input', {
                    className: 'tp-input',
                    style: { width: 190 },
                    value: milestoneDraft,
                    placeholder: '版本/里程碑（可选，如 v1.18）',
                    'aria-label': '回归版本里程碑',
                    onChange: (event: React.ChangeEvent<HTMLInputElement>) => setMilestoneDraft(event.target.value),
                  }),
                  h(
                    'button',
                    {
                      type: 'button',
                      className: 'tp-btn tp-btn-sm',
                      disabled: regPlanBusy,
                      onClick: () => {
                        void buildRegressionPlan()
                      },
                    },
                    regPlanBusy ? '计算中…' : '生成回归计划',
                  ),
                  h(
                    'button',
                    {
                      type: 'button',
                      className: 'tp-btn tp-btn-sm tp-btn-primary',
                      disabled: regConfirmBusy || !regPlan,
                      title: !regPlan ? '请先点击「生成回归计划」筛选已确认脚本' : undefined,
                      onClick: () => {
                        void confirmRegressionBatch()
                      },
                    },
                    regConfirmBusy ? '确认中…' : `合并 L2 确认触发回归（${selectedScripts.length}）`,
                  ),
                  h(
                    'button',
                    {
                      type: 'button',
                      className: 'tp-btn tp-btn-sm',
                      onClick: () => navigateWorkbench('api', 'reports'),
                    },
                    '批次汇总报告 →',
                  ),
                ),
              ),
              regNotice
                ? h('div', { className: 'tp-callout tp-callout-info tp-mx-4 tp-mb-3' }, h('span', null, regNotice))
                : null,
              regPlan
                ? h(
                    'div',
                    { className: 'tp-stack tp-px-4 tp-gap-3' },
                    h(
                      'div',
                      { className: 'tp-flex-row tp-flex-wrap tp-gap-2' },
                      h(
                        'span',
                        { className: 'tp-pill tp-pill-green' },
                        `已确认候选 ${(regPlan.confirmedIds ?? regPlan.confirmedWebIds).length}`,
                      ),
                      h(
                        'span',
                        { className: 'tp-pill tp-pill-amber' },
                        `草稿置灰 ${(regPlan.skippedDraftIds ?? regPlan.skippedDraftWebIds).length}`,
                      ),
                      (regPlan.affectedCases?.length ?? 0) > 0
                        ? h(
                            'span',
                            { className: 'tp-pill tp-pill-amber' },
                            `受影响用例已标待更新 ${regPlan.affectedCases?.length ?? 0}`,
                          )
                        : null,
                    ),
                    (regPlan.affectedCases?.length ?? 0) > 0
                      ? h(
                          'div',
                          { className: 'tp-surface-box' },
                          h(
                            'div',
                            { className: 'tp-flex-between' },
                            h('strong', null, `受影响功能用例（已自动标「待更新」）`),
                            h(
                              'button',
                              {
                                type: 'button',
                                className: 'tp-btn tp-btn-sm',
                                onClick: () =>
                                  requestPageAction('testsuite', 'cases', FUNCTIONAL_ACTIONS.filterCases, {
                                    pendingOnly: true,
                                    label: '变更受影响待更新用例',
                                  }),
                              },
                              '前往处理待更新用例 →',
                            ),
                          ),
                          h(
                            'div',
                            { className: 'tp-hint tp-mt-1' },
                            (regPlan.affectedCases ?? [])
                              .slice(0, 8)
                              .map((c) => `${c.id} ${c.title}`)
                              .join('；'),
                          ),
                        )
                      : null,
                    (regPlan.candidates ?? []).length > 0
                      ? h(
                          'div',
                          { className: 'tp-row tp-gap-2 tp-flex-wrap' },
                          ...(regPlan.candidates ?? []).map((cand) => {
                            const domainLabel = cand.domain === 'api' ? '接口' : cand.domain === 'app' ? 'APP' : 'Web'
                            return h(
                              'label',
                              {
                                key: cand.id,
                                className: 'tp-check-inline',
                                style: cand.selectable ? undefined : { opacity: 0.55, cursor: 'not-allowed' },
                                title: cand.selectable ? undefined : '草稿脚本不可勾选，请先在对应模块确认生效',
                              },
                              h('input', {
                                type: 'checkbox',
                                disabled: !cand.selectable,
                                checked: cand.selectable && selectedScripts.includes(cand.id),
                                onChange: (e: React.ChangeEvent<HTMLInputElement>) => {
                                  if (!cand.selectable) return
                                  setSelectedScripts((prev) =>
                                    e.target.checked
                                      ? Array.from(new Set([...prev, cand.id]))
                                      : prev.filter((id) => id !== cand.id),
                                  )
                                },
                              }),
                              h('span', { className: 'tp-pill tp-pill-gray' }, domainLabel),
                              h(EntityRef, { id: cand.id, name: cand.name || webScriptMap.get(cand.id) || null }),
                              !cand.selectable
                                ? h('span', { className: 'tp-pill tp-pill-amber' }, '草稿不可勾选')
                                : null,
                            )
                          }),
                        )
                      : h('div', { className: 'tp-hint' }, '当前工作区暂无可纳入精准回归的自动化脚本。'),
                  )
                : h(
                    'div',
                    { className: 'tp-hint tp-px-4 tp-pb-3' },
                    '点击「生成回归计划」按变更上限筛选已确认跨端脚本，草稿脚本自动置灰不可勾选。',
                  ),
              readiness
                ? h(
                    'div',
                    { className: 'tp-surface-box tp-mx-4 tp-mb-3', 'data-testid': 'release-readiness-card' },
                    h(
                      'div',
                      { className: 'tp-row tp-flex-between tp-flex-wrap tp-gap-2 tp-mb-2' },
                      h(
                        'div',
                        { className: 'tp-row tp-gap-2 tp-flex-wrap' },
                        h(
                          'strong',
                          null,
                          `跨模块发版质量评估${readiness.milestone ? ` · ${readiness.milestone}` : '（全工作区）'}`,
                        ),
                        h(
                          'span',
                          {
                            className: `tp-pill ${readiness.decision === 'READY' ? 'tp-pill-green' : readiness.decision === 'CONDITIONAL' ? 'tp-pill-amber' : 'tp-pill-red'}`,
                          },
                          readiness.decision === 'READY'
                            ? '建议放行 (READY)'
                            : readiness.decision === 'CONDITIONAL'
                              ? '有条件放行 (CONDITIONAL)'
                              : '禁止放行 (BLOCKED)',
                        ),
                      ),
                      h(
                        'div',
                        { className: 'tp-row tp-gap-1 tp-flex-wrap' },
                        h(
                          'button',
                          { type: 'button', className: 'tp-btn tp-btn-sm', onClick: () => readinessQuery.reload() },
                          '刷新评估',
                        ),
                        h(
                          'button',
                          {
                            type: 'button',
                            className: 'tp-btn tp-btn-sm',
                            onClick: () => {
                              void exportReadinessReport('markdown')
                            },
                          },
                          '导出 Markdown',
                        ),
                        h(
                          'button',
                          {
                            type: 'button',
                            className: 'tp-btn tp-btn-sm',
                            onClick: () => {
                              void exportReadinessReport('html')
                            },
                          },
                          '导出 HTML',
                        ),
                      ),
                    ),
                    h(
                      'div',
                      { className: 'tp-row tp-gap-3 tp-flex-wrap tp-text-sm tp-mb-1' },
                      h(
                        'span',
                        null,
                        `回归批次：${readiness.regression.passed}/${readiness.regression.total}（${readiness.regression.passRate}%）`,
                      ),
                      h(
                        'span',
                        null,
                        `接口自动化：${readiness.automation.api.passed}/${readiness.automation.api.total}（${readiness.automation.api.passRate}%）`,
                      ),
                      h(
                        'span',
                        null,
                        `Web 自动化：${readiness.automation.web.passed}/${readiness.automation.web.total}（${readiness.automation.web.passRate}%）`,
                      ),
                      h(
                        'span',
                        null,
                        `性能压测：${readiness.performance.passedCount}/${readiness.performance.recentCount}`,
                      ),
                      h(
                        'span',
                        null,
                        `高危阻塞缺陷：${readiness.defects.blockingCount} / 未关闭 ${readiness.defects.openTotal}`,
                      ),
                    ),
                    h(
                      'ul',
                      { className: 'tp-ul-compact tp-text-sm tp-text-muted' },
                      readiness.reasons.map((r, idx) => h('li', { key: idx }, r)),
                    ),
                  )
                : null,
              regressionMilestones.length > 0
                ? h(
                    'div',
                    { className: 'tp-surface-box tp-mx-4 tp-mb-3', 'data-testid': 'regression-milestones' },
                    h(
                      'div',
                      { className: 'tp-row tp-gap-2 tp-flex-wrap' },
                      h('strong', null, '版本 / 里程碑放行概览'),
                      h(
                        'button',
                        {
                          type: 'button',
                          className: `tp-btn tp-btn-sm${milestoneFilter === '' ? ' tp-btn-active' : ''}`,
                          onClick: () => setMilestoneFilter(''),
                        },
                        `全部（${allRegressionBatches.length}）`,
                      ),
                      regressionMilestones.map((ms) => {
                        const readinessText =
                          ms.readiness === 'blocked' ? '有阻塞' : ms.readiness === 'in_progress' ? '进行中' : '可放行'
                        const pillCls =
                          ms.readiness === 'blocked'
                            ? 'tp-pill-red'
                            : ms.readiness === 'in_progress'
                              ? 'tp-pill-amber'
                              : 'tp-pill-green'
                        return h(
                          'button',
                          {
                            key: ms.milestone,
                            type: 'button',
                            className: `tp-btn tp-btn-sm${milestoneFilter === ms.milestone ? ' tp-btn-active' : ''}`,
                            onClick: () => setMilestoneFilter(milestoneFilter === ms.milestone ? '' : ms.milestone),
                          },
                          h('span', null, ms.milestone),
                          h('span', { className: `tp-pill ${pillCls} tp-ml-1` }, `${ms.passRate}% · ${readinessText}`),
                        )
                      }),
                    ),
                  )
                : null,
              regressionBatches.length > 0
                ? h(
                    TableFrame,
                    {
                      className: 'tp-table',
                      tableId: 'functional-regression-batches',
                      columns: [
                        { label: '批次编号', width: '14%', align: 'left', compact: true, narrow: 'secondary' },
                        { label: '版本/里程碑', width: '16%', align: 'left', narrow: 'primary' },
                        { label: '范围', width: '12%', align: 'center', compact: true, narrow: 'hidden' },
                        { label: '状态', width: '12%', align: 'center', compact: true, narrow: 'badge' },
                        { label: '通过/总数', width: '12%', align: 'right', compact: true, narrow: 'secondary' },
                        {
                          label: '创建时间',
                          width: '16%',
                          align: 'right',
                          optional: true,
                          compact: true,
                          narrow: 'hidden',
                        },
                        { label: '操作', width: '18%', align: 'center' },
                      ],
                    },
                    h(
                      'tbody',
                      null,
                      regressionBatches.slice(0, 6).map((b) =>
                        h(
                          'tr',
                          { key: b.id },
                          h('td', { className: 'tp-mono' }, b.id),
                          h(
                            'td',
                            null,
                            b.milestone ? h('span', { className: 'tp-pill tp-pill-gray' }, b.milestone) : '—',
                          ),
                          h('td', null, b.scope ?? 'cross_end'),
                          h('td', null, h(Badge, { status: b.status })),
                          h(
                            'td',
                            { className: 'tp-mono' },
                            `${b.counts?.passed ?? 0}/${b.counts?.total ?? b.childRunIds.length}`,
                          ),
                          h('td', { className: 'tp-mono' }, nowText(b.createdAt)),
                          h(
                            'td',
                            null,
                            h(
                              'button',
                              {
                                type: 'button',
                                className: 'tp-btn tp-btn-sm',
                                onClick: () => {
                                  void openBatchSummary(b.id)
                                },
                              },
                              selectedBatchId === b.id ? '刷新汇总' : '页内批次汇总',
                            ),
                          ),
                        ),
                      ),
                    ),
                  )
                : null,
              selectedBatchId
                ? h(
                    'div',
                    { className: 'tp-surface-box tp-mx-4 tp-mb-3 tp-mt-3', 'data-testid': 'regression-batch-summary' },
                    h(
                      'div',
                      { className: 'tp-flex-between tp-flex-wrap tp-gap-2' },
                      h('strong', null, `批次汇总视图 · ${selectedBatchId}`),
                      h(
                        'div',
                        { className: 'tp-flex-row tp-gap-1' },
                        h(
                          'button',
                          {
                            type: 'button',
                            className: 'tp-btn tp-btn-sm',
                            'data-testid': 'regression-batch-ai-triage',
                            disabled: batchTriageBusy,
                            onClick: () => {
                              void triggerBatchAiTriage(selectedBatchId)
                            },
                          },
                          batchTriageBusy ? '归因中…' : '批次级 AI 归因',
                        ),
                        h(
                          'button',
                          { type: 'button', className: 'tp-btn tp-btn-sm', onClick: () => setSelectedBatchId(null) },
                          '收起',
                        ),
                      ),
                    ),
                    batchTriageSummary
                      ? h(
                          'div',
                          { className: 'tp-callout tp-callout-info tp-mt-2' },
                          h('span', null, batchTriageSummary),
                        )
                      : null,
                    batchDetailLoading
                      ? h('div', { className: 'tp-hint tp-mt-2' }, '正在加载批次子运行汇总…')
                      : batchDetail
                        ? h(
                            'div',
                            { className: 'tp-stack tp-gap-2 tp-mt-2' },
                            h(
                              'div',
                              { className: 'tp-flex-row tp-flex-wrap tp-gap-2' },
                              h(
                                'span',
                                { className: 'tp-pill tp-pill-gray' },
                                `总数 ${batchDetail.batch.counts.total}`,
                              ),
                              h(
                                'span',
                                { className: 'tp-pill tp-pill-green' },
                                `通过 ${batchDetail.batch.counts.passed}`,
                              ),
                              h(
                                'span',
                                { className: 'tp-pill tp-pill-red' },
                                `失败 ${batchDetail.batch.counts.failed}`,
                              ),
                              h(
                                'span',
                                { className: 'tp-pill tp-pill-amber' },
                                `取消 ${batchDetail.batch.counts.canceled} / 中断 ${batchDetail.batch.counts.interrupted}`,
                              ),
                              batchDetail.batch.credentialId
                                ? h(
                                    'span',
                                    { className: 'tp-hint tp-mono' },
                                    `L2 凭证 ${batchDetail.batch.credentialId}`,
                                  )
                                : null,
                            ),
                            batchDetail.childRuns.length === 0
                              ? h('div', { className: 'tp-hint' }, '该批次暂无子运行记录。')
                              : h(
                                  TableFrame,
                                  {
                                    className: 'tp-table',
                                    tableId: 'functional-regression-child-runs',
                                    columns: [
                                      {
                                        label: '子运行',
                                        width: '16%',
                                        align: 'left',
                                        compact: true,
                                        narrow: 'secondary',
                                      },
                                      { label: '端域', width: '16%', align: 'center', compact: true, narrow: 'hidden' },
                                      { label: '目标', width: '34%', align: 'left', narrow: 'primary' },
                                      { label: '状态', width: '14%', align: 'center', compact: true, narrow: 'badge' },
                                      { label: '操作', width: '20%', align: 'center' },
                                    ],
                                  },
                                  h(
                                    'tbody',
                                    null,
                                    batchDetail.childRuns.map((cr) =>
                                      h(
                                        'tr',
                                        { key: cr.id },
                                        h('td', { className: 'tp-mono' }, cr.id),
                                        h(
                                          'td',
                                          null,
                                          cr.kind === 'web'
                                            ? 'Web 自动化'
                                            : cr.kind === 'app'
                                              ? 'APP 自动化'
                                              : '接口自动化',
                                        ),
                                        h('td', { className: 'tp-mono' }, cr.target),
                                        h('td', null, h(Badge, { status: cr.status })),
                                        h(
                                          'td',
                                          null,
                                          h(
                                            'button',
                                            {
                                              type: 'button',
                                              className: 'tp-btn tp-btn-sm',
                                              'data-testid': 'regression-jump-domain-report',
                                              onClick: () => jumpToDomainReport(cr.kind, cr.id),
                                            },
                                            '直达本域报告 →',
                                          ),
                                        ),
                                      ),
                                    ),
                                  ),
                                ),
                          )
                        : null,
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
              { className: 'tp-row tp-gap-2 tp-px-4 tp-py-3 tp-flex-wrap' },
              h('input', {
                className: 'tp-input tp-field-flex-lg',

                value: dirDraft,
                placeholder: '源码目录（留空则使用当前测试工作区路径）',
                onChange: (event: React.ChangeEvent<HTMLInputElement>) => setDirDraft(event.target.value),
              }),
              h(
                'button',
                {
                  type: 'button',
                  className: 'tp-btn',
                  disabled: configBusy,
                  onClick: () => {
                    void saveSourceDir()
                  },
                },
                configBusy ? '保存中…' : '保存目录',
              ),
              h(
                'button',
                {
                  type: 'button',
                  className: 'tp-btn tp-btn-primary',
                  disabled: configBusy || !sourceReady,
                  title: !sourceReady ? '请先登记有效 Git 仓库目录' : undefined,
                  onClick: () => {
                    void saveBaseline()
                  },
                },
                configBusy ? '保存中…' : '保存 HEAD 为基线',
              ),
            ),
            source.loading
              ? h('div', { className: 'tp-hint tp-px-4 tp-pb-3' }, '加载中…')
              : sourceReady && source.data
                ? h(
                    'div',
                    { className: 'tp-stack tp-px-4 tp-pb-3' },
                    h(
                      'dl',
                      { className: 'tp-kv' },
                      h(Kv, { label: '仓库' }, h('span', { title: source.data.repo }, shortRepoPath(source.data.repo))),
                      h(Kv, { label: '分支' }, source.data.branch),
                      h(
                        Kv,
                        { label: '当前基线' },
                        source.data.baseline ? source.data.baseline.slice(0, 10) : '未设置（默认分析最近一次提交）',
                      ),
                      h(Kv, { label: '工作区变更' }, `${source.data.status.length} 个文件`),
                      h(
                        Kv,
                        { label: '最新提交' },
                        latest ? `${latest.hash} · ${latest.date} · ${latest.subject}` : '暂无提交',
                      ),
                    ),
                    commits.length > 0
                      ? h(
                          TableFrame,
                          {
                            className: 'tp-table',
                            tableId: 'functional-source-commits',
                            columns: [
                              { label: '提交', width: '14%', align: 'left', compact: true, narrow: 'secondary' },
                              {
                                label: '日期',
                                width: '16%',
                                align: 'right',
                                optional: true,
                                compact: true,
                                narrow: 'hidden',
                              },
                              { label: '作者', width: '16%', align: 'left', narrow: 'secondary' },
                              { label: '说明', width: '40%', align: 'left', narrow: 'primary' },
                              { label: '操作', width: '14%', align: 'center' },
                            ],
                          },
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
                                      onClick: () => {
                                        void saveBaseline(commit.hash)
                                      },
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
                : h(Empty, {
                    text: '源码不可用',
                    hint: `${source.data?.reason || source.error || '当前工作区不是 Git 仓库或未登记源码目录'}；可在上方填写 Git 仓库路径并保存。`,
                  }),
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
    moduleItems.forEach((mod) => {
      caseCountByModule[mod.id] = mod.caseCount
    })
    const cutoff = Date.now() - 14 * 24 * 60 * 60 * 1000
    const entries: RegressionListEntry[] = []
    if (isDefectModuleVisible()) {
      defectItems.forEach((defect) => {
        if (defect.status === 'closed') return
        entries.push({
          key: 'defect:' + defect.id,
          kind: '缺陷',
          objectId: defect.id,
          title: defect.title,
          moduleId: '',
          reason:
            '未关闭（' +
            DEFECT_STATUS_LABEL[defect.status] +
            '）：' +
            (DEFECT_SEVERITY_LABEL[defect.severity] ?? defect.severity) +
            (defect.runId ? ' · 关联运行 ' + defect.runId : ''),
        })
      })
    }
    runItems.forEach((run) => {
      if (run.status !== 'failed' && run.status !== 'error') return
      const started = Date.parse(run.startedAt)
      if (Number.isFinite(started) && started < cutoff) return
      entries.push({
        key: 'run:' + run.id,
        kind: '运行',
        objectId: run.id,
        title: run.request.method + ' ' + run.request.url,
        moduleId: '',
        reason: '最近执行 ' + statusMeta(run.status).label + (run.error ? '：' + run.error.slice(0, 80) : ''),
      })
    })
    tpItems.forEach((tp) => {
      if (tp.status !== 'confirmed') return
      if ((caseCountByModule[tp.moduleId ?? ''] ?? 0) > 0) return
      entries.push({
        key: 'tp:' + tp.id,
        kind: '测试点',
        objectId: tp.id,
        title: tp.title,
        moduleId: tp.moduleId ?? '',
        reason: '所在模块还没有测试用例，回归时需人工确认',
      })
    })
    ruleItems.forEach((rule) => {
      if (rule.status !== 'confirmed') return
      if ((caseCountByModule[rule.moduleId ?? ''] ?? 0) > 0) return
      entries.push({
        key: 'rule:' + rule.id,
        kind: '业务规则',
        objectId: rule.id,
        title: rule.title,
        moduleId: rule.moduleId ?? '',
        reason: '所在模块还没有测试用例，规则未被覆盖',
      })
    })
    const kinds = entries.map((item) => item.kind).filter((value, index, list) => list.indexOf(value) === index)
    const filtered = entries.filter(
      (item) =>
        (kindFilter ? item.kind === kindFilter : true) &&
        (moduleFilter ? (item.moduleId || 'none') === moduleFilter : true),
    )
    const pagedEntries = usePaged(filtered)
    const moduleName = (id: string): string => {
      if (!id) return '—'
      const hit = moduleItems.filter((mod) => mod.id === id)[0]
      return hit ? hit.name : id
    }
    return h(
      'div',
      { className: 'tp-stack' },
      h(ErrorBanner, {
        error:
          testpoints.error ??
          rules.error ??
          runs.error ??
          (isDefectModuleVisible() ? defects.error : null) ??
          modules.error,
      }),
      h(
        'div',
        { className: 'tp-grid' },
        h(StatCard, { label: '回归条目', value: entries.length }),
        isDefectModuleVisible()
          ? h(StatCard, { label: '未关闭缺陷', value: defectItems.filter((item) => item.status !== 'closed').length })
          : null,
        h(StatCard, {
          label: '失败运行',
          value: runItems.filter(
            (item) => (item.status === 'failed' || item.status === 'error') && Date.parse(item.startedAt) >= cutoff,
          ).length,
        }),
        h(StatCard, { label: '未覆盖测试点', value: entries.filter((item) => item.kind === '测试点').length }),
      ),
      h(
        'div',
        { className: 'tp-panel' },
        h(
          'div',
          { className: 'tp-panel-head' },
          h(
            'h3',
            null,
            '回归清单（' + filtered.length + '）',
            h(InfoTip, {
              text: isDefectModuleVisible()
                ? '只读派生：聚合未关闭缺陷、近 14 天失败运行及无用例模块已确认资产。'
                : '只读派生：聚合近 14 天失败运行及无用例模块已确认资产。',
            }),
          ),
          h(
            'div',
            { className: 'tp-row tp-gap-2' },
            h(
              Select,
              {
                value: kindFilter,
                'aria-label': '按类型筛选',
                onChange: (event: React.ChangeEvent<HTMLSelectElement>) => setKindFilter(event.target.value),
              },
              h('option', { value: '' }, '全部类型'),
              kinds.map((kind) => h('option', { key: kind, value: kind }, kind)),
            ),
            h(
              Select,
              {
                value: moduleFilter,
                'aria-label': '按模块筛选',
                onChange: (event: React.ChangeEvent<HTMLSelectElement>) => setModuleFilter(event.target.value),
              },
              h('option', { value: '' }, '全部模块'),
              h('option', { value: 'none' }, '未关联模块'),
              moduleItems.map((mod) => h('option', { key: mod.id, value: mod.id }, mod.name)),
            ),
            h(
              'button',
              {
                className: 'tp-btn',
                onClick: () => {
                  testpoints.reload()
                  rules.reload()
                  runs.reload()
                  defects.reload()
                  modules.reload()
                },
              },
              '刷新',
            ),
          ),
        ),
        filtered.length === 0
          ? h(Empty, {
              text:
                entries.length === 0 && tpItems.length === 0 && moduleItems.length === 0
                  ? '还没有测试点与功能模块，暂无可回归的条目。'
                  : entries.length === 0
                    ? isDefectModuleVisible()
                      ? '当前没有需要回归的条目：缺陷全已关闭、最近 14 天没有失败运行，测试点与规则都有用例覆盖。'
                      : '当前没有需要回归的条目：最近 14 天没有失败运行，测试点与规则都有用例覆盖。'
                    : '当前筛选条件下没有条目，试试切换类型或模块。',
            })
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
                    h(
                      'td',
                      { className: 'tp-col-title' },
                      h('div', { className: 'tp-clamp-2', title: item.title }, item.title),
                    ),
                    h(
                      'td',
                      { className: 'tp-hint tp-ellipsis', title: moduleName(item.moduleId) },
                      moduleName(item.moduleId),
                    ),
                    h(
                      'td',
                      { className: 'tp-hint' },
                      h('div', { className: 'tp-clamp-2', title: item.reason }, item.reason),
                    ),
                  ),
                ),
              ),
            ),
        h(Pager, { page: pagedEntries.page, total: filtered.length, onPage: pagedEntries.setPage }),
      ),
    )
  }

  /** APP 自动化「快速开始」：新手引导 + 资产概览。 */

  return { ChangeImpactPage, RegressionPage }
}
