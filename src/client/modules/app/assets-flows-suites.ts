/** APP 自动化公共流程与串行套件页面（从 app/assets.ts 拆出，P2-1）。 */
import type React from 'react'
import type { ClientKit } from '../../kit.js'
import { copyText } from '../../ui/clipboard.js'
import { toErrorMessage } from '../../../shared/utils.js'
import { latestAppSuiteRuns, type AppSuiteBatchLike, type AppSuiteRunLike } from './suite-run-status.js'
import { appProfileOptionLabel, type AppProfileItem } from './profiles.js'
import { focusField, type AppFlowItem, type AppScriptItem, type DeviceItem, type SuiteItem } from './types.js'

export function createAppFlowsSuitesPages(kit: ClientKit) {
  const {
    h,
    useState,
    call,
    useLoad,
    useAutoRefresh,
    isRunActive,
    usePageMemory,
    confirmDialog,
    nowText,
    Button,
    Badge,
    RowActions,
    Select,
    Modal,
    PageHead,
    ErrorBanner,
    Drawer,
    DrawerSection,
    Empty,
    StatCard,
    EntityRef,
    FilterBar,
    TableFrame,
    Pager,
    usePaged,
    runStatusLabel,
  } = kit

  function AppFlowsPage(): JSX.Element {
    const list = useLoad<{ items: AppFlowItem[] }>(() => call('/tp/api/appflows'), [])
    const [formOpen, setFormOpen] = useState(false)
    const [editing, setEditing] = useState<string | null>(null)
    const [viewing, setViewing] = useState<AppFlowItem | null>(null)
    const [name, setName] = useState('')
    const [description, setDescription] = useState('')
    const [content, setContent] = useState('')
    const [busy, setBusy] = useState(false)
    const [error, setError] = useState<string | null>(null)
    const [nameError, setNameError] = useState('')
    const [query, setQuery] = usePageMemory('app-flows:query', '')
    const items = list.data?.items ?? []
    const kw = query.trim().toLowerCase()
    const filteredItems = items.filter(
      (item) => !kw || `${item.id} ${item.name} ${item.description ?? ''}`.toLowerCase().includes(kw),
    )
    const pagedItems = usePaged(filteredItems)
    const totalChars = items.reduce((sum, item) => sum + item.content.length, 0)

    const reset = (): void => {
      setEditing(null)
      setName('')
      setDescription('')
      setContent('')
      setNameError('')
    }

    const openCreate = (): void => {
      reset()
      setError(null)
      setFormOpen(true)
    }

    const startEdit = (item: AppFlowItem): void => {
      setEditing(item.id)
      setName(item.name)
      setDescription(item.description)
      setContent(item.content)
      setError(null)
      setNameError('')
      setFormOpen(true)
    }

    const save = async (event: React.FormEvent): Promise<void> => {
      event.preventDefault()
      setError(null)
      if (!name.trim()) {
        setNameError('请填写流程名称')
        focusField('tp-appflow-name')
        return
      }
      setBusy(true)
      try {
        const body = JSON.stringify({ name, description, content })
        if (editing) await call('/tp/api/appflows/' + editing, { method: 'PATCH', body })
        else await call('/tp/api/appflows', { method: 'POST', body })
        reset()
        setFormOpen(false)
        list.reload()
      } catch (cause) {
        setError(toErrorMessage(cause))
      } finally {
        setBusy(false)
      }
    }

    const remove = async (item: AppFlowItem): Promise<void> => {
      if (!(await confirmDialog(`删除 APP 公共流程「${item.name}」？`, { title: '删除公共流程' }))) return
      try {
        await call('/tp/api/appflows/' + item.id, { method: 'DELETE' })
        list.reload()
      } catch (cause) {
        setError(toErrorMessage(cause))
      }
    }

    return h(
      'div',
      { className: 'tp-stack' },
      h(ErrorBanner, { error: list.error ?? error }),
      h(PageHead, {
        moduleId: 'app',
        title: '公共流程',
        subtitle: '统一沉淀可复用的 APP 步骤片段，供用例与串行套件引用。',
        actions: h(
          'div',
          { className: 'tp-table-actions' },
          h(Button, { onClick: () => list.reload() }, '刷新'),
          h(Button, { variant: 'primary', onClick: openCreate }, '新建公共流程'),
        ),
      }),
      h(
        'div',
        { className: 'tp-kpis' },
        h(StatCard, { label: '公共流程', value: String(items.length) }),
        h(StatCard, { label: '内容字符', value: String(totalChars) }),
      ),
      h(
        'div',
        { className: 'tp-panel' },
        h(
          'div',
          { className: 'tp-panel-head' },
          h('h3', null, '公共流程列表'),
          h(
            'span',
            { className: 'tp-hint' },
            `${filteredItems.length}${filteredItems.length !== items.length ? `/${items.length}` : ''} 个流程`,
          ),
        ),
        h(
          FilterBar,
          { activeCount: query ? 1 : 0, onReset: () => setQuery('') },
          h('input', {
            className: 'tp-input tp-filter-search',

            value: query,
            onChange: (event: React.ChangeEvent<HTMLInputElement>) => setQuery(event.target.value),
            placeholder: '搜索公共流程编号、名称或说明…',
            'aria-label': '搜索 APP 公共流程',
          }),
        ),
        list.loading
          ? h(Empty, { text: '加载中…' })
          : items.length === 0
            ? h(Empty, {
                text: '暂无 APP 公共流程',
                hint: '将登录、加购、下单等可复用步骤沉淀为公共流程。',
                action: h(Button, { onClick: openCreate }, '新建公共流程'),
              })
            : filteredItems.length === 0
              ? h(Empty, { text: '暂无匹配的 APP 公共流程', hint: '请调整搜索词或筛选条件。' })
              : h(
                  TableFrame,
                  {
                    className: 'tp-table',
                    tableId: 'app-flows-list',
                    columns: [
                      { label: '编号', width: '11%', align: 'left', compact: true, narrow: 'secondary' },
                      { label: '名称', width: '24%', align: 'left', narrow: 'primary' },
                      { label: '说明', width: '24%', align: 'left', narrow: 'secondary' },
                      { label: '字符数', width: '10%', align: 'right', compact: true, narrow: 'hidden' },
                      {
                        label: '更新时间',
                        width: '15%',
                        align: 'right',
                        optional: true,
                        compact: true,
                        narrow: 'hidden',
                      },
                      { label: '操作', width: '16%', align: 'center' },
                    ],
                  },
                  h(
                    'tbody',
                    null,
                    pagedItems.items.map((item) =>
                      h(
                        'tr',
                        { key: item.id },
                        h('td', { className: 'tp-mono' }, item.id),
                        h(
                          'td',
                          { className: 'tp-ellipsis', title: item.name },
                          h(
                            'button',
                            { type: 'button', className: 'tp-row-title-btn', onClick: () => setViewing(item) },
                            item.name,
                          ),
                        ),
                        h('td', { className: 'tp-hint' }, item.description || '—'),
                        h('td', { className: 'tp-mono' }, String(item.content.length)),
                        h('td', { className: 'tp-hint' }, nowText(item.meta.updatedAt)),
                        h(
                          'td',
                          { className: 'tp-table-actions' },
                          h(RowActions, {
                            direct: [
                              { label: '查看', onClick: () => setViewing(item) },
                              { label: '编辑', onClick: () => startEdit(item) },
                            ],
                            overflow: [
                              {
                                label: '删除',
                                danger: true,
                                onClick: () => {
                                  void remove(item)
                                },
                              },
                            ],
                          }),
                        ),
                      ),
                    ),
                  ),
                ),
        h(Pager, { page: pagedItems.page, total: filteredItems.length, onPage: pagedItems.setPage }),
      ),
      formOpen
        ? h(
            Modal,
            {
              title: editing ? `编辑 ${editing}` : '新建 APP 公共流程',
              description: '用于沉淀可复用的移动端步骤片段，供用例与串行套件引用。',
              onClose: () => setFormOpen(false),
              footer: h(
                'div',
                { className: 'tp-row tp-flex-end tp-w-full tp-gap-2' },
                h(Button, { onClick: () => setFormOpen(false) }, '取消'),
                h(
                  Button,
                  {
                    variant: 'primary',
                    disabled: busy,
                    onClick: () => {
                      const form = document.getElementById('tp-appflow-form')
                      if (form instanceof HTMLFormElement) form.requestSubmit()
                    },
                  },
                  busy ? '保存中…' : editing ? '保存修改' : '创建流程',
                ),
              ),
            },
            h(
              'form',
              {
                id: 'tp-appflow-form',
                className: 'tp-form',
                noValidate: true,
                onSubmit: (event: React.FormEvent) => {
                  void save(event)
                },
              },
              h(
                'label',
                null,
                '名称',
                h('input', {
                  id: 'tp-appflow-name',
                  className: nameError ? 'tp-input-err' : undefined,
                  value: name,
                  onChange: (event: React.ChangeEvent<HTMLInputElement>) => {
                    setName(event.target.value)
                    if (nameError) setNameError('')
                  },
                  placeholder: '例如：登录并进入首页',
                }),
                nameError ? h('div', { className: 'tp-field-err' }, nameError) : null,
              ),
              h(
                'label',
                null,
                '说明（可选）',
                h('input', {
                  value: description,
                  onChange: (event: React.ChangeEvent<HTMLInputElement>) => setDescription(event.target.value),
                  placeholder: '这个流程覆盖什么操作',
                }),
              ),
              h(
                'label',
                null,
                '步骤内容',
                h('textarea', {
                  value: content,
                  rows: 10,
                  onChange: (event: React.ChangeEvent<HTMLTextAreaElement>) => setContent(event.target.value),
                  placeholder: '1. 打开 App\n2. 输入账号密码\n3. 点击登录\n4. 断言进入首页',
                }),
              ),
            ),
          )
        : null,
      viewing
        ? h(
            Drawer,
            {
              title: `${viewing.id} · ${viewing.name}`,
              subtitle: viewing.description || '公共流程步骤片段',
              wide: true,
              backdropDismiss: true,
              onClose: () => setViewing(null),
              footer: h(
                'div',
                { className: 'tp-drawer-foot-split' },
                h('span', { className: 'tp-hint tp-mono' }, viewing.id),
                h(
                  'div',
                  { className: 'tp-drawer-foot-group' },
                  h(Button, { onClick: () => setViewing(null) }, '关闭'),
                  h(
                    Button,
                    {
                      onClick: () => {
                        void copyText(viewing.content)
                      },
                    },
                    '复制内容',
                  ),
                  h(
                    Button,
                    {
                      variant: 'primary',
                      onClick: () => {
                        startEdit(viewing)
                        setViewing(null)
                      },
                    },
                    '编辑',
                  ),
                ),
              ),
            },
            h(
              DrawerSection,
              { title: '步骤内容' },
              h(
                'pre',
                {
                  className: 'tp-mono tp-pre-wrap tp-break-all tp-p-3 tp-m-0',
                  style: {
                    background: 'var(--tp-bg-layer-1)',
                    border: '0.5px solid var(--tp-border-2)',
                    borderRadius: 'var(--tp-radius-lg)',
                    maxHeight: 520,
                    overflow: 'auto',
                  },
                },
                viewing.content || '（空流程）',
              ),
            ),
          )
        : null,
    )
  }

  /** APP 串行套件（v1.14）：编排多个 APP 脚本资产，并展示最近一次真实运行状态。 */
  function AppSuitesPage(): JSX.Element {
    const suites = useLoad<{ items: SuiteItem[] }>(() => call('/tp/api/suites?kind=app'), [])
    const scripts = useLoad<{ items: AppScriptItem[] }>(() => call('/tp/api/appscripts'), [])
    const devices = useLoad<{ items: DeviceItem[] }>(() => call('/tp/api/devices'), [])
    const appProfiles = useLoad<{ items: AppProfileItem[] }>(() => call('/tp/api/app/profiles'), [])
    const runs = useLoad<{ items: AppSuiteRunLike[] }>(() => call('/tp/api/runs?kind=app&limit=100'), [])
    const batchRuns = useLoad<{ items: AppSuiteBatchLike[] }>(() => call('/tp/api/batch-runs'), [])
    const [formOpen, setFormOpen] = useState(false)
    const [editing, setEditing] = useState<string | null>(null)
    const [viewing, setViewing] = useState<SuiteItem | null>(null)
    const [runningSuite, setRunningSuite] = useState<SuiteItem | null>(null)
    const [suiteDeviceId, setSuiteDeviceId] = useState('')
    const [suiteAppiumUrl, setSuiteAppiumUrl] = useState('http://127.0.0.1:4723')
    const [suiteAppProfileId, setSuiteAppProfileId] = useState('')
    const [suiteRunBusy, setSuiteRunBusy] = useState(false)
    const [suiteResults, setSuiteResults] = useState<{
      suite: SuiteItem
      results: Array<{ scriptId: string; runId: string; status: string; error: string | null }>
    } | null>(null)
    const [name, setName] = useState('')
    const [description, setDescription] = useState('')
    const [selected, setSelected] = useState<string[]>([])
    const [busy, setBusy] = useState(false)
    const [error, setError] = useState<string | null>(null)
    const [nameError, setNameError] = useState('')
    const [scriptsError, setScriptsError] = useState('')
    const [query, setQuery] = usePageMemory('app-suites:query', '')
    const items = suites.data?.items ?? []
    const scriptItems = scripts.data?.items ?? []
    const scriptById = new Map(scriptItems.map((s) => [s.id, s.name]))
    const latestBySuite = latestAppSuiteRuns(items, runs.data?.items ?? [], batchRuns.data?.items ?? [])
    const kw = query.trim().toLowerCase()
    const filteredItems = items.filter(
      (item) => !kw || `${item.id} ${item.name} ${item.description ?? ''}`.toLowerCase().includes(kw),
    )
    const pagedItems = usePaged(filteredItems)
    const referenced = new Set<string>()
    for (const suite of items) for (const scriptId of suite.appScriptIds) referenced.add(scriptId)
    useAutoRefresh(
      (runs.data?.items ?? []).some((run) => isRunActive(run.status)) ||
        (batchRuns.data?.items ?? []).some((batch) => isRunActive(batch.status)),
      () => {
        runs.reload()
        batchRuns.reload()
      },
      3000,
    )

    const reset = (): void => {
      setEditing(null)
      setName('')
      setDescription('')
      setSelected([])
      setNameError('')
      setScriptsError('')
    }

    const openCreate = (): void => {
      reset()
      setError(null)
      setFormOpen(true)
    }

    const openRunSuite = (item: SuiteItem): void => {
      const online = (devices.data?.items ?? []).find((d) => d.status === 'online' && d.serial)
      const nonProd = (appProfiles.data?.items ?? []).filter((p) => p.envTag !== 'prod')
      setSuiteDeviceId(online?.serial ?? '')
      setSuiteAppProfileId(nonProd.length === 1 ? nonProd[0].id : '')
      setError(null)
      setRunningSuite(item)
      appProfiles.reload()
    }

    const executeSuite = async (event: React.FormEvent): Promise<void> => {
      event.preventDefault()
      if (!runningSuite) return
      setSuiteRunBusy(true)
      setError(null)
      try {
        const res = (await call(`/tp/api/suites/${runningSuite.id}/run`, {
          method: 'POST',
          body: JSON.stringify({
            deviceId: suiteDeviceId.trim() || undefined,
            appiumUrl: suiteAppiumUrl.trim() || 'http://127.0.0.1:4723',
            ...(suiteAppProfileId ? { appProfileId: suiteAppProfileId } : {}),
          }),
        })) as NonNullable<typeof suiteResults>
        setRunningSuite(null)
        setSuiteResults(res)
        runs.reload()
        batchRuns.reload()
      } catch (err) {
        setError(toErrorMessage(err))
      } finally {
        setSuiteRunBusy(false)
      }
    }

    const retryFailedScript = async (scriptId: string): Promise<void> => {
      if (!suiteResults) return
      setSuiteRunBusy(true)
      try {
        const res = (await call(`/tp/api/appscripts/${scriptId}/run`, {
          method: 'POST',
          body: JSON.stringify({
            deviceId: suiteDeviceId.trim() || undefined,
            appiumUrl: suiteAppiumUrl.trim() || 'http://127.0.0.1:4723',
            ...(suiteAppProfileId ? { appProfileId: suiteAppProfileId } : {}),
          }),
        })) as { run: { id: string; status: string; error: string | null } }
        setSuiteResults({
          ...suiteResults,
          results: suiteResults.results.map((r) =>
            r.scriptId === scriptId ? { scriptId, runId: res.run.id, status: res.run.status, error: res.run.error } : r,
          ),
        })
        runs.reload()
        batchRuns.reload()
      } catch (err) {
        setError(toErrorMessage(err))
      } finally {
        setSuiteRunBusy(false)
      }
    }

    const startEdit = (item: SuiteItem): void => {
      setEditing(item.id)
      setName(item.name)
      setDescription(item.description)
      setSelected([...item.appScriptIds])
      setError(null)
      setNameError('')
      setScriptsError('')
      setFormOpen(true)
    }

    const toggle = (scriptId: string): void => {
      setSelected((current) => {
        const next = current.includes(scriptId) ? current.filter((id) => id !== scriptId) : [...current, scriptId]
        if (next.length > 0 && scriptsError) setScriptsError('')
        return next
      })
    }

    const save = async (event: React.FormEvent): Promise<void> => {
      event.preventDefault()
      setError(null)
      let hasErr = false
      if (!name.trim()) {
        setNameError('请填写套件名称')
        focusField('tp-appsuite-name')
        hasErr = true
      } else {
        setNameError('')
      }
      if (selected.length === 0) {
        setScriptsError('请至少选择一个 APP 脚本')
        hasErr = true
      } else {
        setScriptsError('')
      }
      if (hasErr) return
      setBusy(true)
      try {
        const body = JSON.stringify({ name, description, kind: 'app', appScriptIds: selected })
        if (editing) await call('/tp/api/suites/' + editing, { method: 'PATCH', body })
        else await call('/tp/api/suites', { method: 'POST', body })
        reset()
        setFormOpen(false)
        suites.reload()
      } catch (cause) {
        setError(toErrorMessage(cause))
      } finally {
        setBusy(false)
      }
    }

    const remove = async (item: SuiteItem): Promise<void> => {
      if (!(await confirmDialog(`删除串行套件「${item.name}」？`, { title: '删除 APP 串行套件' }))) return
      setBusy(true)
      setError(null)
      try {
        await call(`/tp/api/suites/${item.id}`, { method: 'DELETE' })
        suites.reload()
      } catch (cause) {
        setError(toErrorMessage(cause))
      } finally {
        setBusy(false)
      }
    }

    return h(
      'div',
      { className: 'tp-stack' },
      h(ErrorBanner, { error: suites.error ?? runs.error ?? batchRuns.error ?? error }),
      h(PageHead, {
        moduleId: 'app',
        title: '串行套件',
        subtitle: '按顺序编排多个 APP 脚本并支持通过 Appium 顺序执行。',
        actions: h(
          'div',
          { className: 'tp-table-actions' },
          h(
            Button,
            {
              onClick: () => {
                suites.reload()
                runs.reload()
                batchRuns.reload()
              },
            },
            '刷新',
          ),
          h(Button, { variant: 'primary', onClick: openCreate }, '新建套件'),
        ),
      }),
      h(
        'div',
        { className: 'tp-kpis' },
        h(StatCard, { label: '串行套件', value: String(items.length) }),
        h(StatCard, {
          label: '脚本引用',
          value: String(items.reduce((sum, item) => sum + item.appScriptIds.length, 0)),
        }),
        h(StatCard, { label: '已纳入脚本', value: String(referenced.size) }),
      ),
      h(
        'div',
        { className: 'tp-panel' },
        h(
          'div',
          { className: 'tp-panel-head' },
          h('h3', null, '套件'),
          h(
            'span',
            { className: 'tp-hint' },
            `${filteredItems.length}${filteredItems.length !== items.length ? `/${items.length}` : ''} 个套件`,
          ),
        ),
        h(
          FilterBar,
          { activeCount: query ? 1 : 0, onReset: () => setQuery('') },
          h('input', {
            className: 'tp-input tp-filter-search',

            value: query,
            onChange: (event: React.ChangeEvent<HTMLInputElement>) => setQuery(event.target.value),
            placeholder: '搜索套件编号、名称或说明…',
            'aria-label': '搜索 APP 串行套件',
          }),
        ),
        suites.loading
          ? h(Empty, { text: '加载中…' })
          : items.length === 0
            ? h(Empty, {
                text: '暂无 APP 串行套件',
                hint: '将多个 APP 自动化用例编排为串行执行批次。',
                action: h(Button, { variant: 'default', onClick: openCreate }, '新建套件'),
              })
            : filteredItems.length === 0
              ? h(Empty, { text: '暂无匹配的 APP 串行套件', hint: '请调整搜索词或筛选条件。' })
              : h(
                  TableFrame,
                  {
                    className: 'tp-table',
                    tableId: 'app-suites-list',
                    columns: [
                      { label: '编号', width: '11%', align: 'left', compact: true, narrow: 'secondary' },
                      { label: '名称', width: '20%', align: 'left', narrow: 'primary' },
                      { label: '脚本数', width: '8%', align: 'right', compact: true, narrow: 'secondary' },
                      { label: '脚本', width: '20%', align: 'left', narrow: 'hidden' },
                      { label: '状态', width: '10%', align: 'center', compact: true, narrow: 'badge' },
                      {
                        label: '更新时间',
                        width: '15%',
                        align: 'right',
                        optional: true,
                        compact: true,
                        narrow: 'hidden',
                      },
                      { label: '操作', width: '16%', align: 'center' },
                    ],
                  },
                  h(
                    'tbody',
                    null,
                    pagedItems.items.map((item) => {
                      const latest = latestBySuite.get(item.id)
                      return h(
                        'tr',
                        { key: item.id },
                        h('td', { className: 'tp-mono' }, item.id),
                        h(
                          'td',
                          { className: 'tp-ellipsis', title: item.name },
                          h(
                            'button',
                            { type: 'button', className: 'tp-row-title-btn', onClick: () => setViewing(item) },
                            item.name,
                          ),
                        ),
                        h('td', { className: 'tp-mono' }, String(item.appScriptIds.length)),
                        h(
                          'td',
                          null,
                          item.appScriptIds.length === 0
                            ? '—'
                            : h(
                                'div',
                                { className: 'tp-row tp-gap-1 tp-flex-wrap' },
                                item.appScriptIds
                                  .slice(0, 3)
                                  .map((sid) => h(EntityRef, { key: sid, id: sid, name: scriptById.get(sid) ?? sid })),
                                item.appScriptIds.length > 3
                                  ? h('span', { className: 'tp-hint' }, `等 ${item.appScriptIds.length} 个`)
                                  : null,
                              ),
                        ),
                        h(
                          'td',
                          { title: latest ? `${latest.id} · ${nowText(latest.at)}` : '尚无 APP 运行记录' },
                          latest ? h(Badge, { status: latest.status }) : h('span', { className: 'tp-hint' }, '未执行'),
                        ),
                        h('td', { className: 'tp-hint' }, nowText(item.updatedAt)),
                        h(
                          'td',
                          { className: 'tp-table-actions' },
                          h(RowActions, {
                            direct: [
                              {
                                label: '执行',
                                disabled: item.appScriptIds.length === 0,
                                title:
                                  item.appScriptIds.length === 0
                                    ? '该套件还没有 APP 脚本'
                                    : '串行执行套件中的 APP 脚本',
                                onClick: () => openRunSuite(item),
                              },
                              { label: '查看', onClick: () => setViewing(item) },
                            ],
                            overflow: [
                              { label: '编辑', onClick: () => startEdit(item) },
                              {
                                label: '删除',
                                danger: true,
                                disabled: busy,
                                onClick: () => {
                                  void remove(item)
                                },
                              },
                            ],
                          }),
                        ),
                      )
                    }),
                  ),
                ),
        h(Pager, { page: pagedItems.page, total: filteredItems.length, onPage: pagedItems.setPage }),
      ),
      formOpen
        ? h(
            Modal,
            {
              title: editing ? `编辑 ${editing}` : '新建 APP 串行套件',
              description: '选择要串行执行的脚本；保存后可执行整套并查看最近一次运行状态。',
              onClose: () => setFormOpen(false),
              footer: h(
                'div',
                { className: 'tp-row tp-flex-end tp-w-full tp-gap-2' },
                h(Button, { onClick: () => setFormOpen(false) }, '取消'),
                h(
                  Button,
                  {
                    variant: 'primary',
                    disabled: busy,
                    onClick: () => {
                      const form = document.getElementById('tp-appsuite-form')
                      if (form instanceof HTMLFormElement) form.requestSubmit()
                    },
                  },
                  busy ? '保存中…' : editing ? '保存修改' : '创建套件',
                ),
              ),
            },
            h(
              'form',
              {
                id: 'tp-appsuite-form',
                className: 'tp-form',
                noValidate: true,
                onSubmit: (event: React.FormEvent) => {
                  void save(event)
                },
              },
              h(
                'label',
                null,
                '名称',
                h('input', {
                  id: 'tp-appsuite-name',
                  className: nameError ? 'tp-input-err' : undefined,
                  value: name,
                  onChange: (event: React.ChangeEvent<HTMLInputElement>) => {
                    setName(event.target.value)
                    if (nameError) setNameError('')
                  },
                  placeholder: '例如：登录到下单单据回归',
                }),
                nameError ? h('div', { className: 'tp-field-err' }, nameError) : null,
              ),
              h(
                'label',
                null,
                '说明（可选）',
                h('input', {
                  value: description,
                  onChange: (event: React.ChangeEvent<HTMLInputElement>) => setDescription(event.target.value),
                  placeholder: '这个套件覆盖什么回归场景',
                }),
              ),
              h(
                'div',
                { className: 'tp-stack' },
                h('span', { className: 'tp-hint' }, `选择脚本（已选 ${selected.length} 个）`),
                scriptItems.length === 0
                  ? h('p', { className: 'tp-hint' }, '还没有 APP 脚本，先到「自动化用例」登记。')
                  : scriptItems.map((script) =>
                      h(
                        'label',
                        { key: script.id, className: 'tp-row tp-gap-2' },
                        h('input', {
                          type: 'checkbox',
                          checked: selected.includes(script.id),
                          onChange: () => toggle(script.id),
                        }),
                        h('span', null, `${script.id} · ${script.name}`),
                      ),
                    ),
                scriptsError ? h('div', { className: 'tp-field-err' }, scriptsError) : null,
              ),
            ),
          )
        : null,
      viewing
        ? h(
            Drawer,
            {
              title: `${viewing.id} · ${viewing.name}`,
              subtitle: `${viewing.appScriptIds.length} 个脚本 · ${latestBySuite.get(viewing.id) ? `最近运行：${runStatusLabel(latestBySuite.get(viewing.id)!.status)}` : '尚无运行记录'}`,
              backdropDismiss: true,
              onClose: () => setViewing(null),
              footer: h(
                'div',
                { className: 'tp-row tp-flex-end tp-w-full tp-gap-2' },
                h(Button, { onClick: () => setViewing(null) }, '关闭'),
                h(
                  Button,
                  {
                    variant: 'primary',
                    onClick: () => {
                      startEdit(viewing)
                      setViewing(null)
                    },
                  },
                  '编辑',
                ),
              ),
            },
            h(
              DrawerSection,
              { title: '脚本顺序' },
              viewing.appScriptIds.length === 0
                ? h('p', { className: 'tp-hint' }, '这个套件还没有脚本。')
                : h(
                    'div',
                    { className: 'tp-stack' },
                    viewing.appScriptIds.map((scriptId, index) => {
                      const script = scriptItems.find((item) => item.id === scriptId)
                      return h(
                        'div',
                        { key: scriptId, className: 'tp-kv' },
                        h('span', null, `${index + 1}. ${scriptId}`),
                        h('span', { className: 'tp-hint' }, script ? script.name : '脚本已删除'),
                      )
                    }),
                  ),
            ),
            h(
              'p',
              { className: 'tp-hint' },
              '执行套件需先启动 Appium 并准备在线设备；可从列表的「执行」发起，结果会回写最近状态与逐脚本明细。',
            ),
          )
        : null,
      runningSuite
        ? h(
            Modal,
            {
              title: `串行执行 ${runningSuite.id} · ${runningSuite.name}`,
              description: `将按顺序执行 ${runningSuite.appScriptIds.length} 个 APP 脚本（需先启动 Appium 与在线设备）。`,
              onClose: () => {
                if (!suiteRunBusy) setRunningSuite(null)
              },
              footer: h(
                'div',
                { className: 'tp-row tp-flex-end tp-w-full tp-gap-2' },
                h(Button, { disabled: suiteRunBusy, onClick: () => setRunningSuite(null) }, '取消'),
                h(
                  'button',
                  {
                    type: 'submit',
                    form: 'tp-appsuite-run-form',
                    className: 'tp-btn tp-btn-primary',
                    disabled: suiteRunBusy,
                  },
                  suiteRunBusy ? '串行执行中…' : '开始执行',
                ),
              ),
            },
            h(
              'form',
              {
                id: 'tp-appsuite-run-form',
                className: 'tp-form',
                noValidate: true,
                onSubmit: (event: React.FormEvent) => {
                  void executeSuite(event)
                },
              },
              error ? h(ErrorBanner, { error }) : null,
              h(
                'label',
                null,
                '目标设备序列号（可选）',
                h('input', {
                  value: suiteDeviceId,
                  onChange: (e: React.ChangeEvent<HTMLInputElement>) => setSuiteDeviceId(e.target.value),
                  placeholder: '例如 emulator-5554',
                }),
              ),
              h(
                'label',
                null,
                '被测应用档案（dev/test 非生产校验）',
                h(
                  Select,
                  {
                    value: suiteAppProfileId,
                    'aria-label': '选择套件被测应用档案',
                    onChange: (event: React.ChangeEvent<HTMLSelectElement>) => setSuiteAppProfileId(event.target.value),
                  },
                  h(
                    'option',
                    { value: '' },
                    (appProfiles.data?.items ?? []).length > 0 ? '自动匹配（仅唯一档案时可用）' : '暂无已登记应用档案',
                  ),
                  (appProfiles.data?.items ?? []).map((p) =>
                    h('option', { key: p.id, value: p.id }, appProfileOptionLabel(p)),
                  ),
                ),
              ),
              (appProfiles.data?.items ?? []).length === 0
                ? h(
                    'p',
                    { className: 'tp-hint tp-m-0' },
                    '尚未登记被测应用档案，请先前往「环境与模拟 → 被测应用档案」新建 dev/test 档案后再执行。',
                  )
                : null,
              h(
                'label',
                null,
                'Appium 服务地址',
                h('input', {
                  value: suiteAppiumUrl,
                  onChange: (e: React.ChangeEvent<HTMLInputElement>) => setSuiteAppiumUrl(e.target.value),
                  placeholder: 'http://127.0.0.1:4723',
                }),
              ),
            ),
          )
        : null,
      suiteResults
        ? h(
            Drawer,
            {
              title: `套件执行结果 · ${suiteResults.suite.id}`,
              subtitle: `共 ${suiteResults.results.length} 个脚本`,
              wide: true,
              backdropDismiss: true,
              onClose: () => setSuiteResults(null),
            },
            h(
              DrawerSection,
              { title: '逐脚本结果' },
              h(
                'div',
                { className: 'tp-stack' },
                suiteResults.results.map((r, idx) =>
                  h(
                    'div',
                    { key: r.scriptId, className: 'tp-kv' },
                    h('span', null, `${idx + 1}. ${r.scriptId} · ${r.runId}`),
                    h(
                      'div',
                      { className: 'tp-row tp-gap-2 tp-items-center' },
                      h(
                        'span',
                        { className: 'tp-badge ' + (r.status === 'passed' ? 'tp-badge-confirmed' : 'tp-badge-draft') },
                        r.status,
                      ),
                      r.status !== 'passed'
                        ? h(
                            Button,
                            {
                              size: 'sm',
                              disabled: suiteRunBusy,
                              onClick: () => {
                                void retryFailedScript(r.scriptId)
                              },
                            },
                            '重试',
                          )
                        : null,
                    ),
                  ),
                ),
              ),
            ),
          )
        : null,
    )
  }

  return { AppFlowsPage, AppSuitesPage }
}
