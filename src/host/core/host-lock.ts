/**
 * 多宿主进程并发启动检测与轻量 PID 锁（P2 工程治理）。
 *
 * 锁文件写入系统临时目录（os.tmpdir），不触碰 ~/.dsh 配置目录；
 * 若检测到另一个存活的 TestPilot 宿主进程，记录结构化告警并在 /tp/api/health 暴露冲突信息，
 * 避免多实例并行写入导致内存列表快照静默覆盖。
 */
import { existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { tmpdir } from 'node:os'

export interface HostLockRecord {
  pid: number
  startedAt: string
  workerId?: string
}

export interface HostLockStatus {
  lockPath: string
  conflict: HostLockRecord | null
}

/** 运行期动态解析默认锁路径，便于测试通过 TP_HOST_LOCK_PATH / TESTPILOT_CACHE_DIR 隔离并发宿主检测。 */
export function resolveDefaultHostLockPath(): string {
  const explicit = process.env.TP_HOST_LOCK_PATH?.trim()
  if (explicit) return explicit
  const cacheDir = process.env.TESTPILOT_CACHE_DIR?.trim()
  if (cacheDir) return join(cacheDir, 'host.lock.json')
  return join(tmpdir(), 'dsh-testpilot-host.lock.json')
}

function isProcessAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false
  try {
    process.kill(pid, 0)
    return true
  } catch (err) {
    // EPERM 说明进程存在但无权发信号
    return (err as NodeJS.ErrnoException)?.code === 'EPERM'
  }
}

export function acquireHostLock(workerId?: string, lockPath = resolveDefaultHostLockPath()): HostLockStatus {
  let conflict: HostLockRecord | null = null
  try {
    if (existsSync(lockPath)) {
      const raw = JSON.parse(readFileSync(lockPath, 'utf8')) as Partial<HostLockRecord>
      if (typeof raw.pid === 'number' && raw.pid !== process.pid && isProcessAlive(raw.pid)) {
        conflict = {
          pid: raw.pid,
          startedAt: typeof raw.startedAt === 'string' ? raw.startedAt : '',
          ...(typeof raw.workerId === 'string' ? { workerId: raw.workerId } : {}),
        }
      }
    }
  } catch {
    // 锁文件损坏或不可读时按无冲突处理并重写
  }

  try {
    const next: HostLockRecord = {
      pid: process.pid,
      startedAt: new Date().toISOString(),
      ...(workerId ? { workerId } : {}),
    }
    mkdirSync(dirname(lockPath), { recursive: true })
    writeFileSync(lockPath, JSON.stringify(next), { encoding: 'utf8', mode: 0o600 })
  } catch {
    // 临时目录不可写时不阻断宿主启动
  }
  return { lockPath, conflict }
}

export function releaseHostLock(lockPath = resolveDefaultHostLockPath()): void {
  try {
    if (!existsSync(lockPath)) return
    const raw = JSON.parse(readFileSync(lockPath, 'utf8')) as Partial<HostLockRecord>
    if (raw.pid === process.pid) {
      unlinkSync(lockPath)
    }
  } catch {
    // 忽略退出清理异常
  }
}
