/** 剪贴板写入封装（优先 Clipboard API，降级 execCommand）。 */

export async function copyText(text: string): Promise<boolean> {
  try {
    if (
      typeof navigator !== 'undefined' &&
      navigator.clipboard &&
      typeof navigator.clipboard.writeText === 'function'
    ) {
      await navigator.clipboard.writeText(text)
      return true
    }
    if (typeof document !== 'undefined') {
      const helper = document.createElement('textarea')
      helper.value = text
      helper.style.position = 'fixed'
      helper.style.opacity = '0'
      document.body.appendChild(helper)
      helper.select()
      const copied = document.execCommand('copy')
      helper.remove()
      return copied
    }
    return false
  } catch {
    // 浏览器未授予剪贴板权限或非安全上下文时返回 false，由调用方决定提示方式
    return false
  }
}
