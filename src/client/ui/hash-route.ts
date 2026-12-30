/**
 * 轻量 Hash 路由（#175）：`#/<moduleId>/<pageId>?id=<entityId>`
 *
 * - 无 hash 时不干预默认行为；
 * - 仅编码白名单参数（moduleId / pageId / id），严禁把敏感值写入地址栏；
 * - 浏览器前进/后退通过 hashchange 恢复状态，不重复入栈。
 */
import type * as ReactNS from 'react'

export interface HashRouteState {
  moduleId: string
  pageId: string
  entityId?: string
}

export function parseHashRoute(hash: string): HashRouteState | null {
  const raw = (hash || '').trim()
  if (!raw || raw === '#') return null
  const stripped = raw.startsWith('#') ? raw.slice(1) : raw
  if (!stripped.startsWith('/')) return null
  const [pathPart, queryPart] = stripped.split('?')
  const segs = pathPart.split('/').filter(Boolean)
  if (segs.length < 2) return null
  const moduleId = decodeURIComponent(segs[0])
  const pageId = decodeURIComponent(segs[1])
  if (!moduleId || !pageId) return null
  const params = new URLSearchParams(queryPart ?? '')
  const entityId = params.get('id')?.trim() || undefined
  return { moduleId, pageId, entityId }
}

export function buildHashRoute(moduleId: string, pageId: string, entityId?: string | null): string {
  const base = `#/${encodeURIComponent(moduleId)}/${encodeURIComponent(pageId)}`
  return entityId ? `${base}?id=${encodeURIComponent(entityId)}` : base
}

function hashEntityFor(moduleId: string, pageId: string): string | null {
  if (typeof window === 'undefined' || !window.location) return null
  const parsed = parseHashRoute(window.location.hash)
  return parsed && parsed.moduleId === moduleId && parsed.pageId === pageId ? (parsed.entityId ?? null) : null
}

/**
 * 页面实体的 URL 同步（接口 / 节点流 / 运行记录 / 缺陷详情）。
 * 打开详情新增一个历史条目（浏览器后退/前进可恢复）；页面内关闭详情时同步替换当前 URL，
 * 避免异步 history.back 与跨页跳转动作竞争。刷新直达时同样只替换当前 URL。
 *
 * 客户端产物把 React 外部化，由 ModuleLoader 注入，不能在此运行时 import 'react'，
 * 因此把 React 作为参数由工作台注入（与 TableFrame / QueryBar 等工厂一致）。
 */
export function createHashEntityHook(ReactApi: typeof ReactNS) {
  return function useHashEntity(moduleId: string, pageId: string): [string | null, (next: string | null) => void] {
    const [entityId, setEntityId] = ReactApi.useState<string | null>(() => hashEntityFor(moduleId, pageId))
    const moduleRef = ReactApi.useRef(moduleId)
    const pageRef = ReactApi.useRef(pageId)
    moduleRef.current = moduleId
    pageRef.current = pageId

    ReactApi.useEffect(() => {
      if (typeof window === 'undefined') return undefined
      const onHashChange = (): void => setEntityId(hashEntityFor(moduleRef.current, pageRef.current))
      window.addEventListener('hashchange', onHashChange)
      onHashChange()
      return () => window.removeEventListener('hashchange', onHashChange)
    }, [moduleId, pageId])

    const setEntity = ReactApi.useCallback(
      (next: string | null): void => {
        setEntityId(next)
        if (typeof window === 'undefined') return
        const parsed = parseHashRoute(window.location.hash)
        if (!parsed) {
          if (next) {
            window.history.pushState(
              { ...(window.history.state ?? {}), __tpHashEntity: true },
              '',
              buildHashRoute(moduleId, pageId, next),
            )
          }
          return
        }
        if (parsed.moduleId !== moduleId || parsed.pageId !== pageId) return
        const target = buildHashRoute(moduleId, pageId, next)
        if (window.location.hash === target) return
        if (next) {
          window.history.pushState(null, '', target)
        } else {
          window.history.replaceState(null, '', target)
        }
      },
      [moduleId, pageId],
    )

    return [entityId, setEntity]
  }
}
