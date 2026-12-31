/** A22：AI 自愈核查与接口问题清单的共享类型与 Markdown 渲染（不引入运行时依赖）。 */

export type SelfHealCheckStatus = 'passed' | 'failed' | 'blocked' | 'unverified'

export interface SelfHealCheckItem {
  runId: string
  title: string
  kind: string
  runStatus: string
  status: SelfHealCheckStatus
  classification: string | null
  model: string | null
  summary: string | null
  rootCause: string | null
  reason: string | null
  patchDescription: string | null
  verifyRunId: string | null
  verifyStatus: string | null
  startedAt: string
  evidence: string[]
}

export interface SelfHealCheckReport {
  generatedAt: string
  scope: { days: number; environmentId: string | null; batchId: string | null }
  totals: {
    total: number
    passed: number
    failed: number
    blocked: number
    unverified: number
  }
  items: SelfHealCheckItem[]
}

const CHECK_LABEL: Record<SelfHealCheckStatus, string> = {
  passed: '已修复并通过实跑验证',
  failed: '修复后复跑仍失败',
  blocked: '受阻/未修复',
  unverified: '未验证',
}

const CLASS_LABEL: Record<string, string> = {
  script_or_contract: '脚本/契约变化',
  env_or_flaky: '环境或偶发',
  real_defect: '真实缺陷',
  blocked: '受阻/证据不足',
}

export function selfHealStatusLabel(status: SelfHealCheckStatus): string {
  return CHECK_LABEL[status]
}

export function selfHealClassificationLabel(value: string | null | undefined): string {
  if (!value) return '未分类'
  return CLASS_LABEL[value] ?? value
}

const cell = (value: string | null | undefined): string =>
  (value ?? '—').replace(/\|/g, '\\|').replace(/\r?\n/g, ' ').slice(0, 600) || '—'

export function buildSelfHealCheckMarkdown(report: SelfHealCheckReport): string {
  const lines: string[] = ['# AI 自愈核查报告', '']
  lines.push(`- **生成时间**：${report.generatedAt}`)
  lines.push(
    `- **统计范围**：最近 ${report.scope.days} 天${report.scope.batchId ? `，批次 ${report.scope.batchId}` : ''}`,
  )
  lines.push(
    `- **汇总**：共 ${report.totals.total} 条；修复并通过真实复跑 ${report.totals.passed} 条；复跑仍失败 ${report.totals.failed} 条；受阻/未修复 ${report.totals.blocked} 条；未验证 ${report.totals.unverified} 条`,
  )
  lines.push(
    '',
    '> 规则：只有真实执行复跑且结果为 passed 的条目才标记为「已修复并通过实跑验证」；未发起核查、AI 不可用或未执行的条目必须明确列为未验证/受阻，不得伪造通过。',
    '',
  )

  const groups: Array<{ key: SelfHealCheckStatus; title: string }> = [
    { key: 'passed', title: '一、已修复并通过实跑验证' },
    { key: 'failed', title: '二、修复后复跑仍失败' },
    { key: 'blocked', title: '三、受阻 / 未修复' },
    { key: 'unverified', title: '四、未验证（含尚未发起核查的失败用例）' },
  ]
  for (const group of groups) {
    const items = report.items.filter((item) => item.status === group.key)
    lines.push(`## ${group.title}（${items.length}）`, '')
    if (items.length === 0) {
      lines.push('无。', '')
      continue
    }
    for (const item of items) {
      lines.push(`### ${item.runId} ${item.title}`)
      lines.push(`- **核查结论**：${selfHealStatusLabel(item.status)}`)
      lines.push(`- **失败分类**：${selfHealClassificationLabel(item.classification)}`)
      lines.push(`- **原运行状态**：${item.runStatus}`)
      if (item.model) lines.push(`- **模型**：${item.model}`)
      if (item.summary) lines.push(`- **失败现象**：${cell(item.summary)}`)
      if (item.rootCause) lines.push(`- **根因/证据结论**：${cell(item.rootCause)}`)
      if (item.patchDescription) lines.push(`- **修复方案**：${cell(item.patchDescription)}`)
      if (item.reason) lines.push(`- **受阻/未验证原因**：${cell(item.reason)}`)
      if (item.verifyRunId) {
        lines.push(`- **真实验证运行**：${item.verifyRunId}（状态：${item.verifyStatus ?? 'unknown'}）`)
      } else {
        lines.push('- **真实验证运行**：未执行')
      }
      if (item.evidence.length > 0) {
        lines.push('- **证据**：')
        for (const ev of item.evidence.slice(0, 6)) lines.push(`  - ${cell(ev)}`)
      }
      lines.push('')
    }
  }
  return lines.join('\n')
}

export interface InterfaceIssueGroup {
  issueId: string
  signature: string
  title: string
  interfaceId: string | null
  method: string
  path: string
  failureCount: number
  latestRunId: string
  latestAt: string
  latestStatus: string
  latestError: string
  latestRunStatus: string
  latestStatusCode: number | null
  latestResponseExcerpt: string
  classification: string | null
  defectId: string | null
  defectStatus: string | null
  runIds: string[]
  failedAssertions: string[]
  selfHealStatus: string | null
  selfHealVerifyRunId: string | null
}

export interface InterfaceIssueReport {
  generatedAt: string
  scope: { days: number; environmentId: string | null }
  totals: { groups: number; failedRuns: number; withDefect: number; interfaces: number }
  issues: InterfaceIssueGroup[]
}

export function buildInterfaceIssueMarkdown(report: InterfaceIssueReport): string {
  const lines: string[] = ['# 接口问题清单', '']
  lines.push(`- **生成时间**：${report.generatedAt}`)
  lines.push(
    `- **统计范围**：最近 ${report.scope.days} 天${report.scope.environmentId ? `，环境 ${report.scope.environmentId}` : ''}`,
  )
  lines.push(
    `- **汇总**：${report.totals.groups} 个问题分组，覆盖 ${report.totals.failedRuns} 条失败运行，其中 ${report.totals.withDefect} 组已关联缺陷`,
  )
  lines.push(
    '',
    '> 说明：按接口（或失败步骤 HTTP 方法 + 路径）聚合失败运行；只读执行记录生成，不修改运行或接口定义。问题清单可作为缺陷管理输入，确认后人工创建缺陷草稿。',
    '',
  )
  if (report.issues.length === 0) {
    lines.push('当前筛选范围内没有失败接口运行。', '')
    return lines.join('\n')
  }
  report.issues.forEach((issue, index) => {
    lines.push(`## ${index + 1}. ${issue.title}`)
    lines.push(`- **问题编号**：${issue.issueId}`)
    lines.push(`- **接口/请求**：${issue.interfaceId ? `${issue.interfaceId} · ` : ''}${issue.method} ${issue.path}`)
    lines.push(
      `- **失败情况**：最近 ${report.scope.days} 天内失败 ${issue.failureCount} 次；最近失败运行 ${issue.latestRunId}（${issue.latestAt}，状态 ${issue.latestRunStatus}）`,
    )
    if (issue.latestStatusCode !== null) lines.push(`- **最近响应状态码**：${issue.latestStatusCode}`)
    if (issue.latestError) lines.push(`- **最近错误/断言**：${cell(issue.latestError)}`)
    if (issue.classification) lines.push(`- **最近归因**：${selfHealClassificationLabel(issue.classification)}`)
    if (issue.selfHealStatus) {
      lines.push(
        `- **最近自愈核查**：${selfHealStatusLabel(issue.selfHealStatus as SelfHealCheckStatus)}${issue.selfHealVerifyRunId ? `（验证运行 ${issue.selfHealVerifyRunId}）` : ''}`,
      )
    }
    lines.push(
      `- **关联缺陷**：${issue.defectId ? `${issue.defectId}（${issue.defectStatus ?? 'unknown'}）` : '未关联'}`,
    )
    if (issue.latestResponseExcerpt) lines.push(`- **最近响应摘录**：${cell(issue.latestResponseExcerpt)}`)
    if (issue.failedAssertions.length > 0) {
      lines.push('- **失败断言**：')
      for (const item of issue.failedAssertions.slice(0, 4)) lines.push(`  - ${cell(item)}`)
    }
    lines.push(`- **复现入口**：运行详情 \`${issue.latestRunId}\``)
    lines.push('')
  })
  return lines.join('\n')
}
