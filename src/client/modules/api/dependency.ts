/**
 * 接口依赖图谱视图：参数流向、全局拓扑与映射清单。
 */
import type React from 'react'
import type { ClientKit } from '../../kit.js'

export function createDependencySection(kit: ClientKit) {
  const {
    React,
    h,
    useState,
    useEffect,
    call,
    useLoad,
    startTestModeAiTask,
    methodClass,
    QaSelect,
    QaInfoTip,
    Empty,
    Field,
    qaConfirm,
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
    path: 'qa-deps-param-in-path',
    query: 'qa-deps-param-in-query',
    header: 'qa-deps-param-in-header',
    body: 'qa-deps-param-in-body',
  }

  const DEPENDENCY_METHOD_COLORS: Record<string, { fill: string; text: string }> = {
    GET: { fill: '#ecfdf5', text: '#047857' },
    POST: { fill: '#eef4fb', text: '#247bbf' },
    PUT: { fill: '#fff7e6', text: '#b45309' },
    PATCH: { fill: '#f5f3ff', text: '#6d28d9' },
    DELETE: { fill: '#fef2f2', text: '#b91c1c' },
  }

  function dependencyMethodColor(method: string): { fill: string; text: string } {
    return DEPENDENCY_METHOD_COLORS[method.toUpperCase()] ?? { fill: '#f3f4f6', text: '#6b7280' }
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
      { className: `qa-card${props.warn ? ' qa-deps-kpi-warn' : ''}` },
      h('h3', null, props.label),
      h('div', { className: 'qa-num' }, props.value),
    )
  }

  function DependencyParamIn(props: { value: string }): JSX.Element {
    return h('span', { className: `qa-deps-param-in ${TARGET_IN_CLASS[props.value] ?? ''}` }, props.value)
  }

  function DependencyCatalog(props: {
    nodes: DependencyNode[]
    visibleNodes: DependencyNode[]
    selectedId: string | null
    onSelect: (id: string | null) => void
  }): JSX.Element {
    return h(
      'aside',
      { className: 'qa-panel qa-deps-catalog', 'aria-label': '接口目录' },
      h(
        'div',
        { className: 'qa-panel-head' },
        h('h3', null, `接口目录 ${props.nodes.length}`),
        props.visibleNodes.length === props.nodes.length
          ? null
          : h('span', { className: 'qa-hint' }, `筛选后 ${props.visibleNodes.length}`),
      ),
      h(
        'div',
        { className: 'qa-deps-catalog-filter' },
        h(
          QaSelect,
          {
            className: 'qa-select qa-deps-catalog-select',
            value: props.selectedId ?? '',
            'aria-label': '按接口筛选映射',
            onChange: (event: React.ChangeEvent<HTMLSelectElement>) => props.onSelect(event.target.value || null),
          },
          h('option', { value: '' }, '全部接口'),
          props.nodes.map((node) => h('option', { key: node.id, value: node.id }, `${node.method} ${node.path}`)),
        ),
      ),
      props.visibleNodes.length === 0
        ? h(Empty, { text: '没有匹配的接口。' })
        : h(
            'div',
            { className: 'qa-deps-catalog-list' },
            props.visibleNodes.map((node) => {
              const active = node.id === props.selectedId
              return h(
                'button',
                {
                  key: node.id,
                  type: 'button',
                  className: `qa-deps-catalog-item${active ? ' qa-deps-catalog-item-active' : ''}`,
                  'aria-pressed': active,
                  onClick: () => props.onSelect(active ? null : node.id),
                },
                h(
                  'span',
                  { className: 'qa-deps-catalog-line' },
                  h('span', { className: `qa-method qa-method-${methodClass(node.method)}` }, node.method),
                  h('span', { className: 'qa-deps-catalog-path', title: node.path }, node.path),
                ),
                h('span', { className: 'qa-deps-catalog-name', title: node.name }, node.name || node.id),
                node.inCount === 0 && node.outCount === 0
                  ? h('span', { className: 'qa-deps-catalog-muted' }, '文档未登记')
                  : h('span', { className: 'qa-deps-catalog-meta' }, `${node.inCount} 个输入 · ${node.outCount} 个输出`),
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
      if ((event.target as Element).closest('.qa-deps-node')) return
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
        className: `qa-deps-graph${dragging ? ' qa-deps-graph-dragging' : ''}`,
        ref: viewportRef,
        onPointerDown: startDrag,
        onPointerMove: moveDrag,
        onPointerUp: endDrag,
        onPointerCancel: endDrag,
      },
      h(
        'div',
        { className: 'qa-deps-graph-toolbar', onPointerDown: (event: React.PointerEvent) => event.stopPropagation() },
        h('button', { type: 'button', className: 'qa-btn', onClick: () => setScale((value) => clampScale(value / 1.2)) }, '缩小'),
        h(
          'button',
          { type: 'button', className: 'qa-btn', onClick: () => { setScale(1); setPan({ x: 0, y: 0 }) } },
          '100%',
        ),
        h('button', { type: 'button', className: 'qa-btn', onClick: () => setScale((value) => clampScale(value * 1.2)) }, '放大'),
        h('button', { type: 'button', className: 'qa-btn', onClick: fit }, '适应画布'),
      ),
      h(
        'div',
        { className: 'qa-deps-legend', 'aria-label': '请求方法图例' },
        ['GET', 'POST', 'PUT', 'DELETE'].map((method) => {
          const color = dependencyMethodColor(method)
          return h(
            'span',
            { key: method, className: 'qa-deps-legend-item' },
            h('span', { className: 'qa-deps-legend-dot', style: { background: color.fill, color: color.text } }, method),
            h('span', { className: 'qa-hint' }, `${props.nodes.filter((node) => node.method === method).length}`),
          )
        }),
      ),
      h(
        'svg',
        { className: 'qa-deps-graph-svg', role: 'group', 'aria-label': '接口依赖全局拓扑' },
        h(
          'defs',
          null,
          h(
            'marker',
            { id: 'qa-deps-arrow', viewBox: '0 0 10 10', refX: 9, refY: 5, markerWidth: 6, markerHeight: 6, orient: 'auto' },
            h('path', { d: 'M0,0 L10,5 L0,10 z', fill: '#a5b1c2' }),
          ),
          h(
            'marker',
            { id: 'qa-deps-arrow-active', viewBox: '0 0 10 10', refX: 9, refY: 5, markerWidth: 6, markerHeight: 6, orient: 'auto' },
            h('path', { d: 'M0,0 L10,5 L0,10 z', fill: '#247bbf' }),
          ),
        ),
        h(
          'g',
          { transform: `translate(${pan.x} ${pan.y}) scale(${scale})` },
          layout.modules.map((module) =>
            h(
              'text',
              { key: `module-${module.name}`, x: module.x, y: module.y, fontSize: 12.5, fontWeight: 600, fill: 'var(--dsw-alias-label-tertiary,#91888b)' },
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
                stroke: related ? '#247bbf' : props.selectedId ? '#d3dae4' : '#a5b1c2',
                strokeWidth: related ? 2.2 : 1.3,
                markerEnd: related ? 'url(#qa-deps-arrow-active)' : 'url(#qa-deps-arrow)',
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
                className: `qa-deps-node${active ? ' qa-deps-node-active' : ''}`,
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
                className: 'qa-deps-node-card',
                width: DEP_NODE_W,
                height: DEP_NODE_H,
                rx: 9,
                fill: 'var(--dsw-alias-bg-base,#fff)',
                stroke: 'var(--dsw-alias-border-l2,#dedede)',
                strokeWidth: 1,
              }),
              h('rect', { x: 10, y: 9, width: 56, height: 17, rx: 4, fill: color.fill }),
              h(
                'text',
                { x: 38, y: 21.5, textAnchor: 'middle', fontSize: 10, fontWeight: 700, fill: color.text },
                node.method,
              ),
              h(
                'text',
                { x: 74, y: 21, fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace', fontSize: 11.5, fill: 'var(--dsw-alias-label-primary,#161616)' },
                clipText(node.path, 18),
              ),
              h('text', { x: 10, y: 41, fontSize: 12, fill: 'var(--dsw-alias-label-secondary,#70696b)' }, clipText(node.name || node.id, 16)),
              h('text', { x: 10, y: 57, fontSize: 10.5, fill: 'var(--dsw-alias-label-tertiary,#91888b)' }, `${node.inCount} 个输入 · ${node.outCount} 个输出`),
            )
          }),
        ),
      ),
      props.mappings.length === 0 ? h('div', { className: 'qa-deps-graph-empty' }, '没有匹配的参数映射。') : null,
      h('div', { className: 'qa-deps-graph-count' }, `当前显示 ${props.mappings.length} / ${props.totalMappings} 参数映射`),
    )
  }

  function DependencyFlow(props: {
    mappings: DependencyMapping[]
    nodeById: Map<string, DependencyNode>
  }): JSX.Element {
    if (props.mappings.length === 0) return h(Empty, { text: '没有匹配的参数映射。' })
    const groups = new Map<string, DependencyMapping[]>()
    for (const mapping of props.mappings) {
      const bucket = groups.get(mapping.sourceInterfaceId)
      if (bucket) bucket.push(mapping)
      else groups.set(mapping.sourceInterfaceId, [mapping])
    }
    return h(
      'div',
      { className: 'qa-deps-flow' },
      Array.from(groups.keys())
        .sort()
        .map((sourceId) => {
          const source = props.nodeById.get(sourceId)
          const rows = groups.get(sourceId) ?? []
          return h(
            'div',
            { key: sourceId, className: 'qa-deps-flow-group' },
            h(
              'div',
              { className: 'qa-deps-flow-head' },
              source ? h('span', { className: `qa-method qa-method-${methodClass(source.method)}` }, source.method) : null,
              h('span', { className: 'qa-deps-flow-name' }, source ? source.path : sourceId),
              source ? h('span', { className: 'qa-hint' }, source.name) : null,
              h('span', { className: 'qa-deps-flow-count' }, `${rows.length} 条映射`),
            ),
            h(
              'div',
              { className: 'qa-deps-flow-rows' },
              rows.map((mapping) => {
                const target = props.nodeById.get(mapping.targetInterfaceId)
                return h(
                  'div',
                  { key: mapping.id, className: 'qa-deps-flow-row' },
                  h('span', { className: 'qa-mono', title: mapping.sourceField }, mapping.sourceField),
                  h('span', { className: 'qa-deps-arrow' }, '→'),
                  h(
                    'span',
                    { className: 'qa-deps-flow-target' },
                    target ? h('span', { className: `qa-method qa-method-${methodClass(target.method)}` }, target.method) : null,
                    h('span', { className: 'qa-mono', title: target ? target.path : mapping.targetInterfaceId }, target ? target.path : mapping.targetInterfaceId),
                  ),
                  h(DependencyParamIn, { value: mapping.targetIn }),
                  h('span', { className: 'qa-mono', title: mapping.targetParam }, mapping.targetParam),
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
    if (props.mappings.length === 0) return h(Empty, { text: '没有匹配的参数映射。' })
    const nodeCell = (id: string): JSX.Element => {
      const node = props.nodeById.get(id)
      if (!node) return h('span', { className: 'qa-mono' }, id)
      return h(
        'span',
        { className: 'qa-deps-node-ref' },
        h('span', { className: `qa-method qa-method-${methodClass(node.method)}` }, node.method),
        h('span', { className: 'qa-mono' }, node.path),
      )
    }
    return h(
      'div',
      { className: 'qa-deps-table-wrap' },
      h(
        'table',
        { className: 'qa-table' },
        h(
          'thead',
          null,
          h(
            'tr',
            null,
            h('th', null, '源接口'),
            h('th', null, '源字段'),
            h('th', null, '目标接口'),
            h('th', null, '目标参数'),
            h('th', null, '参数位置'),
            h('th', null, '状态'),
            h('th', null, '依据'),
            h('th', null, '操作'),
          ),
        ),
        h(
          'tbody',
          null,
          props.mappings.map((mapping) =>
            h(
              'tr',
              { key: mapping.id },
              h('td', null, nodeCell(mapping.sourceInterfaceId)),
              h('td', null, h('span', { className: 'qa-mono' }, mapping.sourceField)),
              h('td', null, nodeCell(mapping.targetInterfaceId)),
              h('td', null, h('span', { className: 'qa-mono' }, mapping.targetParam)),
              h('td', null, h(DependencyParamIn, { value: mapping.targetIn })),
              h(
                'td',
                null,
                mapping.status === 'manual'
                  ? h('span', { className: 'qa-badge qa-badge-confirmed' }, '已确认')
                  : h('span', { className: 'qa-badge qa-badge-draft' }, '待验证'),
              ),
              h('td', { className: 'qa-deps-basis' }, mapping.basis, mapping.note ? h('div', { className: 'qa-hint' }, mapping.note) : null),
              h(
                'td',
                null,
                mapping.status === 'manual' && props.onDelete
                  ? h('button', { className: 'qa-btn', onClick: () => props.onDelete?.(mapping.id) }, '删除')
                  : h('span', { className: 'qa-hint' }, '—'),
              ),
            ),
          ),
        ),
      ),
    )
  }

  function DependencyGraphPage(): JSX.Element {
    const graph = useLoad<DependencyGraphData>(() => call('/qa/api/dependencies'), [])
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
    /** 手工映射的轻提示自动消失，避免切换筛选或 tab 后残留过期反馈。 */
    React.useEffect(() => {
      if (!mapMessage) return undefined
      const timer = window.setTimeout(() => setMapMessage(null), 5000)
      return () => window.clearTimeout(timer)
    }, [mapMessage])
    const createMapping = async (): Promise<void> => {
      if (!mapSource || !mapTarget || !mapField.trim() || !mapParam.trim()) {
        setMapMessage('请完整选择源/目标接口并填写字段与参数名')
        return
      }
      setMapBusy(true)
      setMapMessage(null)
      try {
        await call('/qa/api/dependencies/mappings', {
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
        setMapMessage('手工映射已保存（已确认）。')
        graph.reload()
      } catch (err) {
        setMapMessage(err instanceof Error ? err.message : String(err))
      } finally {
        setMapBusy(false)
      }
    }
    const deleteMapping = async (id: string): Promise<void> => {
      const confirmed = await qaConfirm('确定删除该条手工映射吗？删除后需重新登记源字段与目标参数。', { title: '删除手工映射' })
      if (!confirmed) return
      try {
        await call(`/qa/api/dependencies/${'mappings'}/${id}`, { method: 'DELETE' })
        graph.reload()
      } catch (err) {
        setMapMessage(err instanceof Error ? err.message : String(err))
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
      ? nodes.filter((node) => `${node.id} ${node.name} ${node.method} ${node.path} ${node.module}`.toLowerCase().includes(keyword))
      : nodes
    const filteredMappings = mappings.filter((mapping) => {
      if (statusFilter && mapping.status !== statusFilter) return false
      if (inFilter && mapping.targetIn !== inFilter) return false
      if (keyword) {
        const haystack = `${nodeText(mapping.sourceInterfaceId)} ${nodeText(mapping.targetInterfaceId)} ${mapping.sourceField} ${mapping.targetParam} ${mapping.basis}`.toLowerCase()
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
      { className: 'qa-deps-head' },
      h(
        'div',
        null,
        h(
          'h2',
          { className: 'qa-content-title', style: { display: 'flex', alignItems: 'center', gap: 8 } },
          '接口依赖图谱',
          h('span', { className: 'qa-exp-badge' }, '实验性'),
          h(QaInfoTip, { text: '从响应字段到请求参数，查看每一条数据传递关系' }),
        ),
      ),
      h(
        'div',
        { className: 'qa-row' },
        h(
          'button',
          {
            type: 'button',
            className: 'qa-btn',
            disabled: graph.loading || nodes.length === 0,
            onClick: () => {
              const sampleMappings = relatedMappings.slice(0, 15).map(
                (m) => `  - ${m.sourceInterfaceId}.${m.sourceField} → ${m.targetInterfaceId}.${m.targetParam}（${m.targetIn}）`,
              )
              void startTestModeAiTask({
                title: activeSelectedId
                  ? `请围绕接口 ${activeSelectedId} 的依赖链路编排一条接口节点流草稿：`
                  : '请根据当前接口依赖图谱编排一条核心业务节点流草稿：',
                skill: 'qa-api-case-orchestration',
                instruction:
                  '请依据 `qa-api-case-orchestration` 技能完成以下工作：\n1. 调用 `qa_list_interfaces` 核对链路中接口的入参、请求体与响应结构。\n2. 调用 `qa_create_scenario` 创建节点流草稿，串联各步变量提取（`extracts`）与 `{{变量}}` 注入，并补充核心断言。\n3. 输出节点流编号与变量传递清单。',
                context: [
                  activeSelectedId ? `- 聚焦接口：${nodeText(activeSelectedId)}` : `- 范围：全量依赖图谱（${nodes.length} 个接口，${mappings.length} 条映射）`,
                  sampleMappings.length > 0 ? `- 关键参数传递关系：\n${sampleMappings.join('\n')}` : '- 暂无映射记录，请先结合接口列表梳理上下游关系。',
                ].join('\n'),
              })
            },
          },
          'AI 生成节点流',
        ),
        h(
          'button',
          { type: 'button', className: 'qa-btn qa-btn-primary', onClick: retry, disabled: graph.loading },
          '刷新关系',
        ),
      ),
    )
    const errorPanel = graph.error
      ? h(
          'div',
          { className: 'qa-panel qa-deps-error' },
          h(
            'div',
            { className: 'qa-deps-error-body' },
            h('div', { className: 'qa-error' }, graph.error),
            h('button', { type: 'button', className: 'qa-btn', onClick: retry }, '重试'),
          ),
        )
      : null

    if (!data) {
      return h(
        'div',
        { className: 'qa-stack' },
        header,
        errorPanel ?? h('div', { className: 'qa-panel' }, h(Empty, { text: '加载中…' })),
      )
    }

    const stats = data.stats
    const kpis = h(
      'div',
      { className: 'qa-grid' },
      h(DependencyKpi, { label: '已登记接口', value: stats?.registeredInterfaces ?? nodes.length }),
      h(DependencyKpi, { label: '已关联接口', value: stats?.linkedInterfaces ?? 0 }),
      h(DependencyKpi, { label: '参数映射', value: stats?.mappingCount ?? mappings.length }),
      h(DependencyKpi, { label: '待验证映射', value: stats?.pendingCount ?? 0, warn: true }),
    )

    if (nodes.length === 0) {
      return h(
        'div',
        { className: 'qa-stack' },
        header,
        errorPanel,
        kpis,
        h(
          'div',
          { className: 'qa-panel' },
          h(Empty, { text: '还没有接口依赖关系。先在接口管理导入 OpenAPI 文档，再来查看参数流向。' }),
        ),
      )
    }

    return h(
      'div',
      { className: 'qa-stack' },
      header,
      graph.loading ? h('div', { className: 'qa-deps-loading' }, '加载中…') : null,
      errorPanel,
      kpis,
      h(
        'div',
        { className: 'qa-filter-bar qa-deps-toolbar' },
        h('input', {
          className: 'qa-input qa-filter-search',
          value: query,
          placeholder: '搜索接口、源字段、目标参数或依据…',
          'aria-label': '搜索接口、源字段、目标参数或依据',
          onChange: (event: React.ChangeEvent<HTMLInputElement>) => setQuery(event.target.value),
        }),
        h(
          QaSelect,
          {
            className: 'qa-select',
            value: statusFilter,
            'aria-label': '按映射状态筛选',
            onChange: (event: React.ChangeEvent<HTMLSelectElement>) => setStatusFilter(event.target.value),
          },
          h('option', { value: '' }, '全部状态'),
          h('option', { value: 'inferred' }, '待验证'),
          h('option', { value: 'manual' }, '已确认'),
        ),
        h(
          QaSelect,
          {
            className: 'qa-select',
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
        hasFilter ? h('button', { type: 'button', className: 'qa-btn', onClick: resetFilters }, '清空筛选') : null,
      ),
      h(
        'div',
        { className: 'qa-panel' },
        h(
          'div',
          { className: 'qa-panel-head' },
          h('h3', null, '手工映射', h(QaInfoTip, { text: '字段名推断不准时手工补充；手工映射视为人工确认，可随时删除。' })),
          h(
            'div',
            { className: 'qa-row', style: { gap: 8 } },
            mapOpen
              ? h('button', { type: 'button', className: 'qa-btn qa-btn-primary qa-btn-sm', disabled: mapBusy, onClick: () => { void createMapping() } }, mapBusy ? '保存中…' : '保存映射')
              : null,
            h('button', { type: 'button', className: `qa-btn qa-btn-sm${mapOpen ? '' : ' qa-btn-primary'}`, onClick: () => setMapOpen((v) => !v) }, mapOpen ? '收起' : '新增映射'),
          ),
        ),
        mapOpen
          ? h(
              'div',
              { style: { padding: '16px 18px', display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(190px, 100%), 1fr))', gap: 12, alignItems: 'end' } },
              h(
                Field,
                { label: '源接口' },
                h(QaSelect, { value: mapSource, 'aria-label': '源接口', onChange: (event: React.ChangeEvent<HTMLSelectElement>) => setMapSource(event.target.value) },
                  h('option', { value: '' }, '选择源接口…'),
                  nodes.map((node) => h('option', { key: node.id, value: node.id }, `${node.id} ${node.method} ${node.path}`)),
                ),
              ),
              h(Field, { label: '源字段' }, h('input', { className: 'qa-input', value: mapField, placeholder: '例如 data.token', onChange: (event: React.ChangeEvent<HTMLInputElement>) => setMapField(event.target.value) })),
              h(
                Field,
                { label: '目标接口' },
                h(QaSelect, { value: mapTarget, 'aria-label': '目标接口', onChange: (event: React.ChangeEvent<HTMLSelectElement>) => setMapTarget(event.target.value) },
                  h('option', { value: '' }, '选择目标接口…'),
                  nodes.map((node) => h('option', { key: node.id, value: node.id }, `${node.id} ${node.method} ${node.path}`)),
                ),
              ),
              h(Field, { label: '目标参数' }, h('input', { className: 'qa-input', value: mapParam, placeholder: '例如 product_id', onChange: (event: React.ChangeEvent<HTMLInputElement>) => setMapParam(event.target.value) })),
              h(
                Field,
                { label: '参数位置' },
                h(QaSelect, { value: mapIn, 'aria-label': '参数位置', onChange: (event: React.ChangeEvent<HTMLSelectElement>) => setMapIn(event.target.value) },
                  ['path', 'query', 'header', 'body'].map((value) => h('option', { key: value, value }, value)),
                ),
              ),
            )
          : null,
        mapMessage ? h('div', { className: 'qa-hint', style: { padding: '0 18px 14px' } }, mapMessage) : null,
      ),
      h(
        'div',
        { className: 'qa-deps-layout' },
        h(DependencyCatalog, {
          nodes,
          visibleNodes,
          selectedId: activeSelectedId,
          onSelect: setSelectedId,
        }),
        h(
          'div',
          { className: 'qa-panel qa-deps-main' },
          h(
            'div',
            { className: 'qa-deps-tabs', role: 'tablist', 'aria-label': '依赖图谱视图' },
            DEPENDENCY_TABS.map((item) =>
              h(
                'button',
                {
                  key: item.id,
                  type: 'button',
                  role: 'tab',
                  'aria-selected': tab === item.id,
                  className: `qa-tab${tab === item.id ? ' qa-tab-active' : ''}`,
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
              : h(DependencyMappingTable, { mappings: relatedMappings, nodeById, onDelete: (id) => { void deleteMapping(id) } }),
        ),
      ),
    )
  }



  return { DependencyGraphPage }
}
