/**
 * A22：AI 自愈修复方案的应用校验与三因归因映射。
 * 只允许修正/补充断言与请求定义，禁止删减断言、禁用步骤或删除提取规则。
 */
import {
  assertionSchema,
  interfaceSchema,
  scenarioSchema,
  type Assertion,
  type ExtractRule,
  type Interface,
  type RunAnalysis,
  type Scenario,
  type SelfHealProposal,
} from '../../shared/entities.js'
import { HttpError, nowIso } from './http.js'

type StepPatch = {
  nodeId: string
  assertions?: Assertion[]
  headers?: Record<string, string>
  body?: string | null
  extracts?: ExtractRule[]
}

type InterfacePatch = {
  assertions?: Assertion[]
  headers?: Record<string, string>
  body?: string | null
  extracts?: ExtractRule[]
}

const SAME = (a: unknown, b: unknown): boolean => JSON.stringify(a ?? null) === JSON.stringify(b ?? null)
const ASSERTION_REQUIRES_PATH = new Set(['jsonpath', 'not_equals', 'exists', 'gt', 'lt', 'gte', 'lte', 'header'])

function assertSafeAssertions(before: Assertion[], after: Assertion[], label: string): void {
  if (after.length < before.length) {
    throw new HttpError(422, `${label}修复不得删减已有断言（原 ${before.length} 条，拟 ${after.length} 条）`)
  }
  for (let index = 0; index < before.length; index += 1) {
    if (before[index]?.type !== after[index]?.type) {
      throw new HttpError(422, `${label}第 ${index + 1} 条断言类型被改写，AI 修复只能调整断言期望或补充断言`)
    }
  }
  for (let index = 0; index < after.length; index += 1) {
    const assertion = after[index]
    const parsed = assertionSchema.safeParse(assertion)
    if (!parsed.success) {
      throw new HttpError(422, `${label}第 ${index + 1} 条断言格式非法：${parsed.error.issues[0]?.message ?? '不合法'}`)
    }
    if (ASSERTION_REQUIRES_PATH.has(assertion.type) && !(typeof assertion.path === 'string' && assertion.path.trim())) {
      throw new HttpError(422, `${label}第 ${index + 1} 条断言（${assertion.type}）缺少 path`)
    }
    if (assertion.type === 'status' && index < before.length) {
      const previous = Number(before[index]?.expected)
      const next = Number(assertion.expected)
      if (Number.isFinite(previous) && Number.isFinite(next) && previous >= 200 && previous < 400 && next >= 400) {
        throw new HttpError(422, `${label}第 ${index + 1} 条断言不得将成功状态码 ${previous} 放宽为 ${next}`)
      }
    }
  }
}

/** 校验 AI 对节点流步骤的补丁并生成可执行的新节点流；不允许修改步骤集合、接口绑定或锁定步骤。 */
export function applyScenarioStepPatches(
  scenario: Scenario,
  patches: StepPatch[],
): { patched: Scenario; changes: string[] } {
  const seen = new Set<string>()
  const byId = new Map(patches.map((patch) => [patch.nodeId, patch]))
  const changes: string[] = []
  for (const patch of patches) {
    if (seen.has(patch.nodeId)) throw new HttpError(422, `AI 修复包含重复步骤补丁：${patch.nodeId}`)
    seen.add(patch.nodeId)
    if (!scenario.steps.some((step) => step.nodeId === patch.nodeId)) {
      throw new HttpError(422, `AI 修复引用了不存在的步骤：${patch.nodeId}`)
    }
  }
  const steps = scenario.steps.map((step) => {
    const patch = byId.get(step.nodeId)
    if (!patch) return step
    if (step.locked) throw new HttpError(422, `步骤 ${step.nodeId}「${step.name}」已锁定，不能自动修改`)
    let changed = false
    const next = { ...step }
    if (patch.assertions !== undefined) {
      assertSafeAssertions(step.assertions, patch.assertions, `步骤 ${step.nodeId} `)
      if (!SAME(step.assertions, patch.assertions)) {
        next.assertions = patch.assertions
        changes.push(`${step.nodeId} 断言：${step.assertions.length} 条 → ${patch.assertions.length} 条`)
        changed = true
      }
    }
    if (patch.headers !== undefined && !SAME(step.headers ?? {}, patch.headers)) {
      next.headers = patch.headers
      changes.push(`${step.nodeId} 请求头已更新`)
      changed = true
    }
    if (patch.body !== undefined && !SAME(step.body ?? null, patch.body)) {
      next.body = patch.body
      changes.push(`${step.nodeId} 请求体已更新`)
      changed = true
    }
    if (patch.extracts !== undefined) {
      if (patch.extracts.length < step.extracts.length) {
        throw new HttpError(422, `步骤 ${step.nodeId} 修复不得删减已有提取规则`)
      }
      if (!SAME(step.extracts, patch.extracts)) {
        next.extracts = patch.extracts
        changes.push(`${step.nodeId} 提取规则已更新`)
        changed = true
      }
    }
    return changed ? next : step
  })
  if (changes.length === 0) throw new HttpError(422, 'AI 未给出实际变更的节点流修复方案')
  const parsed = scenarioSchema.safeParse({ ...scenario, steps })
  if (!parsed.success) throw new HttpError(422, 'AI 修复后的节点流未通过数据结构校验')
  return { patched: parsed.data, changes }
}

/** 校验 AI 对接口定义的补丁并生成可执行的新接口对象。 */
export function applyInterfacePatch(
  iface: Interface,
  patch: InterfacePatch,
): { patched: Interface; changes: string[] } {
  const changes: string[] = []
  const next: Interface = { ...iface }
  if (patch.assertions !== undefined) {
    assertSafeAssertions(iface.assertions, patch.assertions, '接口')
    if (!SAME(iface.assertions, patch.assertions)) {
      next.assertions = patch.assertions
      changes.push(`接口断言：${iface.assertions.length} 条 → ${patch.assertions.length} 条`)
    }
  }
  if (patch.headers !== undefined && !SAME(iface.headers ?? {}, patch.headers)) {
    next.headers = patch.headers
    changes.push('接口请求头已更新')
  }
  if (patch.body !== undefined) {
    const body = patch.body ?? ''
    if (!SAME(iface.body, body)) {
      next.body = body
      changes.push('接口请求体已更新')
    }
  }
  if (patch.extracts !== undefined) {
    if (patch.extracts.length < iface.extracts.length) {
      throw new HttpError(422, '接口修复不得删减已有提取规则')
    }
    if (!SAME(iface.extracts, patch.extracts)) {
      next.extracts = patch.extracts
      changes.push('接口提取规则已更新')
    }
  }
  if (changes.length === 0) throw new HttpError(422, 'AI 未给出实际变更的接口修复方案')
  const parsed = interfaceSchema.safeParse(next)
  if (!parsed.success) throw new HttpError(422, 'AI 修复后的接口定义未通过数据结构校验')
  return { patched: parsed.data, changes }
}

const CAUSE_MAP: Record<SelfHealProposal['classification'], RunAnalysis['cause']> = {
  script_or_contract: 'case',
  env_or_flaky: 'env',
  real_defect: 'product',
  blocked: 'case',
}

export function analysisFromSelfHealProposal(
  proposal: SelfHealProposal,
  model: string,
  at: string = nowIso(),
): RunAnalysis {
  return {
    cause: CAUSE_MAP[proposal.classification],
    summary: proposal.summary || proposal.patchDescription || proposal.blockedReason || 'AI 已完成失败分析',
    rootCause: proposal.rootCause || proposal.patchDescription || proposal.blockedReason || '证据不足',
    evidence: proposal.evidence,
    suggestions: proposal.suggestions,
    model,
    at,
  }
}

export const SELF_HEAL_CLASSIFICATION_LABEL: Record<SelfHealProposal['classification'], string> = {
  script_or_contract: '脚本/契约变化',
  env_or_flaky: '环境或偶发',
  real_defect: '真实缺陷',
  blocked: '受阻/证据不足',
}
