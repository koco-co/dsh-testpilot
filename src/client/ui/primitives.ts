/**
 * dsh-testpilot 基础 UI 组件库：
 * Button / RowActions / Select / Seg / FilterBar / Modal / Drawer / DrawerSection / Kv。
 */
import type React from 'react'
import { copyText } from './clipboard.js'
import { parseHashRoute } from './hash-route.js'

export interface RowAction {
  key?: string
  label: React.ReactNode
  onClick: () => void
  disabled?: boolean
  title?: string
  danger?: boolean
}

interface SelectOptionItem {
  value: string
  label: string
  disabled?: boolean
  group?: string
}

function extractSelectOptions(React: typeof import('react'), children: React.ReactNode): SelectOptionItem[] {
  const list: SelectOptionItem[] = []
  const walk = (node: React.ReactNode, group?: string): void => {
    React.Children.forEach(node, (child) => {
      if (child === null || child === undefined || typeof child === 'boolean') return
      if (Array.isArray(child)) {
        walk(child, group)
        return
      }
      if (React.isValidElement(child)) {
        if (child.type === 'option') {
          const p = child.props as { value?: string | number; disabled?: boolean; children?: React.ReactNode }
          const rawLabel = Array.isArray(p.children) ? p.children.join('') : String(p.children ?? '')
          const val = p.value !== undefined ? String(p.value) : rawLabel
          list.push({ value: val, label: rawLabel, disabled: Boolean(p.disabled), ...(group ? { group } : {}) })
        } else if (child.type === 'optgroup') {
          const p = child.props as { label?: React.ReactNode; children?: React.ReactNode }
          walk(p.children, String(p.label ?? '') || group)
        } else if ((child.props as { children?: React.ReactNode })?.children !== undefined) {
          walk((child.props as { children?: React.ReactNode }).children, group)
        }
      }
    })
  }
  walk(children)
  return list
}

export function createUiPrimitives(deps: {
  React: typeof import('react')
  h: (...args: any[]) => JSX.Element
  useState: typeof import('react').useState
  useEffect: typeof import('react').useEffect
  useIsomorphicLayoutEffect: typeof import('react').useLayoutEffect
  createPortal?: (children: React.ReactNode, container: Element) => React.ReactPortal
  inferButtonIcon: (children: React.ReactNode) => React.ReactNode
  confirmDiscard?: () => Promise<boolean>
}) {
  const { React, h, useState, useEffect, useIsomorphicLayoutEffect, createPortal, inferButtonIcon, confirmDiscard } =
    deps

  function Button(props: {
    children?: React.ReactNode
    variant?: 'primary' | 'default' | 'danger'
    size?: 'sm' | 'md'
    disabled?: boolean
    onClick?: () => void
    type?: 'button' | 'submit'
    title?: string
  }): JSX.Element {
    const cls = [
      'tp-btn',
      props.variant === 'primary' ? 'tp-btn-primary' : '',
      props.variant === 'danger' ? 'tp-btn-danger' : '',
      props.size === 'sm' ? 'tp-btn-sm' : '',
    ]
      .filter(Boolean)
      .join(' ')
    const icon = inferButtonIcon(props.children)
    return h(
      'button',
      {
        type: props.type ?? 'button',
        className: cls,
        disabled: props.disabled,
        title: props.title,
        onClick: props.onClick,
      },
      icon,
      props.children,
    )
  }

  /** 行操作按钮组：direct 直接展示，overflow 收入「更多」菜单；菜单支持点击外部与 Esc 关闭。 */
  function RowActions(props: {
    direct?: Array<RowAction | null | undefined>
    overflow?: Array<RowAction | null | undefined>
    /** 仅在窄屏卡片中追加到「更多」菜单的动作（桌面仍保留 direct 快捷入口）。 */
    mobileOverflow?: Array<RowAction | null | undefined>
  }): JSX.Element {
    const [open, setOpen] = React.useState(false)
    const [placement, setPlacement] = React.useState<'down' | 'up'>('down')
    const [mobileCardMenu, setMobileCardMenu] = React.useState(false)
    const [menuStyle, setMenuStyle] = React.useState<React.CSSProperties | undefined>(undefined)
    const rootRef = React.useRef<HTMLDivElement | null>(null)
    const moreRef = React.useRef<HTMLDivElement | null>(null)
    const menuRef = React.useRef<HTMLDivElement | null>(null)
    const updateMenuPosition = (): void => {
      if (typeof window === 'undefined') return
      const wrap = moreRef.current
      if (!wrap) return
      const rect = wrap.getBoundingClientRect()
      const menuHeight = menuRef.current?.offsetHeight ?? 0
      const spaceBelow = window.innerHeight - rect.bottom - 8
      const spaceAbove = rect.top - 8
      const estimated = Math.max(menuHeight, 120)
      const nextUp = spaceBelow < estimated && spaceAbove > spaceBelow
      setPlacement(nextUp ? 'up' : 'down')
      if (!createPortal || typeof document === 'undefined') {
        setMenuStyle(undefined)
        return
      }
      const right = Math.max(8, window.innerWidth - rect.right)
      const maxHeight = Math.max(96, (nextUp ? spaceAbove : spaceBelow) - 4)
      setMenuStyle({
        position: 'fixed',
        right,
        left: 'auto',
        maxHeight,
        ...(nextUp
          ? { top: 'auto', bottom: Math.max(8, window.innerHeight - rect.top + 4) }
          : { top: Math.max(8, rect.bottom + 4), bottom: 'auto' }),
      })
    }
    React.useEffect(() => {
      if (!open) return undefined
      const onOutside = (event: MouseEvent | TouchEvent): void => {
        const root = rootRef.current
        const menu = menuRef.current
        const target = event.target
        if (target instanceof Node && ((root && root.contains(target)) || (menu && menu.contains(target)))) return
        setOpen(false)
      }
      const onKey = (event: KeyboardEvent): void => {
        if (event.key === 'Escape') {
          setOpen(false)
          moreRef.current?.querySelector<HTMLButtonElement>('.tp-row-actions-more-btn')?.focus()
        }
      }
      const onReposition = (event: Event): void => {
        if (event.target instanceof Node && menuRef.current?.contains(event.target)) return
        updateMenuPosition()
      }
      document.addEventListener('mousedown', onOutside)
      document.addEventListener('touchstart', onOutside)
      document.addEventListener('keydown', onKey)
      window.addEventListener('scroll', onReposition, true)
      window.addEventListener('resize', onReposition)
      const host = rootRef.current?.closest('td, li') as HTMLElement | null
      const scroller = rootRef.current?.closest('.tp-table-scroll') as HTMLElement | null
      host?.classList.add('tp-row-actions-host-open')
      if (!createPortal) scroller?.classList.add('tp-table-scroll-actions-open')
      return () => {
        document.removeEventListener('mousedown', onOutside)
        document.removeEventListener('touchstart', onOutside)
        document.removeEventListener('keydown', onKey)
        window.removeEventListener('scroll', onReposition, true)
        window.removeEventListener('resize', onReposition)
        host?.classList.remove('tp-row-actions-host-open')
        scroller?.classList.remove('tp-table-scroll-actions-open')
      }
    }, [open])
    useIsomorphicLayoutEffect(() => {
      if (!open) {
        setPlacement('down')
        setMobileCardMenu(false)
        setMenuStyle(undefined)
        return
      }
      setMobileCardMenu(Boolean(rootRef.current?.closest('.tp-content[data-tp-w="xs"] .tp-table-frame[data-tp-cards]')))
      updateMenuPosition()
    }, [open])
    const direct = (props.direct ?? []).filter((action): action is RowAction => Boolean(action))
    const overflow = (props.overflow ?? []).filter((action): action is RowAction => Boolean(action))
    const explicitMobileOverflow = (props.mobileOverflow ?? []).filter((action): action is RowAction => Boolean(action))
    // 窄屏卡片里直出按钮会把标题和正文挤成多行；所有桌面快捷动作自动补进移动菜单，
    // 同时保留调用方显式声明的顺序与动作（缺陷列表已显式传入，不再重复）。
    const mobileOverflow = [
      ...explicitMobileOverflow,
      ...direct.filter(
        (action) =>
          !explicitMobileOverflow.includes(action) &&
          !overflow.includes(action) &&
          !explicitMobileOverflow.some((existing) => existing.key !== undefined && existing.key === action.key) &&
          !overflow.some((existing) => existing.key !== undefined && existing.key === action.key),
      ),
    ]
    const hasMenu = overflow.length > 0 || mobileOverflow.length > 0
    const renderMenuItem = (action: RowAction, key: string, mobileOnly: boolean): JSX.Element =>
      h(
        'button',
        {
          key,
          type: 'button',
          role: 'menuitem',
          className: [
            'tp-row-actions-item',
            action.danger ? 'tp-row-actions-item-danger' : '',
            mobileOnly ? 'tp-row-actions-mobile-only' : '',
          ]
            .filter(Boolean)
            .join(' '),
          disabled: action.disabled,
          title: action.title,
          onClick: () => {
            setOpen(false)
            action.onClick()
          },
        },
        action.label,
      )
    return h(
      'div',
      { className: 'tp-row-actions', ref: rootRef },
      direct.map((action, index) =>
        h(
          'button',
          {
            key: `direct-${index}`,
            type: 'button',
            className: `${action.danger ? 'tp-btn tp-btn-sm tp-btn-danger' : 'tp-btn tp-btn-sm'} tp-row-actions-direct`,
            disabled: action.disabled,
            title: action.title,
            onClick: action.onClick,
          },
          action.label,
        ),
      ),
      hasMenu
        ? h(
            'div',
            {
              className:
                overflow.length === 0 ? 'tp-row-actions-more tp-row-actions-more-mobile-only' : 'tp-row-actions-more',
              ref: moreRef,
            },
            h(
              'button',
              {
                type: 'button',
                className: open
                  ? 'tp-btn tp-btn-sm tp-row-actions-more-btn tp-row-actions-more-btn-open'
                  : 'tp-btn tp-btn-sm tp-row-actions-more-btn',
                'aria-haspopup': 'menu',
                'aria-expanded': open,
                title: '更多操作',
                onClick: () => setOpen((value) => !value),
              },
              '更多 ▾',
            ),
            open
              ? (() => {
                  const menuNode = h(
                    'div',
                    {
                      ref: menuRef,
                      role: 'menu',
                      className: [
                        'tp-row-actions-menu',
                        placement === 'up' ? 'tp-row-actions-menu-up' : '',
                        mobileCardMenu ? 'tp-row-actions-menu-mobile' : '',
                      ]
                        .filter(Boolean)
                        .join(' '),
                      style: menuStyle,
                    },
                    mobileOverflow.map((action, index) => renderMenuItem(action, `mobile-more-${index}`, true)),
                    overflow.map((action, index) => renderMenuItem(action, `more-${index}`, false)),
                  )
                  return createPortal && typeof document !== 'undefined'
                    ? createPortal(menuNode, document.body)
                    : menuNode
                })()
              : null,
          )
        : null,
    )
  }

  /** 组件层：DSH 原生弹窗风格下拉选择器（支持直接传入 <option> 子节点，完全替代原生 <select>）。 */
  function Select(props: {
    value?: string
    defaultValue?: string
    disabled?: boolean
    required?: boolean
    className?: string
    style?: React.CSSProperties
    id?: string
    'aria-label'?: string
    title?: string
    /** 选项较多时在弹层顶部提供搜索框；默认超过 8 项自动开启。 */
    searchable?: boolean
    onChange?: (event: React.ChangeEvent<HTMLSelectElement>) => void
    children?: React.ReactNode
  }): JSX.Element {
    const options = extractSelectOptions(React, props.children)
    const [open, setOpen] = useState(false)
    const [openUp, setOpenUp] = useState(false)
    const [menuPosition, setMenuPosition] = useState<React.CSSProperties | undefined>(undefined)
    const [query, setQuery] = useState('')
    const [focusIdx, setFocusIdx] = useState(-1)
    const wrapRef = React.useRef<HTMLDivElement | null>(null)
    const menuRef = React.useRef<HTMLDivElement | null>(null)
    const searchInputRef = React.useRef<HTMLInputElement | null>(null)
    const currentValue =
      props.value !== undefined
        ? String(props.value)
        : props.defaultValue !== undefined
          ? String(props.defaultValue)
          : ''
    const selected =
      options.find((opt) => opt.value === currentValue) ??
      (props.value === undefined && props.defaultValue === undefined ? options[0] : null) ??
      null

    const showSearch = props.searchable ?? options.length > 8
    const keyword = query.trim().toLowerCase()
    const visibleOptions =
      showSearch && keyword
        ? options.filter((opt) => (opt.label + ' ' + opt.value).toLowerCase().includes(keyword))
        : options
    const optionNodes: React.ReactNode[] = []
    visibleOptions.forEach((opt, idx) => {
      const previousGroup = idx > 0 ? visibleOptions[idx - 1]?.group : undefined
      if (opt.group && opt.group !== previousGroup) {
        optionNodes.push(
          h('div', { key: `group-${opt.group}-${idx}`, className: 'tp-select-group', role: 'presentation' }, opt.group),
        )
      }
      const isSelected = opt.value === currentValue
      const isFocused = idx === focusIdx
      optionNodes.push(
        h(
          'button',
          {
            key: `${opt.value}-${idx}`,
            type: 'button',
            role: 'option',
            'aria-selected': isSelected,
            disabled: opt.disabled,
            title: opt.disabled ? opt.label : undefined,
            className: `tp-select-option${isSelected ? ' tp-select-option-active' : ''}${isFocused ? ' tp-select-option-focused' : ''}`,
            onMouseEnter: () => setFocusIdx(idx),
            onClick: () => pick(opt),
          },
          h('span', { className: 'tp-ellipsis' }, opt.label),
          isSelected
            ? h(
                'svg',
                {
                  className: 'tp-select-check',
                  width: 14,
                  height: 14,
                  viewBox: '0 0 16 16',
                  fill: 'none',
                  'aria-hidden': 'true',
                },
                h('path', {
                  d: 'M3.5 8.5L6.5 11.5L12.5 5',
                  stroke: 'currentColor',
                  strokeWidth: 1.7,
                  strokeLinecap: 'round',
                  strokeLinejoin: 'round',
                }),
              )
            : null,
        ),
      )
    })

    const pick = (opt: SelectOptionItem): void => {
      if (opt.disabled) return
      setOpen(false)
      if (props.onChange) {
        props.onChange({
          target: { value: opt.value },
          currentTarget: { value: opt.value },
        } as unknown as React.ChangeEvent<HTMLSelectElement>)
      }
    }

    const updateMenuPosition = (): void => {
      if (!wrapRef.current || typeof window === 'undefined') return
      const rect = wrapRef.current.getBoundingClientRect()
      const spaceBelow = window.innerHeight - rect.bottom
      const spaceAbove = rect.top
      const nextOpenUp = spaceBelow < 240 && spaceAbove > spaceBelow
      const maxWidth = Math.min(window.innerWidth - 16, Math.max(340, rect.width))
      // 弹窗/抽屉的 body 常有 overflow:auto；把菜单改为 fixed 定位，避免被裁剪。
      // 页面或弹层滚动时重新贴合触发器；菜单自身滚动不触发重排。
      setMenuPosition({
        position: 'fixed',
        // 触发器靠近右缘时改为右对齐，保证菜单紧贴触发器正上/下方，而不是被整体左推。
        ...(rect.left + maxWidth > window.innerWidth - 8 && rect.right - maxWidth >= 8
          ? { left: 'auto', right: Math.max(8, window.innerWidth - rect.right) }
          : { left: Math.max(8, Math.min(rect.left, window.innerWidth - maxWidth - 8)) }),
        minWidth: rect.width,
        maxWidth,
        maxHeight: Math.min(280, Math.max(80, (nextOpenUp ? rect.top : spaceBelow) - 12)),
        ...(nextOpenUp
          ? { top: 'auto', bottom: window.innerHeight - rect.top + 6 }
          : { top: rect.bottom + 6, bottom: 'auto' }),
      })
      setOpenUp(nextOpenUp)
    }

    useEffect(() => {
      if (!open) return
      const onDocClick = (event: MouseEvent): void => {
        if (wrapRef.current && !wrapRef.current.contains(event.target as Node)) setOpen(false)
      }
      const onKey = (event: KeyboardEvent): void => {
        if (event.key === 'Escape') {
          setOpen(false)
          return
        }
        if (event.key === 'ArrowDown') {
          event.preventDefault()
          setFocusIdx((prev) => (visibleOptions.length === 0 ? -1 : (prev + 1) % visibleOptions.length))
          return
        }
        if (event.key === 'ArrowUp') {
          event.preventDefault()
          setFocusIdx((prev) =>
            visibleOptions.length === 0 ? -1 : (prev - 1 + visibleOptions.length) % visibleOptions.length,
          )
          return
        }
        if (event.key === 'Enter' && focusIdx >= 0 && visibleOptions[focusIdx]) {
          event.preventDefault()
          pick(visibleOptions[focusIdx])
        }
      }
      const onScrollOrResize = (event: Event): void => {
        if (event.type === 'scroll' && menuRef.current?.contains(event.target as Node)) return
        updateMenuPosition()
      }
      document.addEventListener('mousedown', onDocClick)
      document.addEventListener('keydown', onKey)
      window.addEventListener('scroll', onScrollOrResize, true)
      window.addEventListener('resize', onScrollOrResize)
      return () => {
        document.removeEventListener('mousedown', onDocClick)
        document.removeEventListener('keydown', onKey)
        window.removeEventListener('scroll', onScrollOrResize, true)
        window.removeEventListener('resize', onScrollOrResize)
      }
    }, [open, focusIdx, visibleOptions])

    useEffect(() => {
      if (!open || !showSearch) return
      searchInputRef.current?.focus({ preventScroll: true })
    }, [open, showSearch])

    useEffect(() => {
      if (!open || focusIdx < 0) return
      const menu = menuRef.current
      if (!menu) return
      const target = menu.querySelectorAll<HTMLElement>('[role="option"]')[focusIdx]
      target?.scrollIntoView({ block: 'nearest' })
    }, [open, focusIdx])

    const toggle = (): void => {
      if (props.disabled) return
      if (!open && wrapRef.current && typeof window !== 'undefined') {
        updateMenuPosition()
      }
      if (!open) {
        setQuery('')
        setFocusIdx(
          Math.max(
            0,
            options.findIndex((opt) => opt.value === currentValue),
          ),
        )
      }
      setOpen((prev) => !prev)
    }

    return h(
      'div',
      {
        ref: wrapRef,
        className: props.className ? `tp-select-wrap ${props.className}` : 'tp-select-wrap',
        style: props.style,
      },
      h(
        'button',
        {
          type: 'button',
          id: props.id,
          className: 'tp-select-trigger',
          disabled: props.disabled,
          title: props.title ?? selected?.label,
          'aria-label': props['aria-label'],
          'aria-haspopup': 'listbox',
          'aria-expanded': open,
          onClick: toggle,
        },
        h('span', { className: 'tp-select-label' }, selected ? selected.label : '请选择'),
        h(
          'svg',
          {
            className: 'tp-select-chevron',
            width: 14,
            height: 14,
            viewBox: '0 0 16 16',
            fill: 'none',
            'aria-hidden': 'true',
          },
          h('path', {
            d: 'M4.5 6.5L8 10L11.5 6.5',
            stroke: 'currentColor',
            strokeWidth: 1.5,
            strokeLinecap: 'round',
            strokeLinejoin: 'round',
          }),
        ),
      ),
      open
        ? h(
            'div',
            {
              ref: menuRef,
              className: `tp-select-menu${openUp ? ' tp-select-menu-up' : ''}`,
              role: 'listbox',
              style: menuPosition,
            },
            showSearch
              ? h(
                  'div',
                  { className: 'tp-select-search' },
                  h('input', {
                    ref: searchInputRef,
                    className: 'tp-input tp-select-search-input',
                    value: query,
                    placeholder: '搜索选项…',
                    'aria-label': '搜索选项',
                    onChange: (event: React.ChangeEvent<HTMLInputElement>) => {
                      setQuery(event.target.value)
                      setFocusIdx(0)
                    },
                  }),
                )
              : null,
            visibleOptions.length === 0 ? h('div', { className: 'tp-select-empty' }, '暂无匹配选项') : optionNodes,
          )
        : null,
    )
  }

  /** 组件层：分段选择（时间范围等），选项不超过 4 个时使用。 */
  function Seg<T extends string>(props: {
    value: T
    items: Array<{ value: T; label: string }>
    onChange: (value: T) => void
  }): JSX.Element {
    return h(
      'div',
      { className: 'tp-seg', role: 'tablist' },
      props.items.map((item) =>
        h(
          'button',
          {
            key: item.value,
            type: 'button',
            role: 'tab',
            'aria-selected': props.value === item.value,
            className: `tp-seg-item${props.value === item.value ? ' tp-seg-item-active' : ''}`,
            onClick: () => props.onChange(item.value),
          },
          item.label,
        ),
      ),
    )
  }

  /**
   * 筛选条：宽内容区直接平铺；xs 档收为「筛选」按钮 + 展开行，节省纵向空间。
   * 传入 onReset 且 activeCount > 0 时自动展示统一已选计数与一键「清空筛选」按钮。
   */
  function FilterBar(props: {
    activeCount?: number
    onReset?: () => void
    resetLabel?: string
    children?: React.ReactNode
  }): JSX.Element {
    const [open, setOpen] = useState(() => (props.activeCount ?? 0) > 0)
    // 以筛选条自身宽度判断是否收敛：内容区 679px 时控件已换行成两排，低于 640px 收进按钮。
    const [compact, setCompact] = useState(false)
    const barRef = React.useRef<HTMLDivElement | null>(null)
    useEffect(() => {
      const node = barRef.current
      if (!node) return undefined
      const apply = (width: number): void => setCompact(width < 640)
      apply(node.clientWidth)
      if (typeof ResizeObserver === 'undefined') return undefined
      const observer = new ResizeObserver((entries) => {
        const width = entries[0]?.contentRect.width
        if (typeof width === 'number') apply(width)
      })
      observer.observe(node)
      return () => observer.disconnect()
    }, [])
    const count = props.activeCount ?? 0
    const resetText = props.resetLabel ?? '清空筛选'
    return h(
      'div',
      {
        ref: barRef,
        className: `tp-filter-bar tp-filter-bar-collapsible${compact ? ' tp-filter-bar-compact' : ''}${open ? ' tp-filter-bar-open' : ''}`,
      },
      h(
        'div',
        { className: 'tp-filter-bar-head' },
        h(
          'button',
          {
            type: 'button',
            className: 'tp-filter-bar-toggle',
            'aria-expanded': open,
            onClick: () => setOpen((value) => !value),
          },
          count > 0 ? `筛选（${count}）` : '筛选',
          h('span', { className: 'tp-filter-bar-caret', 'aria-hidden': 'true' }, open ? '▴' : '▾'),
        ),
        compact && count > 0 && props.onReset
          ? h('button', { type: 'button', className: 'tp-filter-bar-reset', onClick: props.onReset }, resetText)
          : null,
      ),
      h(
        'div',
        { className: 'tp-filter-bar-body' },
        props.children,
        count > 0 && props.onReset
          ? h(
              'div',
              { className: 'tp-filter-bar-meta' },
              h('span', { className: 'tp-filter-bar-count' }, `已选 ${count} 项`),
              h('button', { type: 'button', className: 'tp-filter-bar-reset', onClick: props.onReset }, resetText),
            )
          : null,
      ),
    )
  }

  /** 弹层层级栈：Esc 与焦点陷阱只作用于最上层弹层（抽屉内再开模态框时不会连关两层）。 */
  const dialogStack: symbol[] = []

  const FOCUSABLE_SELECTOR =
    'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'

  function getFocusableElements(container: HTMLElement): HTMLElement[] {
    return Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
      (el) => el.getAttribute('aria-hidden') !== 'true' && (el.offsetParent !== null || el.getClientRects().length > 0),
    )
  }

  function applyBackgroundInert(dialogEl: HTMLElement): () => void {
    const restorers: Array<() => void> = []
    const mask = (dialogEl.closest('.tp-modal-mask, .tp-drawer-mask') as HTMLElement | null) ?? dialogEl
    let cur: HTMLElement | null = mask
    while (cur && cur !== document.body && cur.parentElement) {
      const parent: HTMLElement = cur.parentElement
      for (const child of Array.from(parent.children)) {
        const el = child as HTMLElement
        if (
          el === cur ||
          el.contains(mask) ||
          el.classList.contains('tp-modal-mask') ||
          el.classList.contains('tp-drawer-mask') ||
          el.classList.contains('tp-toast-host')
        ) {
          continue
        }
        const wasInert = Boolean((el as { inert?: boolean }).inert)
        if (!wasInert) {
          ;(el as { inert?: boolean }).inert = true
          restorers.push(() => {
            ;(el as { inert?: boolean }).inert = false
          })
        }
      }
      cur = parent
    }
    return () => {
      for (const restore of restorers) restore()
    }
  }

  /** 弹层关闭与焦点管理：打开时初始聚焦、Tab 焦点陷阱、背景 inert、Esc 关闭与关闭后焦点还原。 */
  function useDialogDismiss(onClose: () => void, containerRef?: React.RefObject<HTMLElement | null>): void {
    const closeRef = React.useRef(onClose)
    closeRef.current = onClose
    const idRef = React.useRef(Symbol('tp-dialog'))
    React.useEffect(() => {
      const id = idRef.current
      const previous = typeof document !== 'undefined' ? (document.activeElement as HTMLElement | null) : null
      dialogStack.push(id)
      const container = containerRef?.current ?? null
      const restoreInert = container ? applyBackgroundInert(container) : () => {}

      if (container) {
        const focusables = getFocusableElements(container)
        const preferred =
          focusables.find((el) => !el.classList.contains('tp-dialog-close')) ?? focusables[0] ?? container
        if (typeof preferred.focus === 'function') {
          preferred.focus({ preventScroll: true })
        }
      }

      const onKey = (event: KeyboardEvent): void => {
        if (dialogStack[dialogStack.length - 1] !== id) return
        if (event.key === 'Escape') {
          // 下拉选择器 / 操作菜单 / 变量补全弹层优先消费 Esc（其自身监听会收起弹层）。
          if (document.querySelector('.tp-select-menu, .tp-action-menu')) return
          if (document.querySelector('.tp-var-ac-pop')) return
          event.stopPropagation()
          closeRef.current()
          return
        }
        if (event.key === 'Tab' && container) {
          const focusables = getFocusableElements(container)
          if (focusables.length === 0) {
            event.preventDefault()
            container.focus({ preventScroll: true })
            return
          }
          const first = focusables[0]
          const last = focusables[focusables.length - 1]
          const active = document.activeElement as HTMLElement | null
          if (event.shiftKey) {
            if (!active || !container.contains(active) || active === first) {
              event.preventDefault()
              last.focus({ preventScroll: true })
            }
          } else if (!active || !container.contains(active) || active === last) {
            event.preventDefault()
            first.focus({ preventScroll: true })
          }
        }
      }
      document.addEventListener('keydown', onKey)
      return () => {
        document.removeEventListener('keydown', onKey)
        const index = dialogStack.indexOf(id)
        if (index >= 0) dialogStack.splice(index, 1)
        restoreInert()
        if (previous && typeof previous.focus === 'function' && document.contains(previous)) {
          previous.focus({ preventScroll: true })
        }
      }
    }, [])
  }

  /** 统一的右上角关闭按钮：32×32 图标按钮，抽屉与模态框共用。 */
  function DialogClose(props: { onClick: () => void }): JSX.Element {
    return h(
      'button',
      {
        type: 'button',
        className: 'tp-dialog-close',
        onClick: props.onClick,
        'aria-label': '关闭',
        title: '关闭',
      },
      h(
        'svg',
        { width: 15, height: 15, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': 'true' },
        h('path', { d: 'M4 4l8 8M12 4l-8 8', stroke: 'currentColor', strokeWidth: 1.5, strokeLinecap: 'round' }),
      ),
    )
  }

  /** 组件层：模态框（禁用遮罩点击误关，必须通过内部操作按钮或 Esc 关闭；dirty 为 true 时离开前弹窗确认）。 */
  function Modal(props: {
    title: string
    description?: string
    dirty?: boolean
    onClose: () => void
    footer?: React.ReactNode
    children?: React.ReactNode
    wide?: boolean
  }): JSX.Element {
    const dialogRef = React.useRef<HTMLDivElement | null>(null)
    const confirmingRef = React.useRef(false)
    const dirtyRef = React.useRef(Boolean(props.dirty))
    dirtyRef.current = Boolean(props.dirty)
    const onCloseRef = React.useRef(props.onClose)
    onCloseRef.current = props.onClose
    const requestClose = (): void => {
      if (!dirtyRef.current || !confirmDiscard) {
        onCloseRef.current()
        return
      }
      if (confirmingRef.current) return
      confirmingRef.current = true
      void confirmDiscard()
        .then((ok) => {
          confirmingRef.current = false
          if (ok) onCloseRef.current()
        })
        .catch(() => {
          confirmingRef.current = false
        })
    }
    useDialogDismiss(requestClose, dialogRef)
    const modalEl = h(
      'div',
      { className: 'tp-modal-mask' },
      h(
        'div',
        {
          ref: dialogRef,
          tabIndex: -1,
          className: `tp-modal${props.wide ? ' tp-modal-wide' : ''}`,
          role: 'dialog',
          'aria-modal': 'true',
          'aria-label': props.title,
          onClick: (event: React.MouseEvent) => event.stopPropagation(),
        },
        h(
          'div',
          { className: 'tp-modal-head' },
          h(
            'div',
            { className: 'tp-min-w-0' },
            h(
              'h3',
              { className: 'tp-modal-title' },
              props.title,
              props.dirty ? h('span', { className: 'tp-dirty-pill' }, '未保存') : null,
            ),
            props.description ? h('p', { className: 'tp-modal-desc' }, props.description) : null,
          ),
          h(DialogClose, { onClick: requestClose }),
        ),
        h('div', { className: 'tp-modal-body' }, props.children),
        props.footer ? h('div', { className: 'tp-modal-foot' }, props.footer) : null,
      ),
    )
    return createPortal && typeof document !== 'undefined' && document.body
      ? createPortal(modalEl, document.body)
      : modalEl
  }

  /** 右侧抽屉：fixed 遮罩 + 面板，支持关闭按钮 / ESC；查看详情类可传 backdropDismiss 开启点击遮罩关闭；dirty 为 true 时离开前弹窗确认。 */
  function Drawer(props: {
    title: string
    subtitle?: string
    wide?: boolean
    /** 用例节点流编排 / 执行结果抽屉：520px（与既有 wide 560px 区分）。 */
    flow?: boolean
    /** 允许点击遮罩关闭（仅用于只读查看详情抽屉；编辑/新建表单保持 false 防止误丢改动）。 */
    backdropDismiss?: boolean
    /** 表单是否存在未保存改动：为 true 时点击关闭或按 Esc 会二次确认，并展示「未保存」标识。 */
    dirty?: boolean
    headerExtra?: React.ReactNode
    /** 底部固定操作区：抽屉内容区独立滚动，操作区始终可见。 */
    footer?: React.ReactNode
    onClose: () => void
    children?: React.ReactNode
  }): JSX.Element {
    const dialogRef = React.useRef<HTMLElement | null>(null)
    const [linkCopied, setLinkCopied] = React.useState(false)
    const confirmingRef = React.useRef(false)
    const dirtyRef = React.useRef(Boolean(props.dirty))
    dirtyRef.current = Boolean(props.dirty)
    const onCloseRef = React.useRef(props.onClose)
    onCloseRef.current = props.onClose
    const requestClose = (): void => {
      if (!dirtyRef.current || !confirmDiscard) {
        onCloseRef.current()
        return
      }
      if (confirmingRef.current) return
      confirmingRef.current = true
      void confirmDiscard()
        .then((ok) => {
          confirmingRef.current = false
          if (ok) onCloseRef.current()
        })
        .catch(() => {
          confirmingRef.current = false
        })
    }
    useDialogDismiss(requestClose, dialogRef)
    // #178：测试通过 sessionStorage 注入详情抽屉渲染异常，验证模块级错误边界能够接管而不是白屏。
    if (typeof window !== 'undefined') {
      let crashTarget: string | null
      try {
        crashTarget = window.sessionStorage?.getItem('tp-crash') ?? null
      } catch {
        crashTarget = null
      }
      if (crashTarget === 'drawer') throw new Error('Simulated detail drawer crash')
    }
    const canBackdropDismiss = Boolean(props.backdropDismiss && !props.dirty)
    return h(
      'div',
      {
        className: canBackdropDismiss ? 'tp-drawer-mask tp-drawer-mask-dismissible' : 'tp-drawer-mask',
        onClick: canBackdropDismiss
          ? (event: React.MouseEvent) => {
              if (event.target === event.currentTarget) requestClose()
            }
          : undefined,
      },
      h(
        'aside',
        {
          ref: dialogRef,
          tabIndex: -1,
          className: `tp-drawer${props.wide ? ' tp-drawer-wide' : ''}${props.flow ? ' tp-drawer-flow' : ''}`,
          role: 'dialog',
          'aria-modal': 'true',
          'aria-label': props.title,
          onClick: (event: React.MouseEvent) => event.stopPropagation(),
        },
        h(
          'div',
          { className: 'tp-drawer-head' },
          h(
            'div',
            { className: 'tp-min-w-0' },
            h(
              'h3',
              { className: 'tp-drawer-title' },
              props.title,
              props.dirty ? h('span', { className: 'tp-dirty-pill' }, '未保存') : null,
            ),
            props.subtitle ? h('div', { className: 'tp-hint' }, props.subtitle) : null,
          ),
          h(
            'div',
            { className: 'tp-drawer-actions' },
            props.headerExtra ?? null,
            typeof window !== 'undefined' && parseHashRoute(window.location.hash)?.entityId
              ? h(
                  'button',
                  {
                    type: 'button',
                    className: 'tp-btn tp-btn-sm',
                    'data-testid': 'drawer-copy-page-link',
                    title: '复制当前详情直达链接',
                    onClick: () => {
                      const url = `${window.location.origin}${window.location.pathname}${window.location.hash}`
                      void copyText(url).then((ok) => {
                        if (!ok) return
                        setLinkCopied(true)
                        window.setTimeout(() => setLinkCopied(false), 1800)
                      })
                    },
                  },
                  linkCopied ? '已复制' : '复制链接',
                )
              : null,
            h(DialogClose, { onClick: requestClose }),
          ),
        ),
        h('div', { className: 'tp-drawer-body' }, props.children),
        props.footer ? h('div', { className: 'tp-drawer-foot' }, props.footer) : null,
      ),
    )
  }

  function DrawerSection(props: { title: string; children?: React.ReactNode }): JSX.Element {
    return h('div', { className: 'tp-drawer-section' }, h('h4', null, props.title), props.children)
  }

  function Kv(props: { label: string; children?: React.ReactNode }): JSX.Element {
    return h(React.Fragment, null, h('dt', null, props.label), h('dd', null, props.children))
  }

  /** 按钮锚定下拉菜单（点击外部或 Esc 关闭，支持键盘导航与贴底向上翻转）。 */
  function ActionMenu(props: {
    label: string
    items: Array<RowAction | null | undefined>
    size?: 'sm' | 'md'
    disabled?: boolean
  }): JSX.Element {
    const [open, setOpen] = React.useState(false)
    const [placement, setPlacement] = React.useState<'down' | 'up'>('down')
    const [alignLeft, setAlignLeft] = React.useState(false)
    const rootRef = React.useRef<HTMLDivElement | null>(null)
    const menuRef = React.useRef<HTMLDivElement | null>(null)
    const items = props.items.filter((x): x is RowAction => Boolean(x))
    React.useEffect(() => {
      if (!open) return undefined
      const onOutside = (event: MouseEvent | TouchEvent): void => {
        const root = rootRef.current
        if (root && event.target instanceof Node && !root.contains(event.target)) setOpen(false)
      }
      const onKey = (event: KeyboardEvent): void => {
        if (event.key === 'Escape') {
          setOpen(false)
          rootRef.current?.querySelector<HTMLButtonElement>(':scope > button')?.focus()
          return
        }
        const menu = menuRef.current
        if (!menu) return
        const nodes = Array.from(menu.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not([disabled])'))
        if (nodes.length === 0) return
        const idx = nodes.indexOf(document.activeElement as HTMLButtonElement)
        if (event.key === 'ArrowDown') {
          event.preventDefault()
          nodes[(idx + 1) % nodes.length]?.focus()
        } else if (event.key === 'ArrowUp') {
          event.preventDefault()
          nodes[(idx - 1 + nodes.length) % nodes.length]?.focus()
        } else if (event.key === 'Home') {
          event.preventDefault()
          nodes[0]?.focus()
        } else if (event.key === 'End') {
          event.preventDefault()
          nodes[nodes.length - 1]?.focus()
        }
      }
      document.addEventListener('mousedown', onOutside)
      document.addEventListener('touchstart', onOutside)
      document.addEventListener('keydown', onKey)
      return () => {
        document.removeEventListener('mousedown', onOutside)
        document.removeEventListener('touchstart', onOutside)
        document.removeEventListener('keydown', onKey)
      }
    }, [open])

    useIsomorphicLayoutEffect(() => {
      if (!open) {
        setPlacement('down')
        setAlignLeft(false)
        return
      }
      const root = rootRef.current
      const menu = menuRef.current
      if (!root || !menu || typeof window === 'undefined') return
      const rect = root.getBoundingClientRect()
      if (rect.bottom + 6 + menu.offsetHeight > window.innerHeight - 8 && rect.top - 8 - menu.offsetHeight > 8) {
        setPlacement('up')
      }
      // 当菜单默认右对齐（向左展开）会超出抽屉或视口左边缘时，自动改为左对齐向右展开
      const drawer = root.closest('.tp-drawer') as HTMLElement | null
      const leftBound = (drawer ? drawer.getBoundingClientRect().left : 0) + 8
      if (rect.right - menu.offsetWidth < leftBound) {
        setAlignLeft(true)
      }
    }, [open])

    return h(
      'div',
      { ref: rootRef, className: 'tp-action-menu-wrap' },
      h(
        Button,
        {
          size: props.size,
          disabled: props.disabled || items.length === 0,
          'aria-expanded': open,
          'aria-haspopup': 'menu',
          onClick: () => setOpen((v) => !v),
        },
        props.label,
        ' ▾',
      ),
      open
        ? h(
            'div',
            {
              ref: menuRef,
              className: placement === 'up' ? 'tp-action-menu tp-action-menu-up' : 'tp-action-menu',
              style: alignLeft ? { left: 0, right: 'auto' } : undefined,
              role: 'menu',
            },
            items.map((item, idx) =>
              h(
                'button',
                {
                  key: item.key ?? `menu-${idx}`,
                  type: 'button',
                  role: 'menuitem',
                  className: `tp-row-actions-item${item.danger ? ' tp-row-actions-item-danger' : ''}`,
                  disabled: item.disabled,
                  title: item.title,
                  onClick: () => {
                    setOpen(false)
                    item.onClick()
                  },
                },
                item.label,
              ),
            ),
          )
        : null,
    )
  }

  /** 上下文批量操作条：选中 ≥1 行后在表格上方浮出，0 选中时隐藏。 */
  function BatchBar(props: {
    selectedCount: number
    onClear: () => void
    children?: React.ReactNode
  }): JSX.Element | null {
    if (props.selectedCount <= 0) return null
    return h(
      'div',
      { className: 'tp-batch-bar', role: 'region', 'aria-label': '批量操作' },
      h('span', { className: 'tp-batch-count' }, `已选 ${props.selectedCount} 条`),
      h('div', { className: 'tp-batch-actions' }, props.children),
      h(Button, { size: 'sm', onClick: props.onClear }, '清空选择'),
    )
  }

  return {
    Button,
    RowActions,
    ActionMenu,
    BatchBar,
    Select,
    Seg,
    FilterBar,
    useDialogDismiss,
    DialogClose,
    Modal,
    Drawer,
    DrawerSection,
    Kv,
  }
}
