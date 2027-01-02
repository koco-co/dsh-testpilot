/** Web 自动化：业务流程片段与测试套件页面。 */
import type React from 'react'
import type { ClientKit } from '../../kit.js'
import { copyText } from '../../ui/clipboard.js'
import { toErrorMessage } from '../../../shared/utils.js'
import {
  WEB_BROWSER_LABELS,
  type SuiteItem,
  type WebBrowserKind,
  type WebFlowItem,
  type WebLoginStateItem,
  type WebScript,
} from './types.js'

export function createWebFlowsSuitesSection(kit: ClientKit) {
  const {
    React,
    h,
    useState,
    useEffect,
    call,
    useLoad,
    usePageMemory,
    confirmDialog,
    navigateWorkbench,
    nowText,
    Select,
    Seg,
    Modal,
    Badge,
    InfoTip,
    ErrorBanner,
    Drawer,
    Empty,
    Field,
    RowActions,
    TableFrame,
    FilterBar,
    Pager,
    usePaged,
    EntityRef,
    showToast,
  } = kit

  function WebFlowsPage(): JSX.Element {
    const [viewTab, setViewTab] = useState<'flows' | 'states'>('flows')
    const list = useLoad<{ items: WebFlowItem[] }>(() => call('/tp/api/weflows'), [])
    const statesQuery = useLoad<{ items: WebLoginStateItem[] }>(() => call('/tp/api/web/login-states'), [])
    const envsQuery = useLoad<{ items: Array<{ id: string; name: string; baseUrl?: string }> }>(
      () => call('/tp/api/environments'),
      [],
    )
    const [open, setOpen] = useState(false)
    const [name, setName] = useState('')
    const [description, setDescription] = useState('')
    const [content, setContent] = useState('')
    const [message, setMessage] = useState<string | null>(null)
    const [error, setError] = useState<string | null>(null)
    const [busy, setBusy] = useState(false)
    const [editingId, setEditingId] = useState<string | null>(null)
    const [editContent, setEditContent] = useState('')
    const [query, setQuery] = usePageMemory('web-flows:query', '')
    // 可复用登录状态表单
    const [stateModal, setStateModal] = useState(false)
    const [stName, setStName] = useState('')
    const [stRole, setStRole] = useState('买家')
    const [stEnvId, setStEnvId] = useState('')
    const [stLoginUrl, setStLoginUrl] = useState('')
    const [stAccount, setStAccount] = useState('')
    const [stPassword, setStPassword] = useState('')
    const [capturingId, setCapturingId] = useState<string | null>(null)
    const items = list.data?.items ?? []
    const states = statesQuery.data?.items ?? []
    const envItems = envsQuery.data?.items ?? []
    const kw = query.trim().toLowerCase()
    const filtered = items.filter((f) => !kw || `${f.id} ${f.name} ${f.description}`.toLowerCase().includes(kw))
    const paged = usePaged(filtered)

    function startCreate(): void {
      setOpen(true)
      setEditingId(null)
      setName('')
      setDescription('')
      setContent('')
      setMessage(null)
      setError(null)
    }

    function startEdit(flow: WebFlowItem): void {
      setOpen(true)
      setEditingId(flow.id)
      setName(flow.name)
      setDescription(flow.description)
      setContent(flow.content)
      setEditContent(flow.content)
      setMessage(null)
      setError(null)
    }

    async function save(event: React.FormEvent): Promise<void> {
      event.preventDefault()
      setBusy(true)
      setError(null)
      setMessage(null)
      try {
        if (editingId) {
          const currentFlow = (list.data?.items ?? []).find((f) => f.id === editingId)
          await call(`/tp/api/weflows/${editingId}`, {
            method: 'PATCH',
            body: JSON.stringify({
              name,
              description,
              content,
              ...(currentFlow?.meta?.updatedAt ? { expectedUpdatedAt: currentFlow.meta.updatedAt } : {}),
            }),
          })
          setMessage(`公共流程 ${editingId} 已更新`)
        } else {
          const data = await call('/tp/api/weflows', {
            method: 'POST',
            body: JSON.stringify({ name, description, content }),
          })
          setMessage(`公共流程已创建：${(data as { item?: { id?: string } }).item?.id ?? ''}`)
        }
        setOpen(false)
        list.reload()
      } catch (err) {
        const msg = toErrorMessage(err)
        setError(msg)
        if (msg.includes('已被他处修改')) list.reload()
      } finally {
        setBusy(false)
      }
    }

    async function remove(flow: WebFlowItem): Promise<void> {
      if (!(await confirmDialog(`删除公共流程「${flow.name}」？`, { title: '删除公共流程' }))) return
      try {
        await call(`/tp/api/weflows/${flow.id}`, { method: 'DELETE' })
        setMessage(`公共流程「${flow.name}」已删除`)
        list.reload()
      } catch (err) {
        setError(toErrorMessage(err))
      }
    }

    async function copy(flow: WebFlowItem): Promise<void> {
      if (await copyText(flow.content)) {
        setMessage(`已复制「${flow.name}」的内容，可粘贴到自动化用例脚本中`)
      } else {
        setMessage('复制失败，请打开编辑后手动复制内容')
      }
    }

    async function saveLoginState(event: React.FormEvent): Promise<void> {
      event.preventDefault()
      setBusy(true)
      setError(null)
      try {
        await call('/tp/api/web/login-states', {
          method: 'POST',
          body: JSON.stringify({
            name: stName.trim(),
            roleLabel: stRole.trim(),
            environmentId: stEnvId || null,
            loginUrl: stLoginUrl.trim(),
            accountHint: stAccount.trim(),
            ...(stPassword ? { password: stPassword } : {}),
          }),
        })
        setStateModal(false)
        setStName('')
        setStAccount('')
        setStPassword('')
        showToast.success('登录状态已创建（密码已存入 credentials 引用）')
        statesQuery.reload()
      } catch (err) {
        setError(toErrorMessage(err))
      } finally {
        setBusy(false)
      }
    }

    async function captureState(state: WebLoginStateItem, manualWindow = false): Promise<void> {
      setCapturingId(state.id)
      setError(null)
      try {
        await call(`/tp/api/web/login-states/${encodeURIComponent(state.id)}/capture`, {
          method: 'POST',
          body: JSON.stringify({ manualWindow }),
        })
        showToast.success(`登录状态 ${state.name} 已采集并验证可用`)
        statesQuery.reload()
      } catch (err) {
        setError(toErrorMessage(err))
      } finally {
        setCapturingId(null)
      }
    }

    async function removeState(state: WebLoginStateItem): Promise<void> {
      if (!(await confirmDialog(`删除可复用登录状态「${state.name}」？`, { title: '删除登录状态', danger: true }))) return
      setError(null)
      try {
        await call(`/tp/api/web/login-states/${encodeURIComponent(state.id)}`, { method: 'DELETE' })
        showToast.success(`已删除登录状态 ${state.id}`)
        statesQuery.reload()
      } catch (err) {
        setError(toErrorMessage(err))
      }
    }

    return h(
      'div',
      { className: 'tp-stack' },
      h(ErrorBanner, { error: list.error ?? statesQuery.error ?? error }),
      h(Seg, {
        value: viewTab,
        items: [
          { value: 'flows', label: `公共流程（${items.length}）` },
          { value: 'states', label: `可复用登录状态（${states.length}）` },
        ],
        onChange: (val: string) => setViewTab(val as 'flows' | 'states'),
      }),
      viewTab === 'states'
        ? h(
            'div',
            { className: 'tp-panel' },
            h(
              'div',
              { className: 'tp-panel-head' },
              h(
                'h3',
                null,
                `可复用登录状态（${states.length}）`,
                h(InfoTip, { text: '密码仅存 DSH credentials 引用；采集后的 storageState 文件供 Web 脚本与自主测试复用（含扫码/短信手动窗口模式）。' }),
              ),
              h(
                'button',
                {
                  type: 'button',
                  className: 'tp-btn tp-btn-primary',
                  onClick: () => {
                    if (!stEnvId && envItems[0]?.id) setStEnvId(envItems[0].id)
                    if (!stLoginUrl && envItems[0]?.baseUrl) setStLoginUrl(envItems[0].baseUrl)
                    setStateModal(true)
                  },
                },
                '新建登录状态',
              ),
            ),
            states.length === 0
              ? h(Empty, { text: '暂无可复用登录状态', hint: '新建登录状态并采集一次，后续 Web 用例与套件可直接复用登录态。' })
              : h(
                  TableFrame,
                  {
                    tableId: 'web-login-states',
                    className: 'tp-table',
                    columns: [
                      { label: '编号', narrow: 'secondary' },
                      { label: '名称 / 角色', narrow: 'primary' },
                      { label: '账号提示', narrow: 'secondary' },
                      { label: '状态', narrow: 'badge' },
                      { label: '最近验证', optional: true, narrow: 'hidden' },
                      { label: '操作' },
                    ],
                  },
                  h(
                    'tbody',
                    null,
                    states.map((st) =>
                      h(
                        'tr',
                        { key: st.id },
                        h('td', { className: 'tp-mono' }, st.id),
                        h(
                          'td',
                          null,
                          h('div', { className: 'tp-cell-title' }, st.name),
                          h('div', { className: 'tp-cell-sub' }, [st.roleLabel, st.loginUrl].filter(Boolean).join(' · ') || '—'),
                        ),
                        h('td', { className: 'tp-mono' }, st.accountHint || '—'),
                        h(
                          'td',
                          null,
                          h(Badge, {
                            status: st.verifiedStatus === 'valid' ? 'passed' : st.verifiedStatus === 'expired' ? 'failed' : 'draft',
                          }),
                        ),
                        h('td', { className: 'tp-hint' }, st.verifiedAt ? nowText(st.verifiedAt) : '未采集'),
                        h(
                          'td',
                          { className: 'tp-table-actions' },
                          h(RowActions, {
                            direct: [
                              {
                                label: capturingId === st.id ? '采集中…' : '自动采集',
                                disabled: capturingId !== null,
                                onClick: () => {
                                  void captureState(st, false)
                                },
                              },
                              {
                                label: '扫码窗口',
                                disabled: capturingId !== null,
                                onClick: () => {
                                  void captureState(st, true)
                                },
                              },
                            ],
                            overflow: [
                              {
                                label: '删除',
                                danger: true,
                                onClick: () => {
                                  void removeState(st)
                                },
                              },
                            ],
                          }),
                        ),
                      ),
                    ),
                  ),
                ),
            stateModal
              ? h(
                  Modal,
                  {
                    title: '新建可复用登录状态',
                    onClose: () => setStateModal(false),
                    footer: h(
                      React.Fragment,
                      null,
                      h('button', { type: 'button', className: 'tp-btn', onClick: () => setStateModal(false) }, '取消'),
                      h(
                        'button',
                        { type: 'submit', form: 'tp-wstate-form', className: 'tp-btn tp-btn-primary', disabled: busy },
                        busy ? '保存中…' : '保存登录状态',
                      ),
                    ),
                  },
                  h(
                    'form',
                    {
                      id: 'tp-wstate-form',
                      className: 'tp-stack',
                      onSubmit: (e: React.FormEvent) => {
                        void saveLoginState(e)
                      },
                    },
                    h(Field, { label: '名称' }, h('input', { className: 'tp-input', required: true, value: stName, onChange: (e: React.ChangeEvent<HTMLInputElement>) => setStName(e.target.value), placeholder: '例如 买家登录 · user01' })),
                    h(Field, { label: '角色标签' }, h('input', { className: 'tp-input', value: stRole, onChange: (e: React.ChangeEvent<HTMLInputElement>) => setStRole(e.target.value), placeholder: '买家 / 运营 / 管理员' })),
                    h(
                      Field,
                      { label: '关联测试环境' },
                      h(
                        Select,
                        {
                          className: 'tp-select',
                          value: stEnvId,
                          onChange: (e: React.ChangeEvent<HTMLSelectElement>) => {
                            const id = e.target.value
                            setStEnvId(id)
                            const found = envItems.find((x) => x.id === id)
                            if (found?.baseUrl && !stLoginUrl) setStLoginUrl(found.baseUrl)
                          },
                        },
                        h('option', { value: '' }, '不指定环境'),
                        ...envItems.map((env) => h('option', { key: env.id, value: env.id }, `${env.id} · ${env.name}`)),
                      ),
                    ),
                    h(Field, { label: '登录页 URL' }, h('input', { className: 'tp-input', value: stLoginUrl, onChange: (e: React.ChangeEvent<HTMLInputElement>) => setStLoginUrl(e.target.value), placeholder: 'https://shop.mstest.vip/' })),
                    h(Field, { label: '账号（展示提示）' }, h('input', { className: 'tp-input', value: stAccount, onChange: (e: React.ChangeEvent<HTMLInputElement>) => setStAccount(e.target.value), placeholder: 'user01' })),
                    h(Field, { label: '密码（仅存 credentials 引用，不落明文）' }, h('input', { className: 'tp-input', type: 'password', value: stPassword, onChange: (e: React.ChangeEvent<HTMLInputElement>) => setStPassword(e.target.value), placeholder: '扫码/短信登录可留空' })),
                  ),
                )
              : null,
          )
        : h(
            'div',
            { className: 'tp-panel' },
        h(
          'div',
          { className: 'tp-panel-head' },
          h(
            'h3',
            null,
            `公共流程列表（${items.length}）`,
            h(InfoTip, { text: '沉淀可复用的登录、准备数据与清理步骤，支持一键复制供脚本引用。' }),
          ),
          h('button', { type: 'button', className: 'tp-btn tp-btn-primary', onClick: startCreate }, '新建公共流程'),
        ),
        h(
          FilterBar,
          { activeCount: query ? 1 : 0, onReset: () => setQuery('') },
          h('input', {
            className: 'tp-input tp-filter-search',

            value: query,
            onChange: (e: React.ChangeEvent<HTMLInputElement>) => setQuery(e.target.value),
            placeholder: '搜索流程编号、名称或说明…',
            'aria-label': '搜索公共流程',
          }),
        ),
        items.length === 0
          ? h(Empty, { text: '暂无公共流程', hint: '将登录、准备数据等高频步骤沉淀为公共流程，供多个脚本复用。' })
          : filtered.length === 0
            ? h(Empty, { text: '暂无匹配的公共流程', hint: '请调整搜索词。' })
            : h(
                TableFrame,
                {
                  tableId: 'web-flows',
                  className: 'tp-table',
                  columns: [
                    { label: '编号', narrow: 'secondary' },
                    { label: '名称', narrow: 'primary' },
                    { label: '说明', narrow: 'secondary' },
                    { label: '字符数', compact: true, narrow: 'hidden' },
                    { label: '更新时间', optional: true, narrow: 'hidden' },
                    { label: '操作' },
                  ],
                },
                h(
                  'tbody',
                  null,
                  paged.items.map((flow) =>
                    h(
                      'tr',
                      { key: flow.id },
                      h('td', { className: 'tp-mono' }, flow.id),
                      h(
                        'td',
                        null,
                        h(
                          'button',
                          { type: 'button', className: 'tp-row-title-btn', onClick: () => startEdit(flow) },
                          flow.name,
                        ),
                      ),
                      h('td', { className: 'tp-hint' }, flow.description || '—'),
                      h('td', null, String(flow.content.length)),
                      h('td', { className: 'tp-hint' }, nowText(flow.meta.updatedAt)),
                      h(
                        'td',
                        { className: 'tp-table-actions' },
                        h(RowActions, {
                          direct: [
                            { label: '编辑', onClick: () => startEdit(flow) },
                            {
                              label: '复制',
                              onClick: () => {
                                void copy(flow)
                              },
                            },
                          ],
                          overflow: [
                            {
                              label: '删除',
                              danger: true,
                              onClick: () => {
                                void remove(flow)
                              },
                            },
                          ],
                        }),
                      ),
                    ),
                  ),
                ),
              ),
        h(Pager, { page: paged.page, total: filtered.length, onPage: paged.setPage }),
        message ? h('div', { className: 'tp-hint' }, message) : null,
      ),
      open
        ? h(
            Drawer,
            {
              title: editingId ? `编辑公共流程 ${editingId}` : '新建公共流程',
              wide: true,
              onClose: () => setOpen(false),
              footer: h(
                'div',
                { className: 'tp-drawer-foot-split' },
                h(
                  'span',
                  { className: 'tp-hint' },
                  editingId && editContent !== content ? '内容已修改' : `共 ${content.length} 字符`,
                ),
                h(
                  'div',
                  { className: 'tp-drawer-foot-group' },
                  h('button', { type: 'button', className: 'tp-btn', onClick: () => setOpen(false) }, '取消'),
                  h(
                    'button',
                    { type: 'submit', form: 'tp-webflow-form', className: 'tp-btn tp-btn-primary', disabled: busy },
                    busy ? '保存中…' : '保存',
                  ),
                ),
              ),
            },
            h(
              'form',
              {
                id: 'tp-webflow-form',
                className: 'tp-stack',
                onSubmit: (event: React.FormEvent) => {
                  void save(event)
                },
              },
              h(
                Field,
                { label: '名称' },
                h('input', {
                  className: 'tp-input',
                  value: name,
                  onChange: (event: React.ChangeEvent<HTMLInputElement>) => setName(event.target.value),
                  placeholder: '例如 登录准备数据',
                  required: true,
                }),
              ),
              h(
                Field,
                { label: '说明（可选）' },
                h('input', {
                  className: 'tp-input',
                  value: description,
                  onChange: (event: React.ChangeEvent<HTMLInputElement>) => setDescription(event.target.value),
                }),
              ),
              h(
                Field,
                { label: '步骤内容' },
                h('textarea', {
                  className: 'tp-textarea',
                  style: { minHeight: 220 },
                  value: content,
                  onChange: (event: React.ChangeEvent<HTMLTextAreaElement>) => setContent(event.target.value),
                  placeholder: '1. 打开 /login\n2. 输入 demo / demo123\n3. 等待跳转到 /',
                  required: true,
                }),
              ),
            ),
          )
        : null,
    )
  }

  /* ---------- Web 自动化（v1.2.3）：测试套件（脚本批量执行） ---------- */

  function WebSuitesPage(): JSX.Element {
    const list = useLoad<{ items: SuiteItem[] }>(() => call('/tp/api/suites?kind=web'), [])
    const scripts = useLoad<{ items: WebScript[] }>(() => call('/tp/api/webscripts'), [])
    const environments = useLoad<{ items: Array<{ id: string; name: string }> }>(() => call('/tp/api/environments'), [])
    const loginStatesQuery = useLoad<{ items: WebLoginStateItem[] }>(() => call('/tp/api/web/login-states'), [])
    const batchesQuery = useLoad<{ items: Array<{ id: string; batchName?: string; suiteId?: string; status: string; counts?: { total: number; passed: number; failed: number }; replayMode?: string; createdAt: string }> }>(() => call('/tp/api/batch-runs?limit=15'), [])
    const [open, setOpen] = useState(false)
    const [editingId, setEditingId] = useState<string | null>(null)
    const [name, setName] = useState('')
    const [description, setDescription] = useState('')
    const [selected, setSelected] = useState<string[]>([])
    const [browsers, setBrowsers] = useState<WebBrowserKind[]>(['chromium'])
    const [formErrs, setFormErrs] = useState<Record<string, string>>({})
    const [runEnv, setRunEnv] = useState('')
    const [message, setMessage] = useState<string | null>(null)
    const [error, setError] = useState<string | null>(null)
    const [busy, setBusy] = useState(false)
    const [query, setQuery] = usePageMemory('web-suites:query', '')
    // W6 执行套件配置 Modal & 实时状态预览 Drawer
    const [runModalSuite, setRunModalSuite] = useState<SuiteItem | null>(null)
    const [runTab, setRunTab] = useState<'basic' | 'browser' | 'data'>('basic')
    const [runBatchName, setRunBatchName] = useState('')
    const [runReplayMode, setRunReplayMode] = useState<'script' | 'ai'>('script')
    const [runEvidence, setRunEvidence] = useState<'standard' | 'minimal' | 'none'>('standard')
    const [runHeadless, setRunHeadless] = useState(true)
    const [runLoginStateId, setRunLoginStateId] = useState('')
    const [runBrowsers, setRunBrowsers] = useState<WebBrowserKind[]>(['chromium'])
    const [runConcurrency, setRunConcurrency] = useState(1)
    const [runDataJson, setRunDataJson] = useState('[{}]')
    const [liveBatchId, setLiveBatchId] = useState<string | null>(null)
    const [liveData, setLiveData] = useState<{
      batch?: { id: string; batchName?: string; status: string; concurrency?: number; replayMode?: string; counts: { total: number; passed: number; failed: number; canceled: number } }
      items?: Array<{ runId: string; status: string; browser: string; replayMode: string; target: string; stepCount: number; currentStepName: string | null; previewArtifact: string | null; videoArtifact: string | null; error: string | null; dataRow?: { name: string; index: number } | null }>
    } | null>(null)
    const [liveSelectedRunId, setLiveSelectedRunId] = useState<string | null>(null)
    const [artifactToken, setArtifactToken] = useState('')
    useEffect(() => {
      let alive = true
      call('/tp/api/bootstrap')
        .then((d) => {
          if (alive && d?.token) setArtifactToken(String(d.token))
        })
        .catch(() => undefined)
      return () => {
        alive = false
      }
    }, [])
    useEffect(() => {
      if (!liveBatchId) return undefined
      let alive = true
      const pull = async () => {
        try {
          const data = await call(`/tp/api/batch-runs/${encodeURIComponent(liveBatchId)}/live`)
          if (alive) {
            setLiveData(data)
            if (Array.isArray(data?.items) && data.items.length > 0) {
              setLiveSelectedRunId((prev) => prev ?? data.items[0].runId)
            }
          }
        } catch {
          /* ignore transient poll error */
        }
      }
      void pull()
      const timer = window.setInterval(() => {
        void pull()
      }, 1500)
      return () => {
        alive = false
        window.clearInterval(timer)
      }
    }, [liveBatchId])
    const items = list.data?.items ?? []
    const scriptItems = scripts.data?.items ?? []
    const scriptById = new Map(scriptItems.map((s) => [s.id, s]))
    const envItems = environments.data?.items ?? []
    const loginStates = loginStatesQuery.data?.items ?? []
    const webBatches = (batchesQuery.data?.items ?? []).filter((b) => (b as { scope?: string }).scope === 'web' || Boolean(b.batchName))
    const kw = query.trim().toLowerCase()
    const filtered = items.filter(
      (item) => !kw || `${item.id} ${item.name} ${item.description}`.toLowerCase().includes(kw),
    )
    const paged = usePaged(filtered)
    const toggleScript = (id: string): void => {
      setSelected((prev) => (prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]))
    }
    const closeForm = (): void => {
      setOpen(false)
      setEditingId(null)
      setName('')
      setDescription('')
      setSelected([])
      setFormErrs({})
    }
    const startCreate = (): void => {
      setEditingId(null)
      setName('')
      setDescription('')
      setSelected([])
      setBrowsers(['chromium'])
      setFormErrs({})
      setError(null)
      setOpen(true)
    }
    const startEdit = (item: SuiteItem): void => {
      setEditingId(item.id)
      setName(item.name)
      setDescription(item.description)
      setSelected(item.webScriptIds)
      setBrowsers(item.browsers && item.browsers.length > 0 ? [...item.browsers] : ['chromium'])
      setFormErrs({})
      setError(null)
      setMessage(null)
      setOpen(true)
    }
    const toggleBrowser = (kind: WebBrowserKind): void => {
      setBrowsers((prev) => {
        if (prev.includes(kind)) {
          return prev.length > 1 ? prev.filter((b) => b !== kind) : prev
        }
        return [...prev, kind]
      })
    }
    const submit = async (event: React.FormEvent): Promise<void> => {
      event.preventDefault()
      const nextErrs: Record<string, string> = {}
      if (name.trim().length === 0) nextErrs.name = '请填写套件名称'
      if (selected.length === 0) nextErrs.selected = '请至少选择一个 Web 用例'
      setFormErrs(nextErrs)
      if (Object.keys(nextErrs).length > 0) return
      setBusy(true)
      setError(null)
      try {
        if (editingId) {
          const currentSuite = (list.data?.items ?? []).find((s) => s.id === editingId) as
            (SuiteItem & { version?: number }) | undefined
          await call(`/tp/api/suites/${editingId}`, {
            method: 'PATCH',
            body: JSON.stringify({
              name: name.trim(),
              description: description.trim(),
              webScriptIds: selected,
              browsers,
              ...(typeof currentSuite?.version === 'number' ? { expectedVersion: currentSuite.version } : {}),
            }),
          })
          setMessage(`测试套件 ${editingId} 已更新`)
        } else {
          await call('/tp/api/suites', {
            method: 'POST',
            body: JSON.stringify({
              name: name.trim(),
              description: description.trim(),
              kind: 'web',
              webScriptIds: selected,
              browsers,
            }),
          })
          setMessage('测试套件已创建')
        }
        closeForm()
        await list.reload()
      } catch (err) {
        const msg = toErrorMessage(err)
        setError(msg)
        if (msg.includes('已被他处修改')) await list.reload()
      } finally {
        setBusy(false)
      }
    }
    const removeSuite = async (item: SuiteItem): Promise<void> => {
      if (!(await confirmDialog(`删除测试套件「${item.name}」？`, { title: '删除测试套件' }))) return
      setBusy(true)
      setError(null)
      try {
        await call(`/tp/api/suites/${item.id}`, { method: 'DELETE' })
        setMessage(`测试套件 ${item.id} 已删除`)
        await list.reload()
      } catch (err) {
        setError(toErrorMessage(err))
      } finally {
        setBusy(false)
      }
    }
    const openRunModal = (item: SuiteItem): void => {
      setRunModalSuite(item)
      setRunTab('basic')
      setRunBatchName(`${item.name} · ${new Date().toISOString().slice(11, 16)}`)
      if (!runEnv && envItems[0]?.id) setRunEnv(envItems[0].id)
      setRunBrowsers(item.browsers && item.browsers.length > 0 ? [...item.browsers] : ['chromium'])
      setRunReplayMode('script')
      setRunEvidence('standard')
      setRunHeadless(true)
      setRunConcurrency(item.executionMode === 'parallel' ? Math.min(4, Math.max(1, item.concurrency ?? 2)) : 1)
      setRunDataJson('[{}]')
      setError(null)
    }
    const parsedDataSetsCount = (): number => {
      try {
        const parsed = JSON.parse(runDataJson)
        if (Array.isArray(parsed) && parsed.length > 0) return parsed.length
      } catch {
        /* fallback */
      }
      return 1
    }
    const submitRunModal = async (): Promise<void> => {
      if (!runModalSuite) return
      const environmentId = runEnv || envItems[0]?.id || ''
      if (!environmentId) {
        setError('先在「环境配置」创建一个环境再执行套件')
        return
      }
      let dataSets: Array<Record<string, unknown>> = [{}]
      try {
        const parsed = JSON.parse(runDataJson)
        if (Array.isArray(parsed) && parsed.length > 0) dataSets = parsed
      } catch {
        setError('数据与参数需为合法 JSON 数组，如 [{}]')
        return
      }
      setBusy(true)
      setError(null)
      setMessage(null)
      try {
        const res = (await call(`/tp/api/suites/${runModalSuite.id}/run?async=1`, {
          method: 'POST',
          body: JSON.stringify({
            environmentId,
            batchName: runBatchName.trim() || runModalSuite.name,
            browsers: runBrowsers,
            concurrency: runConcurrency,
            replayMode: runReplayMode,
            evidenceLevel: runEvidence,
            headless: runHeadless,
            ...(runLoginStateId ? { loginStateId: runLoginStateId } : {}),
            dataSets,
          }),
        })) as { batchRun?: { id: string } }
        setRunModalSuite(null)
        if (res.batchRun?.id) {
          setLiveSelectedRunId(null)
          setLiveBatchId(res.batchRun.id)
          setMessage(`已启动批次 ${res.batchRun.id}（并发 ${runConcurrency}，${runReplayMode === 'ai' ? 'AI 回放' : '脚本回放'}）`)
        }
        await list.reload()
        batchesQuery.reload()
      } catch (err) {
        setError(toErrorMessage(err))
      } finally {
        setBusy(false)
      }
    }
    return h(
      'div',
      { className: 'tp-stack' },
      h(ErrorBanner, { error: list.error ?? scripts.error ?? error }),
      h(
        'div',
        { className: 'tp-toolbar' },
        h(
          'div',
          { className: 'tp-toolbar-info' },
          h(
            'strong',
            null,
            `测试套件（${filtered.length}${filtered.length !== items.length ? `/${items.length}` : ''}）`,
          ),
          h('span', { className: 'tp-hint' }, '把多个 Web 自动化用例组合起来按顺序批量执行；每个用例落一条运行记录'),
        ),
        h(
          'div',
          { className: 'tp-toolbar-actions' },
          h(
            Select,
            {
              className: 'tp-select',
              value: runEnv,
              onChange: (e: React.ChangeEvent<HTMLSelectElement>) => setRunEnv(e.target.value),
              'aria-label': '批量执行环境',
            },
            h('option', { value: '' }, envItems.length > 0 ? '选择执行环境' : '无可用环境'),
            ...envItems.map((env) => h('option', { key: env.id, value: env.id }, `${env.id} · ${env.name}`)),
          ),
          webBatches.length > 0
            ? h(
                'button',
                {
                  type: 'button',
                  className: 'tp-btn',
                  onClick: () => {
                    setLiveSelectedRunId(null)
                    setLiveBatchId(webBatches[0]!.id)
                  },
                },
                '最近批次状态',
              )
            : null,
          h('button', { className: 'tp-btn tp-btn-primary', onClick: startCreate }, '新建套件'),
        ),
      ),
      h(
        FilterBar,
        { activeCount: query ? 1 : 0, onReset: () => setQuery('') },
        h('input', {
          className: 'tp-input tp-filter-search',

          value: query,
          onChange: (e: React.ChangeEvent<HTMLInputElement>) => setQuery(e.target.value),
          placeholder: '搜索套件编号、名称或说明…',
          'aria-label': '搜索 Web 测试套件',
        }),
      ),
      message ? h('div', { className: 'tp-success' }, message) : null,
      items.length === 0
        ? h(Empty, { text: '暂无 Web 测试套件', hint: '新建套件并勾选需要批量执行的自动化用例。' })
        : filtered.length === 0
          ? h(Empty, { text: '暂无匹配的 Web 测试套件', hint: '请调整搜索词。' })
          : h(
              TableFrame,
              {
                className: 'tp-table',
                tableId: 'web-suites-list',
                columns: [
                  { label: '编号', width: '10%', align: 'left', compact: true, narrow: 'secondary' },
                  { label: '名称', width: '19%', align: 'left', narrow: 'primary' },
                  { label: '浏览器矩阵', width: '16%', align: 'left', narrow: 'hidden' },
                  { label: '用例数', width: '8%', align: 'right', compact: true, narrow: 'secondary' },
                  { label: '用例', width: '19%', align: 'left', narrow: 'hidden' },
                  { label: '更新时间', width: '13%', align: 'right', optional: true, compact: true, narrow: 'hidden' },
                  { label: '操作', width: '15%', align: 'center' },
                ],
              },
              h(
                'tbody',
                null,
                paged.items.map((item) =>
                  h(
                    'tr',
                    { key: item.id },
                    h('td', { className: 'tp-mono' }, item.id),
                    h('td', null, item.name),
                    h(
                      'td',
                      null,
                      h(
                        'div',
                        { className: 'tp-row tp-gap-1 tp-flex-wrap' },
                        (item.browsers && item.browsers.length > 0
                          ? item.browsers
                          : (['chromium'] as WebBrowserKind[])
                        ).map((b) =>
                          h('span', { key: b, className: 'tp-pill tp-pill-gray' }, WEB_BROWSER_LABELS[b] ?? b),
                        ),
                      ),
                    ),
                    h('td', { className: 'tp-mono' }, item.webScriptIds.length),
                    h(
                      'td',
                      null,
                      item.webScriptIds.length === 0
                        ? '—'
                        : h(
                            'div',
                            { className: 'tp-row tp-gap-1 tp-flex-wrap' },
                            item.webScriptIds
                              .slice(0, 3)
                              .map((sid) =>
                                h(EntityRef, { key: sid, id: sid, name: scriptById.get(sid)?.name ?? sid }),
                              ),
                            item.webScriptIds.length > 3
                              ? h('span', { className: 'tp-hint' }, `等 ${item.webScriptIds.length} 个`)
                              : null,
                          ),
                    ),
                    h('td', { className: 'tp-mono' }, nowText(item.updatedAt)),
                    h(
                      'td',
                      { className: 'tp-table-actions' },
                      h(RowActions, {
                        direct: [
                          {
                            label: '批量执行',
                            disabled: busy,
                            onClick: () => openRunModal(item),
                          },
                          { label: '编辑', onClick: () => startEdit(item) },
                        ],
                        overflow: [
                          {
                            label: '删除',
                            danger: true,
                            disabled: busy,
                            onClick: () => {
                              void removeSuite(item)
                            },
                          },
                        ],
                      }),
                    ),
                  ),
                ),
              ),
            ),
      h(Pager, { page: paged.page, total: filtered.length, onPage: paged.setPage }),
      open
        ? h(
            Drawer,
            {
              title: editingId ? `编辑 ${editingId}` : '新建 Web 测试套件',
              onClose: closeForm,
              footer: h(
                'div',
                { className: 'tp-drawer-foot-split' },
                h('span', { className: 'tp-hint' }, `已选 ${selected.length} 个用例`),
                h(
                  'div',
                  { className: 'tp-drawer-foot-group' },
                  h('button', { type: 'button', className: 'tp-btn', onClick: closeForm }, '取消'),
                  h(
                    'button',
                    { type: 'submit', form: 'tp-websuite-form', className: 'tp-btn tp-btn-primary', disabled: busy },
                    busy ? '保存中…' : editingId ? '保存修改' : '保存',
                  ),
                ),
              ),
            },
            h(
              'form',
              { id: 'tp-websuite-form', noValidate: true, onSubmit: submit },
              h(
                Field,
                { label: '名称' },
                h('input', {
                  value: name,
                  onChange: (e: React.ChangeEvent<HTMLInputElement>) => setName(e.target.value),
                  className: 'tp-input' + (formErrs.name ? ' tp-input-err' : ''),
                }),
                formErrs.name ? h('div', { className: 'tp-field-err' }, formErrs.name) : null,
              ),
              h(
                Field,
                { label: '说明' },
                h('textarea', {
                  value: description,
                  onChange: (e: React.ChangeEvent<HTMLTextAreaElement>) => setDescription(e.target.value),
                  className: 'tp-textarea',
                  rows: 3,
                }),
              ),
              h(
                Field,
                { label: '浏览器兼容性矩阵（至少选 1 项）' },
                h(
                  'div',
                  { className: 'tp-row tp-gap-3 tp-flex-wrap' },
                  (['chromium', 'firefox', 'webkit'] as WebBrowserKind[]).map((b) =>
                    h(
                      'label',
                      { key: b, className: 'tp-check' },
                      h('input', {
                        type: 'checkbox',
                        checked: browsers.includes(b),
                        onChange: () => toggleBrowser(b),
                      }),
                      WEB_BROWSER_LABELS[b],
                    ),
                  ),
                ),
                h(
                  'div',
                  { className: 'tp-hint' },
                  '多选时将按浏览器 × 用例矩阵依次执行；使用 Firefox/WebKit 需本机已执行 npx playwright install。',
                ),
              ),
              h(
                Field,
                { label: '选择用例（按顺序执行）' },
                scriptItems.length === 0
                  ? h('p', { className: 'tp-hint' }, '还没有 Web 自动化用例，请先到「自动化用例」新建。')
                  : h(
                      'div',
                      { className: 'tp-check-list' },
                      scriptItems.map((script) =>
                        h(
                          'label',
                          { key: script.id, className: 'tp-check-item' },
                          h('input', {
                            type: 'checkbox',
                            checked: selected.includes(script.id),
                            onChange: () => toggleScript(script.id),
                          }),
                          h('span', null, `${script.id} · ${script.name}`),
                        ),
                      ),
                    ),
                formErrs.selected ? h('div', { className: 'tp-field-err' }, formErrs.selected) : null,
              ),
            ),
          )
        : null,
      runModalSuite
        ? h(
            Modal,
            {
              title: `执行套件 · ${runModalSuite.name}`,
              description: `${runModalSuite.id} · 配置回放模式、证据档位、并发与参数矩阵`,
              onClose: () => {
                if (!busy) setRunModalSuite(null)
              },
              footer: h(
                React.Fragment,
                null,
                h('button', { type: 'button', className: 'tp-btn', disabled: busy, onClick: () => setRunModalSuite(null) }, '取消'),
                h(
                  'button',
                  {
                    type: 'button',
                    className: 'tp-btn tp-btn-primary',
                    disabled: busy,
                    'data-testid': 'w6-start-suite-run',
                    onClick: () => {
                      void submitRunModal()
                    },
                  },
                  busy ? '启动中…' : '开始执行',
                ),
              ),
            },
            h(
              'div',
              { className: 'tp-stack' },
              h(
                'div',
                { className: 'tp-surface-box tp-flex-between tp-flex-wrap tp-gap-2', 'data-testid': 'w6-estimated-summary' },
                h(
                  'strong',
                  null,
                  `预计执行 ${runModalSuite.webScriptIds.length * runBrowsers.length * parsedDataSetsCount()} 项`,
                ),
                h(
                  'span',
                  { className: 'tp-hint' },
                  `${runModalSuite.webScriptIds.length} 条用例 × ${runBrowsers.length} 种浏览器配置 × ${parsedDataSetsCount()} 组数据 · 并发 ${runConcurrency}`,
                ),
              ),
              h(Seg, {
                value: runTab,
                items: [
                  { value: 'basic', label: '基本设置' },
                  { value: 'browser', label: '浏览器与并发' },
                  { value: 'data', label: '数据与参数' },
                ],
                onChange: (v: string) => setRunTab(v as 'basic' | 'browser' | 'data'),
              }),
              runTab === 'basic'
                ? h(
                    'div',
                    { className: 'tp-stack' },
                    h(Field, { label: '批次名称' }, h('input', { className: 'tp-input', value: runBatchName, onChange: (e: React.ChangeEvent<HTMLInputElement>) => setRunBatchName(e.target.value) })),
                    h(
                      Field,
                      { label: '执行环境' },
                      h(
                        Select,
                        { className: 'tp-select', value: runEnv, onChange: (e: React.ChangeEvent<HTMLSelectElement>) => setRunEnv(e.target.value) },
                        ...envItems.map((env) => h('option', { key: env.id, value: env.id }, `${env.id} · ${env.name}`)),
                      ),
                    ),
                    h(
                      Field,
                      { label: '回放模式' },
                      h(
                        'div',
                        { className: 'tp-web-mode-grid' },
                        h(
                          'button',
                          {
                            type: 'button',
                            className: runReplayMode === 'script' ? 'tp-web-mode-card active' : 'tp-web-mode-card',
                            onClick: () => setRunReplayMode('script'),
                          },
                          h('strong', null, '脚本回放'),
                          h('span', { className: 'tp-hint' }, '按已保存的脚本稳定执行'),
                        ),
                        h(
                          'button',
                          {
                            type: 'button',
                            className: runReplayMode === 'ai' ? 'tp-web-mode-card active' : 'tp-web-mode-card',
                            onClick: () => setRunReplayMode('ai'),
                          },
                          h('strong', null, 'AI 回放'),
                          h('span', { className: 'tp-hint' }, '由真实模型读取最新 DOM 动态执行'),
                        ),
                      ),
                    ),
                    h(
                      Field,
                      { label: '回放证据' },
                      h(
                        Select,
                        { className: 'tp-select', value: runEvidence, onChange: (e: React.ChangeEvent<HTMLSelectElement>) => setRunEvidence(e.target.value as 'standard' | 'minimal' | 'none') },
                        h('option', { value: 'standard' }, '标准：每步前后双截图、录屏与失败 Trace'),
                        h('option', { value: 'minimal' }, '精简：仅最终/失败截图与 Trace'),
                        h('option', { value: 'none' }, '仅结果：不留存截图与录屏'),
                      ),
                    ),
                    h(
                      Field,
                      { label: '浏览器模式' },
                      h(Seg, {
                        value: runHeadless ? 'headless' : 'headed',
                        items: [
                          { value: 'headless', label: '无头模式' },
                          { value: 'headed', label: '有界面模式' },
                        ],
                        onChange: (v: string) => setRunHeadless(v === 'headless'),
                      }),
                    ),
                    h(
                      Field,
                      { label: '可复用登录状态' },
                      h(
                        Select,
                        { className: 'tp-select', value: runLoginStateId, onChange: (e: React.ChangeEvent<HTMLSelectElement>) => setRunLoginStateId(e.target.value) },
                        h('option', { value: '' }, '沿用各用例自身配置'),
                        ...loginStates.map((st) => h('option', { key: st.id, value: st.id }, `${st.id} · ${st.name}`)),
                      ),
                    ),
                  )
                : null,
              runTab === 'browser'
                ? h(
                    'div',
                    { className: 'tp-stack' },
                    h(
                      Field,
                      { label: '目标浏览器矩阵' },
                      h(
                        'div',
                        { className: 'tp-row tp-gap-3 tp-flex-wrap' },
                        (['chromium', 'firefox', 'webkit'] as WebBrowserKind[]).map((b) =>
                          h(
                            'label',
                            { key: b, className: 'tp-check' },
                            h('input', {
                              type: 'checkbox',
                              checked: runBrowsers.includes(b),
                              onChange: () =>
                                setRunBrowsers((prev) =>
                                  prev.includes(b) ? (prev.length > 1 ? prev.filter((x) => x !== b) : prev) : [...prev, b],
                                ),
                            }),
                            WEB_BROWSER_LABELS[b],
                          ),
                        ),
                      ),
                    ),
                    h(
                      Field,
                      { label: '并发数（1–4）' },
                      h('input', {
                        type: 'number',
                        className: 'tp-input',
                        min: 1,
                        max: 4,
                        value: String(runConcurrency),
                        onChange: (e: React.ChangeEvent<HTMLInputElement>) =>
                          setRunConcurrency(Math.min(4, Math.max(1, Number(e.target.value) || 1))),
                      }),
                    ),
                  )
                : null,
              runTab === 'data'
                ? h(
                    Field,
                    { label: '数据参数数组（JSON）' },
                    h('textarea', {
                      className: 'tp-textarea tp-mono',
                      rows: 5,
                      value: runDataJson,
                      onChange: (e: React.ChangeEvent<HTMLTextAreaElement>) => setRunDataJson(e.target.value),
                      placeholder: '[{"keyword":"手机"},{"keyword":"耳机"}]',
                    }),
                    h('div', { className: 'tp-hint' }, '每项作为一组环境变量覆盖注入脚本，预计执行项自动乘以数组长度。'),
                  )
                : null,
            ),
          )
        : null,
      liveBatchId
        ? h(
            Drawer,
            {
              title: `套件实时执行预览 · ${liveData?.batch?.batchName || liveBatchId}`,
              subtitle: liveData?.batch
                ? `状态 ${liveData.batch.status} · 已完成 ${liveData.batch.counts.passed + liveData.batch.counts.failed}/${liveData.batch.counts.total} · 通过 ${liveData.batch.counts.passed} · 失败 ${liveData.batch.counts.failed} · 并发 ${liveData.batch.concurrency ?? 1}`
                : '轮询中…',
              wide: true,
              onClose: () => setLiveBatchId(null),
              footer: h(
                'div',
                { className: 'tp-drawer-foot-group' },
                h('button', { type: 'button', className: 'tp-btn', onClick: () => navigateWorkbench('web', 'report') }, '前往测试报告'),
                h('button', { type: 'button', className: 'tp-btn', onClick: () => setLiveBatchId(null) }, '关闭'),
              ),
            },
            h(
              'div',
              { className: 'tp-web-live-grid', 'data-testid': 'w6-live-preview' },
              h(
                'div',
                { className: 'tp-web-step-list' },
                (liveData?.items ?? []).length === 0
                  ? h(Empty, { text: '正在启动执行队列…' })
                  : (liveData?.items ?? []).map((entry) =>
                      h(
                        'button',
                        {
                          key: entry.runId,
                          type: 'button',
                          className: liveSelectedRunId === entry.runId ? 'tp-web-step-item active' : 'tp-web-step-item',
                          onClick: () => setLiveSelectedRunId(entry.runId),
                        },
                        h(
                          'div',
                          { className: 'tp-flex-between tp-gap-2' },
                          h('span', { className: 'tp-mono tp-text-sm' }, entry.runId),
                          h(Badge, { status: entry.status }),
                        ),
                        h('div', { className: 'tp-hint' }, `${entry.browser} · ${entry.replayMode === 'ai' ? 'AI 回放' : '脚本回放'}${entry.dataRow ? ` · ${entry.dataRow.name}` : ''}`),
                        entry.currentStepName ? h('div', { className: 'tp-text-sm' }, `当前：${entry.currentStepName}`) : null,
                      ),
                    ),
              ),
              (() => {
                const active = (liveData?.items ?? []).find((x) => x.runId === liveSelectedRunId) ?? liveData?.items?.[0]
                if (!active) return h(Empty, { text: '等待首条子用例产出实时画面…' })
                const shotUrl =
                  active.previewArtifact && artifactToken
                    ? `/tp/api/artifacts/${encodeURIComponent(active.runId)}/${active.previewArtifact
                        .split('/')
                        .map(encodeURIComponent)
                        .join('/')}?token=${encodeURIComponent(artifactToken)}&workspaceId=${encodeURIComponent(kit.activeWorkspaceId())}`
                    : ''
                return h(
                  'div',
                  { className: 'tp-panel tp-p-3 tp-stack' },
                  h(
                    'div',
                    { className: 'tp-flex-between tp-flex-wrap tp-gap-2' },
                    h('strong', null, `${active.runId} · ${active.target}`),
                    h(Badge, { status: active.status }),
                  ),
                  shotUrl
                    ? h('img', {
                        className: 'tp-web-shot-img',
                        style: { maxHeight: 380 },
                        src: shotUrl,
                        alt: `${active.runId} 实时画面`,
                      })
                    : h(Empty, { text: '尚无实时截图帧，执行步骤完成后自动更新。' }),
                  h('div', { className: 'tp-hint' }, `已执行 ${active.stepCount} 步 · ${active.currentStepName || '等待下一步'}`),
                  active.error ? h(ErrorBanner, { error: active.error }) : null,
                )
              })(),
            ),
          )
        : null,
    )
  }

  return { WebFlowsPage, WebSuitesPage }
}
