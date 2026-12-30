/**
 * dsh-testpilot Host 端到端冒烟回归入口。
 *
 * 按业务域拆分为 scripts/smoke-host/00-harness.mjs .. 09-cli-ci-mock-features.mjs；
 * 本文件按原线性顺序串联执行并输出汇总报告，无需手动启动演示靶场（4173）。
 */

import { createSmokeHarness } from './smoke-host/00-harness.mjs'
import { runCoreApiAndCli } from './smoke-host/01-core-api-cli.mjs'
import { runWebSecurityAndFixtures } from './smoke-host/02-web-security-fixtures.mjs'
import { runBackupDbAndPerf } from './smoke-host/03-backup-db-perf.mjs'
import { runAppAndroidAndWorkspace } from './smoke-host/04-app-android-workspace.mjs'
import { runLifecycleBatchAndContracts } from './smoke-host/05-lifecycle-batch-contracts.mjs'
import { runSecurityTriageAndRegression } from './smoke-host/06-security-triage-regression.mjs'
import { runP0P1GuardsAndFlows } from './smoke-host/07-p0-p1-guards-and-flows.mjs'
import { runLocksAllowlistAndFilters } from './smoke-host/08-locks-allowlist-filters.mjs'
import { runCliCiMockAndFeatures } from './smoke-host/09-cli-ci-mock-features.mjs'

const ctx = await createSmokeHarness()
await runCoreApiAndCli(ctx)
await runWebSecurityAndFixtures(ctx)
await runBackupDbAndPerf(ctx)
await runAppAndroidAndWorkspace(ctx)
await runLifecycleBatchAndContracts(ctx)
await runSecurityTriageAndRegression(ctx)
await runP0P1GuardsAndFlows(ctx)
await runLocksAllowlistAndFilters(ctx)
await runCliCiMockAndFeatures(ctx)

const {
  analysis,
  asyncScenarioDone,
  binaryRun,
  blocked,
  br,
  canceled,
  clarification,
  congestionRuns,
  cs,
  defect,
  defectClosed,
  dep,
  doc,
  env,
  fixture,
  fm,
  formApi,
  funcCase,
  generatedIds,
  importHistory,
  imported,
  interfaceRun,
  jp,
  maskedVar,
  overview,
  plan,
  planRun,
  preset,
  registeredTools,
  runsList,
  scenario,
  scenarioGenerate,
  scenarioGenerateRun,
  scenarioRun,
  secretEnv,
  secretRun,
  settingsPatch,
  suite,
  suiteRun,
  toolDefect,
  toolGenerate,
  tp,
  uploadRun,
  webAsyncDone,
  webRun,
  webRunId,
  ws,
} = ctx
console.log('host smoke ok')
console.log(
  `- routes: ${['bootstrap', 'health', 'overview', 'docs', 'testpoints', 'cases', 'smoke', 'dependencies'].length} 组 API 通过`,
)
console.log(`- ids: ${doc.body.item.id}, ${tp.body.item.id}, ${cs.body.item.id}`)
console.log(
  `- overview: docs=${overview.body.counts.docs} tp=${overview.body.counts.testpoints} cases=${overview.body.counts.cases}`,
)
console.log(
  `- tools: ${registeredTools.size} 个内置工具（CLI-first 模式）；preset test-mode ${preset ? 'ok' : 'missing'}`,
)
console.log(
  `- v1.1: 生成用例=${generatedIds.join(',')} 场景生成=${scenarioGenerate.body.created.map((item) => item.id).join(',')} 生成并运行=${interfaceRun.body.run.id}/${scenarioGenerateRun.body.run.id} 工具生成=${toolGenerate.created[0].id}`,
)
console.log(
  `- m4: 功能模块=${fm.body.item.id} 规则=${br.body.item.id} 用例=${funcCase.body.item.id} settings.web=${settingsPatch.body.settings.modules.web}`,
)
console.log(
  `- deps: 接口=${dep.stats.registeredInterfaces} 关联=${dep.stats.linkedInterfaces} 映射=${dep.stats.mappingCount} 待验证=${dep.stats.pendingCount}`,
)
console.log(
  `- m3: scenario=${scenario.body.item.id} steps=${scenarioRun.body.run.steps.length} status=${scenarioRun.body.run.status} 变量=${scenarioRun.body.run.extracted.domain}`,
)
console.log(
  `- m4b: 归因=${analysis.body.analysis.rootCause.slice(0, 12)}… 缺陷=${defect.body.item.id}→${defectClosed.body.item.status} 工具建缺陷=${toolDefect.item.id}`,
)
console.log(
  `- m3b: webscript=${ws.body.item.id} run=${webRunId} status=${webRun.body.run.status} artifacts=${webRun.body.run.artifacts.join(',')}`,
)
console.log(`- m3c: 异步节点流=${asyncScenarioDone.id} 取消=${canceled.body.item.id} 异步Web=${webAsyncDone.id}`)
console.log(
  `- f10: 密钥环境=${secretEnv.body.item.id} 掩码=${maskedVar.masked} 并发上限=${congestionRuns[3].body.error?.slice(0, 8)}… 脱敏=${secretRun.body.run.request.headers.token}`,
)
console.log(
  `- v1.2: 夹具=${fixture.body.item.id} 待澄清=${clarification.body.item.id} 套件=${suite.body.item.id} 套件运行=${suiteRun.body.results[0].runId} 计划=${plan.body.item.id} 计划运行=${planRun.body.results[0].runId}`,
)
console.log(
  `- v1.18: multipart=${uploadRun.body.run.status} 二进制产物=${binaryRun.body.run.artifacts.join(',')} 表单导入=${formApi.id}`,
)
console.log(
  `- v1.19: 导入记录=${importHistory.body.items.length} 最新=${importHistory.body.items[0].id}/${importHistory.body.items[0].imported}新增`,
)
console.log(
  `- m2: import=${imported.body.imported} 环境=${env.body.item.id} runs=${runsList.body.items.length} 非回环被拒=${blocked.body.result.error ? 'yes' : 'no'} 5断言=${jp.body.result.assertions.length}/提取=${Object.keys(jp.body.run.extracted).join(',')}`,
)
