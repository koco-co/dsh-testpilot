/**
 * TestPilot Web Client Bootstrap 令牌、uiNonce 与工作区感知 HTTP 传输层。
 * 从 src/client/client.tsx 拆出（P2-1）。
 */
import type { WorkspaceSnapshot } from './workspace-state.js'

export function createApiClient(getWorkspaceSnapshot: () => WorkspaceSnapshot) {
  let cachedToken: string | null = null
  let cachedUiNonce: string | null = null

  async function refreshBootstrapToken(): Promise<void> {
    const boot = await fetch('/tp/api/bootstrap', { mode: 'cors', credentials: 'same-origin' })
    const data = await boot.json()
    if (!boot.ok || !data?.token) throw new Error(data?.error ?? '无法获取本机令牌（请通过 127.0.0.1 打开）')
    cachedToken = data.token as string
    cachedUiNonce = typeof data?.uiNonce === 'string' ? data.uiNonce : ''
  }

  async function fetchRaw(path: string, init: RequestInit = {}, retried = false): Promise<Response> {
    if (!cachedToken || cachedUiNonce === null) {
      await refreshBootstrapToken()
    }
    const snapWs = getWorkspaceSnapshot()
    const activeWsId = snapWs.activeId || ''
    const activeWsName = snapWs.items.find((w) => w.workspaceId === activeWsId)?.title ?? ''
    const res = await fetch(path, {
      ...init,
      headers: {
        ...(init.headers as Record<string, string> | undefined),
        'x-tp-token': cachedToken as string,
        ...(cachedUiNonce ? { 'x-tp-ui-nonce': cachedUiNonce } : {}),
        ...(activeWsId ? { 'x-tp-workspace': activeWsId } : {}),
        ...(activeWsName ? { 'x-tp-workspace-name': encodeURIComponent(activeWsName) } : {}),
      },
    })
    // 宿主重启、切主题或会话重载导致内存令牌失效时，自动重新 bootstrap 并重试一次
    if (res.status === 401 && !retried) {
      cachedToken = null
      cachedUiNonce = null
      await refreshBootstrapToken()
      return fetchRaw(path, init, true)
    }
    return res
  }

  async function call<T = any>(path: string, init: RequestInit = {}): Promise<T> {
    const res = await fetchRaw(path, {
      ...init,
      headers: {
        'content-type': 'application/json',
        ...(init.headers as Record<string, string> | undefined),
      },
    })
    const data = await res.json().catch(() => ({}))
    if (!res.ok) {
      const error = new Error(data?.error ?? `HTTP ${res.status}`) as Error & { detail?: string }
      if (typeof data?.detail === 'string' && data.detail.trim()) error.detail = data.detail.trim()
      throw error
    }
    if (
      typeof window !== 'undefined' &&
      String(init.method ?? 'GET').toUpperCase() === 'POST' &&
      /\/(execute|run|self-heal|data-driven)\b/.test(path)
    ) {
      window.dispatchEvent(new CustomEvent('tp:run-activity'))
    }
    return data as T
  }

  return {
    getCachedToken: () => cachedToken,
    refreshBootstrapToken,
    fetchRaw,
    call,
  }
}
