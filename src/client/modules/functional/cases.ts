/**
 * 功能测试用例视图。
 */
import type React from 'react'
import type { ClientKit } from '../../kit.js'
import type { QaSortState } from '../../table.js'
import { matchesQueryConditions, sortClientItems, type QueryCondition } from '../../ui/query-bar.js'
import { KIND_LABEL, runStatusLabel } from '../../workbench-config.js'
import type { CaseItem } from './types.js'

export function createCasesSection(kit: ClientKit) {
  const {
    React,
    h,
    useState,
    call,
    useLoad,
    Badge,
    QaButton,
    QaSelect,
    QaSeg,
    QaModal,
    QaTableFrame,
    QueryBar,
    Drawer,
    DrawerSection,
    Kv,
    RunDrawer,
    ErrorBanner,
    Empty,
    Field,
    qaConfirm,
    startTestModeAiTask,
    buildWebScriptFromCaseAiTask,
    buildAppScriptFromCaseAiTask,
    buildBatchWebScriptsAiTask,
    navigateWorkbench,
    nowText,
  } = kit

  function CasesTab(): JSX.Element {
    const [searchQuery, setSearchQuery] = useState('')
    const [conditions, setConditions] = useState<QueryCondition[]>([])
    const [automationFilter, setAutomationFilter] = useState<'all' | 'web' | 'app' | 'unlinked'>('all')
    const [sort, setSort] = useState<QaSortState | null>(null)
    const [detailCaseId, setDetailCaseId] = useState<string | null>(null)
    const [openRunId, setOpenRunId] = useState<string | null>(null)
    const [batchModalOpen, setBatchModalOpen] = useState(false)
    const [batchMode, setBatchMode] = useState<'picked' | 'doc'>('picked')
    const [batchDocId, setBatchDocId] = useState('')
    const [batchExcluded, setBatchExcluded] = useState<Record<string, boolean>>({})
    const [batchDrawerOpen, setBatchDrawerOpen] = useState(false)
    const [batchRetryPicked, setBatchRetryPicked] = useState<Record<string, boolean>>({})
    const [batchBusy, setBatchBusy] = useState(false)
    const list = useLoad<{ items: CaseItem[] }>(() => call('/qa/api/cases'), [])
    const docs = useLoad<{ items: Array<{ id: string; title: string }> }>(() => call('/qa/api/docs'), [])
    const testpoints = useLoad<{ items: Array<{ id: string; docId?: string | null }> }>(() => call('/qa/api/testpoints?limit=500'), [])
    const batches = useLoad<{
      items: Array<{
        id: string
        name: string
        docId?: string | null
        status: 'active' | 'finished'
        createdAt: string
        counts: { total: number; generated: number; pending: number; unlinked: number }
        entries: Array<{ caseId: string; title: string; webScriptId: string | null; state: 'generated' | 'pending' | 'unlinked' }>
      }>
    }>(() => call('/qa/api/automation-batches'), [])
    const webScripts = useLoad<{ items: Array<{ id: string; name: string; sourceCaseId?: string | null; lastRunId?: string | null }> }>(
      () => call('/qa/api/webscripts?limit=200'),
      [],
    )
    const appScripts = useLoad<{ items: Array<{ id: string; name: string; sourceCaseId?: string | null; lastRunId?: string | null }> }>(
      () => call('/qa/api/appscripts'),
      [],
    )
    const webRuns = useLoad<{ items: Array<{ id: string; status: string; startedAt: string; sourceCaseId?: string | null; request?: { url?: string } }> }>(
      () => call('/qa/api/runs?kind=web&limit=200'),
      [],
    )
    const appRuns = useLoad<{ items: Array<{ id: string; status: string; startedAt: string; sourceCaseId?: string | null }> }>(
      () => call('/qa/api/runs?kind=app&limit=200'),
      [],
    )
    const detailRuns = useLoad<{ items: Array<{ id: string; kind: string; status: string; startedAt: string; durationMs?: number }> }>(
      () => (detailCaseId ? call(`/qa/api/runs?caseId=${encodeURIComponent(detailCaseId)}&limit=50`) : Promise.resolve({ items: [] })),
      [detailCaseId],
    )
    const modules = useLoad<{ items: Array<{ id: string; name: string }> }>(() => call('/qa/api/function-modules'), [])
    const [picked, setPicked] = useState<Record<string, boolean>>({})
    const [openForm, setOpenForm] = useState(false)
    const [title, setTitle] = useState('')
    const [kind, setKind] = useState('manual')
    const [priority, setPriority] = useState('P2')
    const [moduleId, setModuleId] = useState('')
    const [stepsText, setStepsText] = useState('')
    const [busy, setBusy] = useState(false)
    const [error, setError] = useState<string | null>(null)

    const assignModule = async (id: string, value: string): Promise<void> => {
      try {
        await call(`/qa/api/cases/${id}`, { method: 'PATCH', body: JSON.stringify({ moduleId: value === '' ? null : value }) })
        list.reload()
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err))
      }
    }

    const submit = async (event: React.FormEvent): Promise<void> => {
      event.preventDefault()
      setBusy(true)
      setError(null)
      try {
        const steps = stepsText
          .split('\n')
          .map((line) => line.trim())
          .filter(Boolean)
        await call('/qa/api/cases', { method: 'POST', body: JSON.stringify({ title, kind, priority, steps, moduleId: moduleId === '' ? null : moduleId }) })
        setTitle('')
        setStepsText('')
        setOpenForm(false)
        list.reload()
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err))
      } finally {
        setBusy(false)
      }
    }

    const confirm = async (id: string): Promise<void> => {
      try {
        await call(`/qa/api/cases/${id}`, { method: 'PATCH', body: JSON.stringify({ status: 'confirmed' }) })
        list.reload()
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err))
      }
    }

    const bulkUpdate = async (status: 'confirmed' | 'deprecated'): Promise<void> => {
      const ids = Object.keys(picked).filter((id) => picked[id])
      if (ids.length === 0) return
      try {
        await call('/qa/api/cases/bulk', { method: 'PATCH', body: JSON.stringify({ ids, status }) })
        setPicked({})
        list.reload()
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err))
      }
    }

    const scriptById = new Map((webScripts.data?.items ?? []).map((s) => [s.id, s]))
    const appScriptById = new Map((appScripts.data?.items ?? []).map((s) => [s.id, s]))
    const latestRunByCase = new Map<string, { id: string; status: string; startedAt: string }>()
    for (const r of webRuns.data?.items ?? []) {
      const cid = r.sourceCaseId
      if (!cid) continue
      const prev = latestRunByCase.get(cid)
      if (!prev || r.startedAt > prev.startedAt) latestRunByCase.set(cid, r)
    }
    const latestAppRunByCase = new Map<string, { id: string; status: string; startedAt: string }>()
    for (const r of appRuns.data?.items ?? []) {
      const cid = r.sourceCaseId
      if (!cid) continue
      const prev = latestAppRunByCase.get(cid)
      if (!prev || r.startedAt > prev.startedAt) latestAppRunByCase.set(cid, r)
    }

    const generateWebForCase = async (item: CaseItem): Promise<void> => {
      if (item.status !== 'confirmed') return
      const rebind = Boolean(item.webScriptId)
      if (rebind) {
        const ok = await qaConfirm(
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
        const ok = await qaConfirm(
          `用例 ${item.id} 已关联 APP 脚本 ${item.appScriptId}。重新生成将创建新脚本并改绑，旧脚本与历史运行记录保留。继续吗？`,
          { title: '重新生成 APP 自动化脚本', confirmLabel: '继续生成' },
        )
        if (!ok) return
      }
      await startTestModeAiTask(buildAppScriptFromCaseAiTask({ ...item, rebind }))
    }

    const rawItems = list.data?.items ?? []
    const tpDocMap = new Map((testpoints.data?.items ?? []).map((tp) => [tp.id, tp.docId ?? null]))
    const pickedCaseIds = Object.keys(picked).filter((id) => picked[id])
    const docMatchedCases = batchDocId
      ? rawItems.filter((c) => c.status === 'confirmed' && c.testPointId && tpDocMap.get(c.testPointId) === batchDocId)
      : []
    const batchTargetCases =
      batchMode === 'picked'
        ? rawItems.filter((c) => picked[c.id] === true && c.status === 'confirmed')
        : docMatchedCases.filter((c) => !batchExcluded[c.id])

    const startBatchGenerate = async (targetCases: CaseItem[], batchName: string, docId: string | null): Promise<void> => {
      if (targetCases.length === 0 || batchBusy) return
      setBatchBusy(true)
      setError(null)
      try {
        const res = await call('/qa/api/automation-batches', {
          method: 'POST',
          body: JSON.stringify({ name: batchName, docId, caseIds: targetCases.map((c) => c.id) }),
        })
        setBatchModalOpen(false)
        setPicked({})
        batches.reload()
        await startTestModeAiTask(buildBatchWebScriptsAiTask(res.item, targetCases))
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err))
      } finally {
        setBatchBusy(false)
      }
    }

    const finishBatch = async (id: string): Promise<void> => {
      await call(`/qa/api/automation-batches/${encodeURIComponent(id)}/finish`, { method: 'POST' })
      batches.reload()
    }
    const kw = searchQuery.trim().toLowerCase()
    const items = sortClientItems(
      rawItems
        .filter((item) => !kw || item.id.toLowerCase().includes(kw) || item.title.toLowerCase().includes(kw))
        .filter((item) => {
          if (automationFilter === 'web') return Boolean(item.webScriptId)
          if (automationFilter === 'app') return Boolean(item.appScriptId)
          if (automationFilter === 'unlinked') return !item.webScriptId && !item.appScriptId
          return true
        })
        .filter((item) => matchesQueryConditions(item, conditions)),
      sort,
    )
    const detailCase = detailCaseId ? rawItems.find((c) => c.id === detailCaseId) ?? null : null
    const detailScript = detailCase?.webScriptId ? scriptById.get(detailCase.webScriptId) ?? null : null
    const detailAppScript = detailCase?.appScriptId ? appScriptById.get(detailCase.appScriptId) ?? null : null
    return h(
      'div',
      { style: { display: 'flex', flexDirection: 'column', gap: 12 } },
      h(ErrorBanner, { error: list.error ?? error }),
      h(
        'div',
        { className: 'qa-panel' },
        h(
          'div',
          { className: 'qa-panel-head' },
          h('h3', null, `测试用例（${items.length}）`),
          h(
            'div',
            { className: 'qa-row', style: { gap: 6 } },
            Object.values(picked).some(Boolean) ? h('button', { className: 'qa-btn', onClick: () => { void bulkUpdate('confirmed') } }, `批量确认（${Object.values(picked).filter(Boolean).length}）`) : null,
            h('button', { className: 'qa-btn', onClick: () => { setBatchMode(pickedCaseIds.length > 0 ? 'picked' : 'doc'); setBatchExcluded({}); setBatchModalOpen(true) } }, '批量生成 Web'),
            h('button', { className: 'qa-btn', onClick: () => { batches.reload(); setBatchDrawerOpen(true) } }, `批次进度（${(batches.data?.items ?? []).length}）`),
            h('button', { className: `qa-btn${openForm ? '' : ' qa-btn-primary'}`, onClick: () => setOpenForm((v) => !v) }, openForm ? '收起' : '新建用例'),
          ),
        ),
        h(QueryBar, {
          pageKey: 'functional-cases',
          search: searchQuery,
          onSearchChange: setSearchQuery,
          searchPlaceholder: '搜索用例编号或标题…',
          fields: [
            { key: 'status', label: '状态', options: [{ value: 'draft', label: '草稿' }, { value: 'confirmed', label: '已确认' }] },
            { key: 'priority', label: '优先级', options: [{ value: 'P0', label: 'P0' }, { value: 'P1', label: 'P1' }, { value: 'P2', label: 'P2' }, { value: 'P3', label: 'P3' }] },
            { key: 'kind', label: '类型', options: Object.entries(KIND_LABEL).map(([value, label]) => ({ value, label })) },
          ],
          conditions,
          onConditionsChange: setConditions,
          sort,
          onSortChange: setSort,
          totalCount: items.length,
          onClearAll: () => { setSearchQuery(''); setAutomationFilter('all'); setConditions([]); setSort(null) },
          extra: h(QaSeg, {
            value: automationFilter,
            onChange: (v: string) => setAutomationFilter(v as 'all' | 'web' | 'app' | 'unlinked'),
            options: [
              { value: 'all', label: '全部' },
              { value: 'web', label: '测试用例(web)' },
              { value: 'app', label: '测试用例(app)' },
              { value: 'unlinked', label: '未关联' },
            ],
          }),
        }),
        items.length > 0
          ? h(
              QaTableFrame,
              {
                tableId: 'functional-cases',
                className: 'qa-table',
                sort,
                onSortChange: setSort,
                columns: [
                  { label: '', width: '4%', compact: true },
                  { label: '编号', width: '9%', compact: true, sortable: true, sortKey: 'id' },
                  { label: '标题', width: '24%', sortable: true, sortKey: 'title' },
                  { label: '所属模块', width: '15%' },
                  { label: '类型', width: '8%', compact: true },
                  { label: '优先级', width: '7%', compact: true, sortable: true, sortKey: 'priority' },
                  { label: '状态', width: '8%', compact: true, sortable: true, sortKey: 'status' },
                  { label: '自动化', width: '13%', compact: true },
                  { label: '操作', width: '12%', align: 'center' },
                ],
              },
              h(
                'tbody',
                null,
                items.map((item) =>
                  h(
                    'tr',
                    { key: item.id },
                    h('td', null, h('input', { type: 'checkbox', checked: picked[item.id] === true, 'aria-label': `选择用例 ${item.id}`, onChange: (event: React.ChangeEvent<HTMLInputElement>) => setPicked((prev) => ({ ...prev, [item.id]: event.target.checked })) })),
                    h('td', { className: 'qa-mono' }, h('button', { type: 'button', className: 'qa-link', onClick: () => setDetailCaseId(item.id) }, item.id)),
                    h(
                      'td',
                      null,
                      h('button', { type: 'button', className: 'qa-link', style: { textAlign: 'left', fontWeight: 500 }, onClick: () => setDetailCaseId(item.id) }, item.title),
                      item.interfaceId ? h('span', { className: 'qa-mono' }, `来源接口 ${item.interfaceId}`) : null,
                      h('div', { className: 'qa-hint' }, item.steps.length > 0 ? `${item.steps.length} 个步骤` : '无步骤'),
                    ),
                    h('td', null, h(QaSelect, { className: 'qa-select', style: { minWidth: 140 }, value: item.moduleId ?? '', 'aria-label': `设置 ${item.id} 所属模块`, onChange: (event: React.ChangeEvent<HTMLSelectElement>) => { void assignModule(item.id, event.target.value) } }, h('option', { value: '' }, '未归属'), (modules.data?.items ?? []).map((mod) => h('option', { key: mod.id, value: mod.id }, `${mod.id} ${mod.name}`)))),
                    h('td', null, KIND_LABEL[item.kind] ?? item.kind),
                    h('td', null, item.priority),
                    h('td', null, h(Badge, { status: item.status })),
                    h(
                      'td',
                      null,
                      item.webScriptId || item.appScriptId
                        ? h(
                            'div',
                            { className: 'qa-stack', style: { gap: 2 } },
                            item.webScriptId
                              ? h(
                                  'div',
                                  { className: 'qa-hint' },
                                  `Web · ${item.webScriptId}`,
                                  latestRunByCase.get(item.id)
                                    ? ` · ${runStatusLabel(latestRunByCase.get(item.id)!.status)}`
                                    : '',
                                )
                              : null,
                            item.appScriptId
                              ? h(
                                  'div',
                                  { className: 'qa-hint' },
                                  `APP · ${item.appScriptId}`,
                                  latestAppRunByCase.get(item.id)
                                    ? ` · ${runStatusLabel(latestAppRunByCase.get(item.id)!.status)}`
                                    : '',
                                )
                              : null,
                          )
                        : h('span', { className: 'qa-hint' }, '未关联'),
                    ),
                    h(
                      'td',
                      null,
                      h(
                        'div',
                        { className: 'qa-table-actions' },
                        item.status === 'draft'
                          ? h('button', { className: 'qa-btn qa-btn-sm', onClick: () => confirm(item.id) }, '确认')
                          : null,
                        h(
                          'button',
                          {
                            type: 'button',
                            className: 'qa-btn qa-btn-sm',
                            disabled: item.status !== 'confirmed',
                            title: item.status !== 'confirmed' ? '先确认用例' : '生成 Web 自动化脚本',
                            onClick: () => { void generateWebForCase(item) },
                          },
                          item.webScriptId ? '重新生成 Web' : '生成 Web',
                        ),
                        h(
                          'button',
                          {
                            type: 'button',
                            className: 'qa-btn qa-btn-sm',
                            disabled: item.status !== 'confirmed',
                            title: item.status !== 'confirmed' ? '先确认用例' : '生成 APP 自动化脚本',
                            onClick: () => { void generateAppForCase(item) },
                          },
                          item.appScriptId ? '重新生成 APP' : '生成 APP',
                        ),
                      ),
                    ),
                  ),
                ),
              ),
            )
          : h(Empty, { text: '还没有功能测试用例', hint: '可以手工新建用例，或结合已有测试点在测试模式中让 AI 批量生成草稿。' }),
        openForm
          ? h(
              'form',
              { className: 'qa-form', onSubmit: submit },
              h(Field, { label: '标题' }, h('input', { value: title, onChange: (e: React.ChangeEvent<HTMLInputElement>) => setTitle(e.target.value), placeholder: '例如：错误密码登录返回 401 且不泄露账号存在性', required: true })),
              h(
                'div',
                { className: 'qa-row' },
                h(Field, { label: '类型' }, h(QaSelect, { value: kind, onChange: (e: React.ChangeEvent<HTMLSelectElement>) => setKind(e.target.value) }, Object.entries(KIND_LABEL).map(([value, label]) => h('option', { key: value, value }, label)))),
                h(Field, { label: '优先级' }, h(QaSelect, { value: priority, onChange: (e: React.ChangeEvent<HTMLSelectElement>) => setPriority(e.target.value) }, ['P0', 'P1', 'P2', 'P3'].map((value) => h('option', { key: value, value }, value)))),
              ),
              h(Field, { label: '所属功能模块（可选）' }, h(QaSelect, { value: moduleId, onChange: (e: React.ChangeEvent<HTMLSelectElement>) => setModuleId(e.target.value) }, h('option', { value: '' }, '未归属'), (modules.data?.items ?? []).map((mod) => h('option', { key: mod.id, value: mod.id }, `${mod.id} ${mod.name}`)))),
              h(Field, { label: '步骤（每行一步）' }, h('textarea', { value: stepsText, onChange: (e: React.ChangeEvent<HTMLTextAreaElement>) => setStepsText(e.target.value), placeholder: '打开登录页\n输入错误密码\n点击登录\n断言提示“用户名或密码错误”' })),
              h('div', { className: 'qa-form-actions' }, h('button', { type: 'button', className: 'qa-btn', onClick: () => setOpenForm(false) }, '取消'), h('button', { type: 'submit', className: 'qa-btn qa-btn-primary', disabled: busy }, busy ? '保存中…' : '保存草稿')),
            )
          : null,
      ),
      detailCase
        ? h(
            Drawer,
            {
              title: `${detailCase.id} · ${detailCase.title}`,
              subtitle: `状态：${detailCase.status} · 优先级：${detailCase.priority}`,
              onClose: () => setDetailCaseId(null),
            },
            h(
              DrawerSection,
              { title: '关联自动化脚本' },
              detailCase.webScriptId
                ? h(
                    'div',
                    { className: 'qa-stack' },
                    h('dl', { className: 'qa-kv' }, h(Kv, { label: 'Web 脚本' }, `${detailCase.webScriptId}${detailScript ? ` · ${detailScript.name}` : ''}`)),
                    h(
                      'div',
                      { className: 'qa-row' },
                      h(QaButton, { size: 'sm', onClick: () => navigateWorkbench('web', 'cases') }, '查看 Web 脚本'),
                      h(QaButton, { size: 'sm', disabled: detailCase.status !== 'confirmed', onClick: () => { void generateWebForCase(detailCase) } }, '重新生成 Web'),
                    ),
                  )
                : h('div', { className: 'qa-hint' }, '尚未关联 Web 自动化脚本。'),
              detailCase.appScriptId
                ? h(
                    'div',
                    { className: 'qa-stack', style: { marginTop: 8 } },
                    h('dl', { className: 'qa-kv' }, h(Kv, { label: 'APP 脚本' }, `${detailCase.appScriptId}${detailAppScript ? ` · ${detailAppScript.name}` : ''}`)),
                    h(
                      'div',
                      { className: 'qa-row' },
                      h(QaButton, { size: 'sm', onClick: () => navigateWorkbench('app', 'cases') }, '查看 APP 脚本'),
                      h(QaButton, { size: 'sm', disabled: detailCase.status !== 'confirmed', onClick: () => { void generateAppForCase(detailCase) } }, '重新生成 APP'),
                    ),
                  )
                : h('div', { className: 'qa-hint', style: { marginTop: 6 } }, '尚未关联 APP 自动化脚本。'),
            ),
            h(
              DrawerSection,
              { title: `用例步骤（${detailCase.steps.length}）` },
              detailCase.steps.length === 0
                ? h('div', { className: 'qa-hint' }, '暂无步骤')
                : h('ol', { style: { margin: 0, paddingLeft: 18 } }, detailCase.steps.map((s, idx) => h('li', { key: idx, className: 'qa-hint' }, s))),
            ),
            h(
              DrawerSection,
              { title: '最近运行记录（最多 50 条）' },
              detailRuns.loading
                ? h('div', { className: 'qa-hint' }, '加载中…')
                : detailRuns.error
                  ? h(ErrorBanner, { error: detailRuns.error })
                  : (detailRuns.data?.items ?? []).length === 0
                    ? h('div', { className: 'qa-hint' }, '暂无关联运行记录')
                    : h(
                        'div',
                        { className: 'qa-stack' },
                        (detailRuns.data?.items ?? []).map((r) =>
                          h(
                            'div',
                            { key: r.id, className: 'qa-row', style: { justifyContent: 'space-between', alignItems: 'center' } },
                            h('span', { className: 'qa-mono' }, `${r.id} · ${runStatusLabel(r.status)} · ${nowText(r.startedAt)}`),
                            h(QaButton, { size: 'sm', onClick: () => setOpenRunId(r.id) }, '查看运行'),
                          ),
                        ),
                      ),
            ),
          )
        : null,
      openRunId ? h(RunDrawer, { runId: openRunId, onClose: () => setOpenRunId(null), onRunChange: () => detailRuns.reload() }) : null,
      batchModalOpen
        ? h(
            QaModal,
            {
              title: '批量生成 Web 自动化脚本',
              description: '将按顺序在单个测试模式会话中逐条生成，用例较多时预计耗时较长；仅包含「已确认」用例。',
              onClose: () => setBatchModalOpen(false),
              footer: h(
                React.Fragment,
                null,
                h(QaButton, { onClick: () => setBatchModalOpen(false) }, '取消'),
                h(
                  QaButton,
                  {
                    variant: 'primary',
                    disabled: batchTargetCases.length === 0 || batchBusy,
                    onClick: () => {
                      const docObj = (docs.data?.items ?? []).find((d) => d.id === batchDocId)
                      const bName = batchMode === 'doc' && docObj ? `需求 ${docObj.title.slice(0, 24)}` : `勾选 ${batchTargetCases.length} 条用例`
                      void startBatchGenerate(batchTargetCases, bName, batchMode === 'doc' ? batchDocId || null : null)
                    },
                  },
                  batchBusy ? '创建中…' : `发起批量生成（${batchTargetCases.length} 条）`,
                ),
              ),
            },
            h(QaSeg, {
              value: batchMode,
              onChange: (v: string) => setBatchMode(v === 'doc' ? 'doc' : 'picked'),
              options: [
                { value: 'picked', label: `按勾选用例（${rawItems.filter((c) => picked[c.id] && c.status === 'confirmed').length}）` },
                { value: 'doc', label: '按需求名称' },
              ],
            }),
            batchMode === 'doc'
              ? h(
                  'div',
                  { className: 'qa-stack', style: { marginTop: 10 } },
                  h(
                    QaSelect,
                    {
                      className: 'qa-select',
                      value: batchDocId,
                      'aria-label': '选择需求文档',
                      onChange: (e: React.ChangeEvent<HTMLSelectElement>) => { setBatchDocId(e.target.value); setBatchExcluded({}) },
                    },
                    h('option', { value: '' }, '请选择需求文档…'),
                    (docs.data?.items ?? []).map((d) => h('option', { key: d.id, value: d.id }, `${d.id} ${d.title}`)),
                  ),
                  batchDocId
                    ? docMatchedCases.length === 0
                      ? h('div', { className: 'qa-hint' }, '该需求下暂无已确认用例。')
                      : h(
                          'div',
                          { className: 'qa-stack', style: { maxHeight: 180, overflowY: 'auto' } },
                          h('div', { className: 'qa-hint' }, `命中 ${docMatchedCases.length} 条已确认用例（已选 ${batchTargetCases.length} 条）：`),
                          docMatchedCases.map((c) =>
                            h(
                              'label',
                              { key: c.id, className: 'qa-row', style: { gap: 6, alignItems: 'center', cursor: 'pointer' } },
                              h('input', {
                                type: 'checkbox',
                                checked: !batchExcluded[c.id],
                                onChange: (e: React.ChangeEvent<HTMLInputElement>) =>
                                  setBatchExcluded((prev) => ({ ...prev, [c.id]: !e.target.checked })),
                              }),
                              h('span', { className: 'qa-mono' }, c.id),
                              h('span', { className: 'qa-hint' }, c.title),
                            ),
                          ),
                        )
                    : null,
                )
              : h('div', { className: 'qa-hint', style: { marginTop: 10 } }, batchTargetCases.length > 0 ? `已选 ${batchTargetCases.length} 条已确认用例。` : '请先在列表勾选「已确认」用例，或切换到「按需求名称」。'),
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
            (batches.data?.items ?? []).length === 0
              ? h(Empty, { text: '暂无批量生成批次', hint: '勾选已确认用例后点「批量生成 Web」即可创建批次。' })
              : h(
                  'div',
                  { className: 'qa-stack' },
                  (batches.data?.items ?? []).map((b) => {
                    const retryIds = b.entries.filter((e) => e.state !== 'generated' && batchRetryPicked[e.caseId]).map((e) => e.caseId)
                    return h(
                      DrawerSection,
                      { key: b.id, title: `${b.id} · ${b.name}（${b.status === 'finished' ? '已结束' : '进行中'}）` },
                      h('div', { className: 'qa-hint' }, `已生成 ${b.counts.generated} / 待生成 ${b.counts.pending} / 未生成 ${b.counts.unlinked}（共 ${b.counts.total} 条）`),
                      h(
                        'div',
                        { className: 'qa-row', style: { gap: 6, marginTop: 6 } },
                        b.status === 'active'
                          ? h(QaButton, { size: 'sm', onClick: () => { void finishBatch(b.id) } }, '结束批次')
                          : null,
                        retryIds.length > 0
                          ? h(
                              QaButton,
                              {
                                size: 'sm',
                                variant: 'primary',
                                onClick: () => {
                                  const targets = rawItems.filter((c) => retryIds.includes(c.id))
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
                        { className: 'qa-stack', style: { marginTop: 8, maxHeight: 200, overflowY: 'auto' } },
                        b.entries.map((entry) =>
                          h(
                            'div',
                            { key: entry.caseId, className: 'qa-row', style: { justifyContent: 'space-between', alignItems: 'center' } },
                            h(
                              'label',
                              { className: 'qa-row', style: { gap: 6, alignItems: 'center', cursor: entry.state !== 'generated' ? 'pointer' : 'default' } },
                              entry.state !== 'generated'
                                ? h('input', {
                                    type: 'checkbox',
                                    checked: batchRetryPicked[entry.caseId] === true,
                                    onChange: (e: React.ChangeEvent<HTMLInputElement>) =>
                                      setBatchRetryPicked((prev) => ({ ...prev, [entry.caseId]: e.target.checked })),
                                  })
                                : null,
                              h('span', { className: 'qa-mono' }, entry.caseId),
                              h('span', { className: 'qa-hint' }, entry.title),
                            ),
                            h(
                              'span',
                              { className: 'qa-mono' },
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
    )
  }

  // ---------------------------------------------------------------------
  // 测试管理：功能需求 / 业务规则 / 功能测试用例（M2，新增数据模型）
  // ---------------------------------------------------------------------


  return { CasesTab }
}
