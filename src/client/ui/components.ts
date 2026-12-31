/** 跨模块通用基础 UI 控件（Empty / Pager / Field / InfoTip / PageHead / QuickStartGrid / CsvImportButton / Skeleton / ErrorBanner / ProgressRow）。 */
import type React from 'react'
import { toErrorMessage } from '../../shared/utils.js'
import { resolveErrorAction, STABLE_MODULES } from '../workbench-config.js'

export interface QuickStartCardDef {
  title: string
  tag?: string
  desc: string
  status?: string
  cta: string
  extraAction?: { label: string; onClick: () => void; disabled?: boolean }
  disabled?: boolean
  onClick: () => void
}

/** 仓库绝对路径对使用者是噪音：展示末两级并保留完整路径到 title。 */
export function shortRepoPath(value: string): string {
  const parts = String(value).split('/').filter(Boolean)
  return parts.length > 2 ? '…/' + parts.slice(-2).join('/') : value
}

/** JSON.stringify 的展示兜底：undefined / 循环引用不抛错。 */
export function jsonText(value: unknown): string {
  if (value === undefined) return 'undefined'
  try {
    const text = JSON.stringify(value)
    return text === undefined ? String(value) : text
  } catch {
    return String(value)
  }
}

/** 接口列表卡片行：请求方法色标（沿用现有色板），未知方法回退灰色。 */
export function methodClass(method: string): string {
  const value = method.toLowerCase()
  if (value === 'ws') return 'put'
  if (value === 'publish') return 'post'
  if (value === 'subscribe') return 'patch'
  return ['get', 'post', 'put', 'patch', 'delete'].includes(value) ? value : 'other'
}

/** 极简 CSV 解析：第一行为表头，每行输出一组 {{变量}}；支持引号包裹与 "" 转义。 */
function parseCsvRows(text: string): Array<Record<string, string>> {
  const content = text.replace(/^\uFEFF/, '')
  const rows: string[][] = []
  let row: string[] = []
  let field = ''
  let quoted = false
  for (let index = 0; index < content.length; index += 1) {
    const char = content[index]
    if (quoted) {
      if (char === '"') {
        if (content[index + 1] === '"') {
          field += '"'
          index += 1
        } else {
          quoted = false
        }
      } else {
        field += char
      }
    } else if (char === '"') {
      quoted = true
    } else if (char === ',') {
      row.push(field)
      field = ''
    } else if (char === '\n') {
      row.push(field)
      rows.push(row)
      row = []
      field = ''
    } else if (char !== '\r') {
      field += char
    }
  }
  row.push(field)
  rows.push(row)
  const useful = rows.filter((entry) => entry.some((cell) => cell.trim() !== ''))
  if (useful.length < 2) throw new Error('CSV 至少需要一行表头和一行数据')
  const headers = useful[0].map((cell, column) => cell.trim() || 'column_' + String(column + 1))
  return useful.slice(1).map((cells) => {
    const record: Record<string, string> = {}
    headers.forEach((header, column) => {
      record[header] = (cells[column] ?? '').trim()
    })
    return record
  })
}

export function createCommonComponents(deps: {
  React: typeof React
  h: typeof React.createElement
  useState: typeof React.useState
  Button: (props: {
    children?: React.ReactNode
    variant?: 'default' | 'primary' | 'danger'
    size?: 'sm' | 'md'
    disabled?: boolean
    title?: string
    type?: 'button' | 'submit'
    onClick?: () => void
  }) => JSX.Element
  Select: (props: {
    value?: string
    className?: string
    searchable?: boolean
    'aria-label'?: string
    onChange?: (event: React.ChangeEvent<HTMLSelectElement>) => void
    children?: React.ReactNode
  }) => JSX.Element
  navigateWorkbench: (moduleId: string, pageId: string) => void
}) {
  const { React, h, useState, Button, Select, navigateWorkbench } = deps

  /**
   * 空态统一载体：图标 + 标题 + 可选说明/CTA，几何对齐内置「自动化任务」空态。
   * CTA 规范见 DESIGNS.md「六、空状态与 CTA 规范」：
   * action 只放默认次级 Button / NavButton，页级唯一主操作留在 PageHead / 面板头。
   */
  function Empty(props: { text: string; hint?: string; action?: React.ReactNode }): JSX.Element {
    return h(
      'div',
      { className: 'tp-empty' },
      h(
        'div',
        { className: 'tp-empty-icon', 'aria-hidden': 'true' },
        h(
          'svg',
          { width: 44, height: 44, viewBox: '0 0 44 44', fill: 'none', xmlns: 'http://www.w3.org/2000/svg' },
          h('rect', { x: 9.5, y: 12.5, width: 25, height: 19, rx: 4, stroke: 'currentColor', strokeWidth: 1.4 }),
          h('path', { d: 'M14.5 20h15M14.5 25h9', stroke: 'currentColor', strokeWidth: 1.4, strokeLinecap: 'round' }),
          h('circle', { cx: 31, cy: 31, r: 7, fill: 'var(--tp-bg-base)', stroke: 'currentColor', strokeWidth: 1.4 }),
          h('path', { d: 'M31 27.5v3.6l2.6 1.6', stroke: 'currentColor', strokeWidth: 1.4, strokeLinecap: 'round' }),
        ),
      ),
      h('div', { className: 'tp-empty-title' }, props.text),
      props.hint ? h('div', { className: 'tp-empty-desc' }, props.hint) : null,
      props.action ? h('div', { className: 'tp-empty-action' }, props.action) : null,
    )
  }

  /** 全局每页条数（localStorage 记忆，所有分页共享）。 */
  const PAGE_SIZE_OPTIONS = [10, 20, 50]
  const PAGE_SIZE_KEY = 'testpilot.pageSize'
  const pageSizeListeners = new Set<() => void>()
  let globalPageSize = 20
  try {
    const saved = Number.parseInt(window.localStorage.getItem(PAGE_SIZE_KEY) ?? '', 10)
    if (PAGE_SIZE_OPTIONS.includes(saved)) globalPageSize = saved
  } catch {
    /* localStorage 不可用时使用默认值 */
  }
  function setGlobalPageSize(size: number): void {
    if (!PAGE_SIZE_OPTIONS.includes(size) || size === globalPageSize) return
    globalPageSize = size
    try {
      window.localStorage.setItem(PAGE_SIZE_KEY, String(size))
    } catch {
      /* 隐私模式或配额受限时 localStorage 写入失败，仅保留当前会话生效 */
    }
    pageSizeListeners.forEach((fn) => fn())
  }
  function usePageSize(): number {
    const [, force] = React.useReducer((n: number) => n + 1, 0)
    React.useEffect(() => {
      pageSizeListeners.add(force as () => void)
      return () => {
        pageSizeListeners.delete(force as () => void)
      }
    }, [])
    return globalPageSize
  }

  /** 长列表分页：每页条数取全局设置，筛选结果或每页条数变化时回到第 1 页。 */
  function usePaged<T>(
    items: T[],
    _legacyPageSize?: number,
  ): { page: number; setPage: (page: number) => void; items: T[]; pageCount: number } {
    const pageSize = usePageSize()
    const [page, setPage] = React.useState(1)
    const pageCount = Math.max(1, Math.ceil(items.length / pageSize))
    React.useEffect(() => {
      setPage((prev) => (prev > pageCount ? pageCount : prev))
    }, [pageCount])
    React.useEffect(() => {
      setPage(1)
    }, [items.length, pageSize])
    const safePage = Math.min(Math.max(1, page), pageCount)
    return { page: safePage, setPage, items: items.slice((safePage - 1) * pageSize, safePage * pageSize), pageCount }
  }

  /** 页码序列：始终含首尾页与当前页前后 1 页，其余以 null 表示省略号。 */
  function buildPageList(page: number, pageCount: number): Array<number | null> {
    if (pageCount <= 7) return Array.from({ length: pageCount }, (_, i) => i + 1)
    const set = new Set<number>([1, pageCount, page - 1, page, page + 1])
    if (page <= 3) [2, 3, 4].forEach((n) => set.add(n))
    if (page >= pageCount - 2) [pageCount - 3, pageCount - 2, pageCount - 1].forEach((n) => set.add(n))
    const nums = [...set].filter((n) => n >= 1 && n <= pageCount).sort((x, y) => x - y)
    const out: Array<number | null> = []
    nums.forEach((n, i) => {
      if (i > 0 && n - nums[i - 1]! > 1) out.push(null)
      out.push(n)
    })
    return out
  }

  function Pager(props: {
    page: number
    total: number
    pageSize?: number
    onPage: (page: number) => void
  }): JSX.Element | null {
    const globalSize = usePageSize()
    const pageSize = props.pageSize ?? globalSize
    const pageCount = Math.max(1, Math.ceil(props.total / pageSize))
    const [jumpInput, setJumpInput] = React.useState('')
    const pagerRef = React.useRef<HTMLDivElement | null>(null)
    React.useEffect(() => {
      const pager = pagerRef.current
      if (!pager || props.total <= PAGE_SIZE_OPTIONS[0]!) return undefined
      // Pager 紧跟在其表格之后渲染。按文档顺序寻找最近的可见表，把过滤后的完整行数
      // （含表头，ARIA 规范要求）暴露给读屏，而不是只报当前页的 DOM 行数。
      let table: HTMLTableElement | undefined
      for (const candidate of Array.from(document.querySelectorAll<HTMLTableElement>('table.tp-table'))) {
        if (candidate.offsetParent === null) continue
        if (candidate.compareDocumentPosition(pager) & Node.DOCUMENT_POSITION_FOLLOWING) table = candidate
      }
      if (!table) return undefined
      const headerRows = table.tHead?.rows.length ?? 0
      const rowCount = String(props.total + headerRows)
      table.setAttribute('data-tp-rowcount', 'pager')
      table.setAttribute('aria-rowcount', rowCount)
      return () => {
        if (!table?.isConnected || table.getAttribute('data-tp-rowcount') !== 'pager') return
        table.removeAttribute('data-tp-rowcount')
        table.setAttribute(
          'aria-rowcount',
          String((table.tHead?.rows.length ?? 0) + table.querySelectorAll('tbody tr').length),
        )
      }
    }, [props.page, props.total, pageSize])
    // 总数不超过最小档位时无需分页
    if (props.total <= PAGE_SIZE_OPTIONS[0]!) return null
    const page = Math.min(Math.max(1, props.page), pageCount)
    const submitJump = (): void => {
      const trimmed = jumpInput.trim()
      if (!trimmed) return
      const num = Number.parseInt(trimmed, 10)
      if (Number.isFinite(num) && num >= 1 && num <= pageCount) {
        props.onPage(num)
      }
      setJumpInput('')
    }
    return h(
      'div',
      { className: 'tp-pager', ref: pagerRef },
      h('span', { className: 'tp-pager-total' }, `共 ${props.total} 条`),
      h(
        'div',
        { className: 'tp-pager-nav' },
        h(
          'button',
          {
            type: 'button',
            className: 'tp-pager-btn',
            disabled: page <= 1,
            'aria-label': '上一页',
            onClick: () => props.onPage(page - 1),
          },
          '‹',
        ),
        ...buildPageList(page, pageCount).map((n, i) =>
          n === null
            ? h('span', { key: `e${i}`, className: 'tp-pager-ellipsis' }, '…')
            : h(
                'button',
                {
                  key: n,
                  type: 'button',
                  className: `tp-pager-btn${n === page ? ' tp-pager-btn-active' : ''}`,
                  'aria-current': n === page ? 'page' : undefined,
                  onClick: () => props.onPage(n),
                },
                String(n),
              ),
        ),
        h(
          'button',
          {
            type: 'button',
            className: 'tp-pager-btn',
            disabled: page >= pageCount,
            'aria-label': '下一页',
            onClick: () => props.onPage(page + 1),
          },
          '›',
        ),
      ),
      props.pageSize === undefined
        ? h(
            Select,
            {
              className: 'tp-pager-size-select',
              value: String(globalSize),
              searchable: false,
              'aria-label': '每页条数',
              onChange: (e: React.ChangeEvent<HTMLSelectElement>) => setGlobalPageSize(Number(e.target.value)),
            },
            PAGE_SIZE_OPTIONS.map((n) => h('option', { key: n, value: String(n) }, `${n} 条/页`)),
          )
        : null,
      pageCount > 7
        ? h(
            'form',
            {
              className: 'tp-pager-jump',
              onSubmit: (e: React.FormEvent) => {
                e.preventDefault()
                submitJump()
              },
            },
            h('span', null, '跳至'),
            h('input', {
              type: 'number',
              min: 1,
              max: pageCount,
              value: jumpInput,
              'aria-label': '跳转页码',
              onChange: (e: React.ChangeEvent<HTMLInputElement>) => setJumpInput(e.target.value),
              onBlur: submitJump,
            }),
            h('span', null, '页'),
          )
        : null,
    )
  }

  function Field(props: {
    label: string
    hint?: string
    error?: string | null
    children?: React.ReactNode
  }): JSX.Element {
    const errId = React.useId()
    const control =
      props.error && React.isValidElement(props.children)
        ? React.cloneElement(props.children as React.ReactElement<Record<string, unknown>>, {
            'aria-invalid': true,
            'aria-describedby': errId,
          })
        : props.children
    return h(
      'div',
      { className: 'tp-field' },
      h('label', null, props.label),
      control,
      props.error
        ? h('span', { id: errId, className: 'tp-field-err', role: 'alert' }, props.error)
        : props.hint
          ? h('span', { className: 'tp-hint' }, props.hint)
          : null,
    )
  }

  /** DSH 风格信息提示气泡（简洁文案 + i 图标，悬停展示详细说明）。 */
  function InfoTip(props: { text: string; label?: string }): JSX.Element {
    const tipId = React.useId()
    const placePop = (event: React.FocusEvent<HTMLSpanElement> | React.MouseEvent<HTMLSpanElement>): void => {
      const host = event.currentTarget
      const pop = host.lastElementChild as HTMLElement | null
      if (!pop || typeof window === 'undefined') return
      const hostRect = host.getBoundingClientRect()
      const popRect = pop.getBoundingClientRect()
      const maxLeft = Math.max(8, window.innerWidth - popRect.width - 8)
      const left = Math.min(Math.max(hostRect.left, 8), maxLeft)
      const below = hostRect.bottom + 8
      const top =
        below + popRect.height > window.innerHeight - 8 ? Math.max(8, hostRect.top - popRect.height - 8) : below
      pop.style.left = `${Math.round(left)}px`
      pop.style.top = `${Math.round(top)}px`
    }
    return h(
      'span',
      {
        className: 'tp-info-tip',
        tabIndex: 0,
        'aria-label': props.label ?? '详细说明',
        'aria-describedby': tipId,
        onMouseEnter: placePop,
        onFocus: placePop,
        onKeyDown: (event: React.KeyboardEvent<HTMLSpanElement>) => {
          if (event.key === 'Escape') {
            event.preventDefault()
            event.stopPropagation()
            event.currentTarget.blur()
          }
        },
      },
      h(
        'span',
        { className: 'tp-info-tip-btn', 'aria-hidden': 'true' },
        h(
          'svg',
          { width: 13, height: 13, viewBox: '0 0 16 16', fill: 'none' },
          h('circle', { cx: 8, cy: 8, r: 6.25, stroke: 'currentColor', strokeWidth: 1.3 }),
          h('path', { d: 'M8 7.2v3.6', stroke: 'currentColor', strokeWidth: 1.4, strokeLinecap: 'round' }),
          h('circle', { cx: 8, cy: 5.1, r: 0.85, fill: 'currentColor' }),
        ),
      ),
      h('span', { id: tipId, className: 'tp-info-tip-pop', role: 'tooltip' }, props.text),
    )
  }

  /** 平台内部跳转按钮：把新手从概览/只读页直接带到可操作页面。 */
  function NavButton(props: {
    children?: React.ReactNode
    moduleId: string
    pageId: string
    variant?: 'default' | 'primary'
    size?: 'sm' | 'md'
  }): JSX.Element {
    const variant = props.variant ?? 'default'
    const classes =
      'tp-btn' + (variant === 'primary' ? ' tp-btn-primary' : '') + (props.size === 'sm' ? ' tp-btn-sm' : '')
    return h(
      'button',
      { type: 'button', className: classes, onClick: () => navigateWorkbench(props.moduleId, props.pageId) },
      props.children ?? '打开',
    )
  }

  /** 只读页的下一步入口：把新手引到可以真正修改/执行数据的页面。 */
  function QuickLinks(props: {
    links: Array<{ label: string; moduleId: string; pageId: string }>
    hint?: string
  }): JSX.Element {
    return h(
      'div',
      { className: 'tp-quick-links' },
      props.hint ? h('span', { className: 'tp-hint' }, props.hint) : null,
      props.links.map((link) =>
        h(
          NavButton,
          { key: link.moduleId + ':' + link.pageId, moduleId: link.moduleId, pageId: link.pageId, size: 'sm' },
          link.label,
        ),
      ),
    )
  }

  /** 页面级头部：标题 + 实验性标签（已验收模块传 moduleId 或 experimental={false} 隐藏）+ 右侧快捷按钮组。 */
  function PageHead(props: {
    title: string
    subtitle?: string
    tooltip?: string
    actions?: React.ReactNode
    experimental?: boolean
    moduleId?: string
  }): JSX.Element {
    const showExp =
      props.experimental !== undefined ? props.experimental : !(props.moduleId && STABLE_MODULES.has(props.moduleId))
    return h(
      'div',
      { className: 'tp-content-head tp-page-head' },
      h(
        'div',
        { className: 'tp-page-head-text' },
        h(
          'h1',
          { className: 'tp-major-heading' },
          props.title,
          showExp ? h('span', { className: 'tp-exp-badge' }, '实验性') : null,
        ),
      ),
      props.actions ? h('div', { className: 'tp-page-actions' }, props.actions) : null,
    )
  }

  /** 通用快速开始步骤引导（卡片网格直接展示，顶部说明与各步骤介绍通过 InfoTip tooltip 呈现，不显示「推荐路径」文案）。 */
  function QuickStartGrid(props: {
    cards: QuickStartCardDef[]
    title?: string
    subtitle?: string
    defaultCollapsed?: boolean
    primaryFirst?: boolean
  }): JSX.Element {
    const [collapsed, setCollapsed] = useState(Boolean(props.defaultCollapsed))
    const touchedRef = React.useRef(false)
    React.useEffect(() => {
      if (!touchedRef.current && props.defaultCollapsed !== undefined) {
        setCollapsed(Boolean(props.defaultCollapsed))
      }
    }, [props.defaultCollapsed])
    const useThreeCols = props.cards.length === 3 || props.cards.length >= 5
    const heading = props.title && props.title !== '推荐路径' ? props.title : '新手指引'
    return h(
      'div',
      { className: 'tp-qs-box', 'aria-label': '快速开始引导' },
      h(
        'div',
        { className: 'tp-qs-box-head' },
        h('h3', { className: 'tp-qs-box-title' }, heading),
        h(
          'button',
          {
            type: 'button',
            className: 'tp-qs-box-toggle',
            'aria-expanded': !collapsed,
            onClick: () => {
              touchedRef.current = true
              setCollapsed((v) => !v)
            },
          },
          collapsed ? '展开' : '收起',
        ),
      ),
      !collapsed
        ? h(
            'div',
            { className: `tp-qs-steps-grid${useThreeCols ? ' tp-qs-steps-grid-3' : ''}`, role: 'list' },
            props.cards.map((card, idx) =>
              h(
                'div',
                {
                  key: idx,
                  className: `tp-qs-step-item${idx === 0 ? ' tp-qs-step-item-first' : ''}`,
                  role: 'listitem',
                },
                h(
                  'div',
                  { className: 'tp-qs-step-main' },
                  h('span', { className: 'tp-qs-step-badge' }, String(idx + 1)),
                  h(
                    'div',
                    { className: 'tp-qs-step-body' },
                    h(
                      'div',
                      { className: 'tp-qs-step-head' },
                      h('div', { className: 'tp-qs-step-title' }, card.title),
                      card.status ? h('span', { className: 'tp-qs-step-status' }, card.status) : null,
                    ),
                    card.desc ? h('div', { className: 'tp-qs-step-desc' }, card.desc) : null,
                    h(
                      'div',
                      { className: 'tp-qs-step-actions' },
                      idx === 0
                        ? h(
                            Button,
                            {
                              size: 'sm',
                              variant: props.primaryFirst === false ? 'default' : 'primary',
                              disabled: card.disabled,
                              onClick: card.onClick,
                            },
                            card.cta.replace(/\s*→$/, ''),
                          )
                        : h(
                            'button',
                            {
                              type: 'button',
                              className: 'tp-qs-step-link',
                              disabled: card.disabled,
                              onClick: card.onClick,
                            },
                            card.cta.replace(/\s*→$/, ''),
                          ),
                      card.extraAction
                        ? h(
                            'button',
                            {
                              type: 'button',
                              className: 'tp-qs-aux-link',
                              disabled: card.extraAction.disabled,
                              onClick: card.extraAction.onClick,
                            },
                            card.extraAction.label,
                          )
                        : null,
                    ),
                  ),
                ),
              ),
            ),
          )
        : null,
    )
  }

  /** 组件层：CSV 导入按钮（隐藏 file input，解析成数据行后交给调用方填充 JSON）。 */
  function CsvImportButton(props: {
    onRows: (rows: Array<Record<string, string>>) => void
    onError: (message: string | null) => void
    disabled?: boolean
  }): JSX.Element {
    return h(
      'label',
      { className: 'tp-btn tp-btn-sm tp-file-btn', title: '导入 CSV：第一行是表头，每行生成一组 {{变量}}' },
      '导入 CSV',
      h('input', {
        type: 'file',
        accept: '.csv,text/csv',
        disabled: props.disabled,
        className: 'tp-hidden',
        onChange: (event: React.ChangeEvent<HTMLInputElement>) => {
          const file = event.target.files?.[0]
          event.target.value = ''
          if (!file) return
          void file
            .text()
            .then((content) => {
              props.onRows(parseCsvRows(content))
              props.onError(null)
            })
            .catch((err: unknown) => props.onError(toErrorMessage(err)))
        },
      }),
    )
  }

  /** Shimmer 骨架屏：用于图表与面板加载态，避免显示空态时钟图标；保留屏幕阅读器「加载中…」文本。 */
  function Skeleton(props: { rows?: number; label?: string }): JSX.Element {
    const count = props.rows ?? 3
    const widths = ['68%', '92%', '54%', '82%']
    return h(
      'div',
      { className: 'tp-skeleton-wrap', role: 'status', 'aria-busy': 'true' },
      h('span', { className: 'tp-sr-only' }, props.label ?? '加载中…'),
      Array.from({ length: count }, (_, idx) =>
        h('div', { key: idx, className: 'tp-skeleton-bar', style: { width: widths[idx % widths.length] } }),
      ),
    )
  }

  function ErrorBanner({
    error,
    action,
    detail,
  }: {
    error: string | null
    action?: { label: string; moduleId: string; pageId: string } | null
    detail?: string | null
  }): JSX.Element | null {
    if (!error) return null
    const jump = action ?? resolveErrorAction(error)
    return h(
      'div',
      { className: `tp-alert-bar${jump ? ' tp-alert-actionable' : ''}`, role: 'alert' },
      h(
        'div',
        { className: 'tp-alert-main' },
        h(
          'svg',
          {
            className: 'tp-alert-ico',
            width: 16,
            height: 16,
            viewBox: '0 0 16 16',
            fill: 'none',
            'aria-hidden': 'true',
          },
          h('circle', { cx: 8, cy: 8, r: 6.5, stroke: 'currentColor', strokeWidth: 1.4 }),
          h('path', { d: 'M8 4.8v3.8', stroke: 'currentColor', strokeWidth: 1.5, strokeLinecap: 'round' }),
          h('circle', { cx: 8, cy: 11.2, r: 0.9, fill: 'currentColor' }),
        ),
        h('span', { className: 'tp-alert-text' }, error),
      ),
      detail
        ? h(
            'details',
            { className: 'tp-error-detail' },
            h('summary', null, '查看详情'),
            h('pre', { className: 'tp-error-detail-text' }, detail),
          )
        : null,
      jump
        ? h(
            'button',
            {
              type: 'button',
              className: 'tp-alert-jump',
              onClick: () => navigateWorkbench(jump.moduleId, jump.pageId),
            },
            `${jump.label} →`,
          )
        : null,
    )
  }

  function ProgressRow(props: { label: string; current: number; total: number }): JSX.Element {
    const percent = props.total > 0 ? Math.round((props.current / props.total) * 100) : 0
    return h(
      'div',
      { className: 'tp-progress-row' },
      h(
        'div',
        { className: 'tp-progress-label' },
        h('span', null, props.label),
        h('span', { className: 'tp-mono' }, `${props.current} / ${props.total}`),
      ),
      h(
        'div',
        { className: 'tp-progress' },
        h('div', { className: 'tp-progress-fill', style: { width: `${percent}%` } }),
      ),
    )
  }

  /** 实体关联引用：优先展示可读名称并附弱化编号，避免表格到处裸露原始 ID。 */
  function EntityRef(props: {
    id?: string | null
    name?: string | null
    fallback?: string
    onClick?: () => void
  }): JSX.Element {
    const id = (props.id ?? '').trim()
    const name = (props.name ?? '').trim()
    if (!id && !name) {
      return h('span', { className: 'tp-entity-ref-empty' }, props.fallback ?? '—')
    }
    const content = name
      ? h(
          React.Fragment,
          null,
          h('span', { className: 'tp-entity-ref-name' }, name),
          id ? h('span', { className: 'tp-entity-ref-id tp-mono' }, id) : null,
        )
      : h('span', { className: 'tp-mono' }, id)
    if (props.onClick) {
      return h(
        'button',
        {
          type: 'button',
          className: 'tp-entity-ref tp-entity-ref-link',
          title: name && id ? `${name}（${id}）` : name || id,
          onClick: props.onClick,
        },
        content,
      )
    }
    return h('span', { className: 'tp-entity-ref', title: name && id ? `${name}（${id}）` : name || id }, content)
  }

  /** 芯片式标签 / 引用条目输入器：支持回车或按钮添加、单个删除，避免分隔符拼接误吞字符。 */
  function TagInput(props: {
    value: string[]
    onChange: (next: string[]) => void
    placeholder?: string
    addLabel?: string
    allowComma?: boolean
    disabled?: boolean
  }): JSX.Element {
    const [draft, setDraft] = useState('')
    const commit = (raw: string): void => {
      const pieces = props.allowComma ? raw.split(/[,，]/) : [raw]
      const additions = pieces.map((s) => s.trim()).filter((s) => s.length > 0 && !props.value.includes(s))
      if (additions.length > 0) props.onChange([...props.value, ...additions])
      setDraft('')
    }
    return h(
      'div',
      { className: 'tp-tag-input' },
      props.value.length > 0
        ? h(
            'div',
            { className: 'tp-tag-input-list' },
            props.value.map((tag, idx) =>
              h(
                'span',
                { key: `${tag}-${idx}`, className: 'tp-tag-chip' },
                h('span', { className: 'tp-tag-chip-text', title: tag }, tag),
                h(
                  'button',
                  {
                    type: 'button',
                    className: 'tp-tag-chip-remove',
                    disabled: props.disabled,
                    'aria-label': `移除 ${tag}`,
                    onClick: () => props.onChange(props.value.filter((_, i) => i !== idx)),
                  },
                  '×',
                ),
              ),
            ),
          )
        : null,
      h(
        'div',
        { className: 'tp-tag-input-row' },
        h('input', {
          type: 'text',
          className: 'tp-input',
          value: draft,
          disabled: props.disabled,
          placeholder: props.placeholder ?? '输入后按回车添加',
          onChange: (event: React.ChangeEvent<HTMLInputElement>) => setDraft(event.target.value),
          onKeyDown: (event: React.KeyboardEvent<HTMLInputElement>) => {
            if (event.key === 'Enter') {
              event.preventDefault()
              commit(draft)
            }
          },
        }),
        h(
          'button',
          {
            type: 'button',
            className: 'tp-btn tp-btn-sm',
            disabled: props.disabled || !draft.trim(),
            onClick: () => commit(draft),
          },
          props.addLabel ?? '添加',
        ),
      ),
    )
  }

  return {
    Empty,
    usePaged,
    Pager,
    Field,
    InfoTip,
    NavButton,
    QuickLinks,
    PageHead,
    QuickStartGrid,
    CsvImportButton,
    Skeleton,
    ErrorBanner,
    ProgressRow,
    EntityRef,
    TagInput,
  }
}
