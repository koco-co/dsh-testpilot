/**
 * 功能模块与业务规则视图。
 */
import type React from 'react'
import type { ClientKit } from '../../kit.js'
import type { SortState } from '../../table.js'
import { renderMarkdown } from '../../ui/markdown.js'
import {
  FUNCTIONAL_ACTIONS,
  type CaseItem,
  type FunctionModuleItem,
  type BusinessRuleItem,
  type ClarificationItem,
  type FunctionalFilterPayload,
  type TpItem,
} from './types.js'
import { toErrorMessage } from '../../../shared/utils.js'
import { createBusinessRulesSection } from './business-rules.js'

export function createModulesSection(kit: ClientKit) {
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
    FilterBar,
    TableFrame,
    Pager,
    usePaged,
    startTestModeAiTask,
  } = kit

  const REVIEW_LABEL: Record<string, string> = { pending: '待评审', passed: '评审通过', rejected: '评审不通过' }

  function ReviewBadge({ review }: { review: string }): JSX.Element {
    const className =
      review === 'passed' ? 'tp-badge-confirmed' : review === 'rejected' ? 'tp-badge-failed' : 'tp-badge-draft'
    return h('span', { className: `tp-badge ${className}` }, REVIEW_LABEL[review] ?? review)
  }

  /** 功能模块：清单 + 详情聚合抽屉（规则/测试点/用例/待澄清）+ 带上下文跨页跳转。 */
  function FunctionModulesPage(): JSX.Element {
    const list = useLoad<{ items: FunctionModuleItem[] }>(() => call('/tp/api/function-modules'), [])
    const [query, setQuery] = usePageMemory('modules:query', '')
    const [statusFilter, setStatusFilter] = usePageMemory('modules:status', '')
    const [sort, setSort] = useState<SortState | null>(null)
    const [createOpen, setCreateOpen] = useState(false)
    const [newName, setNewName] = useState('')
    const [newDesc, setNewDesc] = useState('')

    const [activeId, setActiveId] = useState<string | null>(null)
    const [editMode, setEditMode] = useState(false)
    const [editName, setEditName] = useState('')
    const [editDesc, setEditDesc] = useState('')
    const [aggData, setAggData] = useState<{
      loading: boolean
      rules: BusinessRuleItem[]
      points: TpItem[]
      cases: CaseItem[]
      clarifications: ClarificationItem[]
    }>({ loading: false, rules: [], points: [], cases: [], clarifications: [] })

    const [busy, setBusy] = useState(false)
    const [error, setError] = useState<string | null>(null)
    const [message, setMessage] = useState<string | null>(null)
    useEffect(() => {
      if (message) showToast.success(message)
    }, [message])

    usePageAction<FunctionalFilterPayload>(FUNCTIONAL_ACTIONS.filterModules, (payload) => {
      if (!payload) return
      if (payload.status) setStatusFilter(payload.status)
      if (payload.openId) setActiveId(payload.openId)
    })

    const items = list.data?.items ?? []
    const keyword = query.trim().toLowerCase()
    const filtered = items.filter((item) => {
      if (statusFilter && item.status !== statusFilter) return false
      if (keyword) {
        const hay = `${item.id} ${item.name} ${item.description ?? ''}`.toLowerCase()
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
    const pagedModules = usePaged(sorted)
    const activeModule = activeId ? (items.find((item) => item.id === activeId) ?? null) : null

    useEffect(() => {
      if (!activeId) return
      let canceled = false
      setAggData((prev) => ({ ...prev, loading: true }))
      void Promise.all([
        call(`/tp/api/business-rules?moduleId=${encodeURIComponent(activeId)}`).catch(() => ({ items: [] })),
        call('/tp/api/testpoints?limit=1000').catch(() => ({ items: [] })),
        call('/tp/api/cases?limit=1000').catch(() => ({ items: [] })),
        call(`/tp/api/clarifications?moduleId=${encodeURIComponent(activeId)}`).catch(() => ({ items: [] })),
      ]).then(([rulesRes, pointsRes, casesRes, clarsRes]) => {
        if (canceled) return
        setAggData({
          loading: false,
          rules: (rulesRes?.items ?? []) as BusinessRuleItem[],
          points: ((pointsRes?.items ?? []) as TpItem[]).filter((p) => p.moduleId === activeId),
          cases: ((casesRes?.items ?? []) as CaseItem[]).filter((c) => c.moduleId === activeId),
          clarifications: (clarsRes?.items ?? []) as ClarificationItem[],
        })
      })
      return () => {
        canceled = true
      }
    }, [activeId])

    const openDetail = (item: FunctionModuleItem, startEdit = false): void => {
      setActiveId(item.id)
      setEditName(item.name)
      setEditDesc(item.description ?? '')
      setEditMode(startEdit)
      setError(null)
    }

    const submitCreate = async (event: React.FormEvent): Promise<void> => {
      event.preventDefault()
      if (!newName.trim()) return
      setBusy(true)
      setError(null)
      try {
        const res = await call('/tp/api/function-modules', {
          method: 'POST',
          body: JSON.stringify({ name: newName.trim(), description: newDesc.trim() }),
        })
        setMessage(`已新建功能模块 ${res?.item?.id ?? ''}（草稿）`)
        setCreateOpen(false)
        setNewName('')
        setNewDesc('')
        list.reload()
      } catch (err) {
        setError(toErrorMessage(err))
      } finally {
        setBusy(false)
      }
    }

    const submitEdit = async (event: React.FormEvent): Promise<void> => {
      event.preventDefault()
      if (!activeModule || !editName.trim()) return
      setBusy(true)
      setError(null)
      try {
        await call(`/tp/api/function-modules/${activeModule.id}`, {
          method: 'PATCH',
          body: JSON.stringify({
            name: editName.trim(),
            description: editDesc.trim(),
            ...(typeof activeModule.version === 'number' ? { expectedVersion: activeModule.version } : {}),
          }),
        })
        setEditMode(false)
        setMessage(`已更新功能模块 ${activeModule.id}`)
        list.reload()
      } catch (err) {
        const msg = toErrorMessage(err)
        setError(msg)
        if (msg.includes('已被他处修改')) list.reload()
      } finally {
        setBusy(false)
      }
    }

    const patchStatus = async (
      item: FunctionModuleItem,
      nextStatus: 'confirmed' | 'deprecated' | 'draft',
    ): Promise<void> => {
      setBusy(true)
      setError(null)
      try {
        await call(`/tp/api/function-modules/${item.id}`, {
          method: 'PATCH',
          body: JSON.stringify({
            status: nextStatus,
            ...(typeof item.version === 'number' ? { expectedVersion: item.version } : {}),
          }),
        })
        setMessage(
          nextStatus === 'confirmed'
            ? `已确认功能模块 ${item.id}`
            : nextStatus === 'deprecated'
              ? `已废弃功能模块 ${item.id}`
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

    const removeModule = async (item: FunctionModuleItem): Promise<void> => {
      const ok = await confirmDialog(
        `确认删除功能模块「${item.id} · ${item.name}」？若仍存在关联规则、测试点、用例或待澄清事项将阻止删除，可先解绑或标记废弃。`,
        {
          title: '删除功能模块',
          confirmLabel: '确认删除',
          danger: true,
        },
      )
      if (!ok) return
      setBusy(true)
      setError(null)
      try {
        await call(`/tp/api/function-modules/${encodeURIComponent(item.id)}`, { method: 'DELETE' })
        if (activeId === item.id) setActiveId(null)
        setMessage(`已删除功能模块 ${item.id}`)
        list.reload()
      } catch (err) {
        setError(toErrorMessage(err))
      } finally {
        setBusy(false)
      }
    }

    const aiDesignModule = async (item: FunctionModuleItem): Promise<void> => {
      try {
        await startTestModeAiTask({
          title: `补全功能模块「${item.name}」（${item.id}）的业务规则与测试点设计`,
          skill: 'requirement-design',
          context: [
            `功能模块：${item.id} · ${item.name}`,
            item.description ? `模块说明：${item.description}` : '',
            `当前资产：业务规则 ${item.ruleCount} 条 / 测试点 ${item.testpointCount ?? 0} 个 / 测试用例 ${item.caseCount} 条 / 待澄清 ${item.openClarificationCount ?? 0} 条`,
          ]
            .filter(Boolean)
            .join('\n'),
          instruction: [
            `1. 先查重模块 ${item.id} 既有的业务规则、测试点与待澄清事项，避免重复创建。`,
            `2. 结合当前工作区需求文档，为 ${item.id} 补全缺失的业务规则与 5 维度测试点草稿（全部保持 draft 状态并绑定 moduleId="${item.id}"）。`,
            '3. 存在歧义的边界条件通过 `tp draft clarifications --stdin` 写入结构化待澄清事项。',
          ].join('\n'),
        })
      } catch (err) {
        setError(toErrorMessage(err))
      }
    }

    const confirmedCount = items.filter((item) => item.status === 'confirmed').length
    const ruleTotal = items.reduce((sum, item) => sum + item.ruleCount, 0)
    const tpTotal = items.reduce((sum, item) => sum + (item.testpointCount ?? 0), 0)
    const caseTotal = items.reduce((sum, item) => sum + item.caseCount, 0)
    const activeFilterCount = [query.trim(), statusFilter].filter(Boolean).length

    return h(
      'div',
      { className: 'tp-stack' },
      h(ErrorBanner, { error: list.error ?? error }),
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
        h(StatCard, { label: '功能模块数', value: items.length }),
        h(StatCard, { label: '已确认', value: confirmedCount }),
        h(StatCard, { label: '业务规则 / 测试点', value: `${ruleTotal} / ${tpTotal}` }),
        h(StatCard, { label: '测试用例数', value: caseTotal }),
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
            `功能模块（${filtered.length}${filtered.length !== items.length ? ` / ${items.length}` : ''}）`,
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
                  setError(null)
                  setCreateOpen(true)
                },
              },
              '新建功能模块',
            ),
          ),
        ),
        h(
          FilterBar,
          {
            activeCount: activeFilterCount,
            onReset: () => {
              setQuery('')
              setStatusFilter('')
            },
          },
          h('input', {
            className: 'tp-input tp-filter-search',
            value: query,
            onChange: (event: React.ChangeEvent<HTMLInputElement>) => setQuery(event.target.value),
            placeholder: '搜索编号、名称或说明',
            'aria-label': '搜索功能模块',
          }),
          h(
            Select,
            {
              className: 'tp-select',
              value: statusFilter,
              'aria-label': '按状态筛选',
              onChange: (e: React.ChangeEvent<HTMLSelectElement>) => setStatusFilter(e.target.value),
            },
            h('option', { value: '' }, '全部状态'),
            h('option', { value: 'draft' }, '草稿'),
            h('option', { value: 'confirmed' }, '已确认'),
            h('option', { value: 'deprecated' }, '已废弃'),
          ),
        ),
        items.length === 0
          ? h(Empty, {
              text: '暂无功能模块',
              hint: '先新建功能模块，再拆分业务规则与测试用例。',
              action: h(
                'button',
                {
                  type: 'button',
                  className: 'tp-btn',
                  onClick: () => {
                    setError(null)
                    setCreateOpen(true)
                  },
                },
                '新建功能模块',
              ),
            })
          : filtered.length === 0
            ? h(Empty, { text: '暂无匹配的功能模块', hint: '请调整搜索词或状态筛选。' })
            : h(
                TableFrame,
                {
                  className: 'tp-table',
                  tableId: 'functional-modules',
                  sort,
                  onSortChange: (next: SortState | null) => {
                    setSort(next)
                    pagedModules.setPage(1)
                  },
                  columns: [
                    {
                      label: '编号',
                      width: '10%',
                      align: 'left',
                      compact: true,
                      narrow: 'secondary',
                      sortable: true,
                      sortKey: 'id',
                    },
                    { label: '功能模块', width: '24%', align: 'left', narrow: 'primary' },
                    {
                      label: '状态',
                      width: '9%',
                      align: 'center',
                      compact: true,
                      narrow: 'badge',
                      sortable: true,
                      sortKey: 'status',
                    },
                    { label: '规则', width: '7%', align: 'right', compact: true, narrow: 'secondary' },
                    { label: '测试点', width: '8%', align: 'right', compact: true, narrow: 'hidden' },
                    { label: '用例', width: '7%', align: 'right', compact: true, narrow: 'hidden' },
                    { label: '待澄清', width: '8%', align: 'right', compact: true, narrow: 'hidden' },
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
                  pagedModules.items.map((item) =>
                    h(
                      'tr',
                      { key: item.id },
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
                              title: item.name,
                              onClick: () => openDetail(item),
                            },
                            h('span', { className: 'tp-row-title-text' }, item.name),
                          ),
                          item.description
                            ? h(
                                'div',
                                { className: 'tp-row-sub-line' },
                                h('span', { className: 'tp-row-sub-clamp', title: item.description }, item.description),
                              )
                            : null,
                        ),
                      ),
                      h('td', null, h(Badge, { status: item.status })),
                      h('td', { className: 'tp-mono', 'data-tp-xs-label': '规则' }, String(item.ruleCount)),
                      h('td', { className: 'tp-mono' }, String(item.testpointCount ?? 0)),
                      h('td', { className: 'tp-mono' }, String(item.caseCount)),
                      h(
                        'td',
                        null,
                        (item.openClarificationCount ?? 0) > 0
                          ? h(
                              'span',
                              { className: 'tp-pill tp-pill-amber tp-mono' },
                              String(item.openClarificationCount),
                            )
                          : h('span', { className: 'tp-entity-ref-empty tp-mono' }, '0'),
                      ),
                      h('td', { className: 'tp-hint' }, nowText(item.updatedAt)),
                      h(
                        'td',
                        null,
                        h(RowActions, {
                          direct: [
                            { label: '详情', onClick: () => openDetail(item) },
                            { label: '编辑', onClick: () => openDetail(item, true) },
                          ],
                          overflow: [
                            item.status === 'draft'
                              ? {
                                  label: '确认草稿',
                                  onClick: () => {
                                    void patchStatus(item, 'confirmed')
                                  },
                                  disabled: busy,
                                }
                              : null,
                            {
                              label: 'AI 补全设计',
                              onClick: () => {
                                void aiDesignModule(item)
                              },
                            },
                            {
                              label: '查看业务规则',
                              onClick: () =>
                                requestPageAction('testsuite', 'business-rules', FUNCTIONAL_ACTIONS.filterRules, {
                                  moduleId: item.id,
                                  label: `模块：${item.name}`,
                                }),
                            },
                            {
                              label: '查看测试点',
                              onClick: () =>
                                requestPageAction('testsuite', 'testpoints', FUNCTIONAL_ACTIONS.filterTestpoints, {
                                  moduleId: item.id,
                                  label: `模块：${item.name}`,
                                }),
                            },
                            {
                              label: '查看测试用例',
                              onClick: () =>
                                requestPageAction('testsuite', 'cases', FUNCTIONAL_ACTIONS.filterCases, {
                                  moduleId: item.id,
                                  label: `模块：${item.name}`,
                                }),
                            },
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
                                void removeModule(item)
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
          ? h(Pager, { page: pagedModules.page, total: filtered.length, onPage: pagedModules.setPage })
          : null,
      ),
      activeModule
        ? h(
            Drawer,
            {
              title: editMode ? `编辑功能模块 · ${activeModule.id}` : `${activeModule.id} · ${activeModule.name}`,
              subtitle: `规则 ${activeModule.ruleCount} · 测试点 ${activeModule.testpointCount ?? 0} · 用例 ${activeModule.caseCount} · 待澄清 ${activeModule.openClarificationCount ?? 0}`,
              wide: true,
              backdropDismiss: !editMode,
              dirty: editMode && (editName !== activeModule.name || editDesc !== (activeModule.description ?? '')),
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
                      { type: 'submit', form: 'tp-mod-edit-form', className: 'tp-btn tp-btn-primary', disabled: busy },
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
                        '编辑模块',
                      ),
                      h(
                        'button',
                        {
                          type: 'button',
                          className: 'tp-btn tp-btn-sm',
                          onClick: () => {
                            void aiDesignModule(activeModule)
                          },
                        },
                        'AI 补全设计',
                      ),
                      activeModule.status !== 'deprecated'
                        ? h(
                            'button',
                            {
                              type: 'button',
                              className: 'tp-btn tp-btn-sm',
                              disabled: busy,
                              onClick: () => {
                                void patchStatus(activeModule, 'deprecated')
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
                                void patchStatus(activeModule, 'draft')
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
                            void removeModule(activeModule)
                          },
                        },
                        '删除',
                      ),
                    ),
                    h(
                      'div',
                      { className: 'tp-drawer-foot-group' },
                      activeModule.status === 'draft'
                        ? h(
                            'button',
                            {
                              type: 'button',
                              className: 'tp-btn tp-btn-primary',
                              disabled: busy,
                              onClick: () => {
                                void patchStatus(activeModule, 'confirmed')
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
                  { id: 'tp-mod-edit-form', className: 'tp-stack', onSubmit: submitEdit },
                  h(
                    Field,
                    { label: '功能模块名称' },
                    h('input', {
                      className: 'tp-input',
                      value: editName,
                      required: true,
                      onChange: (e: React.ChangeEvent<HTMLInputElement>) => setEditName(e.target.value),
                    }),
                  ),
                  h(
                    Field,
                    { label: '业务范围说明' },
                    h('textarea', {
                      className: 'tp-input',
                      rows: 6,
                      value: editDesc,
                      placeholder: '说明该模块覆盖的业务边界与核心职责',
                      onChange: (e: React.ChangeEvent<HTMLTextAreaElement>) => setEditDesc(e.target.value),
                    }),
                  ),
                )
              : h(
                  'div',
                  { className: 'tp-stack' },
                  h(
                    'div',
                    { className: 'tp-drawer-meta-bar' },
                    h(Badge, { status: activeModule.status }),
                    h('span', null, `更新于 ${nowText(activeModule.updatedAt)}`),
                  ),
                  h(
                    DrawerSection,
                    { title: '模块说明' },
                    activeModule.description?.trim()
                      ? renderMarkdown(h, String(activeModule.description ?? ''))
                      : h('div', { className: 'tp-hint' }, '暂无模块说明，点击「编辑模块」补充。'),
                  ),
                  h(
                    DrawerSection,
                    { title: `业务规则（${aggData.rules.length}）` },
                    aggData.loading
                      ? h('div', { className: 'tp-hint' }, '加载中…')
                      : aggData.rules.length === 0
                        ? h('div', { className: 'tp-hint' }, '该模块暂无业务规则')
                        : h(
                            'div',
                            { className: 'tp-stack tp-gap-1' },
                            aggData.rules
                              .slice(0, 5)
                              .map((r) =>
                                h(
                                  'div',
                                  { key: r.id, className: 'tp-row tp-flex-between' },
                                  h('span', { className: 'tp-row-sub-clamp' }, `${r.id} · ${r.title}`),
                                  h(Badge, { status: r.status }),
                                ),
                              ),
                          ),
                    h(
                      'div',
                      { className: 'tp-mt-1' },
                      h(
                        'button',
                        {
                          type: 'button',
                          className: 'tp-btn tp-btn-sm',
                          onClick: () =>
                            requestPageAction('testsuite', 'business-rules', FUNCTIONAL_ACTIONS.filterRules, {
                              moduleId: activeModule.id,
                              label: `模块：${activeModule.name}`,
                            }),
                        },
                        '去业务规则页管理 →',
                      ),
                    ),
                  ),
                  h(
                    DrawerSection,
                    { title: `测试点（${aggData.points.length}）` },
                    aggData.loading
                      ? h('div', { className: 'tp-hint' }, '加载中…')
                      : aggData.points.length === 0
                        ? h('div', { className: 'tp-hint' }, '该模块暂无测试点')
                        : h(
                            'div',
                            { className: 'tp-stack tp-gap-1' },
                            aggData.points
                              .slice(0, 5)
                              .map((p) =>
                                h(
                                  'div',
                                  { key: p.id, className: 'tp-row tp-flex-between' },
                                  h('span', { className: 'tp-row-sub-clamp' }, `${p.id} · ${p.title}`),
                                  h(Badge, { status: p.status }),
                                ),
                              ),
                          ),
                    h(
                      'div',
                      { className: 'tp-mt-1' },
                      h(
                        'button',
                        {
                          type: 'button',
                          className: 'tp-btn tp-btn-sm',
                          onClick: () =>
                            requestPageAction('testsuite', 'testpoints', FUNCTIONAL_ACTIONS.filterTestpoints, {
                              moduleId: activeModule.id,
                              label: `模块：${activeModule.name}`,
                            }),
                        },
                        '去测试点页管理 →',
                      ),
                    ),
                  ),
                  h(
                    DrawerSection,
                    { title: `测试用例（${aggData.cases.length}）` },
                    aggData.loading
                      ? h('div', { className: 'tp-hint' }, '加载中…')
                      : aggData.cases.length === 0
                        ? h('div', { className: 'tp-hint' }, '该模块暂无测试用例')
                        : h(
                            'div',
                            { className: 'tp-stack tp-gap-1' },
                            aggData.cases
                              .slice(0, 5)
                              .map((c) =>
                                h(
                                  'div',
                                  { key: c.id, className: 'tp-row tp-flex-between' },
                                  h('span', { className: 'tp-row-sub-clamp' }, `${c.id} · ${c.title}`),
                                  h(ReviewBadge, { review: c.review }),
                                ),
                              ),
                          ),
                    h(
                      'div',
                      { className: 'tp-mt-1' },
                      h(
                        'button',
                        {
                          type: 'button',
                          className: 'tp-btn tp-btn-sm',
                          onClick: () =>
                            requestPageAction('testsuite', 'cases', FUNCTIONAL_ACTIONS.filterCases, {
                              moduleId: activeModule.id,
                              label: `模块：${activeModule.name}`,
                            }),
                        },
                        '去测试用例页管理 →',
                      ),
                    ),
                  ),
                  h(
                    DrawerSection,
                    {
                      title: `待澄清事项（${aggData.clarifications.filter((c) => c.status === 'open').length} 条待处理）`,
                    },
                    aggData.loading
                      ? h('div', { className: 'tp-hint' }, '加载中…')
                      : aggData.clarifications.length === 0
                        ? h('div', { className: 'tp-hint' }, '该模块暂无待澄清事项')
                        : h(
                            'div',
                            { className: 'tp-stack tp-gap-1' },
                            aggData.clarifications
                              .slice(0, 5)
                              .map((c) =>
                                h(
                                  'div',
                                  { key: c.id, className: 'tp-row tp-flex-between' },
                                  h('span', { className: 'tp-row-sub-clamp' }, `${c.id} · ${c.title}`),
                                  h(Badge, { status: c.status }),
                                ),
                              ),
                          ),
                    h(
                      'div',
                      { className: 'tp-mt-1' },
                      h(
                        'button',
                        {
                          type: 'button',
                          className: 'tp-btn tp-btn-sm',
                          onClick: () =>
                            requestPageAction('testsuite', 'clarifications', FUNCTIONAL_ACTIONS.filterClarifications, {
                              moduleId: activeModule.id,
                              label: `模块：${activeModule.name}`,
                            }),
                        },
                        '去待澄清页处理 →',
                      ),
                    ),
                  ),
                ),
          )
        : null,
      createOpen
        ? h(
            Drawer,
            {
              title: '新建功能模块',
              wide: true,
              dirty: Boolean(newName.trim() || newDesc.trim()),
              onClose: () => setCreateOpen(false),
              footer: h(
                'div',
                { className: 'tp-drawer-foot-split' },
                h('button', { type: 'button', className: 'tp-btn', onClick: () => setCreateOpen(false) }, '取消'),
                h(
                  'button',
                  { type: 'submit', form: 'tp-mod-create-form', className: 'tp-btn tp-btn-primary', disabled: busy },
                  busy ? '保存中…' : '创建功能模块',
                ),
              ),
            },
            h(ErrorBanner, { error }),
            h(
              'form',
              { id: 'tp-mod-create-form', className: 'tp-stack', onSubmit: submitCreate },
              h(
                Field,
                { label: '功能模块名称' },
                h('input', {
                  className: 'tp-input',
                  value: newName,
                  onChange: (e: React.ChangeEvent<HTMLInputElement>) => setNewName(e.target.value),
                  placeholder: '例如：登录鉴权',
                  required: true,
                }),
              ),
              h(
                Field,
                { label: '说明（可选）' },
                h('textarea', {
                  className: 'tp-input',
                  rows: 5,
                  value: newDesc,
                  onChange: (e: React.ChangeEvent<HTMLTextAreaElement>) => setNewDesc(e.target.value),
                  placeholder: '一句话说明这个功能模块覆盖的业务范围',
                }),
              ),
            ),
          )
        : null,
    )
  }

  /** 业务规则：按功能模块归类的规则清单（详情/编辑抽屉、搜索与多维筛选、全选批量操作）。 */
  const { BusinessRulesPage } = createBusinessRulesSection(kit)

  return { ReviewBadge, FunctionModulesPage, BusinessRulesPage }
}
