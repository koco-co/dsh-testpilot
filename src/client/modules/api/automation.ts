/**
 * 接口自动化编排资产视图：业务流程、测试夹具、测试套件与执行计划。
 */
import type React from 'react'
import type { ClientKit } from '../../kit.js'
import type { ApiItem, SuiteItem, FixtureItem, PlanItem } from './types.js'
import { emptyStepDraft, stepDraftOf, stepDraftPayload, WAIT_MAX_MS, type StepDraft, type ScenarioRecord } from '../scenario.js'

export function createAutomationSection(kit: ClientKit) {
  const {
    React,
    h,
    useState,
    call,
    qaConfirm,
    useLoad,
    nowText,
    Badge,
    QaSelect,
    QaTableFrame,
    QaNavButton,
    QaQuickLinks,
    ErrorBanner,
    Drawer,
    Empty,
    Field,
  } = kit

  function BusinessFlowsPage(): JSX.Element {
    const list = useLoad<{ items: ScenarioRecord[] }>(() => call('/qa/api/scenarios'), [])
    const items = list.data?.items ?? []
    return h(
      'div',
      { className: 'qa-stack' },
      h(ErrorBanner, { error: list.error }),
      h(QaQuickLinks, {
        hint: '业务流程由节点流派生：在「测试用例」页新建节点流后自动出现在这里。',
        links: [{ label: '去测试用例', moduleId: 'api', pageId: 'cases' }],
      }),
      h(
        'div',
        { className: 'qa-panel' },
        h(
          'div',
          { className: 'qa-panel-head' },
          h('h3', null, `业务流程（${items.length}）`),
          h('span', { className: 'qa-hint' }, '由「测试用例」→「节点流」自动汇总，编辑请到节点流页面'),
        ),
        items.length === 0
          ? h(Empty, { text: '还没有业务流程', hint: '先在「测试用例」创建节点流（选择接口 + 断言），保存后会自动汇总到这里。', action: h(QaNavButton, { moduleId: 'api', pageId: 'cases', variant: 'primary' }, '新建节点流') })
          : h(
              QaTableFrame,
              {
                tableId: 'api-business-flows',
                className: 'qa-table',
                columns: [
                  { label: '编号', compact: true },
                  { label: '名称' },
                  { label: '步骤' },
                  { label: '状态', compact: true },
                  { label: '更新时间', optional: true },
                ],
              },
              h(
                'tbody',
                null,
                items.map((item) =>
                  h(
                    'tr',
                    { key: item.id },
                    h('td', { className: 'qa-mono' }, item.id),
                    h('td', null, item.name),
                    h('td', { className: 'qa-hint' }, item.steps.map((step) => step.name).join(' → ')),
                    h('td', null, h(Badge, { status: item.status })),
                    h('td', { className: 'qa-hint' }, nowText(item.updatedAt)),
                  ),
                ),
              ),
            ),
      ),
    )
  }

  function FixturesPage(): JSX.Element {
    const list = useLoad<{ items: FixtureItem[] }>(() => call('/qa/api/fixtures'), [])
    const apis = useLoad<{ items: ApiItem[] }>(() => call('/qa/api/interfaces'), [])
    const [open, setOpen] = useState(false)
    const [editing, setEditing] = useState<FixtureItem | null>(null)
    const [name, setName] = useState('')
    const [description, setDescription] = useState('')
    const [before, setBefore] = useState('')
    const [after, setAfter] = useState('')
    const [steps, setSteps] = useState<StepDraft[]>([])
    const [error, setError] = useState<string | null>(null)
    const [busy, setBusy] = useState(false)
    const items = list.data?.items ?? []
    const openCreate = (): void => {
      setEditing(null)
      setName('')
      setDescription('')
      setBefore('')
      setAfter('')
      setSteps([])
      setError(null)
      setOpen(true)
    }
    const openEdit = (item: FixtureItem): void => {
      setEditing(item)
      setName(item.name)
      setDescription(item.description)
      setBefore(item.before)
      setAfter(item.after)
      setSteps((item.steps ?? []).map((step) => stepDraftOf(step)))
      setError(null)
      setOpen(true)
    }
    const apiItems = apis.data?.items ?? []
    const updateStep = (index: number, patch: Partial<StepDraft>): void =>
      setSteps((prev) => prev.map((step, at) => (at === index ? { ...step, ...patch } : step)))
    const addStep = (): void => setSteps((prev) => (prev.length >= 15 ? prev : [...prev, emptyStepDraft()]))
    const removeStep = (index: number): void => setSteps((prev) => prev.filter((_, at) => at !== index))
    const moveStep = (index: number, offset: number): void =>
      setSteps((prev) => {
        const target = index + offset
        if (target < 0 || target >= prev.length) return prev
        const next = prev.slice()
        const tmp = next[index]
        next[index] = next[target]
        next[target] = tmp
        return next
      })
    const removeFixture = async (item: FixtureItem): Promise<void> => {
      const confirmed = await qaConfirm(`确定删除测试夹具「${item.name}」吗？删除后不可恢复。`, { title: '删除测试夹具' })
      if (!confirmed) return
      try {
        await call(`/qa/api/fixtures/${item.id}`, { method: 'DELETE' })
        await list.reload()
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err))
      }
    }
    const submit = async (event: React.FormEvent): Promise<void> => {
      event.preventDefault()
      for (let index = 0; index < steps.length; index += 1) {
        if (steps[index].kind === 'request' && !steps[index].interfaceId) {
          setError(`夹具第 ${index + 1} 步是调用接口，请选择接口。`)
          return
        }
      }
      setBusy(true)
      setError(null)
      try {
        const body = JSON.stringify({ name: name.trim(), description, before, after, steps: steps.map(stepDraftPayload) })
        if (editing) await call(`/qa/api/fixtures/${editing.id}`, { method: 'PATCH', body })
        else await call('/qa/api/fixtures', { method: 'POST', body })
        setOpen(false)
        await list.reload()
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err))
      } finally {
        setBusy(false)
      }
    }
    return h(
      'div',
      { className: 'qa-stack' },
      h(ErrorBanner, { error: list.error ?? error }),
      h(
        'div',
        { className: 'qa-toolbar' },
        h('div', { className: 'qa-toolbar-info' }, h('strong', null, `测试夹具（${items.length}）`), h('span', { className: 'qa-hint' }, '配置可执行夹具步骤；节点流绑定夹具后先跑夹具步骤再跑节点流步骤')),
        h('button', { className: 'qa-btn qa-btn-primary', onClick: openCreate }, '新建夹具'),
      ),
      items.length === 0
        ? h(Empty, { text: '还没有测试夹具。' })
        : h(
            QaTableFrame,
            {
              tableId: 'api-fixtures',
              className: 'qa-table',
              columns: [
                { label: '编号', compact: true },
                { label: '名称' },
                { label: '执行步骤' },
                { label: '前置步骤', optional: true },
                { label: '后置步骤', optional: true },
                { label: '操作' },
              ],
            },
            h(
              'tbody',
              null,
              items.map((item) =>
                h(
                  'tr',
                  { key: item.id },
                  h('td', { className: 'qa-mono' }, item.id),
                  h('td', null, item.name, h('div', { className: 'qa-hint' }, item.description)),
                  h('td', { className: 'qa-hint' }, `${(item.steps ?? []).length} 步`),
                  h('td', { className: 'qa-hint', style: { whiteSpace: 'pre-wrap' } }, item.before || '—'),
                  h('td', { className: 'qa-hint', style: { whiteSpace: 'pre-wrap' } }, item.after || '—'),
                  h('td', null, h('div', { className: 'qa-row', style: { gap: 6 } },
                    h('button', { className: 'qa-btn qa-btn-sm', onClick: () => openEdit(item) }, '编辑'),
                    h('button', { className: 'qa-btn qa-btn-sm qa-btn-danger', onClick: () => { void removeFixture(item) } }, '删除'),
                  )),
                ),
              ),
            ),
          ),
      open
        ? h(
            Drawer,
            { title: editing ? `编辑测试夹具 ${editing.id}` : '新建测试夹具', onClose: () => setOpen(false) },
            h(
              'form',
              { onSubmit: submit },
              h(Field, { label: '名称' }, h('input', { value: name, onChange: (e: React.ChangeEvent<HTMLInputElement>) => setName(e.target.value), required: true, className: 'qa-input' })),
              h(Field, { label: '说明' }, h('textarea', { value: description, onChange: (e: React.ChangeEvent<HTMLTextAreaElement>) => setDescription(e.target.value), rows: 2, className: 'qa-input' })),
              h(
                'div',
                { className: 'qa-stack', style: { marginBottom: 12 } },
                h('div', { className: 'qa-hint' }, `可执行夹具步骤（${steps.length}/15）：节点流选择该夹具后，会先按 N1、N2… 串行执行这些步骤。`),
                steps.length === 0
                  ? h('div', { className: 'qa-hint' }, '还没有可执行步骤（仍可作为说明型夹具）。')
                  : h(
                      'div',
                      { className: 'qa-stack' },
                      steps.map((step, index) =>
                        h(
                          'div',
                          { key: index, className: 'qa-step-editor' },
                          h(
                            'div',
                            { className: 'qa-step-editor-head' },
                            h('span', { className: 'qa-flow-node' }, `F${index + 1}`),
                            h(
                              QaSelect,
                              {
                                value: step.kind,
                                onChange: (event: React.ChangeEvent<HTMLSelectElement>) =>
                                  updateStep(index, { kind: event.target.value === 'wait' ? 'wait' : 'request' }),
                                'aria-label': `夹具第 ${index + 1} 步类型`,
                              },
                              h('option', { value: 'request' }, '调用接口'),
                              h('option', { value: 'wait' }, '等待'),
                            ),
                            h(
                              'div',
                              { className: 'qa-flow-actions' },
                              h('button', { type: 'button', className: 'qa-btn', disabled: index === 0, onClick: () => moveStep(index, -1) }, '上移'),
                              h('button', { type: 'button', className: 'qa-btn', disabled: index === steps.length - 1, onClick: () => moveStep(index, 1) }, '下移'),
                              h('button', { type: 'button', className: 'qa-btn', onClick: () => removeStep(index) }, '删除'),
                            ),
                          ),
                          step.kind === 'request'
                            ? h(
                                'div',
                                { className: 'qa-step-grid' },
                                h(
                                  Field,
                                  { label: '接口' },
                                  h(
                                    QaSelect,
                                    {
                                      value: step.interfaceId,
                                      onChange: (event: React.ChangeEvent<HTMLSelectElement>) => updateStep(index, { interfaceId: event.target.value }),
                                      'aria-label': `夹具第 ${index + 1} 步接口`,
                                      searchable: true,
                                    },
                                    h('option', { value: '' }, apiItems.length > 0 ? '选择接口…' : '还没有接口'),
                                    apiItems.map((api) => h('option', { key: api.id, value: api.id }, `${api.id} · ${api.method} ${api.path}`)),
                                  ),
                                ),
                                h(
                                  Field,
                                  { label: '步骤名（可空，留空自动）' },
                                  h('input', { value: step.name, maxLength: 120, onChange: (event: React.ChangeEvent<HTMLInputElement>) => updateStep(index, { name: event.target.value }), placeholder: '例如：前置 登录' }),
                                ),
                              )
                            : h(
                                Field,
                                { label: '等待毫秒（0–10000）' },
                                h('input', {
                                  type: 'number',
                                  min: 0,
                                  max: WAIT_MAX_MS,
                                  step: 100,
                                  value: step.waitMs,
                                  onChange: (event: React.ChangeEvent<HTMLInputElement>) => updateStep(index, { waitMs: event.target.value }),
                                  'aria-label': `夹具第 ${index + 1} 步等待毫秒`,
                                }),
                              ),
                        ),
                      ),
                    ),
                h(
                  'div',
                  { className: 'qa-row' },
                  h('button', { type: 'button', className: 'qa-btn', disabled: steps.length >= 15, onClick: addStep }, '添加夹具步骤'),
                ),
              ),
              h(Field, { label: '前置步骤（每行一条）' }, h('textarea', { value: before, onChange: (e: React.ChangeEvent<HTMLTextAreaElement>) => setBefore(e.target.value), rows: 4, className: 'qa-input' })),
              h(Field, { label: '后置步骤（每行一条）' }, h('textarea', { value: after, onChange: (e: React.ChangeEvent<HTMLTextAreaElement>) => setAfter(e.target.value), rows: 4, className: 'qa-input' })),
              h('div', { className: 'qa-form-actions' }, h('button', { className: 'qa-btn qa-btn-primary', disabled: busy }, busy ? '保存中…' : '保存')),
            ),
          )
        : null,
    )
  }

  function SuitesPage(): JSX.Element {
    const list = useLoad<{ items: SuiteItem[] }>(() => call('/qa/api/suites'), [])
    const scenarios = useLoad<{ items: ScenarioRecord[] }>(() => call('/qa/api/scenarios'), [])
    const webScripts = useLoad<{ items: Array<{ id: string; name: string }> }>(() => call('/qa/api/webscripts'), [])
    const appScripts = useLoad<{ items: Array<{ id: string; name: string }> }>(() => call('/qa/api/appscripts'), [])
    const environments = useLoad<{ items: Array<{ id: string; name: string; baseUrl: string }> }>(() => call('/qa/api/environments'), [])
    const [open, setOpen] = useState(false)
    const [editing, setEditing] = useState<SuiteItem | null>(null)
    const [name, setName] = useState('')
    const [description, setDescription] = useState('')
    const [picked, setPicked] = useState<string[]>([])
    const [pickedWeb, setPickedWeb] = useState<string[]>([])
    const [pickedApp, setPickedApp] = useState<string[]>([])
    const [runId, setRunId] = useState<string | null>(null)
    const [envId, setEnvId] = useState('')
    const [result, setResult] = useState<string | null>(null)
    const [error, setError] = useState<string | null>(null)
    const [busy, setBusy] = useState(false)
    const items = list.data?.items ?? []
    const scenarioItems = scenarios.data?.items ?? []
    const webScriptItems = webScripts.data?.items ?? []
    const appScriptItems = appScripts.data?.items ?? []
    const envItems = environments.data?.items ?? []
    const kindOf = (item: SuiteItem): 'scenario' | 'web' | 'app' => (item.kind === 'web' ? 'web' : item.kind === 'app' ? 'app' : 'scenario')
    const kindLabel = (kind: 'scenario' | 'web' | 'app'): string => (kind === 'web' ? 'Web 套件' : kind === 'app' ? 'APP 套件' : '节点流套件')
    const unitLabel = (kind: 'scenario' | 'web' | 'app'): string => (kind === 'web' ? '个 Web 用例' : kind === 'app' ? '个 APP 用例' : '个节点流')
    const drawerKindLabel = (): string => (editing ? kindLabel(kindOf(editing)) : kindLabel('scenario'))
    const contentOf = (item: SuiteItem): string => {
      const kind = kindOf(item)
      const ids = kind === 'web' ? item.webScriptIds : kind === 'app' ? item.appScriptIds : item.scenarioIds
      if (!ids || ids.length === 0) return '—'
      return ids
        .map((id) => {
          const found = kind === 'web' ? webScriptItems.find((entry) => entry.id === id) : kind === 'app' ? appScriptItems.find((entry) => entry.id === id) : scenarioItems.find((entry) => entry.id === id)
          return found && found.name ? id + ' · ' + found.name : id
        })
        .join('、')
    }
    const openCreate = (): void => {
      setEditing(null)
      setName('')
      setDescription('')
      setPicked([])
      setPickedWeb([])
      setPickedApp([])
      setError(null)
      setOpen(true)
    }
    const openEdit = (item: SuiteItem): void => {
      const kind = kindOf(item)
      setEditing(item)
      setName(item.name)
      setDescription(item.description)
      setPicked(kind === 'scenario' ? [...item.scenarioIds] : [])
      setPickedWeb(kind === 'web' ? [...item.webScriptIds] : [])
      setPickedApp(kind === 'app' ? [...item.appScriptIds] : [])
      setError(null)
      setOpen(true)
    }
    const submit = async (event: React.FormEvent): Promise<void> => {
      event.preventDefault()
      setBusy(true)
      setError(null)
      try {
        const kind = editing ? kindOf(editing) : 'scenario'
        const ids = kind === 'web' ? { webScriptIds: pickedWeb } : kind === 'app' ? { appScriptIds: pickedApp } : { scenarioIds: picked }
        const body = JSON.stringify({ name: name.trim(), description, kind, ...ids })
        if (editing) await call(`/qa/api/suites/${editing.id}`, { method: 'PATCH', body })
        else await call('/qa/api/suites', { method: 'POST', body })
        setOpen(false)
        await list.reload()
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err))
      } finally {
        setBusy(false)
      }
    }
    const runSuite = async (item: SuiteItem): Promise<void> => {
      const kind = kindOf(item)
      if (kind === 'app') {
        setError('APP 串行套件自动执行需接入 Appium 与真机/模拟器，当前版本支持在 APP 自动化模块维护套件与回归清单。')
        return
      }
      const environmentId = envId || envItems[0]?.id || ''
      if (!environmentId) {
        setError('先在「测试环境」创建一个环境再执行套件')
        return
      }
      setBusy(true)
      setError(null)
      setResult(null)
      try {
        const res: { results: Array<{ scenarioId: string; runId: string; status: string }> } = await call(`/qa/api/suites/${item.id}/run`, {
          method: 'POST',
          body: JSON.stringify({ environmentId }),
        })
        setRunId(null)
        setResult(`已执行 ${res.results.length} ${unitLabel(kind)}：${res.results.map((entry) => `${entry.runId}(${entry.status})`).join('、')}`)
        await list.reload()
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err))
      } finally {
        setBusy(false)
      }
    }
    return h(
      'div',
      { className: 'qa-stack' },
      h(ErrorBanner, { error: list.error ?? error }),
      h(
        'div',
        { className: 'qa-toolbar' },
        h('div', { className: 'qa-toolbar-info' }, h('strong', null, `测试套件（${items.length}）`), h('span', { className: 'qa-hint' }, '把节点流组合成回归套件，按顺序执行')),
        h(
          'div',
          { className: 'qa-toolbar-actions' },
          h(QaSelect, { className: 'qa-select', value: envId, onChange: (e: React.ChangeEvent<HTMLSelectElement>) => setEnvId(e.target.value), 'aria-label': '执行环境' },
            h('option', { value: '' }, envItems.length > 0 ? '选择执行环境' : '无可用环境'),
            ...envItems.map((env) => h('option', { key: env.id, value: env.id }, `${env.id} · ${env.name}`)),
          ),
          h('button', { className: 'qa-btn qa-btn-primary', onClick: openCreate }, '新建套件'),
        ),
      ),
      result ? h('div', { className: 'qa-success' }, result) : null,
      items.length === 0
        ? h(Empty, { text: '还没有测试套件：新建后选择节点流组合执行。' })
        : h(
            QaTableFrame,
            {
              tableId: 'api-suites',
              className: 'qa-table',
              columns: [
                { label: '编号', compact: true },
                { label: '名称' },
                { label: '类型', compact: true },
                { label: '内容' },
                { label: '操作' },
              ],
            },
            h(
              'tbody',
              null,
              items.map((item) =>
                h(
                  'tr',
                  { key: item.id },
                  h('td', { className: 'qa-mono' }, item.id),
                  h('td', null, item.name, h('div', { className: 'qa-hint' }, item.description)),
                  h('td', null, h('span', { className: 'qa-pill qa-pill-gray' }, kindLabel(kindOf(item)))),
                  h('td', { className: 'qa-hint' }, contentOf(item)),
                  h(
                    'td',
                    null,
                    h('button', { className: 'qa-btn qa-btn-sm', onClick: () => runSuite(item), disabled: busy || kindOf(item) === 'app', title: kindOf(item) === 'app' ? 'APP 串行套件自动执行需接入 Appium 与真机/模拟器' : undefined }, busy ? '执行中…' : '执行'),
                    ' ',
                    h('button', { className: 'qa-btn qa-btn-sm', onClick: () => openEdit(item) }, '编辑'),
                  ),
                ),
              ),
            ),
          ),
      open
        ? h(
            Drawer,
            { title: editing ? `编辑测试套件 ${editing.id}` : '新建测试套件', onClose: () => setOpen(false) },
            h(
              'form',
              { onSubmit: submit },
              h(Field, { label: '名称' }, h('input', { value: name, onChange: (e: React.ChangeEvent<HTMLInputElement>) => setName(e.target.value), required: true, className: 'qa-input' })),
              h(Field, { label: '说明' }, h('textarea', { value: description, onChange: (e: React.ChangeEvent<HTMLTextAreaElement>) => setDescription(e.target.value), rows: 2, className: 'qa-input' })),
              h(
                Field,
                { label: drawerKindLabel() + '（按勾选顺序执行）' },
                h(
                  'div',
                  { className: 'qa-check-list' },
                  ...(drawerKindLabel() === 'Web 套件'
                    ? webScriptItems.map((script) =>
                        h(
                          'label',
                          { key: script.id, className: 'qa-check-item' },
                          h('input', {
                            type: 'checkbox',
                            checked: pickedWeb.includes(script.id),
                            onChange: (e: React.ChangeEvent<HTMLInputElement>) =>
                              setPickedWeb((prev) => (e.target.checked ? [...prev, script.id] : prev.filter((id) => id !== script.id))),
                          }),
                          ' ' + script.id + ' · ' + script.name,
                        ),
                      )
                    : drawerKindLabel() === 'APP 套件'
                    ? appScriptItems.map((script) =>
                        h(
                          'label',
                          { key: script.id, className: 'qa-check-item' },
                          h('input', {
                            type: 'checkbox',
                            checked: pickedApp.includes(script.id),
                            onChange: (e: React.ChangeEvent<HTMLInputElement>) =>
                              setPickedApp((prev) => (e.target.checked ? [...prev, script.id] : prev.filter((id) => id !== script.id))),
                          }),
                          ' ' + script.id + ' · ' + script.name,
                        ),
                      )
                    : scenarioItems.map((scenario) =>
                    h(
                      'label',
                      { key: scenario.id, className: 'qa-check-item' },
                      h('input', {
                        type: 'checkbox',
                        checked: picked.includes(scenario.id),
                        onChange: (e: React.ChangeEvent<HTMLInputElement>) =>
                          setPicked((prev) => (e.target.checked ? [...prev, scenario.id] : prev.filter((id) => id !== scenario.id))),
                      }),
                      ` ${scenario.id} · ${scenario.name}`,
                    ),
                  )),
                  drawerKindLabel() === 'Web 套件' && webScriptItems.length === 0
                    ? h('span', { className: 'qa-hint' }, '还没有 Web 自动化用例，请先在「Web 自动化」创建。')
                    : drawerKindLabel() === 'APP 套件' && appScriptItems.length === 0
                    ? h('span', { className: 'qa-hint' }, '还没有 APP 自动化用例，请先在「APP 自动化」创建。')
                    : drawerKindLabel() === '节点流套件' && scenarioItems.length === 0
                    ? h('span', { className: 'qa-hint' }, '还没有节点流，请先在「测试用例」创建。')
                    : null,
                ),
              ),
              h('div', { className: 'qa-form-actions' }, h('button', { className: 'qa-btn qa-btn-primary', disabled: busy }, busy ? '保存中…' : '保存')),
            ),
          )
        : null,
    )
  }

  function PlansPage(): JSX.Element {
    const list = useLoad<{ items: PlanItem[] }>(() => call('/qa/api/plans'), [])
    const suites = useLoad<{ items: SuiteItem[] }>(() => call('/qa/api/suites'), [])
    const environments = useLoad<{ items: Array<{ id: string; name: string }> }>(() => call('/qa/api/environments'), [])
    const [open, setOpen] = useState(false)
    const [editing, setEditing] = useState<PlanItem | null>(null)
    const [name, setName] = useState('')
    const [suiteId, setSuiteId] = useState('')
    const [cron, setCron] = useState('0 9 * * 1-5')
    const [enabled, setEnabled] = useState(false)
    const [scheduleEnv, setScheduleEnv] = useState('')
    const [runEnv, setRunEnv] = useState('')
    const [errs, setErrs] = useState<Record<string, string>>({})
    const [message, setMessage] = useState<string | null>(null)
    const [error, setError] = useState<string | null>(null)
    const [busy, setBusy] = useState(false)
    const items = list.data?.items ?? []
    const suiteItems = suites.data?.items ?? []
    const envItems = environments.data?.items ?? []
    const kindOf = (suite: SuiteItem | undefined): 'scenario' | 'web' | 'app' => (suite?.kind === 'web' ? 'web' : suite?.kind === 'app' ? 'app' : 'scenario')
    const kindLabel = (kind: 'scenario' | 'web' | 'app'): string => (kind === 'web' ? 'Web 套件' : kind === 'app' ? 'APP 套件' : '节点流套件')
    const unitLabel = (kind: 'scenario' | 'web' | 'app'): string => (kind === 'web' ? '个 Web 用例' : kind === 'app' ? '个 APP 用例' : '个节点流')
    const resetForm = (): void => {
      setEditing(null)
      setName('')
      setSuiteId('')
      setCron('0 9 * * 1-5')
      setEnabled(false)
      setScheduleEnv('')
      setErrs({})
    }
    const openCreate = (): void => {
      resetForm()
      setOpen(true)
    }
    const openEdit = (item: PlanItem): void => {
      setEditing(item)
      setName(item.name)
      setSuiteId(item.suiteId ?? '')
      setCron(item.cron)
      setEnabled(item.enabled)
      setScheduleEnv(item.environmentId ?? '')
      setErrs({})
      setOpen(true)
    }
    const validate = (): boolean => {
      const next: Record<string, string> = {}
      if (!name.trim()) next.name = '请填写计划名称'
      if (!suiteId) next.suiteId = '请选择要执行的测试套件'
      if (enabled && !scheduleEnv) next.scheduleEnv = '启用定时执行前请选择执行环境'
      const cronText = cron.trim()
      const cronParts = cronText.length > 0 ? cronText.split(' ').filter((part) => part.length > 0) : []
      if (cronParts.length === 0) next.cron = '请填写 cron 执行时间'
      else if (cronParts.length !== 5) next.cron = 'cron 表达式需要 5 段（分 时 日 月 周）'
      setErrs(next)
      return Object.keys(next).length === 0
    }
    const submit = async (event: React.FormEvent): Promise<void> => {
      event.preventDefault()
      if (!validate()) return
      setBusy(true)
      setError(null)
      try {
        const body = JSON.stringify({ name: name.trim(), suiteId, environmentId: scheduleEnv || null, cron: cron.trim(), enabled })
        if (editing) await call('/qa/api/plans/' + editing.id, { method: 'PATCH', body })
        else await call('/qa/api/plans', { method: 'POST', body })
        setOpen(false)
        setMessage(editing ? '执行计划已更新' : '执行计划已创建')
        resetForm()
        await list.reload()
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err))
      } finally {
        setBusy(false)
      }
    }
    const runPlan = async (item: PlanItem): Promise<void> => {
      const environmentId = runEnv || item.environmentId || ''
      if (!environmentId) {
        setError('该计划未绑定执行环境：请先在工具栏选择执行环境，或编辑计划绑定环境')
        return
      }
      setBusy(true)
      setError(null)
      setMessage(null)
      try {
        const res: { results: Array<{ runId: string; status: string }> } = await call('/qa/api/plans/' + item.id + '/run', {
          method: 'POST',
          body: JSON.stringify({ environmentId }),
        })
        const suite = suiteItems.find((entry) => entry.id === item.suiteId)
        const unit = unitLabel(kindOf(suite))
        const env = envItems.find((entry) => entry.id === environmentId)
        const envLabel = env ? env.id + ' · ' + env.name : environmentId
        setMessage('已执行 ' + res.results.length + ' ' + unit + '（环境 ' + envLabel + '）：' + res.results.map((entry) => entry.runId + '(' + entry.status + ')').join('、'))
        await list.reload()
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err))
      } finally {
        setBusy(false)
      }
    }
    const toggle = async (item: PlanItem): Promise<void> => {
      setError(null)
      try {
        await call('/qa/api/plans/' + item.id, {
          method: 'PATCH',
          body: JSON.stringify({ enabled: !item.enabled, environmentId: item.environmentId ?? (runEnv || null) }),
        })
        await list.reload()
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err))
      }
    }
    const removePlan = async (item: PlanItem): Promise<void> => {
      const ok = await qaConfirm('删除执行计划「' + item.name + '」？删除后将不再按 cron 调度。', { title: '删除执行计划' })
      if (!ok) return
      setError(null)
      try {
        await call('/qa/api/plans/' + item.id, { method: 'DELETE' })
        setMessage('执行计划已删除')
        await list.reload()
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err))
      }
    }
    return h(
      'div',
      { className: 'qa-stack' },
      h(ErrorBanner, { error: list.error ?? error }),
      h(
        'div',
        { className: 'qa-toolbar' },
        h('div', { className: 'qa-toolbar-info' }, h('strong', null, '执行计划（' + items.length + '）'), h('span', { className: 'qa-hint' }, '绑定节点流套件或 Web 套件与执行环境后按 cron 定时执行（插件存活期间生效），也可立即执行；工具栏选择的环境优先于计划绑定环境')),
        h(
          'div',
          { className: 'qa-toolbar-actions' },
          h(QaSelect, { className: 'qa-select', value: runEnv, onChange: (e: React.ChangeEvent<HTMLSelectElement>) => setRunEnv(e.target.value), 'aria-label': '立即执行环境' },
            h('option', { value: '' }, envItems.length > 0 ? '选择执行环境' : '无可用环境'),
            ...envItems.map((env) => h('option', { key: env.id, value: env.id }, env.id + ' · ' + env.name)),
          ),
          h('button', { className: 'qa-btn qa-btn-primary', onClick: openCreate }, '新建计划'),
        ),
      ),
      message ? h('div', { className: 'qa-success' }, message) : null,
      items.length === 0
        ? h(Empty, { text: '还没有执行计划。启用后按 cron 定时执行，列表会显示下次执行时间。' })
        : h(
            QaTableFrame,
            {
              tableId: 'api-plans',
              className: 'qa-table',
              columns: [
                { label: '编号', compact: true },
                { label: '名称' },
                { label: '套件' },
                { label: '环境', compact: true },
                { label: '执行时间', optional: true },
                { label: '下次执行', optional: true },
                { label: '状态', compact: true },
                { label: '操作' },
              ],
            },
            h(
              'tbody',
              null,
              items.map((item) =>
                h(
                  'tr',
                  { key: item.id },
                  h('td', { className: 'qa-mono' }, item.id),
                  h('td', null, item.name),
                  h('td', { className: 'qa-mono' }, item.suiteId || '—'),
                  h('td', { className: 'qa-mono' }, item.environmentId || '—'),
                  h('td', { className: 'qa-mono' }, item.cron),
                  h('td', { className: 'qa-mono' }, item.nextRunAt ? nowText(item.nextRunAt) : '—'),
                  h('td', null,
                    item.enabled ? h('span', { className: 'qa-pill qa-pill-green' }, '已启用') : h('span', { className: 'qa-pill qa-pill-gray' }, '未启用'),
                    item.lastError ? h('div', { className: 'qa-hint', title: item.lastError }, '上次失败：' + item.lastError.slice(0, 60)) : null,
                  ),
                  h(
                    'td',
                    null,
                    h('button', { className: 'qa-btn qa-btn-sm', onClick: () => runPlan(item), disabled: busy }, '立即执行'),
                    ' ',
                    h('button', { className: 'qa-btn qa-btn-sm', onClick: () => toggle(item) }, item.enabled ? '停用' : '启用'),
                    ' ',
                    h('button', { className: 'qa-btn qa-btn-sm', onClick: () => openEdit(item) }, '编辑'),
                    ' ',
                    h('button', { className: 'qa-btn qa-btn-sm qa-btn-danger', onClick: () => removePlan(item) }, '删除'),
                  ),
                ),
              ),
            ),
          ),
      open
        ? h(
            Drawer,
            { title: editing ? '编辑执行计划 ' + editing.id : '新建执行计划', onClose: () => setOpen(false) },
            h(
              'form',
              { onSubmit: submit },
              h(Field, { label: '名称' },
                h('input', { value: name, onChange: (e: React.ChangeEvent<HTMLInputElement>) => setName(e.target.value), required: true, className: 'qa-input' + (errs.name ? ' qa-input-err' : '') }),
                errs.name ? h('div', { className: 'qa-field-err' }, errs.name) : null,
              ),
              h(Field, { label: '测试套件' },
                h(QaSelect, { value: suiteId, onChange: (e: React.ChangeEvent<HTMLSelectElement>) => setSuiteId(e.target.value), className: 'qa-select' },
                  h('option', { value: '' }, '选择测试套件'),
                  ...suiteItems.map((suite) => h('option', { key: suite.id, value: suite.id }, suite.id + ' · ' + suite.name + '（' + kindLabel(kindOf(suite)) + '）')),
                ),
                errs.suiteId ? h('div', { className: 'qa-field-err' }, errs.suiteId) : null,
              ),
              h(Field, { label: '执行环境（定时执行必选）' },
                h(QaSelect, { value: scheduleEnv, onChange: (e: React.ChangeEvent<HTMLSelectElement>) => setScheduleEnv(e.target.value), className: 'qa-select' },
                  h('option', { value: '' }, '选择执行环境'),
                  ...envItems.map((env) => h('option', { key: env.id, value: env.id }, env.id + ' · ' + env.name)),
                ),
                errs.scheduleEnv ? h('div', { className: 'qa-field-err' }, errs.scheduleEnv) : null,
              ),
              h(Field, { label: '执行时间（5 段 cron，如 0 9 * * 1-5）' },
                h('input', { value: cron, onChange: (e: React.ChangeEvent<HTMLInputElement>) => setCron(e.target.value), className: 'qa-input' + (errs.cron ? ' qa-input-err' : '') }),
                errs.cron ? h('div', { className: 'qa-field-err' }, errs.cron) : null,
              ),
              h(Field, { label: '启用' }, h('input', { type: 'checkbox', checked: enabled, onChange: (e: React.ChangeEvent<HTMLInputElement>) => setEnabled(e.target.checked) })),
              h('div', { className: 'qa-form-actions' }, h('button', { className: 'qa-btn qa-btn-primary', disabled: busy }, busy ? '保存中…' : '保存')),
            ),
          )
        : null,
    )
  }


  return { BusinessFlowsPage, FixturesPage, SuitesPage, PlansPage }
}
