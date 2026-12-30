/**
 * 全仓类型强转静态门禁（#502 / #503 / #504）：
 * 递归扫描 src/**\/*.{ts,tsx}（忽略注释行），阻断新增的 `as unknown as` 与 `as any`，
 * 防止绕过 TypeScript 编译期检查写入畸形记录或破坏运行契约。
 *
 * 运行：pnpm check:types
 */
import fs from 'node:fs'
import path from 'node:path'

const root = process.cwd()
const TARGET_DIRS = ['src']

/** 显式白名单：仅允许极少数跨标准库/合成事件桥接。 */
const ALLOWLIST = [
  {
    file: 'src/host/android/apps.ts',
    pattern: /Readable\.fromWeb\(response\.body as unknown as import\('node:stream\/web'\)\.ReadableStream\)/,
  },
  {
    file: 'src/client/ui/primitives.ts',
    pattern: /as unknown as React\.ChangeEvent<HTMLSelectElement>/,
  },
]

const FORBIDDEN = [
  { name: 'as unknown as', regex: /\bas\s+unknown\s+as\b/ },
  { name: 'as any', regex: /\bas\s+any\b/ },
]

function collectTsFiles(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) collectTsFiles(full, out)
    else if (entry.isFile() && (entry.name.endsWith('.ts') || entry.name.endsWith('.tsx'))) out.push(full)
  }
  return out
}

const files = TARGET_DIRS.flatMap((rel) => collectTsFiles(path.join(root, rel))).sort()
const violations = []
let allowlistedHits = 0

for (const absPath of files) {
  const relPath = path.relative(root, absPath).split(path.sep).join('/')
  const lines = fs.readFileSync(absPath, 'utf8').split('\n')
  let inBlockComment = false

  for (let i = 0; i < lines.length; i += 1) {
    const raw = lines[i]
    const trimmed = raw.trim()
    if (inBlockComment) {
      if (trimmed.includes('*/')) inBlockComment = false
      continue
    }
    if (trimmed.startsWith('/*')) {
      if (!trimmed.includes('*/')) inBlockComment = true
      continue
    }
    if (trimmed.startsWith('//') || trimmed.startsWith('*')) continue

    for (const rule of FORBIDDEN) {
      if (!rule.regex.test(raw)) continue
      const allowed = ALLOWLIST.some((entry) => entry.file === relPath && entry.pattern.test(raw))
      if (allowed) {
        allowlistedHits += 1
        continue
      }
      violations.push({ file: relPath, line: i + 1, rule: rule.name, text: trimmed })
    }
  }
}

if (violations.length > 0) {
  console.error(`✗ check-host-types 失败：发现 ${violations.length} 处禁止的类型强转（请改用显式类型标注）：`)
  for (const v of violations) {
    console.error(`  - ${v.file}:${v.line} [${v.rule}] ${v.text}`)
  }
  process.exit(1)
}

console.log(
  `✓ check-host-types 通过：已扫描 ${files.length} 个 src/**/*.{ts,tsx} 文件，0 处违规强转（白名单 ${allowlistedHits} 处）。`,
)
