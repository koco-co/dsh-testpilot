/**
 * 实体注册表（Host 存储表、编号前缀、工作区隔离与备份重映射的唯一真相）。
 *
 * 新增实体时只需在此登记一项，domainSpec、PREFIX、CounterKind、
 * GLOBAL_UNSCOPED_TABLES 及 backup.ts 前缀映射表均由本表派生。
 */

import { z, type ZodTypeAny } from 'zod'
import {
  aiGenerationSchema,
  aiInvocationSchema,
  aiWriteBatchSchema,
  apiSpecSchema,
  appFlowSchema,
  appScriptSchema,
  auditLogSchema,
  automationBatchSchema,
  batchRunSchema,
  businessRuleSchema,
  caseSpecSchema,
  caseSpecSuggestionSchema,
  clarificationSchema,
  contractImportSessionSchema,
  contractSourceSchema,
  dbConnectionSchema,
  defectSchema,
  dependencyMappingSchema,
  deviceSchema,
  docSchema,
  environmentSchema,
  experienceSchema,
  fixtureSchema,
  functionModuleSchema,
  generationRecordSchema,
  importRecordSchema,
  interfaceContractSnapshotSchema,
  interfaceSchema,
  listViewSchema,
  perfBaselineSchema,
  perfCollectorSchema,
  perfDatasetSchema,
  perfPlanSchema,
  perfScenarioSchema,
  planSchema,
  projectSchema,
  runSchema,
  scenarioSchema,
  sqlSnippetSchema,
  suiteSchema,
  testCaseSchema,
  testPointSchema,
  webFlowSchema,
  webScriptSchema,
} from '../../shared/entities.js'

export const smokeSchema = z.object({
  id: z.string(),
  at: z.string(),
  note: z.string(),
})

export const settingSchema = z.object({
  key: z.string(),
  value: z.unknown(),
})

export interface EntityDefinition<
  TTable extends string = string,
  TCounter extends string | null = string | null,
  TPrefix extends string | null = string | null,
> {
  readonly table: TTable
  readonly schema: ZodTypeAny
  readonly counterKind: TCounter
  readonly idPrefix: TPrefix
  readonly scoped: boolean
  readonly backup: 'global' | 'workspace'
  readonly backupPrefixMode: 'strict' | 'loose' | 'none'
}

export const ENTITY_REGISTRY = [
  {
    table: 'projects',
    schema: projectSchema,
    counterKind: null,
    idPrefix: null,
    scoped: false,
    backup: 'global',
    backupPrefixMode: 'none',
  },
  {
    table: 'docs',
    schema: docSchema,
    counterKind: 'doc',
    idPrefix: 'DOC',
    scoped: true,
    backup: 'workspace',
    backupPrefixMode: 'strict',
  },
  {
    table: 'testpoints',
    schema: testPointSchema,
    counterKind: 'tp',
    idPrefix: 'TP',
    scoped: true,
    backup: 'workspace',
    backupPrefixMode: 'strict',
  },
  {
    table: 'cases',
    schema: testCaseSchema,
    counterKind: 'case',
    idPrefix: 'CASE',
    scoped: true,
    backup: 'workspace',
    backupPrefixMode: 'strict',
  },
  {
    table: 'functionmodules',
    schema: functionModuleSchema,
    counterKind: 'mod',
    idPrefix: 'MOD',
    scoped: true,
    backup: 'workspace',
    backupPrefixMode: 'strict',
  },
  {
    table: 'businessrules',
    schema: businessRuleSchema,
    counterKind: 'br',
    idPrefix: 'BR',
    scoped: true,
    backup: 'workspace',
    backupPrefixMode: 'strict',
  },
  {
    table: 'interfaces',
    schema: interfaceSchema,
    counterKind: 'api',
    idPrefix: 'API',
    scoped: true,
    backup: 'workspace',
    backupPrefixMode: 'strict',
  },
  {
    table: 'environments',
    schema: environmentSchema,
    counterKind: 'env',
    idPrefix: 'ENV',
    scoped: true,
    backup: 'workspace',
    backupPrefixMode: 'strict',
  },
  {
    table: 'runs',
    schema: runSchema,
    counterKind: 'run',
    idPrefix: 'RUN',
    scoped: true,
    backup: 'workspace',
    backupPrefixMode: 'strict',
  },
  {
    table: 'defects',
    schema: defectSchema,
    counterKind: 'bug',
    idPrefix: 'BUG',
    scoped: true,
    backup: 'workspace',
    backupPrefixMode: 'strict',
  },
  {
    table: 'casespecs',
    schema: caseSpecSchema,
    counterKind: 'cspec',
    idPrefix: 'CSPEC',
    scoped: true,
    backup: 'workspace',
    backupPrefixMode: 'strict',
  },
  {
    table: 'casespecsuggestions',
    schema: caseSpecSuggestionSchema,
    counterKind: 'csug',
    idPrefix: 'CSUG',
    scoped: true,
    backup: 'workspace',
    backupPrefixMode: 'strict',
  },
  {
    table: 'apispecs',
    schema: apiSpecSchema,
    counterKind: 'aspec',
    idPrefix: 'ASPEC',
    scoped: true,
    backup: 'workspace',
    backupPrefixMode: 'strict',
  },
  {
    table: 'webscripts',
    schema: webScriptSchema,
    counterKind: 'web',
    idPrefix: 'WEB',
    scoped: true,
    backup: 'workspace',
    backupPrefixMode: 'strict',
  },
  {
    table: 'scenarios',
    schema: scenarioSchema,
    counterKind: 'scenario',
    idPrefix: 'SCN',
    scoped: true,
    backup: 'workspace',
    backupPrefixMode: 'strict',
  },
  {
    table: 'fixtures',
    schema: fixtureSchema,
    counterKind: 'fixture',
    idPrefix: 'FIX',
    scoped: true,
    backup: 'workspace',
    backupPrefixMode: 'strict',
  },
  {
    table: 'dbconnections',
    schema: dbConnectionSchema,
    counterKind: 'db',
    idPrefix: 'DB',
    scoped: true,
    backup: 'workspace',
    backupPrefixMode: 'strict',
  },
  {
    table: 'sqlsnippets',
    schema: sqlSnippetSchema,
    counterKind: 'sql',
    idPrefix: 'SQL',
    scoped: true,
    backup: 'workspace',
    backupPrefixMode: 'strict',
  },
  {
    table: 'webflows',
    schema: webFlowSchema,
    counterKind: 'flow',
    idPrefix: 'FLOW',
    scoped: true,
    backup: 'workspace',
    backupPrefixMode: 'strict',
  },
  {
    table: 'perfscenarios',
    schema: perfScenarioSchema,
    counterKind: 'perf',
    idPrefix: 'PERF',
    scoped: true,
    backup: 'workspace',
    backupPrefixMode: 'strict',
  },
  {
    table: 'perfdatasets',
    schema: perfDatasetSchema,
    counterKind: 'pdata',
    idPrefix: 'PDATA',
    scoped: true,
    backup: 'workspace',
    backupPrefixMode: 'strict',
  },
  {
    table: 'perfplans',
    schema: perfPlanSchema,
    counterKind: 'pplan',
    idPrefix: 'PPLAN',
    scoped: true,
    backup: 'workspace',
    backupPrefixMode: 'strict',
  },
  {
    table: 'perfcollectors',
    schema: perfCollectorSchema,
    counterKind: 'pcoll',
    idPrefix: 'PCOLL',
    scoped: true,
    backup: 'workspace',
    backupPrefixMode: 'strict',
  },
  {
    table: 'devices',
    schema: deviceSchema,
    counterKind: 'device',
    idPrefix: 'DEV',
    scoped: true,
    backup: 'workspace',
    backupPrefixMode: 'strict',
  },
  {
    table: 'appscripts',
    schema: appScriptSchema,
    counterKind: 'app',
    idPrefix: 'APP',
    scoped: true,
    backup: 'workspace',
    backupPrefixMode: 'strict',
  },
  {
    table: 'appflows',
    schema: appFlowSchema,
    counterKind: 'aflow',
    idPrefix: 'AFLOW',
    scoped: true,
    backup: 'workspace',
    backupPrefixMode: 'strict',
  },
  {
    table: 'suites',
    schema: suiteSchema,
    counterKind: 'suite',
    idPrefix: 'SUITE',
    scoped: true,
    backup: 'workspace',
    backupPrefixMode: 'strict',
  },
  {
    table: 'plans',
    schema: planSchema,
    counterKind: 'plan',
    idPrefix: 'PLAN',
    scoped: true,
    backup: 'workspace',
    backupPrefixMode: 'strict',
  },
  {
    table: 'clarifications',
    schema: clarificationSchema,
    counterKind: 'clar',
    idPrefix: 'CLAR',
    scoped: true,
    backup: 'workspace',
    backupPrefixMode: 'strict',
  },
  {
    table: 'settings',
    schema: settingSchema,
    counterKind: null,
    idPrefix: null,
    scoped: false,
    backup: 'global',
    backupPrefixMode: 'none',
  },
  {
    table: 'experiences',
    schema: experienceSchema,
    counterKind: 'exp',
    idPrefix: 'EXP',
    scoped: true,
    backup: 'workspace',
    backupPrefixMode: 'strict',
  },
  {
    table: 'auditlogs',
    schema: auditLogSchema,
    counterKind: null,
    idPrefix: 'AUD',
    scoped: true,
    backup: 'workspace',
    backupPrefixMode: 'loose',
  },
  {
    table: 'dependencymaps',
    schema: dependencyMappingSchema,
    counterKind: null,
    idPrefix: 'MAP',
    scoped: true,
    backup: 'workspace',
    backupPrefixMode: 'loose',
  },
  {
    table: 'importrecords',
    schema: importRecordSchema,
    counterKind: null,
    idPrefix: 'IMP',
    scoped: true,
    backup: 'workspace',
    backupPrefixMode: 'loose',
  },
  {
    table: 'generationrecords',
    schema: generationRecordSchema,
    counterKind: null,
    idPrefix: 'GEN',
    scoped: true,
    backup: 'workspace',
    backupPrefixMode: 'loose',
  },
  {
    table: 'aigenerations',
    schema: aiGenerationSchema,
    counterKind: 'aigen',
    idPrefix: 'AIGEN',
    scoped: true,
    backup: 'workspace',
    backupPrefixMode: 'loose',
  },
  {
    table: 'aiinvocations',
    schema: aiInvocationSchema,
    counterKind: 'aicall',
    idPrefix: 'AICALL',
    scoped: true,
    backup: 'workspace',
    backupPrefixMode: 'loose',
  },
  {
    table: 'aiwritebatches',
    schema: aiWriteBatchSchema,
    counterKind: null,
    idPrefix: 'AIWB',
    scoped: true,
    backup: 'workspace',
    backupPrefixMode: 'loose',
  },
  {
    table: 'batchruns',
    schema: batchRunSchema,
    counterKind: null,
    idPrefix: 'BRUN',
    scoped: true,
    backup: 'workspace',
    backupPrefixMode: 'loose',
  },
  {
    table: 'listviews',
    schema: listViewSchema,
    counterKind: 'view',
    idPrefix: 'VIEW',
    scoped: true,
    backup: 'workspace',
    backupPrefixMode: 'strict',
  },
  {
    table: 'automationbatches',
    schema: automationBatchSchema,
    counterKind: 'abatch',
    idPrefix: 'ABATCH',
    scoped: true,
    backup: 'workspace',
    backupPrefixMode: 'strict',
  },
  {
    table: 'perfbaselines',
    schema: perfBaselineSchema,
    counterKind: 'pbase',
    idPrefix: 'PBASE',
    scoped: true,
    backup: 'workspace',
    backupPrefixMode: 'strict',
  },
  {
    table: 'contractsources',
    schema: contractSourceSchema,
    counterKind: 'csrc',
    idPrefix: 'CSRC',
    scoped: true,
    backup: 'workspace',
    backupPrefixMode: 'strict',
  },
  {
    table: 'interfacecontractsnapshots',
    schema: interfaceContractSnapshotSchema,
    counterKind: null,
    idPrefix: null,
    scoped: true,
    backup: 'workspace',
    backupPrefixMode: 'none',
  },
  {
    table: 'contractimportsessions',
    schema: contractImportSessionSchema,
    counterKind: 'cimp',
    idPrefix: 'CIMP',
    scoped: true,
    backup: 'workspace',
    backupPrefixMode: 'strict',
  },
  {
    table: 'smoke',
    schema: smokeSchema,
    counterKind: null,
    idPrefix: null,
    scoped: false,
    backup: 'global',
    backupPrefixMode: 'none',
  },
] as const satisfies ReadonlyArray<EntityDefinition>

export type EntityRegistryEntry = (typeof ENTITY_REGISTRY)[number]
export type CounterKind = Exclude<EntityRegistryEntry['counterKind'], null>
export type EntityTableName = EntityRegistryEntry['table']
export type CounterPrefixMap = {
  [K in CounterKind]: NonNullable<Extract<EntityRegistryEntry, { counterKind: K }>['idPrefix']>
}

export const DOMAIN_SPEC_TABLES: readonly EntityTableName[] = ENTITY_REGISTRY.map((entry) => entry.table)

export const DOMAIN_TABLE_SPECS: Record<string, { valueSchema: ZodTypeAny }> = Object.fromEntries(
  ENTITY_REGISTRY.map((entry) => [entry.table, { valueSchema: entry.schema }]),
)

export const ENTITY_PREFIX_MAP: CounterPrefixMap = (() => {
  const out: Partial<Record<CounterKind, string>> = {}
  for (const entry of ENTITY_REGISTRY) {
    if (entry.counterKind && entry.idPrefix) {
      out[entry.counterKind] = entry.idPrefix
    }
  }
  return out as CounterPrefixMap
})()

export const GLOBAL_UNSCOPED_TABLES: ReadonlySet<string> = new Set(
  ENTITY_REGISTRY.filter((entry) => !entry.scoped).map((entry) => entry.table),
)

export const GLOBAL_BACKUP_TABLES: ReadonlySet<string> = new Set(
  ENTITY_REGISTRY.filter((entry) => entry.backup === 'global').map((entry) => entry.table),
)

export const STRICT_BACKUP_PREFIX_BY_TABLE: Record<string, string> = Object.fromEntries(
  ENTITY_REGISTRY.filter((entry) => entry.backupPrefixMode === 'strict' && entry.idPrefix !== null).map((entry) => [
    entry.table,
    entry.idPrefix as string,
  ]),
)

export const LOOSE_BACKUP_PREFIX_BY_TABLE: Record<string, string> = Object.fromEntries(
  ENTITY_REGISTRY.filter((entry) => entry.backupPrefixMode === 'loose' && entry.idPrefix !== null).map((entry) => [
    entry.table,
    entry.idPrefix as string,
  ]),
)
