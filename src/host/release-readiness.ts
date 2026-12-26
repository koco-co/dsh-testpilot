/**
 * 跨模块发版质量评估报告（Release Readiness）聚合引擎与 Markdown/HTML 渲染器。
 */
import type { BatchRun, Defect, Run } from '../shared/entities.js'

export type ReleaseDecision = 'READY' | 'CONDITIONAL' | 'BLOCKED'

export interface DomainRunSummary {
  total: number
  passed: number
  failed: number
  passRate: number
  latestStatus: string | null
  latestAt: string | null
}

export interface ReleaseReadinessReport {
  milestone: string | null
  generatedAt: string
  decision: ReleaseDecision
  reasons: string[]
  regression: {
    batchCount: number
    total: number
    passed: number
    failed: number
    interrupted: number
    running: number
    passRate: number
  }
  automation: {
    api: DomainRunSummary
    web: DomainRunSummary
    app: DomainRunSummary
  }
  performance: {
    recentCount: number
    passedCount: number
    failedCount: number
    latestStatus: string | null
    latestAt: string | null
  }
  defects: {
    openTotal: number
    blockingCount: number
    blockingItems: Array<{ id: string; title: string; severity: string; status: string; milestone?: string }>
  }
}

const CLOSED_DEFECT_STATUSES = new Set(['closed', 'resolved', 'verified', 'wontfix', 'duplicate'])
const BLOCKING_SEVERITIES = new Set(['critical', 'high', 'blocker', 'P0', 'P1'])

function summarizeRuns(list: Run[]): DomainRunSummary {
  const recent = [...list].sort((a, b) => b.startedAt.localeCompare(a.startedAt)).slice(0, 20)
  const total = recent.length
  const passed = recent.filter((r) => r.status === 'passed').length
  const failed = recent.filter((r) => r.status === 'failed' || r.status === 'error').length
  return {
    total,
    passed,
    failed,
    passRate: total > 0 ? Math.round((passed / total) * 1000) / 10 : 0,
    latestStatus: recent[0]?.status ?? null,
    latestAt: recent[0]?.startedAt ?? null,
  }
}

export function computeReleaseReadiness(input: {
  milestone?: string | null
  batchRuns: BatchRun[]
  runs: Run[]
  defects: Defect[]
  generatedAt?: string
}): ReleaseReadinessReport {
  const milestone = input.milestone?.trim() || null
  const generatedAt = input.generatedAt ?? new Date().toISOString()

  const batches = milestone
    ? input.batchRuns.filter((b) => (b.milestone ?? '').trim() === milestone)
    : input.batchRuns
  let regTotal = 0
  let regPassed = 0
  let regFailed = 0
  let regInterrupted = 0
  let regRunning = 0
  for (const b of batches) {
    regTotal += b.counts?.total ?? b.childRunIds.length
    regPassed += b.counts?.passed ?? 0
    regFailed += b.counts?.failed ?? 0
    regInterrupted += b.counts?.interrupted ?? 0
    if (b.status === 'queued' || b.status === 'running') regRunning += 1
  }
  const regPassRate = regTotal > 0 ? Math.round((regPassed / regTotal) * 1000) / 10 : 0

  const formalRuns = input.runs.filter((r) => !r.isTrialRun)
  const apiRuns = formalRuns.filter((r) => r.kind === 'interface' || r.kind === 'scenario')
  const webRuns = formalRuns.filter((r) => r.kind === 'web')
  const appRuns = formalRuns.filter((r) => r.kind === 'app')
  const perfRuns = formalRuns.filter((r) => r.kind === 'perf').sort((a, b) => b.startedAt.localeCompare(a.startedAt)).slice(0, 10)

  const apiSummary = summarizeRuns(apiRuns)
  const webSummary = summarizeRuns(webRuns)
  const appSummary = summarizeRuns(appRuns)

  const perfPassed = perfRuns.filter((r) => r.status === 'passed').length
  const perfFailed = perfRuns.filter((r) => r.status === 'failed' || r.status === 'error').length

  const scopedDefects = milestone
    ? input.defects.filter((d) => {
        const dm = ((d as { milestone?: string }).milestone ?? '').trim()
        return !dm || dm === milestone
      })
    : input.defects
  const openDefects = scopedDefects.filter((d) => !CLOSED_DEFECT_STATUSES.has(d.status))
  const blockingDefects = openDefects.filter((d) => BLOCKING_SEVERITIES.has(d.severity))

  const reasons: string[] = []
  let blocked = false
  let conditional = false

  if (blockingDefects.length > 0) {
    blocked = true
    reasons.push(`存在 ${blockingDefects.length} 条未关闭的高危/阻塞缺陷（${blockingDefects.slice(0, 3).map((d) => d.id).join('、')}${blockingDefects.length > 3 ? ' 等' : ''}）`)
  }
  if (regFailed > 0 || regInterrupted > 0) {
    blocked = true
    reasons.push(`功能回归批次存在失败或中断项（失败 ${regFailed} / 中断 ${regInterrupted}）`)
  }
  if (perfFailed > 0 && perfRuns[0]?.status !== 'passed') {
    blocked = true
    reasons.push(`最近一次性能压测未达标（${perfRuns[0]?.status ?? 'failed'}）`)
  }

  if (regRunning > 0) {
    conditional = true
    reasons.push(`仍有 ${regRunning} 个回归批次正在执行中`)
  }
  if (apiSummary.latestStatus && apiSummary.latestStatus !== 'passed') {
    conditional = true
    reasons.push(`接口自动化最近运行状态为 ${apiSummary.latestStatus}（近 20 次通过率 ${apiSummary.passRate}%）`)
  }
  if (webSummary.latestStatus && webSummary.latestStatus !== 'passed') {
    conditional = true
    reasons.push(`Web 自动化最近运行状态为 ${webSummary.latestStatus}（近 20 次通过率 ${webSummary.passRate}%）`)
  }
  if (batches.length === 0 && apiSummary.total === 0 && webSummary.total === 0 && perfRuns.length === 0) {
    conditional = true
    reasons.push('尚无任何正式回归或自动化执行记录，建议至少执行一轮冒烟回归')
  }
  if (reasons.length === 0) {
    reasons.push('所有回归批次、自动化与性能 SLA 均达标，且无未关闭高危缺陷')
  }

  const decision: ReleaseDecision = blocked ? 'BLOCKED' : conditional ? 'CONDITIONAL' : 'READY'

  return {
    milestone,
    generatedAt,
    decision,
    reasons,
    regression: {
      batchCount: batches.length,
      total: regTotal,
      passed: regPassed,
      failed: regFailed,
      interrupted: regInterrupted,
      running: regRunning,
      passRate: regPassRate,
    },
    automation: {
      api: apiSummary,
      web: webSummary,
      app: appSummary,
    },
    performance: {
      recentCount: perfRuns.length,
      passedCount: perfPassed,
      failedCount: perfFailed,
      latestStatus: perfRuns[0]?.status ?? null,
      latestAt: perfRuns[0]?.startedAt ?? null,
    },
    defects: {
      openTotal: openDefects.length,
      blockingCount: blockingDefects.length,
      blockingItems: blockingDefects.slice(0, 20).map((d) => ({
        id: d.id,
        title: d.title,
        severity: d.severity,
        status: d.status,
        milestone: (d as { milestone?: string }).milestone,
      })),
    },
  }
}

const DECISION_LABEL: Record<ReleaseDecision, string> = {
  READY: '建议放行（READY）',
  CONDITIONAL: '有条件放行（CONDITIONAL）',
  BLOCKED: '禁止放行（BLOCKED）',
}

export function renderReleaseReadinessMarkdown(report: ReleaseReadinessReport): string {
  const lines: string[] = [
    `# 发版质量评估报告${report.milestone ? ` — ${report.milestone}` : ''}`,
    '',
    `- **放行结论**：${DECISION_LABEL[report.decision]}`,
    `- **生成时间**：${report.generatedAt}`,
    '',
    '## 判定依据',
    ...report.reasons.map((r) => `- ${r}`),
    '',
    '## 质量维度汇总',
    '| 维度 | 统计 | 通过率 / 状态 |',
    '| --- | --- | --- |',
    `| 功能回归批次 | ${report.regression.batchCount} 批次（${report.regression.passed}/${report.regression.total}） | ${report.regression.passRate}%（失败 ${report.regression.failed}） |`,
    `| 接口自动化（近20次） | ${report.automation.api.passed}/${report.automation.api.total} | ${report.automation.api.passRate}%（最新：${report.automation.api.latestStatus ?? '无'}） |`,
    `| Web 自动化（近20次） | ${report.automation.web.passed}/${report.automation.web.total} | ${report.automation.web.passRate}%（最新：${report.automation.web.latestStatus ?? '无'}） |`,
    `| APP 自动化（近20次） | ${report.automation.app.passed}/${report.automation.app.total} | ${report.automation.app.passRate}%（最新：${report.automation.app.latestStatus ?? '无'}） |`,
    `| 性能压测（近10次） | ${report.performance.passedCount}/${report.performance.recentCount} | 最新：${report.performance.latestStatus ?? '无'} |`,
    `| 未关闭缺陷 | 总计 ${report.defects.openTotal} 条 | 高危阻塞 ${report.defects.blockingCount} 条 |`,
  ]
  if (report.defects.blockingItems.length > 0) {
    lines.push('', '## 未关闭阻塞缺陷清单', '| 编号 | 严重级 | 状态 | 标题 |', '| --- | --- | --- | --- |')
    for (const d of report.defects.blockingItems) {
      lines.push(`| ${d.id} | ${d.severity} | ${d.status} | ${d.title.replace(/\|/g, '\\|')} |`)
    }
  }
  return lines.join('\n') + '\n'
}

const escHtml = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

export function renderReleaseReadinessHtml(report: ReleaseReadinessReport): string {
  const badgeColor = report.decision === 'READY' ? '#16a34a' : report.decision === 'CONDITIONAL' ? '#d97706' : '#dc2626'
  const reasonLis = report.reasons.map((r) => `<li>${escHtml(r)}</li>`).join('')
  const defectRows = report.defects.blockingItems
    .map(
      (d) =>
        `<tr><td>${escHtml(d.id)}</td><td>${escHtml(d.severity)}</td><td>${escHtml(d.status)}</td><td>${escHtml(d.title)}</td></tr>`,
    )
    .join('')
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<title>发版质量评估报告${report.milestone ? ` - ${escHtml(report.milestone)}` : ''}</title>
<style>
  body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; max-width: 920px; margin: 32px auto; padding: 0 20px; color: #1f2937; line-height: 1.6; }
  .badge { display: inline-block; padding: 4px 12px; border-radius: 999px; color: #fff; font-weight: 600; background: ${badgeColor}; }
  table { width: 100%; border-collapse: collapse; margin: 16px 0; }
  th, td { border: 1px solid #e5e7eb; padding: 8px 12px; text-align: left; }
  th { background: #f9fafb; }
</style>
</head>
<body>
  <h1>发版质量评估报告${report.milestone ? ` — ${escHtml(report.milestone)}` : ''}</h1>
  <p><span class="badge">${escHtml(DECISION_LABEL[report.decision])}</span> <span style="margin-left:12px;color:#6b7280">生成时间：${escHtml(report.generatedAt)}</span></p>
  <h2>判定依据</h2>
  <ul>${reasonLis}</ul>
  <h2>质量维度汇总</h2>
  <table>
    <thead><tr><th>维度</th><th>统计</th><th>通过率 / 状态</th></tr></thead>
    <tbody>
      <tr><td>功能回归批次</td><td>${report.regression.batchCount} 批次（${report.regression.passed}/${report.regression.total}）</td><td>${report.regression.passRate}%（失败 ${report.regression.failed}）</td></tr>
      <tr><td>接口自动化（近20次）</td><td>${report.automation.api.passed}/${report.automation.api.total}</td><td>${report.automation.api.passRate}%（最新：${escHtml(report.automation.api.latestStatus ?? '无')}）</td></tr>
      <tr><td>Web 自动化（近20次）</td><td>${report.automation.web.passed}/${report.automation.web.total}</td><td>${report.automation.web.passRate}%（最新：${escHtml(report.automation.web.latestStatus ?? '无')}）</td></tr>
      <tr><td>APP 自动化（近20次）</td><td>${report.automation.app.passed}/${report.automation.app.total}</td><td>${report.automation.app.passRate}%（最新：${escHtml(report.automation.app.latestStatus ?? '无')}）</td></tr>
      <tr><td>性能压测（近10次）</td><td>${report.performance.passedCount}/${report.performance.recentCount}</td><td>最新：${escHtml(report.performance.latestStatus ?? '无')}</td></tr>
      <tr><td>未关闭缺陷</td><td>总计 ${report.defects.openTotal} 条</td><td>高危阻塞 ${report.defects.blockingCount} 条</td></tr>
    </tbody>
  </table>
  ${
    defectRows
      ? `<h2>未关闭阻塞缺陷清单</h2><table><thead><tr><th>编号</th><th>严重级</th><th>状态</th><th>标题</th></tr></thead><tbody>${defectRows}</tbody></table>`
      : ''
  }
</body>
</html>
`
}
