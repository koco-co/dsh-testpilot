/**
 * 数据库配置模块：多引擎连接管理（PostgreSQL/MySQL/SQLite）、表结构与数据分页筛选、只读 SQL 查询与公共 SQL 模板库。
 */
import type React from 'react'
import type { ClientKit } from '../kit.js'
import { createDbSchemaPage } from './db-schema.js'
import { createDbQueryPage } from './db-query.js'
import {
  sqlParamNames,
  type DbConnectionItem,
  type DbEnvItem,
  type SqlSnippetItem,
  type SqlSnippetListData,
} from './db-shared.js'
import { toErrorMessage } from '../../shared/utils.js'

export type { DbConnectionItem }

export function createDbModule(kit: ClientKit) {
  const {
    React,
    h,
    useState,
    useEffect,
    call,
    useLoad,
    requestPageAction,
    confirmDialog,
    nowText,
    formatDate,
    Button,
    Select,
    Drawer,
    InfoTip,
    RowActions,
    TableFrame,
    PageHead,
    ErrorBanner,
    Empty,
    Field,
    StatCard,
    EntityRef,
    FilterBar,
    Pager,
    usePaged,
    showToast,
  } = kit

  const { DbSchemaPage } = createDbSchemaPage(kit)
  const { DbQueryPage } = createDbQueryPage(kit)

  function DbSharedSqlPage(): JSX.Element {
    const snippets = useLoad<SqlSnippetListData>(() => call('/tp/api/sqlsnippets'), [])
    const connections = useLoad<{ items: DbConnectionItem[] }>(() => call('/tp/api/db/connections'), [])
    const [query, setQuery] = useState('')
    const [filterConnection, setFilterConnection] = useState('')
    const [draft, setDraft] = useState<{ name: string; description: string; connectionId: string; sql: string }>({
      name: '',
      description: '',
      connectionId: '',
      sql: '',
    })
    const [initialDraft, setInitialDraft] = useState<{ name: string; description: string; connectionId: string; sql: string } | null>(null)
    const [editorOpen, setEditorOpen] = useState(false)
    const [editingId, setEditingId] = useState<string | null>(null)
    const [busy, setBusy] = useState(false)
    const [error, setError] = useState<string | null>(null)
    const [notice, setNotice] = useState<string | null>(null)
    useEffect(() => {
      if (notice) showToast.success(notice)
    }, [notice])
    const items = snippets.data?.items ?? []
    const connectionItems = connections.data?.items ?? []
    const counts = snippets.data?.counts ?? { total: 0, withConnection: 0, withParams: 0 }
    const connectionsById = new Map(connectionItems.map((item) => [item.id, item] as const))
    const keyword = query.trim().toLowerCase()
    const visible = items.filter((item) => {
      if (filterConnection && item.connectionId !== filterConnection) return false
      if (!keyword) return true
      return `${item.id} ${item.name} ${item.description} ${item.sql}`.toLowerCase().includes(keyword)
    })
    const pagedVisible = usePaged(visible)
    const latest = items.reduce((acc, item) => (item.meta.updatedAt > acc ? item.meta.updatedAt : acc), '')

    /** 按连接方言给出可直接执行的示例 SQL，避免默认示例与数据库类型不符。 */
    const sampleSql = (connectionId: string): string => {
      const kind = connectionsById.get(connectionId)?.kind ?? (connectionId ? 'sqlite' : 'sqlite')
      if (kind === 'mysql') return 'SELECT table_name FROM information_schema.tables WHERE table_schema = DATABASE() LIMIT 20'
      if (kind === 'postgresql') return "SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' LIMIT 20"
      return "SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name"
    }

    function openCreate(): void {
      const next = {
        name: '',
        description: '',
        connectionId: filterConnection,
        sql: sampleSql(filterConnection),
      }
      setEditingId(null)
      setDraft(next)
      setInitialDraft(next)
      setError(null)
      setNotice(null)
      setEditorOpen(true)
    }

    function openEdit(item: SqlSnippetItem): void {
      const next = { name: item.name, description: item.description, connectionId: item.connectionId ?? '', sql: item.sql }
      setEditingId(item.id)
      setDraft(next)
      setInitialDraft(next)
      setError(null)
      setNotice(null)
      setEditorOpen(true)
    }

    async function save(): Promise<void> {
      setBusy(true)
      setError(null)
      try {
        const body = JSON.stringify({
          name: draft.name.trim(),
          description: draft.description.trim(),
          connectionId: draft.connectionId || null,
          sql: draft.sql.trim(),
        })
        if (editingId) await call(`/tp/api/sqlsnippets/${editingId}`, { method: 'PATCH', body })
        else await call('/tp/api/sqlsnippets', { method: 'POST', body })
        setEditorOpen(false)
        setNotice(editingId ? '已保存修改' : '已新建公共 SQL')
        snippets.reload()
      } catch (err) {
        setError(toErrorMessage(err))
      } finally {
        setBusy(false)
      }
    }

    async function remove(item: SqlSnippetItem): Promise<void> {
      if (!(await confirmDialog(`删除公共 SQL「${item.name}」？该操作不可撤销。`, { title: '删除公共 SQL' }))) return
      setError(null)
      try {
        await call(`/tp/api/sqlsnippets/${item.id}`, { method: 'DELETE' })
        setNotice(`已删除 ${item.id}`)
        snippets.reload()
      } catch (err) {
        setError(toErrorMessage(err))
      }
    }

    function run(item: SqlSnippetItem): void {
      if (!item.connectionId) {
        setError('该公共 SQL 还没有绑定数据库连接：先编辑绑定连接，再到 SQL 查询页执行。')
        return
      }
      requestPageAction('db', 'sql-query', 'db:query-sql', { sql: item.sql, connectionId: item.connectionId, autoRun: true })
    }

    return h(
      'div',
      { className: 'tp-stack' },
      h(PageHead, {
        title: '公共 SQL',
        moduleId: 'db',
        subtitle: '保存常用只读 SQL 模板；可绑定数据库连接，一键在「SQL 查询」页带参运行。',
        actions: h(
          React.Fragment,
          null,
          h(Button, { size: 'sm', onClick: () => { snippets.reload(); connections.reload() } }, '刷新'),
          h(Button, { size: 'sm', variant: 'primary', onClick: openCreate }, '新建 SQL'),
        ),
      }),
      h(ErrorBanner, { error: snippets.error ?? connections.error ?? error }),
      notice ? h('div', { className: 'tp-hint' }, notice) : null,
      h(
        'div',
        { className: 'tp-kpis' },
        h(StatCard, { label: '模板总数', value: counts.total }),
        h(StatCard, { label: '已绑定连接', value: counts.withConnection }),
        h(StatCard, { label: '含绑定参数', value: counts.withParams }),
        h(StatCard, {
          label: '最近更新',
          value: latest ? formatDate(latest) : '—',
          hint: latest ? nowText(latest) : '还没有模板',
        }),
      ),
      h(
        'div',
        { className: 'tp-panel' },
        h(
          'div',
          { className: 'tp-panel-head' },
          h('h3', null, `公共 SQL（${visible.length}/${items.length}）`),
        ),
        h(
          FilterBar,
          { activeCount: [query, filterConnection].filter(Boolean).length, onReset: () => { setQuery(''); setFilterConnection('') } },
          h('input', {
            className: 'tp-input',
            placeholder: '搜索名称、描述或 SQL',
            value: query,
            onChange: (event: React.ChangeEvent<HTMLInputElement>) => setQuery(event.target.value),
            style: { flex: '1 1 220px', maxWidth: 300 },
          }),
          h(
            Select,
            {
              className: 'tp-select',
              value: filterConnection,
              onChange: (event: React.ChangeEvent<HTMLSelectElement>) => setFilterConnection(event.target.value),
              'aria-label': '按数据库连接筛选',
            },
            h('option', { value: '' }, '全部连接'),
            connectionItems.map((item) => h('option', { key: item.id, value: item.id }, `${item.id} · ${item.name}`)),
          ),
        ),
        visible.length === 0
          ? h(Empty, {
              text: items.length === 0 ? '暂无公共 SQL 模板' : '暂无匹配的公共 SQL',
              hint:
                items.length === 0
                  ? '把常用只读查询保存成模板，之后可绑定连接一键复用到 SQL 查询页。'
                  : '换一个关键词或筛选条件。',
              action:
                items.length === 0
                  ? h(Button, { variant: 'default', onClick: openCreate }, '新建公共 SQL')
                  : h(Button, { onClick: () => { setQuery(''); setFilterConnection('') } }, '清空筛选'),
            })
          : h(
              TableFrame,
              {
                className: 'tp-table tp-table-fixed tp-table-cols-fixed',
                tableId: 'db-shared-sql',
                columns: [
                  { label: '编号', width: '11%', compact: true },
                  { label: '名称', width: '31%' },
                  { label: '适用连接', width: '18%', optional: true },
                  { label: '参数', width: '12%', optional: true },
                  { label: '更新时间', width: '12%', optional: true, compact: true, align: 'right' },
                  { label: '操作', width: '16%', align: 'center' },
                ],
              },
              h(
                'tbody',
                null,
                pagedVisible.items.map((item) => {
                  const paramNames = sqlParamNames(item.sql)
                  const connection = item.connectionId ? connectionsById.get(item.connectionId) : undefined
                  return h(
                    'tr',
                    { key: item.id },
                    h('td', { className: 'tp-nowrap tp-mono' }, item.id),
                    h(
                      'td',
                      { className: 'tp-col-title' },
                      h('div', { className: 'tp-ellipsis', title: item.name }, item.name),
                      h('div', { className: 'tp-hint tp-ellipsis', title: item.sql }, item.description || item.sql.slice(0, 90)),
                    ),
                    h('td', null, connection ? h(EntityRef, { id: connection.id, name: connection.name }) : h('span', { className: 'tp-hint' }, '未绑定')),
                    h(
                      'td',
                      null,
                      paramNames.length === 0
                        ? h('span', { className: 'tp-hint' }, '—')
                        : paramNames.map((name) => h('span', { key: name, className: 'tp-tag' }, `{{${name}}}`)),
                    ),
                    h('td', { className: 'tp-nowrap tp-hint' }, nowText(item.meta.updatedAt)),
                    h(
                      'td',
                      { className: 'tp-table-actions' },
                      h(RowActions, {
                        direct: [
                          { label: '运行', onClick: () => run(item), title: item.connectionId ? '在 SQL 查询页带参运行' : '先编辑并绑定数据库连接' },
                          { label: '编辑', onClick: () => openEdit(item) },
                        ],
                        overflow: [
                          { label: '删除', danger: true, onClick: () => { void remove(item) } },
                        ],
                      }),
                    ),
                  )
                }),
              ),
            ),
        h(Pager, { page: pagedVisible.page, total: visible.length, onPage: pagedVisible.setPage }),
      ),
      editorOpen
        ? h(
            Drawer,
            {
              title: editingId ? `编辑公共 SQL · ${editingId}` : '新建公共 SQL',
              subtitle: '公共 SQL 只保存只读模板；执行仍走「SQL 查询」页的单条只读校验。',
              wide: true,
              dirty: initialDraft
                ? draft.name !== initialDraft.name ||
                  draft.description !== initialDraft.description ||
                  draft.connectionId !== initialDraft.connectionId ||
                  draft.sql !== initialDraft.sql
                : false,
              onClose: () => setEditorOpen(false),
              footer: h(
                'div',
                { className: 'tp-drawer-foot-split' },
                h('span', { className: 'tp-hint' }, editingId ? `模板编号：${editingId}` : '仅支持只读 SQL 语句'),
                h(
                  'div',
                  { className: 'tp-drawer-foot-group' },
                  h(Button, { onClick: () => setEditorOpen(false) }, '取消'),
                  h(
                    Button,
                    {
                      variant: 'primary',
                      disabled: busy || draft.name.trim() === '' || draft.sql.trim() === '',
                      onClick: () => { void save() },
                    },
                    busy ? '保存中…' : '保存',
                  ),
                ),
              ),
            },
            h(
              'div',
              { className: 'tp-form' },
              h(Field, { label: '名称' }, h('input', {
                className: 'tp-input',
                value: draft.name,
                placeholder: '例如：近 7 天订单数',
                onChange: (event: React.ChangeEvent<HTMLInputElement>) => setDraft({ ...draft, name: event.target.value }),
              })),
              h(Field, { label: '适用数据库连接（可选）' }, h(Select, {
                className: 'tp-input',
                value: draft.connectionId,
                onChange: (event: React.ChangeEvent<HTMLSelectElement>) => setDraft({ ...draft, connectionId: event.target.value }),
              },
                h('option', { value: '' }, '未绑定（运行时选连接）'),
                connectionItems.map((item) => h('option', { key: item.id, value: item.id }, `${item.id} · ${item.name}`)),
              )),
              h(Field, { label: '说明（可选）' }, h('input', {
                className: 'tp-input',
                value: draft.description,
                placeholder: '这个 SQL 用来验证什么？',
                onChange: (event: React.ChangeEvent<HTMLInputElement>) => setDraft({ ...draft, description: event.target.value }),
              })),
              h(Field, { label: 'SQL' }, h('textarea', {
                style: { minHeight: 180 },
                value: draft.sql,
                placeholder: "SELECT COUNT(*) AS total FROM orders WHERE created_at >= '{{since}}'",
                onChange: (event: React.ChangeEvent<HTMLTextAreaElement>) => setDraft({ ...draft, sql: event.target.value }),
              })),
              h('div', { className: 'tp-hint' }, "绑定参数用 {{name}} 占位；字符串参数请写在单引号里（如 '{{since}}'），运行时在 SQL 查询页填写 JSON 参数。"),
            ),
          )
        : null,
    )
  }

  function DbConnectionsPage(): JSX.Element {
    const list = useLoad<{ items: DbConnectionItem[] }>(() => call('/tp/api/db/connections'), [])
    const envs = useLoad<{ items: DbEnvItem[] }>(() => call('/tp/api/environments'), [])
    const [modalMode, setModalMode] = useState<'create' | 'edit' | null>(null)
    const [editingId, setEditingId] = useState<string | null>(null)
    const [kind, setKind] = useState<'postgresql' | 'mysql' | 'sqlite'>('mysql')
    const [environmentId, setEnvironmentId] = useState('')
    const [name, setName] = useState('')
    const [dbPath, setDbPath] = useState('examples/target/demo.sqlite')
    const [host, setHost] = useState('')
    const [port, setPort] = useState('3306')
    const [username, setUsername] = useState('')
    const [password, setPassword] = useState('')
    const [showPassword, setShowPassword] = useState(false)
    const [database, setDatabase] = useState('')
    const [note, setNote] = useState('')
    const [initialConnSnapshot, setInitialConnSnapshot] = useState<string | null>(null)
    const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({})
    const [busy, setBusy] = useState(false)
    const [error, setError] = useState<string | null>(null)
    const [message, setMessage] = useState<string | null>(null)
    const [query, setQuery] = useState('')
    const [kindFilter, setKindFilter] = useState('all')
    const [envFilter, setEnvFilter] = useState('')
    const [testState, setTestState] = useState<{ ok: true; count: number; detail: string } | { ok: false; message: string } | null>(null)

    const envItems = envs.data?.items ?? []
    const envNameMap = new Map(envItems.map((e) => [e.id, e.name]))
    const allItems = list.data?.items ?? []
    const items = allItems.filter((item) => {
      const itemKind = item.kind ?? 'sqlite'
      if (kindFilter !== 'all' && kindFilter !== itemKind) return false
      if (envFilter && (item.environmentId ?? '') !== envFilter) return false
      const keyword = query.trim().toLowerCase()
      if (!keyword) return true
      return `${item.id} ${item.name} ${item.host ?? ''} ${item.database ?? ''} ${item.path ?? ''} ${item.note ?? ''}`.toLowerCase().includes(keyword)
    })
    const pagedItems = usePaged(items)

    const resetForm = (nextKind: 'postgresql' | 'mysql' | 'sqlite' = 'mysql'): void => {
      setKind(nextKind)
      setEnvironmentId(envFilter || '')
      setName('')
      setDbPath('examples/target/demo.sqlite')
      setHost('')
      setPort(nextKind === 'postgresql' ? '5432' : '3306')
      setUsername('')
      setPassword('')
      setShowPassword(false)
      setDatabase('')
      setNote('')
      setFieldErrors({})
      setTestState(null)
      setError(null)
    }

    const openCreate = (): void => {
      resetForm('mysql')
      setEditingId(null)
      setInitialConnSnapshot(null)
      setModalMode('create')
    }

    const openEdit = (item: DbConnectionItem): void => {
      const itemKind = (item.kind ?? 'sqlite') as 'postgresql' | 'mysql' | 'sqlite'
      const nextEnv = item.environmentId ?? ''
      const nextPath = item.path || ''
      const nextHost = item.host || ''
      const nextPort = item.port ? String(item.port) : itemKind === 'postgresql' ? '5432' : '3306'
      const nextUser = item.username || ''
      const nextDb = item.database || ''
      const nextNote = item.note || ''
      setKind(itemKind)
      setEnvironmentId(nextEnv)
      setName(item.name)
      setDbPath(nextPath)
      setHost(nextHost)
      setPort(nextPort)
      setUsername(nextUser)
      setPassword('')
      setShowPassword(false)
      setDatabase(nextDb)
      setNote(nextNote)
      setInitialConnSnapshot(JSON.stringify({ kind: itemKind, environmentId: nextEnv, name: item.name, dbPath: nextPath, host: nextHost, port: nextPort, username: nextUser, password: '', database: nextDb, note: nextNote }))
      setFieldErrors({})
      setTestState(null)
      setError(null)
      setEditingId(item.id)
      setModalMode('edit')
    }

    const validateForm = (): boolean => {
      const errs: Record<string, string> = {}
      if (!name.trim()) errs.name = '请填写连接别名（例如 shop）'
      if (kind === 'sqlite') {
        if (!dbPath.trim()) errs.path = '请填写 SQLite 数据库文件路径'
      } else {
        if (!host.trim()) errs.host = '请填写主机地址'
        const portNum = Number(port)
        if (!port.trim() || !Number.isInteger(portNum) || portNum < 1 || portNum > 65535) errs.port = '端口需为 1~65535 的整数'
        if (!username.trim()) errs.username = '请填写用户名'
        if (!database.trim()) errs.database = '请填写库名'
      }
      setFieldErrors(errs)
      return Object.keys(errs).length === 0
    }

    const buildPayload = () => ({
      name: name.trim(),
      kind,
      environmentId: environmentId || null,
      path: kind === 'sqlite' ? dbPath.trim() : '',
      host: kind === 'sqlite' ? '' : host.trim(),
      port: kind === 'sqlite' ? null : Number(port) || (kind === 'postgresql' ? 5432 : 3306),
      username: kind === 'sqlite' ? '' : username.trim(),
      ...(password ? { password } : {}),
      database: kind === 'sqlite' ? '' : database.trim(),
      note: note.trim(),
    })

    /** 将 SQLite 路径类错误落到「数据库文件路径」字段，而不是顶部通用错误条。 */
    const applySqlitePathError = (text: string): boolean => {
      if (kind !== 'sqlite' || !/SQLite|数据库文件|路径/.test(text)) return false
      setFieldErrors((prev) => ({ ...prev, path: text }))
      setTestState(null)
      return true
    }

    const testConnection = async (): Promise<void> => {
      if (!validateForm()) return
      setBusy(true)
      setTestState(null)
      try {
        const result = (await call('/tp/api/db/connections/test', {
          method: 'POST',
          body: JSON.stringify({ ...buildPayload(), ...(editingId ? { connectionId: editingId } : {}) }),
        })) as { path?: string; count: number; schemaName?: string }
        if (kind === 'sqlite' && result.path) setDbPath(result.path)
        setTestState({ ok: true, count: result.count, detail: result.path || `${host}:${port}/${database}` })
      } catch (cause) {
        const text = toErrorMessage(cause)
        if (!applySqlitePathError(text)) setTestState({ ok: false, message: text })
      } finally {
        setBusy(false)
      }
    }

    const save = async (): Promise<void> => {
      if (!validateForm()) return
      setBusy(true)
      setError(null)
      setMessage(null)
      try {
        if (modalMode === 'edit' && editingId) {
          await call(`/tp/api/db/connections/${editingId}`, { method: 'PATCH', body: JSON.stringify(buildPayload()) })
          setMessage(`数据库连接「${name.trim()}」已更新`)
        } else {
          await call('/tp/api/db/connections', { method: 'POST', body: JSON.stringify(buildPayload()) })
          setMessage(`数据库连接「${name.trim()}」已保存`)
        }
        setModalMode(null)
        setEditingId(null)
        list.reload()
      } catch (err) {
        const text = toErrorMessage(err)
        if (!applySqlitePathError(text)) setTestState({ ok: false, message: text })
      } finally {
        setBusy(false)
      }
    }

    const remove = async (item: DbConnectionItem): Promise<void> => {
      const ok = await confirmDialog(`确认删除数据库连接「${item.name}」吗？删除后关联的凭据也会同步清理。`, { title: '删除数据库连接' })
      if (!ok) return
      try {
        await call('/tp/api/db/connections/' + item.id, { method: 'DELETE' })
        setMessage(`已删除连接「${item.name}」`)
        list.reload()
      } catch (err) {
        setError(toErrorMessage(err))
      }
    }

    const kindLabel = (k?: string): string => (k === 'mysql' ? 'MySQL' : k === 'postgresql' ? 'PostgreSQL' : 'SQLite')
    const connectionSummary = (item: DbConnectionItem): string => {
      if ((item.kind ?? 'sqlite') === 'sqlite') return item.path || '—'
      return `${item.host || ''}:${item.port ?? ''} / ${item.database || ''}`
    }
    const activeEnvLabel = environmentId ? envNameMap.get(environmentId) ?? environmentId : '默认环境'

    return h(
      'div',
      { className: 'tp-stack' },
      h(ErrorBanner, { error: error ?? list.error }),
      message ? h('div', { className: 'tp-success' }, message) : null,
      h(
        'div',
        { className: 'tp-panel' },
        h(
          'div',
          { className: 'tp-panel-head' },
          h('h3', null, '连接列表', h(InfoTip, { text: '支持 PostgreSQL / MySQL / SQLite 只读访问，远程密码仅存 DSH 凭据。' })),
          h(
            'div',
            { className: 'tp-toolbar-actions' },
            h('span', { className: 'tp-hint' }, `${items.length}${items.length !== allItems.length ? `/${allItems.length}` : ''} 个连接`),
            h(Button, { onClick: () => list.reload() }, '刷新'),
            h(Button, { variant: 'primary', onClick: openCreate }, '新建连接'),
          ),
        ),
        h(
          FilterBar,
          { activeCount: [query, kindFilter !== 'all' ? kindFilter : '', envFilter].filter(Boolean).length, onReset: () => { setQuery(''); setKindFilter('all'); setEnvFilter('') } },
          h('input', {
            className: 'tp-input',
            placeholder: '搜索连接别名、主机或库名',
            value: query,
            onChange: (event: React.ChangeEvent<HTMLInputElement>) => setQuery(event.target.value),
            style: { flex: '1 1 220px', maxWidth: 300 },
          }),
          h(
            Select,
            {
              className: 'tp-select',
              value: kindFilter,
              onChange: (event: React.ChangeEvent<HTMLSelectElement>) => setKindFilter(event.target.value),
              'aria-label': '按数据库类型筛选',
            },
            h('option', { value: 'all' }, '全部类型'),
            h('option', { value: 'postgresql' }, 'PostgreSQL'),
            h('option', { value: 'mysql' }, 'MySQL'),
            h('option', { value: 'sqlite' }, 'SQLite'),
          ),
          envItems.length > 0
            ? h(
                Select,
                {
                  className: 'tp-select',
                  value: envFilter,
                  onChange: (event: React.ChangeEvent<HTMLSelectElement>) => setEnvFilter(event.target.value),
                  'aria-label': '按测试环境筛选',
                },
                h('option', { value: '' }, '全部测试环境'),
                envItems.map((env) => h('option', { key: env.id, value: env.id }, env.name)),
              )
            : null,
        ),
        list.loading
          ? h(Empty, { text: '加载中…' })
          : items.length === 0
            ? h(Empty, {
                text: allItems.length === 0 ? '暂无数据库连接' : '暂无匹配的数据库连接',
                hint: allItems.length === 0 ? '点击右上角「新建连接」，按测试环境配置 MySQL / PostgreSQL / SQLite 连接。' : '换个关键词或清除类型筛选试试。',
              })
            : h(
                TableFrame,
                {
                  className: 'tp-table tp-table-fixed tp-table-cols-fixed tp-db-connections',
                  tableId: 'db-connections',
                  columns: [
                    { label: '连接别名', width: '140px' },
                    { label: '类型', width: '104px', compact: true, align: 'center' },
                    { label: '所属环境', width: '96px', optional: true },
                    { label: '连接目标', optional: true },
                    { label: '备注', width: '10%', optional: true },
                    { label: '操作', width: '220px', align: 'center' },
                  ],
                },
                h(
                  'tbody',
                  null,
                  pagedItems.items.map((item) =>
                    h(
                      'tr',
                      { key: item.id },
                      h('td', { className: 'tp-col-title' }, h(EntityRef, { id: item.id, name: item.name })),
                      h('td', { className: 'tp-nowrap' }, h('span', { className: 'tp-badge tp-badge-confirmed' }, kindLabel(item.kind))),
                      h('td', { className: 'tp-ellipsis' }, item.environmentId ? envNameMap.get(item.environmentId) ?? item.environmentId : '默认环境'),
                      h('td', { className: 'tp-mono tp-ellipsis', title: connectionSummary(item) }, connectionSummary(item)),
                      h('td', { className: 'tp-ellipsis' }, item.note || '—'),
                      h(
                        'td',
                        { className: 'tp-table-actions' },
                        h(RowActions, {
                          direct: [
                            { label: '表结构', onClick: () => requestPageAction('db', 'schema', 'db:open-schema', { connectionId: item.id }) },
                            { label: '编辑', onClick: () => openEdit(item) },
                          ],
                          overflow: [{ label: '删除', danger: true, onClick: () => { void remove(item) } }],
                        }),
                      ),
                    ),
                  ),
                ),
              ),
        h(Pager, { page: pagedItems.page, total: items.length, onPage: pagedItems.setPage }),
      ),
      modalMode
        ? h(
            Drawer,
            {
              title: modalMode === 'edit' ? '编辑数据库连接' : '新建数据库连接',
              subtitle: `${activeEnvLabel} · 远程密码安全存于 DSH 凭据，查询默认只读`,
              wide: true,
              dirty:
                modalMode === 'edit' && initialConnSnapshot !== null
                  ? JSON.stringify({ kind, environmentId, name, dbPath, host, port, username, password, database, note }) !== initialConnSnapshot
                  : Boolean(name.trim() || host.trim() || database.trim() || note.trim() || password),
              onClose: () => { setModalMode(null); setEditingId(null) },
              footer: h(
                'div',
                { className: 'tp-drawer-foot-split' },
                h(Button, { disabled: busy, onClick: () => { void testConnection() } }, busy ? '测试中…' : '测试连接'),
                h(
                  'div',
                  { className: 'tp-drawer-foot-group' },
                  h(Button, { onClick: () => { setModalMode(null); setEditingId(null) } }, '取消'),
                  h(Button, { variant: 'primary', disabled: busy, onClick: () => { void save() } }, busy ? '保存中…' : '保存连接'),
                ),
              ),
            },
            h(
              'div',
              { className: 'tp-stack', style: { gap: 14 } },
              h(
                'div',
                { className: 'tp-field' },
                h('label', null, '数据库类型'),
                h(
                  'div',
                  { className: 'tp-db-kind-group', role: 'radiogroup', 'aria-label': '数据库类型' },
                  (['postgresql', 'mysql', 'sqlite'] as const).map((k) =>
                    h(
                      'button',
                      {
                        key: k,
                        type: 'button',
                        role: 'radio',
                        'aria-checked': kind === k,
                        className: `tp-db-kind-btn${kind === k ? ' tp-db-kind-btn-active' : ''}`,
                        onClick: () => {
                          setKind(k)
                          if (k === 'postgresql' && (port === '' || port === '3306')) setPort('5432')
                          if (k === 'mysql' && (port === '' || port === '5432')) setPort('3306')
                          setFieldErrors({})
                          setTestState(null)
                        },
                      },
                      kind === k ? '✓ ' : '',
                      kindLabel(k),
                    ),
                  ),
                ),
              ),
              h(
                'div',
                { className: 'tp-db-form-grid' },
                h(
                  'div',
                  { className: 'tp-field' },
                  h('label', null, '连接别名'),
                  h('input', {
                    className: `tp-input${fieldErrors.name ? ' tp-input-err' : ''}`,
                    value: name,
                    onChange: (event: React.ChangeEvent<HTMLInputElement>) => { setName(event.target.value); setFieldErrors((p) => ({ ...p, name: '' })) },
                    placeholder: '例如 shop',
                  }),
                  fieldErrors.name ? h('div', { className: 'tp-field-err' }, fieldErrors.name) : null,
                ),
                h(
                  'div',
                  { className: 'tp-field' },
                  h('label', null, '所属测试环境'),
                  h(
                    Select,
                    { value: environmentId, onChange: (event: React.ChangeEvent<HTMLSelectElement>) => setEnvironmentId(event.target.value), 'aria-label': '所属测试环境' },
                    h('option', { value: '' }, '默认环境'),
                    envItems.map((env) => h('option', { key: env.id, value: env.id }, env.name)),
                  ),
                ),
              ),
              kind === 'sqlite'
                ? h(
                    'div',
                    { className: 'tp-field' },
                    h('label', null, '数据库文件路径'),
                    h('input', {
                      className: `tp-input${fieldErrors.path ? ' tp-input-err' : ''}`,
                      value: dbPath,
                      onChange: (event: React.ChangeEvent<HTMLInputElement>) => { setDbPath(event.target.value); setFieldErrors((p) => ({ ...p, path: '' })); setTestState(null) },
                      placeholder: '例如 examples/target/demo.sqlite',
                    }),
                    fieldErrors.path ? h('div', { className: 'tp-field-err' }, fieldErrors.path) : null,
                  )
                : h(
                    React.Fragment,
                    null,
                    h(
                      'div',
                      { className: 'tp-db-form-grid' },
                      h(
                        'div',
                        { className: 'tp-field' },
                        h('label', null, '主机'),
                        h('input', {
                          className: `tp-input${fieldErrors.host ? ' tp-input-err' : ''}`,
                          value: host,
                          onChange: (event: React.ChangeEvent<HTMLInputElement>) => { setHost(event.target.value); setFieldErrors((p) => ({ ...p, host: '' })); setTestState(null) },
                          placeholder: '例如 127.0.0.1 或 shop.example.com',
                        }),
                        fieldErrors.host ? h('div', { className: 'tp-field-err' }, fieldErrors.host) : null,
                      ),
                      h(
                        'div',
                        { className: 'tp-field' },
                        h('label', null, '端口'),
                        h('input', {
                          className: `tp-input${fieldErrors.port ? ' tp-input-err' : ''}`,
                          value: port,
                          onChange: (event: React.ChangeEvent<HTMLInputElement>) => { setPort(event.target.value); setFieldErrors((p) => ({ ...p, port: '' })); setTestState(null) },
                          placeholder: kind === 'postgresql' ? '5432' : '3306',
                        }),
                        fieldErrors.port ? h('div', { className: 'tp-field-err' }, fieldErrors.port) : null,
                      ),
                    ),
                    h(
                      'div',
                      { className: 'tp-db-form-grid' },
                      h(
                        'div',
                        { className: 'tp-field' },
                        h('label', null, '用户名'),
                        h('input', {
                          className: `tp-input${fieldErrors.username ? ' tp-input-err' : ''}`,
                          value: username,
                          onChange: (event: React.ChangeEvent<HTMLInputElement>) => { setUsername(event.target.value); setFieldErrors((p) => ({ ...p, username: '' })); setTestState(null) },
                          placeholder: '只读账号用户名',
                        }),
                        fieldErrors.username ? h('div', { className: 'tp-field-err' }, fieldErrors.username) : null,
                      ),
                      h(
                        'div',
                        { className: 'tp-field' },
                        h('label', null, '密码'),
                        h(
                          'div',
                          { className: 'tp-db-pass-wrap' },
                          h('input', {
                            className: 'tp-input',
                            type: showPassword ? 'text' : 'password',
                            value: password,
                            onChange: (event: React.ChangeEvent<HTMLInputElement>) => setPassword(event.target.value),
                            placeholder: modalMode === 'edit' ? '留空保持原密码不变' : '输入数据库密码',
                          }),
                          h(
                            'button',
                            { type: 'button', className: 'tp-db-pass-toggle', onClick: () => setShowPassword((v) => !v) },
                            showPassword ? '隐藏' : '显示',
                          ),
                        ),
                      ),
                    ),
                    h(
                      'div',
                      { className: 'tp-field' },
                      h('label', null, '库名'),
                      h('input', {
                        className: `tp-input${fieldErrors.database ? ' tp-input-err' : ''}`,
                        value: database,
                        onChange: (event: React.ChangeEvent<HTMLInputElement>) => { setDatabase(event.target.value); setFieldErrors((p) => ({ ...p, database: '' })); setTestState(null) },
                        placeholder: '例如 shopedu',
                      }),
                      fieldErrors.database ? h('div', { className: 'tp-field-err' }, fieldErrors.database) : null,
                    ),
                  ),
              h(
                'div',
                { className: 'tp-field' },
                h('label', null, '备注（可选）'),
                h('input', { className: 'tp-input', value: note, onChange: (event: React.ChangeEvent<HTMLInputElement>) => setNote(event.target.value), placeholder: '用途说明，例如订单与库存校验库' }),
              ),
              testState
                ? testState.ok
                  ? h('div', { className: 'tp-success' }, `连接成功（${testState.detail}），共读取到 ${testState.count} 张表`)
                  : h(ErrorBanner, { error: testState.message })
                : null,
            ),
          )
        : null,
    )
  }


  return {
    DbConnectionsPage,
    DbSchemaPage,
    DbQueryPage,
    DbSharedSqlPage,
  }
}
