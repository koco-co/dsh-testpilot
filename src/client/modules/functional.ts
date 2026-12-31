/**
 * dsh-testpilot 功能测试模块（概览、需求文档、测试点、用例、功能模块、业务规则、澄清、覆盖率审计、知识沉淀、业务分析、变更影响与回归）。
 *
 * 业务域已拆分为 ./functional/ 下的子模块，本文件仅负责组合对外导出的页面组件。
 */
import type { ClientKit } from '../kit.js'
import { createOverviewSection } from './functional/overview.js'
import { createDocsSection } from './functional/docs.js'
import { createTestpointsSection } from './functional/testpoints.js'
import { createModulesSection } from './functional/modules.js'
import { createCasesSection } from './functional/cases.js'
import { createQualitySection } from './functional/quality.js'
import { createDataSection } from './functional/data.js'
import { createKnowledgeSection } from './functional/knowledge.js'
import { createCaseSpecsSection } from './functional/case-specs.js'
import { createParitySection } from './functional/parity.js'

export function createFunctionalModule(kit: ClientKit) {
  const modulesSection = createModulesSection(kit)
  return {
    ...createOverviewSection(kit),
    ...createDocsSection(kit),
    ...createTestpointsSection(kit),
    ...modulesSection,
    ...createCasesSection(kit, modulesSection.ReviewBadge),
    ...createQualitySection(kit),
    ...createDataSection(kit),
    ...createKnowledgeSection(kit),
    ...createCaseSpecsSection(kit),
    ...createParitySection(kit),
  }
}
