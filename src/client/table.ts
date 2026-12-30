/**
 * 宽表格外框（TableFrame）：首列吸附、低优先级列折叠、语义列收缩与操作列吸附。
 *
 * 两套用法：
 * 1. 声明式列定义（推荐）：`h(TableFrame, { className: 'tp-table', columns }, h('tbody', ...))`
 *    组件负责渲染 table / colgroup / thead，列优先级在 columns 上声明，无需 data-* 属性。
 * 2. 既有写法兼容：h 工厂仍会把 className 含 tp-table 的 table 自动包进外框，
 *    此时用表格属性 data-tp-no-fold / data-optional-cols 或表头关键词兜底决定折叠列。
 *
 * 折叠规则：
 * - 外框宽度 < TABLE_FOLD_MAX_WIDTH 才折叠，并提供「显示全部列 / 精简低优先级列」切换；
 * - 显式声明优先；未声明时，仅对列数 ≥ TABLE_HEURISTIC_MIN_COLUMNS 的宽表按关键词兜底；
 * - 末列表头包含「操作」时整列吸附右侧；状态/优先级一类的语义列按内容收缩为单行。
 */
import type React from 'react'

export interface SortState {
  key: string
  dir: 'asc' | 'desc'
}

export interface TableColumn {
  label: string
  /** 可选自定义表头节点（例如全选复选框），未传时默认渲染 label。 */
  header?: React.ReactNode
  /** 列宽（百分比或像素字符串），仅在 columns 声明式模式下渲染 colgroup 时生效。 */
  width?: string
  /** 窄屏可折叠的辅助列。 */
  optional?: boolean
  /** 语义列（状态、优先级等）按内容收缩为单行；不传时按表头关键词自动判断。 */
  compact?: boolean
  /** 窄屏卡片优先级：primary 主标题 / secondary 副字段 / badge 状态徽标 / hidden 折叠。 */
  narrow?: 'primary' | 'secondary' | 'badge' | 'hidden'
  /** 是否可排序及服务端排序字段键。 */
  sortable?: boolean
  sortKey?: string
  align?: 'left' | 'center' | 'right'
}

export interface TableFrameProps {
  /** 整表不折叠：每列都参与决策时使用。 */
  noFold?: boolean
  /** 兼容写法：逗号分隔的可折叠列表头。 */
  optionalCols?: string
  /** 声明式列定义；提供时由外框渲染 colgroup 与 thead，children 只需给 tbody。 */
  columns?: TableColumn[]
  /** 窄屏形态策略：auto（默认，≥5 列或含操作列变卡片）/ cards（<640px 强制卡片）/ table（始终保持横向滚动表格）。 */
  narrowMode?: 'auto' | 'cards' | 'table'
  /** 当前排序状态与变更回调（#177）。 */
  sort?: SortState | null
  onSortChange?: (next: SortState | null) => void
  className?: string
  /** 页面内唯一标识；提供后「显示全部列」偏好按该标识保存，避免同前缀表互相覆盖。 */
  tableId?: string
  children?: React.ReactNode
}

const TABLE_OPTIONAL_HEADERS = ['更新时间', '最近更新', '更新于', '创建时间', '备注']
const TABLE_COMPACT_HEADERS = ['状态', '优先级', '严重级', '结果', '结论', '耗时', '次数', '可用', '覆盖']
const TABLE_HEURISTIC_MIN_COLUMNS = 6
const TABLE_FOLD_MAX_WIDTH = 640
/** 无操作列的宽表（≥ 该列数）在 xs 档同样降级为卡片列表，避免横向滚动里逐字挤压。 */
const TABLE_CARD_MIN_COLUMNS = 5
/** 列表「显示全部列」的偏好持久化前缀：带版本号，列结构或键格式变更时自动失效。 */
export const COLUMN_PREF_PREFIX = 'dsh-testpilot:table-cols-all:v2:'
const LEGACY_COLUMN_PREF_PREFIX = 'dsh-testpilot:table-cols-all:'

function columnsSignature(headers: string[]): string {
  let hash = 5381
  for (const header of headers) {
    for (let index = 0; index < header.length; index += 1) hash = ((hash << 5) + hash + header.charCodeAt(index)) | 0
  }
  return Math.abs(hash).toString(36)
}

export function readColumnPref(key: string): boolean | null {
  if (!key) return null
  try {
    const raw = window.localStorage.getItem(COLUMN_PREF_PREFIX + key)
    return raw === null ? null : raw === '1'
  } catch {
    return null
  }
}

/** 清空全部表格列显示偏好（含 v1 旧键），返回清理的键数量；用于系统设置「恢复表格列默认显示」。 */
export function resetColumnPrefs(): number {
  try {
    const keys: string[] = []
    for (let index = 0; index < window.localStorage.length; index += 1) {
      const key = window.localStorage.key(index)
      if (key && key.startsWith(LEGACY_COLUMN_PREF_PREFIX)) keys.push(key)
    }
    for (const key of keys) window.localStorage.removeItem(key)
    return keys.length
  } catch {
    return 0
  }
}

export function writeColumnPref(key: string, value: boolean): void {
  if (!key) return
  try {
    window.localStorage.setItem(COLUMN_PREF_PREFIX + key, value ? '1' : '0')
  } catch {
    // 存储不可用（隐私模式等）时退化为仅当前会话生效。
  }
}

const normalizeColumnName = (text: string): string => text.replace(/\s+/g, '').replace(/[＊*]$/, '')

/** 表格列显示偏好的隔离键：tableId 优先；未提供 tableId 时退回表头签名。 */
export function columnPreferenceKey(tableId: string | undefined, headers: string[]): string {
  return tableId ? `id:${tableId}` : `sig:${columnsSignature(headers.map(normalizeColumnName))}`
}

function columnsKeyOf(columns: TableColumn[] | undefined): string {
  if (!columns) return ''
  return columns
    .map(
      (column) =>
        `${column.label}:${column.width ?? ''}:${column.optional ? 1 : 0}:${column.compact === undefined ? 'auto' : column.compact ? 1 : 0}:${column.align ?? 'left'}:${column.narrow ?? ''}:${column.sortable ? 1 : 0}:${column.sortKey ?? ''}`,
    )
    .join('|')
}

export function createTableFrame(
  h: typeof import('react').createElement,
  React: typeof import('react'),
  InfoTip?: (props: { text: string; label?: string }) => JSX.Element,
): (props: TableFrameProps) => JSX.Element {
  return function TableFrame(props: TableFrameProps): JSX.Element {
    const frameRef = React.useRef<HTMLDivElement | null>(null)
    const [foldable, setFoldable] = React.useState(false)
    const [showAll, setShowAll] = React.useState(false)
    const [actionsColumn, setActionsColumn] = React.useState(false)
    const columnsKey = columnsKeyOf(props.columns)
    // 表格身份变化（同页切换表格 / 切换视图）时重置「用户已手动调整」标记与折叠状态，
    // 让新表格读取自己的持久化偏好，避免上一张表的展开状态串到下一张表。
    const narrowMode = props.narrowMode ?? 'auto'
    const identity = `${props.tableId ? `id:${props.tableId}` : props.columns ? `sig:${columnsKey}` : `legacy:${props.className ?? ''}:${props.optionalCols ?? ''}`}|nm:${narrowMode}`
    const identityRef = React.useRef(identity)
    const prefKeyRef = React.useRef('')
    const prefTouchedRef = React.useRef(false)

    React.useEffect(() => {
      const node = frameRef.current
      if (identityRef.current !== identity) {
        identityRef.current = identity
        prefTouchedRef.current = false
        setShowAll(false)
      }
      if (!node) return undefined
      let timer = 0

      const columns = props.columns
      const optionalLabels = (
        columns
          ? columns.filter((column) => column.optional).map((column) => column.label)
          : (props.optionalCols || '').split(',')
      )
        .map(normalizeColumnName)
        .filter(Boolean)

      // 表头可能内嵌 i 气泡（InfoTip），其浮层文案不应计入列名与卡片标签，
      // 否则 xs 卡片模式下的 data-tp-label 会被整段说明撑宽（#69 移动端溢出）。
      const headTextOf = (th: Element | null | undefined): string => {
        if (!th) return ''
        const clone = th.cloneNode(true) as HTMLElement
        clone.querySelectorAll('.tp-info-tip').forEach((el) => el.remove())
        return (clone.textContent || '').trim()
      }

      const compactFlagOf = (label: string, index: number): boolean => {
        if (columns && columns[index]) {
          const declared = columns[index].compact
          return declared === undefined ? TABLE_COMPACT_HEADERS.some((key) => label.includes(key)) : declared
        }
        return TABLE_COMPACT_HEADERS.some((key) => label.includes(key))
      }

      const scan = (): void => {
        const table = node.querySelector('table')
        if (!table) return
        const heads = Array.from(table.querySelectorAll('thead th')) as HTMLElement[]
        const bodyRows = Array.from(table.querySelectorAll('tbody tr')) as HTMLElement[]
        // 无分页器管理的表随数据刷新实时更新；有 Pager 时由它用过滤后总数覆盖为含表头的完整行数。
        if (table.getAttribute('data-tp-rowcount') !== 'pager') {
          table.setAttribute('aria-rowcount', String(bodyRows.length + (table.tHead?.rows.length ?? 0)))
        }
        // 结构标记与宽度无关：末列操作列吸附、语义列按内容收缩。
        const lastHead = heads[heads.length - 1]
        setActionsColumn(Boolean(lastHead && /操作/.test(normalizeColumnName(headTextOf(lastHead)))))
        heads.forEach((th, index) => {
          const label = normalizeColumnName(headTextOf(th))
          const compact = compactFlagOf(label, index)
          if (compact) th.setAttribute('data-tp-col-compact', '1')
          else th.removeAttribute('data-tp-col-compact')
          const align = columns && columns[index] ? (columns[index].align ?? 'left') : undefined
          const applyAlign = (cell: HTMLElement): void => {
            if (align) cell.setAttribute('data-tp-col-align', align)
            else cell.removeAttribute('data-tp-col-align')
          }
          applyAlign(th)
          for (const row of bodyRows) {
            const cell = row.children[index] as HTMLElement | undefined
            if (!cell) continue
            if (compact) cell.setAttribute('data-tp-col-compact', '1')
            else cell.removeAttribute('data-tp-col-compact')
            applyAlign(cell)
          }
        })
        // xs 档（外框 < 640px）宽表降级为卡片列表：所有列转为纵向字段行，
        // 操作列不再被横向滚动裁切，触控按钮在 CSS 中放大到 44px（#92）。
        const hasActionsCell = Boolean(lastHead && /操作/.test(normalizeColumnName(headTextOf(lastHead))))
        for (const th of heads) {
          if (hasActionsCell && th === lastHead) th.setAttribute('data-tp-actions', '1')
          else th.removeAttribute('data-tp-actions')
        }
        for (const row of bodyRows) {
          Array.from(row.children).forEach((cell: Element, index: number) => {
            const element = cell as HTMLElement
            if (hasActionsCell && index === heads.length - 1) element.setAttribute('data-tp-actions', '1')
            else element.removeAttribute('data-tp-actions')
          })
        }
        const cardMode =
          narrowMode === 'table'
            ? false
            : node.clientWidth > 0 &&
              node.clientWidth < TABLE_FOLD_MAX_WIDTH &&
              (narrowMode === 'cards' || hasActionsCell || heads.length >= TABLE_CARD_MIN_COLUMNS)
        if (cardMode) node.setAttribute('data-tp-cards', '1')
        else node.removeAttribute('data-tp-cards')
        for (const row of bodyRows) {
          let primaryIdx = -1
          // 若首列是编号/ID 且次列是名称/标题，优先将次列作为窄屏卡片主标题
          const firstLabel = normalizeColumnName(headTextOf(heads[0]))
          const secondLabel = normalizeColumnName(headTextOf(heads[1]))
          const preferSecondPrimary =
            /^(编号|id)$/i.test(firstLabel) && /(名称|标题|接口|用例|名称\/路径)/.test(secondLabel)
          let badgeCount = 0
          let secondaryCount = 0
          Array.from(row.children).forEach((cell: Element, index: number) => {
            const element = cell as HTMLElement
            const head = heads[index]
            const rawLabel = headTextOf(head)
            const label = normalizeColumnName(rawLabel)
            const isCheck =
              (!label || label === '选择') &&
              (element.textContent || '').trim() === '' &&
              Boolean(element.querySelector('input[type="checkbox"], input[type="radio"]'))
            const kind = index === heads.length - 1 && hasActionsCell ? 'actions' : isCheck ? 'check' : 'field'
            if (cardMode) {
              element.setAttribute('data-tp-cell', kind)
              if (kind === 'field' && label) element.setAttribute('data-tp-label', rawLabel.replace(/[＊*]$/, ''))
              else element.removeAttribute('data-tp-label')
              if (kind === 'field') {
                const colDef = props.columns?.[index]
                const isOpt =
                  colDef?.optional ||
                  element.getAttribute('data-tp-optional') === '1' ||
                  TABLE_OPTIONAL_HEADERS.some((k) => label.includes(k))
                const isCompact = element.getAttribute('data-tp-col-compact') === '1'
                // 兼容未使用 columns 的历史表格：表头可显式声明 data-tp-narrow。
                const headRole = head?.getAttribute('data-tp-narrow')
                const declaredRole =
                  colDef?.narrow ??
                  (headRole === 'primary' || headRole === 'secondary' || headRole === 'badge' || headRole === 'hidden'
                    ? headRole
                    : undefined)
                let role: string
                if (declaredRole) {
                  role = declaredRole
                  if (role === 'primary') primaryIdx = index
                  else if (role === 'badge') badgeCount += 1
                  else if (role === 'secondary') secondaryCount += 1
                } else if (isOpt) {
                  role = 'hidden'
                } else if (isCompact && badgeCount < 2) {
                  role = 'badge'
                  badgeCount += 1
                } else if (primaryIdx < 0 && (!preferSecondPrimary || index > 0)) {
                  role = 'primary'
                  primaryIdx = index
                } else if (secondaryCount < 2) {
                  role = 'secondary'
                  secondaryCount += 1
                } else {
                  role = 'hidden'
                }
                element.setAttribute('data-tp-narrow', role)
              } else {
                element.removeAttribute('data-tp-narrow')
              }
            } else {
              element.removeAttribute('data-tp-cell')
              element.removeAttribute('data-tp-label')
              element.removeAttribute('data-tp-narrow')
            }
          })
        }
        // 只清理运行时自动标记，保留源码中的 data-tp-optional="1" 显式声明。
        node
          .querySelectorAll('[data-tp-optional="auto"]')
          .forEach((cell: Element) => cell.removeAttribute('data-tp-optional'))
        if (props.noFold) {
          setShowAll(false)
          setFoldable(false)
          return
        }
        if (node.clientWidth >= TABLE_FOLD_MAX_WIDTH) {
          setFoldable(false)
          return
        }
        const indexes: number[] = []
        heads.forEach((th, index) => {
          if (th.getAttribute('data-tp-optional') === '1') {
            indexes.push(index)
            return
          }
          const text = normalizeColumnName(th.textContent || '')
          if (text.length === 0) return
          const matched =
            optionalLabels.length > 0
              ? optionalLabels.some((key) => text === key || text.includes(key))
              : heads.length >= TABLE_HEURISTIC_MIN_COLUMNS && TABLE_OPTIONAL_HEADERS.some((key) => text.includes(key))
          if (matched) indexes.push(index)
        })
        if (indexes.length === 0) {
          setFoldable(false)
          return
        }
        for (const index of indexes) {
          const head = heads[index]
          if (head && head.getAttribute('data-tp-optional') !== '1') head.setAttribute('data-tp-optional', 'auto')
          for (const row of bodyRows)
            (row.children[index] as HTMLElement | undefined)?.setAttribute('data-tp-optional', 'auto')
        }
        prefKeyRef.current = columnPreferenceKey(
          props.tableId,
          heads.map((th) => th.textContent || ''),
        )
        if (!prefTouchedRef.current) {
          const stored = readColumnPref(prefKeyRef.current)
          if (stored !== null) setShowAll(stored)
        }
        setFoldable(true)
      }

      const schedule = (): void => {
        window.clearTimeout(timer)
        timer = window.setTimeout(scan, 80)
      }
      scan()
      const observer = new MutationObserver(schedule)
      observer.observe(node, { childList: true, subtree: true })
      const resizeObserver = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(schedule)
      resizeObserver?.observe(node)
      return () => {
        window.clearTimeout(timer)
        observer.disconnect()
        resizeObserver?.disconnect()
      }
    }, [props.noFold, props.optionalCols, props.tableId, narrowMode, columnsKey])

    const className = `tp-table-frame${foldable ? ' tp-table-frame-foldable' : ''}${showAll ? ' tp-table-cols-all' : ''}${actionsColumn ? ' tp-table-frame-actions' : ''}`
    const toggle = foldable
      ? h(
          'span',
          { className: 'tp-table-cols-toggle-wrap' },
          h(
            'button',
            {
              type: 'button',
              className: 'tp-table-cols-toggle',
              onClick: () => {
                prefTouchedRef.current = true
                setShowAll((prev: boolean) => {
                  const next = !prev
                  writeColumnPref(prefKeyRef.current, next)
                  return next
                })
              },
              'aria-pressed': showAll,
            },
            showAll ? '精简低优先级列' : '显示全部列',
          ),
          InfoTip
            ? h(InfoTip, {
                text: '按页面与表格记住列显示偏好，可在右上角「TestPilot 设置」恢复默认。',
                label: '列显示偏好说明',
              })
            : null,
        )
      : null

    if (props.columns) {
      const widths = props.columns.map((column) => column.width)
      return h(
        'div',
        { className, ref: frameRef },
        h(
          'div',
          { className: 'tp-table-scroll' },
          h(
            'table',
            {
              className:
                props.className && props.className.includes('tp-table')
                  ? props.className
                  : `tp-table ${props.className ?? ''}`.trim(),
              // 声明式列定义：列宽由 colgroup 决定，紧凑列不再强制 width:1% 抢宽。
              'data-tp-declared': '1',
              // 外框自己已包裹滚动容器，避免 h 工厂二次包框造成嵌套。
              'data-no-scroll-wrap': true,
            },
            widths.some(Boolean)
              ? h(
                  'colgroup',
                  null,
                  widths.map((width, index) => h('col', { key: index, style: width ? { width } : undefined })),
                )
              : null,
            h(
              'thead',
              null,
              h(
                'tr',
                null,
                props.columns.map((column, index) => {
                  const sKey = column.sortKey || column.label
                  const isSorted = Boolean(column.sortable && props.sort && props.sort.key === sKey)
                  const ariaSort = column.sortable
                    ? isSorted
                      ? props.sort!.dir === 'asc'
                        ? 'ascending'
                        : 'descending'
                      : 'none'
                    : undefined
                  const onToggleSort = (): void => {
                    if (!props.onSortChange) return
                    if (!isSorted) props.onSortChange({ key: sKey, dir: 'asc' })
                    else if (props.sort!.dir === 'asc') props.onSortChange({ key: sKey, dir: 'desc' })
                    else props.onSortChange(null)
                  }
                  return h(
                    'th',
                    { key: index, 'aria-sort': ariaSort, 'data-tp-col-align': column.align ?? 'left' },
                    column.sortable && props.onSortChange
                      ? h(
                          'button',
                          {
                            type: 'button',
                            className: `tp-th-sort${isSorted ? ' tp-th-sort-active' : ''}`,
                            onClick: onToggleSort,
                          },
                          column.label,
                          h(
                            'span',
                            { className: 'tp-th-sort-ico', 'aria-hidden': 'true' },
                            isSorted ? (props.sort!.dir === 'asc' ? '↑' : '↓') : '↕',
                          ),
                        )
                      : (column.header ?? column.label),
                  )
                }),
              ),
            ),
            props.children,
          ),
        ),
        toggle,
      )
    }

    return h('div', { className, ref: frameRef }, h('div', { className: 'tp-table-scroll' }, props.children), toggle)
  }
}
