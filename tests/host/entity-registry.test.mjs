/**
 * P1-3 (#510)：实体注册表派生一致性断言。
 * 验证 entity-registry 派生的表清单、编号前缀、未隔离表、备份映射与重构前常量逐项相等。
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import {
  DOMAIN_SPEC_TABLES,
  ENTITY_PREFIX_MAP,
  GLOBAL_UNSCOPED_TABLES,
  LOOSE_BACKUP_PREFIX_BY_TABLE,
  STRICT_BACKUP_PREFIX_BY_TABLE,
} from '../../dist/host/index.js'

const EXPECTED_TABLES = [
  'projects',
  'docs',
  'docversions',
  'testpoints',
  'cases',
  'functionmodules',
  'businessrules',
  'publicspecs',
  'knowledgefolders',
  'sourcearchives',
  'sourcereports',
  'interfaces',
  'environments',
  'runs',
  'defects',
  'casespecs',
  'casespecsuggestions',
  'apispecs',
  'webscripts',
  'scenarios',
  'fixtures',
  'dbconnections',
  'sqlsnippets',
  'webflows',
  'webloginstates',
  'webautotasks',
  'webautoruns',
  'perfscenarios',
  'perfdatasets',
  'perfplans',
  'perfcollectors',
  'devices',
  'appscripts',
  'appflows',
  'suites',
  'plans',
  'clarifications',
  'settings',
  'experiences',
  'auditlogs',
  'dependencymaps',
  'importrecords',
  'generationrecords',
  'aigenerations',
  'aiinvocations',
  'aiwritebatches',
  'batchruns',
  'listviews',
  'automationbatches',
  'perfbaselines',
  'contractsources',
  'interfacecontractsnapshots',
  'contractimportsessions',
  'smoke',
]

const EXPECTED_PREFIX = {
  doc: 'DOC',
  docv: 'DOCV',
  pspec: 'PSPEC',
  kfolder: 'KFOLDER',
  srca: 'SRCA',
  sana: 'SANA',
  wstate: 'WSTATE',
  wtask: 'WTASK',
  wrun: 'WRUN',
  tp: 'TP',
  case: 'CASE',
  mod: 'MOD',
  br: 'BR',
  api: 'API',
  env: 'ENV',
  scenario: 'SCN',
  run: 'RUN',
  bug: 'BUG',
  web: 'WEB',
  fixture: 'FIX',
  suite: 'SUITE',
  plan: 'PLAN',
  clar: 'CLAR',
  db: 'DB',
  flow: 'FLOW',
  perf: 'PERF',
  device: 'DEV',
  app: 'APP',
  exp: 'EXP',
  sql: 'SQL',
  pdata: 'PDATA',
  pplan: 'PPLAN',
  pcoll: 'PCOLL',
  aflow: 'AFLOW',
  cspec: 'CSPEC',
  csug: 'CSUG',
  aspec: 'ASPEC',
  aigen: 'AIGEN',
  aicall: 'AICALL',
  view: 'VIEW',
  abatch: 'ABATCH',
  pbase: 'PBASE',
  csrc: 'CSRC',
  cimp: 'CIMP',
}

const EXPECTED_STRICT_BACKUP = {
  docs: 'DOC',
  docversions: 'DOCV',
  testpoints: 'TP',
  cases: 'CASE',
  functionmodules: 'MOD',
  businessrules: 'BR',
  publicspecs: 'PSPEC',
  knowledgefolders: 'KFOLDER',
  sourcearchives: 'SRCA',
  sourcereports: 'SANA',
  interfaces: 'API',
  environments: 'ENV',
  defects: 'BUG',
  casespecs: 'CSPEC',
  casespecsuggestions: 'CSUG',
  apispecs: 'ASPEC',
  webscripts: 'WEB',
  scenarios: 'SCN',
  fixtures: 'FIX',
  dbconnections: 'DB',
  sqlsnippets: 'SQL',
  webflows: 'FLOW',
  webloginstates: 'WSTATE',
  webautotasks: 'WTASK',
  webautoruns: 'WRUN',
  perfscenarios: 'PERF',
  perfdatasets: 'PDATA',
  perfplans: 'PPLAN',
  perfcollectors: 'PCOLL',
  devices: 'DEV',
  appscripts: 'APP',
  appflows: 'AFLOW',
  suites: 'SUITE',
  plans: 'PLAN',
  clarifications: 'CLAR',
  experiences: 'EXP',
  listviews: 'VIEW',
  automationbatches: 'ABATCH',
  perfbaselines: 'PBASE',
  contractsources: 'CSRC',
  contractimportsessions: 'CIMP',
  runs: 'RUN',
}

const EXPECTED_LOOSE_BACKUP = {
  auditlogs: 'AUD',
  importrecords: 'IMP',
  generationrecords: 'GEN',
  aigenerations: 'AIGEN',
  aiinvocations: 'AICALL',
  aiwritebatches: 'AIWB',
  batchruns: 'BRUN',
  dependencymaps: 'MAP',
}

test('entity-registry 派生表清单与 domainSpec v30 逐项一致', () => {
  assert.deepStrictEqual(DOMAIN_SPEC_TABLES, EXPECTED_TABLES)
  assert.equal(DOMAIN_SPEC_TABLES.length, 54)
})

test('entity-registry 派生 PREFIX 与现有 CounterKind 映射逐项一致', () => {
  assert.deepStrictEqual(ENTITY_PREFIX_MAP, EXPECTED_PREFIX)
})

test('entity-registry 派生 GLOBAL_UNSCOPED_TABLES 逐项一致', () => {
  assert.deepStrictEqual([...GLOBAL_UNSCOPED_TABLES].sort(), ['projects', 'settings', 'smoke'])
})

test('entity-registry 派生 backup.ts 两张前缀映射表逐项一致', () => {
  assert.deepStrictEqual(STRICT_BACKUP_PREFIX_BY_TABLE, EXPECTED_STRICT_BACKUP)
  assert.deepStrictEqual(LOOSE_BACKUP_PREFIX_BY_TABLE, EXPECTED_LOOSE_BACKUP)
})
