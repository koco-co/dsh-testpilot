/**
 * 自包含 prepare 脚本：
 * - 从 github: 等 git 源安装时自动执行构建产出 dist/；
 * - 从 npm/tarball 安装时不含 src/，跳过构建直接使用随包发布的 dist/。
 */
import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const root = new URL('..', import.meta.url)
const srcEntry = fileURLToPath(new URL('src/host/index.ts', root))
const buildScript = fileURLToPath(new URL('scripts/build.mjs', root))

if (existsSync(srcEntry) && existsSync(buildScript)) {
  execFileSync(process.execPath, [buildScript], { stdio: 'inherit', cwd: fileURLToPath(root) })
}
