/**
 * 接口执行器：fetch + 超时 + 13 种断言 + 变量提取。
 *
 * 安全红线：默认仅允许回环地址（127.0.0.1 / localhost / ::1），其余域名/CIDR 须通过工作区 L3 白名单与 DNS 重绑定校验。
 * 该执行器在 host 进程内运行（ADR-0014）；独立子进程 runner 覆盖 Web（Playwright）、APP（Appium）与节点流脚本沙箱。
 */

import Ajv from 'ajv'
import { readFile, stat } from 'node:fs/promises'
import { basename, extname } from 'node:path'
import type { Assertion, ExtractRule, FormField, RetryPolicy, RunStepAttempt } from '../shared/entities.js'
import { checkTargetUrl, type AllowlistRuleInput } from '../shared/target-url.js'
import { checkTargetUrlStrict } from './core/http.js'
import { describeHostError } from './errors.js'
import { toErrorMessage } from '../shared/utils.js'

export interface ExecRequest {
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE' | 'HEAD' | 'OPTIONS' | string
  url: string
  headers?: Record<string, string>
  body?: string | null
  /** 请求内容类型：application/json（默认）/ application/x-www-form-urlencoded / multipart/form-data。 */
  contentType?: string
  /** 表单字段定义（multipart / urlencoded）；文件字段的值取自请求体 JSON 中的本机绝对路径。 */
  formData?: FormField[]
  assertions?: Assertion[]
  extracts?: ExtractRule[]
  timeoutMs?: number
  allowlist?: AllowlistRuleInput[]
}

export interface AssertionOutcome {
  type: Assertion['type']
  ok: boolean
  expected: unknown
  actual: unknown
  message: string
}

export interface ExecOutcome {
  ok: boolean
  status: number | null
  ms: number
  responseHeaders: Record<string, string>
  /** 响应内容类型（原始头，可能含 charset）。 */
  responseContentType: string
  bodyPreview: string
  assertions: AssertionOutcome[]
  extracted: Record<string, string>
  error: string | null
  /** 主文案为中文兜底时保留的原始底层错误，供运行详情折叠查看（#133）。 */
  errorDetail: string | null
  /** 二进制响应（图片/视频/PDF 等）：字节内容供宿主保存为运行产物，文本断言只见占位说明。 */
  binary: { contentType: string; bytes: number; data: Uint8Array } | null
  /** 多协议（WebSocket/MQTT）执行事件日志（A6）。 */
  protocolLogs?: string[]
  /** MQTT 连接返回码（connack returnCode）。 */
  protocolCode?: number | null
  /** WebSocket 关闭码。 */
  closeCode?: number | null
}

const TIMEOUT_MS = 15_000
const MAX_BODY_CHARS = 2_000_000
const PREVIEW_CHARS = 20_000
/** 单个上传文件上限（multipart 文件字段）。 */
const MAX_UPLOAD_BYTES = 5 * 1024 * 1024
/** 二进制响应保留上限；超过只记录字节数，不写入运行产物。 */
const MAX_BINARY_KEEP = 5 * 1024 * 1024

const MIME_BY_EXT: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.pdf': 'application/pdf',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.txt': 'text/plain',
  '.json': 'application/json',
  '.zip': 'application/zip',
}

/** 判断响应是否应按二进制处理（避免把图片/视频当文本读坏）。 */
function isBinaryContentType(raw: string): boolean {
  const lower = raw.toLowerCase().split(';')[0].trim()
  if (!lower) return false
  if (/^text\//.test(lower)) return false
  if (lower === 'application/json' || lower.endsWith('+json')) return false
  if (lower === 'application/xml' || lower === 'text/xml' || lower.endsWith('+xml')) return false
  if (
    lower === 'application/x-www-form-urlencoded' ||
    lower === 'application/javascript' ||
    lower === 'application/ld+json'
  )
    return false
  return /^(image\/|video\/|audio\/|application\/(octet-stream|pdf|zip|gzip|x-tar|x-7z-compressed|vnd\.|msword|vnd\.|protobuf))/.test(
    lower,
  )
}

const hasHeader = (headers: Record<string, string>, name: string): boolean =>
  Object.keys(headers).some((key) => key.toLowerCase() === name)

const withoutHeader = (headers: Record<string, string>, name: string): Record<string, string> =>
  Object.fromEntries(Object.entries(headers).filter(([key]) => key.toLowerCase() !== name))

/** 把请求体 JSON 文本解析为对象；multipart / urlencoded 需要字段映射。 */
function parseFormBody(body: string | null | undefined): Record<string, unknown> {
  const trimmed = (body ?? '').trim()
  if (!trimmed) return {}
  let parsed: unknown
  try {
    parsed = JSON.parse(trimmed)
  } catch {
    throw new Error('multipart / urlencoded 请求体需要是 JSON 对象，例如 {"file":"/tmp/a.png","note":"hello"}')
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('multipart / urlencoded 请求体需要是 JSON 对象')
  }
  return parsed as Record<string, unknown>
}

/** 组装 multipart/form-data：文件字段值是本机绝对路径，文本字段值为字符串。 */
async function buildMultipartBody(spec: ExecRequest): Promise<FormData> {
  const fields = spec.formData ?? []
  const values = parseFormBody(spec.body)
  const used = new Set<string>()
  const form = new FormData()
  for (const field of fields) {
    used.add(field.name)
    const raw = values[field.name]
    if (field.type === 'file') {
      const filePath = typeof raw === 'string' ? raw.trim() : ''
      if (!filePath) {
        if (field.required) throw new Error(`文件字段「${field.name}」需要填写本机文件路径`)
        continue
      }
      const info = await stat(filePath).catch(() => null)
      if (!info || !info.isFile()) throw new Error(`文件字段「${field.name}」的路径不是有效文件：${filePath}`)
      if (info.size > MAX_UPLOAD_BYTES) {
        throw new Error(
          `文件字段「${field.name}」超过 ${MAX_UPLOAD_BYTES / 1024 / 1024}MB 上限（${Math.ceil(info.size / 1024)}KB）`,
        )
      }
      const data = await readFile(filePath)
      form.append(
        field.name,
        new Blob([data], { type: MIME_BY_EXT[extname(filePath).toLowerCase()] ?? 'application/octet-stream' }),
        basename(filePath),
      )
      continue
    }
    if (raw === undefined) {
      if (field.required) throw new Error(`表单字段「${field.name}」为必填`)
      continue
    }
    form.append(field.name, typeof raw === 'string' ? raw : JSON.stringify(raw))
  }
  // 未在字段定义中声明的键按文本字段补发，避免遗漏可选字段。
  for (const [name, raw] of Object.entries(values)) {
    if (used.has(name) || raw === undefined) continue
    form.append(name, typeof raw === 'string' ? raw : JSON.stringify(raw))
  }
  return form
}

export function assertUrlAllowed(rawUrl: string, allowlist: AllowlistRuleInput[] = []): URL {
  const check = checkTargetUrl(rawUrl, allowlist)
  if (!check.ok) throw new Error(check.message)
  return new URL(rawUrl.trim())
}

/** 极简 JSONPath 子集：$ 开头，支持 .prop 与 [index]。 */
export function evalJsonPath(root: unknown, path: string): unknown {
  if (path === '$') return root
  if (!path.startsWith('$')) throw new Error(`JSONPath 需以 $ 开头：${path}`)
  const tokens: Array<string | number> = []
  const re = /\.([A-Za-z0-9_$-]+)|\[(\d+)\]/g
  let consumed = 1
  let match: RegExpExecArray | null
  while ((match = re.exec(path)) !== null) {
    if (match.index !== consumed) throw new Error(`不支持的 JSONPath 写法：${path}`)
    consumed = match.index + match[0].length
    tokens.push(match[1] !== undefined ? match[1] : Number(match[2]))
  }
  if (consumed !== path.length) throw new Error(`不支持的 JSONPath 写法：${path}`)
  let current: unknown = root
  for (const token of tokens) {
    if (typeof token === 'number') {
      if (!Array.isArray(current)) return undefined
      current = current[token]
    } else {
      if (!current || typeof current !== 'object') return undefined
      current = (current as Record<string, unknown>)[token]
    }
  }
  return current
}

const preview = (value: unknown): string => {
  const text = typeof value === 'string' ? value : JSON.stringify(value)
  if (text === undefined) return 'undefined'
  return text.length > 300 ? `${text.slice(0, 300)}…` : text
}

const sharedAjv = new Ajv({ strict: false, allErrors: false })

function deepEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true
  if (typeof a !== typeof b || a === null || b === null) return false
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false
    return a.every((item, idx) => deepEqual(item, b[idx]))
  }
  if (typeof a === 'object' && typeof b === 'object') {
    const keysA = Object.keys(a as Record<string, unknown>)
    const keysB = Object.keys(b as Record<string, unknown>)
    if (keysA.length !== keysB.length) return false
    return keysA.every(
      (k) =>
        Object.prototype.hasOwnProperty.call(b, k) &&
        deepEqual((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]),
    )
  }
  return false
}

function getHeaderCaseInsensitive(headers: Record<string, string> | undefined, name: string): string | undefined {
  if (!headers) return undefined
  const needle = name.toLowerCase()
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() === needle) return v
  }
  return undefined
}

export function evaluateAssertions(
  assertions: Assertion[],
  input: {
    status: number
    ms: number
    bodyText: string
    bodyJson: unknown
    responseHeaders?: Record<string, string>
    protocolCode?: number | null
    closeCode?: number | null
  },
): AssertionOutcome[] {
  return assertions.map((assertion) => {
    const base = { type: assertion.type, expected: assertion.expected }
    try {
      switch (assertion.type) {
        case 'status': {
          const ok = input.status === Number(assertion.expected)
          return {
            ...base,
            ok,
            actual: input.status,
            message: ok ? `状态码 ${input.status}` : `期望 ${assertion.expected}，实际 ${input.status}`,
          }
        }
        case 'jsonpath': {
          if (!assertion.path) throw new Error('jsonpath 断言缺少 path')
          if (input.bodyJson === undefined) throw new Error('响应不是 JSON，无法做 jsonpath 断言')
          const actual = evalJsonPath(input.bodyJson, assertion.path)
          const ok = deepEqual(actual, assertion.expected)
          return {
            ...base,
            ok,
            actual,
            message: ok
              ? `${assertion.path} 匹配`
              : `${assertion.path} 期望 ${preview(assertion.expected)}，实际 ${preview(actual)}`,
          }
        }
        case 'not_equals': {
          if (!assertion.path) throw new Error('not_equals 断言缺少 path')
          if (input.bodyJson === undefined) throw new Error('响应不是 JSON，无法做 not_equals 断言')
          const actual = evalJsonPath(input.bodyJson, assertion.path)
          const ok = !deepEqual(actual, assertion.expected)
          return {
            ...base,
            ok,
            actual,
            message: ok
              ? `${assertion.path} 不等于 ${preview(assertion.expected)}`
              : `${assertion.path} 意外等于 ${preview(assertion.expected)}`,
          }
        }
        case 'exists': {
          if (!assertion.path) throw new Error('exists 断言缺少 path')
          if (input.bodyJson === undefined) throw new Error('响应不是 JSON，无法做 exists 断言')
          const actual = evalJsonPath(input.bodyJson, assertion.path)
          const wantExists = assertion.expected === undefined ? true : Boolean(assertion.expected)
          const doesExist = actual !== undefined && actual !== null
          const ok = doesExist === wantExists
          return {
            ...base,
            ok,
            actual: doesExist,
            message: ok
              ? `${assertion.path} ${wantExists ? '存在' : '不存在'}`
              : `${assertion.path} 期望${wantExists ? '存在' : '不存在'}，实际${doesExist ? '存在' : '不存在'}`,
          }
        }
        case 'gt':
        case 'lt':
        case 'gte':
        case 'lte': {
          if (!assertion.path) throw new Error(`${assertion.type} 断言缺少 path`)
          if (input.bodyJson === undefined) throw new Error(`响应不是 JSON，无法做 ${assertion.type} 断言`)
          const actual = evalJsonPath(input.bodyJson, assertion.path)
          const actualNum = typeof actual === 'number' ? actual : Number(actual)
          const expectedNum = Number(assertion.expected)
          if (!Number.isFinite(actualNum) || !Number.isFinite(expectedNum)) {
            return {
              ...base,
              ok: false,
              actual,
              message: `${assertion.path} 无法进行数值比较（实际 ${preview(actual)}）`,
            }
          }
          const ok =
            assertion.type === 'gt'
              ? actualNum > expectedNum
              : assertion.type === 'lt'
                ? actualNum < expectedNum
                : assertion.type === 'gte'
                  ? actualNum >= expectedNum
                  : actualNum <= expectedNum
          const op =
            assertion.type === 'gt' ? '>' : assertion.type === 'lt' ? '<' : assertion.type === 'gte' ? '≥' : '≤'
          return {
            ...base,
            ok,
            actual: actualNum,
            message: ok
              ? `${assertion.path} (${actualNum}) ${op} ${expectedNum}`
              : `${assertion.path} 实际 ${actualNum}，不满足 ${op} ${expectedNum}`,
          }
        }
        case 'header': {
          if (!assertion.path) throw new Error('header 断言缺少响应头名称（path）')
          const actual = getHeaderCaseInsensitive(input.responseHeaders, assertion.path)
          const expected = String(assertion.expected ?? '')
          const ok = actual !== undefined && (expected === '' ? true : actual.includes(expected))
          return {
            ...base,
            ok,
            actual: actual ?? null,
            message: ok
              ? `响应头 ${assertion.path} 匹配`
              : actual === undefined
                ? `缺少响应头 ${assertion.path}`
                : `响应头 ${assertion.path} 期望包含 ${expected}，实际 ${preview(actual)}`,
          }
        }
        case 'regex': {
          const pattern = String(assertion.expected ?? '')
          const re = new RegExp(pattern)
          const target =
            assertion.path && input.bodyJson !== undefined
              ? String(evalJsonPath(input.bodyJson, assertion.path) ?? '')
              : input.bodyText
          const ok = re.test(target)
          return {
            ...base,
            ok,
            actual: ok ? pattern : preview(target),
            message: ok ? `正则 /${pattern}/ 匹配` : `未匹配正则 /${pattern}/`,
          }
        }
        case 'contains': {
          const needle = String(assertion.expected)
          const ok = input.bodyText.includes(needle)
          return {
            ...base,
            ok,
            actual: ok ? needle : preview(input.bodyText),
            message: ok ? `响应包含 ${needle}` : `响应不包含 ${needle}`,
          }
        }
        case 'protocol_code': {
          const actual = input.protocolCode ?? null
          const expected = Number(assertion.expected)
          const ok = actual !== null && actual === expected
          return {
            ...base,
            ok,
            actual,
            message: ok ? `协议返回码 ${actual}` : `期望协议返回码 ${assertion.expected}，实际 ${actual ?? '无'}`,
          }
        }
        case 'close_code': {
          const actual = input.closeCode ?? null
          const expected = Number(assertion.expected)
          const ok = actual !== null && actual === expected
          return {
            ...base,
            ok,
            actual,
            message: ok ? `关闭码 ${actual}` : `期望关闭码 ${assertion.expected}，实际 ${actual ?? '无'}`,
          }
        }
        case 'max_ms': {
          const limit = Number(assertion.expected)
          const ok = input.ms <= limit
          return {
            ...base,
            ok,
            actual: Math.round(input.ms),
            message: ok ? `${Math.round(input.ms)}ms ≤ ${limit}ms` : `耗时 ${Math.round(input.ms)}ms 超过 ${limit}ms`,
          }
        }
        case 'schema': {
          if (input.bodyJson === undefined) throw new Error('响应不是 JSON，无法做 schema 断言')
          const rawSchema =
            typeof assertion.expected === 'string'
              ? (JSON.parse(assertion.expected) as object)
              : (assertion.expected as object)
          const targetPath = assertion.path?.trim()
          const target = targetPath && targetPath !== '$' ? evalJsonPath(input.bodyJson, targetPath) : input.bodyJson
          const validate = sharedAjv.compile(rawSchema)
          const ok = validate(target) === true
          const scopeLabel = targetPath && targetPath !== '$' ? `${targetPath} ` : ''
          return {
            ...base,
            ok,
            actual: ok
              ? 'valid'
              : (validate.errors ?? []).map((item) => `${item.instancePath || '/'} ${item.message}`).join('; '),
            message: ok
              ? `${scopeLabel}JSON Schema 校验通过`
              : `${scopeLabel}JSON Schema 不匹配：${(validate.errors ?? []).map((item) => `${item.instancePath || '/'} ${item.message}`).join('; ')}`,
          }
        }
      }
    } catch (error) {
      return { ...base, ok: false, actual: null, message: toErrorMessage(error) }
    }
    return { ...base, ok: false, actual: null, message: '未知断言类型' }
  })
}

export function applyExtracts(
  extracts: ExtractRule[],
  input: { bodyText: string; bodyJson: unknown; responseHeaders?: Record<string, string> },
): Record<string, string> {
  const out: Record<string, string> = {}
  for (const rule of extracts) {
    try {
      let value: unknown
      if (rule.from === 'jsonpath') {
        if (input.bodyJson === undefined) continue
        value = evalJsonPath(input.bodyJson, rule.expr)
      } else if (rule.from === 'header') {
        value = getHeaderCaseInsensitive(input.responseHeaders, rule.expr)
      } else {
        const match = new RegExp(rule.expr).exec(input.bodyText)
        if (match) value = match[1] ?? match[0]
      }
      if (value !== undefined && value !== null)
        out[rule.name] = typeof value === 'string' ? value : JSON.stringify(value)
    } catch {
      // 提取失败不阻断断言，由报告中的缺失体现
    }
  }
  return out
}

export async function executeApi(spec: ExecRequest, signal?: AbortSignal): Promise<ExecOutcome> {
  const started = performance.now()
  let url: URL
  try {
    url = assertUrlAllowed(spec.url, spec.allowlist ?? [])
    const strictInit = await checkTargetUrlStrict(url.toString(), spec.allowlist ?? [])
    if (!strictInit.ok) {
      throw new Error(strictInit.message)
    }
  } catch (error) {
    const described = describeHostError(error, { fallback: '请求地址不合法' })
    return {
      ok: false,
      status: null,
      ms: 0,
      responseHeaders: {},
      responseContentType: '',
      bodyPreview: '',
      assertions: [],
      extracted: {},
      error: described.message,
      errorDetail: described.detail,
      binary: null,
    }
  }

  const method = spec.method.toUpperCase()
  const timeoutMs = Math.min(Math.max(spec.timeoutMs ?? TIMEOUT_MS, 1000), 60_000)
  let status: number | null = null
  const responseHeaders: Record<string, string> = {}
  let responseContentType = ''
  let bodyText = ''
  let error: string | null = null
  let errorDetail: string | null = null
  let binary: ExecOutcome['binary'] = null
  let requestHeaders: Record<string, string> = { ...(spec.headers ?? {}) }
  let requestBody: BodyInit | undefined
  const contentType = (spec.contentType ?? '').trim().toLowerCase()
  const sentBody = method === 'GET' || method === 'HEAD' ? null : (spec.body ?? null)
  try {
    if (sentBody !== null) {
      if (contentType.startsWith('multipart/form-data')) {
        requestBody = await buildMultipartBody(spec)
        requestHeaders = withoutHeader(requestHeaders, 'content-type')
      } else if (contentType.startsWith('application/x-www-form-urlencoded')) {
        const form = new URLSearchParams()
        for (const [name, raw] of Object.entries(parseFormBody(sentBody))) {
          if (raw === undefined) continue
          form.append(name, typeof raw === 'string' ? raw : JSON.stringify(raw))
        }
        requestBody = form
        if (!hasHeader(requestHeaders, 'content-type')) requestHeaders['content-type'] = spec.contentType as string
      } else {
        requestBody = sentBody
        if (contentType && !hasHeader(requestHeaders, 'content-type')) {
          requestHeaders['content-type'] = spec.contentType as string
        }
      }
    }
  } catch (prepareError) {
    return {
      ok: false,
      status: null,
      ms: 0,
      responseHeaders: {},
      responseContentType: '',
      bodyPreview: '',
      assertions: [],
      extracted: {},
      error: toErrorMessage(prepareError),
      errorDetail: null,
      binary: null,
    }
  }
  try {
    const timeoutSignal = AbortSignal.timeout(timeoutMs)
    const combinedSignal = signal ? AbortSignal.any([timeoutSignal, signal]) : timeoutSignal
    const MAX_REDIRECTS = 5
    let currentUrl = url
    let currentMethod = method
    const currentHeaders: Record<string, string> = { ...requestHeaders }
    let currentBody: BodyInit | undefined = requestBody
    let res!: Response
    for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
      res = await fetch(currentUrl, {
        method: currentMethod,
        headers: currentHeaders,
        body: currentBody,
        signal: combinedSignal,
        redirect: 'manual',
      })
      if (res.status >= 300 && res.status < 400) {
        const location = res.headers.get('location')
        if (!location) break
        if (hop >= MAX_REDIRECTS) {
          await res.body?.cancel().catch(() => undefined)
          throw new Error(`HTTP 重定向次数超过上限（最多 ${MAX_REDIRECTS} 跳），已中止`)
        }
        let nextUrl: URL
        try {
          nextUrl = new URL(location, currentUrl)
        } catch {
          await res.body?.cancel().catch(() => undefined)
          throw new Error(`HTTP 重定向 Location 非法：${location}`)
        }
        const redirCheck = await checkTargetUrlStrict(nextUrl.toString(), spec.allowlist ?? [])
        if (!redirCheck.ok) {
          await res.body?.cancel().catch(() => undefined)
          throw new Error(
            `HTTP 重定向目标（${nextUrl.toString()}）未在当前工作区白名单内，已拦截防绕过：${redirCheck.message}`,
          )
        }
        await res.body?.cancel().catch(() => undefined)
        if (nextUrl.origin !== currentUrl.origin) {
          for (const key of Object.keys(currentHeaders)) {
            const lower = key.toLowerCase()
            if (lower === 'authorization' || lower === 'cookie') {
              delete currentHeaders[key]
            }
          }
        }
        if (
          (res.status === 301 || res.status === 302 || res.status === 303) &&
          currentMethod !== 'GET' &&
          currentMethod !== 'HEAD'
        ) {
          currentMethod = 'GET'
          currentBody = undefined
          for (const key of Object.keys(currentHeaders)) {
            const lower = key.toLowerCase()
            if (lower === 'content-type' || lower === 'content-length') {
              delete currentHeaders[key]
            }
          }
        }
        currentUrl = nextUrl
        continue
      }
      break
    }
    status = res.status
    res.headers.forEach((value, key) => {
      responseHeaders[key] = value
    })
    responseContentType = res.headers.get('content-type') ?? ''
    if (isBinaryContentType(responseContentType)) {
      const bytes = new Uint8Array(await res.arrayBuffer())
      const type = responseContentType.split(';')[0].trim()
      if (bytes.byteLength <= MAX_BINARY_KEEP) {
        binary = { contentType: type, bytes: bytes.byteLength, data: bytes }
        bodyText = `[二进制响应 ${type}，${bytes.byteLength} 字节，已保存为运行产物]`
      } else {
        bodyText = `[二进制响应 ${type}，${bytes.byteLength} 字节，超过 ${MAX_BINARY_KEEP / 1024 / 1024}MB 未保存]`
      }
    } else {
      bodyText = await res.text()
      if (bodyText.length > MAX_BODY_CHARS) {
        bodyText = bodyText.slice(0, MAX_BODY_CHARS)
        error = `响应体超过 ${MAX_BODY_CHARS} 字符，已截断`
      }
    }
  } catch (err) {
    const message = err instanceof Error ? `${err.name}: ${err.message}` : String(err)
    if (signal?.aborted) {
      error = '执行已取消'
    } else if (message.includes('aborted') || message.includes('TimeoutError')) {
      error = `请求超时（${timeoutMs}ms）`
      errorDetail = message
    } else {
      let hostHint: string | undefined
      try {
        hostHint = new URL(spec.url).host
      } catch {
        hostHint = undefined
      }
      const described = describeHostError(err, {
        target: hostHint,
        fallback: '请求执行失败，请检查目标服务地址与网络状态',
      })
      error = described.message
      errorDetail = described.detail
    }
  }
  const ms = performance.now() - started

  let bodyJson: unknown
  try {
    bodyJson = bodyText.length > 0 ? JSON.parse(bodyText) : undefined
  } catch {
    bodyJson = undefined
  }

  const assertions =
    status === null
      ? []
      : evaluateAssertions(spec.assertions ?? [], { status, ms, bodyText, bodyJson, responseHeaders })
  const extracted = status === null ? {} : applyExtracts(spec.extracts ?? [], { bodyText, bodyJson, responseHeaders })
  const ok =
    error === null &&
    status !== null &&
    (assertions.length > 0 ? assertions.every((item) => item.ok) : status >= 200 && status < 300)

  return {
    ok,
    status,
    ms: Math.round(ms),
    responseHeaders,
    responseContentType,
    bodyPreview: bodyText.slice(0, PREVIEW_CHARS),
    assertions,
    extracted,
    error,
    errorDetail,
    binary,
  }
}

function shouldRetryOutcome(outcome: ExecOutcome, policy: RetryPolicy): boolean {
  if (outcome.ok) return false
  const cond = policy.retryOn ?? { networkError: true, status5xx: true, statusCodes: [], assertionFailed: false }
  if (outcome.status === null) return cond.networkError !== false
  if (Array.isArray(cond.statusCodes) && cond.statusCodes.includes(outcome.status)) return true
  if (outcome.status >= 500 && outcome.status <= 599 && cond.status5xx !== false) return true
  if (outcome.status >= 400 && outcome.status < 500) return false
  if (cond.assertionFailed && outcome.assertions.some((a) => !a.ok)) return true
  return false
}

function sleepWithAbort(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0 || signal?.aborted) return Promise.resolve()
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    const onAbort = () => {
      clearTimeout(timer)
      resolve()
    }
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}

/** 带重试与指数退避的统一执行包装（#156）。未配置或 maxAttempts<=1 时等价于 executeApi。 */
export async function executeWithRetry(
  spec: ExecRequest,
  policy?: RetryPolicy | null,
  signal?: AbortSignal,
): Promise<{ outcome: ExecOutcome; attempts: RunStepAttempt[] }> {
  const maxAttempts = Math.min(Math.max(policy?.maxAttempts ?? 1, 1), 5)
  const backoffMs = Math.min(Math.max(policy?.backoffMs ?? 500, 100), 30_000)
  const backoffFactor = Math.min(Math.max(policy?.backoffFactor ?? 2, 1), 4)
  const maxBackoffMs = Math.min(Math.max(policy?.maxBackoffMs ?? 10_000, 100), 60_000)
  const attempts: RunStepAttempt[] = []
  let lastOutcome: ExecOutcome | null = null

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    if (signal?.aborted) break
    const outcome = await executeApi(spec, signal)
    lastOutcome = outcome
    attempts.push({
      attempt,
      status: outcome.ok ? 'passed' : outcome.status === null ? 'error' : 'failed',
      statusCode: outcome.status,
      ms: outcome.ms,
      error: outcome.error,
      at: new Date().toISOString(),
    })
    if (outcome.ok || attempt >= maxAttempts || !policy || !shouldRetryOutcome(outcome, policy) || signal?.aborted) {
      break
    }
    const delay = Math.min(Math.round(backoffMs * Math.pow(backoffFactor, attempt - 1)), maxBackoffMs)
    await sleepWithAbort(delay, signal)
  }

  return {
    outcome: lastOutcome ?? (await executeApi(spec, signal)),
    attempts,
  }
}
