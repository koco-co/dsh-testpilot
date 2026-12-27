/** Web 自动化：运行详情抽屉、测试报告、概览与覆盖率页面。 */
import type React from "react"
import type { ClientKit } from "../../kit.js"
import { isDefectModuleVisible } from "../../workbench-config.js"
import { formatPercent, toErrorMessage } from "../../../shared/utils.js"
import { WEB_BROWSER_LABELS, webRunScriptId, webRunScriptName, type EnvItem, type RunRecord, type WebBrowserKind, type WebRun, type WebRunStep, type WebScript } from "./types.js"

export function createWebReportsSection(
  kit: ClientKit,
  shared: {
    useArtifactToken: () => string
    WebEvidence: (props: { runId: string; artifacts: string[]; token: string; scriptId?: string }) => JSX.Element
    WebStepsTable: (props: { steps: WebRunStep[] }) => JSX.Element
    webStatusText: (status: string | null | undefined) => string
    webRunDuration: (run: RunRecord) => string
  },
) {
  const {
    React,
    h,
    useState,
    useEffect,
    call,
    useLoad,
    usePageMemory,
    useAutoRefresh,
    useRunPolling,
    requestPageAction,
    navigateWorkbench,
    startTestModeAiTask,
    buildWebScriptAiTask,
    showToast,
    nowText,
    runStatusLabel,
    statusMeta,
    isRunActive,
    dayKey,
    buildWeekTrend,
    Badge,
    Button,
    Select,
    Seg,
    Modal,
    QuickLinks,
    QuickStartGrid,
    PageHead,
    ErrorBanner,
    Drawer,
    DrawerSection,
    Kv,
    Empty,
    StatCard,
    RunCancelButton,
    RunTrendPanel,
    ResultDonutPanel,
    RunDrawer,
    AnalysisSection,
    DefectSection,
    ReportExportSection,
    BatchBar,
    FilterBar,
    Pager,
    usePaged,
    RowActions,
  } = kit
  const { useArtifactToken, WebEvidence, WebStepsTable, webStatusText, webRunDuration } = shared

  function WebRunDrawer(props: { runId: string; token: string; onClose: () => void }): JSX.Element {
    const detail = useLoad<{ item: WebRun }>(() => call(`/tp/api/runs/${props.runId}`), [props.runId])
    /** 本地副本：AI 归因 / 建缺陷 / 缺陷流转后立即刷新抽屉内容。 */
    const [localRun, setLocalRun] = useState<WebRun | null>(null)
    useEffect(() => {
      setLocalRun(null)
    }, [props.runId])
    useEffect(() => {
      if (detail.data?.item) setLocalRun(detail.data.item)
    }, [detail.data])
    const run = localRun ?? detail.data?.item ?? null
    const webAudit = run?.webAudit
    return h(
      Drawer,
      {
        title: `运行详情 ${props.runId}`,
        subtitle: run ? run.request.url : undefined,
        wide: true,
        backdropDismiss: true,
        headerExtra: run ? h(Badge, { status: run.status }) : null,
        onClose: props.onClose,
      },
      h(ErrorBanner, { error: detail.error, detail: detail.errorDetail }),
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
                { className: 'tp-kv' },
                h(Kv, { label: '运行编号' }, h('span', { className: 'tp-mono' }, run.id)),
                h(Kv, { label: '脚本地址' }, h('span', { className: 'tp-mono' }, run.request.url)),
                h(Kv, { label: '浏览器' }, WEB_BROWSER_LABELS[(run.browser ?? 'chromium') as WebBrowserKind] ?? run.browser ?? 'Chromium'),
                h(Kv, { label: '状态' }, webStatusText(run.status)),
                h(Kv, { label: '耗时' }, webRunDuration(run)),
                h(Kv, { label: '开始时间' }, nowText(run.startedAt)),
                h(Kv, { label: '结束时间' }, nowText(run.finishedAt ?? undefined)),
              ),
              run.error ? h(ErrorBanner, { error: run.error, detail: run.errorDetail }) : null,
            ),
            webAudit
              ? h(
                  DrawerSection,
                  { title: 'Web 执行审计' },
                  h(
                    'dl',
                    { className: 'tp-kv' },
                    h(
                      Kv,
                      { label: '脚本来源' },
                      [webAudit.scriptId, webAudit.scriptName, webAudit.scriptCreator === 'ai' ? 'AI 生成' : '人工创建', webAudit.sourceCaseId || '', webAudit.batchId || '']
                        .filter(Boolean)
                        .join(' · '),
                    ),
                    h(Kv, { label: '权限模式' }, h('span', { className: 'tp-mono' }, webAudit.permissionMode)),
                    h(Kv, { label: '是否访问网络' }, webAudit.networkAccessed ? '是' : '否'),
                  ),
                )
              : null,
            h(DrawerSection, { title: '执行步骤' }, h(WebStepsTable, { steps: run.steps ?? [] })),
            h(
              DrawerSection,
              { title: '执行证据' },
              h(WebEvidence, {
                runId: run.id,
                artifacts: run.artifacts ?? [],
                token: props.token,
                scriptId: webAudit?.scriptId ?? (run.request?.url?.startsWith('web://') ? run.request.url.slice('web://'.length) : undefined),
              }),
            ),
            h(AnalysisSection, { run, onChange: (next: WebRun) => setLocalRun(next) }),
            h(DefectSection, { run, onChange: (next: WebRun) => setLocalRun(next) }),
            h(ReportExportSection, { run }),
          ),
    )
  }

  /** 「测试报告」页：kind=web 运行列表 + 通过率 KPI + 运行详情抽屉。 */
  function WebReportPage(): JSX.Element {
    const runsQuery = useLoad<{ items: RunRecord[] }>(() => call('/tp/api/runs?kind=web&limit=100'), [])
    const scriptsQuery = useLoad<{ items: WebScript[] }>(() => call('/tp/api/webscripts?limit=100'), [])
    const token = useArtifactToken()
    const [detailId, setDetailId] = useState<string | null>(null)
    /** 取消后的即时终态，先更新行再等列表刷新。 */
    const [runOverrides, setRunOverrides] = useState<Record<string, RunRecord>>({})
    const [cancelError, setCancelError] = useState<string | null>(null)
    const [selectedIds, setSelectedIds] = useState<string[]>([])
    const [statusFilter, setStatusFilter] = usePageMemory('web-reports:status', '')
    const [scriptFilter, setScriptFilter] = usePageMemory('web-reports:script', '')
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
          const data = await call(`/tp/api/runs/${encodeURIComponent(id)}?deleteArtifacts=${deleteArtifacts ? '1' : '0'}`, { method: 'DELETE' })
          setDeleteMessage(`已删除运行记录 ${id}${data.artifactsDeleted ? '（已同步清理产物目录）' : ''}`)
          setSelectedIds((prev) => prev.filter((item) => item !== id))
          if (detailId === id) setDetailId(null)
        } else {
          const data = await call('/tp/api/runs/batch-delete', {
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
        setDeleteError(toErrorMessage(err))
      } finally {
        setDeleteBusy(false)
      }
    }
    const scripts = scriptsQuery.data?.items ?? []
    const settled = runs.filter((item) => item.status === 'passed' || item.status === 'failed' || item.status === 'error')
    const passed = settled.filter((item) => item.status === 'passed').length
    const failed = settled.filter((item) => item.status === 'failed' || item.status === 'error').length
    const passRate = formatPercent(settled.length > 0 ? passed / settled.length : null)
    const lastRun = runs[0] ?? null
    /** 存在排队中/执行中的 Web 运行，每 2s 自动刷新列表；全部结束后停止。 */
    useAutoRefresh(runs.some((item) => isRunActive(item.status)), runsQuery.reload, 2000)
    /** 同时在 1.5s 粒度轮询单条运行，逐步骤结果填充后立即反映到列表和详情。 */
    const activeRunIds = runs.filter((item) => isRunActive(item.status)).map((item) => item.id)
    const [pollNotice, setPollNotice] = useState<string | null>(null)
    const [query, setQuery] = usePageMemory('web-reports:query', '')
    const kw = query.trim().toLowerCase()
    const filteredRuns = runs.filter((run) => !kw || `${run.id} ${webRunScriptId(run)} ${webRunScriptName(run, scripts)}`.toLowerCase().includes(kw))
    const pagedRuns = usePaged(filteredRuns)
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
      ? h('div', { className: 'tp-empty' }, '加载中…')
      : runsQuery.error
        ? h(ErrorBanner, { error: runsQuery.error, detail: runsQuery.errorDetail })
        : runs.length === 0
          ? h(Empty, { text: '暂无 Web 运行记录', hint: '先在「自动化用例」页执行 Playwright 脚本。' })
          : filteredRuns.length === 0
            ? h(Empty, { text: '暂无匹配的 Web 运行记录', hint: '请调整搜索词或状态筛选。' })
            : h(
                'table',
                { className: 'tp-table' },
                h(
                  'thead',
                  null,
                  h(
                    'tr',
                    null,
                    h(
                      'th',
                      { style: { width: 36 } },
                      h('input', {
                        type: 'checkbox',
                        'aria-label': '全选可删除运行记录',
                        disabled: deletableIds.length === 0,
                        checked: allSelected,
                        onChange: toggleAllSelect,
                      }),
                    ),
                    h('th', { 'data-tp-narrow': 'secondary' }, '运行编号'),
                    h('th', { 'data-tp-narrow': 'primary' }, '脚本'),
                    h('th', { 'data-tp-narrow': 'badge' }, '状态'),
                    h('th', { 'data-tp-narrow': 'secondary' }, '耗时'),
                    h('th', { 'data-tp-narrow': 'hidden' }, '开始时间'),
                    h('th', null, '操作'),
                  ),
                ),
                h(
                  'tbody',
                  null,
                  pagedRuns.items.map((run) =>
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
                      h('td', null, h('span', { className: 'tp-mono' }, run.id)),
                      h(
                        'td',
                        null,
                        h('div', null, h('div', null, webRunScriptName(run, scripts))),
                        h(
                          'div',
                          { className: 'tp-row', style: { gap: 6, alignItems: 'center', flexWrap: 'wrap' } },
                          h('span', { className: 'tp-mono' }, webRunScriptId(run)),
                          h('span', { className: 'tp-pill tp-pill-gray' }, WEB_BROWSER_LABELS[(run.browser ?? 'chromium') as WebBrowserKind] ?? 'Chromium'),
                        ),
                      ),
                      h('td', null, h(Badge, { status: run.status })),
                      h('td', null, webRunDuration(run)),
                      h('td', null, nowText(run.startedAt)),
                      h(
                        'td',
                        { className: 'tp-table-actions' },
                        isRunActive(run.status)
                          ? h(
                              'div',
                              { className: 'tp-row', style: { gap: 6 } },
                              h('button', { type: 'button', className: 'tp-btn tp-btn-sm', onClick: () => setDetailId(run.id) }, '查看'),
                              h(RunCancelButton, { runId: run.id, onCanceled: applyCanceled, onError: setCancelError }),
                            )
                          : h(RowActions, {
                              direct: [{ label: '查看', onClick: () => setDetailId(run.id) }],
                              overflow: [{ label: '删除', danger: true, onClick: () => openDeleteConfirm([run.id]) }],
                            }),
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
        { className: 'tp-head' },
        h('div', { className: 'tp-hint' }, 'Web 脚本的运行记录与证据；点「查看」可预览截图与 trace。'),
      ),
      h(
        'div',
        { className: 'tp-grid' },
        h(StatCard, { label: '通过率', value: passRate, hint: `通过 ${passed} / ${settled.length} 次已判定` }),
        h(StatCard, { label: '运行总数', value: runs.length }),
        h(StatCard, { label: '失败与错误', value: failed }),
        h(StatCard, {
          label: '最近执行',
          value: lastRun ? runStatusLabel(lastRun.status) : '—',
          hint: lastRun ? nowText(lastRun.startedAt) : '暂无运行',
        }),
      ),
      runs.length > 0
        ? h(
            'div',
            { className: 'tp-panel', style: { padding: '10px 14px' } },
            h(
              'div',
              { className: 'tp-row', style: { justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap' } },
              h('strong', null, '浏览器兼容性矩阵统计'),
              h(
                'div',
                { className: 'tp-row', style: { gap: 8, flexWrap: 'wrap' } },
                (['chromium', 'firefox', 'webkit'] as WebBrowserKind[]).map((b) => {
                  const list = runs.filter((r) => (r.browser ?? 'chromium') === b)
                  const done = list.filter((r) => r.status === 'passed' || r.status === 'failed' || r.status === 'error')
                  const ok = done.filter((r) => r.status === 'passed').length
                  const rate = done.length > 0 ? formatPercent(ok / done.length) : '—'
                  return h(
                    'span',
                    { key: b, className: `tp-pill ${list.length === 0 ? 'tp-pill-gray' : ok === done.length && done.length > 0 ? 'tp-pill-green' : 'tp-pill-amber'}` },
                    `${WEB_BROWSER_LABELS[b]}：${ok}/${done.length}（${rate}）`,
                  )
                }),
              ),
            ),
          )
        : null,
      cancelError ? h(ErrorBanner, { error: cancelError }) : null,
      h(
        'div',
        { className: 'tp-panel' },
        h(
          'div',
          { className: 'tp-panel-head' },
          h('h3', null, `Web 运行记录（${filteredRuns.length}${filteredRuns.length !== runs.length ? `/${runs.length}` : ''}）`),
          h(
            'div',
            { className: 'tp-table-actions' },
            runs.some((item) => isRunActive(item.status)) ? h('span', { className: 'tp-run-poll-note' }, '自动刷新中…') : null,
            h('span', { className: 'tp-hint' }, '支持后台执行与取消'),
            h(
              'button',
              { className: 'tp-btn', onClick: () => { setPollNotice(null); runsQuery.reload() } },
              '刷新',
            ),
          ),
        ),
        h(
          FilterBar,
          { activeCount: [query, statusFilter, scriptFilter].filter(Boolean).length, onReset: () => { setQuery(''); setStatusFilter(''); setScriptFilter('') } },
          h('input', {
            className: 'tp-input',
            style: { flex: '1 1 200px', maxWidth: 280 },
            value: query,
            onChange: (event: React.ChangeEvent<HTMLInputElement>) => setQuery(event.target.value),
            placeholder: '搜索运行编号或脚本…',
            'aria-label': '搜索 Web 运行记录',
          }),
          h(Select, {
            className: 'tp-select',
            value: statusFilter,
            onChange: (event: React.ChangeEvent<HTMLSelectElement>) => setStatusFilter(event.target.value),
            'aria-label': '按运行状态筛选',
          },
            h('option', { value: '' }, '全部状态'),
            [['passed', '通过'], ['failed', '失败'], ['error', '异常'], ['running', '运行中'], ['queued', '排队中'], ['cancelled', '已取消']].map(([value, label]) => h('option', { key: value, value }, label)),
          ),
          h(Select, {
            className: 'tp-select',
            value: scriptFilter,
            onChange: (event: React.ChangeEvent<HTMLSelectElement>) => setScriptFilter(event.target.value),
            'aria-label': '按脚本筛选',
          },
            h('option', { value: '' }, '全部脚本'),
            (scriptsQuery.data?.items ?? []).map((script) => h('option', { key: script.id, value: script.id }, `${script.id} · ${script.name}`)),
          ),
        ),
        h(
          BatchBar,
          { selectedCount: validSelectedIds.length, onClear: () => setSelectedIds([]) },
          h('button', { type: 'button', className: 'tp-btn tp-btn-sm tp-btn-danger', onClick: () => openDeleteConfirm(validSelectedIds) }, `批量删除（${validSelectedIds.length}）`),
        ),
        pollNotice ? h('div', { className: 'tp-hint', style: { padding: '0 16px 10px' } }, pollNotice) : null,
        deleteMessage ? h('div', { className: 'tp-hint', style: { padding: '0 16px 10px' } }, deleteMessage) : null,
        table,
        h(Pager, { page: pagedRuns.page, total: filteredRuns.length, onPage: pagedRuns.setPage }),
      ),
      deleteTargetIds
        ? h(
            Modal,
            {
              title: deleteTargetIds.length === 1 ? `删除运行记录 ${deleteTargetIds[0]}` : `批量删除 ${deleteTargetIds.length} 条运行记录`,
              description: isDefectModuleVisible() ? '删除后记录不可恢复；关联的缺陷记录会保留并自动解除运行关联。' : '删除后记录不可恢复。',
              onClose: () => {
                if (!deleteBusy) setDeleteTargetIds(null)
              },
              footer: h(
                React.Fragment,
                null,
                h('button', { type: 'button', className: 'tp-btn', disabled: deleteBusy, onClick: () => setDeleteTargetIds(null) }, '取消'),
                h('button', { type: 'button', className: 'tp-btn tp-btn-danger', disabled: deleteBusy, onClick: confirmDelete }, deleteBusy ? '删除中…' : '确认删除'),
              ),
            },
            h(ErrorBanner, { error: deleteError }),
            deleteTargetIds.length > 1
              ? h('div', { className: 'tp-hint' }, `待删除：${deleteTargetIds.slice(0, 6).join('、')}${deleteTargetIds.length > 6 ? ` 等 ${deleteTargetIds.length} 条` : ''}`)
              : null,
            h(
              'label',
              { className: 'tp-row', style: { gap: 8, alignItems: 'center', cursor: 'pointer' } },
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
    const scripts = useLoad<{ items: WebScript[] }>(() => call('/tp/api/webscripts'), [])
    const runs = useLoad<{ items: RunRecord[] }>(() => call('/tp/api/runs?kind=web&limit=200'), [])
    const envs = useLoad<{ items: EnvItem[] }>(() => call('/tp/api/environments'), [])
    const [openRunId, setOpenRunId] = useState<string | null>(null)
    const [rangeDays, setRangeDays] = usePageMemory('web-overview:days', 7)
    const [envFilter, setEnvFilter] = usePageMemory('web-overview:env', '')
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
    const passRate = formatPercent(settled.length > 0 ? passed / settled.length : null)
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
      { className: 'tp-stack' },
      h(ErrorBanner, {
        error: scripts.error ?? runs.error ?? envs.error,
        detail: scripts.error ? scripts.errorDetail : runs.error ? runs.errorDetail : envs.errorDetail,
      }),
      h(PageHead, {
        title: '快速开始',
        moduleId: 'web',
        subtitle: '快速编写或生成 Web 自动化脚本，并在下方查看近期回放趋势与通过率。',
        actions: [
          h(Seg, {
            key: 'range',
            value: String(rangeDays),
            items: [
              { value: '7', label: '近 7 天' },
              { value: '14', label: '近 14 天' },
              { value: '30', label: '近 30 天' },
            ],
            onChange: (value: string) => setRangeDays(Number(value)),
          }),
          h(Select, {
            key: 'env',
            className: 'tp-select',
            value: envFilter,
            onChange: (event: React.ChangeEvent<HTMLSelectElement>) => setEnvFilter(event.target.value),
            'aria-label': '按测试环境筛选',
          }, h('option', { value: '' }, '全部测试环境'), envItems.map((env) => h('option', { key: env.id, value: env.id }, env.id + ' ' + env.name))),
          h(Button, { key: 'refresh', size: 'sm', onClick: refresh, title: '重新拉取脚本、运行与环境' }, '刷新'),
          h(Button, { key: 'new', size: 'sm', variant: 'primary', onClick: () => requestPageAction('web', 'cases', 'web:new-script'), title: '打开新建 Web 自动化脚本' }, '新建脚本'),
        ],
      }),
      h(QuickStartGrid, {
        primaryFirst: false,
        cards: [
          { title: '配置 Web 环境', tag: '环境管理', desc: '维护测试站点地址与登录态变量，供所有脚本复用；浏览器启动参数由宿主默认提供，无头模式按脚本配置。', cta: '去配置环境 →', onClick: () => navigateWorkbench('web', 'env') },
          {
            title: '编写或生成脚本',
            tag: '测试模式',
            desc: '编写 Playwright 页面脚本，或在测试模式按自然语言生成脚本草稿。',
            cta: '新建脚本 →',
            extraAction: {
              label: 'AI 生成脚本',
              onClick: () => {
                void startTestModeAiTask(buildWebScriptAiTask(scriptItems.length, envItems)).catch((err: unknown) =>
                  showToast.error(toErrorMessage(err)),
                )
              },
            },
            onClick: () => requestPageAction('web', 'cases', 'web:new-script'),
          },
          { title: '回放与查看报告', tag: '执行证据', desc: isDefectModuleVisible() ? '执行脚本并留存截图、trace 与失败原因，支持一键流转缺陷。' : '执行脚本并留存截图、trace 与失败原因，可直接查看报告。', cta: '查看报告 →', onClick: () => navigateWorkbench('web', 'report') },
        ],
      }),
      h('h2', { className: 'tp-section-heading' }, '测试概览'),
      h(
        'div',
        { className: 'tp-grid' },
        h(StatCard, { label: 'Web 脚本', value: scriptItems.length }),
        h(StatCard, { label: '回放执行', value: settled.length, hint: '最近 ' + rangeDays + ' 天已判定运行' }),
        h(StatCard, { label: '回放通过率', value: passRate, hint: settled.length > 0 ? passed + ' 次通过 / ' + settled.length + ' 次已判定' : '暂无执行记录' }),
        h(StatCard, { label: '探索测试点', value: '—' }),
      ),
      h(
        'div',
        { className: 'tp-chart-grid' },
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
        { className: 'tp-panel' },
        h('div', { className: 'tp-panel-head' }, h('h3', null, '最近测试活动'), pickedEnv ? h('span', { className: 'tp-hint' }, '环境：' + pickedEnv.name) : null),
        recent.length === 0
          ? h(Empty, { text: '暂无 Web 执行记录', hint: '新建并执行 Playwright 脚本后，将在此展示回放记录与截图证据。', action: h(Button, { size: 'sm', variant: 'default', onClick: () => requestPageAction('web', 'cases', 'web:new-script') }, '新建脚本') })
          : h(
              'table',
              { className: 'tp-table' },
              h(
                'thead',
                null,
                h(
                  'tr',
                  null,
                  h('th', { 'data-tp-narrow': 'hidden' }, '执行方式'),
                  h('th', { 'data-tp-narrow': 'primary' }, '用例'),
                  h('th', { 'data-tp-narrow': 'badge' }, '结果'),
                  h('th', { 'data-tp-narrow': 'secondary' }, '开始时间'),
                  h('th', { 'data-tp-narrow': 'secondary' }, '耗时'),
                  h('th', null, '操作'),
                ),
              ),
              h(
                'tbody',
                null,
                recent.map((run) =>
                  h(
                    'tr',
                    { key: run.id },
                    h('td', null, '脚本回放'),
                    h('td', null, h('div', null, h('div', null, scriptName(run)), h('div', { className: 'tp-mono tp-hint' }, run.id, (run as WebRun).sourceCaseId ? ` · 来源 ${(run as WebRun).sourceCaseId}` : ''))),
                    h('td', null, h('span', { className: statusMeta(run.status).className }, statusMeta(run.status).label)),
                    h('td', { className: 'tp-mono' }, nowText(run.startedAt)),
                    h('td', { className: 'tp-mono' }, durationText(run)),
                    h('td', null, h('button', { className: 'tp-btn tp-btn-sm', onClick: () => setOpenRunId(run.id) }, '查看')),
                  ),
                ),
              ),
            ),
      ),
      openRunId ? h(RunDrawer, { runId: openRunId, onClose: () => setOpenRunId(null), onRunChange: () => runs.reload() }) : null,
    )
  }

  function WebCoveragePage(): JSX.Element {
    const scripts = useLoad<{ items: WebScript[] }>(() => call('/tp/api/webscripts'), [])
    const runs = useLoad<{ items: WebRun[] }>(() => call('/tp/api/runs?kind=web&limit=200'), [])
    const scriptItems = scripts.data?.items ?? []
    const executedIds = new Set((runs.data?.items ?? []).map((run) => webRunScriptId(run)).filter(Boolean))
    const covered = scriptItems.filter((script) => executedIds.has(script.id) || script.lastRunId !== null)
    const uncovered = scriptItems.filter((script) => !covered.includes(script))
    const rate = formatPercent(scriptItems.length > 0 ? covered.length / scriptItems.length : null)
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
    const stepRate = formatPercent(stepTotal > 0 ? stepPassed / stepTotal : null)
    return h(
      'div',
      { className: 'tp-stack' },
      h(ErrorBanner, { error: scripts.error ?? runs.error, detail: scripts.error ? scripts.errorDetail : runs.errorDetail }),
      h(
        'div',
        { className: 'tp-kpis' },
        h('div', { className: 'tp-card' }, h('h3', null, '自动化用例'), h('div', { className: 'tp-num' }, scriptItems.length)),
        h('div', { className: 'tp-card' }, h('h3', null, '已执行'), h('div', { className: 'tp-num' }, covered.length)),
        h('div', { className: 'tp-card' }, h('h3', null, '脚本覆盖率'), h('div', { className: 'tp-num' }, rate)),
        h('div', { className: 'tp-card' }, h('h3', null, '未覆盖'), h('div', { className: 'tp-num' }, uncovered.length)),
      ),
      h(
        'div',
        { className: 'tp-kpis' },
        h('div', { className: 'tp-card' }, h('h3', null, '已采集步骤'), h('div', { className: 'tp-num' }, stepTotal)),
        h('div', { className: 'tp-card' }, h('h3', null, '通过步骤'), h('div', { className: 'tp-num' }, stepPassed)),
        h('div', { className: 'tp-card' }, h('h3', null, '失败步骤'), h('div', { className: 'tp-num' }, stepTotal - stepPassed)),
        h('div', { className: 'tp-card' }, h('h3', null, '步骤通过率'), h('div', { className: 'tp-num' }, stepRate)),
      ),
      h(QuickLinks, {
        hint: '覆盖率靠回放累积：先到「自动化用例」创建脚本并执行；步骤与断言维度按最近一次回放结果统计。',
        links: [
          { label: '去自动化用例', moduleId: 'web', pageId: 'cases' },
          { label: '看测试报告', moduleId: 'web', pageId: 'report' },
        ],
      }),
      h('div', { className: 'tp-panel' },
        h('div', { className: 'tp-panel-head' }, h('strong', null, '按脚本覆盖')),
        rows.length === 0
          ? h('div', { className: 'tp-positive-state' }, h('span', { className: 'tp-hint' }, '还没有 Web 自动化用例，新增并执行后这里会按脚本展示步骤与断言覆盖。'))
          : h(
              'table',
              { className: 'tp-table' },
              h('thead', null, h('tr', null, h('th', null, '脚本'), h('th', null, '最近运行'), h('th', null, '结果'), h('th', null, '步骤数'), h('th', null, '通过步骤'), h('th', null, '失败步骤'), h('th', null, '断言数'), h('th', null, '通过断言'))),
              h(
                'tbody',
                null,
                rows.map((item) =>
                  h(
                    'tr',
                    { key: item.script.id },
                    h('td', null, h('div', null, item.script.name), h('div', { className: 'tp-mono tp-hint' }, item.script.id)),
                    h('td', { className: 'tp-mono' }, item.latest ? nowText(item.latest.startedAt) : '未执行'),
                    h('td', null, item.latest ? h('span', { className: statusMeta(item.latest.status).className }, statusMeta(item.latest.status).label) : '—'),
                    h('td', { className: 'tp-mono' }, item.latest ? item.stepTotal : '—'),
                    h('td', { className: 'tp-mono' }, item.latest ? item.stepPassed : '—'),
                    h('td', { className: 'tp-mono' }, item.latest ? item.stepFailed : '—'),
                    h('td', { className: 'tp-mono' }, item.latest ? (item.assertions > 0 ? item.assertions : '—') : '—'),
                    h('td', { className: 'tp-mono' }, item.latest ? (item.assertions > 0 ? item.assertionPassed : '—') : '—'),
                  ),
                ),
              ),
            ),
      ),
      h('div', { className: 'tp-panel' },
        h('div', { className: 'tp-panel-head' }, h('strong', null, '未覆盖用例')),
        uncovered.length === 0
          ? h('div', { className: 'tp-positive-state' }, h('span', { className: 'tp-pill tp-pill-green' }, '已全部覆盖'), h('span', { className: 'tp-hint' }, '所有 Web 用例都至少执行过一次；新增脚本后这里会自动列出未覆盖项。'))
          : h('ul', { className: 'tp-gap-list' }, uncovered.map((script) => h('li', { key: script.id }, `${script.id} · ${script.name}（最近更新 ${nowText(script.updatedAt)}）`))),
      ),
    )
  }

  return { WebRunDrawer, WebReportPage, WebOverviewPage, WebCoveragePage }
}
