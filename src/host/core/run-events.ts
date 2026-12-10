/** 运行实时事件总线：支撑 GET /tp/api/runs/:id/events（SSE），替代前端定时轮询。 */

import type { PerfResult, Run, RunStep } from '../../shared/entities.js'

export type RunStreamEvent =
  | { type: 'snapshot'; run: Run; at: string }
  | { type: 'step'; runId: string; step: RunStep; totalSteps?: number; at: string }
  | { type: 'perf'; runId: string; perf: Partial<PerfResult>; elapsedMs: number; at: string }
  | { type: 'log'; runId: string; level: 'info' | 'warn' | 'error'; message: string; at: string }
  | { type: 'done'; run: Run; at: string }

type Listener = (event: RunStreamEvent) => void

interface RunChannel {
  listeners: Set<Listener>
  history: RunStreamEvent[]
  done: boolean
  cleanupTimer?: ReturnType<typeof setTimeout>
}

const MAX_HISTORY = 120
const CHANNEL_TTL_MS = 60_000
const channels = new Map<string, RunChannel>()

function getOrCreateChannel(runId: string): RunChannel {
  let ch = channels.get(runId)
  if (!ch) {
    ch = { listeners: new Set(), history: [], done: false }
    channels.set(runId, ch)
  }
  return ch
}

export function emitRunEvent(runId: string, event: RunStreamEvent): void {
  const ch = getOrCreateChannel(runId)
  ch.history.push(event)
  if (ch.history.length > MAX_HISTORY) ch.history.splice(0, ch.history.length - MAX_HISTORY)
  if (event.type === 'done') {
    ch.done = true
    if (ch.cleanupTimer) clearTimeout(ch.cleanupTimer)
    ch.cleanupTimer = setTimeout(() => {
      channels.delete(runId)
    }, CHANNEL_TTL_MS)
    ch.cleanupTimer.unref?.()
  }
  for (const listener of ch.listeners) {
    try {
      listener(event)
    } catch {
      // 单个 SSE 订阅者异常不影响其他监听者或主执行流程
    }
  }
}

export function subscribeRunEvents(
  runId: string,
  listener: Listener,
): { history: RunStreamEvent[]; done: boolean; unsubscribe: () => void } {
  const ch = getOrCreateChannel(runId)
  ch.listeners.add(listener)
  return {
    history: [...ch.history],
    done: ch.done,
    unsubscribe: () => {
      ch.listeners.delete(listener)
    },
  }
}

export function clearAllRunEventChannels(): void {
  for (const ch of channels.values()) {
    if (ch.cleanupTimer) clearTimeout(ch.cleanupTimer)
    ch.listeners.clear()
  }
  channels.clear()
}
