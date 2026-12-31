/**
 * dsh-testpilot 接口自动化模块（概览、覆盖率、接口管理、依赖图谱、环境管理、业务流程、测试夹具、测试套件、执行计划）。
 *
 * 业务域已拆分为 ./api/ 下的子模块，本文件仅负责组合对外导出的页面组件。
 */
import type { ClientKit } from '../kit.js'
import { createInterfacesSection } from './api/interfaces.js'
import { createEnvironmentsSection } from './api/environments.js'
import { createOverviewSection } from './api/overview.js'
import { createCoverageSection } from './api/coverage.js'
import { createDependencySection } from './api/dependency.js'
import { createAutomationSection } from './api/automation.js'
import { createSpecsSection } from './api/specs.js'

export function createApiModule(kit: ClientKit) {
  return {
    ...createInterfacesSection(kit),
    ...createEnvironmentsSection(kit),
    ...createOverviewSection(kit),
    ...createCoverageSection(kit),
    ...createDependencySection(kit),
    ...createAutomationSection(kit),
    ...createSpecsSection(kit),
  }
}
