/** 跨端公共纯函数工具集。 */

/** 统一提取未知异常的可读消息文本。 */
export function toErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/** 将未知值安全收窄为普通键值对对象（数组与原始值回退为空对象）。 */
export function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {}
}

/** 将字节数格式化为带空格的易读单位（B / KB / MB / GB）。 */
export function formatBytes(bytes: number | null | undefined, options?: { fallback?: string; minMb?: boolean }): string {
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
