/**
 * TestPilot 与 DSH 宿主服务桥接：AI 测试模式会话创建与工作区列表同步。
 * 从 src/client/client.tsx 拆出，隔离宿主 API 适配逻辑。
 */
import type { AiSessionTask } from '../prompts.js'

export interface HostWorkspaceRow {
  workspaceId: string
  title: string
  path?: string
}

export function bindHostBridge(
  ctx: unknown,
  deps: {
    aiTaskPrompt: (task: AiSessionTask) => string
    setAiSessionBridge: (bridge: ((task: AiSessionTask) => Promise<string>) | null) => void
    getActiveWorkspaceId: () => string
    syncWorkspaceItems: (items: HostWorkspaceRow[]) => void
    loadWorkspaceRegistry: () => Promise<void>
  },
): void {
  const ctxBridge = ctx as {
    inject?: (
      deps: string[],
      callback: (scope: {
        sessions?: { create?: (opts?: Record<string, unknown>) => Promise<string> }
        uiWorkspace?: {
          startSession?: (workspaceId: string | undefined, opts: Record<string, unknown>) => Promise<unknown> | unknown
          openSession?: (id: string) => Promise<unknown> | unknown
          selectSession?: (id: string) => void
          setDraft?: (id: string, text: string) => void
        }
        workspaces?: {
          list?: {
            getSnapshot?: () => { items?: Array<Record<string, unknown>> }
            subscribe?: (fn: () => void) => () => void
          }
        }
      }) => unknown,
    ) => void
  }
  if (typeof ctxBridge.inject !== 'function') return

  ctxBridge.inject(['sessions', 'uiWorkspace'], (scope) => {
    try {
      const sessions = scope.sessions
      const uiWorkspace = scope.uiWorkspace
      deps.setAiSessionBridge(async (task: AiSessionTask): Promise<string> => {
        const text = deps.aiTaskPrompt(task)
        const targetWorkspaceId = deps.getActiveWorkspaceId() || undefined
        if (typeof uiWorkspace?.startSession === 'function') {
          try {
            await Promise.resolve(
              uiWorkspace.startSession(targetWorkspaceId, {
                agentPreset: 'test-mode',
                prompt: text,
                whenDraftExists: 'replace',
              }),
            )
            return 'test-mode-draft'
          } catch (error) {
            console.warn('[dsh-testpilot] startSession failed, fallback to explicit create:', error)
          }
        }
        const sessionId = await sessions?.create?.({
          agentPreset: 'test-mode',
          ...(targetWorkspaceId ? { workspaceId: targetWorkspaceId } : {}),
        })
        if (sessionId) await uiWorkspace?.openSession?.(sessionId)
        return String(sessionId ?? '')
      })
    } catch (error) {
      deps.setAiSessionBridge(null)
      console.error('[dsh-testpilot] ai session bridge unavailable:', error)
    }
    return () => {
      deps.setAiSessionBridge(null)
    }
  })

  ctxBridge.inject(['workspaces'], (scope) => {
    const workspaces = scope.workspaces
    const syncWorkspaces = (): void => {
      try {
        const snap = workspaces?.list?.getSnapshot?.()
        const rawItems = Array.isArray(snap?.items) ? snap.items : []
        const items: HostWorkspaceRow[] = rawItems
          .map((row: Record<string, unknown>) => ({
            workspaceId: String(row.workspaceId ?? ''),
            title: String(row.title || row.name || row.path || row.workspaceId || '未命名工作区'),
            path: typeof row.path === 'string' ? row.path : undefined,
          }))
          .filter((row: HostWorkspaceRow) => row.workspaceId.length > 0)
        deps.syncWorkspaceItems(items)
      } catch {
        // 宿主工作区快照瞬时不可读时保持当前列表，等待下次订阅推送
      }
    }
    syncWorkspaces()
    void deps.loadWorkspaceRegistry()
    const unsub = typeof workspaces?.list?.subscribe === 'function' ? workspaces.list.subscribe(syncWorkspaces) : null
    return () => {
      if (typeof unsub === 'function') unsub()
    }
  })
}
