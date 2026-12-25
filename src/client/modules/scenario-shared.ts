/**
 * 接口自动化「测试用例（节点流）」共享辅助函数。
 */
import type { ScenarioRunRecord, ScenarioRunStep, ScenarioResultData } from './scenario.js'

const scenarioRunUrl = (scenarioId: string): string => `scenario://${scenarioId}`

export const runsOfScenario = (runs: ScenarioRunRecord[], scenarioId: string): ScenarioRunRecord[] =>
  runs.filter((run) => run.request?.url === scenarioRunUrl(scenarioId))

export const runToResultData = (run: ScenarioRunRecord): ScenarioResultData => ({
  runId: run.id,
  status: run.status,
  error: run.error ?? null,
  ms: (run.steps ?? []).reduce((sum, step) => sum + (Number.isFinite(step.ms) ? step.ms : 0), 0),
  environmentId: run.environmentId ?? null,
  steps: run.steps ?? [],
})

export const mergeExtracted = (steps: ScenarioRunStep[]): Array<[string, string]> => {
  const merged = new Map<string, string>()
  for (const step of steps) {
    for (const [key, value] of Object.entries(step.extracted ?? {})) merged.set(key, String(value))
  }
  return Array.from(merged.entries())
}

export const formatBodyPreview = (raw: string | null | undefined): { text: string; isJson: boolean } => {
  const text = (raw ?? '').trim()
  if (!text) return { text: '', isJson: false }
  try {
    const parsed = JSON.parse(text)
    return { text: JSON.stringify(parsed, null, 2), isJson: true }
  } catch {
    return { text: raw ?? '', isJson: false }
  }
}
