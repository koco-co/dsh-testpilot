/**
 * 声明式路由与守卫分发器（P1-1）。
 *
 * 编译期强约束：写方法（POST / PUT / PATCH / DELETE）必须显式声明
 * `guard: 'write' | 'human-ui'`，遗漏 guard 将导致 TypeScript 编译失败。
 */

import type { ZodType } from 'zod'
import { HttpError, assertHumanUiAction, assertHumanUiOrigin, formatZodIssue, readJson } from './http.js'
import type { RouteContext } from './route-context.js'

export type ReadMethod = 'GET' | 'HEAD'
export type WriteMethod = 'POST' | 'PUT' | 'PATCH' | 'DELETE'
export type HttpMethod = ReadMethod | WriteMethod

export interface RouteHandlerInput<TBody = unknown> {
  rc: RouteContext
  params: Record<string, string>
  body: TBody
}

interface BaseRouteDef<TBody = unknown> {
  pattern: string
  schema?: ZodType<TBody>
  handler: (input: RouteHandlerInput<TBody>) => Promise<void> | void
}

export interface ReadRouteDef<TBody = unknown> extends BaseRouteDef<TBody> {
  method: ReadMethod
  guard: 'read'
}

export interface WriteRouteDef<TBody = unknown> extends BaseRouteDef<TBody> {
  method: WriteMethod
  guard: 'write' | 'human-ui'
  guardLevel?: 'L2' | 'L3'
  guardLabel?: string
}

export type RouteDef<TBody = unknown> = ReadRouteDef<TBody> | WriteRouteDef<TBody>

interface CompiledRoute {
  def: RouteDef<unknown>
  regex: RegExp
  paramNames: string[]
}

/** 声明式定义辅助函数：保留 write 路由必填 guard 与 schema body 类型推断。 */
export function defineRoute<TBody = unknown>(def: ReadRouteDef<TBody>): ReadRouteDef<TBody>
export function defineRoute<TBody = unknown>(def: WriteRouteDef<TBody>): WriteRouteDef<TBody>
export function defineRoute<TBody = unknown>(def: RouteDef<TBody>): RouteDef<TBody> {
  return def
}

function compilePattern(pattern: string): { regex: RegExp; paramNames: string[] } {
  const paramNames: string[] = []
  const escaped = pattern
    .replace(/\/+$/, '')
    .split('/')
    .map((segment) => {
      if (segment.startsWith(':') && segment.length > 1) {
        paramNames.push(segment.slice(1))
        return '([^/]+)'
      }
      return segment.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    })
    .join('/')
  return { regex: new RegExp(`^${escaped || '/'}$`), paramNames }
}

export interface RouterDispatcher {
  (rc: RouteContext): Promise<boolean>
  readonly routes: ReadonlyArray<RouteDef<unknown>>
}

export function createRouter(defs: ReadonlyArray<RouteDef<any>>): RouterDispatcher {
  const compiled: CompiledRoute[] = defs.map((def) => {
    const { regex, paramNames } = compilePattern(def.pattern)
    return { def, regex, paramNames }
  })

  const dispatch = async (rc: RouteContext): Promise<boolean> => {
    for (const entry of compiled) {
      if (entry.def.method !== rc.method) continue
      const match = entry.regex.exec(rc.path)
      if (!match) continue

      const params: Record<string, string> = {}
      for (let i = 0; i < entry.paramNames.length; i += 1) {
        params[entry.paramNames[i]] = decodeURIComponent(match[i + 1] ?? '')
      }

      if (entry.def.guard === 'human-ui') {
        if (entry.def.guardLevel === 'L3') {
          assertHumanUiOrigin(rc.req, entry.def.guardLabel ?? '该 L3 安全配置')
        } else {
          assertHumanUiAction(rc.req, entry.def.guardLabel ?? '该 L2 人工确认动作')
        }
      }

      let body: unknown = undefined
      if (entry.def.schema) {
        const raw = await readJson(rc.req)
        const parsed = entry.def.schema.safeParse(raw)
        if (!parsed.success) {
          throw new HttpError(422, formatZodIssue(parsed.error.issues))
        }
        body = parsed.data
      }

      await entry.def.handler({ rc, params, body })
      return true
    }
    return false
  }

  return Object.assign(dispatch, { routes: defs })
}
