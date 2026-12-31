/**
 * 运行记录页：接口调试、批量列表、汇总报告与 newman 导入。
 */
import type React from 'react'
import type { ClientKit } from '../kit.js'
import type { SortState } from '../table.js'
import { type QueryCondition } from '../ui/query-bar.js'
import { RUN_STATUS_FILTERS, isDefectModuleVisible } from '../workbench-config.js'
import type { ApiItem, EnvItem } from './api/types.js'
import type { RunRecord } from './run-types.js'
import { toErrorMessage } from '../../shared/utils.js'
import { createReportCenter } from './reports.js'

export function createRunsSection(kit: ClientKit) {
  const {
    React,
    h,
    useState,
    call,
    useLoad,
    useAutoRefresh,
    downloadFile,
    nowText,
    isRunActive,
    Badge,
    Select,
    Field,
    InfoTip,
    ActionMenu,
    RowActions,
    ErrorBanner,
    Empty,
    RunCancelButton,
    TableFrame,
    Pager,
    Modal,
    QueryBar,
    useHashEntity,
  } = kit
  const RunDrawer = kit.RunDrawer
  const ReportCenter = createReportCenter(kit)
  type RunItem = RunRecord

  function RunsTab(): JSX.Element {
    const [statusFilter, setStatusFilter] = useState('')
    const [searchQuery, setSearchQuery] = useState('')
    const [conditions, setConditions] = useState<QueryCondition[]>([])
    const [sort, setSort] = useState<SortState | null>(null)
    const [page, setPage] = useState(1)
    const pageSize = 20
    const offset = (page - 1) * pageSize
    const sortParam = sort ? `&sort=${encodeURIComponent(`${sort.key}:${sort.dir}`)}` : ''
    const qParam = searchQuery.trim() ? `&q=${encodeURIComponent(searchQuery.trim())}` : ''
    const statusFromCond = conditions.find((c) => c.field === 'status' && c.op === 'eq')?.value ?? statusFilter
    const kindFromCond = conditions.find((c) => c.field === 'kind' && c.op === 'eq')?.value ?? ''
    const fromCond = conditions.find((c) => c.field === 'startedAt' && c.op === 'gte')
    const toCond = conditions.find((c) => c.field === 'startedAt' && c.op === 'lte')
    /** datetime-local 的值没有时区；转成 UTC ISO 后再交给 host，才能与 startedAt 的真实时刻比较。 */
    const timeParam = (value: string | undefined): string => {
      if (!value) return ''
      const ms = Date.parse(value)
      return Number.isFinite(ms) ? new Date(ms).toISOString() : ''
    }
    const fromParam = timeParam(fromCond?.value)
    const toParam = timeParam(toCond?.value)
    const list = useLoad<{ items: RunItem[]; total?: number; hasMore?: boolean }>(
      () =>
        call(
          `/tp/api/runs?limit=${pageSize}&offset=${offset}${statusFromCond ? `&status=${encodeURIComponent(statusFromCond)}` : ''}${kindFromCond ? `&kind=${encodeURIComponent(kindFromCond)}` : '&excludeKind=web,app,perf'}${qParam}${sortParam}${fromParam ? `&from=${encodeURIComponent(fromParam)}` : ''}${toParam ? `&to=${encodeURIComponent(toParam)}` : ''}`,
        ),
      [statusFromCond, kindFromCond, qParam, sortParam, fromParam, toParam, page],
    )
    const apis = useLoad<{ items: ApiItem[] }>(() => call('/tp/api/interfaces'), [])
    const envs = useLoad<{ items: EnvItem[] }>(() => call('/tp/api/environments?scope=api'), [])
    const batchRuns = useLoad<{
      items: Array<{
        id: string
        kind: string
        scope: string
        status: string
        childRunIds: string[]
        counts: { total: number; passed: number; failed: number; canceled: number; interrupted: number }
        currentTitle?: string | null
        error?: string | null
        createdAt: string
      }>
    }>(() => call('/tp/api/batch-runs'), [])
    const [expandedBatches, setExpandedBatches] = useState<Record<string, boolean>>({})
    const [triageMessage, setTriageMessage] = useState<string | null>(null)
    const [triageError, setTriageError] = useState<string | null>(null)
    const [batchTriageBusy, setBatchTriageBusy] = useState(false)
    const [batchTriageData, setBatchTriageData] = useState<{
      totalFailed: number
      clusterCount: number
      clusters: Array<{
        clusterId: string
        label: string
        signature: string
        runIds: string[]
        count: number
        sampleError: string
        suggestedDefectDraft: {
          title: string
          severity: string
          description: string
          similarSignature: string
          runIds: string[]
        }
        dedup: {
          recommendation: string
          matchedOpen?: Array<{ id: string; title: string }>
          matchedRecentClosed?: Array<{ id: string }>
          matchedRejectedOrCannotRepro?: Array<{ id: string }>
        }
      }>
    } | null>(null)
    const [draftingClusterId, setDraftingClusterId] = useState<string | null>(null)
    const batchItems = batchRuns.data?.items ?? []
    const hasRunFilters = Boolean(statusFilter || searchQuery.trim() || conditions.length > 0)
    const clearRunFilters = (): void => {
      setSearchQuery('')
      setStatusFilter('')
      setConditions([])
      setSort(null)
      setPage(1)
    }
    const batchKindLabel = (kind: string): string =>
      kind === 'regression' ? '变更回归' : kind === 'retest' ? '批量复测' : '套件运行'
    const overrideTriage = async (runId: string, conclusion: string): Promise<void> => {
      setTriageError(null)
      setTriageMessage(null)
      try {
        const res = await call(`/tp/api/runs/${encodeURIComponent(runId)}/triage`, {
          method: 'PATCH',
          body: JSON.stringify({ conclusion }),
        })
        const recomputed = Array.isArray(res.recomputedCases) ? res.recomputedCases.length : 0
        setTriageMessage(
          `已人工覆写 ${runId} 归因结论并审计留痕${recomputed > 0 ? `，已实时重算 ${recomputed} 条关联功能用例聚合状态` : ''}`,
        )
        list.reload()
      } catch (err) {
        setTriageError(toErrorMessage(err))
      }
    }
    const [interfaceId, setInterfaceId] = useState('')
    const [debugAdvOpen, setDebugAdvOpen] = useState(false)
    const [environmentId, setEnvironmentId] = useState('')
    const [assertText, setAssertText] = useState('')
    const [busy, setBusy] = useState(false)
    const [result, setResult] = useState<{ run: RunItem; result: any } | null>(null)
    const [error, setError] = useState<string | null>(null)
    const [detailRunId, setDetailRunId] = useHashEntity('api', 'reports')
    /** 取消后的即时终态：不等下一次拉取就先把该行更新为已取消。 */
    const [runOverrides, setRunOverrides] = useState<Record<string, RunItem>>({})
    const [cancelError, setCancelError] = useState<string | null>(null)
    const [exportFormat, setExportFormat] = useState<'md' | 'json' | 'html'>('md')
    const [exportBusy, setExportBusy] = useState(false)
    const [exportError, setExportError] = useState<string | null>(null)
    const [newmanBusy, setNewmanBusy] = useState(false)
    const [newmanMessage, setNewmanMessage] = useState<string | null>(null)
    const [selectedIds, setSelectedIds] = useState<string[]>([])
    const [deleteTargetIds, setDeleteTargetIds] = useState<string[] | null>(null)
    const [deleteArtifacts, setDeleteArtifacts] = useState(false)
    const [deleteBusy, setDeleteBusy] = useState(false)
    const [deleteError, setDeleteError] = useState<string | null>(null)
    const [deleteMessage, setDeleteMessage] = useState<string | null>(null)
    const newmanRef = React.useRef<HTMLInputElement | null>(null)
    /** 轻提示 5 秒后自动消失，避免筛选/切换 tab 后仍残留上一次导入反馈。 */
    React.useEffect(() => {
      if (!newmanMessage) return undefined
      const timer = window.setTimeout(() => setNewmanMessage(null), 5000)
      return () => window.clearTimeout(timer)
    }, [newmanMessage])
    React.useEffect(() => {
      if (!deleteMessage) return undefined
      const timer = window.setTimeout(() => setDeleteMessage(null), 6000)
      return () => window.clearTimeout(timer)
    }, [deleteMessage])
    const importNewman = async (file: File): Promise<void> => {
      setNewmanBusy(true)
      setNewmanMessage(null)
      try {
        const text = await file.text()
        const data = await call('/tp/api/newman/import', {
          method: 'POST',
          body: JSON.stringify({ fileName: file.name, content: text }),
        })
        setNewmanMessage(`已导入 ${data.imported} 条运行记录${data.skipped ? `，跳过 ${data.skipped} 条` : ''}`)
        list.reload()
      } catch (err) {
        setNewmanMessage(`导入失败：${toErrorMessage(err)}`)
      } finally {
        setNewmanBusy(false)
        if (newmanRef.current) newmanRef.current.value = ''
      }
    }
    /** 近 7 天运行汇总报告：host 生成内容，client 直接下载。 */
    const exportSummary = async (fmt?: 'md' | 'json' | 'html'): Promise<void> => {
      const targetFormat = fmt ?? exportFormat
      setExportFormat(targetFormat)
      setExportBusy(true)
      setExportError(null)
      try {
        const data = await call(`/tp/api/reports/summary?days=7&format=${targetFormat}`)
        downloadFile(
          String(data.filename ?? `runs-summary.${targetFormat}`),
          String(data.content ?? ''),
          String(data.contentType ?? 'text/plain'),
        )
      } catch (err) {
        setExportError(toErrorMessage(err))
      } finally {
        setExportBusy(false)
      }
    }

    const execute = async (event: React.FormEvent): Promise<void> => {
      event.preventDefault()
      setBusy(true)
      setError(null)
      let assertions: unknown
      if (assertText.trim()) {
        try {
          assertions = JSON.parse(assertText)
        } catch {
          setError('断言覆盖不是合法 JSON')
          setBusy(false)
          return
        }
        if (!Array.isArray(assertions)) {
          setError('断言覆盖必须是 JSON 数组')
          setBusy(false)
          return
        }
      }
      try {
        const data = await call('/tp/api/execute', {
          method: 'POST',
          body: JSON.stringify({ interfaceId, environmentId: environmentId || null, assertions }),
        })
        setResult(data)
        list.reload()
      } catch (err) {
        setError(toErrorMessage(err))
      } finally {
        setBusy(false)
      }
    }

    const items = (list.data?.items ?? []).map((item) => runOverrides[item.id] ?? item)
    const totalRuns = typeof list.data?.total === 'number' ? list.data.total : items.length
    const deletableIdsSet = new Set(items.filter((item) => !isRunActive(item.status)).map((item) => item.id))
    const validSelectedIds = selectedIds.filter((id) => deletableIdsSet.has(id))
    const pageDeletableIds: string[] = items.filter((item) => !isRunActive(item.status)).map((item) => item.id)
    const allPageSelected =
      pageDeletableIds.length > 0 && pageDeletableIds.every((id: string) => validSelectedIds.includes(id))
    const toggleRowSelect = (id: string, checked: boolean): void => {
      setSelectedIds((prev) => (checked ? Array.from(new Set([...prev, id])) : prev.filter((item) => item !== id)))
    }
    const togglePageSelect = (): void => {
      if (allPageSelected) {
        setSelectedIds((prev) => prev.filter((id) => !pageDeletableIds.includes(id)))
      } else {
        setSelectedIds((prev) => Array.from(new Set([...prev, ...pageDeletableIds])))
      }
    }
    const runBatchTriage = async (runIds?: string[], batchRunId?: string): Promise<void> => {
      setBatchTriageBusy(true)
      setTriageError(null)
      try {
        const res = await call('/tp/api/runs/batch-triage', {
          method: 'POST',
          body: JSON.stringify(batchRunId ? { batchRunId } : runIds && runIds.length > 0 ? { runIds } : {}),
        })
        setBatchTriageData(res)
      } catch (err) {
        setTriageError(toErrorMessage(err))
      } finally {
        setBatchTriageBusy(false)
      }
    }

    const createClusterDefectDraft = async (
      cluster: NonNullable<typeof batchTriageData>['clusters'][number],
    ): Promise<void> => {
      setDraftingClusterId(cluster.clusterId)
      setTriageError(null)
      try {
        const res = await call('/tp/api/defects', {
          method: 'POST',
          body: JSON.stringify({
            title: cluster.suggestedDefectDraft.title,
            severity: cluster.suggestedDefectDraft.severity,
            description: cluster.suggestedDefectDraft.description,
            similarSignature: cluster.suggestedDefectDraft.similarSignature,
            runId: cluster.runIds[0] ?? null,
          }),
        })
        setTriageMessage(`已按聚类 ${cluster.clusterId} 起草防重缺陷 ${res.item?.id ?? ''}`)
      } catch (err) {
        setTriageError(toErrorMessage(err))
      } finally {
        setDraftingClusterId(null)
      }
    }

    const failedIdsOnPage = items.filter((item) => item.status === 'failed').map((item) => item.id)

    const openDeleteConfirm = (ids: string[]): void => {
      if (ids.length === 0) return
      setDeleteError(null)
      setDeleteArtifacts(false)
      setDeleteTargetIds(ids)
    }
    const confirmDelete = async (): Promise<void> => {
      if (!deleteTargetIds || deleteTargetIds.length === 0) return
      setDeleteBusy(true)
      setDeleteError(null)
      try {
        if (deleteTargetIds.length === 1) {
          const id = deleteTargetIds[0]
          const data = await call(
            `/tp/api/runs/${encodeURIComponent(id)}?deleteArtifacts=${deleteArtifacts ? '1' : '0'}`,
            { method: 'DELETE' },
          )
          setDeleteMessage(`已删除运行记录 ${id}${data.artifactsDeleted ? '（已同步清理产物目录）' : ''}`)
          setSelectedIds((prev) => prev.filter((item) => item !== id))
          if (detailRunId === id) setDetailRunId(null)
        } else {
          const data = await call('/tp/api/runs/batch-delete', {
            method: 'POST',
            body: JSON.stringify({ ids: deleteTargetIds, deleteArtifacts }),
          })
          const deletedCount = Array.isArray(data.deletedIds) ? data.deletedIds.length : 0
          const skippedCount = Array.isArray(data.skipped) ? data.skipped.length : 0
          const cleaned = Number(data.artifactsDeletedCount ?? 0)
          setDeleteMessage(
            `已删除 ${deletedCount} 条运行记录${cleaned > 0 ? `（清理 ${cleaned} 个产物目录）` : ''}${skippedCount > 0 ? `，跳过 ${skippedCount} 条` : ''}`,
          )
          const deletedSet = new Set<string>(Array.isArray(data.deletedIds) ? data.deletedIds : [])
          setSelectedIds((prev) => prev.filter((id) => !deletedSet.has(id)))
          if (detailRunId && deletedSet.has(detailRunId)) setDetailRunId(null)
        }
        setDeleteTargetIds(null)
        list.reload()
      } catch (err) {
        setDeleteError(toErrorMessage(err))
      } finally {
        setDeleteBusy(false)
      }
    }
    /** 存在排队中/执行中的行时每 2s 自动刷新；全部结束后自动停止。 */
    useAutoRefresh(
      items.some((item) => isRunActive(item.status)),
      list.reload,
      2000,
    )
    useAutoRefresh(
      batchItems.some((batch) => isRunActive(batch.status)),
      batchRuns.reload,
      1500,
    )
    const applyCanceled = (run: RunItem): void => {
      setCancelError(null)
      setRunOverrides((prev) => ({ ...prev, [run.id]: run }))
      list.reload()
    }
    return h(
      'div',
      { className: 'tp-stack' },
      h(ErrorBanner, { error: list.error ?? cancelError ?? error }),
      h(ReportCenter, { onViewRun: setDetailRunId }),
      h(
        'div',
        { className: 'tp-panel' },
        h(
          'div',
          { className: 'tp-panel-head' },
          h(
            'div',
            { className: 'tp-flex-row tp-gap-1' },
            h('h3', null, '接口调试'),
            h(InfoTip, {
              text: '接口路径会自动拼接到所选环境的基础地址后，支持通过 {{变量名}} 引用环境变量；断言支持状态码、JSONPath、包含文本、耗时上限与结构校验，结果自动写入运行记录。',
            }),
          ),
          h(
            'button',
            {
              type: 'button',
              className: 'tp-btn tp-btn-sm',
              'aria-expanded': debugAdvOpen,
              onClick: () => setDebugAdvOpen((v) => !v),
            },
            debugAdvOpen ? '收起断言覆盖' : assertText.trim() ? '断言覆盖（已填）' : '断言覆盖',
          ),
        ),
        h(
          'form',
          { onSubmit: execute },
          h(
            'div',
            { className: 'tp-debug-bar' },
            h(
              Field,
              { label: '接口' },
              h(
                Select,
                {
                  value: interfaceId,
                  onChange: (e: React.ChangeEvent<HTMLSelectElement>) => setInterfaceId(e.target.value),
                  required: true,
                },
                h('option', { value: '' }, '选择接口…'),
                (apis.data?.items ?? []).map((item) =>
                  h('option', { key: item.id, value: item.id }, `${item.id} ${item.method} ${item.path}`),
                ),
              ),
            ),
            h(
              Field,
              { label: '环境（可选）' },
              h(
                Select,
                {
                  value: environmentId,
                  onChange: (e: React.ChangeEvent<HTMLSelectElement>) => setEnvironmentId(e.target.value),
                },
                h('option', { value: '' }, '不使用环境'),
                (envs.data?.items ?? []).map((item) =>
                  h('option', { key: item.id, value: item.id }, `${item.id} ${item.name}`),
                ),
              ),
            ),
            h(
              'button',
              {
                type: 'submit',
                className: 'tp-btn tp-btn-primary tp-debug-btn',
                disabled: busy || !interfaceId,
                title: !interfaceId ? '先选择要执行的接口' : undefined,
              },
              busy ? '执行中…' : '执行',
            ),
          ),
          debugAdvOpen
            ? h(
                'div',
                { className: 'tp-debug-adv' },
                h(
                  Field,
                  { label: '断言覆盖（JSON 数组，可选）' },
                  h('textarea', {
                    value: assertText,
                    rows: 3,
                    onChange: (e: React.ChangeEvent<HTMLTextAreaElement>) => setAssertText(e.target.value),
                    placeholder: '[{"type":"status","expected":200},{"type":"max_ms","expected":800}]',
                  }),
                ),
                h('div', { className: 'tp-hint' }, '填写后会覆盖该接口默认断言，留空则沿用接口已保存的断言规则。'),
              )
            : null,
        ),
      ),
      result
        ? h(
            'div',
            { className: 'tp-panel' },
            h(
              'div',
              { className: 'tp-panel-head' },
              h('h3', null, `执行结果 ${result.run.id}`),
              h(Badge, { status: result.run.status }),
            ),
            h(
              'div',
              { className: 'tp-px-4 tp-py-3 tp-flex-col tp-gap-2' },
              h(
                'div',
                { className: 'tp-hint' },
                `${result.run.request.method} ${result.run.request.url} → ${result.run.response?.status ?? '—'}，${result.run.response?.ms ?? 0}ms`,
              ),
              result.run.error ? h('div', { className: 'tp-error' }, result.run.error) : null,
              result.run.assertions.length > 0
                ? h(
                    'ul',
                    { className: 'tp-m-0', style: { paddingLeft: 18 } },
                    result.run.assertions.map((item, index) =>
                      h(
                        'li',
                        { key: index, className: item.ok ? 'tp-hint' : 'tp-error' },
                        `${item.type}: ${item.message}`,
                      ),
                    ),
                  )
                : h('div', { className: 'tp-hint' }, '该接口暂无断言（接口编辑后补）。'),
              result.run.response
                ? h(
                    'pre',
                    { className: 'tp-code', style: { maxHeight: 220 } },
                    result.run.response.bodyPreview.slice(0, 4000),
                  )
                : null,
            ),
          )
        : null,
      h(
        'div',
        { className: 'tp-panel' },
        h(
          'div',
          { className: 'tp-panel-head' },
          h(
            'div',
            { className: 'tp-flex-row tp-gap-1' },
            h('h3', null, `运行记录（${totalRuns}）`),
            h(InfoTip, {
              text: '节点流 / Web 用例支持「后台执行」，完成后同样出现在此；未结束运行每 2 秒自动刷新，可取消。',
            }),
          ),
          h(
            'div',
            { className: 'tp-table-actions' },
            h(
              Select,
              {
                className: 'tp-select',
                value: statusFilter,
                onChange: (event: React.ChangeEvent<HTMLSelectElement>) => {
                  setStatusFilter(event.target.value)
                  setPage(1)
                },
                'aria-label': '按运行状态筛选',
              },
              RUN_STATUS_FILTERS.map((option) => h('option', { key: option.value, value: option.value }, option.label)),
            ),
            items.some((item) => isRunActive(item.status))
              ? h('span', { className: 'tp-run-poll-note' }, '自动刷新中…')
              : null,
            pageDeletableIds.length > 0
              ? h(
                  'button',
                  { type: 'button', className: 'tp-btn', onClick: togglePageSelect },
                  allPageSelected ? '取消全选' : '全选本页',
                )
              : null,
            validSelectedIds.length > 0
              ? h(
                  'button',
                  {
                    type: 'button',
                    className: 'tp-btn tp-btn-danger',
                    onClick: () => openDeleteConfirm(validSelectedIds),
                  },
                  `批量删除（${validSelectedIds.length}）`,
                )
              : null,
            h('button', { className: 'tp-btn', onClick: () => list.reload() }, '刷新'),
            failedIdsOnPage.length > 0
              ? h(
                  'button',
                  {
                    type: 'button',
                    className: 'tp-btn',
                    'data-testid': 'runs-batch-triage-btn',
                    disabled: batchTriageBusy,
                    onClick: () => {
                      void runBatchTriage(failedIdsOnPage)
                    },
                  },
                  batchTriageBusy ? '聚类分析中…' : `批量聚类归因（${failedIdsOnPage.length}）`,
                )
              : null,
            h('input', {
              ref: newmanRef,
              type: 'file',
              accept: '.json,application/json',
              className: 'tp-hidden',
              onChange: (event: React.ChangeEvent<HTMLInputElement>) => {
                const file = event.target.files?.[0]
                if (file) void importNewman(file)
              },
            }),
            h(ActionMenu, {
              label: exportBusy ? '导出中…' : newmanBusy ? '导入中…' : '导出 / 导入',
              items: [
                {
                  key: 'exp-md',
                  label: '导出汇总报告（Markdown）',
                  disabled: exportBusy,
                  onClick: () => {
                    void exportSummary('md')
                  },
                },
                {
                  key: 'exp-json',
                  label: '导出汇总报告（JSON）',
                  disabled: exportBusy,
                  onClick: () => {
                    void exportSummary('json')
                  },
                },
                {
                  key: 'exp-html',
                  label: '导出汇总报告（HTML）',
                  disabled: exportBusy,
                  onClick: () => {
                    void exportSummary('html')
                  },
                },
                {
                  key: 'imp-newman',
                  label: '导入 newman 报告',
                  disabled: newmanBusy,
                  onClick: () => newmanRef.current?.click(),
                },
              ],
            }),
          ),
        ),
        h(ErrorBanner, { error: exportError ?? triageError }),
        triageMessage ? h('div', { className: 'tp-success' }, triageMessage) : null,
        batchItems.length > 0
          ? h(
              'div',
              { className: 'tp-stack tp-mb-3' },
              h('div', { className: 'tp-hint' }, `批次运行（${batchItems.length} 个父批次，点击展开子运行）`),
              ...batchItems.slice(0, 10).map((batch) => {
                const expanded = expandedBatches[batch.id] === true
                return h(
                  'div',
                  {
                    key: batch.id,
                    className: 'tp-surface-box',
                  },
                  h(
                    'div',
                    { className: 'tp-flex-between tp-flex-wrap tp-gap-2' },
                    h(
                      'div',
                      { className: 'tp-flex-row tp-flex-wrap tp-gap-1' },
                      h('span', { className: 'tp-mono' }, batch.id),
                      h('span', { className: 'tp-pill tp-pill-gray' }, batchKindLabel(batch.kind)),
                      h(Badge, { status: batch.status }),
                      (() => {
                        const counts = batch.counts
                        const total = counts?.total ?? batch.childRunIds.length
                        const passed = counts?.passed ?? 0
                        const failed = counts?.failed ?? 0
                        const canceled = counts?.canceled ?? 0
                        const interrupted = counts?.interrupted ?? 0
                        const pending = Math.max(0, total - passed - failed - canceled - interrupted)
                        return h(
                          'span',
                          {
                            className: 'tp-hint',
                          },
                          `通过 ${passed}/${total} · 失败 ${failed} · 取消 ${canceled} · 中断 ${interrupted} · 待执行 ${pending}`,
                        )
                      })(),
                    ),
                    h(
                      'button',
                      {
                        type: 'button',
                        className: 'tp-btn tp-btn-sm',
                        onClick: () => setExpandedBatches((prev) => ({ ...prev, [batch.id]: !prev[batch.id] })),
                      },
                      expanded ? '收起子运行' : `展开子运行（${batch.childRunIds.length}）`,
                    ),
                  ),
                  isRunActive(batch.status) && batch.currentTitle
                    ? h('div', { className: 'tp-hint' }, `当前执行项：${batch.currentTitle}`)
                    : null,
                  batch.error ? h('div', { className: 'tp-error' }, batch.error) : null,
                  expanded
                    ? h(
                        'div',
                        { className: 'tp-flex-row tp-flex-wrap tp-gap-1 tp-mt-2' },
                        batch.childRunIds.length > 0
                          ? batch.childRunIds.map((cid) =>
                              h(
                                'button',
                                {
                                  key: cid,
                                  type: 'button',
                                  className: 'tp-btn tp-btn-sm tp-mono',
                                  onClick: () => setDetailRunId(cid),
                                },
                                cid,
                              ),
                            )
                          : h('span', { className: 'tp-hint' }, '暂无子运行记录'),
                      )
                    : null,
                )
              }),
            )
          : null,
        newmanMessage ? h('div', { className: 'tp-hint' }, newmanMessage) : null,
        deleteMessage ? h('div', { className: 'tp-hint' }, deleteMessage) : null,
        h(QueryBar, {
          pageKey: 'runs',
          search: searchQuery,
          onSearchChange: (v: string) => {
            setSearchQuery(v)
            setPage(1)
          },
          searchPlaceholder: '搜索运行编号或请求 URL…',
          fields: [
            {
              key: 'status',
              label: '结果',
              options: RUN_STATUS_FILTERS.filter((o) => o.value).map((o) => ({ value: o.value, label: o.label })),
            },
            {
              key: 'kind',
              label: '类型',
              options: [
                { value: 'debug', label: '接口调试' },
                { value: 'interface', label: '接口自动化' },
                { value: 'scenario', label: '节点流' },
                { value: 'web', label: 'Web' },
                { value: 'app', label: 'APP' },
                { value: 'perf', label: '压测' },
              ],
            },
            {
              key: 'startedAt',
              label: '开始时间',
              inputType: 'datetime-local',
              operators: [
                { value: 'gte', label: '不早于' },
                { value: 'lte', label: '不晚于' },
              ],
            },
          ],
          conditions,
          onConditionsChange: (next: QueryCondition[]) => {
            setConditions(next)
            setPage(1)
          },
          sort,
          onSortChange: (next: SortState | null) => {
            setSort(next)
            setPage(1)
          },
          totalCount: list.data?.total ?? items.length,
          onClearAll: clearRunFilters,
        }),
        items.length > 0
          ? h(
              React.Fragment,
              null,
              h(
                TableFrame,
                // 运行记录显式声明：窄屏下先收起「开始时间」，编号/接口/结果/状态码保持可见。
                {
                  tableId: 'run-records',
                  className: 'tp-table',
                  sort,
                  onSortChange: (next: SortState | null) => {
                    setSort(next)
                    setPage(1)
                  },
                  columns: [
                    { label: '选择', width: '5%', compact: true, align: 'center' },
                    { label: '编号', width: '11%', compact: true, sortable: true, sortKey: 'id', narrow: 'badge' },
                    { label: '接口', width: '31%', narrow: 'primary' },
                    // 失败行内联归因下拉，窄屏需允许随卡片折行，不标为 compact 以免挤压操作按钮换行。
                    {
                      label: '结果',
                      width: '9%',
                      compact: false,
                      align: 'center',
                      sortable: true,
                      sortKey: 'status',
                      narrow: 'secondary',
                    },
                    { label: '状态码', width: '8%', compact: true, align: 'center', narrow: 'hidden' },
                    {
                      label: '耗时',
                      width: '8%',
                      compact: true,
                      align: 'right',
                      sortable: true,
                      sortKey: 'durationMs',
                      narrow: 'hidden',
                    },
                    {
                      label: '开始时间',
                      width: '13%',
                      optional: true,
                      compact: true,
                      align: 'right',
                      sortable: true,
                      sortKey: 'startedAt',
                      narrow: 'hidden',
                    },
                    { label: '操作', width: '15%', align: 'center' },
                  ],
                },
                h(
                  'tbody',
                  null,
                  items.map((item: RunItem) =>
                    h(
                      'tr',
                      { key: item.id },
                      h(
                        'td',
                        null,
                        h('input', {
                          type: 'checkbox',
                          'aria-label': `选择运行记录 ${item.id}`,
                          disabled: isRunActive(item.status),
                          checked: validSelectedIds.includes(item.id),
                          onChange: (event: React.ChangeEvent<HTMLInputElement>) =>
                            toggleRowSelect(item.id, event.target.checked),
                        }),
                      ),
                      h('td', { className: 'tp-mono' }, item.id),
                      h('td', { className: 'tp-hint' }, item.interfaceId ?? item.request.url),
                      h(
                        'td',
                        null,
                        h(
                          'div',
                          { className: 'tp-flex-row tp-flex-wrap tp-gap-1 tp-justify-center' },
                          h(Badge, { status: item.status }),
                          (item as RunItem & { flaky?: boolean }).flaky
                            ? h('span', { className: 'tp-pill tp-pill-amber', title: '套件自动重试后通过' }, '偶发')
                            : null,
                          (item as RunItem & { isTrialRun?: boolean }).isTrialRun
                            ? h(
                                'span',
                                { className: 'tp-pill tp-pill-gray', title: '草稿脚本试跑，不计入聚合与覆盖率' },
                                '试跑',
                              )
                            : null,
                          (item as RunItem & { selfHealVerified?: boolean }).selfHealVerified
                            ? h(
                                'span',
                                { className: 'tp-pill tp-pill-green', title: '自愈副本 L2 确认生效后的首条正式运行' },
                                '自愈验证',
                              )
                            : null,
                          isRunActive(item.status) &&
                            Date.now() - Date.parse(item.heartbeatAt || item.updatedAt || item.startedAt) > 45_000
                            ? h('span', { className: 'tp-hint tp-text-warn' }, '疑似失联')
                            : null,
                          item.interruptedReason ? h('span', { className: 'tp-hint' }, '已中断') : null,
                          isDefectModuleVisible() && item.defectId
                            ? h(
                                'button',
                                {
                                  className: 'tp-defect-row-badge',
                                  title: '查看关联缺陷',
                                  onClick: () => setDetailRunId(item.id),
                                },
                                item.defectId,
                              )
                            : null,
                          item.status === 'failed' ||
                            item.status === 'error' ||
                            Boolean((item as RunItem & { triageConclusion?: string }).triageConclusion)
                            ? h(
                                Select,
                                {
                                  className: 'tp-select',
                                  'aria-label': `覆写 ${item.id} 归因结论`,
                                  value:
                                    (item as RunItem & { triageConclusion?: string }).triageConclusion ?? 'unassigned',
                                  onChange: (e: React.ChangeEvent<HTMLSelectElement>) => {
                                    void overrideTriage(item.id, e.target.value)
                                  },
                                },
                                h('option', { value: 'unassigned' }, '未归因'),
                                h('option', { value: 'env_or_flaky' }, '环境或偶发'),
                                h('option', { value: 'script_or_contract' }, '脚本或契约变化'),
                                h('option', { value: 'real_defect' }, '真实缺陷'),
                              )
                            : null,
                        ),
                      ),
                      h('td', { className: 'tp-mono' }, item.response?.status ?? '—'),
                      h('td', { className: 'tp-mono' }, item.response ? `${item.response.ms}ms` : '—'),
                      h('td', { className: 'tp-hint' }, nowText(item.startedAt)),
                      h(
                        'td',
                        null,
                        isRunActive(item.status)
                          ? h(
                              'div',
                              { className: 'tp-table-actions' },
                              h('button', { className: 'tp-btn', onClick: () => setDetailRunId(item.id) }, '查看'),
                              h(RunCancelButton, {
                                runId: item.id,
                                onCanceled: applyCanceled,
                                onError: setCancelError,
                              }),
                            )
                          : h(RowActions, {
                              direct: [{ key: 'view', label: '查看', onClick: () => setDetailRunId(item.id) }],
                              overflow: [
                                {
                                  key: 'delete',
                                  label: '删除',
                                  danger: true,
                                  onClick: () => openDeleteConfirm([item.id]),
                                },
                              ],
                            }),
                      ),
                    ),
                  ),
                ),
              ),
              h(Pager, { page, total: totalRuns, pageSize, onPage: setPage }),
            )
          : h(Empty, {
              text: hasRunFilters ? '没有符合筛选条件的运行记录。' : '暂无运行记录：选择接口与环境执行一次。',
              hint: hasRunFilters ? '请调整筛选条件，或清空筛选后重试。' : undefined,
              action: hasRunFilters
                ? h('button', { type: 'button', className: 'tp-btn', onClick: clearRunFilters }, '清空筛选')
                : undefined,
            }),
      ),
      deleteTargetIds
        ? h(
            Modal,
            {
              title:
                deleteTargetIds.length === 1
                  ? `删除运行记录 ${deleteTargetIds[0]}`
                  : `批量删除 ${deleteTargetIds.length} 条运行记录`,
              description: isDefectModuleVisible()
                ? '删除后记录不可恢复；关联的缺陷记录会保留并自动解除运行关联。'
                : '删除后记录不可恢复。',
              onClose: () => {
                if (!deleteBusy) setDeleteTargetIds(null)
              },
              footer: h(
                React.Fragment,
                null,
                h(
                  'button',
                  {
                    type: 'button',
                    className: 'tp-btn',
                    disabled: deleteBusy,
                    onClick: () => setDeleteTargetIds(null),
                  },
                  '取消',
                ),
                h(
                  'button',
                  { type: 'button', className: 'tp-btn tp-btn-danger', disabled: deleteBusy, onClick: confirmDelete },
                  deleteBusy ? '删除中…' : '确认删除',
                ),
              ),
            },
            h(ErrorBanner, { error: deleteError }),
            deleteTargetIds.length > 1
              ? h(
                  'div',
                  { className: 'tp-hint' },
                  `待删除：${deleteTargetIds.slice(0, 6).join('、')}${deleteTargetIds.length > 6 ? ` 等 ${deleteTargetIds.length} 条` : ''}`,
                )
              : null,
            h(
              'label',
              { className: 'tp-flex-row tp-gap-2 tp-cursor-pointer' },
              h('input', {
                type: 'checkbox',
                checked: deleteArtifacts,
                disabled: deleteBusy,
                onChange: (event: React.ChangeEvent<HTMLInputElement>) => setDeleteArtifacts(event.target.checked),
              }),
              h('span', null, '同步删除磁盘上的运行产物目录（默认仅删除记录，保留本地截图、trace 与运行日志）'),
            ),
          )
        : null,
      batchTriageData
        ? h(
            Modal,
            {
              title: `批量失败归因聚类（${batchTriageData.totalFailed} 条失败 → ${batchTriageData.clusterCount} 组根因）`,
              wide: true,
              onClose: () => setBatchTriageData(null),
              footer: h(
                'button',
                { type: 'button', className: 'tp-btn', onClick: () => setBatchTriageData(null) },
                '关闭',
              ),
            },
            batchTriageData.clusters.length === 0
              ? h(Empty, { text: '暂无可聚类的失败运行' })
              : h(
                  'div',
                  { className: 'tp-stack tp-gap-2' },
                  batchTriageData.clusters.map((cluster) => {
                    const rec = cluster.dedup?.recommendation
                    const recText =
                      rec === 'merge_existing'
                        ? `命中未关闭缺陷 ${(cluster.dedup.matchedOpen ?? []).map((d) => d.id).join('、')}（建议合并追加证据）`
                        : rec === 'reopen_closed'
                          ? `命中近期已关闭缺陷 ${(cluster.dedup.matchedRecentClosed ?? []).map((d) => d.id).join('、')}（建议重新打开）`
                          : rec === 'warn_previously_rejected'
                            ? `命中历史已拒绝/无法复现缺陷 ${(cluster.dedup.matchedRejectedOrCannotRepro ?? []).map((d) => d.id).join('、')}（请审慎核对）`
                            : '防重预检通过，可起草新缺陷'
                    return h(
                      'div',
                      { key: cluster.clusterId, className: 'tp-surface-box' },
                      h(
                        'div',
                        { className: 'tp-flex-between tp-flex-wrap tp-gap-2' },
                        h('strong', null, `${cluster.clusterId} · ${cluster.label}（${cluster.count} 条）`),
                        isDefectModuleVisible()
                          ? h(
                              'button',
                              {
                                type: 'button',
                                className: 'tp-btn tp-btn-sm',
                                disabled: draftingClusterId === cluster.clusterId,
                                onClick: () => {
                                  void createClusterDefectDraft(cluster)
                                },
                              },
                              draftingClusterId === cluster.clusterId ? '起草中…' : '起草防重缺陷',
                            )
                          : null,
                      ),
                      h('div', { className: 'tp-hint tp-mono tp-mt-1' }, `运行：${cluster.runIds.join('、')}`),
                      h('div', { className: 'tp-hint tp-mt-1' }, `代表性错误：${cluster.sampleError}`),
                      h('div', { className: 'tp-hint tp-mt-1' }, `防重预检：${recText}`),
                    )
                  }),
                ),
          )
        : null,
      detailRunId
        ? (() => {
            const idx = items.findIndex((r) => r.id === detailRunId)
            return h(RunDrawer, {
              runId: detailRunId,
              nav:
                idx >= 0
                  ? {
                      index: idx,
                      total: items.length,
                      onPrev: () => setDetailRunId(items[idx - 1].id),
                      onNext: () => setDetailRunId(items[idx + 1].id),
                    }
                  : undefined,
              onClose: () => setDetailRunId(null),
              onRunChange: () => list.reload(),
            })
          })()
        : null,
    )
  }

  return { RunsTab }
}
