/**
 * dsh-testpilot 基础 UI 组件库：
 * QaButton / QaRowActions / QaSelect / QaSeg / QaFilterBar / QaModal / Drawer / DrawerSection / Kv。
 */
import type React from 'react'

export interface QaRowAction {
  key?: string
  label: React.ReactNode
  onClick: () => void
  disabled?: boolean
  title?: string
  danger?: boolean
}

interface QaSelectOptionItem {
  value: string
  label: string
  disabled?: boolean
}

function extractSelectOptions(React: typeof import('react'), children: React.ReactNode): QaSelectOptionItem[] {
  const list: QaSelectOptionItem[] = []
  const walk = (node: React.ReactNode): void => {
    React.Children.forEach(node, (child) => {
      if (child === null || child === undefined || typeof child === 'boolean') return
      if (Array.isArray(child)) {
        walk(child)
        return
      }
      if (React.isValidElement(child)) {
        if (child.type === 'option') {
          const p = child.props as { value?: string | number; disabled?: boolean; children?: React.ReactNode }
          const rawLabel = Array.isArray(p.children) ? p.children.join('') : String(p.children ?? '')
          const val = p.value !== undefined ? String(p.value) : rawLabel
          list.push({ value: val, label: rawLabel, disabled: Boolean(p.disabled) })
        } else if ((child.props as { children?: React.ReactNode })?.children !== undefined) {
          walk((child.props as { children?: React.ReactNode }).children)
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
  inferButtonIcon: (children: React.ReactNode) => React.ReactNode
}) {
  const { React, h, useState, useEffect, useIsomorphicLayoutEffect, inferButtonIcon } = deps

  function QaButton(props: {
    children?: React.ReactNode
    variant?: 'primary' | 'default' | 'danger'
    size?: 'sm' | 'md'
    disabled?: boolean
    onClick?: () => void
    type?: 'button' | 'submit'
    title?: string
  }): JSX.Element {
    const cls = ['qa-btn', props.variant === 'primary' ? 'qa-btn-primary' : '', props.variant === 'danger' ? 'qa-btn-danger' : '', props.size === 'sm' ? 'qa-btn-sm' : '']
      .filter(Boolean)
      .join(' ')
    const icon = inferButtonIcon(props.children)
    return h('button', { type: props.type ?? 'button', className: cls, disabled: props.disabled, title: props.title, onClick: props.onClick }, icon, props.children)
  }

  /** 行操作按钮组：direct 直接展示，overflow 收入「更多」菜单；菜单支持点击外部与 Esc 关闭。 */
  function QaRowActions(props: { direct?: Array<QaRowAction | null | undefined>; overflow?: Array<QaRowAction | null | undefined> }): JSX.Element {
    const [open, setOpen] = React.useState(false)
    const [placement, setPlacement] = React.useState<'down' | 'up'>('down')
    const rootRef = React.useRef<HTMLDivElement | null>(null)
    const moreRef = React.useRef<HTMLDivElement | null>(null)
    React.useEffect(() => {
      if (!open) return undefined
      const onOutside = (event: MouseEvent | TouchEvent): void => {
        const root = rootRef.current
        if (root && event.target instanceof Node && !root.contains(event.target)) setOpen(false)
      }
      const onKey = (event: KeyboardEvent): void => {
        if (event.key === 'Escape') setOpen(false)
      }
      document.addEventListener('mousedown', onOutside)
      document.addEventListener('touchstart', onOutside)
      document.addEventListener('keydown', onKey)
      // 菜单打开时抬高所在单元格的层级，避免被相邻行的吸附操作列遮挡。
      const host = rootRef.current?.closest('td, li') as HTMLElement | null
      // 表格行数少时滚动容器高度不足，菜单会被 overflow 裁切；打开期间临时放开滚动容器。
      const scroller = rootRef.current?.closest('.qa-table-scroll') as HTMLElement | null
      host?.classList.add('qa-row-actions-host-open')
      scroller?.classList.add('qa-table-scroll-actions-open')
      return () => {
        document.removeEventListener('mousedown', onOutside)
        document.removeEventListener('touchstart', onOutside)
        document.removeEventListener('keydown', onKey)
        host?.classList.remove('qa-row-actions-host-open')
        scroller?.classList.remove('qa-table-scroll-actions-open')
      }
    }, [open])
    // 靠近滚动容器底部时向上展开，避免菜单被裁切。
    useIsomorphicLayoutEffect(() => {
      if (!open) {
        setPlacement('down')
        return
      }
      const wrap = moreRef.current
      const menu = wrap?.querySelector('.qa-row-actions-menu') as HTMLElement | null
      if (!wrap || !menu) return
      const rect = wrap.getBoundingClientRect()
      const scroller = wrap.closest('.qa-table-scroll') as HTMLElement | null
      const boundary = (scroller ? scroller.getBoundingClientRect().bottom : window.innerHeight) - 8
      if (rect.bottom + 6 + menu.offsetHeight > boundary && rect.top - 8 - menu.offsetHeight > 8) setPlacement('up')
    }, [open])
    const direct = (props.direct ?? []).filter((action): action is QaRowAction => Boolean(action))
    const overflow = (props.overflow ?? []).filter((action): action is QaRowAction => Boolean(action))
    return h(
      'div',
      { className: 'qa-row-actions', ref: rootRef },
      direct.map((action, index) =>
        h('button', { key: `direct-${index}`, type: 'button', className: action.danger ? 'qa-btn qa-btn-danger' : 'qa-btn', disabled: action.disabled, title: action.title, onClick: action.onClick }, action.label),
      ),
      overflow.length > 0
        ? h(
            'div',
            { className: 'qa-row-actions-more', ref: moreRef },
            h(
              'button',
              {
                type: 'button',
                className: open ? 'qa-btn qa-row-actions-more-btn qa-row-actions-more-btn-open' : 'qa-btn qa-row-actions-more-btn',
                'aria-haspopup': 'menu',
                'aria-expanded': open,
                title: '更多操作',
                onClick: () => setOpen((value) => !value),
              },
              '更多 ▾',
            ),
            open
              ? h(
                  'div',
                  { role: 'menu', className: placement === 'up' ? 'qa-row-actions-menu qa-row-actions-menu-up' : 'qa-row-actions-menu' },
                  overflow.map((action, index) =>
                    h(
                      'button',
                      {
                        key: `more-${index}`,
                        type: 'button',
                        role: 'menuitem',
                        className: action.danger ? 'qa-row-actions-item qa-row-actions-item-danger' : 'qa-row-actions-item',
                        disabled: action.disabled,
                        title: action.title,
                        onClick: () => {
                          setOpen(false)
                          action.onClick()
                        },
                      },
                      action.label,
                    ),
                  ),
                )
              : null,
          )
        : null,
    )
  }

  /** 组件层：DSH 原生弹窗风格下拉选择器（支持直接传入 <option> 子节点，完全替代原生 <select>）。 */
  function QaSelect(props: {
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
    const [query, setQuery] = useState('')
    const [focusIdx, setFocusIdx] = useState(-1)
    const wrapRef = React.useRef<HTMLDivElement | null>(null)
    const currentValue = props.value !== undefined ? String(props.value) : props.defaultValue !== undefined ? String(props.defaultValue) : ''
    const selected =
      options.find((opt) => opt.value === currentValue) ??
      (props.value === undefined && props.defaultValue === undefined ? options[0] : null) ??
      null

    const showSearch = props.searchable ?? options.length > 8
    const keyword = query.trim().toLowerCase()
    const visibleOptions =
      showSearch && keyword ? options.filter((opt) => (opt.label + ' ' + opt.value).toLowerCase().includes(keyword)) : options

    const pick = (opt: QaSelectOptionItem): void => {
      if (opt.disabled) return
      setOpen(false)
      if (props.onChange) {
        props.onChange({
          target: { value: opt.value },
          currentTarget: { value: opt.value },
        } as unknown as React.ChangeEvent<HTMLSelectElement>)
      }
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
          setFocusIdx((prev) => (visibleOptions.length === 0 ? -1 : (prev - 1 + visibleOptions.length) % visibleOptions.length))
          return
        }
        if (event.key === 'Enter' && focusIdx >= 0 && visibleOptions[focusIdx]) {
          event.preventDefault()
          pick(visibleOptions[focusIdx])
        }
      }
      document.addEventListener('mousedown', onDocClick)
      document.addEventListener('keydown', onKey)
      return () => {
        document.removeEventListener('mousedown', onDocClick)
        document.removeEventListener('keydown', onKey)
      }
    }, [open, focusIdx, visibleOptions])

    const toggle = (): void => {
      if (props.disabled) return
      if (!open && wrapRef.current && typeof window !== 'undefined') {
        const rect = wrapRef.current.getBoundingClientRect()
        setOpenUp(window.innerHeight - rect.bottom < 220 && rect.top > 220)
      }
      if (!open) {
        setQuery('')
        setFocusIdx(Math.max(0, options.findIndex((opt) => opt.value === currentValue)))
      }
      setOpen((prev) => !prev)
    }

    return h(
      'div',
      { ref: wrapRef, className: props.className ? `qa-select-wrap ${props.className}` : 'qa-select-wrap', style: props.style },
      h(
        'button',
        {
          type: 'button',
          id: props.id,
          className: 'qa-select-trigger',
          disabled: props.disabled,
          title: props.title ?? selected?.label,
          'aria-label': props['aria-label'],
          'aria-haspopup': 'listbox',
          'aria-expanded': open,
          onClick: toggle,
        },
        h('span', { className: 'qa-select-label' }, selected ? selected.label : '请选择'),
        h(
          'svg',
          { className: 'qa-select-chevron', width: 14, height: 14, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': 'true' },
          h('path', { d: 'M4.5 6.5L8 10L11.5 6.5', stroke: 'currentColor', strokeWidth: 1.5, strokeLinecap: 'round', strokeLinejoin: 'round' }),
        ),
      ),
      open
        ? h(
            'div',
            { className: `qa-select-menu${openUp ? ' qa-select-menu-up' : ''}`, role: 'listbox' },
            showSearch
              ? h(
                  'div',
                  { className: 'qa-select-search' },
                  h('input', {
                    className: 'qa-input qa-select-search-input',
                    value: query,
                    placeholder: '搜索选项…',
                    'aria-label': '搜索选项',
                    onChange: (event: React.ChangeEvent<HTMLInputElement>) => setQuery(event.target.value),
                  }),
                )
              : null,
            visibleOptions.length === 0
              ? h('div', { className: 'qa-select-empty' }, '没有匹配的选项')
              : visibleOptions.map((opt, idx) => {
              const isSelected = opt.value === currentValue
              const isFocused = idx === focusIdx
              return h(
                'button',
                {
                  key: `${opt.value}-${idx}`,
                  type: 'button',
                  role: 'option',
                  'aria-selected': isSelected,
                  disabled: opt.disabled,
                  className: `qa-select-option${isSelected ? ' qa-select-option-active' : ''}${isFocused ? ' qa-select-option-focused' : ''}`,
                  onMouseEnter: () => setFocusIdx(idx),
                  onClick: () => pick(opt),
                },
                h('span', { className: 'qa-ellipsis' }, opt.label),
                isSelected
                  ? h(
                      'svg',
                      { className: 'qa-select-check', width: 14, height: 14, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': 'true' },
                      h('path', { d: 'M3.5 8.5L6.5 11.5L12.5 5', stroke: 'currentColor', strokeWidth: 1.7, strokeLinecap: 'round', strokeLinejoin: 'round' }),
                    )
                  : null,
              )
            }),
          )
        : null,
    )
  }

  /** 组件层：分段选择（时间范围等），选项不超过 4 个时使用。 */
  function QaSeg<T extends string>(props: { value: T; items: Array<{ value: T; label: string }>; onChange: (value: T) => void }): JSX.Element {
    return h(
      'div',
      { className: 'qa-seg', role: 'tablist' },
      props.items.map((item) =>
        h(
          'button',
          {
            key: item.value,
            type: 'button',
            role: 'tab',
            'aria-selected': props.value === item.value,
            className: `qa-seg-item${props.value === item.value ? ' qa-seg-item-active' : ''}`,
            onClick: () => props.onChange(item.value),
          },
          item.label,
        ),
      ),
    )
  }

  /**
   * 筛选条：宽内容区直接平铺；xs 档收为「筛选」按钮 + 展开行，节省纵向空间。
   * 展开状态只影响呈现，筛选控件的状态仍由页面自己持有，避免重复挂载控件。
   */
  function QaFilterBar(props: { activeCount?: number; children?: React.ReactNode }): JSX.Element {
    const [open, setOpen] = useState(false)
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
    return h(
      'div',
      {
        ref: barRef,
        className: `qa-filter-bar qa-filter-bar-collapsible${compact ? ' qa-filter-bar-compact' : ''}${open ? ' qa-filter-bar-open' : ''}`,
      },
      h(
        'button',
        {
          type: 'button',
          className: 'qa-filter-bar-toggle',
          'aria-expanded': open,
          onClick: () => setOpen((value) => !value),
        },
        count > 0 ? `筛选（${count}）` : '筛选',
        h('span', { className: 'qa-filter-bar-caret', 'aria-hidden': 'true' }, open ? '▴' : '▾'),
      ),
      h('div', { className: 'qa-filter-bar-body' }, props.children),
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
    const mask = (dialogEl.closest('.qa-modal-mask, .qa-drawer-mask') as HTMLElement | null) ?? dialogEl
    let cur: HTMLElement | null = mask
    while (cur && cur !== document.body && cur.parentElement) {
      const parent: HTMLElement = cur.parentElement
      for (const child of Array.from(parent.children)) {
        const el = child as HTMLElement
        if (
          el === cur ||
          el.contains(mask) ||
          el.classList.contains('qa-modal-mask') ||
          el.classList.contains('qa-drawer-mask') ||
          el.classList.contains('qa-toast')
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
    const idRef = React.useRef(Symbol('qa-dialog'))
    React.useEffect(() => {
      const id = idRef.current
      const previous = typeof document !== 'undefined' ? (document.activeElement as HTMLElement | null) : null
      dialogStack.push(id)
      const container = containerRef?.current ?? null
      const restoreInert = container ? applyBackgroundInert(container) : () => {}

      if (container) {
        const focusables = getFocusableElements(container)
        const preferred = focusables.find((el) => !el.classList.contains('qa-dialog-close')) ?? focusables[0] ?? container
        if (typeof preferred.focus === 'function') {
          preferred.focus({ preventScroll: true })
        }
      }

      const onKey = (event: KeyboardEvent): void => {
        if (dialogStack[dialogStack.length - 1] !== id) return
        if (event.key === 'Escape') {
          // 下拉选择器弹层优先消费 Esc（其自身监听会收起弹层）。
          if (document.querySelector('.qa-select-menu')) return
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
        className: 'qa-dialog-close',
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

  /** 组件层：模态框（禁用遮罩点击误关，必须通过内部操作按钮或 Esc 关闭）。 */
  function QaModal(props: { title: string; description?: string; onClose: () => void; footer?: React.ReactNode; children?: React.ReactNode; wide?: boolean }): JSX.Element {
    const dialogRef = React.useRef<HTMLDivElement | null>(null)
    useDialogDismiss(props.onClose, dialogRef)
    return h(
      'div',
      { className: 'qa-modal-mask' },
      h(
        'div',
        {
          ref: dialogRef,
          tabIndex: -1,
          className: `qa-modal${props.wide ? ' qa-modal-wide' : ''}`,
          role: 'dialog',
          'aria-modal': 'true',
          'aria-label': props.title,
          onClick: (event: React.MouseEvent) => event.stopPropagation(),
        },
        h(
          'div',
          { className: 'qa-modal-head' },
          h(
            'div',
            { style: { minWidth: 0 } },
            h('h3', { className: 'qa-modal-title' }, props.title),
            props.description ? h('p', { className: 'qa-modal-desc' }, props.description) : null,
          ),
          h(DialogClose, { onClick: props.onClose }),
        ),
        h('div', { className: 'qa-modal-body' }, props.children),
        props.footer ? h('div', { className: 'qa-modal-foot' }, props.footer) : null,
      ),
    )
  }

  /** 右侧抽屉：fixed 遮罩 + 面板，支持关闭按钮 / ESC（禁用遮罩点击误关）。 */
  function Drawer(props: {
    title: string
    subtitle?: string
    wide?: boolean
    /** 用例节点流编排 / 执行结果抽屉：520px（与既有 wide 560px 区分）。 */
    flow?: boolean
    headerExtra?: React.ReactNode
    /** 底部固定操作区：抽屉内容区独立滚动，操作区始终可见。 */
    footer?: React.ReactNode
    onClose: () => void
    children?: React.ReactNode
  }): JSX.Element {
    const dialogRef = React.useRef<HTMLElement | null>(null)
    useDialogDismiss(props.onClose, dialogRef)
    return h(
      'div',
      { className: 'qa-drawer-mask' },
      h(
        'aside',
        {
          ref: dialogRef,
          tabIndex: -1,
          className: `qa-drawer${props.wide ? ' qa-drawer-wide' : ''}${props.flow ? ' qa-drawer-flow' : ''}`,
          role: 'dialog',
          'aria-modal': 'true',
          'aria-label': props.title,
          onClick: (event: React.MouseEvent) => event.stopPropagation(),
        },
        h(
          'div',
          { className: 'qa-drawer-head' },
          h(
            'div',
            { style: { minWidth: 0 } },
            h('h3', { className: 'qa-drawer-title' }, props.title),
            props.subtitle ? h('div', { className: 'qa-hint' }, props.subtitle) : null,
          ),
          h('div', { className: 'qa-drawer-actions' }, props.headerExtra ?? null, h(DialogClose, { onClick: props.onClose })),
        ),
        h('div', { className: 'qa-drawer-body' }, props.children),
        props.footer ? h('div', { className: 'qa-drawer-foot' }, props.footer) : null,
      ),
    )
  }

  function DrawerSection(props: { title: string; children?: React.ReactNode }): JSX.Element {
    return h('div', { className: 'qa-drawer-section' }, h('h4', null, props.title), props.children)
  }

  function Kv(props: { label: string; children?: React.ReactNode }): JSX.Element {
    return h(React.Fragment, null, h('dt', null, props.label), h('dd', null, props.children))
  }

  /** 按钮锚定下拉菜单（无遮罩，Esc 或内部操作关闭，用于「导出」/「更多」合并菜单）。 */
  function QaActionMenu(props: {
    label: string
    items: Array<QaRowAction | null | undefined>
    size?: 'sm' | 'md'
    disabled?: boolean
  }): JSX.Element {
    const [open, setOpen] = React.useState(false)
    const rootRef = React.useRef<HTMLDivElement | null>(null)
    const items = props.items.filter((x): x is QaRowAction => Boolean(x))
    React.useEffect(() => {
      if (!open) return undefined
      const onKey = (event: KeyboardEvent): void => {
        if (event.key === 'Escape') setOpen(false)
      }
      document.addEventListener('keydown', onKey)
      return () => document.removeEventListener('keydown', onKey)
    }, [open])

    return h(
      'div',
      { ref: rootRef, className: 'qa-action-menu-wrap' },
      h(
        QaButton,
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
            { className: 'qa-action-menu', role: 'menu' },
            items.map((item) =>
              h(
                'button',
                {
                  key: item.key,
                  type: 'button',
                  role: 'menuitem',
                  className: `qa-row-actions-menu-item${item.danger ? ' qa-row-actions-menu-item-danger' : ''}`,
                  disabled: item.disabled,
                  onClick: () => {
                    setOpen(false)
                    item.onClick()
                  },
                },
                item.label,
              ),
            ),
            h(
              'button',
              {
                type: 'button',
                role: 'menuitem',
                className: 'qa-row-actions-menu-item',
                onClick: () => setOpen(false),
              },
              '关闭菜单',
            ),
          )
        : null,
    )
  }

  /** 上下文批量操作条：选中 ≥1 行后在表格上方浮出，0 选中时隐藏。 */
  function QaBatchBar(props: {
    selectedCount: number
    onClear: () => void
    children?: React.ReactNode
  }): JSX.Element | null {
    if (props.selectedCount <= 0) return null
    return h(
      'div',
      { className: 'qa-batch-bar', role: 'region', 'aria-label': '批量操作' },
      h('span', { className: 'qa-batch-count' }, `已选 ${props.selectedCount} 条`),
      h('div', { className: 'qa-batch-actions' }, props.children),
      h(QaButton, { size: 'sm', onClick: props.onClear }, '清空选择'),
    )
  }

  return {
    QaButton,
    QaRowActions,
    QaActionMenu,
    QaBatchBar,
    QaSelect,
    QaSeg,
    QaFilterBar,
    useDialogDismiss,
    DialogClose,
    QaModal,
    Drawer,
    DrawerSection,
    Kv,
  }
}
