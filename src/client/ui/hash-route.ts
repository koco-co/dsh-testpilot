/**
 * 轻量 Hash 路由（#175）：`#/<moduleId>/<pageId>?id=<entityId>`
 *
 * - 无 hash 时不干预默认行为；
 * - 仅编码白名单参数（moduleId / pageId / id），严禁把敏感值写入地址栏；
 * - 浏览器前进/后退通过 hashchange 恢复状态，不重复入栈。
 */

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

export function copyHashLink(moduleId: string, pageId: string, entityId?: string | null): boolean {
  try {
    if (typeof window === 'undefined' || !navigator?.clipboard?.writeText) return false
    const url = `${window.location.origin}${window.location.pathname}${window.location.search}${buildHashRoute(moduleId, pageId, entityId)}`
    void navigator.clipboard.writeText(url)
    return true
  } catch {
    return false
  }
}
