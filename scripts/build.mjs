/**
 * 构建脚本：src → dist。
 *
 * - host：esbuild 打包为单文件 ESM（node:*、yaml、ajv、playwright-core、mysql2、pg 外部化）。
 * - client：esbuild 打包为单文件 IIFE（避免顶层 lexical 声明污染 combo 脚本作用域；
 *   React 仍由 ModuleLoader factory 内 require('react') 提供，不打进产物）。
 */

import { build } from 'esbuild'
import { readdir, readFile, rm } from 'node:fs/promises'

const root = new URL('..', import.meta.url)
const abs = (p) => new URL(p, root).pathname

await rm(abs('dist'), { recursive: true, force: true })

// 拼接模块化样式表 src/client/styles/*.css（字典序），构建期注入避免运行时文件读取。
const styleDir = abs('src/client/styles')
const styleFiles = (await readdir(styleDir)).filter((f) => f.endsWith('.css')).sort()
const combinedCss = (await Promise.all(styleFiles.map((f) => readFile(`${styleDir}/${f}`, 'utf8')))).join('')

await build({
  entryPoints: [abs('src/client/client.tsx')],
  outfile: abs('dist/client/client.js'),
  bundle: true,
  format: 'iife',
  target: 'es2022',
  external: ['react', 'react-dom'],
  define: { __TP_CSS_TEXT__: JSON.stringify(combinedCss) },
  jsx: 'transform',
  jsxFactory: 'React.createElement',
  jsxFragment: 'React.Fragment',
  legalComments: 'none',
  logLevel: 'warning',
})

for (const entry of ['index', 'preset-agent']) {
  await build({
    entryPoints: [abs(`src/host/${entry}.ts`)],
    outfile: abs(`dist/host/${entry}.js`),
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: 'node22',
    external: ['node:*', 'yaml', 'ajv', 'playwright-core', 'mysql2', 'mysql2/promise', 'pg', 'ws', 'mqtt'],
    legalComments: 'none',
    logLevel: 'warning',
  })
}

// runner：独立子进程，CJS 产物（脚本内使用 require 加载用户脚本，且需在 node 下运行）。
for (const [entry, out] of [
  ['src/runner/web-runner.ts', 'dist/runner/web.cjs'],
  ['src/runner/app-runner.ts', 'dist/runner/app.cjs'],
  ['src/runner/scenario-script-runner.ts', 'dist/runner/scenario-script.cjs'],
]) {
  await build({
    entryPoints: [abs(entry)],
    outfile: abs(out),
    bundle: true,
    platform: 'node',
    format: 'cjs',
    target: 'node22',
    external: ['playwright-core', 'esbuild', 'node:*'],
    legalComments: 'none',
    logLevel: 'warning',
  })
}

// cli：纯 Node 本地命令行操作通道（零原生依赖，构建为 CJS 产物）。
await build({
  entryPoints: [abs('src/cli/index.ts')],
  outfile: abs('dist/cli/tp.cjs'),
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node22',
  external: ['node:*'],
  legalComments: 'none',
  logLevel: 'warning',
})

// 版本一致性：package.json 是唯一来源；文档中的「当前版本」锚点必须与之同步，发版漏改直接失败。
const pkg = JSON.parse(await readFile(abs('package.json'), 'utf8'))
const VERSION_ANCHORS = [
  ['README.md', /`v(\d+\.\d+\.\d+)`/],
  ['AGENTS.md', /## .*?（v(\d+\.\d+\.\d+)）/],
  ['docs/DETAIL.md', /^> 版本：v(\d+\.\d+\.\d+)/m],
  ['docs/product/roadmap.md', /适用版本：v(\d+\.\d+\.\d+)/],
  ['docs/architecture/overview.md', /适用版本：v(\d+\.\d+\.\d+)/],
]
const stale = []
for (const [file, pattern] of VERSION_ANCHORS) {
  const text = await readFile(abs(file), 'utf8')
  const match = text.match(pattern)
  if (!match) stale.push(`${file} 缺少版本锚点`)
  else if (match[1] !== pkg.version) stale.push(`${file} 为 v${match[1]}，package.json 为 v${pkg.version}`)
}
if (stale.length > 0) {
  console.error(`版本号不一致（package.json=${pkg.version}）：\n- ${stale.join('\n- ')}`)
  process.exit(1)
}

console.log(
  'build ok: dist/host/{index,preset-agent}.js, dist/client/client.js, dist/runner/{web,app,scenario-script}.cjs, dist/cli/tp.cjs',
)
