/** A21 测试报告中心：总览、接口/场景报告、测试套件与计划报告列表、计划执行详情与导出。 */
import type React from 'react'
import type { ClientKit } from '../kit.js'
import type {
  PlanCaseRow,
  PlanReportDetail,
  ReportBucket,
  ReportCenterResponse,
  ReportDailyPoint,
  ReportSuiteRow,
  ReportPlanRow,
} from '../../shared/report-center.js'
import { buildPlanReportHtml, buildPlanReportMarkdown } from '../../shared/report-render.js'
import {
  buildInterfaceIssueMarkdown,
  buildSelfHealCheckMarkdown,
  selfHealClassificationLabel,
  selfHealStatusLabel,
  type InterfaceIssueReport,
  type SelfHealCheckReport,
} from '../../shared/self-heal-report.js'
import { toErrorMessage } from '../../shared/utils.js'

const BUCKET_LABEL: Record<ReportBucket, string> = {
  passed: '通过',
  failed: '失败',
  running: '运行中',
  unfinished: '未完成',
}

const BUCKET_PILL: Record<ReportBucket, string> = {
  passed: 'tp-pill tp-pill-green',
  failed: 'tp-pill tp-pill-red',
  running: 'tp-pill tp-pill-amber',
  unfinished: 'tp-pill tp-pill-gray',
}

const PLAN_REPORT_TABS: Array<{ key: 'suites' | 'cases' | 'duration' | 'failure'; label: string }> = [
  { key: 'suites', label: '套件报告' },
  { key: 'cases', label: '用例结果' },
  { key: 'duration', label: '耗时分析' },
  { key: 'failure', label: '失败分析' },
]

type ReportTab = 'cases' | 'suites' | 'plans' | 'heal' | 'issues'
type DetailTab = 'suites' | 'cases' | 'duration' | 'failure'
type ExportFormat = 'md' | 'html' | 'json'
type IssueRow = InterfaceIssueReport['issues'][number]

function safeFilePart(value: string): string {
  return value.replace(/[\\/:*?"<>|\s]+/g, '_').slice(0, 60) || 'plan'
}

function planSuiteLabel(suite: ReportSuiteRow): string {
  return suite.suiteName || suite.suiteId || '未命名套件'
}

function rowPlanLabel(row: ReportSuiteRow): string {
  return row.planName || row.planId || '—'
}

export function createReportCenter(kit: ClientKit): React.FC<{ onViewRun?: (runId: string) => void }> {
  const {
    React,
    h,
    useState,
    useEffect,
    useLoad,
    useAutoRefresh,
    call,
    downloadFile,
    nowText,
    formatMs,
    TableFrame,
    Select,
    StatCard,
    ResultDonutPanel,
    ErrorBanner,
  } = kit

  function BucketPill({ bucket, status }: { bucket: ReportBucket; status?: string }): JSX.Element {
    const text = BUCKET_LABEL[bucket]
    return h('span', { className: BUCKET_PILL[bucket], title: status ?? undefined }, text)
  }

  function TrendBars({ points }: { points: ReportDailyPoint[] }): JSX.Element {
    const max = Math.max(1, ...points.map((point) => point.total))
    const hasData = points.some((point) => point.total > 0)
    return h(
      'div',
      { className: 'tp-report-trend-wrap' },
      h(
        'div',
        { className: 'tp-report-legend', 'aria-label': '每日报告趋势图例' },
        [
          ['通过', 'pass'],
          ['失败', 'fail'],
          ['未完成', 'unfinished'],
          ['运行中', 'running'],
        ].map(([label, key]) =>
          h('span', { key, className: 'tp-report-legend-item' }, [
            h('span', { key: 'dot', className: `tp-report-legend-dot is-${key}` }),
            h('span', { key: 'text' }, label),
          ]),
        ),
      ),
      hasData
        ? h(
            'div',
            { className: 'tp-report-bars', role: 'img', 'aria-label': '每日报告趋势' },
            points.map((point) => {
              const stackHeight = Math.round((point.total / max) * 116)
              const segmentHeight = (count: number) => Math.round((count / max) * 116)
              const segments: Array<[number, string]> = [
                [point.passed, 'pass'],
                [point.failed, 'fail'],
                [point.unfinished, 'unfinished'],
                [point.running, 'running'],
              ]
              return h(
                'div',
                {
                  key: point.date,
                  className: 'tp-report-bar-col',
                  title: `${point.date} · 共 ${point.total} · 通过 ${point.passed} · 失败 ${point.failed} · 未完成 ${point.unfinished} · 运行中 ${point.running}`,
                },
                h('div', { className: 'tp-report-bar-total' }, point.total > 0 ? String(point.total) : ''),
                h(
                  'div',
                  { className: 'tp-report-bar-slot' },
                  point.total > 0
                    ? h(
                        'div',
                        { className: 'tp-report-bar-stack', style: { height: `${Math.max(3, stackHeight)}px` } },
                        segments.map(([count, key]) =>
                          count > 0
                            ? h('div', {
                                key,
                                className: `tp-report-bar-seg is-${key}`,
                                style: { height: `${Math.max(2, segmentHeight(count))}px` },
                              })
                            : null,
                        ),
                      )
                    : null,
                ),
                h('div', { className: 'tp-report-bar-label' }, point.date.slice(5)),
              )
            }),
          )
        : h('div', { className: 'tp-empty-compact' }, '所选时间范围内暂无运行数据'),
    )
  }

  function Progress({ value }: { value: number | null }): JSX.Element {
    const percent = Math.max(0, Math.min(100, Math.round(value ?? 0)))
    return h(
      'span',
      { className: 'tp-report-progress', title: value === null ? '暂无进度' : `${percent}%` },
      h(
        'span',
        { className: 'tp-progress tp-report-progress-track' },
        h('span', { className: 'tp-progress-fill', style: { width: `${percent}%` } }),
      ),
      h('span', { className: 'tp-report-progress-text' }, value === null ? '—' : `${percent}%`),
    )
  }

  function CasesTable({
    rows,
    onViewRun,
  }: {
    rows: ReportCenterResponse['cases']
    onViewRun?: (runId: string) => void
  }): JSX.Element {
    return h(
      TableFrame,
      {
        tableId: 'report-center-cases',
        className: 'tp-table',
        narrowMode: 'auto',
        columns: [
          { label: '用例 / 运行', width: '26%', narrow: 'primary' },
          { label: '接口路径', width: '18%', optional: true },
          { label: '所属套件', width: '13%', optional: true },
          { label: '环境', width: '10%', optional: true },
          { label: '耗时', width: '8%', compact: true, align: 'right' },
          { label: '结果', width: '8%', compact: true, narrow: 'badge' },
          { label: '完成时间', width: '11%', optional: true },
          { label: '操作', width: '8%', compact: true },
        ],
      },
      h(
        'tbody',
        null,
        rows.map((row) =>
          h(
            'tr',
            { key: row.id },
            h(
              'td',
              null,
              h('div', { className: 'tp-report-cell-title' }, row.name || row.runId),
              h('div', { className: 'tp-report-cell-sub' }, `${row.runId}${row.planName ? ` · ${row.planName}` : ''}`),
            ),
            h('td', { className: 'tp-mono tp-report-path' }, row.requestPath || row.targetId || '—'),
            h('td', null, row.suiteName || row.suiteId || '—'),
            h('td', null, row.environmentName || '—'),
            h('td', { className: 'tp-report-num' }, formatMs(row.durationMs)),
            h('td', null, h(BucketPill, { bucket: row.bucket, status: row.status })),
            h('td', { title: row.finishedAt ?? undefined }, row.finishedAt ? nowText(row.finishedAt) : '—'),
            h(
              'td',
              null,
              h(
                'button',
                {
                  type: 'button',
                  className: 'tp-btn tp-btn-sm',
                  'aria-label': `查看运行 ${row.runId}`,
                  onClick: () => onViewRun?.(row.runId),
                },
                '查看运行',
              ),
            ),
          ),
        ),
      ),
    )
  }

  function SuiteTable({
    rows,
    onOpenDetail,
  }: {
    rows: ReportSuiteRow[]
    onOpenDetail: (batchId: string) => void
  }): JSX.Element {
    return h(
      TableFrame,
      {
        tableId: 'report-center-suites',
        className: 'tp-table',
        narrowMode: 'auto',
        columns: [
          { label: '套件 / 批次', width: '24%', narrow: 'primary' },
          { label: '计划', width: '14%', optional: true },
          { label: '环境', width: '10%', optional: true },
          { label: '用例', width: '8%', compact: true, align: 'right' },
          { label: '通过 / 失败', width: '10%', compact: true },
          { label: '跳过', width: '6%', compact: true, align: 'right' },
          { label: '失败率', width: '8%', compact: true },
          { label: '进度', width: '9%', compact: true },
          { label: '结束时间', width: '11%', optional: true },
          { label: '操作', width: '8%', compact: true },
        ],
      },
      h(
        'tbody',
        null,
        rows.map((row) =>
          h(
            'tr',
            { key: row.id },
            h(
              'td',
              null,
              h('div', { className: 'tp-report-cell-title' }, planSuiteLabel(row)),
              h('div', { className: 'tp-report-cell-sub tp-mono' }, row.id),
            ),
            h('td', null, rowPlanLabel(row)),
            h('td', null, row.environmentName || '—'),
            h('td', { className: 'tp-report-num' }, String(row.counts.total)),
            h('td', null, `${row.counts.passed} / ${row.counts.failed}`),
            h('td', { className: 'tp-report-num' }, String(row.skippedCount)),
            h(
              'td',
              null,
              row.bucket === 'failed'
                ? h('span', { className: 'tp-pill tp-pill-red' }, '存在失败')
                : row.bucket === 'passed'
                  ? h('span', { className: 'tp-pill tp-pill-green' }, '全部通过')
                  : h(BucketPill, { bucket: row.bucket, status: row.status }),
            ),
            h('td', null, h(Progress, { value: row.progress })),
            h('td', { title: row.finishedAt ?? undefined }, row.finishedAt ? nowText(row.finishedAt) : '—'),
            h(
              'td',
              null,
              h(
                'button',
                {
                  type: 'button',
                  className: 'tp-btn tp-btn-sm',
                  'aria-label': `查看套件批次 ${row.id}`,
                  onClick: () => onOpenDetail(row.id),
                },
                '查看明细',
              ),
            ),
          ),
        ),
      ),
    )
  }

  const HEAL_PILL: Record<string, string> = {
    passed: 'tp-pill tp-pill-green',
    failed: 'tp-pill tp-pill-red',
    blocked: 'tp-pill tp-pill-amber',
    unverified: 'tp-pill tp-pill-gray',
  }
  const DEFECT_STATUS_LABEL: Record<string, string> = {
    draft: '草稿',
    open: '待处理',
    in_progress: '处理中',
    resolved: '已解决',
    closed: '已关闭',
    rejected: '已拒绝',
    duplicate: '重复',
    cannot_reproduce: '无法复现',
  }
  function defectStatusLabel(value?: string | null): string {
    return value ? (DEFECT_STATUS_LABEL[value] ?? value) : '未知'
  }

  function SelfHealTable({
    report,
    onViewRun,
  }: {
    report: SelfHealCheckReport
    onViewRun?: (runId: string) => void
  }): JSX.Element {
    return h(
      TableFrame,
      {
        tableId: 'report-self-heal',
        className: 'tp-table',
        narrowMode: 'auto',
        columns: [
          { label: '运行 / 结论', width: '20%', narrow: 'primary' },
          { label: '分类', width: '11%', narrow: 'badge' },
          { label: 'AI 摘要 / 修复方案', width: '28%', optional: true },
          { label: '受阻 / 未验证原因', width: '20%', optional: true },
          { label: '真实验证', width: '13%', optional: true },
          { label: '操作', width: '8%', compact: true },
        ],
      },
      h(
        'tbody',
        null,
        report.items.map((item) =>
          h(
            'tr',
            { key: item.runId },
            h(
              'td',
              null,
              h('div', { className: 'tp-report-cell-title' }, `${item.runId} · ${item.title}`),
              h(
                'div',
                { className: 'tp-report-cell-sub' },
                h(
                  'span',
                  { className: HEAL_PILL[item.status] ?? 'tp-pill tp-pill-gray' },
                  selfHealStatusLabel(item.status),
                ),
              ),
            ),
            h('td', null, selfHealClassificationLabel(item.classification)),
            h(
              'td',
              { title: [item.summary, item.patchDescription].filter(Boolean).join('\n') || undefined },
              item.patchDescription || item.summary || '—',
            ),
            h('td', { title: item.reason ?? undefined }, item.reason || '—'),
            h('td', null, item.verifyRunId ? `${item.verifyRunId}（${item.verifyStatus ?? 'unknown'}）` : '未执行'),
            h(
              'td',
              null,
              h(
                'button',
                {
                  type: 'button',
                  className: 'tp-btn tp-btn-sm',
                  'aria-label': `查看运行 ${item.runId}`,
                  onClick: () => onViewRun?.(item.runId),
                },
                '查看运行',
              ),
            ),
          ),
        ),
      ),
    )
  }

  function IssueTable({
    report,
    onViewRun,
    onCreateDefect,
    onUnlinkDefect,
    onRetestDefect,
    busyId,
  }: {
    report: InterfaceIssueReport
    onViewRun?: (runId: string) => void
    onCreateDefect: (issue: InterfaceIssueReport['issues'][number]) => void
    onUnlinkDefect: (issue: InterfaceIssueReport['issues'][number]) => void
    onRetestDefect: (issue: InterfaceIssueReport['issues'][number]) => void
    busyId: string | null
  }): JSX.Element {
    return h(
      TableFrame,
      {
        tableId: 'report-interface-issues',
        className: 'tp-table',
        narrowMode: 'auto',
        columns: [
          { label: '问题 / 接口', width: '24%', narrow: 'primary' },
          { label: '失败情况', width: '13%', narrow: 'badge' },
          { label: '最近错误', width: '24%', optional: true },
          { label: '归因 / 自愈', width: '15%', optional: true },
          { label: '关联缺陷', width: '12%', optional: true },
          { label: '操作', width: '8%', compact: true },
        ],
      },
      h(
        'tbody',
        null,
        report.issues.map((issue) =>
          h(
            'tr',
            { key: issue.issueId },
            h(
              'td',
              null,
              h('div', { className: 'tp-report-cell-title' }, issue.title),
              h(
                'div',
                { className: 'tp-report-cell-sub' },
                `${issue.issueId}${issue.interfaceId ? ` · ${issue.interfaceId}` : ''}`,
              ),
            ),
            h(
              'td',
              null,
              h('div', null, `失败 ${issue.failureCount} 次`),
              h(
                'div',
                { className: 'tp-report-cell-sub' },
                issue.latestStatusCode !== null ? `状态码 ${issue.latestStatusCode}` : '无状态码',
              ),
            ),
            h('td', { title: issue.latestError || undefined }, issue.latestError || '—'),
            h(
              'td',
              null,
              selfHealClassificationLabel(issue.classification),
              h(
                'div',
                { className: 'tp-report-cell-sub' },
                issue.selfHealStatus
                  ? selfHealStatusLabel(issue.selfHealStatus as 'passed' | 'failed' | 'blocked' | 'unverified')
                  : '未核查',
              ),
            ),
            h(
              'td',
              null,
              issue.defectId
                ? h(
                    'div',
                    null,
                    h('div', { className: 'tp-report-cell-title' }, issue.defectId),
                    h('div', { className: 'tp-report-cell-sub' }, defectStatusLabel(issue.defectStatus)),
                  )
                : h('span', { className: 'tp-hint' }, '未关联'),
            ),
            h(
              'td',
              null,
              h(
                'div',
                { className: 'tp-row-actions-inline' },
                h(
                  'button',
                  {
                    type: 'button',
                    className: 'tp-btn tp-btn-sm',
                    'aria-label': `查看问题运行 ${issue.latestRunId}`,
                    onClick: () => onViewRun?.(issue.latestRunId),
                  },
                  '查看',
                ),
                issue.defectId
                  ? h(
                      'button',
                      {
                        type: 'button',
                        className: 'tp-btn tp-btn-sm',
                        disabled: busyId === issue.issueId,
                        'aria-label': `解除缺陷关联 ${issue.issueId}`,
                        onClick: () => onUnlinkDefect(issue),
                      },
                      '解除',
                    )
                  : h(
                      'button',
                      {
                        type: 'button',
                        className: 'tp-btn tp-btn-sm tp-btn-primary',
                        disabled: busyId === issue.issueId,
                        'aria-label': `新建缺陷并关联 ${issue.issueId}`,
                        onClick: () => onCreateDefect(issue),
                      },
                      '关联缺陷',
                    ),
                issue.defectId && issue.defectStatus === 'resolved'
                  ? h(
                      'button',
                      {
                        type: 'button',
                        className: 'tp-btn tp-btn-sm',
                        disabled: busyId === issue.issueId,
                        'aria-label': `复测缺陷 ${issue.defectId}`,
                        onClick: () => onRetestDefect(issue),
                      },
                      '复测',
                    )
                  : null,
              ),
            ),
          ),
        ),
      ),
    )
  }

  function PlanTable({
    rows,
    onOpenDetail,
  }: {
    rows: ReportPlanRow[]
    onOpenDetail: (batchId: string) => void
  }): JSX.Element {
    return h(
      TableFrame,
      {
        tableId: 'report-center-plans',
        className: 'tp-table',
        narrowMode: 'auto',
        columns: [
          { label: '计划 / 批次', width: '22%', narrow: 'primary' },
          { label: '执行模式', width: '10%', compact: true, optional: true },
          { label: '环境', width: '10%', optional: true },
          { label: '套件数', width: '7%', compact: true, align: 'right' },
          { label: '用例', width: '7%', compact: true, align: 'right' },
          { label: '通过 / 失败', width: '10%', compact: true },
          { label: '跳过', width: '6%', compact: true, align: 'right' },
          { label: '状态', width: '9%', compact: true, narrow: 'badge' },
          { label: '开始时间', width: '12%', optional: true },
          { label: '操作', width: '8%', compact: true },
        ],
      },
      h(
        'tbody',
        null,
        rows.map((row) =>
          h(
            'tr',
            { key: row.id },
            h(
              'td',
              null,
              h('div', { className: 'tp-report-cell-title' }, rowPlanLabel(row)),
              h('div', { className: 'tp-report-cell-sub tp-mono' }, row.id),
            ),
            h(
              'td',
              null,
              `${row.executionMode === 'parallel' ? '并行' : '串行'}${row.concurrency ? ` × ${row.concurrency}` : ''}${row.background ? ' · 后台' : ''}`,
            ),
            h('td', null, row.environmentName || '—'),
            h('td', { className: 'tp-report-num' }, String(row.suiteCount)),
            h('td', { className: 'tp-report-num' }, String(row.targetCount || row.counts.total)),
            h('td', null, `${row.counts.passed} / ${row.counts.failed}`),
            h('td', { className: 'tp-report-num' }, String(row.skippedCount)),
            h('td', null, h(BucketPill, { bucket: row.bucket, status: row.status })),
            h('td', { title: row.startedAt }, nowText(row.startedAt)),
            h(
              'td',
              null,
              h(
                'button',
                {
                  type: 'button',
                  className: 'tp-btn tp-btn-sm',
                  'aria-label': `查看计划报告 ${row.planName || row.id}`,
                  onClick: () => onOpenDetail(row.id),
                },
                '查看报告',
              ),
            ),
          ),
        ),
      ),
    )
  }

  function DetailCaseTable({ rows }: { rows: PlanCaseRow[] }): JSX.Element {
    return h(
      TableFrame,
      {
        tableId: 'report-plan-cases',
        className: 'tp-table',
        narrowMode: 'auto',
        columns: [
          { label: '用例', width: '30%', narrow: 'primary' },
          { label: '套件', width: '16%', optional: true },
          { label: '接口路径', width: '16%', optional: true },
          { label: '耗时', width: '9%', compact: true, align: 'right' },
          { label: '结果', width: '9%', compact: true, narrow: 'badge' },
          { label: '运行', width: '12%', optional: true },
          { label: '错误', width: '22%', optional: true },
        ],
      },
      h(
        'tbody',
        null,
        rows.map((row) =>
          h(
            'tr',
            { key: row.id },
            h('td', null, row.name || row.runId),
            h('td', null, row.suiteName || row.suiteId || '—'),
            h('td', { className: 'tp-mono tp-report-path' }, row.requestPath || row.targetId || '—'),
            h('td', { className: 'tp-report-num' }, formatMs(row.durationMs)),
            h('td', null, h(BucketPill, { bucket: row.bucket, status: row.status })),
            h('td', { className: 'tp-mono' }, row.runId),
            h('td', { className: 'tp-report-error-cell', title: row.error ?? undefined }, row.error || '—'),
          ),
        ),
      ),
    )
  }

  function PlanDetailView(props: {
    batchId: string
    report: PlanReportDetail | null
    loading: boolean
    error: string | null
    detailTab: DetailTab
    setDetailTab: (tab: DetailTab) => void
    detailQ: string
    setDetailQ: (value: string) => void
    detailStatus: string
    setDetailStatus: (value: string) => void
    exportFormat: ExportFormat
    setExportFormat: (format: ExportFormat) => void
    notice: string | null
    actionError: string | null
    onBack: () => void
    onRefresh: () => void
    onExport: (format: ExportFormat) => void
    onPrint: () => void
  }): JSX.Element {
    const {
      batchId,
      report,
      loading,
      error,
      detailTab,
      setDetailTab,
      detailQ,
      setDetailQ,
      detailStatus,
      setDetailStatus,
      exportFormat,
      setExportFormat,
      notice,
      actionError,
      onBack,
      onRefresh,
      onExport,
      onPrint,
    } = props
    const visibleCases = (report?.cases ?? []).filter((row) => {
      if (detailStatus && row.bucket !== detailStatus) return false
      const keyword = detailQ.trim().toLowerCase()
      if (!keyword) return true
      return [row.name, row.runId, row.suiteName, row.targetId, row.requestPath, row.error]
        .filter(Boolean)
        .join(' ')
        .toLowerCase()
        .includes(keyword)
    })
    const suiteRows = report?.suites ?? []
    return h(
      'div',
      { className: 'tp-stack tp-report-detail' },
      h(
        'div',
        { className: 'tp-report-detail-head' },
        h(
          'div',
          { className: 'tp-report-detail-title' },
          h(
            'button',
            { type: 'button', className: 'tp-btn tp-btn-sm', onClick: onBack, 'aria-label': '返回报告中心' },
            '← 返回报告中心',
          ),
          h(
            'div',
            null,
            h('div', { className: 'tp-report-detail-name' }, report?.planName || '计划执行报告'),
            h('div', { className: 'tp-hint tp-mono' }, batchId),
          ),
        ),
        h(
          'div',
          { className: 'tp-report-detail-actions' },
          h(
            'button',
            { type: 'button', className: 'tp-btn tp-btn-sm', onClick: onRefresh, disabled: loading },
            loading ? '刷新中…' : '刷新',
          ),
          h(
            Select,
            {
              value: exportFormat,
              'aria-label': '报告导出格式',
              onChange: (event: React.ChangeEvent<HTMLSelectElement>) =>
                setExportFormat(event.target.value as ExportFormat),
            },
            h('option', { value: 'md' }, 'Markdown'),
            h('option', { value: 'html' }, 'HTML'),
            h('option', { value: 'json' }, 'JSON'),
          ),
          h(
            'button',
            {
              type: 'button',
              className: 'tp-btn tp-btn-sm tp-btn-primary',
              onClick: () => onExport(exportFormat),
              disabled: !report,
            },
            '导出报告',
          ),
          h(
            'button',
            { type: 'button', className: 'tp-btn tp-btn-sm', onClick: onPrint, disabled: !report },
            '打印报告',
          ),
        ),
      ),
      error ? h(ErrorBanner, { error }) : null,
      actionError ? h(ErrorBanner, { error: actionError }) : null,
      notice ? h('div', { className: 'tp-success' }, notice) : null,
      !report
        ? h('div', { className: 'tp-panel tp-report-loading' }, loading ? '正在加载计划报告…' : '暂无可展示的计划报告')
        : h(
            React.Fragment,
            null,
            h(
              'div',
              { className: 'tp-panel' },
              h(
                'div',
                { className: 'tp-panel-body tp-report-detail-summary' },
                h('div', { className: 'tp-report-detail-meta' }, [
                  h('span', { key: 'env' }, `环境：${report.environmentName}`),
                  h('span', { key: 'time' }, `开始：${report.startedAt ? nowText(report.startedAt) : '—'}`),
                  h('span', { key: 'duration' }, `耗时：${formatMs(report.durationMs)}`),
                  h(
                    'span',
                    { key: 'mode' },
                    `模式：${report.executionMode === 'parallel' ? '并行' : '串行'}${report.background ? '（后台）' : ''}`,
                  ),
                  h('span', { key: 'changed' }, `批次：${report.batchId}`),
                ]),
                report.planDescription ? h('div', { className: 'tp-hint' }, report.planDescription) : null,
                h(
                  'div',
                  { className: 'tp-grid tp-report-kpis' },
                  h(StatCard, { label: '套件总数', value: String(report.overview.suiteCount) }),
                  h(StatCard, { label: '执行用例', value: String(report.overview.totalCases) }),
                  h(StatCard, { label: '通过', value: String(report.overview.passed) }),
                  h(StatCard, { label: '未通过', value: String(report.overview.failed) }),
                  h(StatCard, {
                    label: '未完成 / 运行中',
                    value: `${report.overview.unfinished} / ${report.overview.running}`,
                  }),
                  h(StatCard, { label: '跳过', value: String(report.overview.skipped) }),
                  h(StatCard, {
                    label: '通过率',
                    value: report.overview.passRate === null ? '—' : `${report.overview.passRate}%`,
                  }),
                ),
              ),
            ),
            report.skippedTargets.length > 0
              ? h(
                  'div',
                  { className: 'tp-panel' },
                  h(
                    'div',
                    { className: 'tp-panel-head' },
                    h('h3', null, `跳过明细（${report.skippedTargets.length}）`),
                  ),
                  h(
                    'div',
                    { className: 'tp-panel-body' },
                    h(
                      'ul',
                      { className: 'tp-report-skipped-list' },
                      report.skippedTargets.map((target) =>
                        h(
                          'li',
                          { key: `${target.kind}:${target.id}` },
                          h('span', { className: 'tp-mono' }, target.id),
                          ` · ${target.title} · ${target.reason}`,
                        ),
                      ),
                    ),
                  ),
                )
              : null,
            h(
              'div',
              { className: 'tp-panel' },
              h(
                'div',
                { className: 'tp-report-detail-tabs', role: 'tablist', 'aria-label': '计划执行报告页签' },
                PLAN_REPORT_TABS.map((tab) =>
                  h(
                    'button',
                    {
                      key: tab.key,
                      type: 'button',
                      role: 'tab',
                      'aria-selected': detailTab === tab.key,
                      className: `tp-tab ${detailTab === tab.key ? 'tp-tab-active' : ''}`,
                      onClick: () => setDetailTab(tab.key),
                    },
                    tab.label,
                  ),
                ),
              ),
              h(
                'div',
                { className: 'tp-panel-body' },
                detailTab === 'suites'
                  ? suiteRows.length === 0
                    ? h('div', { className: 'tp-empty' }, '暂无套件报告数据')
                    : h(
                        TableFrame,
                        {
                          tableId: 'report-plan-suites',
                          className: 'tp-table',
                          narrowMode: 'auto',
                          columns: [
                            { label: '套件', width: '24%', narrow: 'primary' },
                            { label: '用例', width: '9%', compact: true, align: 'right' },
                            { label: '通过', width: '9%', compact: true, align: 'right' },
                            { label: '未通过', width: '9%', compact: true, align: 'right' },
                            { label: '未完成', width: '9%', compact: true, align: 'right' },
                            { label: '运行中', width: '9%', compact: true, align: 'right' },
                            { label: '跳过', width: '8%', compact: true, align: 'right' },
                            { label: '通过率', width: '9%', compact: true, align: 'right' },
                          ],
                        },
                        h(
                          'tbody',
                          null,
                          suiteRows.map((suite) =>
                            h(
                              'tr',
                              { key: `${suite.suiteId}:${suite.suiteName}` },
                              h(
                                'td',
                                null,
                                h('div', { className: 'tp-report-cell-title' }, suite.suiteName),
                                h('div', { className: 'tp-report-cell-sub tp-mono' }, suite.suiteId),
                              ),
                              h('td', { className: 'tp-report-num' }, String(suite.total)),
                              h('td', { className: 'tp-report-num' }, String(suite.passed)),
                              h('td', { className: 'tp-report-num' }, String(suite.failed)),
                              h('td', { className: 'tp-report-num' }, String(suite.unfinished)),
                              h('td', { className: 'tp-report-num' }, String(suite.running)),
                              h('td', { className: 'tp-report-num' }, String(suite.skipped)),
                              h(
                                'td',
                                { className: 'tp-report-num' },
                                suite.passRate === null ? '—' : `${suite.passRate}%`,
                              ),
                            ),
                          ),
                        ),
                      )
                  : detailTab === 'cases'
                    ? h(
                        React.Fragment,
                        null,
                        h(
                          'div',
                          { className: 'tp-report-detail-filters' },
                          h('input', {
                            className: 'tp-input',
                            type: 'search',
                            placeholder: '筛选用例名、运行编号、套件或错误…',
                            'aria-label': '筛选计划用例',
                            value: detailQ,
                            onChange: (event: React.ChangeEvent<HTMLInputElement>) => setDetailQ(event.target.value),
                          }),
                          h(
                            Select,
                            {
                              value: detailStatus,
                              'aria-label': '筛选计划用例结果',
                              onChange: (event: React.ChangeEvent<HTMLSelectElement>) =>
                                setDetailStatus(event.target.value),
                            },
                            h('option', { value: '' }, '全部结果'),
                            h('option', { value: 'passed' }, '通过'),
                            h('option', { value: 'failed' }, '失败'),
                            h('option', { value: 'running' }, '运行中'),
                            h('option', { value: 'unfinished' }, '未完成'),
                          ),
                          h(
                            'span',
                            { className: 'tp-hint' },
                            `显示 ${visibleCases.length} / ${report.cases.length} 条`,
                          ),
                        ),
                        visibleCases.length === 0
                          ? h('div', { className: 'tp-empty' }, '没有符合条件的执行用例')
                          : h(DetailCaseTable, { rows: visibleCases }),
                      )
                    : detailTab === 'duration'
                      ? h(
                          React.Fragment,
                          null,
                          report.durationBySuite.length === 0
                            ? h('div', { className: 'tp-empty' }, '暂无耗时分析数据')
                            : h(
                                TableFrame,
                                {
                                  tableId: 'report-plan-duration',
                                  className: 'tp-table',
                                  narrowMode: 'auto',
                                  columns: [
                                    { label: '套件', width: '34%', narrow: 'primary' },
                                    { label: '用例', width: '12%', compact: true, align: 'right' },
                                    { label: '总耗时', width: '18%', compact: true, align: 'right' },
                                    { label: '平均耗时', width: '18%', compact: true, align: 'right' },
                                    { label: '最大耗时', width: '18%', compact: true, align: 'right' },
                                  ],
                                },
                                h(
                                  'tbody',
                                  null,
                                  report.durationBySuite.map((suite) =>
                                    h(
                                      'tr',
                                      { key: suite.suiteId },
                                      h(
                                        'td',
                                        null,
                                        h('div', { className: 'tp-report-cell-title' }, suite.suiteName),
                                        h('div', { className: 'tp-report-cell-sub tp-mono' }, suite.suiteId),
                                      ),
                                      h('td', { className: 'tp-report-num' }, String(suite.total)),
                                      h('td', { className: 'tp-report-num' }, formatMs(suite.totalDurationMs)),
                                      h('td', { className: 'tp-report-num' }, formatMs(suite.avgDurationMs)),
                                      h('td', { className: 'tp-report-num' }, formatMs(suite.maxDurationMs)),
                                    ),
                                  ),
                                ),
                              ),
                          h('div', { className: 'tp-panel-head tp-report-subhead' }, h('h3', null, '最慢用例 Top 10')),
                          report.slowestCases.length === 0
                            ? h('div', { className: 'tp-empty' }, '暂无慢用例数据')
                            : h(
                                TableFrame,
                                {
                                  tableId: 'report-plan-slowest',
                                  className: 'tp-table',
                                  narrowMode: 'auto',
                                  columns: [
                                    { label: '#', width: '5%', compact: true },
                                    { label: '用例', width: '35%', narrow: 'primary' },
                                    { label: '套件', width: '24%', optional: true },
                                    { label: '耗时', width: '16%', compact: true, align: 'right' },
                                    { label: '结果', width: '12%', compact: true, narrow: 'badge' },
                                  ],
                                },
                                h(
                                  'tbody',
                                  null,
                                  report.slowestCases.map((row, index) =>
                                    h(
                                      'tr',
                                      { key: row.id },
                                      h('td', { className: 'tp-report-num' }, String(index + 1)),
                                      h('td', null, row.name),
                                      h('td', null, row.suiteName || '—'),
                                      h('td', { className: 'tp-report-num' }, formatMs(row.durationMs)),
                                      h('td', null, h(BucketPill, { bucket: row.bucket, status: row.status })),
                                    ),
                                  ),
                                ),
                              ),
                        )
                      : h(
                          React.Fragment,
                          null,
                          h(
                            'div',
                            { className: 'tp-hint tp-report-failure-total' },
                            `未通过用例：${report.failureTotal} 条`,
                          ),
                          report.failureGroups.length === 0
                            ? h('div', { className: 'tp-empty' }, '无失败用例')
                            : h(
                                TableFrame,
                                {
                                  tableId: 'report-plan-failures',
                                  className: 'tp-table',
                                  narrowMode: 'auto',
                                  columns: [
                                    { label: '相同错误分组', width: '42%', narrow: 'primary' },
                                    { label: '次数', width: '10%', compact: true, align: 'right' },
                                    { label: '相关运行', width: '48%', optional: true },
                                  ],
                                },
                                h(
                                  'tbody',
                                  null,
                                  report.failureGroups.map((group) =>
                                    h(
                                      'tr',
                                      { key: group.signature },
                                      h(
                                        'td',
                                        null,
                                        h('div', { className: 'tp-report-cell-title' }, group.label),
                                        group.sampleError && group.sampleError !== group.label
                                          ? h('div', { className: 'tp-report-cell-sub' }, group.sampleError)
                                          : null,
                                      ),
                                      h('td', { className: 'tp-report-num' }, String(group.count)),
                                      h('td', { className: 'tp-mono tp-report-path' }, group.runIds.join('、')),
                                    ),
                                  ),
                                ),
                              ),
                          h(
                            'div',
                            { className: 'tp-panel-head tp-report-subhead' },
                            h('h3', null, '未通过用例最多套件 Top 5'),
                          ),
                          report.topFailedSuites.length === 0
                            ? h('div', { className: 'tp-empty' }, '无未通过套件')
                            : h(
                                TableFrame,
                                {
                                  tableId: 'report-plan-failed-suites',
                                  className: 'tp-table',
                                  narrowMode: 'auto',
                                  columns: [
                                    { label: '套件', width: '46%', narrow: 'primary' },
                                    { label: '未通过', width: '14%', compact: true, align: 'right' },
                                    { label: '用例', width: '14%', compact: true, align: 'right' },
                                    { label: '通过率', width: '12%', compact: true, align: 'right' },
                                  ],
                                },
                                h(
                                  'tbody',
                                  null,
                                  report.topFailedSuites.map((suite) =>
                                    h(
                                      'tr',
                                      { key: suite.suiteId },
                                      h('td', null, suite.suiteName),
                                      h('td', { className: 'tp-report-num' }, String(suite.failed)),
                                      h('td', { className: 'tp-report-num' }, String(suite.total)),
                                      h(
                                        'td',
                                        { className: 'tp-report-num' },
                                        suite.passRate === null ? '—' : `${suite.passRate}%`,
                                      ),
                                    ),
                                  ),
                                ),
                              ),
                        ),
              ),
            ),
          ),
    )
  }

  return function ReportCenter({ onViewRun }: { onViewRun?: (runId: string) => void }): JSX.Element {
    const [tab, setTab] = useState<ReportTab>('cases')
    const [days, setDays] = useState('7')
    const [environmentId, setEnvironmentId] = useState('')
    const [status, setStatus] = useState('')
    const [qInput, setQInput] = useState('')
    const [q, setQ] = useState('')
    const [autoRefresh, setAutoRefresh] = useState(true)
    const [detailBatchId, setDetailBatchId] = useState<string | null>(null)
    const [detailTab, setDetailTab] = useState<DetailTab>('suites')
    const [detailQ, setDetailQ] = useState('')
    const [detailStatus, setDetailStatus] = useState('')
    const [exportFormat, setExportFormat] = useState<ExportFormat>('md')
    const [notice, setNotice] = useState<string | null>(null)
    const [actionError, setActionError] = useState<string | null>(null)
    const [defectBusy, setDefectBusy] = useState<string | null>(null)

    useEffect(() => {
      const timer = window.setTimeout(() => setQ(qInput.trim()), 300)
      return () => window.clearTimeout(timer)
    }, [qInput])

    useEffect(() => {
      setDetailBatchId(null)
      setDetailTab('suites')
      setDetailQ('')
      setDetailStatus('')
      setNotice(null)
      setActionError(null)
    }, [tab])

    useEffect(() => {
      setDetailTab('suites')
      setDetailQ('')
      setDetailStatus('')
      setNotice(null)
      setActionError(null)
    }, [detailBatchId])

    const envs = useLoad<{ items: Array<{ id: string; name: string }> }>(
      () => call('/tp/api/environments?scope=api'),
      [],
    )
    const query = new URLSearchParams()
    query.set('days', days)
    if (environmentId) query.set('environmentId', environmentId)
    if (status) query.set('status', status)
    if (q) query.set('q', q)
    const center = useLoad<ReportCenterResponse>(
      () => call(`/tp/api/reports/center?${query.toString()}`),
      [days, environmentId, status, q],
    )
    const detail = useLoad<{ report: PlanReportDetail } | null>(
      () =>
        detailBatchId ? call(`/tp/api/reports/plans/${encodeURIComponent(detailBatchId)}`) : Promise.resolve(null),
      [detailBatchId],
    )
    const selfHealQuery = new URLSearchParams({ days })
    if (environmentId) selfHealQuery.set('environmentId', environmentId)
    const selfHealReport = useLoad<{ report: SelfHealCheckReport } | null>(
      () => (tab === 'heal' ? call(`/tp/api/reports/self-heal?${selfHealQuery.toString()}`) : Promise.resolve(null)),
      [tab, days, environmentId],
    )
    const issueQuery = new URLSearchParams({ days })
    if (environmentId) issueQuery.set('environmentId', environmentId)
    if (q) issueQuery.set('q', q)
    const issueReport = useLoad<{ report: InterfaceIssueReport } | null>(
      () => (tab === 'issues' ? call(`/tp/api/reports/issues?${issueQuery.toString()}`) : Promise.resolve(null)),
      [tab, days, environmentId, q],
    )

    useAutoRefresh(
      autoRefresh && !detailBatchId,
      () => {
        center.reload()
        if (tab === 'heal') selfHealReport.reload()
        if (tab === 'issues') issueReport.reload()
      },
      12000,
    )

    const refreshAll = () => {
      center.reload()
      envs.reload()
      if (detailBatchId) detail.reload()
      if (tab === 'heal') selfHealReport.reload()
      if (tab === 'issues') issueReport.reload()
    }

    const handleExport = (format: ExportFormat) => {
      const report = detail.data?.report
      if (!report) return
      try {
        const base = `${safeFilePart(report.planName)}-${report.batchId}`
        if (format === 'md') downloadFile(`${base}.md`, buildPlanReportMarkdown(report), 'text/markdown;charset=utf-8')
        else if (format === 'html') downloadFile(`${base}.html`, buildPlanReportHtml(report), 'text/html;charset=utf-8')
        else downloadFile(`${base}.json`, JSON.stringify(report, null, 2), 'application/json;charset=utf-8')
        setNotice(`已导出 ${format === 'md' ? 'Markdown' : format === 'html' ? 'HTML' : 'JSON'} 报告`)
        setActionError(null)
      } catch (error) {
        setNotice(null)
        setActionError(toErrorMessage(error))
      }
    }

    const handlePrint = () => {
      const report = detail.data?.report
      if (!report) return
      try {
        const iframe = document.createElement('iframe')
        iframe.setAttribute('aria-hidden', 'true')
        iframe.tabIndex = -1
        iframe.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0;opacity:0;pointer-events:none'
        document.body.appendChild(iframe)
        const doc = iframe.contentDocument
        if (!doc) {
          iframe.remove()
          setActionError('无法创建打印视图')
          return
        }
        doc.open()
        doc.write(buildPlanReportHtml(report))
        doc.close()
        window.setTimeout(() => {
          iframe.contentWindow?.focus()
          iframe.contentWindow?.print()
          window.setTimeout(() => iframe.remove(), 1000)
        }, 120)
        setNotice('已打开打印视图')
        setActionError(null)
      } catch (error) {
        setNotice(null)
        setActionError(toErrorMessage(error))
      }
    }

    const handleAuxExport = () => {
      try {
        if (tab === 'heal' && selfHealReport.data?.report) {
          const report = selfHealReport.data.report
          downloadFile(
            `自愈核查-${report.generatedAt.slice(0, 10)}.md`,
            buildSelfHealCheckMarkdown(report),
            'text/markdown;charset=utf-8',
          )
          setNotice('已导出自愈核查 Markdown')
          setActionError(null)
        } else if (tab === 'issues' && issueReport.data?.report) {
          const report = issueReport.data.report
          downloadFile(
            `接口问题清单-${report.generatedAt.slice(0, 10)}.md`,
            buildInterfaceIssueMarkdown(report),
            'text/markdown;charset=utf-8',
          )
          setNotice('已导出接口问题清单 Markdown')
          setActionError(null)
        }
      } catch (error) {
        setNotice(null)
        setActionError(toErrorMessage(error))
      }
    }

    const handleCreateDefect = (issue: IssueRow) => {
      if (issue.defectId || defectBusy) return
      setDefectBusy(issue.issueId)
      setNotice(null)
      setActionError(null)
      void call('/tp/api/defects', {
        method: 'POST',
        body: JSON.stringify({
          title: `[接口问题] ${issue.title}`.slice(0, 200),
          severity: 'normal',
          status: 'open',
          runId: issue.latestRunId,
          description: [
            `接口问题编号：${issue.issueId}`,
            issue.method || issue.path ? `接口：${issue.method ?? ''} ${issue.path ?? ''}` : '',
            issue.latestError ? `最近错误：${issue.latestError}` : '',
            issue.latestResponseExcerpt ? `响应摘录：${issue.latestResponseExcerpt}` : '',
          ]
            .filter(Boolean)
            .join('\n'),
          expected: '接口用例断言全部通过',
          actual: issue.latestError || `HTTP ${issue.latestStatusCode ?? '—'}`,
        }),
      })
        .then((data: { item?: { id?: string } }) => {
          const id = data.item?.id ?? ''
          setNotice(`已新建缺陷 ${id} 并关联运行 ${issue.latestRunId}`)
          center.reload()
          issueReport.reload()
        })
        .catch((error) => setActionError(toErrorMessage(error)))
        .finally(() => setDefectBusy(null))
    }

    const handleUnlinkDefect = (issue: IssueRow) => {
      if (!issue.defectId || defectBusy) return
      setDefectBusy(issue.issueId)
      setNotice(null)
      setActionError(null)
      void call(`/tp/api/defects/${encodeURIComponent(issue.defectId)}`, {
        method: 'PATCH',
        body: JSON.stringify({ runId: null }),
      })
        .then(() => {
          setNotice(`已解除缺陷 ${issue.defectId} 与运行 ${issue.latestRunId} 的关联`)
          center.reload()
          issueReport.reload()
        })
        .catch((error) => setActionError(toErrorMessage(error)))
        .finally(() => setDefectBusy(null))
    }

    const handleRetestDefect = (issue: IssueRow) => {
      if (!issue.defectId || defectBusy) return
      setDefectBusy(issue.issueId)
      setNotice(null)
      setActionError(null)
      void call(`/tp/api/defects/${encodeURIComponent(issue.defectId)}/retest`, {
        method: 'POST',
        body: JSON.stringify({}),
      })
        .then((data: { outcome?: string; retestRunId?: string; suggestClose?: boolean }) => {
          const passed = data.outcome === 'passed'
          setNotice(
            `缺陷 ${issue.defectId} 复测${passed ? '通过' : '未通过'}（${data.retestRunId ?? '—'}）` +
              (data.suggestClose ? '，建议关闭缺陷并沉淀回归经验' : ''),
          )
          center.reload()
          issueReport.reload()
        })
        .catch((error) => setActionError(toErrorMessage(error)))
        .finally(() => setDefectBusy(null))
    }

    if (detailBatchId) {
      return h(PlanDetailView, {
        batchId: detailBatchId,
        report: detail.data?.report ?? null,
        loading: detail.loading,
        error: detail.error,
        detailTab,
        setDetailTab,
        detailQ,
        setDetailQ,
        detailStatus,
        setDetailStatus,
        exportFormat,
        setExportFormat,
        notice,
        actionError,
        onBack: () => setDetailBatchId(null),
        onRefresh: () => detail.reload(),
        onExport: handleExport,
        onPrint: handlePrint,
      })
    }

    const activeTabRows =
      tab === 'cases'
        ? center.data
          ? center.data.cases.length === 0
            ? h('div', { className: 'tp-empty' }, '所选筛选条件下暂无接口/场景报告')
            : h(CasesTable, { rows: center.data.cases, onViewRun })
          : null
        : tab === 'suites'
          ? center.data
            ? center.data.suites.length === 0
              ? h('div', { className: 'tp-empty' }, '所选筛选条件下暂无套件报告')
              : h(SuiteTable, { rows: center.data.suites, onOpenDetail: setDetailBatchId })
            : null
          : tab === 'plans'
            ? center.data
              ? center.data.plans.length === 0
                ? h('div', { className: 'tp-empty' }, '所选筛选条件下暂无计划报告')
                : h(PlanTable, { rows: center.data.plans, onOpenDetail: setDetailBatchId })
              : null
            : tab === 'heal'
              ? selfHealReport.data
                ? h(
                    React.Fragment,
                    null,
                    h(
                      'div',
                      { className: 'tp-toolbar tp-mt-2' },
                      h(
                        'div',
                        { className: 'tp-hint' },
                        `AI 自愈核查 ${selfHealReport.data.report.totals.total} 条：通过 ${selfHealReport.data.report.totals.passed} · 失败 ${selfHealReport.data.report.totals.failed} · 受阻 ${selfHealReport.data.report.totals.blocked} · 未核查 ${selfHealReport.data.report.totals.unverified}`,
                      ),
                      h(
                        'button',
                        { type: 'button', className: 'tp-btn tp-btn-sm', onClick: handleAuxExport },
                        '导出核查 Markdown',
                      ),
                    ),
                    selfHealReport.data.report.items.length === 0
                      ? h('div', { className: 'tp-empty' }, '所选时间范围内暂无自愈核查记录')
                      : h(SelfHealTable, { report: selfHealReport.data.report, onViewRun }),
                  )
                : selfHealReport.loading
                  ? h('div', { className: 'tp-report-loading' }, '加载中…')
                  : null
              : issueReport.data
                ? h(
                    React.Fragment,
                    null,
                    h(
                      'div',
                      { className: 'tp-toolbar tp-mt-2' },
                      h(
                        'div',
                        { className: 'tp-hint' },
                        `接口问题 ${issueReport.data.report.totals.groups} 组 · 失败运行 ${issueReport.data.report.totals.failedRuns} 次 · 已关联缺陷 ${issueReport.data.report.totals.withDefect} 组 · 涉及接口 ${issueReport.data.report.totals.interfaces} 个`,
                      ),
                      h(
                        'button',
                        { type: 'button', className: 'tp-btn tp-btn-sm', onClick: handleAuxExport },
                        '导出问题清单 Markdown',
                      ),
                    ),
                    issueReport.data.report.issues.length === 0
                      ? h('div', { className: 'tp-empty' }, '所选筛选条件下暂无接口问题')
                      : h(IssueTable, {
                          report: issueReport.data.report,
                          onViewRun,
                          onCreateDefect: handleCreateDefect,
                          onUnlinkDefect: handleUnlinkDefect,
                          onRetestDefect: handleRetestDefect,
                          busyId: defectBusy,
                        }),
                  )
                : issueReport.loading
                  ? h('div', { className: 'tp-report-loading' }, '加载中…')
                  : null

    const tabTotal =
      tab === 'cases'
        ? (center.data?.casesTotal ?? 0)
        : tab === 'suites'
          ? (center.data?.suitesTotal ?? 0)
          : tab === 'plans'
            ? (center.data?.plansTotal ?? 0)
            : tab === 'heal'
              ? (selfHealReport.data?.report.totals.total ?? 0)
              : (issueReport.data?.report.totals.groups ?? 0)
    const shownCount =
      tab === 'cases'
        ? (center.data?.cases.length ?? 0)
        : tab === 'suites'
          ? (center.data?.suites.length ?? 0)
          : tab === 'plans'
            ? (center.data?.plans.length ?? 0)
            : tab === 'heal'
              ? (selfHealReport.data?.report.items.length ?? 0)
              : (issueReport.data?.report.issues.length ?? 0)

    return h(
      'div',
      { className: 'tp-stack tp-report-center' },
      h(
        'div',
        { className: 'tp-panel' },
        h(
          'div',
          { className: 'tp-panel-head' },
          h(
            'div',
            null,
            h('h3', null, '测试报告中心'),
            h('div', { className: 'tp-hint' }, '基于真实运行记录、测试套件与计划批次自动汇总，不修改历史数据'),
          ),
        ),
        h(
          'div',
          { className: 'tp-panel-body' },
          h(
            'div',
            { className: 'tp-report-filters' },
            h(
              Select,
              {
                value: days,
                'aria-label': '报告时间范围',
                onChange: (event: React.ChangeEvent<HTMLSelectElement>) => setDays(event.target.value),
              },
              h('option', { value: '7' }, '最近 7 天'),
              h('option', { value: '30' }, '最近 30 天'),
              h('option', { value: '90' }, '最近 90 天'),
              h('option', { value: '3650' }, '最近 10 年'),
            ),
            h(
              Select,
              {
                value: environmentId,
                'aria-label': '报告环境筛选',
                onChange: (event: React.ChangeEvent<HTMLSelectElement>) => setEnvironmentId(event.target.value),
              },
              h('option', { value: '' }, '全部环境'),
              (envs.data?.items ?? []).map((env) => h('option', { key: env.id, value: env.id }, env.name)),
            ),
            h(
              Select,
              {
                value: status,
                'aria-label': '报告状态筛选',
                onChange: (event: React.ChangeEvent<HTMLSelectElement>) => setStatus(event.target.value),
              },
              h('option', { value: '' }, '全部状态'),
              h('option', { value: 'passed' }, '通过'),
              h('option', { value: 'failed' }, '失败'),
              h('option', { value: 'running' }, '运行中'),
              h('option', { value: 'unfinished' }, '未完成'),
            ),
            h('input', {
              className: 'tp-input tp-report-search',
              type: 'search',
              value: qInput,
              placeholder: '搜索用例名、运行编号、接口路径或套件…',
              'aria-label': '搜索报告',
              onChange: (event: React.ChangeEvent<HTMLInputElement>) => setQInput(event.target.value),
            }),
            h(
              'label',
              { className: 'tp-check-inline' },
              h('input', {
                type: 'checkbox',
                checked: autoRefresh,
                onChange: (event: React.ChangeEvent<HTMLInputElement>) => setAutoRefresh(event.target.checked),
              }),
              '自动刷新',
            ),
            h(
              'button',
              { type: 'button', className: 'tp-btn tp-btn-sm', onClick: refreshAll, disabled: center.loading },
              center.loading ? '刷新中…' : '刷新',
            ),
          ),
          envs.error ? h('div', { className: 'tp-hint' }, `环境筛选加载失败：${envs.error}`) : null,
          h(ErrorBanner, { error: center.error }),
        ),
      ),
      center.data
        ? h(
            React.Fragment,
            null,
            h(
              'div',
              { className: 'tp-grid tp-report-kpis', 'aria-label': '报告总览' },
              h(StatCard, {
                label: '用例总数',
                value: String(center.data.overview.total),
                hint: '接口自动化运行与场景运行',
              }),
              h(StatCard, { label: '通过', value: String(center.data.overview.passed) }),
              h(StatCard, { label: '未通过', value: String(center.data.overview.failed) }),
              h(StatCard, {
                label: '未完成 / 执行中',
                value: `${center.data.overview.unfinished} / ${center.data.overview.running}`,
              }),
              h(StatCard, {
                label: '通过率',
                value: center.data.overview.passRate === null ? '—' : `${center.data.overview.passRate}%`,
                hint: `已判定 ${center.data.overview.completed} 条`,
              }),
              h(StatCard, {
                label: '平均耗时',
                value: formatMs(center.data.overview.avgDurationMs),
                hint: '仅统计已结束运行',
              }),
            ),
            h(
              'div',
              { className: 'tp-report-charts' },
              h(
                'div',
                { className: 'tp-panel tp-report-chart-card' },
                h(
                  'div',
                  { className: 'tp-panel-head' },
                  h(
                    'div',
                    null,
                    h('h3', null, '每日报告趋势'),
                    h('div', { className: 'tp-hint' }, `最近 ${center.data.filters.days} 天（UTC 日期）`),
                  ),
                ),
                h('div', { className: 'tp-panel-body' }, h(TrendBars, { points: center.data.daily })),
              ),
              h(ResultDonutPanel, {
                title: '通过率',
                total: center.data.overview.passed + center.data.overview.failed,
                passed: center.data.overview.passed,
                failed: center.data.overview.failed,
                loading: center.loading,
                emptyText: '所选时间范围内暂无已判定结果',
                unitLabel: '已完成用例',
              }),
            ),
          )
        : center.loading
          ? h('div', { className: 'tp-panel tp-report-loading' }, '正在汇总报告数据…')
          : null,
      h(
        'div',
        { className: 'tp-panel' },
        h(
          'div',
          { className: 'tp-report-tabs', role: 'tablist', 'aria-label': '报告类型' },
          [
            ['cases', '接口 / 场景报告'],
            ['suites', '测试套件报告'],
            ['plans', '计划报告'],
            ['heal', 'AI 自愈核查'],
            ['issues', '接口问题清单'],
          ].map(([key, label]) =>
            h(
              'button',
              {
                key,
                type: 'button',
                role: 'tab',
                'aria-selected': tab === key,
                className: `tp-tab ${tab === key ? 'tp-tab-active' : ''}`,
                onClick: () => setTab(key as ReportTab),
              },
              label,
            ),
          ),
          center.data && ['cases', 'suites', 'plans'].includes(tab)
            ? h(
                'span',
                { className: 'tp-hint tp-report-tab-total' },
                `共 ${tabTotal} 条${shownCount < tabTotal ? `（已展示前 ${shownCount} 条）` : ''}`,
              )
            : tab === 'heal' || tab === 'issues'
              ? h('span', { className: 'tp-hint tp-report-tab-total' }, `共 ${tabTotal} 条`)
              : null,
        ),
        h(
          'div',
          { className: 'tp-panel-body' },
          h(ErrorBanner, {
            error: tab === 'heal' ? selfHealReport.error : tab === 'issues' ? issueReport.error : null,
          }),
          actionError ? h('div', { className: 'tp-error' }, actionError) : null,
          notice ? h('div', { className: 'tp-success' }, notice) : null,
          activeTabRows ??
            (center.loading || (tab === 'heal' && selfHealReport.loading) || (tab === 'issues' && issueReport.loading)
              ? h('div', { className: 'tp-report-loading' }, '加载中…')
              : null),
        ),
      ),
    )
  }
}
