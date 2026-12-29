/**
 * 接口调试 `{{` 环境变量自动补全（轻量无依赖，支持 KV Value 与 Body/JSON 文本域）。
 */
import type React from 'react'
import { BUILTIN_DYNAMIC_VARS } from '../../../shared/dynamic-vars.js'
import type { ClientKit } from '../../kit.js'

export interface EnvVarSuggestion {
  key: string
  preview: string
  source: string
  secret?: boolean
}

export interface ReferencedVarStatus {
  key: string
  resolved: boolean
  preview: string
  source: string
  secret?: boolean
}

export interface ExtraVarSources {
  extracted?: Record<string, string>
  extractRules?: Array<{ name: string; expr?: string; from?: string }>
  extraVars?: EnvVarSuggestion[]
}

export interface VarTokenMatch {
  start: number
  end: number
  query: string
}

const TOKEN_RE = /\{\{(\$?[A-Za-z0-9_.-]*)$/
const REF_VAR_RE = /\{\{(\$?[A-Za-z0-9_.-]+)\}\}/g
const MAX_SUGGESTIONS = 12

/** 查找光标前最近一个未闭合的 `{{prefix` 片段。 */
export function findVarTokenMatch(text: string, cursor: number): VarTokenMatch | null {
  const safeCursor = Math.max(0, Math.min(cursor, text.length))
  const before = text.slice(0, safeCursor)
  const hit = TOKEN_RE.exec(before)
  if (!hit) return null
  return {
    start: before.length - hit[0].length,
    end: before.length,
    query: hit[1] ?? '',
  }
}

/** 按前缀优先过滤环境变量候选列表。 */
export function filterVarSuggestions(suggestions: EnvVarSuggestion[], query: string): EnvVarSuggestion[] {
  if (suggestions.length === 0) return []
  const q = query.trim().toLowerCase()
  if (!q) return suggestions.slice(0, MAX_SUGGESTIONS)
  const prefix: EnvVarSuggestion[] = []
  const partial: EnvVarSuggestion[] = []
  for (const item of suggestions) {
    const lower = item.key.toLowerCase()
    if (lower.startsWith(q)) prefix.push(item)
    else if (lower.includes(q)) partial.push(item)
  }
  return [...prefix, ...partial].slice(0, MAX_SUGGESTIONS)
}

/** 将匹配的 `{{prefix` 替换为 `{{key}}`（若光标后已有 `}}` 则避免重复闭合）。 */
export function applyVarSuggestion(
  text: string,
  match: VarTokenMatch,
  key: string,
): { value: string; cursor: number } {
  const after = text.slice(match.end)
  const tail = after.startsWith('}}') ? after.slice(2) : after
  const inserted = `{{${key}}}`
  return {
    value: `${text.slice(0, match.start)}${inserted}${tail}`,
    cursor: match.start + inserted.length,
  }
}

function truncatePreview(value: string, maxLen = 36): string {
  const singleLine = value.replace(/\s+/g, ' ').trim()
  if (singleLine.length <= maxLen) return singleLine
  return `${singleLine.slice(0, maxLen - 1)}…`
}

export interface EnvVarSourceLike {
  id: string
  name?: string
  variables?: Array<{ key: string; value?: string; secret?: boolean; masked?: string | null }>
}

/** 汇总当前所选环境变量、自定义变量与提取变量，去重后供 `{{` 候选提示与解析预览。 */
export function collectEnvVarSuggestions(
  env: EnvVarSourceLike | undefined,
  customVariablesText: string,
  extras?: ExtraVarSources,
): EnvVarSuggestion[] {
  const map = new Map<string, EnvVarSuggestion>()
  if (env) {
    for (const entry of env.variables ?? []) {
      const key = entry.key.trim()
      if (!key) continue
      const preview = entry.secret ? (entry.masked || '••••••') : truncatePreview(entry.value ?? '')
      map.set(key, {
        key,
        preview: preview || '（空值）',
        source: env.name || env.id,
        secret: entry.secret,
      })
    }
  }
  const trimmed = customVariablesText.trim()
  if (trimmed) {
    try {
      const parsed = JSON.parse(trimmed)
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        for (const [rawKey, rawVal] of Object.entries(parsed as Record<string, unknown>)) {
          const key = rawKey.trim()
          if (!key || (rawVal !== null && typeof rawVal === 'object')) continue
          const valText = rawVal === undefined || rawVal === null ? '' : String(rawVal)
          map.set(key, {
            key,
            preview: truncatePreview(valText) || '（空值）',
            source: map.has(key) ? '自定义覆盖' : '自定义变量',
          })
        }
      }
    } catch {
      /* ignore invalid JSON while typing */
    }
  }
  if (extras?.extracted) {
    for (const [rawKey, rawVal] of Object.entries(extras.extracted)) {
      const key = rawKey.trim()
      if (!key) continue
      map.set(key, {
        key,
        preview: truncatePreview(String(rawVal ?? '')) || '（空值）',
        source: '本次提取',
      })
    }
  }
  if (extras?.extractRules) {
    for (const rule of extras.extractRules) {
      const key = (rule.name ?? '').trim()
      if (!key || map.has(key)) continue
      map.set(key, {
        key,
        preview: truncatePreview(rule.expr || rule.from || '运行时提取'),
        source: '提取规则',
      })
    }
  }
  if (extras?.extraVars) {
    for (const item of extras.extraVars) {
      const key = item.key.trim()
      if (!key || map.has(key)) continue
      map.set(key, item)
    }
  }
  for (const item of BUILTIN_DYNAMIC_VARS) {
    if (map.has(item.key)) continue
    map.set(item.key, {
      key: item.key,
      preview: item.preview,
      source: '内置动态变量',
    })
  }
  return Array.from(map.values())
}

/** 提取文本中所有已闭合的 `{{varName}}` 变量名（去重保序）。 */
export function extractReferencedVarKeys(text: string): string[] {
  if (!text || !text.includes('{{')) return []
  const seen = new Set<string>()
  const keys: string[] = []
  REF_VAR_RE.lastIndex = 0
  let hit: RegExpExecArray | null
  while ((hit = REF_VAR_RE.exec(text)) !== null) {
    const key = hit[1]
    if (key && !seen.has(key)) {
      seen.add(key)
      keys.push(key)
    }
  }
  return keys
}

/** 将文本引用的 `{{varName}}` 与当前候选池匹配，输出解析状态供轻量预览条渲染。 */
export function resolveReferencedVars(text: string, suggestions: EnvVarSuggestion[]): ReferencedVarStatus[] {
  const keys = extractReferencedVarKeys(text)
  if (keys.length === 0) return []
  const byKey = new Map<string, EnvVarSuggestion>()
  for (const s of suggestions) byKey.set(s.key, s)
  return keys.map((key) => {
    const found = byKey.get(key)
    if (found) {
      return {
        key,
        resolved: true,
        preview: found.preview,
        source: found.source,
        secret: found.secret,
      }
    }
    return {
      key,
      resolved: false,
      preview: '未定义',
      source: '当前环境与自定义变量均未定义',
    }
  })
}

export function createVarAutocomplete(kit: ClientKit) {
  const { React, h, useState, useEffect } = kit

  function VarAutocompleteField(props: {
    as: 'input' | 'textarea'
    value: string
    onChange: (next: string) => void
    suggestions: EnvVarSuggestion[]
    className?: string
    style?: React.CSSProperties
    placeholder?: string
    rows?: number
    ariaLabel?: string
    textareaRef?: React.RefObject<HTMLTextAreaElement | null>
  }): JSX.Element {
    const localInputRef = React.useRef<HTMLInputElement | null>(null)
    const localTextareaRef = React.useRef<HTMLTextAreaElement | null>(null)
    const [cursor, setCursor] = useState<number | null>(null)
    const [dismissedAt, setDismissedAt] = useState<number | null>(null)
    const [activeIndex, setActiveIndex] = useState(0)

    const match = cursor !== null ? findVarTokenMatch(props.value, cursor) : null
    const items = match ? filterVarSuggestions(props.suggestions, match.query) : []
    const isOpen = Boolean(match && items.length > 0 && dismissedAt !== cursor)
    const safeIndex = items.length > 0 ? Math.min(activeIndex, items.length - 1) : 0

    useEffect(() => {
      setActiveIndex(0)
    }, [match?.query, items.length])

    const getElement = (): HTMLInputElement | HTMLTextAreaElement | null =>
      props.as === 'textarea' ? (props.textareaRef?.current ?? localTextareaRef.current) : localInputRef.current

    const syncCursor = (el: HTMLInputElement | HTMLTextAreaElement | null): void => {
      if (!el) return
      const pos = el.selectionStart ?? el.value.length
      setCursor(pos)
      setDismissedAt((prev) => (prev === pos ? prev : null))
    }

    const selectSuggestion = (item: EnvVarSuggestion): void => {
      if (!match) return
      const applied = applyVarSuggestion(props.value, match, item.key)
      props.onChange(applied.value)
      setCursor(null)
      setDismissedAt(null)
      setActiveIndex(0)
      requestAnimationFrame(() => {
        const el = getElement()
        if (!el) return
        el.focus()
        try {
          el.setSelectionRange(applied.cursor, applied.cursor)
        } catch {
          // 部分非文本输入类型不支持 setSelectionRange，忽略光标恢复异常
        }
      })
    }

    const handleKeyDown = (event: React.KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>): void => {
      if (!isOpen) return
      if (event.key === 'ArrowDown') {
        event.preventDefault()
        setActiveIndex((idx) => (idx + 1) % items.length)
        return
      }
      if (event.key === 'ArrowUp') {
        event.preventDefault()
        setActiveIndex((idx) => (idx - 1 + items.length) % items.length)
        return
      }
      if (event.key === 'Enter' || event.key === 'Tab') {
        const chosen = items[safeIndex]
        if (chosen) {
          event.preventDefault()
          selectSuggestion(chosen)
        }
        return
      }
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        setDismissedAt(cursor)
      }
    }

    const handleKeyUp = (event: React.KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>): void => {
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp' || event.key === 'Enter' || event.key === 'Escape') return
      syncCursor(event.currentTarget)
    }

    const commonProps = {
      value: props.value,
      placeholder: props.placeholder,
      'aria-label': props.ariaLabel,
      'aria-autocomplete': 'list' as const,
      'aria-expanded': isOpen,
      onChange: (event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
        const nextVal = event.target.value
        const nextPos = event.target.selectionStart ?? nextVal.length
        props.onChange(nextVal)
        setCursor(nextPos)
        setDismissedAt(null)
      },
      onFocus: (event: React.FocusEvent<HTMLInputElement | HTMLTextAreaElement>) => syncCursor(event.currentTarget),
      onClick: (event: React.MouseEvent<HTMLInputElement | HTMLTextAreaElement>) => syncCursor(event.currentTarget),
      onKeyDown: handleKeyDown,
      onKeyUp: handleKeyUp,
      onBlur: () => {
        setCursor(null)
        setDismissedAt(null)
      },
    }

    return h(
      'div',
      { className: 'tp-var-ac-wrap', style: props.style },
      props.as === 'textarea'
        ? h('textarea', {
            ...commonProps,
            ref: props.textareaRef ?? localTextareaRef,
            rows: props.rows ?? 3,
            className: props.className,
          })
        : h('input', {
            ...commonProps,
            ref: localInputRef,
            className: props.className,
          }),
      isOpen
        ? h(
            'div',
            {
              className: 'tp-var-ac-pop',
              role: 'listbox',
              'aria-label': '环境变量候选',
            },
            items.map((item, idx) =>
              h(
                'button',
                {
                  key: item.key,
                  type: 'button',
                  role: 'option',
                  'aria-selected': idx === safeIndex,
                  className: `tp-var-ac-item${idx === safeIndex ? ' is-active' : ''}`,
                  onMouseDown: (event: React.MouseEvent<HTMLButtonElement>) => {
                    event.preventDefault()
                    selectSuggestion(item)
                  },
                  onMouseEnter: () => setActiveIndex(idx),
                },
                h('span', { className: 'tp-mono tp-var-ac-key' }, `{{${item.key}}}`),
                h(
                  'span',
                  { className: 'tp-var-ac-meta' },
                  h('span', { className: 'tp-var-ac-preview' }, item.preview),
                  h('span', { className: 'tp-var-ac-src' }, item.source),
                ),
              ),
            ),
          )
        : null,
    )
  }

  function VarPreviewStrip(props: {
    text: string
    suggestions: EnvVarSuggestion[]
    onQuickAddMissing?: (key: string) => void
    quickAddLabel?: string
    quickAddTitle?: (key: string) => string
  }): JSX.Element | null {
    const resolved = resolveReferencedVars(props.text, props.suggestions)
    if (resolved.length === 0) return null
    return h(
      'div',
      { className: 'tp-var-preview-strip', 'aria-label': '引用变量解析预览' },
      resolved.map((entry) => {
        if (!entry.resolved && props.onQuickAddMissing) {
          const onAdd = props.onQuickAddMissing
          const actionLabel = props.quickAddLabel ?? '+ 补齐'
          const actionTitle = props.quickAddTitle
            ? props.quickAddTitle(entry.key)
            : `点击在调试变量中快速新增 {{${entry.key}}}`
          return h(
            'button',
            {
              key: entry.key,
              type: 'button',
              className: 'tp-var-preview-chip is-missing is-clickable',
              title: actionTitle,
              'aria-label': `快速补齐变量 ${entry.key}`,
              onClick: () => onAdd(entry.key),
            },
            h('span', { className: 'tp-mono tp-var-preview-key' }, `{{${entry.key}}}`),
            h('span', { className: 'tp-var-preview-sep' }, '·'),
            h('span', { className: 'tp-var-preview-val' }, '未定义'),
            h('span', { className: 'tp-var-preview-add' }, actionLabel),
          )
        }
        return h(
          'span',
          {
            key: entry.key,
            className: `tp-var-preview-chip${entry.resolved ? '' : ' is-missing'}`,
            title: entry.resolved ? `${entry.source}：${entry.preview}` : `${entry.key}：${entry.source}`,
          },
          h('span', { className: 'tp-mono tp-var-preview-key' }, `{{${entry.key}}}`),
          h('span', { className: 'tp-var-preview-sep' }, entry.resolved ? '=' : '·'),
          h('span', { className: 'tp-var-preview-val' }, entry.preview),
        )
      }),
    )
  }

  return { VarAutocompleteField, VarPreviewStrip }
}
