/**
 * dsh-testpilot Web Client 模块共享上下文类型（供 src/client/modules/* 强类型注入）。
 */
import type React from 'react'

export interface LoadState<T> {
  data: T | null
  loading: boolean
  error: string | null
  reload: () => void
}

export interface ClientKit {
  React: typeof React
  h: typeof React.createElement
  useState: typeof React.useState
  useEffect: typeof React.useEffect
  useCallback: typeof React.useCallback
  call: (path: string, init?: RequestInit) => Promise<any>
  fetchRaw?: (path: string, init?: RequestInit) => Promise<Response>
  useLoad: <T>(loader: () => Promise<T>, deps: unknown[]) => LoadState<T>
  useAutoRefresh: (active: boolean, reload: () => void, intervalMs: number) => void
  usePageAction: <T = unknown>(action: string, handler: (payload?: T) => void) => void
  requestPageAction: (moduleId: string, pageId: string, action: string, payload?: unknown) => void
  navigateWorkbench: (moduleId: string, pageId: string) => void
  startTestModeAiTask: (task: any) => Promise<string>
  confirmDialog: (message: string, options?: { title?: string; confirmLabel?: string; danger?: boolean }) => Promise<boolean>
  downloadFile: (filename: string, content: string | Blob, mime: string) => void
  nowText: (iso: string | undefined) => string
  formatMs: (ms: number | null | undefined) => string
  [key: string]: any
}
