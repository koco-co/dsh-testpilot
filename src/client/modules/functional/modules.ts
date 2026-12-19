/**
 * 功能模块、业务规则与功能用例视图。
 */
import type React from 'react'
import type { ClientKit } from '../../kit.js'
import { STATUS_LABEL } from '../../workbench-config.js'
import { createGenerationBanner, GENERATION_META, type GenerationFilterState } from '../../summary.js'
import type { CaseItem, FunctionModuleItem, BusinessRuleItem } from './types.js'
import { toErrorMessage } from '../../../shared/utils.js'

export function createModulesSection(kit: ClientKit) {
  const {
    React,
    h,
    useState,
    call,
    useLoad,
    usePageAction,
    nowText,
    Badge,
    Button,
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
    confirmDialog,
    TableFrame,
    RowActions,
    FilterBar,
    InfoTip,
    Pager,
    usePaged,
    startTestModeAiTask,
    buildWebScriptFromCaseAiTask,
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

  /** 功能需求：功能模块清单 + 规则/用例汇总。 */
  function FunctionModulesPage(): JSX.Element {
    const list = useLoad<{ items: FunctionModuleItem[] }>(() => call('/tp/api/function-modules'), [])
    const [query, setQuery] = useState('')
    const [formOpen, setFormOpen] = useState(false)
    const [editing, setEditing] = useState<FunctionModuleItem | null>(null)
    const [name, setName] = useState('')
    const [description, setDescription] = useState('')
    const [busy, setBusy] = useState(false)
    const [error, setError] = useState<string | null>(null)
    const [message, setMessage] = useState<string | null>(null)
    const items = list.data?.items ?? []
    const keyword = query.trim().toLowerCase()
    const filtered = keyword ? items.filter((item) => item.name.toLowerCase().includes(keyword)) : items
    const confirmedCount = items.filter((item) => item.status === 'confirmed').length
    const ruleTotal = items.reduce((sum, item) => sum + item.ruleCount, 0)
    const caseTotal = items.reduce((sum, item) => sum + item.caseCount, 0)
    const openCreate = (): void => {
      setEditing(null)
      setName('')
      setDescription('')
      setFormOpen(true)
      setMessage(null)
    }
    const openEdit = (item: FunctionModuleItem): void => {
      setEditing(item)
      setName(item.name)
      setDescription(item.description)
      setFormOpen(true)
      setMessage(null)
    }
    const submit = async (event: React.FormEvent): Promise<void> => {
      event.preventDefault()
      setBusy(true)
      setError(null)
      setMessage(null)
      try {
        if (editing) {
          const patchBody = JSON.stringify({
            name: name.trim(),
            description: description.trim(),
            ...(typeof editing.version === 'number' ? { expectedVersion: editing.version } : {}),
          })
          await call(`/tp/api/function-modules/${editing.id}`, { method: 'PATCH', body: patchBody })
          setMessage(`已更新功能模块 ${editing.id}`)
        } else {
          const createBody = JSON.stringify({ name: name.trim(), description: description.trim() })
          await call('/tp/api/function-modules', { method: 'POST', body: createBody })
          setMessage('功能模块已创建为草稿，确认后进入正式清单。')
        }
        setFormOpen(false)
        setEditing(null)
        setName('')
        setDescription('')
        list.reload()
      } catch (err) {
        const msg = toErrorMessage(err)
        setError(msg)
        if (msg.includes('已被他处修改')) list.reload()
      } finally {
        setBusy(false)
      }
    }
    const confirmItem = async (id: string): Promise<void> => {
      setError(null)
      const current = items.find((item) => item.id === id)
      try {
        await call(`/tp/api/function-modules/${id}`, {
          method: 'PATCH',
          body: JSON.stringify({
            status: 'confirmed',
            ...(typeof current?.version === 'number' ? { expectedVersion: current.version } : {}),
          }),
        })
        list.reload()
      } catch (err) {
        const msg = toErrorMessage(err)
        setError(msg)
        if (msg.includes('已被他处修改')) list.reload()
      }
    }
    return h(
      'div',
      { className: 'tp-stack' },
      h(ErrorBanner, { error: list.error ?? error }),
      message ? h('div', { className: 'tp-hint' }, message) : null,
      h(
        'div',
        { className: 'tp-grid' },
        h(StatCard, { label: '功能模块数', value: items.length, hint: '全部功能模块' }),
        h(StatCard, { label: '已确认', value: confirmedCount, hint: '已确认状态' }),
        h(StatCard, { label: '业务规则数', value: ruleTotal, hint: '模块下规则汇总' }),
        h(StatCard, { label: '测试用例数', value: caseTotal, hint: '模块下用例汇总' }),
      ),
      h(
        'div',
        { className: 'tp-panel' },
        h(
          'div',
          { className: 'tp-panel-head' },
          h('h3', null, `功能模块（${filtered.length}/${items.length}）`),
          h(
            'div',
            { className: 'tp-row tp-panel-head-actions', style: { alignItems: 'center' } },
            h('input', { className: 'tp-input tp-filter-search', value: query, onChange: (event: React.ChangeEvent<HTMLInputElement>) => setQuery(event.target.value), placeholder: '按名称搜索功能模块', 'aria-label': '搜索功能模块' }),
            h('button', { className: 'tp-btn tp-btn-primary', onClick: openCreate }, '新建功能模块'),
          ),
        ),
        items.length === 0
          ? h(Empty, { text: '还没有功能模块，先新建一个，再拆业务规则与测试用例。' })
          : filtered.length === 0
            ? h(Empty, { text: '没有匹配的功能模块，换个关键词试试。' })
            : h(
                'table',
                { className: 'tp-table' },
                h('thead', null, h('tr', null, ['编号', '功能模块名称', '状态', '业务规则数', '测试用例数', '更新时间', '操作'].map((label) => h('th', { key: label }, label)))),
                h(
                  'tbody',
                  null,
                  filtered.map((item) =>
                    h(
                      'tr',
                      { key: item.id },
                      h('td', { className: 'tp-mono' }, item.id),
                      h('td', null, item.name, item.description ? h('div', { className: 'tp-hint' }, item.description.slice(0, 60)) : null),
                      h('td', null, h(Badge, { status: item.status })),
                      h('td', { className: 'tp-mono' }, String(item.ruleCount)),
                      h('td', { className: 'tp-mono' }, String(item.caseCount)),
                      h('td', { className: 'tp-hint' }, nowText(item.updatedAt)),
                      h(
                        'td',
                        { className: 'tp-table-actions' },
                        item.status === 'draft' ? h('button', { className: 'tp-btn', onClick: () => { void confirmItem(item.id) } }, '确认草稿') : h('span', { className: 'tp-hint' }, '已确认'),
                        h('button', { className: 'tp-btn', onClick: () => openEdit(item) }, '编辑'),
                      ),
                    ),
                  ),
                ),
              ),
        formOpen
          ? h(
              'form',
              { className: 'tp-form', onSubmit: submit },
              h('div', { className: 'tp-hint' }, editing ? `编辑 ${editing.id}` : '新建功能模块'),
              h(Field, { label: '功能模块名称' }, h('input', { value: name, onChange: (event: React.ChangeEvent<HTMLInputElement>) => setName(event.target.value), placeholder: '例如：登录鉴权', required: true })),
              h(Field, { label: '说明（可选）' }, h('textarea', { value: description, onChange: (event: React.ChangeEvent<HTMLTextAreaElement>) => setDescription(event.target.value), placeholder: '一句话说明这个功能模块覆盖的业务范围' })),
              h(
                'div',
                { className: 'tp-form-actions' },
                h('button', { type: 'button', className: 'tp-btn', onClick: () => { setFormOpen(false); setEditing(null) } }, '取消'),
                h('button', { type: 'submit', className: 'tp-btn tp-btn-primary', disabled: busy }, busy ? '保存中…' : editing ? '保存修改' : '创建功能模块'),
              ),
            )
          : null,
      ),
    )
  }

  /** 业务规则：按功能模块归类的规则清单。 */
  const { GenerationBanner } = createGenerationBanner(kit)

  function BusinessRulesPage(): JSX.Element {
    const list = useLoad<{ items: BusinessRuleItem[] }>(() => call('/tp/api/business-rules'), [])
    const modulesQuery = useLoad<{ items: FunctionModuleItem[] }>(() => call('/tp/api/function-modules'), [])
    const [moduleFilter, setModuleFilter] = useState('')
    const [draftOnly, setDraftOnly] = useState(false)
    const [genFilter, setGenFilter] = useState<GenerationFilterState | null>(null)
    usePageAction<GenerationFilterState>(GENERATION_META.rule.action, (payload) => {
      if (payload && Array.isArray(payload.ids)) {
        setModuleFilter('')
        setDraftOnly(false)
        setGenFilter(payload)
      }
    })
    const [formOpen, setFormOpen] = useState(false)
    const [moduleId, setModuleId] = useState('')
    const [title, setTitle] = useState('')
    const [content, setContent] = useState('')
    const [busy, setBusy] = useState(false)
    const [error, setError] = useState<string | null>(null)
    const [message, setMessage] = useState<string | null>(null)
    const modules = modulesQuery.data?.items ?? []
    const items = list.data?.items ?? []
    const moduleName = (id: string | null): string => {
      if (!id) return '未归类'
      return modules.find((item) => item.id === id)?.name ?? id
    }
    const genIdSet = genFilter ? new Set(genFilter.ids) : null
    const filtered = items.filter((item) => {
      if (genIdSet && !genIdSet.has(item.id)) return false
      if (genFilter?.mode === 'pending' && item.status !== 'draft') return false
      if (genFilter?.mode === 'confirmed' && item.status === 'draft') return false
      if (moduleFilter && item.moduleId !== moduleFilter) return false
      if (!genFilter && draftOnly && item.status !== 'draft') return false
      return true
    })
    const pagedRules = usePaged(filtered)
    const confirmedCount = items.filter((item) => item.status === 'confirmed').length
    const coveredModules = new Set(items.map((item) => item.moduleId).filter((id): id is string => Boolean(id))).size
    const submit = async (event: React.FormEvent): Promise<void> => {
      event.preventDefault()
      setBusy(true)
      setError(null)
      setMessage(null)
      try {
        await call('/tp/api/business-rules', { method: 'POST', body: JSON.stringify({ moduleId: moduleId || null, title: title.trim(), content: content.trim() }) })
        setMessage('业务规则已创建为草稿，确认后进入正式规则集。')
        setFormOpen(false)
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
    /** #124：删除业务规则。只删规则本身，生成记录与运行产物都不动。 */
    const removeRule = async (item: BusinessRuleItem): Promise<void> => {
      const confirmed = await confirmDialog(
        `删除业务规则「${item.title}」？删除后这条规则会从规则集与统计里消失；已生成的测试点、用例和运行记录都不受影响。`,
        { title: '删除业务规则', confirmLabel: '删除', danger: true },
      )
      if (!confirmed) return
      setError(null)
      setMessage(null)
      try {
        await call(`/tp/api/business-rules/${encodeURIComponent(item.id)}`, { method: 'DELETE' })
        setMessage(`已删除业务规则 ${item.id}`)
        list.reload()
      } catch (err) {
        setError(toErrorMessage(err))
      }
    }
    const confirmNoUpdate = async (id: string): Promise<void> => {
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
        list.reload()
      } catch (err) {
        setError(toErrorMessage(err))
      }
    }
    const confirmItem = async (id: string): Promise<void> => {
      setError(null)
      const current = items.find((item) => item.id === id)
      try {
        await call(`/tp/api/business-rules/${id}`, {
          method: 'PATCH',
          body: JSON.stringify({
            status: 'confirmed',
            ...(typeof current?.version === 'number' ? { expectedVersion: current.version } : {}),
          }),
        })
        list.reload()
      } catch (err) {
        const msg = toErrorMessage(err)
        setError(msg)
        if (msg.includes('已被他处修改')) list.reload()
      }
    }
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
            setDraftOnly(false)
          }
        },
        onShowDrafts: () => {
          setModuleFilter('')
          setDraftOnly(true)
        },
        onConfirmed: () => list.reload(),
      }),
      message ? h('div', { className: 'tp-hint' }, message) : null,
      h(
        'div',
        { className: 'tp-grid' },
        h(StatCard, { label: '规则数', value: items.length, hint: '全部业务规则' }),
        h(StatCard, { label: '已确认', value: confirmedCount, hint: '已确认状态' }),
        h(StatCard, { label: '覆盖模块数', value: coveredModules, hint: '已关联功能模块' }),
      ),
      h(
        'div',
        { className: 'tp-panel' },
        h(
          'div',
          { className: 'tp-panel-head' },
          h('h3', null, `业务规则（${filtered.length}/${items.length}）`),
          h(
            'div',
            { className: 'tp-row', style: { alignItems: 'center' } },
            genFilter
              ? h(
                  'span',
                  { className: 'tp-filter-chip' },
                  `仅看本轮${genFilter.mode === 'pending' ? '待确认' : genFilter.mode === 'confirmed' ? '已确认' : ''}（${filtered.length} 条）`,
                  h('button', { type: 'button', className: 'tp-filter-chip-close', 'aria-label': '清除本轮筛选', onClick: () => setGenFilter(null) }, '×'),
                )
              : null,
            h(
              Select,
              { className: 'tp-select', value: moduleFilter, onChange: (event: React.ChangeEvent<HTMLSelectElement>) => setModuleFilter(event.target.value), 'aria-label': '按功能模块筛选' },
              h('option', { value: '' }, '全部模块'),
              modules.map((module) => h('option', { key: module.id, value: module.id }, `${module.id} ${module.name}`)),
            ),
            h(
              'label',
              { className: 'tp-check-inline' },
              h('input', { type: 'checkbox', checked: draftOnly, onChange: (event: React.ChangeEvent<HTMLInputElement>) => setDraftOnly(event.target.checked) }),
              h('span', null, '只看待确认'),
            ),
            h('button', { className: `tp-btn${formOpen ? '' : ' tp-btn-primary'}`, onClick: () => { setFormOpen((value) => !value); setMessage(null) } }, formOpen ? '收起' : '新建业务规则'),
          ),
        ),
        items.length === 0
          ? h(Empty, { text: '还没有业务规则，先选功能模块，再补充规则说明。' })
          : filtered.length === 0
            ? h(Empty, { text: '该模块还没有业务规则，或换个模块筛选看看。' })
            : h(
                'table',
                { className: 'tp-table' },
                h('thead', null, h('tr', null, ['编号', '所属模块', '规则', '状态', '更新时间', '操作'].map((label) => h('th', { key: label }, label)))),
                h(
                  'tbody',
                  null,
                  pagedRules.items.map((item) =>
                    h(
                      'tr',
                      { key: item.id },
                      h('td', { className: 'tp-mono' }, item.id),
                      h('td', { className: 'tp-hint' }, moduleName(item.moduleId)),
                      h('td', null, item.title, item.content ? h('div', { className: 'tp-hint' }, item.content.slice(0, 80)) : null),
                      h('td', null,
                        h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 4, alignItems: 'center' } },
                          h(Badge, { status: item.status }),
                          item.pendingUpdate ? h('span', { className: 'tp-pill tp-pill-amber', title: '上游需求已修订，暂禁作为新用例生成或预评审依据' }, '待更新') : null,
                        ),
                      ),
                      h('td', { className: 'tp-hint tp-nowrap' }, nowText(item.updatedAt)),
                      h(
                        'td',
                        { className: 'tp-table-actions' },
                        item.pendingUpdate ? h('button', { className: 'tp-btn', onClick: () => { void confirmNoUpdate(item.id) } }, '确认无需修订') : null,
                        item.status === 'draft' ? h('button', { className: 'tp-btn', onClick: () => { void confirmItem(item.id) } }, '确认') : !item.pendingUpdate ? h('span', { className: 'tp-hint' }, '已确认') : null,
                        h('button', { className: 'tp-btn tp-btn-danger', onClick: () => { void removeRule(item) } }, '删除'),
                      ),
                    ),
                  ),
                ),
              ),
        filtered.length > 0 ? h(Pager, { page: pagedRules.page, total: filtered.length, onPage: pagedRules.setPage }) : null,
        formOpen
          ? h(
              'form',
              { className: 'tp-form', onSubmit: submit },
              h('div', { className: 'tp-hint' }, '新建业务规则'),
              h(
                'div',
                { className: 'tp-row' },
                h(
                  Field,
                  { label: '所属功能模块' },
                  h(
                    Select,
                    { value: moduleId, onChange: (event: React.ChangeEvent<HTMLSelectElement>) => setModuleId(event.target.value) },
                    h('option', { value: '' }, '未指定模块'),
                    modules.map((module: any) => h('option', { key: module.id, value: module.id }, `${module.id} ${module.name}`)),
                  ),
                ),
                h(Field, { label: '规则标题' }, h('input', { value: title, onChange: (event: React.ChangeEvent<HTMLInputElement>) => setTitle(event.target.value), placeholder: '例如：密码连续错误 5 次锁定 15 分钟', required: true })),
              ),
              h(Field, { label: '说明（可选）' }, h('textarea', { value: content, onChange: (event: React.ChangeEvent<HTMLTextAreaElement>) => setContent(event.target.value), placeholder: '规则的适用范围、边界条件与验收口径' })),
              h(
                'div',
                { className: 'tp-form-actions' },
                h('button', { type: 'button', className: 'tp-btn', onClick: () => setFormOpen(false) }, '取消'),
                h('button', { type: 'submit', className: 'tp-btn tp-btn-primary', disabled: busy }, busy ? '保存中…' : '保存草稿'),
              ),
            )
          : null,
      ),
    )
  }

  /** 功能测试用例：按功能模块、优先级、状态与评审结论管理。 */
  function FunctionalCasesPage(): JSX.Element {
    const list = useLoad<{ items: CaseItem[] }>(() => call('/tp/api/cases'), [])
    const modulesQuery = useLoad<{ items: FunctionModuleItem[] }>(() => call('/tp/api/function-modules'), [])
    const [moduleFilter, setModuleFilter] = useState('')
    const [priorityFilter, setPriorityFilter] = useState('')
    const [statusFilter, setStatusFilter] = useState('')
    const [reviewFilter, setReviewFilter] = useState('')
    const [formOpen, setFormOpen] = useState(false)
    const [title, setTitle] = useState('')
    const [moduleId, setModuleId] = useState('')
    const [priority, setPriority] = useState('P2')
    const [stepsText, setStepsText] = useState('')
    const [busy, setBusy] = useState(false)
    const [error, setError] = useState<string | null>(null)
    const [testPointId, setTestPointId] = useState('')
    const [detailId, setDetailId] = useState<string | null>(null)
    const [editId, setEditId] = useState<string | null>(null)
    const [editVersion, setEditVersion] = useState<number | undefined>(undefined)
    const [editTitle, setEditTitle] = useState('')
    const [editPriority, setEditPriority] = useState('P2')
    const [editModuleId, setEditModuleId] = useState('')
    const [editTestPointId, setEditTestPointId] = useState('')
    const [editSteps, setEditSteps] = useState('')
    const [editError, setEditError] = useState<string | null>(null)
    const [editBusy, setEditBusy] = useState(false)
    const [picked, setPicked] = useState<Record<string, boolean>>({})
    const [batchModalOpen, setBatchModalOpen] = useState(false)
    const [batchMode, setBatchMode] = useState<'picked' | 'doc'>('picked')
    const [batchDocId, setBatchDocId] = useState('')
    const [batchExcluded, setBatchExcluded] = useState<Record<string, boolean>>({})
    const [batchDrawerOpen, setBatchDrawerOpen] = useState(false)
    const [batchRetryPicked, setBatchRetryPicked] = useState<Record<string, boolean>>({})
    const [batchBusy, setBatchBusy] = useState(false)
    const [openRunId, setOpenRunId] = useState<string | null>(null)
    const testpointsQuery = useLoad<{ items: Array<{ id: string; title: string; docId?: string | null }> }>(() => call('/tp/api/testpoints?limit=500'), [])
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
    const tpList = testpointsQuery.data?.items ?? []
    const modules = modulesQuery.data?.items ?? []
    const items = list.data?.items ?? []
    const moduleName = (id: string | null): string => {
      if (!id) return '未归类'
      return modules.find((item) => item.id === id)?.name ?? id
    }
    const filtered = items.filter((item) => {
      if (moduleFilter && item.moduleId !== moduleFilter) return false
      if (priorityFilter && item.priority !== priorityFilter) return false
      if (statusFilter && item.status !== statusFilter) return false
      if (reviewFilter && item.review !== reviewFilter) return false
      return true
    })
    const pagedCases = usePaged(filtered)
    const hasFilter = Boolean(moduleFilter || priorityFilter || statusFilter || reviewFilter)
    const ownerCount = new Set(items.map((item) => item.moduleId).filter((id): id is string => Boolean(id))).size
    const readyCount = items.filter((item) => item.status === 'confirmed').length
    const pendingCount = items.length - readyCount
    const patch = async (id: string, body: Record<string, unknown>): Promise<void> => {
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
        list.reload()
      } catch (err) {
        const msg = toErrorMessage(err)
        setError(msg)
        if (msg.includes('已被他处修改')) list.reload()
      }
    }
    const submit = async (event: React.FormEvent): Promise<void> => {
      event.preventDefault()
      setBusy(true)
      setError(null)
      try {
        const steps = stepsText.split('\n').map((line) => line.trim()).filter(Boolean)
        await call('/tp/api/cases', { method: 'POST', body: JSON.stringify({ title: title.trim(), moduleId: moduleId || null, priority, steps, testPointId: testPointId || null }) })
        setFormOpen(false)
        setTitle('')
        setStepsText('')
        setTestPointId('')
        list.reload()
      } catch (err) {
        setError(toErrorMessage(err))
      } finally {
        setBusy(false)
      }
    }
    const testPointLabel = (id: string | null | undefined): string => {
      if (!id) return '未关联'
      const found = tpList.find((tp) => tp.id === id)
      return found ? `${found.id} · ${found.title}` : id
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
      setEditTitle(item.title)
      setEditPriority(item.priority)
      setEditModuleId(item.moduleId ?? '')
      setEditTestPointId(item.testPointId ?? '')
      setEditSteps(item.steps.join('\n'))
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
        await call(`/tp/api/cases/${encodeURIComponent(id)}`, {
          method: 'PATCH',
          body: JSON.stringify({
            title: editTitle.trim(),
            priority: editPriority,
            steps: editSteps
              .split('\n')
              .map((line) => line.trim())
              .filter(Boolean),
            moduleId: editModuleId === '' ? null : editModuleId,
            testPointId: editTestPointId === '' ? null : editTestPointId,
            ...(editVersion !== undefined ? { expectedVersion: editVersion } : {}),
          }),
        })
        setEditId(null)
        setEditVersion(undefined)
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
      const confirmed = await confirmDialog(`确定删除用例「${item.title}」吗？删除后不可恢复。`, {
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
        list.reload()
      } catch (err) {
        setError(toErrorMessage(err))
      } finally {
        setBusy(false)
      }
    }
    return h(
      'div',
      { className: 'tp-stack' },
      h(ErrorBanner, { error: list.error ?? modulesQuery.error ?? error }),
      h(
        'div',
        { className: 'tp-grid' },
        h(StatCard, { label: '用例总数', value: items.length, hint: '全部测试用例' }),
        h(StatCard, { label: '所属模块数', value: ownerCount, hint: '已关联功能模块' }),
        h(StatCard, { label: '有效就绪', value: readyCount, hint: '已确认状态' }),
        h(StatCard, { label: '待完善', value: pendingCount, hint: '草稿或待确认' }),
      ),
      h(
        'div',
        { className: 'tp-analysis-muted' },
        '用例流程：草稿 → 已确认 → 评审通过；仅已确认用例可被引用。',
        h(InfoTip, { text: '流转：草稿 → 已确认 → 评审通过/不通过；仅已确认用例可被节点流、套件与计划引用。' }),
      ),
      h(
        'div',
        { className: 'tp-panel' },
        h(
          'div',
          { className: 'tp-panel-head' },
          h('h3', null, `用例（${filtered.length}/${items.length}）`),
          h(
            'div',
            { className: 'tp-row', style: { gap: 8 } },
            h('button', { className: 'tp-btn', onClick: () => setBatchDrawerOpen(true) }, activeBatchCount > 0 ? `生成批次（${activeBatchCount} 进行中）` : '生成批次'),
            h('button', { className: 'tp-btn', onClick: () => setBatchModalOpen(true) }, '批量生成 Web'),
            h('button', { className: 'tp-btn tp-btn-primary', onClick: () => setFormOpen(true) }, '新建用例'),
          ),
        ),
        h(
          FilterBar,
          // 窄屏收敛：四个筛选下拉收进「筛选」按钮，避免占满一屏纵向空间。
          { activeCount: [moduleFilter, priorityFilter, statusFilter, reviewFilter].filter(Boolean).length },
          h(
            Select,
            { className: 'tp-select', value: moduleFilter, onChange: (event: React.ChangeEvent<HTMLSelectElement>) => setModuleFilter(event.target.value), 'aria-label': '按功能模块筛选' },
            h('option', { value: '' }, '全部功能模块'),
            modules.map((module) => h('option', { key: module.id, value: module.id }, `${module.id} ${module.name}`)),
          ),
          h(
            Select,
            { className: 'tp-select', value: priorityFilter, onChange: (event: React.ChangeEvent<HTMLSelectElement>) => setPriorityFilter(event.target.value), 'aria-label': '按优先级筛选' },
            h('option', { value: '' }, '全部优先级'),
            PRIORITY_OPTIONS.map((value) => h('option', { key: value, value }, value)),
          ),
          h(
            Select,
            { className: 'tp-select', value: statusFilter, onChange: (event: React.ChangeEvent<HTMLSelectElement>) => setStatusFilter(event.target.value), 'aria-label': '按状态筛选' },
            h('option', { value: '' }, '全部状态'),
            ['draft', 'confirmed'].map((value) => h('option', { key: value, value }, STATUS_LABEL[value] ?? value)),
          ),
          h(
            Select,
            { className: 'tp-select', value: reviewFilter, onChange: (event: React.ChangeEvent<HTMLSelectElement>) => setReviewFilter(event.target.value), 'aria-label': '按评审结论筛选' },
            h('option', { value: '' }, '全部评审结论'),
            ['pending', 'passed', 'rejected'].map((value) => h('option', { key: value, value }, REVIEW_LABEL[value] ?? value)),
          ),
          hasFilter
            ? h(
                'button',
                { className: 'tp-btn', onClick: () => { setModuleFilter(''); setPriorityFilter(''); setStatusFilter(''); setReviewFilter('') } },
                '清空筛选',
              )
            : null,
        ),
        items.length === 0
          ? h(Empty, { text: '还没有测试用例', hint: '新建一条把功能模块、优先级与步骤记下来，评审通过后即可纳入执行。', action: h(Button, { onClick: () => setFormOpen(true) }, '新建用例') })
          : filtered.length === 0
            ? h(Empty, { text: '没有匹配的用例，试试调整筛选条件。' })
            : h(
                TableFrame,
                // 用例库：窄屏优先保留编号/标题/模块/优先级/状态，收起评审结论与步骤数。
                {
                  className: 'tp-table tp-table-fixed tp-table-cols-fixed',
                  tableId: 'functional-cases',
                  columns: [
                    { label: '选', width: '4%', compact: true, align: 'center' },
                    { label: '用例编号', width: '9%', compact: true },
                    { label: '用例标题', width: '29%' },
                    { label: '功能模块', width: '12%' },
                    { label: '优先级', width: '7%', compact: true, align: 'center' },
                    { label: '状态', width: '8%', compact: true, align: 'center' },
                    { label: '评审结论', width: '9%', optional: true, compact: true, align: 'center' },
                    { label: '步骤数', width: '6%', optional: true, compact: true, align: 'right' },
                    { label: '操作', width: '16%', align: 'center' },
                  ],
                },
                h(
                  'tbody',
                  null,
                  pagedCases.items.map((item: CaseItem) =>
                    h(
                      'tr',
                      { key: item.id },
                      h('td', { style: { textAlign: 'center' } }, h('input', {
                        type: 'checkbox',
                        'aria-label': `选择用例 ${item.id}`,
                        checked: picked[item.id] === true,
                        onChange: (e: React.ChangeEvent<HTMLInputElement>) => setPicked((prev) => ({ ...prev, [item.id]: e.target.checked })),
                      })),
                      h('td', { className: 'tp-mono' }, item.id),
                      h(
                        'td',
                        { className: 'tp-col-title' },
                        h('div', { className: 'tp-clamp-2', title: item.title }, item.title),
                        item.testPointId || item.webScriptId || item.appScriptId
                          ? h(
                              'div',
                              { className: 'tp-hint', title: testPointLabel(item.testPointId) },
                              [
                                item.testPointId ? `关联 ${item.testPointId}` : '',
                                item.webScriptId ? `Web ${item.webScriptId}` : '',
                                item.appScriptId ? `APP ${item.appScriptId}` : '',
                              ].filter(Boolean).join(' · '),
                            )
                          : null,
                      ),
                      h('td', { className: 'tp-hint tp-ellipsis', title: moduleName(item.moduleId) }, moduleName(item.moduleId)),
                      h('td', { className: 'tp-mono tp-nowrap' }, item.priority),
                      h('td', { className: 'tp-nowrap' }, h(Badge, { status: item.status })),
                      h(
                        'td',
                        null,
                        h(
                          'div',
                          { style: { display: 'flex', flexWrap: 'wrap', gap: 4, alignItems: 'center' } },
                          h(ReviewBadge, { review: item.review }),
                          item.pendingUpdate ? h('span', { className: 'tp-pill tp-pill-amber', title: '上游变更待更新，暂禁转自动化' }, '待更新') : null,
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
                                item.aggregatedStatus === 'passed'
                                  ? '聚合通过'
                                  : item.aggregatedStatus === 'failed'
                                    ? '聚合失败'
                                    : '未完全验证',
                              )
                            : null,
                        ),
                      ),
                      h('td', { className: 'tp-mono tp-nowrap' }, String(item.steps.length)),
                      h(
                        'td',
                        { className: 'tp-table-actions' },
                        h(RowActions, {
                          direct: [
                            { label: '查看', onClick: () => setDetailId(item.id) },
                            { label: '编辑', onClick: () => openEdit(item) },
                          ],
                          overflow: [
                            item.pendingUpdate
                              ? {
                                  label: '确认无需修订',
                                  disabled: busy,
                                  onClick: () => {
                                    void (async () => {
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
                                        list.reload()
                                      } catch (err) {
                                        setError(toErrorMessage(err))
                                      }
                                    })()
                                  },
                                }
                              : null,
                            item.status === 'draft'
                              ? { label: '确认', disabled: busy, onClick: () => { void patch(item.id, { status: 'confirmed' }) } }
                              : null,
                            {
                              label: item.webScriptId ? '重新生成 Web' : '生成 Web',
                              disabled: item.status !== 'confirmed',
                              title: item.status !== 'confirmed' ? '请先确认用例后再生成自动化脚本' : '生成 Web 自动化脚本',
                              onClick: () => { void generateWebForCase(item) },
                            },
                            {
                              label: item.appScriptId ? '重新生成 APP' : '生成 APP',
                              disabled: item.status !== 'confirmed',
                              title: item.status !== 'confirmed' ? '请先确认用例后再生成自动化脚本' : '生成 APP 自动化脚本',
                              onClick: () => { void generateAppForCase(item) },
                            },
                            { label: '评审通过', disabled: busy || item.review === 'passed', title: item.review === 'passed' ? '该用例已评审通过' : undefined, onClick: () => { void patch(item.id, { review: 'passed' }) } },
                            { label: '评审不通过', disabled: busy || item.review === 'rejected', title: item.review === 'rejected' ? '该用例已评审不通过' : undefined, onClick: () => { void patch(item.id, { review: 'rejected' }) } },
                            { label: '删除', danger: true, disabled: busy, onClick: () => { void removeCase(item) } },
                          ],
                        }),
                      ),
                    ),
                  ),
                ),
              ),
        h(Pager, { page: pagedCases.page, total: filtered.length, onPage: pagedCases.setPage }),
      ),
      formOpen
        ? h(
            Drawer,
            { title: '新建用例', subtitle: '保存为草稿后可继续评审或关联测试点', wide: true, onClose: () => setFormOpen(false) },
            h(
              'form',
              { className: 'tp-form', onSubmit: submit },
              h(Field, { label: '用例标题' }, h('input', { value: title, onChange: (event: React.ChangeEvent<HTMLInputElement>) => setTitle(event.target.value), placeholder: '例如：错误密码登录返回 401 且不泄露账号存在性', required: true })),
              h(
                'div',
                { className: 'tp-row' },
                h(
                  Field,
                  { label: '功能模块' },
                  h(
                    Select,
                    { value: moduleId, onChange: (event: React.ChangeEvent<HTMLSelectElement>) => setModuleId(event.target.value) },
                    h('option', { value: '' }, '未指定模块'),
                    modules.map((module: any) => h('option', { key: module.id, value: module.id }, `${module.id} ${module.name}`)),
                  ),
                ),
                h(
                  Field,
                  { label: '优先级' },
                  h(Select, { value: priority, onChange: (event: React.ChangeEvent<HTMLSelectElement>) => setPriority(event.target.value) }, PRIORITY_OPTIONS.map((value) => h('option', { key: value, value }, value))),
                ),
              ),
              h(Field, { label: '关联测试点（可选）' }, h(Select, { value: testPointId, onChange: (event: React.ChangeEvent<HTMLSelectElement>) => setTestPointId(event.target.value) }, h('option', { value: '' }, '未关联'), tpList.map((tp) => h('option', { key: tp.id, value: tp.id }, tp.id + ' · ' + tp.title)))),
              h(Field, { label: '步骤（每行一步）' }, h('textarea', { value: stepsText, onChange: (event: React.ChangeEvent<HTMLTextAreaElement>) => setStepsText(event.target.value), placeholder: '打开登录页\n输入错误密码\n点击登录\n断言提示“用户名或密码错误”' })),
              h(
                'div',
                { className: 'tp-form-actions' },
                h('button', { type: 'button', className: 'tp-btn', onClick: () => setFormOpen(false) }, '取消'),
                h('button', { type: 'submit', className: 'tp-btn tp-btn-primary', disabled: busy }, busy ? '保存中…' : '保存草稿'),
              ),
            ),
          )
        : null,
      detail
        ? h(
            Drawer,
            {
              title: detail.title,
              subtitle: detail.id + ' · ' + detail.priority,
              wide: true,
              onClose: () => setDetailId(null),
              footer: h(
                'div',
                { className: 'tp-row', style: { justifyContent: 'flex-end', width: '100%', gap: 8 } },
                h('button', { className: 'tp-btn tp-btn-danger', disabled: busy, onClick: () => { void removeCase(detail) } }, '删除'),
                h('button', { className: 'tp-btn tp-btn-primary', onClick: () => openEdit(detail) }, '编辑'),
              ),
            },
            h(
              'div',
              { className: 'tp-row', style: { gap: 8, flexWrap: 'wrap', alignItems: 'center' } },
              h(Badge, { status: detail.status }),
              h(ReviewBadge, { review: detail.review }),
              detail.pendingUpdate ? h('span', { className: 'tp-pill tp-pill-amber' }, '待更新') : null,
              detail.aggregatedStatus
                ? h(
                    'span',
                    {
                      className:
                        detail.aggregatedStatus === 'passed'
                          ? 'tp-pill tp-pill-green'
                          : detail.aggregatedStatus === 'failed'
                            ? 'tp-pill tp-pill-red'
                            : detail.aggregatedStatus === 'incomplete'
                              ? 'tp-pill tp-pill-amber'
                              : 'tp-pill tp-pill-gray',
                    },
                    detail.aggregatedStatus === 'passed'
                      ? '已通过'
                      : detail.aggregatedStatus === 'failed'
                        ? '已失败'
                        : detail.aggregatedStatus === 'incomplete'
                          ? '未完全验证'
                          : '未关联自动化',
                  )
                : null,
            ),
            h(
              'dl',
              { className: 'tp-defect-fields' },
              h('dt', null, '功能模块'),
              h('dd', null, moduleName(detail.moduleId)),
              h('dt', null, '关联测试点'),
              h('dd', null, testPointLabel(detail.testPointId)),
              h('dt', null, '步骤'),
              h('dd', null, detail.steps.length > 0 ? h('ol', { className: 'tp-defect-steps' }, detail.steps.map((step, index) => h('li', { key: index }, step))) : h('span', { className: 'tp-hint' }, '暂无步骤')),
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
                      h(Button, { size: 'sm', disabled: detail.status !== 'confirmed', title: detail.status !== 'confirmed' ? '先确认用例' : undefined, onClick: () => { void generateAppForCase(detail) } }, '重新生成 APP'),
                    ),
                  )
                : h(
                    'div',
                    { className: 'tp-row', style: { justifyContent: 'space-between', alignItems: 'center', marginTop: 6 } },
                    h('span', { className: 'tp-hint' }, '尚未关联 APP 自动化脚本。'),
                    h(Button, { size: 'sm', disabled: detail.status !== 'confirmed', title: detail.status !== 'confirmed' ? '先确认用例' : undefined, onClick: () => { void generateAppForCase(detail) } }, '生成 APP'),
                  ),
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
                    (docsQuery.data?.items ?? []).map((d) => h('option', { key: d.id, value: d.id }, `${d.id} ${d.title}`)),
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
              onClose: () => setBatchDrawerOpen(false),
            },
            (batchesQuery.data?.items ?? []).length === 0
              ? h(Empty, { text: '暂无批量生成批次', hint: '勾选已确认用例后点「批量生成 Web」即可创建批次。' })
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
            { title: '编辑用例 ' + editId, subtitle: '保存后立即写入用例记录，可补充步骤与关联测试点', wide: true, onClose: () => setEditId(null) },
            h(
              'form',
              { className: 'tp-form', onSubmit: saveEdit },
              h(Field, { label: '标题' }, h('input', { value: editTitle, maxLength: 200, onChange: (event: React.ChangeEvent<HTMLInputElement>) => setEditTitle(event.target.value) })),
              editError ? h('div', { className: 'tp-field-err' }, editError) : null,
              h(
                'div',
                { className: 'tp-row' },
                h(
                  Field,
                  { label: '优先级' },
                  h(Select, { value: editPriority, 'aria-label': '编辑用例优先级', onChange: (event: React.ChangeEvent<HTMLSelectElement>) => setEditPriority(event.target.value) }, PRIORITY_OPTIONS.map((value) => h('option', { key: value, value }, value))),
                ),
                h(
                  Field,
                  { label: '功能模块' },
                  h(Select, { value: editModuleId, 'aria-label': '编辑所属模块', onChange: (event: React.ChangeEvent<HTMLSelectElement>) => setEditModuleId(event.target.value) }, h('option', { value: '' }, '未指定模块'), modules.map((mod: any) => h('option', { key: mod.id, value: mod.id }, mod.id + ' ' + mod.name))),
                ),
              ),
              h(Field, { label: '关联测试点' }, h(Select, { value: editTestPointId, 'aria-label': '编辑关联测试点', onChange: (event: React.ChangeEvent<HTMLSelectElement>) => setEditTestPointId(event.target.value) }, h('option', { value: '' }, '未关联'), tpList.map((tp) => h('option', { key: tp.id, value: tp.id }, tp.id + ' · ' + tp.title)))),
              h(Field, { label: '步骤（每行一步）' }, h('textarea', { value: editSteps, rows: 6, onChange: (event: React.ChangeEvent<HTMLTextAreaElement>) => setEditSteps(event.target.value) })),
              h(
                'div',
                { className: 'tp-form-actions' },
                h('button', { type: 'button', className: 'tp-btn tp-btn-danger', disabled: editBusy, onClick: () => { const current = items.find((item) => item.id === editId); if (current) void removeCase(current) } }, '删除用例'),
                h('button', { type: 'button', className: 'tp-btn', onClick: () => setEditId(null) }, '取消'),
                h('button', { type: 'submit', className: 'tp-btn tp-btn-primary', disabled: editBusy }, editBusy ? '保存中…' : '保存修改'),
              ),
            ),
          )
        : null,
    )
  }



  return { ReviewBadge, FunctionModulesPage, BusinessRulesPage, FunctionalCasesPage }
}
