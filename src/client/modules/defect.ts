/**
 * 缺陷管理模块：缺陷列表、看板视图、详情抽屉与状态/严重级徽标。
 */
import type React from 'react'
import type { DefectModuleKit } from '../kit.js'
import type { SortState } from '../table.js'
import { createDefectDrawer } from './defect/drawer.js'
import { createDefectBoard } from './defect/board.js'
import { createDefectFormDrawers } from './defect/forms.js'
import { toErrorMessage } from '../../shared/utils.js'

import type { DefectStatus } from '../../shared/entities.js'
export type { DefectStatus }

export interface DefectRecord {
  id: string
  projectId: string
  title: string
  description: string
  severity: string
  status: DefectStatus
  assignee: string | null
  runId: string | null
  caseId: string | null
  interfaceId: string | null
  expected: string
  actual: string
  steps: string[]
  evidencePaths: string[]
  similarSignature?: string
  reproduceCount?: number
  retestRunIds?: string[]
  milestone?: string
  reopenCount?: number
  externalSource?: 'github'
  externalRepo?: string
  externalId?: string
  externalUrl?: string
  externalState?: 'open' | 'closed'
  lastSyncedAt?: string
  createdAt: string
  updatedAt: string
}

/** 缺陷状态中文文案：缺陷列表、看板、运行详情与回归清单共用同一映射。 */
export const DEFECT_STATUS_LABEL: Record<DefectStatus, string> = {
  draft: '草稿',
  open: '待处理',
  in_progress: '处理中',
  resolved: '已解决',
  closed: '已关闭',
  rejected: '已拒绝',
  duplicate: '重复',
  cannot_reproduce: '无法复现',
}

/** KPI 与状态筛选共用同一份状态清单，状态机新增状态时自动跟随。 */
const DEFECT_STATUS_ORDER = Object.keys(DEFECT_STATUS_LABEL) as DefectStatus[]

/** 缺陷严重级中文文案：列表、看板与回归清单共用同一映射。 */
export const DEFECT_SEVERITY_LABEL: Record<string, string> = {
  blocker: '阻断',
  critical: '严重',
  normal: '一般',
  minor: '轻微',
}

export function createDefectModule(kit: DefectModuleKit) {
  const {
    h,
    useState,
    call,
    useLoad,
    usePageMemory,
    nowText,
    downloadFile,
    StatCard,
    Button,
    RowActions,
    Select,
    Seg,
    confirmDialog,
    showToast,
    ErrorBanner,
    Empty,
    RunDrawer,
    TableFrame,
    FilterBar,
    BatchBar,
    Pager,
    usePaged,
  } = kit

  const DEFECT_STATUS_LABEL_EXT: Record<string, string> = {
    draft: '草稿',
    open: '待处理',
    in_progress: '处理中',
    resolved: '已解决',
    closed: '已关闭',
    rejected: '已拒绝',
    duplicate: '重复',
    cannot_reproduce: '无法复现',
  }
  const DEFECT_STATUS_CLASS: Record<DefectStatus, string> = {
    draft: 'tp-defect-status-closed',
    open: 'tp-defect-status-open',
    in_progress: 'tp-defect-status-in_progress',
    resolved: 'tp-defect-status-resolved',
    closed: 'tp-defect-status-closed',
    rejected: 'tp-defect-status-closed',
    duplicate: 'tp-defect-status-closed',
    cannot_reproduce: 'tp-defect-status-open',
  }

  interface DefectAction {
    next: DefectStatus
    label: string
  }

  /** 与 host 的缺陷状态机对齐；非法流转仍由 host 返回 422 兜底。 */
  const DEFECT_ACTIONS: Record<DefectStatus, DefectAction[]> = {
    draft: [
      { next: 'open', label: '确认入库' },
      { next: 'rejected', label: '拒绝' },
      { next: 'duplicate', label: '标为重复' },
    ],
    open: [
      { next: 'in_progress', label: '开始处理' },
      { next: 'resolved', label: '标记已解决' },
      { next: 'cannot_reproduce', label: '无法复现' },
      { next: 'rejected', label: '拒绝' },
    ],
    in_progress: [
      { next: 'resolved', label: '标记已解决' },
      { next: 'cannot_reproduce', label: '无法复现' },
      { next: 'rejected', label: '拒绝' },
    ],
    resolved: [
      { next: 'closed', label: '关闭缺陷' },
      { next: 'open', label: '重新打开' },
    ],
    closed: [{ next: 'open', label: '重新打开' }],
    cannot_reproduce: [{ next: 'open', label: '重新打开' }],
    rejected: [],
    duplicate: [],
  }

  function DefectStatusBadge({ status }: { status: DefectStatus }): JSX.Element {
    return h(
      'span',
      { className: `tp-defect-status ${DEFECT_STATUS_CLASS[status] ?? 'tp-defect-status-open'}` },
      DEFECT_STATUS_LABEL_EXT[status] ?? DEFECT_STATUS_LABEL[status] ?? status,
    )
  }

  const DEFECT_SEVERITY_CLASS: Record<string, string> = {
    blocker: 'tp-sev-blocker',
    critical: 'tp-sev-critical',
    normal: 'tp-sev-normal',
    minor: 'tp-sev-minor',
  }

  function DefectSeverityBadge({ severity }: { severity: string }): JSX.Element {
    return h(
      'span',
      { className: `tp-sev ${DEFECT_SEVERITY_CLASS[severity] ?? 'tp-sev-normal'}` },
      DEFECT_SEVERITY_LABEL[severity] ?? severity,
    )
  }

  /** 缺陷管理工作台：指标 + 筛选 + 列表 + 详情抽屉 + 合法状态流转（数据来自 /tp/api/defects）。 */
  function DefectPage(): JSX.Element {
    const [statusFilter, setStatusFilter] = usePageMemory('defect:status', '')
    const [severityFilter, setSeverityFilter] = usePageMemory('defect:severity', '')
    const [assigneeFilter, setAssigneeFilter] = usePageMemory('defect:assignee', '')
    const [milestoneFilter, setMilestoneFilter] = usePageMemory('defect:milestone', '')
    const [sort, setSort] = useState<SortState | null>(null)
    const [view, setView] = usePageMemory<'list' | 'board'>('defect:view', 'list')
    const [query, setQuery] = usePageMemory('defect:query', '')
    const [selectedIds, setSelectedIds] = useState<string[]>([])
    const [selectedId, setSelectedId] = kit.useHashEntity('defect', 'defects')
    const [expandedTitleId, setExpandedTitleId] = useState<string | null>(null)
    const [openRunId, setOpenRunId] = useState<string | null>(null)
    const [creating, setCreating] = useState(false)
    const [busy, setBusy] = useState(false)
    const [error, setError] = useState<string | null>(null)
    const [editId, setEditId] = useState<string | null>(null)

    const sortParam = sort ? `&sort=${encodeURIComponent(`${sort.key}:${sort.dir}`)}` : ''
    const list = useLoad<{
      items: DefectRecord[]
      counts: { total: number; open: number; byStatus?: Record<DefectStatus, number> }
    }>(
      () =>
        call(
          `/tp/api/defects?limit=100${statusFilter ? `&status=${encodeURIComponent(statusFilter)}` : ''}${
            assigneeFilter.trim() ? `&assignee=${encodeURIComponent(assigneeFilter.trim())}` : ''
          }${sortParam}`,
        ),
      [statusFilter, assigneeFilter, sortParam],
    )
    const items = list.data?.items ?? []
    const counts = list.data?.counts ?? { total: items.length, open: 0, byStatus: undefined }
    /** 指派人候选：来自现有缺陷去重（当前无工作区成员目录），仍允许手工输入新成员。 */
    const assigneeOptions = Array.from(new Set(items.map((item) => (item.assignee ?? '').trim()).filter(Boolean))).sort(
      (a, b) => a.localeCompare(b, 'zh-Hans-CN'),
    )
    const milestoneOptions = Array.from(
      new Set(items.map((item) => (item.milestone ?? '').trim()).filter(Boolean)),
    ).sort((a, b) => a.localeCompare(b, 'zh-Hans-CN'))
    const filtered = items.filter((item) => {
      if (severityFilter && item.severity !== severityFilter) return false
      if (milestoneFilter && (item.milestone ?? '').trim() !== milestoneFilter) return false
      if (!query.trim()) return true
      const text = `${item.id} ${item.title} ${item.description} ${item.milestone ?? ''}`.toLowerCase()
      return text.includes(query.trim().toLowerCase())
    })
    const pagedDefects = usePaged(filtered)
    const visibleIds = filtered.map((d) => d.id)
    const validSelectedIds = selectedIds.filter((id) => visibleIds.includes(id))
    const allVisibleSelected = visibleIds.length > 0 && visibleIds.every((id) => validSelectedIds.includes(id))
    const toggleDefectSelect = (id: string, checked: boolean): void => {
      setSelectedIds((prev) => (checked ? Array.from(new Set([...prev, id])) : prev.filter((x) => x !== id)))
    }
    const toggleAllDefects = (): void => {
      setSelectedIds(allVisibleSelected ? [] : visibleIds)
    }
    const clearAllFilters = (): void => {
      setQuery('')
      setStatusFilter('')
      setSeverityFilter('')
      setAssigneeFilter('')
      setMilestoneFilter('')
      setSort(null)
    }
    const batchPatchStatus = async (nextStatus: DefectStatus): Promise<void> => {
      if (validSelectedIds.length === 0) return
      setBusy(true)
      setError(null)
      try {
        const results = await Promise.allSettled(
          validSelectedIds.map((id) =>
            call(`/tp/api/defects/${encodeURIComponent(id)}`, {
              method: 'PATCH',
              body: JSON.stringify({ status: nextStatus }),
            }),
          ),
        )
        const failed = results.filter((r) => r.status === 'rejected')
        if (failed.length > 0) {
          const reason = failed[0]
          setError(
            `${failed.length} 条缺陷流转至「${DEFECT_STATUS_LABEL[nextStatus]}」失败（部分当前状态不允许直接流转）：${reason && reason.status === 'rejected' ? toErrorMessage(reason.reason) : ''}`,
          )
        }
        setSelectedIds([])
        list.reload()
      } finally {
        setBusy(false)
      }
    }
    const batchRemoveDefects = async (): Promise<void> => {
      if (validSelectedIds.length === 0) return
      const ok = await confirmDialog(`确认批量删除选中的 ${validSelectedIds.length} 条缺陷吗？删除后不可恢复。`, {
        title: '批量删除缺陷',
        confirmLabel: '确认删除',
        danger: true,
      })
      if (!ok) return
      setBusy(true)
      setError(null)
      try {
        const results = await Promise.allSettled(
          validSelectedIds.map((id) => call(`/tp/api/defects/${encodeURIComponent(id)}`, { method: 'DELETE' })),
        )
        const failed = results.filter((r) => r.status === 'rejected')
        if (failed.length > 0) setError(`${failed.length} 条缺陷删除失败`)
        else showToast.success(`已删除 ${validSelectedIds.length} 条缺陷`)
        setSelectedIds([])
        list.reload()
      } finally {
        setBusy(false)
      }
    }
    /** KPI 与列表同源：优先使用服务端按当前筛选条件返回的状态分布，避免只统计当前页/100 条。 */
    const byStatus = (status: DefectStatus): number =>
      counts.byStatus?.[status] ?? items.filter((item) => item.status === status).length
    const selected = selectedId ? (items.find((item) => item.id === selectedId) ?? null) : null

    const patchStatus = async (id: string, status: DefectStatus): Promise<void> => {
      setBusy(true)
      setError(null)
      try {
        await call(`/tp/api/defects/${encodeURIComponent(id)}`, {
          method: 'PATCH',
          body: JSON.stringify({ status }),
        })
        showToast.success(`已更新缺陷 ${id} 状态为「${DEFECT_STATUS_LABEL_EXT[status] ?? status}」`)
        list.reload()
      } catch (err) {
        setError(toErrorMessage(err))
      } finally {
        setBusy(false)
      }
    }

    const exportLedger = async (): Promise<void> => {
      setBusy(true)
      setError(null)
      try {
        const exported = (await call('/tp/api/defects/export')) as {
          filename: string
          content: string
          contentType: string
        }
        downloadFile(exported.filename, exported.content, exported.contentType || 'text/markdown; charset=utf-8')
      } catch (err) {
        setError(toErrorMessage(err))
      } finally {
        setBusy(false)
      }
    }

    const openEdit = (item: DefectRecord): void => {
      setEditId(item.id)
    }

    const removeDefect = async (item: DefectRecord): Promise<void> => {
      const confirmed = await confirmDialog(
        `确认删除缺陷「${item.title}」吗？删除后不可恢复，关联运行的缺陷关联会同步解除。`,
        {
          title: '删除缺陷',
          confirmLabel: '确认删除',
          danger: true,
        },
      )
      if (!confirmed) return
      setBusy(true)
      setError(null)
      try {
        await call(`/tp/api/defects/${encodeURIComponent(item.id)}`, { method: 'DELETE' })
        if (selectedId === item.id) setSelectedId(null)
        if (editId === item.id) setEditId(null)
        showToast.success(`已删除缺陷 ${item.id}`)
        list.reload()
      } catch (err) {
        setError(toErrorMessage(err))
      } finally {
        setBusy(false)
      }
    }

    const editItem = editId ? (items.find((item) => item.id === editId) ?? null) : null

    return h(
      'div',
      { className: 'tp-stack' },
      h(ErrorBanner, { error: list.error ?? error }),
      selectedId && list.data !== null && !selected
        ? h(
            'div',
            { className: 'tp-alert-bar', role: 'alert' },
            `缺陷 ${selectedId} 不存在或已被删除，当前链接已失效，请返回缺陷列表重新选择。`,
          )
        : null,
      h(
        'datalist',
        { id: 'tp-defect-assignees' },
        assigneeOptions.map((name) => h('option', { key: name, value: name })),
      ),
      h(
        'datalist',
        { id: 'tp-defect-milestones' },
        milestoneOptions.map((name) => h('option', { key: name, value: name })),
      ),
      h(
        'div',
        { className: 'tp-kpis tp-kpis-5' },
        h(StatCard, { label: '缺陷总数', value: counts.total }),
        ...(['open', 'in_progress', 'resolved', 'closed'] as DefectStatus[]).map((status) =>
          h(StatCard, { key: status, label: DEFECT_STATUS_LABEL[status], value: byStatus(status) }),
        ),
      ),
      (() => {
        const secondaryStatuses: DefectStatus[] = ['draft', 'rejected', 'duplicate', 'cannot_reproduce']
        const secondaryTotal = secondaryStatuses.reduce((sum, st) => sum + byStatus(st), 0)
        const reopenedItems = items.filter((d) => (d.reopenCount ?? 0) > 0)
        const openBlocking = items.filter(
          (d) =>
            !['closed', 'resolved', 'rejected', 'duplicate'].includes(d.status) &&
            (d.severity === 'blocker' || d.severity === 'critical'),
        )
        return h(
          'div',
          { className: 'tp-surface-box tp-flex-row tp-flex-wrap tp-gap-2', 'data-testid': 'defect-quality-strip' },
          h('strong', { className: 'tp-text-base' }, '质量分布'),
          h(
            'span',
            { className: openBlocking.length > 0 ? 'tp-pill tp-pill-red' : 'tp-pill tp-pill-green' },
            `未关闭高危/阻断 ${openBlocking.length}`,
          ),
          h(
            'span',
            { className: reopenedItems.length > 0 ? 'tp-pill tp-pill-red' : 'tp-pill tp-pill-gray' },
            `反复重开 ${reopenedItems.length}`,
          ),
          milestoneOptions.length > 0
            ? h(
                'div',
                { className: 'tp-flex-row tp-gap-1 tp-flex-wrap' },
                h('span', { className: 'tp-hint tp-m-0' }, '里程碑：'),
                ...milestoneOptions.slice(0, 6).map((ms) => {
                  const cnt = items.filter((d) => (d.milestone ?? '').trim() === ms).length
                  return h(
                    'button',
                    {
                      key: ms,
                      type: 'button',
                      className: `tp-btn tp-btn-sm${milestoneFilter === ms ? ' tp-btn-active' : ''}`,
                      onClick: () => setMilestoneFilter(milestoneFilter === ms ? '' : ms),
                    },
                    `${ms}（${cnt}）`,
                  )
                }),
              )
            : h('span', { className: 'tp-hint tp-m-0' }, '新建或编辑缺陷时可关联版本/里程碑，自动反哺发版质量评估。'),
          h(
            'details',
            { className: 'tp-defect-more-stats tp-ml-auto' },
            h('summary', null, `更多状态（${secondaryTotal}）▾`),
            h(
              'div',
              { className: 'tp-defect-more-stats-body' },
              ...secondaryStatuses.map((st) =>
                h('span', { key: st, className: 'tp-pill tp-pill-gray' }, `${DEFECT_STATUS_LABEL[st]} ${byStatus(st)}`),
              ),
            ),
          ),
        )
      })(),
      (() => {
        const order: Array<{ value: string; label: string; color: string }> = [
          { value: 'blocker', label: '阻断', color: 'var(--tp-danger-text)' },
          { value: 'critical', label: '严重', color: 'var(--tp-warning-text)' },
          { value: 'normal', label: '一般', color: 'var(--tp-info-text)' },
          { value: 'minor', label: '轻微', color: 'var(--tp-text-tertiary)' },
        ]
        const rows = order.map((entry) => ({
          ...entry,
          count: items.filter((item) => item.severity === entry.value).length,
        }))
        const total = rows.reduce((sum, row) => sum + row.count, 0)
        return h(
          'details',
          { className: 'tp-panel tp-sev-disclosure' },
          h(
            'summary',
            null,
            h(
              'div',
              { className: 'tp-panel-head tp-flex-wrap tp-gap-2' },
              h('h3', null, '严重级分布'),
              h(
                'div',
                { className: 'tp-flex-row tp-flex-wrap tp-gap-2' },
                rows.map((row) =>
                  h('span', { key: row.value, className: 'tp-hint tp-m-0' }, `${row.label} ${row.count}`),
                ),
                h('span', { className: 'tp-hint tp-m-0' }, '展开明细 ▾'),
              ),
            ),
          ),
          total === 0
            ? h(Empty, { text: '暂无缺陷记录，登记后自动统计严重级分布。' })
            : h(
                'div',
                { className: 'tp-sev-list' },
                rows.map((row) => {
                  const pct = Math.round((row.count / total) * 100)
                  return h(
                    'div',
                    { key: row.value, className: 'tp-sev-row' },
                    h('span', { className: 'tp-sev-name' }, row.label),
                    h(
                      'div',
                      { className: 'tp-sev-bar' },
                      h('div', { style: { width: `${pct}%`, background: row.color } }),
                    ),
                    h('span', { className: 'tp-sev-num' }, `${row.count} · ${pct}%`),
                  )
                }),
              ),
        )
      })(),
      h(
        'div',
        { className: 'tp-panel' },
        h(
          'div',
          { className: 'tp-panel-head' },
          h('h3', null, `全部缺陷（${filtered.length}${filtered.length !== items.length ? `/${items.length}` : ''}）`),
        ),
        h(
          'div',
          { className: 'tp-defect-toolbar' },
          h(
            FilterBar,
            {
              activeCount: [
                query,
                statusFilter,
                severityFilter,
                assigneeFilter,
                milestoneFilter,
                sort ? 'sort' : '',
              ].filter(Boolean).length,
              onReset: clearAllFilters,
            },
            h(Seg, {
              value: view,
              items: [
                { value: 'list' as const, label: '列表视图' },
                { value: 'board' as const, label: '看板视图' },
              ],
              onChange: (next: string) => setView(next === 'board' ? 'board' : 'list'),
            }),
            h('input', {
              className: 'tp-input',
              style: { flex: '1 1 160px', maxWidth: 180, minWidth: 130 },
              value: query,
              placeholder: '搜索缺陷编号或标题…',
              'aria-label': '搜索缺陷',
              onChange: (event: React.ChangeEvent<HTMLInputElement>) => setQuery(event.target.value),
            }),
            h(
              Select,
              {
                className: 'tp-select',
                value: statusFilter,
                'aria-label': '状态筛选',
                onChange: (event: React.ChangeEvent<HTMLSelectElement>) => setStatusFilter(event.target.value),
              },
              h('option', { value: '' }, '全部状态'),
              DEFECT_STATUS_ORDER.map((status) =>
                h('option', { key: status, value: status }, DEFECT_STATUS_LABEL[status]),
              ),
            ),
            h(
              Select,
              {
                className: 'tp-select',
                value: severityFilter,
                'aria-label': '严重级筛选',
                onChange: (event: React.ChangeEvent<HTMLSelectElement>) => setSeverityFilter(event.target.value),
              },
              h('option', { value: '' }, '全部严重级'),
              Object.keys(DEFECT_SEVERITY_LABEL).map((value) =>
                h('option', { key: value, value }, DEFECT_SEVERITY_LABEL[value]),
              ),
            ),
            h('input', {
              className: 'tp-input',
              style: { width: 128 },
              value: assigneeFilter,
              placeholder: '按指派人筛选…',
              maxLength: 40,
              list: 'tp-defect-assignees',
              'aria-label': '按指派人筛选',
              onChange: (event: React.ChangeEvent<HTMLInputElement>) => setAssigneeFilter(event.target.value),
            }),
          ),
          h(
            'div',
            { className: 'tp-defect-toolbar-actions' },
            h(
              'button',
              { className: 'tp-btn', onClick: exportLedger, disabled: busy || counts.total === 0 },
              busy ? '导出中…' : '导出 Markdown',
            ),
            h('button', { className: 'tp-btn tp-btn-primary', onClick: () => setCreating(true) }, '新建缺陷'),
          ),
        ),
        view === 'list'
          ? h(
              BatchBar,
              { selectedCount: validSelectedIds.length, onClear: () => setSelectedIds([]) },
              h(
                'button',
                {
                  type: 'button',
                  className: 'tp-btn tp-btn-sm',
                  disabled: busy,
                  onClick: () => {
                    void batchPatchStatus('in_progress')
                  },
                },
                '标记处理中',
              ),
              h(
                'button',
                {
                  type: 'button',
                  className: 'tp-btn tp-btn-sm',
                  disabled: busy,
                  onClick: () => {
                    void batchPatchStatus('resolved')
                  },
                },
                '标记已解决',
              ),
              h(
                'button',
                {
                  type: 'button',
                  className: 'tp-btn tp-btn-sm',
                  disabled: busy,
                  onClick: () => {
                    void batchPatchStatus('closed')
                  },
                },
                '批量关闭',
              ),
              h(
                'button',
                {
                  type: 'button',
                  className: 'tp-btn tp-btn-sm tp-btn-danger',
                  disabled: busy,
                  onClick: () => {
                    void batchRemoveDefects()
                  },
                },
                '批量删除',
              ),
            )
          : null,
        creating
          ? h(DefectCreateDrawer, {
              onClose: () => setCreating(false),
              onCreated: () => list.reload(),
              onSelectDefect: (id) => setSelectedId(id),
            })
          : null,
        view === 'board'
          ? h(DefectBoard, {
              items,
              filtered,
              busy,
              onSelect: (id) => setSelectedId(id),
              onEdit: openEdit,
              onDelete: (item) => {
                void removeDefect(item)
              },
              onPatchStatus: (id, status) => {
                void patchStatus(id, status)
              },
              onOpenRun: (runId) => setOpenRunId(runId),
            })
          : filtered.length === 0
            ? (() => {
                const hasFilter = Boolean(
                  statusFilter || severityFilter || assigneeFilter.trim() || query.trim() || sort,
                )
                return h(Empty, {
                  text: hasFilter ? '没有符合筛选条件的缺陷。' : '暂无缺陷：可在失败的运行详情里「一键创建缺陷」。',
                  hint: hasFilter ? '当前筛选条件下无结果，可清除筛选查看全部缺陷。' : undefined,
                  action: hasFilter ? h(Button, { size: 'sm', onClick: clearAllFilters }, '清除筛选') : undefined,
                })
              })()
            : h(
                'div',
                null,
                h(
                  TableFrame,
                  {
                    tableId: 'defect-list',
                    className: 'tp-table tp-table-fixed tp-table-cols-fixed tp-defect-list',
                    sort,
                    onSortChange: setSort,
                    columns: [
                      {
                        label: '',
                        width: '36px',
                        compact: true,
                        align: 'center',
                        header: h('input', {
                          type: 'checkbox',
                          'aria-label': '全选当前筛选缺陷',
                          checked: allVisibleSelected,
                          onChange: toggleAllDefects,
                        }),
                      },
                      { label: '编号', width: '9%', compact: true, sortable: true, sortKey: 'id' },
                      { label: '标题', sortable: true, sortKey: 'title' },
                      {
                        label: '严重级',
                        width: '9%',
                        compact: true,
                        align: 'center',
                        sortable: true,
                        sortKey: 'severity',
                      },
                      { label: '状态', width: '9%', compact: true, align: 'center', sortable: true, sortKey: 'status' },
                      { label: '指派', width: '72px', optional: true, sortable: true, sortKey: 'assignee' },
                      { label: '关联运行', width: '11%', optional: true, compact: true, align: 'center' },
                      {
                        label: '更新时间',
                        width: '140px',
                        optional: true,
                        compact: true,
                        align: 'center',
                        sortable: true,
                        sortKey: 'updatedAt',
                      },
                      { label: '操作', width: '188px', compact: true, align: 'center' },
                    ],
                  },
                  h(
                    'tbody',
                    null,
                    pagedDefects.items.map((item) =>
                      h(
                        'tr',
                        { key: item.id },
                        h(
                          'td',
                          null,
                          h('input', {
                            type: 'checkbox',
                            'aria-label': `选择缺陷 ${item.id}`,
                            checked: validSelectedIds.includes(item.id),
                            onChange: (event: React.ChangeEvent<HTMLInputElement>) =>
                              toggleDefectSelect(item.id, event.target.checked),
                          }),
                        ),
                        h('td', { className: 'tp-mono tp-defect-id' }, item.id),
                        h(
                          'td',
                          { className: 'tp-col-title tp-defect-title-cell' },
                          h(
                            'button',
                            {
                              type: 'button',
                              className: 'tp-defect-title-toggle',
                              'aria-expanded': expandedTitleId === item.id,
                              'aria-label': `${expandedTitleId === item.id ? '收起' : '展开'}完整标题：${item.title}`,
                              title: item.title,
                              onClick: () => setExpandedTitleId((previous) => (previous === item.id ? null : item.id)),
                            },
                            h('span', { className: 'tp-clamp-2 tp-defect-title-text' }, item.title),
                          ),
                        ),
                        h('td', null, h(DefectSeverityBadge, { severity: item.severity })),
                        h('td', null, h(DefectStatusBadge, { status: item.status })),
                        h(
                          'td',
                          null,
                          item.assignee
                            ? h('span', { className: 'tp-ellipsis tp-block', title: item.assignee }, item.assignee)
                            : h('span', { className: 'tp-hint tp-nowrap' }, '未指派'),
                        ),
                        h(
                          'td',
                          { className: 'tp-mono' },
                          item.runId
                            ? h(
                                'button',
                                {
                                  className: 'tp-link',
                                  onClick: () => setOpenRunId(item.runId as string),
                                  title: '查看运行 ' + item.runId,
                                },
                                item.runId,
                              )
                            : '—',
                        ),
                        h('td', { className: 'tp-hint tp-nowrap' }, nowText(item.updatedAt)),
                        h(
                          'td',
                          null,
                          h(RowActions, {
                            direct: [
                              { key: 'view', label: '查看', onClick: () => setSelectedId(item.id) },
                              { key: 'edit', label: '编辑', onClick: () => openEdit(item) },
                            ],
                            overflow: [
                              ...DEFECT_ACTIONS[item.status].map((action) => ({
                                key: `status:${action.next}`,
                                label: action.label,
                                disabled: busy,
                                onClick: () => {
                                  void patchStatus(item.id, action.next)
                                },
                              })),
                              {
                                key: 'delete',
                                label: '删除',
                                danger: true,
                                disabled: busy,
                                onClick: () => {
                                  void removeDefect(item)
                                },
                              },
                            ],
                            mobileOverflow: [
                              { key: 'view', label: '查看', onClick: () => setSelectedId(item.id) },
                              { key: 'edit', label: '编辑', onClick: () => openEdit(item) },
                            ],
                          }),
                        ),
                      ),
                    ),
                  ),
                ),
                h(Pager, { page: pagedDefects.page, total: filtered.length, onPage: pagedDefects.setPage }),
              ),
      ),
      selected
        ? (() => {
            const idx = filtered.findIndex((d) => d.id === selected.id)
            return h(DefectDrawer, {
              defect: selected,
              busy,
              nav:
                idx >= 0
                  ? {
                      index: idx,
                      total: filtered.length,
                      onPrev: () => setSelectedId(filtered[idx - 1].id),
                      onNext: () => setSelectedId(filtered[idx + 1].id),
                    }
                  : undefined,
              onClose: () => setSelectedId(null),
              onStatus: (status) => void patchStatus(selected.id, status),
              onEdit: () => openEdit(selected),
              onDelete: () => void removeDefect(selected),
              onReload: () => list.reload(),
              onSelectDefect: (id) => setSelectedId(id),
            })
          })()
        : null,
      editItem
        ? h(DefectEditDrawer, {
            defect: editItem,
            onClose: () => setEditId(null),
            onSaved: () => list.reload(),
            onDelete: (item) => {
              void removeDefect(item)
            },
          })
        : null,
      openRunId ? h(RunDrawer, { runId: openRunId, onClose: () => setOpenRunId(null) }) : null,
    )
  }

  const { DefectDrawer } = createDefectDrawer(kit, {
    DEFECT_STATUS_LABEL,
    DEFECT_ACTIONS,
    DEFECT_SEVERITY_LABEL,
    DefectStatusBadge,
    DefectSeverityBadge,
  })
  const { DefectBoard } = createDefectBoard(kit, { DEFECT_STATUS_LABEL, DEFECT_ACTIONS, DefectSeverityBadge })
  const { DefectCreateDrawer, DefectEditDrawer } = createDefectFormDrawers(kit, {
    DEFECT_STATUS_LABEL,
    DEFECT_SEVERITY_LABEL,
  })

  /** 只读归因结果：失败归因 / 根因 / 证据 / 建议 / 模型脚注。 */

  return {
    DEFECT_STATUS_LABEL,
    DEFECT_STATUS_CLASS,
    DEFECT_ACTIONS,
    DEFECT_SEVERITY_LABEL,
    DEFECT_SEVERITY_CLASS,
    DefectStatusBadge,
    DefectSeverityBadge,
    DefectPage,
    DefectDrawer,
  }
}
