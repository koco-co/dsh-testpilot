/**
 * 断言与变量提取的可视化编辑：草稿转换、行内校验与渲染（接口详情与节点流步骤复用）。
 */
import type React from 'react'
import type { ClientKit } from './kit.js'

export type AssertionType = 'status' | 'jsonpath' | 'contains' | 'max_ms' | 'schema'
export type ExtractFrom = 'jsonpath' | 'regex'

export interface AssertionDraft {
  type: AssertionType
  path: string
  expected: string
  message: string
}

export interface ExtractDraft {
  name: string
  from: ExtractFrom
  expr: string
}

export interface RulesDraft {
  assertions: AssertionDraft[]
  extracts: ExtractDraft[]
}

export interface RulesErrors {
  assertions: Array<string | null>
  extracts: Array<string | null>
}

export interface RulesValues {
  assertions: unknown[]
  extracts: unknown[]
}

export interface RulesValidation {
  ok: boolean
  errors: RulesErrors
  values: RulesValues
}

export const MAX_RULES = 20

export const EXTRACT_NAME_PATTERN = /^[A-Za-z_][A-Za-z0-9_]{0,40}$/

export const ASSERTION_TYPE_OPTIONS: Array<{ value: AssertionType; label: string }> = [
  { value: 'status', label: '状态码' },
  { value: 'jsonpath', label: 'JSONPath 比对' },
  { value: 'contains', label: '响应文本包含' },
  { value: 'max_ms', label: '最大耗时（ms）' },
  { value: 'schema', label: 'JSON Schema' },
]

export const EXTRACT_FROM_OPTIONS: Array<{ value: ExtractFrom; label: string }> = [
  { value: 'jsonpath', label: 'JSONPath' },
  { value: 'regex', label: '正则表达式' },
]

export const ASSERTION_PLACEHOLDERS: Record<AssertionType, { path: string; expected: string }> = {
  status: { path: '', expected: '200' },
  jsonpath: { path: '$.data.id', expected: '"abc" 或 123' },
  contains: { path: '', expected: '订单创建成功' },
  max_ms: { path: '', expected: '800' },
  schema: { path: '', expected: '{"type":"object","required":["id"]}' },
}

/** 期望值转可编辑文本：字符串原样，其余按 JSON 序列化。 */
export const expectedToText = (expected: unknown): string => {
  if (typeof expected === 'string') return expected
  if (expected === undefined || expected === null) return ''
  try {
    return JSON.stringify(expected)
  } catch {
    return String(expected)
  }
}

const parseJsonLiteral = (trimmed: string): { ok: true; value: unknown } | { ok: false } => {
  try {
    return { ok: true, value: JSON.parse(trimmed) }
  } catch {
    return { ok: false }
  }
}

/** 按断言类型把文本期望值转成落库值，并给出行内校验文案。 */
const parseExpected = (type: AssertionType, text: string): { ok: true; value: unknown } | { ok: false; error: string } => {
  const trimmed = text.trim()
  if (!trimmed) {
    if (type === 'schema') return { ok: false, error: '请填写期望的 JSON Schema。' }
    return { ok: false, error: '请填写期望值。' }
  }
  if (type === 'status') {
    if (!/^\d+$/.test(trimmed)) return { ok: false, error: '状态码必须是 100–599 的整数。' }
    const value = Number(trimmed)
    if (value < 100 || value > 599) return { ok: false, error: '状态码必须是 100–599 的整数。' }
    return { ok: true, value }
  }
  if (type === 'max_ms') {
    if (!/^\d+$/.test(trimmed)) return { ok: false, error: '最大耗时必须是不小于 0 的整数毫秒。' }
    return { ok: true, value: Number(trimmed) }
  }
  if (type === 'contains') return { ok: true, value: text }
  if (type === 'schema') {
    const parsed = parseJsonLiteral(trimmed)
    if (!parsed.ok) return { ok: false, error: 'JSON Schema 不是合法 JSON。' }
    const schema = parsed.value
    if (typeof schema !== 'object' && typeof schema !== 'boolean') return { ok: false, error: 'JSON Schema 必须是对象或布尔值。' }
    if (schema === null) return { ok: false, error: 'JSON Schema 不能为 null。' }
    return { ok: true, value: schema }
  }
  // jsonpath：支持 JSON 字面量（对象 / 数组 / 带引号字符串 / 布尔 / null / 数字），其余按原文比对。
  if (/^[{["]/.test(trimmed) || trimmed === 'null' || trimmed === 'true' || trimmed === 'false' || /^-?\d+(\.\d+)?$/.test(trimmed)) {
    const parsed = parseJsonLiteral(trimmed)
    if (parsed.ok) return { ok: true, value: parsed.value }
  }
  return { ok: true, value: text }
}

const validateAssertion = (draft: AssertionDraft): { error: string | null; value: unknown } => {
  const path = draft.path.trim()
  const message = draft.message.trim()
  if (message.length > 200) return { error: '失败提示不能超过 200 个字符。', value: null }
  if (path.length > 300) return { error: '路径不能超过 300 个字符。', value: null }
  if (draft.type === 'jsonpath') {
    if (!path) return { error: 'JSONPath 断言需要填写以 $ 开头的路径。', value: null }
    if (!path.startsWith('$')) return { error: 'JSONPath 路径必须以 $ 开头，例如 $.data.id。', value: null }
  } else if (path) {
    return { error: '只有 JSONPath 断言需要填写路径，其余类型请留空。', value: null }
  }
  const expected = parseExpected(draft.type, draft.expected)
  if (!expected.ok) return { error: expected.error, value: null }
  const value: Record<string, unknown> = { type: draft.type, expected: expected.value }
  if (draft.type === 'jsonpath') value.path = path
  if (message) value.message = message
  return { error: null, value }
}

const validateExtract = (draft: ExtractDraft, seen: Set<string>): { error: string | null; value: unknown } => {
  const name = draft.name.trim()
  const expr = draft.expr.trim()
  if (!name || !EXTRACT_NAME_PATTERN.test(name)) return { error: '变量名需以字母或下划线开头，仅含字母、数字与下划线，最长 41 个字符。', value: null }
  if (seen.has(name)) return { error: '变量名「' + name + '」重复，请改用其他名称。', value: null }
  if (!expr) return { error: '请填写提取表达式。', value: null }
  if (expr.length > 300) return { error: '提取表达式不能超过 300 个字符。', value: null }
  if (draft.from === 'jsonpath' && !expr.startsWith('$')) return { error: 'JSONPath 提取表达式必须以 $ 开头，例如 $.token。', value: null }
  if (draft.from === 'regex') {
    try {
      new RegExp(expr)
    } catch {
      return { error: '正则表达式不合法，请检查括号与转义符。', value: null }
    }
  }
  return { error: null, value: { name, from: draft.from, expr } }
}

export const validateRules = (draft: RulesDraft): RulesValidation => {
  const assertionErrors: Array<string | null> = []
  const assertions: unknown[] = []
  for (const item of draft.assertions) {
    const result = validateAssertion(item)
    assertionErrors.push(result.error)
    if (!result.error) assertions.push(result.value)
  }
  const extractErrors: Array<string | null> = []
  const extracts: unknown[] = []
  const seen = new Set<string>()
  for (const item of draft.extracts) {
    const result = validateExtract(item, seen)
    extractErrors.push(result.error)
    if (!result.error) {
      extracts.push(result.value)
      seen.add(item.name.trim())
    }
  }
  const ok = assertionErrors.every((error) => !error) && extractErrors.every((error) => !error)
  return { ok, errors: { assertions: assertionErrors, extracts: extractErrors }, values: { assertions, extracts } }
}

export const assertionDraftsOf = (list: unknown): AssertionDraft[] =>
  (Array.isArray(list) ? list : []).map((raw) => {
    const item = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
    const type = ASSERTION_TYPE_OPTIONS.some((option) => option.value === item.type) ? (item.type as AssertionType) : 'status'
    return {
      type,
      path: typeof item.path === 'string' ? item.path : '',
      expected: expectedToText(item.expected),
      message: typeof item.message === 'string' ? item.message : '',
    }
  })

export const extractDraftsOf = (list: unknown): ExtractDraft[] =>
  (Array.isArray(list) ? list : []).map((raw) => {
    const item = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
    return {
      name: typeof item.name === 'string' ? item.name : '',
      from: item.from === 'regex' ? 'regex' : 'jsonpath',
      expr: typeof item.expr === 'string' ? item.expr : '',
    }
  })

export const emptyAssertionDraft = (): AssertionDraft => ({ type: 'status', path: '', expected: '', message: '' })

export const emptyExtractDraft = (): ExtractDraft => ({ name: '', from: 'jsonpath', expr: '' })

export const rulesDraftOf = (record: { assertions?: unknown; extracts?: unknown } | null | undefined): RulesDraft => ({
  assertions: assertionDraftsOf(record?.assertions),
  extracts: extractDraftsOf(record?.extracts),
})

/** 草稿与已保存规则的差异比较；草稿不合法时视为已修改，避免误判为「未改动」。 */
export const rulesDirty = (draft: RulesDraft, saved: { assertions?: unknown; extracts?: unknown } | null | undefined): boolean => {
  const result = validateRules(draft)
  if (!result.ok) return true
  const normalizeAssertions = (list: unknown): unknown[] =>
    (Array.isArray(list) ? list : []).map((raw) => {
      const item = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
      return {
        type: typeof item.type === 'string' ? item.type : 'status',
        expected: item.expected ?? null,
        path: typeof item.path === 'string' ? item.path : '',
        message: typeof item.message === 'string' ? item.message : '',
      }
    })
  const normalizeExtracts = (list: unknown): unknown[] =>
    (Array.isArray(list) ? list : []).map((raw) => {
      const item = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
      return {
        name: typeof item.name === 'string' ? item.name : '',
        from: item.from === 'regex' ? 'regex' : 'jsonpath',
        expr: typeof item.expr === 'string' ? item.expr : '',
      }
    })
  const current = {
    assertions: normalizeAssertions(saved?.assertions),
    extracts: normalizeExtracts(saved?.extracts),
  }
  const next = {
    assertions: normalizeAssertions(result.values.assertions),
    extracts: normalizeExtracts(result.values.extracts),
  }
  return JSON.stringify(next) !== JSON.stringify(current)
}

export interface RulesEditorProps {
  drafts: RulesDraft
  errors?: RulesErrors | null
  disabled?: boolean
  title?: string
  hint?: string
  onChange: (next: RulesDraft) => void
}

export function createRulesEditor(kit: ClientKit) {
  const { h, Field, QaSelect } = kit

  function renderRules(props: RulesEditorProps): React.ReactNode {
    const drafts = props.drafts
    const errors = props.errors ?? { assertions: [], extracts: [] }
    const disabled = Boolean(props.disabled)
    const setAssertions = (list: AssertionDraft[]): void => props.onChange({ ...drafts, assertions: list })
    const setExtracts = (list: ExtractDraft[]): void => props.onChange({ ...drafts, extracts: list })
    const updateAssertion = (index: number, patch: Partial<AssertionDraft>): void =>
      setAssertions(drafts.assertions.map((item, at) => (at === index ? { ...item, ...patch } : item)))
    const updateExtract = (index: number, patch: Partial<ExtractDraft>): void =>
      setExtracts(drafts.extracts.map((item, at) => (at === index ? { ...item, ...patch } : item)))

    return h(
      'div',
      { className: 'qa-rules-editor' },
      h(
        'div',
        { className: 'qa-rules-head' },
        h('strong', { style: { fontSize: 13 } }, props.title ?? '断言与变量提取'),
        h('span', { className: 'qa-hint' }, props.hint ?? '断言逐条校验，任一失败即判定本次运行失败；变量提取结果可在后续步骤以 {{变量名}} 引用。'),
      ),
      h(
        'div',
        { className: 'qa-rules-subhead' },
        h('span', { className: 'qa-hint' }, '断言（' + drafts.assertions.length + ' / ' + MAX_RULES + '）'),
        h(
          'button',
          { type: 'button', className: 'qa-btn qa-btn-sm', disabled: disabled || drafts.assertions.length >= MAX_RULES, onClick: () => setAssertions([...drafts.assertions, emptyAssertionDraft()]) },
          '添加断言',
        ),
      ),
      drafts.assertions.length === 0
        ? h('div', { className: 'qa-hint' }, '暂无断言：可添加状态码、JSONPath、响应文本、耗时或 JSON Schema 校验。')
        : h(
            'div',
            { className: 'qa-rule-list' },
            drafts.assertions.map((item, index) => {
              const placeholders = ASSERTION_PLACEHOLDERS[item.type]
              const error = errors.assertions[index] ?? null
              return h(
                'div',
                { key: 'assert-' + index, className: 'qa-rule-item' },
                h(
                  'div',
                  { className: 'qa-rule-grid' },
                  h(
                    Field,
                    { label: '断言类型' },
                    h(
                      QaSelect,
                      {
                        value: item.type,
                        disabled,
                        onChange: (event: React.ChangeEvent<HTMLSelectElement>) => updateAssertion(index, { type: event.target.value as AssertionType }),
                        'aria-label': '第 ' + (index + 1) + ' 条断言类型',
                      },
                      ASSERTION_TYPE_OPTIONS.map((option) => h('option', { key: option.value, value: option.value }, option.label)),
                    ),
                  ),
                  h(
                    Field,
                    { label: '路径（JSONPath）' },
                    h('input', {
                      className: error ? 'qa-input-err' : undefined,
                      value: item.path,
                      maxLength: 300,
                      disabled,
                      placeholder: placeholders.path || '仅 JSONPath 断言填写',
                      onChange: (event: React.ChangeEvent<HTMLInputElement>) => updateAssertion(index, { path: event.target.value }),
                    }),
                  ),
                  h(
                    Field,
                    { label: '期望值' },
                    h('input', {
                      className: error ? 'qa-input-err' : undefined,
                      value: item.expected,
                      maxLength: 4000,
                      disabled,
                      placeholder: placeholders.expected,
                      onChange: (event: React.ChangeEvent<HTMLInputElement>) => updateAssertion(index, { expected: event.target.value }),
                    }),
                  ),
                  h(
                    Field,
                    { label: '失败提示（可选）' },
                    h('input', {
                      value: item.message,
                      maxLength: 200,
                      disabled,
                      placeholder: '例如：商品列表应返回 200',
                      onChange: (event: React.ChangeEvent<HTMLInputElement>) => updateAssertion(index, { message: event.target.value }),
                    }),
                  ),
                  h(
                    'button',
                    { type: 'button', className: 'qa-btn qa-btn-sm', disabled, onClick: () => setAssertions(drafts.assertions.filter((_, at) => at !== index)) },
                    '删除',
                  ),
                ),
                error ? h('div', { className: 'qa-field-err' }, error) : null,
              )
            }),
          ),
      h(
        'div',
        { className: 'qa-rules-subhead', style: { marginTop: 12 } },
        h('span', { className: 'qa-hint' }, '变量提取（' + drafts.extracts.length + ' / ' + MAX_RULES + '）'),
        h(
          'button',
          { type: 'button', className: 'qa-btn qa-btn-sm', disabled: disabled || drafts.extracts.length >= MAX_RULES, onClick: () => setExtracts([...drafts.extracts, emptyExtractDraft()]) },
          '添加提取规则',
        ),
      ),
      drafts.extracts.length === 0
        ? h('div', { className: 'qa-hint' }, '暂无变量提取：可从响应 JSONPath 或正则中提取变量，供后续步骤用 {{变量名}} 引用。')
        : h(
            'div',
            { className: 'qa-rule-list' },
            drafts.extracts.map((item, index) => {
              const error = errors.extracts[index] ?? null
              return h(
                'div',
                { key: 'extract-' + index, className: 'qa-rule-item' },
                h(
                  'div',
                  { className: 'qa-rule-grid qa-rule-grid-extract' },
                  h(
                    Field,
                    { label: '变量名' },
                    h('input', {
                      className: error ? 'qa-input-err' : undefined,
                      value: item.name,
                      maxLength: 41,
                      disabled,
                      placeholder: '例如 token',
                      onChange: (event: React.ChangeEvent<HTMLInputElement>) => updateExtract(index, { name: event.target.value }),
                    }),
                  ),
                  h(
                    Field,
                    { label: '取值方式' },
                    h(
                      QaSelect,
                      {
                        value: item.from,
                        disabled,
                        onChange: (event: React.ChangeEvent<HTMLSelectElement>) => updateExtract(index, { from: event.target.value as ExtractFrom }),
                        'aria-label': '第 ' + (index + 1) + ' 条提取规则取值方式',
                      },
                      EXTRACT_FROM_OPTIONS.map((option) => h('option', { key: option.value, value: option.value }, option.label)),
                    ),
                  ),
                  h(
                    Field,
                    { label: '表达式' },
                    h('input', {
                      className: error ? 'qa-input-err' : undefined,
                      value: item.expr,
                      maxLength: 300,
                      disabled,
                      placeholder: item.from === 'regex' ? 'token=([^;]+)' : '$.token',
                      onChange: (event: React.ChangeEvent<HTMLInputElement>) => updateExtract(index, { expr: event.target.value }),
                    }),
                  ),
                  h(
                    'button',
                    { type: 'button', className: 'qa-btn qa-btn-sm', disabled, onClick: () => setExtracts(drafts.extracts.filter((_, at) => at !== index)) },
                    '删除',
                  ),
                ),
                error ? h('div', { className: 'qa-field-err' }, error) : null,
              )
            }),
          ),
    )
  }

  return { renderRules }
}
