/** Host 路由模块：api（按业务子域拆分后的聚合分发入口，#466）。 */
import type { RouteContext } from '../core/route-context.js'
import { handleApiCoverageRoutes } from './api/coverage.js'
import { handleApiEnvironmentRoutes } from './api/environments.js'
import { handleApiInterfaceRoutes } from './api/interfaces-import.js'
import { handleApiScenarioRoutes } from './api/scenarios.js'
import { handleApiExecutionRoutes } from './api/execution.js'
import { handleApiSpecRoutes } from './api/specs.js'

export async function handleApiRoutes(rc: RouteContext): Promise<boolean> {
  if (await handleApiEnvironmentRoutes(rc)) return true
  // 必须早于 /tp/api/interfaces/:id，避免 coverage 被当作接口 ID。
  if (await handleApiCoverageRoutes(rc)) return true
  if (await handleApiInterfaceRoutes(rc)) return true
  if (await handleApiScenarioRoutes(rc)) return true
  if (await handleApiExecutionRoutes(rc)) return true
  if (await handleApiSpecRoutes(rc)) return true
  return false
}
