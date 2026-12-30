/**
 * 数据库配置模块：表结构、数据分页筛选与字段业务映射。
 */
import type React from 'react'
import type { ClientKit } from '../kit.js'
import {
  renderDbValue,
  type DbConnectionItem,
  type DbFieldMapping,
  type DbTableDetail,
  type DbTableRow,
} from './db-shared.js'
import { toErrorMessage } from '../../shared/utils.js'

export function createDbSchemaPage(kit: ClientKit) {
  const {
    React,
    h,
    useState,
    call,
    useLoad,
    usePageAction,
    navigateWorkbench,
    confirmDialog,
    startTestModeAiTask,
    nowText,
    Button,
    Select,
    ErrorBanner,
    Drawer,
    Empty,
    Field,
    RowActions,
    TableFrame,
    Pager,
    usePaged,
  } = kit

  function DbSchemaPage(): JSX.Element {
    const connections = useLoad<{ items: DbConnectionItem[] }>(() => call('/tp/api/db/connections'), [])
    const [connectionId, setConnectionId] = useState('')
    const [tableName, setTableName] = useState('')
    const [tableSearch, setTableSearch] = useState('')
    const [activeTab, setActiveTab] = useState<'structure' | 'data' | 'mapping'>('data')
    const [filterColumn, setFilterColumn] = useState('')
    const [filterInput, setFilterInput] = useState('')
    const [appliedFilter, setAppliedFilter] = useState<{ col: string; val: string }>({ col: '', val: '' })
    const [page, setPage] = useState(1)
    const [mappingOpen, setMappingOpen] = useState(false)
    const [mappingEditing, setMappingEditing] = useState(false)
    const [mappingOriginal, setMappingOriginal] = useState<{ table: string; column: string } | null>(null)
    const [mappingTable, setMappingTable] = useState('')
    const [mappingColumn, setMappingColumn] = useState('')
    const [mappingName, setMappingName] = useState('')
    const [mappingDesc, setMappingDesc] = useState('')
    const [mappingError, setMappingError] = useState('')
    const [mappingBusy, setMappingBusy] = useState(false)
    const [pageError, setPageError] = useState<string | null>(null)

    usePageAction<{ connectionId?: string }>('db:open-schema', (payload) => {
      if (payload?.connectionId) {
        setConnectionId(payload.connectionId)
        setTableName('')
        setPage(1)
      }
    })

    const items = connections.data?.items ?? []
    const selectedId = items.some((i) => i.id === connectionId) ? connectionId : (items[0]?.id ?? '')
    const activeConn = items.find((i) => i.id === selectedId) ?? null
    const tables = useLoad<{ tables: DbTableRow[]; schemaName?: string; fetchedAt?: string }>(
      () =>
        selectedId
          ? call(`/tp/api/db/connections/${selectedId}/tables`)
          : Promise.resolve({ tables: [] as DbTableRow[] }),
      [selectedId],
    )
    const allTableRows = tables.data?.tables ?? []
    const keyword = tableSearch.trim().toLowerCase()
    const tableRows = keyword
      ? allTableRows.filter((r) => `${r.schema ?? ''} ${r.name}`.toLowerCase().includes(keyword))
      : allTableRows
    const selectedTableObj = allTableRows.find((item) => item.name === tableName) ?? tableRows[0] ?? null
    const selectedTable = selectedTableObj?.name ?? ''
    const selectedTableFull =
      selectedTableObj?.schema && selectedTableObj.schema !== 'main'
        ? `${selectedTableObj.schema}.${selectedTableObj.name}`
        : selectedTable

    const detail = useLoad<DbTableDetail>(() => {
      if (!selectedId || !selectedTable)
        return Promise.resolve({ name: '', columns: [], rows: [], rowCount: 0, page: 1, pageSize: 20, totalPages: 1 })
      const qs = new URLSearchParams({ page: String(page), pageSize: '20' })
      if (appliedFilter.col && appliedFilter.val) {
        qs.set('filterColumn', appliedFilter.col)
        qs.set('filterValue', appliedFilter.val)
      }
      return call(
        `/tp/api/db/connections/${selectedId}/tables/${encodeURIComponent(selectedTableFull)}?${qs.toString()}`,
      )
    }, [selectedId, selectedTableFull, page, appliedFilter.col, appliedFilter.val])

    const cols = detail.data?.columns ?? []
    const effectiveFilterCol =
      filterColumn && cols.some((c) => c.name === filterColumn) ? filterColumn : (cols[0]?.name ?? '')
    const rows = detail.data?.rows ?? []
    const dataColumns = cols.length > 0 ? cols.map((c) => c.name) : rows.length > 0 ? Object.keys(rows[0]) : []
    const totalPages = detail.data?.totalPages ?? 1
    const schemaGroupName = tables.data?.schemaName || activeConn?.database || 'main'
    const allMappings = activeConn?.fieldMappings ?? []
    const tableMappings = allMappings.filter((m) => m.table === selectedTableFull || m.table === selectedTable)
    const pagedCols = usePaged(cols)
    const pagedMappings = usePaged(tableMappings)

    const openMappingCreate = (): void => {
      setMappingEditing(false)
      setMappingOriginal(null)
      setMappingTable(selectedTableFull)
      setMappingColumn(cols[0]?.name ?? '')
      setMappingName('')
      setMappingDesc('')
      setMappingError('')
      setMappingOpen(true)
    }
    const openMappingEdit = (mapping: DbFieldMapping): void => {
      setMappingEditing(true)
      setMappingOriginal({ table: mapping.table, column: mapping.column })
      setMappingTable(mapping.table)
      setMappingColumn(mapping.column)
      setMappingName(mapping.businessName)
      setMappingDesc(mapping.description)
      setMappingError('')
      setMappingOpen(true)
    }
    const saveMapping = async (): Promise<void> => {
      const name = mappingName.trim()
      if (!name) {
        setMappingError('请填写业务字段名')
        return
      }
      if (!mappingColumn) {
        setMappingError('请选择字段')
        return
      }
      const targetTable = mappingTable || selectedTableFull
      const isOriginal = (m: DbFieldMapping): boolean =>
        Boolean(mappingOriginal && m.table === mappingOriginal.table && m.column === mappingOriginal.column)
      const duplicate = allMappings.some((m) => m.table === targetTable && m.column === mappingColumn && !isOriginal(m))
      if (duplicate) {
        setMappingError(`${mappingColumn} 已配置字段映射，请直接编辑该条记录`)
        return
      }
      setMappingBusy(true)
      setMappingError('')
      try {
        const entry: DbFieldMapping = {
          table: targetTable,
          column: mappingColumn,
          businessName: name,
          description: mappingDesc.trim(),
          status: 'confirmed',
          createdBy: 'human',
          updatedAt: new Date().toISOString(),
        }
        const next = [
          ...allMappings.filter((m) => !isOriginal(m) && !(m.table === targetTable && m.column === mappingColumn)),
          entry,
        ]
        await call(`/tp/api/db/connections/${selectedId}`, {
          method: 'PATCH',
          body: JSON.stringify({ fieldMappings: next }),
        })
        setMappingOpen(false)
        connections.reload()
      } catch (error) {
        setMappingError(error instanceof Error ? error.message : '保存字段映射失败')
      } finally {
        setMappingBusy(false)
      }
    }
    const removeMapping = async (mapping: DbFieldMapping): Promise<void> => {
      if (
        !(await confirmDialog(
          `删除字段映射「${mapping.businessName}」（${mapping.table}.${mapping.column}）？该操作不可撤销。`,
          { title: '删除字段映射', confirmLabel: '删除映射', danger: true },
        ))
      )
        return
      setPageError(null)
      try {
        const next = allMappings.filter((m) => !(m.table === mapping.table && m.column === mapping.column))
        await call(`/tp/api/db/connections/${selectedId}`, {
          method: 'PATCH',
          body: JSON.stringify({ fieldMappings: next }),
        })
        connections.reload()
      } catch (err) {
        setPageError(toErrorMessage(err))
      }
    }

    const confirmMappingDraft = async (mapping: DbFieldMapping): Promise<void> => {
      setPageError(null)
      try {
        const next = allMappings.map((m) =>
          m.table === mapping.table && m.column === mapping.column
            ? { ...m, status: 'confirmed' as const, updatedAt: new Date().toISOString() }
            : m,
        )
        await call(`/tp/api/db/connections/${selectedId}`, {
          method: 'PATCH',
          body: JSON.stringify({ fieldMappings: next }),
        })
        connections.reload()
      } catch (err) {
        setPageError(toErrorMessage(err))
      }
    }
    const launchAiMappingDraft = async (): Promise<void> => {
      if (!activeConn || !selectedTableFull) return
      const colSummary = cols
        .slice(0, 40)
        .map((c) => `${c.name}(${c.type || 'unknown'}${c.comment ? `, 注释: ${c.comment}` : ''})`)
        .join('、')
      await startTestModeAiTask({
        title: `为数据表 ${selectedTableFull} 生成字段业务含义映射草稿`,
        skill: 'db-sql-assistant',
        context: [
          `数据库连接：${activeConn.id}（${activeConn.name}，${activeConn.kind ?? 'sqlite'}）`,
          `目标数据表：${selectedTableFull}`,
          `字段列表（共 ${cols.length} 列）：${colSummary || '请先执行 tp db schema 获取'}`,
        ].join('\n'),
        instruction: [
          '请依据 `db-sql-assistant` 技能为该表生成字段业务含义映射草稿（L1 写入）：',
          `1. 结合字段名、类型与注释推理每个字段的中文业务名称、简明说明及是否敏感字段（sensitive）；`,
          `2. 调用 \`tp db field-mappings ${activeConn.id} --stdin\` 写入 L1 草稿（不会覆盖已人工确认的映射）；`,
          '3. 汇报本次生成的草稿条数与标记为敏感的字段，提示用户在「表结构与映射」页确认生效。',
        ].join('\n'),
      })
    }
    const selectTable = (name: string): void => {
      setTableName(name)
      setFilterColumn('')
      setFilterInput('')
      setAppliedFilter({ col: '', val: '' })
      setPage(1)
    }

    return h(
      'div',
      { className: 'tp-stack' },
      h(ErrorBanner, { error: pageError ?? connections.error ?? detail.error }),
      h(
        'div',
        { className: 'tp-toolbar' },
        h(
          'div',
          { className: 'tp-toolbar-info' },
          h(
            Select,
            {
              className: 'tp-select',
              value: selectedId,
              onChange: (event: React.ChangeEvent<HTMLSelectElement>) => {
                setConnectionId(event.target.value)
                selectTable('')
              },
              'aria-label': '选择数据库',
            },
            items.length > 0
              ? items.map((item) => h('option', { key: item.id, value: item.id }, `数据库 ${item.name}`))
              : h('option', { value: '' }, '暂无数据库连接'),
          ),
          tables.data?.fetchedAt
            ? h('span', { className: 'tp-hint' }, `结构读取于 ${nowText(tables.data.fetchedAt)}`)
            : null,
        ),
        h(
          'div',
          { className: 'tp-toolbar-actions' },
          h(
            Button,
            {
              size: 'sm',
              onClick: () => {
                tables.reload()
                detail.reload()
              },
            },
            '重新读取',
          ),
        ),
      ),
      items.length === 0
        ? h(Empty, {
            text: '暂无数据库连接',
            hint: '请先在「数据库连接」新建 MySQL / PostgreSQL / SQLite 连接。',
            action: h(
              Button,
              { variant: 'default', onClick: () => navigateWorkbench('db', 'connections') },
              '去配置连接',
            ),
          })
        : tables.error
          ? h(Empty, {
              text: '无法读取数据库表结构',
              hint: tables.error,
              action: h(
                'div',
                { className: 'tp-row tp-gap-2' },
                h(
                  Button,
                  {
                    variant: 'default',
                    onClick: () => {
                      tables.reload()
                      detail.reload()
                    },
                  },
                  '重试',
                ),
                h(Button, { onClick: () => navigateWorkbench('db', 'connections') }, '检查连接'),
              ),
            })
          : h(
              'div',
              { className: 'tp-db-explorer' },
              h(
                'div',
                { className: 'tp-db-tree-card' },
                h(
                  'div',
                  { className: 'tp-row tp-flex-between' },
                  h('strong', { className: 'tp-text-base' }, '数据表'),
                  h('span', { className: 'tp-hint' }, `${allTableRows.length} 张`),
                ),
                h('input', {
                  className: 'tp-input tp-w-full',
                  placeholder: '搜索表或字段',
                  value: tableSearch,
                  onChange: (event: React.ChangeEvent<HTMLInputElement>) => setTableSearch(event.target.value),
                }),
                h(
                  'div',
                  { className: 'tp-hint tp-text-sm tp-fw-500', style: { padding: '2px 4px' } },
                  `▾ ${schemaGroupName}`,
                ),
                tables.loading
                  ? h('div', { className: 'tp-hint tp-p-2' }, '正在读取表结构…')
                  : tableRows.length === 0
                    ? h('div', { className: 'tp-hint tp-p-2' }, '没有匹配的数据表')
                    : h(
                        'div',
                        { className: 'tp-db-tree-list' },
                        tableRows.map((row) =>
                          h(
                            'button',
                            {
                              key: `${row.schema ?? ''}.${row.name}`,
                              type: 'button',
                              className: `tp-db-tree-item${row.name === selectedTable ? ' tp-db-tree-item-active' : ''}`,
                              onClick: () => selectTable(row.name),
                            },
                            h(
                              'svg',
                              {
                                width: 13,
                                height: 13,
                                viewBox: '0 0 16 16',
                                fill: 'none',
                                style: { flex: '0 0 auto', opacity: 0.7 },
                                'aria-hidden': 'true',
                              },
                              h('rect', {
                                x: 2.2,
                                y: 3,
                                width: 11.6,
                                height: 10,
                                rx: 1.5,
                                stroke: 'currentColor',
                                strokeWidth: 1.2,
                              }),
                              h('path', { d: 'M2.2 6.5h11.6M6.5 6.5V13', stroke: 'currentColor', strokeWidth: 1.15 }),
                            ),
                            h('span', { className: 'tp-ellipsis' }, row.name),
                          ),
                        ),
                      ),
              ),
              h(
                'div',
                { className: 'tp-stack tp-min-w-0' },
                h(
                  'div',
                  { className: 'tp-tabs', role: 'tablist' },
                  h(
                    'button',
                    {
                      type: 'button',
                      role: 'tab',
                      'aria-selected': activeTab === 'structure',
                      className: `tp-tab${activeTab === 'structure' ? ' tp-tab-active' : ''}`,
                      onClick: () => setActiveTab('structure'),
                    },
                    '结构',
                  ),
                  h(
                    'button',
                    {
                      type: 'button',
                      role: 'tab',
                      'aria-selected': activeTab === 'data',
                      className: `tp-tab${activeTab === 'data' ? ' tp-tab-active' : ''}`,
                      onClick: () => setActiveTab('data'),
                    },
                    '数据',
                  ),
                  h(
                    'button',
                    {
                      type: 'button',
                      role: 'tab',
                      'aria-selected': activeTab === 'mapping',
                      className: `tp-tab${activeTab === 'mapping' ? ' tp-tab-active' : ''}`,
                      onClick: () => setActiveTab('mapping'),
                    },
                    `字段映射（${tableMappings.length}）`,
                  ),
                ),
                h(
                  'div',
                  { className: 'tp-panel' },
                  h(
                    'div',
                    { className: 'tp-panel-head' },
                    h('h3', null, selectedTableFull || '请选择数据表'),
                    h(
                      'span',
                      { className: 'tp-hint' },
                      detail.data
                        ? `共 ${detail.data.rowCount} 条记录 · ${cols.length} 个字段 · ${tableMappings.length} 条字段映射`
                        : '',
                    ),
                  ),
                  activeTab === 'structure'
                    ? cols.length === 0
                      ? h(Empty, { text: detail.loading ? '正在加载字段定义…' : '选择左侧数据表查看结构' })
                      : h(
                          React.Fragment,
                          null,
                          h(
                            TableFrame,
                            {
                              className: 'tp-table',
                              tableId: 'db-schema-columns',
                              columns: [
                                { label: '字段名', width: '20%', align: 'left', narrow: 'primary' },
                                { label: '类型', width: '16%', align: 'left', compact: true, narrow: 'secondary' },
                                { label: '可空', width: '8%', align: 'center', compact: true, narrow: 'hidden' },
                                { label: '主键', width: '8%', align: 'center', compact: true, narrow: 'badge' },
                                { label: '默认值', width: '18%', align: 'left', narrow: 'hidden' },
                                { label: '说明', width: '30%', align: 'left', narrow: 'secondary' },
                              ],
                            },
                            h(
                              'tbody',
                              null,
                              pagedCols.items.map((col, idx) => {
                                const nullable =
                                  col.nullable !== undefined ? col.nullable : Number(col.notnull ?? 0) === 0
                                const isPk = col.primaryKey !== undefined ? col.primaryKey : Number(col.pk ?? 0) > 0
                                const defVal = col.defaultValue !== undefined ? col.defaultValue : col.dflt_value
                                return h(
                                  'tr',
                                  { key: idx },
                                  h('td', { className: 'tp-mono' }, col.name),
                                  h('td', null, col.type || '—'),
                                  h('td', null, nullable ? '是' : '否'),
                                  h(
                                    'td',
                                    null,
                                    isPk ? h('span', { className: 'tp-badge tp-badge-confirmed' }, 'PK') : '—',
                                  ),
                                  h(
                                    'td',
                                    { className: 'tp-mono' },
                                    defVal === null || defVal === undefined ? '—' : String(defVal),
                                  ),
                                  h('td', { className: 'tp-hint' }, col.comment || '—'),
                                )
                              }),
                            ),
                          ),
                          h(Pager, { page: pagedCols.page, total: cols.length, onPage: pagedCols.setPage }),
                        )
                    : activeTab === 'mapping'
                      ? h(
                          'div',
                          { className: 'tp-stack tp-px-4 tp-py-3' },
                          h(
                            'div',
                            { className: 'tp-row tp-flex-between tp-flex-wrap tp-gap-2' },
                            h(
                              'span',
                              { className: 'tp-hint' },
                              `共 ${tableMappings.length} 条 · 连接内合计 ${allMappings.length} 条；字段映射用于把数据库字段与业务字段名、用例断言字段对齐。`,
                            ),
                            h(
                              'div',
                              { className: 'tp-row tp-gap-1' },
                              h(
                                'button',
                                {
                                  type: 'button',
                                  className: 'tp-btn tp-btn-sm',
                                  disabled: cols.length === 0 || !activeConn,
                                  'data-testid': 'db-ai-field-mappings',
                                  onClick: () => {
                                    void launchAiMappingDraft()
                                  },
                                },
                                'AI 生成字段映射草稿',
                              ),
                              h(
                                Button,
                                {
                                  size: 'sm',
                                  variant: 'primary',
                                  disabled: cols.length === 0,
                                  onClick: openMappingCreate,
                                },
                                '新建字段映射',
                              ),
                            ),
                          ),
                          cols.length === 0
                            ? h(Empty, { text: '请先选择左侧数据表' })
                            : tableMappings.length === 0
                              ? h(Empty, {
                                  text: '当前数据表暂无字段映射',
                                  hint: '建立映射后，可在 SQL 查询与 AI 生成 SQL 时按业务字段名理解表结构。',
                                  action: h(Button, { onClick: openMappingCreate }, '新建字段映射'),
                                })
                              : h(
                                  React.Fragment,
                                  null,
                                  h(
                                    TableFrame,
                                    {
                                      className: 'tp-table',
                                      tableId: 'db-schema-mappings',
                                      columns: [
                                        { label: '字段', width: '18%', align: 'left', narrow: 'secondary' },
                                        { label: '业务字段名', width: '24%', align: 'left', narrow: 'primary' },
                                        { label: '映射说明', width: '28%', align: 'left', narrow: 'hidden' },
                                        {
                                          label: '更新时间',
                                          width: '15%',
                                          align: 'right',
                                          optional: true,
                                          compact: true,
                                          narrow: 'hidden',
                                        },
                                        { label: '操作', width: '15%', align: 'center' },
                                      ],
                                    },
                                    h(
                                      'tbody',
                                      null,
                                      pagedMappings.items.map((mapping) =>
                                        h(
                                          'tr',
                                          { key: `${mapping.table}.${mapping.column}` },
                                          h('td', { className: 'tp-mono' }, mapping.column),
                                          h(
                                            'td',
                                            null,
                                            h(
                                              'div',
                                              { className: 'tp-row tp-items-center tp-gap-1' },
                                              h('strong', null, mapping.businessName),
                                              mapping.status === 'draft'
                                                ? h('span', { className: 'tp-pill tp-pill-amber' }, 'AI 草稿')
                                                : null,
                                            ),
                                          ),
                                          h('td', null, mapping.description || '—'),
                                          h(
                                            'td',
                                            { className: 'tp-nowrap tp-hint' },
                                            mapping.updatedAt ? nowText(mapping.updatedAt) : '—',
                                          ),
                                          h(
                                            'td',
                                            { className: 'tp-table-actions' },
                                            h(RowActions, {
                                              direct: [
                                                ...(mapping.status === 'draft'
                                                  ? [
                                                      {
                                                        label: '确认',
                                                        onClick: () => {
                                                          void confirmMappingDraft(mapping)
                                                        },
                                                      },
                                                    ]
                                                  : []),
                                                { label: '编辑', onClick: () => openMappingEdit(mapping) },
                                              ],
                                              overflow: [
                                                {
                                                  label: '删除',
                                                  danger: true,
                                                  onClick: () => {
                                                    void removeMapping(mapping)
                                                  },
                                                },
                                              ],
                                            }),
                                          ),
                                        ),
                                      ),
                                    ),
                                  ),
                                  h(Pager, {
                                    page: pagedMappings.page,
                                    total: tableMappings.length,
                                    onPage: pagedMappings.setPage,
                                  }),
                                ),
                        )
                      : h(
                          'div',
                          { className: 'tp-stack tp-px-4 tp-py-3' },
                          h(
                            'div',
                            { className: 'tp-row tp-items-center' },
                            h(
                              Select,
                              {
                                value: effectiveFilterCol,
                                onChange: (event: React.ChangeEvent<HTMLSelectElement>) =>
                                  setFilterColumn(event.target.value),
                                'aria-label': '筛选字段',
                              },
                              cols.map((c) => h('option', { key: c.name, value: c.name }, c.name)),
                            ),
                            h('input', {
                              className: 'tp-input',
                              'data-no-search-icon': '1',
                              value: filterInput,
                              onChange: (event: React.ChangeEvent<HTMLInputElement>) =>
                                setFilterInput(event.target.value),
                              onKeyDown: (event: React.KeyboardEvent<HTMLInputElement>) => {
                                if (event.key === 'Enter') {
                                  setPage(1)
                                  setAppliedFilter({ col: effectiveFilterCol, val: filterInput.trim() })
                                }
                              },
                              placeholder: '字段等于…',
                              style: { width: 220 },
                            }),
                            h(
                              Button,
                              {
                                size: 'sm',
                                disabled: detail.loading || !detail.data,
                                onClick: () => {
                                  setPage(1)
                                  setAppliedFilter({ col: effectiveFilterCol, val: filterInput.trim() })
                                },
                              },
                              '筛选',
                            ),
                            appliedFilter.val
                              ? h(
                                  Button,
                                  {
                                    size: 'sm',
                                    onClick: () => {
                                      setFilterInput('')
                                      setAppliedFilter({ col: '', val: '' })
                                      setPage(1)
                                    },
                                  },
                                  '重置',
                                )
                              : null,
                            h(
                              Button,
                              {
                                size: 'sm',
                                disabled: detail.loading || Boolean(tables.error),
                                onClick: () => detail.reload(),
                              },
                              '刷新数据',
                            ),
                          ),
                          detail.loading
                            ? h(Empty, { text: '加载数据中…' })
                            : rows.length === 0
                              ? h(Empty, { text: '暂无数据记录' })
                              : h(
                                  TableFrame,
                                  {
                                    className: 'tp-table',
                                    tableId: 'db-schema-preview',
                                    narrowMode: 'table',
                                    columns: dataColumns.map((col) => ({ label: col, align: 'left' as const })),
                                  },
                                  h(
                                    'tbody',
                                    null,
                                    rows.map((row, rIdx) =>
                                      h(
                                        'tr',
                                        { key: rIdx },
                                        dataColumns.map((col) =>
                                          h('td', { key: col, className: 'tp-mono' }, renderDbValue(row[col])),
                                        ),
                                      ),
                                    ),
                                  ),
                                ),
                          h(
                            'div',
                            { className: 'tp-row tp-flex-between tp-pt-2', style: { position: 'relative', zIndex: 1 } },
                            h(
                              'span',
                              { className: 'tp-hint' },
                              `第 ${page} / ${totalPages} 页 · 共 ${detail.data?.rowCount ?? 0} 条`,
                            ),
                            h(
                              'div',
                              { className: 'tp-row' },
                              h(
                                Button,
                                { size: 'sm', disabled: page <= 1, onClick: () => setPage((p) => Math.max(1, p - 1)) },
                                '上一页',
                              ),
                              h(
                                Button,
                                {
                                  size: 'sm',
                                  disabled: page >= totalPages,
                                  onClick: () => setPage((p) => Math.min(totalPages, p + 1)),
                                },
                                '下一页',
                              ),
                            ),
                          ),
                        ),
                ),
              ),
            ),
      mappingOpen
        ? h(
            Drawer,
            {
              title: mappingEditing ? `编辑字段映射 · ${mappingTable}.${mappingColumn}` : '新建字段映射',
              subtitle: '字段映射随数据库连接保存，用于把数据库字段与业务字段名、用例断言字段对齐。',
              onClose: () => setMappingOpen(false),
              footer: h(
                'div',
                { className: 'tp-drawer-foot-split' },
                h('span', { className: 'tp-hint tp-mono' }, `${mappingTable}.${mappingColumn || '—'}`),
                h(
                  'div',
                  { className: 'tp-drawer-foot-group' },
                  h(Button, { onClick: () => setMappingOpen(false) }, '取消'),
                  h(
                    Button,
                    {
                      variant: 'primary',
                      disabled: mappingBusy,
                      onClick: () => {
                        void saveMapping()
                      },
                    },
                    mappingBusy ? '保存中…' : '保存',
                  ),
                ),
              ),
            },
            h(
              'div',
              { className: 'tp-form' },
              h(Field, { label: '数据表' }, h('input', { className: 'tp-input', value: mappingTable, disabled: true })),
              h(
                Field,
                { label: '字段' },
                h(
                  Select,
                  {
                    className: 'tp-input',
                    value: mappingColumn,
                    onChange: (event: React.ChangeEvent<HTMLSelectElement>) => {
                      setMappingColumn(event.target.value)
                      setMappingError('')
                    },
                  },
                  cols.map((col) =>
                    h('option', { key: col.name, value: col.name }, `${col.name}${col.type ? ` · ${col.type}` : ''}`),
                  ),
                ),
              ),
              h(
                Field,
                { label: '业务字段名' },
                h('input', {
                  className: `tp-input${mappingError === '请填写业务字段名' ? ' tp-input-err' : ''}`,
                  value: mappingName,
                  placeholder: '例如：订单金额',
                  onChange: (event: React.ChangeEvent<HTMLInputElement>) => {
                    setMappingName(event.target.value)
                    setMappingError('')
                  },
                }),
              ),
              h(
                Field,
                { label: '映射说明（可选）' },
                h('textarea', {
                  value: mappingDesc,
                  placeholder: '说明该字段在业务与测试断言中的含义，例如：单位：分，退款时为负数',
                  onChange: (event: React.ChangeEvent<HTMLTextAreaElement>) => setMappingDesc(event.target.value),
                }),
              ),
              mappingError ? h('div', { className: 'tp-field-err' }, mappingError) : null,
            ),
          )
        : null,
    )
  }

  return { DbSchemaPage }
}
