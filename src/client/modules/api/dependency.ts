/**
 * 接口依赖图谱视图：参数流向、全局拓扑与映射清单。
 */
import type React from 'react'
import type { ClientKit } from '../../kit.js'
import { toErrorMessage } from '../../../shared/utils.js'
import { STABLE_MODULES } from '../../workbench-config.js'

export function createDependencySection(kit: ClientKit) {
  const {
    React,
    h,
    useState,
    call,
    useLoad,
    startTestModeAiTask,
    buildDependencyToScenarioAiTask,
    methodClass,
    Select,
    InfoTip,
    Empty,
    Field,
    Drawer,
    confirmDialog,
    TableFrame,
    Pager,
    usePaged,
  } = kit

  /* ---------------- 接口依赖图谱：从响应字段到请求参数 ---------------- */

  interface DependencyStats {
    registeredInterfaces: number
    linkedInterfaces: number
    mappingCount: number
    pendingCount: number
    verifiedCount: number
  }

  interface DependencyNode {
    id: string
    name: string
    method: string
    path: string
    module: string
    status: 'draft' | 'confirmed'
    inCount: number
    outCount: number
    linked: boolean
  }

  interface DependencyMapping {
    id: string
    sourceInterfaceId: string
    sourceField: string
    targetInterfaceId: string
    targetParam: string
    targetIn: string
    basis: string
    status: 'inferred' | 'manual'
    note?: string
  }

  interface DependencyGraphData {
    stats: DependencyStats
    nodes: DependencyNode[]
    mappings: DependencyMapping[]
    generatedAt: string
  }

  type DependencyTab = 'flow' | 'topology' | 'list'

  const DEPENDENCY_TABS: { id: DependencyTab; label: string }[] = [
    { id: 'flow', label: '参数流向' },
    { id: 'topology', label: '全局拓扑' },
    { id: 'list', label: '映射清单' },
  ]

  const TARGET_IN_CLASS: Record<string, string> = {
    path: 'tp-deps-param-in-path',
    query: 'tp-deps-param-in-query',
    header: 'tp-deps-param-in-header',
    body: 'tp-deps-param-in-body',
  }

  const DEPENDENCY_METHOD_COLORS: Record<string, { fill: string; text: string }> = {
    GET: { fill: 'var(--tp-success-fill)', text: 'var(--tp-success-text)' },
    POST: { fill: 'var(--tp-info-fill)', text: 'var(--tp-info-text)' },
    PUT: { fill: 'var(--tp-warning-fill)', text: 'var(--tp-warning-text)' },
    PATCH: { fill: 'var(--tp-purple-fill)', text: 'var(--tp-purple-text)' },
    DELETE: { fill: 'var(--tp-danger-fill)', text: 'var(--tp-danger-text)' },
  }

  function dependencyMethodColor(method: string): { fill: string; text: string } {
    return (
      DEPENDENCY_METHOD_COLORS[method.toUpperCase()] ?? {
        fill: 'var(--tp-bg-layer-1)',
        text: 'var(--tp-text-secondary)',
      }
    )
  }

  /** SVG 文本没有 text-overflow，按字符数截断避免溢出卡片。 */
  function clipText(value: string, max: number): string {
    return value.length > max ? `${value.slice(0, max - 1)}…` : value
  }

  const DEP_NODE_W = 220
  const DEP_NODE_H = 64
  const DEP_COL_GAP = 64
  const DEP_ROW_GAP = 24
  const DEP_GRAPH_PAD = 28
  const DEP_GROUP_HEAD = 56

  interface DependencyLayout {
    positions: Map<string, { x: number; y: number }>
    modules: { name: string; x: number; y: number; count: number }[]
    width: number
    height: number
  }

  /** 按 module 分列排布节点；返回每个节点的坐标与画布尺寸。 */
  function buildDependencyLayout(nodes: DependencyNode[]): DependencyLayout {
    const grouped = new Map<string, DependencyNode[]>()
    for (const node of nodes) {
      const key = node.module || '未分组'
      const bucket = grouped.get(key)
      if (bucket) bucket.push(node)
      else grouped.set(key, [node])
    }
    const moduleNames = Array.from(grouped.keys())
    const positions = new Map<string, { x: number; y: number }>()
    const modules: DependencyLayout['modules'] = []
    let maxRows = 1
    moduleNames.forEach((name, column) => {
      const items = grouped.get(name) ?? []
      maxRows = Math.max(maxRows, items.length)
      const x = DEP_GRAPH_PAD + column * (DEP_NODE_W + DEP_COL_GAP)
      modules.push({ name, x, y: 46, count: items.length })
      items.forEach((node, row) => {
        positions.set(node.id, { x, y: DEP_GROUP_HEAD + row * (DEP_NODE_H + DEP_ROW_GAP) })
      })
    })
    return {
      positions,
      modules,
      width: DEP_GRAPH_PAD * 2 + Math.max(1, moduleNames.length) * (DEP_NODE_W + DEP_COL_GAP) - DEP_COL_GAP,
      height: DEP_GROUP_HEAD + maxRows * (DEP_NODE_H + DEP_ROW_GAP) - DEP_ROW_GAP + DEP_GRAPH_PAD,
    }
  }

  function DependencyKpi(props: { label: string; value: number; warn?: boolean }): JSX.Element {
    return h(
      'div',
      { className: `tp-card${props.warn ? ' tp-deps-kpi-warn' : ''}` },
      h('h3', null, props.label),
      h('div', { className: 'tp-num' }, props.value),
    )
  }

  function DependencyParamIn(props: { value: string }): JSX.Element {
    return h('span', { className: `tp-deps-param-in ${TARGET_IN_CLASS[props.value] ?? ''}` }, props.value)
  }

  function DependencyCatalog(props: {
    nodes: DependencyNode[]
    visibleNodes: DependencyNode[]
    selectedId: string | null
    onSelect: (id: string | null) => void
  }): JSX.Element {
    return h(
      'aside',
      { className: 'tp-panel tp-deps-catalog', 'aria-label': '接口目录' },
      h(
        'div',
        { className: 'tp-panel-head' },
        h('h3', null, `接口目录 ${props.nodes.length}`),
        props.visibleNodes.length === props.nodes.length
          ? null
          : h('span', { className: 'tp-hint' }, `筛选后 ${props.visibleNodes.length}`),
      ),
      h(
        'div',
        { className: 'tp-deps-catalog-filter' },
        h(
          Select,
          {
            className: 'tp-select tp-deps-catalog-select',
            value: props.selectedId ?? '',
            'aria-label': '按接口筛选映射',
            onChange: (event: React.ChangeEvent<HTMLSelectElement>) => props.onSelect(event.target.value || null),
          },
          h('option', { value: '' }, '全部接口'),
          props.nodes.map((node) => h('option', { key: node.id, value: node.id }, `${node.method} ${node.path}`)),
        ),
      ),
      props.visibleNodes.length === 0
        ? h(Empty, { text: '暂无匹配的接口', hint: '请调整模块筛选或搜索词。' })
        : h(
            'div',
            { className: 'tp-deps-catalog-list' },
            props.visibleNodes.map((node) => {
              const active = node.id === props.selectedId
              return h(
                'button',
                {
                  key: node.id,
                  type: 'button',
                  className: `tp-deps-catalog-item${active ? ' tp-deps-catalog-item-active' : ''}`,
                  'aria-pressed': active,
                  onClick: () => props.onSelect(active ? null : node.id),
                },
                h(
                  'span',
                  { className: 'tp-deps-catalog-line' },
                  h('span', { className: `tp-method tp-method-${methodClass(node.method)}` }, node.method),
                  h('span', { className: 'tp-deps-catalog-path', title: node.path }, node.path),
                ),
                h('span', { className: 'tp-deps-catalog-name', title: node.name }, node.name || node.id),
                node.inCount === 0 && node.outCount === 0
                  ? h('span', { className: 'tp-deps-catalog-muted' }, '文档未登记')
                  : h(
                      'span',
                      { className: 'tp-deps-catalog-meta' },
                      `${node.inCount} 个输入 · ${node.outCount} 个输出`,
                    ),
              )
            }),
          ),
    )
  }

  function DependencyTopology(props: {
    nodes: DependencyNode[]
    mappings: DependencyMapping[]
    totalMappings: number
    selectedId: string | null
    onSelect: (id: string) => void
  }): JSX.Element {
    const layout = React.useMemo(() => buildDependencyLayout(props.nodes), [props.nodes])
    const [scale, setScale] = useState(1)
    const [pan, setPan] = useState({ x: 0, y: 0 })
    const [dragging, setDragging] = useState(false)
    const viewportRef = React.useRef<HTMLDivElement | null>(null)
    const dragRef = React.useRef<{ startX: number; startY: number; originX: number; originY: number } | null>(null)

    const clampScale = (value: number): number => Math.max(0.3, Math.min(2.2, Number(value.toFixed(2))))

    const fit = (): void => {
      const element = viewportRef.current
      const viewWidth = element?.clientWidth ?? 720
      const viewHeight = element?.clientHeight ?? 520
      const nextScale = clampScale(Math.min((viewWidth - 40) / layout.width, (viewHeight - 40) / layout.height, 1.4))
      setScale(nextScale)
      setPan({ x: (viewWidth - layout.width * nextScale) / 2, y: (viewHeight - layout.height * nextScale) / 2 })
    }

    // 首次进入自动适配画布，避免大图默认只看到左上角。
    const fittedRef = React.useRef(false)
    React.useEffect(() => {
      if (fittedRef.current) return
      fittedRef.current = true
      fit()
    }, [layout.width, layout.height])

    const startDrag = (event: React.PointerEvent<HTMLDivElement>): void => {
      if (event.button !== 0) return
      // 从节点上按下时不进入平移，保证节点点击与拖动画布互不干扰。
      if ((event.target as Element).closest('.tp-deps-node')) return
      dragRef.current = { startX: event.clientX, startY: event.clientY, originX: pan.x, originY: pan.y }
      setDragging(true)
      event.currentTarget.setPointerCapture(event.pointerId)
    }
    const moveDrag = (event: React.PointerEvent<HTMLDivElement>): void => {
      const drag = dragRef.current
      if (!drag) return
      const dx = event.clientX - drag.startX
      const dy = event.clientY - drag.startY
      setPan({ x: drag.originX + dx, y: drag.originY + dy })
    }
    const endDrag = (): void => {
      dragRef.current = null
      setDragging(false)
    }

    return h(
      'div',
      {
        className: `tp-deps-graph${dragging ? ' tp-deps-graph-dragging' : ''}`,
        ref: viewportRef,
        onPointerDown: startDrag,
        onPointerMove: moveDrag,
        onPointerUp: endDrag,
        onPointerCancel: endDrag,
      },
      h(
        'div',
        { className: 'tp-deps-graph-toolbar', onPointerDown: (event: React.PointerEvent) => event.stopPropagation() },
        h(
          'button',
          { type: 'button', className: 'tp-btn', onClick: () => setScale((value) => clampScale(value / 1.2)) },
          '缩小',
        ),
        h(
          'button',
          {
            type: 'button',
            className: 'tp-btn',
            onClick: () => {
              setScale(1)
              setPan({ x: 0, y: 0 })
            },
          },
          '100%',
        ),
        h(
          'button',
          { type: 'button', className: 'tp-btn', onClick: () => setScale((value) => clampScale(value * 1.2)) },
          '放大',
        ),
        h('button', { type: 'button', className: 'tp-btn', onClick: fit }, '适应画布'),
      ),
      h(
        'div',
        { className: 'tp-deps-legend', 'aria-label': '请求方法图例' },
        ['GET', 'POST', 'PUT', 'DELETE'].map((method) => {
          const color = dependencyMethodColor(method)
          return h(
            'span',
            { key: method, className: 'tp-deps-legend-item' },
            h(
              'span',
              { className: 'tp-deps-legend-dot', style: { background: color.fill, color: color.text } },
              method,
            ),
            h('span', { className: 'tp-hint' }, `${props.nodes.filter((node) => node.method === method).length}`),
          )
        }),
      ),
      h(
        'svg',
        { className: 'tp-deps-graph-svg', role: 'group', 'aria-label': '接口依赖全局拓扑' },
        h(
          'defs',
          null,
          h(
            'marker',
            {
              id: 'tp-deps-arrow',
              viewBox: '0 0 10 10',
              refX: 9,
              refY: 5,
              markerWidth: 6,
              markerHeight: 6,
              orient: 'auto',
            },
            h('path', { d: 'M0,0 L10,5 L0,10 z', fill: 'var(--tp-border-3)' }),
          ),
          h(
            'marker',
            {
              id: 'tp-deps-arrow-active',
              viewBox: '0 0 10 10',
              refX: 9,
              refY: 5,
              markerWidth: 6,
              markerHeight: 6,
              orient: 'auto',
            },
            h('path', { d: 'M0,0 L10,5 L0,10 z', fill: 'var(--tp-fill-primary)' }),
          ),
        ),
        h(
          'g',
          { transform: `translate(${pan.x} ${pan.y}) scale(${scale})` },
          layout.modules.map((module) =>
            h(
              'text',
              {
                key: `module-${module.name}`,
                x: module.x,
                y: module.y,
                fontSize: 'var(--tp-fs-sm)',
                fontWeight: 600,
                fill: 'var(--tp-text-tertiary)',
              },
              `${clipText(module.name, 16)}（${module.count}）`,
            ),
          ),
          h(
            'g',
            { style: { pointerEvents: 'none' } },
            props.mappings.map((mapping) => {
              const source = layout.positions.get(mapping.sourceInterfaceId)
              const target = layout.positions.get(mapping.targetInterfaceId)
              if (!source || !target) return null
              const related =
                props.selectedId !== null &&
                (mapping.sourceInterfaceId === props.selectedId || mapping.targetInterfaceId === props.selectedId)
              const forward = target.x >= source.x
              const startX = forward ? source.x + DEP_NODE_W : source.x
              const startY = source.y + DEP_NODE_H / 2
              const endX = forward ? target.x : target.x + DEP_NODE_W
              const endY = target.y + DEP_NODE_H / 2
              const delta = Math.max(36, Math.abs(endX - startX) / 2)
              const d = `M${startX},${startY} C${startX + (forward ? delta : -delta)},${startY} ${endX - (forward ? delta : -delta)},${endY} ${endX},${endY}`
              return h('path', {
                key: mapping.id,
                d,
                fill: 'none',
                stroke: related
                  ? 'var(--tp-fill-primary)'
                  : props.selectedId
                    ? 'var(--tp-border-1)'
                    : 'var(--tp-border-3)',
                strokeWidth: related ? 2.2 : 1.3,
                markerEnd: related ? 'url(#tp-deps-arrow-active)' : 'url(#tp-deps-arrow)',
              })
            }),
          ),
          props.nodes.map((node) => {
            const position = layout.positions.get(node.id)
            if (!position) return null
            const active = node.id === props.selectedId
            const color = dependencyMethodColor(node.method)
            return h(
              'g',
              {
                key: node.id,
                className: `tp-deps-node${active ? ' tp-deps-node-active' : ''}`,
                transform: `translate(${position.x} ${position.y})`,
                role: 'button',
                tabIndex: 0,
                'aria-label': `${node.method} ${node.path}`,
                'aria-pressed': active,
                onClick: (event: React.MouseEvent<SVGGElement>) => {
                  event.stopPropagation()
                  props.onSelect(node.id)
                },
                onKeyDown: (event: React.KeyboardEvent<SVGGElement>) => {
                  if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault()
                    props.onSelect(node.id)
                  }
                },
              },
              h('rect', {
                className: 'tp-deps-node-card',
                width: DEP_NODE_W,
                height: DEP_NODE_H,
                rx: 9,
                fill: 'var(--tp-bg-layer-2)',
                stroke: 'var(--tp-border-2)',
                strokeWidth: 1,
              }),
              h('rect', { x: 10, y: 9, width: 56, height: 17, rx: 4, fill: color.fill }),
              h(
                'text',
                {
                  x: 38,
                  y: 21.5,
                  textAnchor: 'middle',
                  fontSize: 'var(--tp-fs-sm)',
                  fontWeight: 700,
                  fill: color.text,
                },
                node.method,
              ),
              h(
                'text',
                {
                  x: 74,
                  y: 21,
                  fontFamily: 'var(--tp-font-mono)',
                  fontSize: 'var(--tp-fs-sm)',
                  fill: 'var(--tp-text-primary)',
                },
                clipText(node.path, 18),
              ),
              h(
                'text',
                { x: 10, y: 41, fontSize: 'var(--tp-fs-sm)', fill: 'var(--tp-text-secondary)' },
                clipText(node.name || node.id, 16),
              ),
              h(
                'text',
                { x: 10, y: 57, fontSize: 'var(--tp-fs-sm)', fill: 'var(--tp-text-tertiary)' },
                `${node.inCount} 个输入 · ${node.outCount} 个输出`,
              ),
            )
          }),
        ),
      ),
      props.mappings.length === 0
        ? h(
            'div',
            { className: props.nodes.length === 0 ? 'tp-deps-graph-empty' : 'tp-deps-graph-empty-banner' },
            '暂无匹配的参数映射',
          )
        : null,
      h(
        'div',
        { className: 'tp-deps-graph-count' },
        `当前显示 ${props.mappings.length} / ${props.totalMappings} 参数映射`,
      ),
    )
  }

  function DependencyFlow(props: {
    mappings: DependencyMapping[]
    nodeById: Map<string, DependencyNode>
  }): JSX.Element {
    if (props.mappings.length === 0)
      return h(Empty, { text: '暂无匹配的参数映射', hint: '请调整筛选条件或新建手工映射。' })
    const groups = new Map<string, DependencyMapping[]>()
    for (const mapping of props.mappings) {
      const bucket = groups.get(mapping.sourceInterfaceId)
      if (bucket) bucket.push(mapping)
      else groups.set(mapping.sourceInterfaceId, [mapping])
    }
    return h(
      'div',
      { className: 'tp-deps-flow' },
      Array.from(groups.keys())
        .sort()
        .map((sourceId) => {
          const source = props.nodeById.get(sourceId)
          const rows = groups.get(sourceId) ?? []
          return h(
            'div',
            { key: sourceId, className: 'tp-deps-flow-group' },
            h(
              'div',
              { className: 'tp-deps-flow-head' },
              source
                ? h('span', { className: `tp-method tp-method-${methodClass(source.method)}` }, source.method)
                : null,
              h('span', { className: 'tp-deps-flow-name' }, source ? source.path : sourceId),
              source ? h('span', { className: 'tp-hint' }, source.name) : null,
              h('span', { className: 'tp-deps-flow-count' }, `${rows.length} 条映射`),
            ),
            h(
              'div',
              { className: 'tp-deps-flow-rows' },
              rows.map((mapping) => {
                const target = props.nodeById.get(mapping.targetInterfaceId)
                return h(
                  'div',
                  { key: mapping.id, className: 'tp-deps-flow-row' },
                  h('span', { className: 'tp-mono', title: mapping.sourceField }, mapping.sourceField),
                  h('span', { className: 'tp-deps-arrow' }, '→'),
                  h(
                    'span',
                    { className: 'tp-deps-flow-target' },
                    target
                      ? h('span', { className: `tp-method tp-method-${methodClass(target.method)}` }, target.method)
                      : null,
                    h(
                      'span',
                      { className: 'tp-mono', title: target ? target.path : mapping.targetInterfaceId },
                      target ? target.path : mapping.targetInterfaceId,
                    ),
                  ),
                  h(DependencyParamIn, { value: mapping.targetIn }),
                  h('span', { className: 'tp-mono', title: mapping.targetParam }, mapping.targetParam),
                )
              }),
            ),
          )
        }),
    )
  }

  function DependencyMappingTable(props: {
    mappings: DependencyMapping[]
    nodeById: Map<string, DependencyNode>
    onDelete?: (id: string) => void
  }): JSX.Element {
    const paged = usePaged(props.mappings)
    if (props.mappings.length === 0)
      return h(Empty, { text: '暂无匹配的参数映射', hint: '请调整筛选条件或新建手工映射。' })
    const nodeCell = (id: string): JSX.Element => {
      const node = props.nodeById.get(id)
      if (!node) return h('span', { className: 'tp-mono' }, id)
      return h(
        'span',
        { className: 'tp-deps-node-ref' },
        h('span', { className: `tp-method tp-method-${methodClass(node.method)}` }, node.method),
        h('span', { className: 'tp-mono' }, node.path),
      )
    }
    return h(
      React.Fragment,
      null,
      h(
        'div',
        { className: 'tp-deps-table-wrap' },
        h(
          TableFrame,
          {
            className: 'tp-table',
            tableId: 'api-dependency-mappings',
            columns: [
              { label: '源接口', width: '16%', align: 'left', narrow: 'secondary' },
              { label: '源字段', width: '13%', align: 'left', narrow: 'hidden' },
              { label: '目标接口', width: '16%', align: 'left', narrow: 'primary' },
              { label: '目标参数', width: '13%', align: 'left', narrow: 'secondary' },
              { label: '参数位置', width: '9%', align: 'center', compact: true, narrow: 'hidden' },
              { label: '状态', width: '9%', align: 'center', compact: true, narrow: 'badge' },
              { label: '依据', width: '12%', align: 'left', optional: true, narrow: 'hidden' },
              { label: '操作', width: '12%', align: 'center' },
            ],
          },
          h(
            'tbody',
            null,
            paged.items.map((mapping) =>
              h(
                'tr',
                { key: mapping.id },
                h('td', null, nodeCell(mapping.sourceInterfaceId)),
                h('td', null, h('span', { className: 'tp-mono' }, mapping.sourceField)),
                h('td', null, nodeCell(mapping.targetInterfaceId)),
                h('td', null, h('span', { className: 'tp-mono' }, mapping.targetParam)),
                h('td', null, h(DependencyParamIn, { value: mapping.targetIn })),
                h(
                  'td',
                  null,
                  mapping.status === 'manual'
                    ? h('span', { className: 'tp-badge tp-badge-confirmed' }, '已确认')
                    : h('span', { className: 'tp-badge tp-badge-draft' }, '待验证'),
                ),
                h(
                  'td',
                  { className: 'tp-deps-basis' },
                  mapping.basis,
                  mapping.note ? h('div', { className: 'tp-hint' }, mapping.note) : null,
                ),
                h(
                  'td',
                  null,
                  mapping.status === 'manual' && props.onDelete
                    ? h('button', { className: 'tp-btn', onClick: () => props.onDelete?.(mapping.id) }, '删除')
                    : h('span', { className: 'tp-hint' }, '—'),
                ),
              ),
            ),
          ),
        ),
      ),
      h(Pager, { page: paged.page, total: props.mappings.length, onPage: paged.setPage }),
    )
  }

  function DependencyGraphPage(): JSX.Element {
    const graph = useLoad<DependencyGraphData>(() => call('/tp/api/dependencies'), [])
    const [query, setQuery] = useState('')
    const [statusFilter, setStatusFilter] = useState('')
    const [inFilter, setInFilter] = useState('')
    const [selectedId, setSelectedId] = useState<string | null>(null)
    const [tab, setTab] = useState<DependencyTab>('flow')
    const [mapSource, setMapSource] = useState('')
    const [mapField, setMapField] = useState('')
    const [mapTarget, setMapTarget] = useState('')
    const [mapParam, setMapParam] = useState('')
    const [mapIn, setMapIn] = useState('body')
    const [mapBusy, setMapBusy] = useState(false)
    const [mapOpen, setMapOpen] = useState(false)
    const [mapMessage, setMapMessage] = useState<string | null>(null)
    const [mapError, setMapError] = useState<string | null>(null)
    /** 手工映射的轻提示自动消失，避免切换筛选或 tab 后残留过期反馈。 */
    React.useEffect(() => {
      if (!mapMessage) return undefined
      const timer = window.setTimeout(() => setMapMessage(null), 5000)
      return () => window.clearTimeout(timer)
    }, [mapMessage])
    const createMapping = async (): Promise<void> => {
      if (!mapSource || !mapTarget || !mapField.trim() || !mapParam.trim()) {
        setMapError('请完整选择源/目标接口并填写字段与参数名')
        return
      }
      setMapBusy(true)
      setMapError(null)
      setMapMessage(null)
      try {
        await call('/tp/api/dependencies/mappings', {
          method: 'POST',
          body: JSON.stringify({
            sourceInterfaceId: mapSource,
            sourceField: mapField.trim(),
            targetInterfaceId: mapTarget,
            targetParam: mapParam.trim(),
            targetIn: mapIn,
            note: '',
          }),
        })
        setMapField('')
        setMapParam('')
        setMapOpen(false)
        setMapMessage('手工映射已保存（已确认）。')
        graph.reload()
      } catch (err) {
        setMapError(toErrorMessage(err))
      } finally {
        setMapBusy(false)
      }
    }
    const deleteMapping = async (id: string): Promise<void> => {
      const confirmed = await confirmDialog('确认删除该条手工映射吗？删除后需重新登记源字段与目标参数。', {
        title: '删除手工映射',
      })
      if (!confirmed) return
      try {
        await call(`/tp/api/dependencies/${'mappings'}/${id}`, { method: 'DELETE' })
        graph.reload()
      } catch (err) {
        setMapMessage(toErrorMessage(err))
      }
    }

    const data = graph.data
    const nodes = data?.nodes ?? []
    const mappings = data?.mappings ?? []
    const nodeById = React.useMemo(
      () => new Map<string, DependencyNode>(nodes.map((node) => [node.id, node] as [string, DependencyNode])),
      [nodes],
    )

    const retry = (): void => graph.reload()
    const resetFilters = (): void => {
      setQuery('')
      setStatusFilter('')
      setInFilter('')
      setSelectedId(null)
    }
    const activeSelectedId = selectedId && nodeById.has(selectedId) ? selectedId : null
    const keyword = query.trim().toLowerCase()
    const hasFilter = Boolean(keyword || statusFilter || inFilter || activeSelectedId)

    const nodeText = (id: string): string => {
      const node = nodeById.get(id)
      return node ? `${node.id} ${node.name} ${node.method} ${node.path}` : id
    }
    const visibleNodes = keyword
      ? nodes.filter((node) =>
          `${node.id} ${node.name} ${node.method} ${node.path} ${node.module}`.toLowerCase().includes(keyword),
        )
      : nodes
    const filteredMappings = mappings.filter((mapping) => {
      if (statusFilter && mapping.status !== statusFilter) return false
      if (inFilter && mapping.targetIn !== inFilter) return false
      if (keyword) {
        const haystack =
          `${nodeText(mapping.sourceInterfaceId)} ${nodeText(mapping.targetInterfaceId)} ${mapping.sourceField} ${mapping.targetParam} ${mapping.basis}`.toLowerCase()
        if (!haystack.includes(keyword)) return false
      }
      return true
    })
    const relatedMappings = activeSelectedId
      ? filteredMappings.filter(
          (mapping) => mapping.sourceInterfaceId === activeSelectedId || mapping.targetInterfaceId === activeSelectedId,
        )
      : filteredMappings

    const header = h(
      'div',
      { className: 'tp-deps-head' },
      h(
        'div',
        null,
        h(
          'h2',
          { className: 'tp-content-title tp-flex-row' },
          '接口依赖图谱',
          STABLE_MODULES.has('api') ? null : h('span', { className: 'tp-exp-badge' }, '实验性'),
          h(InfoTip, { text: '从响应字段到请求参数，查看每一条数据传递关系' }),
        ),
      ),
      h(
        'div',
        { className: 'tp-row' },
        h(
          'button',
          {
            type: 'button',
            className: 'tp-btn',
            disabled: graph.loading || nodes.length === 0,
            onClick: () => {
              const sampleMappings = relatedMappings
                .slice(0, 15)
                .map(
                  (m) =>
                    `  - ${m.sourceInterfaceId}.${m.sourceField} → ${m.targetInterfaceId}.${m.targetParam}（${m.targetIn}）`,
                )
              const chainSummary = [
                activeSelectedId
                  ? `- 聚焦接口：${nodeText(activeSelectedId)}`
                  : `- 范围：全量依赖图谱（${nodes.length} 个接口，${mappings.length} 条映射）`,
                sampleMappings.length > 0
                  ? `- 关键参数传递关系：\n${sampleMappings.join('\n')}`
                  : '- 暂无映射记录，请先结合接口列表梳理上下游关系。',
              ].join('\n')
              void startTestModeAiTask(
                buildDependencyToScenarioAiTask(chainSummary, {
                  title: activeSelectedId
                    ? `请围绕接口 ${activeSelectedId} 的依赖链路编排一条接口节点流草稿：`
                    : '请根据当前接口依赖图谱编排一条核心业务节点流草稿：',
                }),
              )
            },
          },
          'AI 生成节点流',
        ),
        h('button', { type: 'button', className: 'tp-btn', onClick: retry, disabled: graph.loading }, '刷新关系'),
      ),
    )
    const errorPanel = graph.error
      ? h(
          'div',
          { className: 'tp-panel tp-deps-error' },
          h(
            'div',
            { className: 'tp-deps-error-body' },
            h('div', { className: 'tp-error' }, graph.error),
            h('button', { type: 'button', className: 'tp-btn', onClick: retry }, '重试'),
          ),
        )
      : null

    if (!data) {
      return h(
        'div',
        { className: 'tp-stack' },
        header,
        errorPanel ?? h('div', { className: 'tp-panel' }, h(Empty, { text: '加载中…' })),
      )
    }

    const stats = data.stats
    const kpis = h(
      'div',
      { className: 'tp-grid' },
      h(DependencyKpi, { label: '已登记接口', value: stats?.registeredInterfaces ?? nodes.length }),
      h(DependencyKpi, { label: '已关联接口', value: stats?.linkedInterfaces ?? 0 }),
      h(DependencyKpi, { label: '参数映射', value: stats?.mappingCount ?? mappings.length }),
      h(DependencyKpi, { label: '待验证映射', value: stats?.pendingCount ?? 0, warn: true }),
    )

    if (nodes.length === 0) {
      return h(
        'div',
        { className: 'tp-stack' },
        header,
        errorPanel,
        kpis,
        h(
          'div',
          { className: 'tp-panel' },
          h(Empty, { text: '暂无接口依赖关系', hint: '先在「接口管理」导入 OpenAPI 文档，系统将自动推导参数流向。' }),
        ),
      )
    }

    return h(
      'div',
      { className: 'tp-stack' },
      header,
      graph.loading ? h('div', { className: 'tp-deps-loading' }, '加载中…') : null,
      errorPanel,
      kpis,
      h(
        'div',
        { className: 'tp-filter-bar tp-deps-toolbar' },
        h('input', {
          className: 'tp-input tp-filter-search',
          value: query,
          placeholder: '搜索接口、源字段、目标参数或依据…',
          'aria-label': '搜索接口、源字段、目标参数或依据',
          onChange: (event: React.ChangeEvent<HTMLInputElement>) => setQuery(event.target.value),
        }),
        h(
          Select,
          {
            className: 'tp-select',
            value: statusFilter,
            'aria-label': '按映射状态筛选',
            onChange: (event: React.ChangeEvent<HTMLSelectElement>) => setStatusFilter(event.target.value),
          },
          h('option', { value: '' }, '全部状态'),
          h('option', { value: 'inferred' }, '待验证'),
          h('option', { value: 'manual' }, '已确认'),
        ),
        h(
          Select,
          {
            className: 'tp-select',
            value: inFilter,
            'aria-label': '按参数位置筛选',
            onChange: (event: React.ChangeEvent<HTMLSelectElement>) => setInFilter(event.target.value),
          },
          h('option', { value: '' }, '全部参数位置'),
          h('option', { value: 'path' }, 'path'),
          h('option', { value: 'query' }, 'query'),
          h('option', { value: 'header' }, 'header'),
          h('option', { value: 'body' }, 'body'),
        ),
        hasFilter ? h('button', { type: 'button', className: 'tp-btn', onClick: resetFilters }, '清空筛选') : null,
      ),
      h(
        'div',
        { className: 'tp-panel' },
        h(
          'div',
          { className: 'tp-panel-head' },
          h('h3', null, '手工映射', h(InfoTip, { text: '自动推断不准时可手工补充，视为已确认并支持随时删除。' })),
          h(
            'button',
            {
              type: 'button',
              className: 'tp-btn tp-btn-primary tp-btn-sm',
              onClick: () => {
                setMapError(null)
                setMapOpen(true)
              },
            },
            '新建映射',
          ),
        ),
        mapMessage ? h('div', { className: 'tp-hint', style: { padding: '0 18px 14px' } }, mapMessage) : null,
      ),
      mapOpen
        ? h(
            Drawer,
            {
              title: '新建手工参数映射',
              subtitle: '手动声明从上游响应字段到下游请求参数的传递关系（视为已确认）。',
              onClose: () => setMapOpen(false),
              footer: h(
                'div',
                { className: 'tp-drawer-foot-split' },
                h('span', { className: 'tp-hint' }, '提交后立即更新依赖图谱'),
                h(
                  'div',
                  { className: 'tp-drawer-foot-group' },
                  h('button', { type: 'button', className: 'tp-btn', onClick: () => setMapOpen(false) }, '取消'),
                  h(
                    'button',
                    {
                      type: 'button',
                      className: 'tp-btn tp-btn-primary',
                      disabled: mapBusy,
                      onClick: () => {
                        void createMapping()
                      },
                    },
                    mapBusy ? '保存中…' : '保存映射',
                  ),
                ),
              ),
            },
            h(
              'div',
              { className: 'tp-stack tp-gap-3' },
              mapError ? h('div', { className: 'tp-field-err', role: 'alert' }, mapError) : null,
              h(
                Field,
                { label: '源接口' },
                h(
                  Select,
                  {
                    value: mapSource,
                    'aria-label': '源接口',
                    searchable: true,
                    onChange: (event: React.ChangeEvent<HTMLSelectElement>) => setMapSource(event.target.value),
                  },
                  h('option', { value: '' }, '选择源接口…'),
                  nodes.map((node) =>
                    h('option', { key: node.id, value: node.id }, `${node.id} ${node.method} ${node.path}`),
                  ),
                ),
              ),
              h(
                Field,
                { label: '源字段' },
                h('input', {
                  className: 'tp-input',
                  value: mapField,
                  placeholder: '例如 data.token',
                  onChange: (event: React.ChangeEvent<HTMLInputElement>) => setMapField(event.target.value),
                }),
              ),
              h(
                Field,
                { label: '目标接口' },
                h(
                  Select,
                  {
                    value: mapTarget,
                    'aria-label': '目标接口',
                    searchable: true,
                    onChange: (event: React.ChangeEvent<HTMLSelectElement>) => setMapTarget(event.target.value),
                  },
                  h('option', { value: '' }, '选择目标接口…'),
                  nodes.map((node) =>
                    h('option', { key: node.id, value: node.id }, `${node.id} ${node.method} ${node.path}`),
                  ),
                ),
              ),
              h(
                Field,
                { label: '目标参数' },
                h('input', {
                  className: 'tp-input',
                  value: mapParam,
                  placeholder: '例如 product_id',
                  onChange: (event: React.ChangeEvent<HTMLInputElement>) => setMapParam(event.target.value),
                }),
              ),
              h(
                Field,
                { label: '参数位置' },
                h(
                  Select,
                  {
                    value: mapIn,
                    'aria-label': '参数位置',
                    onChange: (event: React.ChangeEvent<HTMLSelectElement>) => setMapIn(event.target.value),
                  },
                  ['path', 'query', 'header', 'body'].map((value) => h('option', { key: value, value }, value)),
                ),
              ),
            ),
          )
        : null,
      h(
        'div',
        { className: 'tp-deps-layout' },
        h(DependencyCatalog, {
          nodes,
          visibleNodes,
          selectedId: activeSelectedId,
          onSelect: setSelectedId,
        }),
        h(
          'div',
          { className: 'tp-panel tp-deps-main' },
          h(
            'div',
            { className: 'tp-deps-tabs', role: 'tablist', 'aria-label': '依赖图谱视图' },
            DEPENDENCY_TABS.map((item) =>
              h(
                'button',
                {
                  key: item.id,
                  type: 'button',
                  role: 'tab',
                  'aria-selected': tab === item.id,
                  className: `tp-tab${tab === item.id ? ' tp-tab-active' : ''}`,
                  onClick: () => setTab(item.id),
                },
                item.label,
              ),
            ),
          ),
          tab === 'topology'
            ? h(DependencyTopology, {
                nodes: visibleNodes,
                mappings: filteredMappings,
                totalMappings: mappings.length,
                selectedId: activeSelectedId,
                onSelect: (id: string) => setSelectedId((current) => (current === id ? null : id)),
              })
            : tab === 'flow'
              ? h(DependencyFlow, { mappings: relatedMappings, nodeById })
              : h(DependencyMappingTable, {
                  mappings: relatedMappings,
                  nodeById,
                  onDelete: (id) => {
                    void deleteMapping(id)
                  },
                }),
        ),
      ),
    )
  }

  return { DependencyGraphPage }
}
