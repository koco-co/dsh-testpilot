/**
 * 接口自动化「测试用例（节点流）」抽屉与结果视图聚合入口（#466）。
 */
import type { ClientKit } from '../kit.js'
import { createScenarioExecutionDrawers } from './scenario-drawers/execution.js'
import { createScenarioEditorDrawer } from './scenario-drawers/editor.js'

export function createScenarioDrawers(kit: ClientKit) {
  const exec = createScenarioExecutionDrawers(kit)
  const { ScenarioEditor } = createScenarioEditorDrawer(kit, exec)
  return {
    ...exec,
    ScenarioEditor,
  }
}
