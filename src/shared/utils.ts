/** 跨端公共纯函数工具集。 */

/** 统一提取未知异常的可读消息文本。 */
export function toErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/** HTML 特殊字符转义（含单引号 &#39;），统一供运行报告与发版评估 HTML 渲染复用。 */
export function escapeHtml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

/** 提取宿主随错误响应返回的原始详情；只用于前端「详情」折叠区，不参与失败判定。 */
export function toErrorDetail(error: unknown): string | null {
  if (!error || typeof error !== 'object') return null
  const direct = (error as { detail?: unknown }).detail
  if (typeof direct === 'string' && direct.trim()) return direct.trim()
  const cause = (error as { cause?: unknown }).cause
  if (cause && typeof cause === 'object') {
    const nested = (cause as { detail?: unknown }).detail
    if (typeof nested === 'string' && nested.trim()) return nested.trim()
  }
  return null
}

/** 将未知值安全收窄为普通键值对对象（数组与原始值回退为空对象）。 */
export function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {}
}

/** 将字节数格式化为带空格的易读单位（B / KB / MB / GB）。 */
export function formatBytes(
  bytes: number | null | undefined,
  options?: { fallback?: string; minMb?: boolean },
): string {
  if (bytes === null || bytes === undefined || !Number.isFinite(bytes)) return options?.fallback ?? '未知'
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(1)} GB`
  if (options?.minMb) return `${Math.max(1, Math.round(bytes / (1024 * 1024)))} MB`
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${Math.round(bytes)} B`
}

/**
 * 将通过比例格式化为全站统一的百分比文案。
 * 无效输入（包括 0/0 产生的 NaN）统一显示占位符，避免各页面自行取整造成精度差异。
 */
export function formatPercent(value: number | null | undefined, digits = 1): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—'
  return `${(value * 100).toFixed(digits)}%`
}

/**
 * 全站统一日期格式：日期 `YYYY/MM/DD`，日期时间 `YYYY/MM/DD HH:mm`（补零、默认不含秒）。
 * 审计日志等需要精确到秒的场景显式传 `withSeconds: true`。兼容后端返回的 `YYYY-MM-DD`
 * 纯日期与 ISO 时间串；纯日期即使要求时间也不补时间，非法值原样返回。
 */
export function formatDate(value: string | undefined, options?: { withTime?: boolean; withSeconds?: boolean }): string {
  if (!value) return '-'
  const pad2 = (part: number): string => String(part).padStart(2, '0')
  const dateOnly = /^\d{4}-\d{2}-\d{2}$/.test(value)
  const date = new Date(dateOnly ? `${value}T00:00:00` : value)
  if (Number.isNaN(date.getTime())) return value
  const text = `${date.getFullYear()}/${pad2(date.getMonth() + 1)}/${pad2(date.getDate())}`
  if (!options?.withTime || dateOnly) return text
  const seconds = options.withSeconds ? `:${pad2(date.getSeconds())}` : ''
  return `${text} ${pad2(date.getHours())}:${pad2(date.getMinutes())}${seconds}`
}

/** 需求文档规范化章节（内容 + 原文片段引用，禁止只存 AI 摘要）。 */
export const DOC_NORMALIZED_KEYS = [
  'background',
  'goal',
  'roles',
  'scope',
  'mainFlow',
  'rules',
  'exceptions',
  'acceptance',
  'openQuestions',
  'sources',
] as const

export const DOC_NORMALIZED_LABELS: Record<(typeof DOC_NORMALIZED_KEYS)[number], string> = {
  background: '背景与问题',
  goal: '目标与范围',
  roles: '角色与场景',
  scope: '功能清单',
  mainFlow: '主流程',
  rules: '业务规则',
  exceptions: '异常与边界',
  acceptance: '验收标准',
  openQuestions: '开放问题',
  sources: '来源引用',
}
