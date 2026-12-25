/**
 * 功能模块、业务规则与功能用例视图。
 */
import type React from 'react'
import type { ClientKit } from '../../kit.js'
import { STATUS_LABEL } from '../../workbench-config.js'
import { createGenerationBanner, GENERATION_META, type GenerationFilterState } from '../../summary.js'
import {
  FUNCTIONAL_ACTIONS,
  type CaseItem,
  type FunctionModuleItem,
  type BusinessRuleItem,
  type ClarificationItem,
  type FunctionalFilterPayload,
  type StructuredStepItem,
  type TpItem,
} from './types.js'
import { toErrorMessage } from '../../../shared/utils.js'
import { caseSpecCoverageLabel } from '../../../shared/case-spec-fields.js'

export function createModulesSection(kit: ClientKit) {
  const {
    React,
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
    Button,
    ActionMenu,
    Select,
    Seg,
    Modal,
    ErrorBanner,
    Empty,
    Field,
    StatCard,
    Drawer,
    DrawerSection,
    Kv,
    RunDrawer,
    showToast,
    confirmDialog,
    TableFrame,
    RowActions,
    BatchBar,
    EntityRef,
    TagInput,
    FilterBar,
    InfoTip,
    Pager,
    usePaged,
    startTestModeAiTask,
    buildWebScriptFromCaseAiTask,
    buildCaseRevisionAiTask,
    buildAppScriptFromCaseAiTask,
    buildBatchWebScriptsAiTask,
    navigateWorkbench,
  } = kit
  const { runStatusLabel } = { runStatusLabel: (s: string) => ({ passed: '通过', failed: '失败', error: '异常', running: '运行中', queued: '排队中', canceled: '已取消' }[s] ?? s) }

  const REVIEW_LABEL: Record<string, string> = { pending: '待评审', passed: '评审通过', rejected: '评审不通过' }
  const PRIORITY_OPTIONS = ['P0', 'P1', 'P2', 'P3']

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
            '3. 存在歧义的边界条件通过 create_clarifications 写入结构化待澄清事项。',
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
                      ? h('p', { className: 'tp-drawer-text-block' }, activeModule.description)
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
                      ? h('p', { className: 'tp-drawer-text-block' }, activeRule.content)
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

  /** 从用例对象提取可编辑的结构化步骤（无缝兼容旧纯文本 steps）。 */
  function toEditableSteps(item: Pick<CaseItem, 'steps' | 'structuredSteps'>): StructuredStepItem[] {
    if (Array.isArray(item.structuredSteps) && item.structuredSteps.length > 0) {
      return item.structuredSteps.map((s, i) => ({ seq: i + 1, action: s.action ?? '', expected: s.expected ?? '' }))
    }
    if (Array.isArray(item.steps) && item.steps.length > 0) {
      return item.steps.map((line, i) => ({ seq: i + 1, action: line, expected: '' }))
    }
    return [{ seq: 1, action: '', expected: '' }]
  }

  /** 将结构化步骤序列化为后端需要的 structuredSteps + 兼容纯文本 steps 数组。 */
  function packSteps(rows: StructuredStepItem[]): { steps: string[]; structuredSteps: StructuredStepItem[] } {
    const cleaned = rows
      .map((row) => ({ action: row.action.trim(), expected: row.expected.trim() }))
      .filter((row) => row.action.length > 0 || row.expected.length > 0)
      .map((row, idx) => ({ seq: idx + 1, action: row.action, expected: row.expected }))
    const steps = cleaned.map((row) => (row.expected ? `${row.action} → 预期：${row.expected}` : row.action)).filter(Boolean)
    return { steps, structuredSteps: cleaned }
  }

  /** 功能测试用例：结构化编辑、AI 预评审、L2 批量通过、带原因打回与跨页上下文筛选。 */
  function FunctionalCasesPage(): JSX.Element {
    const list = useLoad<{ items: CaseItem[] }>(() => call('/tp/api/cases?limit=1000'), [])
    const modulesQuery = useLoad<{ items: FunctionModuleItem[] }>(() => call('/tp/api/function-modules'), [])
    const [query, setQuery] = usePageMemory('cases:query', '')
    const [moduleFilter, setModuleFilter] = usePageMemory('cases:module', '')
    const [testPointFilter, setTestPointFilter] = usePageMemory('cases:tp', '')
    const [priorityFilter, setPriorityFilter] = usePageMemory('cases:priority', '')
    const [statusFilter, setStatusFilter] = usePageMemory('cases:status', '')
    const [reviewFilter, setReviewFilter] = usePageMemory('cases:review', '')
    const [automationFilter, setAutomationFilter] = usePageMemory('cases:automation', '')
    const [pendingOnly, setPendingOnly] = usePageMemory('cases:pending', false)
    const appiumStatusQuery = useLoad<{ status?: { installed?: boolean; serverRunning?: boolean } }>(
      () => call('/tp/api/app/appium/status').catch(() => ({ status: { installed: false, serverRunning: false } })),
      [],
    )
    const appExecCapable = Boolean(appiumStatusQuery.data?.status?.installed || appiumStatusQuery.data?.status?.serverRunning)
    const [contextChip, setContextChip] = useState<string | null>(null)
    const [notice, setNotice] = useState<string | null>(null)
    useEffect(() => {
      if (notice) showToast.success(notice)
    }, [notice])
    const [error, setError] = useState<string | null>(null)
    const [busy, setBusy] = useState(false)

    // 新建抽屉（结构化字段）
    const [formOpen, setFormOpen] = useState(false)
    const [title, setTitle] = useState('')
    const [caseKind, setCaseKind] = useState<'manual' | 'api' | 'web' | 'app'>('manual')
    const [moduleId, setModuleId] = useState('')
    const [priority, setPriority] = useState('P2')
    const [testPointId, setTestPointId] = useState('')
    const [preconditions, setPreconditions] = useState('')
    const [testData, setTestData] = useState('')
    const [tags, setTags] = useState<string[]>([])
    const [newSteps, setNewSteps] = useState<StructuredStepItem[]>([{ seq: 1, action: '', expected: '' }])

    // 详情与编辑抽屉
    const [detailId, setDetailId] = useState<string | null>(null)
    const [editId, setEditId] = useState<string | null>(null)
    const [editVersion, setEditVersion] = useState<number | undefined>(undefined)
    const [editWasPassed, setEditWasPassed] = useState(false)
    const [editTitle, setEditTitle] = useState('')
    const [editKind, setEditKind] = useState<'manual' | 'api' | 'web' | 'app'>('manual')
    const [editPriority, setEditPriority] = useState('P2')
    const [editModuleId, setEditModuleId] = useState('')
    const [editTestPointId, setEditTestPointId] = useState('')
    const [editPreconditions, setEditPreconditions] = useState('')
    const [editTestData, setEditTestData] = useState('')
    const [editTags, setEditTags] = useState<string[]>([])
    const [editSteps, setEditSteps] = useState<StructuredStepItem[]>([{ seq: 1, action: '', expected: '' }])
    const [editError, setEditError] = useState<string | null>(null)
    const [editBusy, setEditBusy] = useState(false)

    // 打回原因弹窗
    const [rejectTarget, setRejectTarget] = useState<CaseItem | null>(null)
    const [rejectReason, setRejectReason] = useState('')

    // 批量选择与自动化批次
    const [picked, setPicked] = useState<Record<string, boolean>>({})
    const [batchModuleId, setBatchModuleId] = useState('')
    const [batchModalOpen, setBatchModalOpen] = useState(false)
    const [batchMode, setBatchMode] = useState<'picked' | 'doc'>('picked')
    const [batchDocId, setBatchDocId] = useState('')
    const [batchExcluded, setBatchExcluded] = useState<Record<string, boolean>>({})
    const [batchDrawerOpen, setBatchDrawerOpen] = useState(false)
    const [batchRetryPicked, setBatchRetryPicked] = useState<Record<string, boolean>>({})
    const [batchBusy, setBatchBusy] = useState(false)
    const [openRunId, setOpenRunId] = useState<string | null>(null)

    const testpointsQuery = useLoad<{ items: Array<{ id: string; title: string; moduleId?: string | null; docId?: string | null }> }>(() => call('/tp/api/testpoints?limit=1000'), [])
    const docsQuery = useLoad<{ items: Array<{ id: string; title: string }> }>(() => call('/tp/api/docs'), [])
    const batchesQuery = useLoad<{
      items: Array<{
        id: string
        name: string
        docId?: string | null
        status: 'active' | 'finished'
        createdAt: string
        counts: { total: number; generated: number; pending: number; unlinked: number }
        entries: Array<{ caseId: string; title: string; webScriptId: string | null; state: 'generated' | 'pending' | 'unlinked' }>
      }>
    }>(() => call('/tp/api/automation-batches'), [])
    const webScriptsQuery = useLoad<{ items: Array<{ id: string; name: string }> }>(() => call('/tp/api/webscripts?limit=200'), [])
    const appScriptsQuery = useLoad<{ items: Array<{ id: string; name: string }> }>(() => call('/tp/api/appscripts'), [])
    const detailRuns = useLoad<{ items: Array<{ id: string; kind: string; status: string; startedAt: string }> }>(
      () => (detailId ? call(`/tp/api/runs?caseId=${encodeURIComponent(detailId)}&limit=50`) : Promise.resolve({ items: [] })),
      [detailId],
    )

    usePageAction<FunctionalFilterPayload>(FUNCTIONAL_ACTIONS.filterCases, (payload) => {
      if (!payload) return
      setQuery('')
      setModuleFilter(payload.moduleId ?? '')
      setTestPointFilter(payload.testPointId ?? '')
      setStatusFilter(payload.status ?? '')
      setPendingOnly(Boolean(payload.pendingOnly))
      setContextChip(payload.label ?? (payload.testPointId ? `测试点 ${payload.testPointId}` : payload.moduleId ? `模块 ${payload.moduleId}` : null))
      if (payload.openId) setDetailId(payload.openId)
    })

    const tpList = testpointsQuery.data?.items ?? []
    const modules = modulesQuery.data?.items ?? []
    const items = list.data?.items ?? []
    const moduleMap = new Map(modules.map((m) => [m.id, m.name]))
    const tpMap = new Map(tpList.map((tp) => [tp.id, tp]))

    useEffect(() => {
      const valid = new Set(items.map((item) => item.id))
      setPicked((prev) => {
        const next: Record<string, boolean> = {}
        for (const [k, v] of Object.entries(prev)) if (v && valid.has(k)) next[k] = true
        return next
      })
    }, [items.length])

    const moduleName = (id: string | null): string => {
      if (!id) return '未归类'
      return moduleMap.get(id) ?? id
    }
    const testPointLabel = (id: string | null | undefined): string => {
      if (!id) return '未关联'
      const found = tpMap.get(id)
      return found ? `${found.title}（${found.id}）` : id
    }

    const keyword = query.trim().toLowerCase()
    const filtered = items.filter((item) => {
      if (moduleFilter === '__none__' && item.moduleId) return false
      if (moduleFilter && moduleFilter !== '__none__' && item.moduleId !== moduleFilter) return false
      if (testPointFilter && item.testPointId !== testPointFilter) return false
      if (priorityFilter && item.priority !== priorityFilter) return false
      if (statusFilter && item.status !== statusFilter) return false
      if (reviewFilter && item.review !== reviewFilter) return false
      if (automationFilter === 'web' && !(item.webScriptId || (item.linkedWebScripts?.length ?? 0) > 0 || item.kind === 'web')) return false
      if (automationFilter === 'app' && !(item.appScriptId || (item.linkedAppScripts?.length ?? 0) > 0 || item.kind === 'app')) return false
      if (automationFilter === 'unlinked' && Boolean(item.webScriptId || item.appScriptId || (item.linkedWebScripts?.length ?? 0) > 0 || (item.linkedAppScripts?.length ?? 0) > 0)) return false
      if (pendingOnly && !item.pendingUpdate) return false
      if (keyword) {
        const modName = item.moduleId ? moduleMap.get(item.moduleId) ?? '' : ''
        const tpTitle = item.testPointId ? tpMap.get(item.testPointId)?.title ?? '' : ''
        const stepText = (item.structuredSteps ?? []).map((s) => `${s.action} ${s.expected}`).join(' ')
        const hay = [
          item.id,
          item.title,
          item.preconditions ?? '',
          item.testData ?? '',
          (item.tags ?? []).join(' '),
          item.steps.join(' '),
          stepText,
          item.moduleId ?? '',
          modName,
          item.testPointId ?? '',
          tpTitle,
        ]
          .join(' ')
          .toLowerCase()
        if (!hay.includes(keyword)) return false
      }
      return true
    })
    const pagedCases = usePaged(filtered)
    const activeFilterCount = [query.trim(), moduleFilter, testPointFilter, priorityFilter, statusFilter, reviewFilter, automationFilter, pendingOnly ? 'p' : ''].filter(Boolean).length

    const selectedIds = Object.keys(picked).filter((id) => picked[id])
    const pageIds = pagedCases.items.map((c) => c.id)
    const allPageSelected = pageIds.length > 0 && pageIds.every((id) => picked[id] === true)
    const toggleAllOnPage = (checked: boolean): void => {
      setPicked((prev) => {
        const next = { ...prev }
        for (const id of pageIds) {
          if (checked) next[id] = true
          else delete next[id]
        }
        return next
      })
    }

    const ownerCount = new Set(items.map((item) => item.moduleId).filter((id): id is string => Boolean(id))).size
    const readyCount = items.filter((item) => item.status === 'confirmed').length
    const passedCount = items.filter((item) => item.review === 'passed').length
    const pendingCount = items.filter((item) => item.status === 'draft').length

    const patch = async (id: string, body: Record<string, unknown>, okMsg?: string): Promise<void> => {
      setBusy(true)
      setError(null)
      const current = items.find((item) => item.id === id)
      try {
        await call(`/tp/api/cases/${id}`, {
          method: 'PATCH',
          body: JSON.stringify({
            ...body,
            ...(typeof current?.version === 'number' ? { expectedVersion: current.version } : {}),
          }),
        })
        if (okMsg) setNotice(okMsg)
        list.reload()
      } catch (err) {
        const msg = toErrorMessage(err)
        setError(msg)
        if (msg.includes('已被他处修改')) list.reload()
      } finally {
        setBusy(false)
      }
    }

    const submitPreReview = async (item: CaseItem): Promise<void> => {
      setBusy(true)
      setError(null)
      try {
        const res = await call(`/tp/api/cases/${encodeURIComponent(item.id)}/submit-review`, { method: 'POST', body: '{}' })
        setNotice(`${item.id} AI 预评审完成：${res?.aiPreReview?.summary ?? '已更新'}`)
        list.reload()
      } catch (err) {
        setError(toErrorMessage(err))
      } finally {
        setBusy(false)
      }
    }

    const withdrawReview = async (item: CaseItem): Promise<void> => {
      setBusy(true)
      setError(null)
      try {
        await call(`/tp/api/cases/${encodeURIComponent(item.id)}/withdraw`, { method: 'POST', body: '{}' })
        setNotice(`已撤回 ${item.id} 至草稿待编辑状态`)
        list.reload()
      } catch (err) {
        setError(toErrorMessage(err))
      } finally {
        setBusy(false)
      }
    }

    const startCaseRevisionAi = async (item: CaseItem): Promise<void> => {
      setBusy(true)
      setError(null)
      try {
        // 先退回草稿/待评审，确保 AI 能通过版本校验原地修订，且修订后必须重新走评审。
        const res = (await call(`/tp/api/cases/${encodeURIComponent(item.id)}`, {
          method: 'PATCH',
          body: JSON.stringify({ review: 'pending', reviewStage: 'draft', status: 'draft', expectedVersion: item.version }),
        })) as { item?: CaseItem }
        if (!res?.item) throw new Error('退回待修订状态失败：未返回用例')
        list.reload()
        await startTestModeAiTask(buildCaseRevisionAiTask(res.item))
        setNotice(`${item.id} 已退回草稿并预填 AI 修订任务`)
      } catch (err) {
        setError(toErrorMessage(err))
        list.reload()
      } finally {
        setBusy(false)
      }
    }

    const confirmNoUpdateCase = async (item: CaseItem): Promise<void> => {
      setBusy(true)
      setError(null)
      try {
        const cred = (await call('/tp/api/credentials/issue', {
          method: 'POST',
          body: JSON.stringify({ kind: 'l2_onetime', action: 'case_confirm_no_update', targetId: item.id }),
        })) as { credential?: { id: string } }
        await call(`/tp/api/cases/${encodeURIComponent(item.id)}/confirm-no-update`, {
          method: 'POST',
          body: JSON.stringify({ credentialId: cred.credential?.id }),
        })
        setNotice(`已确认 ${item.id} 无需修订`)
        list.reload()
      } catch (err) {
        setError(toErrorMessage(err))
      } finally {
        setBusy(false)
      }
    }

    const submitReject = async (): Promise<void> => {
      if (!rejectTarget) return
      const reason = rejectReason.trim()
      if (!reason) {
        setError('请填写打回修订原因')
        return
      }
      await patch(
        rejectTarget.id,
        { review: 'rejected', reviewStage: 'rejected', rejectReason: reason },
        `已打回 ${rejectTarget.id} 修订`,
      )
      setRejectTarget(null)
      setRejectReason('')
    }

    const runBulkStatusOrModule = async (payload: { status?: 'confirmed' | 'deprecated'; moduleId?: string | null }, okMsg: string): Promise<void> => {
      if (selectedIds.length === 0) return
      setBusy(true)
      setError(null)
      try {
        await call('/tp/api/cases/bulk', { method: 'PATCH', body: JSON.stringify({ ids: selectedIds, ...payload }) })
        setPicked({})
        setBatchModuleId('')
        setNotice(okMsg)
        list.reload()
      } catch (err) {
        setError(toErrorMessage(err))
      } finally {
        setBusy(false)
      }
    }

    const runBulkApprove = async (): Promise<void> => {
      if (selectedIds.length === 0) return
      const ok = await confirmDialog(`确认对选中的 ${selectedIds.length} 条功能用例执行 L2 批量评审通过？通过后将自动确认生效并记录审批快照。`, {
        title: 'L2 批量评审通过',
        confirmLabel: '确认批量通过',
      })
      if (!ok) return
      setBusy(true)
      setError(null)
      try {
        const res = await call('/tp/api/cases/bulk-approve', { method: 'POST', body: JSON.stringify({ ids: selectedIds }) })
        setPicked({})
        setNotice(`已完成 L2 批量通过：${res?.approvedCount ?? selectedIds.length} 条用例已生效`)
        list.reload()
      } catch (err) {
        setError(toErrorMessage(err))
      } finally {
        setBusy(false)
      }
    }

    const runBulkDelete = async (): Promise<void> => {
      if (selectedIds.length === 0) return
      const ok = await confirmDialog(`确认删除选中的 ${selectedIds.length} 条测试用例？删除后不可恢复。`, {
        title: '批量删除测试用例',
        confirmLabel: '确认删除',
        danger: true,
      })
      if (!ok) return
      setBusy(true)
      setError(null)
      try {
        for (const id of selectedIds) {
          await call(`/tp/api/cases/${encodeURIComponent(id)}`, { method: 'DELETE' })
        }
        if (detailId && selectedIds.includes(detailId)) setDetailId(null)
        setPicked({})
        setNotice(`已批量删除 ${selectedIds.length} 条测试用例`)
        list.reload()
      } catch (err) {
        setError(toErrorMessage(err))
      } finally {
        setBusy(false)
      }
    }

    const openAiGenerateCases = async (): Promise<void> => {
      const targetMod = moduleFilter && moduleFilter !== '__none__' ? modules.find((m) => m.id === moduleFilter) : null
      try {
        await startTestModeAiTask({
          title: targetMod ? `为功能模块「${targetMod.name}」生成结构化功能测试用例草稿` : '依据已确认业务规则与测试点生成结构化功能测试用例草稿',
          skill: 'requirement-design',
          context: [
            targetMod ? `目标模块：${targetMod.id} · ${targetMod.name}` : `当前工作区功能模块：${modules.length} 个`,
            `当前已有用例：${items.length} 条（已确认 ${readyCount} / 评审通过 ${passedCount}）`,
          ].join('\n'),
          instruction: [
            '1. 先调用 list_case_specs 与已有测试点、用例列表对齐当前生效规范并查重。',
            '2. 为尚未覆盖测试点生成结构化功能测试用例草稿（填写 preconditions、testData、tags 与双列 structuredSteps，全部保持 draft）。',
            '3. 汇报新增用例编号与覆盖缺口。',
          ].join('\n'),
        })
      } catch (err) {
        setError(toErrorMessage(err))
      }
    }

    const submitCreate = async (event: React.FormEvent): Promise<void> => {
      event.preventDefault()
      if (!title.trim()) return
      setBusy(true)
      setError(null)
      try {
        const packed = packSteps(newSteps)
        await call('/tp/api/cases', {
          method: 'POST',
          body: JSON.stringify({
            title: title.trim(),
            kind: caseKind,
            moduleId: moduleId || null,
            priority,
            testPointId: testPointId || null,
            preconditions: preconditions.trim() || undefined,
            testData: testData.trim() || undefined,
            tags: tags.length > 0 ? tags : undefined,
            steps: packed.steps,
            structuredSteps: packed.structuredSteps.length > 0 ? packed.structuredSteps : undefined,
          }),
        })
        setFormOpen(false)
        setTitle('')
        setCaseKind('manual')
        setPreconditions('')
        setTestData('')
        setTags([])
        setNewSteps([{ seq: 1, action: '', expected: '' }])
        setTestPointId('')
        setNotice('已新建结构化测试用例草稿')
        list.reload()
      } catch (err) {
        setError(toErrorMessage(err))
      } finally {
        setBusy(false)
      }
    }

    const detail = detailId ? items.find((item) => item.id === detailId) ?? null : null
    const scriptById = new Map((webScriptsQuery.data?.items ?? []).map((s) => [s.id, s]))
    const appScriptById = new Map((appScriptsQuery.data?.items ?? []).map((s) => [s.id, s]))
    const detailWebScript = detail?.webScriptId ? scriptById.get(detail.webScriptId) : undefined
    const detailAppScript = detail?.appScriptId ? appScriptById.get(detail.appScriptId) : undefined
    const tpDocMap = new Map(tpList.map((tp) => [tp.id, tp.docId ?? null]))
    const docMatchedCases = batchDocId
      ? items.filter((c) => c.status === 'confirmed' && c.testPointId && tpDocMap.get(c.testPointId) === batchDocId)
      : []
    const batchTargetCases =
      batchMode === 'picked'
        ? items.filter((c) => picked[c.id] === true && c.status === 'confirmed')
        : docMatchedCases.filter((c) => !batchExcluded[c.id])
    const activeBatchCount = (batchesQuery.data?.items ?? []).filter((b) => b.status === 'active').length

    const generateWebForCase = async (item: CaseItem): Promise<void> => {
      if (item.status !== 'confirmed') return
      const rebind = Boolean(item.webScriptId)
      if (rebind) {
        const ok = await confirmDialog(
          `用例 ${item.id} 已关联脚本 ${item.webScriptId}。重新生成将创建新脚本并改绑，旧脚本与历史运行记录保留。继续吗？`,
          { title: '重新生成 Web 自动化脚本', confirmLabel: '继续生成' },
        )
        if (!ok) return
      }
      await startTestModeAiTask(buildWebScriptFromCaseAiTask({ ...item, rebind }))
    }

    const generateAppForCase = async (item: CaseItem): Promise<void> => {
      if (item.status !== 'confirmed') return
      const rebind = Boolean(item.appScriptId)
      if (rebind) {
        const ok = await confirmDialog(
          `用例 ${item.id} 已关联 APP 脚本 ${item.appScriptId}。重新生成将创建新脚本并改绑，旧脚本与历史运行记录保留。继续吗？`,
          { title: '重新生成 APP 自动化脚本', confirmLabel: '继续生成' },
        )
        if (!ok) return
      }
      await startTestModeAiTask(buildAppScriptFromCaseAiTask({ ...item, rebind }))
    }

    const startBatchGenerate = async (targetCases: CaseItem[], batchName: string, docId: string | null): Promise<void> => {
      if (targetCases.length === 0 || batchBusy) return
      setBatchBusy(true)
      setError(null)
      try {
        const res = await call('/tp/api/automation-batches', {
          method: 'POST',
          body: JSON.stringify({ name: batchName, docId, caseIds: targetCases.map((c) => c.id) }),
        })
        setBatchModalOpen(false)
        setPicked({})
        batchesQuery.reload()
        await startTestModeAiTask(buildBatchWebScriptsAiTask(res.item, targetCases))
      } catch (err) {
        setError(toErrorMessage(err))
      } finally {
        setBatchBusy(false)
      }
    }

    const finishBatch = async (id: string): Promise<void> => {
      await call(`/tp/api/automation-batches/${encodeURIComponent(id)}/finish`, { method: 'POST' })
      batchesQuery.reload()
    }

    const openEdit = (item: CaseItem): void => {
      setDetailId(null)
      setEditId(item.id)
      setEditVersion(typeof item.version === 'number' ? item.version : undefined)
      setEditWasPassed(item.review === 'passed')
      setEditTitle(item.title)
      setEditKind((item.kind as 'manual' | 'api' | 'web' | 'app') ?? 'manual')
      setEditPriority(item.priority)
      setEditModuleId(item.moduleId ?? '')
      setEditTestPointId(item.testPointId ?? '')
      setEditPreconditions(item.preconditions ?? '')
      setEditTestData(item.testData ?? '')
      setEditTags(Array.isArray(item.tags) ? [...item.tags] : [])
      setEditSteps(toEditableSteps(item))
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
        const packed = packSteps(editSteps)
        await call(`/tp/api/cases/${encodeURIComponent(id)}`, {
          method: 'PATCH',
          body: JSON.stringify({
            title: editTitle.trim(),
            kind: editKind,
            priority: editPriority,
            preconditions: editPreconditions.trim(),
            testData: editTestData.trim(),
            tags: editTags,
            steps: packed.steps,
            structuredSteps: packed.structuredSteps,
            moduleId: editModuleId === '' ? null : editModuleId,
            testPointId: editTestPointId === '' ? null : editTestPointId,
            ...(editVersion !== undefined ? { expectedVersion: editVersion } : {}),
          }),
        })
        setEditId(null)
        setEditVersion(undefined)
        setNotice(editWasPassed ? `已保存 ${id} 修改（原已通过用例已重置为草稿待复审）` : `已保存 ${id} 修改`)
        list.reload()
        testpointsQuery.reload()
      } catch (err) {
        const msg = toErrorMessage(err)
        setEditError(msg)
        if (msg.includes('已被他处修改')) list.reload()
      } finally {
        setEditBusy(false)
      }
    }

    const removeCase = async (item: CaseItem): Promise<void> => {
      const confirmed = await confirmDialog(`确认删除用例「${item.title}」吗？删除后不可恢复。`, {
        title: '删除测试用例',
        confirmLabel: '确认删除',
        danger: true,
      })
      if (!confirmed) return
      setBusy(true)
      setError(null)
      try {
        await call(`/tp/api/cases/${encodeURIComponent(item.id)}`, { method: 'DELETE' })
        if (detailId === item.id) setDetailId(null)
        if (editId === item.id) setEditId(null)
        setNotice(`已删除用例 ${item.id}`)
        list.reload()
      } catch (err) {
        setError(toErrorMessage(err))
      } finally {
        setBusy(false)
      }
    }

    const filterTestpointsForModule = (selectedModId: string, currentTpId: string) => {
      if (!selectedModId) return tpList
      return tpList.filter((tp) => tp.moduleId === selectedModId || tp.id === currentTpId)
    }

    const renderStructuredStepsEditor = (
      rows: StructuredStepItem[],
      setRows: React.Dispatch<React.SetStateAction<StructuredStepItem[]>>,
    ): JSX.Element => {
      const moveRow = (idx: number, delta: -1 | 1): void => {
        const target = idx + delta
        if (target < 0 || target >= rows.length) return
        setRows((prev) => {
          const copy = [...prev]
          const tmp = copy[idx]
          copy[idx] = copy[target]
          copy[target] = tmp
          return copy.map((r, i) => ({ ...r, seq: i + 1 }))
        })
      }
      return h(
        'div',
        { className: 'tp-steps-editor' },
        rows.map((row, idx) =>
          h(
            'div',
            { key: idx, className: 'tp-step-edit-row' },
            h('span', { className: 'tp-step-edit-seq tp-mono' }, `#${idx + 1}`),
            h('textarea', {
              className: 'tp-input',
              rows: 2,
              value: row.action,
              placeholder: '操作步骤（输入 / 点击 / 调用）',
              'aria-label': `步骤 ${idx + 1} 操作`,
              onChange: (e: React.ChangeEvent<HTMLTextAreaElement>) =>
                setRows((prev) => prev.map((r, i) => (i === idx ? { ...r, action: e.target.value } : r))),
            }),
            h('textarea', {
              className: 'tp-input',
              rows: 2,
              value: row.expected,
              placeholder: '预期结果（断言 / 页面反馈）',
              'aria-label': `步骤 ${idx + 1} 预期结果`,
              onChange: (e: React.ChangeEvent<HTMLTextAreaElement>) =>
                setRows((prev) => prev.map((r, i) => (i === idx ? { ...r, expected: e.target.value } : r))),
            }),
            h(
              'div',
              { className: 'tp-step-edit-ops' },
              h('button', { type: 'button', className: 'tp-btn tp-btn-sm', disabled: idx === 0, title: '上移', onClick: () => moveRow(idx, -1) }, '↑'),
              h('button', { type: 'button', className: 'tp-btn tp-btn-sm', disabled: idx === rows.length - 1, title: '下移', onClick: () => moveRow(idx, 1) }, '↓'),
              h(
                'button',
                {
                  type: 'button',
                  className: 'tp-btn tp-btn-sm',
                  title: '删除步骤',
                  onClick: () =>
                    setRows((prev) => {
                      const next = prev.filter((_, i) => i !== idx)
                      return next.length > 0 ? next.map((r, i) => ({ ...r, seq: i + 1 })) : [{ seq: 1, action: '', expected: '' }]
                    }),
                },
                '×',
              ),
            ),
          ),
        ),
        h(
          'div',
          null,
          h(
            'button',
            {
              type: 'button',
              className: 'tp-btn tp-btn-sm',
              onClick: () => setRows((prev) => [...prev, { seq: prev.length + 1, action: '', expected: '' }]),
            },
            '+ 添加步骤',
          ),
        ),
      )
    }

    const createTpOptions = filterTestpointsForModule(moduleId, testPointId)
    const editTpOptions = filterTestpointsForModule(editModuleId, editTestPointId)

    return h(
      'div',
      { className: 'tp-stack' },
      h(ErrorBanner, { error: list.error ?? modulesQuery.error ?? error }),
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
        { className: 'tp-grid' },
        h(StatCard, { label: '用例总数', value: items.length }),
        h(StatCard, { label: '所属模块数', value: ownerCount }),
        h(StatCard, { label: '已确认 / 评审通过', value: `${readyCount} / ${passedCount}` }),
        h(StatCard, { label: '待完善草稿', value: pendingCount }),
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
            `用例（${filtered.length}${filtered.length !== items.length ? ` / ${items.length}` : ''}）`,
            h(InfoTip, { text: '流转：草稿 → 提交 AI 预评审 → 已确认/评审通过（或打回修订）；仅已确认用例可生成或关联自动化脚本。' }),
          ),
          h(
            'div',
            { className: 'tp-toolbar' },
            h('button', { type: 'button', className: 'tp-btn', onClick: () => { void openAiGenerateCases() } }, 'AI 生成用例'),
            h('button', { type: 'button', className: 'tp-btn', onClick: () => setBatchDrawerOpen(true) }, activeBatchCount > 0 ? `生成 Web 自动化批次（${activeBatchCount}）` : '生成 Web 自动化批次'),
            h(
              'button',
              {
                type: 'button',
                className: 'tp-btn tp-btn-primary',
                onClick: () => {
                  setModuleId(moduleFilter && moduleFilter !== '__none__' ? moduleFilter : '')
                  setTestPointId(testPointFilter || '')
                  setError(null)
                  setFormOpen(true)
                },
              },
              '新建用例',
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
              setTestPointFilter('')
              setPriorityFilter('')
              setStatusFilter('')
              setReviewFilter('')
              setAutomationFilter('')
              setPendingOnly(false)
              setContextChip(null)
            },
          },
          h('input', {
            className: 'tp-input tp-filter-search',
            value: query,
            onChange: (e: React.ChangeEvent<HTMLInputElement>) => setQuery(e.target.value),
            placeholder: '搜索编号、标题、标签、步骤或模块',
            'aria-label': '搜索测试用例',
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
            h('option', { value: '' }, '全部功能模块'),
            h('option', { value: '__none__' }, '未归类'),
            ...modules.map((module) => h('option', { key: module.id, value: module.id }, `${module.name}（${module.id}）`)),
          ),
          h(
            Select,
            { className: 'tp-select', value: priorityFilter, onChange: (event: React.ChangeEvent<HTMLSelectElement>) => setPriorityFilter(event.target.value), 'aria-label': '按优先级筛选' },
            h('option', { value: '' }, '全部优先级'),
            ...PRIORITY_OPTIONS.map((value) => h('option', { key: value, value }, value)),
          ),
          h(
            Select,
            { className: 'tp-select', value: statusFilter, onChange: (event: React.ChangeEvent<HTMLSelectElement>) => setStatusFilter(event.target.value), 'aria-label': '按状态筛选' },
            h('option', { value: '' }, '全部状态'),
            ...['draft', 'confirmed', 'deprecated'].map((value) => h('option', { key: value, value }, STATUS_LABEL[value] ?? value)),
          ),
          h(
            Select,
            { className: 'tp-select', value: reviewFilter, onChange: (event: React.ChangeEvent<HTMLSelectElement>) => setReviewFilter(event.target.value), 'aria-label': '按评审结论筛选' },
            h('option', { value: '' }, '全部评审结论'),
            ...['pending', 'passed', 'rejected'].map((value) => h('option', { key: value, value }, REVIEW_LABEL[value] ?? value)),
          ),
          h(
            Select,
            {
              className: 'tp-select',
              id: 'tp-case-automation-filter',
              value: automationFilter,
              onChange: (event: React.ChangeEvent<HTMLSelectElement>) => setAutomationFilter(event.target.value),
              'aria-label': '按自动化关联筛选',
            },
            h('option', { value: '' }, '全部'),
            h('option', { value: 'web' }, '测试用例(web)'),
            h('option', { value: 'app' }, '测试用例(app)'),
            h('option', { value: 'unlinked' }, '未关联'),
          ),
          h(
            'label',
            { className: 'tp-check-inline' },
            h('input', { type: 'checkbox', checked: pendingOnly, onChange: (e: React.ChangeEvent<HTMLInputElement>) => setPendingOnly(e.target.checked) }),
            h('span', null, '只看待更新'),
          ),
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
                      setTestPointFilter('')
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
          { selectedCount: selectedIds.length, onClear: () => setPicked({}) },
          h('button', { type: 'button', className: 'tp-btn tp-btn-sm', disabled: busy, onClick: () => void runBulkApprove() }, 'L2 批量通过'),
          h('button', { type: 'button', className: 'tp-btn tp-btn-sm', disabled: busy, onClick: () => void runBulkStatusOrModule({ status: 'confirmed' }, `已批量确认 ${selectedIds.length} 条用例`) }, '批量确认'),
          h('button', { type: 'button', className: 'tp-btn tp-btn-sm', disabled: busy, onClick: () => { setBatchMode('picked'); setBatchModalOpen(true) } }, '批量生成 Web'),
          h(
            Select,
            {
              className: 'tp-select',
              value: batchModuleId,
              'aria-label': '批量归属模块',
              onChange: (e: React.ChangeEvent<HTMLSelectElement>) => {
                const next = e.target.value
                setBatchModuleId(next)
                if (next) void runBulkStatusOrModule({ moduleId: next === '__none__' ? null : next }, `已批量调整 ${selectedIds.length} 条用例的所属模块`)
              },
            },
            h('option', { value: '' }, '批量归属模块…'),
            h('option', { value: '__none__' }, '清除模块归属'),
            ...modules.map((m) => h('option', { key: m.id, value: m.id }, m.name)),
          ),
          h('button', { type: 'button', className: 'tp-btn tp-btn-sm', disabled: busy, onClick: () => void runBulkStatusOrModule({ status: 'deprecated' }, `已批量废弃 ${selectedIds.length} 条用例`) }, '批量废弃'),
          h('button', { type: 'button', className: 'tp-btn tp-btn-sm tp-btn-danger', disabled: busy, onClick: () => void runBulkDelete() }, '批量删除'),
        ),
        items.length === 0
          ? h(Empty, { text: '暂无测试用例', hint: '新建结构化用例，或点击「AI 生成用例」基于测试点生成草稿。', action: h(Button, { onClick: () => setFormOpen(true) }, '新建用例') })
          : filtered.length === 0
            ? h(Empty, { text: '暂无匹配的测试用例', hint: '请调整搜索词或筛选条件。' })
            : h(
                TableFrame,
                {
                  className: 'tp-table tp-table-fixed tp-table-cols-fixed tp-functional-cases',
                  tableId: 'functional-cases',
                  columns: [
                    {
                      label: '选',
                      header: h('input', {
                        type: 'checkbox',
                        checked: allPageSelected,
                        'aria-label': '全选当前页用例',
                        onChange: (e: React.ChangeEvent<HTMLInputElement>) => toggleAllOnPage(e.target.checked),
                      }),
                      width: '4%',
                      compact: true,
                      align: 'center',
                    },
                    { label: '用例编号', width: '8%', compact: true },
                    { label: '用例标题', width: '40%' },
                    { label: '功能模块', width: '10%' },
                    { label: '优先级', width: '5%', compact: true, align: 'center' },
                    { label: '状态', width: '7%', compact: true, align: 'center' },
                    { label: '评审结论', width: '6%', optional: true, compact: true, align: 'center' },
                    { label: '自动化', width: '5%', optional: true, compact: true, align: 'center' },
                    { label: '步骤', width: '4%', optional: true, compact: true, align: 'right' },
                    { label: '操作', width: '11%', align: 'center' },
                  ],
                },
                h(
                  'tbody',
                  null,
                  pagedCases.items.map((item: CaseItem) => {
                    const stepCount = item.structuredSteps?.length || item.steps.length
                    const tpInfo = item.testPointId ? tpMap.get(item.testPointId) : null
                    return h(
                      'tr',
                      { key: item.id },
                      h(
                        'td',
                        { style: { textAlign: 'center' } },
                        h('input', {
                          type: 'checkbox',
                          'aria-label': `选择用例 ${item.id}`,
                          checked: picked[item.id] === true,
                          onChange: (e: React.ChangeEvent<HTMLInputElement>) => setPicked((prev) => ({ ...prev, [item.id]: e.target.checked })),
                        }),
                      ),
                      h('td', { className: 'tp-mono' }, item.id),
                      h(
                        'td',
                        { className: 'tp-col-title' },
                        h(
                          'div',
                          { className: 'tp-row-title-wrap' },
                          h(
                            'button',
                            { type: 'button', className: 'tp-row-title-btn', title: item.title, onClick: () => setDetailId(item.id) },
                            h('span', { className: 'tp-row-title-text' }, item.title),
                          ),
                          item.testPointId || (item.tags && item.tags.length > 0) || item.webScriptId || item.appScriptId
                            ? h(
                                'div',
                                { className: 'tp-row-sub-line' },
                                item.testPointId
                                  ? h('span', { className: 'tp-row-sub-clamp', title: testPointLabel(item.testPointId) }, `测试点：${tpInfo ? tpInfo.title : item.testPointId}`)
                                  : null,
                                ...(item.tags ?? []).slice(0, 2).map((tag, i) => h('span', { key: i, className: 'tp-pill tp-pill-gray' }, tag)),
                                item.webScriptId ? h('span', { className: 'tp-mono' }, `Web:${item.webScriptId}`) : null,
                                item.appScriptId ? h('span', { className: 'tp-mono' }, `APP:${item.appScriptId}`) : null,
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
                      h('td', { className: 'tp-mono tp-nowrap', style: { textAlign: 'center' } }, item.priority),
                      h(
                        'td',
                        { className: 'tp-nowrap' },
                        h(
                          'div',
                          { style: { display: 'flex', flexWrap: 'wrap', gap: 4, alignItems: 'center', justifyContent: 'center' } },
                          h(Badge, { status: item.status }),
                          item.pendingUpdate ? h('span', { className: 'tp-pill tp-pill-amber', title: '上游变更待更新，暂禁转自动化' }, '待更新') : null,
                        ),
                      ),
                      h(
                        'td',
                        { style: { textAlign: 'center' } },
                        h(
                          'div',
                          { style: { display: 'flex', flexWrap: 'wrap', gap: 4, alignItems: 'center', justifyContent: 'center' } },
                          h(ReviewBadge, { review: item.review }),
                          item.aiPreReview && item.review === 'pending' ? h('span', { className: 'tp-pill tp-pill-gray', title: item.aiPreReview.summary }, '已预审') : null,
                        ),
                      ),
                      h(
                        'td',
                        { style: { textAlign: 'center' } },
                        item.aggregatedStatus && item.aggregatedStatus !== 'unlinked'
                          ? h(
                              'span',
                              {
                                className:
                                  item.aggregatedStatus === 'passed'
                                    ? 'tp-pill tp-pill-green'
                                    : item.aggregatedStatus === 'failed'
                                      ? 'tp-pill tp-pill-red'
                                      : 'tp-pill tp-pill-amber',
                              },
                              item.aggregatedStatus === 'passed' ? '通过' : item.aggregatedStatus === 'failed' ? '失败' : '部分验证',
                            )
                          : h('span', { className: 'tp-entity-ref-empty' }, '—'),
                      ),
                      h('td', { className: 'tp-mono tp-nowrap', style: { textAlign: 'right' } }, String(stepCount)),
                      h(
                        'td',
                        { className: 'tp-table-actions' },
                        h(RowActions, {
                          direct: [{ label: '查看', onClick: () => setDetailId(item.id) }],
                          overflow: [
                            { label: '编辑', onClick: () => openEdit(item) },
                            item.status === 'draft' ? { label: '确认生效', disabled: busy, onClick: () => { void patch(item.id, { status: 'confirmed' }, `已确认用例 ${item.id}`) } } : null,
                            { label: '提交 AI 预评审', disabled: busy, onClick: () => { void submitPreReview(item) } },
                            { label: '评审通过', disabled: busy || item.review === 'passed', onClick: () => { void patch(item.id, { review: 'passed', status: 'confirmed' }, `${item.id} 已评审通过`) } },
                            { label: '打回修订', disabled: busy, onClick: () => { setRejectTarget(item); setRejectReason(item.rejectReason ?? '') } },
                            item.review === 'rejected'
                              ? { label: '交 AI 修订', disabled: busy, onClick: () => { void startCaseRevisionAi(item) } }
                              : null,
                            item.review === 'passed' || item.reviewStage === 'pending_review'
                              ? { label: '撤回评审', disabled: busy, onClick: () => { void withdrawReview(item) } }
                              : null,
                            item.pendingUpdate ? { label: '确认无需修订', disabled: busy, onClick: () => { void confirmNoUpdateCase(item) } } : null,
                            {
                              label: item.webScriptId ? '重新生成 Web' : '生成 Web',
                              disabled: item.status !== 'confirmed',
                              title: item.status !== 'confirmed' ? '请先确认用例后再生成自动化脚本' : '生成 Web 自动化脚本',
                              onClick: () => { void generateWebForCase(item) },
                            },
                            appExecCapable || Boolean(item.appScriptId)
                              ? {
                                  label: item.appScriptId ? '重新生成 APP' : '生成 APP',
                                  disabled: item.status !== 'confirmed',
                                  title: item.status !== 'confirmed' ? '请先确认用例后再生成自动化脚本' : '生成 APP 自动化脚本',
                                  onClick: () => { void generateAppForCase(item) },
                                }
                              : null,
                            item.status !== 'deprecated'
                              ? { label: '标记废弃', disabled: busy, onClick: () => { void patch(item.id, { status: 'deprecated' }, `已废弃用例 ${item.id}`) } }
                              : { label: '恢复草稿', disabled: busy, onClick: () => { void patch(item.id, { status: 'draft' }, `已恢复用例 ${item.id} 为草稿`) } },
                            { label: '删除', danger: true, disabled: busy, onClick: () => { void removeCase(item) } },
                          ],
                        }),
                      ),
                    )
                  }),
                ),
              ),
        h(Pager, { page: pagedCases.page, total: filtered.length, onPage: pagedCases.setPage }),
      ),
      formOpen
        ? h(
            Drawer,
            {
              title: '新建结构化测试用例',
              subtitle: '保存为草稿后可提交 AI 预评审或批量审批',
              wide: true,
              dirty: Boolean(title.trim() || preconditions.trim() || testData.trim() || tags.length > 0 || newSteps.some((s) => s.action.trim() || s.expected.trim())),
              onClose: () => setFormOpen(false),
              footer: h(
                'div',
                { className: 'tp-drawer-foot-split' },
                h('button', { type: 'button', className: 'tp-btn', onClick: () => setFormOpen(false) }, '取消'),
                h('button', { type: 'submit', form: 'tp-case-create-form', className: 'tp-btn tp-btn-primary', disabled: busy }, busy ? '保存中…' : '保存草稿'),
              ),
            },
            h(ErrorBanner, { error }),
            h(
              'form',
              { id: 'tp-case-create-form', className: 'tp-stack', onSubmit: submitCreate },
              h(Field, { label: '用例标题' }, h('input', { className: 'tp-input', value: title, onChange: (e: React.ChangeEvent<HTMLInputElement>) => setTitle(e.target.value), placeholder: '例如：错误密码登录返回 401 且不泄露账号存在性', required: true })),
              h(
                'div',
                { className: 'tp-row' },
                h(
                  Field,
                  { label: '功能模块' },
                  h(
                    Select,
                    {
                      className: 'tp-select',
                      value: moduleId,
                      onChange: (e: React.ChangeEvent<HTMLSelectElement>) => {
                        const nextMod = e.target.value
                        setModuleId(nextMod)
                        if (nextMod && testPointId && tpMap.get(testPointId)?.moduleId !== nextMod) {
                          setTestPointId('')
                        }
                      },
                    },
                    h('option', { value: '' }, '未指定模块'),
                    ...modules.map((module) => h('option', { key: module.id, value: module.id }, `${module.name}（${module.id}）`)),
                  ),
                ),
                h(
                  Field,
                  { label: '用例类型' },
                  h(
                    Select,
                    {
                      className: 'tp-select',
                      value: caseKind,
                      'aria-label': '新建用例类型',
                      id: 'tp-case-create-kind',
                      onChange: (e: React.ChangeEvent<HTMLSelectElement>) => setCaseKind(e.target.value as 'manual' | 'api' | 'web' | 'app'),
                    },
                    h('option', { value: 'manual' }, '功能 / 手工'),
                    h('option', { value: 'web' }, 'Web 端'),
                    h('option', { value: 'app' }, 'APP / 移动端'),
                    h('option', { value: 'api' }, '接口'),
                  ),
                ),
                h(
                  Field,
                  { label: '优先级' },
                  h(Select, { className: 'tp-select', value: priority, onChange: (e: React.ChangeEvent<HTMLSelectElement>) => setPriority(e.target.value) }, ...PRIORITY_OPTIONS.map((value) => h('option', { key: value, value }, value))),
                ),
              ),
              h(
                Field,
                { label: moduleId ? `关联测试点（已按所选模块过滤，共 ${createTpOptions.length} 个）` : '关联测试点（可选）' },
                h(
                  Select,
                  { className: 'tp-select', value: testPointId, onChange: (e: React.ChangeEvent<HTMLSelectElement>) => setTestPointId(e.target.value) },
                  h('option', { value: '' }, '未关联'),
                  ...createTpOptions.map((tp) => h('option', { key: tp.id, value: tp.id }, `${tp.title}（${tp.id}）`)),
                ),
              ),
              h(Field, { label: '操作步骤与预期结果' }, renderStructuredStepsEditor(newSteps, setNewSteps)),
              h('details', { className: 'tp-stack tp-more-fields' }, h('summary', { className: 'tp-hint', style: { cursor: 'pointer' } }, '更多信息（前置条件 / 测试数据 / 标签，可选）'),
                h(Field, { label: '前置条件（可选）' }, h('textarea', { className: 'tp-input', rows: 2, value: preconditions, onChange: (e: React.ChangeEvent<HTMLTextAreaElement>) => setPreconditions(e.target.value), placeholder: '例如：已存在已激活测试账号，未处于锁定态' })),
                h(Field, { label: '测试数据（可选）' }, h('textarea', { className: 'tp-input', rows: 2, value: testData, onChange: (e: React.ChangeEvent<HTMLTextAreaElement>) => setTestData(e.target.value), placeholder: '例如：username=demo_user，password=Wrong#123' })),
                h(Field, { label: '标签（可选）' }, h(TagInput, { value: tags, onChange: setTags, placeholder: '输入标签后按回车（如 冒烟 / 鉴权 / 边界）', allowComma: true })),
              ),
            ),
          )
        : null,
      detail
        ? h(
            Drawer,
            {
              title: `${detail.id} · ${detail.title}`,
              subtitle: `${detail.priority} · ${moduleName(detail.moduleId)}`,
              wide: true,
              backdropDismiss: true,
              onClose: () => setDetailId(null),
              headerExtra: h(ActionMenu, {
                label: '评审操作',
                size: 'sm',
                disabled: busy,
                items: [
                  detail.review === 'passed' || detail.reviewStage === 'pending_review'
                    ? { key: 'withdraw', label: '撤回评审', disabled: busy, onClick: () => { void withdrawReview(detail) } }
                    : null,
                  detail.pendingUpdate
                    ? { key: 'no-update', label: '确认无需修订', disabled: busy, onClick: () => { void confirmNoUpdateCase(detail) } }
                    : null,
                  detail.review === 'rejected'
                    ? { key: 'ai-revision', label: '交 AI 修订', disabled: busy, onClick: () => { void startCaseRevisionAi(detail) } }
                    : null,
                  { key: 'pre-review', label: 'AI 预评审', disabled: busy, onClick: () => { void submitPreReview(detail) } },
                  { key: 'reject', label: '打回修订', disabled: busy, onClick: () => { setRejectTarget(detail); setRejectReason(detail.rejectReason ?? '') } },
                  detail.review !== 'passed'
                    ? { key: 'pass', label: '评审通过', disabled: busy, onClick: () => { void patch(detail.id, { review: 'passed', status: 'confirmed' }, `${detail.id} 已评审通过`) } }
                    : null,
                  detail.status !== 'deprecated'
                    ? { key: 'deprecate', label: '标记废弃', disabled: busy, onClick: () => { void patch(detail.id, { status: 'deprecated' }, `已废弃 ${detail.id}`) } }
                    : { key: 'restore', label: '恢复草稿', disabled: busy, onClick: () => { void patch(detail.id, { status: 'draft' }, `已恢复 ${detail.id} 为草稿`) } },
                ],
              }),
              footer: h(
                'div',
                { className: 'tp-drawer-foot-group' },
                h('button', { type: 'button', className: 'tp-btn tp-btn-sm tp-btn-danger', disabled: busy, onClick: () => { void removeCase(detail) } }, '删除'),
                h('button', { type: 'button', className: 'tp-btn tp-btn-sm tp-btn-primary', onClick: () => openEdit(detail) }, '编辑'),
              ),
            },
            h(ErrorBanner, { error }),
            h(
              'div',
              { className: 'tp-drawer-meta-bar' },
              h(Badge, { status: detail.status }),
              h(ReviewBadge, { review: detail.review }),
              h('span', { className: 'tp-pill tp-pill-gray tp-mono' }, detail.priority),
              detail.pendingUpdate ? h('span', { className: 'tp-pill tp-pill-amber' }, '待更新') : null,
              h(EntityRef, { id: detail.moduleId, name: detail.moduleId ? moduleMap.get(detail.moduleId) : null, fallback: '未归类' }),
            ),
            detail.review === 'rejected' && detail.rejectReason
              ? h('div', { className: 'tp-callout tp-callout-danger' }, h('span', null, `打回原因：${detail.rejectReason}`))
              : null,
            detail.aiPreReview
              ? h(
                  DrawerSection,
                  { title: 'AI 预评审结果' },
                  h(
                    'div',
                    { className: 'tp-row', style: { gap: 6, flexWrap: 'wrap' } },
                    h('span', { className: detail.aiPreReview.coverageOk ? 'tp-pill tp-pill-green' : 'tp-pill tp-pill-red' }, detail.aiPreReview.coverageOk ? '✓ 覆盖度达标' : '✗ 未关联模块/测试点'),
                    h('span', { className: detail.aiPreReview.noDuplicate ? 'tp-pill tp-pill-green' : 'tp-pill tp-pill-red' }, detail.aiPreReview.noDuplicate ? '✓ 无重复标题' : '✗ 存在重复标题'),
                    h('span', { className: detail.aiPreReview.specCompliant ? 'tp-pill tp-pill-green' : 'tp-pill tp-pill-red' }, detail.aiPreReview.specCompliant ? '✓ 步骤完整' : '✗ 步骤缺失'),
                  ),
                  h('p', { className: 'tp-drawer-text-block', style: { marginTop: 6 } }, detail.aiPreReview.summary),
                )
              : null,
            h(
              DrawerSection,
              { title: '基础信息' },
              h(
                'dl',
                { className: 'tp-defect-fields' },
                h('dt', null, '功能模块'),
                h('dd', null, h(EntityRef, { id: detail.moduleId, name: detail.moduleId ? moduleMap.get(detail.moduleId) : null, fallback: '未归类' })),
                h('dt', null, '关联测试点'),
                h('dd', null, h(EntityRef, { id: detail.testPointId, name: detail.testPointId ? tpMap.get(detail.testPointId)?.title : null, fallback: '未关联' })),
                h('dt', null, '规范来源'),
                h('dd', null, detail.caseSpecId ? `${detail.caseSpecId}（v${Number(detail.caseSpecVersion) || 0}）` : '内置规范'),
                h('dt', null, '团队覆盖'),
                h('dd', null, caseSpecCoverageLabel(detail)),
                detail.tags && detail.tags.length > 0
                  ? h(
                      React.Fragment,
                      null,
                      h('dt', null, '标签'),
                      h('dd', null, h('div', { className: 'tp-tag-input-list' }, detail.tags.map((t, i) => h('span', { key: i, className: 'tp-pill tp-pill-gray' }, t)))),
                    )
                  : null,
              ),
            ),
            detail.preconditions?.trim()
              ? h(DrawerSection, { title: '前置条件' }, h('p', { className: 'tp-drawer-text-block' }, detail.preconditions))
              : null,
            detail.testData?.trim()
              ? h(DrawerSection, { title: '测试数据' }, h('p', { className: 'tp-drawer-text-block' }, detail.testData))
              : null,
            h(
              DrawerSection,
              { title: '测试步骤与预期结果' },
              detail.structuredSteps && detail.structuredSteps.length > 0
                ? h(
                    'table',
                    { className: 'tp-table' },
                    h('thead', null, h('tr', null, h('th', { style: { width: 48 } }, '#'), h('th', null, '操作步骤'), h('th', null, '预期结果'))),
                    h(
                      'tbody',
                      null,
                      detail.structuredSteps.map((st, idx) =>
                        h('tr', { key: idx }, h('td', { className: 'tp-mono' }, String(st.seq ?? idx + 1)), h('td', null, st.action), h('td', null, st.expected || '—')),
                      ),
                    ),
                  )
                : detail.steps.length > 0
                  ? h('ol', { className: 'tp-defect-steps' }, detail.steps.map((step, index) => h('li', { key: index }, step)))
                  : h('div', { className: 'tp-hint' }, '暂无步骤，点击「编辑」补充操作步骤与预期结果。'),
            ),
            h(
              DrawerSection,
              { title: '关联自动化脚本（一对多）' },
              detail.linkedScriptSummaries && detail.linkedScriptSummaries.length > 0
                ? h(
                    'div',
                    { className: 'tp-stack', style: { marginBottom: 8 } },
                    ...detail.linkedScriptSummaries.map((s) =>
                      h(
                        'div',
                        { key: `${s.kind}-${s.id}`, className: 'tp-row', style: { gap: 6, flexWrap: 'wrap', alignItems: 'center' } },
                        h('span', { className: 'tp-mono' }, `${s.id}（${s.kind === 'web' ? 'Web' : s.kind === 'app' ? 'APP' : '节点流'}）`),
                        h(
                          'span',
                          { className: s.syncStatus === 'synced' ? 'tp-pill tp-pill-green' : s.syncStatus === 'upstream_deprecated' ? 'tp-pill tp-pill-gray' : 'tp-pill tp-pill-amber' },
                          s.syncStatus === 'synced'
                            ? '已同步'
                            : s.syncStatus === 'upstream_warning'
                              ? '上游变更预警'
                              : s.syncStatus === 'pending_sync'
                                ? '待同步'
                                : '上游已废弃',
                        ),
                        s.latestRunStatus ? h('span', { className: 'tp-hint' }, `最近运行：${s.latestRunStatus}`) : h('span', { className: 'tp-hint' }, '尚未正式运行'),
                      ),
                    ),
                  )
                : null,
              detail.webScriptId
                ? h(
                    'div',
                    { className: 'tp-stack' },
                    h('dl', { className: 'tp-kv' }, h(Kv, { label: 'Web 脚本' }, `${detail.webScriptId}${detailWebScript ? ` · ${detailWebScript.name}` : ''}`)),
                    h(
                      'div',
                      { className: 'tp-row' },
                      h(Button, { size: 'sm', onClick: () => navigateWorkbench('web', 'cases') }, '查看 Web 脚本'),
                      h(Button, { size: 'sm', disabled: detail.status !== 'confirmed', title: detail.status !== 'confirmed' ? '先确认用例' : undefined, onClick: () => { void generateWebForCase(detail) } }, '重新生成 Web'),
                    ),
                  )
                : h(
                    'div',
                    { className: 'tp-row', style: { justifyContent: 'space-between', alignItems: 'center' } },
                    h('span', { className: 'tp-hint' }, '尚未关联 Web 自动化脚本。'),
                    h(Button, { size: 'sm', disabled: detail.status !== 'confirmed', title: detail.status !== 'confirmed' ? '先确认用例' : undefined, onClick: () => { void generateWebForCase(detail) } }, '生成 Web'),
                  ),
              detail.appScriptId
                ? h(
                    'div',
                    { className: 'tp-stack', style: { marginTop: 8 } },
                    h('dl', { className: 'tp-kv' }, h(Kv, { label: 'APP 脚本' }, `${detail.appScriptId}${detailAppScript ? ` · ${detailAppScript.name}` : ''}`)),
                    h(
                      'div',
                      { className: 'tp-row' },
                      h(Button, { size: 'sm', onClick: () => navigateWorkbench('app', 'cases') }, '查看 APP 脚本'),
                      appExecCapable
                        ? h(Button, { size: 'sm', disabled: detail.status !== 'confirmed', title: detail.status !== 'confirmed' ? '先确认用例' : undefined, onClick: () => { void generateAppForCase(detail) } }, '重新生成 APP')
                        : null,
                    ),
                  )
                : appExecCapable
                  ? h(
                      'div',
                      { className: 'tp-row', style: { justifyContent: 'space-between', alignItems: 'center', marginTop: 6 } },
                      h('span', { className: 'tp-hint' }, '尚未关联 APP 自动化脚本。'),
                      h(Button, { size: 'sm', disabled: detail.status !== 'confirmed', title: detail.status !== 'confirmed' ? '先确认用例' : undefined, onClick: () => { void generateAppForCase(detail) } }, '生成 APP'),
                    )
                  : null,
            ),
            h(
              DrawerSection,
              { title: '最近运行记录（最多 50 条）' },
              detailRuns.loading
                ? h('div', { className: 'tp-hint' }, '加载中…')
                : detailRuns.error
                  ? h(ErrorBanner, { error: detailRuns.error })
                  : (detailRuns.data?.items ?? []).length === 0
                    ? h('div', { className: 'tp-hint' }, '暂无关联运行记录')
                    : h(
                        'div',
                        { className: 'tp-stack' },
                        (detailRuns.data?.items ?? []).map((r) =>
                          h(
                            'div',
                            { key: r.id, className: 'tp-row', style: { justifyContent: 'space-between', alignItems: 'center' } },
                            h('span', { className: 'tp-mono' }, `${r.id} · ${runStatusLabel(r.status)} · ${nowText(r.startedAt)}`),
                            h(Button, { size: 'sm', onClick: () => setOpenRunId(r.id) }, '查看运行'),
                          ),
                        ),
                      ),
            ),
          )
        : null,
      openRunId ? h(RunDrawer, { runId: openRunId, onClose: () => setOpenRunId(null), onRunChange: () => detailRuns.reload() }) : null,
      rejectTarget
        ? h(
            Modal,
            {
              title: `打回用例修订 · ${rejectTarget.id}`,
              description: rejectTarget.title,
              onClose: () => setRejectTarget(null),
              footer: h(
                'div',
                { className: 'tp-row', style: { justifyContent: 'flex-end', gap: 8 } },
                h('button', { type: 'button', className: 'tp-btn', onClick: () => setRejectTarget(null) }, '取消'),
                h('button', { type: 'button', className: 'tp-btn tp-btn-danger', disabled: busy || !rejectReason.trim(), onClick: () => { void submitReject() } }, busy ? '提交中…' : '确认打回'),
              ),
            },
            h(
              Field,
              { label: '打回原因（将展示在用例详情中供修订参考）' },
              h('textarea', {
                className: 'tp-input',
                rows: 4,
                value: rejectReason,
                placeholder: '说明缺失的边界条件、步骤歧义或不符合用例规范之处…',
                onChange: (e: React.ChangeEvent<HTMLTextAreaElement>) => setRejectReason(e.target.value),
              }),
            ),
          )
        : null,
      batchModalOpen
        ? h(
            Modal,
            {
              title: '批量生成 Web 自动化脚本',
              description: '将按顺序在单个测试模式会话中逐条生成，用例较多时预计耗时较长；仅包含「已确认」用例。',
              onClose: () => setBatchModalOpen(false),
              footer: h(
                React.Fragment,
                null,
                h(Button, { onClick: () => setBatchModalOpen(false) }, '取消'),
                h(
                  Button,
                  {
                    variant: 'primary',
                    disabled: batchTargetCases.length === 0 || batchBusy,
                    onClick: () => {
                      const docObj = (docsQuery.data?.items ?? []).find((d) => d.id === batchDocId)
                      const bName = batchMode === 'doc' && docObj ? `需求 ${docObj.title.slice(0, 24)}` : `勾选 ${batchTargetCases.length} 条用例`
                      void startBatchGenerate(batchTargetCases, bName, batchMode === 'doc' ? batchDocId || null : null)
                    },
                  },
                  batchBusy ? '创建中…' : `发起批量生成（${batchTargetCases.length} 条）`,
                ),
              ),
            },
            h(Seg, {
              value: batchMode,
              onChange: (v: string) => setBatchMode(v === 'doc' ? 'doc' : 'picked'),
              items: [
                { value: 'picked', label: `按勾选用例（${items.filter((c) => picked[c.id] && c.status === 'confirmed').length}）` },
                { value: 'doc', label: '按需求名称' },
              ],
            }),
            batchMode === 'doc'
              ? h(
                  'div',
                  { className: 'tp-stack', style: { marginTop: 10 } },
                  h(
                    Select,
                    {
                      className: 'tp-select',
                      value: batchDocId,
                      'aria-label': '选择需求文档',
                      onChange: (e: React.ChangeEvent<HTMLSelectElement>) => { setBatchDocId(e.target.value); setBatchExcluded({}) },
                    },
                    h('option', { value: '' }, '请选择需求文档…'),
                    ...(docsQuery.data?.items ?? []).map((d) => h('option', { key: d.id, value: d.id }, `${d.title}（${d.id}）`)),
                  ),
                  batchDocId
                    ? docMatchedCases.length === 0
                      ? h('div', { className: 'tp-hint' }, '该需求下暂无已确认用例。')
                      : h(
                          'div',
                          { className: 'tp-stack', style: { maxHeight: 180, overflowY: 'auto' } },
                          h('div', { className: 'tp-hint' }, `命中 ${docMatchedCases.length} 条已确认用例（已选 ${batchTargetCases.length} 条）：`),
                          docMatchedCases.map((c) =>
                            h(
                              'label',
                              { key: c.id, className: 'tp-row', style: { gap: 6, alignItems: 'center', cursor: 'pointer' } },
                              h('input', {
                                type: 'checkbox',
                                checked: !batchExcluded[c.id],
                                onChange: (e: React.ChangeEvent<HTMLInputElement>) => setBatchExcluded((prev) => ({ ...prev, [c.id]: !e.target.checked })),
                              }),
                              h('span', { className: 'tp-mono' }, c.id),
                              h('span', { className: 'tp-hint' }, c.title),
                            ),
                          ),
                        )
                    : null,
                )
              : h('div', { className: 'tp-hint', style: { marginTop: 10 } }, batchTargetCases.length > 0 ? `已选 ${batchTargetCases.length} 条已确认用例。` : '请先在列表勾选「已确认」用例，或切换到「按需求名称」。'),
          )
        : null,
      batchDrawerOpen
        ? h(
            Drawer,
            {
              title: 'Web 自动化批量生成批次',
              subtitle: '进度按「是否出现新关联脚本」实时判定；可结束批次并对未生成项发起重试。',
              wide: true,
              backdropDismiss: true,
              onClose: () => setBatchDrawerOpen(false),
            },
            (batchesQuery.data?.items ?? []).length === 0
              ? h(Empty, { text: '暂无批量生成批次', hint: '勾选已确认用例后在批量操作条点「批量生成 Web」即可创建批次。' })
              : h(
                  'div',
                  { className: 'tp-stack' },
                  (batchesQuery.data?.items ?? []).map((b) => {
                    const retryIds = b.entries.filter((e) => e.state !== 'generated' && batchRetryPicked[e.caseId]).map((e) => e.caseId)
                    return h(
                      DrawerSection,
                      { key: b.id, title: `${b.id} · ${b.name}（${b.status === 'finished' ? '已结束' : '进行中'}）` },
                      h('div', { className: 'tp-hint' }, `已生成 ${b.counts.generated} / 待生成 ${b.counts.pending} / 未生成 ${b.counts.unlinked}（共 ${b.counts.total} 条）`),
                      h(
                        'div',
                        { className: 'tp-row', style: { gap: 6, marginTop: 6 } },
                        b.status === 'active'
                          ? h(Button, { size: 'sm', onClick: () => { void finishBatch(b.id) } }, '结束批次')
                          : null,
                        retryIds.length > 0
                          ? h(
                              Button,
                              {
                                size: 'sm',
                                variant: 'primary',
                                onClick: () => {
                                  const targets = items.filter((c) => retryIds.includes(c.id))
                                  setBatchRetryPicked({})
                                  void startBatchGenerate(targets, `重试 ${b.id}`, b.docId ?? null)
                                },
                              },
                              `重试选中（${retryIds.length}）`,
                            )
                          : null,
                      ),
                      h(
                        'div',
                        { className: 'tp-stack', style: { marginTop: 8, maxHeight: 200, overflowY: 'auto' } },
                        b.entries.map((entry) =>
                          h(
                            'div',
                            { key: entry.caseId, className: 'tp-row', style: { justifyContent: 'space-between', alignItems: 'center' } },
                            h(
                              'label',
                              { className: 'tp-row', style: { gap: 6, alignItems: 'center', cursor: entry.state !== 'generated' ? 'pointer' : 'default' } },
                              entry.state !== 'generated'
                                ? h('input', {
                                    type: 'checkbox',
                                    checked: batchRetryPicked[entry.caseId] === true,
                                    onChange: (e: React.ChangeEvent<HTMLInputElement>) => setBatchRetryPicked((prev) => ({ ...prev, [entry.caseId]: e.target.checked })),
                                  })
                                : null,
                              h('span', { className: 'tp-mono' }, entry.caseId),
                              h('span', { className: 'tp-hint' }, entry.title),
                            ),
                            h(
                              'span',
                              { className: 'tp-mono' },
                              entry.state === 'generated' ? `已生成 ${entry.webScriptId}` : entry.state === 'pending' ? '待生成' : '未生成',
                            ),
                          ),
                        ),
                      ),
                    )
                  }),
                ),
          )
        : null,
      editId
        ? h(
            Drawer,
            {
              title: `编辑用例 · ${editId}`,
              subtitle: '支持结构化前置条件、测试数据、标签与步骤预期编辑',
              wide: true,
              dirty: (() => {
                const cur = items.find((item) => item.id === editId)
                return Boolean(cur && (editTitle !== cur.title || editPriority !== cur.priority || editModuleId !== (cur.moduleId ?? '') || editPreconditions !== (cur.preconditions ?? '') || editTestData !== (cur.testData ?? '')))
              })(),
              onClose: () => setEditId(null),
              footer: h(
                'div',
                { className: 'tp-drawer-foot-split' },
                h(
                  'button',
                  {
                    type: 'button',
                    className: 'tp-btn tp-btn-sm tp-btn-danger',
                    disabled: editBusy,
                    onClick: () => {
                      const current = items.find((item) => item.id === editId)
                      if (current) void removeCase(current)
                    },
                  },
                  '删除用例',
                ),
                h(
                  'div',
                  { className: 'tp-drawer-foot-group' },
                  h('button', { type: 'button', className: 'tp-btn', onClick: () => setEditId(null) }, '取消'),
                  h('button', { type: 'submit', form: 'tp-case-edit-form', className: 'tp-btn tp-btn-primary', disabled: editBusy }, editBusy ? '保存中…' : '保存修改'),
                ),
              ),
            },
            editError ? h(ErrorBanner, { error: editError }) : null,
            editWasPassed
              ? h(
                  'div',
                  { className: 'tp-callout tp-callout-warn' },
                  h('span', null, '提示：该用例当前为「评审通过」状态；保存内容修订后将自动重置为草稿待复审，并向关联的自动化脚本发出上游变更预警。'),
                )
              : null,
            h(
              'form',
              { id: 'tp-case-edit-form', className: 'tp-stack', onSubmit: saveEdit },
              h(Field, { label: '标题' }, h('input', { className: 'tp-input', value: editTitle, maxLength: 200, required: true, onChange: (e: React.ChangeEvent<HTMLInputElement>) => setEditTitle(e.target.value) })),
              h(
                'div',
                { className: 'tp-row' },
                h(
                  Field,
                  { label: '用例类型' },
                  h(
                    Select,
                    {
                      className: 'tp-select',
                      value: editKind,
                      'aria-label': '编辑用例类型',
                      id: 'tp-case-edit-kind',
                      onChange: (e: React.ChangeEvent<HTMLSelectElement>) => setEditKind(e.target.value as 'manual' | 'api' | 'web' | 'app'),
                    },
                    h('option', { value: 'manual' }, '功能 / 手工'),
                    h('option', { value: 'web' }, 'Web 端'),
                    h('option', { value: 'app' }, 'APP / 移动端'),
                    h('option', { value: 'api' }, '接口'),
                  ),
                ),
                h(
                  Field,
                  { label: '优先级' },
                  h(Select, { className: 'tp-select', value: editPriority, 'aria-label': '编辑用例优先级', onChange: (e: React.ChangeEvent<HTMLSelectElement>) => setEditPriority(e.target.value) }, ...PRIORITY_OPTIONS.map((value) => h('option', { key: value, value }, value))),
                ),
                h(
                  Field,
                  { label: '功能模块' },
                  h(
                    Select,
                    {
                      className: 'tp-select',
                      value: editModuleId,
                      'aria-label': '编辑所属模块',
                      onChange: (e: React.ChangeEvent<HTMLSelectElement>) => {
                        const nextMod = e.target.value
                        setEditModuleId(nextMod)
                        if (nextMod && editTestPointId && tpMap.get(editTestPointId)?.moduleId !== nextMod) {
                          setEditTestPointId('')
                        }
                      },
                    },
                    h('option', { value: '' }, '未指定模块'),
                    ...modules.map((mod) => h('option', { key: mod.id, value: mod.id }, `${mod.name}（${mod.id}）`)),
                  ),
                ),
              ),
              h(
                Field,
                { label: editModuleId ? `关联测试点（已按所选模块过滤，共 ${editTpOptions.length} 个）` : '关联测试点' },
                h(
                  Select,
                  { className: 'tp-select', value: editTestPointId, 'aria-label': '编辑关联测试点', onChange: (e: React.ChangeEvent<HTMLSelectElement>) => setEditTestPointId(e.target.value) },
                  h('option', { value: '' }, '未关联'),
                  ...editTpOptions.map((tp) => h('option', { key: tp.id, value: tp.id }, `${tp.title}（${tp.id}）`)),
                ),
              ),
              h(Field, { label: '前置条件' }, h('textarea', { className: 'tp-input', rows: 2, value: editPreconditions, onChange: (e: React.ChangeEvent<HTMLTextAreaElement>) => setEditPreconditions(e.target.value) })),
              h(Field, { label: '测试数据' }, h('textarea', { className: 'tp-input', rows: 2, value: editTestData, onChange: (e: React.ChangeEvent<HTMLTextAreaElement>) => setEditTestData(e.target.value) })),
              h(Field, { label: '标签' }, h(TagInput, { value: editTags, onChange: setEditTags, allowComma: true })),
              h(Field, { label: '操作步骤与预期结果' }, renderStructuredStepsEditor(editSteps, setEditSteps)),
            ),
          )
        : null,
    )
  }



  return { ReviewBadge, FunctionModulesPage, BusinessRulesPage, FunctionalCasesPage }
}
