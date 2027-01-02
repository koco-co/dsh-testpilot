/**
 * dsh-testpilot Web 自动化模块（聚合入口：用例管理与执行抽屉 + 子模块聚合）。
 */
import type React from 'react'
import type { ClientKit } from '../kit.js'
import { buildScriptSyncAiTask } from '../prompts.js'
import { toErrorMessage } from '../../shared/utils.js'
import {
  WEB_BROWSER_LABELS,
  WEB_DEFAULT_BASE_URL,
  WEB_DEFAULT_SOURCE,
  WEB_ORIGIN_LABELS,
  webRunMs,
  webRunScriptId,
  type AutomationBatchItem,
  type EnvItem,
  type RunRecord,
  type WebBrowserKind,
  type WebExecuteResult,
  type WebLoginStateItem,
  type WebRun,
  type WebRunStep,
  type WebScript,
} from './web/types.js'
import { createWebReportsSection } from './web/reports.js'
import { createWebAutonomousSection } from './web/autonomous.js'
import { createWebFlowsSuitesSection } from './web/flows-suites.js'

export function createWebModule(kit: ClientKit) {
  const {
    React,
    h,
    useState,
    useEffect,
    call,
    useLoad,
    useAutoRefresh,
    usePageAction,
    usePageMemory,
    navigateWorkbench,
    confirmDialog,
    startTestModeAiTask,
    nowText,
    formatMs,
    runStatusLabel,
    isRunActive,
    Badge,
    Select,
    ErrorBanner,
    Drawer,
    DrawerSection,
    Modal,
    Seg,
    Kv,
    Empty,
    Field,
    InfoTip,
    EntityRef,
    RowActions,
    FilterBar,
    Pager,
    usePaged,
    TableFrame,
    showToast,
    buildWebScriptAiTask,
  } = kit

  const webStatusText = (status: string | null | undefined): string => (status ? runStatusLabel(status) : '未执行')

  const webRunDuration = (run: RunRecord): string => {
    const ms = webRunMs(run)
    return ms === null ? '—' : formatMs(ms)
  }

  /** 证据 URL：<img>/下载链接无法带 x-tp-token，必须把本机令牌拼到 query。 */
  const webArtifactUrl = (runId: string, path: string, token: string): string => {
    const encoded = path
      .split('/')
      .filter((part) => part.length > 0)
      .map((part) => encodeURIComponent(part))
      .join('/')
    return `/tp/api/artifacts/${encodeURIComponent(runId)}/${encoded}?token=${encodeURIComponent(token)}&workspaceId=${encodeURIComponent(kit.activeWorkspaceId())}`
  }

  /** 拉取一次 bootstrap 令牌，供截图 / trace 链接使用（call 内部已缓存）。 */
  function useArtifactToken(): string {
    const [token, setToken] = useState('')
    useEffect(() => {
      let alive = true
      call('/tp/api/bootstrap')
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
  const artifactFileName = (path: string): string =>
    path
      .split('/')
      .filter((part) => part.length > 0)
      .pop() ?? path
  const artifactCaption = (path: string): string => {
    const name = artifactFileName(path)
    if (name === 'final.png') return '最终截图 final.png'
    if (name === 'failure.png') return '失败截图 failure.png'
    return name
  }

  /** 证据区：截图内联 <img>、trace.zip 等文件给下载链接；支持视觉基线设置与像素级 Diff 对比。 */
  function WebEvidence(props: { runId: string; artifacts: string[]; token: string; scriptId?: string }): JSX.Element {
    const [visualBusy, setVisualBusy] = useState<string | null>(null)
    const [visualMsg, setVisualMsg] = useState<Record<string, string>>({})
    const [diffResults, setDiffResults] = useState<
      Record<
        string,
        {
          matched: boolean
          diffPercent: number
          diffPixels: number
          totalPixels: number
          diffArtifactPath: string
          sizeMismatch?: boolean
        }
      >
    >({})
    const artifacts = props.artifacts ?? []
    if (artifacts.length === 0) return h(Empty, { text: '本次运行没有生成截图或 trace 证据。' })
    const images = artifacts.filter(isImageArtifact)
    const files = artifacts.filter((path) => !isImageArtifact(path))
    const setBaseline = async (path: string): Promise<void> => {
      if (!props.scriptId) return
      setVisualBusy(`base:${path}`)
      try {
        await call(`/tp/api/webscripts/${encodeURIComponent(props.scriptId)}/baseline`, {
          method: 'POST',
          body: JSON.stringify({ runId: props.runId, artifactPath: path }),
        })
        setVisualMsg((prev) => ({ ...prev, [path]: '已设为视觉基线' }))
        showToast.success('已将该截图设为视觉基线')
      } catch (err) {
        setVisualMsg((prev) => ({ ...prev, [path]: toErrorMessage(err) }))
      } finally {
        setVisualBusy(null)
      }
    }
    const compareBaseline = async (path: string): Promise<void> => {
      if (!props.scriptId) return
      setVisualBusy(`diff:${path}`)
      try {
        const res = (await call(`/tp/api/webscripts/${encodeURIComponent(props.scriptId)}/visual-diff`, {
          method: 'POST',
          body: JSON.stringify({ runId: props.runId, artifactPath: path }),
        })) as {
          matched: boolean
          diffPercent: number
          diffPixels: number
          totalPixels: number
          diffArtifactPath: string
          sizeMismatch?: boolean
        }
        setDiffResults((prev) => ({ ...prev, [path]: res }))
        setVisualMsg((prev) => ({ ...prev, [path]: '' }))
      } catch (err) {
        setVisualMsg((prev) => ({ ...prev, [path]: toErrorMessage(err) }))
      } finally {
        setVisualBusy(null)
      }
    }
    return h(
      'div',
      { className: 'tp-stack' },
      images.length > 0
        ? h(
            'div',
            { className: 'tp-evidence-grid' },
            images.map((path) => {
              const diff = diffResults[path]
              const isPng = path.toLowerCase().endsWith('.png')
              return h(
                'div',
                { key: path, className: 'tp-evidence-item' },
                h('img', {
                  className: 'tp-evidence-img',
                  src: webArtifactUrl(props.runId, path, props.token),
                  alt: artifactCaption(path),
                }),
                h(
                  'div',
                  { className: 'tp-evidence-caption tp-flex-wrap tp-gap-1' },
                  h('span', null, artifactCaption(path)),
                  h(
                    'div',
                    { className: 'tp-flex-row tp-gap-1' },
                    props.scriptId && isPng
                      ? h(
                          'button',
                          {
                            type: 'button',
                            className: 'tp-btn tp-btn-sm',
                            disabled: visualBusy !== null,
                            onClick: () => {
                              void setBaseline(path)
                            },
                          },
                          visualBusy === `base:${path}` ? '保存中…' : '设为视觉基线',
                        )
                      : null,
                    props.scriptId && isPng
                      ? h(
                          'button',
                          {
                            type: 'button',
                            className: 'tp-btn tp-btn-sm',
                            disabled: visualBusy !== null,
                            onClick: () => {
                              void compareBaseline(path)
                            },
                          },
                          visualBusy === `diff:${path}` ? '比对中…' : '与基线对比',
                        )
                      : null,
                    h(
                      'a',
                      {
                        className: 'tp-link',
                        href: webArtifactUrl(props.runId, path, props.token),
                        target: '_blank',
                        rel: 'noreferrer',
                      },
                      '打开原图',
                    ),
                  ),
                ),
                visualMsg[path]
                  ? h('div', { className: 'tp-hint', style: { padding: '0 8px 6px' } }, visualMsg[path])
                  : null,
                diff
                  ? h(
                      'div',
                      { className: 'tp-surface-box', style: { margin: '4px 8px 8px' } },
                      h(
                        'div',
                        { className: 'tp-flex-row tp-gap-2 tp-flex-wrap tp-mb-1' },
                        h(
                          'span',
                          { className: `tp-pill ${diff.matched ? 'tp-pill-green' : 'tp-pill-red'}` },
                          diff.matched ? '视觉匹配' : '存在视觉差异',
                        ),
                        h(
                          'span',
                          { className: 'tp-mono tp-text-sm' },
                          `差异率 ${diff.diffPercent}%（${diff.diffPixels}/${diff.totalPixels} px）`,
                        ),
                        diff.sizeMismatch ? h('span', { className: 'tp-pill tp-pill-amber' }, '尺寸不一致') : null,
                      ),
                      h('img', {
                        className: 'tp-evidence-img',
                        src: webArtifactUrl(props.runId, diff.diffArtifactPath, props.token),
                        alt: `视觉 Diff：${artifactCaption(path)}`,
                      }),
                    )
                  : null,
              )
            }),
          )
        : null,
      files.length > 0
        ? h(
            'div',
            { className: 'tp-row' },
            files.map((path) =>
              h(
                'a',
                {
                  key: path,
                  className: 'tp-btn',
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
        { className: 'tp-hint' },
        '截图与 trace.zip 等证据由执行器生成；trace.zip 下载前已对 Authorization/Cookie/JWT 等凭据做脱敏处理，但仍可能含被测系统响应数据，请妥善保管。',
      ),
    )
  }

  function WebStepsTable(props: { steps: WebRunStep[] }): JSX.Element {
    if (props.steps.length === 0) return h(Empty, { text: '没有步骤记录。' })
    return h(
      TableFrame,
      {
        className: 'tp-table',
        tableId: 'web-run-steps',
        narrowMode: 'table',
        columns: [
          { label: '步骤', width: '10%', align: 'left', compact: true },
          { label: '名称', width: '28%', align: 'left' },
          { label: '状态', width: '12%', align: 'center', compact: true },
          { label: '耗时', width: '12%', align: 'right', compact: true },
          { label: '错误', width: '38%', align: 'left' },
        ],
      },
      h(
        'tbody',
        null,
        props.steps.map((step) =>
          h(
            'tr',
            { key: `${step.index}-${step.nodeId}` },
            h('td', null, h('span', { className: 'tp-mono' }, step.nodeId ?? `N${step.index + 1}`)),
            h('td', null, step.name),
            h('td', null, h(Badge, { status: step.status })),
            h('td', null, h('span', { className: 'tp-mono' }, formatMs(step.ms))),
            h(
              'td',
              { className: 'tp-break' },
              step.error ?? '—',
              step.errorDetail
                ? h(
                    'details',
                    { className: 'tp-error-detail' },
                    h('summary', null, '查看详情'),
                    h('pre', { className: 'tp-error-detail-text' }, step.errorDetail),
                  )
                : null,
            ),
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
    const detail = useLoad<{ item: WebScript } | null>(
      () =>
        props.scriptId ? call<{ item: WebScript }>(`/tp/api/webscripts/${props.scriptId}`) : Promise.resolve(null),
      [props.scriptId],
    )
    const script = detail.data?.item ?? null
    const [name, setName] = useState('')
    const [description, setDescription] = useState('')
    const [headless, setHeadless] = useState(true)
    const [browser, setBrowser] = useState<WebBrowserKind>('chromium')
    const [source, setSource] = useState('')
    const [sourceCaseId, setSourceCaseId] = useState('')
    const [showCodegen, setShowCodegen] = useState(false)
    const [codegenUrl, setCodegenUrl] = useState('')
    const [codegenBusy, setCodegenBusy] = useState(false)
    const cases = useLoad<{
      items: Array<{ id: string; title: string; kind: string; status: string; webScriptId?: string | null }>
    }>(() => call('/tp/api/cases'), [])
    const webEnvs = useLoad<{ items: Array<{ id: string; name: string; baseUrl: string }> }>(
      () => call('/tp/api/environments?scope=web'),
      [],
    )
    const [initialized, setInitialized] = useState(isCreate)
    const [busy, setBusy] = useState(false)
    const [error, setError] = useState<string | null>(null)

    useEffect(() => {
      if (!codegenUrl && webEnvs.data?.items?.[0]?.baseUrl) {
        setCodegenUrl(webEnvs.data.items[0].baseUrl)
      }
    }, [codegenUrl, webEnvs.data])

    const startCodegen = async (): Promise<void> => {
      const target = codegenUrl.trim()
      if (!target || !/^https?:\/\//i.test(target)) {
        setError('请填写以 http:// 或 https:// 开头的录制地址')
        return
      }
      setCodegenBusy(true)
      setError(null)
      try {
        const matchedEnv = (webEnvs.data?.items ?? []).find((e) => target.startsWith(e.baseUrl.replace(/\/+$/, '')))
        const data = await call('/tp/api/webscripts/codegen', {
          method: 'POST',
          body: JSON.stringify({
            url: target,
            ...(matchedEnv ? { environmentId: matchedEnv.id } : {}),
          }),
        })
        if (data.empty || !data.source) {
          showToast.info('未检测到录制操作，脚本源码保持不变')
        } else {
          setSource(String(data.source))
          setFieldErrors((p) => ({ ...p, source: '' }))
          setShowCodegen(false)
          showToast.success('已自动回填 Playwright 录制脚本')
        }
      } catch (err) {
        setError(toErrorMessage(err))
      } finally {
        setCodegenBusy(false)
      }
    }

    useEffect(() => {
      if (initialized || !script) return
      setName(script.name)
      setDescription(script.description)
      setHeadless(script.headless)
      setBrowser(script.browser ?? 'chromium')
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
        const basePayload = {
          name: name.trim(),
          description: description.trim(),
          source,
          headless,
          browser,
          sourceCaseId: sourceCaseId || null,
        }
        if (isCreate) {
          await call('/tp/api/webscripts', { method: 'POST', body: JSON.stringify(basePayload) })
        } else {
          const scriptVersion = (script as (typeof script & { version?: number }) | undefined)?.version
          await call(`/tp/api/webscripts/${props.scriptId as string}`, {
            method: 'PATCH',
            body: JSON.stringify({
              ...basePayload,
              ...(typeof scriptVersion === 'number' ? { expectedVersion: scriptVersion } : {}),
            }),
          })
        }
        showToast.success(isCreate ? '已新建 Web 脚本' : '已保存 Web 脚本')
        props.onSaved()
        props.onClose()
      } catch (err) {
        setError(toErrorMessage(err))
      } finally {
        setBusy(false)
      }
    }

    const readOnlyView = props.readOnly && !isCreate

    const form = h(
      'div',
      { className: 'tp-stack' },
      h(
        Field,
        { label: '脚本名称' },
        h('input', {
          className: `tp-input${fieldErrors.name ? ' tp-input-err' : ''}`,
          value: name,
          placeholder: '例如：首页冒烟巡检',
          onChange: (event) => {
            setName(event.target.value)
            setFieldErrors((p) => ({ ...p, name: '' }))
          },
        }),
        fieldErrors.name ? h('div', { className: 'tp-field-err' }, fieldErrors.name) : null,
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
          Select,
          {
            value: sourceCaseId,
            onChange: (event: React.ChangeEvent<HTMLSelectElement>) => setSourceCaseId(event.target.value),
          },
          h('option', { value: '' }, '不关联'),
          (cases.data?.items ?? [])
            .filter((item) => !item.webScriptId || item.id === sourceCaseId)
            .map((item) => h('option', { key: item.id, value: item.id }, `${item.id} · ${item.title}`)),
        ),
        h('div', { className: 'tp-hint' }, '关联后可在功能用例详情直接跳转本脚本，并记录双向来源。'),
      ),
      h(
        Field,
        { label: '默认浏览器' },
        h(
          Select,
          {
            className: 'tp-select',
            value: browser,
            onChange: (event: React.ChangeEvent<HTMLSelectElement>) => setBrowser(event.target.value as WebBrowserKind),
          },
          h('option', { value: 'chromium' }, 'Chromium（本机 Chrome）'),
          h('option', { value: 'firefox' }, 'Firefox'),
          h('option', { value: 'webkit' }, 'WebKit'),
        ),
      ),
      h(
        'label',
        { className: 'tp-check' },
        h('input', { type: 'checkbox', checked: headless, onChange: (event) => setHeadless(event.target.checked) }),
        '无头模式执行（headless）',
      ),
      h(
        Field,
        { label: '脚本源码（TypeScript）' },
        h(
          'div',
          { className: 'tp-web-editor-meta' },
          h('span', { className: 'tp-hint' }, '可用 page、baseUrl、step、assert；执行默认 headless、超时 60s。'),
          h(
            'div',
            { className: 'tp-flex-row tp-gap-1' },
            h(
              'button',
              {
                type: 'button',
                className: 'tp-btn',
                disabled: codegenBusy,
                onClick: () => setShowCodegen((v) => !v),
                title: '唤起本机 Playwright 录制器并自动回填脚本源码',
              },
              codegenBusy ? '录制中…' : '录制脚本',
            ),
            h(
              'button',
              { type: 'button', className: 'tp-btn', onClick: () => setSource(WEB_DEFAULT_SOURCE) },
              '插入示例',
            ),
          ),
        ),
        showCodegen
          ? h(
              'div',
              { className: 'tp-panel tp-p-3 tp-mb-2' },
              h(
                'div',
                { className: 'tp-flex-row tp-gap-2' },
                h('input', {
                  className: 'tp-input tp-flex-1',

                  value: codegenUrl,
                  placeholder: '输入录制目标地址（如 http://127.0.0.1:18082）',
                  'aria-label': '录制目标地址',
                  disabled: codegenBusy,
                  onChange: (event: React.ChangeEvent<HTMLInputElement>) => setCodegenUrl(event.target.value),
                }),
                h(
                  'button',
                  {
                    type: 'button',
                    className: 'tp-btn',
                    disabled: codegenBusy || !codegenUrl.trim(),
                    onClick: () => {
                      void startCodegen()
                    },
                  },
                  codegenBusy ? '等待关闭录制窗口…' : '开始录制',
                ),
              ),
              h(
                'div',
                { className: 'tp-hint tp-mt-1' },
                codegenBusy
                  ? '已打开本机 Playwright 录制窗口：在浏览器中完成点击/输入后关闭窗口，脚本会自动转换并回填到下方编辑器。'
                  : '仅允许回环地址或已在安全白名单放行的目标站点；关闭录制窗口后自动转换为 TestPilot 标准脚本。',
              ),
            )
          : null,
        h('textarea', {
          className: `tp-web-editor${fieldErrors.source ? ' tp-input-err' : ''}`,
          value: source,
          spellCheck: false,
          placeholder: WEB_DEFAULT_SOURCE,
          onChange: (event: React.ChangeEvent<HTMLTextAreaElement>) => {
            setSource(event.target.value)
            setFieldErrors((p) => ({ ...p, source: '' }))
          },
        }),
        fieldErrors.source ? h('div', { className: 'tp-field-err' }, fieldErrors.source) : null,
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
          { className: 'tp-kv' },
          h(Kv, { label: '脚本 ID' }, h('span', { className: 'tp-mono' }, script ? script.id : String(props.scriptId))),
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
        h('pre', { className: 'tp-code', style: { maxHeight: 420 } }, script ? script.source : ''),
      ),
      h(
        'div',
        { className: 'tp-hint' },
        '执行时自动启动无头浏览器（默认超时 60 秒），页面截图与操作轨迹会完整保存至测试报告。',
      ),
    )

    const drawerFooter = readOnlyView
      ? script
        ? h(
            'div',
            { className: 'tp-drawer-foot-split' },
            h('span', { className: 'tp-hint tp-mono' }, script.id),
            h(
              'div',
              { className: 'tp-drawer-foot-group' },
              h('button', { type: 'button', className: 'tp-btn', onClick: props.onClose }, '关闭'),
              h(
                'button',
                { type: 'button', className: 'tp-btn tp-btn-primary', onClick: () => props.onExecute(script) },
                '执行脚本',
              ),
            ),
          )
        : undefined
      : isCreate || initialized
        ? h(
            'div',
            { className: 'tp-drawer-foot-split' },
            h('span', { className: 'tp-hint' }, '保存后可在列表中执行；执行记录会写入「测试报告」。'),
            h(
              'div',
              { className: 'tp-drawer-foot-group' },
              h('button', { type: 'button', className: 'tp-btn', onClick: props.onClose, disabled: busy }, '取消'),
              h(
                'button',
                { type: 'button', className: 'tp-btn tp-btn-primary', onClick: () => void save(), disabled: busy },
                busy ? '保存中…' : '保存',
              ),
            ),
          )
        : undefined

    return h(
      Drawer,
      {
        title: isCreate ? '新建脚本' : `脚本详情 ${props.scriptId as string}`,
        subtitle: script ? script.name : '用 Playwright 脚本维护 Web 自动化步骤',
        wide: true,
        backdropDismiss: readOnlyView,
        dirty:
          !readOnlyView &&
          (isCreate
            ? Boolean(name.trim() || description.trim() || source.trim())
            : Boolean(
                script &&
                (name !== script.name ||
                  description !== (script.description ?? '') ||
                  source !== script.source ||
                  headless !== script.headless),
              )),
        headerExtra: readOnlyView
          ? h('button', { type: 'button', className: 'tp-btn', onClick: props.onEdit }, '编辑')
          : null,
        onClose: props.onClose,
        footer: drawerFooter,
      },
      h(ErrorBanner, { error: detail.error }),
      h(ErrorBanner, { error }),
      readOnlyView
        ? !script
          ? h(Empty, { text: detail.loading ? '加载中…' : '加载不到脚本。' })
          : readOnlyBody
        : !isCreate && !initialized
          ? h(Empty, { text: detail.loading ? '加载中…' : '加载不到脚本。' })
          : form,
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
    const [browser, setBrowser] = useState<WebBrowserKind>(props.script.browser ?? 'chromium')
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
        const body: Record<string, unknown> = { timeoutMs: 60_000, browser }
        if (props.script.status === 'draft') {
          body.trialRun = true
        }
        if (environmentId) body.environmentId = environmentId
        if (!environmentId) body.baseUrl = baseUrl.trim() || WEB_DEFAULT_BASE_URL
        const data = await call(`/tp/api/webscripts/${props.script.id}/execute${background ? '?async=1' : ''}`, {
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
        setError(toErrorMessage(err))
      } finally {
        setBusy(false)
      }
    }

    const params = h(
      'div',
      { className: 'tp-stack' },
      props.environments.length > 0
        ? h(
            Field,
            { label: '测试环境' },
            h(
              Select,
              {
                className: 'tp-select',
                value: environmentId,
                onChange: (event: React.ChangeEvent<HTMLSelectElement>) => setEnvironmentId(event.target.value),
              },
              h('option', { value: '' }, '不使用环境（手填 baseUrl）'),
              props.environments.map((env) =>
                h('option', { key: env.id, value: env.id }, `${env.name}（${env.baseUrl}）`),
              ),
            ),
          )
        : h('div', { className: 'tp-hint' }, '没有可选测试环境，请手填回环 baseUrl（例如 http://127.0.0.1:4173）。'),
      environmentId === ''
        ? h(
            Field,
            { label: 'baseUrl（仅允许回环地址）' },
            h('input', {
              className: 'tp-input',
              value: baseUrl,
              placeholder: WEB_DEFAULT_BASE_URL,
              onChange: (event) => setBaseUrl(event.target.value),
            }),
          )
        : h(
            'div',
            { className: 'tp-hint' },
            `将使用环境 ${selectedEnv ? selectedEnv.name : ''} 的 baseUrl：${selectedEnv ? selectedEnv.baseUrl : ''}`,
          ),
      h(
        Field,
        { label: '执行浏览器' },
        h(
          Select,
          {
            className: 'tp-select',
            value: browser,
            onChange: (event: React.ChangeEvent<HTMLSelectElement>) => setBrowser(event.target.value as WebBrowserKind),
          },
          (['chromium', 'firefox', 'webkit'] as WebBrowserKind[]).map((b) =>
            h('option', { key: b, value: b }, WEB_BROWSER_LABELS[b]),
          ),
        ),
      ),
      h(
        'label',
        { className: 'tp-check' },
        h('input', {
          type: 'checkbox',
          checked: background,
          onChange: (event: React.ChangeEvent<HTMLInputElement>) => setBackground(event.target.checked),
        }),
        '后台执行（可离开此页）',
      ),
      background
        ? h(
            'div',
            { className: 'tp-hint' },
            '勾选后立即返回「自动化用例」，运行在后台排队/执行；可在「测试报告」查看进度或取消。',
          )
        : h('div', { className: 'tp-hint' }, '不勾选为同步执行：需要停留在此抽屉等待 Playwright 结果。'),
    )

    const outcome =
      run && result
        ? h(
            React.Fragment,
            null,
            h(
              DrawerSection,
              { title: '执行结果' },
              h(
                'div',
                { className: 'tp-run-summary' },
                h(Badge, { status: result.status }),
                h(
                  'span',
                  { className: 'tp-hint' },
                  '耗时 ',
                  h('span', { className: 'tp-mono' }, formatMs(result.durationMs)),
                ),
                h(
                  'span',
                  { className: 'tp-hint' },
                  '浏览器 ',
                  h('span', { className: 'tp-mono' }, result.browser || '—'),
                ),
                h('span', { className: 'tp-hint' }, '运行记录 ', h('span', { className: 'tp-mono' }, run.id)),
              ),
              result.error ? h('div', { className: 'tp-error' }, result.error) : null,
              h('div', { className: 'tp-hint' }, `本次执行已写入运行记录 ${run.id}，可在「测试报告」查看。`),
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
        footer: h(
          'div',
          { className: 'tp-drawer-foot-split' },
          h('span', { className: 'tp-hint' }, background ? '后台异步执行' : '同步等待执行结果（超时 60s）'),
          h(
            'div',
            { className: 'tp-drawer-foot-group' },
            h('button', { type: 'button', className: 'tp-btn', onClick: props.onClose }, '关闭'),
            h(
              'button',
              { type: 'button', className: 'tp-btn tp-btn-primary', onClick: () => void execute(), disabled: busy },
              busy
                ? background
                  ? '启动中…'
                  : '执行中…'
                : props.script.status === 'draft'
                  ? '试跑（L2 确认）'
                  : background
                    ? '后台执行'
                    : '开始执行',
            ),
          ),
        ),
      },
      h(ErrorBanner, { error }),
      h(
        DrawerSection,
        { title: busy ? '执行中…' : '执行参数' },
        busy ? h('div', { className: 'tp-hint' }, '正在启动 Playwright 执行脚本，默认超时 60s，请稍候…') : params,
      ),
      outcome,
    )
  }

  /** 「自动化用例」页：脚本列表 + 新建/查看/编辑 + 执行抽屉。 */
  function WebCasesPage(): JSX.Element {
    const scriptsQuery = useLoad<{ items: WebScript[] }>(() => call('/tp/api/webscripts?limit=200'), [])
    const runsQuery = useLoad<{ items: RunRecord[] }>(() => call('/tp/api/runs?kind=web&limit=100'), [])
    const envsQuery = useLoad<{ items: EnvItem[] }>(() => call('/tp/api/environments'), [])
    const casesQuery = useLoad<{ items: Array<{ id: string; title: string }> }>(
      () => call('/tp/api/cases?limit=200'),
      [],
    )
    const modulesQuery = useLoad<{ items: Array<{ id: string; name: string }> }>(
      () => call('/tp/api/function-modules'),
      [],
    )
    const loginStatesQuery = useLoad<{ items: WebLoginStateItem[] }>(() => call('/tp/api/web/login-states'), [])
    const batchesQuery = useLoad<{ items: AutomationBatchItem[] }>(() => call('/tp/api/automation-batches'), [])
    const [casesTab, setCasesTab] = useState<'formal' | 'recording' | 'drafts' | 'trash'>('formal')
    const [selectedMod, setSelectedMod] = useState<string>('')
    const [modSearch, setModSearch] = useState('')
    const [envFilter, setEnvFilter] = useState('')
    const [originFilter, setOriginFilter] = useState('')
    const [selectedIds, setSelectedIds] = useState<string[]>([])
    const [aiRecOpen, setAiRecOpen] = useState(false)
    const [aiRecName, setAiRecName] = useState('')
    const [aiRecGoal, setAiRecGoal] = useState('')
    const [aiRecEnv, setAiRecEnv] = useState('')
    const [aiRecMod, setAiRecMod] = useState('')
    const [aiRecState, setAiRecState] = useState('')
    const [aiRecBusy, setAiRecBusy] = useState(false)
    const [manualRecOpen, setManualRecOpen] = useState(false)
    const [manualRecUrl, setManualRecUrl] = useState('')
    const [manualRecBusy, setManualRecBusy] = useState(false)
    const [suiteModalOpen, setSuiteModalOpen] = useState(false)
    const [suiteName, setSuiteName] = useState('')
    const [suiteConfirmDrafts, setSuiteConfirmDrafts] = useState(false)
    const [suiteBusy, setSuiteBusy] = useState(false)
    const [editor, setEditor] = useState<{ scriptId: string | null; readOnly: boolean } | null>(null)
    usePageAction('web:new-script', () => setEditor({ scriptId: null, readOnly: false }))
    const [execScript, setExecScript] = useState<WebScript | null>(null)
    const [query, setQuery] = usePageMemory('web-scripts:query', '')
    const [modeFilter, setModeFilter] = usePageMemory<'' | 'headless' | 'headed'>('web-scripts:mode', '')
    const [actionError, setActionError] = useState<string | null>(null)
    /** 后台执行启动后的提示：报告页会轮询同一运行，这里只提示入口。 */
    const [bgNotice, setBgNotice] = useState<string | null>(null)
    const [exploreOpen, setExploreOpen] = useState(false)
    const [exploreUrl, setExploreUrl] = useState('')
    const [exploreMaxSteps, setExploreMaxSteps] = useState(10)
    const [exploreBusy, setExploreBusy] = useState(false)
    const [exploreResult, setExploreResult] = useState<{
      runId: string
      status: string
      error: string | null
      stepCount: number
    } | null>(null)
    const runControlledExplore = async (): Promise<void> => {
      const target = exploreUrl.trim() || environments[0]?.baseUrl || ''
      if (!target || !/^https?:\/\//i.test(target)) {
        setActionError('请填写以 http:// 或 https:// 开头的受控巡检地址')
        return
      }
      setExploreBusy(true)
      setActionError(null)
      setExploreResult(null)
      try {
        const data = (await call('/tp/api/webscripts/explore', {
          method: 'POST',
          body: JSON.stringify({ url: target, maxSteps: exploreMaxSteps }),
        })) as { run?: { id: string; status: string; error?: string | null; steps?: unknown[] } }
        if (data.run) {
          setExploreResult({
            runId: data.run.id,
            status: data.run.status,
            error: data.run.error ?? null,
            stepCount: Array.isArray(data.run.steps) ? data.run.steps.length : 0,
          })
          runsQuery.reload()
        }
      } catch (err) {
        setActionError(toErrorMessage(err))
      } finally {
        setExploreBusy(false)
      }
    }
    const scripts = scriptsQuery.data?.items ?? []
    const environments = envsQuery.data?.items ?? []
    const funcModules = modulesQuery.data?.items ?? []
    const loginStates = loginStatesQuery.data?.items ?? []
    const recBatches = batchesQuery.data?.items ?? []
    const caseById = new Map((casesQuery.data?.items ?? []).map((c) => [c.id, c.title]))
    const envById = new Map(environments.map((e) => [e.id, e.name]))
    const stateById = new Map(loginStates.map((s) => [s.id, s.name]))
    const formalScripts = scripts.filter((s) => !s.deletedAt && (s.status ?? 'confirmed') === 'confirmed')
    const draftScripts = scripts.filter((s) => !s.deletedAt && (s.status ?? 'confirmed') !== 'confirmed')
    const trashScripts = scripts.filter((s) => Boolean(s.deletedAt))
    const activePool =
      casesTab === 'drafts' ? draftScripts : casesTab === 'trash' ? trashScripts : formalScripts
    const countSteps = (src: string): number => (src.match(/\bstep\s*\(/g) ?? []).length
    const countAsserts = (src: string): number => (src.match(/\bassert\s*\(/g) ?? []).length
    // host 已支持 kind 过滤；再在前端兜底过滤，兼容旧 host。
    const webRuns = (runsQuery.data?.items ?? []).filter((item) => item.kind === 'web')
    const kw = query.trim().toLowerCase()
    const filteredScripts = activePool.filter((s) => {
      if (selectedMod === '__none__' && s.moduleId) return false
      if (selectedMod && selectedMod !== '__none__' && s.moduleId !== selectedMod) return false
      if (envFilter && s.environmentId !== envFilter) return false
      if (originFilter && (s.originKind ?? 'manual') !== originFilter) return false
      if (modeFilter === 'headless' && !s.headless) return false
      if (modeFilter === 'headed' && s.headless) return false
      if (kw && !`${s.id} ${s.name} ${s.description ?? ''} ${s.sourceCaseId ?? ''}`.toLowerCase().includes(kw))
        return false
      return true
    })
    const pagedScripts = usePaged(filteredScripts)
    const refresh = (): void => {
      scriptsQuery.reload()
      runsQuery.reload()
      envsQuery.reload()
      batchesQuery.reload()
      loginStatesQuery.reload()
    }
    const toggleSelect = (id: string): void => {
      setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]))
    }
    const confirmDraft = async (script: WebScript): Promise<void> => {
      setActionError(null)
      try {
        await call(`/tp/api/webscripts/${encodeURIComponent(script.id)}`, {
          method: 'PATCH',
          body: JSON.stringify({ status: 'confirmed' }),
        })
        showToast.success(`已确认转正：${script.id}`)
        refresh()
      } catch (err) {
        setActionError(toErrorMessage(err))
      }
    }
    const trashScript = async (script: WebScript): Promise<void> => {
      setActionError(null)
      try {
        await call(`/tp/api/webscripts/${encodeURIComponent(script.id)}/trash`, { method: 'POST', body: '{}' })
        showToast.success(`已移入回收站：${script.id}`)
        setSelectedIds((prev) => prev.filter((x) => x !== script.id))
        refresh()
      } catch (err) {
        setActionError(toErrorMessage(err))
      }
    }
    const restoreScript = async (script: WebScript): Promise<void> => {
      setActionError(null)
      try {
        await call(`/tp/api/webscripts/${encodeURIComponent(script.id)}/restore`, { method: 'POST', body: '{}' })
        showToast.success(`已从回收站恢复：${script.id}`)
        refresh()
      } catch (err) {
        setActionError(toErrorMessage(err))
      }
    }
    const submitAiRecord = async (e: React.FormEvent): Promise<void> => {
      e.preventDefault()
      setAiRecBusy(true)
      setActionError(null)
      try {
        const res = (await call('/tp/api/webscripts/ai-record', {
          method: 'POST',
          body: JSON.stringify({
            name: aiRecName.trim() || undefined,
            goal: aiRecGoal.trim(),
            environmentId: aiRecEnv || environments[0]?.id || undefined,
            moduleId: aiRecMod || null,
            loginStateId: aiRecState || null,
          }),
        })) as { item?: { id: string } }
        setAiRecOpen(false)
        setAiRecName('')
        setAiRecGoal('')
        setCasesTab('drafts')
        showToast.success(`AI 录制已生成草稿：${res.item?.id ?? ''}`)
        refresh()
      } catch (err) {
        setActionError(toErrorMessage(err))
      } finally {
        setAiRecBusy(false)
      }
    }
    const submitManualRecord = async (e: React.FormEvent): Promise<void> => {
      e.preventDefault()
      setManualRecBusy(true)
      setActionError(null)
      try {
        await call('/tp/api/webscripts/codegen', {
          method: 'POST',
          body: JSON.stringify({ url: manualRecUrl.trim(), environmentId: environments[0]?.id || undefined }),
        })
        setManualRecOpen(false)
        setCasesTab('recording')
        refresh()
      } catch (err) {
        setActionError(toErrorMessage(err))
      } finally {
        setManualRecBusy(false)
      }
    }
    const submitSaveSuite = async (e: React.FormEvent): Promise<void> => {
      e.preventDefault()
      setSuiteBusy(true)
      setActionError(null)
      try {
        const res = (await call('/tp/api/webscripts/save-suite', {
          method: 'POST',
          body: JSON.stringify({
            name: suiteName.trim(),
            webScriptIds: selectedIds,
            confirmDrafts: suiteConfirmDrafts,
          }),
        })) as { item?: { id: string } }
        setSuiteModalOpen(false)
        setSuiteName('')
        setSelectedIds([])
        showToast.success(`已保存为测试套件：${res.item?.id ?? ''}`)
      } catch (err) {
        setActionError(toErrorMessage(err))
      } finally {
        setSuiteBusy(false)
      }
    }
    const removeScript = async (script: WebScript): Promise<void> => {
      const ok = await confirmDialog(`删除 Web 脚本「${script.name}」？历史运行记录会保留。`, {
        title: '删除 Web 脚本',
        confirmLabel: '删除脚本',
        danger: true,
      })
      if (!ok) return
      setActionError(null)
      try {
        await call(`/tp/api/webscripts/${encodeURIComponent(script.id)}`, { method: 'DELETE' })
        setBgNotice(`Web 脚本 ${script.id} 已删除`)
        scriptsQuery.reload()
      } catch (err) {
        setActionError(toErrorMessage(err))
      }
    }
    const lastRunOf = (script: WebScript): RunRecord | null =>
      webRuns.find((item) => item.id === script.lastRunId) ??
      webRuns.find((item) => webRunScriptId(item) === script.id) ??
      null
    /** 列表里有排队/执行中的 Web 运行就每 2s 刷新，结束后自动停止。 */
    useAutoRefresh(
      webRuns.some((item) => isRunActive(item.status)),
      runsQuery.reload,
      2000,
    )

    const list = scriptsQuery.loading
      ? h('div', { className: 'tp-empty' }, '加载中…')
      : scriptsQuery.error
        ? h(ErrorBanner, { error: scriptsQuery.error })
        : activePool.length === 0
          ? h(Empty, {
              text:
                casesTab === 'trash'
                  ? '回收站为空'
                  : casesTab === 'drafts'
                    ? '暂无历史草稿'
                    : '暂无 Web 脚本',
              hint:
                casesTab === 'trash'
                  ? '移入回收站的用例可在这里恢复或彻底删除。'
                  : '点击右上角「新建脚本」或「AI 录制生成」创建 Web 自动化脚本。',
            })
          : filteredScripts.length === 0
            ? h(Empty, { text: '暂无匹配的 Web 脚本', hint: '请调整搜索词或筛选条件。' })
            : h(
                'div',
                { className: 'tp-web-list' },
                pagedScripts.items.map((script) => {
                  const lastRun = lastRunOf(script)
                  const syncStatus = (script as WebScript & { syncStatus?: string }).syncStatus
                  const origin = script.originKind ?? (script.createdBy === 'ai' ? 'ai_record' : 'manual')
                  const stepCnt = countSteps(script.source)
                  const assertCnt = countAsserts(script.source)
                  return h(
                    'div',
                    { key: script.id, className: 'tp-web-row' },
                    h(
                      'div',
                      { className: 'tp-web-row-top' },
                      casesTab !== 'trash'
                        ? h('input', {
                            type: 'checkbox',
                            'aria-label': `选择 ${script.id}`,
                            checked: selectedIds.includes(script.id),
                            onChange: () => toggleSelect(script.id),
                            style: { marginTop: 4 },
                          })
                        : null,
                      h(
                        'div',
                        { className: 'tp-web-main' },
                        h(
                          'div',
                          { className: 'tp-web-line' },
                          h('span', { className: 'tp-web-name' }, script.name),
                          h('span', { className: 'tp-pill tp-pill-gray' }, WEB_ORIGIN_LABELS[origin] ?? origin),
                          syncStatus && syncStatus !== 'synced'
                            ? h(
                                'span',
                                { className: 'tp-pill tp-pill-amber' },
                                syncStatus === 'pending_sync'
                                  ? '待同步'
                                  : syncStatus === 'upstream_deprecated'
                                    ? '上游已废弃'
                                    : '上游变更预警',
                              )
                            : null,
                          lastRun
                            ? h(Badge, { status: lastRun.status })
                            : h(
                                'span',
                                { className: 'tp-badge tp-badge-deprecated' },
                                script.status === 'draft' ? '草稿 · 待确认' : '未执行',
                              ),
                          h('span', { className: 'tp-mono' }, script.id),
                        ),
                        script.description ? h('div', { className: 'tp-web-desc' }, script.description) : null,
                        h(
                          'div',
                          { className: 'tp-web-meta' },
                          h('span', null, `${stepCnt} 步 · ${assertCnt} 项断言`),
                          script.environmentId
                            ? h('span', null, `环境：${envById.get(script.environmentId) ?? script.environmentId}`)
                            : null,
                          script.loginStateId
                            ? h('span', null, `登录态：${stateById.get(script.loginStateId) ?? script.loginStateId}`)
                            : null,
                          h(
                            'span',
                            null,
                            `最近执行：${lastRun ? `${lastRun.id} · ${nowText(lastRun.startedAt)}` : '未执行'}`,
                          ),
                          script.sourceCaseId
                            ? h(EntityRef, {
                                id: script.sourceCaseId,
                                name: caseById.get(script.sourceCaseId) ?? script.sourceCaseId,
                                onClick: () => navigateWorkbench('testsuite', 'cases'),
                              })
                            : null,
                          h('span', null, script.headless ? 'Headless' : '有头模式'),
                        ),
                      ),
                      h(
                        'div',
                        { className: 'tp-table-actions' },
                        casesTab === 'trash'
                          ? h(RowActions, {
                              direct: [
                                {
                                  label: '恢复',
                                  onClick: () => {
                                    void restoreScript(script)
                                  },
                                },
                              ],
                              overflow: [
                                {
                                  label: '彻底删除',
                                  danger: true,
                                  onClick: () => {
                                    void removeScript(script)
                                  },
                                },
                              ],
                            })
                          : h(RowActions, {
                              direct: [
                                { label: '执行', onClick: () => setExecScript(script) },
                                casesTab === 'drafts'
                                  ? {
                                      label: '确认转正',
                                      onClick: () => {
                                        void confirmDraft(script)
                                      },
                                    }
                                  : { label: '编辑', onClick: () => setEditor({ scriptId: script.id, readOnly: false }) },
                              ],
                              overflow: [
                                { label: '查看详情', onClick: () => setEditor({ scriptId: script.id, readOnly: true }) },
                                casesTab === 'drafts'
                                  ? { label: '编辑', onClick: () => setEditor({ scriptId: script.id, readOnly: false }) }
                                  : null,
                                syncStatus === 'pending_sync' || syncStatus === 'upstream_warning'
                                  ? {
                                      label: 'AI 对比更新',
                                      onClick: () => {
                                        void buildScriptSyncAiTask(call, 'web', {
                                          id: script.id,
                                          name: script.name,
                                          sourceCaseId: script.sourceCaseId,
                                          syncStatus,
                                        }).then((task) => startTestModeAiTask(task))
                                      },
                                    }
                                  : null,
                                {
                                  label: '移入回收站',
                                  danger: true,
                                  onClick: () => {
                                    void trashScript(script)
                                  },
                                },
                              ],
                            }),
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
        { className: 'tp-head tp-flex-end' },
        h(
          'div',
          { className: 'tp-row' },
          h(
            'button',
            { type: 'button', className: 'tp-btn', onClick: refresh, disabled: scriptsQuery.loading },
            '刷新',
          ),
          h(
            'button',
            {
              type: 'button',
              className: 'tp-btn',
              onClick: () => {
                void startTestModeAiTask(buildWebScriptAiTask(scripts.length, environments)).catch((err: unknown) =>
                  setBgNotice(toErrorMessage(err)),
                )
              },
              title: '新开测试模式会话并发送脚本生成提示词',
            },
            'AI 生成脚本',
          ),
          h(
            'button',
            {
              type: 'button',
              className: 'tp-btn',
              onClick: () => {
                if (!manualRecUrl && environments[0]?.baseUrl) setManualRecUrl(environments[0].baseUrl)
                setManualRecOpen(true)
              },
            },
            '手动录制',
          ),
          h(
            'button',
            {
              type: 'button',
              className: 'tp-btn',
              'data-testid': 'w2-ai-record-btn',
              onClick: () => {
                if (!aiRecEnv && environments[0]?.id) setAiRecEnv(environments[0].id)
                setAiRecOpen(true)
              },
            },
            'AI 录制生成',
          ),
          selectedIds.length > 0
            ? h(
                'button',
                {
                  type: 'button',
                  className: 'tp-btn',
                  'data-testid': 'w2-save-suite-btn',
                  onClick: () => setSuiteModalOpen(true),
                },
                `保存为套件（${selectedIds.length}）`,
              )
            : null,
          h(
            'button',
            {
              type: 'button',
              className: 'tp-btn',
              onClick: () => {
                if (!exploreUrl && environments[0]?.baseUrl) setExploreUrl(environments[0].baseUrl)
                setExploreOpen((v) => !v)
              },
              title: '受控版智能探索巡检（限回环/白名单与步数上限，自动捕获控制台与网络异常）',
            },
            exploreOpen ? '收起巡检' : '智能巡检',
          ),
          h(
            'button',
            {
              type: 'button',
              className: 'tp-btn tp-btn-primary',
              onClick: () => setEditor({ scriptId: null, readOnly: false }),
            },
            '新建脚本',
          ),
        ),
      ),
      exploreOpen
        ? h(
            'div',
            { className: 'tp-panel tp-px-4 tp-py-3 tp-mb-3', 'data-testid': 'web-explore-panel' },
            h(
              'div',
              { className: 'tp-flex-row tp-gap-2 tp-flex-wrap' },
              h('strong', { className: 'tp-text-base' }, '受控智能探索巡检'),
              h('input', {
                className: 'tp-input tp-flex-1',
                style: { minWidth: 220 },
                value: exploreUrl,
                placeholder: '目标站点（仅回环/白名单，如 http://127.0.0.1:18082）',
                'aria-label': '受控巡检目标地址',
                disabled: exploreBusy,
                onChange: (event: React.ChangeEvent<HTMLInputElement>) => setExploreUrl(event.target.value),
              }),
              h('input', {
                type: 'number',
                className: 'tp-input',
                style: { width: 92 },
                min: 1,
                max: 20,
                value: String(exploreMaxSteps),
                'aria-label': '最大探索步数',
                disabled: exploreBusy,
                onChange: (event: React.ChangeEvent<HTMLInputElement>) =>
                  setExploreMaxSteps(Math.min(20, Math.max(1, Number(event.target.value) || 10))),
              }),
              h(
                'button',
                {
                  type: 'button',
                  className: 'tp-btn',
                  disabled: exploreBusy,
                  onClick: () => {
                    void runControlledExplore()
                  },
                },
                exploreBusy ? '巡检中…' : '开始巡检',
              ),
            ),
            h(
              'div',
              { className: 'tp-hint tp-mt-1' },
              '仅遍历同源链接，自动捕获 Console 报错、未捕获异常、HTTP 4xx/5xx、白屏与横向溢出，并落盘为 Web 运行记录。',
            ),
            exploreResult
              ? h(
                  'div',
                  { className: 'tp-surface-box tp-mt-2' },
                  h(
                    'div',
                    { className: 'tp-flex-between tp-flex-wrap tp-gap-2' },
                    h(
                      'div',
                      { className: 'tp-flex-row tp-gap-2' },
                      h(Badge, { status: exploreResult.status }),
                      h('span', { className: 'tp-mono' }, exploreResult.runId),
                      h('span', { className: 'tp-hint tp-m-0' }, `共 ${exploreResult.stepCount} 步`),
                    ),
                    h(
                      'button',
                      {
                        type: 'button',
                        className: 'tp-btn tp-btn-sm',
                        onClick: () => navigateWorkbench('web', 'report'),
                      },
                      '去测试报告查看 →',
                    ),
                  ),
                  exploreResult.error
                    ? h('div', { className: 'tp-hint tp-text-danger tp-mt-1' }, exploreResult.error)
                    : null,
                )
              : null,
          )
        : null,
      h(ErrorBanner, { error: runsQuery.error || envsQuery.error || actionError }),
      bgNotice ? h('div', { className: 'tp-run-live-notice', style: { margin: '0 0 12px' } }, bgNotice) : null,
      h(
        'div',
        { 'data-testid': 'web-cases-tabs', style: { marginBottom: 12 } },
        h(Seg, {
          value: casesTab,
          items: [
            { value: 'formal', label: `正式用例（${formalScripts.length}）` },
            { value: 'recording', label: `录制进度（${recBatches.length}）` },
            { value: 'drafts', label: `历史草稿（${draftScripts.length}）` },
            { value: 'trash', label: `回收站（${trashScripts.length}）` },
          ],
          onChange: (val: string) => {
            setCasesTab(val as 'formal' | 'recording' | 'drafts' | 'trash')
            setSelectedIds([])
          },
        }),
      ),
      casesTab === 'recording'
        ? h(
            'div',
            { className: 'tp-panel' },
            h(
              'div',
              { className: 'tp-panel-head' },
              h('h3', null, `录制进度（${recBatches.length}）`),
            ),
            recBatches.length === 0
              ? h(Empty, { text: '暂无录制记录', hint: '使用「手动录制」或「AI 录制生成」后将在此追踪生成进度与草稿。' })
              : h(
                  TableFrame,
                  {
                    tableId: 'web-record-batches',
                    className: 'tp-table',
                    columns: [
                      { label: '编号', narrow: 'secondary' },
                      { label: '录制任务', narrow: 'primary' },
                      { label: '方式', narrow: 'secondary' },
                      { label: '状态', narrow: 'badge' },
                      { label: '生成脚本', narrow: 'secondary' },
                      { label: '时间', optional: true, narrow: 'hidden' },
                    ],
                  },
                  h(
                    'tbody',
                    null,
                    recBatches.map((b) =>
                      h(
                        'tr',
                        { key: b.id },
                        h('td', { className: 'tp-mono' }, b.id),
                        h(
                          'td',
                          null,
                          h('div', { className: 'tp-cell-title' }, b.name),
                          b.targetUrl ? h('div', { className: 'tp-cell-sub tp-mono' }, b.targetUrl) : null,
                        ),
                        h(
                          'td',
                          null,
                          b.mode === 'ai_record' ? 'AI 录制' : b.mode === 'manual_record' ? '手动录制' : '批量转换',
                        ),
                        h('td', null, h(Badge, { status: b.status === 'finished' ? 'passed' : 'running' })),
                        h(
                          'td',
                          { className: 'tp-mono' },
                          (b.generatedScriptIds ?? []).join('、') || (b.counts ? `${b.counts.generated}/${b.counts.total}` : '—'),
                        ),
                        h('td', { className: 'tp-hint' }, nowText(b.updatedAt)),
                      ),
                    ),
                  ),
                ),
          )
        : h(
            'div',
            { className: 'tp-web-cases-grid' },
            h(
              'aside',
              { className: 'tp-web-mod-tree', 'aria-label': '功能模块筛选' },
              h('strong', { className: 'tp-text-sm', style: { padding: '2px 6px' } }, '功能模块'),
              h('input', {
                className: 'tp-input',
                value: modSearch,
                onChange: (e: React.ChangeEvent<HTMLInputElement>) => setModSearch(e.target.value),
                placeholder: '筛选模块…',
                'aria-label': '筛选功能模块',
                style: { marginBottom: 4 },
              }),
              h(
                'button',
                {
                  type: 'button',
                  className: selectedMod === '' ? 'tp-web-mod-item active' : 'tp-web-mod-item',
                  onClick: () => setSelectedMod(''),
                },
                h('span', null, '全部用例'),
                h('span', { className: 'tp-mono' }, String(activePool.length)),
              ),
              ...funcModules
                .filter((m) => !modSearch.trim() || m.name.toLowerCase().includes(modSearch.trim().toLowerCase()))
                .map((m) =>
                  h(
                    'button',
                    {
                      key: m.id,
                      type: 'button',
                      className: selectedMod === m.id ? 'tp-web-mod-item active' : 'tp-web-mod-item',
                      onClick: () => setSelectedMod(m.id),
                    },
                    h('span', null, m.name),
                    h('span', { className: 'tp-mono' }, String(activePool.filter((s) => s.moduleId === m.id).length)),
                  ),
                ),
              h(
                'button',
                {
                  type: 'button',
                  className: selectedMod === '__none__' ? 'tp-web-mod-item active' : 'tp-web-mod-item',
                  onClick: () => setSelectedMod('__none__'),
                },
                h('span', null, '未分类'),
                h('span', { className: 'tp-mono' }, String(activePool.filter((s) => !s.moduleId).length)),
              ),
            ),
            h(
              'div',
              { className: 'tp-panel' },
              h(
                'div',
                { className: 'tp-panel-head' },
                h(
                  'div',
                  { className: 'tp-flex-row tp-gap-1' },
                  h('h3', null, '脚本列表'),
                  h(InfoTip, { text: '脚本以 TypeScript 保存并支持一键回放，截图与录屏自动归档至「测试报告」。' }),
                ),
                h(
                  'span',
                  { className: 'tp-hint' },
                  `共 ${filteredScripts.length}${filteredScripts.length !== activePool.length ? `/${activePool.length}` : ''} 个脚本 · ${webRuns.length} 条 Web 执行记录`,
                ),
              ),
              h(
                FilterBar,
                {
                  activeCount: [query, modeFilter, envFilter, originFilter].filter(Boolean).length,
                  onReset: () => {
                    setQuery('')
                    setModeFilter('')
                    setEnvFilter('')
                    setOriginFilter('')
                  },
                },
                h('input', {
                  className: 'tp-input tp-filter-search',
                  value: query,
                  onChange: (event: React.ChangeEvent<HTMLInputElement>) => setQuery(event.target.value),
                  placeholder: '搜索脚本编号、名称、说明或来源用例…',
                  'aria-label': '搜索 Web 脚本',
                }),
                h(
                  Select,
                  {
                    className: 'tp-select',
                    value: envFilter,
                    onChange: (e: React.ChangeEvent<HTMLSelectElement>) => setEnvFilter(e.target.value),
                    'aria-label': '按环境筛选',
                  },
                  h('option', { value: '' }, '全部环境'),
                  ...environments.map((e) => h('option', { key: e.id, value: e.id }, e.name)),
                ),
                h(
                  Select,
                  {
                    className: 'tp-select',
                    value: originFilter,
                    onChange: (e: React.ChangeEvent<HTMLSelectElement>) => setOriginFilter(e.target.value),
                    'aria-label': '按来源筛选',
                  },
                  h('option', { value: '' }, '全部来源'),
                  Object.entries(WEB_ORIGIN_LABELS).map(([k, label]) => h('option', { key: k, value: k }, label)),
                ),
                h(
                  Select,
                  {
                    className: 'tp-select',
                    value: modeFilter,
                    onChange: (event: React.ChangeEvent<HTMLSelectElement>) =>
                      setModeFilter(event.target.value as '' | 'headless' | 'headed'),
                    'aria-label': '按执行模式筛选',
                  },
                  h('option', { value: '' }, '全部模式'),
                  h('option', { value: 'headless' }, 'Headless'),
                  h('option', { value: 'headed' }, '有头模式'),
                ),
              ),
              list,
              h(Pager, { page: pagedScripts.page, total: filteredScripts.length, onPage: pagedScripts.setPage }),
            ),
          ),
      aiRecOpen
        ? h(
            Modal,
            {
              title: 'AI 录制生成 Web 用例草稿',
              description: '抓取目标站点真实 DOM 摘要并由当前模型生成 Playwright 脚本草稿（需确认转正）。',
              onClose: () => {
                if (!aiRecBusy) setAiRecOpen(false)
              },
              footer: h(
                React.Fragment,
                null,
                h('button', { type: 'button', className: 'tp-btn', disabled: aiRecBusy, onClick: () => setAiRecOpen(false) }, '取消'),
                h('button', { type: 'submit', form: 'tp-w2-airec-form', className: 'tp-btn tp-btn-primary', disabled: aiRecBusy }, aiRecBusy ? '生成中…' : '开始 AI 录制'),
              ),
            },
            h(
              'form',
              { id: 'tp-w2-airec-form', className: 'tp-stack', onSubmit: (e: React.FormEvent) => void submitAiRecord(e) },
              h(Field, { label: '用例名称（可选）' }, h('input', { className: 'tp-input', value: aiRecName, onChange: (e: React.ChangeEvent<HTMLInputElement>) => setAiRecName(e.target.value), placeholder: '如：商城首页商品搜索' })),
              h(Field, { label: '录制目标（自然语言）' }, h('textarea', { className: 'tp-textarea', required: true, rows: 3, value: aiRecGoal, onChange: (e: React.ChangeEvent<HTMLTextAreaElement>) => setAiRecGoal(e.target.value), placeholder: '描述要验证的用户流程与断言' })),
              h(
                Field,
                { label: '目标环境' },
                h(Select, { className: 'tp-select', value: aiRecEnv, onChange: (e: React.ChangeEvent<HTMLSelectElement>) => setAiRecEnv(e.target.value) }, ...environments.map((env) => h('option', { key: env.id, value: env.id }, `${env.id} · ${env.name}`))),
              ),
              h(
                Field,
                { label: '所属功能模块' },
                h(
                  Select,
                  { className: 'tp-select', value: aiRecMod, onChange: (e: React.ChangeEvent<HTMLSelectElement>) => setAiRecMod(e.target.value) },
                  h('option', { value: '' }, '未分类'),
                  ...funcModules.map((m) => h('option', { key: m.id, value: m.id }, `${m.id} · ${m.name}`)),
                ),
              ),
              h(
                Field,
                { label: '复用登录状态' },
                h(
                  Select,
                  { className: 'tp-select', value: aiRecState, onChange: (e: React.ChangeEvent<HTMLSelectElement>) => setAiRecState(e.target.value) },
                  h('option', { value: '' }, '匿名访问'),
                  ...loginStates.map((st) => h('option', { key: st.id, value: st.id }, `${st.id} · ${st.name}`)),
                ),
              ),
            ),
          )
        : null,
      manualRecOpen
        ? h(
            Modal,
            {
              title: '手动录制（Playwright Codegen）',
              description: '唤起本机 Chrome 录制操作，关闭浏览器后自动登记到「录制进度」。',
              onClose: () => {
                if (!manualRecBusy) setManualRecOpen(false)
              },
              footer: h(
                React.Fragment,
                null,
                h('button', { type: 'button', className: 'tp-btn', disabled: manualRecBusy, onClick: () => setManualRecOpen(false) }, '取消'),
                h('button', { type: 'submit', form: 'tp-w2-manrec-form', className: 'tp-btn tp-btn-primary', disabled: manualRecBusy }, manualRecBusy ? '录制中…' : '启动录制窗口'),
              ),
            },
            h(
              'form',
              { id: 'tp-w2-manrec-form', className: 'tp-stack', onSubmit: (e: React.FormEvent) => void submitManualRecord(e) },
              h(Field, { label: '目标 URL' }, h('input', { className: 'tp-input', required: true, value: manualRecUrl, onChange: (e: React.ChangeEvent<HTMLInputElement>) => setManualRecUrl(e.target.value), placeholder: 'https://shop.mstest.vip/' })),
            ),
          )
        : null,
      suiteModalOpen
        ? h(
            Modal,
            {
              title: `保存为 Web 测试套件（已选 ${selectedIds.length} 条）`,
              onClose: () => {
                if (!suiteBusy) setSuiteModalOpen(false)
              },
              footer: h(
                React.Fragment,
                null,
                h('button', { type: 'button', className: 'tp-btn', disabled: suiteBusy, onClick: () => setSuiteModalOpen(false) }, '取消'),
                h('button', { type: 'submit', form: 'tp-w2-suite-form', className: 'tp-btn tp-btn-primary', disabled: suiteBusy }, suiteBusy ? '保存中…' : '确认保存套件'),
              ),
            },
            h(
              'form',
              { id: 'tp-w2-suite-form', className: 'tp-stack', onSubmit: (e: React.FormEvent) => void submitSaveSuite(e) },
              h(Field, { label: '套件名称' }, h('input', { className: 'tp-input', required: true, value: suiteName, onChange: (e: React.ChangeEvent<HTMLInputElement>) => setSuiteName(e.target.value), placeholder: '如：商城核心冒烟套件' })),
              h(
                'label',
                { className: 'tp-check' },
                h('input', { type: 'checkbox', checked: suiteConfirmDrafts, onChange: (e: React.ChangeEvent<HTMLInputElement>) => setSuiteConfirmDrafts(e.target.checked) }),
                '若含草稿用例，同步确认转正并入套（需界面授权）',
              ),
            ),
          )
        : null,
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

  const { WebReportPage, WebOverviewPage } = createWebReportsSection(kit, {
    useArtifactToken,
    WebEvidence,
    WebStepsTable,
    webStatusText,
    webRunDuration,
  })
  const { WebAutonomousPage } = createWebAutonomousSection(kit, { useArtifactToken })
  const { WebFlowsPage, WebSuitesPage } = createWebFlowsSuitesSection(kit)

  return {
    WebCasesPage,
    WebAutonomousPage,
    WebReportPage,
    WebOverviewPage,
    WebFlowsPage,
    WebSuitesPage,
  }
}
