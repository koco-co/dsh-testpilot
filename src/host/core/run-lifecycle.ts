import type { Run } from '../../shared/entities.js'
import { nowIso } from './http.js'

interface RunsTableLike {
  get(key: string): Promise<Run | undefined>
  put(key: string, value: Run): Promise<unknown>
}

export const RUN_LEASE_MS = 60_000
export const RUN_WORKER_ID = `pid-${process.pid}-${Math.random().toString(36).slice(2, 6)}`
const TERMINAL_STATUSES = new Set<Run['status']>(['passed', 'failed', 'error', 'canceled', 'interrupted'])

export function isRunTerminalStatus(status: Run['status'] | string): boolean {
  return TERMINAL_STATUSES.has(status as Run['status'])
}

/**
 * 终态保护写回：若存储中该运行已进入终态（如已被用户取消），
 * 则拒绝覆盖，直接返回既有终态记录。
 */
export async function putRunIfNotTerminal(runs: RunsTableLike, nextRun: Run): Promise<Run> {
  const existing = await runs.get(nextRun.id)
  if (existing && isRunTerminalStatus(existing.status)) {
    return existing
  }
  await runs.put(nextRun.id, nextRun)
  return nextRun
}

/** 启动运行心跳定时器；若记录已结束或不再活跃则自动停止。 */
export function startRunHeartbeat(
  runs: RunsTableLike,
  runId: string,
  activeRuns: Map<string, AbortController>,
  intervalMs = 15_000,
): () => void {
  let stopped = false
  const timer = setInterval(() => {
    if (stopped || !activeRuns.has(runId)) {
      stop()
      return
    }
    void (async () => {
      try {
        const current = await runs.get(runId)
        if (!current || isRunTerminalStatus(current.status)) {
          stop()
          return
        }
        const at = nowIso()
        await runs.put(runId, {
          ...current,
          heartbeatAt: at,
          workerId: RUN_WORKER_ID,
          updatedAt: at,
        })
      } catch {
        // 心跳写入失败不中断主执行
      }
    })()
  }, intervalMs)
  if (typeof (timer as { unref?: () => void }).unref === 'function') {
    ;(timer as { unref: () => void }).unref()
  }
  function stop(): void {
    if (stopped) return
    stopped = true
    clearInterval(timer)
  }
  return stop
}
