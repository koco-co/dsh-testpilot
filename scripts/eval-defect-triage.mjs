/**
 * #286：用 32 组套件批量归因聚类样本 + 40 组全状态相似缺陷防重样本回归生产引擎：
 * - 聚类准确率 ≥ 75%
 * - 防重命中率 ≥ 85% 且误合并率 ≤ 5%
 * 运行：node scripts/eval-defect-triage.mjs
 */
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'

const datasetPath = fileURLToPath(new URL('./fixtures/defect-triage-eval.json', import.meta.url))
const dataset = JSON.parse(readFileSync(datasetPath, 'utf8'))

if (!Array.isArray(dataset.clusterSamples) || dataset.clusterSamples.length < 30) {
  throw new Error(`批量聚类评测集至少需要 30 组样本，当前 ${dataset.clusterSamples?.length ?? 0} 组`)
}
if (!Array.isArray(dataset.dedupSamples) || dataset.dedupSamples.length < 30) {
  throw new Error(`相似防重评测集至少需要 30 组样本，当前 ${dataset.dedupSamples?.length ?? 0} 组`)
}

const bundled = await build({
  entryPoints: [new URL('../src/shared/defect-triage.ts', import.meta.url).pathname],
  bundle: true,
  write: false,
  format: 'esm',
  platform: 'node',
})
const { clusterFailedRuns, checkDefectDedup } = await import(
  `data:text/javascript;base64,${Buffer.from(bundled.outputFiles[0].text).toString('base64')}`
)

/* ---------- 1. 套件批量归因聚类评测 ---------- */
const canonicalPartition = (groups) =>
  groups
    .map((g) => [...g].sort().join(','))
    .sort()
    .join('|')

let clusterCorrect = 0
for (const sample of dataset.clusterSamples) {
  const clusters = clusterFailedRuns(sample.failures)
  const actualPart = canonicalPartition(clusters.map((c) => c.runIds))
  const expectedPart = canonicalPartition(sample.expectedGroups)
  if (actualPart === expectedPart) {
    clusterCorrect += 1
  } else {
    console.error(`- 聚类偏差 ${sample.id}: 期望=${expectedPart}，实际=${actualPart}`)
  }
}
const clusterAcc = clusterCorrect / dataset.clusterSamples.length

/* ---------- 2. 全状态相似缺陷防重评测 ---------- */
const nowMs = Date.parse(dataset.referenceTime ?? '2026-12-20T00:00:00Z')
let dupExpected = 0
let dupHit = 0
let nonDupExpected = 0
let falseMerge = 0

for (const sample of dataset.dedupSamples) {
  const res = checkDefectDedup(sample.candidate, sample.existingDefects, sample.windowDays ?? 30, nowMs)
  const isDupExpected = sample.expectedRecommendation !== 'create_new'
  if (isDupExpected) {
    dupExpected += 1
    if (res.recommendation === sample.expectedRecommendation) {
      dupHit += 1
    } else {
      console.error(`- 防重未命中 ${sample.id}: 期望=${sample.expectedRecommendation}，实际=${res.recommendation}`)
    }
  } else {
    nonDupExpected += 1
    if (res.recommendation !== 'create_new') {
      falseMerge += 1
      console.error(`- 防重误合并 ${sample.id}: 期望=create_new，实际=${res.recommendation}`)
    }
  }
}

const dedupHitRate = dupExpected === 0 ? 0 : dupHit / dupExpected
const falseMergeRate = nonDupExpected === 0 ? 0 : falseMerge / nonDupExpected

console.log(
  `批量归因聚类评测：${dataset.clusterSamples.length} 组样本，准确聚类 ${clusterCorrect}/${dataset.clusterSamples.length}（准确率 ${(clusterAcc * 100).toFixed(1)}%，门槛 75%）`,
)
console.log(
  `全状态相似防重评测：${dataset.dedupSamples.length} 组样本（应命中 ${dupExpected} 组 / 应新建 ${nonDupExpected} 组），命中率 ${dupHit}/${dupExpected}（${(dedupHitRate * 100).toFixed(1)}%，门槛 85%），误合并率 ${falseMerge}/${nonDupExpected}（${(falseMergeRate * 100).toFixed(1)}%，门槛 ≤5%）`,
)

if (clusterAcc < 0.75) process.exitCode = 1
if (dedupHitRate < 0.85) process.exitCode = 1
if (falseMergeRate > 0.05) process.exitCode = 1
