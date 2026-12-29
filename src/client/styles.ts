/**
 * dsh-testpilot Web Client 全局样式表。
 * 构建期由 scripts/build.mjs 按字典序拼接 src/client/styles/*.css 并注入 __TP_CSS_TEXT__。
 */

declare const __TP_CSS_TEXT__: string

export const STYLE_ID = 'testpilot-style'

export const CSS_TEXT: string = typeof __TP_CSS_TEXT__ === 'string' ? __TP_CSS_TEXT__ : ''
