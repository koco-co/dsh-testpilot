/**
 * 功能模块与业务规则视图。
 */
import type React from 'react'
import type { ClientKit } from '../../kit.js'
import { renderMarkdown } from '../../ui/markdown.js'
import { createGenerationBanner, GENERATION_META, type GenerationFilterState } from '../../summary.js'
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
    BatchBar,
    EntityRef,
    FilterBar,
    Pager,
    usePaged,
    startTestModeAiTask,
  } = kit

  const REVIEW_LABEL: Record<string, string> = { pending: '待评审', passed: '评审通过', rejected: '评审不通过' }

  function ReviewBadge({ review }: { review: string }): JSX.Element {
    const className = review === 'passed' ? 'tp-badge-confirmed' : review === 'rejected' ? 'tp-badge-failed' : 'tp-badge-draft'
    return h('span', { className: `tp-badge ${className}` }, REVIEW_LABEL[review] ?? review)
  }

  /** 功能模块：清单 + 详情聚合抽屉（规则/测试点/用例/待澄清）+ 带上下文跨页跳转。 */
  function FunctionModulesPage(): JSX.Element {
    const list = useLoad<{ items: FunctionModuleItem[] }>(() => call('/tp/api/function-modules'), [])
    const [query, setQuery] = usePageMemory('modules:query', '')
    const [statusFilter, setStatusFilter] = usePageMemory('modules:status', '')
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
    const pagedModules = usePaged(filtered)
    const activeModule = activeId ? items.find((item) => item.id === activeId) ?? null : null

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

    const patchStatus = async (item: FunctionModuleItem, nextStatus: 'confirmed' | 'deprecated' | 'draft'): Promise<void> => {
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
        setMessage(nextStatus === 'confirmed' ? `已确认功能模块 ${item.id}` : nextStatus === 'deprecated' ? `已废弃功能模块 ${item.id}` : `已恢复 ${item.id} 为草稿`)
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
      const ok = await confirmDialog(`确认删除功能模块「${item.id} · ${item.name}」？若仍存在关联规则、测试点、用例或待澄清事项将阻止删除，可先解绑或标记废弃。`, {
        title: '删除功能模块',
        confirmLabel: '确认删除',
        danger: true,
      })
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
          h('h3', null, `功能模块（${filtered.length}${filtered.length !== items.length ? ` / ${items.length}` : ''}）`),
          h(
            'div',
            { className: 'tp-toolbar' },
            h('button', { type: 'button', className: 'tp-btn tp-btn-primary', onClick: () => { setError(null); setCreateOpen(true) } }, '新建功能模块'),
          ),
        ),
        h(
          FilterBar,
          { activeCount: activeFilterCount, onReset: () => { setQuery(''); setStatusFilter('') } },
          h('input', {
            className: 'tp-input tp-filter-search',
            value: query,
            onChange: (event: React.ChangeEvent<HTMLInputElement>) => setQuery(event.target.value),
            placeholder: '搜索编号、名称或说明',
            'aria-label': '搜索功能模块',
          }),
          h(
            Select,
            { className: 'tp-select', value: statusFilter, 'aria-label': '按状态筛选', onChange: (e: React.ChangeEvent<HTMLSelectElement>) => setStatusFilter(e.target.value) },
            h('option', { value: '' }, '全部状态'),
            h('option', { value: 'draft' }, '草稿'),
            h('option', { value: 'confirmed' }, '已确认'),
            h('option', { value: 'deprecated' }, '已废弃'),
          ),
        ),
        items.length === 0
          ? h(Empty, { text: '暂无功能模块', hint: '先新建功能模块，再拆分业务规则与测试用例。', action: h('button', { type: 'button', className: 'tp-btn', onClick: () => { setError(null); setCreateOpen(true) } }, '新建功能模块') })
          : filtered.length === 0
            ? h(Empty, { text: '暂无匹配的功能模块', hint: '请调整搜索词或状态筛选。' })
            : h(
                'table',
                { className: 'tp-table' },
                h(
                  'thead',
                  null,
                  h(
                    'tr',
                    null,
                    h('th', { style: { width: 92 }, 'data-tp-narrow': 'secondary' }, '编号'),
                    h('th', { 'data-tp-narrow': 'primary' }, '功能模块'),
                    h('th', { style: { width: 88 }, 'data-tp-narrow': 'badge' }, '状态'),
                    h('th', { style: { width: 68 }, 'data-tp-narrow': 'secondary' }, '规则'),
                    h('th', { style: { width: 72 }, 'data-tp-narrow': 'hidden' }, '测试点'),
                    h('th', { style: { width: 68 }, 'data-tp-narrow': 'hidden' }, '用例'),
                    h('th', { style: { width: 72 }, 'data-tp-narrow': 'hidden' }, '待澄清'),
                    h('th', { style: { width: 124 }, 'data-tp-narrow': 'hidden' }, '更新时间'),
                    h('th', { style: { width: 168 } }, '操作'),
                  ),
                ),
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
                            { type: 'button', className: 'tp-row-title-btn', title: item.name, onClick: () => openDetail(item) },
                            h('span', { className: 'tp-row-title-text' }, item.name),
                          ),
                          item.description
                            ? h('div', { className: 'tp-row-sub-line' }, h('span', { className: 'tp-row-sub-clamp', title: item.description }, item.description))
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
                          ? h('span', { className: 'tp-pill tp-pill-amber tp-mono' }, String(item.openClarificationCount))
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
                            item.status === 'draft' ? { label: '确认草稿', onClick: () => { void patchStatus(item, 'confirmed') }, disabled: busy } : null,
                            { label: 'AI 补全设计', onClick: () => { void aiDesignModule(item) } },
                            { label: '查看业务规则', onClick: () => requestPageAction('testsuite', 'business-rules', FUNCTIONAL_ACTIONS.filterRules, { moduleId: item.id, label: `模块：${item.name}` }) },
                            { label: '查看测试点', onClick: () => requestPageAction('testsuite', 'testpoints', FUNCTIONAL_ACTIONS.filterTestpoints, { moduleId: item.id, label: `模块：${item.name}` }) },
                            { label: '查看测试用例', onClick: () => requestPageAction('testsuite', 'cases', FUNCTIONAL_ACTIONS.filterCases, { moduleId: item.id, label: `模块：${item.name}` }) },
                            item.status !== 'deprecated'
                              ? { label: '标记废弃', onClick: () => { void patchStatus(item, 'deprecated') }, disabled: busy }
                              : { label: '恢复草稿', onClick: () => { void patchStatus(item, 'draft') }, disabled: busy },
                            { label: '删除', danger: true, onClick: () => { void removeModule(item) }, disabled: busy },
                          ],
                        }),
                      ),
                    ),
                  ),
                ),
              ),
        filtered.length > 0 ? h(Pager, { page: pagedModules.page, total: filtered.length, onPage: pagedModules.setPage }) : null,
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
                    h('button', { type: 'submit', form: 'tp-mod-edit-form', className: 'tp-btn tp-btn-primary', disabled: busy }, busy ? '保存中…' : '保存修改'),
                  )
                : h(
                    'div',
                    { className: 'tp-drawer-foot-split' },
                    h(
                      'div',
                      { className: 'tp-drawer-foot-group' },
                      h('button', { type: 'button', className: 'tp-btn tp-btn-sm', onClick: () => setEditMode(true) }, '编辑模块'),
                      h('button', { type: 'button', className: 'tp-btn tp-btn-sm', onClick: () => { void aiDesignModule(activeModule) } }, 'AI 补全设计'),
                      activeModule.status !== 'deprecated'
                        ? h('button', { type: 'button', className: 'tp-btn tp-btn-sm', disabled: busy, onClick: () => { void patchStatus(activeModule, 'deprecated') } }, '标记废弃')
                        : h('button', { type: 'button', className: 'tp-btn tp-btn-sm', disabled: busy, onClick: () => { void patchStatus(activeModule, 'draft') } }, '恢复草稿'),
                      h('button', { type: 'button', className: 'tp-btn tp-btn-sm tp-btn-danger', disabled: busy, onClick: () => { void removeModule(activeModule) } }, '删除'),
                    ),
                    h(
                      'div',
                      { className: 'tp-drawer-foot-group' },
                      activeModule.status === 'draft'
                        ? h('button', { type: 'button', className: 'tp-btn tp-btn-primary', disabled: busy, onClick: () => { void patchStatus(activeModule, 'confirmed') } }, '确认生效')
                        : null,
                    ),
                  ),
            },
            h(ErrorBanner, { error }),
            editMode
              ? h(
                  'form',
                  { id: 'tp-mod-edit-form', className: 'tp-stack', onSubmit: submitEdit },
                  h(Field, { label: '功能模块名称' }, h('input', { className: 'tp-input', value: editName, required: true, onChange: (e: React.ChangeEvent<HTMLInputElement>) => setEditName(e.target.value) })),
                  h(Field, { label: '业务范围说明' }, h('textarea', { className: 'tp-input', rows: 6, value: editDesc, placeholder: '说明该模块覆盖的业务边界与核心职责', onChange: (e: React.ChangeEvent<HTMLTextAreaElement>) => setEditDesc(e.target.value) })),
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
                            { className: 'tp-stack', style: { gap: 6 } },
                            aggData.rules.slice(0, 5).map((r) =>
                              h(
                                'div',
                                { key: r.id, className: 'tp-row', style: { justifyContent: 'space-between', alignItems: 'center' } },
                                h('span', { className: 'tp-row-sub-clamp' }, `${r.id} · ${r.title}`),
                                h(Badge, { status: r.status }),
                              ),
                            ),
                          ),
                    h(
                      'div',
                      { style: { marginTop: 4 } },
                      h(
                        'button',
                        {
                          type: 'button',
                          className: 'tp-btn tp-btn-sm',
                          onClick: () => requestPageAction('testsuite', 'business-rules', FUNCTIONAL_ACTIONS.filterRules, { moduleId: activeModule.id, label: `模块：${activeModule.name}` }),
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
                            { className: 'tp-stack', style: { gap: 6 } },
                            aggData.points.slice(0, 5).map((p) =>
                              h(
                                'div',
                                { key: p.id, className: 'tp-row', style: { justifyContent: 'space-between', alignItems: 'center' } },
                                h('span', { className: 'tp-row-sub-clamp' }, `${p.id} · ${p.title}`),
                                h(Badge, { status: p.status }),
                              ),
                            ),
                          ),
                    h(
                      'div',
                      { style: { marginTop: 4 } },
                      h(
                        'button',
                        {
                          type: 'button',
                          className: 'tp-btn tp-btn-sm',
                          onClick: () => requestPageAction('testsuite', 'testpoints', FUNCTIONAL_ACTIONS.filterTestpoints, { moduleId: activeModule.id, label: `模块：${activeModule.name}` }),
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
                            { className: 'tp-stack', style: { gap: 6 } },
                            aggData.cases.slice(0, 5).map((c) =>
                              h(
                                'div',
                                { key: c.id, className: 'tp-row', style: { justifyContent: 'space-between', alignItems: 'center' } },
                                h('span', { className: 'tp-row-sub-clamp' }, `${c.id} · ${c.title}`),
                                h(ReviewBadge, { review: c.review }),
                              ),
                            ),
                          ),
                    h(
                      'div',
                      { style: { marginTop: 4 } },
                      h(
                        'button',
                        {
                          type: 'button',
                          className: 'tp-btn tp-btn-sm',
                          onClick: () => requestPageAction('testsuite', 'cases', FUNCTIONAL_ACTIONS.filterCases, { moduleId: activeModule.id, label: `模块：${activeModule.name}` }),
                        },
                        '去测试用例页管理 →',
                      ),
                    ),
                  ),
                  h(
                    DrawerSection,
                    { title: `待澄清事项（${aggData.clarifications.filter((c) => c.status === 'open').length} 条待处理）` },
                    aggData.loading
                      ? h('div', { className: 'tp-hint' }, '加载中…')
                      : aggData.clarifications.length === 0
                        ? h('div', { className: 'tp-hint' }, '该模块暂无待澄清事项')
                        : h(
                            'div',
                            { className: 'tp-stack', style: { gap: 6 } },
                            aggData.clarifications.slice(0, 5).map((c) =>
                              h(
                                'div',
                                { key: c.id, className: 'tp-row', style: { justifyContent: 'space-between', alignItems: 'center' } },
                                h('span', { className: 'tp-row-sub-clamp' }, `${c.id} · ${c.title}`),
                                h(Badge, { status: c.status }),
                              ),
                            ),
                          ),
                    h(
                      'div',
                      { style: { marginTop: 4 } },
                      h(
                        'button',
                        {
                          type: 'button',
                          className: 'tp-btn tp-btn-sm',
                          onClick: () => requestPageAction('testsuite', 'clarifications', FUNCTIONAL_ACTIONS.filterClarifications, { moduleId: activeModule.id, label: `模块：${activeModule.name}` }),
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
                h('button', { type: 'submit', form: 'tp-mod-create-form', className: 'tp-btn tp-btn-primary', disabled: busy }, busy ? '保存中…' : '创建功能模块'),
              ),
            },
            h(ErrorBanner, { error }),
            h(
              'form',
              { id: 'tp-mod-create-form', className: 'tp-stack', onSubmit: submitCreate },
              h(Field, { label: '功能模块名称' }, h('input', { className: 'tp-input', value: newName, onChange: (e: React.ChangeEvent<HTMLInputElement>) => setNewName(e.target.value), placeholder: '例如：登录鉴权', required: true })),
              h(Field, { label: '说明（可选）' }, h('textarea', { className: 'tp-input', rows: 5, value: newDesc, onChange: (e: React.ChangeEvent<HTMLTextAreaElement>) => setNewDesc(e.target.value), placeholder: '一句话说明这个功能模块覆盖的业务范围' })),
            ),
          )
        : null,
    )
  }

  /** 业务规则：按功能模块归类的规则清单（详情/编辑抽屉、搜索与多维筛选、全选批量操作）。 */
  const { GenerationBanner } = createGenerationBanner(kit)

  function BusinessRulesPage(): JSX.Element {
    const list = useLoad<{ items: BusinessRuleItem[] }>(() => call('/tp/api/business-rules'), [])
    const modulesQuery = useLoad<{ items: FunctionModuleItem[] }>(() => call('/tp/api/function-modules'), [])
    const [query, setQuery] = usePageMemory('rules:query', '')
    const [moduleFilter, setModuleFilter] = usePageMemory('rules:module', '')
    const [statusFilter, setStatusFilter] = usePageMemory('rules:status', '')
    const [pendingOnly, setPendingOnly] = usePageMemory('rules:pending', false)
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
        const modName = item.moduleId ? moduleMap.get(item.moduleId) ?? '' : ''
        const hay = `${item.id} ${item.title} ${item.content ?? ''} ${item.moduleId ?? ''} ${modName}`.toLowerCase()
        if (!hay.includes(keyword)) return false
      }
      return true
    })
    const pagedRules = usePaged(filtered)
    const activeRule = activeId ? items.find((item) => item.id === activeId) ?? null : null

    const openDrawer = (item: BusinessRuleItem, startEdit = false): void => {
      setActiveId(item.id)
      setEditModuleId(item.moduleId ?? '')
      setEditTitle(item.title)
      setEditContent(item.content ?? '')
      setEditMode(startEdit)
      setError(null)
    }

    const submitCreate = async (event: React.FormEvent, confirmNow = false): Promise<void> => {
      event.preventDefault()
      if (!title.trim()) return
      setBusy(true)
      setError(null)
      setMessage(null)
      try {
        await call('/tp/api/business-rules', { method: 'POST', body: JSON.stringify({ moduleId: moduleId || null, title: title.trim(), content: content.trim(), ...(confirmNow ? { status: 'confirmed' } : {}) }) })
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

    const patchStatus = async (item: BusinessRuleItem, nextStatus: 'confirmed' | 'deprecated' | 'draft'): Promise<void> => {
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
        setMessage(nextStatus === 'confirmed' ? `已确认业务规则 ${item.id}` : nextStatus === 'deprecated' ? `已废弃业务规则 ${item.id}` : `已恢复 ${item.id} 为草稿`)
        list.reload()
      } catch (err) {
        const msg = toErrorMessage(err)
        setError(msg)
        if (msg.includes('已被他处修改')) list.reload()
      } finally {
        setBusy(false)
      }
    }

    const runBulkPatch = async (payload: { status?: 'confirmed' | 'deprecated'; moduleId?: string | null }, okMsg: string): Promise<void> => {
      if (selectedIds.length === 0) return
      setBusy(true)
      setError(null)
      try {
        await call('/tp/api/business-rules/bulk', { method: 'PATCH', body: JSON.stringify({ ids: selectedIds, ...payload }) })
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
    const activeFilterCount = [query.trim(), moduleFilter, statusFilter, pendingOnly ? 'p' : '', genFilter ? 'g' : ''].filter(Boolean).length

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
          h('h3', null, `业务规则（${filtered.length}${filtered.length !== items.length ? ` / ${items.length}` : ''}）`),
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
            ...modules.map((module) => h('option', { key: module.id, value: module.id }, `${module.name}（${module.id}）`)),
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
            h('input', { type: 'checkbox', checked: pendingOnly, onChange: (e: React.ChangeEvent<HTMLInputElement>) => setPendingOnly(e.target.checked) }),
            h('span', null, '只看待更新'),
          ),
          genFilter
            ? h(
                'span',
                { className: 'tp-filter-chip' },
                `仅看本轮${genFilter.mode === 'pending' ? '待确认' : genFilter.mode === 'confirmed' ? '已确认' : ''}（${filtered.length} 条）`,
                h('button', { type: 'button', className: 'tp-filter-chip-close', 'aria-label': '清除本轮筛选', onClick: () => setGenFilter(null) }, '×'),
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
          h('button', { type: 'button', className: 'tp-btn tp-btn-sm', disabled: busy, onClick: () => void runBulkPatch({ status: 'confirmed' }, `已批量确认 ${selectedIds.length} 条业务规则`) }, '批量确认'),
          h('button', { type: 'button', className: 'tp-btn tp-btn-sm', disabled: busy, onClick: () => void runBulkPatch({ status: 'deprecated' }, `已批量废弃 ${selectedIds.length} 条业务规则`) }, '批量废弃'),
          h(
            Select,
            {
              className: 'tp-select',
              value: batchModuleId,
              'aria-label': '批量归属模块',
              onChange: (e: React.ChangeEvent<HTMLSelectElement>) => {
                const next = e.target.value
                setBatchModuleId(next)
                if (next) void runBulkPatch({ moduleId: next === '__none__' ? null : next }, `已批量调整 ${selectedIds.length} 条规则的所属模块`)
              },
            },
            h('option', { value: '' }, '批量归属模块…'),
            h('option', { value: '__none__' }, '清除模块归属'),
            ...modules.map((m) => h('option', { key: m.id, value: m.id }, m.name)),
          ),
          h('button', { type: 'button', className: 'tp-btn tp-btn-sm tp-btn-danger', disabled: busy, onClick: () => void runBulkDelete() }, '批量删除'),
        ),
        items.length === 0
          ? h(Empty, { text: '暂无业务规则', hint: '关联功能模块后补充规则说明与边界条件。', action: h('button', { type: 'button', className: 'tp-btn', onClick: () => { setModuleId(moduleFilter && moduleFilter !== '__none__' ? moduleFilter : ''); setError(null); setCreateOpen(true) } }, '新建业务规则') })
          : filtered.length === 0
            ? h(Empty, { text: '暂无匹配的业务规则', hint: '请调整搜索词或筛选条件。' })
            : h(
                'table',
                { className: 'tp-table' },
                h(
                  'thead',
                  null,
                  h(
                    'tr',
                    null,
                    h('th', { style: { width: 36 } }, h('input', { type: 'checkbox', checked: allPageSelected, 'aria-label': '全选当前页', onChange: (e: React.ChangeEvent<HTMLInputElement>) => toggleAll(e.target.checked) })),
                    h('th', { style: { width: 92 }, 'data-tp-narrow': 'secondary' }, '编号'),
                    h('th', { 'data-tp-narrow': 'primary' }, '业务规则'),
                    h('th', { style: { width: 176 }, 'data-tp-narrow': 'secondary' }, '所属模块'),
                    h('th', { style: { width: 112 }, 'data-tp-narrow': 'badge' }, '状态'),
                    h('th', { style: { width: 124 }, 'data-tp-narrow': 'hidden' }, '更新时间'),
                    h('th', { style: { width: 168 } }, '操作'),
                  ),
                ),
                h(
                  'tbody',
                  null,
                  pagedRules.items.map((item) =>
                    h(
                      'tr',
                      { key: item.id },
                      h('td', null, h('input', { type: 'checkbox', checked: selectedIds.includes(item.id), 'aria-label': `选择规则 ${item.id}`, onChange: (e: React.ChangeEvent<HTMLInputElement>) => toggleOne(item.id, e.target.checked) })),
                      h('td', { className: 'tp-mono' }, item.id),
                      h(
                        'td',
                        null,
                        h(
                          'div',
                          { className: 'tp-row-title-wrap' },
                          h(
                            'button',
                            { type: 'button', className: 'tp-row-title-btn', title: item.title, onClick: () => openDrawer(item) },
                            h('span', { className: 'tp-row-title-text' }, item.title),
                          ),
                          item.content
                            ? h('div', { className: 'tp-row-sub-line' }, h('span', { className: 'tp-row-sub-clamp', title: item.content }, item.content))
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
                          { style: { display: 'flex', flexWrap: 'wrap', gap: 4, alignItems: 'center' } },
                          h(Badge, { status: item.status }),
                          item.pendingUpdate ? h('span', { className: 'tp-pill tp-pill-amber', title: '上游需求已修订，编辑规则或确认无需修订后解除' }, '待更新') : null,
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
                            item.status === 'draft' ? { label: '确认生效', onClick: () => { void patchStatus(item, 'confirmed') }, disabled: busy } : null,
                            item.pendingUpdate ? { label: '确认无需修订', onClick: () => { void confirmNoUpdate(item.id) }, disabled: busy } : null,
                            item.moduleId
                              ? {
                                  label: '查看本模块测试点',
                                  onClick: () => requestPageAction('testsuite', 'testpoints', FUNCTIONAL_ACTIONS.filterTestpoints, { moduleId: item.moduleId ?? undefined, label: `模块：${moduleMap.get(item.moduleId ?? '') ?? item.moduleId}` }),
                                }
                              : null,
                            item.status !== 'deprecated'
                              ? { label: '标记废弃', onClick: () => { void patchStatus(item, 'deprecated') }, disabled: busy }
                              : { label: '恢复草稿', onClick: () => { void patchStatus(item, 'draft') }, disabled: busy },
                            { label: '删除', danger: true, onClick: () => { void removeRule(item) }, disabled: busy },
                          ],
                        }),
                      ),
                    ),
                  ),
                ),
              ),
        filtered.length > 0 ? h(Pager, { page: pagedRules.page, total: filtered.length, onPage: pagedRules.setPage }) : null,
      ),
      activeRule
        ? h(
            Drawer,
            {
              title: editMode ? `编辑业务规则 · ${activeRule.id}` : `${activeRule.id} · ${activeRule.title}`,
              subtitle: activeRule.moduleId ? `所属模块：${moduleMap.get(activeRule.moduleId) ?? activeRule.moduleId}（${activeRule.moduleId}）` : '未归类',
              wide: true,
              backdropDismiss: !editMode,
              dirty: editMode && (editTitle !== activeRule.title || editContent !== (activeRule.content ?? '') || editModuleId !== (activeRule.moduleId ?? '')),
              onClose: () => {
                setActiveId(null)
                setEditMode(false)
              },
              footer: editMode
                ? h(
                    'div',
                    { className: 'tp-drawer-foot-split' },
                    h('button', { type: 'button', className: 'tp-btn', onClick: () => setEditMode(false) }, '取消'),
                    h('button', { type: 'submit', form: 'tp-rule-edit-form', className: 'tp-btn tp-btn-primary', disabled: busy }, busy ? '保存中…' : '保存修改'),
                  )
                : h(
                    'div',
                    { className: 'tp-drawer-foot-split' },
                    h(
                      'div',
                      { className: 'tp-drawer-foot-group' },
                      h('button', { type: 'button', className: 'tp-btn tp-btn-sm', onClick: () => setEditMode(true) }, '编辑规则'),
                      activeRule.moduleId
                        ? h(
                            'button',
                            {
                              type: 'button',
                              className: 'tp-btn tp-btn-sm',
                              onClick: () => requestPageAction('testsuite', 'testpoints', FUNCTIONAL_ACTIONS.filterTestpoints, { moduleId: activeRule.moduleId ?? undefined, label: `模块：${moduleMap.get(activeRule.moduleId ?? '') ?? activeRule.moduleId}` }),
                            },
                            '本模块测试点',
                          )
                        : null,
                      activeRule.status !== 'deprecated'
                        ? h('button', { type: 'button', className: 'tp-btn tp-btn-sm', disabled: busy, onClick: () => { void patchStatus(activeRule, 'deprecated') } }, '标记废弃')
                        : h('button', { type: 'button', className: 'tp-btn tp-btn-sm', disabled: busy, onClick: () => { void patchStatus(activeRule, 'draft') } }, '恢复草稿'),
                      h('button', { type: 'button', className: 'tp-btn tp-btn-sm tp-btn-danger', disabled: busy, onClick: () => { void removeRule(activeRule) } }, '删除'),
                    ),
                    h(
                      'div',
                      { className: 'tp-drawer-foot-group' },
                      activeRule.pendingUpdate
                        ? h('button', { type: 'button', className: 'tp-btn', disabled: busy, onClick: () => { void confirmNoUpdate(activeRule.id) } }, '确认无需修订')
                        : null,
                      activeRule.status === 'draft'
                        ? h('button', { type: 'button', className: 'tp-btn tp-btn-primary', disabled: busy, onClick: () => { void patchStatus(activeRule, 'confirmed') } }, '确认生效')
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
                      { className: 'tp-select', value: editModuleId, onChange: (e: React.ChangeEvent<HTMLSelectElement>) => setEditModuleId(e.target.value) },
                      h('option', { value: '' }, '未指定模块'),
                      ...modules.map((m) => h('option', { key: m.id, value: m.id }, `${m.name}（${m.id}）`)),
                    ),
                  ),
                  h(Field, { label: '规则标题' }, h('input', { className: 'tp-input', value: editTitle, required: true, onChange: (e: React.ChangeEvent<HTMLInputElement>) => setEditTitle(e.target.value) })),
                  h(Field, { label: '规则详细说明' }, h('textarea', { className: 'tp-input', rows: 10, value: editContent, placeholder: '规则的适用范围、边界条件与验收口径', onChange: (e: React.ChangeEvent<HTMLTextAreaElement>) => setEditContent(e.target.value) })),
                )
              : h(
                  'div',
                  { className: 'tp-stack' },
                  h(
                    'div',
                    { className: 'tp-drawer-meta-bar' },
                    h(Badge, { status: activeRule.status }),
                    h(EntityRef, { id: activeRule.moduleId, name: activeRule.moduleId ? moduleMap.get(activeRule.moduleId) : null, fallback: '未归类' }),
                    h('span', null, `更新于 ${nowText(activeRule.updatedAt)}`),
                  ),
                  activeRule.pendingUpdate
                    ? h('div', { className: 'tp-callout tp-callout-warn' }, h('span', null, '上游需求已修订：点击「编辑规则」更新内容将自动清除待更新标记，或确认无需修订。'))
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
                h('div', { className: 'tp-drawer-foot-group' },
                h('button', { type: 'submit', form: 'tp-rule-create-form', className: 'tp-btn', disabled: busy }, busy ? '保存中…' : '保存草稿'),
                h('button', { type: 'button', className: 'tp-btn tp-btn-primary', disabled: busy || !title.trim(), onClick: (e: React.MouseEvent) => { void submitCreate(e as unknown as React.FormEvent, true) } }, '保存并确认'),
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
                  { className: 'tp-select', value: moduleId, onChange: (event: React.ChangeEvent<HTMLSelectElement>) => setModuleId(event.target.value) },
                  h('option', { value: '' }, '未指定模块'),
                  ...modules.map((module) => h('option', { key: module.id, value: module.id }, `${module.name}（${module.id}）`)),
                ),
              ),
              h(Field, { label: '规则标题' }, h('input', { className: 'tp-input', value: title, onChange: (event: React.ChangeEvent<HTMLInputElement>) => setTitle(event.target.value), placeholder: '例如：密码连续错误 5 次锁定 15 分钟', required: true })),
              h(Field, { label: '规则说明（可选）' }, h('textarea', { className: 'tp-input', rows: 8, value: content, onChange: (event: React.ChangeEvent<HTMLTextAreaElement>) => setContent(event.target.value), placeholder: '规则的适用范围、边界条件与验收口径' })),
            ),
          )
        : null,
    )
  }

  return { ReviewBadge, FunctionModulesPage, BusinessRulesPage }
}
