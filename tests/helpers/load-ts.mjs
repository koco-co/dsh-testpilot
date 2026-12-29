/**
 * 测试辅助：使用仓库既有 esbuild 在内存中打包并导入 TS 源码模块（复用 scripts/eval-*.mjs 模式）。
 */
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'

export async function loadTsModule(relativeToRoot) {
  const entry = fileURLToPath(new URL(`../../${relativeToRoot}`, import.meta.url))
  const bundled = await build({
    entryPoints: [entry],
    bundle: true,
    write: false,
    format: 'esm',
    platform: 'node',
    external: ['node:*'],
  })
  const moduleUrl = `data:text/javascript;base64,${Buffer.from(bundled.outputFiles[0].text).toString('base64')}`
  return import(moduleUrl)
}
