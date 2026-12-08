/**
 * dsh-testpilot 平台导航配置、状态标签映射、菜单显隐默认设置与错误跳转路由。
 */

export const STATUS_LABEL: Record<string, string> = {
  draft: '草稿',
  confirmed: '已确认',
  deprecated: '已废弃',
  passed: '通过',
  failed: '失败',
  error: '错误',
  queued: '排队中',
  running: '执行中',
  canceled: '已取消',
  open: '待澄清',
  resolved: '已澄清',
}
/** 运行状态徽标配色：排队灰蓝、执行中蓝、通过绿、失败/错误红、已取消灰。 */
export const RUN_STATUS_CLASS: Record<string, string> = {
  queued: 'qa-badge-queued',
  running: 'qa-badge-running',
  passed: 'qa-badge-confirmed',
  failed: 'qa-badge-failed',
  error: 'qa-badge-failed',
  canceled: 'qa-badge-canceled',
  open: 'qa-badge-queued',
  resolved: 'qa-badge-confirmed',
}
/** 运行中心统一状态映射：所有 run.status 文案与配色都必须经由此函数，禁止各处硬编码。 */
export function statusMeta(status: string): { label: string; className: string } {
  const cls =
    RUN_STATUS_CLASS[status] ??
    (status === 'draft' ? 'qa-badge-draft' : status === 'confirmed' ? 'qa-badge-confirmed' : 'qa-badge-deprecated')
  return { label: STATUS_LABEL[status] ?? status, className: `qa-badge ${cls}` }
}
/** 运行状态文案（表格 / 统计 / 抽屉标题等非徽标场景复用同一映射）。 */
export function runStatusLabel(status: string): string {
  return statusMeta(status).label
}
/** 仍需轮询、可取消的运行状态。 */
export function isRunActive(status: string | undefined | null): boolean {
  return status === 'queued' || status === 'running'
}
/** 测试报告状态筛选下拉：空串代表全部状态，其余标签复用统一映射。 */
export const RUN_STATUS_FILTERS: Array<{ value: string; label: string }> = [
  { value: '', label: '全部状态' },
  ...(['queued', 'running', 'passed', 'failed', 'error', 'canceled'] as const).map((status) => ({
    value: status,
    label: runStatusLabel(status),
  })),
]

export const SOURCE_LABEL: Record<string, string> = { openapi: 'OpenAPI', manual: '手工' }
export const CATEGORY_LABEL: Record<string, string> = {
  functional: '功能',
  api: '接口',
  web: 'Web',
  perf: '性能',
  security: '安全',
  compat: '兼容',
}
export const KIND_LABEL: Record<string, string> = { manual: '手工', api: '接口', web: 'Web', app: 'APP / 移动端' }

export function resolveErrorAction(error: string): { label: string; moduleId: string; pageId: string } | null {
  if (/未选择环境|缺少\s*url|base_?url|测试环境|环境不存在/.test(error)) {
    return { label: '去配置测试环境', moduleId: 'api', pageId: 'environments' }
  }
  if (/数据库连接不存在|尚未配置数据库连接|未选择数据库连接/.test(error)) {
    return { label: '去配置数据库连接', moduleId: 'db', pageId: 'connections' }
  }
  if (/没有接口|尚未导入接口/.test(error)) {
    return { label: '去接口管理导入', moduleId: 'api', pageId: 'interfaces' }
  }
  if (/未登记设备|没有可用设备/.test(error)) {
    return { label: '去设备管理', moduleId: 'app', pageId: 'devices' }
  }
  return null
}

export interface WorkbenchPageDef {
  id: string
  labelKey: string
  /** 直出副标题（不随语言切换），新增页面优先用 subtitleKey。 */
  subtitle?: string
  /** 副标题的 locale key（随语言切换）。 */
  subtitleKey?: string
  /** 页面自带标题区（如依赖图谱），避免 shell 再渲染一遍标题/副标题。 */
  ownHead?: boolean
  /** 实验性功能标记：在侧栏子菜单与页头展示「实验性」标签。 */
  experimental?: boolean
}

/** 供 SSR 冒烟与深链预置初始视图：指定模块/子页并临时启用对应模块。 */
export interface WorkbenchInitialView {
  moduleId?: string
  pageId?: string
  settings?: Partial<WorkspaceSettingsData>
}

export interface WorkbenchGroupDef {
  eyebrow?: string
  title?: string
  items: WorkbenchPageDef[]
}

export interface WorkbenchModuleDef {
  id: string
  labelKey: string
  groups: WorkbenchGroupDef[]
  /** 缺陷管理：无子菜单，内容整块留白。 */
  blank?: boolean
  /** 设置页：不在顶部菜单显隐开关里，永远显示且排最后。 */
  settings?: boolean
}

/** 平台设置（host 侧 key：functional 表示测试管理；客户端模块 id 做映射）。 */
export interface WorkspaceSettingsData {
  modules: Record<string, boolean>
  submenus: Record<string, boolean>
}

/** 与宿主 DEFAULT_WORKSPACE_MODULES 对齐（ADR-0017 修订）：缺陷管理暂时下线，默认不展示，设置页仍可开启。 */
export const DEFAULT_SETTINGS: WorkspaceSettingsData = {
  modules: { functional: true, api: true, web: true, app: true, perf: true, db: true, defect: false },
  submenus: {},
}

/**
 * 缺陷管理是否对当前界面可见。
 * 由主面板在每次渲染时同步，供运行详情、功能总览、回归清单等跨模块入口判断，
 * 避免模块隐藏后仍出现「创建缺陷」「缺陷分布」等不可达入口。
 */
let defectModuleVisible = false
export const setDefectModuleVisible = (visible: boolean): void => {
  defectModuleVisible = visible
}
export const isDefectModuleVisible = (): boolean => defectModuleVisible

export const moduleHostKey = (moduleId: string): string => (moduleId === 'testsuite' ? 'functional' : moduleId)

export const normalizeSettings = (input: Partial<WorkspaceSettingsData> | null | undefined): WorkspaceSettingsData => {
  const modules: Record<string, boolean> = { ...DEFAULT_SETTINGS.modules, ...(input?.modules ?? {}) }
  modules.functional = true
  return { modules, submenus: { ...(input?.submenus ?? {}) } }
}

export const submenuKey = (moduleId: string, pageId: string): string => `${moduleId}:${pageId}`

export const submenuVisible = (settings: WorkspaceSettingsData, moduleId: string, pageId: string): boolean =>
  settings.submenus[submenuKey(moduleId, pageId)] !== false

export const MODULES: WorkbenchModuleDef[] = [
  {
    id: 'testsuite',
    labelKey: 'navTestsuite',
    groups: [
      {
        eyebrow: 'PROJECT',
        title: '项目知识库',
        items: [
          { id: 'overview', labelKey: 'pageTestsuiteOverview', subtitle: '项目测试资产总览：需求文档、功能模块、业务规则、测试点与近期执行表现。', ownHead: true },
          { id: 'knowledge', labelKey: 'pageTestsuiteKnowledge', subtitle: '按功能模块汇总文档、规则、测试点与经验沉淀，作为测试设计的统一入口。' },
          { id: 'docs', labelKey: 'pageTestsuiteDocs', subtitle: '上传或粘贴需求文档，确认后作为测试点与用例的来源依据。' },
          { id: 'experience', labelKey: 'pageTestsuiteExperience', subtitle: '记录可复用的测试经验与踩坑结论，供后续用例设计参考。' },
        ],
      },
      {
        eyebrow: 'DESIGN',
        title: '测试设计',
        items: [
          { id: 'function-modules', labelKey: 'pageTestsuiteFunctionModules', subtitle: '从需求拆出的功能模块清单，维护状态与规则、用例数量。' },
          { id: 'business-rules', labelKey: 'pageTestsuiteBusinessRules', subtitle: '按模块沉淀业务规则，作为测试点设计与覆盖审计的依据。' },
          { id: 'testpoints', labelKey: 'pageTestsuiteTestpoints', subtitle: '从需求与规则拆出的验证点，标注分类、优先级与所属模块。' },
          { id: 'case-specs', labelKey: 'pageTestsuiteCaseSpecs', subtitle: '上传团队样例用例，由 AI 提炼用例规范草案，人工确认后作为团队规范生效。' },
          { id: 'cases', labelKey: 'pageTestsuiteCases', subtitle: '按模块维护功能测试用例，支持评审、状态流转与步骤管理。' },
          { id: 'clarifications', labelKey: 'pageTestsuiteClarifications', subtitle: '记录需求中的待澄清问题，跟踪处理状态避免遗漏。' },
        ],
      },
      {
        eyebrow: 'CODE',
        title: '代码分析',
        items: [
          { id: 'source', labelKey: 'pageTestsuiteSource', subtitle: '查看源码仓库提交记录与工作区状态，作为变更分析与回归的依据。' },
          { id: 'business-analysis', labelKey: 'pageTestsuiteBusinessAnalysis', subtitle: '按功能模块梳理测试点、规则与代码证据，AI 可基于当前版本补充建议。' },
          { id: 'change-impact', labelKey: 'pageTestsuiteChangeImpact', subtitle: '基于最近一次提交 diff 分析变更风险与建议补充的测试。' },
          { id: 'regression', labelKey: 'pageTestsuiteRegression', subtitle: '基于近期失败记录与未覆盖模块自动整理待回归清单。' },
        ],
      },
      {
        eyebrow: 'QUALITY',
        title: '质量与数据',
        items: [
          { id: 'coverage', labelKey: 'pageTestsuiteCoverage', subtitle: '审计功能模块的业务规则与测试用例覆盖情况，发现覆盖缺口。' },
          { id: 'requirement-coverage', labelKey: 'pageTestsuiteRequirementCoverage', subtitle: '从需求到规则、测试点与用例的覆盖率视图，聚焦未被覆盖的部分。' },
          { id: 'traceability', labelKey: 'pageTestsuiteTraceability', subtitle: '按功能模块串起来源文档、业务规则、测试点与测试用例，定位断开的追溯链路。' },
          { id: 'standards', labelKey: 'pageTestsuiteStandards', subtitle: '团队级测试设计、评审与追溯规范。' },
          { id: 'db-design', labelKey: 'pageTestsuiteDbDesign', subtitle: '数据库测试的数据设计与断言约定。' },
          { id: 'data', labelKey: 'pageTestsuiteData', subtitle: '需求文档的只读索引；用例与经验请到对应页面检索。' },
          { id: 'settings-data', labelKey: 'pageTestsuiteSettingsData', subtitle: '项目数据表统计、备份恢复与资产导出。' },
        ],
      },
    ],
  },
  {
    id: 'api',
    labelKey: 'navApi',
    groups: [
      {
        eyebrow: 'WORKSPACE',
        title: '测试概览',
        items: [
          { id: 'overview', labelKey: 'pageApiOverview', subtitle: '查看接口用例执行趋势、结果分布与环境表现', ownHead: true },
          { id: 'interface-coverage', labelKey: 'pageApiInterfaceCoverage', subtitle: '按模块查看接口覆盖率与尚未被用例覆盖的接口。' },
        ],
      },
      {
        eyebrow: 'CATALOG',
        title: '接口资产',
        items: [
          { id: 'interfaces', labelKey: 'pageApiInterfaces', subtitle: 'OpenAPI / Postman 导入的接口资产，可查看详情、生成用例并批量回放。' },
          {
            id: 'dependency-graph',
            labelKey: 'pageApiDependencyGraph',
            subtitle: '从响应字段到请求参数，查看每一条数据传递关系',
            ownHead: true,
          },
          { id: 'standards', labelKey: 'pageApiStandards', subtitle: '接口自动化的命名、断言与安全约定。' },
        ],
      },
      {
        eyebrow: 'COMPOSE',
        title: '用例编排',
        items: [
          { id: 'cases', labelKey: 'pageApiCases', subtitle: '用节点编排接口用例：前置 → 主接口 → 后置。' },
          { id: 'business-flows', labelKey: 'pageApiBusinessFlows', subtitle: '用业务流程把多个接口串成端到端场景，可引用到节点流。' },
          { id: 'fixtures', labelKey: 'pageApiFixtures', subtitle: '维护节点流的前置/后置夹具，跨用例复用准备与清理步骤。' },
        ],
      },
      {
        eyebrow: 'EXECUTE',
        title: '执行分析',
        items: [
          { id: 'environments', labelKey: 'pageApiEnvironments', subtitle: '维护接口执行环境：baseUrl、变量与密钥引用。' },
          { id: 'suites', labelKey: 'pageApiSuites', subtitle: '把节点流或 Web 用例编成测试套件，供执行计划按 cron 触发。' },
          { id: 'plans', labelKey: 'pageApiPlans', subtitle: '绑定套件与执行环境，按 cron 定时执行或立即执行。' },
          { id: 'reports', labelKey: 'pageApiReports', subtitle: '查看接口、节点流与 Web 的运行记录，导出报告并做失败归因。' },
        ],
      },
    ],
  },
  {
    id: 'web',
    labelKey: 'navWeb',
    groups: [
      {
        eyebrow: 'WORKSPACE',
        title: '工作台',
        items: [
          { id: 'overview', labelKey: 'pageWebOverview', subtitle: 'Web 自动化执行总览：Web 脚本、回放趋势、通过率与最近活动。', ownHead: true },
          { id: 'explore', labelKey: 'pageWebExplore', subtitle: '基于视觉理解的页面自动探索测试。', experimental: true },
          { id: 'env', labelKey: 'pageWebEnv', subtitle: '维护 Web 执行环境地址与变量；浏览器由宿主默认参数启动，无头模式按脚本配置。' },
        ],
      },
      {
        eyebrow: 'LIBRARY',
        title: '测试资产',
        items: [
          { id: 'cases', labelKey: 'pageWebCases', subtitleKey: 'pageWebCasesSub' },
          { id: 'suite', labelKey: 'pageWebSuites', subtitle: '把 Web 脚本编成套件，支持顺序回放；如需按 cron 定时触发，可前往「接口自动化 → 执行计划」配置。' },
          { id: 'flow', labelKey: 'pageWebFlows', subtitle: '沉淀可复用的公共步骤与页面状态。' },
        ],
      },
      {
        eyebrow: 'ANALYSIS',
        title: '分析与配置',
        items: [
          { id: 'coverage', labelKey: 'pageWebCoverage', subtitle: '按脚本与步骤查看 Web 用例覆盖情况，口径与数据来源在页内说明。' },
          { id: 'report', labelKey: 'pageWebReports', subtitleKey: 'pageWebReportsSub' },
        ],
      },
    ],
  },
  {
    id: 'app',
    labelKey: 'navApp',
    groups: [
      {
        eyebrow: 'DEVICES',
        title: '设备与环境',
        items: [
          { id: 'quickstart', labelKey: 'pageAppQuickstart', subtitle: 'APP 自动化快速上手与资产概览。', ownHead: true },
          { id: 'devices', labelKey: 'pageAppDevices', subtitle: '登记安卓设备并探测 adb 执行环境，查看设备状态与占用情况。' },
          { id: 'device-workbench', labelKey: 'pageAppDeviceWorkbench', subtitle: '真机投屏与交互式操作工作台。', ownHead: true, experimental: true },
          { id: 'env-simulator', labelKey: 'pageAppEnvSimulator', subtitle: '模拟器与移动端运行环境管理。', ownHead: true, experimental: true },
        ],
      },
      {
        eyebrow: 'ASSETS',
        title: '测试资产',
        items: [
          { id: 'cases', labelKey: 'pageAppCases', subtitle: '维护 APP 自动化脚本资产：步骤脚本与说明。' },
          { id: 'flows', labelKey: 'pageAppFlows', subtitle: '沉淀可复用的 APP 步骤片段，供串行套件引用。', ownHead: true },
          { id: 'serial-suites', labelKey: 'pageAppSerialSuites', subtitle: '按顺序编排多个 APP 脚本资产。', ownHead: true, experimental: true },
        ],
      },
      {
        eyebrow: 'REPORTS',
        title: '回归与报告',
        items: [
          { id: 'regressions', labelKey: 'pageAppRegressions', subtitle: '按串行套件汇总移动端回归批次。', ownHead: true, experimental: true },
          { id: 'reports', labelKey: 'pageAppReports', subtitle: 'APP 运行记录与测试报告。', ownHead: true, experimental: true },
          { id: 'coverage', labelKey: 'pageAppCoverage', subtitle: '按平台统计 APP 脚本资产与套件编排覆盖。', ownHead: true, experimental: true },
        ],
      },
    ],
  },
  {
    id: 'perf',
    labelKey: 'navPerf',
    groups: [
      {
        eyebrow: 'WORKSPACE',
        title: '测试概览',
        items: [{ id: 'overview', labelKey: 'pagePerfOverview', subtitle: '压测快速上手与近期执行、监控趋势概览。', ownHead: true }],
      },
      {
        eyebrow: 'CONFIG',
        title: '测试配置',
        items: [
          { id: 'environments', labelKey: 'pagePerfEnvironments', subtitle: '复用接口测试环境作为压测目标。' },
          { id: 'collectors', labelKey: 'pagePerfCollectors', subtitle: 'Prometheus 兼容数据源：配置采集器、运行 PromQL、保存面板，压测期间观察服务器指标。', ownHead: true },
          { id: 'datasets', labelKey: 'pagePerfDatasets', subtitle: '压测数据集：按行轮换用户名/密码/关键词等参数，让压测覆盖多组数据。', ownHead: true },
          { id: 'scenarios', labelKey: 'pagePerfScenarios', subtitle: '内置 HTTP 压测场景：目标接口、并发与持续时间。', ownHead: true },
          { id: 'plans', labelKey: 'pagePerfPlans', subtitle: '压测计划：按 cron 定时执行压测场景，也可立即执行一次并查看报告。', ownHead: true },
        ],
      },
      {
        eyebrow: 'EXECUTE',
        title: '执行与分析',
        items: [{ id: 'records', labelKey: 'pagePerfRecords', subtitle: '压测记录与报告：TPS、P95/P99、SLA 判定与逐秒吞吐。', ownHead: true }],
      },
    ],
  },
  {
    id: 'db',
    labelKey: 'navDb',
    groups: [
      {
        title: '数据库工作台',
        items: [
          { id: 'quickstart', labelKey: 'pageDbQuickstart', subtitle: '数据库测试快速上手与连接概览。', ownHead: true },
          { id: 'connections', labelKey: 'pageDbConnections', subtitle: '管理 PostgreSQL、MySQL 与 SQLite 只读数据库连接。' },
          { id: 'schema', labelKey: 'pageDbSchema', subtitle: '查看表结构与字段，维护字段映射约定。' },
          { id: 'sql-query', labelKey: 'pageDbSqlQuery', subtitle: '执行单条只读 SQL 查询并支持参数绑定。' },
          { id: 'shared-sql', labelKey: 'pageDbSharedSql', subtitle: '保存并复用只读 SQL 模板，可绑定连接一键运行。', ownHead: true },
        ],
      },
    ],
  },
  {
    id: 'defect',
    labelKey: 'navDefect',
    groups: [
      {
        title: '缺陷工作台',
        items: [
          { id: 'quickstart', labelKey: 'pageDefectQuickstart', subtitle: '缺陷管理快速上手与状态统计。', ownHead: true },
          { id: 'defects', labelKey: 'pageDefects', subtitle: '集中跟踪缺陷状态流转，支持列表与看板视图。' },
        ],
      },
    ],
  },
  { id: 'settings', labelKey: 'navSettings', groups: [], settings: true },
]
