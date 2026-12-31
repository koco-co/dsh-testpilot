/** 计划执行报告的 Markdown / 独立 HTML 导出渲染（纯函数，供前端导出与打印复用）。 */
import type { PlanCaseRow, PlanReportDetail, PlanSuiteSummary } from './report-center.js'

function escapeHtml(value: string | number | null | undefined): string {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')
}

function md(value: string | number | null | undefined): string {
  return String(value ?? '')
    .replaceAll('|', '\\|')
    .replaceAll('\n', ' ')
}

function duration(value: number | null | undefined): string {
  if (value === null || value === undefined) return '—'
  if (value < 1000) return `${Math.round(value)}ms`
  const seconds = value / 1000
  if (seconds < 60) return `${seconds.toFixed(seconds < 10 ? 2 : 1)}s`
  const minutes = Math.floor(seconds / 60)
  return `${minutes}m ${Math.round(seconds % 60)}s`
}

function rate(value: number | null | undefined): string {
  return value === null || value === undefined ? '—' : `${value}%`
}

function resultLabel(bucket: PlanCaseRow['bucket']): string {
  return bucket === 'passed' ? '通过' : bucket === 'failed' ? '失败' : bucket === 'running' ? '运行中' : '未完成'
}

function suiteResult(suite: PlanSuiteSummary): string {
  if (suite.passRate === null) return suite.skipped > 0 && suite.total > 0 ? '全部跳过' : '—'
  return `${suite.passRate}%`
}

function metaLine(report: PlanReportDetail): string {
  return `环境：${report.environmentName} · 开始：${report.startedAt} · 耗时：${duration(report.durationMs)} · 批次：${report.batchId} · 模式：${report.executionMode === 'parallel' ? '并行' : '串行'}${report.background ? '（后台）' : ''}`
}

export function buildPlanReportMarkdown(report: PlanReportDetail): string {
  const lines: string[] = []
  lines.push(`# ${report.planName} · 计划执行报告`)
  if (report.planDescription) lines.push('', report.planDescription)
  lines.push('', metaLine(report))
  lines.push('', '## 总览', '', '| 指标 | 数值 |', '| --- | --- |')
  lines.push(`| 套件总数 | ${report.overview.suiteCount} |`)
  lines.push(`| 执行用例 | ${report.overview.totalCases} |`)
  lines.push(`| 通过 | ${report.overview.passed} |`)
  lines.push(`| 未通过 | ${report.overview.failed} |`)
  lines.push(`| 未完成 | ${report.overview.unfinished} |`)
  lines.push(`| 运行中 | ${report.overview.running} |`)
  lines.push(`| 跳过 | ${report.overview.skipped} |`)
  lines.push(`| 通过率 | ${rate(report.overview.passRate)} |`)
  lines.push(
    '',
    '## 套件汇总',
    '',
    '| 套件 | 用例 | 通过 | 未通过 | 未完成 | 运行中 | 跳过 | 通过率 |',
    '| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |',
  )
  for (const suite of report.suites) {
    lines.push(
      `| ${md(suite.suiteName)} | ${suite.total} | ${suite.passed} | ${suite.failed} | ${suite.unfinished} | ${suite.running} | ${suite.skipped} | ${suiteResult(suite)} |`,
    )
  }
  if (report.skippedTargets.length > 0) {
    lines.push('', '### 跳过项', '')
    for (const target of report.skippedTargets) {
      lines.push(`- ${md(target.title)}（${target.id}）：${md(target.reason)}`)
    }
  }
  lines.push(
    '',
    '## 用例明细',
    '',
    '| 序号 | 用例 | 接口路径 | 所属套件 | 耗时 | 结果 | 运行 | 错误 |',
    '| ---: | --- | --- | --- | ---: | --- | --- | --- |',
  )
  report.cases.forEach((row, index) => {
    lines.push(
      `| ${index + 1} | ${md(row.name)} | ${md(row.requestPath ?? '—')} | ${md(row.suiteName)} | ${duration(row.durationMs)} | ${resultLabel(row.bucket)} | ${row.runId} | ${md(row.error ?? '')} |`,
    )
  })
  lines.push(
    '',
    '## 耗时分析',
    '',
    '| 套件 | 用例 | 总耗时 | 平均耗时 | 最大耗时 |',
    '| --- | ---: | ---: | ---: | ---: |',
  )
  for (const suite of report.durationBySuite) {
    lines.push(
      `| ${md(suite.suiteName)} | ${suite.total} | ${duration(suite.totalDurationMs)} | ${duration(suite.avgDurationMs)} | ${duration(suite.maxDurationMs)} |`,
    )
  }
  lines.push('', '### 最慢用例 Top 10', '')
  report.slowestCases.forEach((row, index) => {
    lines.push(
      `${index + 1}. ${row.name}（${row.suiteName ?? '—'}）：${duration(row.durationMs)} — ${resultLabel(row.bucket)}`,
    )
  })
  lines.push('', '## 失败分析', '', `未通过用例：${report.failureTotal} 条`, '', '### 相同错误分组', '')
  if (report.failureGroups.length === 0) lines.push('无失败用例。')
  for (const group of report.failureGroups) {
    lines.push(`- ${md(group.label)} × ${group.count}（${group.runIds.join('、')}）`)
  }
  lines.push('', '### 未通过用例最多套件 Top 5', '')
  if (report.topFailedSuites.length === 0) lines.push('无未通过套件。')
  for (const suite of report.topFailedSuites) {
    lines.push(`- ${md(suite.suiteName)}：未通过 ${suite.failed} / 用例 ${suite.total}`)
  }
  lines.push('')
  return lines.join('\n')
}

export function buildPlanReportHtml(report: PlanReportDetail): string {
  const suiteRows = report.suites
    .map(
      (suite) =>
        `<tr><td>${escapeHtml(suite.suiteName)}</td><td>${suite.total}</td><td>${suite.passed}</td><td>${suite.failed}</td><td>${suite.unfinished}</td><td>${suite.running}</td><td>${suite.skipped}</td><td>${escapeHtml(suiteResult(suite))}</td></tr>`,
    )
    .join('')
  const caseRows = report.cases
    .map(
      (row, index) =>
        `<tr><td>${index + 1}</td><td>${escapeHtml(row.name)}</td><td>${escapeHtml(row.requestPath ?? '—')}</td><td>${escapeHtml(row.suiteName ?? '—')}</td><td>${escapeHtml(duration(row.durationMs))}</td><td>${escapeHtml(resultLabel(row.bucket))}</td><td>${escapeHtml(row.runId)}</td><td>${escapeHtml(row.error ?? '')}</td></tr>`,
    )
    .join('')
  const durationRows = report.durationBySuite
    .map(
      (suite) =>
        `<tr><td>${escapeHtml(suite.suiteName)}</td><td>${suite.total}</td><td>${escapeHtml(duration(suite.totalDurationMs))}</td><td>${escapeHtml(duration(suite.avgDurationMs))}</td><td>${escapeHtml(duration(suite.maxDurationMs))}</td></tr>`,
    )
    .join('')
  const slowRows = report.slowestCases
    .map(
      (row, index) =>
        `<tr><td>${index + 1}</td><td>${escapeHtml(row.name)}</td><td>${escapeHtml(row.suiteName ?? '—')}</td><td>${escapeHtml(duration(row.durationMs))}</td><td>${escapeHtml(resultLabel(row.bucket))}</td></tr>`,
    )
    .join('')
  const failureRows = report.failureGroups
    .map(
      (group) =>
        `<tr><td>${escapeHtml(group.label)}</td><td>${group.count}</td><td>${escapeHtml(group.runIds.join('、'))}</td></tr>`,
    )
    .join('')
  const failedSuiteRows = report.topFailedSuites
    .map(
      (suite) =>
        `<tr><td>${escapeHtml(suite.suiteName)}</td><td>${suite.failed}</td><td>${suite.total}</td><td>${escapeHtml(rate(suite.passRate))}</td></tr>`,
    )
    .join('')
  const skippedList = report.skippedTargets
    .map((target) => `<li>${escapeHtml(target.title)}（${escapeHtml(target.id)}）：${escapeHtml(target.reason)}</li>`)
    .join('')
  return `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><title>${escapeHtml(report.planName)} · 计划执行报告</title>
<style>
body{font:13px/1.7 -apple-system,"PingFang SC",sans-serif;color:#1f2328;max-width:1100px;margin:32px auto;padding:0 20px}
h1{font-size:22px}h2{font-size:16px;margin-top:26px;border-bottom:1px solid #e5e7eb;padding-bottom:6px}
.meta{color:#57606a;word-break:break-all}.cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(140px,1fr));gap:10px;margin:16px 0}
.card{border:1px solid #d0d7de;border-radius:8px;padding:12px}.card b{display:block;font-size:22px;margin-top:4px}
table{border-collapse:collapse;width:100%;margin:8px 0}th,td{border:1px solid #d0d7de;padding:6px 8px;text-align:left;vertical-align:top;word-break:break-word}
th{background:#f6f8fa}@media print{body{margin:0;max-width:none}}
</style></head><body>
<h1>${escapeHtml(report.planName)} · 计划执行报告</h1>
${report.planDescription ? `<p class="meta">${escapeHtml(report.planDescription)}</p>` : ''}
<p class="meta">${escapeHtml(metaLine(report))}</p>
<div class="cards">
<div class="card">套件总数<b>${report.overview.suiteCount}</b></div>
<div class="card">执行用例<b>${report.overview.totalCases}</b></div>
<div class="card">通过<b>${report.overview.passed}</b></div>
<div class="card">未通过<b>${report.overview.failed}</b></div>
<div class="card">未完成 / 运行中<b>${report.overview.unfinished} / ${report.overview.running}</b></div>
<div class="card">跳过<b>${report.overview.skipped}</b></div>
<div class="card">通过率<b>${escapeHtml(rate(report.overview.passRate))}</b></div>
</div>
<h2>套件汇总</h2>
<table><thead><tr><th>套件</th><th>用例</th><th>通过</th><th>未通过</th><th>未完成</th><th>运行中</th><th>跳过</th><th>通过率</th></tr></thead><tbody>${suiteRows || '<tr><td colspan="8">暂无套件记录</td></tr>'}</tbody></table>
${skippedList ? `<h2>跳过项</h2><ul>${skippedList}</ul>` : ''}
<h2>用例明细</h2>
<table><thead><tr><th>序号</th><th>用例</th><th>接口路径</th><th>所属套件</th><th>耗时</th><th>结果</th><th>运行</th><th>错误</th></tr></thead><tbody>${caseRows || '<tr><td colspan="8">暂无执行用例</td></tr>'}</tbody></table>
<h2>耗时分析</h2>
<table><thead><tr><th>套件</th><th>用例</th><th>总耗时</th><th>平均耗时</th><th>最大耗时</th></tr></thead><tbody>${durationRows || '<tr><td colspan="5">暂无耗时数据</td></tr>'}</tbody></table>
<h3>最慢用例 Top 10</h3>
<table><thead><tr><th>序号</th><th>用例</th><th>套件</th><th>耗时</th><th>结果</th></tr></thead><tbody>${slowRows || '<tr><td colspan="5">暂无耗时数据</td></tr>'}</tbody></table>
<h2>失败分析</h2>
<p class="meta">未通过用例：${report.failureTotal} 条</p>
<table><thead><tr><th>相同错误分组</th><th>次数</th><th>运行</th></tr></thead><tbody>${failureRows || '<tr><td colspan="3">无失败用例</td></tr>'}</tbody></table>
<h3>未通过用例最多套件 Top 5</h3>
<table><thead><tr><th>套件</th><th>未通过</th><th>用例</th><th>通过率</th></tr></thead><tbody>${failedSuiteRows || '<tr><td colspan="4">无未通过套件</td></tr>'}</tbody></table>
</body></html>`
}
