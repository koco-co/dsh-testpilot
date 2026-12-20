/**
 * #279：用 50 组标准样本回归生产版功能用例 AI 预评审判据。
 * 运行：node scripts/eval-ai-prereview.mjs
 *
 * 直接打包并导入 src/shared/ai-pre-review.ts，不复制规则，确保数据与线上路由共用同一实现。
 */
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'

const datasetPath = fileURLToPath(new URL('./fixtures/ai-pre-review-eval.json', import.meta.url))
const dataset = JSON.parse(readFileSync(datasetPath, 'utf8'))
const keys = ['coverageOk', 'noDuplicate', 'specCompliant']

if (!Array.isArray(dataset.samples) || dataset.samples.length < 30) {
  throw new Error(`评测集至少需要 30 组独立样本，当前 ${dataset.samples?.length ?? 0} 组`)
}

const bundled = await build({
  entryPoints: [new URL('../src/shared/ai-pre-review.ts', import.meta.url).pathname],
  bundle: true,
  write: false,
  format: 'esm',
  platform: 'node',
})
const moduleUrl = `data:text/javascript;base64,${Buffer.from(bundled.outputFiles[0].text).toString('base64')}`
const { evaluateAiPreReview } = await import(moduleUrl)

let totalProblems = 0
let detected = 0
let falsePositives = 0
let exactGroups = 0
let failedGroups = 0
const totals = Object.fromEntries(keys.map((key) => [key, { expected: 0, detected: 0 }]))

for (const sample of dataset.samples) {
  const actual = evaluateAiPreReview(sample.candidate, sample.existingCases ?? [])
  let exact = true
  for (const key of keys) {
    if (typeof sample.expected?.[key] !== 'boolean') {
      throw new Error(`${sample.id} 的 expected.${key} 必须为布尔值`)
    }
    const expectedProblem = sample.expected[key] === false
    const actualProblem = actual[key] === false
    if (expectedProblem) {
      totalProblems += 1
      totals[key].expected += 1
      if (actualProblem) {
        detected += 1
        totals[key].detected += 1
      }
    } else if (actualProblem) {
      falsePositives += 1
    }
    if (expectedProblem !== actualProblem) {
      exact = false
      console.error(`- 未命中 ${sample.id} ${key}: 期望问题=${expectedProblem}，实际问题=${actualProblem}`)
    }
  }
  if (exact) exactGroups += 1
  else failedGroups += 1
}

const recall = totalProblems === 0 ? 0 : detected / totalProblems
const threshold = dataset.minimumRecall ?? 0.8
console.log(
  `AI 预评审评测：${dataset.samples.length} 组样本，预置真实问题 ${totalProblems} 项，检出 ${detected}/${totalProblems}（召回率 ${(recall * 100).toFixed(1)}%，门槛 ${(threshold * 100).toFixed(0)}%）`,
)
console.log(
  `分项召回：${keys.map((key) => `${key} ${totals[key].detected}/${totals[key].expected}`).join('；')}；完全命中样本 ${exactGroups}/${dataset.samples.length}，误报 ${falsePositives}，未完全命中 ${failedGroups}`,
)

if (totalProblems === 0) throw new Error('评测集没有预置问题，召回率无意义')
if (recall < threshold) process.exitCode = 1
if (falsePositives > 0) process.exitCode = 1
if (exactGroups !== dataset.samples.length) process.exitCode = 1
