/**
 * testpilot 存储域定义（host 侧唯一真相）。
 *
 * 表清单与 docs/architecture/data-model.md §3 一一对应（共 45 张表）；
 * smoke 表保留用于安装与存储域自检。当前域版本 27，兼容读取 v1–v26 数据。
 */

import { z } from 'zod'
import {
  businessRuleSchema,
  clarificationSchema,
  defectSchema,
  docSchema,
  environmentSchema,
  fixtureSchema,
  dbConnectionSchema,
  sqlSnippetSchema,
  webFlowSchema,
  perfScenarioSchema,
  perfDatasetSchema,
  perfPlanSchema,
  perfCollectorSchema,
  deviceSchema,
  appScriptSchema,
  appFlowSchema,
  dependencyMappingSchema,
  caseSpecSchema,
  caseSpecSuggestionSchema,
  experienceSchema,
  auditLogSchema,
  importRecordSchema,
  generationRecordSchema,
  aiGenerationSchema,
  aiInvocationSchema,
  aiWriteBatchSchema,
  batchRunSchema,
  listViewSchema,
  automationBatchSchema,
  perfBaselineSchema,
  contractSourceSchema,
  interfaceContractSnapshotSchema,
  contractImportSessionSchema,
  functionModuleSchema,
  interfaceSchema,
  planSchema,
  projectSchema,
  runSchema,
  scenarioSchema,
  suiteSchema,
  testCaseSchema,
  testPointSchema,
  webScriptSchema,
} from '../shared/entities.js'

export const smokeSchema = z.object({
  id: z.string(),
  at: z.string(),
  note: z.string(),
})

export const settingSchema = z.object({
  key: z.string(),
  value: z.unknown(),
})

export const domainSpec = {
  name: 'testpilot',
  version: 27,
  compatibleVersions: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26],
  layout: 'per-record' as const,
  tables: {
    projects: { valueSchema: projectSchema },
    docs: { valueSchema: docSchema },
    testpoints: { valueSchema: testPointSchema },
    cases: { valueSchema: testCaseSchema },
    functionmodules: { valueSchema: functionModuleSchema },
    businessrules: { valueSchema: businessRuleSchema },
    interfaces: { valueSchema: interfaceSchema },
    environments: { valueSchema: environmentSchema },
    runs: { valueSchema: runSchema },
    defects: { valueSchema: defectSchema },
    casespecs: { valueSchema: caseSpecSchema },
    casespecsuggestions: { valueSchema: caseSpecSuggestionSchema },
    webscripts: { valueSchema: webScriptSchema },
    scenarios: { valueSchema: scenarioSchema },
    fixtures: { valueSchema: fixtureSchema },
    dbconnections: { valueSchema: dbConnectionSchema },
    sqlsnippets: { valueSchema: sqlSnippetSchema },
    webflows: { valueSchema: webFlowSchema },
    perfscenarios: { valueSchema: perfScenarioSchema },
    perfdatasets: { valueSchema: perfDatasetSchema },
    perfplans: { valueSchema: perfPlanSchema },
    perfcollectors: { valueSchema: perfCollectorSchema },
    devices: { valueSchema: deviceSchema },
    appscripts: { valueSchema: appScriptSchema },
    appflows: { valueSchema: appFlowSchema },
    suites: { valueSchema: suiteSchema },
    plans: { valueSchema: planSchema },
    clarifications: { valueSchema: clarificationSchema },
    settings: { valueSchema: settingSchema },
    experiences: { valueSchema: experienceSchema },
    auditlogs: { valueSchema: auditLogSchema },
    dependencymaps: { valueSchema: dependencyMappingSchema },
    importrecords: { valueSchema: importRecordSchema },
    generationrecords: { valueSchema: generationRecordSchema },
    aigenerations: { valueSchema: aiGenerationSchema },
    aiinvocations: { valueSchema: aiInvocationSchema },
    aiwritebatches: { valueSchema: aiWriteBatchSchema },
    batchruns: { valueSchema: batchRunSchema },
    listviews: { valueSchema: listViewSchema },
    automationbatches: { valueSchema: automationBatchSchema },
    perfbaselines: { valueSchema: perfBaselineSchema },
    contractsources: { valueSchema: contractSourceSchema },
    interfacecontractsnapshots: { valueSchema: interfaceContractSnapshotSchema },
    contractimportsessions: { valueSchema: contractImportSessionSchema },
    smoke: { valueSchema: smokeSchema },
  },
}

// 存储域表名受宿主校验（DSH UNIT_NAME_RE：小写字母开头，后接小写字母/数字/下划线）；
// 启动即校验，避免运行时才暴露。
const TABLE_NAME_RE = /^[a-z][a-z0-9_]*$/
for (const tableName of Object.keys(domainSpec.tables)) {
  if (!TABLE_NAME_RE.test(tableName)) {
    throw new Error(`存储表名不合法（需小写字母开头、只含小写字母与数字）：${tableName}`)
  }
}
