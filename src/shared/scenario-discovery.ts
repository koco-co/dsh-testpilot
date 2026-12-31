/**
 * A15：业务流程 AI 场景生成的只读盘点与匹配（Host 路由 / CLI 与 Web Client 类型共用）。
 * 仅返回接口、依赖、流程、夹具与用例的可公开摘要，不携带请求头、请求体或凭据。
 */
import type { DependencyMappingRecord, Fixture, Interface, Scenario, TestCase } from './entities.js'

export interface ScenarioDiscoveryData {
  interfaces: Interface[]
  dependencies: DependencyMappingRecord[]
  scenarios: Scenario[]
  fixtures: Fixture[]
  cases: TestCase[]
}

export interface ScenarioInventoryCounts {
  interfaces: number
  confirmedInterfaces: number
  dependencies: number
  scenarios: number
  confirmedScenarios: number
  draftScenarios: number
  fixtures: number
  confirmedFixtures: number
  cases: number
}

export interface ScenarioInventoryModule {
  name: string
  interfaces: number
  scenarios: number
}

export interface ScenarioInventoryInterface {
  id: string
  name: string
  method: string
  protocol: string
  path: string
  module: string
  status: string
  summary: string
  params: string[]
  formData: string[]
  responseFields: string[]
  errorCodes: string[]
}

export interface ScenarioInventoryDependency {
  id: string
  sourceInterfaceId: string
  sourceField: string
  targetInterfaceId: string
  targetParam: string
  targetIn: string
  status: string
  origin: string
  basis?: string
  confidence?: string
}

export interface ScenarioInventoryScenario {
  id: string
  name: string
  description: string
  module: string
  status: string
  fixtureId: string | null
  stepCount: number
  interfaceIds: string[]
  hasParallel: boolean
  caseCount: number
  updatedAt: string
}

export interface ScenarioInventoryFixture {
  id: string
  name: string
  status: string
  description: string
  stepCount: number
  afterStepCount: number
  outputs: string[]
}

export interface ScenarioInventory {
  generatedAt: string
  counts: ScenarioInventoryCounts
  modules: ScenarioInventoryModule[]
  interfaces: ScenarioInventoryInterface[]
  dependencies: ScenarioInventoryDependency[]
  scenarios: ScenarioInventoryScenario[]
  fixtures: ScenarioInventoryFixture[]
}

export interface ScenarioMatchCandidate {
  scenarioId: string
  name: string
  status: string
  module: string
  fixtureId: string | null
  stepCount: number
  score: number
  coverage: number
  matchedTerms: string[]
  matchedInterfaces: string[]
  reason: string
}

export interface ScenarioInterfaceSuggestion {
  id: string
  name: string
  method: string
  protocol: string
  path: string
  module: string
  status: string
  summary: string
  params: string[]
  formData: string[]
  responseFields: string[]
  errorCodes: string[]
  score: number
}

export interface ScenarioMatchResult {
  text: string
  recommendation: 'match' | 'create'
  confidence: 'high' | 'medium' | 'low'
  candidates: ScenarioMatchCandidate[]
  suggestedInterfaces: ScenarioInterfaceSuggestion[]
}

const STOP_TOKENS = new Set([
  'api',
  'http',
  'https',
  'get',
  'post',
  'put',
  'delete',
  'patch',
  'test',
  'tests',
  'case',
  'cases',
  'flow',
  'flows',
  'scenario',
  'scenarios',
  'request',
  'response',
  'the',
  'and',
  'for',
  'with',
  'from',
  'that',
  'this',
  'all',
  'not',
  'should',
  'can',
  'will',
  'return',
  'returns',
  'status',
  'json',
  '测试',
  '验证',
  '场景',
  '流程',
  '业务',
  '用例',
  '接口',
  '数据',
  '系统',
  '需要',
  '使用',
  '进行',
  '以及',
  '可以',
  '一个',
  '这个',
  '通过',
  '成功',
  '返回',
  '所有',
  '请求',
  '响应',
  '检查',
  '确认',
  '支持',
  '相关',
  '自动',
  '生成',
  '保存',
  '新建',
  '已有',
  '匹配',
  '提供',
  '作为',
  '其中',
  '然后',
  '同时',
  '只做',
  '只读',
  '任何',
  '修改',
])

function truncate(value: string, max: number): string {
  const text = value.trim()
  return text.length > max ? `${text.slice(0, max)}…` : text
}

function moduleName(value: string | undefined): string {
  return (value ?? '').trim() || '未分组'
}

function sortIds(ids: Iterable<string>): string[] {
  return Array.from(new Set(ids)).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
}

/** 混合分词：英文/路径按词切分，中文按二元组切分并过滤泛化停用词。 */
export function tokenizeScenarioText(value: string): Set<string> {
  const lower = value.toLowerCase()
  const tokens = new Set<string>()
  const ascii = lower.match(/[a-z][a-z0-9_-]{1,}/g) ?? []
  for (const token of ascii) {
    if (!STOP_TOKENS.has(token)) tokens.add(token)
  }
  const cjk = lower.match(/[\u3400-\u9fff]+/g) ?? []
  for (const run of cjk) {
    if (run.length === 1) continue
    for (let index = 0; index < run.length - 1; index += 1) {
      const bigram = run.slice(index, index + 2)
      if (!STOP_TOKENS.has(bigram)) tokens.add(bigram)
    }
  }
  return tokens
}

function interfaceTokenSet(iface: Interface | undefined): Set<string> {
  if (!iface) return new Set()
  return tokenizeScenarioText(
    [
      iface.name,
      iface.module,
      iface.path,
      iface.summary,
      ...iface.params.map((param) => param.name),
      ...iface.formData.map((field) => field.name),
      ...iface.responseFields,
    ].join(' '),
  )
}

function scenarioInterfaceIds(scenario: Scenario): string[] {
  return sortIds(
    scenario.steps
      .map((step) => (step.kind === 'request' ? step.interfaceId : undefined))
      .filter((value): value is string => typeof value === 'string' && value.length > 0),
  )
}

/** 构建 AI 可读的只读业务资产盘点。 */
export function buildScenarioInventory(
  data: ScenarioDiscoveryData,
  generatedAt: string = new Date().toISOString(),
): ScenarioInventory {
  const { interfaces, dependencies, scenarios, fixtures, cases } = data
  const modules = new Map<string, { interfaces: number; scenarios: number }>()
  for (const iface of interfaces) {
    const name = moduleName(iface.module)
    const entry = modules.get(name) ?? { interfaces: 0, scenarios: 0 }
    entry.interfaces += 1
    modules.set(name, entry)
  }
  for (const scenario of scenarios) {
    const name = moduleName(scenario.module)
    const entry = modules.get(name) ?? { interfaces: 0, scenarios: 0 }
    entry.scenarios += 1
    modules.set(name, entry)
  }
  const linkedCaseCount = (scenarioId: string): number =>
    cases.filter((item) => item.scenarioId === scenarioId && item.status !== 'deprecated').length

  return {
    generatedAt,
    counts: {
      interfaces: interfaces.length,
      confirmedInterfaces: interfaces.filter((item) => item.status === 'confirmed').length,
      dependencies: dependencies.length,
      scenarios: scenarios.length,
      confirmedScenarios: scenarios.filter((item) => item.status === 'confirmed').length,
      draftScenarios: scenarios.filter((item) => item.status === 'draft').length,
      fixtures: fixtures.length,
      confirmedFixtures: fixtures.filter((item) => item.status === 'confirmed').length,
      cases: cases.length,
    },
    modules: Array.from(modules.entries())
      .map(([name, counts]) => ({ name, ...counts }))
      .sort((a, b) => a.name.localeCompare(b.name, 'zh-CN')),
    interfaces: interfaces
      .map((iface) => ({
        id: iface.id,
        name: iface.name,
        method: iface.method,
        protocol: iface.protocol ?? 'http',
        path: iface.path,
        module: moduleName(iface.module),
        status: iface.status,
        summary: truncate(iface.summary ?? '', 240),
        params: iface.params.map((param) => param.name),
        formData: iface.formData.map((field) => field.name),
        responseFields: Array.from(iface.responseFields),
        errorCodes: iface.errorCodes.map(
          (item) =>
            `${String(item.status)}${item.code ? ` ${item.code}` : ''}${item.description ? ` ${item.description}` : ''}`,
        ),
      }))
      .sort((a, b) => a.id.localeCompare(b.id, undefined, { numeric: true })),
    dependencies: dependencies
      .map((item) => ({
        id: item.id,
        sourceInterfaceId: item.sourceInterfaceId,
        sourceField: item.sourceField,
        targetInterfaceId: item.targetInterfaceId,
        targetParam: item.targetParam,
        targetIn: item.targetIn,
        status: item.status,
        origin: item.origin,
        ...(item.basis ? { basis: item.basis } : {}),
        ...(item.confidence ? { confidence: item.confidence } : {}),
      }))
      .sort((a, b) => a.id.localeCompare(b.id, undefined, { numeric: true })),
    scenarios: scenarios
      .map((scenario) => ({
        id: scenario.id,
        name: scenario.name,
        description: truncate(scenario.description ?? '', 300),
        module: moduleName(scenario.module),
        status: scenario.status,
        fixtureId: scenario.fixtureId ?? null,
        stepCount: scenario.steps.length,
        interfaceIds: scenarioInterfaceIds(scenario),
        hasParallel: scenario.steps.some((step) => Boolean(step.parallel_with_next)),
        caseCount: linkedCaseCount(scenario.id),
        updatedAt: scenario.updatedAt,
      }))
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)),
    fixtures: fixtures
      .map((fixture) => ({
        id: fixture.id,
        name: fixture.name,
        status: fixture.status,
        description: truncate(fixture.description ?? '', 200),
        stepCount: fixture.steps.length,
        afterStepCount: fixture.afterSteps.length,
        outputs: Array.from(fixture.outputs ?? []),
      }))
      .sort((a, b) => a.id.localeCompare(b.id, undefined, { numeric: true })),
  }
}

/** 按自然语言场景匹配已有业务流程，并给出真实接口候选。 */
export function matchScenarioText(text: string, data: ScenarioDiscoveryData): ScenarioMatchResult {
  const query = tokenizeScenarioText(text)
  const queryUpper = text.toUpperCase()
  const directInterfaceIds = new Set(queryUpper.match(/API-\d{3,}/g) ?? [])
  const interfacesById = new Map(data.interfaces.map((iface) => [iface.id, iface]))
  /** 每个接口在查询中命中的词，用于候选流程的关联接口提示。 */
  const interfaceMatches = new Map<string, string[]>()
  const tokenSets = new Map<string, Set<string>>()
  for (const iface of data.interfaces) {
    const tokens = interfaceTokenSet(iface)
    tokenSets.set(iface.id, tokens)
    const hits = Array.from(query).filter((token) => tokens.has(token))
    if (hits.length > 0) interfaceMatches.set(iface.id, hits)
  }

  const candidates: ScenarioMatchCandidate[] = []
  for (const scenario of data.scenarios) {
    const interfaceIds = scenarioInterfaceIds(scenario)
    const linkedInterfaces = interfaceIds
      .map((id) => interfacesById.get(id))
      .filter((item): item is Interface => Boolean(item))
    const nameTokens = tokenizeScenarioText(scenario.name)
    const descriptionTokens = tokenizeScenarioText(`${scenario.description ?? ''} ${scenario.module ?? ''}`)
    const stepTokens = tokenizeScenarioText(
      [
        ...scenario.steps.map((step) => `${step.name ?? ''} ${step.kind}`),
        ...linkedInterfaces.map((item) => `${item.name} ${item.method} ${item.path} ${item.module}`),
      ].join(' '),
    )
    const interfaceTokens = tokenizeScenarioText(
      linkedInterfaces.map((item) => `${item.name} ${item.method} ${item.path} ${item.module}`).join(' '),
    )
    const matchedTerms = new Set<string>()
    let score = 0
    for (const token of query) {
      if (nameTokens.has(token)) {
        score += 3
        matchedTerms.add(token)
      }
      if (descriptionTokens.has(token)) {
        score += 1.2
        matchedTerms.add(token)
      }
      if (stepTokens.has(token)) {
        score += 2
        matchedTerms.add(token)
      }
      if (interfaceTokens.has(token)) {
        score += 1.5
        matchedTerms.add(token)
      }
    }
    const normalizedName = scenario.name.trim().toLowerCase()
    if (normalizedName.length >= 4 && text.toLowerCase().includes(normalizedName)) score += 12
    const matchedInterfaces = new Set<string>()
    for (const id of interfaceIds) {
      if (directInterfaceIds.has(id) || interfaceMatches.has(id)) matchedInterfaces.add(id)
    }
    for (const id of directInterfaceIds) {
      if (interfaceIds.includes(id)) score += 4
    }
    if (query.size === 0) continue
    const coverage = matchedTerms.size / query.size
    if (score < 1 && matchedInterfaces.size === 0) continue
    const reasons: string[] = []
    if (matchedTerms.size > 0) reasons.push(`命中关键词：${Array.from(matchedTerms).slice(0, 12).join('、')}`)
    if (matchedInterfaces.size > 0) reasons.push(`相关接口：${Array.from(matchedInterfaces).join('、')}`)
    if (normalizedName.length >= 4 && text.toLowerCase().includes(normalizedName)) reasons.push('名称精确包含')
    candidates.push({
      scenarioId: scenario.id,
      name: scenario.name,
      status: scenario.status,
      module: moduleName(scenario.module),
      fixtureId: scenario.fixtureId ?? null,
      stepCount: scenario.steps.length,
      score: Math.round(score * 10) / 10,
      coverage: Math.round(coverage * 1000) / 1000,
      matchedTerms: Array.from(matchedTerms).slice(0, 12),
      matchedInterfaces: Array.from(matchedInterfaces),
      reason: reasons.join('；'),
    })
  }
  candidates.sort((a, b) => b.score - a.score || b.coverage - a.coverage || a.scenarioId.localeCompare(b.scenarioId))
  const top = candidates[0]
  const matched = Boolean(top && top.score >= 4 && (top.coverage >= 0.2 || top.score >= 8))
  const confidence: ScenarioMatchResult['confidence'] = matched
    ? top && top.score >= 8 && top.coverage >= 0.35
      ? 'high'
      : 'medium'
    : 'low'

  const suggestions: ScenarioInterfaceSuggestion[] = []
  for (const iface of data.interfaces) {
    const tokens = tokenSets.get(iface.id) ?? interfaceTokenSet(iface)
    const hits = Array.from(query).filter((token) => tokens.has(token))
    let score = hits.length * 2
    if (directInterfaceIds.has(iface.id)) score += 10
    if (text.includes(iface.name)) score += 4
    if (score <= 0) continue
    suggestions.push({
      id: iface.id,
      name: iface.name,
      method: iface.method,
      protocol: iface.protocol ?? 'http',
      path: iface.path,
      module: moduleName(iface.module),
      status: iface.status,
      summary: truncate(iface.summary ?? '', 200),
      params: iface.params.map((param) => param.name),
      formData: iface.formData.map((field) => field.name),
      responseFields: Array.from(iface.responseFields),
      errorCodes: iface.errorCodes.map(
        (item) =>
          `${String(item.status)}${item.code ? ` ${item.code}` : ''}${item.description ? ` ${item.description}` : ''}`,
      ),
      score: Math.round(score * 10) / 10,
    })
  }
  suggestions.sort((a, b) => b.score - a.score || a.id.localeCompare(b.id, undefined, { numeric: true }))

  return {
    text,
    recommendation: matched ? 'match' : 'create',
    confidence,
    candidates: candidates.slice(0, 5),
    suggestedInterfaces: suggestions.slice(0, 8),
  }
}
