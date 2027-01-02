/**
 * 接口资产页面的抽屉与弹窗集合：导入历史、接口文档导入、详情/编辑/生成用例与批量执行。
 * 从 interfaces.ts 拆出，降低单文件体积与维护冲突面。
 */
import type React from 'react'
import type { ClientKit } from '../../kit.js'
import type { SummaryMetric } from '../../summary.js'
import type { ApiItem } from './types.js'
import type { ImportRecordItem } from './interfaces.js'
import type { ScenarioRunRecord } from '../scenario.js'
import { caseRunResultData } from '../scenario-shared.js'
import { createScenarioExecutionDrawers } from '../scenario-drawers/execution.js'

export interface BatchProgressState {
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
}

export interface BatchResultItem {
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

export interface ContractPreviewUpdatedItem {
  interfaceId: string
  key: string
  changes?: Array<{ field: string; conflict?: boolean }>
}

export interface ContractPreviewState {
  unchanged?: boolean
  added?: unknown[]
  removed?: unknown[]
  affectedCases?: Array<{ id: string; title?: string; interfaceId?: string }>
  affectedScenarios?: Array<{ id: string; name?: string }>
  updated?: ContractPreviewUpdatedItem[]
}

export interface InterfacesOverlaysProps {
  GenerateCasesDrawer: (props: {
    target: 'interface' | 'scenario'
    targetId: string
    targetName: string
    onClose: () => void
  }) => JSX.Element
  InterfaceDrawer: (props: {
    apiId: string
    refreshKey?: number
    nav?: { index: number; total: number; onPrev: () => void; onNext: () => void }
    onClose: () => void
    onChanged: () => void
    onEdit?: (item: ApiItem) => void
    onDeleted?: (item: ApiItem) => void
    onRunAll?: () => void | Promise<void>
    runningId?: string | null
  }) => JSX.Element
  InterfaceEditorDrawer: (props: {
    mode: 'create' | 'edit'
    item: ApiItem | null
    modules: string[]
    onClose: () => void
    onSaved: (text: string) => void
  }) => JSX.Element
  batchFilter: 'all' | 'passed' | 'failed'
  batchProgress: BatchProgressState | null
  batchResult: { api: ApiItem; envName: string; items: BatchResultItem[] } | null
  busy: boolean
  content: string
  contractPreview: ContractPreviewState | null
  createOpen: boolean
  detailId: string | null
  detailVersion: number
  doImport: (event?: React.FormEvent, useSelected?: boolean) => Promise<void> | void
  editingItem: ApiItem | null
  expandedCaseIds: Record<string, boolean>
  fileName: string
  filtered: ApiItem[]
  generateId: string | null
  historyError: string | null
  historyItems: ImportRecordItem[] | null
  historyLoading: boolean
  historyOpen: boolean
  importAiPrompt: string
  importFileError: string
  importTab: 'paste' | 'file' | 'url'
  importUrl: string
  importUrlError: string
  importUrlStatus: string
  fetchUrlAndPreview: () => Promise<void>
  fetchUrlAndImport: () => Promise<void>
  importViaAi: () => Promise<void>
  items: ApiItem[]
  launchContractRepairAi: (
    scenarios: Array<{ id: string; name?: string }>,
    casesList: Array<{ id: string; title?: string; interfaceId?: string }>,
    changedInterfaces?: Array<{ interfaceId: string; key?: string; changes?: Array<{ field: string }> }>,
  ) => Promise<void>
  list: { data: { items?: ApiItem[] } | null; reload: () => void }
  modules: string[]
  previewImportDiff: () => Promise<void>
  readFile: (file: File | null) => Promise<void>
  removeImportRecord: (item: ImportRecordItem) => Promise<void>
  runAll: (item: ApiItem) => Promise<void>
  runningId: string | null
  selectedDiffFields: Record<string, boolean>
  setBatchFilter: (v: 'all' | 'passed' | 'failed') => void
  setBatchProgress: React.Dispatch<React.SetStateAction<BatchProgressState | null>>
  setBatchResult: React.Dispatch<
    React.SetStateAction<{ api: ApiItem; envName: string; items: BatchResultItem[] } | null>
  >
  setContent: (v: string) => void
  setCreateOpen: (v: boolean) => void
  setDetailId: (v: string | null) => void
  setDetailVersion: React.Dispatch<React.SetStateAction<number>>
  setEditingItem: (v: ApiItem | null) => void
  setExpandedCaseIds: React.Dispatch<React.SetStateAction<Record<string, boolean>>>
  setGenerateId: (v: string | null) => void
  setHistoryOpen: (v: boolean) => void
  setImportAiPrompt: (v: string) => void
  setImportFileError: (v: string) => void
  setImportSummary: (v: ImportRecordItem | null) => void
  setImportTab: (v: 'paste' | 'file' | 'url') => void
  setImportUrl: (v: string) => void
  setImportUrlError: (v: string) => void
  setMessage: (v: string | null) => void
  setSelectedDiffFields: React.Dispatch<React.SetStateAction<Record<string, boolean>>>
  setShowImport: (v: boolean) => void
  setUploadPath: (v: string) => void
  showImport: boolean
  summary: {
    SummaryRow: (props: {
      title: string
      meta?: string | null
      metrics: SummaryMetric[]
      extra?: React.ReactNode
    }) => JSX.Element
  }
  uploadPath: string
  uploadSize: number | null
  uploading: boolean
}

export function createInterfacesOverlays(kit: ClientKit) {
  const {
    React,
    h,
    call,
    useEffect,
    useState,
    nowText,
    Badge,
    Button,
    Drawer,
    Empty,
    ErrorBanner,
    Modal,
    navigateWorkbench,
  } = kit
  const { ScenarioResultView } = createScenarioExecutionDrawers(kit)

  function ApiRunResultDetail(props: { runId: string; envName: string }): JSX.Element {
    const [run, setRun] = useState<ScenarioRunRecord | null>(null)
    const [error, setError] = useState<string | null>(null)
    useEffect(() => {
      let cancelled = false
      setRun(null)
      setError(null)
      if (!props.runId || props.runId === '—') return () => undefined
      void call<{ item: ScenarioRunRecord }>(`/tp/api/runs/${encodeURIComponent(props.runId)}`)
        .then((data) => {
          if (!cancelled) setRun(data.item)
        })
        .catch((err: unknown) => {
          if (!cancelled) setError(err instanceof Error ? err.message : String(err))
        })
      return () => {
        cancelled = true
      }
    }, [props.runId])
    if (error) return h(ErrorBanner, { error: '加载步骤详情失败', detail: error })
    if (!run) return h('div', { className: 'tp-hint' }, '正在加载步骤详情…')
    return h(ScenarioResultView, { data: caseRunResultData(run), envName: props.envName })
  }

  function renderInterfacesOverlays(p: InterfacesOverlaysProps): JSX.Element {
    const {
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
    } = p
    return h(
      React.Fragment,
      null,
      historyOpen
        ? h(
            Drawer,
            {
              title: '导入历史',
              subtitle: '按工作区隔离，仅展示当前工作区的导入记录。',
              backdropDismiss: true,
              onClose: () => setHistoryOpen(false),
            },
            historyError ? h(ErrorBanner, { error: historyError }) : null,
            historyLoading
              ? h('div', { className: 'tp-hint' }, '正在读取导入记录…')
              : (historyItems ?? []).length === 0
                ? h(Empty, {
                    text: '暂无导入记录',
                    hint: '通过「导入接口」导入 OpenAPI / Postman 文档后，每次导入摘要将留存此处。',
                  })
                : h(
                    'div',
                    { className: 'tp-stack tp-gap-3' },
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
                          { className: 'tp-flex-row tp-flex-end' },
                          h(
                            'button',
                            {
                              className: 'tp-btn tp-btn-sm',
                              onClick: () => {
                                setImportSummary(item)
                                setHistoryOpen(false)
                              },
                            },
                            '在页面上查看',
                          ),
                          h(
                            'button',
                            {
                              className: 'tp-btn tp-btn-sm tp-btn-danger',
                              onClick: () => {
                                void removeImportRecord(item)
                              },
                            },
                            '删除',
                          ),
                        ),
                      }),
                    ),
                  ),
          )
        : null,
      showImport
        ? h(
            Modal,
            {
              title: '导入接口文档',
              description: `资料和任务说明将发送到当前工作区的测试模式对话。`,
              wide: true,
              onClose: () => setShowImport(false),
              footer: h(
                'div',
                { className: 'tp-flex-between tp-w-full' },
                importTab !== 'url' &&
                  uploadPath.trim().length > 0 &&
                  /\.(json|ya?ml|md|markdown|txt|docx|pdf)$/i.test(uploadPath.trim())
                  ? h(
                      'div',
                      { className: 'tp-flex-row tp-gap-1' },
                      h(
                        Button,
                        {
                          disabled: busy || uploading,
                          onClick: () => {
                            void previewImportDiff()
                          },
                        },
                        '预览差异',
                      ),
                      h(
                        Button,
                        {
                          disabled: busy || uploading,
                          onClick: () => {
                            void doImport(undefined, Boolean(contractPreview))
                          },
                        },
                        contractPreview ? '应用勾选变更' : '直接解析 OpenAPI',
                      ),
                    )
                  : h('span', null),
                h(
                  'div',
                  { className: 'tp-row' },
                  h(Button, { onClick: () => setShowImport(false) }, '取消'),
                  h(
                    Button,
                    {
                      variant: 'primary',
                      disabled: busy || uploading,
                      onClick: () => {
                        void importViaAi()
                      },
                    },
                    busy ? '准备中…' : '解析并进入 AI 对话 →',
                  ),
                ),
              ),
            },
            h(
              'div',
              { className: 'tp-stack tp-gap-3' },
              contractPreview
                ? h(
                    'div',
                    { className: 'tp-drawer-section' },
                    h(
                      'h4',
                      null,
                      contractPreview.unchanged
                        ? '契约差异预览（无差异）'
                        : `契约差异预览：新增 ${contractPreview.added?.length ?? 0} · 变更 ${contractPreview.updated?.length ?? 0} · 移除 ${contractPreview.removed?.length ?? 0}`,
                    ),
                    contractPreview.affectedCases?.length || contractPreview.affectedScenarios?.length
                      ? h(
                          'div',
                          { className: 'tp-stack tp-gap-1 tp-mt-2' },
                          h(
                            'div',
                            { className: 'tp-hint' },
                            `受影响资产：${contractPreview.affectedCases?.length ?? 0} 条用例、${contractPreview.affectedScenarios?.length ?? 0} 个节点流`,
                          ),
                          h(
                            'div',
                            { className: 'tp-flex-row tp-gap-1 tp-flex-wrap' },
                            contractPreview.affectedCases?.length
                              ? h(
                                  'button',
                                  {
                                    type: 'button',
                                    className: 'tp-btn tp-btn-sm',
                                    'data-testid': 'contract-preview-jump-cases',
                                    onClick: () => {
                                      setShowImport(false)
                                      navigateWorkbench('testsuite', 'cases')
                                    },
                                  },
                                  `查看受影响用例（${contractPreview.affectedCases.length}）→`,
                                )
                              : null,
                            contractPreview.affectedScenarios?.length
                              ? (contractPreview.affectedScenarios as Array<{ id: string; name?: string }>)
                                  .slice(0, 5)
                                  .map((sc) =>
                                    h(
                                      'button',
                                      {
                                        key: sc.id,
                                        type: 'button',
                                        className: 'tp-btn tp-btn-sm',
                                        'data-testid': 'contract-preview-jump-scenario',
                                        onClick: () => {
                                          setShowImport(false)
                                          if (typeof window !== 'undefined') {
                                            window.location.hash = `#/api/cases?id=${encodeURIComponent(sc.id)}`
                                          } else {
                                            navigateWorkbench('api', 'cases')
                                          }
                                        },
                                      },
                                      `跳转节点流 ${sc.id}${sc.name ? `（${sc.name}）` : ''} →`,
                                    ),
                                  )
                              : null,
                            contractPreview.affectedScenarios?.length || contractPreview.affectedCases?.length
                              ? h(
                                  'button',
                                  {
                                    type: 'button',
                                    className: 'tp-btn tp-btn-sm',
                                    'data-testid': 'contract-preview-ai-heal',
                                    onClick: () => {
                                      setShowImport(false)
                                      void launchContractRepairAi(
                                        contractPreview.affectedScenarios ?? [],
                                        contractPreview.affectedCases ?? [],
                                        contractPreview.updated ?? [],
                                      )
                                    },
                                  },
                                  '一键交 AI 修复草稿',
                                )
                              : null,
                          ),
                        )
                      : null,
                    (contractPreview.updated ?? []).map((u) =>
                      h(
                        'div',
                        { key: u.interfaceId, className: 'tp-stack tp-mt-2' },
                        h('div', { className: 'tp-mono' }, `${u.interfaceId} · ${u.key}`),
                        (u.changes ?? []).map((ch) => {
                          const key = `${u.interfaceId}:${ch.field}`
                          return h(
                            'label',
                            { key, className: 'tp-flex-row tp-gap-1 tp-cursor-pointer' },
                            h('input', {
                              type: 'checkbox',
                              checked: Boolean(selectedDiffFields[key]),
                              onChange: (e: React.ChangeEvent<HTMLInputElement>) =>
                                setSelectedDiffFields((prev) => ({ ...prev, [key]: e.target.checked })),
                            }),
                            h(
                              'span',
                              { className: 'tp-hint' },
                              `${ch.field}${ch.conflict ? '（与手工修改冲突）' : ''}`,
                            ),
                          )
                        }),
                      ),
                    ),
                  )
                : null,
              h(
                'div',
                { className: 'tp-tabs', role: 'tablist' },
                h(
                  'button',
                  {
                    type: 'button',
                    role: 'tab',
                    'aria-selected': importTab === 'file',
                    className: `tp-tab${importTab === 'file' ? ' tp-tab-active' : ''}`,
                    onClick: () => {
                      setImportTab('file')
                      setImportUrlError('')
                    },
                  },
                  '本地文件',
                ),
                h(
                  'button',
                  {
                    type: 'button',
                    role: 'tab',
                    'aria-selected': importTab === 'paste',
                    className: `tp-tab${importTab === 'paste' ? ' tp-tab-active' : ''}`,
                    onClick: () => {
                      setImportTab('paste')
                      setImportUrlError('')
                      setImportFileError('')
                    },
                  },
                  '粘贴 cURL / 文档',
                ),
                h(
                  'button',
                  {
                    type: 'button',
                    role: 'tab',
                    'aria-selected': importTab === 'url',
                    className: `tp-tab${importTab === 'url' ? ' tp-tab-active' : ''}`,
                    onClick: () => {
                      setImportTab('url')
                      setImportFileError('')
                    },
                  },
                  '在线地址',
                ),
              ),
              importTab === 'paste'
                ? h(
                    'div',
                    { className: 'tp-stack tp-gap-3' },
                    h(
                      'div',
                      { className: 'tp-field' },
                      h('label', null, '粘贴 cURL 命令或 OpenAPI / Postman 内容'),
                      h('textarea', {
                        className: 'tp-input tp-textarea tp-mono',
                        style: { minHeight: 150 },
                        value: content,
                        onChange: (event: React.ChangeEvent<HTMLTextAreaElement>) => {
                          setContent(event.target.value)
                          if (importFileError) setImportFileError('')
                        },
                        placeholder:
                          "curl -X POST 'https://api.example.com/v1/orders' -H 'Authorization: Bearer xxx' -d '{\"sku\":\"A1\"}'",
                        'aria-label': '粘贴 cURL 或接口文档内容',
                      }),
                      importFileError ? h('div', { className: 'tp-field-err' }, importFileError) : null,
                      h(
                        'div',
                        { className: 'tp-hint' },
                        '支持单条或多条 cURL 命令（自动脱敏 Authorization / Cookie / API-Key），以及 OpenAPI / Postman JSON/YAML；点击「直接导入」即可快速入库。',
                      ),
                    ),
                    h(
                      'div',
                      { className: 'tp-flex-row tp-flex-end tp-gap-2' },
                      h(
                        'button',
                        {
                          type: 'button',
                          className: 'tp-btn',
                          disabled: busy || !content.trim(),
                          onClick: () => {
                            void previewImportDiff()
                          },
                        },
                        '预览变更',
                      ),
                      h(
                        'button',
                        {
                          type: 'button',
                          className: 'tp-btn tp-btn-primary',
                          disabled: busy || !content.trim(),
                          onClick: () => {
                            void doImport()
                          },
                        },
                        busy ? '导入中…' : '直接导入',
                      ),
                    ),
                  )
                : importTab === 'url'
                  ? h(
                      'div',
                      { className: 'tp-stack tp-gap-3' },
                      h(
                        'div',
                        { className: 'tp-field' },
                        h('label', null, '在线文档地址'),
                        h('input', {
                          id: 'tp-import-url-input',
                          className: `tp-input${importUrlError ? ' tp-input-err' : ''}`,
                          value: importUrl,
                          onChange: (event: React.ChangeEvent<HTMLInputElement>) => {
                            setImportUrl(event.target.value)
                            if (importUrlError) setImportUrlError('')
                          },
                          placeholder: 'https://example.com/docs 或 /openapi.json',
                          'aria-label': '在线接口文档地址',
                        }),
                        importUrlError
                          ? h('div', { className: 'tp-field-err' }, importUrlError)
                          : importUrlStatus
                            ? h('div', { className: 'tp-hint', 'data-testid': 'import-url-status' }, importUrlStatus)
                            : h(
                                'div',
                                { className: 'tp-hint' },
                                '支持 Swagger / FastAPI /docs 页面自动探测 /openapi.json，以及 OpenAPI、Postman、Apifox、YApi JSON 原始地址。',
                              ),
                      ),
                      h(
                        'div',
                        { className: 'tp-flex-row tp-flex-end tp-gap-2' },
                        h(
                          'button',
                          {
                            type: 'button',
                            className: 'tp-btn',
                            disabled: busy || !importUrl.trim(),
                            onClick: () => {
                              void fetchUrlAndPreview()
                            },
                          },
                          '抓取并预览',
                        ),
                        h(
                          'button',
                          {
                            type: 'button',
                            className: 'tp-btn',
                            disabled: busy || !importUrl.trim(),
                            onClick: () => {
                              void fetchUrlAndImport()
                            },
                          },
                          busy ? '抓取导入中…' : '直接导入',
                        ),
                      ),
                    )
                  : h(
                      'div',
                      { className: 'tp-stack tp-gap-3' },
                      h(
                        'div',
                        { className: 'tp-field' },
                        h('label', null, '选择本地接口文档'),
                        h(
                          'div',
                          {
                            className: importFileError ? 'tp-dropzone tp-dropzone-error' : 'tp-dropzone',
                            style: {
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'space-between',
                              gap: 12,
                              flexWrap: 'wrap',
                              textAlign: 'left',
                              padding: '14px 16px',
                            },
                          },
                          h(
                            'div',
                            { className: 'tp-min-w-0' },
                            h(
                              'div',
                              { className: 'tp-fw-500' },
                              fileName || '支持 JSON、YAML、Markdown、文本、Word、PDF',
                            ),
                            h(
                              'div',
                              { className: 'tp-hint' },
                              uploading
                                ? '正在保存到本机临时目录…'
                                : uploadSize !== null
                                  ? `已就绪（${(uploadSize / 1024).toFixed(1)} KB），可预览差异直接导入，或交给 AI 解析`
                                  : '选择文件后自动落盘并传入路径，或在下方直接填写本机路径',
                            ),
                          ),
                          h(
                            'label',
                            { className: 'tp-btn tp-btn-sm tp-file-btn tp-m-0' },
                            uploading ? '上传中…' : '选择文件',
                            h('input', {
                              type: 'file',
                              accept: '.json,.yaml,.yml,.md,.txt,.doc,.docx,.pdf',
                              className: 'tp-hidden',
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
                        { className: 'tp-field' },
                        h('label', null, '本地文档路径'),
                        h('input', {
                          className: `tp-input tp-mono${importFileError ? ' tp-input-err' : ''}`,
                          value: uploadPath,
                          onChange: (event: React.ChangeEvent<HTMLInputElement>) => {
                            setUploadPath(event.target.value)
                            if (importFileError) setImportFileError('')
                          },
                          placeholder: '/path/to/openapi.yaml 或通过上方选择文件自动填充',
                          'aria-label': '本地接口文档路径',
                        }),
                        importFileError ? h('div', { className: 'tp-field-err' }, importFileError) : null,
                      ),
                    ),
              h(
                'div',
                { className: 'tp-field' },
                h('label', null, '▾ 发给 AI 的任务说明'),
                h('textarea', {
                  className: 'tp-input tp-textarea',
                  style: { minHeight: 148 },
                  value: importAiPrompt,
                  onChange: (event: React.ChangeEvent<HTMLTextAreaElement>) => setImportAiPrompt(event.target.value),
                }),
              ),
            ),
          )
        : null,
      detailId && (list.data === null || items.some((item) => item.id === detailId))
        ? (() => {
            const idx = filtered.findIndex((item) => item.id === detailId)
            const detailTarget = items.find((item) => item.id === detailId)
            return h(InterfaceDrawer, {
              apiId: detailId,
              refreshKey: detailVersion,
              runningId: p.runningId,
              onRunAll: detailTarget
                ? () => {
                    void p.runAll(detailTarget)
                  }
                : undefined,
              nav:
                idx >= 0
                  ? {
                      index: idx,
                      total: filtered.length,
                      onPrev: () => setDetailId(filtered[idx - 1].id),
                      onNext: () => setDetailId(filtered[idx + 1].id),
                    }
                  : undefined,
              onClose: () => setDetailId(null),
              onChanged: () => list.reload(),
              onEdit: (target: ApiItem) => setEditingItem(target),
              onDeleted: (target: ApiItem) => {
                setMessage(`接口 ${target.id} 已删除`)
                list.reload()
              },
            })
          })()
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
              setDetailVersion((version: number) => version + 1)
            },
          })
        : null,
      batchProgress && !batchProgress.hidden
        ? h(
            Modal,
            {
              title: `用例执行进度 · ${batchProgress.api.name}`,
              description: `${batchProgress.api.method} ${batchProgress.api.path} · 运行环境 ${batchProgress.envName}`,
              onClose: () => setBatchProgress((prev) => (prev ? { ...prev, hidden: true } : null)),
              footer: h(
                'div',
                { className: 'tp-flex-row tp-flex-end' },
                h(
                  Button,
                  { onClick: () => setBatchProgress((prev) => (prev ? { ...prev, hidden: true } : null)) },
                  '后台运行',
                ),
              ),
            },
            h(
              'div',
              { className: 'tp-stack tp-gap-3' },
              h('div', { className: 'tp-fw-500' }, `已完成 ${batchProgress.completed} / ${batchProgress.total} 条用例`),
              h(
                'div',
                { className: 'tp-progress', style: { height: 8 } },
                h('div', {
                  className: 'tp-progress-fill',
                  style: {
                    width: `${Math.round((batchProgress.completed / Math.max(1, batchProgress.total)) * 100)}%`,
                    height: '100%',
                    borderRadius: 'var(--tp-radius-pill)',
                    transition: 'width .2s ease',
                  },
                }),
              ),
              h(
                'div',
                { className: 'tp-flex-row tp-gap-3 tp-wrap' },
                h('span', { className: 'tp-hint' }, `通过 ${batchProgress.passed}`),
                h('span', { className: 'tp-hint' }, `失败 ${batchProgress.failed}`),
                h('span', { className: 'tp-hint' }, `取消 ${batchProgress.canceled}`),
                h('span', { className: 'tp-hint' }, `中断 ${batchProgress.interrupted}`),
                h('span', { className: 'tp-hint' }, `执行中 ${batchProgress.executing ? 1 : 0}`),
                h(
                  'span',
                  { className: 'tp-hint' },
                  `待执行 ${Math.max(0, batchProgress.total - batchProgress.completed - (batchProgress.executing ? 1 : 0))}`,
                ),
              ),
              h(
                'div',
                { className: 'tp-hint' },
                batchProgress.executing ? `正在执行用例：${batchProgress.currentTitle}` : '正在整理运行结果…',
              ),
            ),
          )
        : null,
      batchResult
        ? (() => {
            const allItems = batchResult.items
            const passedItems = allItems.filter((r) => r.status === 'passed')
            const failedItems = allItems.filter((r) => r.status !== 'passed')
            const shownItems =
              batchFilter === 'passed' ? passedItems : batchFilter === 'failed' ? failedItems : allItems
            const allExpanded = shownItems.length > 0 && shownItems.every((r) => expandedCaseIds[r.id])
            return h(
              Modal,
              {
                title: `运行结果 · ${batchResult.api.name}`,
                description: `${batchResult.api.method} ${batchResult.api.path} · 运行环境 ${batchResult.envName} · 已返回 ${allItems.length} 条用例结果`,
                wide: true,
                onClose: () => setBatchResult(null),
                footer: h(
                  'div',
                  { className: 'tp-flex-row tp-flex-end' },
                  h(Button, { onClick: () => setBatchResult(null) }, '关闭'),
                ),
              },
              h(
                'div',
                { className: 'tp-stack tp-gap-3' },
                h(
                  'div',
                  { className: 'tp-flex-between' },
                  h(
                    'div',
                    { className: 'tp-tabs', role: 'tablist' },
                    h(
                      'button',
                      {
                        type: 'button',
                        role: 'tab',
                        'aria-selected': batchFilter === 'all',
                        className: `tp-tab${batchFilter === 'all' ? ' tp-tab-active' : ''}`,
                        onClick: () => setBatchFilter('all'),
                      },
                      `全部用例 ${allItems.length}`,
                    ),
                    h(
                      'button',
                      {
                        type: 'button',
                        role: 'tab',
                        'aria-selected': batchFilter === 'passed',
                        className: `tp-tab${batchFilter === 'passed' ? ' tp-tab-active' : ''}`,
                        onClick: () => setBatchFilter('passed'),
                      },
                      `通过 ${passedItems.length}`,
                    ),
                    h(
                      'button',
                      {
                        type: 'button',
                        role: 'tab',
                        'aria-selected': batchFilter === 'failed',
                        className: `tp-tab${batchFilter === 'failed' ? ' tp-tab-active' : ''}`,
                        onClick: () => setBatchFilter('failed'),
                      },
                      `失败 ${failedItems.length}`,
                    ),
                  ),
                  h(
                    'button',
                    {
                      type: 'button',
                      className: 'tp-qs-step-link',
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
                            border: '.5px solid var(--tp-border-2)',
                            borderRadius: 'var(--tp-radius-lg)',
                            background: 'var(--tp-bg-layer-1)',
                            overflow: 'hidden',
                          },
                        },
                        h(
                          'button',
                          {
                            type: 'button',
                            onClick: () => setExpandedCaseIds((prev) => ({ ...prev, [res.id]: !prev[res.id] })),
                            className: 'tp-flex-between tp-w-full tp-gap-2 tp-cursor-pointer tp-text-left',
                            style: { border: 0, background: 'transparent', padding: '12px 14px', font: 'inherit' },
                          },
                          h('span', { className: 'tp-fw-500' }, `${isOpen ? '▾ ' : '▸ '}${res.title}`),
                          h(Badge, { status: res.status }),
                        ),
                        isOpen
                          ? h(
                              'div',
                              {
                                className: 'tp-flex-col',
                                style: {
                                  padding: '0 14px 12px',
                                  borderTop: '.5px solid var(--tp-border-1)',
                                  paddingTop: 10,
                                },
                              },
                              h(
                                'div',
                                { className: 'tp-hint tp-text-sm' },
                                `${res.runId} · 开始时间 ${nowText(res.startedAt)} · 耗时 ${(res.ms / 1000).toFixed(2)} 秒`,
                              ),
                              res.error ? h(ErrorBanner, { error: res.error, detail: res.errorDetail }) : null,
                              res.runId && res.runId !== '—'
                                ? h(ApiRunResultDetail, { runId: res.runId, envName: batchResult.envName })
                                : null,
                              res.steps.length > 0
                                ? h(
                                    'div',
                                    { className: 'tp-flex-col tp-gap-1' },
                                    res.steps.map((st, sIdx) =>
                                      h(
                                        'div',
                                        {
                                          key: sIdx,
                                          className: 'tp-flex-between tp-gap-2 tp-px-3 tp-py-2 tp-text-sm',
                                          style: {
                                            borderRadius: 'var(--tp-radius-md)',
                                            background: 'var(--tp-bg-base)',
                                            border: '.5px solid var(--tp-border-1)',
                                          },
                                        },
                                        h(
                                          'div',
                                          { className: 'tp-flex-row tp-min-w-0' },
                                          h('span', { className: 'tp-mono' }, `#${sIdx + 1}`),
                                          st.method
                                            ? h(
                                                'span',
                                                { className: `tp-method tp-method-${st.method.toLowerCase()}` },
                                                st.method,
                                              )
                                            : null,
                                          h('span', { className: 'tp-fw-500' }, st.name),
                                          st.statusCode !== null && st.statusCode !== undefined
                                            ? h('span', { className: 'tp-mono' }, String(st.statusCode))
                                            : null,
                                        ),
                                        h(
                                          'span',
                                          { className: 'tp-hint tp-shrink-0' },
                                          `${(st.ms / 1000).toFixed(2)} 秒`,
                                        ),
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

  return { renderInterfacesOverlays }
}
