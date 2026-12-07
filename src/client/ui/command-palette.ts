import type React from 'react'

export interface CommandPaletteItem {
  id: string
  group: 'ai' | 'page' | 'workspace' | 'action' | 'asset'
  label: string
  subtitle?: string
  keywords?: string
  badge?: string
  shortcut?: string
  onSelect: () => void
}

export interface RecentAssetEntry {
  id: string
  type: string
  title: string
  subtitle?: string
  module: string
  route: { moduleId: string; pageId: string; action?: string; payload?: Record<string, unknown> }
  at: number
}

const RECENT_STORAGE_KEY = 'qa_cmdk_recent_v1'
const RECENT_ASSETS_PREFIX = 'qa_cmdk_assets_v1:'
const MAX_RECENT = 8
const MAX_RECENT_ASSETS = 20

export function readRecentAssets(workspaceId: string): RecentAssetEntry[] {
  try {
    if (typeof localStorage === 'undefined') return []
    const raw = localStorage.getItem(RECENT_ASSETS_PREFIX + (workspaceId || 'default'))
    const parsed = raw ? JSON.parse(raw) : []
    return Array.isArray(parsed) ? parsed.slice(0, MAX_RECENT_ASSETS) : []
  } catch {
    return []
  }
}

export function recordRecentAsset(workspaceId: string, entry: RecentAssetEntry): RecentAssetEntry[] {
  const key = RECENT_ASSETS_PREFIX + (workspaceId || 'default')
  const next = [entry, ...readRecentAssets(workspaceId).filter((x) => !(x.id === entry.id && x.type === entry.type))].slice(0, MAX_RECENT_ASSETS)
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(key, JSON.stringify(next))
  } catch {
    // ignore
  }
  return next
}

export function clearRecentAssets(workspaceId: string): void {
  try {
    if (typeof localStorage !== 'undefined') localStorage.removeItem(RECENT_ASSETS_PREFIX + (workspaceId || 'default'))
  } catch {
    // ignore
  }
}

function readRecentIds(): string[] {
  try {
    if (typeof localStorage === 'undefined') return []
    const raw = localStorage.getItem(RECENT_STORAGE_KEY)
    const parsed = raw ? JSON.parse(raw) : []
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string').slice(0, MAX_RECENT) : []
  } catch {
    return []
  }
}

function recordRecentId(id: string): string[] {
  const next = [id, ...readRecentIds().filter((x) => x !== id)].slice(0, MAX_RECENT)
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(RECENT_STORAGE_KEY, JSON.stringify(next))
  } catch {
    // ignore storage quota errors
  }
  return next
}

const GROUP_LABELS: Record<CommandPaletteItem['group'] | 'recent' | 'recent_asset', string> = {
  recent: '最近使用',
  recent_asset: '最近访问资产',
  asset: '业务资产',
  ai: 'AI 副驾快捷任务',
  page: '页面导航',
  workspace: '切换测试工作区',
  action: '快捷操作',
}

const GROUP_ORDER: CommandPaletteItem['group'][] = ['asset', 'ai', 'page', 'workspace', 'action']

export function createCommandPalette(deps: {
  React: typeof React
  h: (...args: any[]) => JSX.Element
  useState: typeof React.useState
  useEffect: typeof React.useEffect
}) {
  const { React, h, useState, useEffect } = deps

  function renderHighlighted(text: string, kw: string): React.ReactNode {
    if (!kw) return text
    const lower = text.toLowerCase()
    const idx = lower.indexOf(kw)
    if (idx < 0) return text
    const parts: React.ReactNode[] = []
    let cursor = 0
    let pos = idx
    let k = 0
    while (pos >= 0) {
      if (pos > cursor) parts.push(text.slice(cursor, pos))
      parts.push(h('mark', { key: k++, className: 'qa-cmdk-mark' }, text.slice(pos, pos + kw.length)))
      cursor = pos + kw.length
      pos = lower.indexOf(kw, cursor)
    }
    if (cursor < text.length) parts.push(text.slice(cursor))
    return parts
  }

  function CommandPalette(props: {
    open: boolean
    items: CommandPaletteItem[]
    workspaceId?: string
    onSearchAssets?: (q: string) => Promise<CommandPaletteItem[]>
    onOpenRecentAsset?: (entry: RecentAssetEntry) => void
    onClose: () => void
  }): JSX.Element | null {
    const [query, setQuery] = useState('')
    const [activeIdx, setActiveIdx] = useState(0)
    const [recentIds, setRecentIds] = useState<string[]>(() => readRecentIds())
    const [assetItems, setAssetItems] = useState<CommandPaletteItem[]>([])
    const [assetLoading, setAssetLoading] = useState(false)
    const [assetError, setAssetError] = useState<string | null>(null)
    const [recentAssets, setRecentAssets] = useState<RecentAssetEntry[]>(() => readRecentAssets(props.workspaceId ?? 'default'))
    const inputRef = React.useRef<HTMLInputElement | null>(null)
    const closeBtnRef = React.useRef<HTMLButtonElement | null>(null)
    const bodyRef = React.useRef<HTMLDivElement | null>(null)
    const previousFocusRef = React.useRef<HTMLElement | null>(null)

    useEffect(() => {
      if (!props.open) return
      previousFocusRef.current = typeof document !== 'undefined' ? (document.activeElement as HTMLElement | null) : null
      setQuery('')
      setActiveIdx(0)
      setAssetItems([])
      setAssetError(null)
      setRecentIds(readRecentIds())
      setRecentAssets(readRecentAssets(props.workspaceId ?? 'default'))
      const timer = window.setTimeout(() => inputRef.current?.focus({ preventScroll: true }), 10)
      return () => {
        window.clearTimeout(timer)
        const prev = previousFocusRef.current
        if (prev && typeof prev.focus === 'function' && document.contains(prev)) {
          window.setTimeout(() => prev.focus({ preventScroll: true }), 0)
        }
      }
    }, [props.open, props.workspaceId])

    const kw = query.trim().toLowerCase()

    useEffect(() => {
      if (!props.open || !props.onSearchAssets || kw.length < 1) {
        setAssetItems([])
        setAssetLoading(false)
        setAssetError(null)
        return
      }
      let canceled = false
      setAssetLoading(true)
      setAssetError(null)
      const timer = window.setTimeout(() => {
        void props.onSearchAssets!(kw)
          .then((res) => {
            if (!canceled) {
              setAssetItems(res)
              setAssetLoading(false)
            }
          })
          .catch(() => {
            if (!canceled) {
              setAssetItems([])
              setAssetError('搜索暂不可用，可重试')
              setAssetLoading(false)
            }
          })
      }, 200)
      return () => {
        canceled = true
        window.clearTimeout(timer)
      }
    }, [props.open, kw])

    const filtered = kw
      ? [
          ...assetItems,
          ...props.items.filter((item) =>
            `${item.label} ${item.subtitle ?? ''} ${item.keywords ?? ''} ${item.badge ?? ''}`.toLowerCase().includes(kw),
          ),
        ]
      : props.items

    const grouped: Array<{ group: CommandPaletteItem['group'] | 'recent' | 'recent_asset'; items: CommandPaletteItem[] }> = []
    if (!kw && recentAssets.length > 0 && props.onOpenRecentAsset) {
      grouped.push({
        group: 'recent_asset',
        items: recentAssets.slice(0, 5).map((entry) => ({
          id: `recent-asset:${entry.type}:${entry.id}`,
          group: 'asset' as const,
          label: `${entry.id} ${entry.title}`,
          subtitle: `${entry.module}${entry.subtitle ? ` · ${entry.subtitle}` : ''}`,
          badge: entry.type,
          onSelect: () => props.onOpenRecentAsset!(entry),
        })),
      })
    }
    if (!kw && recentIds.length > 0) {
      const byId = new Map(props.items.map((it) => [it.id, it]))
      const recentItems = recentIds.map((id) => byId.get(id)).filter((it): it is CommandPaletteItem => Boolean(it))
      if (recentItems.length > 0) grouped.push({ group: 'recent', items: recentItems })
    }
    for (const g of GROUP_ORDER) {
      const list = filtered.filter((item) => item.group === g)
      if (list.length > 0) grouped.push({ group: g, items: list })
    }
    const flat = grouped.flatMap((g) => g.items)
    const safeIdx = flat.length === 0 ? -1 : Math.min(Math.max(activeIdx, 0), flat.length - 1)

    useEffect(() => {
      if (!props.open || safeIdx < 0) return
      const activeEl = bodyRef.current?.querySelector<HTMLElement>('.qa-cmdk-item-active')
      activeEl?.scrollIntoView({ block: 'nearest' })
    }, [props.open, safeIdx, kw])

    if (!props.open) return null

    const runItem = (item: CommandPaletteItem): void => {
      setRecentIds(recordRecentId(item.id))
      props.onClose()
      item.onSelect()
    }

    const onKeyDown = (event: React.KeyboardEvent): void => {
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        props.onClose()
        return
      }
      if (event.key === 'Tab') {
        event.preventDefault()
        if (document.activeElement === inputRef.current) closeBtnRef.current?.focus({ preventScroll: true })
        else inputRef.current?.focus({ preventScroll: true })
        return
      }
      if (event.key === 'ArrowDown') {
        event.preventDefault()
        if (flat.length > 0) setActiveIdx((prev) => (prev + 1) % flat.length)
        return
      }
      if (event.key === 'ArrowUp') {
        event.preventDefault()
        if (flat.length > 0) setActiveIdx((prev) => (prev - 1 + flat.length) % flat.length)
        return
      }
      if (event.key === 'Enter') {
        event.preventDefault()
        if (safeIdx >= 0 && flat[safeIdx]) runItem(flat[safeIdx])
      }
    }

    let cursor = 0
    return h(
      'div',
      { className: 'qa-modal-mask qa-cmdk-mask', role: 'dialog', 'aria-modal': 'true', 'aria-label': '命令面板' },
      h(
        'div',
        { className: 'qa-cmdk-dialog', onKeyDown },
        h(
          'div',
          { className: 'qa-cmdk-head' },
          h(
            'svg',
            { className: 'qa-cmdk-search-ico', width: 16, height: 16, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': 'true' },
            h('circle', { cx: 7, cy: 7, r: 4.5, stroke: 'currentColor', strokeWidth: 1.5 }),
            h('path', { d: 'M10.5 10.5L13.5 13.5', stroke: 'currentColor', strokeWidth: 1.5, strokeLinecap: 'round' }),
          ),
          h('input', {
            ref: inputRef,
            className: 'qa-cmdk-input',
            role: 'combobox',
            'aria-expanded': 'true',
            'aria-controls': 'qa-cmdk-listbox',
            'aria-activedescendant': safeIdx >= 0 ? `qa-cmdk-opt-${safeIdx}` : undefined,
            'data-no-search-icon': true,
            value: query,
            placeholder: '搜索页面、资产（接口/用例/运行/文档）、工作区或 AI 技能…',
            'aria-label': '搜索命令',
            onChange: (event: React.ChangeEvent<HTMLInputElement>) => {
              setQuery(event.target.value)
              setActiveIdx(0)
            },
          }),
          h(
            'button',
            {
              ref: closeBtnRef,
              type: 'button',
              className: 'qa-dialog-close',
              onClick: props.onClose,
              'aria-label': '关闭',
              title: '关闭 (Esc)',
            },
            h(
              'svg',
              { width: 14, height: 14, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': 'true' },
              h('path', { d: 'M4 4l8 8M12 4l-8 8', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round' }),
            ),
          ),
        ),
        h(
          'div',
          { ref: bodyRef, id: 'qa-cmdk-listbox', className: 'qa-cmdk-body', role: 'listbox' },
          assetLoading ? h('div', { className: 'qa-hint', style: { padding: '4px 10px' } }, '正在检索工作区资产…') : null,
          assetError ? h('div', { className: 'qa-hint', style: { padding: '4px 10px', color: 'var(--qa-danger-text)' } }, assetError) : null,
          flat.length === 0 && !assetLoading
            ? h('div', { className: 'qa-cmdk-empty' }, '没有匹配的资产、页面或 AI 技能，试试接口路径或编号（按 Esc 关闭）')
            : grouped.map((section) =>
                h(
                  'div',
                  { key: section.group, className: 'qa-cmdk-group' },
                  h('div', { className: 'qa-cmdk-group-title' }, `${GROUP_LABELS[section.group]}（${section.items.length}）`),
                  section.items.map((item) => {
                    const idx = cursor++
                    const isActive = idx === safeIdx
                    return h(
                      'button',
                      {
                        key: `${section.group}:${item.id}`,
                        id: `qa-cmdk-opt-${idx}`,
                        type: 'button',
                        role: 'option',
                        'aria-selected': isActive,
                        className: `qa-cmdk-item${isActive ? ' qa-cmdk-item-active' : ''}`,
                        onMouseEnter: () => setActiveIdx(idx),
                        onClick: () => runItem(item),
                      },
                      h(
                        'span',
                        { className: 'qa-cmdk-item-main' },
                        h('span', { className: 'qa-cmdk-item-label' }, renderHighlighted(item.label, kw)),
                        item.subtitle ? h('span', { className: 'qa-cmdk-item-sub' }, renderHighlighted(item.subtitle, kw)) : null,
                      ),
                      item.shortcut ? h('kbd', { className: 'qa-kbd' }, item.shortcut) : null,
                      item.badge
                        ? h('span', { className: `qa-cmdk-badge${item.group === 'ai' ? ' qa-cmdk-badge-ai' : ''}` }, item.badge)
                        : null,
                    )
                  }),
                ),
              ),
        ),
        h(
          'div',
          { className: 'qa-cmdk-foot' },
          h('span', null, h('kbd', { className: 'qa-kbd' }, '↑↓'), ' 选择'),
          h('span', null, h('kbd', { className: 'qa-kbd' }, '↵'), ' 执行'),
          h('span', null, h('kbd', { className: 'qa-kbd' }, 'Esc'), ' 关闭'),
        ),
      ),
    )
  }

  return { CommandPalette }
}
