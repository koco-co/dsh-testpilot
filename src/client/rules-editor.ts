/**
 * 断言与变量提取的可视化编辑：草稿转换、行内校验与渲染（接口详情与节点流步骤复用）。
 */
import type React from 'react'
import type { ClientKit } from './kit.js'

export type AssertionType =
  | 'status'
  | 'jsonpath'
  | 'not_equals'
  | 'exists'
  | 'gt'
  | 'lt'
  | 'gte'
  | 'lte'
  | 'header'
  | 'regex'
  | 'contains'
  | 'max_ms'
  | 'schema'
  | 'protocol_code'
  | 'close_code'
export type ExtractFrom = 'jsonpath' | 'regex' | 'header'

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

const MAX_RULES = 20

const EXTRACT_NAME_PATTERN = /^[A-Za-z_][A-Za-z0-9_]{0,40}$/

const ASSERTION_TYPE_OPTIONS: Array<{ value: AssertionType; label: string }> = [
  { value: 'status', label: '状态码' },
  { value: 'jsonpath', label: 'JSONPath 比对' },
  { value: 'not_equals', label: 'JSONPath 不等于' },
  { value: 'exists', label: 'JSONPath 存在性' },
  { value: 'gt', label: '数值大于（>）' },
  { value: 'lt', label: '数值小于（<）' },
  { value: 'gte', label: '数值大于等于（≥）' },
  { value: 'lte', label: '数值小于等于（≤）' },
  { value: 'header', label: '响应头' },
  { value: 'regex', label: '正则匹配' },
  { value: 'contains', label: '响应文本包含' },
  { value: 'max_ms', label: '最大耗时（ms）' },
  { value: 'schema', label: 'JSON Schema' },
  { value: 'protocol_code', label: 'MQTT 返回码' },
  { value: 'close_code', label: 'WebSocket 关闭码' },
]

const EXTRACT_FROM_OPTIONS: Array<{ value: ExtractFrom; label: string }> = [
  { value: 'jsonpath', label: 'JSONPath' },
  { value: 'regex', label: '正则表达式' },
  { value: 'header', label: '响应头' },
]

const JSONPATH_ASSERTION_TYPES = new Set<AssertionType>(['jsonpath', 'not_equals', 'exists', 'gt', 'lt', 'gte', 'lte'])

const ASSERTION_PLACEHOLDERS: Record<AssertionType, { path: string; expected: string }> = {
  status: { path: '', expected: '200' },
  jsonpath: { path: '$.data.id', expected: '"abc" 或 123' },
  not_equals: { path: '$.status', expected: '"deleted"' },
  exists: { path: '$.data.id', expected: 'true 或 false' },
  gt: { path: '$.data.count', expected: '0' },
  lt: { path: '$.data.latency', expected: '500' },
  gte: { path: '$.data.total', expected: '1' },
  lte: { path: '$.data.errorRate', expected: '0.05' },
  header: { path: 'content-type', expected: 'application/json（留空仅校验存在）' },
  regex: { path: '（可选）$.token', expected: '^[A-Za-z0-9]+$' },
  contains: { path: '', expected: '订单创建成功' },
  max_ms: { path: '', expected: '800' },
  schema: { path: '（可选）$.data', expected: '{"type":"object","required":["id"]}' },
  protocol_code: { path: '', expected: '0（0 表示 CONNACK 成功）' },
  close_code: { path: '', expected: '1000（正常关闭）' },
}

/** 期望值转可编辑文本：字符串原样，其余按 JSON 序列化。 */
const expectedToText = (expected: unknown): string => {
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
const parseExpected = (
  type: AssertionType,
  text: string,
): { ok: true; value: unknown } | { ok: false; error: string } => {
  const trimmed = text.trim()
  if (type === 'header') return { ok: true, value: text }
  if (type === 'exists') {
    if (!trimmed || trimmed === 'true') return { ok: true, value: true }
    if (trimmed === 'false') return { ok: true, value: false }
    return { ok: false, error: '存在性断言期望值请填写 true 或 false。' }
  }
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
  if (type === 'protocol_code' || type === 'close_code') {
    const label = type === 'protocol_code' ? 'MQTT 返回码' : 'WebSocket 关闭码'
    if (!/^\d+$/.test(trimmed)) return { ok: false, error: `${label}必须是 0–65535 的整数。` }
    const value = Number(trimmed)
    if (!Number.isInteger(value) || value < 0 || value > 65535) {
      return { ok: false, error: `${label}必须是 0–65535 的整数。` }
    }
    return { ok: true, value }
  }
  if (type === 'gt' || type === 'lt' || type === 'gte' || type === 'lte') {
    const num = Number(trimmed)
    if (!Number.isFinite(num)) return { ok: false, error: '数值比较断言的期望值必须是有限数字。' }
    return { ok: true, value: num }
  }
  if (type === 'regex') {
    try {
      new RegExp(text)
    } catch {
      return { ok: false, error: '正则表达式不合法，请检查括号与转义符。' }
    }
    return { ok: true, value: text }
  }
  if (type === 'contains') return { ok: true, value: text }
  if (type === 'schema') {
    const parsed = parseJsonLiteral(trimmed)
    if (!parsed.ok) return { ok: false, error: 'JSON Schema 不是合法 JSON。' }
    const schema = parsed.value
    if (typeof schema !== 'object' && typeof schema !== 'boolean')
      return { ok: false, error: 'JSON Schema 必须是对象或布尔值。' }
    if (schema === null) return { ok: false, error: 'JSON Schema 不能为 null。' }
    return { ok: true, value: schema }
  }
  // jsonpath / not_equals：支持 JSON 字面量（对象 / 数组 / 带引号字符串 / 布尔 / null / 数字），其余按原文比对。
  if (
    /^[{["]/.test(trimmed) ||
    trimmed === 'null' ||
    trimmed === 'true' ||
    trimmed === 'false' ||
    /^-?\d+(\.\d+)?$/.test(trimmed)
  ) {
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
  if (JSONPATH_ASSERTION_TYPES.has(draft.type)) {
    if (!path) return { error: '该断言需要填写以 $ 开头的 JSONPath 路径。', value: null }
    if (!path.startsWith('$')) return { error: 'JSONPath 路径必须以 $ 开头，例如 $.data.id。', value: null }
  } else if (draft.type === 'header') {
    if (!path) return { error: '响应头断言需要填写响应头名称，例如 content-type。', value: null }
  } else if (draft.type === 'regex' || draft.type === 'schema') {
    if (path && !path.startsWith('$'))
      return {
        error: `${draft.type === 'schema' ? 'JSON Schema' : '正则'}断言若指定路径，必须以 $ 开头。`,
        value: null,
      }
  } else if (path) {
    return { error: '当前断言类型不需要填写路径，请留空。', value: null }
  }
  const expected = parseExpected(draft.type, draft.expected)
  if (!expected.ok) return { error: expected.error, value: null }
  const value: Record<string, unknown> = { type: draft.type, expected: expected.value }
  if (
    path &&
    (JSONPATH_ASSERTION_TYPES.has(draft.type) ||
      draft.type === 'header' ||
      draft.type === 'regex' ||
      draft.type === 'schema')
  )
    value.path = path
  if (message) value.message = message
  return { error: null, value }
}

const validateExtract = (draft: ExtractDraft, seen: Set<string>): { error: string | null; value: unknown } => {
  const name = draft.name.trim()
  const expr = draft.expr.trim()
  if (!name || !EXTRACT_NAME_PATTERN.test(name))
    return { error: '变量名需以字母或下划线开头，仅含字母、数字与下划线，最长 41 个字符。', value: null }
  if (seen.has(name)) return { error: '变量名「' + name + '」重复，请改用其他名称。', value: null }
  if (!expr) return { error: '请填写提取表达式。', value: null }
  if (expr.length > 300) return { error: '提取表达式不能超过 300 个字符。', value: null }
  if (draft.from === 'jsonpath' && !expr.startsWith('$'))
    return { error: 'JSONPath 提取表达式必须以 $ 开头，例如 $.token。', value: null }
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
    const type = ASSERTION_TYPE_OPTIONS.some((option) => option.value === item.type)
      ? (item.type as AssertionType)
      : 'status'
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
    const from: ExtractFrom = item.from === 'regex' ? 'regex' : item.from === 'header' ? 'header' : 'jsonpath'
    return {
      name: typeof item.name === 'string' ? item.name : '',
      from,
      expr: typeof item.expr === 'string' ? item.expr : '',
    }
  })

const emptyAssertionDraft = (): AssertionDraft => ({ type: 'status', path: '', expected: '', message: '' })

const emptyExtractDraft = (): ExtractDraft => ({ name: '', from: 'jsonpath', expr: '' })

/** 草稿与已保存规则的差异比较；草稿不合法时视为已修改，避免误判为「未改动」。 */
export const rulesDirty = (
  draft: RulesDraft,
  saved: { assertions?: unknown; extracts?: unknown } | null | undefined,
): boolean => {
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
      const from: ExtractFrom = item.from === 'regex' ? 'regex' : item.from === 'header' ? 'header' : 'jsonpath'
      return {
        name: typeof item.name === 'string' ? item.name : '',
        from,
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
  const { h, Field, Select } = kit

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
      { className: 'tp-rules-editor' },
      h(
        'div',
        { className: 'tp-rules-head' },
        h('strong', { className: 'tp-text-base' }, props.title ?? '断言与变量提取'),
        h(
          'span',
          { className: 'tp-hint' },
          props.hint ?? '断言逐条校验，任一失败即判定本次运行失败；变量提取结果可在后续步骤以 {{变量名}} 引用。',
        ),
      ),
      h(
        'div',
        { className: 'tp-rules-subhead' },
        h('span', { className: 'tp-hint' }, '断言（' + drafts.assertions.length + ' / ' + MAX_RULES + '）'),
        h(
          'button',
          {
            type: 'button',
            className: 'tp-btn tp-btn-sm',
            disabled: disabled || drafts.assertions.length >= MAX_RULES,
            onClick: () => setAssertions([...drafts.assertions, emptyAssertionDraft()]),
          },
          '添加断言',
        ),
      ),
      drafts.assertions.length === 0
        ? h('div', { className: 'tp-hint' }, '暂无断言：可添加状态码、JSONPath、响应文本、耗时或 JSON Schema 校验。')
        : h(
            'div',
            { className: 'tp-rule-list' },
            drafts.assertions.map((item, index) => {
              const placeholders = ASSERTION_PLACEHOLDERS[item.type]
              const error = errors.assertions[index] ?? null
              return h(
                'div',
                { key: 'assert-' + index, className: 'tp-rule-item' },
                h(
                  'div',
                  { className: 'tp-rule-grid' },
                  h(
                    Field,
                    { label: '断言类型' },
                    h(
                      Select,
                      {
                        value: item.type,
                        disabled,
                        onChange: (event: React.ChangeEvent<HTMLSelectElement>) =>
                          updateAssertion(index, { type: event.target.value as AssertionType }),
                        'aria-label': '第 ' + (index + 1) + ' 条断言类型',
                      },
                      ASSERTION_TYPE_OPTIONS.map((option) =>
                        h('option', { key: option.value, value: option.value }, option.label),
                      ),
                    ),
                  ),
                  h(
                    Field,
                    { label: item.type === 'header' ? '响应头名称' : '路径（JSONPath）' },
                    h('input', {
                      className: error ? 'tp-input-err' : undefined,
                      value: item.path,
                      maxLength: 300,
                      disabled,
                      placeholder: placeholders.path || '当前断言类型无需填写',
                      onChange: (event: React.ChangeEvent<HTMLInputElement>) =>
                        updateAssertion(index, { path: event.target.value }),
                    }),
                  ),
                  h(
                    Field,
                    { label: '期望值' },
                    h('input', {
                      className: error ? 'tp-input-err' : undefined,
                      value: item.expected,
                      maxLength: 4000,
                      disabled,
                      placeholder: placeholders.expected,
                      onChange: (event: React.ChangeEvent<HTMLInputElement>) =>
                        updateAssertion(index, { expected: event.target.value }),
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
                      onChange: (event: React.ChangeEvent<HTMLInputElement>) =>
                        updateAssertion(index, { message: event.target.value }),
                    }),
                  ),
                  h(
                    'button',
                    {
                      type: 'button',
                      className: 'tp-btn tp-btn-sm',
                      disabled,
                      onClick: () => setAssertions(drafts.assertions.filter((_, at) => at !== index)),
                    },
                    '删除',
                  ),
                ),
                error ? h('div', { className: 'tp-field-err' }, error) : null,
              )
            }),
          ),
      h(
        'div',
        { className: 'tp-rules-subhead tp-mt-3' },
        h('span', { className: 'tp-hint' }, '变量提取（' + drafts.extracts.length + ' / ' + MAX_RULES + '）'),
        h(
          'button',
          {
            type: 'button',
            className: 'tp-btn tp-btn-sm',
            disabled: disabled || drafts.extracts.length >= MAX_RULES,
            onClick: () => setExtracts([...drafts.extracts, emptyExtractDraft()]),
          },
          '添加提取规则',
        ),
      ),
      drafts.extracts.length === 0
        ? h(
            'div',
            { className: 'tp-hint' },
            '暂无变量提取：可从响应 JSONPath 或正则中提取变量，供后续步骤用 {{变量名}} 引用。',
          )
        : h(
            'div',
            { className: 'tp-rule-list' },
            drafts.extracts.map((item, index) => {
              const error = errors.extracts[index] ?? null
              return h(
                'div',
                { key: 'extract-' + index, className: 'tp-rule-item' },
                h(
                  'div',
                  { className: 'tp-rule-grid tp-rule-grid-extract' },
                  h(
                    Field,
                    { label: '变量名' },
                    h('input', {
                      className: error ? 'tp-input-err' : undefined,
                      value: item.name,
                      maxLength: 41,
                      disabled,
                      placeholder: '例如 token',
                      onChange: (event: React.ChangeEvent<HTMLInputElement>) =>
                        updateExtract(index, { name: event.target.value }),
                    }),
                  ),
                  h(
                    Field,
                    { label: '取值方式' },
                    h(
                      Select,
                      {
                        value: item.from,
                        disabled,
                        onChange: (event: React.ChangeEvent<HTMLSelectElement>) =>
                          updateExtract(index, { from: event.target.value as ExtractFrom }),
                        'aria-label': '第 ' + (index + 1) + ' 条提取规则取值方式',
                      },
                      EXTRACT_FROM_OPTIONS.map((option) =>
                        h('option', { key: option.value, value: option.value }, option.label),
                      ),
                    ),
                  ),
                  h(
                    Field,
                    { label: '表达式' },
                    h('input', {
                      className: error ? 'tp-input-err' : undefined,
                      value: item.expr,
                      maxLength: 300,
                      disabled,
                      placeholder:
                        item.from === 'regex' ? 'token=([^;]+)' : item.from === 'header' ? 'x-request-id' : '$.token',
                      onChange: (event: React.ChangeEvent<HTMLInputElement>) =>
                        updateExtract(index, { expr: event.target.value }),
                    }),
                  ),
                  h(
                    'button',
                    {
                      type: 'button',
                      className: 'tp-btn tp-btn-sm',
                      disabled,
                      onClick: () => setExtracts(drafts.extracts.filter((_, at) => at !== index)),
                    },
                    '删除',
                  ),
                ),
                error ? h('div', { className: 'tp-field-err' }, error) : null,
              )
            }),
          ),
    )
  }

  return { renderRules }
}
