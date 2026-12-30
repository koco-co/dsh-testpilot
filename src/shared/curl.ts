/**
 * 纯 TypeScript 无依赖 cURL 命令解析与生成工具（Host 与 Web Client 共用）。
 * 支持多行 `\` 续行、单引号/双引号/$'...' 转义、-X/-H/-d/--data-raw/--data-binary/--data-urlencode/-u/-b 等常见参数，
 * 以及多条 cURL 命令批量解析。
 */

export interface ParsedCurlCommand {
  method: string
  url: string
  path: string
  queryParams: Array<{ name: string; value: string }>
  headers: Record<string, string>
  body: string
  contentType?: string
}

/** 将 shell 命令行按空白与引号拆分为 token 数组（支持反斜杠续行与转义）。 */
function tokenizeShellArgs(raw: string): string[] {
  const normalized = raw.replace(/\\\r?\n/g, ' ').trim()
  const tokens: string[] = []
  let cur = ''
  let inToken = false
  let quote: '' | "'" | '"' | '$' = ''
  for (let i = 0; i < normalized.length; i += 1) {
    const ch = normalized[i]
    if (quote === "'") {
      if (ch === "'") quote = ''
      else cur += ch
      continue
    }
    if (quote === '$') {
      if (ch === "'") {
        quote = ''
      } else if (ch === '\\' && i + 1 < normalized.length) {
        const next = normalized[i + 1]
        i += 1
        if (next === 'n') cur += '\n'
        else if (next === 'r') cur += '\r'
        else if (next === 't') cur += '\t'
        else cur += next
      } else {
        cur += ch
      }
      continue
    }
    if (quote === '"') {
      if (ch === '"') {
        quote = ''
      } else if (ch === '\\' && i + 1 < normalized.length) {
        const next = normalized[i + 1]
        if (next === '"' || next === '\\' || next === '$' || next === '`') {
          cur += next
          i += 1
        } else {
          cur += ch
        }
      } else {
        cur += ch
      }
      continue
    }
    if (/\s/.test(ch)) {
      if (inToken) {
        tokens.push(cur)
        cur = ''
        inToken = false
      }
      continue
    }
    inToken = true
    if (ch === '$' && normalized[i + 1] === "'") {
      quote = '$'
      i += 1
      continue
    }
    if (ch === "'" || ch === '"') {
      quote = ch
      continue
    }
    if (ch === '\\' && i + 1 < normalized.length) {
      cur += normalized[i + 1]
      i += 1
      continue
    }
    cur += ch
  }
  if (inToken) tokens.push(cur)
  return tokens
}

export function isCurlCommand(content: string): boolean {
  const trimmed = content.trim()
  if (!trimmed || trimmed.startsWith('{') || trimmed.startsWith('openapi:') || trimmed.startsWith('swagger:'))
    return false
  return /(?:^|\n)\s*curl(?:\s|$)/i.test(trimmed)
}

function splitCurlBlocks(content: string): string[] {
  const normalized = content.replace(/\\\r?\n/g, ' ')
  const lines = normalized.split(/\r?\n/)
  const blocks: string[] = []
  let current = ''
  for (const line of lines) {
    const trimmed = line.trim()
    if (!trimmed) continue
    if (/^curl(?:\s|$)/i.test(trimmed)) {
      if (current) blocks.push(current)
      current = trimmed
    } else if (current) {
      current += ' ' + trimmed
    }
  }
  if (current) blocks.push(current)
  return blocks
}

function parseSingleCurl(command: string): ParsedCurlCommand | null {
  const tokens = tokenizeShellArgs(command)
  if (tokens.length === 0) return null
  const startIdx = tokens[0].toLowerCase() === 'curl' ? 1 : 0
  let method = ''
  let rawUrl = ''
  const headers: Record<string, string> = {}
  const dataParts: string[] = []
  let isUrlEncoded = false

  const takeValue = (idx: number, prefixLen = 0): { val: string; nextIdx: number } => {
    const tok = tokens[idx]
    if (prefixLen > 0 && tok.length > prefixLen) {
      return { val: tok.slice(prefixLen), nextIdx: idx }
    }
    return { val: tokens[idx + 1] ?? '', nextIdx: idx + 1 }
  }

  for (let i = startIdx; i < tokens.length; i += 1) {
    const tok = tokens[i]
    if (tok === '-X' || tok === '--request' || tok.startsWith('-X')) {
      const { val, nextIdx } = tok.startsWith('-X') && tok.length > 2 ? takeValue(i, 2) : takeValue(i)
      method = val.trim().toUpperCase()
      i = nextIdx
      continue
    }
    if (tok === '-H' || tok === '--header') {
      const { val, nextIdx } = takeValue(i)
      i = nextIdx
      const colon = val.indexOf(':')
      if (colon > 0) {
        const key = val.slice(0, colon).trim()
        const value = val.slice(colon + 1).trim()
        if (key) headers[key] = value
      }
      continue
    }
    if (tok === '-b' || tok === '--cookie') {
      const { val, nextIdx } = takeValue(i)
      i = nextIdx
      if (val) headers['Cookie'] = val
      continue
    }
    if (tok === '-u' || tok === '--user') {
      const { val, nextIdx } = takeValue(i)
      i = nextIdx
      if (val && typeof btoa === 'function') {
        headers['Authorization'] = `Basic ${btoa(val)}`
      }
      continue
    }
    if (
      tok === '-d' ||
      tok === '--data' ||
      tok === '--data-raw' ||
      tok === '--data-binary' ||
      tok === '--data-urlencode'
    ) {
      const { val, nextIdx } = takeValue(i)
      i = nextIdx
      if (tok === '--data-urlencode') isUrlEncoded = true
      dataParts.push(val)
      continue
    }
    if (tok === '--url') {
      const { val, nextIdx } = takeValue(i)
      i = nextIdx
      rawUrl = val
      continue
    }
    if (tok === '-I' || tok === '--head') {
      method = 'HEAD'
      continue
    }
    if (tok === '-G' || tok === '--get') {
      method = 'GET'
      continue
    }
    if (tok.startsWith('-')) {
      // 跳过常见带参数选项的值，避免把参数值误认为 URL
      if (
        [
          '-A',
          '--user-agent',
          '-e',
          '--referer',
          '-o',
          '--output',
          '-m',
          '--max-time',
          '--connect-timeout',
          '-F',
          '--form',
        ].includes(tok)
      ) {
        i += 1
      }
      continue
    }
    if (!rawUrl && (/^https?:\/\//i.test(tok) || tok.startsWith('/') || tok.includes('.'))) {
      rawUrl = tok
    }
  }

  if (!rawUrl) return null
  const body = dataParts.join('&')
  if (!method) method = body ? 'POST' : 'GET'

  let path: string
  const queryParams: Array<{ name: string; value: string }> = []
  try {
    const withBase = /^https?:\/\//i.test(rawUrl)
      ? rawUrl
      : `http://placeholder${rawUrl.startsWith('/') ? '' : '/'}${rawUrl}`
    const parsed = new URL(withBase)
    path = decodeURIComponent(parsed.pathname) || '/'
    parsed.searchParams.forEach((value, name) => {
      queryParams.push({ name, value })
    })
  } catch {
    const qIdx = rawUrl.indexOf('?')
    path = qIdx >= 0 ? rawUrl.slice(0, qIdx) : rawUrl
    if (!path.startsWith('/')) path = `/${path}`
  }

  const ctHeader = Object.entries(headers).find(([k]) => k.toLowerCase() === 'content-type')?.[1]
  const contentType = ctHeader || (isUrlEncoded ? 'application/x-www-form-urlencoded' : undefined)

  return { method, url: rawUrl, path, queryParams, headers, body, contentType }
}

export function parseCurlCommands(content: string): ParsedCurlCommand[] {
  const blocks = splitCurlBlocks(content)
  const out: ParsedCurlCommand[] = []
  for (const block of blocks) {
    const parsed = parseSingleCurl(block)
    if (parsed) out.push(parsed)
  }
  return out
}

function shellEscapeSingle(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`
}

export function buildCurlCommand(input: {
  method: string
  url: string
  headers?: Record<string, string>
  body?: string
}): string {
  const method = (input.method || 'GET').toUpperCase()
  const parts: string[] = [`curl -X ${method} ${shellEscapeSingle(input.url)}`]
  for (const [key, val] of Object.entries(input.headers ?? {})) {
    if (!key.trim()) continue
    parts.push(`  -H ${shellEscapeSingle(`${key}: ${val}`)}`)
  }
  const body = (input.body ?? '').trim()
  if (body && method !== 'GET' && method !== 'HEAD') {
    parts.push(`  -d ${shellEscapeSingle(body)}`)
  }
  return parts.join(' \\\n')
}
