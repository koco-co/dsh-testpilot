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

/** 已通过用户验收、页头不再展示「实验性」标签的模块（按模块分批摘除）。 */
export const STABLE_MODULES: ReadonlySet<string> = new Set(['testsuite', 'api', 'web', 'perf', 'db', 'defect'])

export const MODULES: WorkbenchModuleDef[] = [
  {
    id: 'testsuite',
    labelKey: 'navTestsuite',
    groups: [
      {
        eyebrow: 'PROJECT',
        title: '项目与概览',
        items: [
          { id: 'overview', labelKey: 'pageTestsuiteOverview', subtitle: '项目测试资产总览、近期 AI 写入批次快捷入口与隐藏模块后台计划异常提醒。', ownHead: true },
          { id: 'docs', labelKey: 'pageTestsuiteDocs', subtitle: '上传或粘贴需求文档，确认后作为测试点与用例的来源依据。' },
          { id: 'experience', labelKey: 'pageTestsuiteExperience', subtitle: '记录可复用的测试经验与踩坑结论，供后续用例设计参考。' },
        ],
      },
      {
        eyebrow: 'DESIGN',
        title: '测试设计',
        items: [
          { id: 'function-modules', labelKey: 'pageTestsuiteFunctionModules', subtitle: '从需求拆出的功能模块清单，详情内只读聚合规则、测试点与用例并支持跳转编辑。' },
          { id: 'business-rules', labelKey: 'pageTestsuiteBusinessRules', subtitle: '业务规则唯一主维护入口，按模块沉淀并作为测试点设计与覆盖审计依据。' },
          { id: 'testpoints', labelKey: 'pageTestsuiteTestpoints', subtitle: '测试点唯一主维护入口，标注验证维度、优先级与所属模块。' },
          { id: 'case-specs', labelKey: 'pageTestsuiteCaseSpecs', subtitle: '上传团队样例用例，由 AI 提炼用例规范草案，人工确认后按规范族递增版本。' },
          { id: 'cases', labelKey: 'pageTestsuiteCases', subtitle: '按模块维护结构化功能用例，支持 AI 预评审、L2 批量通过与打回修订。' },
          { id: 'clarifications', labelKey: 'pageTestsuiteClarifications', subtitle: '记录需求中的待澄清问题，跟踪处理状态避免遗漏。' },
        ],
      },
      {
        eyebrow: 'QUALITY',
        title: '变更与质量',
        items: [
          { id: 'change-impact', labelKey: 'pageTestsuiteChangeImpact', subtitle: '源码仓库配置、AI 变更影响分析、回归清单与多端批次汇总视图。' },
          { id: 'traceability', labelKey: 'pageTestsuiteTraceability', subtitle: '多标签页承载模块覆盖审计、需求覆盖率与端到端追溯矩阵。' },
          { id: 'settings-data', labelKey: 'pageTestsuiteSettingsData', subtitle: '项目数据表统计、备份恢复及全局「AI 写入批次与操作审计」。' },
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
        title: '概览与资产',
        items: [
          { id: 'overview', labelKey: 'pageApiOverview', subtitle: '查看接口用例执行趋势、接口覆盖率与近期批次快捷入口', ownHead: true },
          { id: 'interfaces', labelKey: 'pageApiInterfaces', subtitle: '全格式接口资产维护、导入记录与左右分栏单接口调试。' },
          {
            id: 'dependency-graph',
            labelKey: 'pageApiDependencyGraph',
            subtitle: '从响应字段到请求参数，查看每一条数据传递关系',
            ownHead: true,
          },
        ],
      },
      {
        eyebrow: 'COMPOSE',
        title: '编排与夹具',
        items: [
          { id: 'cases', labelKey: 'pageApiCases', subtitle: '统一承载单接口校验与多接口业务链路场景编排。' },
          { id: 'fixtures', labelKey: 'pageApiFixtures', subtitle: '维护场景编排的前置造数与后置清理夹具。' },
        ],
      },
      {
        eyebrow: 'EXECUTE',
        title: '执行与分析',
        items: [
          { id: 'environments', labelKey: 'pageApiEnvironments', subtitle: '独立维护后端服务地址、变量、统一鉴权与默认只读 DB 绑定。' },
          { id: 'suites', labelKey: 'pageApiSuites', subtitle: '仅纳入已确认场景编排组成测试套件，支持失败自动重试。' },
          { id: 'plans', labelKey: 'pageApiPlans', subtitle: '本域独立定时执行计划（须界面 L2 签发计划授权凭证）。' },
          { id: 'reports', labelKey: 'pageApiReports', subtitle: '查看接口域运行记录、导出多格式报告并做归因自愈。' },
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
        title: '概览与环境',
        items: [
          { id: 'overview', labelKey: 'pageWebOverview', subtitle: 'Web 自动化执行总览、脚本覆盖率与近期批次快捷入口。', ownHead: true },
          { id: 'env', labelKey: 'pageWebEnv', subtitle: '独立维护前端入口域名与页面变量。' },
        ],
      },
      {
        eyebrow: 'LIBRARY',
        title: '资产与执行',
        items: [
          { id: 'cases', labelKey: 'pageWebCases', subtitleKey: 'pageWebCasesSub' },
          { id: 'flow', labelKey: 'pageWebFlows', subtitle: '沉淀可复用的公共页面步骤片段。' },
          { id: 'suite', labelKey: 'pageWebSuites', subtitle: '仅纳入已确认 Web 脚本编排套件，支持顺序回放与自动重试。' },
          { id: 'plans', labelKey: 'pageApiPlans', subtitle: '本域独立维护 Web 套件定时执行计划（须签发计划授权凭证）。' },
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
        title: '资产与执行',
        items: [
          { id: 'cases', labelKey: 'pageAppCases', subtitle: '维护 Android APP 脚本资产：步骤脚本与说明。' },
          { id: 'flows', labelKey: 'pageAppFlows', subtitle: '沉淀可复用的 Android 步骤片段，供串行套件引用。', ownHead: true },
          { id: 'serial-suites', labelKey: 'pageAppSerialSuites', subtitle: '仅纳入已确认 APP 脚本按顺序编排串行套件。', ownHead: true, experimental: true },
          { id: 'plans', labelKey: 'pageApiPlans', subtitle: '本域独立维护 APP 套件定时执行计划（生产标签应用永久禁定时）。' },
          { id: 'reports', labelKey: 'pageAppReports', subtitle: 'APP 运行记录、设备截图证据与测试报告。', ownHead: true, experimental: true },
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
          { id: 'sql-query', labelKey: 'pageDbSqlQuery', subtitle: '三栏一体 SQL 工作台，内嵌公共 SQL 模板管理与只读查询执行。' },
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
