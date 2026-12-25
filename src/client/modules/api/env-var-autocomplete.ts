/**
 * 接口调试 `{{` 环境变量自动补全（轻量无依赖，支持 KV Value 与 Body/JSON 文本域）。
 */
import type React from 'react'
import type { ClientKit } from '../../kit.js'
import type { EnvItem } from './types.js'

export interface EnvVarSuggestion {
  key: string
  preview: string
  source: string
  secret?: boolean
}

export interface VarTokenMatch {
  start: number
  end: number
  query: string
}

const TOKEN_RE = /\{\{([A-Za-z0-9_.-]*)$/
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

/** 汇总当前所选环境变量与调试自定义变量，去重后供 `{{` 候选提示。 */
export function collectEnvVarSuggestions(env: EnvItem | undefined, customVariablesText: string): EnvVarSuggestion[] {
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
  return Array.from(map.values())
}

export function createVarAutocomplete(kit: ClientKit) {
  const { React, h, useState, useEffect } = kit

  function VarAutocompleteField(props: {
    as: 'input' | 'textarea'
    value: string
    onChange: (next: string) => void
    suggestions: EnvVarSuggestion[]
    className?: string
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
          /* ignore */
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
      { className: 'tp-var-ac-wrap' },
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

  return { VarAutocompleteField }
}
