/** 性能测试模块共享类型与纯工具函数。 */
import type { PerfSlaConfig } from "../../../shared/perf-sla.js"
import { toErrorMessage } from "../../../shared/utils.js"

export interface PerfMonitorSnapshotData {
  capturedAt: string
  source?: 'host' | 'prometheus' | 'hybrid'
  degradeReason?: string
  cpuCores?: number
  loadAvg1m?: number | null
  cpuLoadPct?: number | null
  memUsedPct?: number | null
  rssMb?: number | null
  heapUsedMb?: number | null
  panels?: Array<{ title: string; expr: string; avg: number; max: number; last: number; unit?: string }>
}

export interface PerfResultData {
  scenarioId?: string
  linkedScenarioId?: string | null
  vus: number
  rampUpSec?: number
  durationSec: number
  total: number
  success: number
  failed: number
  avgMs: number
  p50Ms?: number
  p90Ms?: number
  p95Ms: number
  p99Ms?: number
  maxMs?: number
  tps?: number
  rps: number
  errorRate: number
  errors: Record<string, number>
  series?: Array<{ sec: number; total: number; success: number; failed: number; avgMs: number; p50Ms?: number; p90Ms?: number; p95Ms?: number; p99Ms?: number }>
  monitorSnapshot?: PerfMonitorSnapshotData | null
  datasetRows?: number
  /** 本次请求实际注入的请求头名称（#113）：只展示名称，值不回传。 */
  injectedHeaders?: string[]
  /** 达到单次请求上限而提前结束。 */
  capped?: boolean
  capLimit?: number
}

export interface RunRecord {
  id: string
  kind: string
  status: string
  startedAt: string
  durationMs: number | null
  error: string | null
  errorDetail?: string | null
  request: { method: string; url: string }
  meta: { createdAt: string; updatedAt: string }
  perf?: PerfResultData | null
}

export interface EnvVariableItem {
  key: string
  value: string
  secret: boolean
  masked?: string | null
}

export interface EnvItem {
  id: string
  name: string
  baseUrl: string
  variables?: EnvVariableItem[]
}

export type { PerfSlaConfig }

export interface PerfScenarioItem {
  id: string
  name: string
  description: string
  method: string
  url: string
  headers: Record<string, string>
  body: string | null
  vus: number
  rampUpSec?: number
  scenarioId?: string | null
  durationSec: number
  datasetId: string | null
  environmentId?: string | null
  status?: "draft" | "confirmed"
  source?: "manual" | "ai"
  sla?: PerfSlaConfig
  meta: { createdAt: string; updatedAt: string }
}

export interface PerfDatasetItem {
  id: string
  name: string
  description: string
  rows: Array<Record<string, string>>
  meta: { createdAt: string; updatedAt: string }
}

export interface PerfPlanItem {
  id: string
  name: string
  scenarioId: string
  cron: string
  enabled: boolean
  lastRunAt: string | null
  lastRunId: string | null
  lastError: string | null
  nextRunAt?: string | null
  meta: { createdAt: string; updatedAt: string }
}

export interface PerfHeaderRow {
  key: string
  value: string
}

export const PERF_SENSITIVE_HEADERS = new Set(["authorization", "cookie", "set-cookie", "token", "x-api-key", "x-tp-token"])
export const PERF_HEADER_NAME_RE = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/
export const PERF_PLACEHOLDER_RE = /\{\{\s*[A-Za-z_][A-Za-z0-9_]{0,40}\s*\}\}/

/** 亚毫秒级延迟保留两位小数，避免 0.29ms 被四舍五入成 0ms 丢失精度。 */
export function formatLatency(ms: number): string {
  if (!Number.isFinite(ms)) return "—"
  if (ms >= 100) return Math.round(ms) + " ms"
  if (ms >= 10) return ms.toFixed(1) + " ms"
  return ms.toFixed(2) + " ms"
}

/** 解析压测数据行文本（JSON 数组），每行转成字符串值对象。 */
export function parsePerfRows(text: string): Array<Record<string, string>> {
  const trimmed = text.trim()
  if (!trimmed) throw new Error("请填写数据行 JSON 数组")
  let parsed: unknown
  try {
    parsed = JSON.parse(trimmed)
  } catch (err) {
    throw new Error("数据行不是合法 JSON：" + toErrorMessage(err))
  }
  if (!Array.isArray(parsed)) throw new Error("数据行必须是 JSON 数组")
  const rows: Array<Record<string, string>> = []
  for (const [index, item] of parsed.entries()) {
    if (!item || typeof item !== "object" || Array.isArray(item)) throw new Error("第 " + (index + 1) + " 行不是对象")
    const row: Record<string, string> = {}
    for (const [key, value] of Object.entries(item as Record<string, unknown>)) row[key] = String(value ?? "")
    if (Object.keys(row).length === 0) throw new Error("第 " + (index + 1) + " 行没有任何字段")
    rows.push(row)
  }
  if (rows.length === 0) throw new Error("至少需要一行数据")
  return rows
}
