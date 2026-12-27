/**
 * 缺陷管理模块：缺陷列表、看板视图、详情抽屉与状态/严重级徽标。
 */
import type React from 'react'
import type { DefectModuleKit } from '../kit.js'
import type { SortState } from '../table.js'
import { stripStepNumber } from '../step-text.js'
import { renderMarkdown } from '../ui/markdown.js'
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
    React,
    h,
    useState,
    useEffect,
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
    startTestModeAiTask,
    buildDefectTriageAiTask,
    ErrorBanner,
    Drawer,
    Empty,
    Field,
    RunDrawer,
    TableFrame,
    FilterBar,
    BatchBar,
    ActionMenu,
    EntityRef,
    Pager,
    usePaged,
    DrawerNav,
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
    const [draggingId, setDraggingId] = useState<string | null>(null)
    const draggingIdRef = React.useRef<string | null>(null)
    const [dragOverStatus, setDragOverStatus] = useState<DefectStatus | null>(null)
    const [openRunId, setOpenRunId] = useState<string | null>(null)
    const [creating, setCreating] = useState(false)
    const [title, setTitle] = useState('')
    const [severity, setSeverity] = useState('normal')
    const [description, setDescription] = useState('')
    const [expected, setExpected] = useState('')
    const [actual, setActual] = useState('')
    const [steps, setSteps] = useState('')
    const [assignee, setAssignee] = useState('')
    const [milestone, setMilestone] = useState('')
    const [editMilestone, setEditMilestone] = useState('')
    const [busy, setBusy] = useState(false)
    const [error, setError] = useState<string | null>(null)
    const [editId, setEditId] = useState<string | null>(null)
    const [editTitle, setEditTitle] = useState('')
    const [editSeverity, setEditSeverity] = useState('normal')
    const [editDescription, setEditDescription] = useState('')
    const [editExpected, setEditExpected] = useState('')
    const [editActual, setEditActual] = useState('')
    const [editSteps, setEditSteps] = useState('')
    const [editAssignee, setEditAssignee] = useState('')
    const [editError, setEditError] = useState<string | null>(null)
    const [editBusy, setEditBusy] = useState(false)
    const [createDedup, setCreateDedup] = useState<{
      windowDays: number
      matchedOpen: DefectRecord[]
      matchedRecentClosed: DefectRecord[]
      matchedRejectedOrCannotRepro: DefectRecord[]
      recommendation: string
    } | null>(null)

    useEffect(() => {
      if (!creating || title.trim().length < 2) {
        setCreateDedup(null)
        return undefined
      }
      let cancelled = false
      const timer = window.setTimeout(() => {
        void call('/tp/api/defects/dedup-check', {
          method: 'POST',
          body: JSON.stringify({ title: title.trim() }),
        })
          .then((res: any) => {
            if (!cancelled && res && res.ok) setCreateDedup(res)
          })
          .catch(() => {
            if (!cancelled) setCreateDedup(null)
          })
      }, 300)
      return () => {
        cancelled = true
        window.clearTimeout(timer)
      }
    }, [creating, title])

    const sortParam = sort ? `&sort=${encodeURIComponent(`${sort.key}:${sort.dir}`)}` : ''
    const list = useLoad<{ items: DefectRecord[]; counts: { total: number; open: number; byStatus?: Record<DefectStatus, number> } }>(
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
    const assigneeOptions = Array.from(
      new Set(items.map((item) => (item.assignee ?? '').trim()).filter(Boolean)),
    ).sort((a, b) => a.localeCompare(b, 'zh-Hans-CN'))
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
            call(`/tp/api/defects/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify({ status: nextStatus }) }),
          ),
        )
        const failed = results.filter((r) => r.status === 'rejected')
        if (failed.length > 0) {
          const reason = failed[0]
          setError(`${failed.length} 条缺陷流转至「${DEFECT_STATUS_LABEL[nextStatus]}」失败（部分当前状态不允许直接流转）：${reason && reason.status === 'rejected' ? toErrorMessage(reason.reason) : ''}`)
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
    const selected = selectedId ? items.find((item) => item.id === selectedId) ?? null : null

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
        const exported = (await call('/tp/api/defects/export')) as { filename: string; content: string; contentType: string }
        downloadFile(exported.filename, exported.content, exported.contentType || 'text/markdown; charset=utf-8')
      } catch (err) {
        setError(toErrorMessage(err))
      } finally {
        setBusy(false)
      }
    }

    const create = async (event: React.FormEvent): Promise<void> => {
      event.preventDefault()
      setBusy(true)
      setError(null)
      try {
        await call('/tp/api/defects', {
          method: 'POST',
          body: JSON.stringify({
            title: title.trim(),
            severity,
            description: description.trim(),
            expected: expected.trim(),
            actual: actual.trim(),
            steps: steps
              .split('\n')
              .map((line) => line.trim())
              .filter(Boolean),
            assignee: assignee.trim(),
            ...(milestone.trim() ? { milestone: milestone.trim() } : {}),
          }),
        })
        setCreating(false)
        setTitle('')
        setAssignee('')
        setMilestone('')
        setDescription('')
        setExpected('')
        setActual('')
        setSteps('')
        showToast.success('已新建缺陷')
        list.reload()
      } catch (err) {
        setError(toErrorMessage(err))
      } finally {
        setBusy(false)
      }
    }

    const openEdit = (item: DefectRecord): void => {
      setEditId(item.id)
      setEditTitle(item.title)
      setEditSeverity(item.severity)
      setEditDescription(item.description)
      setEditExpected(item.expected)
      setEditActual(item.actual)
      setEditSteps(item.steps.map((step) => stripStepNumber(step)).join('\n'))
      setEditAssignee(item.assignee ?? '')
      setEditMilestone(item.milestone ?? '')
      setEditError(null)
    }

    const saveEdit = async (event: React.FormEvent): Promise<void> => {
      event.preventDefault()
      if (!editTitle.trim()) {
        setEditError('请填写标题')
        return
      }
      const id = editId
      if (!id) return
      setEditBusy(true)
      setEditError(null)
      try {
        await call(`/tp/api/defects/${encodeURIComponent(id)}`, {
          method: 'PATCH',
          body: JSON.stringify({
            title: editTitle.trim(),
            severity: editSeverity,
            description: editDescription.trim(),
            expected: editExpected.trim(),
            actual: editActual.trim(),
            steps: editSteps
              .split('\n')
              .map((line) => line.trim())
              .filter(Boolean),
            assignee: editAssignee.trim(),
            milestone: editMilestone.trim(),
          }),
        })
        setEditId(null)
        showToast.success(`已保存缺陷 ${id}`)
        list.reload()
      } catch (err) {
        setEditError(toErrorMessage(err))
      } finally {
        setEditBusy(false)
      }
    }

    const removeDefect = async (item: DefectRecord): Promise<void> => {
      const confirmed = await confirmDialog(`确认删除缺陷「${item.title}」吗？删除后不可恢复，关联运行的缺陷关联会同步解除。`, {
        title: '删除缺陷',
        confirmLabel: '确认删除',
        danger: true,
      })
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

    /** 缺陷看板：按「核心流转状态（4 列）」+「草稿与归档终态（4 列）」分组展示全部 8 种缺陷状态，支持拖拽卡片流转状态。 */
    const activeDragId = draggingIdRef.current || draggingId
    const draggingDefect = activeDragId ? items.find((d) => d.id === activeDragId) ?? null : null
    const allowedTargetsForDragging = draggingDefect ? new Set(DEFECT_ACTIONS[draggingDefect.status].map((a) => a.next)) : null
    const renderBoardColumn = (status: DefectStatus): JSX.Element => {
      const columnItems = filtered.filter((item) => item.status === status)
      const isDroppable = Boolean(draggingDefect && draggingDefect.status !== status && allowedTargetsForDragging?.has(status))
      const isDisabledTarget = Boolean(draggingDefect && draggingDefect.status !== status && !allowedTargetsForDragging?.has(status))
      const isDragOver = dragOverStatus === status && isDroppable
      const colCls = [
        'tp-kanban-col',
        isDroppable ? 'tp-kanban-col-droppable' : '',
        isDragOver ? 'tp-kanban-col-dragover' : '',
        isDisabledTarget ? 'tp-kanban-col-disabled' : '',
      ]
        .filter(Boolean)
        .join(' ')
      return h(
        'div',
        {
          key: status,
          className: colCls,
          'data-kanban-status': status,
          'aria-label': '缺陷看板列 ' + DEFECT_STATUS_LABEL[status],
          onDragOver: (event: React.DragEvent<HTMLDivElement>) => {
            const curId = draggingIdRef.current || draggingId
            const src = curId ? items.find((d) => d.id === curId) ?? null : null
            if (!src || src.status === status) return
            event.preventDefault()
            const canDrop = DEFECT_ACTIONS[src.status].some((a) => a.next === status)
            event.dataTransfer.dropEffect = canDrop ? 'move' : 'none'
            if (dragOverStatus !== status) setDragOverStatus(status)
          },
          onDragLeave: (event: React.DragEvent<HTMLDivElement>) => {
            if (!event.currentTarget.contains(event.relatedTarget as Node | null) && dragOverStatus === status) {
              setDragOverStatus(null)
            }
          },
          onDrop: (event: React.DragEvent<HTMLDivElement>) => {
            event.preventDefault()
            const droppedId = draggingIdRef.current || draggingId || event.dataTransfer.getData('text/plain')
            draggingIdRef.current = null
            setDraggingId(null)
            setDragOverStatus(null)
            const source = items.find((d) => d.id === droppedId)
            if (!source || source.status === status) return
            const allowed = DEFECT_ACTIONS[source.status].map((a) => a.next)
            if (!allowed.includes(status)) {
              const allowedNames = allowed.map((s) => DEFECT_STATUS_LABEL[s]).join(' / ') || '无可用流转'
              showToast.info(`「${DEFECT_STATUS_LABEL[source.status]}」暂不可直接拖入「${DEFECT_STATUS_LABEL[status]}」（允许：${allowedNames}）`)
              return
            }
            void patchStatus(source.id, status)
          },
        },
        h(
          'div',
          { className: 'tp-kanban-col-head' },
          h('span', { className: 'tp-kanban-col-title' }, DEFECT_STATUS_LABEL[status]),
          isDroppable ? h('span', { className: 'tp-kanban-drop-hint' }, '可拖入') : null,
          h('span', { className: 'tp-kanban-count', title: '当前列缺陷数' }, columnItems.length),
        ),
        h(
          'div',
          { className: 'tp-kanban-cards' },
          columnItems.length === 0
            ? h('div', { className: 'tp-kanban-empty' }, isDroppable ? '松手移入此列' : '暂无缺陷')
            : columnItems.map((item) =>
                h(
                  'div',
                  {
                    key: item.id,
                    draggable: !busy,
                    className: `tp-kanban-card${draggingId === item.id ? ' tp-kanban-card-dragging' : ''}`,
                    onDragStart: (event: React.DragEvent<HTMLDivElement>) => {
                      draggingIdRef.current = item.id
                      setDraggingId(item.id)
                      event.dataTransfer.effectAllowed = 'move'
                      event.dataTransfer.setData('text/plain', item.id)
                    },
                    onDragEnd: () => {
                      draggingIdRef.current = null
                      setDraggingId(null)
                      setDragOverStatus(null)
                    },
                    onClick: () => setSelectedId(item.id),
                  },
                  h(
                    'div',
                    { className: 'tp-kanban-card-head' },
                    h('span', { className: 'tp-kanban-card-id' }, item.id),
                    h(DefectSeverityBadge, { severity: item.severity }),
                  ),
                  h(
                    'div',
                    {
                      className: 'tp-kanban-title',
                      role: 'button',
                      tabIndex: 0,
                      title: item.title,
                      onClick: () => setSelectedId(item.id),
                      onKeyDown: (event: React.KeyboardEvent) => {
                        if (event.key === 'Enter' || event.key === ' ') {
                          event.preventDefault()
                          setSelectedId(item.id)
                        }
                      },
                    },
                    item.title,
                  ),
                  h(
                    'div',
                    { className: 'tp-kanban-meta', onClick: (event: React.MouseEvent) => event.stopPropagation() },
                    h('span', null, item.assignee ? '指派 ' + item.assignee : '未指派'),
                    item.runId
                      ? h('button', { className: 'tp-link', title: '查看运行 ' + item.runId, onClick: () => setOpenRunId(item.runId as string) }, item.runId)
                      : null,
                    h('span', null, nowText(item.updatedAt)),
                  ),
                  h(
                    'div',
                    { className: 'tp-kanban-actions', onClick: (event: React.MouseEvent) => event.stopPropagation() },
                    h(RowActions, {
                      direct: DEFECT_ACTIONS[item.status].slice(0, 1).map((action) => ({
                        key: action.next,
                        label: action.label,
                        disabled: busy,
                        onClick: () => void patchStatus(item.id, action.next),
                      })),
                      overflow: [
                        { key: 'detail', label: '查看详情', onClick: () => setSelectedId(item.id) },
                        { key: 'edit', label: '编辑', onClick: () => openEdit(item) },
                        ...(DEFECT_ACTIONS[item.status].slice(1).map((action) => ({
                          key: action.next,
                          label: action.label,
                          disabled: busy,
                          onClick: () => void patchStatus(item.id, action.next),
                        }))),
                        { key: 'delete', label: '删除', danger: true, disabled: busy, onClick: () => void removeDefect(item) },
                      ],
                    }),
                  ),
                ),
              ),
        ),
      )
    }

    const renderBoard = (): JSX.Element => {
      const coreStatuses: DefectStatus[] = ['open', 'in_progress', 'resolved', 'closed']
      const extraStatuses: DefectStatus[] = ['draft', 'rejected', 'duplicate', 'cannot_reproduce']
      return h(
        'div',
        null,
        h(
          'div',
          { className: 'tp-kanban-group' },
          h('div', { className: 'tp-kanban-group-title' }, '核心流转状态'),
          h('div', { className: 'tp-kanban' }, coreStatuses.map(renderBoardColumn)),
        ),
        h(
          'div',
          { className: 'tp-kanban-group' },
          h('div', { className: 'tp-kanban-group-title' }, '草稿与归档终态'),
          h('div', { className: 'tp-kanban' }, extraStatuses.map(renderBoardColumn)),
        ),
      )
    }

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
        { className: 'tp-kpis tp-defect-kpis' },
        h(StatCard, { label: '缺陷总数', value: counts.total }),
        ...DEFECT_STATUS_ORDER.map((status) =>
          h(StatCard, { key: status, label: DEFECT_STATUS_LABEL[status], value: byStatus(status) }),
        ),
      ),
      (() => {
        const reopenedItems = items.filter((d) => (d.reopenCount ?? 0) > 0)
        const openBlocking = items.filter(
          (d) =>
            !['closed', 'resolved', 'rejected', 'duplicate'].includes(d.status) &&
            (d.severity === 'blocker' || d.severity === 'critical'),
        )
        return h(
          'div',
          { className: 'tp-surface-box', 'data-testid': 'defect-quality-strip', style: { display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' } },
          h('strong', { style: { fontSize: 13 } }, '质量分布'),
          h('span', { className: openBlocking.length > 0 ? 'tp-pill tp-pill-red' : 'tp-pill tp-pill-green' }, `未关闭高危/阻断 ${openBlocking.length}`),
          h('span', { className: reopenedItems.length > 0 ? 'tp-pill tp-pill-red' : 'tp-pill tp-pill-gray' }, `反复重开 ${reopenedItems.length}`),
          milestoneOptions.length > 0
            ? h(
                'div',
                { className: 'tp-row', style: { gap: 6, flexWrap: 'wrap', alignItems: 'center' } },
                h('span', { className: 'tp-hint', style: { margin: 0 } }, '里程碑：'),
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
            : h('span', { className: 'tp-hint', style: { margin: 0 } }, '新建或编辑缺陷时可关联版本/里程碑，自动反哺发版质量评估。'),
        )
      })(),
      h(
        'div',
        { className: 'tp-panel' },
        h('div', { className: 'tp-panel-head' }, h('h3', null, '严重级分布')),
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
          if (total === 0) return h(Empty, { text: '暂无缺陷记录，登记后自动统计严重级分布。' })
          return h(
            'div',
            { className: 'tp-sev-list' },
            rows.map((row) => {
              const pct = Math.round((row.count / total) * 100)
              return h(
                'div',
                { key: row.value, className: 'tp-sev-row' },
                h('span', { className: 'tp-sev-name' }, row.label),
                h('div', { className: 'tp-sev-bar' }, h('div', { style: { width: `${pct}%`, background: row.color } })),
                h('span', { className: 'tp-sev-num' }, `${row.count} · ${pct}%`),
              )
            }),
          )
        })(),
      ),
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
            { activeCount: [query, statusFilter, severityFilter, assigneeFilter, milestoneFilter, sort ? 'sort' : ''].filter(Boolean).length, onReset: clearAllFilters },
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
              Object.keys(DEFECT_SEVERITY_LABEL).map((value) => h('option', { key: value, value }, DEFECT_SEVERITY_LABEL[value])),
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
            h('button', { className: 'tp-btn', onClick: exportLedger, disabled: busy || counts.total === 0 }, busy ? '导出中…' : '导出 Markdown'),
            h('button', { className: 'tp-btn tp-btn-primary', onClick: () => setCreating(true) }, '新建缺陷'),
          ),
        ),
        view === 'list'
          ? h(
              BatchBar,
              { selectedCount: validSelectedIds.length, onClear: () => setSelectedIds([]) },
              h('button', { type: 'button', className: 'tp-btn tp-btn-sm', disabled: busy, onClick: () => { void batchPatchStatus('in_progress') } }, '标记处理中'),
              h('button', { type: 'button', className: 'tp-btn tp-btn-sm', disabled: busy, onClick: () => { void batchPatchStatus('resolved') } }, '标记已解决'),
              h('button', { type: 'button', className: 'tp-btn tp-btn-sm', disabled: busy, onClick: () => { void batchPatchStatus('closed') } }, '批量关闭'),
              h('button', { type: 'button', className: 'tp-btn tp-btn-sm tp-btn-danger', disabled: busy, onClick: () => { void batchRemoveDefects() } }, '批量删除'),
            )
          : null,
        creating
          ? h(
              Drawer,
              {
                title: '新建缺陷',
                subtitle: '保存后列表保持原位；可继续在详情抽屉中补充信息与流转状态。',
                dirty: Boolean(title.trim() || description.trim() || expected.trim() || actual.trim() || steps.trim() || assignee.trim()),
                onClose: () => setCreating(false),
                footer: [
                  h('button', { key: 'cancel', type: 'button', className: 'tp-btn', onClick: () => setCreating(false) }, '取消'),
                  h('button', { key: 'save', type: 'submit', form: 'tp-defect-create-form', className: 'tp-btn tp-btn-primary', disabled: busy }, busy ? '保存中…' : '创建缺陷'),
                ],
              },
              h(
                'form',
                { id: 'tp-defect-create-form', className: 'tp-form-2col', onSubmit: create, noValidate: true },
                createDedup &&
                  (createDedup.matchedOpen.length > 0 ||
                    createDedup.matchedRecentClosed.length > 0 ||
                    createDedup.matchedRejectedOrCannotRepro.length > 0)
                  ? h(
                      'div',
                      {
                        className: 'tp-form-2col-full tp-alert-bar',
                        role: 'status',
                        style: { display: 'flex', flexDirection: 'column', gap: 6 },
                      },
                      h(
                        'strong',
                        null,
                        `相似缺陷实时防重提示（窗口 ${createDedup.windowDays} 天）：检测到 ${
                          createDedup.matchedOpen.length +
                          createDedup.matchedRecentClosed.length +
                          createDedup.matchedRejectedOrCannotRepro.length
                        } 条疑似重复缺陷，建议先查看是否合并或重开`,
                      ),
                      h(
                        'div',
                        { className: 'tp-row', style: { gap: 8, flexWrap: 'wrap' } },
                        ...[
                          ...createDedup.matchedOpen,
                          ...createDedup.matchedRecentClosed,
                          ...createDedup.matchedRejectedOrCannotRepro,
                        ]
                          .slice(0, 5)
                          .map((d) =>
                            h(
                              'button',
                              {
                                key: d.id,
                                type: 'button',
                                className: 'tp-link tp-mono',
                                onClick: () => {
                                  setCreating(false)
                                  setSelectedId(d.id)
                                },
                              },
                              `${d.id}（${DEFECT_STATUS_LABEL[d.status]}）${d.title.slice(0, 28)}`,
                            ),
                          ),
                      ),
                    )
                  : null,
                h('div', { className: 'tp-form-2col-full' }, h(Field, { label: '标题' }, h('input', { value: title, required: true, maxLength: 200, onChange: (event: React.ChangeEvent<HTMLInputElement>) => setTitle(event.target.value) }))),
                h(
                  Field,
                  { label: '严重级' },
                  h(
                    Select,
                    {
                      className: 'tp-select',
                      value: severity,
                      'aria-label': '严重级',
                      onChange: (event: React.ChangeEvent<HTMLSelectElement>) => setSeverity(event.target.value),
                    },
                    Object.keys(DEFECT_SEVERITY_LABEL).map((value) => h('option', { key: value, value }, DEFECT_SEVERITY_LABEL[value])),
                  ),
                ),
                h(Field, { label: '指派给' }, h('input', { value: assignee, placeholder: '可留空，可选择已有成员或直接输入', maxLength: 40, list: 'tp-defect-assignees', onChange: (event: React.ChangeEvent<HTMLInputElement>) => setAssignee(event.target.value) })),
                h(Field, { label: '关联版本 / 里程碑（可选）' }, h('input', { value: milestone, placeholder: '例如 v1.20.0（用于发版放行门禁聚合）', maxLength: 80, list: 'tp-defect-milestones', onChange: (event: React.ChangeEvent<HTMLInputElement>) => setMilestone(event.target.value) })),
                h('div', { className: 'tp-form-2col-full' }, h(Field, { label: '描述' }, h('textarea', { value: description, rows: 3, onChange: (event: React.ChangeEvent<HTMLTextAreaElement>) => setDescription(event.target.value) }))),
                h(Field, { label: '预期' }, h('textarea', { value: expected, rows: 2, onChange: (event: React.ChangeEvent<HTMLTextAreaElement>) => setExpected(event.target.value) })),
                h(Field, { label: '实际' }, h('textarea', { value: actual, rows: 2, onChange: (event: React.ChangeEvent<HTMLTextAreaElement>) => setActual(event.target.value) })),
                h('div', { className: 'tp-form-2col-full' }, h(Field, { label: '复现步骤（每行一条）' }, h('textarea', { value: steps, rows: 3, onChange: (event: React.ChangeEvent<HTMLTextAreaElement>) => setSteps(event.target.value) }))),
              ),
            )
          : null,
        view === 'board'
          ? renderBoard()
          : (
          filtered.length === 0
            ? (() => {
                const hasFilter = Boolean(statusFilter || severityFilter || assigneeFilter.trim() || query.trim() || sort)
                return h(Empty, {
                  text: hasFilter ? '没有符合筛选条件的缺陷。' : '暂无缺陷：可在失败的运行详情里「一键创建缺陷」。',
                  hint: hasFilter ? '当前筛选条件下无结果，可清除筛选查看全部缺陷。' : undefined,
                  action: hasFilter
                    ? h(Button, { size: 'sm', onClick: clearAllFilters }, '清除筛选')
                    : undefined,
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
                      { label: '严重级', width: '9%', compact: true, align: 'center', sortable: true, sortKey: 'severity' },
                      { label: '状态', width: '9%', compact: true, align: 'center', sortable: true, sortKey: 'status' },
                      { label: '指派', width: '72px', optional: true, sortable: true, sortKey: 'assignee' },
                      { label: '关联运行', width: '11%', optional: true, compact: true, align: 'center' },
                      { label: '更新时间', width: '140px', optional: true, compact: true, align: 'center', sortable: true, sortKey: 'updatedAt' },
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
                            onChange: (event: React.ChangeEvent<HTMLInputElement>) => toggleDefectSelect(item.id, event.target.checked),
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
                        h('td', null, item.assignee
                          ? h('span', { className: 'tp-ellipsis', title: item.assignee, style: { display: 'block' } }, item.assignee)
                          : h('span', { className: 'tp-hint tp-nowrap' }, '未指派')),
                        h('td', { className: 'tp-mono' }, item.runId ? h('button', { className: 'tp-link', onClick: () => setOpenRunId(item.runId as string), title: '查看运行 ' + item.runId }, item.runId) : '—'),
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
                                onClick: () => { void patchStatus(item.id, action.next) },
                              })),
                              {
                                key: 'delete',
                                label: '删除',
                                danger: true,
                                disabled: busy,
                                onClick: () => { void removeDefect(item) },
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
              )
          )
      ),
      selected
        ? (() => {
            const idx = filtered.findIndex((d) => d.id === selected.id)
            return h(DefectDrawer, {
              defect: selected,
              busy,
              nav: idx >= 0 ? { index: idx, total: filtered.length, onPrev: () => setSelectedId(filtered[idx - 1].id), onNext: () => setSelectedId(filtered[idx + 1].id) } : undefined,
              onClose: () => setSelectedId(null),
              onStatus: (status) => void patchStatus(selected.id, status),
              onEdit: () => openEdit(selected),
              onDelete: () => void removeDefect(selected),
              onReload: () => list.reload(),
              onSelectDefect: (id) => setSelectedId(id),
            })
          })()
        : null,
      editId
        ? h(
            Drawer,
            {
              title: `编辑缺陷 ${editId}`,
              subtitle: '保存后立即写入缺陷记录，可同步调整指派人与复现步骤',
              wide: true,
              dirty: (() => {
                const cur = items.find((item) => item.id === editId)
                return Boolean(cur && (editTitle !== cur.title || editSeverity !== cur.severity || editDescription !== cur.description || editExpected !== cur.expected || editActual !== cur.actual || editAssignee !== (cur.assignee ?? '')))
              })(),
              onClose: () => setEditId(null),
              footer: h(
                'div',
                { className: 'tp-drawer-foot-split' },
                h('button', { type: 'button', className: 'tp-btn tp-btn-danger', disabled: editBusy, onClick: () => { const current = items.find((item) => item.id === editId); if (current) void removeDefect(current) } }, '删除缺陷'),
                h(
                  'div',
                  { className: 'tp-drawer-foot-group' },
                  h('button', { type: 'button', className: 'tp-btn', onClick: () => setEditId(null) }, '取消'),
                  h('button', { type: 'submit', form: 'tp-defect-edit-form', className: 'tp-btn tp-btn-primary', disabled: editBusy }, editBusy ? '保存中…' : '保存修改'),
                ),
              ),
            },
            h(
              'form',
              { id: 'tp-defect-edit-form', className: 'tp-form', onSubmit: saveEdit },
              h(Field, { label: '标题' }, h('input', { value: editTitle, maxLength: 200, onChange: (event: React.ChangeEvent<HTMLInputElement>) => setEditTitle(event.target.value) })),
              editError ? h('div', { className: 'tp-field-err' }, editError) : null,
              h(
                Field,
                { label: '严重级' },
                h(
                  Select,
                  {
                    className: 'tp-select',
                    value: editSeverity,
                    'aria-label': '编辑严重级',
                    onChange: (event: React.ChangeEvent<HTMLSelectElement>) => setEditSeverity(event.target.value),
                  },
                  Object.keys(DEFECT_SEVERITY_LABEL).map((value) => h('option', { key: value, value }, DEFECT_SEVERITY_LABEL[value])),
                ),
              ),
              h(Field, { label: '指派给' }, h('input', { value: editAssignee, placeholder: '可留空，可选择已有成员或直接输入', maxLength: 40, list: 'tp-defect-assignees', onChange: (event: React.ChangeEvent<HTMLInputElement>) => setEditAssignee(event.target.value) })),
              h(Field, { label: '关联版本 / 里程碑（可选）' }, h('input', { value: editMilestone, placeholder: '例如 v1.20.0', maxLength: 80, list: 'tp-defect-milestones', onChange: (event: React.ChangeEvent<HTMLInputElement>) => setEditMilestone(event.target.value) })),
              h(Field, { label: '描述' }, h('textarea', { value: editDescription, rows: 2, onChange: (event: React.ChangeEvent<HTMLTextAreaElement>) => setEditDescription(event.target.value) })),
              h(Field, { label: '预期' }, h('input', { value: editExpected, onChange: (event: React.ChangeEvent<HTMLInputElement>) => setEditExpected(event.target.value) })),
              h(Field, { label: '实际' }, h('input', { value: editActual, onChange: (event: React.ChangeEvent<HTMLInputElement>) => setEditActual(event.target.value) })),
              h(Field, { label: '复现步骤（每行一条）' }, h('textarea', { value: editSteps, rows: 3, onChange: (event: React.ChangeEvent<HTMLTextAreaElement>) => setEditSteps(event.target.value) })),
            ),
          )
        : null,
      openRunId ? h(RunDrawer, { runId: openRunId, onClose: () => setOpenRunId(null) }) : null,
    )
  }

  /** 缺陷详情抽屉：字段只读展示 + 相似防重提示 + 已解决一键复测 + 合法状态流转 + 跳转关联运行。 */
  function DefectDrawer(props: {
    defect: DefectRecord
    busy: boolean
    nav?: { index: number; total: number; onPrev: () => void; onNext: () => void }
    onClose: () => void
    onStatus: (status: DefectStatus) => void
    onEdit: () => void
    onDelete: () => void
    onReload?: () => void
    onSelectDefect?: (id: string) => void
  }): JSX.Element {
    const defect = props.defect
    const [openRun, setOpenRun] = useState<string | null>(null)
    const [retestBusy, setRetestBusy] = useState(false)
    const [retestErr, setRetestErr] = useState<string | null>(null)
    const [retestResult, setRetestResult] = useState<{
      retestRunId: string
      outcome: 'passed' | 'failed'
      suggestClose?: boolean
      suggestExperience?: boolean
    } | null>(null)
    const [ghRepo, setGhRepo] = useState(defect.externalRepo ?? '')
    const [ghBusy, setGhBusy] = useState(false)
    const [ghErr, setGhErr] = useState<string | null>(null)
    const ghStatus = useLoad<{ available: boolean; authenticated: boolean; defaultRepo: string | null; error?: string }>(
      () => call('/tp/api/defects/github/status'),
      [],
    )
    useEffect(() => {
      if (!ghRepo && (defect.externalRepo || ghStatus.data?.defaultRepo)) {
        setGhRepo(defect.externalRepo || ghStatus.data?.defaultRepo || '')
      }
    }, [defect.externalRepo, ghStatus.data?.defaultRepo, ghRepo])

    const triggerGitHubSync = async (mode: 'push' | 'pull'): Promise<void> => {
      setGhBusy(true)
      setGhErr(null)
      try {
        const res = (await call(`/tp/api/defects/${encodeURIComponent(defect.id)}/sync-github`, {
          method: 'POST',
          body: JSON.stringify({ repo: ghRepo.trim() || undefined, mode }),
        })) as { action?: string; issue?: { repo?: string; number?: string; state?: string } }
        showToast.success(
          res.action === 'pushed'
            ? `已推送至 GitHub Issue ${res.issue?.repo ?? ''}#${res.issue?.number ?? ''}`
            : `已同步 GitHub Issue 状态：${res.issue?.state === 'closed' ? '已关闭' : '打开'}`,
        )
        props.onReload?.()
      } catch (err) {
        setGhErr(toErrorMessage(err))
      } finally {
        setGhBusy(false)
      }
    }

    const dedup = useLoad<{
      windowDays: number
      matchedOpen: DefectRecord[]
      matchedRecentClosed: DefectRecord[]
      matchedRejectedOrCannotRepro: DefectRecord[]
      recommendation: string
    }>(
      () =>
        call('/tp/api/defects/dedup-check', {
          method: 'POST',
          body: JSON.stringify({
            title: defect.title,
            ...(defect.similarSignature ? { similarSignature: defect.similarSignature } : {}),
          }),
        }),
      [defect.id, defect.title, defect.similarSignature],
    )

    const similarOpen = (dedup.data?.matchedOpen ?? []).filter((d) => d.id !== defect.id)
    const similarClosed = (dedup.data?.matchedRecentClosed ?? []).filter((d) => d.id !== defect.id)
    const similarRejected = (dedup.data?.matchedRejectedOrCannotRepro ?? []).filter((d) => d.id !== defect.id)
    const hasSimilar = similarOpen.length > 0 || similarClosed.length > 0 || similarRejected.length > 0

    const triggerRetest = async (): Promise<void> => {
      setRetestBusy(true)
      setRetestErr(null)
      try {
        const res = (await call(`/tp/api/defects/${encodeURIComponent(defect.id)}/retest`, {
          method: 'POST',
          body: JSON.stringify({}),
        })) as {
          retestRunId: string
          outcome: 'passed' | 'failed'
          suggestClose?: boolean
          suggestExperience?: boolean
        }
        setRetestResult(res)
        props.onReload?.()
      } catch (err) {
        setRetestErr(toErrorMessage(err))
      } finally {
        setRetestBusy(false)
      }
    }

    const retestIds = Array.from(
      new Set([...(defect.retestRunIds ?? []), ...(retestResult ? [retestResult.retestRunId] : [])]),
    )

    const nextActions = DEFECT_ACTIONS[defect.status]
    const primaryAction = nextActions[0] ?? null
    const extraActions = nextActions.slice(1)

    return h(
      Drawer,
      {
        title: defect.title,
        subtitle: `${defect.id} · ${DEFECT_STATUS_LABEL[defect.status]}`,
        wide: true,
        backdropDismiss: true,
        headerExtra: props.nav ? h(DrawerNav, { ...props.nav, label: '切换缺陷' }) : undefined,
        onClose: props.onClose,
        footer: h(
          'div',
          { className: 'tp-drawer-foot-split' },
          h(
            'div',
            { className: 'tp-drawer-foot-group' },
            h('button', { type: 'button', className: 'tp-btn tp-btn-danger', disabled: props.busy, onClick: props.onDelete }, '删除'),
            extraActions.length > 0
              ? h(ActionMenu, {
                  label: '更多流转',
                  size: 'sm',
                  disabled: props.busy,
                  items: extraActions.map((action) => ({
                    key: action.next,
                    label: action.label,
                    onClick: () => props.onStatus(action.next),
                  })),
                })
              : null,
          ),
          h(
            'div',
            { className: 'tp-drawer-foot-group' },
            h('button', { type: 'button', className: 'tp-btn', onClick: props.onEdit }, '编辑'),
            defect.status === 'resolved'
              ? h(
                  'button',
                  {
                    type: 'button',
                    className: 'tp-btn',
                    disabled: props.busy || retestBusy,
                    onClick: () => { void triggerRetest() },
                  },
                  retestBusy ? '复测中…' : '一键复测',
                )
              : null,
            primaryAction
              ? h('button', { type: 'button', className: 'tp-btn tp-btn-primary', disabled: props.busy, onClick: () => props.onStatus(primaryAction.next) }, primaryAction.label)
              : h('button', { type: 'button', className: 'tp-btn', onClick: props.onClose }, '关闭'),
          ),
        ),
      },
      retestErr ? h(ErrorBanner, { error: retestErr }) : null,
      hasSimilar
        ? h(
            'div',
            {
              className: 'tp-alert-bar',
              role: 'status',
              style: { marginBottom: 12, display: 'flex', flexDirection: 'column', gap: 6 },
            },
            h(
              'strong',
              null,
              `相似缺陷防重提示（窗口 ${dedup.data?.windowDays ?? 30} 天）：检测到 ${similarOpen.length + similarClosed.length + similarRejected.length} 条疑似关联缺陷`,
            ),
            similarOpen.length > 0
              ? h(
                  'div',
                  { className: 'tp-row', style: { gap: 6, flexWrap: 'wrap', alignItems: 'center' } },
                  h('span', { className: 'tp-pill tp-pill-amber' }, '未关闭相似'),
                  ...similarOpen.slice(0, 4).map((d) =>
                    h(
                      'button',
                      {
                        key: d.id,
                        type: 'button',
                        className: 'tp-link tp-mono',
                        onClick: () => props.onSelectDefect?.(d.id),
                      },
                      `${d.id}（${DEFECT_STATUS_LABEL[d.status]}）${d.title.slice(0, 28)}`,
                    ),
                  ),
                )
              : null,
            similarClosed.length > 0
              ? h(
                  'div',
                  { className: 'tp-row', style: { gap: 6, flexWrap: 'wrap', alignItems: 'center' } },
                  h('span', { className: 'tp-pill tp-pill-gray' }, '近期已关闭'),
                  ...similarClosed.slice(0, 4).map((d) =>
                    h(
                      'button',
                      {
                        key: d.id,
                        type: 'button',
                        className: 'tp-link tp-mono',
                        onClick: () => props.onSelectDefect?.(d.id),
                      },
                      `${d.id} ${d.title.slice(0, 28)}`,
                    ),
                  ),
                )
              : null,
            similarRejected.length > 0
              ? h(
                  'div',
                  { className: 'tp-row', style: { gap: 6, flexWrap: 'wrap', alignItems: 'center' } },
                  h('span', { className: 'tp-pill tp-pill-red' }, '曾拒绝/无法复现'),
                  ...similarRejected.slice(0, 4).map((d) =>
                    h(
                      'button',
                      {
                        key: d.id,
                        type: 'button',
                        className: 'tp-link tp-mono',
                        onClick: () => props.onSelectDefect?.(d.id),
                      },
                      `${d.id}（${DEFECT_STATUS_LABEL[d.status]}）${d.title.slice(0, 28)}`,
                    ),
                  ),
                )
              : null,
          )
        : null,
      retestResult
        ? h(
            'div',
            {
              className: 'tp-alert-bar',
              role: 'status',
              style: { marginBottom: 12, display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center', justifyContent: 'space-between' },
            },
            h(
              'span',
              null,
              retestResult.outcome === 'passed'
                ? `一键复测已通过（${retestResult.retestRunId}）：建议关闭该缺陷并沉淀回归经验。`
                : `一键复测未通过（${retestResult.retestRunId}）：已自动重开缺陷为待处理。`,
            ),
            h(
              'div',
              { className: 'tp-row', style: { gap: 6 } },
              h('button', { type: 'button', className: 'tp-btn tp-btn-sm', onClick: () => setOpenRun(retestResult.retestRunId) }, `查看复测 ${retestResult.retestRunId}`),
              retestResult.suggestClose && defect.status === 'resolved'
                ? h('button', { type: 'button', className: 'tp-btn tp-btn-sm tp-btn-primary', disabled: props.busy, onClick: () => props.onStatus('closed') }, '立即关闭缺陷')
                : null,
            ),
          )
        : null,
      h(
        'div',
        { className: 'tp-row', style: { gap: 8, flexWrap: 'wrap' } },
        h(DefectSeverityBadge, { severity: defect.severity }),
        h(DefectStatusBadge, { status: defect.status }),
        defect.runId
          ? h(EntityRef, { id: defect.runId, name: '关联运行', onClick: () => setOpenRun(defect.runId as string) })
          : null,
        defect.caseId
          ? h(EntityRef, { id: defect.caseId, name: '关联用例' })
          : null,
        defect.interfaceId
          ? h(EntityRef, { id: defect.interfaceId, name: '关联接口' })
          : null,
        h(
          'button',
          {
            type: 'button',
            className: 'tp-btn tp-btn-sm',
            onClick: () => {
              void startTestModeAiTask(
                buildDefectTriageAiTask(defect, {
                  severityLabel: DEFECT_SEVERITY_LABEL[defect.severity] ?? defect.severity,
                  statusLabel: DEFECT_STATUS_LABEL[defect.status] ?? defect.status,
                }),
              )
            },
          },
          'AI 排查与回归建议',
        ),
      ),
      retestIds.length > 0
        ? h(
            'div',
            { className: 'tp-row', style: { gap: 6, flexWrap: 'wrap', marginTop: 8, alignItems: 'center' } },
            h('span', { className: 'tp-hint' }, '复测记录：'),
            ...retestIds.map((rid) =>
              h(
                'button',
                { key: rid, type: 'button', className: 'tp-btn tp-btn-sm tp-mono', onClick: () => setOpenRun(rid) },
                rid,
              ),
            ),
          )
        : null,
      !defect.description && !defect.expected && !defect.actual && defect.steps.length === 0
        ? h('div', { className: 'tp-hint', style: { padding: '8px 0' } }, '暂无补充描述或复现步骤，可点击右下角「编辑」补充。')
        : h(
            'dl',
            { className: 'tp-defect-fields' },
        defect.description ? h('dt', null, '描述') : null,
        defect.description ? h('dd', null, renderMarkdown(h, defect.description)) : null,
        defect.expected ? h('dt', null, '预期') : null,
        defect.expected ? h('dd', null, renderMarkdown(h, defect.expected)) : null,
        defect.actual ? h('dt', null, '实际') : null,
        defect.actual ? h('dd', null, renderMarkdown(h, defect.actual)) : null,
        defect.steps.length > 0 ? h('dt', null, '步骤') : null,
        defect.steps.length > 0
          ? h('dd', null, h('ol', { className: 'tp-defect-steps' }, defect.steps.map((step, index) => h('li', { key: index }, stripStepNumber(step)))))
          : null,
          ),
      h(
        'div',
        { className: 'tp-panel', style: { marginTop: 12, padding: 12 } },
        h(
          'div',
          { className: 'tp-row', style: { justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' } },
          h(
            'div',
            { className: 'tp-row', style: { gap: 8, alignItems: 'center', flexWrap: 'wrap' } },
            h('strong', null, 'GitHub Issues 同步'),
            defect.externalId && defect.externalUrl
              ? h(
                  'a',
                  {
                    href: defect.externalUrl,
                    target: '_blank',
                    rel: 'noreferrer',
                    className: 'tp-link tp-mono',
                  },
                  `${defect.externalRepo ?? ''}${defect.externalId}`,
                )
              : h('span', { className: 'tp-hint' }, '未关联外部 Issue'),
            defect.externalState
              ? h(
                  'span',
                  { className: `tp-pill ${defect.externalState === 'closed' ? 'tp-pill-gray' : 'tp-pill-green'}` },
                  defect.externalState === 'closed' ? '远端已关闭' : '远端打开',
                )
              : null,
            defect.lastSyncedAt ? h('span', { className: 'tp-hint' }, `上次同步 ${nowText(defect.lastSyncedAt)}`) : null,
          ),
          h(
            'div',
            { className: 'tp-row', style: { gap: 6, alignItems: 'center', flexWrap: 'wrap' } },
            !defect.externalId
              ? h('input', {
                  className: 'tp-input',
                  style: { width: 200 },
                  value: ghRepo,
                  onChange: (event: React.ChangeEvent<HTMLInputElement>) => setGhRepo(event.target.value),
                  placeholder: 'owner/repo',
                  'aria-label': 'GitHub 仓库',
                })
              : null,
            !defect.externalId
              ? h(
                  'button',
                  {
                    type: 'button',
                    className: 'tp-btn tp-btn-sm',
                    disabled: ghBusy || props.busy || (ghStatus.data ? !ghStatus.data.authenticated : false),
                    onClick: () => { void triggerGitHubSync('push') },
                  },
                  ghBusy ? '推送中…' : '推送至 GitHub',
                )
              : h(
                  'button',
                  {
                    type: 'button',
                    className: 'tp-btn tp-btn-sm',
                    disabled: ghBusy || props.busy || (ghStatus.data ? !ghStatus.data.authenticated : false),
                    onClick: () => { void triggerGitHubSync('pull') },
                  },
                  ghBusy ? '同步中…' : '拉取 GitHub 状态',
                ),
          ),
        ),
        ghStatus.data && !ghStatus.data.authenticated
          ? h('div', { className: 'tp-hint', style: { marginTop: 6 } }, ghStatus.data.error ?? '本机 gh CLI 未就绪，请先执行 gh auth login。')
          : null,
        ghErr ? h('div', { className: 'tp-field-err', style: { marginTop: 6 } }, ghErr) : null,
      ),
      h(
        'div',
        { className: 'tp-defect-meta' },
        `${defect.milestone ? `里程碑 ${defect.milestone} · ` : ''}${(defect.reopenCount ?? 0) > 0 ? `重开 ${defect.reopenCount} 次 · ` : ''}${defect.assignee ? `指派给 ${defect.assignee} · ` : ''}创建于 ${nowText(defect.createdAt)} · 更新于 ${nowText(defect.updatedAt)}`,
      ),
      openRun ? h(RunDrawer, { runId: openRun, onClose: () => setOpenRun(null) }) : null,
    )
  }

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
