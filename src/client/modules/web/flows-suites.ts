/** Web 自动化：业务流程片段与测试套件页面。 */
import type React from 'react'
import type { ClientKit } from '../../kit.js'
import { copyText } from '../../ui/clipboard.js'
import { toErrorMessage } from '../../../shared/utils.js'
import { WEB_BROWSER_LABELS, type SuiteItem, type WebBrowserKind, type WebFlowItem, type WebScript } from './types.js'

export function createWebFlowsSuitesSection(kit: ClientKit) {
  const {
    h,
    useState,
    call,
    useLoad,
    usePageMemory,
    confirmDialog,
    nowText,
    Select,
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
  } = kit

  function WebFlowsPage(): JSX.Element {
    const list = useLoad<{ items: WebFlowItem[] }>(() => call('/tp/api/weflows'), [])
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
    const items = list.data?.items ?? []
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

    return h(
      'div',
      { className: 'tp-stack' },
      h(ErrorBanner, { error: list.error ?? error }),
      h(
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
    const items = list.data?.items ?? []
    const scriptItems = scripts.data?.items ?? []
    const scriptById = new Map(scriptItems.map((s) => [s.id, s]))
    const envItems = environments.data?.items ?? []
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
    const runSuite = async (item: SuiteItem): Promise<void> => {
      const environmentId = runEnv || envItems[0]?.id || ''
      if (!environmentId) {
        setError('先在「环境配置」创建一个环境再执行套件')
        return
      }
      setBusy(true)
      setError(null)
      setMessage(null)
      try {
        const res: { results: Array<{ scriptId: string; runId: string; status: string }> } = await call(
          `/tp/api/suites/${item.id}/run`,
          {
            method: 'POST',
            body: JSON.stringify({ environmentId }),
          },
        )
        setMessage(
          `已执行 ${res.results.length} 个 Web 用例：${res.results.map((entry) => `${entry.runId}(${entry.status})`).join('、')}`,
        )
        await list.reload()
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
                            onClick: () => {
                              void runSuite(item)
                            },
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
    )
  }

  return { WebFlowsPage, WebSuitesPage }
}
