/** 运行报告生成（Markdown / JSON / HTML / PDF）与失败缺陷派生。 */

import type { Defect, Interface, Run } from '../../shared/entities.js'
import { escapeHtml as escapeHtmlText, formatPercent } from '../../shared/utils.js'
import { nowIso } from './http.js'

/** 失败三因归类展示名（运行报告/页面共用）。 */
export const ANALYSIS_CAUSE_LABEL: Record<string, string> = {
  case: '用例问题',
  env: '环境问题',
  product: '产品缺陷',
}

/** 汇总一次运行里失败的断言（接口调试看 assertions，节点流看各节点）。 */
export function failingAssertionEvidence(run: Run): Array<Record<string, unknown>> {
  const pick = (
    item: { type: string; ok: boolean; expected: unknown; actual: unknown; message: string },
    where?: string,
  ) =>
    item.ok
      ? null
      : {
          ...(where ? { node: where } : {}),
          type: item.type,
          expected: item.expected,
          actual: item.actual,
          message: item.message,
        }
  if (run.kind === 'scenario') {
    return run.steps.flatMap((step) =>
      step.assertions.map((item) => pick(item, step.name)).filter((item) => item !== null),
    )
  }
  return run.assertions.map((item) => pick(item)).filter((item) => item !== null)
}

/** 从失败运行派生缺陷默认字段；没有失败断言时退回运行错误与状态。 */
export function deriveDefectFromRun(
  run: Run,
  iface: Interface | null,
): { title: string; description: string; expected: string; actual: string; steps: string[] } {
  const failed = failingAssertionEvidence(run)
  const first = failed[0] ?? null
  const target = iface ? `${iface.method} ${iface.path}` : run.request.method + ' ' + run.request.url
  const failedStep = run.kind === 'scenario' ? (run.steps.find((step) => step.status !== 'passed') ?? null) : null
  const isWeb = run.kind === 'web'
  const webScriptId = isWeb ? run.request.url.replace(/^web:\/\//, '') : ''
  const webFailedStep = isWeb ? (run.steps.find((step) => step.status !== 'passed') ?? null) : null
  const title = isWeb
    ? `${run.id} Web 用例 ${webScriptId}${webFailedStep ? ` 步骤「${webFailedStep.name}」` : ''}执行失败`
    : run.kind === 'scenario'
      ? `${run.id} 节点流${failedStep ? `第 ${failedStep.index + 1} 步「${failedStep.name}」` : ''}执行失败`
      : `${run.id} ${target} 执行失败`
  const status = run.response?.status ?? null
  const statusOk = status !== null && status >= 200 && status < 300
  const bodyPreview = (run.response?.bodyPreview ?? '').trim()
  const preview = bodyPreview.length > 300 ? `${bodyPreview.slice(0, 300)}…` : bodyPreview
  const expected = isWeb
    ? webFailedStep
      ? `步骤「${webFailedStep.name}」执行通过`
      : 'Web 脚本执行通过'
    : first
      ? JSON.stringify(first.expected)
      : statusOk
        ? '请求正常完成'
        : '接口返回 2xx 状态码'
  const actual = isWeb
    ? webFailedStep
      ? webFailedStep.error?.trim() || `步骤「${webFailedStep.name}」状态为 ${webFailedStep.status}`
      : run.error?.trim() || '（无失败步骤）'
    : first
      ? JSON.stringify(first.actual)
      : run.error
        ? run.error
        : statusOk
          ? '（无响应差异）'
          : `HTTP ${status ?? '无响应'}${preview ? ` · ${preview}` : ''}`
  const failureStep = first
    ? `断言「${first.type}」未通过：期望 ${JSON.stringify(first.expected)}，实际 ${JSON.stringify(first.actual)}`
    : statusOk
      ? '运行未通过'
      : `响应状态 ${status ?? '无响应'} 不是 2xx${preview ? `，响应体：${preview}` : ''}`
  const steps = isWeb
    ? [
        `Web 脚本 ${webScriptId}（${run.request.url}）`,
        ...(run.steps.length > 0
          ? run.steps.map(
              (step) => `步骤${step.index + 1}「${step.name}」→ ${step.status}${step.error ? `：${step.error}` : ''}`,
            )
          : ['未采集到步骤结果']),
        ...(run.error?.trim() ? [`错误：${run.error.trim()}`] : []),
      ]
    : run.kind === 'scenario'
      ? run.steps.map(
          (step) => `N${step.index + 1} ${step.name} → ${step.status}${step.error ? `：${step.error}` : ''}`,
        )
      : [
          `${run.request.method} ${run.request.url}`,
          `响应状态 ${status ?? '无'}，耗时 ${run.response?.ms ?? 0}ms`,
          run.error ? `错误：${run.error}` : failureStep,
        ]
  const analysisLines: string[] = []
  if (run.analysis) {
    analysisLines.push(`【AI 失败归因（${ANALYSIS_CAUSE_LABEL[run.analysis.cause] ?? run.analysis.cause}）】`)
    if (run.analysis.summary) analysisLines.push(`结论：${run.analysis.summary}`)
    if (run.analysis.rootCause) analysisLines.push(`根因：${run.analysis.rootCause}`)
    if (run.analysis.evidence.length > 0)
      analysisLines.push(`证据：\n${run.analysis.evidence.map((e) => `- ${e}`).join('\n')}`)
    if (run.analysis.suggestions.length > 0)
      analysisLines.push(`建议：\n${run.analysis.suggestions.map((s) => `- ${s}`).join('\n')}`)
  }
  const description = analysisLines.join('\n').slice(0, 4000)
  return { title, description, expected, actual, steps }
}

/** 隐藏缺陷管理后，从已脱敏的失败运行派生可直接复制/导出的标准 Markdown 缺陷草稿。 */
export function buildDefectDraftFromRun(
  run: Run,
  iface: Interface | null,
): { filename: string; contentType: string; content: string } {
  const draft = deriveDefectFromRun(run, iface)
  const lines = [
    `# 缺陷草稿 ${draft.title}`,
    '',
    '- **严重级**：normal',
    '- **状态**：draft',
    `- **关联运行**：${run.id}`,
    '- **复现次数**：1',
    '',
    '## 问题描述',
    draft.description || '—',
    '',
    '## 预期结果',
    draft.expected || '—',
    '',
    '## 实际结果',
    draft.actual || '—',
    '',
    '## 复现步骤',
    ...(draft.steps.length > 0 ? draft.steps.map((step, index) => `${index + 1}. ${step}`) : ['—']),
    '',
  ]
  return {
    filename: `defect-draft-${run.id}.md`,
    contentType: 'text/markdown; charset=utf-8',
    content: lines.join('\n'),
  }
}

function reportValue(value: unknown): string {
  if (value === undefined || value === null) return '—'
  if (typeof value === 'string') return value
  try {
    return JSON.stringify(value)
  } catch {
    return String(value)
  }
}

function reportAssertions(
  run: Run,
): Array<{ where: string; type: string; ok: boolean; expected: unknown; actual: unknown; message: string }> {
  if (run.kind === 'scenario') {
    return run.steps.flatMap((step) =>
      step.assertions.map((item) => ({ where: `N${step.index + 1} ${step.name}`, ...item })),
    )
  }
  return run.assertions.map((item) => ({ where: '调试请求', ...item }))
}

const SCRIPT_LOG_PREVIEW_LIMIT = 12

export interface ScriptLogSummaryItem {
  step: number
  name: string
  total: number
  pre: number
  post: number
  postError: number
  other: number
  omitted: number
  lines: string[]
}

/** 节点流运行报告中的脚本日志摘要：按阶段计数，仅保留有限行，避免一次导出展开全部 200 行日志。 */
export function summarizeRunScriptLogs(run: Run): ScriptLogSummaryItem[] {
  if (run.kind !== 'scenario') return []
  return run.steps.flatMap((step) => {
    const logs = step.scriptLogs ?? []
    if (logs.length === 0) return []
    let pre = 0
    let post = 0
    let postError = 0
    for (const line of logs) {
      if (line.startsWith('[pre] ')) pre += 1
      else if (line.startsWith('[post] ')) post += 1
      else if (line.startsWith('[post-error] ')) postError += 1
    }
    return [
      {
        step: step.index + 1,
        name: step.name,
        total: logs.length,
        pre,
        post,
        postError,
        other: logs.length - pre - post - postError,
        omitted: Math.max(0, logs.length - SCRIPT_LOG_PREVIEW_LIMIT),
        lines: logs.slice(0, SCRIPT_LOG_PREVIEW_LIMIT),
      },
    ]
  })
}

function scriptLogCountText(item: ScriptLogSummaryItem): string {
  const phases = [`前置 ${item.pre}`, `后置 ${item.post}`, `后置错误 ${item.postError}`]
  if (item.other > 0) phases.push(`其他 ${item.other}`)
  return `共 ${item.total} 条（${phases.join(' / ')}${item.omitted > 0 ? `；报告展示前 ${item.lines.length} 条，省略 ${item.omitted} 条` : ''}）`
}

function markdownCodeFence(lines: string[]): string {
  const longest = lines.reduce((max, line) => Math.max(max, ...(line.match(/`+/g) ?? ['']).map((run) => run.length)), 0)
  return '`'.repeat(Math.max(3, longest + 1))
}

/** 把单文件 HTML 报告渲染成 PDF（系统 Chrome，无头）。 */
export async function renderReportPdf(html: string): Promise<Buffer> {
  const { chromium } = (await import('playwright-core')) as {
    chromium: { launch(options: Record<string, unknown>): Promise<any> }
  }
  const browser = await chromium.launch({ channel: 'chrome', headless: true, timeout: 20_000 })
  try {
    const page = await browser.newPage()
    await page.setContent(html, { waitUntil: 'load', timeout: 20_000 })
    const pdf: Buffer = await page.pdf({
      format: 'A4',
      printBackground: true,
      margin: { top: '12mm', bottom: '12mm', left: '10mm', right: '10mm' },
    })
    return pdf
  } finally {
    await browser.close().catch(() => undefined)
  }
}

const REPORT_STATUS_LABEL: Record<string, string> = {
  queued: '排队中',
  running: '执行中',
  passed: '通过',
  failed: '失败',
  error: '错误',
  canceled: '已取消',
}
const REPORT_KIND_LABEL: Record<string, string> = {
  debug: '接口调试',
  interface: '接口自动化',
  api: '接口调试',
  scenario: '节点流',
  web: 'Web',
  perf: '压测',
  app: 'APP',
}
function reportStatusLabel(status: string): string {
  return REPORT_STATUS_LABEL[status] ?? status
}
function reportKindLabel(kind: string): string {
  return REPORT_KIND_LABEL[kind] ?? kind
}
function reportTime(value: string | null | undefined): string {
  if (!value) return '—'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return String(value)
  const pad = (n: number): string => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`
}

/** 生成运行报告：Markdown（默认）/ JSON / 单文件 HTML。 */
export function buildRunReport(
  run: Run,
  defect: Defect | null,
  format: 'md' | 'json' | 'html',
  webScript: { id: string; name: string } | null = null,
): { format: string; filename: string; contentType: string; content: string } {
  const generatedAt = nowIso()
  const assertions = reportAssertions(run)
  const scriptLogSummary = summarizeRunScriptLogs(run)
  const webScriptId = run.kind === 'web' ? run.request.url.replace(/^web:\/\//, '') : ''
  const meta = [
    ['运行状态', reportStatusLabel(run.status)],
    ['运行类型', reportKindLabel(run.kind)],
    ['开始时间', reportTime(run.startedAt)],
    ['结束时间', reportTime(run.finishedAt)],
    ['生成时间', reportTime(generatedAt)],
  ]
  if (webScriptId) {
    meta.push(
      ['执行脚本', `${webScript?.name ?? '（脚本已删除）'}（${webScript?.id ?? webScriptId}）`],
      ['执行环境', run.environmentId ?? '未指定环境'],
    )
  }
  if (run.kind === 'app' && run.app) {
    meta.push(
      ['APP 脚本', run.app.scriptId ?? '—'],
      ['执行设备', run.app.deviceId ?? '—'],
      ['Appium 地址', run.app.appiumUrl || 'http://127.0.0.1:4723'],
    )
  }
  if (format === 'json') {
    const content = JSON.stringify(
      {
        reportVersion: 1,
        generatedAt,
        run,
        defect,
        ...(scriptLogSummary.length > 0 ? { scriptLogSummary } : {}),
        ...(webScriptId
          ? {
              web: {
                scriptId: webScript?.id ?? webScriptId,
                scriptName: webScript?.name ?? null,
                environmentId: run.environmentId,
              },
            }
          : {}),
      },
      null,
      2,
    )
    return { format, filename: `${run.id}.json`, contentType: 'application/json; charset=utf-8', content }
  }
  if (format === 'html') {
    const row = (label: string, value: string) =>
      `<tr><th>${escapeHtmlText(label)}</th><td>${escapeHtmlText(value)}</td></tr>`
    const assertionRows = assertions
      .map(
        (item, index) =>
          `<tr><td>${index + 1}</td><td>${item.ok ? '✅ 通过' : '❌ 失败'}</td><td>${escapeHtmlText(item.where)}</td><td>${escapeHtmlText(item.type)}</td><td>${escapeHtmlText(reportValue(item.expected))}</td><td>${escapeHtmlText(reportValue(item.actual))}</td><td>${escapeHtmlText(item.message)}</td></tr>`,
      )
      .join('')
    const stepRows = run.steps
      .map(
        (step) =>
          `<tr><td>N${step.index + 1}</td><td>${escapeHtmlText(step.name)}</td><td>${escapeHtmlText(step.kind)}</td><td>${escapeHtmlText(reportStatusLabel(step.status))}</td><td>${step.statusCode ?? '—'}</td><td>${step.ms ?? '—'}ms</td><td>${escapeHtmlText(step.error ?? '')}</td></tr>`,
      )
      .join('')
    const scriptLogHtml =
      scriptLogSummary.length > 0
        ? `<h2>脚本执行日志摘要</h2>${scriptLogSummary
            .map(
              (item) =>
                `<h3>N${item.step} ${escapeHtmlText(item.name)}</h3><p class="muted">${escapeHtmlText(scriptLogCountText(item))}</p><pre>${escapeHtmlText([...item.lines, ...(item.omitted > 0 ? [`… 省略 ${item.omitted} 条`] : [])].join('\n'))}</pre>`,
            )
            .join('')}`
        : ''
    const analysis = run.analysis
      ? `<h2>AI 失败归因</h2><p>归类：${escapeHtmlText(ANALYSIS_CAUSE_LABEL[run.analysis.cause ?? 'product'] ?? '产品缺陷')}</p><p>${escapeHtmlText(run.analysis.summary)}</p><h3>根因</h3><p>${escapeHtmlText(run.analysis.rootCause)}</p><h3>证据</h3><ul>${run.analysis.evidence.map((item) => `<li>${escapeHtmlText(item)}</li>`).join('')}</ul><h3>建议</h3><ul>${run.analysis.suggestions.map((item) => `<li>${escapeHtmlText(item)}</li>`).join('')}</ul><p class="muted">由 ${escapeHtmlText(run.analysis.model)} 生成，仅基于执行证据</p>`
      : ''
    const defectHtml = defect
      ? `<h2>关联缺陷</h2><p>${escapeHtmlText(defect.id)} · ${escapeHtmlText(defect.status)} · ${escapeHtmlText(defect.severity)} · ${escapeHtmlText(defect.title)}</p>`
      : ''
    const isWebRun = run.kind === 'web'
    const requestBlock = isWebRun
      ? ''
      : `<h2>请求</h2><table>${row('方法', run.request.method)}${row('地址', run.request.url)}${row('请求头', JSON.stringify(run.request.headers ?? {}, null, 2))}${row('请求体', run.request.body ?? '无')}</table>
<h2>响应</h2><table>${row('状态码', String(run.response?.status ?? '—'))}${row('耗时', `${run.response?.ms ?? 0}ms`)}${row('响应体', run.response?.bodyPreview ?? '（无响应）')}</table>`
    const content = `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><title>${escapeHtmlText(run.id)} 运行报告</title>
<style>body{font:13px/1.7 -apple-system,"PingFang SC",sans-serif;color:#1f2328;max-width:960px;margin:32px auto;padding:0 20px}h1{font-size:20px}h2{font-size:15px;margin-top:24px;border-bottom:1px solid #e5e7eb;padding-bottom:6px}table{border-collapse:collapse;width:100%;margin:8px 0}th,td{border:1px solid #e5e7eb;padding:6px 8px;text-align:left;vertical-align:top}th{background:#f8fafc}.muted{color:#9ca3af;font-size:12px}pre{white-space:pre-wrap;word-break:break-word;background:#f8fafc;padding:8px;border-radius:4px}</style></head>
<body><h1>运行报告 ${escapeHtmlText(run.id)}</h1>
<table>${meta.map(([label, value]) => row(label, value)).join('')}</table>
${requestBlock}
${assertions.length > 0 ? `<h2>断言（${assertions.filter((item) => item.ok).length}/${assertions.length} 通过）</h2><table><tr><th>#</th><th>结果</th><th>位置</th><th>类型</th><th>期望</th><th>实际</th><th>说明</th></tr>${assertionRows}</table>` : ''}
${stepRows ? `<h2>执行步骤</h2><table><tr><th>#</th><th>步骤</th><th>类型</th><th>状态</th><th>状态码</th><th>耗时</th><th>错误</th></tr>${stepRows}</table>` : ''}
${scriptLogHtml}
${analysis}${defectHtml}
${isWebRun ? '' : `<h2>提取变量</h2><pre>${escapeHtmlText(JSON.stringify(run.extracted ?? {}, null, 2))}</pre>`}
${run.artifacts.length > 0 ? `<h2>证据</h2><ul>${run.artifacts.map((item) => `<li>${escapeHtmlText(item)}</li>`).join('')}</ul>` : ''}
${run.error ? `<h2>错误</h2><p>${escapeHtmlText(run.error)}</p>` : ''}
</body></html>`
    return { format, filename: `${run.id}.html`, contentType: 'text/html; charset=utf-8', content }
  }
  const lines: string[] = [`# 运行报告 ${run.id}`, '']
  lines.push(
    `- 运行状态：${reportStatusLabel(run.status)}`,
    `- 运行类型：${reportKindLabel(run.kind)}`,
    `- 开始时间：${reportTime(run.startedAt)}`,
    `- 结束时间：${reportTime(run.finishedAt)}`,
    `- 生成时间：${reportTime(generatedAt)}`,
  )
  if (webScriptId) {
    lines.push(
      `- 执行脚本：${webScript?.name ?? '（脚本已删除）'}（${webScript?.id ?? webScriptId}）`,
      `- 执行环境：${run.environmentId ?? '未指定环境'}`,
    )
  }
  if (run.kind !== 'web') {
    lines.push(
      '',
      '## 请求',
      '',
      `- 方法：${run.request.method}`,
      `- 地址：${run.request.url}`,
      `- 请求头：\`${JSON.stringify(run.request.headers ?? {})}\``,
      `- 请求体：${run.request.body ?? '无'}`,
    )
    lines.push(
      '',
      '## 响应',
      '',
      `- 状态码：${run.response?.status ?? '—'}`,
      `- 耗时：${run.response?.ms ?? 0}ms`,
      '',
      '```json',
      run.response?.bodyPreview ?? '（无响应）',
      '```',
    )
  }
  if (assertions.length > 0) {
    lines.push(
      '',
      `## 断言（${assertions.filter((item) => item.ok).length}/${assertions.length} 通过）`,
      '',
      '| # | 结果 | 位置 | 类型 | 期望 | 实际 | 说明 |',
      '| --- | --- | --- | --- | --- | --- | --- |',
    )
    assertions.forEach((item, index) => {
      lines.push(
        `| ${index + 1} | ${item.ok ? '✅' : '❌'} | ${item.where} | ${item.type} | ${reportValue(item.expected)} | ${reportValue(item.actual)} | ${item.message} |`,
      )
    })
  }
  if (run.steps.length > 0) {
    lines.push(
      '',
      '## 执行步骤',
      '',
      '| # | 步骤 | 类型 | 状态 | 状态码 | 耗时 | 错误 |',
      '| --- | --- | --- | --- | --- | --- | --- |',
    )
    run.steps.forEach((step) => {
      lines.push(
        `| N${step.index + 1} | ${step.name} | ${step.kind} | ${reportStatusLabel(step.status)} | ${step.statusCode ?? '—'} | ${step.ms ?? '—'}ms | ${step.error ?? ''} |`,
      )
    })
  }
  if (scriptLogSummary.length > 0) {
    lines.push('', '## 脚本执行日志摘要', '')
    for (const item of scriptLogSummary) {
      const preview = [...item.lines, ...(item.omitted > 0 ? [`… 省略 ${item.omitted} 条`] : [])]
      const fence = markdownCodeFence(preview)
      lines.push(
        `### N${item.step} ${item.name}`,
        '',
        `- ${scriptLogCountText(item)}`,
        '',
        `${fence}text`,
        ...preview,
        fence,
        '',
      )
    }
  }
  if (run.analysis) {
    lines.push(
      '',
      '## AI 失败归因',
      '',
      `- 归类：${ANALYSIS_CAUSE_LABEL[run.analysis.cause ?? 'product'] ?? '产品缺陷'}`,
      `- 摘要：${run.analysis.summary}`,
      `- 根因：${run.analysis.rootCause}`,
      '- 证据：',
      ...run.analysis.evidence.map((item) => `  - ${item}`),
      '- 建议：',
      ...run.analysis.suggestions.map((item) => `  - ${item}`),
      `- 模型：${run.analysis.model}`,
    )
  }
  if (defect)
    lines.push('', '## 关联缺陷', '', `- ${defect.id}（${defect.status} / ${defect.severity}）：${defect.title}`)
  if (run.kind !== 'web')
    lines.push('', '## 提取变量', '', '```json', JSON.stringify(run.extracted ?? {}, null, 2), '```')
  if (run.artifacts.length > 0) lines.push('', '## 证据', '', ...run.artifacts.map((item) => `- ${item}`))
  if (run.error) lines.push('', '## 错误', '', run.error)
  return { format, filename: `${run.id}.md`, contentType: 'text/markdown; charset=utf-8', content: lines.join('\n') }
}

/** 汇总一段时间内的运行记录，生成「运行汇总报告」（Markdown / JSON / HTML）。 */
export function buildRunsReport(
  items: Run[],
  opts: { days: number; format: 'md' | 'json' | 'html' },
): { format: string; filename: string; contentType: string; content: string } {
  const generatedAt = nowIso()
  const days = opts.days
  const cutoff = new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString()
  const inWindow = items.filter((run) => run.startedAt >= cutoff).sort((a, b) => b.startedAt.localeCompare(a.startedAt))
  const byStatus = { queued: 0, running: 0, passed: 0, failed: 0, error: 0, canceled: 0, interrupted: 0 }
  const byKind: Record<string, number> = {}
  for (const run of inWindow) {
    byStatus[run.status] += 1
    byKind[run.kind] = (byKind[run.kind] ?? 0) + 1
  }
  const finished = byStatus.passed + byStatus.failed + byStatus.error + byStatus.canceled
  const passRate = finished > 0 ? Math.round((byStatus.passed / finished) * 1000) / 10 : null
  const dayKeys: string[] = []
  for (let index = days - 1; index >= 0; index -= 1) {
    dayKeys.push(new Date(Date.now() - index * 24 * 60 * 60 * 1000).toISOString().slice(0, 10))
  }
  const daily = dayKeys.map((date) => {
    const bucket = inWindow.filter((run) => run.startedAt.slice(0, 10) === date)
    const count = (status: string) => bucket.filter((run) => run.status === status).length
    return {
      date,
      total: bucket.length,
      passed: count('passed'),
      failed: count('failed'),
      error: count('error'),
      canceled: count('canceled'),
    }
  })
  const failures = inWindow
    .filter((run) => run.status === 'failed' || run.status === 'error' || run.status === 'canceled')
    .slice(0, 10)
    .map((run) => ({
      id: run.id,
      kind: run.kind,
      status: run.status,
      url: run.request.url,
      startedAt: run.startedAt,
      defectId: run.defectId ?? null,
      error: run.error ?? null,
    }))
  const report = {
    reportVersion: 1,
    generatedAt,
    days,
    generatedFor: 'testpilot runs summary',
    stats: { total: inWindow.length, finished, passRate, byStatus, byKind },
    daily,
    failures,
  }
  if (opts.format === 'json') {
    return {
      format: 'json',
      filename: `runs-summary-${generatedAt.slice(0, 10)}.json`,
      contentType: 'application/json; charset=utf-8',
      content: JSON.stringify(report, null, 2),
    }
  }
  if (opts.format === 'html') {
    const statusRows = Object.entries(byStatus)
      .map(([status, count]) => `<tr><td>${escapeHtmlText(reportStatusLabel(status))}</td><td>${count}</td></tr>`)
      .join('')
    const dailyRows = daily
      .map(
        (day) =>
          `<tr><td>${escapeHtmlText(day.date)}</td><td>${day.total}</td><td>${day.passed}</td><td>${day.failed}</td><td>${day.error}</td><td>${day.canceled}</td></tr>`,
      )
      .join('')
    const failureRows = failures
      .map(
        (item) =>
          `<tr><td>${escapeHtmlText(item.id)}</td><td>${escapeHtmlText(reportKindLabel(item.kind))}</td><td>${escapeHtmlText(reportStatusLabel(item.status))}</td><td>${escapeHtmlText(item.url)}</td><td>${escapeHtmlText(reportTime(item.startedAt))}</td><td>${escapeHtmlText(item.defectId ?? '—')}</td></tr>`,
      )
      .join('')
    const content = `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><title>运行汇总报告</title>
<style>body{font:13px/1.7 -apple-system,"PingFang SC",sans-serif;color:#1f2328;max-width:960px;margin:32px auto;padding:0 20px}h1{font-size:20px}h2{font-size:15px;margin-top:24px;border-bottom:1px solid #e5e7eb;padding-bottom:6px}table{border-collapse:collapse;width:100%;margin:8px 0}th,td{border:1px solid #e5e7eb;padding:6px 8px;text-align:left}th{background:#f8fafc}</style></head>
<body><h1>运行汇总报告（近 ${days} 天）</h1>
<p>生成时间：${escapeHtmlText(reportTime(generatedAt))} · 运行总数：${inWindow.length} · 通过率：${passRate === null ? '—' : formatPercent(passRate / 100)}</p>
<h2>状态分布</h2><table><tr><th>状态</th><th>数量</th></tr>${statusRows}</table>
<h2>每日趋势</h2><table><tr><th>日期</th><th>总数</th><th>通过</th><th>失败</th><th>错误</th><th>已取消</th></tr>${dailyRows}</table>
<h2>失败与取消明细（前 10 条）</h2><table><tr><th>运行</th><th>类型</th><th>状态</th><th>地址</th><th>开始时间</th><th>缺陷</th></tr>${failureRows || '<tr><td colspan="6">没有失败运行</td></tr>'}</table>
</body></html>`
    return {
      format: 'html',
      filename: `runs-summary-${generatedAt.slice(0, 10)}.html`,
      contentType: 'text/html; charset=utf-8',
      content,
    }
  }
  const lines: string[] = [
    `# 运行汇总报告（近 ${days} 天）`,
    '',
    `- 生成时间：${reportTime(generatedAt)}`,
    `- 运行总数：${inWindow.length}`,
    `- 已结束：${finished}`,
    `- 通过率：${passRate === null ? '—' : formatPercent(passRate / 100)}`,
    '',
  ]
  lines.push('## 状态分布', '', '| 状态 | 数量 |', '| --- | --- |')
  for (const [status, count] of Object.entries(byStatus)) lines.push(`| ${reportStatusLabel(status)} | ${count} |`)
  lines.push('', '## 类型分布', '', '| 类型 | 数量 |', '| --- | --- |')
  for (const [kind, count] of Object.entries(byKind)) lines.push(`| ${reportKindLabel(kind)} | ${count} |`)
  lines.push(
    '',
    '## 每日趋势',
    '',
    '| 日期 | 总数 | 通过 | 失败 | 错误 | 已取消 |',
    '| --- | --- | --- | --- | --- | --- |',
  )
  for (const day of daily)
    lines.push(`| ${day.date} | ${day.total} | ${day.passed} | ${day.failed} | ${day.error} | ${day.canceled} |`)
  lines.push('', '## 失败与取消明细（前 10 条）', '')
  if (failures.length === 0) lines.push('没有失败运行。')
  else {
    lines.push('| 运行 | 类型 | 状态 | 地址 | 开始时间 | 缺陷 |', '| --- | --- | --- | --- | --- | --- |')
    for (const item of failures)
      lines.push(
        `| ${item.id} | ${reportKindLabel(item.kind)} | ${reportStatusLabel(item.status)} | ${item.url} | ${reportTime(item.startedAt)} | ${item.defectId ?? '—'} |`,
      )
  }
  return {
    format: 'md',
    filename: `runs-summary-${generatedAt.slice(0, 10)}.md`,
    contentType: 'text/markdown; charset=utf-8',
    content: lines.join('\n'),
  }
}
