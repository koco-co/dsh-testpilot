/**
 * dsh-testpilot APP 自动化概览与报告（回归批次、测试报告、覆盖率与快速开始）。
 */
import type { ClientKit } from '../../kit.js'
import type {
  AndroidAvdsCatalogView,
  AndroidSessionView,
  AndroidToolchainView,
  AppFlowItem,
  AppScriptItem,
  DeviceItem,
  SuiteItem,
} from './types.js'
import { latestAppSuiteRuns } from './suite-run-status.js'

export function createAppOverviewSection(kit: ClientKit) {
  const {
    h,
    useState,
    call,
    useLoad,
    useAutoRefresh,
    isRunActive,
    navigateWorkbench,
    startTestModeAiTask,
    nowText,
    Badge,
    Button,
    InfoTip,
    NavButton,
    QuickStartGrid,
    PageHead,
    ErrorBanner,
    Empty,
    StatCard,
    RunDrawer,
    EntityRef,
    FilterBar,
    Pager,
    usePaged,
  } = kit

  /** APP 批量回归（v1.14）：从串行套件与设备派生只读回归批次，不伪造执行结果。 */
  function AppRegressionsPage(): JSX.Element {
    const suites = useLoad<{ items: SuiteItem[] }>(() => call('/tp/api/suites?kind=app'), [])
    const scripts = useLoad<{ items: AppScriptItem[] }>(() => call('/tp/api/appscripts'), [])
    const devices = useLoad<{ items: DeviceItem[] }>(() => call('/tp/api/devices'), [])
    const runs = useLoad<{ items: Array<{ id: string; status: string; startedAt: string; request?: { url?: string } }> }>(() => call('/tp/api/runs?kind=app&limit=100'), [])
    const batchRuns = useLoad<{
      items: Array<{ id: string; kind: string; scope: string; suiteId?: string | null; status: string; createdAt: string }>
    }>(() => call('/tp/api/batch-runs'), [])
    const suiteItems = suites.data?.items ?? []
    const scriptItems = scripts.data?.items ?? []
    const deviceItems = devices.data?.items ?? []
    const runItems = runs.data?.items ?? []
    const batchItems = batchRuns.data?.items ?? []
    const latestBySuite = latestAppSuiteRuns(suiteItems, runItems, batchItems)
    const onlineDevices = deviceItems.filter((item) => item.status === 'online').length
    const batches = suiteItems.map((suite) => {
      const known = suite.appScriptIds.filter((scriptId) => scriptItems.some((script) => script.id === scriptId))
      const latest = latestBySuite.get(suite.id)
      return {
        suite,
        total: suite.appScriptIds.length,
        known: known.length,
        missing: suite.appScriptIds.length - known.length,
        latestStatus: latest?.status ?? '',
        latestId: latest?.id ?? '',
        latestAt: latest?.at ?? '',
      }
    })
    const ready = batches.filter((item) => item.total > 0 && item.missing === 0).length
    useAutoRefresh(
      runItems.some((run) => isRunActive(run.status)) || batchItems.some((batch) => isRunActive(batch.status)),
      () => { runs.reload(); batchRuns.reload() },
      3000,
    )

    return h(
      'div',
      { className: 'tp-stack' },
      h(ErrorBanner, { error: suites.error ?? scripts.error ?? devices.error ?? runs.error ?? batchRuns.error }),
      h(PageHead, {
        moduleId: 'app',
        title: '批量回归',
        subtitle: '按 APP 串行套件汇成回归批次并回传最近一次真实运行状态；执行需 Appium 与在线设备。',
        actions: h('div', { className: 'tp-table-actions' }, h(Button, { onClick: () => { suites.reload(); scripts.reload(); devices.reload(); runs.reload(); batchRuns.reload() } }, '刷新'), h(NavButton, { moduleId: 'app', pageId: 'serial-suites', variant: 'primary' }, '去编排套件')),
      }),
      h(
        'div',
        { className: 'tp-kpis' },
        h(StatCard, { label: '回归批次', value: String(batches.length) }),
        h(StatCard, { label: '可编排批次', value: String(ready) }),
        h(StatCard, { label: '在线设备', value: String(onlineDevices) }),
      ),
      h(
        'div',
        { className: 'tp-panel' },
        h('div', { className: 'tp-panel-head' }, h('h3', null, '回归批次')),
        batches.length === 0
          ? h(Empty, {
              text: '暂无可回归的 APP 批次',
              hint: '先到「串行套件」编排多个 APP 脚本为批次。',
              action: h(NavButton, { moduleId: 'app', pageId: 'serial-suites', variant: 'default' }, '去编排套件'),
            })
          : h(
              'table',
              { className: 'tp-table' },
              h('thead', null, h('tr', null, h('th', null, '批次'), h('th', null, '名称'), h('th', null, '脚本数'), h('th', null, '在线设备'), h('th', null, '状态', h(InfoTip, { text: '最近一次套件/脚本运行的真实状态（排队中 / 执行中 / 通过 / 失败 / 已取消）；尚无运行记录时显示未执行。' })), h('th', null, '操作'))),
              h(
                'tbody',
                null,
                batches.map((item) =>
                  h(
                    'tr',
                    { key: item.suite.id },
                    h('td', { className: 'tp-mono' }, item.suite.id),
                    h('td', { className: 'tp-ellipsis', title: item.suite.name }, item.suite.name),
                    h('td', { className: 'tp-mono' }, item.missing > 0 ? `${item.total}（缺失 ${item.missing}）` : String(item.total)),
                    h('td', { className: 'tp-mono' }, String(onlineDevices)),
                    h(
                      'td',
                      { title: item.latestId ? `${item.latestId} · ${nowText(item.latestAt)}` : '尚无 APP 运行记录' },
                      item.latestStatus ? h(Badge, { status: item.latestStatus }) : h('span', { className: 'tp-hint' }, '未执行'),
                    ),
                    h('td', null, h('div', { className: 'tp-table-actions' }, h(NavButton, { size: 'sm', moduleId: 'app', pageId: 'serial-suites' }, '查看套件'))),
                  ),
                ),
              ),
            ),
      ),
    )
  }

  /** APP 测试报告（v1.14）：诚实空态 + 资产就绪度；无 APP 运行数据时不伪造报告。 */
  function AppReportsPage(): JSX.Element {
    const scripts = useLoad<{ items: AppScriptItem[] }>(() => call('/tp/api/appscripts'), [])
    const suites = useLoad<{ items: SuiteItem[] }>(() => call('/tp/api/suites?kind=app'), [])
    const runs = useLoad<{ items: Array<{ id: string; status: string; startedAt: string; request?: { url?: string } }> }>(() => call('/tp/api/runs?kind=app&limit=100'), [])
    const [openRunId, setOpenRunId] = useState<string | null>(null)
    const [runQuery, setRunQuery] = useState('')
    const scriptItems = scripts.data?.items ?? []
    const suiteItems = suites.data?.items ?? []
    const runItems = runs.data?.items ?? []
    const scriptById = new Map(scriptItems.map((s) => [s.id, s.name]))
    const kw = runQuery.trim().toLowerCase()
    const filteredRuns = runItems.filter((run) => {
      if (!kw) return true
      const url = run.request?.url ?? ''
      const sid = url.startsWith('app://') ? url.slice('app://'.length) : ''
      const sname = sid ? (scriptById.get(sid) ?? '') : ''
      return `${run.id} ${run.status} ${sid} ${sname}`.toLowerCase().includes(kw)
    })
    const pagedRuns = usePaged(filteredRuns)
    const covered = scriptItems.filter((script) => suiteItems.some((suite) => suite.appScriptIds.includes(script.id))).length

    return h(
      'div',
      { className: 'tp-stack' },
      h(ErrorBanner, { error: scripts.error ?? suites.error ?? runs.error }),
      h(PageHead, {
        moduleId: 'app',
        title: '测试报告',
        subtitle: 'APP 运行记录与报告；每次执行都会保留日志、步骤与证据，便于复盘与导出。',
        actions: h('div', { className: 'tp-table-actions' }, h(Button, { onClick: () => { scripts.reload(); suites.reload(); runs.reload() } }, '刷新')),
      }),
      h(
        'div',
        { className: 'tp-kpis' },
        h(StatCard, { label: 'APP 脚本', value: String(scriptItems.length) }),
        h(StatCard, { label: '串行套件', value: String(suiteItems.length) }),
        h(StatCard, { label: '执行记录', value: String(runItems.length) }),
      ),
      h(
        'div',
        { className: 'tp-panel' },
        h('div', { className: 'tp-panel-head' }, h('h3', null, `运行记录（${filteredRuns.length}${filteredRuns.length !== runItems.length ? `/${runItems.length}` : ''}）`)),
        h(
          FilterBar,
          { activeCount: runQuery ? 1 : 0, onReset: () => setRunQuery('') },
          h('input', {
            className: 'tp-input',
            style: { flex: '1 1 220px', maxWidth: 320 },
            value: runQuery,
            onChange: (event: React.ChangeEvent<HTMLInputElement>) => setRunQuery(event.target.value),
            placeholder: '搜索运行编号、脚本或状态…',
            'aria-label': '搜索 APP 运行记录',
          }),
        ),
        runItems.length === 0
          ? h(Empty, {
              text: 'APP 尚无执行记录',
              hint: '在「自动化用例」或「业务流程」中执行脚本/套件后，运行记录与截图证据会出现在这里。',
              action: h(NavButton, { moduleId: 'app', pageId: 'cases', variant: 'default' }, '去自动化用例'),
            })
          : filteredRuns.length === 0
            ? h(Empty, { text: '暂无匹配的 APP 运行记录', hint: '请调整搜索词或状态筛选。' })
            : h(
                'table',
                { className: 'tp-table' },
                h('thead', null, h('tr', null, h('th', null, '运行'), h('th', null, '脚本'), h('th', null, '状态'), h('th', null, '开始时间'), h('th', null, '操作'))),
                h('tbody', null, pagedRuns.items.map((run) => {
                  const url = run.request?.url ?? ''
                  const sid = url.startsWith('app://') ? url.slice('app://'.length) : ''
                  return h(
                    'tr',
                    { key: run.id },
                    h('td', { className: 'tp-mono' }, run.id),
                    h('td', null, sid ? h(EntityRef, { id: sid, name: scriptById.get(sid) ?? sid }) : '—'),
                    h('td', null, h(Badge, { status: run.status })),
                    h('td', { className: 'tp-hint' }, nowText(run.startedAt)),
                    h('td', null, h(Button, { size: 'sm', onClick: () => setOpenRunId(run.id) }, '查看')),
                  )
                })),
              ),
        h(Pager, { page: pagedRuns.page, total: filteredRuns.length, onPage: pagedRuns.setPage }),
      ),
      openRunId ? h(RunDrawer, { runId: openRunId, onClose: () => setOpenRunId(null) }) : null,
      h(
        'div',
        { className: 'tp-panel' },
        h('div', { className: 'tp-panel-head' }, h('h3', null, '资产就绪度'), h('span', { className: 'tp-hint' }, `${covered}/${scriptItems.length} 个脚本已纳入套件`)),
        scriptItems.length === 0
          ? h(Empty, { text: '暂无 APP 脚本资产', hint: '先新建 Appium / WebdriverIO 脚本。', action: h(NavButton, { moduleId: 'app', pageId: 'cases', variant: 'default' }, '新建脚本') })
          : h(
              'table',
              { className: 'tp-table' },
              h('thead', null, h('tr', null, h('th', null, '编号'), h('th', null, '脚本'), h('th', null, '平台'), h('th', null, '所属套件'), h('th', null, '执行状态', h(InfoTip, { text: '展示最近一次运行结果，未执行时显示「未执行」。' })))),
              h('tbody', null, scriptItems.map((script) => {
                const inSuites = suiteItems.filter((suite) => suite.appScriptIds.includes(script.id))
                const latestRun = runItems.find((r) => r.request?.url === `app://${script.id}`) ?? null
                return h(
                  'tr',
                  { key: script.id },
                  h('td', { className: 'tp-mono' }, script.id),
                  h('td', { className: 'tp-ellipsis', title: script.name }, script.name),
                  h('td', null, script.platform === 'ios' ? 'iOS' : 'Android'),
                  h(
                    'td',
                    null,
                    inSuites.length === 0
                      ? h('span', { className: 'tp-hint' }, '—')
                      : h(
                          'div',
                          { className: 'tp-row', style: { gap: 6, flexWrap: 'wrap' } },
                          inSuites.map((suite) => h(EntityRef, { key: suite.id, id: suite.id, name: suite.name })),
                        ),
                  ),
                  h(
                    'td',
                    null,
                    latestRun
                      ? h(
                          'div',
                          { className: 'tp-row', style: { gap: 6, alignItems: 'center' } },
                          h(Badge, { status: latestRun.status }),
                          h('button', { type: 'button', className: 'tp-link tp-mono', onClick: () => setOpenRunId(latestRun.id) }, latestRun.id),
                        )
                      : h('span', { className: 'tp-hint' }, '未执行'),
                  ),
                )
              })),
            ),
      ),
    )
  }

  /** APP 功能覆盖（v1.14）：按平台统计脚本资产覆盖，执行覆盖待 Appium 接入。 */
  function AppCoveragePage(): JSX.Element {
    const scripts = useLoad<{ items: AppScriptItem[] }>(() => call('/tp/api/appscripts'), [])
    const suites = useLoad<{ items: SuiteItem[] }>(() => call('/tp/api/suites?kind=app'), [])
    const flows = useLoad<{ items: AppFlowItem[] }>(() => call('/tp/api/appflows'), [])
    const devices = useLoad<{ items: DeviceItem[] }>(() => call('/tp/api/devices'), [])
    const scriptItems = scripts.data?.items ?? []
    const suiteItems = suites.data?.items ?? []
    const flowItems = flows.data?.items ?? []
    const onlineDevices = (devices.data?.items ?? []).filter((item) => item.status === 'online').length
    const platforms = ['android', 'ios'].map((platform) => {
      const platformScripts = scriptItems.filter((script) => script.platform === platform)
      const referenced = platformScripts.filter((script) => suiteItems.some((suite) => suite.appScriptIds.includes(script.id))).length
      const percent = platformScripts.length === 0 ? 0 : Math.round((referenced / platformScripts.length) * 100)
      return { platform, total: platformScripts.length, referenced, percent }
    })

    return h(
      'div',
      { className: 'tp-stack' },
      h(ErrorBanner, { error: scripts.error ?? suites.error }),
      h(PageHead, {
        moduleId: 'app',
        title: '功能覆盖',
        subtitle: '按平台统计 APP 脚本资产与套件编排覆盖，以及最近回放情况。',
        actions: h('div', { className: 'tp-table-actions' }, h(Button, { onClick: () => { scripts.reload(); suites.reload(); flows.reload() } }, '刷新'), h(NavButton, { moduleId: 'app', pageId: 'cases', variant: 'primary' }, '去自动化用例')),
      }),
      h(
        'div',
        { className: 'tp-kpis' },
        h(StatCard, { label: 'APP 脚本', value: String(scriptItems.length) }),
        h(StatCard, { label: '公共流程', value: String(flowItems.length) }),
        h(StatCard, { label: '串行套件', value: String(suiteItems.length) }),
        h(StatCard, { label: '在线设备', value: String(onlineDevices) }),
      ),
      h(
        'div',
        { className: 'tp-panel' },
        h('div', { className: 'tp-panel-head' }, h('h3', null, '平台覆盖')),
        scriptItems.length === 0
          ? h(Empty, { text: '暂无 APP 脚本资产', hint: '新建脚本后即可统计平台覆盖情况。', action: h(NavButton, { moduleId: 'app', pageId: 'cases', variant: 'default' }, '新建脚本') })
          : h(
              'table',
              { className: 'tp-table' },
              h('thead', null, h('tr', null, h('th', null, '平台'), h('th', null, '脚本'), h('th', null, '已纳入套件'), h('th', null, '覆盖率'), h('th', null, '说明'))),
              h('tbody', null, platforms.map((row) =>
                h(
                  'tr',
                  { key: row.platform },
                  h('td', null, row.platform === 'ios' ? 'iOS' : 'Android'),
                  h('td', { className: 'tp-mono' }, String(row.total)),
                  h('td', { className: 'tp-mono' }, String(row.referenced)),
                  h('td', null, h('span', { className: 'tp-badge ' + (row.percent >= 80 ? 'tp-badge-confirmed' : row.percent > 0 ? 'tp-badge-draft' : 'tp-badge-deprecated') }, row.percent + '%')),
                  h('td', { className: 'tp-hint' }, row.total === 0 ? '平台暂无脚本' : row.percent >= 100 ? '全部脚本已纳入套件' : '仍有脚本未纳入串行套件'),
                ),
              )),
            ),
      ),
    )
  }

  function AppQuickstartPage(): JSX.Element {
    const devices = useLoad<{ items: DeviceItem[] }>(() => call('/tp/api/devices'), [])
    const scripts = useLoad<{ items: AppScriptItem[] }>(() => call('/tp/api/appscripts'), [])
    const flows = useLoad<{ items: AppFlowItem[] }>(() => call('/tp/api/appflows'), [])
    const suites = useLoad<{ items: SuiteItem[] }>(() => call('/tp/api/suites?kind=app'), [])
    const toolchain = useLoad<{ toolchain: AndroidToolchainView } | null>(() => call('/tp/api/android/toolchain').catch(() => null), [])
    const avds = useLoad<{ avds: AndroidAvdsCatalogView } | null>(() => call('/tp/api/android/avds').catch(() => null), [])
    const sessions = useLoad<{ sessions: AndroidSessionView[] } | null>(() => call('/tp/api/android/sessions').catch(() => null), [])

    const refresh = (): void => {
      devices.reload()
      scripts.reload()
      flows.reload()
      suites.reload()
      toolchain.reload()
      avds.reload()
      sessions.reload()
    }

    const deviceItems = devices.data?.items ?? []
    const onlineDeviceCount = deviceItems.filter((item) => item.status === 'online').length
    const scriptItems = scripts.data?.items ?? []
    const flowItems = flows.data?.items ?? []
    const suiteItems = suites.data?.items ?? []

    const tc = toolchain.data?.toolchain ?? null
    const sdkReady = Boolean(tc?.java.compatible && tc?.sdk.adb && tc?.sdk.emulator && tc?.sdk.sdkmanager)
    const avdList = avds.data?.avds?.avds ?? []
    const runningSessionCount = (sessions.data?.sessions ?? []).filter((s) => s.state === 'online' || s.state === 'booting').length
    const envStatusText = !tc
      ? '环境探测中…'
      : sdkReady
        ? `SDK 就绪 · ${avdList.length} 个 AVD（${runningSessionCount} 台运行中）`
        : tc.java.compatible
          ? 'SDK 未就绪 · 需引导安装'
          : 'JDK 17+ 未就绪 · 需配置'

    const readyBatchCount = suiteItems.filter(
      (suite) => suite.appScriptIds.length > 0 && suite.appScriptIds.every((id) => scriptItems.some((s) => s.id === id)),
    ).length

    return h(
      'div',
      { className: 'tp-stack' },
      h(ErrorBanner, { error: devices.error ?? scripts.error ?? flows.error ?? suites.error }),
      h(PageHead, {
        moduleId: 'app',
        title: '快速开始',
        subtitle: '总览 APP 自动化的环境准备、设备调试、脚本编排与回归报告全链路配置。',
        actions: [
          h(Button, { key: 'refresh', size: 'sm', onClick: refresh }, '刷新'),
          h(Button, { key: 'env', size: 'sm', onClick: () => navigateWorkbench('app', 'env-simulator') }, '环境与模拟'),
          h(Button, { key: 'new', size: 'sm', variant: 'primary', onClick: () => navigateWorkbench('app', 'devices') }, '登记设备'),
        ],
      }),
      h(QuickStartGrid, {
        primaryFirst: false,
        subtitle: '首次使用，从「准备环境与模拟器」开始；每一步均展示当前工作区的实时配置状态。',
        cards: [
          {
            title: '准备环境与模拟器',
            tag: '环境与模拟',
            desc: '检测 JDK 17+ 与 Android SDK，下载系统镜像、创建/启停 AVD 模拟器，并支持本地/HTTPS/拖拽安装与卸载 .apk。',
            status: envStatusText,
            cta: '去环境与模拟',
            onClick: () => navigateWorkbench('app', 'env-simulator'),
          },
          {
            title: '登记与调试设备',
            tag: '设备管理',
            desc: '登记真机或模拟器到设备清单；在设备工作台查看 adb 投屏画面、执行点击/滑动/输入与截图留证。',
            status: `已登记 ${deviceItems.length} 台 · 在线 ${onlineDeviceCount} 台`,
            cta: '设备管理',
            extraAction: { label: '设备工作台', onClick: () => navigateWorkbench('app', 'workbench') },
            onClick: () => navigateWorkbench('app', 'devices'),
          },
          {
            title: '编排脚本与公共流程',
            tag: '测试资产',
            desc: '维护移动端自动化脚本，并将高频登录、权限弹窗或初始化步骤抽离为可复用的公共流程片段。',
            status: `脚本 ${scriptItems.length} 条 · 公共流程 ${flowItems.length} 个`,
            cta: '自动化用例',
            extraAction: { label: '公共流程', onClick: () => navigateWorkbench('app', 'flows') },
            onClick: () => navigateWorkbench('app', 'cases'),
          },
          {
            title: '组装串行套件',
            tag: '测试资产',
            desc: '按执行顺序将多个 APP 脚本编排为串行套件，作为批量回归与覆盖率统计的最小调度单元。',
            status: `已编排 ${suiteItems.length} 个串行套件`,
            cta: '串行套件',
            onClick: () => navigateWorkbench('app', 'serial-suites'),
          },
          {
            title: '测试模式规划回归',
            tag: '测试模式',
            desc: '携带当前设备与脚本上下文进入测试模式，协助拆解移动端测试点、生成脚本草稿或补全弱网/权限场景。',
            status: `已接入 ${deviceItems.length} 台设备 · ${scriptItems.length} 条脚本`,
            cta: '打开测试模式',
            onClick: () => {
              void startTestModeAiTask({
                title: '请协助梳理移动端 APP 的测试场景与自动化脚本草稿：',
                skill: 'app-automation',
                instruction: '请依据 `app-automation` 技能的脚本与测试设计规范完成规划，具体要求如下：\n\n1. **场景覆盖**：重点覆盖核心业务路径、弱网与断网异常以及系统权限场景。\n2. **草稿沉淀**：将建议补充的测试点与脚本保存为草稿，等待人工评审。',
                context: `- 已登记设备：${deviceItems.length} 台（在线 ${onlineDeviceCount} 台）\n- 本机 AVD：${avdList.length} 个（运行中 ${runningSessionCount} 台）\n- 已有 APP 脚本：${scriptItems.length} 条`,
              })
            },
          },
          {
            title: '批量回归与报告覆盖',
            tag: '回归与报告',
            desc: '在串行套件中查看最近一次真实运行状态与在线设备依赖，集中查阅执行记录报告。',
            status: `可回归 ${readyBatchCount} / ${suiteItems.length} 批次`,
            cta: '查看套件',
            extraAction: { label: '测试报告', onClick: () => navigateWorkbench('app', 'reports') },
            onClick: () => navigateWorkbench('app', 'serial-suites'),
          },
        ],
      }),
      h('h2', { className: 'tp-section-heading' }, '测试概览'),
      h(
        'div',
        { className: 'tp-grid' },
        h(StatCard, { label: '已登记设备', value: deviceItems.length, hint: `其中 ${onlineDeviceCount} 台当前在线` }),
        h(StatCard, { label: 'APP 脚本资产', value: scriptItems.length }),
        h(StatCard, { label: '公共流程', value: flowItems.length }),
        h(StatCard, { label: '串行套件', value: suiteItems.length }),
      ),
      h('div', { className: 'tp-qs-aux', style: { marginTop: 4 } },
        h('span', { className: 'tp-hint' }, '更多配置与统计：'),
        h(NavButton, { size: 'sm', moduleId: 'testsuite', pageId: 'traceability' }, '查看追溯矩阵'),
        h(NavButton, { size: 'sm', moduleId: 'app', pageId: 'device-workbench' }, '打开设备工作台'),
      ),
    )
  }

  return { AppRegressionsPage, AppReportsPage, AppCoveragePage, AppQuickstartPage }
}
