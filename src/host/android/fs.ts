import { lstat, statfs } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'

const ANDROID_ANSI_PATTERN = new RegExp(String.fromCharCode(27) + '\\[[0-9;]*[A-Za-z]', 'g')

/** 解析 Android AVD 目录：显式注入优先，其次 ANDROID_AVD_HOME，默认 ~/.android/avd。 */
export function resolveAvdHome(override?: string): string {
  return override ?? process.env.ANDROID_AVD_HOME ?? join(homedir(), '.android', 'avd')
}

/** 追加一条 Android 后台任务日志（剥离 ANSI 控制符、附带 UTC 时间戳、限制总行数并更新时间）。 */
export function appendAndroidJobLog(
  job: { logs: string[]; updatedAt: string },
  line: string,
  now: () => Date,
  maxLogs: number,
): void {
  const text = line.replace(ANDROID_ANSI_PATTERN, '').trim()
  if (!text) return
  const ts = now().toISOString()
  job.logs.push('[' + ts.slice(11, 19) + '] ' + text.slice(0, 500))
  if (job.logs.length > maxLogs) job.logs.splice(0, job.logs.length - maxLogs)
  job.updatedAt = ts
}

/** 路径是否存在；用 lstat 避免跟随符号链接导致悬空链接误判。 */
export async function pathExists(path: string): Promise<boolean> {
  try {
    await lstat(path)
    return true
  } catch {
    return false
  }
}

/** 从目标目录向上找到第一个可 statfs 的父目录，返回可用字节数（不可用返回 null）。 */
export async function freeDiskBytes(path: string): Promise<number | null> {
  let current = path
  for (let depth = 0; depth < 12; depth += 1) {
    try {
      const stats = await statfs(current)
      return Number(stats.bavail) * Number(stats.bsize)
    } catch {
      const parent = dirname(current)
      if (parent === current) return null
      current = parent
    }
  }
  return null
}
