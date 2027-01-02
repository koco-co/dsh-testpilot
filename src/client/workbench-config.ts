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
  interrupted: '已中断',
  partial: '部分完成',
  pending: '待执行',
  not_run: '未执行',
  open: '待澄清',
  resolved: '已澄清',
}
/** 运行状态徽标配色：排队灰蓝、执行中蓝、通过绿、失败/错误红、已取消灰。 */
const RUN_STATUS_CLASS: Record<string, string> = {
  queued: 'tp-badge-queued',
  running: 'tp-badge-running',
  passed: 'tp-badge-confirmed',
  failed: 'tp-badge-failed',
  error: 'tp-badge-failed',
  canceled: 'tp-badge-canceled',
  interrupted: 'tp-badge-canceled',
  partial: 'tp-badge-running',
  pending: 'tp-badge-queued',
  not_run: 'tp-badge-canceled',
  open: 'tp-badge-queued',
  resolved: 'tp-badge-confirmed',
}
/** 运行中心统一状态映射：所有 run.status 文案与配色都必须经由此函数，禁止各处硬编码。 */
export function statusMeta(status: string): { label: string; className: string } {
  const cls =
    RUN_STATUS_CLASS[status] ??
    (status === 'draft' ? 'tp-badge-draft' : status === 'confirmed' ? 'tp-badge-confirmed' : 'tp-badge-deprecated')
  return { label: STATUS_LABEL[status] ?? status, className: `tp-badge ${cls}` }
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
  ...(['queued', 'running', 'passed', 'failed', 'error', 'canceled', 'interrupted'] as const).map((status) => ({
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
  titleKey?: string
  items: WorkbenchPageDef[]
}

export interface WorkbenchModuleDef {
  id: string
  labelKey: string
  groups: WorkbenchGroupDef[]
  /** 设置页：不在顶部菜单显隐开关里，永远显示且排最后。 */
  settings?: boolean
}

/** 平台设置（host 侧 key：functional 表示测试管理；客户端模块 id 做映射）。 */
export interface WorkspaceSettingsData {
  modules: Record<string, boolean>
  submenus: Record<string, boolean>
}

/** 与宿主 DEFAULT_WORKSPACE_MODULES 对齐（PRD v3.3）：7 大业务模块默认全部可见。 */
const DEFAULT_SETTINGS: WorkspaceSettingsData = {
  modules: { functional: true, api: true, web: true, app: true, perf: true, db: true, defect: true },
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

/** 已通过用户验收、页头不再展示「实验性」标签的模块（全站 7 大业务模块及设置页已全部验收转正）。 */
export const STABLE_MODULES: ReadonlySet<string> = new Set([
  'testsuite',
  'api',
  'web',
  'app',
  'perf',
  'db',
  'defect',
  'settings',
])

export const MODULES: WorkbenchModuleDef[] = [
  {
    id: 'testsuite',
    labelKey: 'navTestsuite',
    groups: [
      {
        eyebrow: 'PROJECT',
        titleKey: 'groupTestsuiteProject',
        items: [
          { id: 'overview', labelKey: 'pageTestsuiteOverview', subtitleKey: 'pageTestsuiteOverviewSub', ownHead: true },
          { id: 'parity', labelKey: 'pageTestsuiteParity', subtitleKey: 'pageTestsuiteParitySub' },
          { id: 'docs', labelKey: 'pageTestsuiteDocs', subtitleKey: 'pageTestsuiteDocsSub' },
          { id: 'experience', labelKey: 'pageTestsuiteExperience', subtitleKey: 'pageTestsuiteExperienceSub' },
        ],
      },
      {
        eyebrow: 'DESIGN',
        titleKey: 'groupTestsuiteDesign',
        items: [
          {
            id: 'function-modules',
            labelKey: 'pageTestsuiteFunctionModules',
            subtitleKey: 'pageTestsuiteFunctionModulesSub',
          },
          {
            id: 'business-rules',
            labelKey: 'pageTestsuiteBusinessRules',
            subtitleKey: 'pageTestsuiteBusinessRulesSub',
          },
          { id: 'testpoints', labelKey: 'pageTestsuiteTestpoints', subtitleKey: 'pageTestsuiteTestpointsSub' },
          { id: 'case-specs', labelKey: 'pageTestsuiteCaseSpecs', subtitleKey: 'pageTestsuiteCaseSpecsSub' },
          { id: 'cases', labelKey: 'pageTestsuiteCases', subtitleKey: 'pageTestsuiteCasesSub' },
          {
            id: 'clarifications',
            labelKey: 'pageTestsuiteClarifications',
            subtitleKey: 'pageTestsuiteClarificationsSub',
          },
        ],
      },
      {
        eyebrow: 'QUALITY',
        titleKey: 'groupTestsuiteQuality',
        items: [
          { id: 'change-impact', labelKey: 'pageTestsuiteChangeImpact', subtitleKey: 'pageTestsuiteChangeImpactSub' },
          { id: 'traceability', labelKey: 'pageTestsuiteTraceability', subtitleKey: 'pageTestsuiteTraceabilitySub' },
          { id: 'settings-data', labelKey: 'pageTestsuiteSettingsData', subtitleKey: 'pageTestsuiteSettingsDataSub' },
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
        titleKey: 'groupApiWorkspace',
        items: [
          { id: 'overview', labelKey: 'pageApiOverview', subtitleKey: 'pageApiOverviewSub', ownHead: true },
          {
            id: 'coverage',
            labelKey: 'pageApiCoverage',
            subtitleKey: 'pageApiCoverageSub',
            ownHead: true,
          },
          { id: 'interfaces', labelKey: 'pageApiInterfaces', subtitleKey: 'pageApiInterfacesSub' },
          {
            id: 'dependency-graph',
            labelKey: 'pageApiDependencyGraph',
            subtitleKey: 'pageApiDependencyGraphSub',
            ownHead: true,
          },
          { id: 'specs', labelKey: 'pageApiSpecs', subtitleKey: 'pageApiSpecsSub', ownHead: true },
        ],
      },
      {
        eyebrow: 'COMPOSE',
        titleKey: 'groupApiCompose',
        items: [
          { id: 'cases', labelKey: 'pageApiCases', subtitleKey: 'pageApiCasesSub' },
          { id: 'flows', labelKey: 'pageApiFlows', subtitleKey: 'pageApiFlowsSub' },
          { id: 'fixtures', labelKey: 'pageApiFixtures', subtitleKey: 'pageApiFixturesSub' },
        ],
      },
      {
        eyebrow: 'EXECUTE',
        titleKey: 'groupApiExecute',
        items: [
          { id: 'environments', labelKey: 'pageApiEnvironments', subtitleKey: 'pageApiEnvironmentsSub' },
          { id: 'suites', labelKey: 'pageApiSuites', subtitleKey: 'pageApiSuitesSub' },
          { id: 'plans', labelKey: 'pageApiPlans', subtitleKey: 'pageApiPlansSub' },
          { id: 'reports', labelKey: 'pageApiReports', subtitleKey: 'pageApiReportsSub' },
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
        titleKey: 'groupWebWorkspace',
        items: [
          { id: 'overview', labelKey: 'pageWebOverview', subtitleKey: 'pageWebOverviewSub', ownHead: true },
          { id: 'env', labelKey: 'pageWebEnv', subtitleKey: 'pageWebEnvSub' },
        ],
      },
      {
        eyebrow: 'LIBRARY',
        titleKey: 'groupWebLibrary',
        items: [
          { id: 'autonomous', labelKey: 'pageWebAutonomous', subtitleKey: 'pageWebAutonomousSub' },
          { id: 'cases', labelKey: 'pageWebCases', subtitleKey: 'pageWebCasesSub' },
          { id: 'flow', labelKey: 'pageWebFlows', subtitleKey: 'pageWebFlowsSub' },
          { id: 'suite', labelKey: 'pageWebSuites', subtitleKey: 'pageWebSuitesSub' },
          { id: 'plans', labelKey: 'pageApiPlans', subtitleKey: 'pageWebPlansSub' },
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
        titleKey: 'groupAppDevices',
        items: [
          { id: 'quickstart', labelKey: 'pageAppQuickstart', subtitleKey: 'pageAppQuickstartSub', ownHead: true },
          { id: 'devices', labelKey: 'pageAppDevices', subtitleKey: 'pageAppDevicesSub' },
          {
            id: 'device-workbench',
            labelKey: 'pageAppDeviceWorkbench',
            subtitleKey: 'pageAppDeviceWorkbenchSub',
            ownHead: true,
          },
          {
            id: 'env-simulator',
            labelKey: 'pageAppEnvSimulator',
            subtitleKey: 'pageAppEnvSimulatorSub',
            ownHead: true,
          },
        ],
      },
      {
        eyebrow: 'ASSETS',
        titleKey: 'groupAppAssets',
        items: [
          { id: 'cases', labelKey: 'pageAppCases', subtitleKey: 'pageAppCasesSub' },
          { id: 'flows', labelKey: 'pageAppFlows', subtitleKey: 'pageAppFlowsSub', ownHead: true },
          {
            id: 'serial-suites',
            labelKey: 'pageAppSerialSuites',
            subtitleKey: 'pageAppSerialSuitesSub',
            ownHead: true,
          },
          { id: 'plans', labelKey: 'pageApiPlans', subtitleKey: 'pageAppPlansSub' },
          { id: 'reports', labelKey: 'pageAppReports', subtitleKey: 'pageAppReportsSub', ownHead: true },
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
        titleKey: 'groupPerfWorkspace',
        items: [{ id: 'overview', labelKey: 'pagePerfOverview', subtitleKey: 'pagePerfOverviewSub', ownHead: true }],
      },
      {
        eyebrow: 'CONFIG',
        titleKey: 'groupPerfConfig',
        items: [
          { id: 'environments', labelKey: 'pagePerfEnvironments', subtitleKey: 'pagePerfEnvironmentsSub' },
          { id: 'collectors', labelKey: 'pagePerfCollectors', subtitleKey: 'pagePerfCollectorsSub', ownHead: true },
          { id: 'datasets', labelKey: 'pagePerfDatasets', subtitleKey: 'pagePerfDatasetsSub', ownHead: true },
          { id: 'scenarios', labelKey: 'pagePerfScenarios', subtitleKey: 'pagePerfScenariosSub', ownHead: true },
          { id: 'plans', labelKey: 'pagePerfPlans', subtitleKey: 'pagePerfPlansSub', ownHead: true },
        ],
      },
      {
        eyebrow: 'EXECUTE',
        titleKey: 'groupPerfExecute',
        items: [{ id: 'records', labelKey: 'pagePerfRecords', subtitleKey: 'pagePerfRecordsSub', ownHead: true }],
      },
    ],
  },
  {
    id: 'db',
    labelKey: 'navDb',
    groups: [
      {
        titleKey: 'groupDbWorkbench',
        items: [
          { id: 'quickstart', labelKey: 'pageDbQuickstart', subtitleKey: 'pageDbQuickstartSub', ownHead: true },
          { id: 'connections', labelKey: 'pageDbConnections', subtitleKey: 'pageDbConnectionsSub' },
          { id: 'schema', labelKey: 'pageDbSchema', subtitleKey: 'pageDbSchemaSub' },
          { id: 'sql-query', labelKey: 'pageDbSqlQuery', subtitleKey: 'pageDbSqlQuerySub' },
        ],
      },
    ],
  },
  {
    id: 'defect',
    labelKey: 'navDefect',
    groups: [
      {
        titleKey: 'groupDefectWorkbench',
        items: [
          { id: 'quickstart', labelKey: 'pageDefectQuickstart', subtitleKey: 'pageDefectQuickstartSub', ownHead: true },
          { id: 'defects', labelKey: 'pageDefects', subtitleKey: 'pageDefectsSub' },
        ],
      },
    ],
  },
  { id: 'settings', labelKey: 'navSettings', groups: [], settings: true },
]
