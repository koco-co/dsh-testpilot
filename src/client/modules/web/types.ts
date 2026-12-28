/** Web 自动化模块共享类型与纯辅助函数。 */
import type { WebRunAudit } from '../run-types.js'
import type { WebBrowser } from '../../../shared/entities.js'

export type WebBrowserKind = WebBrowser

export const WEB_BROWSER_LABELS: Record<WebBrowserKind, string> = {
  chromium: 'Chromium',
  firefox: 'Firefox',
  webkit: 'WebKit',
}

export interface RunRecord {
  id: string
  kind: string
  status: string
  browser?: WebBrowserKind
  startedAt: string
  finishedAt?: string | null
  durationMs?: number | null
  error?: string | null
  errorDetail?: string | null
  environmentId?: string | null
  request: { method: string; url: string }
  meta?: { createdAt: string; updatedAt: string }
}

export interface EnvItem {
  id: string
  name: string
  baseUrl: string
}

export interface SuiteItem {
  id: string
  name: string
  description: string
  kind?: string
  caseIds: string[]
  webScriptIds: string[]
  browsers?: WebBrowserKind[]
  appScriptIds: string[]
  envId: string | null
  updatedAt?: string
  meta?: { createdAt: string; updatedAt: string }
}

export interface WebFlowItem {
  id: string
  name: string
  description: string
  content: string
  meta: { createdAt: string; updatedAt: string }
}

export interface WebScript {
  id: string
  name: string
  description: string
  source: string
  status?: 'draft' | 'confirmed'
  headless: boolean
  browser?: WebBrowserKind
  lastRunId: string | null
  sourceCaseId?: string | null
  createdBy?: "human" | "ai"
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

export type WebRun = RunRecord & { steps: WebRunStep[]; artifacts: string[]; sourceCaseId?: string | null; webAudit?: WebRunAudit | null }

export const WEB_DEFAULT_BASE_URL = "http://127.0.0.1:4173"
export const WEB_DEFAULT_SOURCE = [
  "export default async function ({ page, baseUrl, step, assert }) {",
  "  await step('打开首页', async () => { await page.goto(baseUrl + '/') })",
  "  await step('检查标题', async () => { assert((await page.title()).includes('MuSen'), '标题应包含 MuSen') })",
  "}",
].join("\n")

export const webRunMs = (run: RunRecord): number | null => {
  if (!run.finishedAt) return null
  const ms = new Date(run.finishedAt).getTime() - new Date(run.startedAt).getTime()
  return Number.isFinite(ms) && ms >= 0 ? ms : null
}

export const webRunScriptId = (run: RunRecord): string => (run.request?.url ?? "").replace(/^web:\/\//, "")

export const webRunScriptName = (run: RunRecord, scripts: WebScript[]): string => {
  const scriptId = webRunScriptId(run)
  const script = scripts.find((item) => item.id === scriptId)
  return script ? script.name : scriptId || run.id
}
