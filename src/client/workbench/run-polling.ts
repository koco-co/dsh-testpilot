/**
 * 工作台运行态与宿主告警原语：HostConflictBanner、Badge、useAutoRefresh、useRunPolling、RunCancelButton（#469）。
 */
import { isRunActive, statusMeta } from '../workbench-config.js'
import type { RunRecord } from '../modules/run-types.js'
import { formatDate, toErrorMessage } from '../../shared/utils.js'

interface HostConflictInfo {
  pid?: number | string
  startedAt?: string
  workerId?: string
}

export interface RunPollingOptions {
  intervalMs?: number
  timeoutMs?: number
  onTimeout?: () => void
  onError?: (message: string) => void
}

const HOST_CONFLICT_DISMISS_KEY = 'dsh-testpilot:host-conflict-dismissed'

function readHostConflictDismissed(): string | null {
  try {
    if (typeof window === 'undefined') return null
    const storage = window.sessionStorage
    return storage ? storage.getItem(HOST_CONFLICT_DISMISS_KEY) : null
  } catch {
    return null
  }
}

function writeHostConflictDismissed(key: string): void {
  try {
    if (typeof window === 'undefined') return
    const storage = window.sessionStorage
    if (storage) storage.setItem(HOST_CONFLICT_DISMISS_KEY, key)
  } catch {
    // sessionStorage 不可用（隐私模式/嵌入 iframe）时退化为仅本次渲染内关闭
  }
}

function hostConflictKey(conflict: HostConflictInfo): string {
  return `${conflict.pid ?? 'unknown'}:${conflict.startedAt ?? ''}`
}

export function createRunPollingPrimitives(deps: {
  React: typeof import('react')
  h: (...args: any[]) => JSX.Element
  useState: typeof import('react').useState
  useEffect: typeof import('react').useEffect
  call: (path: string, init?: RequestInit) => Promise<any>
  fetchRaw: (path: string, init?: RequestInit) => Promise<Response>
  ensureToken: () => Promise<string>
  getActiveWorkspaceId: () => string
}) {
  const { React, h, useState, useEffect, call, fetchRaw, ensureToken, getActiveWorkspaceId } = deps

  function HostConflictBanner(): JSX.Element | null {
    const [conflict, setConflict] = useState<HostConflictInfo | null>(null)
    const [dismissedKey, setDismissedKey] = useState<string | null>(() => readHostConflictDismissed())
    useEffect(() => {
      let alive = true
      const check = (): void => {
        Promise.resolve()
          .then(() => fetchRaw('/tp/api/health'))
          .then((response) => (response.ok ? response.json() : null))
          .then((data: { hostConflict?: HostConflictInfo | null } | null) => {
            if (!alive) return
            const next = data && data.hostConflict && typeof data.hostConflict === 'object' ? data.hostConflict : null
            setConflict(next)
          })
          .catch(() => {
            if (alive) setConflict(null)
          })
      }
      const checkWhenVisible = (): void => {
        if (typeof document === 'undefined' || document.visibilityState === 'visible') check()
      }
      check()
      if (typeof document !== 'undefined') document.addEventListener('visibilitychange', checkWhenVisible)
      const timer =
        typeof window !== 'undefined' && typeof window.setInterval === 'function'
          ? window.setInterval(checkWhenVisible, 30000)
          : null
      return () => {
        alive = false
        if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', checkWhenVisible)
        if (timer !== null) window.clearInterval(timer)
      }
    }, [])
    if (!conflict) return null
    const key = hostConflictKey(conflict)
    if (dismissedKey === key) return null
    const pidText =
      conflict.pid === undefined || conflict.pid === null || conflict.pid === '' ? '未知' : String(conflict.pid)
    const startedText = conflict.startedAt ? formatDate(conflict.startedAt, { withTime: true }) : '未知'
    return h(
      'div',
      {
        className: 'tp-host-conflict',
        role: 'alert',
        'data-testid': 'host-conflict-banner',
        'data-host-conflict-pid': pidText,
      },
      h(
        'svg',
        {
          className: 'tp-host-conflict-icon',
          width: 18,
          height: 18,
          viewBox: '0 0 20 20',
          fill: 'none',
          'aria-hidden': 'true',
        },
        h('path', {
          d: 'M10 3.2 17.4 16H2.6L10 3.2z',
          stroke: 'currentColor',
          strokeWidth: 1.5,
          strokeLinejoin: 'round',
        }),
        h('path', { d: 'M10 8v3.6', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round' }),
        h('circle', { cx: 10, cy: 13.6, r: 0.95, fill: 'currentColor' }),
      ),
      h(
        'div',
        { className: 'tp-host-conflict-main' },
        h('div', { className: 'tp-host-conflict-title' }, '检测到另一个 TestPilot 宿主正在运行'),
        h(
          'div',
          { className: 'tp-host-conflict-detail' },
          '冲突进程 PID ',
          h('strong', null, pidText),
          '，启动于 ',
          h('strong', null, startedText),
          '。两个宿主同时写入会让当前页面看到的内存列表/工作区快照滞后（刚保存的数据可能不显示或回退）；请只保留一个 TestPilot 宿主，关闭多余宿主后刷新页面。',
        ),
      ),
      h(
        'button',
        {
          type: 'button',
          className: 'tp-host-conflict-close',
          title: '关闭提示（同一冲突本轮会话内不再显示；新的宿主冲突会再次提醒）',
          'aria-label': '关闭宿主冲突提示',
          'data-testid': 'host-conflict-dismiss',
          onClick: () => {
            writeHostConflictDismissed(key)
            setDismissedKey(key)
          },
        },
        '×',
      ),
    )
  }

  function Badge({ status }: { status: string }): JSX.Element {
    const meta = statusMeta(status)
    return h('span', { className: meta.className }, meta.label)
  }

  function useAutoRefresh(active: boolean, reload: () => void, intervalMs: number): void {
    const reloadRef = React.useRef(reload)
    reloadRef.current = reload
    useEffect(() => {
      if (!active) return
      const timer = setInterval(() => reloadRef.current(), intervalMs)
      return () => clearInterval(timer)
    }, [active, intervalMs])
  }

  function useRunPolling<T extends Record<string, any> = RunRecord>(
    runIds: string[],
    onUpdate: (run: T) => void,
    options?: RunPollingOptions,
  ): void {
    const onUpdateRef = React.useRef(onUpdate)
    onUpdateRef.current = onUpdate
    const onTimeoutRef = React.useRef(options?.onTimeout)
    onTimeoutRef.current = options?.onTimeout
    const onErrorRef = React.useRef(options?.onError)
    onErrorRef.current = options?.onError
    const intervalMs = options?.intervalMs ?? 1500
    const timeoutMs = options?.timeoutMs ?? 300000
    const idsKey = Array.from(new Set(runIds.filter((id) => Boolean(id)))).join(',')
    useEffect(() => {
      if (!idsKey) return
      const ids = idsKey.split(',')
      let alive = true
      let stopped = false
      const startedAt = Date.now()
      let timer: ReturnType<typeof setInterval> | null = null
      let timeoutHandle: ReturnType<typeof setTimeout> | null = null
      const sources = new Map<string, EventSource>()
      const latestById = new Map<string, T>()
      const fallbackIds = new Set<string>()

      const startFallbackPoller = (): void => {
        if (timer || !alive || stopped) return
        const tick = async (): Promise<void> => {
          if (!alive || stopped) return
          if (Date.now() - startedAt >= timeoutMs) {
            stopped = true
            if (timer) clearInterval(timer)
            onTimeoutRef.current?.()
            return
          }
          for (const id of Array.from(fallbackIds)) {
            try {
              const data = await call(`/tp/api/runs/${encodeURIComponent(id)}`)
              if (!alive || stopped) return
              const item = data.item as T | undefined
              if (item) {
                latestById.set(id, item)
                onUpdateRef.current(item)
              }
            } catch (err) {
              if (!alive || stopped) return
              onErrorRef.current?.(toErrorMessage(err))
            }
          }
        }
        void tick()
        timer = setInterval(() => {
          void tick()
        }, intervalMs)
      }

      const connectSse = async (): Promise<void> => {
        if (typeof EventSource === 'undefined') {
          for (const id of ids) fallbackIds.add(id)
          startFallbackPoller()
          return
        }
        let token: string
        try {
          token = await ensureToken()
        } catch {
          token = ''
        }
        if (!alive || stopped) return
        if (!token) {
          for (const id of ids) fallbackIds.add(id)
          startFallbackPoller()
          return
        }
        const wsId = getActiveWorkspaceId()
        for (const id of ids) {
          const qs = new URLSearchParams({ token })
          if (wsId) qs.set('workspaceId', wsId)
          const es = new EventSource(`/tp/api/runs/${encodeURIComponent(id)}/events?${qs.toString()}`)
          sources.set(id, es)
          es.addEventListener('snapshot', (ev) => {
            if (!alive || stopped) return
            try {
              const payload = JSON.parse((ev as MessageEvent).data) as { run?: T }
              if (payload.run) {
                latestById.set(id, payload.run)
                onUpdateRef.current(payload.run)
              }
            } catch {
              /* SSE snapshot 载荷非合法 JSON 时忽略，等待后续事件或轮询兜底 */
            }
          })
          es.addEventListener('step', (ev) => {
            if (!alive || stopped) return
            try {
              const payload = JSON.parse((ev as MessageEvent).data) as {
                step?: NonNullable<RunRecord['steps']>[number]
              }
              const prev = latestById.get(id)
              if (prev && payload.step) {
                const steps = Array.isArray(prev.steps) ? [...prev.steps] : []
                const idx = steps.findIndex((s) => s.index === payload.step!.index)
                if (idx >= 0) steps[idx] = payload.step
                else steps.push(payload.step)
                const next = { ...prev, status: 'running', steps } as T
                latestById.set(id, next)
                onUpdateRef.current(next)
              }
            } catch {
              /* SSE snapshot 载荷非合法 JSON 时忽略，等待后续事件或轮询兜底 */
            }
          })
          es.addEventListener('perf', (ev) => {
            if (!alive || stopped) return
            try {
              const payload = JSON.parse((ev as MessageEvent).data) as { perf?: Record<string, unknown> }
              const prev = latestById.get(id)
              if (prev && payload.perf) {
                const prevPerf =
                  'perf' in prev && prev.perf && typeof prev.perf === 'object'
                    ? (prev.perf as Record<string, unknown>)
                    : undefined
                const next = { ...prev, status: 'running', perf: { ...prevPerf, ...payload.perf } } as T
                latestById.set(id, next)
                onUpdateRef.current(next)
              }
            } catch {
              /* SSE snapshot 载荷非合法 JSON 时忽略，等待后续事件或轮询兜底 */
            }
          })
          es.addEventListener('done', (ev) => {
            if (!alive || stopped) return
            let settled = false
            try {
              const payload = JSON.parse((ev as MessageEvent).data) as { run?: T }
              if (payload.run) {
                latestById.set(id, payload.run)
                onUpdateRef.current(payload.run)
                settled = !isRunActive(String((payload.run as Record<string, unknown>).status ?? ''))
              }
            } catch {
              /* SSE snapshot 载荷非合法 JSON 时忽略，等待后续事件或轮询兜底 */
            }
            es.close()
            sources.delete(id)
            if (!settled) {
              fallbackIds.add(id)
              startFallbackPoller()
            }
          })
          es.onerror = () => {
            es.close()
            sources.delete(id)
            if (!alive || stopped) return
            fallbackIds.add(id)
            startFallbackPoller()
          }
        }
        timeoutHandle = setTimeout(() => {
          if (!alive || stopped) return
          stopped = true
          for (const es of sources.values()) es.close()
          sources.clear()
          if (timer) clearInterval(timer)
          onTimeoutRef.current?.()
        }, timeoutMs)
      }

      void connectSse()
      return () => {
        alive = false
        stopped = true
        for (const es of sources.values()) es.close()
        sources.clear()
        if (timer) clearInterval(timer)
        if (timeoutHandle) clearTimeout(timeoutHandle)
      }
    }, [idsKey, intervalMs, timeoutMs])
  }

  function RunCancelButton(props: {
    runId: string
    onCanceled: (run: RunRecord) => void
    onError?: (message: string) => void
  }): JSX.Element {
    const [busy, setBusy] = useState(false)
    const cancel = async (): Promise<void> => {
      setBusy(true)
      try {
        const data = await call(`/tp/api/runs/${encodeURIComponent(props.runId)}/cancel`, { method: 'POST' })
        props.onCanceled(data.item as RunRecord)
      } catch (err) {
        props.onError?.(toErrorMessage(err))
      } finally {
        setBusy(false)
      }
    }
    return h(
      'button',
      {
        type: 'button',
        className: 'tp-btn tp-btn-danger',
        disabled: busy,
        onClick: () => {
          void cancel()
        },
      },
      busy ? '取消中…' : '取消',
    )
  }

  return {
    HostConflictBanner,
    Badge,
    useAutoRefresh,
    useRunPolling,
    RunCancelButton,
  }
}
