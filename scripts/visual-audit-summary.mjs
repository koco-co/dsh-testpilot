#!/usr/bin/env node
/**
 * 窄屏布局巡检与视觉回归 Markdown 摘要生成器（#473）。
 *
 * 读取 narrow-audit.mjs 与 visual-baseline-diff.mjs 的 JSON 报告，
 * 生成适用于 GitHub Actions Step Summary ($GITHUB_STEP_SUMMARY) 的可读汇总。
 *
 * 用法：
 *   node scripts/visual-audit-summary.mjs \
 *     --audit-json /tmp/tp-audit/narrow/ci-report.json \
 *     --visual-json /tmp/tp-audit/narrow/visual-diff-report.json \
 *     --mode observe \
 *     [--output "$GITHUB_STEP_SUMMARY"]
 */

import { appendFileSync, existsSync, readFileSync } from 'node:fs'

function readJsonSafe(filePath) {
  if (!filePath || !existsSync(filePath)) return null
  try {
    return JSON.parse(readFileSync(filePath, 'utf8'))
  } catch {
    return null
  }
}

export function formatVisualAuditSummary(auditReport, visualReport, options = {}) {
  const mode = options.mode || 'observe'
  const lines = ['## Narrow Screen & Visual Regression Audit', '']

  const modeLabel =
    mode === 'enforce'
      ? '阻断模式（`enforce` / `--fail-on-diff`）'
      : mode === 'update'
        ? '基线更新模式（`update` / `--update`）'
        : '观测模式（`observe`，仅上报差异不阻断）'
  lines.push(`- 视觉门禁模式：${modeLabel}`)

  if (auditReport) {
    const widths = Array.isArray(auditReport.widths) ? auditReport.widths.join(', ') : '-'
    const totalPages = auditReport.totalChecks ?? auditReport.pages?.length ?? auditReport.results?.length ?? '-'
    const failedCount =
      auditReport.failedCount ?? (Array.isArray(auditReport.failures) ? auditReport.failures.length : 0)
    lines.push(`- 窄屏布局巡检：视口 \`${widths}\`，检查项 \`${totalPages}\`，失败 \`${failedCount}\``)
  } else {
    lines.push('- 窄屏布局巡检：未提供 `ci-report.json`')
  }

  lines.push('')

  if (mode === 'update') {
    lines.push('### 视觉基线更新')
    lines.push('')
    lines.push('本次运行已将当前截图同步写入基线目录，跳过差异阻断判定。')
    lines.push('')
    return `${lines.join('\n')}\n`
  }

  if (!visualReport) {
    lines.push('### 视觉基线比对')
    lines.push('')
    lines.push('未生成 `visual-diff-report.json`（可能基线目录未配置或步骤被跳过）。')
    lines.push('')
    return `${lines.join('\n')}\n`
  }

  const s = visualReport.summary || {}
  const baselineState = visualReport.baselineExists ? '已就绪' : '未初始化（首次观测）'
  lines.push('### 视觉基线比对汇总')
  lines.push('')
  lines.push('| 指标 | 数值 |')
  lines.push('| --- | ---: |')
  lines.push(`| 基线状态 | ${baselineState} |`)
  lines.push(`| 差异阈值 | ${visualReport.thresholdPercent ?? 0.5}% |`)
  lines.push(`| 当前截图总数 | ${s.totalCurrent ?? 0} |`)
  lines.push(`| 基线截图总数 | ${s.totalBaseline ?? 0} |`)
  lines.push(`| 通过（matched） | ${s.matched ?? 0} |`)
  lines.push(`| 超阈值变更（changed） | ${s.changed ?? 0} |`)
  lines.push(`| 新增（added） | ${s.added ?? 0} |`)
  lines.push(`| 缺失（missing） | ${s.missing ?? 0} |`)
  lines.push('')

  const items = Array.isArray(visualReport.items) ? visualReport.items : []
  const changed = items
    .filter((item) => item.status === 'changed')
    .sort((a, b) => (b.diffPercent ?? 0) - (a.diffPercent ?? 0))

  if (changed.length > 0) {
    lines.push('#### 超阈值视觉差异明细（Top 20）')
    lines.push('')
    lines.push('| 截图文件 | 差异率 | 尺寸变化 | 差异像素 |')
    lines.push('| --- | ---: | :---: | ---: |')
    for (const item of changed.slice(0, 20)) {
      const pct = typeof item.diffPercent === 'number' ? `${item.diffPercent.toFixed(2)}%` : '-'
      const sizeFlag = item.sizeMismatch ? '是' : '否'
      const px = typeof item.diffPixels === 'number' ? String(item.diffPixels) : '-'
      lines.push(`| \`${item.file}\` | ${pct} | ${sizeFlag} | ${px} |`)
    }
    if (changed.length > 20) {
      lines.push(`| ... 其余 ${changed.length - 20} 项 | - | - | - |`)
    }
    lines.push('')
  }

  const missing = items.filter((item) => item.status === 'missing')
  if (missing.length > 0) {
    lines.push(
      `> 缺失基线页面（${missing.length}）：${missing
        .slice(0, 10)
        .map((i) => `\`${i.file}\``)
        .join('、')}${missing.length > 10 ? ' 等' : ''}`,
    )
    lines.push('')
  }

  return `${lines.join('\n')}\n`
}

function parseArgs(argv) {
  const args = {
    auditJson: '',
    visualJson: '',
    mode: 'observe',
    output: '',
  }
  for (let i = 0; i < argv.length; i += 1) {
    const k = argv[i]
    if (k === '--audit-json') args.auditJson = argv[++i] ?? ''
    else if (k === '--visual-json') args.visualJson = argv[++i] ?? ''
    else if (k === '--mode') args.mode = argv[++i] ?? 'observe'
    else if (k === '--output') args.output = argv[++i] ?? ''
  }
  return args
}

function main() {
  const opts = parseArgs(process.argv.slice(2))
  const auditReport = readJsonSafe(opts.auditJson)
  const visualReport = readJsonSafe(opts.visualJson)
  const md = formatVisualAuditSummary(auditReport, visualReport, { mode: opts.mode })
  if (opts.output) {
    appendFileSync(opts.output, md, 'utf8')
  } else {
    process.stdout.write(md)
  }
}

if (process.argv[1] && /visual-audit-summary\.mjs$/.test(process.argv[1])) {
  main()
}
