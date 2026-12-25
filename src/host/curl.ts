/**
 * Host 侧 cURL 导入适配器：
 * 复用 src/shared/curl.ts 解析单条或多条 cURL 命令，转换为 ImportResult 并对敏感请求头做占位符脱敏。
 */
import type { ImportResult, ImportedInterface, ImportedParam } from './openapi.js'
import { parseCurlCommands } from '../shared/curl.js'

const SENSITIVE_HEADER_KEYS = new Set([
  'authorization',
  'proxy-authorization',
  'cookie',
  'token',
  'x-auth-token',
  'x-api-key',
  'api-key',
  'apikey',
])

const METHODS = new Set(['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'])

function headerPlaceholder(key: string, value: string): string {
  const lower = key.toLowerCase()
  if (lower === 'authorization' || lower === 'proxy-authorization') {
    return /^basic\b/i.test(value) ? 'Basic {{TP_BASIC_AUTH}}' : 'Bearer {{TP_TOKEN}}'
  }
  if (lower === 'cookie') return '{{TP_COOKIE}}'
  if (lower.includes('api-key') || lower === 'apikey') return '{{TP_API_KEY}}'
  return '{{TP_TOKEN}}'
}

function sanitizeHeaders(raw: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {}
  for (const [key, value] of Object.entries(raw)) {
    const k = key.trim()
    if (!k) continue
    out[k] = SENSITIVE_HEADER_KEYS.has(k.toLowerCase()) ? headerPlaceholder(k, value) : value.slice(0, 2000)
  }
  return out
}

export function parseCurlImport(content: string, meta?: { fileName?: string }): ImportResult {
  const parsed = parseCurlCommands(content)
  if (parsed.length === 0) {
    throw new Error('未能识别有效的 cURL 命令（需包含 curl 与请求 URL）')
  }
  if (parsed.length > 200) {
    throw new Error('单次导入的 cURL 命令超过 200 条，请分批导入')
  }

  const interfaces: ImportedInterface[] = []
  let skipped = 0
  for (const cmd of parsed) {
    const method = cmd.method.toUpperCase()
    if (!METHODS.has(method)) {
      skipped += 1
      continue
    }
    const params: ImportedParam[] = cmd.queryParams.map((q) => ({ name: q.name, in: 'query' as const, type: 'string' }))
    if (cmd.body.trim().startsWith('{')) {
      try {
        const obj = JSON.parse(cmd.body) as Record<string, unknown>
        if (obj && typeof obj === 'object' && !Array.isArray(obj)) {
          for (const key of Object.keys(obj).slice(0, 100)) {
            params.push({ name: key, in: 'body' as const })
          }
        }
      } catch {
        // 非 JSON 请求体保持原始字符串
      }
    }
    interfaces.push({
      name: `${method} ${cmd.path}`,
      method: method as ImportedInterface['method'],
      path: cmd.path,
      module: 'cURL',
      summary: `通过 cURL 导入：${cmd.url}`.slice(0, 500),
      params,
      responseFields: [],
      headers: sanitizeHeaders(cmd.headers),
      contentType: cmd.contentType,
      body: cmd.body,
      docSource: { title: meta?.fileName || 'cURL 导入', version: 'curl', fileName: meta?.fileName || undefined },
    })
  }

  if (interfaces.length === 0) {
    throw new Error('cURL 命令中的 HTTP 方法不受支持')
  }

  return {
    title: meta?.fileName || 'cURL 导入',
    version: 'curl',
    interfaces,
    skipped,
  }
}
