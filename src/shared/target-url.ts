/**
 * 被测目标地址校验与工作区白名单防绕过校验。
 *
 * 1. 默认仅放行本机回环地址（127.0.0.1 / localhost / ::1）；
 * 2. 支持工作区级 L3 白名单（域名、CIDR 网段、Web 第三方依赖域）；
 * 3. 粒度约束：IPv4 默认不宽于 /24（/16–/23 需强二次确认），IPv6 不宽于 /64，禁止通配顶级域或公共后缀；
 * 4. 防绕过：同步校验域名规则与真实解析 IP / 重定向最终目的地。
 */

export const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '::1', '[::1]'])

export type AllowlistEntryKind = 'domain' | 'cidr' | 'web_third_party'

export interface AllowlistRuleInput {
  kind: AllowlistEntryKind
  pattern: string
  allowSlash16Confirmed?: boolean
}

export interface TargetUrlCheck {
  ok: boolean
  /** 校验失败时的中文行内提示；ok 为 true 时为空字符串。 */
  message: string
  /** 是否因白名单拦截（供前端展示「跳转设置白名单」直达按钮）。 */
  allowlistBlocked?: boolean
  /** 是否需要 /16 强二次确认。 */
  requireStrongConfirm?: boolean
}

const PUBLIC_SUFFIX_ONLY = new Set([
  'com',
  'cn',
  'net',
  'org',
  'io',
  'gov',
  'edu',
  'co',
  'me',
  'app',
  'dev',
  'ai',
  'vip',
  'xyz',
  'top',
  'com.cn',
  'net.cn',
  'org.cn',
  'gov.cn',
  'edu.cn',
  'co.uk',
  'co.jp',
  'com.hk',
  'com.tw',
])

function normalizeHost(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/^\[|\]$/g, '')
}

export function ipv4ToInt(ip: string): number | null {
  const parts = ip.split('.')
  if (parts.length !== 4) return null
  let out = 0
  for (const p of parts) {
    if (!/^\d{1,3}$/.test(p)) return null
    const n = Number(p)
    if (n < 0 || n > 255) return null
    out = (out << 8) | n
  }
  return out >>> 0
}

function expandIpv6(ip: string): bigint | null {
  let clean = normalizeHost(ip)
  if (!clean.includes(':')) return null
  // 兼容 ::ffff:127.0.0.1 等 IPv4-mapped IPv6 混合形式
  const lastColon = clean.lastIndexOf(':')
  const tail = clean.slice(lastColon + 1)
  if (tail.includes('.')) {
    const v4Int = ipv4ToInt(tail)
    if (v4Int === null) return null
    const hi = ((v4Int >>> 16) & 0xffff).toString(16)
    const lo = (v4Int & 0xffff).toString(16)
    clean = `${clean.slice(0, lastColon)}:${hi}:${lo}`
  }
  const halves = clean.split('::')
  if (halves.length > 2) return null
  const left = halves[0] ? halves[0].split(':').filter(Boolean) : []
  const right = halves[1] ? halves[1].split(':').filter(Boolean) : []
  const missing = 8 - (left.length + right.length)
  if (halves.length === 1 && left.length !== 8) return null
  if (halves.length === 2 && missing < 0) return null
  const groups = [...left, ...Array(Math.max(0, missing)).fill('0'), ...right]
  if (groups.length !== 8) return null
  let val = 0n
  for (const g of groups) {
    if (!/^[0-9a-f]{1,4}$/i.test(g)) return null
    val = (val << 16n) | BigInt(parseInt(g, 16))
  }
  return val
}

const PRIVATE_OR_RESERVED_IPV4_CIDRS = [
  '0.0.0.0/8',
  '10.0.0.0/8',
  '100.64.0.0/10',
  '127.0.0.0/8',
  '169.254.0.0/16',
  '172.16.0.0/12',
  '192.0.0.0/24',
  '192.0.2.0/24',
  '192.168.0.0/16',
  '198.18.0.0/15',
  '198.51.100.0/24',
  '203.0.113.0/24',
  '224.0.0.0/4',
  '240.0.0.0/4',
]

const PRIVATE_OR_RESERVED_IPV6_CIDRS = ['::/128', '::1/128', 'fc00::/7', 'fe80::/10', 'ff00::/8']

export function isPrivateOrReservedIp(ip: string): boolean {
  const clean = normalizeHost(ip)
  if (ipv4ToInt(clean) !== null) {
    return PRIVATE_OR_RESERVED_IPV4_CIDRS.some((cidr) => matchIpv4Cidr(clean, cidr))
  }
  const v6 = expandIpv6(clean)
  if (v6 !== null) {
    // 提取 ::ffff:0:0/96 映射的低 32 位 IPv4 检查
    if (matchIpv6Cidr(clean, '::ffff:0:0/96')) {
      const low32 = Number(v6 & 0xffffffffn)
      const mappedV4 = `${(low32 >>> 24) & 255}.${(low32 >>> 16) & 255}.${(low32 >>> 8) & 255}.${low32 & 255}`
      return PRIVATE_OR_RESERVED_IPV4_CIDRS.some((cidr) => matchIpv4Cidr(mappedV4, cidr))
    }
    return PRIVATE_OR_RESERVED_IPV6_CIDRS.some((cidr) => matchIpv6Cidr(clean, cidr))
  }
  return false
}

export function isLoopbackIp(ip: string): boolean {
  const clean = normalizeHost(ip)
  if (clean === '::1' || clean === 'localhost') return true
  const v4 = ipv4ToInt(clean)
  if (v4 !== null) {
    return v4 >>> 24 === 127
  }
  return false
}

function matchIpv4Cidr(ip: string, cidr: string): boolean {
  const [net, prefixStr] = cidr.split('/')
  const prefix = Number(prefixStr)
  const ipInt = ipv4ToInt(ip)
  const netInt = ipv4ToInt(net)
  if (ipInt === null || netInt === null || !Number.isInteger(prefix) || prefix < 0 || prefix > 32) return false
  if (prefix === 0) return true
  const mask = (~0 << (32 - prefix)) >>> 0
  return (ipInt & mask) === (netInt & mask)
}

function matchIpv6Cidr(ip: string, cidr: string): boolean {
  const [net, prefixStr] = cidr.split('/')
  const prefix = Number(prefixStr)
  const ipVal = expandIpv6(ip)
  const netVal = expandIpv6(net)
  if (ipVal === null || netVal === null || !Number.isInteger(prefix) || prefix < 0 || prefix > 128) return false
  const shift = BigInt(128 - prefix)
  return ipVal >> shift === netVal >> shift
}

function matchDomainPattern(hostname: string, pattern: string): boolean {
  const host = normalizeHost(hostname)
  const pat = normalizeHost(pattern)
  if (!host || !pat) return false
  if (pat.startsWith('*.')) {
    const suffix = pat.slice(2)
    return host === suffix || host.endsWith(`.${suffix}`)
  }
  return host === pat
}

/** 校验白名单条目本身是否符合 L3 安全粒度要求。 */
export function validateAllowlistPattern(
  kind: AllowlistEntryKind,
  rawPattern: string,
  allowSlash16Confirmed = false,
): TargetUrlCheck {
  const pattern = (rawPattern ?? '').trim().toLowerCase()
  if (!pattern) return { ok: false, message: '白名单匹配规则不能为空' }

  if (kind === 'cidr') {
    const parts = pattern.split('/')
    if (parts.length !== 2) return { ok: false, message: 'CIDR 格式不正确，例如 10.20.30.0/24 或 fd00::/64' }
    const [addr, prefixStr] = parts
    const prefix = Number(prefixStr)
    if (!Number.isInteger(prefix)) return { ok: false, message: 'CIDR 掩码位数必须为整数' }
    if (ipv4ToInt(addr) !== null) {
      if (prefix < 16 || prefix > 32) {
        return { ok: false, message: 'IPv4 网段掩码范围仅允许 /16 至 /32（禁止 /8 等超宽网段）' }
      }
      if (prefix < 24 && !allowSlash16Confirmed) {
        return {
          ok: false,
          requireStrongConfirm: true,
          message: `登记 /${prefix} 企业内网宽网段（宽于 /24）须经强二次确认`,
        }
      }
      return { ok: true, message: '' }
    }
    if (expandIpv6(addr) !== null) {
      if (prefix < 64 || prefix > 128) {
        return { ok: false, message: 'IPv6 网段掩码范围仅允许 /64 至 /128（不得宽于 /64）' }
      }
      return { ok: true, message: '' }
    }
    return { ok: false, message: 'CIDR IP 地址格式不正确' }
  }

  // domain / web_third_party
  if (pattern.includes('://') || pattern.includes('/')) {
    return { ok: false, message: '域名规则请勿包含协议头或路径，例如 api.test.internal 或 *.test.internal' }
  }
  const bare = pattern.startsWith('*.') ? pattern.slice(2) : pattern
  if (!bare || bare.includes('*')) {
    return { ok: false, message: '仅支持前缀通配（如 *.test.internal），禁止中间或多重通配符' }
  }
  if (PUBLIC_SUFFIX_ONLY.has(bare) || (!bare.includes('.') && bare !== 'localhost')) {
    return { ok: false, message: `禁止登记顶级域或公共后缀通配规则（${pattern}）` }
  }
  return { ok: true, message: '' }
}

/** 判断主机名（或 IP 字面量）是否命中回环或白名单。 */
export function isHostInAllowlist(hostname: string, allowlist: AllowlistRuleInput[] = []): boolean {
  const host = normalizeHost(hostname)
  if (LOOPBACK_HOSTS.has(host) || isLoopbackIp(host)) return true
  for (const rule of allowlist) {
    if (rule.kind === 'cidr') {
      if (ipv4ToInt(host) !== null && matchIpv4Cidr(host, rule.pattern)) return true
      if (expandIpv6(host) !== null && matchIpv6Cidr(host, rule.pattern)) return true
    } else if (matchDomainPattern(host, rule.pattern)) {
      return true
    }
  }
  return false
}

/** 判断解析后的实际 IP 是否命中显式 CIDR 或允许公网域名解析（严禁域名规则自动放行私网/保留 IP）。 */
export function isResolvedIpAllowed(ip: string, allowlist: AllowlistRuleInput[] = []): boolean {
  const clean = normalizeHost(ip)
  for (const rule of allowlist) {
    if (rule.kind === 'cidr') {
      if (ipv4ToInt(clean) !== null && matchIpv4Cidr(clean, rule.pattern)) return true
      if (expandIpv6(clean) !== null && matchIpv6Cidr(clean, rule.pattern)) return true
    }
  }
  if (isPrivateOrReservedIp(clean)) {
    return false
  }
  for (const rule of allowlist) {
    if (rule.kind === 'domain' || rule.kind === 'web_third_party') {
      return true
    }
  }
  return false
}

/** 同步校验目标地址：空值、无法解析、非 http(s) 协议与非回环/白名单主机均返回中文提示。 */
export function checkTargetUrl(rawUrl: string, allowlist: AllowlistRuleInput[] = []): TargetUrlCheck {
  const value = (rawUrl ?? '').trim()
  if (!value) return { ok: false, message: '请填写请求基础地址 base_url' }
  let url: URL
  try {
    url = new URL(value)
  } catch {
    return { ok: false, message: '请求基础地址格式不正确，请填写完整的 http(s) 地址' }
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    return { ok: false, message: '请求基础地址仅支持 http/https 协议' }
  }
  if (!isHostInAllowlist(url.hostname, allowlist)) {
    return {
      ok: false,
      allowlistBlocked: true,
      message: `目标地址（${url.hostname}）未在当前工作区安全白名单中，请前往「系统设置 → 安全白名单」登记后再试`,
    }
  }
  return { ok: true, message: '' }
}

/** 网络协议接入（A6）允许的地址协议：HTTP 与 WebSocket/MQTT 及原始 TCP/TLS。 */
export const NETWORK_URL_PROTOCOLS = ['http:', 'https:', 'ws:', 'wss:', 'mqtt:', 'mqtts:', 'tcp:', 'tls:'] as const

/** 校验多协议目标地址（供测试环境 baseUrl 与 WebSocket/MQTT 调试使用），同样遵循回环/白名单规则。 */
export function checkNetworkTargetUrl(
  rawUrl: string,
  allowlist: AllowlistRuleInput[] = [],
  protocols: readonly string[] = NETWORK_URL_PROTOCOLS,
): TargetUrlCheck {
  const value = (rawUrl ?? '').trim()
  if (!value) return { ok: false, message: '请填写服务地址 base_url' }
  let url: URL
  try {
    url = new URL(value)
  } catch {
    return {
      ok: false,
      message: `服务地址格式不正确，请填写完整的 ${protocols.map((p) => p.replace(':', '')).join('/')} 地址`,
    }
  }
  if (!protocols.includes(url.protocol)) {
    return { ok: false, message: `服务地址仅支持 ${protocols.map((p) => p.replace(':', '')).join('/')} 协议` }
  }
  if (!isHostInAllowlist(url.hostname, allowlist)) {
    return {
      ok: false,
      allowlistBlocked: true,
      message: `目标地址（${url.hostname}）未在当前工作区安全白名单中，请前往「系统设置 → 安全白名单」登记后再试`,
    }
  }
  return { ok: true, message: '' }
}
