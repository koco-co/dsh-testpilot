/**
 * 知识数据、设置、源码与经验沉淀视图。
 */
import type React from 'react'
import type { ClientKit, MissingCredentialItem } from '../../kit.js'
import type { SortState } from '../../table.js'
import { copyText } from '../../ui/clipboard.js'
import { markdownToPlainText, renderMarkdown } from '../../ui/markdown.js'
import { FUNCTIONAL_ACTIONS, type ExperienceItem, type FunctionalFilterPayload } from './types.js'
import { toErrorMessage } from '../../../shared/utils.js'

export function createDataSection(kit: ClientKit) {
  const {
    React,
    h,
    useState,
    useEffect,
    call,
    useLoad,
    usePageAction,
    useActiveWorkspaceId,
    activateImportedWorkspace,
    queueRestoreNotice,
    consumeRestoreNotice,
    navigateWorkbench,
    showToast,
    confirmDialog,
    downloadFile,
    nowText,
    formatDate,
    Badge,
    Button,
    Select,
    Seg,
    FilterBar,
    TagInput,
    QuickLinks,
    RowActions,
    Drawer,
    DrawerSection,
    ErrorBanner,
    Empty,
    Field,
    TableFrame,
    Pager,
    usePaged,
  } = kit

  /* ---------- 项目设置与数据（v1.3）：备份 / 恢复 ---------- */

  interface BackupPayload {
    exportedAt: string
    formatVersion: number
    tables: Record<string, Record<string, Record<string, unknown>>>
  }

  const TABLE_DISPLAY_NAMES: Record<string, string> = {
    docs: '需求文档',
    functionmodules: '功能模块',
    businessrules: '业务规则',
    testpoints: '测试点',
    cases: '功能用例',
    clarifications: '待澄清事项',
    experiences: '经验沉淀',
    casespecs: '用例规范',
    casespecsuggestions: '规范差异建议',
    interfaces: '接口资产',
    scenarios: '接口节点流',
    environments: '接口测试环境',
    fixtures: '测试夹具',
    suites: '测试套件',
    plans: '执行计划',
    runs: '运行记录',
    webscripts: 'Web 自动化脚本',
    webflows: 'Web 公共流程',
    appscripts: 'APP 自动化脚本',
    appflows: 'APP 公共流程',
    devices: '安卓设备',
    perfscenarios: '性能压测场景',
    perfdatasets: '压测数据集',
    perfplans: '压测计划',
    perfcollectors: '监控采集器',
    dbconnections: '数据库连接',
    sqlsnippets: '公共 SQL',
    defects: '缺陷台账',
    aiwritebatches: 'AI 写入批次',
    audit: '操作审计日志',
  }

  interface AiWriteBatchItem {
    id: string
    skill: string
    objectType: string
    totalCount: number
    targetIds: string[]
    status: string
    skippedItems?: Array<{ id: string; reason: string }>
    createdAt: string
    revertedAt?: string | null
  }

  function SettingsDataPage(): JSX.Element {
    const backup = useLoad<BackupPayload>(() => call('/tp/api/backup'), [])
    const audit = useLoad<{
      items: Array<{
        id: string
        at: string
        action: string
        target: string
        detail: string
        actor?: string
        batchId?: string
      }>
    }>(() => call('/tp/api/audit?limit=200'), [])
    const aiBatches = useLoad<{ items: AiWriteBatchItem[] }>(
      () => call('/tp/api/ai-batches').catch(() => ({ items: [] })),
      [],
    )

    const [activeTab, setActiveTab] = useState<'backup' | 'batches' | 'audit'>('backup')
    const [hideEmptyTables, setHideEmptyTables] = useState(true)
    const [message, setMessage] = useState<string | null>(null)
    const [localError, setLocalError] = useState<string | null>(null)
    const [busy, setBusy] = useState(false)
    const [restoreText, setRestoreText] = useState('')
    const [confirmText, setConfirmText] = useState('')
    const [restoreMode, setRestoreMode] = useState<'overwrite' | 'new_workspace'>('overwrite')
    const [missingCredentials, setMissingCredentials] = useState<MissingCredentialItem[]>([])
    const [auditQuery, setAuditQuery] = useState('')
    const [auditActor, setAuditActor] = useState('')
    const [tableSort, setTableSort] = useState<SortState | null>(null)
    const [revertingBatchId, setRevertingBatchId] = useState<string | null>(null)
    const backupFileRef = React.useRef<HTMLInputElement | null>(null)

    usePageAction<FunctionalFilterPayload>(FUNCTIONAL_ACTIONS.openSettingsData, (payload) => {
      if (payload?.tab === 'batches' || payload?.tab === 'audit' || payload?.tab === 'backup') {
        setActiveTab(payload.tab)
      }
    })

    const currentWorkspaceId = useActiveWorkspaceId()
    useEffect(() => {
      const pending = consumeRestoreNotice(currentWorkspaceId)
      if (!pending) return
      setMessage(pending.message)
      setMissingCredentials(pending.missingCredentials)
    }, [currentWorkspaceId])

    const tables = backup.data?.tables ?? {}
    const names = Object.keys(tables).sort()
    const total = names.reduce((sum, name) => sum + Object.keys(tables[name] ?? {}).length, 0)
    const baseVisibleTableNames = hideEmptyTables ? names.filter((n) => Object.keys(tables[n] ?? {}).length > 0) : names
    const visibleTableNames = tableSort
      ? [...baseVisibleTableNames].sort((a, b) => {
          const mul = tableSort.dir === 'asc' ? 1 : -1
          if (tableSort.key === 'count') {
            return (Object.keys(tables[a] ?? {}).length - Object.keys(tables[b] ?? {}).length) * mul
          }
          if (tableSort.key === 'name') {
            return (
              (TABLE_DISPLAY_NAMES[a.toLowerCase()] ?? a).localeCompare(
                TABLE_DISPLAY_NAMES[b.toLowerCase()] ?? b,
                'zh-Hans-CN',
              ) * mul
            )
          }
          return a.localeCompare(b) * mul
        })
      : baseVisibleTableNames
    const pagedTableNames = usePaged(visibleTableNames)

    const restorePreview = (() => {
      if (!restoreText.trim()) return null
      try {
        const parsed = JSON.parse(restoreText) as {
          tables?: Record<string, Record<string, unknown>>
          exportedAt?: string
        }
        if (!parsed || typeof parsed !== 'object' || !parsed.tables)
          return { valid: false as const, error: 'JSON 缺少 tables 字段，请确认是有效的 TestPilot 备份文件' }
        const tblKeys = Object.keys(parsed.tables)
        const recCount = tblKeys.reduce((sum, k) => sum + Object.keys(parsed.tables?.[k] ?? {}).length, 0)
        return { valid: true as const, tables: tblKeys.length, records: recCount, exportedAt: parsed.exportedAt }
      } catch {
        return { valid: false as const, error: 'JSON 格式不合法，无法解析' }
      }
    })()

    async function exportAssets(): Promise<void> {
      const confirmed = await confirmDialog(
        '将导出当前工作区的项目、文档、接口、功能用例、节点流、环境变量与自动化脚本等资产。接口请求头/请求体、节点流请求与环境变量中的敏感字段（Authorization/Cookie/token/password 等）会替换为「***」，原值不会写入文件。掩码不是运行时变量，导出文件不能直接用于带鉴权的导入或回放；请在目标工作区重新登记凭据后再执行。',
        { title: '确认导出脱敏资产', confirmLabel: '确认导出', cancelLabel: '取消', danger: false },
      )
      if (!confirmed) return
      setBusy(true)
      setLocalError(null)
      try {
        const exported = (await call('/tp/api/assets/export?format=yaml')) as {
          filename: string
          content: string
          contentType: string
        }
        downloadFile(exported.filename, exported.content, exported.contentType || 'application/yaml; charset=utf-8')
        setMessage('已导出资产 YAML（含接口/用例/文档等，不含密钥）。')
      } catch (err) {
        setLocalError(toErrorMessage(err))
      } finally {
        setBusy(false)
      }
    }
    async function sanitizeTraces(): Promise<void> {
      setBusy(true)
      setLocalError(null)
      setMessage(null)
      try {
        const res = (await call('/tp/api/artifacts/sanitize-traces', { method: 'POST' })) as {
          scanned?: number
          sanitized?: number
        }
        setMessage(`历史 trace 扫描完成：共扫描 ${res.scanned ?? 0} 个，已脱敏更新 ${res.sanitized ?? 0} 个。`)
      } catch (err) {
        setLocalError(toErrorMessage(err))
      } finally {
        setBusy(false)
      }
    }
    function download(): void {
      if (!backup.data) return
      downloadFile(
        `dsh-testpilot-backup-${new Date().toISOString().slice(0, 10)}.json`,
        JSON.stringify(backup.data, null, 2),
        'application/json',
      )
      setMessage('已导出当前工作区备份 JSON。')
    }
    async function pickBackupFile(file: File): Promise<void> {
      setLocalError(null)
      try {
        const text = await file.text()
        setRestoreText(text)
        setMessage(
          `已读取备份文件「${file.name}」（${(file.size / 1024).toFixed(1)} KB），核对下方预估后输入 RESTORE 即可恢复。`,
        )
      } catch (err) {
        setLocalError(toErrorMessage(err))
      }
    }
    async function restore(): Promise<void> {
      const ok = await confirmDialog(
        restoreMode === 'new_workspace'
          ? '确认将备份导入到新建空白工作区？导入完成后会自动切换到新工作区。'
          : '确认覆盖当前工作区业务数据？系统会自动创建恢复前快照，所有定时计划将暂停。',
        { title: '确认恢复备份', confirmLabel: '确认恢复', danger: true },
      )
      if (!ok) return
      setBusy(true)
      setLocalError(null)
      setMessage(null)
      setMissingCredentials([])
      try {
        const parsed = JSON.parse(restoreText) as unknown
        const data = (await call('/tp/api/backup/restore', {
          method: 'POST',
          body: JSON.stringify({ backup: parsed, confirm: confirmText, mode: restoreMode }),
        })) as {
          counts?: Record<string, number>
          snapshotName?: string
          plansPaused?: boolean
          missingCredentials?: Array<{ kind: 'environment' | 'db'; id: string; name: string }>
          newWorkspace?: { workspaceId?: string; title?: string; path?: string } | null
        }
        const restoredEntries = Object.entries((data?.counts ?? {}) as Record<string, number>)
        const rowCount = restoredEntries.reduce((sum, [, value]) => sum + (Number(value) || 0), 0)
        const snapshotTip = data?.snapshotName ? `（已自动生成恢复前快照 ${String(data.snapshotName)}）` : ''
        const pausedTip = data?.plansPaused ? '；所有定时计划已暂停，计划授权凭证已作废' : ''
        const modeTip = restoreMode === 'new_workspace' ? '；安全配置已重置为最严默认值' : ''
        const missingList: MissingCredentialItem[] = (
          Array.isArray(data?.missingCredentials) ? data.missingCredentials : []
        )
          .map((item) => ({ kind: item.kind, id: String(item.id ?? ''), name: String(item.name || item.id || '') }))
          .filter((item) => item.id.length > 0)
        const newWorkspaceId = String(data?.newWorkspace?.workspaceId ?? '').trim()
        const newWorkspaceTitle = String(data?.newWorkspace?.title || newWorkspaceId)
        const switched = Boolean(newWorkspaceId && newWorkspaceId !== currentWorkspaceId)
        const switchTip = switched ? `；已自动切换到新工作区「${newWorkspaceTitle}」` : ''
        const restoredMessage = `已恢复备份：${restoredEntries.length} 张表、${rowCount} 条记录${snapshotTip}${pausedTip}${modeTip}${switchTip}`
        if (switched) {
          queueRestoreNotice({
            workspaceId: newWorkspaceId,
            message: restoredMessage,
            missingCredentials: missingList,
            newWorkspace: true,
          })
          await activateImportedWorkspace({
            workspaceId: newWorkspaceId,
            title: newWorkspaceTitle,
            path: data?.newWorkspace?.path,
          })
        } else {
          setMessage(restoredMessage)
          setMissingCredentials(missingList)
        }
        setRestoreText('')
        setConfirmText('')
        backup.reload()
        audit.reload()
      } catch (err) {
        setLocalError(toErrorMessage(err))
      } finally {
        setBusy(false)
      }
    }

    async function revertBatch(batch: AiWriteBatchItem): Promise<void> {
      const ok = await confirmDialog(
        `确认撤销 AI 写入批次 ${batch.id}（${batch.skill} · ${batch.totalCount} 条）？仅撤销未被人工编辑且仍处于草稿态的条目，已被确认或被引用的条目会自动安全跳过。`,
        { title: 'L2 整批撤销 AI 写入', confirmLabel: '确认撤销', danger: true },
      )
      if (!ok) return
      setRevertingBatchId(batch.id)
      setLocalError(null)
      try {
        const cred = (await call('/tp/api/credentials/issue', {
          method: 'POST',
          body: JSON.stringify({ kind: 'l2_onetime', action: 'ai_batch_revert', targetId: batch.id }),
        })) as { credential?: { id: string } }
        const res = (await call(`/tp/api/ai-batches/${encodeURIComponent(batch.id)}/revert`, {
          method: 'POST',
          body: JSON.stringify({ credentialId: cred.credential?.id }),
        })) as { revertedCount?: number; skippedCount?: number }
        setMessage(`批次 ${batch.id} 已处理：撤销 ${res.revertedCount ?? 0} 条，安全跳过 ${res.skippedCount ?? 0} 条。`)
        aiBatches.reload()
        audit.reload()
        backup.reload()
      } catch (err) {
        setLocalError(toErrorMessage(err))
      } finally {
        setRevertingBatchId(null)
      }
    }

    const batchItems = aiBatches.data?.items ?? []
    const auditItems = audit.data?.items ?? []
    const auditKw = auditQuery.trim().toLowerCase()
    const filteredAudit = auditItems.filter((item) => {
      if (auditActor && (item.actor ?? 'human') !== auditActor) return false
      if (
        auditKw &&
        ![item.action, item.target, item.detail, item.batchId ?? ''].join(' ').toLowerCase().includes(auditKw)
      )
        return false
      return true
    })
    const pagedAudit = usePaged(filteredAudit)
    const disabled =
      busy ||
      restoreText.trim() === '' ||
      confirmText !== 'RESTORE' ||
      (restorePreview !== null && !restorePreview.valid)

    return h(
      'div',
      { className: 'tp-stack' },
      h(ErrorBanner, { error: backup.error ?? localError }),
      message
        ? h(
            'div',
            { className: 'tp-callout tp-callout-success', role: 'status' },
            h('span', null, message),
            h('button', { type: 'button', className: 'tp-btn tp-btn-sm', onClick: () => setMessage(null) }, '知道了'),
          )
        : null,
      h(
        'div',
        { className: 'tp-toolbar tp-toolbar-spread' },
        h(Seg, {
          value: activeTab,
          items: [
            { value: 'backup', label: '数据与备份' },
            { value: 'batches', label: `AI 写入批次（${batchItems.length}）` },
            { value: 'audit', label: `审计日志（${auditItems.length}）` },
          ],
          onChange: (v: string) => setActiveTab(v as 'backup' | 'batches' | 'audit'),
        }),
        h(
          Button,
          {
            size: 'sm',
            onClick: () => {
              backup.reload()
              aiBatches.reload()
              audit.reload()
            },
          },
          '刷新',
        ),
      ),

      activeTab === 'backup'
        ? h(
            'div',
            { className: 'tp-stack' },
            h(
              'div',
              { className: 'tp-panel' },
              h(
                'div',
                { className: 'tp-panel-head' },
                h('h3', null, `项目设置与数据（${names.length} 张表 / ${total} 条记录）`),
                h('span', { className: 'tp-hint' }, `生成时间 ${backup.data ? nowText(backup.data.exportedAt) : '—'}`),
              ),
              h(
                'div',
                { className: 'tp-row tp-flex-wrap tp-gap-2', style: { padding: '14px 18px 12px' } },
                h(
                  'button',
                  { type: 'button', className: 'tp-btn tp-btn-primary', onClick: download, disabled: !backup.data },
                  '导出备份 JSON',
                ),
                h(
                  'button',
                  {
                    type: 'button',
                    className: 'tp-btn',
                    onClick: () => {
                      void exportAssets()
                    },
                    disabled: busy,
                  },
                  '导出资产 YAML',
                ),
                h(
                  'button',
                  {
                    type: 'button',
                    className: 'tp-btn',
                    onClick: () => {
                      void sanitizeTraces()
                    },
                    disabled: busy,
                  },
                  '脱敏历史 trace',
                ),
              ),
              h(
                'div',
                { className: 'tp-hint tp-px-4 tp-pb-3' },
                '导出文件仅含资产，不含原始凭据：接口请求头/请求体、节点流请求与环境变量中的敏感字段会替换为「***」。掩码不可还原，导出文件不能直接用于带鉴权的导入或回放，请在重新登记凭据后再执行。',
              ),
              h(
                'div',
                { className: 'tp-stack', style: { padding: '0 18px 16px' } },
                h(
                  'label',
                  { className: 'tp-check-inline' },
                  h('input', {
                    type: 'checkbox',
                    checked: hideEmptyTables,
                    onChange: (e: React.ChangeEvent<HTMLInputElement>) => setHideEmptyTables(e.target.checked),
                  }),
                  h('span', null, '隐藏 0 条记录空表'),
                ),
                visibleTableNames.length === 0
                  ? h(Empty, { text: '当前无非空数据表。' })
                  : h(
                      TableFrame,
                      {
                        className: 'tp-table',
                        tableId: 'settings-data-tables',
                        narrowMode: 'table',
                        sort: tableSort,
                        onSortChange: (next: SortState | null) => {
                          setTableSort(next)
                          pagedTableNames.setPage(1)
                        },
                        columns: [
                          {
                            label: '数据表',
                            width: '40%',
                            align: 'left',
                            narrow: 'primary',
                            sortable: true,
                            sortKey: 'name',
                          },
                          {
                            label: '内部键',
                            width: '40%',
                            align: 'left',
                            narrow: 'secondary',
                            sortable: true,
                            sortKey: 'key',
                          },
                          {
                            label: '记录数',
                            width: '20%',
                            align: 'right',
                            compact: true,
                            narrow: 'secondary',
                            sortable: true,
                            sortKey: 'count',
                          },
                        ],
                      },
                      h(
                        'tbody',
                        null,
                        pagedTableNames.items.map((name) =>
                          h(
                            'tr',
                            { key: name },
                            h('td', null, TABLE_DISPLAY_NAMES[name.toLowerCase()] ?? name),
                            h('td', { className: 'tp-mono tp-hint' }, name),
                            h('td', { className: 'tp-mono' }, String(Object.keys(tables[name] ?? {}).length)),
                          ),
                        ),
                      ),
                    ),
                h(Pager, {
                  page: pagedTableNames.page,
                  total: visibleTableNames.length,
                  onPage: pagedTableNames.setPage,
                }),
              ),
            ),
            h(
              'div',
              { className: 'tp-panel' },
              h(
                'div',
                { className: 'tp-panel-head' },
                h('h3', null, '恢复备份'),
                h('span', { className: 'tp-hint' }, '恢复前会自动创建本地快照；支持直接选择 .json 备份文件'),
              ),
              h(
                'div',
                { className: 'tp-flex-col tp-px-4 tp-py-3 tp-gap-3' },
                h('input', {
                  ref: backupFileRef,
                  type: 'file',
                  accept: '.json,application/json',
                  className: 'tp-hidden',
                  onChange: (e: React.ChangeEvent<HTMLInputElement>) => {
                    const f = e.target.files?.[0]
                    e.target.value = ''
                    if (f) void pickBackupFile(f)
                  },
                }),
                h(
                  'div',
                  { className: 'tp-row tp-gap-2 tp-items-center' },
                  h(Button, { size: 'sm', onClick: () => backupFileRef.current?.click() }, '选择备份文件 (.json)'),
                  restoreText.trim()
                    ? h(Button, { size: 'sm', onClick: () => setRestoreText('') }, '清空已填内容')
                    : null,
                ),
                h(
                  Field,
                  { label: '备份 JSON' },
                  h('textarea', {
                    className: 'tp-input',
                    rows: 5,
                    value: restoreText,
                    onChange: (event: React.ChangeEvent<HTMLTextAreaElement>) => setRestoreText(event.target.value),
                    placeholder: '点击上方「选择备份文件 (.json)」，或直接粘贴导出得到的 JSON 内容…',
                  }),
                ),
                restorePreview
                  ? restorePreview.valid
                    ? h(
                        'div',
                        { className: 'tp-callout tp-callout-info' },
                        h(
                          'span',
                          null,
                          `已解析备份：${restorePreview.tables} 张表、共 ${restorePreview.records} 条记录${restorePreview.exportedAt ? `（导出于 ${nowText(restorePreview.exportedAt)}）` : ''}。`,
                        ),
                      )
                    : h('div', { className: 'tp-callout tp-callout-danger' }, h('span', null, restorePreview.error))
                  : null,
                h(
                  Field,
                  { label: '恢复方式' },
                  h(
                    'div',
                    { className: 'tp-clar-option-list', role: 'radiogroup', 'aria-label': '恢复方式' },
                    [
                      {
                        value: 'overwrite' as const,
                        label: '覆盖当前工作区（保留当前安全配置）',
                        desc: '覆盖当前业务数据；白名单、脱敏与 AI 外发开关保留，历史审计日志合并。',
                      },
                      {
                        value: 'new_workspace' as const,
                        label: '导入到新建空白工作区（重置安全配置）',
                        desc: '新建独立空白工作区并导入备份，完成后自动切换并重置安全配置为最严默认值。',
                      },
                    ].map((opt) => {
                      const selected = restoreMode === opt.value
                      return h(
                        'button',
                        {
                          key: opt.value,
                          type: 'button',
                          role: 'radio',
                          'aria-checked': selected,
                          className: `tp-clar-option${selected ? ' tp-clar-option-selected' : ''}`,
                          onClick: () => setRestoreMode(opt.value),
                        },
                        h(
                          'span',
                          { className: 'tp-clar-option-radio', 'aria-hidden': 'true' },
                          selected ? h('span', { className: 'tp-clar-option-radio-dot' }) : null,
                        ),
                        h(
                          'span',
                          { className: 'tp-clar-option-body' },
                          h('span', { className: 'tp-clar-option-label' }, opt.label),
                          h('span', { className: 'tp-clar-option-desc' }, opt.desc),
                        ),
                      )
                    }),
                  ),
                ),
                h(
                  'div',
                  { className: 'tp-row tp-items-end tp-gap-2 tp-flex-wrap' },
                  h(
                    Field,
                    { label: '确认口令' },
                    h('input', {
                      className: 'tp-input',
                      value: confirmText,
                      onChange: (event: React.ChangeEvent<HTMLInputElement>) => setConfirmText(event.target.value),
                      placeholder: '输入 RESTORE',
                    }),
                  ),
                  h(
                    'button',
                    {
                      type: 'button',
                      className: 'tp-btn tp-btn-danger',
                      onClick: () => {
                        void restore()
                      },
                      disabled,
                      title: busy
                        ? undefined
                        : restoreText.trim() === ''
                          ? '请先选择或粘贴备份 JSON'
                          : confirmText !== 'RESTORE'
                            ? '请输入确认口令 RESTORE'
                            : undefined,
                    },
                    busy ? '恢复中…' : '恢复备份',
                  ),
                ),
                missingCredentials.length > 0
                  ? h(
                      'div',
                      {
                        className: 'tp-summary tp-summary-warn',
                        role: 'status',
                        'data-testid': 'tp-missing-credentials',
                      },
                      h(
                        'div',
                        { className: 'tp-summary-head' },
                        h(
                          'div',
                          { className: 'tp-summary-heading' },
                          h(
                            'span',
                            { className: 'tp-summary-title' },
                            `恢复完成，有 ${missingCredentials.length} 项凭据待补填`,
                          ),
                          h(
                            'span',
                            { className: 'tp-summary-sub' },
                            '备份不包含密钥，逐条点击右侧按钮可直达对应配置页补填。',
                          ),
                        ),
                      ),
                      h(
                        'ul',
                        { className: 'tp-cred-list' },
                        missingCredentials.map((item) => {
                          const isEnv = item.kind === 'environment'
                          const moduleId = isEnv ? 'api' : 'db'
                          const pageId = isEnv ? 'environments' : 'connections'
                          const actionLabel = isEnv ? '去修复' : '去配置'
                          const kindLabel = isEnv ? '环境' : '数据库'
                          const displayName = item.name || item.id
                          return h(
                            'li',
                            {
                              key: `${item.kind}:${item.id}`,
                              className: 'tp-cred-item',
                              'data-credential-kind': item.kind,
                              'data-credential-id': item.id,
                            },
                            h(
                              'div',
                              { className: 'tp-cred-main' },
                              h('span', { className: 'tp-cred-kind' }, kindLabel),
                              h('span', { className: 'tp-cred-name', title: displayName }, displayName),
                              h('span', { className: 'tp-cred-id tp-mono' }, `（${item.id}）`),
                            ),
                            h(
                              'button',
                              {
                                type: 'button',
                                className: 'tp-btn tp-btn-sm tp-btn-primary tp-cred-action',
                                'data-testid': `tp-credential-fix-${item.kind}-${item.id}`,
                                onClick: () => navigateWorkbench(moduleId, pageId),
                              },
                              actionLabel,
                            ),
                          )
                        }),
                      ),
                      h(QuickLinks, {
                        hint: '批量入口：',
                        links: [
                          { label: '接口测试环境列表', moduleId: 'api', pageId: 'environments' },
                          { label: '数据库连接列表', moduleId: 'db', pageId: 'connections' },
                        ],
                      }),
                    )
                  : null,
              ),
            ),
          )
        : null,

      activeTab === 'batches'
        ? h(
            'div',
            { className: 'tp-panel' },
            h(
              'div',
              { className: 'tp-panel-head' },
              h('h3', null, `AI 写入批次（${batchItems.length}）`),
              h('span', { className: 'tp-hint' }, '支持界面 L2 整批/部分撤销，已人工编辑或被引用的条目自动跳过'),
            ),
            batchItems.length === 0
              ? h(Empty, {
                  text: '暂无 AI 写入批次记录',
                  hint: '在测试模式由 AI 批量写入测试资产后，批次记录将在此汇总并支持一键撤销。',
                })
              : h(
                  TableFrame,
                  {
                    className: 'tp-table',
                    tableId: 'settings-data-batches',
                    columns: [
                      { label: '批次编号', width: '16%', align: 'left', compact: true, narrow: 'secondary' },
                      { label: '技能 / 对象', width: '24%', align: 'left', narrow: 'primary' },
                      { label: '条数', width: '8%', align: 'right', compact: true, narrow: 'secondary' },
                      { label: '状态', width: '14%', align: 'center', compact: true, narrow: 'badge' },
                      {
                        label: '创建时间',
                        width: '20%',
                        align: 'right',
                        optional: true,
                        compact: true,
                        narrow: 'hidden',
                      },
                      { label: '操作', width: '18%', align: 'center', compact: true },
                    ],
                  },
                  h(
                    'tbody',
                    null,
                    batchItems.map((b) =>
                      h(
                        'tr',
                        { key: b.id },
                        h('td', { className: 'tp-mono' }, b.id),
                        h(
                          'td',
                          null,
                          h('div', null, b.skill),
                          h('div', { className: 'tp-hint tp-mono' }, b.objectType),
                        ),
                        h('td', { className: 'tp-mono' }, String(b.totalCount)),
                        h(
                          'td',
                          null,
                          h(Badge, {
                            status:
                              b.status === 'reverted'
                                ? 'deprecated'
                                : b.status === 'partial_reverted'
                                  ? 'draft'
                                  : 'confirmed',
                          }),
                          b.skippedItems && b.skippedItems.length > 0
                            ? h('div', { className: 'tp-hint' }, `已跳过 ${b.skippedItems.length} 条`)
                            : null,
                        ),
                        h(
                          'td',
                          { className: 'tp-hint' },
                          formatDate(b.createdAt, { withTime: true, withSeconds: true }),
                        ),
                        h(
                          'td',
                          null,
                          b.status === 'reverted'
                            ? h('span', { className: 'tp-hint' }, '已撤销')
                            : h(
                                'button',
                                {
                                  type: 'button',
                                  className: 'tp-btn tp-btn-sm tp-btn-danger',
                                  disabled: revertingBatchId !== null,
                                  onClick: () => {
                                    void revertBatch(b)
                                  },
                                },
                                revertingBatchId === b.id ? '撤销中…' : 'L2 撤销批次',
                              ),
                        ),
                      ),
                    ),
                  ),
                ),
          )
        : null,

      activeTab === 'audit'
        ? h(
            'div',
            { className: 'tp-panel' },
            h(
              'div',
              { className: 'tp-panel-head' },
              h(
                'h3',
                null,
                `审计日志（${filteredAudit.length}${filteredAudit.length !== auditItems.length ? ` / ${auditItems.length}` : ''}）`,
              ),
            ),
            h(
              FilterBar,
              {
                activeCount: [auditQuery.trim(), auditActor].filter(Boolean).length,
                onReset: () => {
                  setAuditQuery('')
                  setAuditActor('')
                },
              },
              h('input', {
                className: 'tp-input tp-filter-search',
                value: auditQuery,
                placeholder: '搜索操作、对象、批次号或说明…',
                'aria-label': '搜索审计日志',
                onChange: (e: React.ChangeEvent<HTMLInputElement>) => setAuditQuery(e.target.value),
              }),
              h(
                Select,
                {
                  className: 'tp-select',
                  value: auditActor,
                  'aria-label': '按操作来源筛选',
                  onChange: (e: React.ChangeEvent<HTMLSelectElement>) => setAuditActor(e.target.value),
                },
                h('option', { value: '' }, '全部来源'),
                h('option', { value: 'human' }, '人工操作'),
                h('option', { value: 'ai' }, 'AI 工具写入'),
              ),
            ),
            filteredAudit.length > 0
              ? h(
                  TableFrame,
                  {
                    className: 'tp-table',
                    tableId: 'settings-data-audit',
                    columns: [
                      {
                        label: '时间',
                        width: '18%',
                        align: 'right',
                        compact: true,
                        optional: true,
                        narrow: 'secondary',
                      },
                      { label: '来源', width: '10%', align: 'center', compact: true, narrow: 'badge' },
                      { label: '操作', width: '22%', align: 'left', compact: true, narrow: 'primary' },
                      { label: '对象', width: '20%', align: 'left', narrow: 'secondary' },
                      { label: '说明', width: '30%', align: 'left', narrow: 'hidden' },
                    ],
                  },
                  h(
                    'tbody',
                    null,
                    pagedAudit.items.map((item) =>
                      h(
                        'tr',
                        { key: item.id },
                        h(
                          'td',
                          { className: 'tp-hint tp-nowrap' },
                          formatDate(item.at, { withTime: true, withSeconds: true }),
                        ),
                        h(
                          'td',
                          null,
                          h(
                            'span',
                            { className: item.actor === 'ai' ? 'tp-pill tp-pill-amber' : 'tp-pill tp-pill-gray' },
                            item.actor === 'ai' ? 'AI' : '人工',
                          ),
                        ),
                        h('td', { className: 'tp-mono' }, item.action),
                        h('td', { className: 'tp-mono' }, item.target),
                        h(
                          'td',
                          null,
                          item.detail || '—',
                          item.batchId
                            ? h('span', { className: 'tp-hint tp-mono tp-ml-1' }, `[${item.batchId}]`)
                            : null,
                        ),
                      ),
                    ),
                  ),
                )
              : h(Empty, { text: '暂无匹配的审计记录。' }),
            filteredAudit.length > 0
              ? h(Pager, { page: pagedAudit.page, total: filteredAudit.length, onPage: pagedAudit.setPage })
              : null,
          )
        : null,
    )
  }

  /* ---------- 数据库配置：SQLite / MySQL / PostgreSQL 只读客户端 ---------- */

  /** 经验沉淀（EXP-###，项目知识库）：支持新建/查看/编辑/删除、标签筛选、复制与分页。 */
  function ExperiencePage(): JSX.Element {
    const list = useLoad<{ items: ExperienceItem[] }>(() => call('/tp/api/experiences?limit=200'), [])
    const [query, setQuery] = useState('')
    const [tagFilter, setTagFilter] = useState('')
    const [createOpen, setCreateOpen] = useState(false)
    const [detailId, setDetailId] = useState<string | null>(null)
    const [editMode, setEditMode] = useState(false)
    const [title, setTitle] = useState('')
    const [content, setContent] = useState('')
    const [tags, setTags] = useState<string[]>([])
    const [editTitle, setEditTitle] = useState('')
    const [editContent, setEditContent] = useState('')
    const [editTags, setEditTags] = useState<string[]>([])
    const [busy, setBusy] = useState(false)
    const [error, setError] = useState<string | null>(null)
    const [notice, setNotice] = useState<string | null>(null)
    useEffect(() => {
      if (notice) showToast.success(notice)
    }, [notice])

    const items = list.data?.items ?? []
    const allTags = Array.from(new Set(items.flatMap((item) => item.tags ?? []))).sort()

    const openDetail = (item: ExperienceItem, startEdit = false): void => {
      setDetailId(item.id)
      setEditTitle(item.title)
      setEditContent(item.content ?? '')
      setEditTags([...(item.tags ?? [])])
      setEditMode(startEdit)
      setError(null)
    }

    const submitCreate = async (event: React.FormEvent): Promise<void> => {
      event.preventDefault()
      if (!title.trim()) return
      setBusy(true)
      setError(null)
      try {
        await call('/tp/api/experiences', {
          method: 'POST',
          body: JSON.stringify({ title: title.trim(), content: content.trim(), tags }),
        })
        setTitle('')
        setContent('')
        setTags([])
        setCreateOpen(false)
        setNotice('已新建经验沉淀')
        list.reload()
      } catch (err) {
        setError(toErrorMessage(err))
      } finally {
        setBusy(false)
      }
    }

    const submitEdit = async (event: React.FormEvent): Promise<void> => {
      event.preventDefault()
      if (!detailId || !editTitle.trim()) return
      setBusy(true)
      setError(null)
      try {
        await call(`/tp/api/experiences/${encodeURIComponent(detailId)}`, {
          method: 'PATCH',
          body: JSON.stringify({ title: editTitle.trim(), content: editContent.trim(), tags: editTags }),
        })
        setEditMode(false)
        setNotice(`已更新经验 ${detailId}`)
        list.reload()
      } catch (err) {
        setError(toErrorMessage(err))
      } finally {
        setBusy(false)
      }
    }

    const remove = async (id: string): Promise<void> => {
      try {
        await call(`/tp/api/experiences/${id}`, { method: 'DELETE' })
        if (detailId === id) {
          setDetailId(null)
          setEditMode(false)
        }
        setNotice(`已删除经验 ${id}`)
        list.reload()
      } catch (err) {
        setError(toErrorMessage(err))
      }
    }

    const kw = query.trim().toLowerCase()
    const visible = items.filter((item) => {
      if (tagFilter && !(item.tags ?? []).includes(tagFilter)) return false
      if (kw && ![item.id, item.title, item.content, ...(item.tags ?? [])].join(' ').toLowerCase().includes(kw))
        return false
      return true
    })
    const pagedExp = usePaged(visible)
    const detailItem = detailId ? (items.find((item) => item.id === detailId) ?? null) : null
    const activeFilterCount = [query.trim(), tagFilter].filter(Boolean).length

    return h(
      'div',
      { className: 'tp-stack' },
      h(ErrorBanner, { error: list.error ?? error }),
      notice
        ? h(
            'div',
            { className: 'tp-callout tp-callout-success', role: 'status' },
            h('span', null, notice),
            h('button', { type: 'button', className: 'tp-btn tp-btn-sm', onClick: () => setNotice(null) }, '知道了'),
          )
        : null,
      h(
        'div',
        { className: 'tp-panel' },
        h(
          'div',
          { className: 'tp-panel-head' },
          h('h3', null, `经验沉淀（${visible.length}${visible.length !== items.length ? ` / ${items.length}` : ''}）`),
          h(
            Button,
            {
              variant: 'primary',
              onClick: () => {
                setError(null)
                setCreateOpen(true)
              },
            },
            '新建经验',
          ),
        ),
        h(
          FilterBar,
          {
            activeCount: activeFilterCount,
            onReset: () => {
              setQuery('')
              setTagFilter('')
            },
          },
          h('input', {
            className: 'tp-input tp-filter-search',
            value: query,
            placeholder: '搜索编号、标题、标签或正文…',
            'aria-label': '搜索经验沉淀',
            onChange: (event: React.ChangeEvent<HTMLInputElement>) => setQuery(event.target.value),
          }),
          allTags.length > 0
            ? h(
                Select,
                {
                  className: 'tp-select',
                  value: tagFilter,
                  'aria-label': '按标签筛选',
                  onChange: (e: React.ChangeEvent<HTMLSelectElement>) => setTagFilter(e.target.value),
                },
                h('option', { value: '' }, '全部标签'),
                ...allTags.map((tag) => h('option', { key: tag, value: tag }, tag)),
              )
            : null,
        ),
        items.length === 0
          ? h(Empty, {
              text: '暂无经验沉淀',
              hint: '沉淀排障与测试经验，供 AI 会话与团队复用。',
              action: h(Button, { onClick: () => setCreateOpen(true) }, '新建经验'),
            })
          : visible.length === 0
            ? h(Empty, {
                text: '暂无匹配的经验条目',
                hint: '请调整搜索词或标签筛选。',
                action: h(
                  Button,
                  {
                    onClick: () => {
                      setQuery('')
                      setTagFilter('')
                    },
                  },
                  '清除筛选',
                ),
              })
            : h(
                'div',
                { className: 'tp-stack tp-gap-2', style: { padding: '0 16px 16px' } },
                pagedExp.items.map((item) =>
                  h(
                    'div',
                    { key: item.id, className: 'tp-exp-card' },
                    h(
                      'div',
                      { className: 'tp-exp-card-head' },
                      h(
                        'button',
                        { type: 'button', className: 'tp-exp-card-title', onClick: () => openDetail(item) },
                        h('span', { className: 'tp-mono tp-text-muted tp-fw-500', style: { marginRight: 8 } }, item.id),
                        item.title,
                      ),
                      h(RowActions, {
                        direct: [
                          { label: '查看', onClick: () => openDetail(item) },
                          { label: '编辑', onClick: () => openDetail(item, true) },
                        ],
                        overflow: [
                          {
                            label: '复制正文',
                            onClick: () => {
                              void copyText(item.content || item.title).then(() => setNotice(`已复制 ${item.id} 正文`))
                            },
                          },
                          {
                            label: '删除',
                            danger: true,
                            onClick: () => {
                              void confirmDialog(`删除经验 ${item.id}？删除后不可恢复。`, {
                                title: '删除经验沉淀',
                                confirmLabel: '确认删除',
                                danger: true,
                              }).then((ok) => {
                                if (ok) void remove(item.id)
                              })
                            },
                          },
                        ],
                      }),
                    ),
                    item.tags.length > 0
                      ? h(
                          'div',
                          { className: 'tp-row tp-gap-1 tp-flex-wrap' },
                          item.tags.map((tag) =>
                            h(
                              'button',
                              {
                                key: tag,
                                type: 'button',
                                className: 'tp-tag tp-cursor-pointer',
                                style: { border: tagFilter === tag ? '1px solid var(--tp-fill-primary)' : undefined },
                                onClick: () => setTagFilter((prev) => (prev === tag ? '' : tag)),
                              },
                              tag,
                            ),
                          ),
                        )
                      : null,
                    item.content
                      ? h(
                          'div',
                          { className: 'tp-clamp-3 tp-hint', style: { lineHeight: 1.6 } },
                          markdownToPlainText(item.content),
                        )
                      : null,
                    h(
                      'div',
                      { className: 'tp-row tp-gap-3 tp-text-sm tp-text-muted' },
                      h('span', null, '更新于 ' + nowText(item.meta.updatedAt)),
                      typeof item.citeCount === 'number' && item.citeCount > 0
                        ? h('span', null, `已引用 ${item.citeCount} 次`)
                        : null,
                    ),
                  ),
                ),
              ),
        visible.length > 0 ? h(Pager, { page: pagedExp.page, total: visible.length, onPage: pagedExp.setPage }) : null,
      ),
      createOpen
        ? h(
            Drawer,
            {
              title: '新建经验沉淀',
              subtitle: '沉淀测试方法、环境踩坑或接口编排经验，供团队与 AI 会话检索。',
              wide: true,
              dirty: Boolean(title.trim() || content.trim() || tags.length > 0),
              onClose: () => setCreateOpen(false),
              footer: h(
                'div',
                { className: 'tp-drawer-foot-split' },
                h(Button, { disabled: busy, onClick: () => setCreateOpen(false) }, '取消'),
                h(
                  'button',
                  { type: 'submit', form: 'tp-exp-create-form', className: 'tp-btn tp-btn-primary', disabled: busy },
                  busy ? '保存中…' : '保存经验',
                ),
              ),
            },
            h(ErrorBanner, { error }),
            h(
              'form',
              { id: 'tp-exp-create-form', className: 'tp-stack', onSubmit: submitCreate },
              h(
                Field,
                { label: '标题' },
                h('input', {
                  className: 'tp-input',
                  value: title,
                  required: true,
                  placeholder: '例如：Petstore v3 接口 path 需带 /api/v3 前缀',
                  onChange: (event: React.ChangeEvent<HTMLInputElement>) => setTitle(event.target.value),
                }),
              ),
              h(
                Field,
                { label: '标签' },
                h(TagInput, {
                  value: tags,
                  onChange: setTags,
                  allowComma: true,
                  placeholder: '输入标签后回车（如 接口编排 / 节点流）',
                }),
              ),
              h(
                Field,
                { label: '内容' },
                h('textarea', {
                  className: 'tp-input',
                  rows: 10,
                  value: content,
                  placeholder: '记录背景、根因、实测结论或注意事项…',
                  onChange: (event: React.ChangeEvent<HTMLTextAreaElement>) => setContent(event.target.value),
                }),
              ),
            ),
          )
        : null,
      detailItem
        ? h(
            Drawer,
            {
              title: editMode ? `编辑经验 · ${detailItem.id}` : detailItem.title,
              subtitle: `${detailItem.id} · 更新于 ${nowText(detailItem.meta.updatedAt)}${typeof detailItem.citeCount === 'number' && detailItem.citeCount > 0 ? ` · 已引用 ${detailItem.citeCount} 次` : ''}`,
              wide: true,
              backdropDismiss: !editMode,
              dirty:
                editMode &&
                (editTitle !== detailItem.title ||
                  editContent !== (detailItem.content ?? '') ||
                  editTags.join(',') !== (detailItem.tags ?? []).join(',')),
              onClose: () => {
                setDetailId(null)
                setEditMode(false)
              },
              footer: editMode
                ? h(
                    'div',
                    { className: 'tp-drawer-foot-split' },
                    h(Button, { disabled: busy, onClick: () => setEditMode(false) }, '取消'),
                    h(
                      'button',
                      { type: 'submit', form: 'tp-exp-edit-form', className: 'tp-btn tp-btn-primary', disabled: busy },
                      busy ? '保存中…' : '保存修改',
                    ),
                  )
                : h(
                    'div',
                    { className: 'tp-drawer-foot-split' },
                    h(
                      'div',
                      { className: 'tp-drawer-foot-group' },
                      h(Button, { size: 'sm', onClick: () => setEditMode(true) }, '编辑'),
                      h(
                        Button,
                        {
                          size: 'sm',
                          onClick: () => {
                            void copyText(detailItem.content || detailItem.title).then(() =>
                              setNotice(`已复制 ${detailItem.id} 正文`),
                            )
                          },
                        },
                        '复制正文',
                      ),
                      h(
                        Button,
                        {
                          size: 'sm',
                          variant: 'danger',
                          onClick: () => {
                            void confirmDialog(`删除经验 ${detailItem.id}？删除后不可恢复。`, {
                              title: '删除经验沉淀',
                              confirmLabel: '确认删除',
                              danger: true,
                            }).then((ok) => {
                              if (ok) void remove(detailItem.id)
                            })
                          },
                        },
                        '删除',
                      ),
                    ),
                    h(Button, { onClick: () => setDetailId(null) }, '关闭'),
                  ),
            },
            h(ErrorBanner, { error }),
            editMode
              ? h(
                  'form',
                  { id: 'tp-exp-edit-form', className: 'tp-stack', onSubmit: submitEdit },
                  h(
                    Field,
                    { label: '标题' },
                    h('input', {
                      className: 'tp-input',
                      value: editTitle,
                      required: true,
                      onChange: (e: React.ChangeEvent<HTMLInputElement>) => setEditTitle(e.target.value),
                    }),
                  ),
                  h(
                    Field,
                    { label: '标签' },
                    h(TagInput, { value: editTags, onChange: setEditTags, allowComma: true }),
                  ),
                  h(
                    Field,
                    { label: '内容' },
                    h('textarea', {
                      className: 'tp-input',
                      rows: 12,
                      value: editContent,
                      onChange: (e: React.ChangeEvent<HTMLTextAreaElement>) => setEditContent(e.target.value),
                    }),
                  ),
                )
              : h(
                  'div',
                  { className: 'tp-stack' },
                  detailItem.tags.length > 0
                    ? h(
                        DrawerSection,
                        { title: '标签' },
                        h(
                          'div',
                          { className: 'tp-row tp-gap-1 tp-flex-wrap' },
                          detailItem.tags.map((tag) => h('span', { key: tag, className: 'tp-tag' }, tag)),
                        ),
                      )
                    : null,
                  h(
                    DrawerSection,
                    { title: '经验正文' },
                    detailItem.content
                      ? renderMarkdown(h, detailItem.content ?? '')
                      : h('div', { className: 'tp-hint' }, '暂无正文内容'),
                  ),
                ),
          )
        : null,
    )
  }

  /** 需求覆盖（只读派生）：文档/规则/测试点/用例的覆盖口径。 */

  return { SettingsDataPage, ExperiencePage }
}
