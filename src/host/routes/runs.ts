/** Host 路由模块：runs（按执行域拆分后的聚合分发入口，#461）。 */
import type { RouteContext } from '../core/route-context.js'
import { handleRunExecutionRoutes } from './runs/execution.js'
import { handleBackupRoutes } from './runs/backup.js'
import { handleSuitesPlansRoutes } from './runs/suites-plans.js'
import { handleDefectsRoutes } from './runs/defects.js'
import { handleRunsMetaRoutes } from './runs/meta.js'

export async function handleRunsRoutes(rc: RouteContext): Promise<boolean> {
  if (await handleRunExecutionRoutes(rc)) return true
  if (await handleBackupRoutes(rc)) return true
  if (await handleSuitesPlansRoutes(rc)) return true
  if (await handleDefectsRoutes(rc)) return true
  if (await handleRunsMetaRoutes(rc)) return true
  return false
}
