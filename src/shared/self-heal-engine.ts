/**
 * #285：定位器与契约自愈引擎（Web 定位器漂移 / APP 控件树漂移 / API 契约字段与路径变更）。
 * 生产自愈路由与 36 组标准评测集共用同一实现，确保评测结果真实反映线上能力。
 */

export interface WebDomCandidate {
  selector: string
  testId?: string
  ariaLabel?: string
  role?: string
  text?: string
  placeholder?: string
  tag?: string
  visible?: boolean
}

export interface AppUiNodeCandidate {
  resourceId?: string
  contentDesc?: string
  text?: string
  className?: string
  clickable?: boolean
  enabled?: boolean
}

export interface SelfHealInput {
  kind: 'web' | 'app' | 'api'
  errorText: string
  brokenTarget: string
  source?: string
  intent?: {
    testId?: string
    ariaLabel?: string
    role?: string
    text?: string
    placeholder?: string
    tag?: string
    resourceId?: string
    contentDesc?: string
    className?: string
  }
  domCandidates?: WebDomCandidate[]
  uiTreeCandidates?: AppUiNodeCandidate[]
  apiContext?: {
    statusCode?: number
    availablePaths?: string[]
    responseKeys?: string[]
    wrappedPrefix?: string
  }
}

export interface SelfHealResult {
  healed: boolean
  strategy: string
  confidence: number
  patchedTarget?: string
  patchedSource?: string
  reason: string
}

const norm = (s: string | undefined | null): string =>
  (s ?? '')
    .trim()
    .toLowerCase()
    .replace(/[\s_-]+/g, '')

const normText = (s: string | undefined | null): string => (s ?? '').trim().toLowerCase().replace(/\s+/g, ' ')

const isRealServerOrLogicError = (errorText: string, statusCode?: number): boolean => {
  if (typeof statusCode === 'number' && statusCode >= 500) return true
  return /HTTP 5\d\d|Internal Server Error|502 Bad Gateway|503 Service|business_mismatch|期望值.*实际值/i.test(
    errorText,
  )
}

function healWebLocator(input: SelfHealInput): SelfHealResult {
  if (isRealServerOrLogicError(input.errorText)) {
    return {
      healed: false,
      strategy: 'reject_real_bug',
      confidence: 0,
      reason: '属于服务端或业务逻辑异常，非定位器漂移',
    }
  }
  const candidates = (input.domCandidates ?? []).filter((c) => c.visible !== false)
  if (candidates.length === 0) {
    return { healed: false, strategy: 'no_dom_candidates', confidence: 0, reason: '当前 DOM 快照中无可见候选节点' }
  }
  const intent = input.intent ?? {}
  let best: { candidate: WebDomCandidate; score: number; strategy: string } | null = null

  for (const c of candidates) {
    let score = 0
    let strategy = ''
    if (intent.testId && c.testId && norm(intent.testId) === norm(c.testId)) {
      score = 0.96
      strategy = 'web_testid_match'
    } else if (intent.ariaLabel && c.ariaLabel && normText(intent.ariaLabel) === normText(c.ariaLabel)) {
      score = 0.92
      strategy = 'web_aria_label_match'
    } else if (
      intent.role &&
      intent.text &&
      c.role &&
      c.text &&
      norm(intent.role) === norm(c.role) &&
      normText(intent.text) === normText(c.text)
    ) {
      score = 0.9
      strategy = 'web_role_text_match'
    } else if (intent.placeholder && c.placeholder && normText(intent.placeholder) === normText(c.placeholder)) {
      score = 0.86
      strategy = 'web_placeholder_match'
    } else if (
      intent.text &&
      c.text &&
      normText(intent.text) === normText(c.text) &&
      (!intent.tag || !c.tag || norm(intent.tag) === norm(c.tag))
    ) {
      score = 0.82
      strategy = 'web_text_tag_match'
    } else if (
      intent.testId &&
      c.testId &&
      (norm(c.testId).includes(norm(intent.testId)) || norm(intent.testId).includes(norm(c.testId)))
    ) {
      score = 0.76
      strategy = 'web_testid_fuzzy'
    } else if (intent.ariaLabel && c.ariaLabel && normText(c.ariaLabel).includes(normText(intent.ariaLabel))) {
      score = 0.74
      strategy = 'web_aria_fuzzy'
    }
    if (score > (best?.score ?? 0)) {
      best = { candidate: c, score, strategy }
    }
  }

  if (!best || best.score < 0.72) {
    return {
      healed: false,
      strategy: 'below_threshold',
      confidence: best?.score ?? 0,
      reason: '未在页面中找到置信度足够的替代定位器',
    }
  }
  const patchedTarget = best.candidate.selector
  const patchedSource = input.source ? input.source.split(input.brokenTarget).join(patchedTarget) : undefined
  return {
    healed: true,
    strategy: best.strategy,
    confidence: best.score,
    patchedTarget,
    ...(patchedSource !== undefined ? { patchedSource } : {}),
    reason: `通过 ${best.strategy} 定位到新选择器 ${patchedTarget}`,
  }
}

function healAppLocator(input: SelfHealInput): SelfHealResult {
  if (isRealServerOrLogicError(input.errorText)) {
    return {
      healed: false,
      strategy: 'reject_real_bug',
      confidence: 0,
      reason: '属于服务端或应用崩溃异常，非控件定位器漂移',
    }
  }
  const nodes = (input.uiTreeCandidates ?? []).filter((n) => n.enabled !== false)
  if (nodes.length === 0) {
    return { healed: false, strategy: 'no_uitree_candidates', confidence: 0, reason: '当前 Android 控件树中无可用节点' }
  }
  const intent = input.intent ?? {}
  const idTail = (rid: string | undefined): string => {
    if (!rid) return ''
    const idx = rid.lastIndexOf('/')
    return norm(idx >= 0 ? rid.slice(idx + 1) : rid)
  }
  const brokenTail = idTail(intent.resourceId ?? input.brokenTarget)
  let best: { locator: string; score: number; strategy: string } | null = null

  for (const node of nodes) {
    let score = 0
    let strategy = ''
    let locator = ''
    if (intent.contentDesc && node.contentDesc && normText(intent.contentDesc) === normText(node.contentDesc)) {
      score = 0.94
      strategy = 'app_content_desc_match'
      locator = `~${node.contentDesc}`
    } else if (intent.text && node.text && normText(intent.text) === normText(node.text)) {
      const classBonus =
        intent.className && node.className && norm(intent.className) === norm(node.className) ? 0.05 : 0
      const clickBonus = node.clickable ? 0.04 : 0
      score = 0.82 + classBonus + clickBonus
      strategy = 'app_text_semantic_match'
      locator = node.resourceId ? `id=${node.resourceId}` : `android=new UiSelector().text("${node.text}")`
    } else if (brokenTail && node.resourceId) {
      const candTail = idTail(node.resourceId)
      if (candTail && (candTail.includes(brokenTail) || brokenTail.includes(candTail))) {
        const classMatch = !intent.className || !node.className || norm(intent.className) === norm(node.className)
        if (classMatch) {
          score = 0.8
          strategy = 'app_resource_id_suffix_match'
          locator = `id=${node.resourceId}`
        }
      }
    }
    if (score > (best?.score ?? 0)) {
      best = { locator, score, strategy }
    }
  }

  if (!best || best.score < 0.75) {
    return {
      healed: false,
      strategy: 'below_threshold',
      confidence: best?.score ?? 0,
      reason: '控件树中未找到可替代的语义控件',
    }
  }
  const patchedSource = input.source ? input.source.split(input.brokenTarget).join(best.locator) : undefined
  return {
    healed: true,
    strategy: best.strategy,
    confidence: best.score,
    patchedTarget: best.locator,
    ...(patchedSource !== undefined ? { patchedSource } : {}),
    reason: `通过 ${best.strategy} 定位到新控件 ${best.locator}`,
  }
}

function healApiContract(input: SelfHealInput): SelfHealResult {
  const ctx = input.apiContext ?? {}
  if (isRealServerOrLogicError(input.errorText, ctx.statusCode)) {
    return {
      healed: false,
      strategy: 'reject_real_bug',
      confidence: 0,
      reason: '属于接口 5xx 故障或业务数值错误，不应自愈改写断言',
    }
  }
  const broken = input.brokenTarget.trim()

  // 1. 路径版本升级或小幅路径迁移（如 /api/v1/orders -> /api/v2/orders）
  if (broken.startsWith('/') && Array.isArray(ctx.availablePaths) && ctx.availablePaths.length > 0) {
    const stripVer = (p: string) =>
      p
        .replace(/\/v\d+(?=\/|$)/gi, '')
        .replace(/\/+$/, '')
        .toLowerCase()
    const targetCore = stripVer(broken)
    const matchedPath = ctx.availablePaths.find((p) => stripVer(p) === targetCore && p !== broken)
    if (matchedPath) {
      return {
        healed: true,
        strategy: 'api_path_version_migration',
        confidence: 0.93,
        patchedTarget: matchedPath,
        ...(input.source ? { patchedSource: input.source.split(broken).join(matchedPath) } : {}),
        reason: `契约路径已迁移为 ${matchedPath}`,
      }
    }
  }

  // 2. JSONPath 字段重命名或外层信封包裹（如 $.userName -> $.user_name 或 $.items -> $.data.items）
  if (broken.startsWith('$.') && Array.isArray(ctx.responseKeys) && ctx.responseKeys.length > 0) {
    const rawKey = broken.slice(2)
    const lastSeg = rawKey.split('.').pop() ?? rawKey
    // 2a. 外层信封包裹（如 $.items -> $.data.items）
    if (ctx.wrappedPrefix) {
      const wrapped = `${ctx.wrappedPrefix}.${rawKey}`
      if (ctx.responseKeys.includes(wrapped)) {
        const patchedTarget = `$.${wrapped}`
        return {
          healed: true,
          strategy: 'api_envelope_wrap',
          confidence: 0.91,
          patchedTarget,
          ...(input.source ? { patchedSource: input.source.split(broken).join(patchedTarget) } : {}),
          reason: `响应已统一包裹在 ${ctx.wrappedPrefix} 下，更新路径为 ${patchedTarget}`,
        }
      }
    }
    // 2b. 同义/命名风格变更（camelCase <-> snake_case）
    const normalizedLast = norm(lastSeg)
    const matchedKey = ctx.responseKeys.find((k) => {
      const candLast = k.split('.').pop() ?? k
      return norm(candLast) === normalizedLast && `$.${k}` !== broken
    })
    if (matchedKey) {
      const patchedTarget = `$.${matchedKey}`
      return {
        healed: true,
        strategy: 'api_field_case_rename',
        confidence: 0.88,
        patchedTarget,
        ...(input.source ? { patchedSource: input.source.split(broken).join(patchedTarget) } : {}),
        reason: `契约字段命名已调整为 ${patchedTarget}`,
      }
    }
  }

  return {
    healed: false,
    strategy: 'unmatched_contract_change',
    confidence: 0,
    reason: '无法从契约快照中确定唯一等价路径或字段',
  }
}

export function healFailureCandidate(input: SelfHealInput): SelfHealResult {
  if (input.kind === 'web') return healWebLocator(input)
  if (input.kind === 'app') return healAppLocator(input)
  return healApiContract(input)
}
