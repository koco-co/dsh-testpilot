/** Host 路由模块：functional（按业务域聚合分发） */

import type { RouteContext } from '../core/route-context.js'
import { handleFunctionalSourceWorkspaceRoutes } from './functional/source-workspace.js'
import { handleFunctionalOverviewSearchRoutes } from './functional/overview-search.js'
import { handleFunctionalDocsSpecsRoutes } from './functional/docs-specs.js'
import { handleFunctionalDesignAssetsRoutes } from './functional/design-assets.js'
import { handleFunctionalCasesRoutes } from './functional/cases.js'
import { createFunctionalExtrasHandler } from './functional/extras.js'

const handleFunctionalExtrasRoutes = createFunctionalExtrasHandler()

export async function handleFunctionalRoutes(rc: RouteContext): Promise<boolean> {
  if (await handleFunctionalSourceWorkspaceRoutes(rc)) return true
  if (await handleFunctionalOverviewSearchRoutes(rc)) return true
  if (await handleFunctionalDocsSpecsRoutes(rc)) return true
  if (await handleFunctionalDesignAssetsRoutes(rc)) return true
  if (await handleFunctionalCasesRoutes(rc)) return true
  if (await handleFunctionalExtrasRoutes(rc)) return true
  return false
}
