/**
 * 性能测试 SLA 与基线对比统一计算口径（前后端共用，#164）。
 */

export const DEFAULT_PERF_SLA = {
  maxP95Ms: 2000,
  maxP99Ms: 5000,
  maxErrorRate: 0.01,
  degradeThresholdPct: 10,
} as const

export interface PerfSlaConfig {
  maxP95Ms?: number
  maxP99Ms?: number
  maxErrorRate?: number
  degradeThresholdPct?: number
}

export interface PerfMetricsLike {
  p95Ms: number
  p99Ms?: number
  errorRate: number
  tps?: number
  rps?: number
  failed?: number
}

export interface PerfBaselineCompare {
  p95DeltaMs: number
  p95DeltaPct: number
  p99DeltaMs: number
  errorRateDelta: number
  tpsDelta: number
  degraded: boolean
  envMismatch?: boolean
  /** 手动选择的两次运行不属于同一场景时仅作指标参考，不应用于自动劣化判定。 */
  scenarioMismatch?: boolean
}

export function resolveEffectiveSla(sla?: PerfSlaConfig | null): {
  maxP95Ms: number
  maxP99Ms: number
  maxErrorRate: number
  degradeThresholdPct: number
  isDefault: boolean
} {
  const hasCustom = Boolean(
    sla && (sla.maxP95Ms !== undefined || sla.maxP99Ms !== undefined || sla.maxErrorRate !== undefined),
  )
  return {
    maxP95Ms: sla?.maxP95Ms ?? DEFAULT_PERF_SLA.maxP95Ms,
    maxP99Ms: sla?.maxP99Ms ?? DEFAULT_PERF_SLA.maxP99Ms,
    maxErrorRate: sla?.maxErrorRate ?? DEFAULT_PERF_SLA.maxErrorRate,
    degradeThresholdPct: sla?.degradeThresholdPct ?? DEFAULT_PERF_SLA.degradeThresholdPct,
    isDefault: !hasCustom,
  }
}

export function comparePerfMetrics(
  current: PerfMetricsLike,
  baseline: PerfMetricsLike,
  degradeThresholdPct: number = DEFAULT_PERF_SLA.degradeThresholdPct,
  envMismatch = false,
): PerfBaselineCompare {
  const p95DeltaMs = Math.round((current.p95Ms - baseline.p95Ms) * 100) / 100
  const p95DeltaPct =
    baseline.p95Ms > 0 ? Math.round(((current.p95Ms - baseline.p95Ms) / baseline.p95Ms) * 10000) / 100 : 0
  const curP99 = current.p99Ms ?? current.p95Ms
  const baseP99 = baseline.p99Ms ?? baseline.p95Ms
  const p99DeltaMs = Math.round((curP99 - baseP99) * 100) / 100
  const errorRateDelta = Math.round((current.errorRate - baseline.errorRate) * 10000) / 10000
  const curTps = current.tps ?? current.rps ?? 0
  const baseTps = baseline.tps ?? baseline.rps ?? 0
  const tpsDelta = Math.round((curTps - baseTps) * 100) / 100
  const errDegradedPct =
    baseline.errorRate > 0
      ? ((current.errorRate - baseline.errorRate) / baseline.errorRate) * 100
      : current.errorRate > 0.01
        ? 100
        : 0
  const degraded = !envMismatch && (p95DeltaPct > degradeThresholdPct || errDegradedPct > degradeThresholdPct)
  return { p95DeltaMs, p95DeltaPct, p99DeltaMs, errorRateDelta, tpsDelta, degraded, envMismatch }
}

export function evaluatePerfSla(
  perf: PerfMetricsLike,
  sla?: PerfSlaConfig | null,
  baselineCompare?: PerfBaselineCompare | null,
): string[] {
  const violations: string[] = []
  const eff = resolveEffectiveSla(sla)
  if (sla?.maxP95Ms !== undefined && perf.p95Ms > sla.maxP95Ms) {
    violations.push(`P95 延迟 ${perf.p95Ms}ms 超过 SLA 上限 ${sla.maxP95Ms}ms`)
  }
  if (sla?.maxP99Ms !== undefined && (perf.p99Ms ?? perf.p95Ms) > sla.maxP99Ms) {
    violations.push(`P99 延迟 ${perf.p99Ms ?? perf.p95Ms}ms 超过 SLA 上限 ${sla.maxP99Ms}ms`)
  }
  if (sla?.maxErrorRate !== undefined && perf.errorRate > sla.maxErrorRate) {
    violations.push(
      `错误率 ${(perf.errorRate * 100).toFixed(2)}% 超过 SLA 上限 ${(sla.maxErrorRate * 100).toFixed(2)}%`,
    )
  }
  if (baselineCompare && baselineCompare.degraded) {
    violations.push(
      `相对基线性能劣化超过 ${eff.degradeThresholdPct}%（P95 变化 ${baselineCompare.p95DeltaPct > 0 ? '+' : ''}${baselineCompare.p95DeltaPct}%）`,
    )
  }
  return violations
}

/** 校验压测请求体（#113）：GET/HEAD 不允许带体；声明 JSON 时体必须是合法 JSON（占位符按 null 预校验）。合法返回 null。 */
export function validatePerfBodyText(
  httpMethod: string,
  body: string | null | undefined,
  headers: Record<string, string>,
): string | null {
  if (!body || body.trim() === '') return null
  if (httpMethod === 'GET' || httpMethod === 'HEAD') return `${httpMethod} 请求不能携带请求体`
  if (body.length > 200_000) return '请求体不能超过 200000 个字符'
  const contentType = (
    Object.entries(headers).find(([key]) => key.toLowerCase() === 'content-type')?.[1] ?? ''
  ).toLowerCase()
  if (!contentType.includes('json')) return null
  try {
    JSON.parse(body.replace(/\{\{\s*[A-Za-z_][A-Za-z0-9_]{0,40}\s*\}\}/g, 'null'))
    return null
  } catch {
    return '请求体不是合法 JSON'
  }
}
