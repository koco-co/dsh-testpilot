/**
 * 测试点视图（多维筛选、全选批量、右侧详情/编辑 Drawer、跨页上下文联动、无行内下拉噪音）。
 */
import type React from 'react'
import type { ClientKit } from '../../kit.js'
import type { SortState } from '../../table.js'
import { renderMarkdown } from '../../ui/markdown.js'
import { CATEGORY_LABEL } from '../../workbench-config.js'
import { FUNCTIONAL_ACTIONS, type FunctionalFilterPayload, type TpItem } from './types.js'
import { createGenerationBanner, GENERATION_META, type GenerationFilterState } from '../../summary.js'
import { toErrorMessage } from '../../../shared/utils.js'

const PRIORITY_OPTIONS = ['P0', 'P1', 'P2', 'P3'] as const

export function createTestpointsSection(kit: ClientKit) {
  const {
    h,
    useState,
    useEffect,
    call,
    useLoad,
    usePageAction,
    usePageMemory,
    requestPageAction,
    startTestModeAiTask,
    showToast,
    confirmDialog,
    nowText,
    Badge,
    Select,
    FilterBar,
    BatchBar,
    RowActions,
    EntityRef,
    ErrorBanner,
    Drawer,
    DrawerSection,
    Empty,
    NavButton,
    Field,
    StatCard,
    TableFrame,
    Pager,
    usePaged,
  } = kit

  const { GenerationBanner } = createGenerationBanner(kit)

  function TestPointsTab(): JSX.Element {
    const list = useLoad<{ items: TpItem[]; total?: number }>(() => call('/tp/api/testpoints?limit=1000'), [])
    const modules = useLoad<{ items: Array<{ id: string; name: string }> }>(() => call('/tp/api/function-modules'), [])
    const docs = useLoad<{ items: Array<{ id: string; title: string }> }>(() => call('/tp/api/docs'), [])

    const [query, setQuery] = usePageMemory('testpoints:query', '')
    const [moduleFilter, setModuleFilter] = usePageMemory('testpoints:module', '')
    const [docFilter, setDocFilter] = usePageMemory('testpoints:doc', '')
    const [categoryFilter, setCategoryFilter] = usePageMemory('testpoints:category', '')
    const [priorityFilter, setPriorityFilter] = usePageMemory('testpoints:priority', '')
    const [statusFilter, setStatusFilter] = usePageMemory('testpoints:status', '')
    const [pendingOnly, setPendingOnly] = usePageMemory('testpoints:pending', false)
    const [sort, setSort] = useState<SortState | null>(null)
    const [genFilter, setGenFilter] = useState<GenerationFilterState | null>(null)
    const [contextChip, setContextChip] = useState<string | null>(null)

    const [selectedIds, setSelectedIds] = useState<string[]>([])
    const [batchModuleId, setBatchModuleId] = useState('')
    const [busy, setBusy] = useState(false)
    const [error, setError] = useState<string | null>(null)
    const [notice, setNotice] = useState<string | null>(null)
    useEffect(() => {
      if (notice) showToast.success(notice)
    }, [notice])

    // 详情/编辑抽屉
    const [activeId, setActiveId] = useState<string | null>(null)
    const [editMode, setEditMode] = useState(false)
    const [editTitle, setEditTitle] = useState('')
    const [editCategory, setEditCategory] = useState('functional')
    const [editPriority, setEditPriority] = useState('P2')
    const [editModuleId, setEditModuleId] = useState('')
    const [editDescription, setEditDescription] = useState('')

    // 新建抽屉
    const [createOpen, setCreateOpen] = useState(false)
    const [newTitle, setNewTitle] = useState('')
    const [newCategory, setNewCategory] = useState('functional')
    const [newPriority, setNewPriority] = useState('P2')
    const [newDescription, setNewDescription] = useState('')
    const [newModuleId, setNewModuleId] = useState('')
    const [newDocId, setNewDocId] = useState('')

    usePageAction<GenerationFilterState>(GENERATION_META.point.action, (payload) => {
      if (payload && Array.isArray(payload.ids)) {
        setQuery('')
        setModuleFilter('')
        setDocFilter('')
        setCategoryFilter('')
        setPriorityFilter('')
        setStatusFilter('')
        setPendingOnly(false)
        setContextChip(null)
        setGenFilter(payload)
      }
    })
    usePageAction<FunctionalFilterPayload>(FUNCTIONAL_ACTIONS.filterTestpoints, (payload) => {
      if (!payload) return
      setGenFilter(null)
      setQuery('')
      setModuleFilter(payload.moduleId ?? '')
      setDocFilter(payload.docId ?? '')
      setStatusFilter(payload.status ?? '')
      setPendingOnly(Boolean(payload.pendingOnly))
      setContextChip(
        payload.label ??
          (payload.moduleId ? `仅看模块 ${payload.moduleId}` : payload.docId ? `仅看文档 ${payload.docId}` : null),
      )
      if (payload.openId) setActiveId(payload.openId)
    })

    const allItems = list.data?.items ?? []
    const moduleItems = modules.data?.items ?? []
    const docItems = docs.data?.items ?? []
    const moduleMap = new Map(moduleItems.map((m) => [m.id, m.name]))
    const docMap = new Map(docItems.map((d) => [d.id, d.title]))

    useEffect(() => {
      const valid = new Set(allItems.map((item) => item.id))
      setSelectedIds((prev) => prev.filter((id) => valid.has(id)))
    }, [allItems.length])

    const keyword = query.trim().toLowerCase()
    const genIdSet = genFilter ? new Set(genFilter.ids) : null
    const items = allItems.filter((item) => {
      if (genIdSet && !genIdSet.has(item.id)) return false
      if (genFilter?.mode === 'pending' && item.status !== 'draft') return false
      if (genFilter?.mode === 'confirmed' && item.status === 'draft') return false
      if (!genFilter && statusFilter && item.status !== statusFilter) return false
      if (moduleFilter === '__none__' && item.moduleId) return false
      if (moduleFilter && moduleFilter !== '__none__' && item.moduleId !== moduleFilter) return false
      if (docFilter && item.docId !== docFilter) return false
      if (categoryFilter && item.category !== categoryFilter) return false
      if (priorityFilter && item.priority !== priorityFilter) return false
      if (pendingOnly && !item.pendingUpdate) return false
      if (keyword) {
        const modName = item.moduleId ? (moduleMap.get(item.moduleId) ?? '') : ''
        const docTitle = item.docId ? (docMap.get(item.docId) ?? '') : ''
        const hay = [
          item.id,
          item.title,
          item.description ?? '',
          item.moduleId ?? '',
          modName,
          item.docId ?? '',
          docTitle,
        ]
          .join(' ')
          .toLowerCase()
        if (!hay.includes(keyword)) return false
      }
      return true
    })
    const sortedItems = sort
      ? [...items].sort((a, b) => {
          const mul = sort.dir === 'asc' ? 1 : -1
          if (sort.key === 'priority') return a.priority.localeCompare(b.priority) * mul
          if (sort.key === 'status') return a.status.localeCompare(b.status) * mul
          return a.id.localeCompare(b.id) * mul
        })
      : items
    const pagedItems = usePaged(sortedItems)

    const activeItem = activeId ? (allItems.find((item) => item.id === activeId) ?? null) : null
    const openDrawer = (tp: TpItem, startEdit = false): void => {
      setActiveId(tp.id)
      setEditTitle(tp.title)
      setEditCategory(tp.category || 'functional')
      setEditPriority(tp.priority || 'P2')
      setEditModuleId(tp.moduleId ?? '')
      setEditDescription(tp.description ?? '')
      setEditMode(startEdit)
      setError(null)
    }

    const submitCreate = async (event: React.SyntheticEvent, confirmNow = false): Promise<void> => {
      event.preventDefault()
      if (!newTitle.trim()) return
      setBusy(true)
      setError(null)
      try {
        const created = (await call('/tp/api/testpoints', {
          method: 'POST',
          body: JSON.stringify({
            title: newTitle.trim(),
            category: newCategory,
            priority: newPriority,
            description: newDescription.trim(),
            moduleId: newModuleId || null,
            docId: newDocId || null,
          }),
        })) as { item?: { id: string } } | undefined
        if (confirmNow && created?.item?.id) {
          await call(`/tp/api/testpoints/${created.item.id}`, {
            method: 'PATCH',
            body: JSON.stringify({ status: 'confirmed' }),
          })
        }
        setNewTitle('')
        setNewDescription('')
        setCreateOpen(false)
        setNotice(confirmNow ? '已新建并确认测试点' : '已新建测试点草稿')
        list.reload()
      } catch (err) {
        setError(toErrorMessage(err))
      } finally {
        setBusy(false)
      }
    }

    const saveEdit = async (event: React.FormEvent): Promise<void> => {
      event.preventDefault()
      if (!activeItem || !editTitle.trim()) return
      setBusy(true)
      setError(null)
      try {
        await call(`/tp/api/testpoints/${activeItem.id}`, {
          method: 'PATCH',
          body: JSON.stringify({
            title: editTitle.trim(),
            category: editCategory,
            priority: editPriority,
            moduleId: editModuleId || null,
            description: editDescription.trim(),
            ...(typeof activeItem.version === 'number' ? { expectedVersion: activeItem.version } : {}),
          }),
        })
        setEditMode(false)
        setNotice(`已更新测试点 ${activeItem.id}`)
        list.reload()
      } catch (err) {
        const msg = toErrorMessage(err)
        setError(msg)
        if (msg.includes('已被他处修改')) list.reload()
      } finally {
        setBusy(false)
      }
    }

    const patchStatus = async (tp: TpItem, nextStatus: 'confirmed' | 'deprecated' | 'draft'): Promise<void> => {
      setBusy(true)
      setError(null)
      try {
        await call(`/tp/api/testpoints/${tp.id}`, {
          method: 'PATCH',
          body: JSON.stringify({
            status: nextStatus,
            ...(typeof tp.version === 'number' ? { expectedVersion: tp.version } : {}),
          }),
        })
        setNotice(
          nextStatus === 'confirmed'
            ? `已确认测试点 ${tp.id}`
            : nextStatus === 'deprecated'
              ? `已废弃测试点 ${tp.id}`
              : `已恢复测试点 ${tp.id} 为草稿`,
        )
        list.reload()
      } catch (err) {
        const msg = toErrorMessage(err)
        setError(msg)
        if (msg.includes('已被他处修改')) list.reload()
      } finally {
        setBusy(false)
      }
    }

    const confirmNoUpdate = async (id: string): Promise<void> => {
      setBusy(true)
      setError(null)
      try {
        const cred = (await call('/tp/api/credentials/issue', {
          method: 'POST',
          body: JSON.stringify({ kind: 'l2_onetime', action: 'testpoint_confirm_no_update', targetId: id }),
        })) as { credential?: { id: string } }
        await call(`/tp/api/testpoints/${encodeURIComponent(id)}/confirm-no-update`, {
          method: 'POST',
          body: JSON.stringify({ credentialId: cred.credential?.id }),
        })
        setNotice(`已确认 ${id} 无需修订`)
        list.reload()
      } catch (err) {
        setError(toErrorMessage(err))
      } finally {
        setBusy(false)
      }
    }

    const removeTestpoint = async (tp: TpItem): Promise<void> => {
      const ok = await confirmDialog(
        `确认删除测试点「${tp.id} · ${tp.title}」吗？若已被测试用例引用将阻止删除，可先解绑或改为「已废弃」。`,
        {
          title: '删除测试点',
          confirmLabel: '确认删除',
          danger: true,
        },
      )
      if (!ok) return
      setBusy(true)
      setError(null)
      try {
        await call(`/tp/api/testpoints/${encodeURIComponent(tp.id)}`, { method: 'DELETE' })
        if (activeId === tp.id) setActiveId(null)
        setSelectedIds((prev) => prev.filter((id) => id !== tp.id))
        setNotice(`已删除测试点 ${tp.id}`)
        list.reload()
      } catch (err) {
        setError(toErrorMessage(err))
      } finally {
        setBusy(false)
      }
    }

    const runBulkPatch = async (
      payload: { status?: 'confirmed' | 'deprecated'; moduleId?: string | null },
      okMsg: string,
    ): Promise<void> => {
      if (selectedIds.length === 0) return
      setBusy(true)
      setError(null)
      try {
        await call('/tp/api/testpoints/bulk', {
          method: 'PATCH',
          body: JSON.stringify({ ids: selectedIds, ...payload }),
        })
        setSelectedIds([])
        setBatchModuleId('')
        setNotice(okMsg)
        list.reload()
      } catch (err) {
        setError(toErrorMessage(err))
      } finally {
        setBusy(false)
      }
    }

    const runBulkDelete = async (): Promise<void> => {
      if (selectedIds.length === 0) return
      const ok = await confirmDialog(
        `确认删除选中的 ${selectedIds.length} 个测试点？被测试用例引用的测试点会被自动保护跳过。`,
        {
          title: '批量删除测试点',
          confirmLabel: '确认删除',
          danger: true,
        },
      )
      if (!ok) return
      setBusy(true)
      setError(null)
      let deleted = 0
      const skipped: string[] = []
      for (const id of selectedIds) {
        try {
          await call(`/tp/api/testpoints/${encodeURIComponent(id)}`, { method: 'DELETE' })
          deleted += 1
        } catch (err) {
          skipped.push(`${id}（${toErrorMessage(err)}）`)
        }
      }
      setSelectedIds([])
      setBusy(false)
      list.reload()
      if (deleted > 0)
        setNotice(`已删除 ${deleted} 个测试点${skipped.length > 0 ? `，${skipped.length} 个因存在引用被跳过` : ''}`)
      if (skipped.length > 0) setError(`以下测试点未能删除：${skipped.slice(0, 3).join('；')}`)
    }

    const openAiGenerateCases = async (tp: TpItem): Promise<void> => {
      try {
        const modName = tp.moduleId ? `${moduleMap.get(tp.moduleId) ?? tp.moduleId}（${tp.moduleId}）` : '未归属'
        await startTestModeAiTask({
          title: `为测试点 ${tp.id} 生成结构化功能测试用例草稿`,
          skill: 'requirement-design',
          context: [
            `测试点：${tp.id} · ${tp.title}`,
            `所属模块：${modName}`,
            `分类与优先级：${CATEGORY_LABEL[tp.category] ?? tp.category} / ${tp.priority}`,
            tp.description ? `测试点说明：${tp.description}` : '',
          ]
            .filter(Boolean)
            .join('\n'),
          instruction: [
            '1. 先查阅当前生效的用例规范与该模块已有用例，避免重复创建。',
            `2. 围绕测试点 ${tp.id} 设计覆盖正常与关键边界场景的结构化功能测试用例草稿（带 preconditions、structuredSteps 与 testPointId="${tp.id}"）。`,
            '3. 所有用例保持 draft 状态并汇报新增编号。',
          ].join('\n'),
        })
      } catch (err) {
        setError(toErrorMessage(err))
      }
    }

    const jumpCases = (tp: TpItem): void => {
      requestPageAction('testsuite', 'cases', FUNCTIONAL_ACTIONS.filterCases, {
        testPointId: tp.id,
        moduleId: tp.moduleId ?? undefined,
        label: `关联测试点：${tp.title}（${tp.id}）`,
      })
    }

    const pageIds = pagedItems.items.map((tp) => tp.id)
    const allPageSelected = pageIds.length > 0 && pageIds.every((id) => selectedIds.includes(id))
    const toggleAll = (checked: boolean): void => {
      setSelectedIds((prev) => {
        if (checked) return Array.from(new Set([...prev, ...pageIds]))
        const set = new Set(pageIds)
        return prev.filter((id) => !set.has(id))
      })
    }
    const toggleOne = (id: string, checked: boolean): void => {
      setSelectedIds((prev) => (checked ? Array.from(new Set([...prev, id])) : prev.filter((x) => x !== id)))
    }

    const clearFilters = (): void => {
      setQuery('')
      setModuleFilter('')
      setDocFilter('')
      setCategoryFilter('')
      setPriorityFilter('')
      setStatusFilter('')
      setPendingOnly(false)
      setGenFilter(null)
      setContextChip(null)
    }
    const activeFilterCount = [
      query.trim(),
      moduleFilter,
      docFilter,
      categoryFilter,
      priorityFilter,
      statusFilter,
      pendingOnly ? 'p' : '',
      genFilter ? 'g' : '',
    ].filter(Boolean).length

    const confirmedCount = allItems.filter((item) => item.status === 'confirmed').length
    const draftCount = allItems.filter((item) => item.status === 'draft').length
    const coveredByCaseCount = allItems.filter((item) => (item.caseCount ?? 0) > 0).length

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
      h(GenerationBanner, {
        kind: 'point',
        activeFilter: genFilter,
        onFilter: (next) => {
          setGenFilter(next)
          if (next) {
            setStatusFilter('')
            setContextChip(null)
          }
        },
        onShowDrafts: () => setStatusFilter('draft'),
        onConfirmed: () => {
          setSelectedIds([])
          list.reload()
        },
      }),
      h(
        'div',
        { className: 'tp-grid' },
        h(StatCard, { label: '测试点总数', value: allItems.length }),
        h(StatCard, { label: '已确认', value: confirmedCount }),
        h(StatCard, { label: '待确认草稿', value: draftCount }),
        h(StatCard, { label: '已关联用例', value: coveredByCaseCount }),
      ),
      h(
        'div',
        { className: 'tp-panel' },
        h(
          'div',
          { className: 'tp-panel-head' },
          h('h3', null, `测试点（${items.length}${items.length !== allItems.length ? ` / ${allItems.length}` : ''}）`),
          h(
            'div',
            { className: 'tp-toolbar' },
            h(
              'button',
              {
                type: 'button',
                className: 'tp-btn tp-btn-primary',
                onClick: () => {
                  setNewModuleId(moduleFilter && moduleFilter !== '__none__' ? moduleFilter : '')
                  setNewDocId(docFilter || '')
                  setError(null)
                  setCreateOpen(true)
                },
              },
              '新建测试点',
            ),
          ),
        ),
        h(
          FilterBar,
          { activeCount: activeFilterCount, onReset: clearFilters },
          h('input', {
            className: 'tp-input tp-filter-search',
            value: query,
            onChange: (e: React.ChangeEvent<HTMLInputElement>) => setQuery(e.target.value),
            placeholder: '搜索编号、标题、说明或文档',
            'aria-label': '搜索测试点',
          }),
          h(
            Select,
            {
              className: 'tp-select',
              value: moduleFilter,
              'aria-label': '按功能模块筛选',
              onChange: (e: React.ChangeEvent<HTMLSelectElement>) => {
                setContextChip(null)
                setModuleFilter(e.target.value)
              },
            },
            h('option', { value: '' }, '全部模块'),
            h('option', { value: '__none__' }, '未指定模块'),
            ...moduleItems.map((mod) => h('option', { key: mod.id, value: mod.id }, `${mod.name}（${mod.id}）`)),
          ),
          h(
            Select,
            {
              className: 'tp-select',
              value: categoryFilter,
              'aria-label': '按分类筛选',
              onChange: (e: React.ChangeEvent<HTMLSelectElement>) => setCategoryFilter(e.target.value),
            },
            h('option', { value: '' }, '全部分类'),
            ...Object.entries(CATEGORY_LABEL).map(([value, label]) => h('option', { key: value, value }, label)),
          ),
          h(
            Select,
            {
              className: 'tp-select',
              value: priorityFilter,
              'aria-label': '按优先级筛选',
              onChange: (e: React.ChangeEvent<HTMLSelectElement>) => setPriorityFilter(e.target.value),
            },
            h('option', { value: '' }, '全部优先级'),
            ...PRIORITY_OPTIONS.map((p) => h('option', { key: p, value: p }, p)),
          ),
          h(
            Select,
            {
              className: 'tp-select',
              value: statusFilter,
              'aria-label': '按状态筛选',
              onChange: (e: React.ChangeEvent<HTMLSelectElement>) => {
                setGenFilter(null)
                setStatusFilter(e.target.value)
              },
            },
            h('option', { value: '' }, '全部状态'),
            h('option', { value: 'draft' }, '草稿'),
            h('option', { value: 'confirmed' }, '已确认'),
            h('option', { value: 'deprecated' }, '已废弃'),
          ),
          h(
            'label',
            { className: 'tp-check-inline' },
            h('input', {
              type: 'checkbox',
              checked: pendingOnly,
              onChange: (e: React.ChangeEvent<HTMLInputElement>) => setPendingOnly(e.target.checked),
            }),
            h('span', null, '只看待更新'),
          ),
          genFilter
            ? h(
                'span',
                { className: 'tp-filter-chip' },
                `仅看本轮${genFilter.mode === 'pending' ? '待确认' : genFilter.mode === 'confirmed' ? '已确认' : ''}（${items.length} 条）`,
                h(
                  'button',
                  {
                    type: 'button',
                    className: 'tp-filter-chip-close',
                    'aria-label': '清除本轮筛选',
                    onClick: () => setGenFilter(null),
                  },
                  '×',
                ),
              )
            : null,
          contextChip
            ? h(
                'span',
                { className: 'tp-filter-chip' },
                contextChip,
                h(
                  'button',
                  {
                    type: 'button',
                    className: 'tp-filter-chip-close',
                    'aria-label': '清除上下文筛选',
                    onClick: () => {
                      setContextChip(null)
                      setModuleFilter('')
                      setDocFilter('')
                      setPendingOnly(false)
                    },
                  },
                  '×',
                ),
              )
            : null,
        ),
        h(
          BatchBar,
          { selectedCount: selectedIds.length, onClear: () => setSelectedIds([]) },
          h(
            'button',
            {
              type: 'button',
              className: 'tp-btn tp-btn-sm',
              disabled: busy,
              onClick: () => void runBulkPatch({ status: 'confirmed' }, `已批量确认 ${selectedIds.length} 个测试点`),
            },
            '批量确认',
          ),
          h(
            'button',
            {
              type: 'button',
              className: 'tp-btn tp-btn-sm',
              disabled: busy,
              onClick: () => void runBulkPatch({ status: 'deprecated' }, `已批量废弃 ${selectedIds.length} 个测试点`),
            },
            '批量废弃',
          ),
          h(
            Select,
            {
              className: 'tp-select',
              value: batchModuleId,
              'aria-label': '批量归属模块',
              onChange: (e: React.ChangeEvent<HTMLSelectElement>) => {
                const next = e.target.value
                setBatchModuleId(next)
                if (next)
                  void runBulkPatch(
                    { moduleId: next === '__none__' ? null : next },
                    `已批量调整 ${selectedIds.length} 个测试点的所属模块`,
                  )
              },
            },
            h('option', { value: '' }, '批量归属模块…'),
            h('option', { value: '__none__' }, '清除模块归属'),
            ...moduleItems.map((mod) => h('option', { key: mod.id, value: mod.id }, mod.name)),
          ),
          h(
            'button',
            {
              type: 'button',
              className: 'tp-btn tp-btn-sm tp-btn-danger',
              disabled: busy,
              onClick: () => void runBulkDelete(),
            },
            '批量删除',
          ),
        ),
        items.length > 0
          ? h(
              TableFrame,
              {
                className: 'tp-table',
                tableId: 'functional-testpoints',
                sort,
                onSortChange: (next: SortState | null) => {
                  setSort(next)
                  pagedItems.setPage(1)
                },
                columns: [
                  {
                    label: '',
                    width: '4%',
                    align: 'center',
                    compact: true,
                    header: h('input', {
                      type: 'checkbox',
                      checked: allPageSelected,
                      'aria-label': '全选当前页',
                      onChange: (e: React.ChangeEvent<HTMLInputElement>) => toggleAll(e.target.checked),
                    }),
                  },
                  {
                    label: '编号',
                    width: '9%',
                    align: 'left',
                    compact: true,
                    narrow: 'secondary',
                    sortable: true,
                    sortKey: 'id',
                  },
                  { label: '测试点', width: '26%', align: 'left', narrow: 'primary' },
                  { label: '所属模块', width: '15%', align: 'left', narrow: 'secondary' },
                  { label: '分类', width: '7%', align: 'center', optional: true, compact: true, narrow: 'hidden' },
                  {
                    label: '优先级',
                    width: '7%',
                    align: 'center',
                    compact: true,
                    narrow: 'badge',
                    sortable: true,
                    sortKey: 'priority',
                  },
                  { label: '关联用例', width: '8%', align: 'right', compact: true, narrow: 'hidden' },
                  {
                    label: '状态',
                    width: '10%',
                    align: 'center',
                    compact: true,
                    narrow: 'badge',
                    sortable: true,
                    sortKey: 'status',
                  },
                  { label: '操作', width: '14%', align: 'center' },
                ],
              },
              h(
                'tbody',
                null,
                pagedItems.items.map((tp) => {
                  const docTitle = tp.docId ? docMap.get(tp.docId) : null
                  const caseCnt = tp.caseCount ?? 0
                  return h(
                    'tr',
                    { key: tp.id },
                    h(
                      'td',
                      null,
                      h('input', {
                        type: 'checkbox',
                        checked: selectedIds.includes(tp.id),
                        'aria-label': `选择测试点 ${tp.id}`,
                        onChange: (e: React.ChangeEvent<HTMLInputElement>) => toggleOne(tp.id, e.target.checked),
                      }),
                    ),
                    h('td', { className: 'tp-mono' }, tp.id),
                    h(
                      'td',
                      null,
                      h(
                        'div',
                        { className: 'tp-row-title-wrap' },
                        h(
                          'button',
                          {
                            type: 'button',
                            className: 'tp-row-title-btn',
                            title: tp.title,
                            onClick: () => openDrawer(tp),
                          },
                          h('span', { className: 'tp-row-title-text' }, tp.title),
                        ),
                        tp.docId
                          ? h(
                              'div',
                              { className: 'tp-row-sub-line' },
                              h(
                                'span',
                                {
                                  className: 'tp-row-sub-clamp',
                                  title: docTitle ? `${docTitle}（${tp.docId}）` : tp.docId,
                                },
                                `来源：${docTitle ?? tp.docId}`,
                              ),
                            )
                          : null,
                      ),
                    ),
                    h(
                      'td',
                      null,
                      h(EntityRef, {
                        id: tp.moduleId,
                        name: tp.moduleId ? moduleMap.get(tp.moduleId) : null,
                        fallback: '未指定模块',
                        onClick: tp.moduleId
                          ? () => {
                              setModuleFilter(tp.moduleId ?? '')
                              setContextChip(`模块：${moduleMap.get(tp.moduleId ?? '') ?? tp.moduleId}`)
                            }
                          : undefined,
                      }),
                    ),
                    h('td', null, CATEGORY_LABEL[tp.category] ?? tp.category),
                    h(
                      'td',
                      null,
                      h(
                        'span',
                        {
                          className:
                            'tp-badge tp-mono ' +
                            (tp.priority === 'P0'
                              ? 'tp-badge-failed'
                              : tp.priority === 'P1'
                                ? 'tp-badge-draft'
                                : 'tp-badge-queued'),
                        },
                        tp.priority,
                      ),
                    ),
                    h(
                      'td',
                      null,
                      caseCnt > 0
                        ? h(
                            'button',
                            {
                              type: 'button',
                              className: 'tp-entity-ref tp-entity-ref-link tp-mono',
                              onClick: () => jumpCases(tp),
                            },
                            `${caseCnt} 条`,
                          )
                        : h('span', { className: 'tp-entity-ref-empty' }, '0'),
                    ),
                    h(
                      'td',
                      null,
                      h(
                        'div',
                        { className: 'tp-flex-row tp-flex-wrap tp-gap-1' },
                        h(Badge, { status: tp.status }),
                        tp.pendingUpdate
                          ? h(
                              'span',
                              {
                                className: 'tp-pill tp-pill-amber',
                                title: '上游需求已修订，编辑说明或确认无需修订后解除',
                              },
                              '待更新',
                            )
                          : null,
                      ),
                    ),
                    h(
                      'td',
                      null,
                      h(RowActions, {
                        direct: [
                          { label: '查看', onClick: () => openDrawer(tp) },
                          { label: '编辑', onClick: () => openDrawer(tp, true) },
                        ],
                        overflow: [
                          tp.status === 'draft'
                            ? {
                                label: '确认生效',
                                onClick: () => {
                                  void patchStatus(tp, 'confirmed')
                                },
                                disabled: busy,
                              }
                            : null,
                          tp.pendingUpdate
                            ? {
                                label: '确认无需修订',
                                onClick: () => {
                                  void confirmNoUpdate(tp.id)
                                },
                                disabled: busy,
                              }
                            : null,
                          {
                            label: 'AI 生成功能用例',
                            onClick: () => {
                              void openAiGenerateCases(tp)
                            },
                          },
                          caseCnt > 0 ? { label: `查看关联用例（${caseCnt}）`, onClick: () => jumpCases(tp) } : null,
                          tp.status !== 'deprecated'
                            ? {
                                label: '标记废弃',
                                onClick: () => {
                                  void patchStatus(tp, 'deprecated')
                                },
                                disabled: busy,
                              }
                            : {
                                label: '恢复草稿',
                                onClick: () => {
                                  void patchStatus(tp, 'draft')
                                },
                                disabled: busy,
                              },
                          {
                            label: '删除',
                            danger: true,
                            onClick: () => {
                              void removeTestpoint(tp)
                            },
                            disabled: busy,
                          },
                        ],
                      }),
                    ),
                  )
                }),
              ),
            )
          : h(Empty, {
              text: allItems.length === 0 ? '还没有测试点' : '没有匹配的测试点',
              hint: allItems.length === 0 ? '可以手工新建测试点，或在「项目文档」一键让 AI 拆解草稿。' : undefined,
              action:
                allItems.length === 0
                  ? h(
                      'div',
                      { className: 'tp-row-actions' },
                      h(
                        'button',
                        {
                          type: 'button',
                          className: 'tp-btn',
                          onClick: () => {
                            setError(null)
                            setCreateOpen(true)
                          },
                        },
                        '新建测试点',
                      ),
                      h(NavButton, { moduleId: 'testsuite', pageId: 'docs' }, '去项目文档'),
                    )
                  : undefined,
            }),
        items.length > 0 ? h(Pager, { page: pagedItems.page, total: items.length, onPage: pagedItems.setPage }) : null,
      ),
      activeItem
        ? h(
            Drawer,
            {
              title: editMode ? `编辑测试点 · ${activeItem.id}` : `${activeItem.id} · ${activeItem.title}`,
              subtitle: `${CATEGORY_LABEL[activeItem.category] ?? activeItem.category} · ${activeItem.priority}`,
              wide: true,
              backdropDismiss: !editMode,
              dirty:
                editMode &&
                (editTitle !== activeItem.title ||
                  editDescription !== (activeItem.description ?? '') ||
                  editModuleId !== (activeItem.moduleId ?? '') ||
                  editPriority !== activeItem.priority ||
                  editCategory !== activeItem.category),
              onClose: () => {
                setActiveId(null)
                setEditMode(false)
              },
              footer: editMode
                ? h(
                    'div',
                    { className: 'tp-drawer-foot-split' },
                    h('button', { type: 'button', className: 'tp-btn', onClick: () => setEditMode(false) }, '取消'),
                    h(
                      'button',
                      { type: 'submit', form: 'tp-tp-edit-form', className: 'tp-btn tp-btn-primary', disabled: busy },
                      busy ? '保存中…' : '保存修改',
                    ),
                  )
                : h(
                    'div',
                    { className: 'tp-drawer-foot-split' },
                    h(
                      'div',
                      { className: 'tp-drawer-foot-group' },
                      h(
                        'button',
                        { type: 'button', className: 'tp-btn tp-btn-sm', onClick: () => setEditMode(true) },
                        '编辑',
                      ),
                      h(
                        'button',
                        {
                          type: 'button',
                          className: 'tp-btn tp-btn-sm',
                          onClick: () => {
                            void openAiGenerateCases(activeItem)
                          },
                        },
                        'AI 生成用例',
                      ),
                      h(
                        'button',
                        { type: 'button', className: 'tp-btn tp-btn-sm', onClick: () => jumpCases(activeItem) },
                        `关联用例（${activeItem.caseCount ?? 0}）`,
                      ),
                      activeItem.status !== 'deprecated'
                        ? h(
                            'button',
                            {
                              type: 'button',
                              className: 'tp-btn tp-btn-sm',
                              disabled: busy,
                              onClick: () => {
                                void patchStatus(activeItem, 'deprecated')
                              },
                            },
                            '标记废弃',
                          )
                        : h(
                            'button',
                            {
                              type: 'button',
                              className: 'tp-btn tp-btn-sm',
                              disabled: busy,
                              onClick: () => {
                                void patchStatus(activeItem, 'draft')
                              },
                            },
                            '恢复草稿',
                          ),
                      h(
                        'button',
                        {
                          type: 'button',
                          className: 'tp-btn tp-btn-sm tp-btn-danger',
                          disabled: busy,
                          onClick: () => {
                            void removeTestpoint(activeItem)
                          },
                        },
                        '删除',
                      ),
                    ),
                    h(
                      'div',
                      { className: 'tp-drawer-foot-group' },
                      activeItem.pendingUpdate
                        ? h(
                            'button',
                            {
                              type: 'button',
                              className: 'tp-btn',
                              disabled: busy,
                              onClick: () => {
                                void confirmNoUpdate(activeItem.id)
                              },
                            },
                            '确认无需修订',
                          )
                        : null,
                      activeItem.status === 'draft'
                        ? h(
                            'button',
                            {
                              type: 'button',
                              className: 'tp-btn tp-btn-primary',
                              disabled: busy,
                              onClick: () => {
                                void patchStatus(activeItem, 'confirmed')
                              },
                            },
                            '确认生效',
                          )
                        : null,
                    ),
                  ),
            },
            h(ErrorBanner, { error }),
            editMode
              ? h(
                  'form',
                  { id: 'tp-tp-edit-form', className: 'tp-stack', onSubmit: saveEdit },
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
                    'div',
                    { className: 'tp-row' },
                    h(
                      Field,
                      { label: '分类' },
                      h(
                        Select,
                        {
                          className: 'tp-select',
                          value: editCategory,
                          onChange: (e: React.ChangeEvent<HTMLSelectElement>) => setEditCategory(e.target.value),
                        },
                        ...Object.entries(CATEGORY_LABEL).map(([value, label]) =>
                          h('option', { key: value, value }, label),
                        ),
                      ),
                    ),
                    h(
                      Field,
                      { label: '优先级' },
                      h(
                        Select,
                        {
                          className: 'tp-select',
                          value: editPriority,
                          onChange: (e: React.ChangeEvent<HTMLSelectElement>) => setEditPriority(e.target.value),
                        },
                        ...PRIORITY_OPTIONS.map((p) => h('option', { key: p, value: p }, p)),
                      ),
                    ),
                  ),
                  h(
                    Field,
                    { label: '所属功能模块' },
                    h(
                      Select,
                      {
                        className: 'tp-select',
                        value: editModuleId,
                        onChange: (e: React.ChangeEvent<HTMLSelectElement>) => setEditModuleId(e.target.value),
                      },
                      h('option', { value: '' }, '未指定模块'),
                      ...moduleItems.map((mod) =>
                        h('option', { key: mod.id, value: mod.id }, `${mod.name}（${mod.id}）`),
                      ),
                    ),
                  ),
                  h(
                    Field,
                    { label: '测试点详细说明' },
                    h('textarea', {
                      className: 'tp-input',
                      rows: 8,
                      value: editDescription,
                      placeholder: '业务规则、边界条件、输入约束与预期结果…',
                      onChange: (e: React.ChangeEvent<HTMLTextAreaElement>) => setEditDescription(e.target.value),
                    }),
                  ),
                )
              : h(
                  'div',
                  { className: 'tp-stack' },
                  h(
                    'div',
                    { className: 'tp-drawer-meta-bar' },
                    h(Badge, { status: activeItem.status }),
                    h(
                      'span',
                      { className: 'tp-pill tp-pill-gray' },
                      CATEGORY_LABEL[activeItem.category] ?? activeItem.category,
                    ),
                    h('span', { className: 'tp-pill tp-pill-gray tp-mono' }, activeItem.priority),
                    h(EntityRef, {
                      id: activeItem.moduleId,
                      name: activeItem.moduleId ? moduleMap.get(activeItem.moduleId) : null,
                      fallback: '未指定模块',
                    }),
                    h('span', null, `更新于 ${nowText(activeItem.updatedAt)}`),
                  ),
                  activeItem.pendingUpdate
                    ? h(
                        'div',
                        { className: 'tp-callout tp-callout-warn' },
                        h(
                          'span',
                          null,
                          '上游需求文档已修订：可点击「编辑」更新测试点说明（保存后自动清除待更新标记），或点击「确认无需修订」。',
                        ),
                      )
                    : null,
                  activeItem.docId
                    ? h(
                        DrawerSection,
                        { title: '来源需求文档' },
                        h(EntityRef, { id: activeItem.docId, name: docMap.get(activeItem.docId) ?? null }),
                      )
                    : null,
                  h(
                    DrawerSection,
                    { title: '测试点说明' },
                    activeItem.description?.trim()
                      ? renderMarkdown(h, String(activeItem.description ?? ''))
                      : h('div', { className: 'tp-hint' }, '暂无详细说明，点击「编辑」补充验证要点与边界条件。'),
                  ),
                ),
          )
        : null,
      createOpen
        ? h(
            Drawer,
            {
              title: '新建测试点',
              wide: true,
              dirty: Boolean(newTitle.trim() || newDescription.trim()),
              onClose: () => setCreateOpen(false),
              footer: h(
                'div',
                { className: 'tp-drawer-foot-split' },
                h('button', { type: 'button', className: 'tp-btn', onClick: () => setCreateOpen(false) }, '取消'),
                h(
                  'div',
                  { className: 'tp-drawer-foot-group' },
                  h(
                    'button',
                    { type: 'submit', form: 'tp-tp-create-form', className: 'tp-btn', disabled: busy },
                    busy ? '保存中…' : '保存草稿',
                  ),
                  h(
                    'button',
                    {
                      type: 'button',
                      className: 'tp-btn tp-btn-primary',
                      disabled: busy || !newTitle.trim(),
                      onClick: (e: React.MouseEvent) => {
                        void submitCreate(e, true)
                      },
                    },
                    '保存并确认',
                  ),
                ),
              ),
            },
            h(ErrorBanner, { error }),
            h(
              'form',
              { id: 'tp-tp-create-form', className: 'tp-stack', onSubmit: submitCreate },
              h(
                Field,
                { label: '标题' },
                h('input', {
                  className: 'tp-input',
                  value: newTitle,
                  onChange: (e: React.ChangeEvent<HTMLInputElement>) => setNewTitle(e.target.value),
                  placeholder: '例如：登录接口在错误密码时返回 401',
                  required: true,
                }),
              ),
              h(
                'div',
                { className: 'tp-row' },
                h(
                  Field,
                  { label: '分类' },
                  h(
                    Select,
                    {
                      className: 'tp-select',
                      value: newCategory,
                      onChange: (e: React.ChangeEvent<HTMLSelectElement>) => setNewCategory(e.target.value),
                    },
                    ...Object.entries(CATEGORY_LABEL).map(([value, label]) =>
                      h('option', { key: value, value }, label),
                    ),
                  ),
                ),
                h(
                  Field,
                  { label: '优先级' },
                  h(
                    Select,
                    {
                      className: 'tp-select',
                      value: newPriority,
                      onChange: (e: React.ChangeEvent<HTMLSelectElement>) => setNewPriority(e.target.value),
                    },
                    ...PRIORITY_OPTIONS.map((value) => h('option', { key: value, value }, value)),
                  ),
                ),
              ),
              h(
                'div',
                { className: 'tp-row' },
                h(
                  Field,
                  { label: '所属功能模块（可选）' },
                  h(
                    Select,
                    {
                      className: 'tp-select',
                      value: newModuleId,
                      onChange: (e: React.ChangeEvent<HTMLSelectElement>) => setNewModuleId(e.target.value),
                    },
                    h('option', { value: '' }, '未指定模块'),
                    ...moduleItems.map((mod) =>
                      h('option', { key: mod.id, value: mod.id }, `${mod.name}（${mod.id}）`),
                    ),
                  ),
                ),
                h(
                  Field,
                  { label: '来源文档（可选）' },
                  h(
                    Select,
                    {
                      className: 'tp-select',
                      value: newDocId,
                      onChange: (e: React.ChangeEvent<HTMLSelectElement>) => setNewDocId(e.target.value),
                    },
                    h('option', { value: '' }, '未指定文档'),
                    ...docItems.map((doc) => h('option', { key: doc.id, value: doc.id }, `${doc.title}（${doc.id}）`)),
                  ),
                ),
              ),
              h(
                Field,
                { label: '说明（可选）' },
                h('textarea', {
                  className: 'tp-input',
                  rows: 6,
                  value: newDescription,
                  onChange: (e: React.ChangeEvent<HTMLTextAreaElement>) => setNewDescription(e.target.value),
                  placeholder: '业务规则 / 边界条件 / 预期结果…',
                }),
              ),
            ),
          )
        : null,
    )
  }

  return { TestPointsTab }
}
