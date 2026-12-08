export const SENSITIVE_HEADERS = new Set([
  'authorization',
  'proxy-authorization',
  'cookie',
  'set-cookie',
  'token',
  'x-api-key',
  'apikey',
  'x-qa-token',
  'x-auth-token',
  'x-access-token',
  'x-refresh-token',
  'x-csrf-token',
  'x-xsrf-token',
])

const SENSITIVE_FIELD_NAMES = new Set([
  'password',
  'passwd',
  'pwd',
  'passcode',
  'new_password',
  'newpassword',
  'old_password',
  'oldpassword',
  'current_password',
  'currentpassword',
  'confirm_password',
  'confirmpassword',
  'token',
  'access_token',
  'accesstoken',
  'refresh_token',
  'refreshtoken',
  'id_token',
  'idtoken',
  'auth_token',
  'authtoken',
  'csrf_token',
  'csrftoken',
  'jwt',
  'secret',
  'client_secret',
  'clientsecret',
  'api_key',
  'apikey',
  'private_key',
  'privatekey',
  'authorization',
  'cookie',
  'set-cookie',
  'session_id',
  'sessionid',
])

const JWT_RE = /\beyJ[A-Za-z0-9_-]{6,}\.[A-Za-z0-9_-]{6,}\.[A-Za-z0-9_-]{6,}\b/g
const AUTH_SCHEME_RE = /\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{8,}\b/gi
const JSON_SENSITIVE_PAIR_RE =
  /("(?:password|passwd|pwd|passcode|new_?password|old_?password|current_?password|confirm_?password|token|access_?token|refresh_?token|id_?token|auth_?token|csrf_?token|jwt|secret|client_?secret|api_?key|private_?key|authorization|cookie|set-cookie|session_?id)"\s*:\s*)"(?:[^"\\]|\\.)*"/gi
const KV_SENSITIVE_PAIR_RE =
  /(\b(?:password|passwd|pwd|token|access_token|refresh_token|id_token|secret|client_secret|api_key|apikey|authorization)=)([^&\s"']+)/gi

export function isSensitiveFieldName(key: string): boolean {
  return SENSITIVE_FIELD_NAMES.has(key.trim().toLowerCase())
}

function redactInlinePatterns(text: string, secrets: string[]): string {
  let out = text
  for (const secret of secrets) {
    if (secret) out = out.split(secret).join('***')
  }
  out = out.replace(JWT_RE, '***')
  out = out.replace(AUTH_SCHEME_RE, '$1 ***')
  out = out.replace(JSON_SENSITIVE_PAIR_RE, '$1"***"')
  out = out.replace(KV_SENSITIVE_PAIR_RE, '$1***')
  return out
}

function redactJsonValue(value: unknown, secrets: string[]): unknown {
  if (typeof value === 'string') return redactInlinePatterns(value, secrets)
  if (Array.isArray(value)) return value.map((item) => redactJsonValue(item, secrets))
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (isSensitiveFieldName(k) && v !== null && v !== undefined && v !== '') {
        out[k] = typeof v === 'object' ? redactJsonValue(v, secrets) : '***'
      } else {
        out[k] = redactJsonValue(v, secrets)
      }
    }
    return out
  }
  return value
}

/** 对会话 ID 做保留首尾特征的脱敏，避免接口返回完整 sessionId。 */
export function redactSessionId(sessionId: string | null | undefined): string {
  const raw = typeof sessionId === 'string' ? sessionId.trim() : ''
  if (!raw) return ''
  if (raw.includes('****')) return raw
  if (raw.length <= 8) return '****'
  const prefix = raw.startsWith('session-') ? 'sess-' : `${raw.slice(0, 4)}-`
  const tail = raw.slice(-5)
  return `${prefix}****${tail}`
}

export function redactText(value: string | null | undefined, secrets: string[] = []): string | null {
  if (value === null || value === undefined) return null
  const trimmed = value.trim()
  if ((trimmed.startsWith('{') && trimmed.endsWith('}')) || (trimmed.startsWith('[') && trimmed.endsWith(']'))) {
    try {
      const parsed = JSON.parse(trimmed)
      return JSON.stringify(redactJsonValue(parsed, secrets))
    } catch {
      // Fall through to inline pattern redaction for truncated or non-strict JSON
    }
  }
  return redactInlinePatterns(value, secrets)
}

export function redactHeaders(headers: Record<string, string>, secrets: string[] = []): Record<string, string> {
  const out: Record<string, string> = {}
  for (const [key, value] of Object.entries(headers)) {
    out[key] = SENSITIVE_HEADERS.has(key.toLowerCase()) ? '***' : (redactText(value, secrets) ?? value)
  }
  return out
}

export function redactUnknown(value: unknown, secrets: string[] = []): unknown {
  if (typeof value === 'string') return redactText(value, secrets) ?? value
  if (value === null || value === undefined || typeof value !== 'object') return value
  return redactJsonValue(value, secrets)
}

export function redactExtracted(extracted: Record<string, string>, secrets: string[] = []): Record<string, string> {
  const out: Record<string, string> = {}
  for (const [key, value] of Object.entries(extracted)) {
    out[key] =
      isSensitiveFieldName(key) && value ? '***' : (redactText(value, secrets) ?? value)
  }
  return out
}
