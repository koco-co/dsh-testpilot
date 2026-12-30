/**
 * 将底层运行时、网络、数据库、URL 与文件系统英文错误转换为自然中文提示。
 * 若原错误已是面向用户的中文文案，则原样保留。
 */

const CJK_RE = /[\u4e00-\u9fff]/

export interface HostErrorDescription {
  /** 面向用户的中文主文案。 */
  message: string
  /** 原始底层错误，仅在主文案发生转换且有排查价值时保留。 */
  detail: string | null
}

function extractRawMessage(error: unknown): string {
  if (error instanceof Error) {
    const detail = (error as Error & { detail?: unknown }).detail
    if (typeof detail === 'string' && detail.trim()) return detail.trim()
    const cause = (error as { cause?: unknown }).cause
    const causeMsg = cause instanceof Error ? cause.message : typeof cause === 'string' ? cause : ''
    const code =
      (error as { code?: unknown }).code ??
      (cause && typeof cause === 'object' ? (cause as { code?: unknown }).code : undefined)
    const parts = [error.message, causeMsg, typeof code === 'string' ? code : ''].filter(Boolean)
    return parts.join(' | ').trim()
  }
  return String(error ?? '').trim()
}

export function humanizeHostError(error: unknown, options?: { target?: string; fallback?: string }): string {
  const raw = extractRawMessage(error)
  if (!raw) return options?.fallback ?? '操作失败，请稍后重试'

  const targetHint = options?.target ? `（${options.target}）` : ''
  const lower = raw.toLowerCase()

  // SQLite / PostgreSQL / MySQL 常见错误
  const noTableMatch =
    /no such table:\s*([^\s|,;]+)/i.exec(raw) ??
    /relation\s+"([^"]+)"\s+does not exist/i.exec(raw) ??
    /table\s+'([^']+)'\s+doesn't exist/i.exec(raw)
  if (noTableMatch) {
    return `表名不存在：${noTableMatch[1]}，请确认表名或切换连接的数据库`
  }

  const noColMatch =
    /no such column:\s*([^\s|,;]+)/i.exec(raw) ??
    /column\s+"([^"]+)"\s+does not exist/i.exec(raw) ??
    /unknown column\s+'([^']+)'/i.exec(raw)
  if (noColMatch) {
    return `字段不存在：${noColMatch[1]}，请检查 SQL 语句中的列名`
  }

  if (lower.includes('attempt to write a readonly database') || lower.includes('read-only transaction')) {
    return '当前数据库连接为只读模式，仅允许执行查询语句'
  }
  if (lower.includes('syntax error') || lower.includes('parse error')) {
    return 'SQL 语法错误，请检查语句格式后重试'
  }
  if (lower.includes('password authentication failed') || lower.includes('access denied for user')) {
    return '数据库鉴权失败，请检查用户名、密码与访问权限配置'
  }
  if (lower.includes('unknown database') || /database\s+"[^"]+"\s+does not exist/i.test(raw)) {
    return '目标数据库不存在，请检查数据库名称配置'
  }
  if (lower.includes('unable to open database file')) {
    return '无法打开 SQLite 数据库文件，请确认文件路径存在且有读取权限'
  }

  // URL 解析错误
  if (lower.includes('invalid url') || lower.includes('err_invalid_url')) {
    return '请求地址格式不正确，请检查协议（http/https）与主机名'
  }

  // 网络与超时错误
  if (lower.includes('econnrefused') || lower.includes('fetch failed')) {
    return `无法连接到目标服务${targetHint}，请确认服务已启动且地址可达`
  }
  if (lower.includes('enotfound') || lower.includes('getaddrinfo')) {
    return `无法解析目标主机地址${targetHint}，请检查主机名与网络配置`
  }
  if (lower.includes('econnreset') || lower.includes('socket hang up')) {
    return `目标服务意外断开连接${targetHint}，请稍后重试`
  }
  if (
    lower.includes('etimedout') ||
    lower.includes('timeouterror') ||
    lower.includes('aborted due to timeout') ||
    lower.includes('aborterror')
  ) {
    return `请求超时${targetHint}，请检查目标服务响应或稍后重试`
  }

  // 文件系统错误
  if (lower.includes('enoent')) {
    return '目标文件或目录不存在，请检查路径配置'
  }
  if (lower.includes('eacces') || lower.includes('eperm')) {
    return '没有访问目标文件或目录的权限，请检查系统权限设置'
  }
  if (lower.includes('enospc')) {
    return '磁盘空间不足，请清理后重试'
  }

  // JSON 解析错误
  if (lower.includes('is not valid json') || lower.includes('unexpected token')) {
    return '返回内容不是合法的 JSON 格式'
  }

  // 若原始消息本身已包含中文，视为面向用户的业务报错，保留原文
  const directMessage = error instanceof Error ? error.message.trim() : raw
  if (CJK_RE.test(directMessage)) return directMessage

  return options?.fallback ?? '操作执行失败，请检查配置与目标服务状态后重试'
}

/** 同时返回中文主文案与用于「详情」折叠区的原始底层信息（#133）。 */
export function describeHostError(
  error: unknown,
  options?: { target?: string; fallback?: string },
): HostErrorDescription {
  const message = humanizeHostError(error, options)
  const raw = extractRawMessage(error)
  return { message, detail: raw && raw !== message ? raw : null }
}
