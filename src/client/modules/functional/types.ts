/**
 * dsh-testpilot 功能测试模块的本地视图类型。
 *
 * 这些类型是拆分前 createFunctionalModule 函数作用域内实际生效的定义（局部声明优先于模块级同名声明），
 * 拆分后集中于此以保证各子模块共享同一份契约。
 */

import type { ClarificationOption } from '../../../shared/clarification.js'

export type { ClarificationOption }

/** 功能测试跨页上下文筛选动作协议：各子页可携带 moduleId/docId/testPointId/status 精准跳转并带入筛选胶囊。 */
export const FUNCTIONAL_ACTIONS = {
  filterModules: 'functional:ctx-modules',
  filterRules: 'functional:ctx-rules',
  filterTestpoints: 'functional:ctx-testpoints',
  filterCases: 'functional:ctx-cases',
  filterClarifications: 'functional:ctx-clarifications',
  openChangeImpact: 'functional:ctx-change-impact',
  openSettingsData: 'functional:ctx-settings-data',
} as const

export interface FunctionalFilterPayload {
  moduleId?: string
  docId?: string
  testPointId?: string
  status?: string
  pendingOnly?: boolean
  openId?: string
  tab?: string
  label?: string
}

export interface OverviewData {
  counts: Record<string, number>
  recentRuns?: any[]
  [key: string]: any
}


export interface ClarificationItem {
  id: string
  moduleId?: string | null
  title: string
  detail?: string
  background?: string
  impact?: string
  options?: ClarificationOption[]
  selectedOption?: string | null
  answer?: string
  resolvedAt?: string | null
  status: string
  version?: number
  updatedAt?: string
  meta?: { createdAt: string; updatedAt: string }
  [key: string]: any
}


export interface GitCommitItem {
  hash: string
  date: string
  author: string
  subject: string
}


export interface SourceOverviewItem {
  available?: boolean
  code?: string
  reason?: string
  repo: string
  branch: string
  status: string[]
  commits: GitCommitItem[]
  sourceDir?: string
  baseline?: string
  baselineAt?: string
  range?: string
}


export interface ExperienceItem {
  id: string
  title: string
  content: string
  tags: string[]
  citeCount?: number
  meta: { createdAt: string; updatedAt: string; createdBy?: string }
}


export interface RunRecord {
  id: string
  kind: string
  status: string
  startedAt: string
  finishedAt?: string | null
  durationMs?: number | null
  error?: string | null
  errorDetail?: string | null
  request: { method: string; url: string }
  meta?: { createdAt: string; updatedAt: string }
  [key: string]: any
}

export interface DocItem {
  id: string
  title: string
  status: string
  format: string
  content: string
  updatedAt: string
  sourceType?: string
  sourceFiles?: string[]
  designPlatform?: 'figma' | 'lanhu' | 'other' | null
  normalized?: Record<string, { text?: string; refs?: string[] }>
  normalizeStatus?: string
  isIteration?: boolean
  version?: number
  sourceDocId?: string | null
}

export interface TpItem {
  id: string
  title: string
  status: string
  category: string
  priority: string
  description: string
  moduleId: string | null
  docId?: string | null
  caseCount?: number
  pendingUpdate?: boolean
  version?: number
  updatedAt: string
}

export interface LinkedScriptSummaryItem {
  kind: 'scenario' | 'web' | 'app'
  id: string
  status: string
  syncStatus: string
  latestRunStatus: string | null
  triageConclusion: string | null
}

export interface StructuredStepItem {
  seq: number
  action: string
  expected: string
}

export interface CaseAiPreReview {
  coverageOk: boolean
  noDuplicate: boolean
  specCompliant: boolean
  summary: string
  at: string
}

export interface CaseItem {
  id: string
  title: string
  kind: string
  priority: string
  status: string
  preconditions?: string
  testData?: string
  tags?: string[]
  steps: string[]
  structuredSteps?: StructuredStepItem[]
  sharedStepIds?: string[]
  moduleId: string | null
  testPointId?: string | null
  interfaceId?: string | null
  scenarioId?: string | null
  caseSpecId?: string | null
  caseSpecVersion?: number
  webScriptId?: string | null
  appScriptId?: string | null
  linkedScenarios?: string[]
  linkedWebScripts?: string[]
  linkedAppScripts?: string[]
  linkedScriptSummaries?: LinkedScriptSummaryItem[]
  pendingUpdate?: boolean
  aggregatedStatus?: 'passed' | 'failed' | 'incomplete' | 'unlinked'
  review: string
  reviewStage?: 'draft' | 'pending_review' | 'approved' | 'rejected' | 'deprecated'
  rejectReason?: string
  aiPreReview?: CaseAiPreReview
  version?: number
  updatedAt: string
}

export interface FunctionModuleItem {
  id: string
  name: string
  description: string
  status: string
  ruleCount: number
  testpointCount?: number
  caseCount: number
  openClarificationCount?: number
  version?: number
  updatedAt: string
}

export interface BusinessRuleItem {
  id: string
  moduleId: string | null
  title: string
  content: string
  status: string
  pendingUpdate?: boolean
  version?: number
  updatedAt: string
}
