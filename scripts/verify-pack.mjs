/**
 * 发布产物完整性检查：执行 pnpm pack 并校验 tarball 内容与 package.json exports/bin 一致，
 * 防止漏打构建产物、技能文件或泄漏 artifacts/ / .env 等本地文件。
 */
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const pkg = JSON.parse(readFileSync('package.json', 'utf8'))
const tmpDir = mkdtempSync(join(tmpdir(), 'tp-pack-check-'))

try {
  execFileSync('pnpm', ['pack', '--pack-destination', tmpDir], { stdio: 'pipe' })
  const tgz = join(tmpDir, `${pkg.name}-${pkg.version}.tgz`)
  const listOut = execFileSync('tar', ['-tzf', tgz], { encoding: 'utf8' })
  const files = new Set(
    listOut
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean),
  )

  const required = [
    'package/package.json',
    'package/cordis.patch.yml',
    'package/icon.svg',
    'package/docs/DETAIL.md',
    'package/dist/host/index.js',
    'package/dist/host/preset-agent.js',
    'package/dist/client/client.js',
    'package/dist/runner/web.cjs',
    'package/dist/runner/app.cjs',
    'package/dist/runner/scenario-script.cjs',
    'package/dist/cli/tp.cjs',
  ]
  const missing = required.filter((f) => !files.has(f))

  for (const exp of Object.values(pkg.exports ?? {})) {
    if (typeof exp !== 'string' || exp.includes('*')) continue
    const normalized = `package/${exp.replace(/^\.\//, '')}`
    if (!files.has(normalized) && !missing.includes(normalized)) missing.push(normalized)
  }
  for (const binPath of Object.values(pkg.bin ?? {})) {
    if (typeof binPath !== 'string') continue
    const normalized = `package/${binPath.replace(/^\.\//, '')}`
    if (!files.has(normalized) && !missing.includes(normalized)) missing.push(normalized)
  }

  const forbidden = [...files].filter(
    (f) => f.startsWith('package/artifacts/') || /(^|\/)\.env(\.|$)/.test(f) || f.startsWith('package/.git/'),
  )
  const skillFiles = [...files].filter((f) => /^package\/skills\/[^/]+\/SKILL\.md$/.test(f))
  const localeFiles = [...files].filter((f) => /^package\/locale\/[^/]+\.json$/.test(f))

  if (missing.length > 0) throw new Error(`tarball 缺少必需文件：\n- ${missing.join('\n- ')}`)
  if (forbidden.length > 0) throw new Error(`tarball 包含禁止泄漏的文件：\n- ${forbidden.join('\n- ')}`)
  if (skillFiles.length < 8) throw new Error(`tarball 中 skills/*/SKILL.md 数量异常：${skillFiles.length}`)
  if (localeFiles.length === 0) throw new Error('tarball 缺少 locale/*.json')

  console.log(
    `verify-pack ok: ${files.size} files, ${skillFiles.length} skills, ${localeFiles.length} locales, 0 missing, 0 leaked`,
  )
} finally {
  rmSync(tmpDir, { recursive: true, force: true })
}
