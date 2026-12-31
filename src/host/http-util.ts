/**
 * 接口调试 / 节点流共用的 URL 与变量替换工具。
 *
 * 抽到这里是为了让 index（M2 调试执行）与 scenario（M3 节点流）共用同一套
 * 「路径拼接 + {{变量}} 替换」语义，避免两处实现漂移。
 */

import { evaluateDynamicVar } from '../shared/dynamic-vars.js'

export const joinUrl = (baseUrl: string, path: string): string => {
  if (/^https?:\/\//i.test(path)) return path
  return `${baseUrl.replace(/\/+$/, '')}/${path.replace(/^\/+/, '')}`
}

/**
 * 用变量表替换 {{name}} / ${name} 与内置动态变量 {{$name}}；
 * 用户显式变量优先，未定义变量时报缺变量错误（由调用方转 422）。
 */
export const substituteVars = (template: string, variables: Record<string, string>): string => {
  const missing = new Set<string>()
  const out = template.replace(
    /\{\{\s*(\$?[A-Za-z_][A-Za-z0-9_]{0,40})\s*\}\}|\$\{\s*(\$?[A-Za-z_][A-Za-z0-9_]{0,40})\s*\}/g,
    (_, braced: string | undefined, dollar: string | undefined) => {
      const name = (braced ?? dollar) as string
      if (variables[name] !== undefined) return variables[name]
      const dynamic = evaluateDynamicVar(name)
      if (dynamic !== undefined) return dynamic
      missing.add(name)
      return ''
    },
  )
  if (missing.size > 0) throw new MissingVariablesError(`缺少变量：${[...missing].join(', ')}`)
  return out
}

/**
 * 替换 OpenAPI 风格的路径参数 {name}（单花括号）。
 *
 * 接口定义里路径参数是 /api/orders/{order_no} 形式，而变量表用 {{name}}；
 * 调试与节点流允许调用方用变量直接填路径参数，未提供时保留占位符原样发送。
 */
export const substitutePathParams = (template: string, variables: Record<string, string>): string =>
  template.replace(/\{([A-Za-z_][A-Za-z0-9_]{0,40})\}/g, (raw, name: string) =>
    variables[name] === undefined ? raw : variables[name],
  )

/** 变量缺失（HTTP 层映射为 422）。 */
export class MissingVariablesError extends Error {}
