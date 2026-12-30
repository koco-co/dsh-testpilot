/**
 * 功能用例 AI 预评审的确定性判据（#279）。
 *
 * 线上提交评审与标准评测集共用同一实现，避免评测脚本复制一份逐渐漂移的规则。
 */

export interface PreReviewCase {
  id?: string
  title: string
  moduleId?: string | null
  testPointId?: string | null
  steps?: readonly string[]
  structuredSteps?: ReadonlyArray<{ action: string; expected: string }>
}

export interface PreReviewResult {
  coverageOk: boolean
  noDuplicate: boolean
  specCompliant: boolean
  summary: string
}

const normalizedTitle = (title: string): string => title.trim().toLocaleLowerCase()

export function evaluateAiPreReview(
  candidate: PreReviewCase,
  existingCases: readonly PreReviewCase[],
): PreReviewResult {
  const coverageOk = Boolean(candidate.moduleId || candidate.testPointId)
  const titleKey = normalizedTitle(candidate.title)
  const noDuplicate = !existingCases.some(
    (other) => other.id !== candidate.id && normalizedTitle(other.title) === titleKey,
  )
  const structured = candidate.structuredSteps ?? []
  const hasSteps =
    structured.length > 0
      ? structured.some((step) => step.action.trim().length > 0)
      : (candidate.steps ?? []).some((step) => step.trim().length > 0)
  const specCompliant = candidate.title.trim().length > 0 && hasSteps
  return {
    coverageOk,
    noDuplicate,
    specCompliant,
    summary:
      coverageOk && noDuplicate && specCompliant
        ? '3 项核查均通过，建议人工终审放行'
        : '存在覆盖/重复或规范缺项，请人工复核明细',
  }
}
