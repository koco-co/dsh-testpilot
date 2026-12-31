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

/** A12：单接口/协议用例运行记录没有逐节点 steps，合成一条完整步骤供统一结果视图展示。 */
export function caseRunResultData(run: ScenarioRunRecord): ScenarioResultData {
  const steps = Array.isArray(run.steps) ? run.steps : []
  if (steps.length > 0) {
    return {
      runId: run.id,
      status: run.status,
      error: run.error ?? null,
      ms: steps.reduce((sum, step) => sum + (Number.isFinite(step.ms) ? step.ms : 0), 0),
      environmentId: run.environmentId ?? null,
      steps,
    }
  }
  const rawAssertions = (run.assertions ?? []) as Array<Record<string, any>>
  const request = run.request as {
    method?: string
    url?: string
    headers?: Record<string, string>
    body?: string | null
  }
  return {
    runId: run.id,
    status: run.status,
    error: run.error ?? null,
    ms: Number(run.response?.ms ?? run.durationMs ?? 0),
    environmentId: run.environmentId ?? null,
    steps: [
      {
        index: 1,
        nodeId: run.interfaceId ?? 'CASE-RUN',
        name: run.interfaceId ? `接口 ${run.interfaceId}` : '用例执行',
        kind: 'request',
        status: run.status,
        statusCode: run.response?.status ?? null,
        ms: Number(run.response?.ms ?? run.durationMs ?? 0),
        assertions: rawAssertions.map((item) => ({
          type: String(item.type ?? ''),
          ok: Boolean(item.ok ?? item.passed),
          expected: item.expected ?? null,
          actual: item.actual ?? null,
          message: String(item.message ?? ''),
        })),
        extracted: run.extracted ?? {},
        request: request
          ? {
              method: request.method ?? 'GET',
              url: request.url ?? '',
              ...(request.headers ? { headers: request.headers } : {}),
              body: request.body ?? null,
            }
          : null,
        response: run.response
          ? {
              status: run.response.status ?? null,
              ...(run.response.headers ? { headers: run.response.headers } : {}),
              bodyPreview: run.response.bodyPreview ?? run.response.body ?? '',
            }
          : null,
        ...(run.protocolLogs ? { protocolLogs: run.protocolLogs } : {}),
        ...(run.errorDetail ? { errorDetail: run.errorDetail } : {}),
        error: run.error ?? null,
      },
    ],
  }
}
