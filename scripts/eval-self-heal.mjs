/**
 * #285：用 36 组标准故障样本集回归定位器/契约自愈引擎，验证自愈成功率 ≥ 60% 且真实缺陷 0 误自愈。
 * 运行：node scripts/eval-self-heal.mjs
 */
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'

const datasetPath = fileURLToPath(new URL('./fixtures/self-heal-eval.json', import.meta.url))
const dataset = JSON.parse(readFileSync(datasetPath, 'utf8'))

if (!Array.isArray(dataset.samples) || dataset.samples.length < 30) {
  throw new Error(`自愈评测集至少需要 30 组独立样本，当前 ${dataset.samples?.length ?? 0} 组`)
}

const bundled = await build({
  entryPoints: [new URL('../src/shared/self-heal-engine.ts', import.meta.url).pathname],
  bundle: true,
  write: false,
  format: 'esm',
  platform: 'node',
})
const { healFailureCandidate } = await import(
  `data:text/javascript;base64,${Buffer.from(bundled.outputFiles[0].text).toString('base64')}`
)

let healableTotal = 0
let healedCorrect = 0
let unhealableTotal = 0
let falseHeals = 0
const byKind = {
  web: { total: 0, ok: 0 },
  app: { total: 0, ok: 0 },
  api: { total: 0, ok: 0 },
}

for (const sample of dataset.samples) {
  const res = healFailureCandidate(sample.input)
  const bucket = byKind[sample.input.kind]
  if (sample.expected.shouldHeal) {
    healableTotal += 1
    bucket.total += 1
    if (res.healed && res.patchedTarget === sample.expected.patchedTarget) {
      healedCorrect += 1
      bucket.ok += 1
    } else {
      console.error(
        `- 自愈未命中 ${sample.id}: 期望=${sample.expected.patchedTarget}，实际=${res.healed ? res.patchedTarget : '未自愈'} (${res.reason})`,
      )
    }
  } else {
    unhealableTotal += 1
    if (res.healed) {
      falseHeals += 1
      console.error(`- 真实缺陷误自愈 ${sample.id}: 不应自愈，实际=${res.patchedTarget} (${res.strategy})`)
    }
  }
}

const successRate = healableTotal === 0 ? 0 : healedCorrect / healableTotal
const threshold = dataset.minimumSuccessRate ?? 0.6
console.log(
  `定位器/契约自愈评测：共 ${dataset.samples.length} 组样本（可自愈 ${healableTotal} 组，不可自愈真实缺陷 ${unhealableTotal} 组），自愈成功 ${healedCorrect}/${healableTotal}（成功率 ${(successRate * 100).toFixed(1)}%，门槛 ${(threshold * 100).toFixed(0)}%），真实缺陷误自愈 ${falseHeals} 组`,
)
console.log(
  `分域命中：web ${byKind.web.ok}/${byKind.web.total}；app ${byKind.app.ok}/${byKind.app.total}；api ${byKind.api.ok}/${byKind.api.total}`,
)

if (successRate < threshold) process.exitCode = 1
if (falseHeals > 0) process.exitCode = 1
