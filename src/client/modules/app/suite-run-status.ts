import type { SuiteItem } from './types.js'

export interface AppSuiteRunLike {
  id: string
  status: string
  startedAt: string
  request?: { url?: string }
}

export interface AppSuiteBatchLike {
  id: string
  kind: string
  scope: string
  suiteId?: string | null
  status: string
  createdAt: string
}

export interface AppSuiteLatestRun {
  id: string
  status: string
  at: string
  source: 'batch' | 'run'
}

/**
 * Resolve the latest real execution for each APP suite.
 *
 * New suite executions create a parent batch run carrying suiteId. Historical
 * suite executions only left child runs whose request URL identifies a member
 * script, so those remain as a fallback for existing workspaces.
 */
export function latestAppSuiteRuns(
  suites: ReadonlyArray<Pick<SuiteItem, 'id' | 'appScriptIds'>>,
  runs: ReadonlyArray<AppSuiteRunLike>,
  batches: ReadonlyArray<AppSuiteBatchLike>,
): Map<string, AppSuiteLatestRun> {
  const latestBySuite = new Map<string, AppSuiteLatestRun>()

  for (const suite of suites) {
    let latestBatch: AppSuiteBatchLike | undefined
    for (const batch of batches) {
      if (batch.kind !== 'suite' || batch.scope !== 'app' || batch.suiteId !== suite.id) continue
      if (!latestBatch || batch.createdAt > latestBatch.createdAt) latestBatch = batch
    }
    if (latestBatch) {
      latestBySuite.set(suite.id, {
        id: latestBatch.id,
        status: latestBatch.status,
        at: latestBatch.createdAt,
        source: 'batch',
      })
      continue
    }

    const scriptIds = new Set(suite.appScriptIds)
    let latestRun: AppSuiteRunLike | undefined
    for (const run of runs) {
      const url = run.request?.url ?? ''
      if (!url.startsWith('app://') || !scriptIds.has(url.slice('app://'.length))) continue
      if (!latestRun || run.startedAt > latestRun.startedAt) latestRun = run
    }
    if (latestRun) {
      latestBySuite.set(suite.id, {
        id: latestRun.id,
        status: latestRun.status,
        at: latestRun.startedAt,
        source: 'run',
      })
    }
  }

  return latestBySuite
}
