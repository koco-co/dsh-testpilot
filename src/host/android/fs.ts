import { lstat, statfs } from 'node:fs/promises'
import { dirname } from 'node:path'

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
