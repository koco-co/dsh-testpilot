/**
 * 业务规则视图：按功能模块归类的规则清单（详情/编辑抽屉、搜索与多维筛选、全选批量操作）。
 * 从 modules.ts 拆出，降低单文件体积与维护冲突面。
 */
import type React from 'react'
import type { ClientKit } from '../../kit.js'
import type { SortState } from '../../table.js'
import { renderMarkdown } from '../../ui/markdown.js'
import { createGenerationBanner, GENERATION_META, type GenerationFilterState } from '../../summary.js'
import {
  FUNCTIONAL_ACTIONS,
  type FunctionModuleItem,
  type BusinessRuleItem,
  type FunctionalFilterPayload,
} from './types.js'
import { toErrorMessage } from '../../../shared/utils.js'

export function createBusinessRulesSection(kit: ClientKit) {
  const {
    h,
    useState,
    useEffect,
    call,
    useLoad,
    usePageAction,
    usePageMemory,
    requestPageAction,
    nowText,
    Badge,
    Select,
    ErrorBanner,
    Empty,
    Field,
    StatCard,
    Drawer,
    DrawerSection,
    showToast,
    confirmDialog,
    RowActions,
    BatchBar,
    EntityRef,
    FilterBar,
    TableFrame,
    Pager,
    usePaged,
  } = kit

  const { GenerationBanner } = createGenerationBanner(kit)

  function BusinessRulesPage(): JSX.Element {
    const list = useLoad<{ items: BusinessRuleItem[] }>(() => call('/tp/api/business-rules'), [])
    const modulesQuery = useLoad<{ items: FunctionModuleItem[] }>(() => call('/tp/api/function-modules'), [])
    const [query, setQuery] = usePageMemory('rules:query', '')
    const [moduleFilter, setModuleFilter] = usePageMemory('rules:module', '')
    const [statusFilter, setStatusFilter] = usePageMemory('rules:status', '')
    const [pendingOnly, setPendingOnly] = usePageMemory('rules:pending', false)
    const [sort, setSort] = useState<SortState | null>(null)
    const [genFilter, setGenFilter] = useState<GenerationFilterState | null>(null)
    const [contextChip, setContextChip] = useState<string | null>(null)
    const [selectedIds, setSelectedIds] = useState<string[]>([])
    const [batchModuleId, setBatchModuleId] = useState('')

    const [activeId, setActiveId] = useState<string | null>(null)
    const [editMode, setEditMode] = useState(false)
    const [editModuleId, setEditModuleId] = useState('')
    const [editTitle, setEditTitle] = useState('')
    const [editContent, setEditContent] = useState('')

    const [createOpen, setCreateOpen] = useState(false)
    const [moduleId, setModuleId] = useState('')
    const [title, setTitle] = useState('')
    const [content, setContent] = useState('')
    const [busy, setBusy] = useState(false)
    const [error, setError] = useState<string | null>(null)
    const [message, setMessage] = useState<string | null>(null)
    useEffect(() => {
      if (message) showToast.success(message)
    }, [message])

    usePageAction<GenerationFilterState>(GENERATION_META.rule.action, (payload) => {
      if (payload && Array.isArray(payload.ids)) {
        setQuery('')
        setModuleFilter('')
        setStatusFilter('')
        setPendingOnly(false)
        setContextChip(null)
        setGenFilter(payload)
      }
    })
    usePageAction<FunctionalFilterPayload>(FUNCTIONAL_ACTIONS.filterRules, (payload) => {
      if (!payload) return
      setGenFilter(null)
      setQuery('')
      setModuleFilter(payload.moduleId ?? '')
      setStatusFilter(payload.status ?? '')
      setPendingOnly(Boolean(payload.pendingOnly))
      setContextChip(payload.label ?? (payload.moduleId ? `仅看模块 ${payload.moduleId}` : null))
      if (payload.openId) setActiveId(payload.openId)
    })

    const modules = modulesQuery.data?.items ?? []
    const items = list.data?.items ?? []
    const moduleMap = new Map(modules.map((m) => [m.id, m.name]))

    useEffect(() => {
      const valid = new Set(items.map((item) => item.id))
      setSelectedIds((prev) => prev.filter((id) => valid.has(id)))
    }, [items.length])

    const keyword = query.trim().toLowerCase()
    const genIdSet = genFilter ? new Set(genFilter.ids) : null
    const filtered = items.filter((item) => {
      if (genIdSet && !genIdSet.has(item.id)) return false
      if (genFilter?.mode === 'pending' && item.status !== 'draft') return false
      if (genFilter?.mode === 'confirmed' && item.status === 'draft') return false
      if (!genFilter && statusFilter && item.status !== statusFilter) return false
      if (moduleFilter === '__none__' && item.moduleId) return false
      if (moduleFilter && moduleFilter !== '__none__' && item.moduleId !== moduleFilter) return false
      if (pendingOnly && !item.pendingUpdate) return false
      if (keyword) {
        const modName = item.moduleId ? (moduleMap.get(item.moduleId) ?? '') : ''
        const hay = `${item.id} ${item.title} ${item.content ?? ''} ${item.moduleId ?? ''} ${modName}`.toLowerCase()
        if (!hay.includes(keyword)) return false
      }
      return true
    })
    const sorted = sort
      ? [...filtered].sort((a, b) => {
          const mul = sort.dir === 'asc' ? 1 : -1
          if (sort.key === 'status') return a.status.localeCompare(b.status) * mul
          if (sort.key === 'updatedAt') return (a.updatedAt ?? '').localeCompare(b.updatedAt ?? '') * mul
          return a.id.localeCompare(b.id) * mul
        })
      : filtered
    const pagedRules = usePaged(sorted)
    const activeRule = activeId ? (items.find((item) => item.id === activeId) ?? null) : null

    const openDrawer = (item: BusinessRuleItem, startEdit = false): void => {
      setActiveId(item.id)
      setEditModuleId(item.moduleId ?? '')
      setEditTitle(item.title)
      setEditContent(item.content ?? '')
      setEditMode(startEdit)
      setError(null)
    }

    const submitCreate = async (event: React.SyntheticEvent, confirmNow = false): Promise<void> => {
      event.preventDefault()
      if (!title.trim()) return
      setBusy(true)
      setError(null)
      setMessage(null)
      try {
        await call('/tp/api/business-rules', {
          method: 'POST',
          body: JSON.stringify({
            moduleId: moduleId || null,
            title: title.trim(),
            content: content.trim(),
            ...(confirmNow ? { status: 'confirmed' } : {}),
          }),
        })
        setMessage(confirmNow ? '业务规则已创建并确认。' : '业务规则已创建为草稿，确认后进入正式规则集。')
        setCreateOpen(false)
        setTitle('')
        setContent('')
        setModuleId('')
        list.reload()
      } catch (err) {
        setError(toErrorMessage(err))
      } finally {
        setBusy(false)
      }
    }

    const saveEdit = async (event: React.FormEvent): Promise<void> => {
      event.preventDefault()
      if (!activeRule || !editTitle.trim()) return
      setBusy(true)
      setError(null)
      try {
        await call(`/tp/api/business-rules/${activeRule.id}`, {
          method: 'PATCH',
          body: JSON.stringify({
            moduleId: editModuleId || null,
            title: editTitle.trim(),
            content: editContent.trim(),
            ...(typeof activeRule.version === 'number' ? { expectedVersion: activeRule.version } : {}),
          }),
        })
        setEditMode(false)
        setMessage(`已更新业务规则 ${activeRule.id}`)
        list.reload()
      } catch (err) {
        const msg = toErrorMessage(err)
        setError(msg)
        if (msg.includes('已被他处修改')) list.reload()
      } finally {
        setBusy(false)
      }
    }

    const removeRule = async (item: BusinessRuleItem): Promise<void> => {
      const confirmed = await confirmDialog(
        `删除业务规则「${item.title}」？删除后这条规则会从规则集与统计里消失；已生成的测试点、用例和运行记录都不受影响。`,
        { title: '删除业务规则', confirmLabel: '删除', danger: true },
      )
      if (!confirmed) return
      setBusy(true)
      setError(null)
      try {
        await call(`/tp/api/business-rules/${encodeURIComponent(item.id)}`, { method: 'DELETE' })
        if (activeId === item.id) setActiveId(null)
        setSelectedIds((prev) => prev.filter((id) => id !== item.id))
        setMessage(`已删除业务规则 ${item.id}`)
        list.reload()
      } catch (err) {
        setError(toErrorMessage(err))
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
          body: JSON.stringify({ kind: 'l2_onetime', action: 'rule_confirm_no_update', targetId: id }),
        })) as { credential?: { id: string } }
        await call(`/tp/api/business-rules/${encodeURIComponent(id)}/confirm-no-update`, {
          method: 'POST',
          body: JSON.stringify({ credentialId: cred.credential?.id }),
        })
        setMessage(`已确认 ${id} 无需修订`)
        list.reload()
      } catch (err) {
        setError(toErrorMessage(err))
      } finally {
        setBusy(false)
      }
    }

    const patchStatus = async (
      item: BusinessRuleItem,
      nextStatus: 'confirmed' | 'deprecated' | 'draft',
    ): Promise<void> => {
      setBusy(true)
      setError(null)
      try {
        await call(`/tp/api/business-rules/${item.id}`, {
          method: 'PATCH',
          body: JSON.stringify({
            status: nextStatus,
            ...(typeof item.version === 'number' ? { expectedVersion: item.version } : {}),
          }),
        })
        setMessage(
          nextStatus === 'confirmed'
            ? `已确认业务规则 ${item.id}`
            : nextStatus === 'deprecated'
              ? `已废弃业务规则 ${item.id}`
              : `已恢复 ${item.id} 为草稿`,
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

    const runBulkPatch = async (
      payload: { status?: 'confirmed' | 'deprecated'; moduleId?: string | null },
      okMsg: string,
    ): Promise<void> => {
      if (selectedIds.length === 0) return
      setBusy(true)
      setError(null)
      try {
        await call('/tp/api/business-rules/bulk', {
          method: 'PATCH',
          body: JSON.stringify({ ids: selectedIds, ...payload }),
        })
        setSelectedIds([])
        setBatchModuleId('')
        setMessage(okMsg)
        list.reload()
      } catch (err) {
        setError(toErrorMessage(err))
      } finally {
        setBusy(false)
      }
    }

    const runBulkDelete = async (): Promise<void> => {
      if (selectedIds.length === 0) return
      const ok = await confirmDialog(`确认删除选中的 ${selectedIds.length} 条业务规则？删除后不可恢复。`, {
        title: '批量删除业务规则',
        confirmLabel: '确认删除',
        danger: true,
      })
      if (!ok) return
      setBusy(true)
      setError(null)
      try {
        for (const id of selectedIds) {
          await call(`/tp/api/business-rules/${encodeURIComponent(id)}`, { method: 'DELETE' })
        }
        setSelectedIds([])
        setMessage(`已批量删除 ${selectedIds.length} 条业务规则`)
        list.reload()
      } catch (err) {
        setError(toErrorMessage(err))
      } finally {
        setBusy(false)
      }
    }

    const pageIds = pagedRules.items.map((item) => item.id)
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

    const confirmedCount = items.filter((item) => item.status === 'confirmed').length
    const coveredModules = new Set(items.map((item) => item.moduleId).filter((id): id is string => Boolean(id))).size
    const activeFilterCount = [
      query.trim(),
      moduleFilter,
      statusFilter,
      pendingOnly ? 'p' : '',
      genFilter ? 'g' : '',
    ].filter(Boolean).length

    return h(
      'div',
      { className: 'tp-stack' },
      h(ErrorBanner, { error: list.error ?? modulesQuery.error ?? error }),
      h(GenerationBanner, {
        kind: 'rule',
        activeFilter: genFilter,
        onFilter: (next) => {
          setGenFilter(next)
          if (next) {
            setModuleFilter('')
            setStatusFilter('')
            setContextChip(null)
          }
        },
        onShowDrafts: () => {
          setModuleFilter('')
          setStatusFilter('draft')
        },
        onConfirmed: () => list.reload(),
      }),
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
        { className: 'tp-grid' },
        h(StatCard, { label: '规则数', value: items.length }),
        h(StatCard, { label: '已确认', value: confirmedCount }),
        h(StatCard, { label: '覆盖模块数', value: coveredModules }),
      ),
      h(
        'div',
        { className: 'tp-panel' },
        h(
          'div',
          { className: 'tp-panel-head' },
          h(
            'h3',
            null,
            `业务规则（${filtered.length}${filtered.length !== items.length ? ` / ${items.length}` : ''}）`,
          ),
          h(
            'div',
            { className: 'tp-toolbar' },
            h(
              'button',
              {
                type: 'button',
                className: 'tp-btn tp-btn-primary',
                onClick: () => {
                  setModuleId(moduleFilter && moduleFilter !== '__none__' ? moduleFilter : '')
                  setError(null)
                  setCreateOpen(true)
                },
              },
              '新建业务规则',
            ),
          ),
        ),
        h(
          FilterBar,
          {
            activeCount: activeFilterCount,
            onReset: () => {
              setQuery('')
              setModuleFilter('')
              setStatusFilter('')
              setPendingOnly(false)
              setGenFilter(null)
              setContextChip(null)
            },
          },
          h('input', {
            className: 'tp-input tp-filter-search',
            value: query,
            onChange: (e: React.ChangeEvent<HTMLInputElement>) => setQuery(e.target.value),
            placeholder: '搜索编号、规则标题、内容或模块',
            'aria-label': '搜索业务规则',
          }),
          h(
            Select,
            {
              className: 'tp-select',
              value: moduleFilter,
              'aria-label': '按功能模块筛选',
              onChange: (event: React.ChangeEvent<HTMLSelectElement>) => {
                setContextChip(null)
                setModuleFilter(event.target.value)
              },
            },
            h('option', { value: '' }, '全部模块'),
            h('option', { value: '__none__' }, '未归类'),
            ...modules.map((module) =>
              h('option', { key: module.id, value: module.id }, `${module.name}（${module.id}）`),
            ),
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
                `仅看本轮${genFilter.mode === 'pending' ? '待确认' : genFilter.mode === 'confirmed' ? '已确认' : ''}（${filtered.length} 条）`,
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
              onClick: () => void runBulkPatch({ status: 'confirmed' }, `已批量确认 ${selectedIds.length} 条业务规则`),
            },
            '批量确认',
          ),
          h(
            'button',
            {
              type: 'button',
              className: 'tp-btn tp-btn-sm',
              disabled: busy,
              onClick: () => void runBulkPatch({ status: 'deprecated' }, `已批量废弃 ${selectedIds.length} 条业务规则`),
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
                    `已批量调整 ${selectedIds.length} 条规则的所属模块`,
                  )
              },
            },
            h('option', { value: '' }, '批量归属模块…'),
            h('option', { value: '__none__' }, '清除模块归属'),
            ...modules.map((m) => h('option', { key: m.id, value: m.id }, m.name)),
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
        items.length === 0
          ? h(Empty, {
              text: '暂无业务规则',
              hint: '关联功能模块后补充规则说明与边界条件。',
              action: h(
                'button',
                {
                  type: 'button',
                  className: 'tp-btn',
                  onClick: () => {
                    setModuleId(moduleFilter && moduleFilter !== '__none__' ? moduleFilter : '')
                    setError(null)
                    setCreateOpen(true)
                  },
                },
                '新建业务规则',
              ),
            })
          : filtered.length === 0
            ? h(Empty, { text: '暂无匹配的业务规则', hint: '请调整搜索词或筛选条件。' })
            : h(
                TableFrame,
                {
                  className: 'tp-table',
                  tableId: 'functional-business-rules',
                  sort,
                  onSortChange: (next: SortState | null) => {
                    setSort(next)
                    pagedRules.setPage(1)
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
                      width: '10%',
                      align: 'left',
                      compact: true,
                      narrow: 'secondary',
                      sortable: true,
                      sortKey: 'id',
                    },
                    { label: '业务规则', width: '32%', align: 'left', narrow: 'primary' },
                    { label: '所属模块', width: '16%', align: 'left', narrow: 'secondary' },
                    {
                      label: '状态',
                      width: '11%',
                      align: 'center',
                      compact: true,
                      narrow: 'badge',
                      sortable: true,
                      sortKey: 'status',
                    },
                    {
                      label: '更新时间',
                      width: '12%',
                      align: 'right',
                      optional: true,
                      compact: true,
                      narrow: 'hidden',
                      sortable: true,
                      sortKey: 'updatedAt',
                    },
                    { label: '操作', width: '15%', align: 'center' },
                  ],
                },
                h(
                  'tbody',
                  null,
                  pagedRules.items.map((item) =>
                    h(
                      'tr',
                      { key: item.id },
                      h(
                        'td',
                        null,
                        h('input', {
                          type: 'checkbox',
                          checked: selectedIds.includes(item.id),
                          'aria-label': `选择规则 ${item.id}`,
                          onChange: (e: React.ChangeEvent<HTMLInputElement>) => toggleOne(item.id, e.target.checked),
                        }),
                      ),
                      h('td', { className: 'tp-mono' }, item.id),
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
                              title: item.title,
                              onClick: () => openDrawer(item),
                            },
                            h('span', { className: 'tp-row-title-text' }, item.title),
                          ),
                          item.content
                            ? h(
                                'div',
                                { className: 'tp-row-sub-line' },
                                h('span', { className: 'tp-row-sub-clamp', title: item.content }, item.content),
                              )
                            : null,
                        ),
                      ),
                      h(
                        'td',
                        null,
                        h(EntityRef, {
                          id: item.moduleId,
                          name: item.moduleId ? moduleMap.get(item.moduleId) : null,
                          fallback: '未归类',
                          onClick: item.moduleId
                            ? () => {
                                setModuleFilter(item.moduleId ?? '')
                                setContextChip(`模块：${moduleMap.get(item.moduleId ?? '') ?? item.moduleId}`)
                              }
                            : undefined,
                        }),
                      ),
                      h(
                        'td',
                        null,
                        h(
                          'div',
                          { className: 'tp-flex-row tp-flex-wrap tp-gap-1' },
                          h(Badge, { status: item.status }),
                          item.pendingUpdate
                            ? h(
                                'span',
                                {
                                  className: 'tp-pill tp-pill-amber',
                                  title: '上游需求已修订，编辑规则或确认无需修订后解除',
                                },
                                '待更新',
                              )
                            : null,
                        ),
                      ),
                      h('td', { className: 'tp-hint tp-nowrap' }, nowText(item.updatedAt)),
                      h(
                        'td',
                        null,
                        h(RowActions, {
                          direct: [
                            { label: '查看', onClick: () => openDrawer(item) },
                            { label: '编辑', onClick: () => openDrawer(item, true) },
                          ],
                          overflow: [
                            item.status === 'draft'
                              ? {
                                  label: '确认生效',
                                  onClick: () => {
                                    void patchStatus(item, 'confirmed')
                                  },
                                  disabled: busy,
                                }
                              : null,
                            item.pendingUpdate
                              ? {
                                  label: '确认无需修订',
                                  onClick: () => {
                                    void confirmNoUpdate(item.id)
                                  },
                                  disabled: busy,
                                }
                              : null,
                            item.moduleId
                              ? {
                                  label: '查看本模块测试点',
                                  onClick: () =>
                                    requestPageAction('testsuite', 'testpoints', FUNCTIONAL_ACTIONS.filterTestpoints, {
                                      moduleId: item.moduleId ?? undefined,
                                      label: `模块：${moduleMap.get(item.moduleId ?? '') ?? item.moduleId}`,
                                    }),
                                }
                              : null,
                            item.status !== 'deprecated'
                              ? {
                                  label: '标记废弃',
                                  onClick: () => {
                                    void patchStatus(item, 'deprecated')
                                  },
                                  disabled: busy,
                                }
                              : {
                                  label: '恢复草稿',
                                  onClick: () => {
                                    void patchStatus(item, 'draft')
                                  },
                                  disabled: busy,
                                },
                            {
                              label: '删除',
                              danger: true,
                              onClick: () => {
                                void removeRule(item)
                              },
                              disabled: busy,
                            },
                          ],
                        }),
                      ),
                    ),
                  ),
                ),
              ),
        filtered.length > 0
          ? h(Pager, { page: pagedRules.page, total: filtered.length, onPage: pagedRules.setPage })
          : null,
      ),
      activeRule
        ? h(
            Drawer,
            {
              title: editMode ? `编辑业务规则 · ${activeRule.id}` : `${activeRule.id} · ${activeRule.title}`,
              subtitle: activeRule.moduleId
                ? `所属模块：${moduleMap.get(activeRule.moduleId) ?? activeRule.moduleId}（${activeRule.moduleId}）`
                : '未归类',
              wide: true,
              backdropDismiss: !editMode,
              dirty:
                editMode &&
                (editTitle !== activeRule.title ||
                  editContent !== (activeRule.content ?? '') ||
                  editModuleId !== (activeRule.moduleId ?? '')),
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
                      { type: 'submit', form: 'tp-rule-edit-form', className: 'tp-btn tp-btn-primary', disabled: busy },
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
                        '编辑规则',
                      ),
                      activeRule.moduleId
                        ? h(
                            'button',
                            {
                              type: 'button',
                              className: 'tp-btn tp-btn-sm',
                              onClick: () =>
                                requestPageAction('testsuite', 'testpoints', FUNCTIONAL_ACTIONS.filterTestpoints, {
                                  moduleId: activeRule.moduleId ?? undefined,
                                  label: `模块：${moduleMap.get(activeRule.moduleId ?? '') ?? activeRule.moduleId}`,
                                }),
                            },
                            '本模块测试点',
                          )
                        : null,
                      activeRule.status !== 'deprecated'
                        ? h(
                            'button',
                            {
                              type: 'button',
                              className: 'tp-btn tp-btn-sm',
                              disabled: busy,
                              onClick: () => {
                                void patchStatus(activeRule, 'deprecated')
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
                                void patchStatus(activeRule, 'draft')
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
                            void removeRule(activeRule)
                          },
                        },
                        '删除',
                      ),
                    ),
                    h(
                      'div',
                      { className: 'tp-drawer-foot-group' },
                      activeRule.pendingUpdate
                        ? h(
                            'button',
                            {
                              type: 'button',
                              className: 'tp-btn',
                              disabled: busy,
                              onClick: () => {
                                void confirmNoUpdate(activeRule.id)
                              },
                            },
                            '确认无需修订',
                          )
                        : null,
                      activeRule.status === 'draft'
                        ? h(
                            'button',
                            {
                              type: 'button',
                              className: 'tp-btn tp-btn-primary',
                              disabled: busy,
                              onClick: () => {
                                void patchStatus(activeRule, 'confirmed')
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
                  { id: 'tp-rule-edit-form', className: 'tp-stack', onSubmit: saveEdit },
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
                      ...modules.map((m) => h('option', { key: m.id, value: m.id }, `${m.name}（${m.id}）`)),
                    ),
                  ),
                  h(
                    Field,
                    { label: '规则标题' },
                    h('input', {
                      className: 'tp-input',
                      value: editTitle,
                      required: true,
                      onChange: (e: React.ChangeEvent<HTMLInputElement>) => setEditTitle(e.target.value),
                    }),
                  ),
                  h(
                    Field,
                    { label: '规则详细说明' },
                    h('textarea', {
                      className: 'tp-input',
                      rows: 10,
                      value: editContent,
                      placeholder: '规则的适用范围、边界条件与验收口径',
                      onChange: (e: React.ChangeEvent<HTMLTextAreaElement>) => setEditContent(e.target.value),
                    }),
                  ),
                )
              : h(
                  'div',
                  { className: 'tp-stack' },
                  h(
                    'div',
                    { className: 'tp-drawer-meta-bar' },
                    h(Badge, { status: activeRule.status }),
                    h(EntityRef, {
                      id: activeRule.moduleId,
                      name: activeRule.moduleId ? moduleMap.get(activeRule.moduleId) : null,
                      fallback: '未归类',
                    }),
                    h('span', null, `更新于 ${nowText(activeRule.updatedAt)}`),
                  ),
                  activeRule.pendingUpdate
                    ? h(
                        'div',
                        { className: 'tp-callout tp-callout-warn' },
                        h(
                          'span',
                          null,
                          '上游需求已修订：点击「编辑规则」更新内容将自动清除待更新标记，或确认无需修订。',
                        ),
                      )
                    : null,
                  h(
                    DrawerSection,
                    { title: '规则说明' },
                    activeRule.content?.trim()
                      ? renderMarkdown(h, String(activeRule.content ?? ''))
                      : h('div', { className: 'tp-hint' }, '暂无详细说明，点击「编辑规则」补充边界条件与验收口径。'),
                  ),
                ),
          )
        : null,
      createOpen
        ? h(
            Drawer,
            {
              title: '新建业务规则',
              wide: true,
              dirty: Boolean(title.trim() || content.trim()),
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
                    { type: 'submit', form: 'tp-rule-create-form', className: 'tp-btn', disabled: busy },
                    busy ? '保存中…' : '保存草稿',
                  ),
                  h(
                    'button',
                    {
                      type: 'button',
                      className: 'tp-btn tp-btn-primary',
                      disabled: busy || !title.trim(),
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
              { id: 'tp-rule-create-form', className: 'tp-stack', onSubmit: submitCreate },
              h(
                Field,
                { label: '所属功能模块' },
                h(
                  Select,
                  {
                    className: 'tp-select',
                    value: moduleId,
                    onChange: (event: React.ChangeEvent<HTMLSelectElement>) => setModuleId(event.target.value),
                  },
                  h('option', { value: '' }, '未指定模块'),
                  ...modules.map((module) =>
                    h('option', { key: module.id, value: module.id }, `${module.name}（${module.id}）`),
                  ),
                ),
              ),
              h(
                Field,
                { label: '规则标题' },
                h('input', {
                  className: 'tp-input',
                  value: title,
                  onChange: (event: React.ChangeEvent<HTMLInputElement>) => setTitle(event.target.value),
                  placeholder: '例如：密码连续错误 5 次锁定 15 分钟',
                  required: true,
                }),
              ),
              h(
                Field,
                { label: '规则说明（可选）' },
                h('textarea', {
                  className: 'tp-input',
                  rows: 8,
                  value: content,
                  onChange: (event: React.ChangeEvent<HTMLTextAreaElement>) => setContent(event.target.value),
                  placeholder: '规则的适用范围、边界条件与验收口径',
                }),
              ),
            ),
          )
        : null,
    )
  }

  return { BusinessRulesPage }
}
