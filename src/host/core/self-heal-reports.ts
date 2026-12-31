/** A22：从真实运行/接口/场景/缺陷数据构建自愈核查报告与接口问题清单（只读聚合）。 */
import { createHash } from 'node:crypto'
import type { Defect, Interface, Run, Scenario } from '../../shared/entities.js'
import type {
  InterfaceIssueGroup,
  InterfaceIssueReport,
  SelfHealCheckItem,
  SelfHealCheckReport,
  SelfHealCheckStatus,
} from '../../shared/self-heal-report.js'

export interface SelfHealReportFilter {
  days?: number
  environmentId?: string | null
  batchRunIds?: string[] | null
  runId?: string | null
  now?: Date
}

function withinDays(iso: string, days: number, now: Date): boolean {
  const time = Date.parse(iso)
  if (!Number.isFinite(time)) return false
  return time >= now.getTime() - days * 86_400_000
}

function normalizeDays(value: number | undefined): number {
  if (!Number.isFinite(value ?? NaN)) return 30
  return Math.max(1, Math.min(3650, Math.trunc(value as number)))
}

function normalizePath(urlText: string): string {
  if (!urlText || /^[a-z]+:\/\//i.test(urlText) === false) return urlText || '/'
  try {
    const url = new URL(urlText)
    if (url.protocol === 'http:' || url.protocol === 'https:') return `${url.pathname}${url.search}`
    return urlText
  } catch {
    return urlText
  }
}

function methodOf(run: Run): string {
  return String(run.request?.method ?? 'GET').toUpperCase()
}

function scenarioIdOf(run: Run): string | null {
  return /^scenario:\/\/([^/?#]+)/.exec(run.request?.url ?? '')?.[1] ?? null
}

function interfaceTitle(iface: Interface | null | undefined, method: string, path: string): string {
  return iface ? `${iface.name}（${method} ${iface.path}）` : `${method} ${path}`
}

/** 单条失败运行的核查项；未发起自愈的记录明确归入“未验证”，不推断为通过。 */
export function buildSelfHealCheckReport(
  runs: Run[],
  scenarios: Scenario[],
  interfaces: Interface[],
  input: SelfHealReportFilter = {},
): SelfHealCheckReport {
  const now = input.now ?? new Date()
  const days = normalizeDays(input.days)
  const scenarioById = new Map(scenarios.map((item) => [item.id, item]))
  const ifaceById = new Map(interfaces.map((item) => [item.id, item]))
  let targets = runs.filter((run) => {
    if (run.status !== 'failed' && run.status !== 'error') return false
    if (run.selfHealCopyOf) return false
    if (run.webAudit || run.kind === 'web' || run.kind === 'app' || run.kind === 'perf') return false
    return true
  })
  if (input.runId) targets = targets.filter((run) => run.id === input.runId)
  if (input.batchRunIds) {
    const ids = new Set(input.batchRunIds)
    targets = targets.filter((run) => ids.has(run.id))
  }
  if (input.environmentId) targets = targets.filter((run) => run.environmentId === input.environmentId)
  if (!input.runId) targets = targets.filter((run) => withinDays(run.startedAt, days, now))
  targets.sort((a, b) => b.startedAt.localeCompare(a.startedAt))

  const runById = new Map(runs.map((run) => [run.id, run]))
  const items: SelfHealCheckItem[] = targets.map((run) => {
    const scenario = run.kind === 'scenario' ? scenarioById.get(scenarioIdOf(run) ?? '') : undefined
    const iface = run.interfaceId ? ifaceById.get(run.interfaceId) : undefined
    const firstFailedStep = run.steps.find((step) => step.status === 'failed' || step.status === 'error')
    const method = run.kind === 'scenario' && firstFailedStep?.request ? firstFailedStep.request.method : methodOf(run)
    const url = run.kind === 'scenario' && firstFailedStep?.request ? firstFailedStep.request.url : run.request?.url
    const title =
      run.kind === 'scenario'
        ? `${scenario?.name ?? scenarioIdOf(run) ?? '节点流场景'}${firstFailedStep ? ` / ${firstFailedStep.name}` : ''}`
        : interfaceTitle(iface, method, normalizePath(url ?? ''))
    const verifyRun = run.selfHealLastVerifyRunId ? runById.get(run.selfHealLastVerifyRunId) : undefined
    const explicit = run.selfHealStatus as SelfHealCheckStatus | undefined
    let status: SelfHealCheckStatus
    let reason: string | null = run.selfHealReason ?? null
    if (explicit === 'passed' || explicit === 'failed' || explicit === 'blocked') {
      status = explicit
    } else {
      status = 'unverified'
      if (!reason) {
        reason =
          run.selfHealCopyOf || run.selfHealVerified
            ? '未发起自愈核查'
            : run.isTrialRun
              ? '试跑失败，尚未发起自愈核查'
              : '尚未发起 AI 自愈核查（未执行修复与真实复跑）'
      }
    }
    if (status === 'passed' && verifyRun && verifyRun.status !== 'passed') {
      status = 'failed'
      reason = `验证运行 ${verifyRun.id} 实际状态为 ${verifyRun.status}，未通过真实复跑`
    }
    if (status === 'passed' && !verifyRun) {
      status = 'unverified'
      reason = '缺少真实验证运行记录，不能标记为修复通过'
    }
    if (verifyRun && verifyRun.id === run.id) {
      reason = reason ?? '验证运行引用异常（指向自身）'
    }
    const failedAssertionList = [
      ...run.assertions.filter((item) => !item.ok),
      ...run.steps.flatMap((step) => step.assertions.filter((item) => !item.ok)),
    ]
    const evidence = (run.analysis?.evidence?.length ?? 0) > 0 ? run.analysis!.evidence : []
    if (evidence.length === 0) {
      if (run.error) evidence.push(run.error)
      for (const assertion of failedAssertionList.slice(0, 3)) {
        evidence.push(
          `${assertion.message || assertion.type}（期望 ${String(assertion.expected ?? '—')}，实际 ${String(assertion.actual ?? '—')}）`,
        )
      }
      if (run.response?.bodyPreview) evidence.push(`响应摘录：${run.response.bodyPreview.slice(0, 500)}`)
    }
    return {
      runId: run.id,
      title,
      kind: run.kind,
      runStatus: run.status,
      status,
      classification: run.selfHealClassification ?? classificationFromCause(run.analysis?.cause),
      model: run.selfHealModel ?? run.analysis?.model ?? null,
      summary: run.selfHealSummary ?? run.analysis?.summary ?? run.error ?? null,
      rootCause: run.analysis?.rootCause ?? null,
      reason,
      patchDescription: run.selfHealPatchDescription ?? null,
      verifyRunId: verifyRun?.id ?? run.selfHealLastVerifyRunId ?? null,
      verifyStatus: verifyRun?.status ?? null,
      startedAt: run.startedAt,
      evidence,
    }
  })
  const totals = {
    total: items.length,
    passed: items.filter((item) => item.status === 'passed').length,
    failed: items.filter((item) => item.status === 'failed').length,
    blocked: items.filter((item) => item.status === 'blocked').length,
    unverified: items.filter((item) => item.status === 'unverified').length,
  }
  return {
    generatedAt: now.toISOString(),
    scope: {
      days,
      environmentId: input.environmentId ?? null,
      batchId: input.batchRunIds ? ((input as { batchId?: string | null }).batchId ?? null) : null,
    },
    totals,
    items,
  }
}

function shortHash(text: string): string {
  // 问题编号用于跨接口/运行聚合与 UI key：必须避免 24 位 djb2 在 API ID 上的高碰撞率。
  return createHash('sha256').update(text).digest('hex').slice(0, 12).toUpperCase()
}

function classificationFromCause(cause: string | null | undefined): string | null {
  if (cause === 'case') return 'script_or_contract'
  if (cause === 'env') return 'env_or_flaky'
  if (cause === 'product') return 'real_defect'
  return null
}

function assertionTexts(run: Run): string[] {
  const list = [
    ...run.assertions.filter((item) => !item.ok),
    ...run.steps.flatMap((step) => step.assertions.filter((item) => !item.ok)),
  ]
  return list.map(
    (item) =>
      `${item.message || item.type}（期望 ${String(item.expected ?? '—')}，实际 ${String(item.actual ?? '—')}）`,
  )
}

/** 从失败运行聚合接口问题分组，并可选择关联已有缺陷状态。 */
export function buildInterfaceIssueReport(
  runs: Run[],
  scenarios: Scenario[],
  interfaces: Interface[],
  defects: Defect[],
  input: { days?: number; environmentId?: string | null; q?: string; now?: Date } = {},
): InterfaceIssueReport {
  const now = input.now ?? new Date()
  const days = normalizeDays(input.days)
  const q = (input.q ?? '').trim().toLowerCase()
  const scenarioById = new Map(scenarios.map((item) => [item.id, item]))
  const ifaceById = new Map(interfaces.map((item) => [item.id, item]))
  const defectById = new Map(defects.map((item) => [item.id, item]))

  type Draft = InterfaceIssueGroup & { _latestRun: Run }
  const groups = new Map<string, Draft>()
  const failedRuns = runs.filter(
    (run) =>
      (run.status === 'failed' || run.status === 'error') &&
      !run.selfHealCopyOf &&
      (run.kind === 'interface' || run.kind === 'debug' || run.kind === 'scenario') &&
      (!input.environmentId || run.environmentId === input.environmentId) &&
      withinDays(run.startedAt, days, now),
  )
  for (const run of failedRuns) {
    const scenario = run.kind === 'scenario' ? scenarioById.get(scenarioIdOf(run) ?? '') : undefined
    const failedStep = run.steps.find((step) => step.status === 'failed' || step.status === 'error')
    const matchedStep = scenario?.steps.find((step) => step.nodeId === failedStep?.nodeId)
    const ifaceId = run.interfaceId ?? matchedStep?.interfaceId ?? null
    const iface = ifaceId ? ifaceById.get(ifaceId) : undefined
    const request = failedStep?.request ?? run.request
    const method = String(iface?.method ?? request?.method ?? 'GET').toUpperCase()
    const path = iface?.path ?? normalizePath(request?.url ?? '')
    let signature: string
    let title: string
    if (ifaceId) {
      signature = `iface:${ifaceId}`
      title = interfaceTitle(iface, method, path)
    } else if (request && /^https?:\/\//i.test(request.url)) {
      signature = `http:${method}:${normalizePath(request.url)}`
      title = `${method} ${normalizePath(request.url)}${scenario ? `（场景 ${scenario.name}）` : ''}`
    } else {
      const stepKey = failedStep?.name ?? failedStep?.nodeId ?? '未定位步骤'
      signature = `scenario:${scenario?.id ?? scenarioIdOf(run) ?? 'unknown'}:${stepKey}`
      title = `场景 ${scenario?.name ?? scenarioIdOf(run) ?? '未知'} / ${stepKey}`
    }
    const issueId = `ISS-${shortHash(signature)}`
    const previous = groups.get(signature)
    const errorText =
      assertionTexts(run)[0] ??
      failedStep?.error ??
      failedStep?.errorDetail ??
      run.error ??
      run.errorDetail ??
      '运行失败'
    const isNewer = !previous || run.startedAt > previous._latestRun.startedAt
    if (!previous) {
      groups.set(signature, {
        issueId,
        signature,
        title,
        interfaceId: ifaceId,
        method,
        path,
        failureCount: 1,
        latestRunId: run.id,
        latestAt: run.startedAt,
        latestStatus: run.status,
        latestError: errorText,
        latestRunStatus: run.status,
        latestStatusCode: failedStep?.statusCode ?? run.response?.status ?? null,
        latestResponseExcerpt:
          failedStep?.response?.bodyPreview?.slice(0, 600) ?? run.response?.bodyPreview?.slice(0, 600) ?? '',
        classification: run.selfHealClassification ?? classificationFromCause(run.analysis?.cause),
        defectId: run.defectId ?? null,
        defectStatus: run.defectId ? (defectById.get(run.defectId)?.status ?? null) : null,
        runIds: [run.id],
        failedAssertions: assertionTexts(run),
        selfHealStatus: run.selfHealStatus ?? null,
        selfHealVerifyRunId: run.selfHealLastVerifyRunId ?? null,
        _latestRun: run,
      })
    } else {
      previous.failureCount += 1
      previous.runIds.push(run.id)
      if (!previous.defectId && run.defectId) {
        previous.defectId = run.defectId
        previous.defectStatus = defectById.get(run.defectId)?.status ?? null
      }
      if (isNewer) {
        previous._latestRun = run
        previous.title = title
        previous.interfaceId = ifaceId
        previous.method = method
        previous.path = path
        previous.latestRunId = run.id
        previous.latestAt = run.startedAt
        previous.latestStatus = run.status
        previous.latestError = errorText
        previous.latestRunStatus = run.status
        previous.latestStatusCode = failedStep?.statusCode ?? run.response?.status ?? null
        previous.latestResponseExcerpt =
          failedStep?.response?.bodyPreview?.slice(0, 600) ?? run.response?.bodyPreview?.slice(0, 600) ?? ''
        previous.classification = run.selfHealClassification ?? classificationFromCause(run.analysis?.cause)
        previous.failedAssertions = assertionTexts(run)
        previous.selfHealStatus = run.selfHealStatus ?? null
        previous.selfHealVerifyRunId = run.selfHealLastVerifyRunId ?? null
      }
    }
  }
  let issues = Array.from(groups.values())
    .map(({ _latestRun: _drop, ...issue }) => issue)
    .filter(
      (issue) =>
        !q ||
        issue.title.toLowerCase().includes(q) ||
        issue.path.toLowerCase().includes(q) ||
        issue.issueId.toLowerCase().includes(q) ||
        issue.interfaceId?.toLowerCase().includes(q) ||
        issue.latestError.toLowerCase().includes(q),
    )
  issues = issues.sort((a, b) => b.failureCount - a.failureCount || b.latestAt.localeCompare(a.latestAt))
  return {
    generatedAt: now.toISOString(),
    scope: { days, environmentId: input.environmentId ?? null },
    totals: {
      groups: issues.length,
      failedRuns: issues.reduce((sum, item) => sum + item.failureCount, 0),
      withDefect: issues.filter((item) => Boolean(item.defectId)).length,
      interfaces: new Set(issues.map((item) => item.interfaceId).filter(Boolean)).size,
    },
    issues,
  }
}
