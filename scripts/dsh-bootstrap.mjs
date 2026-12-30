/**
 * DSH 0.4.0+ 宿主 Cookie 引导与 TestPilot `/tp/api/bootstrap` 共用辅助。
 *
 * - 真实 DSH 0.4.0-rc.1 宿主：先请求 `/?token=<webToken>` 换取 `dsh-auth-*` Cookie，再调用 `/tp/api/bootstrap`；
 * - 旧版 DSH 0.2.x 或本地假 HTTP 宿主（无 webToken）：跳过 Cookie 交换，直接请求 `/tp/api/bootstrap`。
 */
import fs from 'node:fs'

export function resolveHostWebToken({ explicit = '', hostLog = '/tmp/tp-audit/host-7801.log' } = {}) {
  const direct = String(explicit || process.env.TP_AUDIT_TOKEN || '').trim()
  if (direct) return direct
  try {
    const log = fs.readFileSync(hostLog, 'utf8')
    const hits = [...log.matchAll(/token=([A-Za-z0-9_-]+)/g)]
    if (hits.length) return hits[hits.length - 1][1]
  } catch {
    /* 日志不存在时返回空串，兼容假宿主直连 */
  }
  return ''
}

export async function ensureDshCookie(base, webToken) {
  const cleanBase = String(base || '').replace(/\/$/, '')
  const token = String(webToken || '').trim()
  if (!token) return ''
  const target = new URL(cleanBase)
  target.searchParams.set('token', token)
  const res = await fetch(target.toString(), { redirect: 'manual' })
  const cookies = typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : []
  return cookies
    .map((c) => c.split(';')[0])
    .filter(Boolean)
    .join('; ')
}

export async function bootstrapTpApi(base, { webToken = '', cookie = '' } = {}) {
  const cleanBase = String(base || '').replace(/\/$/, '')
  const authCookie = cookie || (webToken ? await ensureDshCookie(cleanBase, webToken) : '')
  const res = await fetch(`${cleanBase}/tp/api/bootstrap`, {
    headers: {
      ...(authCookie ? { cookie: authCookie } : {}),
      'sec-fetch-site': 'same-origin',
      'sec-fetch-mode': 'cors',
      origin: cleanBase,
      referer: `${cleanBase}/`,
    },
  })
  const text = await res.text()
  let data
  try {
    data = JSON.parse(text)
  } catch {
    throw new Error(`GET /tp/api/bootstrap -> ${res.status}: ${text}`)
  }
  if (!res.ok || !data?.token) {
    throw new Error(`GET /tp/api/bootstrap -> ${res.status}: ${JSON.stringify(data)}`)
  }
  return {
    token: String(data.token),
    uiNonce: typeof data.uiNonce === 'string' ? data.uiNonce : '',
    cookie: authCookie,
  }
}

/**
 * 过滤 DSH 宿主首页插槽（如第三方皮肤修改 `conversation.hero.headline` DOM）在切入 TestPilot 卸载时
 * 触发的外部 React `removeChild` 噪声；仅当日志中明确出现 `conversation.hero.headline` 插槽崩溃时生效，
 * 避免掩盖 TestPilot 自身任何 DOM 异常。
 */
export function filterExternalHostConsoleErrors(errors) {
  const list = Array.isArray(errors) ? errors : []
  const hasHeroSlotCrash = list.some((text) =>
    /slot entry crashed in 'conversation\.hero\.headline'/.test(String(text)),
  )
  if (!hasHeroSlotCrash) return list
  return list.filter((text) => {
    const s = String(text)
    if (/slot entry crashed in 'conversation\.hero\.headline'/.test(s)) return false
    if (/NotFoundError: Failed to execute 'removeChild' on 'Node'/.test(s) && /commitDeletionEffectsOnFiber/.test(s))
      return false
    return true
  })
}
