/**
 * dsh-testpilot 运行详情抽屉（断言明细、缺陷闭环、产物目录定位与 RunDrawer）。
 */
import type React from 'react'
import type { AssertionDisplayItem, ClientKit } from '../kit.js'
import type { BaseRunRecord, RunRecord } from '../modules/run-types.js'
import { isDefectModuleVisible, isRunActive } from '../workbench-config.js'
import { stripStepNumber } from '../step-text.js'
import { copyText } from './clipboard.js'
import { formatPercent, toErrorMessage } from '../../shared/utils.js'

import type { DefectStatus } from '../../shared/entities.js'

interface DefectRecord {
  id: string
  title: string
  status: DefectStatus
  expected?: string
  actual?: string
  steps?: string[]
  runId?: string
  updatedAt?: string
}

export function createRunDrawerSection(kit: ClientKit) {
  const {
    React,
    h,
    useState,
    useEffect,
    call,
    useLoad,
    nowText,
    jsonText,
    getCachedToken,
    activeWorkspaceId,
    downloadFile,
    Drawer,
    DrawerSection,
    Kv,
    Empty,
    Badge,
    Button,
    Modal,
    ErrorBanner,
    AnalysisSection,
    ReportExportSection,
    DefectStatusBadge,
    DEFECT_ACTIONS,
    DrawerNav,
    TableFrame,
    showToast,
  } = kit

  /** 断言明细表：类型 / 预期 / 实际 / 结果。 */
  function AssertionsTable({ items }: { items: AssertionDisplayItem[] }): JSX.Element {
    if (items.length === 0) return h(Empty, { text: '本次运行没有断言。' })
    return h(
      TableFrame,
      {
        className: 'tp-table',
        tableId: 'run-drawer-assertions',
        narrowMode: 'table',
        columns: [
          { label: '类型', width: '18%', align: 'left', compact: true },
          { label: '预期', width: '34%', align: 'left' },
          { label: '实际', width: '34%', align: 'left' },
          { label: '结果', width: '14%', align: 'center', compact: true },
        ],
      },
      h(
        'tbody',
        null,
        items.map((item, index) =>
          h(
            'tr',
            { key: index },
            h(
              'td',
              null,
              h('span', { className: 'tp-mono' }, item.type),
              item.message ? h('div', { className: 'tp-hint' }, item.message) : null,
            ),
            h('td', { className: 'tp-mono tp-break' }, jsonText(item.expected)),
            h('td', { className: 'tp-mono tp-break' }, jsonText(item.actual)),
            h('td', null, h('span', { className: item.ok ? 'tp-pass' : 'tp-fail' }, item.ok ? '通过' : '失败')),
          ),
        ),
      ),
    )
  }

  /** Web 沙箱审计（#152）：至少新运行可从通用运行中心直接核查来源、权限与网络访问。 */
  function WebAuditDetails({ run }: { run: RunRecord }): JSX.Element | null {
    const audit = run.webAudit
    if (!audit) return null
    const source = [
      audit.scriptId,
      audit.scriptName,
      audit.scriptCreator === 'ai' ? 'AI 生成' : '人工创建',
      audit.sourceCaseId || '',
      audit.batchId || '',
    ]
      .filter(Boolean)
      .join(' · ')
    return h(
      DrawerSection,
      { title: 'Web 执行审计' },
      h(
        'dl',
        { className: 'tp-kv' },
        h(Kv, { label: '脚本来源' }, source),
        h(Kv, { label: '权限模式' }, h('span', { className: 'tp-mono' }, audit.permissionMode)),
        h(Kv, { label: '是否访问网络' }, audit.networkAccessed ? '是' : '否'),
      ),
    )
  }

  /** 缺陷区：一键创建；已有缺陷时按 run.defectId 拉取状态并做合法流转。 */
  function DefectSection(props: { run: BaseRunRecord; onChange: (run: RunRecord) => void }): JSX.Element | null {
    const run = props.run as RunRecord
    const defectId = run.defectId ?? null
    const [defect, setDefect] = useState<DefectRecord | null>(null)
    const [loading, setLoading] = useState(false)
    const [busy, setBusy] = useState(false)
    const [error, setError] = useState<string | null>(null)

    useEffect(() => {
      if (!isDefectModuleVisible()) {
        setDefect(null)
        return
      }
      if (!defectId) {
        setDefect(null)
        return
      }
      let alive = true
      setDefect((prev) => (prev && prev.id === defectId ? prev : null))
      setLoading(true)
      call('/tp/api/defects?limit=100')
        .then((data: { items?: DefectRecord[] }) => {
          if (!alive) return
          setDefect((data.items ?? []).find((item) => item.id === defectId) ?? null)
        })
        .catch((err: unknown) => {
          if (alive) setError(toErrorMessage(err))
        })
        .finally(() => {
          if (alive) setLoading(false)
        })
      return () => {
        alive = false
      }
    }, [defectId])

    if (!defectId && run.status !== 'failed' && run.status !== 'error') return null
    if (!isDefectModuleVisible()) return h(DefectDraftSection, { run })

    const createDefect = async (): Promise<void> => {
      setBusy(true)
      setError(null)
      try {
        const data = await call('/tp/api/defects', { method: 'POST', body: JSON.stringify({ runId: run.id }) })
        setDefect(data.item as DefectRecord)
        props.onChange((data.run as RunRecord | undefined) ?? { ...run, defectId: data.item.id as string })
      } catch (err) {
        const message = toErrorMessage(err)
        const existing = /BUG-\d{3,}/.exec(message)
        if (existing) {
          setError('该运行已关联缺陷')
          props.onChange({ ...run, defectId: existing[0] })
        } else {
          setError(message)
        }
      } finally {
        setBusy(false)
      }
    }

    const moveDefect = async (next: DefectStatus): Promise<void> => {
      if (!defect) return
      setBusy(true)
      setError(null)
      try {
        const data = await call(`/tp/api/defects/${encodeURIComponent(defect.id)}`, {
          method: 'PATCH',
          body: JSON.stringify({ status: next }),
        })
        setDefect(data.item as DefectRecord)
      } catch (err) {
        setError(toErrorMessage(err))
      } finally {
        setBusy(false)
      }
    }

    if (!defectId) {
      return h(
        DrawerSection,
        { title: '缺陷' },
        h('div', { className: 'tp-hint' }, '把本次失败转为缺陷：标题、期望、实际与复现步骤由运行证据自动生成。'),
        h(ErrorBanner, { error }),
        h(
          'div',
          { className: 'tp-defect-actions' },
          h(
            'button',
            { className: 'tp-btn tp-btn-primary', disabled: busy, onClick: createDefect },
            busy ? '创建中…' : '一键创建缺陷',
          ),
        ),
      )
    }

    const actions: Array<{ next: DefectStatus; label: string }> = defect ? (DEFECT_ACTIONS[defect.status] ?? []) : []
    return h(
      DrawerSection,
      { title: '缺陷' },
      h(ErrorBanner, { error }),
      h(
        'div',
        { className: 'tp-defect-head' },
        h('span', { className: 'tp-defect-id' }, defect?.id ?? defectId),
        defect
          ? h(DefectStatusBadge, { status: defect.status })
          : h('span', { className: 'tp-hint' }, loading ? '加载中…' : '状态未知'),
      ),
      defect
        ? h(
            React.Fragment,
            null,
            h('p', { className: 'tp-defect-title' }, defect.title),
            h(
              'dl',
              { className: 'tp-defect-fields' },
              h('dt', null, '期望'),
              h('dd', { className: 'tp-mono tp-break' }, defect.expected || '—'),
              h('dt', null, '实际'),
              h('dd', { className: 'tp-mono tp-break' }, defect.actual || '—'),
            ),
            (defect.steps ?? []).length > 0
              ? h(
                  'ol',
                  { className: 'tp-defect-steps' },
                  (defect.steps ?? []).map((step, index) => h('li', { key: index }, stripStepNumber(step))),
                )
              : null,
            h(
              'div',
              { className: 'tp-defect-meta' },
              `关联运行 ${defect.runId ?? run.id} · 更新于 ${nowText(defect.updatedAt)}`,
            ),
          )
        : null,
      actions.length > 0
        ? h(
            'div',
            { className: 'tp-defect-actions' },
            actions.map((action) =>
              h(
                'button',
                { key: action.next, className: 'tp-btn', disabled: busy, onClick: () => moveDefect(action.next) },
                action.label,
              ),
            ),
          )
        : defect
          ? h('div', { className: 'tp-analysis-muted' }, '缺陷已关闭，状态不可再变更。')
          : null,
    )
  }

  /** 缺陷管理隐藏后的失败归因降级：只读导出 Markdown 草稿，不调用缺陷台账、不出现入库入口。 */
  function DefectDraftSection({ run }: { run: RunRecord }): JSX.Element | null {
    const [busy, setBusy] = useState(false)
    const [error, setError] = useState<string | null>(null)
    if (run.status === 'passed') return null

    const exportDraft = async (): Promise<void> => {
      setBusy(true)
      setError(null)
      try {
        const data = (await call(`/tp/api/runs/${encodeURIComponent(run.id)}/defect-draft`)) as {
          filename?: string
          content?: string
          contentType?: string
        }
        downloadFile(
          String(data.filename ?? `defect-draft-${run.id}.md`),
          String(data.content ?? ''),
          String(data.contentType ?? 'text/markdown; charset=utf-8'),
        )
      } catch (err) {
        setError(toErrorMessage(err))
      } finally {
        setBusy(false)
      }
    }

    return h(
      DrawerSection,
      { title: '缺陷草稿' },
      h('div', { className: 'tp-hint' }, '缺陷管理已隐藏：失败归因仍可导出标准 Markdown 缺陷草稿，不会写入缺陷台账。'),
      h(ErrorBanner, { error }),
      h(
        'div',
        { className: 'tp-defect-actions' },
        h(
          'button',
          {
            type: 'button',
            className: 'tp-btn',
            disabled: busy,
            'data-tp-defect-draft-export': 'true',
            onClick: () => {
              void exportDraft()
            },
          },
          busy ? '生成中…' : '导出缺陷草稿（Markdown）',
        ),
      ),
    )
  }

  /** 运行产物目录（#122）：展示本次运行的实际落盘位置，并提供「打开产物目录」。 */
  function RunArtifactsLocation(props: { runId: string }): JSX.Element {
    const info = useLoad<{ dir: string; exists: boolean; legacy: boolean; root: string; pinned?: boolean }>(
      () => call(`/tp/api/runs/${encodeURIComponent(props.runId)}/artifacts`),
      [props.runId],
    )
    const [busy, setBusy] = useState(false)
    const [message, setMessage] = useState<string | null>(null)
    const openDir = async (): Promise<void> => {
      setBusy(true)
      setMessage(null)
      try {
        const data = await call(`/tp/api/runs/${encodeURIComponent(props.runId)}/reveal`, { method: 'POST' })
        setMessage(`已在文件管理器中打开：${String(data?.dir ?? '')}`)
      } catch (error) {
        setMessage(toErrorMessage(error))
      } finally {
        setBusy(false)
      }
    }
    const dir = info.data?.dir ?? ''
    const legacy = Boolean(info.data?.legacy)
    const pinned = Boolean(info.data?.pinned)
    return h(
      'div',
      { className: 'tp-flex-col tp-gap-1' },
      dir
        ? h(
            'div',
            { className: 'tp-hint tp-m-0 tp-break-all' },
            `产物目录：${dir}`,
            legacy ? '（旧版缓存目录，只读兼容）' : pinned ? '（运行记录中固化的目录）' : '',
          )
        : null,
      h(
        'div',
        { className: 'tp-flex-row tp-flex-wrap' },
        h(
          Button,
          {
            size: 'sm',
            disabled: busy || info.data?.exists === false,
            onClick: () => {
              void openDir()
            },
          },
          busy ? '打开中…' : '打开产物目录',
        ),
        info.data && info.data.exists === false
          ? h('span', { className: 'tp-hint tp-m-0' }, '该运行还没有产物目录（旧记录未落盘）。')
          : null,
      ),
      message ? h('div', { className: 'tp-hint tp-m-0' }, message) : null,
    )
  }

  /** 运行记录详情抽屉：请求 / 响应 / 断言明细 / 提取变量 / 错误 + AI 失败归因 + 缺陷闭环。 */
  function RunDrawer(props: {
    runId: string
    nav?: { index: number; total: number; onPrev: () => void; onNext: () => void }
    onClose: () => void
    onRunChange?: () => void
  }): JSX.Element {
    const detail = useLoad<{ item: RunRecord }>(() => call(`/tp/api/runs/${props.runId}`), [props.runId])
    const serverRun = detail.data?.item ?? null
    const [localRun, setLocalRun] = useState<RunRecord | null>(null)
    const [onlyFailedSteps, setOnlyFailedSteps] = useState(false)
    const [deleteModalOpen, setDeleteModalOpen] = useState(false)
    const [deleteArtifacts, setDeleteArtifacts] = useState(false)
    const [deleteBusy, setDeleteBusy] = useState(false)
    const [deleteError, setDeleteError] = useState<string | null>(null)
    useEffect(() => {
      setLocalRun(null)
      setOnlyFailedSteps(false)
      setDeleteModalOpen(false)
      setDeleteArtifacts(false)
      setDeleteError(null)
    }, [props.runId])
    useEffect(() => {
      if (serverRun) setLocalRun(serverRun)
    }, [serverRun])
    const run = localRun ?? serverRun
    const extracted = run?.extracted ?? {}
    const applyRun = (next: RunRecord): void => {
      setLocalRun(next)
      props.onRunChange?.()
    }
    const runSteps = run?.steps ?? []
    const failedStepsCount = runSteps.filter((s) => s.status === 'failed' || s.status === 'error').length
    const passedStepsCount = runSteps.filter((s) => s.status === 'passed').length
    const visibleSteps =
      onlyFailedSteps && failedStepsCount > 0
        ? runSteps.filter((s) => s.status === 'failed' || s.status === 'error')
        : runSteps
    const maxStepMs = Math.max(1, ...runSteps.map((s) => (typeof s.ms === 'number' && s.ms > 0 ? s.ms : 0)))
    const copyDiagnostics = (): void => {
      if (!run) return
      const lines = [
        `### 运行失败诊断 · ${run.id}`,
        `- 类型：${kindLabel}`,
        `- 状态：${run.status}`,
        `- 请求：${run.request.method} ${run.request.url}`,
        run.error ? `- 错误信息：${run.error}` : '',
        failedStepsCount > 0 ? `- 失败步骤（${failedStepsCount}/${runSteps.length}）：` : '',
        ...runSteps
          .filter((s) => s.status === 'failed' || s.status === 'error')
          .slice(0, 10)
          .map((s) => `  - [${s.nodeId}] ${s.name}（${s.statusCode ?? '—'} · ${s.ms}ms）：${s.error ?? '无详情'}`),
        ...allAssertions
          .filter((a) => !a.ok)
          .slice(0, 10)
          .map((a) => `  - 断言失败 ${a.type}：预期 ${jsonText(a.expected)}，实际 ${jsonText(a.actual)}`),
      ].filter(Boolean)
      void copyText(lines.join('\n')).then((ok) => {
        if (ok) showToast.success('已复制失败诊断 Markdown')
        else showToast.error('复制诊断失败，请检查剪贴板权限')
      })
    }
    const stepAssertions = runSteps.flatMap((step) =>
      (step.assertions ?? []).map((assertion) => ({
        ...assertion,
        message: `[${step.nodeId}] ${assertion.message ?? ''}`,
      })),
    )
    const allAssertions = (run?.assertions ?? []).length > 0 ? (run?.assertions ?? []) : stepAssertions
    const kindLabel =
      run?.kind === 'scenario'
        ? '节点流'
        : run?.kind === 'web'
          ? 'Web 用例'
          : run?.kind === 'app'
            ? 'APP 用例'
            : run?.kind === 'perf'
              ? '性能压测'
              : '接口调试'
    const appScriptId = run?.kind === 'app' ? run.request.url.replace(/^app:\/\//, '') : ''
    const isHttpRun = run
      ? !(run.kind === 'app' || run.kind === 'scenario' || run.kind === 'web' || run.kind === 'perf')
      : false
    const targetText = run
      ? run.kind === 'app'
        ? appScriptId
        : run.kind === 'scenario'
          ? run.request.url.replace(/^scenario:\/\//, '')
          : run.kind === 'web'
            ? run.request.url.replace(/^web:\/\//, '')
            : isHttpRun
              ? `${run.request.method} ${run.request.url}`
              : run.request.url
      : ''
    const formatDuration = (ms: number): string =>
      !Number.isFinite(ms) || ms < 0
        ? '—'
        : ms < 1000
          ? `${Math.round(ms)}ms`
          : ms < 60000
            ? `${(ms / 1000).toFixed(1)}s`
            : `${Math.floor(ms / 60000)}分${Math.round((ms % 60000) / 1000)}秒`
    const token = getCachedToken() ?? ''
    return h(
      Drawer,
      {
        title: run ? `运行详情 ${run.id}` : `运行详情 ${props.runId}`,
        subtitle: run ? `${kindLabel} · ${targetText}` : undefined,
        wide: true,
        backdropDismiss: true,
        headerExtra: run
          ? h(
              'div',
              { className: 'tp-row tp-gap-1 tp-items-center' },
              props.nav ? h(DrawerNav, { ...props.nav, label: '切换运行记录' }) : null,
              run.status === 'failed' || run.status === 'error'
                ? h(
                    'button',
                    {
                      type: 'button',
                      className: 'tp-btn tp-btn-sm',
                      'data-testid': 'run-copy-diagnostics',
                      onClick: copyDiagnostics,
                    },
                    '复制失败诊断',
                  )
                : null,
              h(Badge, { status: run.status }),
            )
          : null,
        onClose: props.onClose,
      },
      h(ErrorBanner, { error: detail.error, detail: detail.errorDetail }),
      !run
        ? h(Empty, { text: detail.loading ? '加载中…' : '未找到该运行记录，可能已删除或当前工作区无权访问。' })
        : h(
            React.Fragment,
            null,
            h(
              DrawerSection,
              { title: '运行概览' },
              h(
                'dl',
                { className: 'tp-kv' },
                h(Kv, { label: '运行类型' }, kindLabel),
                h(
                  Kv,
                  { label: isHttpRun ? '请求' : '执行目标' },
                  h('span', { className: 'tp-mono tp-break' }, targetText),
                ),
                run.environmentId
                  ? h(Kv, { label: '测试环境' }, h('span', { className: 'tp-mono' }, run.environmentId))
                  : null,
                h(Kv, { label: '开始时间' }, nowText(run.startedAt)),
                run.finishedAt ? h(Kv, { label: '结束时间' }, nowText(run.finishedAt)) : null,
                run.finishedAt
                  ? h(
                      Kv,
                      { label: '总耗时' },
                      formatDuration(new Date(run.finishedAt).getTime() - new Date(run.startedAt).getTime()),
                    )
                  : null,
                isHttpRun && run.request.headers && Object.keys(run.request.headers).length > 0
                  ? h(
                      Kv,
                      { label: '请求头' },
                      h('pre', { className: 'tp-code' }, JSON.stringify(run.request.headers, null, 2)),
                    )
                  : null,
                isHttpRun && run.request.body
                  ? h(Kv, { label: '请求体' }, h('pre', { className: 'tp-code' }, run.request.body))
                  : null,
              ),
            ),
            run.webAudit ? h(WebAuditDetails, { run }) : null,
            runSteps.length > 0
              ? h(
                  DrawerSection,
                  { title: `执行步骤（${runSteps.length}）` },
                  h(
                    'div',
                    { className: 'tp-step-tools' },
                    h(
                      'span',
                      { className: 'tp-hint' },
                      `通过 ${passedStepsCount} 步 · 失败 ${failedStepsCount} 步 · 峰值 ${maxStepMs}ms`,
                    ),
                    failedStepsCount > 0
                      ? h(
                          'button',
                          {
                            type: 'button',
                            className: `tp-btn tp-btn-sm${onlyFailedSteps ? ' tp-step-filter-active' : ''}`,
                            'data-testid': 'run-steps-failed-only',
                            'aria-pressed': onlyFailedSteps,
                            onClick: () => setOnlyFailedSteps((v) => !v),
                          },
                          onlyFailedSteps
                            ? `显示全部步骤（${runSteps.length}）`
                            : `仅看失败步骤（${failedStepsCount}）`,
                        )
                      : null,
                  ),
                  h(
                    TableFrame,
                    {
                      className: 'tp-table',
                      tableId: 'run-drawer-steps',
                      columns: [
                        { label: '步骤', width: '10%', align: 'left', compact: true, narrow: 'secondary' },
                        { label: '名称', width: '24%', align: 'left', narrow: 'primary' },
                        { label: '类型', width: '12%', align: 'center', compact: true, narrow: 'hidden' },
                        { label: '状态', width: '10%', align: 'center', compact: true, narrow: 'badge' },
                        { label: '状态码', width: '9%', align: 'right', compact: true, narrow: 'hidden' },
                        { label: '耗时', width: '10%', align: 'right', compact: true, narrow: 'secondary' },
                        { label: '错误', width: '25%', align: 'left', narrow: 'hidden' },
                      ],
                    },
                    h(
                      'tbody',
                      null,
                      visibleSteps.map((step) => {
                        const pct = Math.max(6, Math.round(((step.ms || 0) / maxStepMs) * 100))
                        const isFail = step.status === 'failed' || step.status === 'error'
                        return h(
                          'tr',
                          { key: `${step.index}-${step.nodeId}` },
                          h('td', { className: 'tp-mono tp-nowrap' }, step.nodeId),
                          h('td', { style: { minWidth: 140 } }, step.name),
                          h(
                            'td',
                            { className: 'tp-nowrap' },
                            step.kind === 'web'
                              ? 'Web 动作'
                              : step.kind === 'app'
                                ? 'APP 动作'
                                : step.kind === 'wait'
                                  ? '等待'
                                  : '接口调用',
                          ),
                          h('td', { className: 'tp-nowrap' }, h(Badge, { status: step.status })),
                          h(
                            'td',
                            { className: 'tp-mono tp-nowrap' },
                            step.statusCode === null ? '—' : String(step.statusCode),
                          ),
                          h(
                            'td',
                            { className: 'tp-mono tp-nowrap' },
                            h(
                              'div',
                              { className: 'tp-step-waterfall' },
                              h(
                                'div',
                                { className: 'tp-step-waterfall-track' },
                                h('div', {
                                  className: `tp-step-waterfall-fill${isFail ? ' is-fail' : ''}`,
                                  style: { width: `${pct}%` },
                                }),
                              ),
                              h('span', null, `${step.ms}ms`),
                            ),
                          ),
                          h(
                            'td',
                            { className: 'tp-pre-wrap tp-break-word tp-overflow-anywhere', style: { maxWidth: 280 } },
                            step.error ?? '—',
                            step.errorDetail
                              ? h(
                                  'details',
                                  { className: 'tp-error-detail' },
                                  h('summary', null, '查看详情'),
                                  h('pre', { className: 'tp-error-detail-text' }, step.errorDetail),
                                )
                              : null,
                            step.attempts && step.attempts.length > 1
                              ? h(
                                  'div',
                                  { className: 'tp-hint tp-mt-1' },
                                  `共尝试 ${step.attempts.length} 次：${step.attempts.map((a) => `#${a.attempt}(${a.statusCode ?? a.status}/${a.ms}ms)`).join(' → ')}`,
                                )
                              : null,
                          ),
                        )
                      }),
                    ),
                  ),
                )
              : h(
                  DrawerSection,
                  { title: '响应信息' },
                  run.response
                    ? h(
                        React.Fragment,
                        null,
                        h(
                          'div',
                          { className: 'tp-row tp-items-center', style: { gap: 18 } },
                          h(
                            'span',
                            { className: 'tp-hint' },
                            '状态码 ',
                            h('span', { className: 'tp-mono' }, run.response.status ?? '—'),
                          ),
                          h(
                            'span',
                            { className: 'tp-hint' },
                            '耗时 ',
                            h('span', { className: 'tp-mono' }, `${run.response.ms}ms`),
                          ),
                        ),
                        h(
                          'pre',
                          { className: 'tp-code' },
                          run.response.bodyPreview ? run.response.bodyPreview.slice(0, 8000) : '（空响应体）',
                        ),
                      )
                    : h(Empty, {
                        text: run.perf
                          ? '性能压测不记录单次响应，统计见下方。'
                          : '未收到响应，请检查网络或目标服务状态。',
                      }),
                ),
            h(
              DrawerSection,
              { title: '执行证据（截图 / trace / 运行日志）' },
              h(RunArtifactsLocation, { runId: run.id }),
              run.artifacts && run.artifacts.length > 0
                ? run.artifacts.map((artifact) =>
                    h(
                      'div',
                      { key: artifact, className: 'tp-row tp-gap-2 tp-items-center' },
                      h('span', { className: 'tp-mono' }, artifact),
                      h(
                        'a',
                        {
                          className: 'tp-link',
                          href: `/tp/api/artifacts/${encodeURIComponent(run.id)}/${artifact
                            .split('/')
                            .filter((part) => part.length > 0)
                            .map((part) => encodeURIComponent(part))
                            .join(
                              '/',
                            )}?token=${encodeURIComponent(token)}&workspaceId=${encodeURIComponent(activeWorkspaceId())}`,
                          download: artifact.split('/').pop(),
                        },
                        '下载',
                      ),
                    ),
                  )
                : h('div', { className: 'tp-hint tp-m-0' }, '暂无截图或响应产物，运行日志见上方目录。'),
              run.artifacts?.some((a) => a.endsWith('trace.zip'))
                ? h(
                    'div',
                    { className: 'tp-hint tp-m-0' },
                    'trace.zip 已对 Authorization/Cookie/JWT 等凭据脱敏，但仍可能含被测系统响应数据，请妥善保管。',
                  )
                : null,
            ),
            run.perf
              ? h(
                  DrawerSection,
                  { title: '压测统计' },
                  h(
                    'dl',
                    { className: 'tp-kv' },
                    h(Kv, { label: '请求数' }, String(run.perf.total)),
                    h(
                      Kv,
                      { label: '成功率' },
                      formatPercent(run.perf.total > 0 ? (run.perf.total - run.perf.failed) / run.perf.total : null),
                    ),
                    h(Kv, { label: '平均耗时' }, `${run.perf.avgMs}ms`),
                    h(Kv, { label: 'P95' }, `${run.perf.p95Ms}ms`),
                    h(Kv, { label: 'RPS' }, String(run.perf.rps)),
                  ),
                )
              : null,
            h(
              DrawerSection,
              { title: `断言明细${allAssertions.length > 0 ? `（${allAssertions.length}）` : ''}` },
              h(AssertionsTable, { items: allAssertions }),
            ),
            h(
              DrawerSection,
              { title: '提取变量' },
              Object.keys(extracted).length > 0
                ? h(
                    'dl',
                    { className: 'tp-kv' },
                    Object.entries(extracted).map(([key, value]) =>
                      h(Kv, { key, label: key }, h('span', { className: 'tp-mono' }, value)),
                    ),
                  )
                : h('div', { className: 'tp-hint' }, '本次运行没有提取变量。'),
            ),
            run.error
              ? h(DrawerSection, { title: '错误信息' }, h(ErrorBanner, { error: run.error, detail: run.errorDetail }))
              : null,
            h(AnalysisSection, { run, onChange: applyRun }),
            h(DefectSection, { run, onChange: applyRun }),
            h(ReportExportSection, { run }),
            h(
              DrawerSection,
              { title: '记录维护' },
              h(
                'div',
                { className: 'tp-row tp-gap-2 tp-items-center tp-flex-wrap' },
                h(
                  'button',
                  {
                    type: 'button',
                    className: 'tp-btn tp-btn-danger',
                    disabled: isRunActive(run.status),
                    title: isRunActive(run.status) ? '运行尚未结束，请先取消后再删除' : '删除当前运行记录',
                    onClick: () => {
                      setDeleteError(null)
                      setDeleteArtifacts(false)
                      setDeleteModalOpen(true)
                    },
                  },
                  '删除运行记录',
                ),
                h(
                  'span',
                  { className: 'tp-hint' },
                  isRunActive(run.status)
                    ? '运行中记录需先取消后才能删除。'
                    : isDefectModuleVisible()
                      ? '默认仅删除记录，可在确认弹窗内选择是否同步清理磁盘产物目录；关联缺陷不会被删除。'
                      : '默认仅删除记录，可在确认弹窗内选择是否同步清理磁盘产物目录。',
                ),
              ),
            ),
            h(
              'div',
              { className: 'tp-hint' },
              `开始于 ${nowText(run.startedAt)}${run.finishedAt ? ` · 结束于 ${nowText(run.finishedAt)}` : ''}`,
            ),
            deleteModalOpen
              ? h(
                  Modal,
                  {
                    title: `删除运行记录 ${run.id}`,
                    description: isDefectModuleVisible()
                      ? '删除后该运行记录不可恢复；若关联了缺陷，缺陷记录会保留并自动解除关联。'
                      : '删除后该运行记录不可恢复。',
                    onClose: () => {
                      if (!deleteBusy) setDeleteModalOpen(false)
                    },
                    footer: h(
                      React.Fragment,
                      null,
                      h(
                        'button',
                        {
                          type: 'button',
                          className: 'tp-btn',
                          disabled: deleteBusy,
                          onClick: () => setDeleteModalOpen(false),
                        },
                        '取消',
                      ),
                      h(
                        'button',
                        {
                          type: 'button',
                          className: 'tp-btn tp-btn-danger',
                          disabled: deleteBusy,
                          onClick: async () => {
                            setDeleteBusy(true)
                            setDeleteError(null)
                            try {
                              await call(
                                `/tp/api/runs/${encodeURIComponent(run.id)}?deleteArtifacts=${deleteArtifacts ? '1' : '0'}`,
                                { method: 'DELETE' },
                              )
                              setDeleteModalOpen(false)
                              props.onRunChange?.()
                              props.onClose()
                            } catch (err) {
                              setDeleteError(toErrorMessage(err))
                            } finally {
                              setDeleteBusy(false)
                            }
                          },
                        },
                        deleteBusy ? '删除中…' : '确认删除',
                      ),
                    ),
                  },
                  h(ErrorBanner, { error: deleteError }),
                  h(
                    'label',
                    { className: 'tp-row tp-gap-2 tp-items-center tp-cursor-pointer' },
                    h('input', {
                      type: 'checkbox',
                      checked: deleteArtifacts,
                      disabled: deleteBusy,
                      onChange: (event: React.ChangeEvent<HTMLInputElement>) =>
                        setDeleteArtifacts(event.target.checked),
                    }),
                    h('span', null, '同步删除磁盘上的运行产物目录（默认仅删除记录，保留本地截图、trace 与运行日志）'),
                  ),
                )
              : null,
          ),
    )
  }

  return { AssertionsTable, DefectSection, RunArtifactsLocation, RunDrawer }
}
