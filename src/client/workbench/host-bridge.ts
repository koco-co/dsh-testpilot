/**
 * TestPilot 与 DSH 宿主服务桥接：AI 测试模式会话创建、自动发送与工作区列表同步。
 * 从 src/client/client.tsx 拆出，隔离宿主 API 适配逻辑。
 */
import type { AiSessionTask } from '../prompts.js'

export interface HostWorkspaceRow {
  workspaceId: string
  title: string
  path?: string
}

interface PromptResult {
  ok?: boolean
  error?: { code?: string; message?: string }
}

interface SessionBindingLike {
  session?: {
    beginSubmission?: (input: { mode: 'queue' | 'steer'; text: string; attachments: [] }) => {
      requestId?: string
      abandon?: () => void
    }
    prompt?: (
      content: Array<{ type: 'text'; text: string }>,
      mode: 'queue' | 'steer',
      signal?: AbortSignal,
      requestId?: string,
    ) => Promise<PromptResult> | PromptResult
  }
}

interface SessionReferenceLike {
  ready?: Promise<SessionBindingLike>
  binding?: SessionBindingLike
}

interface SessionsLike {
  create?: (opts?: Record<string, unknown>) => Promise<string>
  using?: <T>(
    target: string,
    options: { source: string },
    operation: (reference: SessionReferenceLike) => Promise<T> | T,
  ) => Promise<T>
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
        sessions?: SessionsLike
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
      const sendPrompt = async (sessionId: string, text: string): Promise<void> => {
        const using = sessions?.using
        if (typeof using !== 'function') throw new Error('当前宿主未提供会话发送服务')
        await using.call(sessions, sessionId, { source: 'plugin' }, async (reference) => {
          const binding = (await reference.ready) ?? reference.binding
          const session = binding?.session
          if (!session || typeof session.prompt !== 'function') {
            throw new Error('测试模式会话尚未就绪，无法发送提示词')
          }
          const handle = session.beginSubmission?.({ mode: 'queue', text, attachments: [] })
          let result: PromptResult
          try {
            result = await session.prompt([{ type: 'text', text }], 'queue', undefined, handle?.requestId)
          } catch (error) {
            handle?.abandon?.()
            throw error
          }
          if (result && result.ok === false) {
            const detail = result.error?.message || result.error?.code || '未知错误'
            throw new Error(`测试模式会话发送失败：${detail}`)
          }
        })
      }
      deps.setAiSessionBridge(async (task: AiSessionTask): Promise<string> => {
        const text = deps.aiTaskPrompt(task)
        const targetWorkspaceId = deps.getActiveWorkspaceId() || undefined
        const createSession = sessions?.create
        if (typeof createSession === 'function' && typeof sessions?.using === 'function') {
          const sessionId = await createSession.call(sessions, {
            agentPreset: 'test-mode',
            ...(targetWorkspaceId ? { workspaceId: targetWorkspaceId } : {}),
          })
          if (!sessionId) throw new Error('未能创建测试模式会话，请检查当前工作区后重试')
          if (typeof uiWorkspace?.openSession === 'function') {
            try {
              await Promise.resolve(uiWorkspace.openSession(sessionId))
            } catch (error) {
              console.warn('[dsh-testpilot] openSession failed:', error)
            }
          } else if (typeof uiWorkspace?.selectSession === 'function') {
            uiWorkspace.selectSession(sessionId)
          }
          await sendPrompt(sessionId, text)
          return 'test-mode-sent'
        }
        // 兼容旧宿主：无 sessions.using 时至少预填草稿，由用户在输入框确认发送。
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
        const sessionId = await createSession?.call(sessions, {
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
