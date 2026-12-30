#!/usr/bin/env node
/**
 * 空状态 CTA 静态审计：
 * Empty 只负责下一步引导，不承担页级唯一主操作。
 * 空态 action 中的 Button / NavButton / 原生 button 不得使用 primary 或 danger 实心样式。
 *
 * 运行：pnpm audit:empty
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const CLIENT_DIR = path.join(ROOT, 'src/client')
const DISALLOWED_VARIANTS = new Set(['primary', 'danger'])
const DISALLOWED_CLASS = /(?:^|\s)tp-btn-(?:primary|danger)(?:\s|$)/

function walkFiles(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) return walkFiles(full)
    return /\.(?:ts|tsx)$/.test(entry.name) ? [full] : []
  })
}

let emptyCount = 0
let actionCount = 0
const violations = []

for (const file of walkFiles(CLIENT_DIR)) {
  const source = fs.readFileSync(file, 'utf8')
  const kind = file.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS
  const sf = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, kind)
  const relative = path.relative(ROOT, file)

  function scanAction(node) {
    if (ts.isPropertyAssignment(node)) {
      const name = node.name.getText(sf)
      if (
        name === 'variant' &&
        ts.isStringLiteral(node.initializer) &&
        DISALLOWED_VARIANTS.has(node.initializer.text)
      ) {
        const line = sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1
        violations.push(`${relative}:${line} Empty action 使用 variant:'${node.initializer.text}'`)
      }
      if (name === 'className' && DISALLOWED_CLASS.test(node.initializer.getText(sf).replace(/['"`]/g, ''))) {
        const line = sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1
        violations.push(`${relative}:${line} Empty action 使用 tp-btn-primary/danger`)
      }
    }
    ts.forEachChild(node, scanAction)
  }

  function visit(node) {
    if (
      ts.isCallExpression(node) &&
      node.expression.getText(sf) === 'h' &&
      node.arguments.length >= 2 &&
      node.arguments[0].getText(sf) === 'Empty'
    ) {
      emptyCount += 1
      const props = node.arguments[1]
      if (ts.isObjectLiteralExpression(props)) {
        const action = props.properties.find((prop) => prop.name?.getText(sf) === 'action')
        if (action) {
          actionCount += 1
          scanAction(action)
        }
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(sf)
}

if (emptyCount < 40 || actionCount < 40) {
  console.error(`✗ 空状态 CTA 审计未能覆盖足够样本：Empty=${emptyCount} action=${actionCount}`)
  process.exit(1)
}
if (violations.length) {
  console.error(`✗ 空状态 CTA 审计失败（${violations.length}）：`)
  for (const violation of violations) console.error(`  - ${violation}`)
  process.exit(1)
}
console.log(
  `✓ 空状态 CTA 审计通过：${emptyCount} 个 Empty，${actionCount} 个 action；全部为次级样式，无 primary/danger。`,
)
