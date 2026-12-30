#!/usr/bin/env node
/**
 * #180 design-token guard (static part, safe for hosted CI).
 * Dynamic 50-page measurements are done against a running audit host; this
 * guard keeps the source-side invariants and prints the live-audit thresholds.
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const stylesDir = path.join(root, 'src/client/styles')
const styleFiles = fs
  .readdirSync(stylesDir)
  .filter((f) => f.endsWith('.css'))
  .sort()
const cssChunks = styleFiles.map((file) => ({
  file,
  content: fs.readFileSync(path.join(stylesDir, file), 'utf8'),
}))
const css = cssChunks.map((c) => c.content).join('')

function findClose(s, i) {
  let depth = 1,
    quote = '',
    escaped = false
  for (let j = i + 1; j < s.length; j++) {
    const c = s[j]
    if (quote) {
      if (escaped) escaped = false
      else if (c === '\\') escaped = true
      else if (c === quote) quote = ''
      continue
    }
    if (c === '"' || c === "'") {
      quote = c
      continue
    }
    if (c === '/' && s[j + 1] === '*') {
      const k = s.indexOf('*/', j + 2)
      j = k < 0 ? s.length : k + 1
      continue
    }
    if (c === '{') depth++
    else if (c === '}' && --depth === 0) return j
  }
  throw new Error('unclosed CSS block')
}

function splitTop(s) {
  const out = []
  let at = 0,
    depth = 0,
    quote = '',
    escaped = false
  for (let i = 0; i < s.length; i++) {
    const c = s[i]
    if (quote) {
      if (escaped) escaped = false
      else if (c === '\\') escaped = true
      else if (c === quote) quote = ''
      continue
    }
    if (c === '"' || c === "'") {
      quote = c
      continue
    }
    if (c === '(' || c === '[') depth++
    else if (c === ')' || c === ']') depth--
    else if (c === ',' && depth === 0) {
      out.push(s.slice(at, i))
      at = i + 1
    }
  }
  out.push(s.slice(at))
  return out
}

const norm = (s) =>
  s
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\s+/g, ' ')
    .trim()
const rules = []
function walk(a, b, contexts) {
  let i = a
  while (i < b) {
    while (i < b && /\s/.test(css[i])) i++
    if (i >= b) break
    if (css.startsWith('/*', i)) {
      const k = css.indexOf('*/', i + 2)
      i = k < 0 ? b : k + 2
      continue
    }
    const open = css.indexOf('{', i)
    if (open < 0 || open >= b) break
    const close = findClose(css, open)
    const header = css
      .slice(i, open)
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/\s+/g, ' ')
      .trim()
    if (header.startsWith('@')) {
      walk(open + 1, close, [...contexts, header])
    } else {
      const at = contexts.join(' › ')
      for (const raw of splitTop(header)) {
        const selector = norm(raw)
        if (selector) rules.push({ selector, at })
      }
    }
    i = close + 1
  }
}
walk(0, css.length, [])

const byContext = new Map()
for (const r of rules) {
  const key = `${r.at}\u0000${r.selector}`
  byContext.set(key, (byContext.get(key) ?? 0) + 1)
}
const duplicates = [...byContext].filter(([, count]) => count > 1)
const contextsBySelector = new Map()
for (const r of rules) {
  const contexts = contextsBySelector.get(r.selector) ?? new Set()
  contexts.add(r.at)
  contextsBySelector.set(r.selector, contexts)
}
const acrossContexts = [...contextsBySelector.values()].filter((contexts) => contexts.size > 1).length

const noComments = css.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '))
const hexOutsideTokens = []
for (const chunk of cssChunks) {
  const noCommentsChunk = chunk.content.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '))
  noCommentsChunk.split('\n').forEach((line, index) => {
    if (/#(?:[0-9a-fA-F]{3,8})\b/.test(line) && !line.trim().startsWith('--tp-')) {
      hexOutsideTokens.push(`${chunk.file}:${index + 1}: ${line.trim().slice(0, 120)}`)
    }
  })
}

const tokenValue = (kind) =>
  new Map([...css.matchAll(new RegExp(`(--tp-${kind}-[\\w-]+)\\s*:\\s*([^;]+);`, 'g'))].map((m) => [m[1], m[2].trim()]))
const fonts = tokenValue('fs')
const radii = tokenValue('radius')
const shadows = tokenValue('shadow')
const minFont = Math.min(...[...fonts.values()].map((v) => parseFloat(v)))
const thresholds = { fontSizes: 6, radii: 5, shadows: 3, minTextPx: 12 }
const staticTokens = { fontSizes: fonts.size, radii: radii.size, shadows: shadows.size, minFontPx: minFont }

console.log('design-token-audit')
console.log(
  `thresholds: font-size<=${thresholds.fontSizes}, border-radius<=${thresholds.radii}, box-shadow<=${thresholds.shadows}, min-text>=${thresholds.minTextPx}px`,
)
console.log(
  `static-tokens: font-size=${staticTokens.fontSizes}, radius=${staticTokens.radii}, shadow=${staticTokens.shadows}, min-font=${staticTokens.minFontPx}px`,
)
console.log(`same-context duplicate selectors: ${duplicates.length}`)
console.log(`cross-context responsive overrides (allowed): ${acrossContexts}`)
console.log(`token hex count (allowed): ${(noComments.match(/--tp-[\w-]+\s*:[^;]*#[0-9a-fA-F]{3,8}/g) ?? []).length}`)
console.log(`component hex outside token declarations: ${hexOutsideTokens.length}`)

let failed = false
if (duplicates.length) {
  failed = true
  console.error('duplicate selectors:', duplicates.slice(0, 20))
}
if (hexOutsideTokens.length) {
  failed = true
  console.error('hex outside tokens:', hexOutsideTokens.slice(0, 20))
}
if (fonts.size > thresholds.fontSizes) {
  failed = true
  console.error('too many font-size tokens')
}
if (radii.size > thresholds.radii) {
  failed = true
  console.error('too many radius tokens')
}
if (shadows.size > thresholds.shadows) {
  failed = true
  console.error('too many shadow tokens')
}
if (!Number.isFinite(minFont) || minFont < thresholds.minTextPx) {
  failed = true
  console.error('font token below minimum')
}
if (failed) process.exit(1)
