/**
 * 接口资产管理视图：列表、导入、内联调试、详情抽屉与用例生成。
 */
import type React from 'react'
import type { ClientKit } from '../../kit.js'
import type { SortState } from '../../table.js'
import { matchesQueryConditions, sortClientItems, type QueryCondition } from '../../ui/query-bar.js'
import type { ApiItem, EnvItem, RunRecord, RunItem } from './types.js'
import { DEFAULT_IMPORT_PROMPT } from '../../prompts.js'
import { createSummarySection } from '../../summary.js'
import { SOURCE_LABEL } from '../../workbench-config.js'
import { createInterfacesFormSection } from './interfaces-form.js'
import { createInterfacesWorkbenchSection } from './interfaces-workbench.js'
import { toErrorMessage } from '../../../shared/utils.js'
import { createInterfacesOverlays, type ContractPreviewState } from './interfaces-drawers.js'

/** 「更多」动作菜单项的内联样式：宿主未提供菜单组件，按需在此维护。 */

/** 导入记录（#120）：与宿主 importRecordSchema 同形，仅取页面需要的字段。 */
export interface ImportRecordItem {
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
  const { renderInterfacesOverlays } = createInterfacesOverlays(kit)
  const {
    h,
    useState,
    call,
    useLoad,
    usePageAction,
    usePageMemory,
    navigateWorkbench,
    confirmDialog,
    startTestModeAiTask,
    nowText,
    methodClass,
    Badge,
    Button,
    Select,
    ErrorBanner,
    Empty,
    Skeleton,
    StatCard,
    TableFrame,
    Pager,
    usePaged,
    QueryBar,
    RowActions,
    ActionMenu,
  } = kit

  const summary = createSummarySection(kit)
  const { InterfaceInlineDebug, InterfaceEditorDrawer, GenerateCasesDrawer } = createInterfacesFormSection(kit)
  const { InterfaceDrawer } = createInterfacesWorkbenchSection(kit, { GenerateCasesDrawer })

  function InterfacesTab(): JSX.Element {
    const list = useLoad<{ items: ApiItem[] }>(() => call('/tp/api/interfaces'), [])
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
        const data = (await call('/tp/api/imports?limit=50')) as { items?: ImportRecordItem[] }
        setHistoryItems(data.items ?? [])
      } catch (err) {
        setHistoryError(toErrorMessage(err))
      } finally {
        setHistoryLoading(false)
      }
    }
    /** #124：列表行直接删除接口，引用检查与错误提示由宿主返回。 */
    const removeInterfaceRow = async (item: ApiItem): Promise<void> => {
      const confirmed = await confirmDialog(
        `删除接口「${item.name}」？删除后请求定义与错误码一并移除，已生成的用例与节点流不会被级联删除；若仍被引用，会提示你先处理。`,
        { title: '删除接口', confirmLabel: '删除接口', danger: true },
      )
      if (!confirmed) return
      setMessage(null)
      setRowError(null)
      try {
        await call(`/tp/api/interfaces/${encodeURIComponent(item.id)}`, { method: 'DELETE' })
        setMessage(`接口 ${item.id} 已删除`)
        list.reload()
      } catch (err) {
        setRowError(toErrorMessage(err))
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
    const [query, setQuery] = usePageMemory('api-interfaces:query', '')
    const [conditions, setConditions] = useState<QueryCondition[]>([])
    const [sort, setSort] = useState<SortState | null>(null)
    const [resetSignal, setResetSignal] = useState(0)
    const [detailId, setDetailId] = kit.useHashEntity('api', 'interfaces')
    usePageAction<{ interfaceId?: string }>('api:open-interface', (payload) => {
      if (payload && payload.interfaceId) setDetailId(payload.interfaceId)
    })
    const [generateId, setGenerateId] = useState<string | null>(null)
    const [runningId, setRunningId] = useState<string | null>(null)
    const [importTab, setImportTab] = useState<'paste' | 'file' | 'url'>('paste')
    const [importUrl, setImportUrl] = useState('')
    const [fileName, setFileName] = useState('')
    const runs = useLoad<{ items: RunItem[] }>(() => call('/tp/api/runs?limit=100&excludeKind=web,app,perf'), [])
    const cases = useLoad<{
      items: Array<{ id: string; title: string; interfaceId?: string | null; scenarioId?: string | null }>
    }>(() => call('/tp/api/cases?limit=1000'), [])
    const scenarios = useLoad<{
      items: Array<{ id: string; name: string; steps?: Array<{ interfaceId?: string | null; disabled?: boolean }> }>
    }>(() => call('/tp/api/scenarios?limit=200'), [])
    const casesByInterface = new Map<
      string,
      Array<{ id: string; title: string; interfaceId?: string | null; scenarioId?: string | null }>
    >()
    for (const item of cases.data?.items ?? []) {
      if (!item.interfaceId) continue
      const bucket = casesByInterface.get(item.interfaceId) ?? []
      bucket.push(item)
      casesByInterface.set(item.interfaceId, bucket)
    }
    // 业务流用例（interfaceId=null）没有直接挂在接口上；通过节点流步骤反查所属接口，
    // 让“运行全部用例”只执行真正会覆盖当前接口的业务流用例，不伪造单接口用例执行。
    const runnableCasesByInterface = new Map<string, Array<{ id: string; title: string; scenarioId?: string | null }>>()
    for (const scenario of scenarios.data?.items ?? []) {
      const covered = new Set<string>()
      for (const step of scenario.steps ?? []) {
        if (!step.disabled && step.interfaceId) covered.add(step.interfaceId)
      }
      if (covered.size === 0) continue
      for (const testCase of cases.data?.items ?? []) {
        if (testCase.scenarioId !== scenario.id) continue
        for (const interfaceId of covered) {
          const bucket = runnableCasesByInterface.get(interfaceId) ?? []
          if (!bucket.some((entry) => entry.id === testCase.id)) bucket.push(testCase)
          runnableCasesByInterface.set(interfaceId, bucket)
        }
      }
    }

    const envs = useLoad<{ items: EnvItem[] }>(() => call('/tp/api/environments?scope=api'), [])
    const [runEnvId, setRunEnvId] = useState('')
    const envItems = envs.data?.items ?? []
    const effectiveRunEnvId = envItems.some((e) => e.id === runEnvId) ? runEnvId : (envItems[0]?.id ?? '')
    const activeRunEnv = envItems.find((e) => e.id === effectiveRunEnvId) ?? null

    interface BatchRunCaseResult {
      id: string
      title: string
      runId: string
      status: 'passed' | 'failed' | 'error' | 'canceled' | 'interrupted'
      startedAt: string
      ms: number
      error?: string | null
      errorDetail?: string | null
      steps: Array<{
        name: string
        method?: string
        kind?: string
        statusCode?: number | null
        status: string
        ms: number
        error?: string | null
        errorDetail?: string | null
      }>
    }
    const [batchProgress, setBatchProgress] = useState<{
      api: ApiItem
      envName: string
      total: number
      completed: number
      currentTitle: string
      executing: boolean
      passed: number
      failed: number
      canceled: number
      interrupted: number
      hidden: boolean
    } | null>(null)
    const [batchResult, setBatchResult] = useState<{
      api: ApiItem
      envName: string
      items: BatchRunCaseResult[]
    } | null>(null)
    const [batchFilter, setBatchFilter] = useState<'all' | 'passed' | 'failed'>('all')
    const [expandedCaseIds, setExpandedCaseIds] = useState<Record<string, boolean>>({})

    /** 单接口运行：直连真实执行器，展示进度与结果明细。 */
    const runSingle = async (item: ApiItem): Promise<void> => {
      const envName = activeRunEnv ? activeRunEnv.name : '未配置环境'
      setRunningId(item.id)
      setError(null)
      setMessage(null)
      setBatchResult(null)
      setBatchFilter('all')
      setExpandedCaseIds({})
      const results: BatchRunCaseResult[] = []
      try {
        setBatchProgress({
          api: item,
          envName,
          total: 1,
          completed: 0,
          currentTitle: `${item.name}（接口调试）`,
          executing: true,
          passed: 0,
          failed: 0,
          canceled: 0,
          interrupted: 0,
          hidden: false,
        })
        const started = Date.now()
        const data = await call('/tp/api/execute', {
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
          errorDetail: run.errorDetail ?? null,
          steps: [
            {
              name: item.name,
              method: item.method,
              kind: '业务',
              statusCode: run.response?.status ?? null,
              status: run.status,
              ms: Number(run.response?.ms ?? 0),
              error: run.error ?? null,
              errorDetail: run.errorDetail ?? null,
            },
          ],
        })
        setBatchProgress((p) => (p ? { ...p, completed: 1 } : null))
        setBatchProgress(null)
        setBatchResult({ api: item, envName, items: results })
        if (results[0]) setExpandedCaseIds({ [results[0].id]: true })
        runs.reload()
        list.reload()
      } catch (err) {
        setBatchProgress(null)
        setError(toErrorMessage(err))
      } finally {
        setRunningId(null)
      }
    }

    /** 运行全部用例：仅执行覆盖当前接口的业务流用例；无可用用例时回退为单接口真实运行。 */
    const runAll = async (item: ApiItem): Promise<void> => {
      const targets = (runnableCasesByInterface.get(item.id) ?? []).slice(0, 20)
      if (targets.length === 0) {
        await runSingle(item)
        return
      }
      const envName = activeRunEnv ? activeRunEnv.name : '未配置环境'
      setRunningId(item.id)
      setError(null)
      setMessage(null)
      setBatchResult(null)
      setBatchFilter('all')
      setExpandedCaseIds({})
      const results: BatchRunCaseResult[] = []
      try {
        const progress = { passed: 0, failed: 0, canceled: 0, interrupted: 0 }
        setBatchProgress({
          api: item,
          envName,
          total: targets.length,
          completed: 0,
          currentTitle: targets[0]?.title ?? '',
          executing: true,
          ...progress,
          hidden: false,
        })
        for (let idx = 0; idx < targets.length; idx += 1) {
          const entry = targets[idx]
          setBatchProgress((p) =>
            p ? { ...p, completed: idx, currentTitle: entry.title, executing: true, ...progress } : null,
          )
          const started = Date.now()
          try {
            const data = await call(`/tp/api/scenarios/${encodeURIComponent(entry.scenarioId as string)}/execute`, {
              method: 'POST',
              body: JSON.stringify({ ...(effectiveRunEnvId ? { environmentId: effectiveRunEnvId } : {}) }),
            })
            const run = data.run as RunRecord
            const runSteps = Array.isArray(run.steps)
              ? run.steps.map((s) => ({
                  name: String(s.name ?? '步骤'),
                  method: s.method ? String(s.method) : undefined,
                  kind: s.kind ? String(s.kind) : '业务',
                  statusCode: typeof s.statusCode === 'number' ? s.statusCode : null,
                  status: String(s.status ?? run.status),
                  ms: Number(s.ms ?? 0),
                  error: s.error ? String(s.error) : null,
                  errorDetail: s.errorDetail ? String(s.errorDetail) : null,
                }))
              : []
            const normalizedStatus: BatchRunCaseResult['status'] =
              run.status === 'passed'
                ? 'passed'
                : run.status === 'canceled'
                  ? 'canceled'
                  : run.status === 'interrupted'
                    ? 'interrupted'
                    : run.status === 'error'
                      ? 'error'
                      : 'failed'
            results.push({
              id: entry.id,
              title: entry.title,
              runId: run.id,
              status: normalizedStatus,
              startedAt: run.startedAt,
              ms: Number(run.ms ?? Date.now() - started),
              error: run.error ?? null,
              errorDetail: run.errorDetail ?? null,
              steps: runSteps,
            })
            if (normalizedStatus === 'passed') progress.passed += 1
            else if (normalizedStatus === 'canceled') progress.canceled += 1
            else if (normalizedStatus === 'interrupted') progress.interrupted += 1
            else progress.failed += 1
          } catch (err) {
            results.push({
              id: entry.id,
              title: entry.title,
              runId: '—',
              status: 'error',
              startedAt: new Date().toISOString(),
              ms: Date.now() - started,
              error: toErrorMessage(err),
              steps: [],
            })
            progress.failed += 1
          }
          setBatchProgress((p) => (p ? { ...p, completed: idx + 1, executing: false, ...progress } : null))
        }
        setBatchProgress((p) => (p ? { ...p, completed: targets.length } : null))
        setBatchProgress(null)
        setBatchResult({ api: item, envName, items: results })
        if (results[0]) setExpandedCaseIds({ [results[0].id]: true })
        runs.reload()
        list.reload()
      } catch (err) {
        setBatchProgress(null)
        setError(toErrorMessage(err))
      } finally {
        setRunningId(null)
      }
    }

    const [importAiPrompt, setImportAiPrompt] = useState(DEFAULT_IMPORT_PROMPT)
    const [importUrlError, setImportUrlError] = useState('')
    const [importUrlStatus, setImportUrlStatus] = useState('')
    const [importFileError, setImportFileError] = useState('')
    const [uploadPath, setUploadPath] = useState('')
    const [uploadSize, setUploadSize] = useState<number | null>(null)
    const [contractPreview, setContractPreview] = useState<ContractPreviewState | null>(null)
    const [lastAffected, setLastAffected] = useState<{
      cases: Array<{ id: string; title?: string; interfaceId?: string }>
      scenarios: Array<{ id: string; name?: string }>
    } | null>(null)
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
        const uploaded = (await call('/tp/api/uploads', {
          method: 'POST',
          body: JSON.stringify({ fileName: file.name, content: base64, encoding: 'base64' }),
        })) as { fileName: string; filePath: string; size: number }
        setFileName(uploaded.fileName || file.name)
        setUploadPath(uploaded.filePath)
        setUploadSize(uploaded.size ?? file.size)
        setContent('')
      } catch (err) {
        setImportFileError(`上传文件失败：${toErrorMessage(err)}`)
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
          document.getElementById('tp-import-url-input')?.focus()
          return
        }
        let parsedUrl: URL | null
        try {
          parsedUrl = new URL(trimmedUrl)
        } catch {
          parsedUrl = null
        }
        if (!parsedUrl || (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') || !parsedUrl.hostname) {
          setImportUrlError('请输入合法的文档地址，需以 http:// 或 https:// 开头')
          document.getElementById('tp-import-url-input')?.focus()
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
            : [`- 文档路径：${uploadPath.trim()}`, ...(fileName ? [`- 文件名：${fileName}`] : [])]
        await startTestModeAiTask({
          title:
            importTab === 'url'
              ? '请读取并解析在线接口文档，完成接口资产登记：'
              : '请读取并解析本地接口文档，完成接口资产登记：',
          skill: 'api-case-orchestration',
          instruction: importAiPrompt.trim() || DEFAULT_IMPORT_PROMPT,
          context: targetLines.join('\n'),
        })
        setShowImport(false)
        setMessage('已打开测试模式新会话并发送文档路径与任务说明，AI 正在解析接口文档。')
      } catch (err) {
        setError(toErrorMessage(err))
      } finally {
        setBusy(false)
      }
    }

    /** #123：删除一条导入记录。只移除记录本身，已导入接口与产物文件都不动。 */
    const removeImportRecord = async (item: ImportRecordItem): Promise<void> => {
      const confirmed = await confirmDialog(
        `删除「${item.title || '未命名文档'}」这条导入记录？记录里的新增、补全数量会一并消失，但已经导入的接口与运行产物文件都不会被删除。`,
        { title: '删除导入记录', confirmLabel: '删除', danger: true },
      )
      if (!confirmed) return
      try {
        await call(`/tp/api/imports/${encodeURIComponent(item.id)}`, { method: 'DELETE' })
        setHistoryItems((items) => (items ?? []).filter((entry) => entry.id !== item.id))
        setImportSummary((current) => (current?.id === item.id ? null : current))
        setHistoryError(null)
      } catch (error) {
        setHistoryError(toErrorMessage(error))
      }
    }

    const fetchRemoteContract = async (): Promise<{
      resolvedUrl: string
      title: string
      format: string
      interfaceCount: number
      content: string
    } | null> => {
      setImportUrlError('')
      setImportUrlStatus('')
      const trimmedUrl = importUrl.trim()
      if (!trimmedUrl) {
        setImportUrlError('请填写在线文档地址')
        document.getElementById('tp-import-url-input')?.focus()
        return null
      }
      let parsedUrl: URL | null
      try {
        parsedUrl = new URL(trimmedUrl)
      } catch {
        parsedUrl = null
      }
      if (!parsedUrl || (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') || !parsedUrl.hostname) {
        setImportUrlError('请输入合法的文档地址，需以 http:// 或 https:// 开头')
        document.getElementById('tp-import-url-input')?.focus()
        return null
      }
      const fetched = (await call('/tp/api/interfaces/fetch-url', {
        method: 'POST',
        body: JSON.stringify({ url: trimmedUrl }),
      })) as {
        resolvedUrl: string
        title: string
        format: string
        interfaceCount: number
        content: string
      }
      setContent(fetched.content)
      setUploadPath('')
      setFileName(fetched.resolvedUrl)
      setImportUrlStatus(`已抓取：${fetched.resolvedUrl}（${fetched.format}，共 ${fetched.interfaceCount} 个接口）`)
      return fetched
    }

    const fetchUrlAndPreview = async (): Promise<void> => {
      setBusy(true)
      setError(null)
      try {
        const fetched = await fetchRemoteContract()
        if (!fetched) return
        const data = (await call('/tp/api/interfaces/import', {
          method: 'POST',
          body: JSON.stringify({ content: fetched.content, fileName: fetched.resolvedUrl, mode: 'preview' }),
        })) as ContractPreviewState
        setContractPreview(data)
        const defaults: Record<string, boolean> = {}
        for (const u of data.updated ?? []) {
          for (const ch of u.changes ?? []) {
            if (!ch.conflict) defaults[`${u.interfaceId}:${ch.field}`] = true
          }
        }
        setSelectedDiffFields(defaults)
      } catch (cause) {
        setImportUrlError(toErrorMessage(cause))
      } finally {
        setBusy(false)
      }
    }

    const fetchUrlAndImport = async (): Promise<void> => {
      setBusy(true)
      setError(null)
      setMessage(null)
      try {
        const fetched = await fetchRemoteContract()
        if (!fetched) return
        const data = await call('/tp/api/interfaces/import', {
          method: 'POST',
          body: JSON.stringify({ content: fetched.content, fileName: fetched.resolvedUrl, mode: 'apply' }),
        })
        const record = data.record as ImportRecordItem | undefined
        setImportSummary(
          record ?? {
            id: 'local',
            title: String(data.title ?? ''),
            version: String(data.version ?? ''),
            fileName: fetched.resolvedUrl,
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
        setContractPreview(null)
        setShowImport(false)
        setMessage(
          `在线导入完成：新增 ${Number(data.imported ?? 0)} 个、补全 ${Number(data.enriched ?? 0)} 个、已存在 ${Number(data.skippedExisting ?? 0)} 个。`,
        )
        list.reload()
      } catch (cause) {
        setImportUrlError(toErrorMessage(cause))
      } finally {
        setBusy(false)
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
        const payload = uploadPath.trim()
          ? { filePath: uploadPath.trim(), mode: 'preview' }
          : { content, mode: 'preview' }
        const data = (await call('/tp/api/interfaces/import', {
          method: 'POST',
          body: JSON.stringify(payload),
        })) as ContractPreviewState
        setContractPreview(data)
        const defaults: Record<string, boolean> = {}
        for (const u of data.updated ?? []) {
          for (const ch of u.changes ?? []) {
            if (!ch.conflict) defaults[`${u.interfaceId}:${ch.field}`] = true
          }
        }
        setSelectedDiffFields(defaults)
      } catch (cause) {
        setError(toErrorMessage(cause))
      } finally {
        setBusy(false)
      }
    }

    const launchContractRepairAi = async (
      scenarios: Array<{ id: string; name?: string }>,
      casesList: Array<{ id: string; title?: string; interfaceId?: string }>,
      changedInterfaces?: Array<{ interfaceId: string; key?: string; changes?: Array<{ field: string }> }>,
    ): Promise<void> => {
      const scLines = scenarios
        .slice(0, 10)
        .map((s) => `${s.id}${s.name ? `（${s.name}）` : ''}`)
        .join('、')
      const caseLines = casesList
        .slice(0, 10)
        .map((c) => `${c.id}${c.title ? `（${c.title}）` : ''}`)
        .join('、')
      const diffLines = (changedInterfaces ?? [])
        .slice(0, 10)
        .map(
          (u) =>
            `${u.interfaceId}${u.key ? ` ${u.key}` : ''}（变更字段：${(u.changes ?? []).map((c) => c.field).join(', ')}）`,
        )
        .join('；')
      await startTestModeAiTask({
        title: '依据契约变更一键修复受影响接口编排与用例草稿',
        skill: 'api-case-orchestration',
        context: [
          diffLines ? `- 变更接口：${diffLines}` : '',
          scLines ? `- 受影响节点流（${scenarios.length} 个）：${scLines}` : '',
          caseLines ? `- 受影响用例（${casesList.length} 条）：${caseLines}` : '',
        ]
          .filter(Boolean)
          .join('\n'),
        instruction: [
          '请依据 `api-case-orchestration` 技能处理本次 OpenAPI 契约变更影响：',
          '1. 执行 `tp query interfaces` 与 `tp query scenarios` 核对变更后的最新请求参数、请求体与响应字段定义；',
          '2. 针对受影响的节点流与接口用例，通过 `tp update scenarios --id <SCN-###> --stdin` 或 `tp draft scenarios --stdin` 生成修复后的草稿（保留人工断言意图，仅同步契约变更字段）；',
          '3. 汇报本次修复的节点流/用例编号与字段变更说明，提示用户复核后生效。',
        ].join('\n'),
      })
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
        const data = await call('/tp/api/interfaces/import', { method: 'POST', body: JSON.stringify(payload) })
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
        const nextAffectedCases = Array.isArray(data.affectedCases) ? data.affectedCases : []
        const nextAffectedScenarios = Array.isArray(data.affectedScenarios) ? data.affectedScenarios : []
        setLastAffected(
          nextAffectedCases.length > 0 || nextAffectedScenarios.length > 0
            ? { cases: nextAffectedCases, scenarios: nextAffectedScenarios }
            : null,
        )
        setMessage(null)
        setContent('')
        setFileName('')
        setUploadPath('')
        setUploadSize(null)
        setShowImport(false)
        list.reload()
      } catch (err) {
        setError(toErrorMessage(err))
      } finally {
        setBusy(false)
      }
    }

    const items = list.data?.items ?? []
    const methods = Array.from(new Set(items.map((item) => item.method))).sort()
    const modules = Array.from(
      new Set(items.map((item) => item.module).filter((value): value is string => Boolean(value))),
    ).sort()
    const sources = Array.from(
      new Set(items.map((item) => item.source).filter((value): value is string => Boolean(value))),
    ).sort()
    const keyword = query.trim().toLowerCase()
    const filtered = items.filter((item) => {
      if (keyword && !item.path.toLowerCase().includes(keyword) && !item.name.toLowerCase().includes(keyword))
        return false
      if (!matchesQueryConditions(item, conditions)) return false
      return true
    })
    const sortedInterfaces = sortClientItems(filtered, sort)
    const pagedInterfaces = usePaged(sortedInterfaces)
    // 每个接口最近一次运行（/runs 已按开始时间倒序），用于卡片展示「最近执行」。
    const lastRunByInterface = new Map<string, RunItem>()
    for (const run of runs.data?.items ?? []) {
      if (!run.interfaceId || lastRunByInterface.has(run.interfaceId)) continue
      lastRunByInterface.set(run.interfaceId, run)
    }
    const resetFilters = (): void => {
      setQuery('')
      setConditions([])
      setSort(null)
      setResetSignal((value) => value + 1)
    }
    // 首次加载与初始失败占位：不要把网络等待误报为空列表，也不要让失败页继续展示一份「暂无接口」。
    // 已加载过数据后的刷新保留现有表格，避免筛选/执行后的刷新造成整块内容跳动。
    if (list.loading && list.data === null) {
      return h(
        'div',
        { className: 'tp-stack' },
        h('div', { className: 'tp-panel' }, h(Skeleton, { rows: 4, label: '正在加载接口列表…' })),
      )
    }
    if (list.error && list.data === null) {
      return h(
        'div',
        { className: 'tp-stack' },
        h(ErrorBanner, { error: list.error, detail: list.errorDetail }),
        h(
          'div',
          { className: 'tp-panel' },
          h(Empty, {
            text: '接口列表加载失败',
            hint: '请检查网络或宿主状态后重试。',
            action: h(Button, { variant: 'default', onClick: list.reload }, '重试'),
          }),
        ),
      )
    }
    return h(
      'div',
      { className: 'tp-stack' },
      h(ErrorBanner, { error: list.error ?? error, detail: list.error ? list.errorDetail : null }),
      detailId && list.data !== null && !items.some((item) => item.id === detailId)
        ? h(
            'div',
            { className: 'tp-alert-bar', role: 'alert' },
            `接口 ${detailId} 不存在或已被删除，当前链接已失效，请返回接口列表重新选择。`,
          )
        : null,
      importSummary
        ? h(summary.SummaryCard, {
            title:
              importSummary.imported > 0
                ? '导入完成'
                : importSummary.enriched > 0
                  ? '导入完成（以补全为主）'
                  : '导入完成，没有新增接口',
            tooltip: `${importSummary.title || '未命名文档'}${importSummary.version ? ` ${importSummary.version}` : ''}${importSummary.fileName ? ` · ${importSummary.fileName}` : ''} · ${nowText(importSummary.createdAt)}`,
            tone: importSummary.imported > 0 ? 'good' : importSummary.enriched > 0 ? 'good' : 'warn',
            metrics: [
              { label: '新增接口', value: importSummary.imported, tone: importSummary.imported > 0 ? 'good' : 'muted' },
              { label: '补全字段', value: importSummary.enriched },
              { label: '已存在', value: importSummary.skippedExisting },
              { label: '文档内跳过', value: importSummary.skipped },
            ],
            notes: [
              ...(importSummary.imported === 0 && importSummary.skippedExisting > 0 && importSummary.enriched === 0
                ? ['本次文档里的接口均已登记，且没有可补全的字段；如需覆盖人工维护的内容，请在详情抽屉里手工修改。']
                : []),
              ...(lastAffected
                ? [
                    `契约变更影响 ${lastAffected.cases.length} 条用例、${lastAffected.scenarios.length} 个节点流，对应接口已标记「待复核」。`,
                  ]
                : []),
            ],
            actions: [
              ...(lastAffected && lastAffected.cases.length > 0
                ? [
                    h(
                      'button',
                      {
                        key: 'affected-cases',
                        className: 'tp-btn tp-btn-sm',
                        'data-testid': 'contract-jump-cases',
                        onClick: () => navigateWorkbench('testsuite', 'cases'),
                      },
                      `查看受影响用例（${lastAffected.cases.length}）`,
                    ),
                  ]
                : []),
              ...(lastAffected && lastAffected.scenarios.length > 0
                ? [
                    h(
                      'button',
                      {
                        key: 'affected-scenarios',
                        className: 'tp-btn tp-btn-sm',
                        'data-testid': 'contract-jump-scenarios',
                        onClick: () => {
                          const firstId = lastAffected.scenarios[0]?.id
                          if (firstId && typeof window !== 'undefined') {
                            window.location.hash = `#/api/cases?id=${encodeURIComponent(firstId)}`
                          } else {
                            navigateWorkbench('api', 'cases')
                          }
                        },
                      },
                      `查看受影响节点流（${lastAffected.scenarios.length}）`,
                    ),
                  ]
                : []),
              ...(lastAffected && (lastAffected.scenarios.length > 0 || lastAffected.cases.length > 0)
                ? [
                    h(
                      'button',
                      {
                        key: 'affected-ai-heal',
                        className: 'tp-btn tp-btn-sm',
                        'data-testid': 'contract-ai-heal-draft',
                        onClick: () => {
                          void launchContractRepairAi(lastAffected.scenarios, lastAffected.cases)
                        },
                      },
                      '一键交 AI 修复草稿',
                    ),
                  ]
                : []),
              h(
                'button',
                {
                  key: 'history',
                  className: 'tp-btn tp-btn-sm',
                  onClick: () => {
                    void openImportHistory()
                  },
                },
                '查看导入历史',
              ),
              h(
                'button',
                {
                  key: 'skip',
                  className: 'tp-btn tp-btn-sm',
                  onClick: () => {
                    resetFilters()
                    list.reload()
                  },
                },
                '刷新列表',
              ),
            ],
            onClose: () => {
              setImportSummary(null)
              setLastAffected(null)
            },
          })
        : null,
      rowError ? h('div', { className: 'tp-error', role: 'alert' }, rowError) : null,
      message ? h('div', { className: 'tp-hint' }, message) : null,
      h(
        'div',
        { className: 'tp-grid' },
        h(StatCard, { label: '已登记接口', value: items.length }),
        h(StatCard, { label: '路径模块', value: modules.length }),
        h(StatCard, { label: '请求方法', value: methods.length }),
        h(StatCard, { label: '数据来源', value: sources.length }),
      ),
      h(
        'div',
        { className: 'tp-panel' },
        h(
          'div',
          { className: 'tp-panel-head tp-flex-wrap tp-gap-2' },
          h(
            'div',
            { className: 'tp-flex-row tp-gap-3 tp-flex-wrap' },
            h('h3', null, `接口（${filtered.length}/${items.length}）`),
            h(
              Select,
              {
                value: effectiveRunEnvId,
                onChange: (event: React.ChangeEvent<HTMLSelectElement>) => setRunEnvId(event.target.value),
                'aria-label': '运行环境',
              },
              envItems.length > 0
                ? envItems.map((env) => h('option', { key: env.id, value: env.id }, `运行环境 · ${env.name}`))
                : h('option', { value: '' }, '未配置运行环境'),
            ),
          ),
          h(
            'div',
            { className: 'tp-flex-row tp-gap-2 tp-flex-wrap' },
            h('button', { className: 'tp-btn', onClick: () => setCreateOpen(true) }, '新建接口'),
            h('button', { className: 'tp-btn tp-btn-primary', onClick: () => setShowImport(true) }, '导入接口'),
            h(ActionMenu, {
              label: '更多',
              items: [
                {
                  key: 'history',
                  label: '导入历史',
                  onClick: () => {
                    void openImportHistory()
                  },
                },
                { key: 'refresh', label: '刷新接口', onClick: () => list.reload() },
              ],
            }),
          ),
        ),
        h(QueryBar, {
          pageKey: 'api-interfaces',
          search: query,
          onSearchChange: setQuery,
          searchPlaceholder: '搜索接口名称或路径…',
          fields: [
            {
              key: 'method',
              label: '方法',
              options: (methods.length > 0 ? methods : ['GET', 'POST', 'PUT', 'PATCH', 'DELETE']).map((m) => ({
                value: m,
                label: m,
              })),
            },
            { key: 'module', label: '模块', options: modules.map((m) => ({ value: m, label: m })) },
            { key: 'source', label: '来源', options: sources.map((s) => ({ value: s, label: SOURCE_LABEL[s] ?? s })) },
            {
              key: 'status',
              label: '状态',
              options: [
                { value: 'draft', label: '草稿' },
                { value: 'confirmed', label: '已确认' },
              ],
            },
          ],
          conditions,
          onConditionsChange: setConditions,
          sort,
          onSortChange: setSort,
          totalCount: sortedInterfaces.length,
          onClearAll: resetFilters,
          resetSignal,
        }),
        items.length === 0
          ? h(Empty, {
              text: '暂无接口',
              hint: '支持粘贴或上传 OpenAPI 3 / Postman Collection 导入，或手工新建接口。',
              action: h(Button, { variant: 'default', onClick: () => setCreateOpen(true) }, '新建接口'),
            })
          : filtered.length === 0
            ? h(Empty, {
                text: '暂无匹配的接口',
                hint: '请调整搜索词或筛选条件。',
                action: h(Button, { onClick: resetFilters }, '清除搜索与筛选'),
              })
            : h(
                TableFrame,
                {
                  tableId: 'api-interfaces',
                  className: 'tp-table tp-table-fixed tp-table-cols-fixed',
                  sort,
                  onSortChange: setSort,
                  columns: [
                    { label: '接口名称', width: '21%', sortable: true, sortKey: 'name', narrow: 'primary' },
                    { label: '方法 · 路径', width: '23%', sortable: true, sortKey: 'path', narrow: 'secondary' },
                    { label: '模块', width: '8%', sortable: true, sortKey: 'module', narrow: 'secondary' },
                    { label: '用例数', width: '6%', compact: true, align: 'center', narrow: 'hidden' },
                    {
                      label: '更新时间',
                      width: '14%',
                      compact: true,
                      align: 'right',
                      optional: true,
                      sortable: true,
                      sortKey: 'updatedAt',
                      narrow: 'hidden',
                    },
                    { label: '操作', width: '28%', align: 'center' },
                  ],
                },
                h(
                  'tbody',
                  null,
                  pagedInterfaces.items.map((item: ApiItem) => {
                    const linked = casesByInterface.get(item.id) ?? []
                    const runnableCount = runnableCasesByInterface.get(item.id)?.length ?? 0
                    const lastRun = lastRunByInterface.get(item.id)
                    const isHttpItem = (item.protocol ?? item.protocolDoc?.protocol ?? 'http') === 'http'
                    return h(
                      'tr',
                      { key: item.id },
                      h(
                        'td',
                        { className: 'tp-col-name' },
                        h('div', { className: 'tp-api-name tp-ellipsis', title: item.name }, item.name),
                        h(
                          'div',
                          { className: 'tp-api-meta' },
                          h(
                            'span',
                            { className: 'tp-hint tp-api-source' },
                            `来源：${item.source === 'openapi' ? 'OpenAPI' : '手工'}`,
                          ),
                          item.docSource?.reviewRequired
                            ? h(
                                'span',
                                { className: 'tp-pill tp-pill-amber', 'data-testid': 'interface-review-badge' },
                                '待复核',
                              )
                            : null,
                          lastRun
                            ? h(
                                'span',
                                { className: 'tp-hint tp-api-last-run' },
                                '最近 ',
                                h(Badge, { status: lastRun.status }),
                              )
                            : null,
                        ),
                      ),
                      h(
                        'td',
                        { className: 'tp-col-method' },
                        h(
                          'div',
                          { className: 'tp-flex-row tp-gap-1 tp-flex-nowrap' },
                          h('span', { className: `tp-method tp-method-${methodClass(item.method)}` }, item.method),
                          h('span', { className: 'tp-mono', title: item.path }, item.path),
                        ),
                      ),
                      h('td', { className: 'tp-nowrap' }, item.module || '—'),
                      h('td', null, String(linked.length)),
                      h('td', { className: 'tp-mono' }, nowText(item.updatedAt)),
                      h(
                        'td',
                        null,
                        h(RowActions, {
                          direct: [
                            { key: 'detail', label: '详情', onClick: () => setDetailId(item.id) },
                            { key: 'generate', label: '生成用例', onClick: () => setGenerateId(item.id) },
                            ...(isHttpItem
                              ? [
                                  {
                                    key: 'runSingle',
                                    label: runningId === item.id ? '运行中…' : '运行',
                                    disabled: runningId === item.id,
                                    onClick: () => {
                                      void runSingle(item)
                                    },
                                  },
                                ]
                              : []),
                            ...(isHttpItem && runnableCount > 0
                              ? [
                                  {
                                    key: 'run',
                                    label: runningId === item.id ? '运行中…' : '运行全部用例',
                                    disabled: runningId === item.id,
                                    onClick: () => {
                                      void runAll(item)
                                    },
                                  },
                                ]
                              : []),
                          ],
                          overflow: [
                            {
                              key: 'delete',
                              label: '删除',
                              danger: true,
                              onClick: () => {
                                void removeInterfaceRow(item)
                              },
                            },
                          ],
                        }),
                      ),
                    )
                  }),
                ),
              ),
        h(Pager, { page: pagedInterfaces.page, total: sortedInterfaces.length, onPage: pagedInterfaces.setPage }),
        renderInterfacesOverlays({
          GenerateCasesDrawer,
          InterfaceDrawer,
          InterfaceEditorDrawer,
          batchFilter,
          batchProgress,
          batchResult,
          busy,
          content,
          contractPreview,
          createOpen,
          detailId,
          detailVersion,
          doImport,
          editingItem,
          expandedCaseIds,
          fileName,
          filtered,
          generateId,
          historyError,
          historyItems,
          historyLoading,
          historyOpen,
          importAiPrompt,
          importFileError,
          importTab,
          importUrl,
          importUrlError,
          importUrlStatus,
          fetchUrlAndPreview,
          fetchUrlAndImport,
          importViaAi,
          items,
          launchContractRepairAi,
          list,
          modules,
          previewImportDiff,
          readFile,
          removeImportRecord,
          runAll,
          runningId,
          selectedDiffFields,
          setBatchFilter,
          setBatchProgress,
          setBatchResult,
          setContent,
          setCreateOpen,
          setDetailId,
          setDetailVersion,
          setEditingItem,
          setExpandedCaseIds,
          setGenerateId,
          setHistoryOpen,
          setImportAiPrompt,
          setImportFileError,
          setImportSummary,
          setImportTab,
          setImportUrl,
          setImportUrlError,
          setMessage,
          setSelectedDiffFields,
          setShowImport,
          setUploadPath,
          showImport,
          summary,
          uploadPath,
          uploadSize,
          uploading,
        }),
      ),
    )
  }
  return { InterfacesTab, InterfaceInlineDebug, InterfaceDrawer, GenerateCasesDrawer }
}
