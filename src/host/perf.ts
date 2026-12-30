/**
 * 本机 HTTP 压测执行器（v1.6）。
 *
 * 只允许回环地址（复用 executor 的白名单校验）；用 fetch 并发发起请求，
 * 在 durationSec 内统计吞吐/延迟/错误率，返回结构化汇总。
 * 不依赖任何外部压测工具；单次最多 20000 个请求，避免误伤本机。
 */
import { checkTargetUrlStrict } from './core/http.js'
import { humanizeHostError } from './errors.js'
import type { PerfResult } from '../shared/entities.js'
import type { AllowlistRuleInput } from '../shared/target-url.js'

export interface PerfChainStep {
  name: string
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE' | 'HEAD' | 'OPTIONS'
  url: string
  headers: Record<string, string>
  body: string | null
  extract?: Array<{ name: string; from: 'header' | 'jsonpath' | 'regex'; expr: string }>
}

export interface PerfRequest {
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE' | 'HEAD' | 'OPTIONS'
  url: string
  headers: Record<string, string>
  body?: string | null
  vus: number
  /** 阶梯加压时长（秒，P1-5）：>0 时将各并发 worker 线性错峰启动。 */
  rampUpSec?: number
  durationSec: number
  /** 数据驱动压测（v1.13）：每行一组 {{变量}}，请求按行轮换。 */
  rows?: Array<Record<string, string>>
  /** 有限步接口链路压测（P1-5）：存在时按序执行链路内各 HTTP 步骤与变量提取。 */
  chainSteps?: PerfChainStep[]
  /** 工作区出站目标白名单（#151）：每个实际请求（含数据行/链路变量展开后的 URL）都做严格校验。 */
  allowlist?: AllowlistRuleInput[]
}

/**
 * 用数据行替换模板里的 {{name}}；缺失的变量保留原样并记入 missing（#113），
 * 由 runPerf 在执行前统一报错，避免发出带占位符的无效请求。
 */
function applyRow(template: string, row: Record<string, string>, missing?: Set<string>): string {
  return template.replace(/\{\{([A-Za-z_][A-Za-z0-9_]{0,40})\}\}/g, (raw, name: string) => {
    if (row[name] === undefined) {
      missing?.add(name)
      return raw
    }
    return row[name]
  })
}

interface RequestVariant {
  target: string
  headers: Record<string, string>
  body: string | null
}

const MAX_TOTAL_REQUESTS = 20_000
const REQUEST_TIMEOUT_MS = 5_000

function round(value: number): number {
  return Math.round(value * 100) / 100
}

/** 分位数（最近秩法）：p 取 0–1，空数组返回 0。 */
function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0
  const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil(p * sorted.length) - 1))
  return sorted[index] ?? 0
}

interface SecondBucket {
  total: number
  success: number
  failed: number
  sumMs: number
  latencies: number[]
}

function extractJsonPath(data: unknown, expr: string): unknown {
  const normalized = expr.replace(/^\$\.?/, '').trim()
  if (!normalized) return data
  let cur: unknown = data
  for (const seg of normalized.split('.')) {
    if (cur == null || typeof cur !== 'object') return undefined
    const bracket = /^([^[]+)\[(\d+)\]$/.exec(seg)
    if (bracket) {
      cur = (cur as Record<string, unknown>)[bracket[1]]
      if (Array.isArray(cur)) cur = cur[Number(bracket[2])]
      else return undefined
    } else {
      cur = (cur as Record<string, unknown>)[seg]
    }
  }
  return cur
}

export async function runPerf(
  spec: PerfRequest,
  signal?: AbortSignal,
  onProgress?: (partial: Partial<PerfResult>, elapsedMs: number) => void,
): Promise<{ perf: PerfResult; canceled?: boolean }> {
  const rows = spec.rows ?? []
  const allowlist = spec.allowlist ?? []
  const validateTarget = async (raw: string): Promise<string> => {
    const check = await checkTargetUrlStrict(raw, allowlist)
    if (!check.ok) throw new Error(check.message)
    return new URL(raw).toString()
  }
  const chainSteps = spec.chainSteps && spec.chainSteps.length > 0 ? spec.chainSteps : null
  // 每个数据行先做 URL 白名单校验，避免某一行拼出非回环地址后才在 worker 里失败。
  const variants: RequestVariant[] = []
  const missing = new Set<string>()
  if (!chainSteps) {
    if (rows.length === 0) {
      variants.push({ target: await validateTarget(spec.url), headers: spec.headers, body: spec.body ?? null })
    } else {
      for (const row of rows) {
        const headers: Record<string, string> = {}
        for (const [key, value] of Object.entries(spec.headers))
          headers[applyRow(key, row, missing)] = applyRow(value, row, missing)
        variants.push({
          target: await validateTarget(applyRow(spec.url, row, missing)),
          headers,
          body: spec.body ? applyRow(spec.body, row, missing) : null,
        })
      }
    }
    // #113：数据行没提供的占位符不能带着 {{x}} 发出去，否则会得到无意义的 404/401 假结果。
    if (missing.size > 0) {
      throw new Error(`变量未解析：${[...missing].join('、')}；请在压测数据集的数据行中补充这些字段`)
    }
  }
  const started = Date.now()
  // 逐秒分桶必须用同一时钟基准：started 是 epoch 毫秒，performance.now() 是进程内相对时间，混用会得到负秒数。
  const clockStart = performance.now()
  const deadline = started + spec.durationSec * 1_000
  const latencies: number[] = []
  const errors: Record<string, number> = {}
  let success = 0
  let failed = 0
  let issued = 0

  /** 逐秒聚合，用于压测报告的吞吐/延迟序列（最多 120 秒）。 */
  const buckets = new Map<number, SecondBucket>()
  const recordSample = (ms: number, ok: boolean): void => {
    const sec = Math.min(599, Math.floor((performance.now() - clockStart) / 1_000))
    const bucket = buckets.get(sec) ?? { total: 0, success: 0, failed: 0, sumMs: 0, latencies: [] }
    bucket.total += 1
    bucket.sumMs += ms
    bucket.latencies.push(ms)
    if (ok) bucket.success += 1
    else bucket.failed += 1
    buckets.set(sec, bucket)
  }

  const recordError = (message: string): void => {
    const key = message.slice(0, 120)
    errors[key] = (errors[key] ?? 0) + 1
  }

  const rampUpMs = Math.max(0, Math.min(spec.durationSec * 1_000, (spec.rampUpSec ?? 0) * 1_000))
  const waitAbortable = (ms: number): Promise<void> =>
    ms <= 0 || signal?.aborted
      ? Promise.resolve()
      : new Promise((resolve) => {
          const timer = setTimeout(() => {
            signal?.removeEventListener('abort', onAbort)
            resolve()
          }, ms)
          const onAbort = (): void => {
            clearTimeout(timer)
            resolve()
          }
          signal?.addEventListener('abort', onAbort, { once: true })
        })

  const worker = async (workerIndex: number): Promise<void> => {
    if (rampUpMs > 0 && spec.vus > 1 && workerIndex > 0) {
      const delayMs = Math.round((rampUpMs * workerIndex) / (spec.vus - 1))
      await waitAbortable(delayMs)
    }
    while (!signal?.aborted && Date.now() < deadline && issued < MAX_TOTAL_REQUESTS) {
      issued += 1
      if (chainSteps) {
        const begin = performance.now()
        const vars: Record<string, string> = rows.length > 0 ? { ...(rows[(issued - 1) % rows.length] ?? {}) } : {}
        let chainOk = true
        let chainErr = ''
        for (const step of chainSteps) {
          if (signal?.aborted) {
            chainOk = false
            break
          }
          try {
            const stepUrl = await validateTarget(applyRow(step.url, vars))
            const stepHeaders: Record<string, string> = {}
            for (const [k, v] of Object.entries(step.headers)) {
              stepHeaders[applyRow(k, vars)] = applyRow(v, vars)
            }
            const stepBody = step.body ? applyRow(step.body, vars) : null
            const timeoutSig = AbortSignal.timeout(REQUEST_TIMEOUT_MS)
            const response = await fetch(stepUrl, {
              method: step.method,
              headers: stepHeaders,
              body: stepBody && step.method !== 'GET' && step.method !== 'HEAD' ? stepBody : undefined,
              redirect: 'manual',
              signal: signal ? AbortSignal.any([timeoutSig, signal]) : timeoutSig,
            })
            if (response.status >= 300 && response.status < 400) {
              chainOk = false
              chainErr = `${step.name}: HTTP ${response.status} 重定向被安全策略拦截`
              break
            }
            const text = await response.text()
            if (!response.ok) {
              chainOk = false
              chainErr = `${step.name}: HTTP ${response.status}`
              break
            }
            if (step.extract && step.extract.length > 0) {
              let parsedJson: unknown = undefined
              let jsonTried = false
              for (const rule of step.extract) {
                if (rule.from === 'header') {
                  const hv = response.headers.get(rule.expr)
                  if (hv !== null) vars[rule.name] = hv
                } else if (rule.from === 'regex') {
                  try {
                    const m = new RegExp(rule.expr).exec(text)
                    if (m) vars[rule.name] = m[1] ?? m[0] ?? ''
                  } catch {
                    // 忽略非法正则
                  }
                } else if (rule.from === 'jsonpath') {
                  if (!jsonTried) {
                    jsonTried = true
                    try {
                      parsedJson = JSON.parse(text)
                    } catch {
                      parsedJson = undefined
                    }
                  }
                  const val = extractJsonPath(parsedJson, rule.expr)
                  if (val !== undefined && val !== null) vars[rule.name] = typeof val === 'string' ? val : String(val)
                }
              }
            }
          } catch (error) {
            if (signal?.aborted) {
              chainOk = false
              break
            }
            chainOk = false
            chainErr = `${step.name}: ${humanizeHostError(error, { fallback: '请求失败' })}`
            break
          }
        }
        if (signal?.aborted) break
        const elapsedMs = performance.now() - begin
        latencies.push(elapsedMs)
        if (chainOk) {
          success += 1
        } else {
          failed += 1
          recordError(chainErr || '链路执行失败')
        }
        recordSample(elapsedMs, chainOk)
        continue
      }
      const variant = variants[(issued - 1) % variants.length] as RequestVariant
      const begin = performance.now()
      try {
        const timeoutSig = AbortSignal.timeout(REQUEST_TIMEOUT_MS)
        const response = await fetch(variant.target, {
          method: spec.method,
          headers: variant.headers,
          body: variant.body && spec.method !== 'GET' && spec.method !== 'HEAD' ? variant.body : undefined,
          redirect: 'manual',
          signal: signal ? AbortSignal.any([timeoutSig, signal]) : timeoutSig,
        })
        await response.arrayBuffer()
        const elapsedMs = performance.now() - begin
        latencies.push(elapsedMs)
        if (response.status >= 300 && response.status < 400) {
          failed += 1
          recordError(`HTTP ${response.status} 重定向被安全策略拦截`)
          recordSample(elapsedMs, false)
        } else if (response.ok) {
          success += 1
          recordSample(elapsedMs, true)
        } else {
          failed += 1
          recordError(`HTTP ${response.status}`)
          recordSample(elapsedMs, false)
        }
      } catch (error) {
        if (signal?.aborted) break
        failed += 1
        recordError(humanizeHostError(error, { fallback: '请求失败' }))
        recordSample(performance.now() - begin, false)
      }
    }
  }

  const buildSeries = (): PerfResult['series'] =>
    [...buckets.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([sec, bucket]) => {
        const sortedBucket = [...bucket.latencies].sort((a, b) => a - b)
        return {
          sec,
          total: bucket.total,
          success: bucket.success,
          failed: bucket.failed,
          avgMs: round(bucket.total > 0 ? bucket.sumMs / bucket.total : 0),
          p50Ms: round(percentile(sortedBucket, 0.5)),
          p90Ms: round(percentile(sortedBucket, 0.9)),
          p95Ms: round(percentile(sortedBucket, 0.95)),
          p99Ms: round(percentile(sortedBucket, 0.99)),
        }
      })

  const progressTimer = onProgress
    ? setInterval(() => {
        const elapsedMs = Math.max(Date.now() - started, 1)
        const totalNow = success + failed
        const sortedNow = [...latencies].sort((a, b) => a - b)
        const avgNow = sortedNow.length > 0 ? sortedNow.reduce((s, v) => s + v, 0) / sortedNow.length : 0
        onProgress(
          {
            vus: spec.vus,
            durationSec: spec.durationSec,
            total: totalNow,
            success,
            failed,
            avgMs: round(avgNow),
            p95Ms: round(percentile(sortedNow, 0.95)),
            rps: round((totalNow * 1_000) / elapsedMs),
            tps: round((success * 1_000) / elapsedMs),
            errorRate: totalNow > 0 ? round(failed / totalNow) : 0,
            errors: { ...errors },
            series: buildSeries(),
          },
          elapsedMs,
        )
      }, 1000)
    : null
  progressTimer?.unref?.()

  try {
    await Promise.all(Array.from({ length: spec.vus }, (_, idx) => worker(idx)))
  } finally {
    if (progressTimer) clearInterval(progressTimer)
  }

  const canceled = Boolean(signal?.aborted)
  const capped = !canceled && issued >= MAX_TOTAL_REQUESTS && Date.now() < deadline
  const elapsed = Math.max(Date.now() - started, 1)
  const sorted = [...latencies].sort((a, b) => a - b)
  const total = success + failed
  const avgMs = sorted.length ? sorted.reduce((sum, item) => sum + item, 0) / sorted.length : 0
  const series = buildSeries()

  return {
    perf: {
      vus: spec.vus,
      ...(spec.rampUpSec ? { rampUpSec: spec.rampUpSec } : {}),
      durationSec: spec.durationSec,
      total,
      success,
      failed,
      avgMs: round(avgMs),
      p50Ms: round(percentile(sorted, 0.5)),
      p90Ms: round(percentile(sorted, 0.9)),
      p95Ms: round(percentile(sorted, 0.95)),
      p99Ms: round(percentile(sorted, 0.99)),
      maxMs: round(sorted.length ? (sorted[sorted.length - 1] ?? 0) : 0),
      tps: round((success * 1_000) / elapsed),
      rps: round((total * 1_000) / elapsed),
      errorRate: total > 0 ? round(failed / total) : 0,
      errors,
      series,
      ...(rows.length > 0 ? { datasetRows: rows.length } : {}),
      // 达到单次请求上限而提前结束时显式标记，前端在报告顶部提示避免误读为完整时长结果。
      ...(capped ? { capped: true, capLimit: MAX_TOTAL_REQUESTS } : {}),
    },
    ...(canceled ? { canceled: true } : {}),
  }
}
