/**
 * 接口资产管理视图：列表、导入、内联调试、详情抽屉与用例生成。
 */
import type React from 'react'
import type { ClientKit } from '../../kit.js'
import type { QaSortState } from '../../table.js'
import { matchesQueryConditions, sortClientItems, type QueryCondition } from '../../ui/query-bar.js'
import type { ApiItem, EnvItem, RunRecord, RunItem } from './types.js'
import { DEFAULT_IMPORT_PROMPT } from '../../prompts.js'
import { createSummarySection } from '../../summary.js'
import { SOURCE_LABEL } from '../../workbench-config.js'
import { createInterfacesFormSection, bodyFieldWarnings } from './interfaces-form.js'
import { createInterfacesWorkbenchSection } from './interfaces-workbench.js'

export { bodyFieldWarnings }

/** 「更多」动作菜单项的内联样式：宿主未提供菜单组件，按需在此维护。 */
const MENU_ITEM_STYLE: React.CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  width: '100%',
  padding: '7px 10px',
  border: 0,
  borderRadius: 8,
  background: 'transparent',
  color: 'var(--dsw-alias-label-primary,#161616)',
  font: 'inherit',
  fontSize: 12.5,
  textAlign: 'left',
  cursor: 'pointer',
}

/** 导入记录（#120）：与宿主 importRecordSchema 同形，仅取页面需要的字段。 */
interface ImportRecordItem {
  id: string
  title: string
  version: string
  fileName: string
  source: 'openapi' | 'postman'
  imported: number
  enriched: number
  skippedExisting: number
  skipped: number
  cleanedMappings: number
  createdAt: string
  createdBy: 'human' | 'ai'
}

export function createInterfacesSection(kit: ClientKit) {
  const {
    React,
    h,
    useState,
    useEffect,
    call,
    useLoad,
    usePageAction,
    navigateWorkbench,
    qaConfirm,
    startTestModeAiTask,
    nowText,
    methodClass,
    jsonText,
    Badge,
    QaButton,
    QaSelect,
    QaModal,
    ErrorBanner,
    Drawer,
    DrawerSection,
    Kv,
    Empty,
    Field,
    StatCard,
    QaFilterBar,
    AssertionsTable,
    CsvImportButton,
    buildInterfaceAiTask,
    buildScenarioAiTask,
    QaTableFrame,
    QaPager,
    usePaged,
    QueryBar,
  } = kit

  const summary = createSummarySection(kit)
  const { InterfaceInlineDebug, InterfaceEditorDrawer, GenerateCasesDrawer } = createInterfacesFormSection(kit)
  const { InterfaceDrawer } = createInterfacesWorkbenchSection(kit, { GenerateCasesDrawer })

  function InterfacesTab(): JSX.Element {
    const list = useLoad<{ items: ApiItem[] }>(() => call('/qa/api/interfaces'), [])
    const [showImport, setShowImport] = useState(false)
    usePageAction('api:import', () => setShowImport(true))
    /** #120：最近一次导入的摘要；关闭后仍可在导入历史里回看。 */
    const [importSummary, setImportSummary] = useState<ImportRecordItem | null>(null)
    const [historyOpen, setHistoryOpen] = useState(false)
    const [historyItems, setHistoryItems] = useState<ImportRecordItem[] | null>(null)
    const [historyError, setHistoryError] = useState<string | null>(null)
    const [historyLoading, setHistoryLoading] = useState(false)
    /** #124：列表行删除被引用拦下时用红色错误条展示，避免和普通提示混在一起。 */
    const [rowError, setRowError] = useState<string | null>(null)
    const openImportHistory = async (): Promise<void> => {
      setHistoryOpen(true)
      setHistoryError(null)
      setHistoryLoading(true)
      try {
        const data = (await call('/qa/api/imports?limit=50')) as { items?: ImportRecordItem[] }
        setHistoryItems(data.items ?? [])
      } catch (err) {
        setHistoryError(err instanceof Error ? err.message : String(err))
      } finally {
        setHistoryLoading(false)
      }
    }
    /** #124：列表行直接删除接口，引用检查与错误提示由宿主返回。 */
    const removeInterfaceRow = async (item: ApiItem): Promise<void> => {
      const confirmed = await qaConfirm(
        `删除接口「${item.name}」？删除后请求定义与错误码一并移除，已生成的用例与节点流不会被级联删除；若仍被引用，会提示你先处理。`,
        { title: '删除接口', confirmLabel: '删除接口', danger: true },
      )
      if (!confirmed) return
      setMessage(null)
      setRowError(null)
      try {
        await call(`/qa/api/interfaces/${encodeURIComponent(item.id)}`, { method: 'DELETE' })
        setMessage(`接口 ${item.id} 已删除`)
        list.reload()
      } catch (err) {
        setRowError(err instanceof Error ? err.message : String(err))
      }
    }

    /** 手工登记接口抽屉；编辑接口复用同一抽屉组件。 */
    const [createOpen, setCreateOpen] = useState(false)
    const [editingItem, setEditingItem] = useState<ApiItem | null>(null)
    /** 详情抽屉的刷新令牌：编辑保存后让详情重新拉取接口定义。 */
    const [detailVersion, setDetailVersion] = useState(0)
    const [content, setContent] = useState('')
    const [busy, setBusy] = useState(false)
    const [message, setMessage] = useState<string | null>(null)
    const [error, setError] = useState<string | null>(null)
    const [query, setQuery] = useState('')
    const [methodFilter, setMethodFilter] = useState('')
    const [moduleFilter, setModuleFilter] = useState('')
    const [sourceFilter, setSourceFilter] = useState('')
    const [conditions, setConditions] = useState<QueryCondition[]>([])
    const [sort, setSort] = useState<QaSortState | null>(null)
    const [detailId, setDetailId] = useState<string | null>(null)
    usePageAction<{ interfaceId?: string }>('api:open-interface', (payload) => {
      if (payload && payload.interfaceId) setDetailId(payload.interfaceId)
    })
    const [generateId, setGenerateId] = useState<string | null>(null)
    const [runningId, setRunningId] = useState<string | null>(null)
    const [importTab, setImportTab] = useState<'paste' | 'file' | 'url'>('paste')
    const [importUrl, setImportUrl] = useState('')
    const [fileName, setFileName] = useState('')
    const runs = useLoad<{ items: RunItem[] }>(() => call('/qa/api/runs?limit=100'), [])
    const cases = useLoad<{ items: Array<{ id: string; title: string; interfaceId?: string | null; scenarioId?: string | null }> }>(() => call('/qa/api/cases'), [])
    const casesByInterface = new Map<string, Array<{ id: string; title: string; interfaceId?: string | null; scenarioId?: string | null }>>()
    for (const item of cases.data?.items ?? []) {
      if (!item.interfaceId) continue
      const bucket = casesByInterface.get(item.interfaceId) ?? []
      bucket.push(item)
      casesByInterface.set(item.interfaceId, bucket)
    }

    const envs = useLoad<{ items: EnvItem[] }>(() => call('/qa/api/environments'), [])
    const [runEnvId, setRunEnvId] = useState('')
    const envItems = envs.data?.items ?? []
    const effectiveRunEnvId = envItems.some((e) => e.id === runEnvId) ? runEnvId : envItems[0]?.id ?? ''
    const activeRunEnv = envItems.find((e) => e.id === effectiveRunEnvId) ?? null

    interface BatchRunCaseResult {
      id: string
      title: string
      runId: string
      status: 'passed' | 'failed' | 'error'
      startedAt: string
      ms: number
      error?: string | null
      steps: Array<{ name: string; method?: string; kind?: string; statusCode?: number | null; status: string; ms: number; error?: string | null }>
    }
    const [batchProgress, setBatchProgress] = useState<{
      api: ApiItem
      envName: string
      total: number
      completed: number
      currentTitle: string
      hidden: boolean
    } | null>(null)
    const [batchResult, setBatchResult] = useState<{
      api: ApiItem
      envName: string
      items: BatchRunCaseResult[]
    } | null>(null)
    const [batchFilter, setBatchFilter] = useState<'all' | 'passed' | 'failed'>('all')
    const [expandedCaseIds, setExpandedCaseIds] = useState<Record<string, boolean>>({})

    /** 运行全部用例：展示「用例执行进度」弹窗（可后台运行），完成后展示「运行结果」明细弹窗。 */
    const runAll = async (item: ApiItem): Promise<void> => {
      const linked = casesByInterface.get(item.id) ?? []
      const targets = linked.slice(0, 20).filter((entry) => Boolean(entry.scenarioId))
      const envName = activeRunEnv ? activeRunEnv.name : '未配置环境'
      setRunningId(item.id)
      setError(null)
      setMessage(null)
      setBatchResult(null)
      setBatchFilter('all')
      setExpandedCaseIds({})
      const results: BatchRunCaseResult[] = []
      try {
        if (targets.length === 0) {
          setBatchProgress({ api: item, envName, total: 1, completed: 0, currentTitle: `${item.name}（接口调试）`, hidden: false })
          const started = Date.now()
          const data = await call('/qa/api/execute', {
            method: 'POST',
            body: JSON.stringify({ interfaceId: item.id, environmentId: effectiveRunEnvId || null }),
          })
          const run = data.run as RunRecord
          results.push({
            id: item.id,
            title: `${item.name}（接口调试）`,
            runId: run.id,
            status: run.status === 'passed' ? 'passed' : run.status === 'error' ? 'error' : 'failed',
            startedAt: run.startedAt,
            ms: Number(run.response?.ms ?? Date.now() - started),
            error: run.error ?? null,
            steps: [
              {
                name: item.name,
                method: item.method,
                kind: '业务',
                statusCode: run.response?.status ?? null,
                status: run.status,
                ms: Number(run.response?.ms ?? 0),
                error: run.error ?? null,
              },
            ],
          })
          setBatchProgress((p) => (p ? { ...p, completed: 1 } : null))
        } else {
          setBatchProgress({ api: item, envName, total: targets.length, completed: 0, currentTitle: targets[0]?.title ?? '', hidden: false })
          for (let idx = 0; idx < targets.length; idx += 1) {
            const entry = targets[idx]
            setBatchProgress((p) => (p ? { ...p, completed: idx, currentTitle: entry.title } : null))
            const started = Date.now()
            try {
              const data = await call(`/qa/api/scenarios/${encodeURIComponent(entry.scenarioId as string)}/execute`, {
                method: 'POST',
                body: JSON.stringify({ ...(effectiveRunEnvId ? { environmentId: effectiveRunEnvId } : {}) }),
              })
              const run = data.run as RunRecord
              const runSteps = Array.isArray((run as any).steps)
                ? ((run as any).steps as Array<Record<string, any>>).map((s) => ({
                    name: String(s.name ?? '步骤'),
                    method: s.method ? String(s.method) : undefined,
                    kind: s.kind ? String(s.kind) : '业务',
                    statusCode: typeof s.statusCode === 'number' ? s.statusCode : null,
                    status: String(s.status ?? run.status),
                    ms: Number(s.ms ?? 0),
                    error: s.error ? String(s.error) : null,
                  }))
                : []
              results.push({
                id: entry.id,
                title: entry.title,
                runId: run.id,
                status: run.status === 'passed' ? 'passed' : run.status === 'error' ? 'error' : 'failed',
                startedAt: run.startedAt,
                ms: Number((run as any).ms ?? Date.now() - started),
                error: run.error ?? null,
                steps: runSteps,
              })
            } catch (err) {
              results.push({
                id: entry.id,
                title: entry.title,
                runId: '—',
                status: 'error',
                startedAt: new Date().toISOString(),
                ms: Date.now() - started,
                error: err instanceof Error ? err.message : String(err),
                steps: [],
              })
            }
          }
          setBatchProgress((p) => (p ? { ...p, completed: targets.length } : null))
        }
        setBatchProgress(null)
        setBatchResult({ api: item, envName, items: results })
        if (results[0]) setExpandedCaseIds({ [results[0].id]: true })
        runs.reload()
        list.reload()
      } catch (err) {
        setBatchProgress(null)
        setError(err instanceof Error ? err.message : String(err))
      } finally {
        setRunningId(null)
      }
    }

    const [importAiPrompt, setImportAiPrompt] = useState(DEFAULT_IMPORT_PROMPT)
    const [importUrlError, setImportUrlError] = useState('')
    const [importFileError, setImportFileError] = useState('')
    const [uploadPath, setUploadPath] = useState('')
    const [uploadSize, setUploadSize] = useState<number | null>(null)
    const [contractPreview, setContractPreview] = useState<any>(null)
    const [selectedDiffFields, setSelectedDiffFields] = useState<Record<string, boolean>>({})
    const [uploading, setUploading] = useState(false)

    /** 上传本地接口文档到本机临时目录，只把真实文件路径传给 AI，避免在对话中塞入大段文档原文。 */
    const readFile = async (file: File | null): Promise<void> => {
      if (!file) return
      setError(null)
      setImportFileError('')
      setUploading(true)
      try {
        const bytes = new Uint8Array(await file.arrayBuffer())
        let binary = ''
        const chunkSize = 0x8000
        for (let i = 0; i < bytes.length; i += chunkSize) {
          binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize))
        }
        const base64 = btoa(binary)
        const uploaded = (await call('/qa/api/uploads', {
          method: 'POST',
          body: JSON.stringify({ fileName: file.name, content: base64, encoding: 'base64' }),
        })) as { fileName: string; filePath: string; size: number }
        setFileName(uploaded.fileName || file.name)
        setUploadPath(uploaded.filePath)
        setUploadSize(uploaded.size ?? file.size)
        setContent('')
      } catch (err) {
        setImportFileError(`上传文件失败：${err instanceof Error ? err.message : String(err)}`)
      } finally {
        setUploading(false)
      }
    }

    const importViaAi = async (): Promise<void> => {
      setImportUrlError('')
      setImportFileError('')
      if (importTab === 'url') {
        const trimmedUrl = importUrl.trim()
        if (!trimmedUrl) {
          setImportUrlError('请填写在线文档地址')
          document.getElementById('qa-import-url-input')?.focus()
          return
        }
        let parsedUrl: URL | null = null
        try {
          parsedUrl = new URL(trimmedUrl)
        } catch {
          parsedUrl = null
        }
        if (!parsedUrl || (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') || !parsedUrl.hostname) {
          setImportUrlError('请输入合法的文档地址，需以 http:// 或 https:// 开头')
          document.getElementById('qa-import-url-input')?.focus()
          return
        }
      } else {
        if (!uploadPath.trim()) {
          setImportFileError('请先选择本地文件或填写本地文档路径')
          return
        }
      }
      setBusy(true)
      try {
        const targetLines =
          importTab === 'url'
            ? [`- 文档地址：${importUrl.trim()}`]
            : [
                `- 文档路径：${uploadPath.trim()}`,
                ...(fileName ? [`- 文件名：${fileName}`] : []),
              ]
        await startTestModeAiTask({
          title:
            importTab === 'url'
              ? '请读取并解析在线接口文档，完成接口资产登记：'
              : '请读取并解析本地接口文档，完成接口资产登记：',
          skill: 'qa-api-case-orchestration',
          instruction: importAiPrompt.trim() || DEFAULT_IMPORT_PROMPT,
          context: targetLines.join('\n'),
        })
        setShowImport(false)
        setMessage('已打开测试模式新会话并预填文档路径与任务说明，确认后即可发送解析。')
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err))
      } finally {
        setBusy(false)
      }
    }

    /** #123：删除一条导入记录。只移除记录本身，已导入接口与产物文件都不动。 */
    const removeImportRecord = async (item: ImportRecordItem): Promise<void> => {
      const confirmed = await qaConfirm(
        `删除「${item.title || '未命名文档'}」这条导入记录？记录里的新增、补全数量会一并消失，但已经导入的接口与运行产物文件都不会被删除。`,
        { title: '删除导入记录', confirmLabel: '删除', danger: true },
      )
      if (!confirmed) return
      try {
        await call(`/qa/api/imports/${encodeURIComponent(item.id)}`, { method: 'DELETE' })
        setHistoryItems((items) => (items ?? []).filter((entry) => entry.id !== item.id))
        setImportSummary((current) => (current?.id === item.id ? null : current))
        setHistoryError(null)
      } catch (error) {
        setHistoryError(error instanceof Error ? error.message : String(error))
      }
    }

    const previewImportDiff = async (): Promise<void> => {
      if (!uploadPath.trim() && !content.trim()) {
        setImportFileError('请先选择 OpenAPI / Postman 文件或填写路径')
        return
      }
      setBusy(true)
      setError(null)
      try {
        const payload = uploadPath.trim() ? { filePath: uploadPath.trim(), mode: 'preview' } : { content, mode: 'preview' }
        const data = await call('/qa/api/interfaces/import', { method: 'POST', body: JSON.stringify(payload) })
        setContractPreview(data)
        const defaults: Record<string, boolean> = {}
        for (const u of data.updated ?? []) {
          for (const ch of u.changes ?? []) {
            if (!ch.conflict) defaults[`${u.interfaceId}:${ch.field}`] = true
          }
        }
        setSelectedDiffFields(defaults)
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : String(cause))
      } finally {
        setBusy(false)
      }
    }

    const doImport = async (event?: React.FormEvent, useSelected = false): Promise<void> => {
      event?.preventDefault()
      if (!uploadPath.trim() && !content.trim()) {
        setImportFileError('请先选择 OpenAPI / Postman 文件或填写路径')
        return
      }
      setBusy(true)
      setError(null)
      setMessage(null)
      try {
        const selectedFields = useSelected
          ? Object.entries(selectedDiffFields)
              .filter(([, v]) => v)
              .map(([k]) => {
                const [interfaceId, field] = k.split(':')
                return { interfaceId, field }
              })
          : undefined
        const payload = uploadPath.trim()
          ? { filePath: uploadPath.trim(), mode: 'apply', ...(selectedFields ? { selectedFields } : {}) }
          : { content, mode: 'apply', ...(selectedFields ? { selectedFields } : {}) }
        const data = await call('/qa/api/interfaces/import', { method: 'POST', body: JSON.stringify(payload) })
        // 摘要直接消费接口返回的数字，逐项展示新增/补全/已存在/跳过，避免前端二次推断。
        const record = data.record as ImportRecordItem | undefined
        setImportSummary(
          record ?? {
            id: 'local',
            title: String(data.title ?? ''),
            version: String(data.version ?? ''),
            fileName: fileName || '',
            source: 'openapi',
            imported: Number(data.imported ?? 0),
            enriched: Number(data.enriched ?? 0),
            skippedExisting: Number(data.skippedExisting ?? 0),
            skipped: Number(data.skipped ?? 0),
            cleanedMappings: Number(data.cleanedMappings ?? 0),
            createdAt: new Date().toISOString(),
            createdBy: 'human',
          },
        )
        setMessage(null)
        setContent('')
        setFileName('')
        setUploadPath('')
        setUploadSize(null)
        setShowImport(false)
        list.reload()
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err))
      } finally {
        setBusy(false)
      }
    }

    const items = list.data?.items ?? []
    const methods = Array.from(new Set(items.map((item) => item.method))).sort()
    const modules = Array.from(new Set(items.map((item) => item.module).filter((value): value is string => Boolean(value)))).sort()
    const sources = Array.from(new Set(items.map((item) => item.source).filter((value): value is string => Boolean(value)))).sort()
    const keyword = query.trim().toLowerCase()
    const filtered = items.filter((item) => {
      if (keyword && !item.path.toLowerCase().includes(keyword) && !item.name.toLowerCase().includes(keyword)) return false
      if (methodFilter && item.method !== methodFilter) return false
      if (moduleFilter && item.module !== moduleFilter) return false
      if (sourceFilter && item.source !== sourceFilter) return false
      return true
    })
    const pagedInterfaces = usePaged(filtered)
    const hasFilter = Boolean(keyword || methodFilter || moduleFilter || sourceFilter)
    // 每个接口最近一次运行（/runs 已按开始时间倒序），用于卡片展示「最近执行」。
    const lastRunByInterface = new Map<string, RunItem>()
    for (const run of runs.data?.items ?? []) {
      if (!run.interfaceId || lastRunByInterface.has(run.interfaceId)) continue
      lastRunByInterface.set(run.interfaceId, run)
    }
    const resetFilters = (): void => {
      setQuery('')
      setMethodFilter('')
      setModuleFilter('')
      setSourceFilter('')
    }
    return h(
      'div',
      { className: 'qa-stack' },
      h(ErrorBanner, { error: list.error ?? error }),
      importSummary
        ? h(summary.SummaryCard, {
            title: importSummary.imported > 0 ? '导入完成' : importSummary.enriched > 0 ? '导入完成（以补全为主）' : '导入完成，没有新增接口',
            subtitle: `${importSummary.title || '未命名文档'}${importSummary.version ? ` ${importSummary.version}` : ''}${importSummary.fileName ? ` · ${importSummary.fileName}` : ''} · ${nowText(importSummary.createdAt)}`,
            tone: importSummary.imported > 0 ? 'good' : importSummary.enriched > 0 ? 'good' : 'warn',
            metrics: [
              { label: '新增接口', value: importSummary.imported, tone: importSummary.imported > 0 ? 'good' : 'muted' },
              { label: '补全字段', value: importSummary.enriched },
              { label: '已存在', value: importSummary.skippedExisting, hint: '同方法同路径，未重复创建' },
              { label: '文档内跳过', value: importSummary.skipped, hint: '解析阶段未识别的条目' },
            ],
            notes:
              importSummary.imported === 0 && importSummary.skippedExisting > 0 && importSummary.enriched === 0
                ? ['本次文档里的接口均已登记，且没有可补全的字段；如需覆盖人工维护的内容，请在详情抽屉里手工修改。']
                : [],
            actions: [
              h('button', { key: 'history', className: 'qa-btn qa-btn-sm', onClick: () => { void openImportHistory() } }, '查看导入历史'),
              h('button', { key: 'skip', className: 'qa-btn qa-btn-sm', onClick: () => { setQuery(''); setMethodFilter(''); setModuleFilter(''); setSourceFilter(''); list.reload() } }, '刷新列表'),
            ],
            onClose: () => setImportSummary(null),
          })
        : null,
      rowError ? h('div', { className: 'qa-error', role: 'alert' }, rowError) : null,
      message ? h('div', { className: 'qa-hint' }, message) : null,
      h(
        'div',
        { className: 'qa-grid' },
        h(StatCard, { label: '已登记接口', value: items.length, hint: 'OpenAPI 导入与手工登记' }),
        h(StatCard, { label: '路径模块', value: modules.length, hint: '按接口 module 去重' }),
        h(StatCard, { label: '请求方法', value: methods.length, hint: '去重后的 HTTP 方法' }),
        h(StatCard, { label: '数据来源', value: sources.length, hint: 'openapi / 手工' }),
      ),
      h(
        'div',
        { className: 'qa-panel' },
        h(
          'div',
          { className: 'qa-panel-head' },
          h('h3', null, `接口（${filtered.length}/${items.length}）`),
          h(
            'div',
            { className: 'qa-row', style: { alignItems: 'center' } },
            h(
              QaSelect,
              {
                value: effectiveRunEnvId,
                onChange: (event: React.ChangeEvent<HTMLSelectElement>) => setRunEnvId(event.target.value),
                'aria-label': '运行环境',
              },
              envItems.length > 0
                ? envItems.map((env) => h('option', { key: env.id, value: env.id }, `运行环境 · ${env.name}`))
                : h('option', { value: '' }, '未配置运行环境'),
            ),
            h('button', { className: 'qa-btn', onClick: () => list.reload() }, '刷新接口'),
            h('button', { className: 'qa-btn', onClick: () => setCreateOpen(true) }, '+ 新建接口'),
            h('button', { className: 'qa-btn', onClick: () => { void openImportHistory() } }, '导入历史'),
            h('button', { className: 'qa-btn qa-btn-primary', onClick: () => setShowImport(true) }, '导入接口'),
          ),
        ),
        h(QueryBar, {
          pageKey: 'api-interfaces',
          search: query,
          onSearchChange: setQuery,
          searchPlaceholder: '搜索接口名称或路径…',
          fields: [
            { key: 'method', label: '方法', options: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].map((m) => ({ value: m, label: m })) },
            { key: 'module', label: '模块', options: modules.map((m) => ({ value: m, label: m })) },
            { key: 'status', label: '状态', options: [{ value: 'draft', label: '草稿' }, { value: 'confirmed', label: '已确认' }] },
          ],
          conditions,
          onConditionsChange: setConditions,
          sort,
          onSortChange: setSort,
          totalCount: filtered.length,
          onClearAll: () => { resetFilters(); setConditions([]); setSort(null) },
        }),
        h(
          QaFilterBar,
          // 窄屏收敛：搜索与三个下拉收进「筛选」按钮，操作按钮始终可见。
          { activeCount: [query, methodFilter, moduleFilter, sourceFilter].filter(Boolean).length },
          h('input', {
            className: 'qa-input qa-filter-search',
            value: query,
            onChange: (event: React.ChangeEvent<HTMLInputElement>) => setQuery(event.target.value),
            placeholder: '搜索接口名称或路径',
            'aria-label': '搜索接口',
          }),
          h(
            QaSelect,
            { className: 'qa-select', value: methodFilter, onChange: (event: React.ChangeEvent<HTMLSelectElement>) => setMethodFilter(event.target.value), 'aria-label': '按请求方法筛选' },
            h('option', { value: '' }, '全部方法'),
            methods.map((method) => h('option', { key: method, value: method }, method)),
          ),
          h(
            QaSelect,
            { className: 'qa-select', value: moduleFilter, onChange: (event: React.ChangeEvent<HTMLSelectElement>) => setModuleFilter(event.target.value), 'aria-label': '按模块筛选' },
            h('option', { value: '' }, '全部模块'),
            modules.map((module) => h('option', { key: module, value: module }, module)),
          ),
          h(
            QaSelect,
            { className: 'qa-select', value: sourceFilter, onChange: (event: React.ChangeEvent<HTMLSelectElement>) => setSourceFilter(event.target.value), 'aria-label': '按来源筛选' },
            h('option', { value: '' }, '全部来源'),
            sources.map((source) => h('option', { key: source, value: source }, SOURCE_LABEL[source] ?? source)),
          ),
          hasFilter ? h('button', { className: 'qa-btn', onClick: resetFilters }, '清空筛选') : null,
        ),
        items.length === 0
          ? h(Empty, {
              text: '还没有接口',
              hint: '粘贴 OpenAPI 3 或 Postman Collection 导入，或手动登记后调试。',
              action: h(
                'div',
                { className: 'qa-row', style: { justifyContent: 'center', gap: 8 } },
                h(QaButton, { variant: 'primary', onClick: () => setCreateOpen(true) }, '+ 新建接口'),
                h(QaButton, { onClick: () => setShowImport(true) }, '导入接口'),
              ),
            })
          : filtered.length === 0
            ? h(Empty, { text: '没有匹配的接口，试试调整搜索或筛选条件。' })
            : h(
                QaTableFrame,
                {
                  tableId: 'api-interfaces',
                  className: 'qa-table',
                  sort,
                  onSortChange: setSort,
                  columns: [
                    { label: '接口名称', width: '26%', sortable: true, sortKey: 'name' },
                    { label: '方法 · 路径', width: '24%', sortable: true, sortKey: 'path' },
                    { label: '模块', width: '12%', sortable: true, sortKey: 'module' },
                    { label: '用例数', width: '8%', compact: true, align: 'center' },
                    { label: '更新时间', width: '12%', compact: true, align: 'right', optional: true, sortable: true, sortKey: 'updatedAt' },
                    { label: '操作', width: '18%', align: 'center' },
                  ],
                },
                h(
                  'tbody',
                  null,
                  sortClientItems(filtered.filter((item: ApiItem) => matchesQueryConditions(item, conditions)), sort).slice(0, pagedInterfaces.items.length || 20).map((item: ApiItem) => {
                    const linked = casesByInterface.get(item.id) ?? []
                    const lastRun = lastRunByInterface.get(item.id)
                    return h(
                      'tr',
                      { key: item.id },
                      h(
                        'td',
                        { className: 'qa-col-name' },
                        h('div', { className: 'qa-api-name qa-ellipsis', title: item.name }, item.name),
                        h(
                          'div',
                          { className: 'qa-api-meta' },
                          h('span', { className: 'qa-hint' }, `来源：${item.source === 'openapi' ? 'OpenAPI' : '手工'}`),
                          lastRun ? h('span', { className: 'qa-hint' }, '最近 ', h(Badge, { status: lastRun.status })) : null,
                        ),
                      ),
                      h(
                        'td',
                        { className: 'qa-col-method' },
                        h('div', { className: 'qa-row', style: { alignItems: 'center', gap: 6, flexWrap: 'nowrap' } }, h('span', { className: `qa-method qa-method-${methodClass(item.method)}` }, item.method), h('span', { className: 'qa-mono', title: item.path }, item.path)),
                      ),
                      h('td', { className: 'qa-nowrap' }, item.module || '—'),
                      h('td', null, String(linked.length)),
                      h('td', { className: 'qa-mono' }, nowText(item.updatedAt)),
                      h(
                        'td',
                        null,
                        h(
                          'div',
                          { className: 'qa-row', style: { gap: 6 } },
                          h(QaButton, { size: 'sm', onClick: () => setDetailId(item.id) }, '详情'),
                          h(QaButton, { size: 'sm', onClick: () => setGenerateId(item.id) }, '生成用例'),
                          h(QaButton, { size: 'sm', disabled: runningId === item.id, onClick: () => { void runAll(item) } }, runningId === item.id ? '运行中…' : '运行全部用例'),
                          h(QaButton, { size: 'sm', onClick: () => { void removeInterfaceRow(item) } }, '删除'),
                        ),
                      ),
                    )
                  }),
                ),
              ),
        h(QaPager, { page: pagedInterfaces.page, total: filtered.length, onPage: pagedInterfaces.setPage }),
        historyOpen
          ? h(
              Drawer,
              {
                title: '导入历史',
                subtitle: '按工作区隔离，仅展示当前工作区的导入记录。',
                onClose: () => setHistoryOpen(false),
              },
              historyError ? h(ErrorBanner, { error: historyError }) : null,
              historyLoading
                ? h('div', { className: 'qa-hint' }, '正在读取导入记录…')
                : (historyItems ?? []).length === 0
                  ? h(Empty, { text: '还没有导入记录', hint: '通过「导入接口」导入 OpenAPI / Postman 文档后，这里会保留每次的摘要。' })
                  : h(
                      'div',
                      { className: 'qa-stack', style: { gap: 10 } },
                      (historyItems ?? []).map((item) =>
                        h(summary.SummaryRow, {
                          key: item.id,
                          title: `${item.title || '未命名文档'}${item.version ? ` ${item.version}` : ''}`,
                          meta: `${nowText(item.createdAt)} · ${item.source === 'postman' ? 'Postman' : 'OpenAPI'}${item.fileName ? ` · ${item.fileName}` : ''}${item.createdBy === 'ai' ? ' · AI 触发' : ''}`,
                          metrics: [
                            { label: '新增', value: item.imported },
                            { label: '补全', value: item.enriched },
                            { label: '已存在', value: item.skippedExisting },
                            { label: '跳过', value: item.skipped },
                          ],
                          extra: h(
                            'div',
                            { className: 'qa-row', style: { justifyContent: 'flex-end' } },
                            h('button', { className: 'qa-btn qa-btn-sm', onClick: () => { setImportSummary(item); setHistoryOpen(false) } }, '在页面上查看'),
                            h('button', { className: 'qa-btn qa-btn-sm qa-btn-danger', onClick: () => { void removeImportRecord(item) } }, '删除'),
                          ),
                        }),
                      ),
                    ),
            )
          : null,
        showImport
          ? h(
              QaModal,
              {
                title: '导入接口文档',
                description: `资料和任务说明将发送到当前工作区的测试模式对话。`,
                wide: true,
                onClose: () => setShowImport(false),
                footer: h(
                  'div',
                  { className: 'qa-row', style: { justifyContent: 'space-between', width: '100%' } },
                  importTab !== 'url' && uploadPath.trim().length > 0 && /\.(json|ya?ml)$/i.test(uploadPath.trim())
                    ? h(
                        'div',
                        { className: 'qa-row', style: { gap: 6 } },
                        h(QaButton, { disabled: busy || uploading, onClick: () => { void previewImportDiff() } }, '预览差异'),
                        h(QaButton, { disabled: busy || uploading, onClick: () => { void doImport(undefined, Boolean(contractPreview)) } }, contractPreview ? '应用勾选变更' : '直接解析 OpenAPI'),
                      )
                    : h('span', null),
                  h(
                    'div',
                    { className: 'qa-row' },
                    h(QaButton, { onClick: () => setShowImport(false) }, '取消'),
                    h(QaButton, { variant: 'primary', disabled: busy || uploading, onClick: () => { void importViaAi() } }, busy ? '准备中…' : '解析并进入 AI 对话 →'),
                  ),
                ),
              },
              h(
                'div',
                { className: 'qa-stack', style: { gap: 14 } },
                contractPreview
                  ? h(
                      'div',
                      { className: 'qa-drawer-section' },
                      h('h4', null, contractPreview.unchanged ? '契约差异预览（无差异）' : `契约差异预览：新增 ${contractPreview.added?.length ?? 0} · 变更 ${contractPreview.updated?.length ?? 0} · 移除 ${contractPreview.removed?.length ?? 0}`),
                      contractPreview.affectedCases?.length || contractPreview.affectedScenarios?.length
                        ? h('div', { className: 'qa-hint' }, `受影响资产：${contractPreview.affectedCases?.length ?? 0} 条用例、${contractPreview.affectedScenarios?.length ?? 0} 个节点流`)
                        : null,
                      (contractPreview.updated ?? []).map((u: any) =>
                        h(
                          'div',
                          { key: u.interfaceId, className: 'qa-stack', style: { marginTop: 6 } },
                          h('div', { className: 'qa-mono' }, `${u.interfaceId} · ${u.key}`),
                          (u.changes ?? []).map((ch: any) => {
                            const key = `${u.interfaceId}:${ch.field}`
                            return h(
                              'label',
                              { key, className: 'qa-row', style: { gap: 6, alignItems: 'center', cursor: 'pointer' } },
                              h('input', {
                                type: 'checkbox',
                                checked: Boolean(selectedDiffFields[key]),
                                onChange: (e: React.ChangeEvent<HTMLInputElement>) =>
                                  setSelectedDiffFields((prev) => ({ ...prev, [key]: e.target.checked })),
                              }),
                              h('span', { className: 'qa-hint' }, `${ch.field}${ch.conflict ? '（与手工修改冲突）' : ''}`),
                            )
                          }),
                        ),
                      ),
                    )
                  : null,
                h(
                  'div',
                  { className: 'qa-tabs', role: 'tablist' },
                  h('button', { type: 'button', role: 'tab', 'aria-selected': importTab !== 'url', className: `qa-tab${importTab !== 'url' ? ' qa-tab-active' : ''}`, onClick: () => { setImportTab('file'); setImportUrlError('') } }, '本地文件'),
                  h('button', { type: 'button', role: 'tab', 'aria-selected': importTab === 'url', className: `qa-tab${importTab === 'url' ? ' qa-tab-active' : ''}`, onClick: () => { setImportTab('url'); setImportFileError('') } }, '在线地址'),
                ),
                importTab === 'url'
                  ? h(
                      'div',
                      { className: 'qa-field' },
                      h('label', null, '在线文档地址'),
                      h('input', {
                        id: 'qa-import-url-input',
                        className: `qa-input${importUrlError ? ' qa-input-err' : ''}`,
                        value: importUrl,
                        onChange: (event: React.ChangeEvent<HTMLInputElement>) => { setImportUrl(event.target.value); if (importUrlError) setImportUrlError('') },
                        placeholder: 'https://example.com/openapi.json',
                        'aria-label': '在线接口文档地址',
                      }),
                      importUrlError
                        ? h('div', { className: 'qa-field-err' }, importUrlError)
                        : h('div', { className: 'qa-hint' }, '可以填写文档分享页、Swagger UI 或原始 JSON / YAML 地址。'),
                    )
                  : h(
                      'div',
                      { className: 'qa-stack', style: { gap: 10 } },
                      h(
                        'div',
                        { className: 'qa-field' },
                        h('label', null, '选择本地接口文档'),
                        h(
                          'div',
                          {
                            style: {
                              border: `1px dashed ${importFileError ? 'var(--dsw-alias-state-error-primary,#dc2626)' : 'var(--dsw-alias-border-l3,#d5d9e0)'}`,
                              borderRadius: 12,
                              padding: '14px 16px',
                              background: 'var(--dsw-alias-bg-layer-1,#fafafa)',
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'space-between',
                              gap: 12,
                              flexWrap: 'wrap',
                            },
                          },
                          h(
                            'div',
                            { style: { minWidth: 0 } },
                            h('div', { style: { fontSize: 13, fontWeight: 500, color: 'var(--dsw-alias-label-primary,#161616)' } }, fileName || '支持 JSON、YAML、Markdown、文本、Word、PDF'),
                            h(
                              'div',
                              { className: 'qa-hint' },
                              uploading
                                ? '正在保存到本机临时目录…'
                                : uploadSize !== null
                                  ? `已就绪（${(uploadSize / 1024).toFixed(1)} KB），仅向对话传递文件路径`
                                  : '选择文件后自动落盘并传入路径，或在下方直接填写本机路径',
                            ),
                          ),
                          h(
                            'label',
                            { className: 'qa-btn qa-btn-sm qa-file-btn', style: { margin: 0 } },
                            uploading ? '上传中…' : '选择文件',
                            h('input', {
                              type: 'file',
                              accept: '.json,.yaml,.yml,.md,.txt,.doc,.docx,.pdf',
                              style: { display: 'none' },
                              onChange: (event: React.ChangeEvent<HTMLInputElement>) => {
                                const f = event.target.files?.[0] ?? null
                                event.target.value = ''
                                void readFile(f)
                              },
                            }),
                          ),
                        ),
                      ),
                      h(
                        'div',
                        { className: 'qa-field' },
                        h('label', null, '本地文档路径'),
                        h('input', {
                          className: `qa-input qa-mono${importFileError ? ' qa-input-err' : ''}`,
                          value: uploadPath,
                          onChange: (event: React.ChangeEvent<HTMLInputElement>) => {
                            setUploadPath(event.target.value)
                            if (importFileError) setImportFileError('')
                          },
                          placeholder: '/path/to/openapi.yaml 或通过上方选择文件自动填充',
                          'aria-label': '本地接口文档路径',
                        }),
                        importFileError ? h('div', { className: 'qa-field-err' }, importFileError) : null,
                      ),
                    ),
                h(
                  'div',
                  { className: 'qa-field' },
                  h('label', null, '▾ 发给 AI 的任务说明'),
                  h('textarea', {
                    className: 'qa-input qa-textarea',
                    style: { minHeight: 148 },
                    value: importAiPrompt,
                    onChange: (event: React.ChangeEvent<HTMLTextAreaElement>) => setImportAiPrompt(event.target.value),
                  }),
                ),
              ),
            )
          : null,
      ),
      detailId
        ? h(InterfaceDrawer, {
            apiId: detailId,
            refreshKey: detailVersion,
            onClose: () => setDetailId(null),
            onChanged: () => list.reload(),
            onEdit: (target: ApiItem) => setEditingItem(target),
            onDeleted: (target: ApiItem) => {
              setMessage(`接口 ${target.id} 已删除`)
              list.reload()
            },
          })
        : null,
      createOpen || editingItem
        ? h(InterfaceEditorDrawer, {
            mode: editingItem ? 'edit' : 'create',
            item: editingItem,
            modules,
            onClose: () => {
              setCreateOpen(false)
              setEditingItem(null)
            },
            onSaved: (text: string) => {
              setMessage(text)
              list.reload()
              setDetailVersion((version) => version + 1)
            },
          })
        : null,
      batchProgress && !batchProgress.hidden
        ? h(
            QaModal,
            {
              title: `用例执行进度 · ${batchProgress.api.name}`,
              description: `${batchProgress.api.method} ${batchProgress.api.path} · 运行环境 ${batchProgress.envName}`,
              onClose: () => setBatchProgress((p) => (p ? { ...p, hidden: true } : null)),
              footer: h(
                'div',
                { className: 'qa-row', style: { justifyContent: 'flex-end' } },
                h(QaButton, { onClick: () => setBatchProgress((p) => (p ? { ...p, hidden: true } : null)) }, '后台运行'),
              ),
            },
            h(
              'div',
              { className: 'qa-stack', style: { gap: 12 } },
              h('div', { style: { fontSize: 13.5, fontWeight: 500 } }, `已完成 ${batchProgress.completed} / ${batchProgress.total} 条用例`),
              h(
                'div',
                { className: 'qa-progress', style: { height: 8 } },
                h('div', {
                  className: 'qa-progress-fill',
                  style: { width: `${Math.round((batchProgress.completed / Math.max(1, batchProgress.total)) * 100)}%`, height: '100%', borderRadius: 999, transition: 'width .2s ease' },
                }),
              ),
              h('div', { className: 'qa-hint' }, `正在执行用例：${batchProgress.currentTitle}`),
            ),
          )
        : null,
      batchResult
        ? (() => {
            const allItems = batchResult.items
            const passedItems = allItems.filter((r) => r.status === 'passed')
            const failedItems = allItems.filter((r) => r.status !== 'passed')
            const shownItems = batchFilter === 'passed' ? passedItems : batchFilter === 'failed' ? failedItems : allItems
            const allExpanded = shownItems.length > 0 && shownItems.every((r) => expandedCaseIds[r.id])
            return h(
              QaModal,
              {
                title: `运行结果 · ${batchResult.api.name}`,
                description: `${batchResult.api.method} ${batchResult.api.path} · 运行环境 ${batchResult.envName} · 已返回 ${allItems.length} 条用例结果`,
                wide: true,
                onClose: () => setBatchResult(null),
                footer: h(
                  'div',
                  { className: 'qa-row', style: { justifyContent: 'flex-end' } },
                  h(QaButton, { onClick: () => setBatchResult(null) }, '关闭'),
                ),
              },
              h(
                'div',
                { className: 'qa-stack', style: { gap: 12 } },
                h(
                  'div',
                  { className: 'qa-row', style: { justifyContent: 'space-between', alignItems: 'center' } },
                  h(
                    'div',
                    { className: 'qa-tabs', role: 'tablist' },
                    h('button', { type: 'button', role: 'tab', 'aria-selected': batchFilter === 'all', className: `qa-tab${batchFilter === 'all' ? ' qa-tab-active' : ''}`, onClick: () => setBatchFilter('all') }, `全部用例 ${allItems.length}`),
                    h('button', { type: 'button', role: 'tab', 'aria-selected': batchFilter === 'passed', className: `qa-tab${batchFilter === 'passed' ? ' qa-tab-active' : ''}`, onClick: () => setBatchFilter('passed') }, `通过 ${passedItems.length}`),
                    h('button', { type: 'button', role: 'tab', 'aria-selected': batchFilter === 'failed', className: `qa-tab${batchFilter === 'failed' ? ' qa-tab-active' : ''}`, onClick: () => setBatchFilter('failed') }, `失败 ${failedItems.length}`),
                  ),
                  h(
                    'button',
                    {
                      type: 'button',
                      className: 'qa-qs-step-link',
                      onClick: () => {
                        const next: Record<string, boolean> = {}
                        for (const r of shownItems) next[r.id] = !allExpanded
                        setExpandedCaseIds(next)
                      },
                    },
                    allExpanded ? '收起当前列表' : '展开当前列表',
                  ),
                ),
                shownItems.length === 0
                  ? h(Empty, { text: '该筛选条件下没有用例结果' })
                  : shownItems.map((res) => {
                      const isOpen = Boolean(expandedCaseIds[res.id])
                      return h(
                        'div',
                        {
                          key: res.id,
                          style: {
                            border: '.5px solid var(--dsw-alias-border-l2,#dedede)',
                            borderRadius: 12,
                            background: 'var(--dsw-alias-bg-layer-1,#fafafa)',
                            overflow: 'hidden',
                          },
                        },
                        h(
                          'button',
                          {
                            type: 'button',
                            onClick: () => setExpandedCaseIds((prev) => ({ ...prev, [res.id]: !prev[res.id] })),
                            style: {
                              width: '100%',
                              border: 0,
                              background: 'transparent',
                              padding: '12px 14px',
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'space-between',
                              gap: 10,
                              cursor: 'pointer',
                              textAlign: 'left',
                              font: 'inherit',
                            },
                          },
                          h(
                            'span',
                            { style: { fontWeight: 500, fontSize: 13.5, color: 'var(--dsw-alias-label-primary,#161616)' } },
                            `${isOpen ? '▾ ' : '▸ '}${res.title}`,
                          ),
                          h(Badge, { status: res.status }),
                        ),
                        isOpen
                          ? h(
                              'div',
                              { style: { padding: '0 14px 12px', display: 'flex', flexDirection: 'column', gap: 8, borderTop: '.5px solid var(--dsw-alias-border-l1,#eceef2)', paddingTop: 10 } },
                              h('div', { className: 'qa-hint', style: { fontSize: 12 } }, `${res.runId} · 开始时间 ${nowText(res.startedAt)} · 耗时 ${(res.ms / 1000).toFixed(2)} 秒`),
                              res.error ? h('div', { className: 'qa-field-err', style: { marginTop: 0 } }, res.error) : null,
                              res.steps.length > 0
                                ? h(
                                    'div',
                                    { style: { display: 'flex', flexDirection: 'column', gap: 6 } },
                                    res.steps.map((st, sIdx) =>
                                      h(
                                        'div',
                                        {
                                          key: sIdx,
                                          style: {
                                            display: 'flex',
                                            alignItems: 'center',
                                            justifyContent: 'space-between',
                                            gap: 10,
                                            padding: '8px 10px',
                                            borderRadius: 8,
                                            background: 'var(--dsw-alias-bg-base,#fff)',
                                            border: '.5px solid var(--dsw-alias-border-l1,#e9e9e9)',
                                            fontSize: 12.5,
                                          },
                                        },
                                        h(
                                          'div',
                                          { style: { display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 } },
                                          h('span', { className: 'qa-mono' }, `#${sIdx + 1}`),
                                          st.method ? h('span', { className: `qa-method qa-method-${st.method.toLowerCase()}` }, st.method) : null,
                                          h('span', { style: { fontWeight: 500 } }, st.name),
                                          st.statusCode !== null && st.statusCode !== undefined ? h('span', { className: 'qa-mono' }, String(st.statusCode)) : null,
                                        ),
                                        h('span', { className: 'qa-hint', style: { flex: '0 0 auto' } }, `${(st.ms / 1000).toFixed(2)} 秒`),
                                      ),
                                    ),
                                  )
                                : null,
                            )
                          : null,
                      )
                    }),
              ),
            )
          })()
        : null,
      generateId
        ? h(GenerateCasesDrawer, {
            target: 'interface',
            targetId: generateId,
            targetName: filtered.find((entry) => entry.id === generateId)?.name ?? generateId,
            onClose: () => {
              setGenerateId(null)
              list.reload()
            },
          })
        : null,
    )
  }
  return { InterfacesTab, InterfaceInlineDebug, InterfaceDrawer, GenerateCasesDrawer }
}
