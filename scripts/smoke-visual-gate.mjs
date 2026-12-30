#!/usr/bin/env node
/**
 * 窄屏视觉回归门禁与摘要脚本自动化冒烟测试（#473）。
 *
 * 零宿主、零原生依赖：使用 visual-baseline-diff.mjs 内置 PNG 编解码器构造合成图像，
 * 验证基线更新、无差异通过、观测模式上报、阻断模式退出码 1、Diff PNG 输出与 Markdown 摘要生成。
 */

import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { decodePng, encodePng } from './visual-baseline-diff.mjs'
import { formatVisualAuditSummary } from './visual-audit-summary.mjs'

const ROOT = resolve(new URL('..', import.meta.url).pathname)
const DIFF_SCRIPT = join(ROOT, 'scripts/visual-baseline-diff.mjs')
const SUMMARY_SCRIPT = join(ROOT, 'scripts/visual-audit-summary.mjs')

function makeSolidPng(width, height, r, g, b, patch = null) {
  const rgba = new Uint8Array(width * height * 4)
  for (let i = 0; i < width * height; i += 1) {
    rgba[i * 4] = r
    rgba[i * 4 + 1] = g
    rgba[i * 4 + 2] = b
    rgba[i * 4 + 3] = 255
  }
  if (patch) {
    for (let y = patch.y; y < patch.y + patch.h; y += 1) {
      for (let x = patch.x; x < patch.x + patch.w; x += 1) {
        const idx = (y * width + x) * 4
        rgba[idx] = patch.r
        rgba[idx + 1] = patch.g
        rgba[idx + 2] = patch.b
        rgba[idx + 3] = 255
      }
    }
  }
  return encodePng(width, height, rgba)
}

function runNode(script, args) {
  try {
    const stdout = execFileSync(process.execPath, [script, ...args], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    return { code: 0, stdout, stderr: '' }
  } catch (err) {
    return {
      code: err.status ?? 1,
      stdout: String(err.stdout || ''),
      stderr: String(err.stderr || ''),
    }
  }
}

const workDir = mkdtempSync(join(tmpdir(), 'tp-visual-gate-'))
try {
  const baselineDir = join(workDir, 'baseline')
  const currentDir = join(workDir, 'current')
  const diffDir = join(workDir, 'diff')
  const reportPath = join(workDir, 'visual-report.json')
  const auditPath = join(workDir, 'audit-report.json')
  const summaryPath = join(workDir, 'step-summary.md')

  mkdirSync(currentDir, { recursive: true })
  writeFileSync(join(currentDir, 'desktop-functional-cases.png'), makeSolidPng(20, 20, 240, 242, 245))
  writeFileSync(join(currentDir, 'mobile-api-interfaces.png'), makeSolidPng(20, 20, 30, 60, 120))
  writeFileSync(auditPath, JSON.stringify({ widths: [1440, 1024, 900], totalChecks: 48, failedCount: 0 }))

  // 1. --update 初始化基线
  const updateRes = runNode(DIFF_SCRIPT, ['--update', '--baseline-dir', baselineDir, '--current-dir', currentDir])
  assert.equal(updateRes.code, 0, `update 模式应成功: ${updateRes.stderr}`)
  assert.ok(existsSync(join(baselineDir, 'desktop-functional-cases.png')), '基线图 1 应已写入')
  assert.ok(existsSync(join(baselineDir, 'mobile-api-interfaces.png')), '基线图 2 应已写入')

  // 2. 无差异阻断模式应通过（退出码 0）
  const cleanRes = runNode(DIFF_SCRIPT, [
    '--baseline-dir',
    baselineDir,
    '--current-dir',
    currentDir,
    '--diff-dir',
    diffDir,
    '--threshold',
    '0.5',
    '--json',
    reportPath,
    '--fail-on-diff',
  ])
  assert.equal(cleanRes.code, 0, `无差异时 --fail-on-diff 应退出 0: ${cleanRes.stdout}`)
  const cleanReport = JSON.parse(readFileSync(reportPath, 'utf8'))
  assert.equal(cleanReport.summary.matched, 2)
  assert.equal(cleanReport.summary.changed, 0)

  // 3. 注入像素变更 + 新增截图 + 缺失截图
  writeFileSync(
    join(currentDir, 'desktop-functional-cases.png'),
    makeSolidPng(20, 20, 240, 242, 245, { x: 0, y: 0, w: 6, h: 6, r: 220, g: 38, b: 38 }),
  )
  unlinkSync(join(currentDir, 'mobile-api-interfaces.png'))
  writeFileSync(join(currentDir, 'mobile-defect-list.png'), makeSolidPng(20, 20, 15, 23, 42))

  // 3a. 观测模式（不传 --fail-on-diff）：应退出 0 并输出 diff PNG 与报告
  const observeRes = runNode(DIFF_SCRIPT, [
    '--baseline-dir',
    baselineDir,
    '--current-dir',
    currentDir,
    '--diff-dir',
    diffDir,
    '--threshold',
    '0.5',
    '--json',
    reportPath,
  ])
  assert.equal(observeRes.code, 0, '观测模式发现差异不应阻断')
  const observeReport = JSON.parse(readFileSync(reportPath, 'utf8'))
  assert.equal(observeReport.summary.changed, 1)
  assert.equal(observeReport.summary.added, 1)
  assert.equal(observeReport.summary.missing, 1)
  const diffPngPath = join(diffDir, 'desktop-functional-cases.png')
  assert.ok(existsSync(diffPngPath), '超阈值页面应生成 diff PNG')
  const decodedDiff = decodePng(readFileSync(diffPngPath))
  assert.equal(decodedDiff.width, 20)
  assert.equal(decodedDiff.height, 20)

  // 3b. 阻断模式（--fail-on-diff）：应退出 1
  const enforceRes = runNode(DIFF_SCRIPT, [
    '--baseline-dir',
    baselineDir,
    '--current-dir',
    currentDir,
    '--diff-dir',
    diffDir,
    '--threshold',
    '0.5',
    '--json',
    reportPath,
    '--fail-on-diff',
  ])
  assert.equal(enforceRes.code, 1, '阻断模式发现超阈值差异应退出码 1')

  // 4. 验证 Markdown Summary 生成（CLI + 导出函数）
  const sumRes = runNode(SUMMARY_SCRIPT, [
    '--audit-json',
    auditPath,
    '--visual-json',
    reportPath,
    '--mode',
    'enforce',
    '--output',
    summaryPath,
  ])
  assert.equal(sumRes.code, 0, `summary 生成应成功: ${sumRes.stderr}`)
  const summaryMd = readFileSync(summaryPath, 'utf8')
  assert.ok(summaryMd.includes('阻断模式（`enforce` / `--fail-on-diff`）'), '应包含阻断模式说明')
  assert.ok(summaryMd.includes('`desktop-functional-cases.png`'), '应列出超阈值差异文件')
  assert.ok(summaryMd.includes('9.00%'), '应包含准确差异率（36/400 = 9.00%）')
  assert.ok(summaryMd.includes('`mobile-api-interfaces.png`'), '应提示缺失基线页面')

  const updateMd = formatVisualAuditSummary(null, null, { mode: 'update' })
  assert.ok(updateMd.includes('基线更新模式'), 'update 模式摘要应正确渲染')

  console.log('smoke-visual-gate ok: update / clean / observe / enforce(exit=1) / diff-png / step-summary all verified')
} finally {
  rmSync(workDir, { recursive: true, force: true })
}
