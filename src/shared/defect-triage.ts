/**
 * #286：套件/批次级失败批量归因聚类 & 全状态相似缺陷防重预检引擎。
 * 生产路由（POST /tp/api/runs/batch-triage、POST /tp/api/defects/dedup-check）与评测集共用同一实现。
 */

export interface FailureRunInput {
  id: string
  kind: string
  target?: string
  url?: string
  statusCode?: number | null
  error?: string | null
  failedStep?: string | null
  assertionMessage?: string | null
}

export interface FailureCluster {
  clusterId: string
  signature: string
  category: string
  label: string
  runIds: string[]
  count: number
  sampleError: string
  suggestedDefectDraft: {
    title: string
    severity: 'critical' | 'high' | 'medium' | 'low'
    description: string
    similarSignature: string
    runIds: string[]
  }
}

export interface DedupCandidateInput {
  title?: string
  similarSignature?: string
  webScriptId?: string
  appScriptId?: string
}

export interface DedupExistingDefect {
  id: string
  title: string
  status: string
  updatedAt: string
  similarSignature?: string | null
  webScriptId?: string | null
  appScriptId?: string | null
}

export interface DedupCheckResult<T extends DedupExistingDefect = DedupExistingDefect> {
  windowDays: number
  matchedOpen: T[]
  matchedRecentClosed: T[]
  matchedRejectedOrCannotRepro: T[]
  recommendation: 'merge_existing' | 'reopen_closed' | 'warn_previously_rejected' | 'create_new'
}

const stripNoise = (raw: string): string =>
  raw
    .toLowerCase()
    // 去掉时间、UUID、请求 ID、行号、纯数字 ID
    .replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, '<uuid>')
    .replace(/\b(?:run|case|bug|req|trace|order|user)[-_#]?\d+\b/gi, '<id>')
    .replace(/\d{4}-\d{2}-\d{2}[t ]\d{2}:\d{2}:\d{2}(?:\.\d+)?z?/gi, '<ts>')
    .replace(/\b\d+(?:\.\d+)?\s*(?:ms|s|sec)\b/gi, '<dur>')
    .replace(/:\d{2,5}(?=\/|$)/g, ':<port>')
    .replace(/\/[0-9]+(?=\/|$)/g, '/<num>')
    .replace(/\b\d{4,}\b/g, '<num>')
    .replace(/\s+/g, ' ')
    .trim()

function normalizeTarget(input: FailureRunInput): string {
  const raw = (input.target ?? input.url ?? '').trim()
  if (!raw) return 'unknown'
  try {
    if (/^https?:\/\//i.test(raw)) {
      const u = new URL(raw)
      return stripNoise(u.pathname || '/')
    }
  } catch {
    // 非标准 URL 按普通字符串归一化
  }
  return stripNoise(raw.split('?')[0] ?? raw)
}

function classifyFailure(
  errorText: string,
  statusCode?: number | null,
): { category: string; label: string; severity: 'critical' | 'high' | 'medium' | 'low' } {
  const text = errorText.toLowerCase()
  if (
    (typeof statusCode === 'number' && statusCode >= 500) ||
    /http 5\d\d|500 internal|502 bad gateway|503 service|504 gateway/.test(text)
  ) {
    return { category: 'http_5xx', label: '服务端 5xx 异常', severity: 'critical' }
  }
  if (
    (typeof statusCode === 'number' && (statusCode === 401 || statusCode === 403)) ||
    /http 401|http 403|unauthorized|forbidden|鉴权失败|未授权/.test(text)
  ) {
    return { category: 'http_auth', label: '鉴权/权限拒绝', severity: 'high' }
  }
  if ((typeof statusCode === 'number' && statusCode === 404) || /http 404|not found/.test(text)) {
    return { category: 'http_404', label: '接口路径 404 缺失', severity: 'high' }
  }
  if (/econnrefused|enotfound|econnreset|socket hang up|net::err_|连接被拒绝/.test(text)) {
    return { category: 'network', label: '服务不可达/网络中断', severity: 'high' }
  }
  if (/nosuchelement|waiting for locator|locator\.|element not found|intercepts pointer events|遮罩/.test(text)) {
    return { category: 'locator_ui', label: 'UI 元素定位或遮罩拦截', severity: 'medium' }
  }
  if (/timeout|timed out|超时/.test(text)) {
    return { category: 'timeout', label: '请求或步骤超时', severity: 'high' }
  }
  if (/sla|p95|p99|错误率熔断|errorrate/.test(text)) {
    return { category: 'perf_sla', label: '性能 SLA 未达标', severity: 'high' }
  }
  if (/assert|期望|expected|mismatch|不一致|jsonpath/.test(text)) {
    return { category: 'assertion', label: '断言/业务结果不符', severity: 'high' }
  }
  return { category: 'runtime', label: '执行异常', severity: 'medium' }
}

export function computeFailureSignature(input: FailureRunInput): {
  signature: string
  category: string
  label: string
  severity: 'critical' | 'high' | 'medium' | 'low'
} {
  const errRaw = [input.error, input.assertionMessage, input.failedStep].filter(Boolean).join(' | ') || 'unknown error'
  const { category, label, severity } = classifyFailure(errRaw, input.statusCode)
  const target = normalizeTarget(input)
  // 对 locator 提取核心选择器/遮罩关键字，对 HTTP 5xx/401/404 聚合到目标路径 + 状态类
  let coreKey: string
  if (
    category === 'http_5xx' ||
    category === 'http_auth' ||
    category === 'http_404' ||
    category === 'network' ||
    category === 'perf_sla'
  ) {
    coreKey = `${category}:${target}`
  } else if (category === 'locator_ui') {
    const selMatch = /(?:waiting for|nosuchelementerror:?|locator\()\s*['"`]?([^\s'"`),]{3,60})/i.exec(errRaw)
    const backdrop = /backdrop|overlay|遮罩/.test(errRaw.toLowerCase()) ? 'overlay_backdrop' : ''
    coreKey = `${category}:${target}:${backdrop || stripNoise(selMatch?.[1] ?? errRaw).slice(0, 40)}`
  } else {
    coreKey = `${category}:${target}:${stripNoise(errRaw).slice(0, 48)}`
  }
  return { signature: coreKey, category, label, severity }
}

export function clusterFailedRuns(failures: FailureRunInput[]): FailureCluster[] {
  const groups = new Map<
    string,
    {
      signature: string
      category: string
      label: string
      severity: 'critical' | 'high' | 'medium' | 'low'
      runs: FailureRunInput[]
    }
  >()
  for (const item of failures) {
    const info = computeFailureSignature(item)
    const existing = groups.get(info.signature)
    if (existing) {
      existing.runs.push(item)
    } else {
      groups.set(info.signature, { ...info, runs: [item] })
    }
  }
  return Array.from(groups.values())
    .sort((a, b) => b.runs.length - a.runs.length)
    .map((g, idx) => {
      const sample = g.runs[0]
      const sampleErr = (sample.error ?? sample.assertionMessage ?? '执行失败').slice(0, 200)
      const target = normalizeTarget(sample)
      const title = `[${g.label}] ${target !== 'unknown' ? `${target} ` : ''}${sampleErr.slice(0, 48)}`.trim()
      return {
        clusterId: `CLU-${String(idx + 1).padStart(2, '0')}`,
        signature: g.signature,
        category: g.category,
        label: g.label,
        runIds: g.runs.map((r) => r.id),
        count: g.runs.length,
        sampleError: sampleErr,
        suggestedDefectDraft: {
          title: title.slice(0, 120),
          severity: g.severity,
          description: `批量归因聚类命中 ${g.runs.length} 条同根因失败记录（${g.runs.map((r) => r.id).join('、')}）。\n代表性错误：${sampleErr}`,
          similarSignature: g.signature,
          runIds: g.runs.map((r) => r.id),
        },
      }
    })
}

const normalizeDefectTitle = (raw: string | undefined | null): string =>
  (raw ?? '')
    .toLowerCase()
    .replace(/\[(?:bug|case|run|web|app|api|scn)[-_]?\d+\]/gi, '')
    .replace(/\b(?:run|case|bug|req)[-_#]?\d+\b/gi, '')
    // 轻量通用技术近义词归一化（仅消除「本机/本地」等同义表达差异）
    .replace(/本机/g, '本地')
    .replace(/[^\p{L}\p{N}]+/gu, '')
    .trim()

function bigrams(s: string): Set<string> {
  const out = new Set<string>()
  for (let i = 0; i < s.length - 1; i += 1) {
    out.add(s.slice(i, i + 2))
  }
  return out
}

export function titleSimilarity(aRaw: string, bRaw: string): number {
  const a = normalizeDefectTitle(aRaw)
  const b = normalizeDefectTitle(bRaw)
  if (!a || !b) return 0
  if (a === b) return 1
  const shorter = a.length <= b.length ? a : b
  const longer = a.length <= b.length ? b : a
  if (shorter.length >= 6 && shorter.length / longer.length >= 0.5 && longer.includes(shorter)) {
    return 0.85
  }
  if (a.length < 4 || b.length < 4) return 0
  const bgA = bigrams(a)
  const bgB = bigrams(b)
  let inter = 0
  for (const g of bgA) if (bgB.has(g)) inter += 1
  return (2 * inter) / (bgA.size + bgB.size)
}

export function checkDefectDedup<T extends DedupExistingDefect>(
  candidate: DedupCandidateInput,
  existingDefects: T[],
  windowDays = 30,
  nowMs = Date.now(),
): DedupCheckResult<T> {
  const windowCutoff = new Date(nowMs - windowDays * 24 * 60 * 60 * 1000).toISOString()
  const titleNorm = (candidate.title ?? '').trim()
  const sigNorm = (candidate.similarSignature ?? '').trim().toLowerCase()

  const isMatch = (d: T): boolean => {
    const dSig = (d.similarSignature ?? '').trim().toLowerCase()
    if (sigNorm && dSig && sigNorm === dSig) return true
    const sim = titleSimilarity(titleNorm, d.title)
    if (sim >= 0.58) return true
    if (candidate.webScriptId && d.webScriptId === candidate.webScriptId && sim >= 0.45) return true
    if (candidate.appScriptId && d.appScriptId === candidate.appScriptId && sim >= 0.45) return true
    return false
  }

  const matchedOpen = existingDefects.filter(
    (d) => ['draft', 'open', 'in_progress', 'resolved'].includes(d.status) && isMatch(d),
  )
  const matchedRecentClosed = existingDefects.filter(
    (d) => d.status === 'closed' && d.updatedAt >= windowCutoff && isMatch(d),
  )
  const matchedRejectedOrCannotRepro = existingDefects.filter(
    (d) => (d.status === 'rejected' || d.status === 'cannot_reproduce') && isMatch(d),
  )

  return {
    windowDays,
    matchedOpen,
    matchedRecentClosed,
    matchedRejectedOrCannotRepro,
    recommendation:
      matchedOpen.length > 0
        ? 'merge_existing'
        : matchedRecentClosed.length > 0
          ? 'reopen_closed'
          : matchedRejectedOrCannotRepro.length > 0
            ? 'warn_previously_rejected'
            : 'create_new',
  }
}
