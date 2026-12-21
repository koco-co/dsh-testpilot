/** 团队用例规范字段键与字段级覆盖文案（host / client 共用纯函数，不依赖 zod）。 */

/** 规范覆盖的 10 个核心字段（标题、前置条件、操作步骤、预期结果、优先级、标签、模块归属、数据构造、清理步骤、禁止模式）。 */
export const CASE_SPEC_FIELD_KEYS = ['title', 'precondition', 'steps', 'expected', 'priority', 'tags', 'module', 'dataSetup', 'cleanup', 'forbidden'] as const

export type CaseSpecFieldKey = (typeof CASE_SPEC_FIELD_KEYS)[number]

/** 用例规范字段的中文名（宿主提示词、前端表单与 AI 提示词共用）。 */
export const CASE_SPEC_FIELD_LABELS: Record<CaseSpecFieldKey, string> = {
  title: '标题',
  precondition: '前置条件',
  steps: '操作步骤',
  expected: '预期结果',
  priority: '优先级',
  tags: '标签',
  module: '模块归属',
  dataSetup: '数据构造',
  cleanup: '清理步骤',
  forbidden: '禁止模式',
}

/**
 * 将用例记录的团队规范覆盖字段渲染为可读文案（#112）。
 * 无团队规范或历史记录缺覆盖字段时按空数组兼容处理，不推断未记录的来源。
 */
export function caseSpecCoverageLabel(item: {
  caseSpecId?: string | null
  caseSpecCoveredFields?: readonly string[] | null
}): string {
  if (!item.caseSpecId) return '全部按内置规范'
  const covered = new Set<CaseSpecFieldKey>()
  for (const key of item.caseSpecCoveredFields ?? []) {
    if (typeof key === 'string' && Object.prototype.hasOwnProperty.call(CASE_SPEC_FIELD_LABELS, key)) {
      covered.add(key as CaseSpecFieldKey)
    }
  }
  if (covered.size === 0) return '全部按内置规范'
  const names = CASE_SPEC_FIELD_KEYS.filter((key) => covered.has(key)).map((key) => CASE_SPEC_FIELD_LABELS[key])
  const rest = CASE_SPEC_FIELD_KEYS.length - covered.size
  return rest > 0 ? `${names.join('、')}（其余 ${rest} 项按内置规范）` : names.join('、')
}
