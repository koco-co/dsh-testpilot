/** Web 自动化模块共享类型与纯辅助函数。 */
import type { BaseRunRecord, RunAnalysis, SharedEnvItem, SharedSuiteItem, WebRunAudit } from '../run-types.js'
import type { WebBrowser } from '../../../shared/entities.js'

export type WebBrowserKind = WebBrowser

export const WEB_BROWSER_LABELS: Record<WebBrowserKind, string> = {
  chromium: 'Chromium',
  firefox: 'Firefox',
  webkit: 'WebKit',
}

export interface RunRecord extends BaseRunRecord {
  browser?: WebBrowserKind
}

export type EnvItem = SharedEnvItem

export type SuiteItem = SharedSuiteItem

export interface WebFlowItem {
  id: string
  name: string
  description: string
  content: string
  meta: { createdAt: string; updatedAt: string }
}

export type WebOriginKind = 'manual' | 'manual_record' | 'ai_record' | 'autonomous' | 'case_sync'

export const WEB_ORIGIN_LABELS: Record<WebOriginKind, string> = {
  manual: '手动编写',
  manual_record: '手动录制',
  ai_record: 'AI 录制',
  autonomous: '自主测试',
  case_sync: '用例同步',
}

export interface WebLoginStateItem {
  id: string
  name: string
  roleLabel: string
  environmentId: string | null
  loginUrl: string
  accountHint: string
  secretCredentialRef: string | null
  storageStateFile: string | null
  verifiedStatus: 'unverified' | 'valid' | 'expired'
  verifiedAt: string | null
  hasSecret?: boolean
  hasStorageFile?: boolean
  createdAt: string
  updatedAt: string
}

export interface AutomationBatchItem {
  id: string
  name: string
  mode?: 'case_batch' | 'manual_record' | 'ai_record'
  status: 'active' | 'finished'
  targetUrl?: string
  environmentId?: string | null
  goal?: string
  generatedScriptIds?: string[]
  createdAt: string
  updatedAt: string
  counts?: { total: number; generated: number; pending: number; unlinked: number }
}

export interface WebScript {
  id: string
  name: string
  description: string
  source: string
  status?: 'draft' | 'confirmed' | 'deprecated'
  headless: boolean
  browser?: WebBrowserKind
  lastRunId: string | null
  sourceCaseId?: string | null
  batchId?: string | null
  moduleId?: string | null
  originKind?: WebOriginKind
  environmentId?: string | null
  loginStateId?: string | null
  deletedAt?: string | null
  createdBy?: 'human' | 'ai'
  createdAt: string
  updatedAt: string
}

export interface WebRunStep {
  index: number
  nodeId: string
  name: string
  status: string
  ms: number
  error: string | null
  errorDetail?: string | null
  actionKind?: string
  targetElement?: string
  beforeUrl?: string
  afterUrl?: string
  beforeScreenshot?: string | null
  afterScreenshot?: string | null
  timing?: { waitMs: number; actionMs: number; screenshotMs: number }
  stepLogs?: string[]
  assertions?: Array<{ status?: string; passed?: boolean }>
}

export type { WebRunAudit }

export interface WebExecuteResult {
  status: string
  steps: Array<{ name: string; status: string; ms: number; error: string | null }>
  error: string | null
  errorDetail?: string | null
  artifacts: string[]
  durationMs: number
  browser: string
}

export type WebRun = RunRecord & {
  steps: WebRunStep[]
  artifacts: string[]
  sourceCaseId?: string | null
  replayMode?: 'script' | 'ai' | 'autonomous'
  evidenceLevel?: 'standard' | 'minimal' | 'none'
  deviceMode?: 'pc' | 'h5-webkit'
  loginStateId?: string | null
  videoArtifact?: string | null
  livePreviewArtifact?: string | null
  dataRow?: { name: string; index: number } | null
  webAudit?: WebRunAudit | null
  analysis?: RunAnalysis | null
  defectId?: string | null
}

export const WEB_DEFAULT_BASE_URL = 'http://127.0.0.1:4173'
export const WEB_DEFAULT_SOURCE = [
  'export default async function ({ page, baseUrl, step, assert }) {',
  "  await step('打开首页', async () => { await page.goto(baseUrl + '/') })",
  "  await step('检查标题', async () => { assert((await page.title()).includes('MuSen'), '标题应包含 MuSen') })",
  '}',
].join('\n')

export const webRunMs = (run: RunRecord): number | null => {
  if (!run.finishedAt) return null
  const ms = new Date(run.finishedAt).getTime() - new Date(run.startedAt).getTime()
  return Number.isFinite(ms) && ms >= 0 ? ms : null
}

export const webRunScriptId = (run: RunRecord): string => (run.request?.url ?? '').replace(/^web:\/\//, '')

export const webRunScriptName = (run: RunRecord, scripts: WebScript[]): string => {
  const scriptId = webRunScriptId(run)
  const script = scripts.find((item) => item.id === scriptId)
  return script ? script.name : scriptId || run.id
}
