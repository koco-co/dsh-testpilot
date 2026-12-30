/**
 * 数据库配置模块：三栏一体只读 SQL 工作台与 Ctrl+空格 补全。
 */
import type React from 'react'
import type { ClientKit } from '../kit.js'
import {
  bindSqlParams,
  renderDbValue,
  sqlParamNames,
  type DbConnectionItem,
  type DbTableRow,
  type SqlQueryResult,
  type SqlSnippetListData,
} from './db-shared.js'
import { toErrorDetail, toErrorMessage } from '../../shared/utils.js'

export function createDbQueryPage(kit: ClientKit) {
  const {
    React,
    h,
    useState,
    useEffect,
    call,
    useLoad,
    usePageAction,
    startTestModeAiTask,
    Button,
    Select,
    Modal,
    InfoTip,
    ErrorBanner,
    Empty,
    Field,
    ActionMenu,
    buildDbSqlAiTask,
    TableFrame,
    Pager,
    usePaged,
  } = kit

  /* ---------------- SQL 查询：Ctrl+空格 补全（v1.19） ---------------- */

  /** 补全候选：SQL 关键字或当前所选连接的数据表名。 */
  interface SqlCompletionCandidate {
    label: string
    insert: string
    kind: 'keyword' | 'table'
  }

  /** 补全弹层位置：贴近 textarea 下方；空间不足时翻到上方。 */
  interface SqlCompletionPosition {
    top?: number
    bottom?: number
    left: number
    width: number
    maxHeight: number
  }

  interface SqlCompletionState {
    candidates: SqlCompletionCandidate[]
    matches: SqlCompletionCandidate[]
    index: number
    /** 当前光标处「词」的替换范围（start/end 为 textarea 字符下标）。 */
    start: number
    end: number
    query: string
    position: SqlCompletionPosition
    /** 表名仍在加载时保持弹层打开，避免首次 Ctrl+空格 只看到空结果。 */
    loadingTables: boolean
  }

  /** 高频 SQL 关键字候选；多词关键字（LEFT JOIN / GROUP BY 等）按完整短语补全。 */
  const SQL_COMPLETION_KEYWORDS: readonly string[] = [
    'SELECT',
    'FROM',
    'WHERE',
    'JOIN',
    'LEFT JOIN',
    'RIGHT JOIN',
    'INNER JOIN',
    'FULL JOIN',
    'CROSS JOIN',
    'ON',
    'GROUP BY',
    'ORDER BY',
    'HAVING',
    'LIMIT',
    'OFFSET',
    'AS',
    'AND',
    'OR',
    'NOT',
    'NULL',
    'IS',
    'IN',
    'LIKE',
    'BETWEEN',
    'EXISTS',
    'DISTINCT',
    'ASC',
    'DESC',
    'COUNT',
    'SUM',
    'AVG',
    'MIN',
    'MAX',
    'COALESCE',
    'CAST',
    'CASE',
    'WHEN',
    'THEN',
    'ELSE',
    'END',
    'UNION',
    'UNION ALL',
    'WITH',
    'EXPLAIN',
    'PRAGMA',
    'VALUES',
    'RETURNING',
    'OVER',
    'PARTITION BY',
    'ROW_NUMBER',
    'TRUE',
    'FALSE',
  ]

  /** 光标处「词」的字符集（SQL 标识符与关键字均按此计算前缀）。 */
  const SQL_WORD_CHAR_RE = /[A-Za-z0-9_$]/

  function DbQueryPage(): JSX.Element {
    const connections = useLoad<{ items: DbConnectionItem[] }>(() => call('/tp/api/db/connections'), [])
    const snippets = useLoad<SqlSnippetListData>(() => call('/tp/api/sqlsnippets'), [])
    const [connectionId, setConnectionId] = useState('')
    const [sql, setSql] = useState('')
    const [paramsText, setParamsText] = useState('[]')
    const [paramError, setParamError] = useState('')
    const [sqlError, setSqlError] = useState('')
    const [busy, setBusy] = useState(false)
    const [error, setError] = useState<string | null>(null)
    const [errorDetail, setErrorDetail] = useState<string | null>(null)
    const [notice, setNotice] = useState<string | null>(null)
    const [result, setResult] = useState<SqlQueryResult | null>(null)
    const [saveOpen, setSaveOpen] = useState(false)
    const [pendingAutoRun, setPendingAutoRun] = useState<{ sql: string; connectionId: string } | null>(null)
    const [saveName, setSaveName] = useState('')
    const [saveDescription, setSaveDescription] = useState('')
    const [saving, setSaving] = useState(false)
    const items = connections.data?.items ?? []
    const selectedId = items.some((item) => item.id === connectionId) ? connectionId : (items[0]?.id ?? '')
    const activeConn = items.find((i) => i.id === selectedId) ?? null
    const columns = result && result.rows.length > 0 ? Object.keys(result.rows[0]) : []
    const pagedRows = usePaged(result?.rows ?? [])
    const lineCount = Math.max(6, sql.split('\n').length)
    const textareaRef = React.useRef<HTMLTextAreaElement | null>(null)
    const completionListRef = React.useRef<HTMLDivElement | null>(null)
    const tableCacheRef = React.useRef<{ connectionId: string; rows: DbTableRow[] } | null>(null)
    const tableRequestRef = React.useRef<{ connectionId: string; promise: Promise<void> } | null>(null)
    const [selectionRange, setSelectionRange] = useState<{ start: number; end: number }>({ start: 0, end: 0 })
    const [completion, setCompletion] = useState<SqlCompletionState | null>(null)
    const [sidebarTab, setSidebarTab] = useState<'tables' | 'snippets'>('tables')
    const [tableFilter, setTableFilter] = useState('')
    const [sidebarTables, setSidebarTables] = useState<DbTableRow[]>([])
    const [sidebarLoading, setSidebarLoading] = useState(false)
    const [sidebarError, setSidebarError] = useState<string | null>(null)
    const [sidebarReload, setSidebarReload] = useState(0)
    const [expandedTable, setExpandedTable] = useState<string | null>(null)
    const [tableColumnsMap, setTableColumnsMap] = useState<Record<string, Array<{ name: string; type?: string }>>>({})

    useEffect(() => {
      if (!selectedId) {
        setSidebarTables([])
        setSidebarError(null)
        setSidebarLoading(false)
        setExpandedTable(null)
        return
      }
      let alive = true
      setSidebarLoading(true)
      setSidebarError(null)
      call(`/tp/api/db/connections/${selectedId}/tables`)
        .then((data: { tables?: DbTableRow[] } | null) => {
          if (!alive) return
          const rows = Array.isArray(data?.tables) ? data.tables : []
          setSidebarTables(rows)
          tableCacheRef.current = { connectionId: selectedId, rows }
        })
        .catch((err: unknown) => {
          if (!alive) return
          // 不再静默吞掉错误：连接离线/权限不足时给出原因与重试入口，避免误以为库中没有数据表。
          setSidebarTables([])
          setSidebarError(toErrorMessage(err))
        })
        .finally(() => {
          if (alive) setSidebarLoading(false)
        })
      return () => {
        alive = false
      }
    }, [selectedId, sidebarReload])

    const toggleExpandTable = async (row: DbTableRow): Promise<void> => {
      const key = `${row.schema ?? ''}.${row.name}`
      if (expandedTable === key) {
        setExpandedTable(null)
        return
      }
      setExpandedTable(key)
      if (!selectedId || tableColumnsMap[key]) return
      try {
        const qs = row.schema ? `?schema=${encodeURIComponent(row.schema)}` : ''
        const detail = (await call(
          `/tp/api/db/connections/${selectedId}/tables/${encodeURIComponent(row.name)}${qs}`,
        )) as {
          columns?: Array<{ name: string; type?: string }>
        }
        setTableColumnsMap((prev) => ({ ...prev, [key]: Array.isArray(detail?.columns) ? detail.columns : [] }))
      } catch {
        setTableColumnsMap((prev) => ({ ...prev, [key]: [] }))
      }
    }

    const insertAtCursor = (text: string): void => {
      const el = textareaRef.current
      const start = el ? el.selectionStart : sql.length
      const end = el ? el.selectionEnd : sql.length
      const next = `${sql.slice(0, start)}${text}${sql.slice(end)}`
      setSql(next)
      setSqlError('')
      if (el) {
        requestAnimationFrame(() => {
          el.focus()
          const caret = start + text.length
          el.setSelectionRange(caret, caret)
        })
      }
    }

    const downloadQueryResult = (format: 'json' | 'csv'): void => {
      if (!result || result.rows.length === 0) return
      let content: string
      let mime = 'application/json;charset=utf-8'
      if (format === 'json') {
        content = JSON.stringify(result.rows, null, 2)
      } else {
        mime = 'text/csv;charset=utf-8'
        const esc = (v: unknown): string => {
          const s = v === null || v === undefined ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v)
          return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
        }
        content = [columns.map(esc).join(','), ...result.rows.map((r) => columns.map((c) => esc(r[c])).join(','))].join(
          '\n',
        )
      }
      const blob = new Blob([content], { type: mime })
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = `query-result-${Date.now()}.${format}`
      a.click()
      URL.revokeObjectURL(url)
    }
    const selectionStart = Math.min(selectionRange.start, sql.length)
    const selectionEnd = Math.min(Math.max(selectionRange.end, selectionStart), sql.length)
    const selectedFragment = selectionEnd > selectionStart ? sql.slice(selectionStart, selectionEnd) : ''
    const selectedCharCount = selectedFragment.trim().length

    function isMacPlatform(): boolean {
      if (typeof navigator === 'undefined') return false
      return /Mac|iPhone|iPad|iPod/i.test(navigator.platform || navigator.userAgent || '')
    }

    function sqlWordRangeAt(value: string, caret: number): { start: number; end: number } {
      const safeCaret = Math.max(0, Math.min(caret, value.length))
      let start = safeCaret
      let end = safeCaret
      while (start > 0 && SQL_WORD_CHAR_RE.test(value[start - 1] as string)) start -= 1
      while (end < value.length && SQL_WORD_CHAR_RE.test(value[end] as string)) end += 1
      return { start, end }
    }

    /** 表名按需加引号：PostgreSQL/SQLite 用双引号，MySQL 用反引号，并转义引号本身。 */
    function sqlIdentifierText(identifier: string, kind: DbConnectionItem['kind']): string {
      if (/^[A-Za-z_][A-Za-z0-9_$]*$/.test(identifier)) return identifier
      const quote = kind === 'mysql' ? '`' : '"'
      return `${quote}${identifier.split(quote).join(quote + quote)}${quote}`
    }

    function sqlTableInsertText(row: DbTableRow): string {
      const kind = activeConn?.kind
      const parts = kind === 'postgresql' && row.schema && row.schema !== 'public' ? [row.schema, row.name] : [row.name]
      return parts.map((part) => sqlIdentifierText(part, kind)).join('.')
    }

    function buildCompletionCandidates(): SqlCompletionCandidate[] {
      const candidates: SqlCompletionCandidate[] = SQL_COMPLETION_KEYWORDS.map((keyword) => ({
        label: keyword,
        insert: keyword,
        kind: 'keyword',
      }))
      const cached = tableCacheRef.current
      if (cached && cached.connectionId === selectedId) {
        for (const row of cached.rows) {
          candidates.push({ label: row.name, insert: sqlTableInsertText(row), kind: 'table' })
        }
      }
      return candidates
    }

    function filterCompletionCandidates(candidates: SqlCompletionCandidate[], query: string): SqlCompletionCandidate[] {
      const normalized = query.trim().toLowerCase()
      if (!normalized) return candidates
      return candidates.filter((item) => item.label.toLowerCase().startsWith(normalized))
    }

    /** 按需读取当前连接的表名；失败时静默降级为仅关键字补全，不阻塞查询。 */
    function ensureCompletionTables(connectionId: string): Promise<void> {
      if (!connectionId) return Promise.resolve()
      if (tableCacheRef.current?.connectionId === connectionId) return Promise.resolve()
      const pending = tableRequestRef.current
      if (pending && pending.connectionId === connectionId) return pending.promise
      const promise: Promise<void> = call(`/tp/api/db/connections/${connectionId}/tables`)
        .then((data: { tables?: DbTableRow[] } | null) => {
          tableCacheRef.current = { connectionId, rows: Array.isArray(data?.tables) ? data.tables : [] }
          setCompletion((prev) => {
            if (!prev) return prev
            const candidates = buildCompletionCandidates()
            const matches = filterCompletionCandidates(candidates, prev.query)
            if (matches.length === 0) return null
            return {
              ...prev,
              candidates,
              matches,
              loadingTables: false,
              index: Math.min(prev.index, matches.length - 1),
            }
          })
        })
        .catch(() => {
          /* 表名加载失败：静默降级为仅关键字补全；用户下次 Ctrl+空格 时会再试一次。 */
          setCompletion((prev) => {
            if (!prev) return prev
            if (prev.matches.length === 0) return null
            return { ...prev, loadingTables: false }
          })
        })
        .finally(() => {
          if (tableRequestRef.current?.promise === promise) tableRequestRef.current = null
        })
      tableRequestRef.current = { connectionId, promise }
      return promise
    }

    function measureCompletionPosition(element: HTMLTextAreaElement): SqlCompletionPosition {
      const rect = element.getBoundingClientRect()
      const viewportHeight = window.innerHeight || 800
      const viewportWidth = window.innerWidth || 1200
      const gap = 6
      const width = Math.max(240, Math.min(rect.width - 24, 460))
      const left = Math.max(8, Math.min(rect.left + 12, viewportWidth - width - 8))
      const spaceBelow = viewportHeight - rect.bottom - gap - 12
      const spaceAbove = rect.top - gap - 12
      if (spaceBelow >= 140 || spaceBelow >= spaceAbove) {
        return { top: rect.bottom + gap, left, width, maxHeight: Math.max(120, Math.min(260, spaceBelow)) }
      }
      return {
        bottom: viewportHeight - rect.top + gap,
        left,
        width,
        maxHeight: Math.max(120, Math.min(260, spaceAbove)),
      }
    }

    function openCompletion(element: HTMLTextAreaElement): void {
      const value = element.value
      const caret = element.selectionStart ?? value.length
      const range = sqlWordRangeAt(value, caret)
      const query = value.slice(range.start, caret)
      void ensureCompletionTables(selectedId)
      const candidates = buildCompletionCandidates()
      const matches = filterCompletionCandidates(candidates, query)
      const loadingTables = tableCacheRef.current?.connectionId !== selectedId
      if (matches.length === 0 && !loadingTables) {
        setCompletion(null)
        return
      }
      setSelectionRange({ start: caret, end: caret })
      setCompletion({
        candidates,
        matches,
        index: 0,
        start: range.start,
        end: range.end,
        query,
        loadingTables,
        position: measureCompletionPosition(element),
      })
    }

    function syncCompletionAfterInput(value: string, caret: number): void {
      setCompletion((prev) => {
        if (!prev) return prev
        const range = sqlWordRangeAt(value, caret)
        const query = value.slice(range.start, caret)
        if (!query) return null
        const matches = filterCompletionCandidates(prev.candidates, query)
        if (matches.length === 0)
          return prev.loadingTables ? { ...prev, start: range.start, end: range.end, query, matches } : null
        return { ...prev, start: range.start, end: range.end, query, matches, index: 0 }
      })
    }

    function moveCompletion(delta: number): void {
      setCompletion((prev) => {
        if (!prev || prev.matches.length === 0) return prev
        return { ...prev, index: (prev.index + delta + prev.matches.length) % prev.matches.length }
      })
    }

    function applyCompletion(candidate: SqlCompletionCandidate): void {
      const element = textareaRef.current
      const state = completion
      if (!element || !state) return
      const value = element.value
      const start = Math.min(state.start, value.length)
      const end = Math.min(Math.max(state.end, start), value.length)
      const nextValue = value.slice(0, start) + candidate.insert + value.slice(end)
      const caret = start + candidate.insert.length
      setSql(nextValue)
      setSqlError('')
      setSelectionRange({ start: caret, end: caret })
      setCompletion(null)
      window.setTimeout(() => {
        const node = textareaRef.current
        if (!node) return
        node.focus()
        node.setSelectionRange(caret, caret)
      }, 0)
    }

    function syncSelection(element: HTMLTextAreaElement): void {
      const start = element.selectionStart ?? 0
      const end = element.selectionEnd ?? 0
      setSelectionRange((prev) => (prev.start === start && prev.end === end ? prev : { start, end }))
    }

    /** 选区非空时只执行选中片段；否则执行全文（保持既有单条只读校验与参数绑定）。 */
    function runFromEditor(element?: HTMLTextAreaElement | null): void {
      const node = element ?? textareaRef.current
      const start = node ? (node.selectionStart ?? 0) : selectionRange.start
      const end = node ? (node.selectionEnd ?? 0) : selectionRange.end
      const value = node ? node.value : sql
      const from = Math.min(start, value.length)
      const to = Math.min(Math.max(end, from), value.length)
      const fragment = value.slice(from, to).trim()
      if (!fragment) {
        void run()
        return
      }
      const fragmentLines = fragment.split('\n').length
      void run({ sql: fragment, notice: `已执行选中片段（${fragmentLines} 行，${fragment.length} 个字符）` })
    }

    function handleSqlChange(event: React.ChangeEvent<HTMLTextAreaElement>): void {
      const value = event.target.value
      const caret = event.target.selectionStart ?? value.length
      setSql(value)
      setSqlError('')
      syncSelection(event.target)
      syncCompletionAfterInput(value, caret)
    }

    function handleSqlKeyDown(event: React.KeyboardEvent<HTMLTextAreaElement>): void {
      const element = event.currentTarget
      const isSpaceKey = event.code === 'Space' || event.key === ' '
      // macOS 上 Cmd+空格 常被系统 Spotlight 占用，通常收不到事件；这里仅在确实收到时作为 Ctrl+空格 的补充，
      // 不注册任何全局监听，也不拦截系统级快捷键。
      const triggerByCtrl = isSpaceKey && event.ctrlKey && !event.metaKey && !event.altKey
      const triggerByCmd = isSpaceKey && event.metaKey && !event.ctrlKey && !event.altKey && isMacPlatform()
      if (triggerByCtrl || triggerByCmd) {
        event.preventDefault()
        openCompletion(element)
        return
      }
      if (completion) {
        if (event.key === 'ArrowDown') {
          event.preventDefault()
          moveCompletion(1)
          return
        }
        if (event.key === 'ArrowUp') {
          event.preventDefault()
          moveCompletion(-1)
          return
        }
        if (event.key === 'Escape') {
          event.preventDefault()
          setCompletion(null)
          return
        }
        const plainConfirm =
          !event.metaKey && !event.ctrlKey && !event.altKey && (event.key === 'Enter' || event.key === 'Tab')
        if (plainConfirm) {
          const candidate = completion.matches[completion.index] ?? completion.matches[0]
          if (candidate) {
            event.preventDefault()
            applyCompletion(candidate)
          }
          return
        }
      }
      if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
        event.preventDefault()
        runFromEditor(element)
      }
    }

    useEffect(() => {
      if (!completion) return
      const closeOnScroll = (event: Event): void => {
        if (event.target === textareaRef.current) return
        const list = completionListRef.current
        if (list && event.target instanceof Node && list.contains(event.target)) return
        setCompletion(null)
      }
      const closeOnResize = (): void => setCompletion(null)
      window.addEventListener('scroll', closeOnScroll, true)
      window.addEventListener('resize', closeOnResize)
      return () => {
        window.removeEventListener('scroll', closeOnScroll, true)
        window.removeEventListener('resize', closeOnResize)
      }
    }, [completion !== null])

    useEffect(() => {
      if (!completion) return
      const list = completionListRef.current
      if (!list) return
      const active = list.querySelector(`[data-completion-index="${completion.index}"]`)
      if (active instanceof HTMLElement) active.scrollIntoView({ block: 'nearest' })
    }, [completion?.index, completion !== null])

    useEffect(() => {
      setCompletion(null)
    }, [selectedId])

    /* 光标移出当前补全词（或选区变为非折叠）时收起弹层，避免把旧词范围替换错位。 */
    useEffect(() => {
      if (!completion) return
      const collapsed = selectionRange.start === selectionRange.end
      const caret = selectionRange.start
      if (!collapsed || caret < completion.start || caret > completion.end) setCompletion(null)
    }, [selectionRange, completion])

    function parseBindParams(text: string): { named: Record<string, unknown> | null; positional: unknown[] } {
      const trimmed = text.trim()
      if (!trimmed || trimmed === '[]' || trimmed === '{}') return { named: null, positional: [] }
      let parsed: unknown
      try {
        parsed = JSON.parse(trimmed)
      } catch {
        throw new Error('绑定参数必须是合法 JSON 数组（如 ["PAID"]）或对象（如 {"status":"PAID"}）')
      }
      if (Array.isArray(parsed)) return { named: null, positional: parsed }
      if (parsed && typeof parsed === 'object') return { named: parsed as Record<string, unknown>, positional: [] }
      throw new Error('绑定参数必须是 JSON 数组或对象')
    }

    async function run(overrides?: {
      connectionId?: string
      sql?: string
      paramsText?: string
      notice?: string
    }): Promise<void> {
      const runConnectionId = overrides?.connectionId ?? selectedId
      const runSql = (overrides?.sql ?? sql).trim()
      const runParamsText = overrides?.paramsText ?? paramsText
      setSqlError('')
      setParamError('')
      setError(null)
      setErrorDetail(null)
      setNotice(overrides?.notice ?? null)
      if (!runSql) {
        setSqlError('请输入要执行的只读 SQL 语句')
        return
      }
      let parsedParams: { named: Record<string, unknown> | null; positional: unknown[] }
      try {
        parsedParams = parseBindParams(runParamsText)
      } catch (err) {
        setParamError(toErrorMessage(err))
        return
      }
      setBusy(true)
      setResult(null)
      try {
        if (!runConnectionId) throw new Error('尚未配置数据库连接，请先新建连接')
        const finalSql = parsedParams.named ? bindSqlParams(runSql, parsedParams.named) : runSql
        const data = await call('/tp/api/db/query', {
          method: 'POST',
          body: JSON.stringify({
            connectionId: runConnectionId,
            sql: finalSql,
            params: parsedParams.positional,
            limit: 200,
          }),
        })
        setResult(data as SqlQueryResult)
      } catch (err) {
        setError(toErrorMessage(err))
        setErrorDetail(toErrorDetail(err))
      } finally {
        setBusy(false)
      }
    }

    function loadSnippet(id: string): void {
      const snippet = (snippets.data?.items ?? []).find((item) => item.id === id)
      if (!snippet) return
      setSql(snippet.sql)
      setSqlError('')
      setCompletion(null)
      setSelectionRange({ start: 0, end: 0 })
      if (snippet.connectionId && items.some((item) => item.id === snippet.connectionId))
        setConnectionId(snippet.connectionId)
      setParamsText(sqlParamNames(snippet.sql).length > 0 ? '{}' : '[]')
      setResult(null)
      setError(null)
      setErrorDetail(null)
      setNotice(`已载入 ${snippet.id} · ${snippet.name}`)
    }

    async function saveSnippet(): Promise<void> {
      if (!saveName.trim()) return
      setSaving(true)
      setError(null)
      setErrorDetail(null)
      try {
        await call('/tp/api/sqlsnippets', {
          method: 'POST',
          body: JSON.stringify({
            name: saveName.trim(),
            description: saveDescription.trim(),
            connectionId: selectedId || null,
            sql: sql.trim(),
          }),
        })
        setSaveOpen(false)
        setSaveName('')
        setSaveDescription('')
        setNotice('已另存为公共 SQL，可在「公共 SQL」页复用。')
        snippets.reload()
      } catch (err) {
        setError(toErrorMessage(err))
        setErrorDetail(toErrorDetail(err))
      } finally {
        setSaving(false)
      }
    }

    usePageAction<{ sql?: string; connectionId?: string; autoRun?: boolean }>('db:query-sql', (payload) => {
      const nextSql = payload?.sql ?? ''
      if (!nextSql) return
      const nextConnectionId =
        payload?.connectionId && items.some((item) => item.id === payload.connectionId) ? payload.connectionId : ''
      setSql(nextSql)
      setCompletion(null)
      setSelectionRange({ start: 0, end: 0 })
      if (nextConnectionId) setConnectionId(nextConnectionId)
      setParamsText(sqlParamNames(nextSql).length > 0 ? '{}' : '[]')
      setError(null)
      setErrorDetail(null)
      setResult(null)
      if (payload?.autoRun && sqlParamNames(nextSql).length === 0) {
        setNotice('已从公共 SQL 载入，正在执行…')
        setPendingAutoRun({ sql: nextSql, connectionId: nextConnectionId })
      } else {
        setNotice('已从公共 SQL 载入，确认参数后点击「运行查询」。')
      }
    })

    useEffect(() => {
      if (!pendingAutoRun || !connections.data) return
      const target = pendingAutoRun.connectionId || connections.data.items[0]?.id || ''
      if (!target) return
      setPendingAutoRun(null)
      setConnectionId(target)
      void run({ connectionId: target, sql: pendingAutoRun.sql, paramsText: '[]' })
      // 仅在待自动执行请求或连接列表就绪时触发一次，避免 run 回调变更导致重复执行
    }, [pendingAutoRun, connections.data])

    const filteredSidebarTables = sidebarTables.filter(
      (row) => !tableFilter.trim() || row.name.toLowerCase().includes(tableFilter.trim().toLowerCase()),
    )

    return h(
      'div',
      { className: 'tp-stack' },
      h(ErrorBanner, {
        error: connections.error ?? snippets.error ?? error,
        detail: connections.error ? connections.errorDetail : snippets.error ? snippets.errorDetail : errorDetail,
      }),
      notice ? h('div', { className: 'tp-success' }, notice) : null,
      h(
        'div',
        { className: 'tp-sql-workbench' },
        h(
          'aside',
          { className: 'tp-sql-sidebar', 'aria-label': '数据库对象与公共 SQL' },
          h(
            'div',
            { className: 'tp-sql-sidebar-tabs' },
            h(
              'button',
              {
                type: 'button',
                className: `tp-sql-sidebar-tab${sidebarTab === 'tables' ? ' is-active' : ''}`,
                onClick: () => setSidebarTab('tables'),
              },
              `数据表（${sidebarTables.length}）`,
            ),
            h(
              'button',
              {
                type: 'button',
                className: `tp-sql-sidebar-tab${sidebarTab === 'snippets' ? ' is-active' : ''}`,
                onClick: () => setSidebarTab('snippets'),
              },
              `公共 SQL（${(snippets.data?.items ?? []).length}）`,
            ),
          ),
          sidebarTab === 'tables'
            ? h(
                React.Fragment,
                null,
                h('input', {
                  className: 'tp-input tp-text-sm',
                  value: tableFilter,
                  onChange: (event: React.ChangeEvent<HTMLInputElement>) => setTableFilter(event.target.value),
                  placeholder: '筛选表名…',
                  style: { height: 30 },
                }),
                sidebarLoading
                  ? h('div', { className: 'tp-hint tp-m-0', style: { padding: '6px 4px' } }, '正在读取表结构…')
                  : sidebarError
                    ? h(
                        'div',
                        {
                          className: 'tp-error tp-text-sm tp-break-word',
                          role: 'alert',
                          style: { padding: '6px 8px' },
                        },
                        h('div', null, `数据表读取失败：${sidebarError}`),
                        h(
                          'button',
                          {
                            type: 'button',
                            className: 'tp-btn tp-btn-sm tp-mt-1',

                            onClick: () => setSidebarReload((n) => n + 1),
                          },
                          '重试',
                        ),
                      )
                    : filteredSidebarTables.length === 0
                      ? h(
                          'div',
                          { className: 'tp-hint tp-m-0', style: { padding: '6px 4px' } },
                          selectedId ? '暂无匹配数据表' : '请先选择数据库连接',
                        )
                      : h(
                          'div',
                          { className: 'tp-sql-tree-list' },
                          filteredSidebarTables.map((row) => {
                            const key = `${row.schema ?? ''}.${row.name}`
                            const isOpen = expandedTable === key
                            const cols = tableColumnsMap[key]
                            return h(
                              'div',
                              { key },
                              h(
                                'div',
                                { className: 'tp-flex-row tp-gap-1' },
                                h(
                                  'button',
                                  {
                                    type: 'button',
                                    className: `tp-sql-tree-item${isOpen ? ' is-open' : ''}`,
                                    onClick: () => {
                                      void toggleExpandTable(row)
                                    },
                                    title: `${row.schema ? `${row.schema}.` : ''}${row.name}`,
                                  },
                                  h('span', { className: 'tp-sql-tree-name' }, `${isOpen ? '▾ ' : '▸ '}${row.name}`),
                                ),
                                h(
                                  'button',
                                  {
                                    type: 'button',
                                    className: 'tp-btn tp-btn-sm tp-text-sm tp-shrink-0',
                                    style: { padding: '2px 6px' },
                                    title: `填入 SELECT * FROM ${sqlTableInsertText(row)} LIMIT 20`,
                                    onClick: () => {
                                      setSql(`SELECT * FROM ${sqlTableInsertText(row)} LIMIT 20`)
                                      setSqlError('')
                                    },
                                  },
                                  '查前20',
                                ),
                              ),
                              isOpen
                                ? h(
                                    'div',
                                    { className: 'tp-sql-tree-cols' },
                                    !cols
                                      ? h('span', { className: 'tp-hint tp-m-0 tp-text-sm' }, '加载列…')
                                      : cols.length === 0
                                        ? h('span', { className: 'tp-hint tp-m-0 tp-text-sm' }, '无列信息')
                                        : cols.map((col) =>
                                            h(
                                              'button',
                                              {
                                                key: col.name,
                                                type: 'button',
                                                className: 'tp-sql-tree-col',
                                                title: `点击插入字段 ${col.name}`,
                                                onClick: () =>
                                                  insertAtCursor(sqlIdentifierText(col.name, activeConn?.kind)),
                                              },
                                              h('span', { className: 'tp-sql-tree-name' }, col.name),
                                              col.type
                                                ? h(
                                                    'span',
                                                    { className: 'tp-text-sm tp-shrink-0', style: { opacity: 0.6 } },
                                                    col.type,
                                                  )
                                                : null,
                                            ),
                                          ),
                                  )
                                : null,
                            )
                          }),
                        ),
              )
            : (snippets.data?.items ?? []).length === 0
              ? h(
                  'div',
                  { className: 'tp-hint tp-m-0', style: { padding: '6px 4px' } },
                  '暂无公共 SQL，可在右侧保存常用查询。',
                )
              : h(
                  'div',
                  { className: 'tp-sql-tree-list' },
                  (snippets.data?.items ?? []).map((snip) =>
                    h(
                      'button',
                      {
                        key: snip.id,
                        type: 'button',
                        className: 'tp-sql-tree-item',
                        onClick: () => loadSnippet(snip.id),
                        title: snip.description || snip.name,
                      },
                      h('span', { className: 'tp-sql-tree-name' }, `${snip.id} · ${snip.name}`),
                    ),
                  ),
                ),
        ),
        h(
          'div',
          { className: 'tp-sql-main' },
          h(
            'div',
            { className: 'tp-panel tp-p-4 tp-flex-col tp-gap-3' },
            h(
              'div',
              { className: 'tp-flex-row tp-flex-wrap tp-gap-2' },
              h(
                Select,
                {
                  value: selectedId,
                  onChange: (event: React.ChangeEvent<HTMLSelectElement>) => setConnectionId(event.target.value),
                  'aria-label': '选择数据库',
                },
                items.length > 0
                  ? items.map((item) => h('option', { key: item.id, value: item.id }, `数据库 ${item.name}`))
                  : h('option', { value: '' }, '暂无数据库连接'),
              ),
              h(
                Select,
                {
                  value: '',
                  onChange: (event: React.ChangeEvent<HTMLSelectElement>) => loadSnippet(event.target.value),
                  'aria-label': '从公共 SQL 载入',
                },
                h('option', { value: '' }, '载入公共 SQL…'),
                (snippets.data?.items ?? []).map((item) =>
                  h('option', { key: item.id, value: item.id }, `${item.id} · ${item.name}`),
                ),
              ),
              h(
                Button,
                {
                  disabled: sql.trim() === '' || selectedId === '',
                  onClick: () => {
                    setError(null)
                    setSaveOpen(true)
                  },
                },
                '另存为公共 SQL',
              ),
              h(
                Button,
                {
                  onClick: () => {
                    setError(null)
                    void startTestModeAiTask(
                      buildDbSqlAiTask(activeConn ? { id: activeConn.id, name: activeConn.name } : null, sql),
                    ).catch((err: unknown) => setError(toErrorMessage(err)))
                  },
                },
                'AI 生成查询 SQL',
              ),
              h(
                'div',
                { className: 'tp-flex-row tp-ml-auto' },
                h(
                  Button,
                  {
                    variant: 'primary',
                    disabled: busy,
                    title: selectedCharCount > 0 ? '仅执行选中的 SQL 片段' : '执行编辑区全部 SQL',
                    onClick: () => {
                      void runFromEditor()
                    },
                  },
                  busy ? '运行中…' : '运行查询',
                ),
              ),
            ),
            h(
              'div',
              { className: 'tp-field' },
              h(
                'label',
                null,
                'SQL',
                h(InfoTip, { text: '仅支持单条 SELECT / WITH / EXPLAIN / PRAGMA 只读语句，最多返回 200 行。' }),
              ),
              h(
                'div',
                { className: `tp-sql-editor-wrap${sqlError ? ' tp-input-err' : ''}` },
                h(
                  'div',
                  { className: 'tp-sql-gutter', 'aria-hidden': 'true' },
                  Array.from({ length: lineCount }, (_, i) => String(i + 1)).join('\n'),
                ),
                h('textarea', {
                  ref: textareaRef,
                  className: 'tp-sql-textarea',
                  value: sql,
                  onChange: handleSqlChange,
                  onKeyDown: handleSqlKeyDown,
                  onSelect: (event: React.SyntheticEvent<HTMLTextAreaElement>) => syncSelection(event.currentTarget),
                  onClick: (event: React.MouseEvent<HTMLTextAreaElement>) => syncSelection(event.currentTarget),
                  onKeyUp: (event: React.KeyboardEvent<HTMLTextAreaElement>) => syncSelection(event.currentTarget),
                  onBlur: () => setCompletion(null),
                  placeholder: 'SELECT * FROM payment ORDER BY id DESC LIMIT 20',
                  'aria-autocomplete': 'list',
                  'aria-expanded': completion ? 'true' : 'false',
                  'aria-controls': completion ? 'tp-sql-completion' : undefined,
                }),
              ),
              completion
                ? h(
                    'div',
                    {
                      id: 'tp-sql-completion',
                      ref: completionListRef,
                      className: 'tp-sql-completion',
                      role: 'listbox',
                      'aria-label': 'SQL 补全候选',
                      style: {
                        left: `${completion.position.left}px`,
                        top: completion.position.top !== undefined ? `${completion.position.top}px` : undefined,
                        bottom:
                          completion.position.bottom !== undefined ? `${completion.position.bottom}px` : undefined,
                        width: `${completion.position.width}px`,
                        maxHeight: `${completion.position.maxHeight}px`,
                      },
                    },
                    completion.loadingTables && completion.matches.length === 0
                      ? h('div', { className: 'tp-text-sm tp-text-muted tp-px-3 tp-py-2' }, '正在加载当前连接的表名…')
                      : null,
                    completion.matches.map((item, index) =>
                      h(
                        'button',
                        {
                          key: `${item.kind}:${item.label}:${index}`,
                          type: 'button',
                          role: 'option',
                          'aria-selected': index === completion.index ? 'true' : 'false',
                          'data-completion-index': index,
                          tabIndex: -1,
                          /* 保持 textarea 焦点：按下时阻止默认聚焦，采用后由 applyCompletion 统一回焦。 */
                          onMouseDown: (event: React.MouseEvent<HTMLButtonElement>) => event.preventDefault(),
                          onMouseEnter: () =>
                            setCompletion((prev) => (prev && prev.index !== index ? { ...prev, index } : prev)),
                          onClick: () => applyCompletion(item),
                          className:
                            index === completion.index
                              ? 'tp-sql-completion-item tp-sql-completion-item-active'
                              : 'tp-sql-completion-item',
                        },
                        h(
                          'span',
                          { className: 'tp-mono', style: { whiteSpace: 'pre', color: 'var(--tp-text-primary)' } },
                          item.label,
                        ),
                        h(
                          'span',
                          { className: 'tp-text-xs tp-text-muted tp-shrink-0' },
                          item.kind === 'table' ? '表' : '关键字',
                        ),
                      ),
                    ),
                    h(
                      'div',
                      { role: 'presentation', className: 'tp-sql-completion-foot' },
                      '↑↓ 选择 · Enter/Tab 采用 · Esc 关闭',
                    ),
                  )
                : null,
              sqlError
                ? h('div', { className: 'tp-field-err' }, sqlError)
                : h(
                    'div',
                    { className: 'tp-hint' },
                    selectedCharCount > 0
                      ? `已选中 ${selectedCharCount} 个字符：点击「运行查询」或按 Cmd/Ctrl+Enter 仅执行选中片段。`
                      : 'Ctrl+空格 显示补全（↑/↓ 选择，Enter/Tab 采用，Esc 关闭）；选中文字后可只执行选中片段。',
                  ),
            ),
            h(
              'div',
              { className: 'tp-field' },
              h('label', null, '绑定参数'),
              h('input', {
                className: `tp-input${paramError ? ' tp-input-err' : ''}`,
                value: paramsText,
                onChange: (event: React.ChangeEvent<HTMLInputElement>) => {
                  setParamsText(event.target.value)
                  setParamError('')
                },
                placeholder: '[] 或 {"status":"PAID"}',
              }),
              paramError
                ? h('div', { className: 'tp-field-err' }, paramError)
                : h(
                    'div',
                    { className: 'tp-hint' },
                    '只读查询，支持 [] 或 {{name}} 参数。',
                    h(InfoTip, {
                      text: '位置参数传 JSON 数组 []；命名参数 {{name}} 传 JSON 对象，如 {"status":"PAID"}。',
                    }),
                  ),
            ),
          ),
          result
            ? h(
                'div',
                { className: 'tp-panel' },
                h(
                  'div',
                  { className: 'tp-panel-head' },
                  h('h3', null, '查询结果'),
                  h(
                    'div',
                    { className: 'tp-flex-row tp-flex-wrap tp-gap-2' },
                    h(
                      'span',
                      { className: 'tp-hint tp-m-0' },
                      result.rowCount > result.rows.length
                        ? `返回 ${result.rows.length} 行（共 ${result.rowCount} 行，仅展示前 ${result.rows.length} 行） · ${result.ms}ms`
                        : `返回 ${result.rowCount} 行 · ${result.ms}ms`,
                    ),
                    result.rows.length > 0
                      ? h(ActionMenu, {
                          label: '导出',
                          size: 'sm',
                          items: [
                            { key: 'csv', label: '导出 CSV', onClick: () => downloadQueryResult('csv') },
                            { key: 'json', label: '导出 JSON', onClick: () => downloadQueryResult('json') },
                          ],
                        })
                      : null,
                  ),
                ),
                result.rows.length === 0
                  ? h(Empty, { text: '查询没有返回数据' })
                  : h(
                      React.Fragment,
                      null,
                      h(
                        TableFrame,
                        {
                          className: 'tp-table tp-db-result-table',
                          tableId: 'db-query-results',
                          narrowMode: 'table',
                          columns: columns.map((column) => ({ label: column, align: 'left' as const })),
                        },
                        h(
                          'tbody',
                          null,
                          pagedRows.items.map((row, index) =>
                            h(
                              'tr',
                              { key: index },
                              columns.map((column) => {
                                const val = renderDbValue(row[column])
                                return h('td', { key: column, className: 'tp-mono', title: val }, val)
                              }),
                            ),
                          ),
                        ),
                      ),
                      h(Pager, { page: pagedRows.page, total: result.rows.length, onPage: pagedRows.setPage }),
                    ),
              )
            : h(
                'div',
                { className: 'tp-panel tp-p-4' },
                error
                  ? h(ErrorBanner, { error, detail: errorDetail })
                  : h(Empty, {
                      text: '暂无查询结果',
                      hint: '点击左侧数据表的「查前20」，或输入只读 SQL 后按 Cmd/Ctrl+Enter 执行。',
                    }),
              ),
        ),
      ),
      saveOpen
        ? h(
            Modal,
            {
              title: '另存为公共 SQL',
              description: '保存到「公共 SQL」，后续可绑定连接并一键复用。',
              onClose: () => setSaveOpen(false),
              footer: h(
                React.Fragment,
                null,
                h(Button, { onClick: () => setSaveOpen(false) }, '取消'),
                h(
                  Button,
                  {
                    variant: 'primary',
                    disabled: saving || saveName.trim() === '',
                    onClick: () => {
                      void saveSnippet()
                    },
                  },
                  saving ? '保存中…' : '保存',
                ),
              ),
            },
            h(
              'div',
              { className: 'tp-form' },
              h(
                Field,
                { label: '名称' },
                h('input', {
                  className: 'tp-input',
                  value: saveName,
                  placeholder: '例如：近 7 天订单数',
                  onChange: (event: React.ChangeEvent<HTMLInputElement>) => setSaveName(event.target.value),
                }),
              ),
              h(
                Field,
                { label: '说明（可选）' },
                h('input', {
                  className: 'tp-input',
                  value: saveDescription,
                  placeholder: '这个 SQL 用来验证什么？',
                  onChange: (event: React.ChangeEvent<HTMLInputElement>) => setSaveDescription(event.target.value),
                }),
              ),
              h(
                'div',
                { className: 'tp-hint' },
                `将保存到当前连接：${activeConn ? `${activeConn.name}（${activeConn.id}）` : selectedId || '未选择'}`,
              ),
            ),
          )
        : null,
    )
  }

  return { DbQueryPage }
}
