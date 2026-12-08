/**
 * dsh-testpilot Web 自动化模块（概览、覆盖率、自动化用例、业务流程、测试套件与测试报告）。
 */
import type React from 'react'
import type { ClientKit } from '../kit.js'
import { isDefectModuleVisible } from '../workbench-config.js'

interface RunRecord {
  id: string
  kind: string
  status: string
  startedAt: string
  finishedAt?: string | null
  durationMs?: number | null
  error?: string | null
  environmentId?: string | null
  request: { method: string; url: string }
  meta?: { createdAt: string; updatedAt: string }
}

interface EnvItem {
  id: string
  name: string
  baseUrl: string
}

interface SuiteItem {
  id: string
  name: string
  description: string
  kind?: string
  caseIds: string[]
  webScriptIds: string[]
  appScriptIds: string[]
  envId: string | null
  updatedAt?: string
  meta?: { createdAt: string; updatedAt: string }
}

interface WebFlowItem {
  id: string
  name: string
  description: string
  content: string
  meta: { createdAt: string; updatedAt: string }
}

export function createWebModule(kit: ClientKit) {
  const {
    React,
    h,
    useState,
    useEffect,
    useCallback,
    call,
    useLoad,
    useAutoRefresh,
    useRunPolling,
    usePageAction,
    requestPageAction,
    navigateWorkbench,
    startTestModeAiTask,
    qaConfirm,
    downloadFile,
    nowText,
    formatMs,
    runStatusLabel,
    statusMeta,
    isRunActive,
    dayKey,
    buildWeekTrend,
    Badge,
    QaButton,
    QaSelect,
    QaSeg,
    QaModal,
    QaInfoTip,
    QaNavButton,
    QaQuickLinks,
    QuickStartGrid,
    PageHead,
    ErrorBanner,
    Drawer,
    DrawerSection,
    Kv,
    Empty,
    Field,
    StatCard,
    RunCancelButton,
    RunTrendPanel,
    ResultDonutPanel,
    RunDrawer,
    AnalysisSection,
    DefectSection,
    ReportExportSection,
    buildWebScriptAiTask,
  } = kit

  /* ---------- Web 自动化（web:cases 自动化用例 / web:report 测试报告） ---------- */

  interface WebScript {
    id: string
    name: string
    description: string
    source: string
    headless: boolean
    lastRunId: string | null
    sourceCaseId?: string | null
    createdBy?: 'human' | 'ai'
    createdAt: string
    updatedAt: string
  }

  interface WebRunStep {
    index: number
    nodeId: string
    name: string
    status: string
    ms: number
    error: string | null
    assertions?: Array<{ status?: string; passed?: boolean }>
  }

  /** 执行接口的 result（host：{status,steps,error,artifacts,durationMs,browser}）。 */
  interface WebExecuteResult {
    status: string
    steps: Array<{ name: string; status: string; ms: number; error: string | null }>
    error: string | null
    artifacts: string[]
    durationMs: number
    browser: string
  }

  type WebRun = RunRecord & { steps: WebRunStep[]; artifacts: string[]; sourceCaseId?: string | null }

  const WEB_DEFAULT_BASE_URL = 'http://127.0.0.1:4173'
  /** 「插入示例」填充的契约示例：与 host 执行器支持的 page/step/assert 约定一致。 */
  const WEB_DEFAULT_SOURCE = [
    'export default async function ({ page, baseUrl, step, assert }) {',
    "  await step('打开首页', async () => { await page.goto(baseUrl + '/') })",
    "  await step('检查标题', async () => { assert((await page.title()).includes('MuSen'), '标题应包含 MuSen') })",
    '}',
  ].join('\n')



  const webStatusText = (status: string | null | undefined): string => (status ? runStatusLabel(status) : '未执行')

  const webRunMs = (run: RunRecord): number | null => {
    if (!run.finishedAt) return null
    const ms = new Date(run.finishedAt).getTime() - new Date(run.startedAt).getTime()
    return Number.isFinite(ms) && ms >= 0 ? ms : null
  }

  const webRunDuration = (run: RunRecord): string => {
    const ms = webRunMs(run)
    return ms === null ? '—' : formatMs(ms)
  }

  /** web 运行没有接口名，用 request.url（web://WEB-###）反查脚本名。 */
  const webRunScriptId = (run: RunRecord): string => (run.request?.url ?? '').replace(/^web:\/\//, '')

  const webRunScriptName = (run: RunRecord, scripts: WebScript[]): string => {
    const scriptId = webRunScriptId(run)
    const script = scripts.find((item) => item.id === scriptId)
    return script ? script.name : scriptId || run.id
  }

  /** 证据 URL：<img>/下载链接无法带 x-qa-token，必须把本机令牌拼到 query。 */
  const webArtifactUrl = (runId: string, path: string, token: string): string => {
    const encoded = path
      .split('/')
      .filter((part) => part.length > 0)
      .map((part) => encodeURIComponent(part))
      .join('/')
    return `/qa/api/artifacts/${encodeURIComponent(runId)}/${encoded}?token=${encodeURIComponent(token)}&workspaceId=${encodeURIComponent(kit.activeWorkspaceId())}`
  }

  /** 拉取一次 bootstrap 令牌，供截图 / trace 链接使用（call 内部已缓存）。 */
  function useArtifactToken(): string {
    const [token, setToken] = useState('')
    useEffect(() => {
      let alive = true
      call('/qa/api/bootstrap')
        .then((data) => {
          if (alive && data?.token) setToken(String(data.token))
        })
        .catch(() => undefined)
      return () => {
        alive = false
      }
    }, [])
    return token
  }

  const isImageArtifact = (path: string): boolean => /\.(png|jpe?g|webp|gif)$/i.test(path)
  const artifactFileName = (path: string): string => path.split('/').filter((part) => part.length > 0).pop() ?? path
  const artifactCaption = (path: string): string => {
    const name = artifactFileName(path)
    if (name === 'final.png') return '最终截图 final.png'
    if (name === 'failure.png') return '失败截图 failure.png'
    return name
  }

  /** 证据区：截图内联 <img>、trace.zip 等文件给下载链接；token 放 query。 */
  function WebEvidence(props: { runId: string; artifacts: string[]; token: string }): JSX.Element {
    const artifacts = props.artifacts ?? []
    if (artifacts.length === 0) return h(Empty, { text: '本次运行没有生成截图或 trace 证据。' })
    const images = artifacts.filter(isImageArtifact)
    const files = artifacts.filter((path) => !isImageArtifact(path))
    return h(
      'div',
      { className: 'qa-stack' },
      images.length > 0
        ? h(
            'div',
            { className: 'qa-evidence-grid' },
            images.map((path) =>
              h(
                'div',
                { key: path, className: 'qa-evidence-item' },
                h('img', {
                  className: 'qa-evidence-img',
                  src: webArtifactUrl(props.runId, path, props.token),
                  alt: artifactCaption(path),
                }),
                h(
                  'div',
                  { className: 'qa-evidence-caption' },
                  h('span', null, artifactCaption(path)),
                  h(
                    'a',
                    {
                      className: 'qa-link',
                      href: webArtifactUrl(props.runId, path, props.token),
                      target: '_blank',
                      rel: 'noreferrer',
                    },
                    '打开原图',
                  ),
                ),
              ),
            ),
          )
        : null,
      files.length > 0
        ? h(
            'div',
            { className: 'qa-row' },
            files.map((path) =>
              h(
                'a',
                {
                  key: path,
                  className: 'qa-btn',
                  href: webArtifactUrl(props.runId, path, props.token),
                  download: artifactFileName(path),
                },
                `下载 ${artifactFileName(path)}`,
              ),
            ),
          )
        : null,
      h(
        'div',
        { className: 'qa-hint' },
        '截图与 trace.zip 等证据由执行器生成；trace.zip 下载前已对 Authorization/Cookie/JWT 等凭据做脱敏处理，但仍可能含被测系统响应数据，请妥善保管。',
      ),
    )
  }

  function WebStepsTable(props: { steps: WebRunStep[] }): JSX.Element {
    if (props.steps.length === 0) return h(Empty, { text: '没有步骤记录。' })
    return h(
      'table',
      { className: 'qa-table' },
      h(
        'thead',
        null,
        h('tr', null, ['步骤', '名称', '状态', '耗时', '错误'].map((label) => h('th', { key: label }, label))),
      ),
      h(
        'tbody',
        null,
        props.steps.map((step) =>
          h(
            'tr',
            { key: `${step.index}-${step.nodeId}` },
            h('td', null, h('span', { className: 'qa-mono' }, step.nodeId ?? `N${step.index + 1}`)),
            h('td', null, step.name),
            h('td', null, h(Badge, { status: step.status })),
            h('td', null, h('span', { className: 'qa-mono' }, formatMs(step.ms))),
            h('td', { className: 'qa-break' }, step.error ?? '—'),
          ),
        ),
      ),
    )
  }

  /** 新建 / 查看 / 编辑脚本抽屉：表单字段与 host webScriptCreate/Patch 对齐。 */
  function WebScriptDrawer(props: {
    scriptId: string | null
    readOnly: boolean
    onClose: () => void
    onEdit: () => void
    onSaved: () => void
    onExecute: (script: WebScript) => void
  }): JSX.Element {
    const isCreate = props.scriptId === null
    const detail = useLoad<{ item: WebScript }>(
      () => (props.scriptId ? call(`/qa/api/webscripts/${props.scriptId}`) : Promise.resolve(null)),
      [props.scriptId],
    )
    const script = detail.data?.item ?? null
    const [name, setName] = useState('')
    const [description, setDescription] = useState('')
    const [headless, setHeadless] = useState(true)
    const [source, setSource] = useState('')
    const [sourceCaseId, setSourceCaseId] = useState('')
    const cases = useLoad<{ items: Array<{ id: string; title: string; kind: string; status: string; webScriptId?: string | null }> }>(() => call('/qa/api/cases'), [])
    const [initialized, setInitialized] = useState(isCreate)
    const [busy, setBusy] = useState(false)
    const [error, setError] = useState<string | null>(null)

    useEffect(() => {
      if (initialized || !script) return
      setName(script.name)
      setDescription(script.description)
      setHeadless(script.headless)
      setSource(script.source)
      setSourceCaseId(script.sourceCaseId ?? '')
      setInitialized(true)
    }, [initialized, script])

    const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({})
    const save = async (): Promise<void> => {
      const errs: Record<string, string> = {}
      if (!name.trim()) errs.name = '请填写脚本名称'
      if (!source.trim()) errs.source = '请填写脚本源码'
      setFieldErrors(errs)
      if (Object.keys(errs).length > 0) return
      setBusy(true)
      setError(null)
      try {
        const payload = JSON.stringify({ name: name.trim(), description: description.trim(), source, headless, sourceCaseId: sourceCaseId || null })
        if (isCreate) await call('/qa/api/webscripts', { method: 'POST', body: payload })
        else await call(`/qa/api/webscripts/${props.scriptId as string}`, { method: 'PATCH', body: payload })
        props.onSaved()
        props.onClose()
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err))
      } finally {
        setBusy(false)
      }
    }

    const readOnlyView = props.readOnly && !isCreate

    const form = h(
      'div',
      { className: 'qa-stack' },
      h(
        Field,
        { label: '脚本名称' },
        h('input', {
          className: `qa-input${fieldErrors.name ? ' qa-input-err' : ''}`,
          value: name,
          placeholder: '例如：首页冒烟巡检',
          onChange: (event) => { setName(event.target.value); setFieldErrors((p) => ({ ...p, name: '' })) },
        }),
        fieldErrors.name ? h('div', { className: 'qa-field-err' }, fieldErrors.name) : null,
      ),
      h(
        Field,
        { label: '脚本描述' },
        h('input', {
          value: description,
          placeholder: '可选：说明这个脚本覆盖什么场景',
          onChange: (event) => setDescription(event.target.value),
        }),
      ),
      h(
        Field,
        { label: '关联来源功能用例（可选）' },
        h(
          QaSelect,
          { value: sourceCaseId, onChange: (event: React.ChangeEvent<HTMLSelectElement>) => setSourceCaseId(event.target.value) },
          h('option', { value: '' }, '不关联'),
          (cases.data?.items ?? [])
            .filter((item) => !item.webScriptId || item.id === sourceCaseId)
            .map((item) => h('option', { key: item.id, value: item.id }, `${item.id} · ${item.title}`)),
        ),
        h('div', { className: 'qa-hint' }, '关联后可在功能用例详情直接跳转本脚本，并记录双向来源。'),
      ),
      h(
        'label',
        { className: 'qa-check' },
        h('input', { type: 'checkbox', checked: headless, onChange: (event) => setHeadless(event.target.checked) }),
        '无头模式执行（headless）',
      ),
      h(
        Field,
        { label: '脚本源码（TypeScript）' },
        h(
          'div',
          { className: 'qa-web-editor-meta' },
          h('span', { className: 'qa-hint' }, '可用 page、baseUrl、step、assert；执行默认 headless、超时 60s。'),
          h('button', { type: 'button', className: 'qa-btn', onClick: () => setSource(WEB_DEFAULT_SOURCE) }, '插入示例'),
        ),
        h('textarea', {
          className: `qa-web-editor${fieldErrors.source ? ' qa-input-err' : ''}`,
          value: source,
          spellCheck: false,
          placeholder: WEB_DEFAULT_SOURCE,
          onChange: (event: React.ChangeEvent<HTMLTextAreaElement>) => {
            setSource(event.target.value)
            setFieldErrors((p) => ({ ...p, source: '' }))
          },
        }),
        fieldErrors.source ? h('div', { className: 'qa-field-err' }, fieldErrors.source) : null,
      ),
    )

    const readOnlyBody = h(
      React.Fragment,
      null,
      h(
        DrawerSection,
        { title: '基本信息' },
        h(
          'dl',
          { className: 'qa-kv' },
          h(Kv, { label: '脚本 ID' }, h('span', { className: 'qa-mono' }, script ? script.id : String(props.scriptId))),
          h(Kv, { label: '名称' }, script ? script.name : '—'),
          h(Kv, { label: '描述' }, script && script.description ? script.description : '—'),
          h(Kv, { label: '执行模式' }, script ? (script.headless ? 'Headless（无头）' : '有头模式') : '—'),
          h(Kv, { label: '最近执行' }, script && script.lastRunId ? script.lastRunId : '未执行'),
          h(Kv, { label: '更新时间' }, script ? nowText(script.updatedAt) : '—'),
        ),
      ),
      h(
        DrawerSection,
        { title: '脚本源码' },
        h('pre', { className: 'qa-code', style: { maxHeight: 420 } }, script ? script.source : ''),
      ),
      h(
        'div',
        { className: 'qa-hint' },
        '执行时自动启动无头浏览器（默认超时 60 秒），页面截图与操作轨迹会完整保存至测试报告。',
      ),
    )

    return h(
      Drawer,
      {
        title: isCreate ? '新建脚本' : `脚本详情 ${props.scriptId as string}`,
        subtitle: script ? script.name : '用 Playwright 脚本维护 Web 自动化步骤',
        wide: true,
        headerExtra: readOnlyView
          ? h('button', { type: 'button', className: 'qa-btn', onClick: props.onEdit }, '编辑')
          : null,
        onClose: props.onClose,
      },
      h(ErrorBanner, { error: detail.error }),
      h(ErrorBanner, { error }),
      readOnlyView
        ? !script
          ? h(Empty, { text: detail.loading ? '加载中…' : '加载不到脚本。' })
          : readOnlyBody
        : !isCreate && !initialized
          ? h(Empty, { text: detail.loading ? '加载中…' : '加载不到脚本。' })
          : h(
              React.Fragment,
              null,
              form,
              h('div', { className: 'qa-hint' }, '保存后可在列表中执行；执行记录会写入「测试报告」。'),
              h(
                'div',
                { className: 'qa-form-actions' },
                h('button', { type: 'button', className: 'qa-btn', onClick: props.onClose, disabled: busy }, '取消'),
                h(
                  'button',
                  { type: 'button', className: 'qa-btn qa-btn-primary', onClick: () => void save(), disabled: busy },
                  busy ? '保存中…' : '保存',
                ),
              ),
            ),
      readOnlyView && script
        ? h(
            'div',
            { className: 'qa-form-actions' },
            h('button', { type: 'button', className: 'qa-btn', onClick: props.onClose }, '关闭'),
            h(
              'button',
              { type: 'button', className: 'qa-btn qa-btn-primary', onClick: () => props.onExecute(script) },
              '执行脚本',
            ),
          )
        : null,
    )
  }

  /** 执行抽屉：选择环境 / 手填 baseUrl，内联展示结果、步骤与证据，并提示已写入运行记录。 */
  function WebExecuteDrawer(props: {
    script: WebScript
    environments: EnvItem[]
    onClose: () => void
    onFinished: () => void
    /** 后台执行 202 返回后把新 run 交给报告页运行列表并关闭抽屉。 */
    onAsyncStarted: (run: WebRun) => void
  }): JSX.Element {
    const token = useArtifactToken()
    const [environmentId, setEnvironmentId] = useState(props.environments[0]?.id ?? '')
    const [baseUrl, setBaseUrl] = useState(props.environments.length === 0 ? WEB_DEFAULT_BASE_URL : '')
    const [background, setBackground] = useState(false)
    const [busy, setBusy] = useState(false)
    const [error, setError] = useState<string | null>(null)
    const [run, setRun] = useState<WebRun | null>(null)
    const [result, setResult] = useState<WebExecuteResult | null>(null)
    const selectedEnv = props.environments.find((env) => env.id === environmentId) ?? null

    const execute = async (): Promise<void> => {
      setBusy(true)
      setError(null)
      try {
        const body: Record<string, unknown> = { timeoutMs: 60_000 }
        if (environmentId) body.environmentId = environmentId
        if (!environmentId) body.baseUrl = baseUrl.trim() || WEB_DEFAULT_BASE_URL
        const data = await call(`/qa/api/webscripts/${props.script.id}/execute${background ? '?async=1' : ''}`, {
          method: 'POST',
          body: JSON.stringify(body),
        })
        if (background) {
          // 202 立即返回 queued 运行：交给「测试报告」后台列表统一轮询 / 取消。
          props.onAsyncStarted((data?.run ?? null) as WebRun)
          props.onClose()
          return
        }
        setRun((data?.run ?? null) as WebRun | null)
        setResult((data?.result ?? null) as WebExecuteResult | null)
        props.onFinished()
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err))
      } finally {
        setBusy(false)
      }
    }

    const params = h(
      'div',
      { className: 'qa-stack' },
      props.environments.length > 0
        ? h(
            Field,
            { label: '测试环境' },
            h(
              QaSelect,
              {
                className: 'qa-select',
                value: environmentId,
                onChange: (event: React.ChangeEvent<HTMLSelectElement>) => setEnvironmentId(event.target.value),
              },
              h('option', { value: '' }, '不使用环境（手填 baseUrl）'),
              props.environments.map((env) =>
                h('option', { key: env.id, value: env.id }, `${env.name}（${env.baseUrl}）`),
              ),
            ),
          )
        : h('div', { className: 'qa-hint' }, '没有可选测试环境，请手填回环 baseUrl（例如 http://127.0.0.1:4173）。'),
      environmentId === ''
        ? h(
            Field,
            { label: 'baseUrl（仅允许回环地址）' },
            h('input', {
              className: 'qa-input',
              value: baseUrl,
              placeholder: WEB_DEFAULT_BASE_URL,
              onChange: (event) => setBaseUrl(event.target.value),
            }),
          )
        : h(
            'div',
            { className: 'qa-hint' },
            `将使用环境 ${selectedEnv ? selectedEnv.name : ''} 的 baseUrl：${selectedEnv ? selectedEnv.baseUrl : ''}`,
          ),
      h(
        'label',
        { className: 'qa-check' },
        h('input', {
          type: 'checkbox',
          checked: background,
          onChange: (event: React.ChangeEvent<HTMLInputElement>) => setBackground(event.target.checked),
        }),
        '后台执行（可离开此页）',
      ),
      background
        ? h('div', { className: 'qa-hint' }, '勾选后立即返回「自动化用例」，运行在后台排队/执行；可在「测试报告」查看进度或取消。')
        : h('div', { className: 'qa-hint' }, '不勾选为同步执行：需要停留在此抽屉等待 Playwright 结果。'),
      h(
        'div',
        { className: 'qa-form-actions' },
        h(
          'button',
          { type: 'button', className: 'qa-btn qa-btn-primary', onClick: () => void execute(), disabled: busy },
          busy ? (background ? '启动中…' : '执行中…') : background ? '后台执行' : '开始执行',
        ),
      ),
    )

    const outcome = run && result
      ? h(
          React.Fragment,
          null,
          h(
            DrawerSection,
            { title: '执行结果' },
            h(
              'div',
              { className: 'qa-run-summary' },
              h(Badge, { status: result.status }),
              h('span', { className: 'qa-hint' }, '耗时 ', h('span', { className: 'qa-mono' }, formatMs(result.durationMs))),
              h('span', { className: 'qa-hint' }, '浏览器 ', h('span', { className: 'qa-mono' }, result.browser || '—')),
              h('span', { className: 'qa-hint' }, '运行记录 ', h('span', { className: 'qa-mono' }, run.id)),
            ),
            result.error ? h('div', { className: 'qa-error' }, result.error) : null,
            h('div', { className: 'qa-hint' }, `本次执行已写入运行记录 ${run.id}，可在「测试报告」查看。`),
          ),
          h(DrawerSection, { title: '执行步骤' }, h(WebStepsTable, { steps: run.steps ?? [] })),
          h(
            DrawerSection,
            { title: '执行证据' },
            h(WebEvidence, { runId: run.id, artifacts: run.artifacts ?? result.artifacts ?? [], token }),
          ),
        )
      : null

    return h(
      Drawer,
      {
        title: '执行脚本',
        subtitle: `${props.script.id} · ${props.script.name}`,
        wide: true,
        onClose: props.onClose,
      },
      h(ErrorBanner, { error }),
      h(
        DrawerSection,
        { title: busy ? '执行中…' : '执行参数' },
        busy
          ? h('div', { className: 'qa-hint' }, '正在启动 Playwright 执行脚本，默认超时 60s，请稍候…')
          : params,
      ),
      outcome,
    )
  }

  /** 「自动化用例」页：脚本列表 + 新建/查看/编辑 + 执行抽屉。 */
  function WebCasesPage(): JSX.Element {
    const scriptsQuery = useLoad<{ items: WebScript[] }>(() => call('/qa/api/webscripts?limit=100'), [])
    const runsQuery = useLoad<{ items: RunRecord[] }>(() => call('/qa/api/runs?kind=web&limit=100'), [])
    const envsQuery = useLoad<{ items: EnvItem[] }>(() => call('/qa/api/environments'), [])
    const [editor, setEditor] = useState<{ scriptId: string | null; readOnly: boolean } | null>(null)
    usePageAction('web:new-script', () => setEditor({ scriptId: null, readOnly: false }))
    const [execScript, setExecScript] = useState<WebScript | null>(null)
    /** 后台执行启动后的提示：报告页会轮询同一运行，这里只提示入口。 */
    const [bgNotice, setBgNotice] = useState<string | null>(null)
    const scripts = scriptsQuery.data?.items ?? []
    const environments = envsQuery.data?.items ?? []
    // host 已支持 kind 过滤；再在前端兜底过滤，兼容旧 host。
    const webRuns = (runsQuery.data?.items ?? []).filter((item) => item.kind === 'web')
    const refresh = (): void => {
      scriptsQuery.reload()
      runsQuery.reload()
      envsQuery.reload()
    }
    const lastRunOf = (script: WebScript): RunRecord | null =>
      webRuns.find((item) => item.id === script.lastRunId) ??
      webRuns.find((item) => webRunScriptId(item) === script.id) ??
      null
    /** 列表里有排队/执行中的 Web 运行就每 2s 刷新，结束后自动停止。 */
    useAutoRefresh(webRuns.some((item) => isRunActive(item.status)), runsQuery.reload, 2000)

    const list = scriptsQuery.loading
      ? h('div', { className: 'qa-empty' }, '加载中…')
      : scriptsQuery.error
        ? h(ErrorBanner, { error: scriptsQuery.error })
        : scripts.length === 0
          ? h(Empty, { text: '还没有 Web 脚本，点击「新建脚本」创建第一个。' })
          : h(
              'div',
              { className: 'qa-web-list' },
              scripts.map((script) => {
                const lastRun = lastRunOf(script)
                return h(
                  'div',
                  { key: script.id, className: 'qa-web-row' },
                  h(
                    'div',
                    { className: 'qa-web-row-top' },
                    h(
                      'div',
                      { className: 'qa-web-main' },
                      h(
                        'div',
                        { className: 'qa-web-line' },
                        h('span', { className: 'qa-web-name' }, script.name),
                        lastRun
                          ? h(Badge, { status: lastRun.status })
                          : h('span', { className: 'qa-badge qa-badge-deprecated' }, script.createdBy === 'ai' ? 'AI 生成 · 未验证' : '未执行'),
                        lastRun && (lastRun.status === 'failed' || lastRun.status === 'error') && script.createdBy === 'ai'
                          ? h('span', { className: 'qa-hint', style: { color: 'var(--qa-danger, #c93b2b)' } }, '平台回放失败，需排查后使用')
                          : null,
                        h('span', { className: 'qa-mono' }, script.id),
                      ),
                      script.description ? h('div', { className: 'qa-web-desc' }, script.description) : null,
                      h(
                        'div',
                        { className: 'qa-web-meta' },
                        h('span', null, `最近执行：${lastRun ? `${lastRun.id} · ${nowText(lastRun.startedAt)}` : '未执行'}`),
                        script.sourceCaseId
                          ? h('button', { type: 'button', className: 'qa-link', onClick: () => navigateWorkbench('testsuite', 'cases') }, `来源用例：${script.sourceCaseId}`)
                          : null,
                        h('span', null, `更新时间：${nowText(script.updatedAt)}`),
                        h('span', null, script.headless ? 'Headless' : '有头模式'),
                      ),
                    ),
                    h(
                      'div',
                      { className: 'qa-table-actions', style: { flexWrap: 'nowrap' } },
                      h(
                        'button',
                        {
                          type: 'button',
                          className: 'qa-btn qa-btn-sm',
                          onClick: () => setEditor({ scriptId: script.id, readOnly: true }),
                        },
                        '查看',
                      ),
                      h(
                        'button',
                        {
                          type: 'button',
                          className: 'qa-btn qa-btn-sm',
                          onClick: () => setEditor({ scriptId: script.id, readOnly: false }),
                        },
                        '编辑',
                      ),
                      h(
                        'button',
                        { type: 'button', className: 'qa-btn qa-btn-sm qa-btn-primary', onClick: () => setExecScript(script) },
                        '执行',
                      ),
                    ),
                  ),
                )
              }),
            )

    return h(
      React.Fragment,
      null,
      h(
        'div',
        { className: 'qa-head' },
        h(
          'div',
          { className: 'qa-hint' },
          '脚本以 TypeScript 保存并支持一键回放，执行截图与日志会自动归档至「测试报告」。',
        ),
        h(
          'div',
          { className: 'qa-row' },
          h('button', { type: 'button', className: 'qa-btn', onClick: refresh, disabled: scriptsQuery.loading }, '刷新'),
          h(
            'button',
            {
              type: 'button',
              className: 'qa-btn',
              onClick: () => {
                void startTestModeAiTask(buildWebScriptAiTask(scripts.length)).catch((err: unknown) =>
                  setBgNotice(err instanceof Error ? err.message : String(err)),
                )
              },
              title: '新开测试模式会话并预填脚本生成提示词，确认后发送',
            },
            'AI 生成脚本',
          ),
          h(
            'button',
            {
              type: 'button',
              className: 'qa-btn qa-btn-primary',
              onClick: () => setEditor({ scriptId: null, readOnly: false }),
            },
            '新建脚本',
          ),
        ),
      ),
      h(ErrorBanner, { error: runsQuery.error || envsQuery.error }),
      bgNotice ? h('div', { className: 'qa-run-live-notice', style: { margin: '0 0 12px' } }, bgNotice) : null,
      h(
        'div',
        { className: 'qa-panel' },
        h(
          'div',
          { className: 'qa-panel-head' },
          h('h3', null, '脚本列表'),
          h('span', { className: 'qa-hint' }, `共 ${scripts.length} 个脚本 · ${webRuns.length} 条 Web 执行记录`),
        ),
        list,
      ),
      editor
        ? h(WebScriptDrawer, {
            scriptId: editor.scriptId,
            readOnly: editor.readOnly,
            onClose: () => setEditor(null),
            onEdit: () => setEditor((prev) => (prev ? { ...prev, readOnly: false } : prev)),
            onSaved: refresh,
            onExecute: (script) => {
              setEditor(null)
              setExecScript(script)
            },
          })
        : null,
      execScript
        ? h(WebExecuteDrawer, {
            script: execScript,
            environments,
            onClose: () => setExecScript(null),
            onFinished: refresh,
            onAsyncStarted: (run) => {
              setBgNotice(`已在后台开始执行 ${run.id}，可到「测试报告」查看进度或取消。`)
              refresh()
            },
          })
        : null,
    )
  }

  /** 运行详情抽屉：错误、逐步骤、证据（截图内联 / trace 下载）。 */
  function WebRunDrawer(props: { runId: string; token: string; onClose: () => void }): JSX.Element {
    const detail = useLoad<{ item: WebRun }>(() => call(`/qa/api/runs/${props.runId}`), [props.runId])
    /** 本地副本：AI 归因 / 建缺陷 / 缺陷流转后立即刷新抽屉内容。 */
    const [localRun, setLocalRun] = useState<WebRun | null>(null)
    useEffect(() => {
      setLocalRun(null)
    }, [props.runId])
    useEffect(() => {
      if (detail.data?.item) setLocalRun(detail.data.item)
    }, [detail.data])
    const run = localRun ?? detail.data?.item ?? null
    return h(
      Drawer,
      {
        title: `运行详情 ${props.runId}`,
        subtitle: run ? run.request.url : undefined,
        wide: true,
        headerExtra: run ? h(Badge, { status: run.status }) : null,
        onClose: props.onClose,
      },
      h(ErrorBanner, { error: detail.error }),
      !run
        ? h(Empty, { text: detail.loading ? '加载中…' : '加载不到运行记录。' })
        : h(
            React.Fragment,
            null,
            h(
              DrawerSection,
              { title: '运行信息' },
              h(
                'dl',
                { className: 'qa-kv' },
                h(Kv, { label: '运行编号' }, h('span', { className: 'qa-mono' }, run.id)),
                h(Kv, { label: '脚本地址' }, h('span', { className: 'qa-mono' }, run.request.url)),
                h(Kv, { label: '状态' }, webStatusText(run.status)),
                h(Kv, { label: '耗时' }, webRunDuration(run)),
                h(Kv, { label: '开始时间' }, nowText(run.startedAt)),
                h(Kv, { label: '结束时间' }, nowText(run.finishedAt ?? undefined)),
              ),
              run.error ? h('div', { className: 'qa-error' }, run.error) : null,
            ),
            h(DrawerSection, { title: '执行步骤' }, h(WebStepsTable, { steps: run.steps ?? [] })),
            h(
              DrawerSection,
              { title: '执行证据' },
              h(WebEvidence, { runId: run.id, artifacts: run.artifacts ?? [], token: props.token }),
            ),
            h(AnalysisSection, { run, onChange: (next: WebRun) => setLocalRun(next) }),
            h(DefectSection, { run, onChange: (next: WebRun) => setLocalRun(next) }),
            h(ReportExportSection, { run }),
          ),
    )
  }

  /** 「测试报告」页：kind=web 运行列表 + 通过率 KPI + 运行详情抽屉。 */
  function WebReportPage(): JSX.Element {
    const runsQuery = useLoad<{ items: RunRecord[] }>(() => call('/qa/api/runs?kind=web&limit=100'), [])
    const scriptsQuery = useLoad<{ items: WebScript[] }>(() => call('/qa/api/webscripts?limit=100'), [])
    const token = useArtifactToken()
    const [detailId, setDetailId] = useState<string | null>(null)
    /** 取消后的即时终态，先更新行再等列表刷新。 */
    const [runOverrides, setRunOverrides] = useState<Record<string, RunRecord>>({})
    const [cancelError, setCancelError] = useState<string | null>(null)
    const [selectedIds, setSelectedIds] = useState<string[]>([])
    const [statusFilter, setStatusFilter] = useState('')
    const [scriptFilter, setScriptFilter] = useState('')
    const [deleteTargetIds, setDeleteTargetIds] = useState<string[] | null>(null)
    const [deleteArtifacts, setDeleteArtifacts] = useState(false)
    const [deleteBusy, setDeleteBusy] = useState(false)
    const [deleteError, setDeleteError] = useState<string | null>(null)
    const [deleteMessage, setDeleteMessage] = useState<string | null>(null)
    useEffect(() => {
      if (!deleteMessage) return undefined
      const timer = window.setTimeout(() => setDeleteMessage(null), 6000)
      return () => window.clearTimeout(timer)
    }, [deleteMessage])
    const runs = (runsQuery.data?.items ?? [])
      .filter((item) => item.kind === 'web')
      .filter((item) => !statusFilter || item.status === statusFilter)
      .filter((item) => !scriptFilter || item.request?.url === `web://${scriptFilter}`)
      .map((item) => runOverrides[item.id] ?? item)
    const deletableIds = runs.filter((item) => !isRunActive(item.status)).map((item) => item.id)
    const deletableSet = new Set(deletableIds)
    const validSelectedIds = selectedIds.filter((id) => deletableSet.has(id))
    const allSelected = deletableIds.length > 0 && deletableIds.every((id) => validSelectedIds.includes(id))
    const toggleRowSelect = (id: string, checked: boolean): void => {
      setSelectedIds((prev) => (checked ? Array.from(new Set([...prev, id])) : prev.filter((item) => item !== id)))
    }
    const toggleAllSelect = (): void => {
      setSelectedIds(allSelected ? [] : deletableIds)
    }
    const openDeleteConfirm = (ids: string[]): void => {
      if (ids.length === 0) return
      setDeleteError(null)
      setDeleteArtifacts(false)
      setDeleteTargetIds(ids)
    }
    const confirmDelete = async (): Promise<void> => {
      if (!deleteTargetIds || deleteTargetIds.length === 0) return
      setDeleteBusy(true)
      setDeleteError(null)
      try {
        if (deleteTargetIds.length === 1) {
          const id = deleteTargetIds[0]
          const data = await call(`/qa/api/runs/${encodeURIComponent(id)}?deleteArtifacts=${deleteArtifacts ? '1' : '0'}`, { method: 'DELETE' })
          setDeleteMessage(`已删除运行记录 ${id}${data.artifactsDeleted ? '（已同步清理产物目录）' : ''}`)
          setSelectedIds((prev) => prev.filter((item) => item !== id))
          if (detailId === id) setDetailId(null)
        } else {
          const data = await call('/qa/api/runs/batch-delete', {
            method: 'POST',
            body: JSON.stringify({ ids: deleteTargetIds, deleteArtifacts }),
          })
          const deletedCount = Array.isArray(data.deletedIds) ? data.deletedIds.length : 0
          const skippedCount = Array.isArray(data.skipped) ? data.skipped.length : 0
          const cleaned = Number(data.artifactsDeletedCount ?? 0)
          setDeleteMessage(
            `已删除 ${deletedCount} 条运行记录${cleaned > 0 ? `（清理 ${cleaned} 个产物目录）` : ''}${skippedCount > 0 ? `，跳过 ${skippedCount} 条` : ''}`,
          )
          const deletedSet = new Set<string>(Array.isArray(data.deletedIds) ? data.deletedIds : [])
          setSelectedIds((prev) => prev.filter((id) => !deletedSet.has(id)))
          if (detailId && deletedSet.has(detailId)) setDetailId(null)
        }
        setDeleteTargetIds(null)
        runsQuery.reload()
      } catch (err) {
        setDeleteError(err instanceof Error ? err.message : String(err))
      } finally {
        setDeleteBusy(false)
      }
    }
    const scripts = scriptsQuery.data?.items ?? []
    const settled = runs.filter((item) => item.status === 'passed' || item.status === 'failed' || item.status === 'error')
    const passed = settled.filter((item) => item.status === 'passed').length
    const failed = settled.filter((item) => item.status === 'failed' || item.status === 'error').length
    const passRate = settled.length > 0 ? `${((passed / settled.length) * 100).toFixed(1)}%` : '—'
    const lastRun = runs[0] ?? null
    /** 存在排队中/执行中的 Web 运行，每 2s 自动刷新列表；全部结束后停止。 */
    useAutoRefresh(runs.some((item) => isRunActive(item.status)), runsQuery.reload, 2000)
    /** 同时在 1.5s 粒度轮询单条运行，逐步骤结果填充后立即反映到列表和详情。 */
    const activeRunIds = runs.filter((item) => isRunActive(item.status)).map((item) => item.id)
    const [pollNotice, setPollNotice] = useState<string | null>(null)
    useRunPolling(activeRunIds, (run: RunRecord) => setRunOverrides((prev) => ({ ...prev, [run.id]: run })), {
      intervalMs: 1500,
      timeoutMs: 300000,
      onTimeout: () => setPollNotice('轮询超时，可点击「刷新」查看最新结果'),
    })
    const applyCanceled = (run: RunRecord): void => {
      setCancelError(null)
      setPollNotice(null)
      setRunOverrides((prev) => ({ ...prev, [run.id]: run }))
      runsQuery.reload()
    }

    const table = runsQuery.loading
      ? h('div', { className: 'qa-empty' }, '加载中…')
      : runsQuery.error
        ? h(ErrorBanner, { error: runsQuery.error })
        : runs.length === 0
          ? h(Empty, { text: '还没有 Web 运行记录，先在「自动化用例」中执行脚本。' })
          : h(
              'table',
              { className: 'qa-table' },
              h(
                'thead',
                null,
                h(
                  'tr',
                  null,
                  ['选择', '运行编号', '脚本', '状态', '耗时', '开始时间', '操作'].map((label) => h('th', { key: label }, label)),
                ),
              ),
              h(
                'tbody',
                null,
                runs.map((run) =>
                  h(
                    'tr',
                    { key: run.id },
                    h(
                      'td',
                      null,
                      h('input', {
                        type: 'checkbox',
                        'aria-label': `选择运行记录 ${run.id}`,
                        disabled: isRunActive(run.status),
                        checked: validSelectedIds.includes(run.id),
                        onChange: (event: React.ChangeEvent<HTMLInputElement>) => toggleRowSelect(run.id, event.target.checked),
                      }),
                    ),
                    h('td', null, h('span', { className: 'qa-mono' }, run.id)),
                    h(
                      'td',
                      null,
                      h('div', null, h('div', null, webRunScriptName(run, scripts))),
                      h('div', { className: 'qa-mono' }, webRunScriptId(run)),
                    ),
                    h('td', null, h(Badge, { status: run.status })),
                    h('td', null, webRunDuration(run)),
                    h('td', null, nowText(run.startedAt)),
                    h(
                      'td',
                      null,
                      h(
                        'div',
                        { className: 'qa-table-actions' },
                        h(
                          'button',
                          { type: 'button', className: 'qa-btn', onClick: () => setDetailId(run.id) },
                          '查看',
                        ),
                        isRunActive(run.status)
                          ? h(RunCancelButton, { runId: run.id, onCanceled: applyCanceled, onError: setCancelError })
                          : h('button', { type: 'button', className: 'qa-btn qa-btn-danger', onClick: () => openDeleteConfirm([run.id]) }, '删除'),
                      ),
                    ),
                  ),
                ),
              ),
            )

    return h(
      React.Fragment,
      null,
      h(
        'div',
        { className: 'qa-head' },
        h('div', { className: 'qa-hint' }, 'Web 脚本的运行记录与证据；点「查看」可预览截图与 trace。'),
      ),
      h(
        'div',
        { className: 'qa-grid' },
        h(StatCard, { label: '通过率', value: passRate, hint: `通过 ${passed} / ${settled.length} 次已判定` }),
        h(StatCard, { label: '运行总数', value: runs.length, hint: '最近 100 条运行中的 Web 记录' }),
        h(StatCard, { label: '失败与错误', value: failed, hint: '打开详情查看步骤与证据' }),
        h(StatCard, {
          label: '最近执行',
          value: lastRun ? runStatusLabel(lastRun.status) : '—',
          hint: lastRun ? nowText(lastRun.startedAt) : '暂无运行',
        }),
      ),
      cancelError ? h(ErrorBanner, { error: cancelError }) : null,
      h(
        'div',
        { className: 'qa-panel' },
        h(
          'div',
          { className: 'qa-panel-head' },
          h('h3', null, 'Web 运行记录'),
          h(
            'div',
            { className: 'qa-table-actions' },
            runs.some((item) => isRunActive(item.status)) ? h('span', { className: 'qa-run-poll-note' }, '自动刷新中…') : null,
            h(QaSelect, {
              className: 'qa-select',
              value: statusFilter,
              onChange: (event: React.ChangeEvent<HTMLSelectElement>) => setStatusFilter(event.target.value),
              'aria-label': '按运行状态筛选',
            },
              h('option', { value: '' }, '全部状态'),
              [['passed', '通过'], ['failed', '失败'], ['error', '异常'], ['running', '运行中'], ['queued', '排队中'], ['cancelled', '已取消']].map(([value, label]) => h('option', { key: value, value }, label)),
            ),
            h(QaSelect, {
              className: 'qa-select',
              value: scriptFilter,
              onChange: (event: React.ChangeEvent<HTMLSelectElement>) => setScriptFilter(event.target.value),
              'aria-label': '按脚本筛选',
            },
              h('option', { value: '' }, '全部脚本'),
              (scriptsQuery.data?.items ?? []).map((script) => h('option', { key: script.id, value: script.id }, `${script.id} · ${script.name}`)),
            ),
            h('span', { className: 'qa-hint' }, `共 ${runs.length} 条 · 支持后台执行与取消`),
            deletableIds.length > 0
              ? h('button', { type: 'button', className: 'qa-btn', onClick: toggleAllSelect }, allSelected ? '取消全选' : '全选')
              : null,
            validSelectedIds.length > 0
              ? h(
                  'button',
                  { type: 'button', className: 'qa-btn qa-btn-danger', onClick: () => openDeleteConfirm(validSelectedIds) },
                  `批量删除（${validSelectedIds.length}）`,
                )
              : null,
            h(
              'button',
              { className: 'qa-btn', onClick: () => { setPollNotice(null); runsQuery.reload() } },
              '刷新',
            ),
          ),
        ),
        pollNotice ? h('div', { className: 'qa-hint', style: { padding: '0 16px 10px' } }, pollNotice) : null,
        deleteMessage ? h('div', { className: 'qa-hint', style: { padding: '0 16px 10px' } }, deleteMessage) : null,
        table,
      ),
      deleteTargetIds
        ? h(
            QaModal,
            {
              title: deleteTargetIds.length === 1 ? `删除运行记录 ${deleteTargetIds[0]}` : `批量删除 ${deleteTargetIds.length} 条运行记录`,
              description: isDefectModuleVisible() ? '删除后记录不可恢复；关联的缺陷记录会保留并自动解除运行关联。' : '删除后记录不可恢复。',
              onClose: () => {
                if (!deleteBusy) setDeleteTargetIds(null)
              },
              footer: h(
                React.Fragment,
                null,
                h('button', { type: 'button', className: 'qa-btn', disabled: deleteBusy, onClick: () => setDeleteTargetIds(null) }, '取消'),
                h('button', { type: 'button', className: 'qa-btn qa-btn-danger', disabled: deleteBusy, onClick: confirmDelete }, deleteBusy ? '删除中…' : '确认删除'),
              ),
            },
            h(ErrorBanner, { error: deleteError }),
            deleteTargetIds.length > 1
              ? h('div', { className: 'qa-hint' }, `待删除：${deleteTargetIds.slice(0, 6).join('、')}${deleteTargetIds.length > 6 ? ` 等 ${deleteTargetIds.length} 条` : ''}`)
              : null,
            h(
              'label',
              { className: 'qa-row', style: { gap: 8, alignItems: 'center', cursor: 'pointer' } },
              h('input', {
                type: 'checkbox',
                checked: deleteArtifacts,
                disabled: deleteBusy,
                onChange: (event: React.ChangeEvent<HTMLInputElement>) => setDeleteArtifacts(event.target.checked),
              }),
              h('span', null, '同步删除磁盘上的运行产物目录（默认仅删除记录，保留本地截图、trace 与运行日志）'),
            ),
          )
        : null,
      detailId ? h(WebRunDrawer, { runId: detailId, token, onClose: () => setDetailId(null) }) : null,
    )
  }

  /** Web 自动化概览。 */

  function WebOverviewPage(): JSX.Element {
    const scripts = useLoad<{ items: WebScript[] }>(() => call('/qa/api/webscripts'), [])
    const runs = useLoad<{ items: RunRecord[] }>(() => call('/qa/api/runs?kind=web&limit=200'), [])
    const envs = useLoad<{ items: EnvItem[] }>(() => call('/qa/api/environments'), [])
    const [openRunId, setOpenRunId] = useState<string | null>(null)
    const [rangeDays, setRangeDays] = useState(7)
    const [envFilter, setEnvFilter] = useState('')
    const scriptItems = scripts.data?.items ?? []
    const envItems = envs.data?.items ?? []
    const allRuns = runs.data?.items ?? []
    const settledAll = allRuns.filter((run) => run.status === 'passed' || run.status === 'failed' || run.status === 'error')
    const days = buildWeekTrend(settledAll, rangeDays)
    const rangeKeys = new Set(days.map((day: { key: string }) => day.key))
    const inRange = (run: RunRecord): boolean => rangeKeys.has(dayKey(new Date(run.startedAt)))
    const envScoped = envFilter ? settledAll.filter((run) => run.environmentId === envFilter) : settledAll
    const settled = envScoped.filter(inRange)
    const passed = settled.filter((run) => run.status === 'passed').length
    const failed = settled.length - passed
    const passRate = settled.length > 0 ? ((passed / settled.length) * 100).toFixed(1) + '%' : '—'
    const envName = new Map(envItems.map((env) => [env.id, env.name]))
    const pickedEnv = envFilter ? envItems.find((env) => env.id === envFilter) : null
    const recent = (envFilter ? allRuns.filter((run) => run.environmentId === envFilter) : allRuns).slice(0, 8)
    useAutoRefresh(allRuns.some((run) => isRunActive(run.status)), () => runs.reload(), 3000)
    const refresh = (): void => {
      scripts.reload()
      runs.reload()
      envs.reload()
    }
    const scriptName = (run: RunRecord): string => {
      const m = /^web:\/\/(.+)$/.exec(run.request?.url ?? '')
      if (!m) return run.request?.url ?? run.id
      return scriptItems.find((item) => item.id === m[1])?.name ?? m[1]
    }
    const durationText = (run: RunRecord): string => {
      if (!run.finishedAt) return '—'
      const ms = new Date(run.finishedAt).getTime() - new Date(run.startedAt).getTime()
      return ms >= 0 ? ms + 'ms' : '—'
    }
    return h(
      'div',
      { className: 'qa-stack' },
      h(ErrorBanner, { error: scripts.error ?? runs.error ?? envs.error }),
      h(PageHead, {
        title: '快速开始',
        subtitle: '快速编写或生成 Web 自动化脚本，并在下方查看近期回放趋势与通过率。',
        actions: [
          h(QaSeg, {
            key: 'range',
            value: String(rangeDays),
            items: [
              { value: '7', label: '近 7 天' },
              { value: '14', label: '近 14 天' },
              { value: '30', label: '近 30 天' },
            ],
            onChange: (value: string) => setRangeDays(Number(value)),
          }),
          h(QaSelect, {
            key: 'env',
            className: 'qa-select',
            value: envFilter,
            onChange: (event: React.ChangeEvent<HTMLSelectElement>) => setEnvFilter(event.target.value),
            'aria-label': '按测试环境筛选',
          }, h('option', { value: '' }, '全部测试环境'), envItems.map((env) => h('option', { key: env.id, value: env.id }, env.id + ' ' + env.name))),
          h(QaButton, { key: 'refresh', size: 'sm', onClick: refresh, title: '重新拉取脚本、运行与环境' }, '刷新'),
          h(QaButton, { key: 'new', size: 'sm', variant: 'primary', onClick: () => requestPageAction('web', 'cases', 'web:new-script'), title: '打开新建 Web 自动化脚本' }, '新建脚本'),
        ],
      }),
      h(QuickStartGrid, {
        cards: [
          { title: '配置 Web 环境', tag: '环境管理', desc: '维护测试站点地址与登录态变量，供所有脚本复用；浏览器启动参数由宿主默认提供，无头模式按脚本配置。', cta: '去配置环境 →', onClick: () => navigateWorkbench('web', 'env') },
          { title: '编写或生成脚本', tag: '测试模式', desc: '编写 Playwright 页面脚本，或在测试模式按自然语言生成脚本草稿。', cta: '新建脚本 →', onClick: () => requestPageAction('web', 'cases', 'web:new-script') },
          { title: '回放与查看报告', tag: '执行证据', desc: isDefectModuleVisible() ? '执行脚本并留存截图、trace 与失败原因，支持一键流转缺陷。' : '执行脚本并留存截图、trace 与失败原因，可直接查看报告。', cta: '查看报告 →', onClick: () => navigateWorkbench('web', 'report') },
        ],
      }),
      h('h2', { className: 'qa-section-heading' }, '测试概览'),
      h(
        'div',
        { className: 'qa-grid' },
        h(StatCard, { label: 'Web 脚本', value: scriptItems.length, hint: '已登记的 Playwright 脚本（可执行回放）' }),
        h(StatCard, { label: '回放执行', value: settled.length, hint: '最近 ' + rangeDays + ' 天已判定运行' }),
        h(StatCard, { label: '回放通过率', value: passRate, hint: settled.length > 0 ? passed + ' 次通过 / ' + settled.length + ' 次已判定' : '暂无执行记录' }),
        h(StatCard, { label: '探索测试点', value: '—', hint: '视觉探索测试（实验性）' }),
      ),
      h(
        'div',
        { className: 'qa-chart-grid' },
        h(RunTrendPanel, {
          title: '回放执行趋势（' + rangeDays + ' 天）',
          days,
          loading: runs.loading,
          emptyText: settledAll.length === 0 ? '还没有 Web 回放记录。到「自动化用例」执行脚本后这里会出现趋势。' : '最近 ' + rangeDays + ' 天暂无回放数据',
          spanDays: rangeDays,
        }),
        h(ResultDonutPanel, {
          title: '回放结果分布',
          total: settled.length,
          passed,
          failed,
          loading: runs.loading,
          emptyText: '暂无回放数据',
          unitLabel: '已完成回放',
        }),
      ),
      h(
        'div',
        { className: 'qa-panel' },
        h('div', { className: 'qa-panel-head' }, h('h3', null, '最近测试活动'), h('span', { className: 'qa-hint' }, pickedEnv ? '环境：' + pickedEnv.name : '全部环境 · 执行方式为脚本回放')),
        recent.length === 0
          ? h(Empty, { text: '还没有 Web 执行记录。', hint: '新建 Playwright 脚本并执行后，这里会出现回放记录与证据。', action: h(QaButton, { size: 'sm', variant: 'primary', onClick: () => requestPageAction('web', 'cases', 'web:new-script') }, '新建脚本') })
          : h(
              'table',
              { className: 'qa-table' },
              h('thead', null, h('tr', null, h('th', null, '执行方式'), h('th', null, '用例'), h('th', null, '结果'), h('th', null, '开始时间'), h('th', null, '耗时'), h('th', null, '操作'))),
              h(
                'tbody',
                null,
                recent.map((run) =>
                  h(
                    'tr',
                    { key: run.id },
                    h('td', null, '脚本回放'),
                    h('td', null, h('div', null, h('div', null, scriptName(run)), h('div', { className: 'qa-mono qa-hint' }, run.id, (run as WebRun).sourceCaseId ? ` · 来源 ${(run as WebRun).sourceCaseId}` : ''))),
                    h('td', null, h('span', { className: statusMeta(run.status).className }, statusMeta(run.status).label)),
                    h('td', { className: 'qa-mono' }, nowText(run.startedAt)),
                    h('td', { className: 'qa-mono' }, durationText(run)),
                    h('td', null, h('button', { className: 'qa-btn qa-btn-sm', onClick: () => setOpenRunId(run.id) }, '查看')),
                  ),
                ),
              ),
            ),
      ),
      openRunId ? h(RunDrawer, { runId: openRunId, onClose: () => setOpenRunId(null), onRunChange: () => runs.reload() }) : null,
    )
  }

  function WebCoveragePage(): JSX.Element {
    const scripts = useLoad<{ items: WebScript[] }>(() => call('/qa/api/webscripts'), [])
    const runs = useLoad<{ items: WebRun[] }>(() => call('/qa/api/runs?kind=web&limit=200'), [])
    const scriptItems = scripts.data?.items ?? []
    const executedIds = new Set((runs.data?.items ?? []).map((run) => webRunScriptId(run)).filter(Boolean))
    const covered = scriptItems.filter((script) => executedIds.has(script.id) || script.lastRunId !== null)
    const uncovered = scriptItems.filter((script) => !covered.includes(script))
    const rate = scriptItems.length > 0 ? `${Math.round((covered.length / scriptItems.length) * 1000) / 10}%` : '—'
    // 最近一次执行：用于统计步骤与断言维度的覆盖（页面元素级覆盖率仍在评估中）。
    const latestByScript = new Map<string, WebRun>()
    for (const run of runs.data?.items ?? []) {
      const scriptId = webRunScriptId(run)
      if (!scriptId) continue
      const prev = latestByScript.get(scriptId)
      if (!prev || Date.parse(run.startedAt) > Date.parse(prev.startedAt)) latestByScript.set(scriptId, run)
    }
    const rows = scriptItems.map((script) => {
      const latest = latestByScript.get(script.id) ?? null
      const steps = latest?.steps ?? []
      const stepTotal = steps.length
      const stepPassed = steps.filter((step) => step.status === 'passed').length
      const assertions = steps.reduce((count, step) => count + (step.assertions?.length ?? 0), 0)
      const assertionPassed = steps.reduce(
        (count, step) => count + (step.assertions ?? []).filter((item) => item.status === 'passed' || item.passed === true).length,
        0,
      )
      return { script, latest, stepTotal, stepPassed, stepFailed: stepTotal - stepPassed, assertions, assertionPassed }
    })
    const stepTotal = rows.reduce((count, item) => count + item.stepTotal, 0)
    const stepPassed = rows.reduce((count, item) => count + item.stepPassed, 0)
    const stepRate = stepTotal > 0 ? `${Math.round((stepPassed / stepTotal) * 1000) / 10}%` : '—'
    return h(
      'div',
      { className: 'qa-stack' },
      h(ErrorBanner, { error: scripts.error ?? runs.error }),
      h(
        'div',
        { className: 'qa-kpis' },
        h('div', { className: 'qa-card' }, h('h3', null, '自动化用例'), h('div', { className: 'qa-num' }, scriptItems.length)),
        h('div', { className: 'qa-card' }, h('h3', null, '已执行'), h('div', { className: 'qa-num' }, covered.length)),
        h('div', { className: 'qa-card' }, h('h3', null, '脚本覆盖率'), h('div', { className: 'qa-num' }, rate)),
        h('div', { className: 'qa-card' }, h('h3', null, '未覆盖'), h('div', { className: 'qa-num' }, uncovered.length)),
      ),
      h(
        'div',
        { className: 'qa-kpis' },
        h('div', { className: 'qa-card' }, h('h3', null, '已采集步骤'), h('div', { className: 'qa-num' }, stepTotal)),
        h('div', { className: 'qa-card' }, h('h3', null, '通过步骤'), h('div', { className: 'qa-num' }, stepPassed)),
        h('div', { className: 'qa-card' }, h('h3', null, '失败步骤'), h('div', { className: 'qa-num' }, stepTotal - stepPassed)),
        h('div', { className: 'qa-card' }, h('h3', null, '步骤通过率'), h('div', { className: 'qa-num' }, stepRate)),
      ),
      h(QaQuickLinks, {
        hint: '覆盖率靠回放累积：先到「自动化用例」创建脚本并执行；步骤与断言维度按最近一次回放结果统计。',
        links: [
          { label: '去自动化用例', moduleId: 'web', pageId: 'cases' },
          { label: '看测试报告', moduleId: 'web', pageId: 'report' },
        ],
      }),
      h('div', { className: 'qa-panel' },
        h('div', { className: 'qa-panel-head' }, h('strong', null, '按脚本覆盖'), h('span', { className: 'qa-hint' }, '取每个用例最近一次回放的步骤结果；Web 执行器暂未回传断言明细，断言失败会体现为步骤失败')),
        rows.length === 0
          ? h('div', { className: 'qa-positive-state' }, h('span', { className: 'qa-hint' }, '还没有 Web 自动化用例，新增并执行后这里会按脚本展示步骤与断言覆盖。'))
          : h(
              'table',
              { className: 'qa-table' },
              h('thead', null, h('tr', null, h('th', null, '脚本'), h('th', null, '最近运行'), h('th', null, '结果'), h('th', null, '步骤数'), h('th', null, '通过步骤'), h('th', null, '失败步骤'), h('th', null, '断言数'), h('th', null, '通过断言'))),
              h(
                'tbody',
                null,
                rows.map((item) =>
                  h(
                    'tr',
                    { key: item.script.id },
                    h('td', null, h('div', null, item.script.name), h('div', { className: 'qa-mono qa-hint' }, item.script.id)),
                    h('td', { className: 'qa-mono' }, item.latest ? nowText(item.latest.startedAt) : '未执行'),
                    h('td', null, item.latest ? h('span', { className: statusMeta(item.latest.status).className }, statusMeta(item.latest.status).label) : '—'),
                    h('td', { className: 'qa-mono' }, item.latest ? item.stepTotal : '—'),
                    h('td', { className: 'qa-mono' }, item.latest ? item.stepPassed : '—'),
                    h('td', { className: 'qa-mono' }, item.latest ? item.stepFailed : '—'),
                    h('td', { className: 'qa-mono' }, item.latest ? (item.assertions > 0 ? item.assertions : '—') : '—'),
                    h('td', { className: 'qa-mono' }, item.latest ? (item.assertions > 0 ? item.assertionPassed : '—') : '—'),
                  ),
                ),
              ),
            ),
      ),
      h('div', { className: 'qa-panel' },
        h('div', { className: 'qa-panel-head' }, h('strong', null, '未覆盖用例'), h('span', { className: 'qa-hint' }, '口径：脚本覆盖率 = 至少执行过一次的 Web 用例占比；步骤与断言覆盖按最近一次回放结果统计，页面元素级覆盖率后续版本评估')),
        uncovered.length === 0
          ? h('div', { className: 'qa-positive-state' }, h('span', { className: 'qa-pill qa-pill-green' }, '已全部覆盖'), h('span', { className: 'qa-hint' }, '所有 Web 用例都至少执行过一次；新增脚本后这里会自动列出未覆盖项。'))
          : h('ul', { className: 'qa-gap-list' }, uncovered.map((script) => h('li', { key: script.id }, `${script.id} · ${script.name}（最近更新 ${nowText(script.updatedAt)}）`))),
      ),
    )
  }

  function WebFlowsPage(): JSX.Element {
    const list = useLoad<{ items: WebFlowItem[] }>(() => call('/qa/api/weflows'), [])
    const [open, setOpen] = useState(false)
    const [name, setName] = useState('')
    const [description, setDescription] = useState('')
    const [content, setContent] = useState('')
    const [message, setMessage] = useState<string | null>(null)
    const [error, setError] = useState<string | null>(null)
    const [busy, setBusy] = useState(false)
    const [editingId, setEditingId] = useState<string | null>(null)
    const [editContent, setEditContent] = useState('')
    const items = list.data?.items ?? []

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
          await call(`/qa/api/weflows/${editingId}`, {
            method: 'PATCH',
            body: JSON.stringify({ name, description, content }),
          })
          setMessage(`公共流程 ${editingId} 已更新`)
        } else {
          const data = await call('/qa/api/weflows', {
            method: 'POST',
            body: JSON.stringify({ name, description, content }),
          })
          setMessage(`公共流程已创建：${(data as { item?: { id?: string } }).item?.id ?? ''}`)
        }
        setOpen(false)
        list.reload()
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err))
      } finally {
        setBusy(false)
      }
    }

    async function remove(flow: WebFlowItem): Promise<void> {
      if (!(await qaConfirm(`删除公共流程「${flow.name}」？`, { title: '删除公共流程' }))) return
      try {
        await call(`/qa/api/weflows/${flow.id}`, { method: 'DELETE' })
        setMessage(`公共流程「${flow.name}」已删除`)
        list.reload()
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err))
      }
    }

    async function copy(flow: WebFlowItem): Promise<void> {
      try {
        await navigator.clipboard.writeText(flow.content)
        setMessage(`已复制「${flow.name}」的内容，可粘贴到自动化用例脚本中`)
      } catch {
        setMessage('复制失败，请打开编辑后手动复制内容')
      }
    }

    return h(
      'div',
      { className: 'qa-stack' },
      h(ErrorBanner, { error: list.error ?? error }),
      h(
        'div',
        { className: 'qa-panel' },
        h(
          'div',
          { className: 'qa-panel-head' },
          h('h3', null, '公共流程与状态'),
          h('button', { type: 'button', className: 'qa-btn qa-btn-primary', onClick: startCreate }, '新建公共流程'),
        ),
        h('p', { className: 'qa-hint' }, '登记可复用的登录 / 准备数据 / 清理步骤。', h(QaInfoTip, { text: '用于沉淀公共流程片段并一键复制，执行时由用例脚本直接引用步骤内容。' })),
        items.length === 0
          ? h(Empty, { text: '还没有公共流程。把常用的登录/准备数据步骤沉淀到这里，避免每个脚本重复编写。' })
          : h(
              'div',
              { style: { overflowX: 'auto' } },
              h(
                'table',
                { className: 'qa-table' },
                h('thead', null, h('tr', null, h('th', null, '编号'), h('th', null, '名称'), h('th', null, '说明'), h('th', null, '字符数'), h('th', null, '更新时间'), h('th', null, '操作'))),
                h(
                  'tbody',
                  null,
                  items.map((flow) =>
                    h(
                      'tr',
                      { key: flow.id },
                      h('td', { className: 'qa-mono' }, flow.id),
                      h('td', null, flow.name),
                      h('td', { className: 'qa-hint' }, flow.description || '—'),
                      h('td', null, String(flow.content.length)),
                      h('td', { className: 'qa-hint' }, nowText(flow.meta.updatedAt)),
                      h(
                        'td',
                        null,
                        h('button', { type: 'button', className: 'qa-btn qa-btn-sm', onClick: () => startEdit(flow) }, '编辑'),
                        h('button', { type: 'button', className: 'qa-btn qa-btn-sm', onClick: () => { void copy(flow) } }, '复制'),
                        h('button', { type: 'button', className: 'qa-btn qa-btn-sm qa-btn-danger', onClick: () => { void remove(flow) } }, '删除'),
                      ),
                    ),
                  ),
                ),
              ),
            ),
        message ? h('div', { className: 'qa-hint' }, message) : null,
      ),
      open
        ? h(
            'form',
            { className: 'qa-panel', onSubmit: (event: React.FormEvent) => { void save(event) } },
            h('div', { className: 'qa-panel-head' }, h('h3', null, editingId ? `编辑 ${editingId}` : '新建公共流程')),
            h(Field, { label: '名称' }, h('input', { className: 'qa-input', value: name, onChange: (event: React.ChangeEvent<HTMLInputElement>) => setName(event.target.value), placeholder: '例如 登录准备数据', required: true })),
            h(Field, { label: '说明（可选）' }, h('input', { className: 'qa-input', value: description, onChange: (event: React.ChangeEvent<HTMLInputElement>) => setDescription(event.target.value) })),
            h(Field, { label: '步骤内容' }, h('textarea', { style: { minHeight: 200 }, value: content, onChange: (event: React.ChangeEvent<HTMLTextAreaElement>) => setContent(event.target.value), placeholder: '1. 打开 /login\n2. 输入 demo / demo123\n3. 等待跳转到 /', required: true })),
            h(
              'div',
              { className: 'qa-form-actions' },
              h('button', { type: 'button', className: 'qa-btn', onClick: () => setOpen(false) }, '取消'),
              h('button', { type: 'submit', className: 'qa-btn qa-btn-primary', disabled: busy }, busy ? '保存中…' : '保存'),
            ),
            editingId && editContent !== content ? h('div', { className: 'qa-hint' }, '内容已修改') : null,
          )
        : null,
    )
  }

  /* ---------- Web 自动化（v1.2.3）：测试套件（脚本批量执行） ---------- */

  function WebSuitesPage(): JSX.Element {
    const list = useLoad<{ items: SuiteItem[] }>(() => call('/qa/api/suites?kind=web'), [])
    const scripts = useLoad<{ items: WebScript[] }>(() => call('/qa/api/webscripts'), [])
    const environments = useLoad<{ items: Array<{ id: string; name: string }> }>(() => call('/qa/api/environments'), [])
    const [open, setOpen] = useState(false)
    const [editingId, setEditingId] = useState<string | null>(null)
    const [name, setName] = useState('')
    const [description, setDescription] = useState('')
    const [selected, setSelected] = useState<string[]>([])
    const [runEnv, setRunEnv] = useState('')
    const [message, setMessage] = useState<string | null>(null)
    const [error, setError] = useState<string | null>(null)
    const [busy, setBusy] = useState(false)
    const items = list.data?.items ?? []
    const scriptItems = scripts.data?.items ?? []
    const envItems = environments.data?.items ?? []
    const toggleScript = (id: string): void => {
      setSelected((prev) => (prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]))
    }
    const closeForm = (): void => {
      setOpen(false)
      setEditingId(null)
      setName('')
      setDescription('')
      setSelected([])
    }
    const startCreate = (): void => {
      setEditingId(null)
      setName('')
      setDescription('')
      setSelected([])
      setError(null)
      setOpen(true)
    }
    const startEdit = (item: SuiteItem): void => {
      setEditingId(item.id)
      setName(item.name)
      setDescription(item.description)
      setSelected(item.webScriptIds)
      setError(null)
      setMessage(null)
      setOpen(true)
    }
    const submit = async (event: React.FormEvent): Promise<void> => {
      event.preventDefault()
      if (name.trim().length === 0) {
        setError('请填写套件名称')
        return
      }
      setBusy(true)
      setError(null)
      try {
        if (editingId) {
          await call(`/qa/api/suites/${editingId}`, {
            method: 'PATCH',
            body: JSON.stringify({ name: name.trim(), description: description.trim(), webScriptIds: selected }),
          })
          setMessage(`测试套件 ${editingId} 已更新`)
        } else {
          await call('/qa/api/suites', {
            method: 'POST',
            body: JSON.stringify({ name: name.trim(), description: description.trim(), kind: 'web', webScriptIds: selected }),
          })
          setMessage('测试套件已创建')
        }
        closeForm()
        await list.reload()
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err))
      } finally {
        setBusy(false)
      }
    }
    const removeSuite = async (item: SuiteItem): Promise<void> => {
      if (!(await qaConfirm(`删除测试套件「${item.name}」？`, { title: '删除测试套件' }))) return
      setBusy(true)
      setError(null)
      try {
        await call(`/qa/api/suites/${item.id}`, { method: 'DELETE' })
        setMessage(`测试套件 ${item.id} 已删除`)
        await list.reload()
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err))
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
        const res: { results: Array<{ scriptId: string; runId: string; status: string }> } = await call(`/qa/api/suites/${item.id}/run`, {
          method: 'POST',
          body: JSON.stringify({ environmentId }),
        })
        setMessage(`已执行 ${res.results.length} 个 Web 用例：${res.results.map((entry) => `${entry.runId}(${entry.status})`).join('、')}`)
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
      h(ErrorBanner, { error: list.error ?? scripts.error ?? error }),
      h(
        'div',
        { className: 'qa-toolbar' },
        h('div', { className: 'qa-toolbar-info' }, h('strong', null, `测试套件（${items.length}）`), h('span', { className: 'qa-hint' }, '把多个 Web 自动化用例组合起来按顺序批量执行；每个用例落一条运行记录')),
        h(
          'div',
          { className: 'qa-toolbar-actions' },
          h(QaSelect, { className: 'qa-select', value: runEnv, onChange: (e: React.ChangeEvent<HTMLSelectElement>) => setRunEnv(e.target.value), 'aria-label': '批量执行环境' },
            h('option', { value: '' }, envItems.length > 0 ? '选择执行环境' : '无可用环境'),
            ...envItems.map((env) => h('option', { key: env.id, value: env.id }, `${env.id} · ${env.name}`)),
          ),
          h('button', { className: 'qa-btn qa-btn-primary', onClick: startCreate }, '新建套件'),
        ),
      ),
      message ? h('div', { className: 'qa-success' }, message) : null,
      items.length === 0
        ? h(Empty, { text: '还没有 Web 测试套件。新建套件并选择要批量执行的用例。' })
        : h(
            'table',
            { className: 'qa-table' },
            h('thead', null, h('tr', null, h('th', null, '编号'), h('th', null, '名称'), h('th', null, '用例数'), h('th', null, '用例'), h('th', null, '更新时间'), h('th', null, '操作'))),
            h('tbody', null,
              items.map((item) => h('tr', { key: item.id },
                h('td', { className: 'qa-mono' }, item.id),
                h('td', null, item.name),
                h('td', { className: 'qa-mono' }, item.webScriptIds.length),
                h('td', { className: 'qa-mono' }, item.webScriptIds.join('、') || '—'),
                h('td', { className: 'qa-mono' }, nowText(item.updatedAt)),
                h('td', { className: 'qa-nowrap' },
                  h('div', { className: 'qa-table-actions', style: { flexWrap: 'nowrap' } },
                    h('button', { className: 'qa-btn qa-btn-sm', onClick: () => { void runSuite(item) }, disabled: busy }, '批量执行'),
                    h('button', { className: 'qa-btn qa-btn-sm', onClick: () => startEdit(item) }, '编辑'),
                    h('button', { className: 'qa-btn qa-btn-sm qa-btn-danger', onClick: () => { void removeSuite(item) }, disabled: busy }, '删除'),
                  ),
                ),
              )),
            ),
          ),
      open
        ? h(
            Drawer,
            { title: editingId ? `编辑 ${editingId}` : '新建 Web 测试套件', onClose: closeForm },
            h(
              'form',
              { onSubmit: submit },
              h(Field, { label: '名称' }, h('input', { value: name, onChange: (e: React.ChangeEvent<HTMLInputElement>) => setName(e.target.value), required: true, className: 'qa-input' })),
              h(Field, { label: '说明' }, h('textarea', { value: description, onChange: (e: React.ChangeEvent<HTMLTextAreaElement>) => setDescription(e.target.value), className: 'qa-textarea', rows: 3 })),
              h(Field, { label: '选择用例（按顺序执行）' },
                scriptItems.length === 0
                  ? h('p', { className: 'qa-hint' }, '还没有 Web 自动化用例，请先到「自动化用例」新建。')
                  : h('div', { className: 'qa-check-list' },
                      scriptItems.map((script) => h('label', { key: script.id, className: 'qa-check-item' },
                        h('input', { type: 'checkbox', checked: selected.includes(script.id), onChange: () => toggleScript(script.id) }),
                        h('span', null, `${script.id} · ${script.name}`),
                      )),
                    ),
              ),
              h('div', { className: 'qa-form-actions' }, h('button', { className: 'qa-btn qa-btn-primary', disabled: busy }, busy ? '保存中…' : editingId ? '保存修改' : '保存')),
            ),
          )
        : null,
    )
  }

  return {
    WebCasesPage,
    WebReportPage,
    WebOverviewPage,
    WebCoveragePage,
    WebFlowsPage,
    WebSuitesPage,
  }
}
