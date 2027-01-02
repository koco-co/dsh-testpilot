/**
 * Client render smoke test (no browser, no DOM).
 *
 * Loads the built `dist/client/client.js` module through a fake ModuleLoader,
 * applies it to a fake client context, then asserts the single-workbench IA:
 * exactly one sidebar entry (TestPilot) + one main panel, top module menu,
 * default-visible modules, complete zh/en dictionaries, and the reused pages
 * rendered with React's server renderer. This catches module-evaluation,
 * slot-registration and render-path mistakes without the authenticated DSH web GUI.
 *
 * Run: pnpm build && node scripts/smoke-client.mjs
 */

import { readFile } from 'node:fs/promises'
import { build } from 'esbuild'
import { renderToStaticMarkup } from 'react-dom/server'
import React from 'react'

let captured
globalThis.window = {
  __ModuleLoader__: {
    load(spec) {
      captured = spec
      return spec
    },
  },
}

// 极简 document 桩：样式注入只用到这三个方法。
globalThis.document = {
  getElementById: () => null,
  createElement: () => ({ id: '', textContent: '' }),
  head: { appendChild: () => undefined },
}

await import('../dist/client/client.js')

const requireShim = (id) => {
  if (id === 'react') return React
  throw new Error(`unexpected require(${JSON.stringify(id)}) in client factory`)
}

const client = captured.factory(requireShim)

let assertionCount = 0
const assert = (condition, message) => {
  assertionCount += 1
  if (!condition) throw new Error(message)
}

if (captured.id !== 'dsh-testpilot') throw new Error(`unexpected module id: ${captured.id}`)

/** 词典：顶部菜单 + 全部子菜单（模块 id/page key 与契约固定）。 */
const EXPECTED_ZH = {
  navWorkbench: 'TestPilot',
  navTestsuite: '功能测试',
  navApi: '接口自动化',
  navWeb: 'Web 自动化',
  navApp: 'APP 自动化',
  navPerf: '性能测试',
  navDb: '数据库配置',
  navDefect: '缺陷管理',
  navSettings: '设置',
  pageDefects: '缺陷列表',
  pageTestsuiteOverview: '快速开始',
  pageTestsuiteDocs: '项目文档',
  pageTestsuiteExperience: '经验沉淀',
  pageTestsuiteChangeImpact: '变更影响',
  pageTestsuiteTraceability: '追溯矩阵',
  pageTestsuiteFunctionModules: '功能模块',
  pageTestsuiteBusinessRules: '业务规则',
  pageTestsuiteTestpoints: '测试点',
  pageTestsuiteCaseSpecs: '用例规范',
  pageTestsuiteCases: '测试用例',
  pageTestsuiteClarifications: '待澄清事项',
  pageTestsuiteSettingsData: '项目设置与数据',
  pageApiOverview: '快速开始',
  pageApiCoverage: '接口覆盖率',
  pageApiInterfaces: '接口管理',
  pageApiDependencyGraph: '依赖图谱',
  pageApiSpecs: '接口测试规范',
  pageApiCases: '测试用例',
  pageApiFlows: '业务流程',
  pageApiFixtures: '测试夹具',
  pageApiEnvironments: '测试环境',
  pageApiSuites: '测试套件',
  pageApiPlans: '执行计划',
  pageApiReports: '测试报告',
  pageWebOverview: '快速开始',
  pageWebEnv: '环境配置',
  pageWebCases: '自动化用例',
  pageWebCasesSub: '使用 Playwright 脚本维护 Web 自动化步骤，执行后自动留存截图与 Trace 追踪文件',
  pageWebSuites: '测试套件',
  pageWebFlows: '公共流程与状态',
  pageWebReports: '测试报告',
  pageWebReportsSub: '汇总 Web 脚本运行结果，查看逐步骤明细、截图与 Trace 证据',
  pageAppQuickstart: '快速开始',
  pageAppDevices: '设备管理',
  pageAppDeviceWorkbench: '设备工作台',
  pageAppEnvSimulator: '环境与模拟',
  pageAppCases: '自动化用例',
  pageAppFlows: '公共流程',
  pageAppSerialSuites: '串行套件',
  pageAppReports: '测试报告',
  pagePerfOverview: '快速开始',
  pagePerfEnvironments: '压测环境',
  pagePerfCollectors: '服务器数据采集',
  pagePerfDatasets: '压测数据集',
  pagePerfScenarios: '压测场景',
  pagePerfPlans: '压测计划',
  pagePerfRecords: '压测记录',
  pageDbQuickstart: '快速开始',
  pageDbConnections: '数据库连接',
  pageDbSchema: '表结构与映射',
  pageDbSqlQuery: 'SQL 查询',
  pageDefectQuickstart: '快速开始',
}

let dictionaries
const registeredSlots = []

const ctx = {
  effect(fn) {
    const cleanup = fn()
    return () => {
      if (typeof cleanup === 'function') cleanup()
    }
  },
  locale: {
    register(_ns, value) {
      dictionaries = value
      return () => {}
    },
    bind() {
      return (key) => dictionaries?.zh?.[key] ?? key
    },
  },
  slots: {
    inject(_key, fn) {
      fn()
      return () => {}
    },
    register(meta, component) {
      registeredSlots.push({ meta, component })
      return () => {}
    },
  },
}

for (const key of client.inject) if (!ctx[key]) throw new Error(`missing injected service: ${key}`)

client.apply(ctx)

// 注册 4 个 slot：main:tp-workbench + sidebar:tp-workbench + settings.section + settings.section.icon。
const byName = (name) => registeredSlots.filter((slot) => slot.meta.name === name)
const mains = byName('main')
const sidebars = byName('sidebar.panellist')
const settingsSections = byName('settings.section')
const settingsIcons = byName('settings.section.icon')

assert(
  registeredSlots.length === 2,
  `expected 2 slot registrations, got ${registeredSlots.length}: ${JSON.stringify(registeredSlots.map((slot) => slot.meta))}`,
)
assert(mains.length === 1, `expected 1 main registration, got ${mains.length}`)
assert(sidebars.length === 1, `expected 1 sidebar registration, got ${sidebars.length}`)
assert(
  settingsSections.length === 0 && settingsIcons.length === 0,
  'settings must no longer register into DSH settings.section slots',
)
assert(mains[0].meta.key === 'tp-workbench', `main key mismatch: ${mains[0].meta.key}`)
assert(typeof mains[0].component === 'function', 'main:tp-workbench must have a component')

const entry = sidebars[0]
assert(entry.meta.id === 'tp-workbench', `sidebar id mismatch: ${entry.meta.id}`)
assert(entry.meta.order === -70, `sidebar order: expected -70, got ${entry.meta.order}`)
assert(typeof entry.meta.label === 'function', 'sidebar label must be a thunk')
const entryLabel = entry.meta.label()
assert(entryLabel === 'TestPilot', `sidebar label: expected TestPilot, got ${JSON.stringify(entryLabel)}`)
assert(typeof entry.component === 'function', 'sidebar entry must have an icon component')

// 词典：zh/en 键集合一致、zh 文案逐字符合契约、英文直译非空。
assert(dictionaries && dictionaries.zh && dictionaries.en, 'locale dictionaries missing zh/en')
const zhKeys = Object.keys(dictionaries.zh).sort()
const enKeys = Object.keys(dictionaries.en).sort()
assert(
  JSON.stringify(zhKeys) === JSON.stringify(enKeys),
  `zh/en dictionary keys mismatch: zh=${zhKeys.length} en=${enKeys.length}`,
)
for (const [key, value] of Object.entries(EXPECTED_ZH)) {
  assert(
    dictionaries.zh[key] === value,
    `zh dictionary missing ${key}=${JSON.stringify(value)} (got ${JSON.stringify(dictionaries.zh[key])})`,
  )
  assert(typeof dictionaries.en[key] === 'string' && dictionaries.en[key].length > 0, `en dictionary missing ${key}`)
}
for (const [key, value] of Object.entries(dictionaries.zh)) {
  assert(value.length > 0, `zh dictionary ${key} is empty`)
}
const terms = Object.values(EXPECTED_ZH)
for (const banned of ['QA', 'AI 测试平台']) {
  assert(!terms.some((term) => term.includes(banned)), `banned old term in dictionaries: ${banned}`)
}

// 唯一 sidebar 图标：20x20 描边 SVG。
const iconMarkup = renderToStaticMarkup(React.createElement(entry.component))
assert(iconMarkup.startsWith('<svg'), `workbench icon is not an svg: ${iconMarkup}`)
for (const token of ['width="20"', 'height="20"', 'stroke="currentColor"', 'stroke-width="1.7"', 'fill="none"']) {
  assert(iconMarkup.includes(token), `workbench icon is missing ${token}`)
}

// 默认（无 settings mock）：settings 走默认值 —— 仅 testsuite/api 两个模块 + 设置可见。
const renderPanel = () => renderToStaticMarkup(React.createElement(mains[0].component))
const mainHtml = renderPanel()

// 6 个顶部模块默认显示（缺陷管理暂时下线、设置页仍可开），纯中文分组（已去除中英文混用 eyebrow）。
const MUST_INCLUDE = [
  '功能测试',
  '接口自动化',
  'Web 自动化',
  'APP 自动化',
  '性能测试',
  '数据库配置',
  '缺陷管理',
  '设置',
  '项目与概览',
  '测试设计',
  '变更与质量',
  '测试概览',
  '项目文档',
  '经验沉淀',
  '功能模块',
  '业务规则',
  '测试点',
  '用例规范',
  '测试用例',
  '待澄清事项',
  '变更影响',
  '追溯矩阵',
  '项目设置与数据',
]
for (const expected of MUST_INCLUDE) {
  assert(mainHtml.includes(expected), `workbench render is missing ${JSON.stringify(expected)}`)
}
assert(!mainHtml.includes('tp-subnav-eyebrow'), 'subnav must not render mixed EN/ZH eyebrows')
assert(!mainHtml.includes('<select'), 'workbench render must not contain native <select> elements')
// 测试工作区切换器：清单尚未加载时展示引导文案，且下拉默认收起、不渲染添加弹窗；顶部标签带可收起的文字标签。
assert(mainHtml.includes('tp-workspace-select'), 'workbench must render the workspace switcher')
assert(
  mainHtml.includes('请添加工作区'),
  'workspace switcher must prompt to add a workspace when no registered workspace is loaded',
)
assert(!mainHtml.includes('添加测试工作区'), 'add-workspace modal must be closed by default')
assert(!mainHtml.includes('tp-ws-stale'), 'stale workspace rows must not render while the menu is closed')
assert(
  mainHtml.includes('tp-topnav-label'),
  'top module tabs must wrap labels so they can collapse to icons on narrow screens',
)

// 默认激活页是「概览」：其它模块的子页不该被同时渲染（面板常驻但只渲染 active 页）。
const MUST_EXCLUDE = ['公共流程与状态', '设备管理', '压测场景', '数据库连接', '缺陷列表']
for (const unexpected of MUST_EXCLUDE) {
  assert(
    !mainHtml.includes(unexpected),
    `default workbench render should not include hidden content ${JSON.stringify(unexpected)}`,
  )
}
assert(!mainHtml.includes('undefined'), 'workbench render leaked undefined values')
assert(!mainHtml.includes('这个页面还没有实现'), 'default workbench page must be implemented (快速开始)')
// 快速开始与概览快捷入口
for (const expected of [
  '新手指引',
  '辅助分析（可选）',
  '整理需求',
  '更多',
  '经验沉淀',
  '查看测试点',
  '待澄清事项',
  '测试设计进度',
  '功能模块进度',
]) {
  assert(mainHtml.includes(expected), 'project overview is missing quick action ' + JSON.stringify(expected))
}
assert(!mainHtml.includes('QA'), 'workbench render must not contain the old QA term')

// 顶部菜单顺序：功能测试 → 接口自动化 → Web → APP → 性能 → 数据库（缺陷管理默认下线；设置已迁入 DSH 系统设置「TestPilot」）。
const TOP_ORDER = ['功能测试', '接口自动化', 'Web 自动化', 'APP 自动化', '性能测试', '数据库配置']
const positions = TOP_ORDER.map((label) => mainHtml.indexOf(label))
assert(
  positions.every((value, index) => value >= 0 && (index === 0 || value > positions[index - 1])),
  `top menu order mismatch: ${JSON.stringify(positions)}`,
)

// 系统设置「TestPilot」树状开关必须在产物里。
const clientBundle = await readFile(new URL('../dist/client/client.js', import.meta.url), 'utf8')
const clientBundleText = clientBundle.replace(/\\u([0-9a-fA-F]{4})/g, (_all, hex) =>
  String.fromCharCode(Number.parseInt(hex, 16)),
)
for (const expected of [
  'tp-tree-card',
  '上传样例用例',
  'AI 解析（测试模式）',
  '导入 AI 回复',
  '用例规范草案',
  'case-spec',
  '标记为迭代需求',
  '迭代需求梳理',
  'tp draft clarifications --stdin',
  'tp-settings-trigger',
  '/tp/api/settings',
  '/tp/api/function-modules',
  '/tp/api/business-rules',
  '新建功能模块',
  '新建业务规则',
  '新建用例',
  '经验沉淀',
  '需求覆盖',
  '上传图片',
  '登记链接',
  '登记外部链接需求',
  'PDF（提取文本层）',
  '登记设计稿',
  '设计稿导出说明',
  '选择导出素材',
  'Figma',
  '蓝湖',
  '本工具不抓取需要登录的页面',
  '请求基础地址 base_url',
  '添加变量',
  '环境配置 JSON 预览',
  '用例执行进度',
  '审计日志',
  '按指派人筛选',
  '未指派',
  '分析变更影响',
  '可能受影响的模块',
  '回归条目',
  '回归依据',
  '所属模块',
  '来源文档',
  '/tp/api/source/analyze',
  // AI 会话联动：按钮 → 新开「测试模式」会话 + 预填提示词草稿（不自动发送）。
  'AI 自动分析测试范围',
  '开始 AI 生成',
  '解析并进入 AI 对话 →',
  '文档路径',
  '/tp/api/uploads',
  'test-mode',
  'startSession',
  'tp-select-trigger',
  '实验性',
  'Web 套件',
  '可导入 CSV',
  '整理需求',
  '需求整理记录',
  '待澄清事项',
  '查看测试点',
  '导入接口文档',
  '配置测试环境',
  'tp-qs-box',
  'tp-qs-step-badge',
  'tp-info-tip',
  'tp-alert-actionable',
  'tp-table-scroll',
  // 宽表格增强：统一外框 + 逐表显式折叠标注（data-tp-no-fold / data-optional-cols）契约。
  'tp-table-frame',
  'tp-table-cols-toggle',
  // 全局命令面板与实时运行胶囊契约
  'command-palette-trigger',
  'command-palette',
  'live-runs-capsule',
  // 接口工作台 cURL 导入/导出与 KV/JSON 双模编辑契约
  '粘贴 cURL',
  '复制 cURL',
  'KV 表格',
  '复制响应体',
  // 功能用例连续评审、一键克隆与步骤插行契约
  'case-pass-and-next',
  'case-clone-btn',
  '克隆用例',
  // 运行抽屉瀑布条与缺陷看板拖拽契约
  'run-steps-failed-only',
  'run-copy-diagnostics',
  'tp-step-waterfall',
  'tp-kanban-col-droppable',
  // 列偏好持久化：切换按钮的状态写入 localStorage，同一张表再次打开沿用。
  'table-cols-all:v2:',
  '恢复表格列默认显示',
  '列显示偏好',
  'data-tp-table-id',
  'data-tp-no-fold',
  'data-optional-cols',
  'data-tp-optional',
  '新建场景',
  '服务器数据采集',
  'AI 会话',
  'tp:page-action',
  // v1.16：追溯矩阵 + 缺陷看板 + 跨页 payload 动作。
  '追溯矩阵',
  '模块矩阵',
  '用例追溯',
  '列表视图',
  '看板视图',
  '测试点→用例',
  'api:open-interface',
]) {
  assert(clientBundleText.includes(expected), `workbench bundle is missing ${JSON.stringify(expected)}`)
}

// #30：变更影响页必须展示可选择的源码版本，并将所选版本范围说明清楚，不能再声称总是分析当前分支最近一次提交。
for (const expected of ['源码版本', '相对其父提交的 diff', '分析范围：']) {
  assert(clientBundleText.includes(expected), `#30 source version selection UI is missing ${JSON.stringify(expected)}`)
}
assert(
  !clientBundleText.includes('会基于当前分支最近一次提交的 diff'),
  '#30 business analysis still claims to analyze the branch latest commit',
)

// 「测试用例」页（api:cases 节点流）不是默认激活子页，SSR 到不了；
// 改为断言构建产物确实带节点流页面关键文案（esbuild 会把非 ASCII 转成 \\uXXXX）。
for (const expected of [
  '新建节点流',
  '用例库（',
  '全部验证状态',
  '节点流用例',
  '批量确认',
  '批量评审通过',
  '仅导出选中',
  '导出当前筛选 CSV',
  '导出当前筛选 JSON',
  '共 ',
  '暂无节点流',
  '执行结果',
  '提取变量',
  '历史执行',
  '数据行',
  '请求体覆盖',
  '支持 {{变量}} 替换',
  '载入接口请求体',
  '清空覆盖',
]) {
  assert(clientBundleText.includes(expected), `api-cases node flow page is missing ${JSON.stringify(expected)}`)
}

// 功能测试「测试用例」页：用例详情 / 编辑 / 删除与测试点关联入口同样不在默认激活页内。
for (const expected of ['关联测试点（可选）', '删除测试用例', '关联测试点']) {
  assert(clientBundleText.includes(expected), `functional cases page is missing ${JSON.stringify(expected)}`)
}

// 节点流执行结果的单步明细（执行结果里点击某一步）同样不在默认激活子页内，
// 断言构建产物带「请求详情 / 响应详情」标签、HTTP 报文面板与历史记录未采集时的提示文案。
for (const expected of [
  '请求详情',
  '响应详情',
  'tp-step-detail-tabs',
  'tp-step-http-panel',
  '请求头（Headers）',
  '响应头（Headers）',
  '请求体',
  '响应体',
  '（无请求体）',
  '无自定义请求头。',
  '无响应头记录。',
  '未采集原始请求明细',
  '未采集原始响应明细',
]) {
  assert(clientBundleText.includes(expected), 'api-cases step detail is missing ' + JSON.stringify(expected))
}

// 接口详情抽屉支持把调试请求体保存为接口定义（供批量运行与节点流复用）。
for (const expected of [
  '保存为接口请求体',
  '删除接口',
  '错误码',
  '格式化 JSON',
  '请求体不是合法 JSON',
  '接口字段：',
  '缺少必填字段',
  '应为 ',
]) {
  assert(clientBundleText.includes(expected), 'interface body editor is missing ' + JSON.stringify(expected))
}

// 「依赖图谱」页（api:dependency-graph）不是默认激活子页，SSR 到不了；
// 改为断言构建产物确实带页面骨架、tabs、KPI、筛选器、空态与数据端点。
for (const expected of [
  '接口依赖图谱',
  '刷新关系',
  '已登记接口',
  '已关联接口',
  '参数映射',
  '待验证映射',
  '搜索接口',
  '全部状态',
  '全部参数位置',
  '接口目录',
  '文档未登记',
  '参数流向',
  '全局拓扑',
  '映射清单',
  '源字段',
  '目标参数',
  '参数位置',
  '依据',
  '当前显示',
  '适应画布',
  '待验证',
  '/tp/api/dependencies',
  '暂无接口依赖关系',
  '手工映射',
  '新建映射',
  '已确认',
  '导入 newman 报告',
  '可导入 CSV',
  'BatchRun 父批次',
  '加载中…',
]) {
  assert(clientBundleText.includes(expected), `dependency graph page is missing ${JSON.stringify(expected)}`)
}
// 运行详情抽屉里的「AI 失败归因 + 缺陷闭环」只在点开某条运行记录时渲染，SSR 到不了；
// 改为断言构建产物带按钮、状态机动作、空态提示与新增端点。
for (const expected of [
  'AI 失败归因',
  '失败归因',
  '分析中…',
  '重新分析',
  '通过的运行无需归因',
  '根因',
  '证据',
  '建议',
  '仅基于执行证据',
  '一键创建缺陷',
  '创建中…',
  '该运行已关联缺陷',
  '开始处理',
  '标记已解决',
  '关闭缺陷',
  '重新打开',
  '待处理',
  '处理中',
  '已解决',
  '已关闭',
  '把本次失败转为缺陷',
  '查看关联缺陷',
  'tp-analysis-panel',
  'tp-defect-status-resolved',
  '/analyze',
  '/tp/api/defects',
  'tp-defect-row-badge',
  '编辑缺陷',
  '删除缺陷',
  'tp-defect-assignees',
]) {
  assert(clientBundleText.includes(expected), `run drawer analysis/defect UI is missing ${JSON.stringify(expected)}`)
}
assert(!clientBundleText.includes('tp-defect-blank-undefined'), 'bundle leaked undefined class names')

// v1.3：接口数据驱动执行入口。
for (const expected of ['数据驱动执行', '数据行', '数据驱动', '导入 CSV']) {
  assert(clientBundleText.includes(expected), `data-driven UI is missing ${JSON.stringify(expected)}`)
}

// v1.3：知识库上传文档（txt/md/json/yaml/docx）。
for (const expected of ['上传文档', '导入中…', '已导入', '.docx']) {
  assert(clientBundleText.includes(expected), `docs import UI is missing ${JSON.stringify(expected)}`)
}

// 项目文档上传确认、格式校验与删除入口。
for (const expected of ['导入需求文档', '识别类型', '确认导入', '删除需求文档', '不支持的文件格式']) {
  assert(clientBundleText.includes(expected), `docs import guard UI is missing ${JSON.stringify(expected)}`)
}

// 数据库配置（PostgreSQL / MySQL / SQLite 只读客户端）页面与文案。
for (const expected of [
  '新建数据库连接',
  '数据库文件路径',
  'PostgreSQL',
  'MySQL',
  'SQLite',
  '测试连接',
  '表结构',
  'SQL 查询',
  '运行查询',
  'AI 生成查询 SQL',
  '另存为公共 SQL',
  '绑定参数',
  '公共 SQL',
]) {
  assert(clientBundleText.includes(expected), `db UI is missing ${JSON.stringify(expected)}`)
}
assert(!clientBundleText.includes('window.confirm('), 'client bundle must not call native window.confirm')
const renderDbView = (pageId) =>
  renderToStaticMarkup(
    React.createElement(mains[0].component, {
      initialView: { moduleId: 'db', pageId, settings: { modules: { db: true }, submenus: {} } },
    }),
  )
for (const [pageId, expectedList] of [
  ['connections', ['数据库配置', '数据库连接', '新建连接', '连接列表']],
  ['schema', ['表结构与映射', '重新读取', '暂无数据库连接']],
  ['sql-query', ['SQL 查询', '运行查询', 'AI 生成查询 SQL', '另存为公共 SQL', '绑定参数']],
]) {
  const html = renderDbView(pageId)
  for (const expected of expectedList) {
    assert(html.includes(expected), `db:${pageId} render is missing ${JSON.stringify(expected)}`)
  }
  assert(!html.includes('undefined'), `db:${pageId} leaked undefined values`)
}

// v1.5：Web 公共流程与状态。
for (const expected of ['新建公共流程', '公共流程与状态', 'tp-info-tip']) {
  assert(clientBundleText.includes(expected), `web flow UI is missing ${JSON.stringify(expected)}`)
}
const webFlowHtml = renderToStaticMarkup(
  React.createElement(mains[0].component, {
    initialView: { moduleId: 'web', pageId: 'flow', settings: { modules: { web: true }, submenus: {} } },
  }),
)
for (const expected of ['公共流程与状态', '新建公共流程', '暂无公共流程']) {
  assert(webFlowHtml.includes(expected), `web:flow render is missing ${JSON.stringify(expected)}`)
}

// v1.6：性能测试模块（概览/压测场景/压测记录）。
for (const expected of [
  '新建压测场景',
  '开始压测',
  '压测结果',
  '压测记录',
  '执行引擎',
  '分位延迟',
  '逐秒吞吐',
  'SLA 判定',
  'Prometheus 兼容',
  '压测数据集',
  '新建数据集',
  'CSV 导入',
  '压测计划',
  '新建压测计划',
  '立即执行',
  '新建采集器',
  '运行查询',
  '保存为面板',
]) {
  assert(clientBundleText.includes(expected), `perf UI is missing ${JSON.stringify(expected)}`)
}
for (const [pageId, expected] of [
  ['overview', '快速开始'],
  ['scenarios', '新建场景'],
  ['records', '压测记录'],
  ['datasets', '压测数据集'],
  ['plans', '压测计划'],
  ['collectors', '服务器数据采集'],
]) {
  const html = renderToStaticMarkup(
    React.createElement(mains[0].component, {
      initialView: { moduleId: 'perf', pageId, settings: { modules: { perf: true }, submenus: {} } },
    }),
  )
  assert(html.includes(expected), `perf:${pageId} render is missing ${JSON.stringify(expected)}`)
  assert(!html.includes('这个页面还没有实现'), `perf:${pageId} 不应再是占位页`)
}

// APP 自动化（设备管理/自动化用例）。
for (const expected of [
  '设备管理',
  '刷新设备',
  '登记设备',
  '已登记设备',
  '检查执行环境',
  '可用设备',
  '占用中',
  '待授权',
  '登记为资产',
  '真机投屏',
  '新建脚本',
  '自动化用例',
]) {
  assert(clientBundleText.includes(expected), `app UI is missing ${JSON.stringify(expected)}`)
}
for (const [pageId, expected] of [
  ['devices', '设备管理'],
  ['cases', '新建脚本'],
]) {
  const html = renderToStaticMarkup(
    React.createElement(mains[0].component, {
      initialView: { moduleId: 'app', pageId, settings: { modules: { app: true }, submenus: {} } },
    }),
  )
  assert(html.includes(expected), `app:${pageId} render is missing ${JSON.stringify(expected)}`)
  assert(!html.includes('这个页面还没有实现'), `app:${pageId} 不应再是占位页`)
}

// APP 公共流程 / 串行套件 / 测试报告。
for (const expected of ['新建公共流程', '新建套件', '实验性', 'APP 尚无执行记录']) {
  assert(clientBundleText.includes(expected), `app v1.14 UI is missing ${JSON.stringify(expected)}`)
}
for (const [pageId, expected] of [
  ['flows', '新建公共流程'],
  ['serial-suites', '新建套件'],
  ['plans', '执行计划'],
  ['reports', 'APP 尚无执行记录'],
]) {
  const html = renderToStaticMarkup(
    React.createElement(mains[0].component, {
      initialView: { moduleId: 'app', pageId, settings: { modules: { app: true }, submenus: {} } },
    }),
  )
  assert(html.includes(expected), `app:${pageId} render is missing ${JSON.stringify(expected)}`)
  assert(!html.includes('这个页面还没有实现'), `app:${pageId} 不应再是占位页`)
}

// APP 环境与模拟（#108）：Android 工具链探测与 SDK 一键引导安装。
for (const expected of [
  '运行环境能力',
  '安装运行环境',
  '安装指引',
  '检测结果',
  '/tp/api/android/toolchain',
  '/tp/api/android/sdk/bootstrap',
  '/tp/api/android/images',
  '/tp/api/android/avds',
  '/tp/api/android/device-profiles',
  '/tp/api/android/sessions',
  '/tp/api/android/screen',
  '/tp/api/android/input',
  '/tp/api/android/screenshot',
  'adb 截图轮询预览',
  '人工操作',
  '逐步证据',
  '截屏留证',
  '设备实时画面',
]) {
  assert(clientBundleText.includes(expected), `app toolchain UI is missing ${JSON.stringify(expected)}`)
}
const envSimulatorHtml = renderToStaticMarkup(
  React.createElement(mains[0].component, {
    initialView: { moduleId: 'app', pageId: 'env-simulator', settings: { modules: { app: true }, submenus: {} } },
  }),
)
for (const expected of [
  '环境与模拟',
  '运行环境能力',
  '安装运行环境',
  '安装指引',
  '模拟器运行会话',
  'Android 系统镜像',
  '可下载',
  '已安装',
  '虚拟设备',
  '新建虚拟设备',
  'Android Studio',
]) {
  assert(envSimulatorHtml.includes(expected), `app:env-simulator render is missing ${JSON.stringify(expected)}`)
}
assert(!envSimulatorHtml.includes('这个页面还没有实现'), 'app:env-simulator 不应再是占位页')

// Web 模块默认关闭，默认 SSR 视图到不了；用 initialView 显式启用 web 并渲染子页。
const renderView = (pageId) =>
  renderToStaticMarkup(
    React.createElement(mains[0].component, {
      initialView: { moduleId: 'web', pageId, settings: { modules: { web: true }, submenus: {} } },
    }),
  )

// web:cases「自动化用例」：模块/分组/标题/副标题/工具按钮/列表加载态（SSR 不跑 effects），且不残留占位页。
const webCasesHtml = renderView('cases')
for (const expected of [
  'Web 自动化',
  '概览与环境',
  '资产与执行',
  '环境配置',
  '自动化用例',
  '测试套件',
  '公共流程与状态',
  '执行计划',
  '测试报告',
  '刷新',
  '新建脚本',
  '脚本列表',
  '加载中…',
]) {
  assert(webCasesHtml.includes(expected), `web:cases render is missing ${JSON.stringify(expected)}`)
}
assert(!webCasesHtml.includes('这个页面还没有实现'), 'web:cases must render a real page, not the placeholder')
assert(!webCasesHtml.includes('undefined'), 'web:cases leaked undefined values')

// web:report「测试报告」：KPI、面板标题与列表加载态（SSR 不跑 effects）。
const webReportHtml = renderView('report')
for (const expected of ['测试报告', '通过率', '运行总数', '失败与错误', '最近执行', 'Web 运行记录', '加载中…']) {
  assert(webReportHtml.includes(expected), `web:report render is missing ${JSON.stringify(expected)}`)
}
assert(!webReportHtml.includes('这个页面还没有实现'), 'web:report must render a real page, not the placeholder')
assert(!webReportHtml.includes('undefined'), 'web:report leaked undefined values')

// Web 模块概览/环境/覆盖率/推迟页（v1.2.2）。
const webOverviewHtml = renderView('overview')
for (const expected of ['测试概览', 'Web 脚本', '回放执行', '回放通过率', '最近测试活动', '近 7 天', '新建脚本']) {
  assert(webOverviewHtml.includes(expected), `web:overview render is missing ${JSON.stringify(expected)}`)
}
assert(!webOverviewHtml.includes('这个页面还没有实现'), 'web:overview must render a real page')
const webEnvHtml = renderView('env')
assert(webEnvHtml.includes('环境'), 'web:env render is missing environment content')
const webPlansHtml = renderView('plans')
assert(webPlansHtml.includes('执行计划'), 'web:plans render is missing 执行计划')

const webSuiteHtml = renderView('suite')
for (const expected of ['测试套件', '新建套件']) {
  assert(webSuiteHtml.includes(expected), `web:suite render is missing ${JSON.stringify(expected)}`)
}
assert(!webSuiteHtml.includes('当前可以直接使用的能力'), 'web:suite must render a real page')

// web:autonomous「自主测试」（W3/W4/W5）：任务表单、三段视图切换、列表与非占位页断言。
const webAutonomousHtml = renderView('autonomous')
for (const expected of ['自主测试', '测试任务', '执行现场', '核对结果', '新建自主测试任务', '自然语言测试目标', '保存任务']) {
  assert(webAutonomousHtml.includes(expected), `web:autonomous render is missing ${JSON.stringify(expected)}`)
}
assert(!webAutonomousHtml.includes('这个页面还没有实现'), 'web:autonomous must render a real page, not the placeholder')
assert(!webAutonomousHtml.includes('undefined'), 'web:autonomous leaked undefined values')

// 交互部分（新建/编辑抽屉、执行结果、证据图片）SSR 到不了，用构建产物断言关键文案与端点。
for (const expected of [
  '/tp/api/webscripts',
  '/tp/api/runs?limit=100',
  '/tp/api/environments',
  '/tp/api/artifacts/',
  '插入示例',
  '执行脚本',
  '开始执行',
  '执行中…',
  '执行结果',
  '执行步骤',
  '执行证据',
  '已写入运行记录',
  '本次执行已写入运行记录',
  '打开原图',
  'final.png',
  'failure.png',
  'trace.zip',
  'Headless（无头）',
  '最近执行',
  'web:cases',
  'web:report',
  'pageWebReportsSub',
  '运行编号',
  '开始时间',
  '操作',
  '暂无 Web 脚本',
  '暂无 Web 运行记录',
]) {
  assert(clientBundleText.includes(expected), `web automation UI is missing ${JSON.stringify(expected)}`)
}

// ── 运行中心：后台执行 / 轮询 / 取消 / 状态筛选 ────────────────────────────
// 6 种运行状态文案与徽标配色统一由 __tpTest.statusMeta 导出，UI 各处禁止硬编码。
assert(
  client.__tpTest && typeof client.__tpTest.statusMeta === 'function',
  'client.__tpTest.statusMeta export is missing',
)
assert(typeof client.__tpTest.runStatusLabel === 'function', 'client.__tpTest.runStatusLabel export is missing')
const RUN_STATUS_EXPECT = {
  queued: '排队中',
  running: '执行中',
  passed: '通过',
  failed: '失败',
  error: '错误',
  canceled: '已取消',
}
const RUN_STATUS_CLASS_EXPECT = {
  queued: 'tp-badge-queued',
  running: 'tp-badge-running',
  passed: 'tp-badge-confirmed',
  failed: 'tp-badge-failed',
  error: 'tp-badge-failed',
  canceled: 'tp-badge-canceled',
}
const badgeClasses = new Set()
for (const [status, label] of Object.entries(RUN_STATUS_EXPECT)) {
  const meta = client.__tpTest.statusMeta(status)
  assert(meta && typeof meta === 'object', `statusMeta(${status}) must return an object`)
  assert(
    meta.label === label,
    `statusMeta(${status}).label expected ${JSON.stringify(label)}, got ${JSON.stringify(meta.label)}`,
  )
  assert(
    meta.className === `tp-badge ${RUN_STATUS_CLASS_EXPECT[status]}`,
    `statusMeta(${status}).className mismatch: ${JSON.stringify(meta.className)}`,
  )
  assert(
    client.__tpTest.runStatusLabel(status) === label,
    `runStatusLabel(${status}) expected ${JSON.stringify(label)}, got ${JSON.stringify(client.__tpTest.runStatusLabel(status))}`,
  )
  badgeClasses.add(meta.className)
}
// 通过 / 失败 / 错误 / 已取消 / 执行中 / 排队中 → 绿 / 红 / 红 / 灰 / 蓝 / 灰蓝，共 5 个不同徽标样式。
assert(
  badgeClasses.size === 5,
  `six statuses should share 5 badge styles (failed/error share red), got ${badgeClasses.size}: ${JSON.stringify([...badgeClasses])}`,
)

// 「测试报告」页（api:reports）SSR：状态筛选下拉与后台执行入口必须直接可见。
const renderInitialView = (initialView) =>
  renderToStaticMarkup(React.createElement(mains[0].component, { initialView }))
// 接口测试概览（api:overview）：新增「执行进度 / 环境表现」两块面板。
const apiOverviewHtml = renderInitialView({ moduleId: 'api', pageId: 'overview' })
for (const expected of [
  '接口数量',
  '资产总览',
  '单接口用例',
  '业务流用例',
  '公共夹具',
  '测试套件',
  '执行计划',
  '自动化用例',
  '执行次数',
  '执行通过率',
  '失败次数',
  '平均耗时',
  '自动化覆盖率',
  '失败原因分布',
  '模块质量',
  '慢用例 TOP5',
  '稳定性',
  '业务流状态',
  '导入接口文档',
  '配置测试环境',
  '分析接口依赖',
  '生成测试用例',
  '查看结果报告',
  '全部测试环境',
  '执行进度',
  '环境表现',
  '最近测试活动',
]) {
  assert(apiOverviewHtml.includes(expected), `api:overview render is missing ${JSON.stringify(expected)}`)
}
assert(
  clientBundleText.includes('.tp-env-table { table-layout: fixed; }'),
  '#44 environment table should use the bounded fixed column layout',
)
assert(
  clientBundleText.includes(
    '.tp-env-name { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }',
  ),
  '#44 environment name should ellipsize inside its column',
)
assert(
  clientBundleText.includes('className: "tp-env-name", title: stat.name'),
  '#44 truncated environment name should expose its full value via title tooltip',
)
// #231：接口概览环境表与项目数据表都走统一分页器，不再只展示前 6 行或整表展开。
assert(
  !apiOverviewHtml.includes('查看全部'),
  '#231 API overview should not use the old show-all control for environment rows',
)
// 接口覆盖率（api:coverage）：覆盖口径卡片、图例、模块进度与筛选明细在加载态下保持完整结构。
const apiCoverageHtml = renderInitialView({ moduleId: 'api', pageId: 'coverage' })
for (const expected of [
  '接口覆盖率',
  '验证环境',
  '全部测试环境',
  '刷新',
  '业务流用例覆盖率',
  '单接口用例覆盖率',
  '单接口用例生成情况',
  '未覆盖接口',
  '各模块接口覆盖',
  '已生成接口 / 全部接口',
  '单接口用例覆盖明细',
  '按请求方法统计',
  '搜索接口名称或路径',
  '全部模块',
  '全部方法',
  '全部生成状态',
  '全部接口状态',
  '全部验证状态',
  '重置',
  '加载中…',
]) {
  assert(apiCoverageHtml.includes(expected), `api:coverage render is missing ${JSON.stringify(expected)}`)
}
assert(apiCoverageHtml.includes('实验性'), 'api:coverage must keep the experimental badge until user acceptance')
assert(
  clientBundleText.includes('pagedEnvStats.items.map'),
  '#231 API overview should render the paged environment slice',
)
assert(
  clientBundleText.includes(
    'h(Pager, { page: pagedEnvStats.page, total: envStats.length, onPage: pagedEnvStats.setPage })',
  ),
  '#231 API overview should render the shared Pager for environment rows',
)
assert(clientBundleText.includes('pagedTableNames.items.map'), '#231 project data should render the paged table slice')
assert(
  /h\(\s*Pager,\s*\{\s*page:\s*pagedTableNames\.page,\s*total:\s*visibleTableNames\.length,\s*onPage:\s*pagedTableNames\.setPage,?\s*\}\s*\)/.test(
    clientBundleText,
  ),
  '#231 project data should render the shared Pager for tables',
)
assert(
  !clientBundleText.includes('展开数据表清单'),
  '#231 project data should no longer hide its table list behind an expand control',
)
const apiInterfacesBundle = clientBundleText.slice(
  clientBundleText.indexOf('tableId: "api-interfaces"'),
  clientBundleText.indexOf('tableId: "api-interfaces"') + 1200,
)
assert(
  apiInterfacesBundle.includes('className: "tp-table tp-table-fixed tp-table-cols-fixed"'),
  '#46 interface table should use explicit fixed column widths',
)
assert(
  apiInterfacesBundle.includes('{ label: "操作", width: "28%", align: "center" }'),
  '#46 interface actions column should reserve room for direct actions',
)
assert(
  /\{\s*key:\s*"run",\s*label:\s*runningId === item\.id \? "运行中…" : "运行全部用例",\s*disabled:\s*runningId === item\.id/.test(
    clientBundleText,
  ),
  '#46 run-all must stay a direct row action instead of moving into the more menu',
)
// A3：接口行内提供真实单接口运行，详情与用例 tab 提供刷新/可执行反馈。
assert(
  clientBundleText.includes('key: "runSingle"'),
  'A3 interface rows should expose a direct single-interface run action',
)
assert(clientBundleText.includes('刷新接口'), 'A3 interface detail should expose a refresh action')
assert(clientBundleText.includes('刷新用例'), 'A3 interface cases tab should expose a refresh action')
assert(
  clientBundleText.includes('已刷新接口详情与关联用例'),
  'A3 interface detail refresh should report a visible result',
)
// #185：窄屏列表的两行卡片由显式角色 + 断行规则控制；接口页首次加载/失败不能先闪错误空态。
const apiInterfacesLoadingHtml = renderInitialView({ moduleId: 'api', pageId: 'interfaces' })
assert(
  apiInterfacesLoadingHtml.includes('正在加载接口列表…'),
  '#185 interface page should show a dedicated skeleton before its first load',
)
assert(!apiInterfacesLoadingHtml.includes('暂无接口'), '#185 interface loading state must not flash the empty state')
for (const selector of [
  'td[data-tp-narrow="primary"] { order: -2; flex: 1 1 120px !important;',
  'tbody > tr::after',
  'td[data-tp-xs-label]::before',
  'tp-row-actions-more-mobile-only',
]) {
  assert(clientBundleText.includes(selector), `#185 narrow card layout support is missing ${JSON.stringify(selector)}`)
}
assert(
  clientBundleText.includes('.tp-content[data-tp-w="xs"] .tp-cov-path { display: none; }'),
  '接口覆盖率窄屏卡片应隐藏路径副行，避免行高超过 120px',
)
assert(clientBundleText.includes('接口列表加载失败'), '#185 interface page should expose a dedicated error state')
assert(clientBundleText.includes('请检查网络或宿主状态后重试。'), '#185 interface load error should give a retry hint')
// #133：原始错误与中文主文案分层，批量结果和抽屉/页面错误均可展开详情。
assert(
  clientBundleText.includes('className: "tp-error-detail"'),
  '#133 error detail disclosure should be rendered by ErrorBanner',
)
assert(clientBundleText.includes('tp-error-detail-text'), '#133 error detail should expose raw text')
assert(
  clientBundleText.includes('if (typeof data?.detail === "string"'),
  '#133 client call should carry server detail onto Error',
)
// #217：采集器 Modal 与压测场景 Drawer 的提交错误必须由各自表单内的 ErrorBanner 展示。
const collectorFormStart = clientBundleText.indexOf('id: "tp-perf-collector-form"')
assert(collectorFormStart >= 0, '#217 collector form is missing')
const errorBannerRe =
  /formError\s*\?\s*h\(\s*ErrorBanner,\s*\{\s*error:\s*formError,\s*detail:\s*formErrorDetail,?\s*\}\s*\)\s*:\s*null/
assert(
  errorBannerRe.test(clientBundleText.slice(collectorFormStart, collectorFormStart + 500)),
  '#217 collector modal should render its submission error inside the form',
)
const perfFormStart = clientBundleText.indexOf('id: "tp-perf-form"')
assert(perfFormStart >= 0, '#217 perf scenario form is missing')
assert(
  errorBannerRe.test(clientBundleText.slice(perfFormStart, perfFormStart + 500)),
  '#217 perf scenario drawer should render its submission error inside the form',
)
assert(!apiOverviewHtml.includes('undefined'), 'api:overview leaked undefined values')

// v1.2 模块资产页：夹具 / 套件 / 计划 / 功能测试目标态页面
const pageCases = [
  ['api', 'fixtures', ['测试夹具', '新建夹具']],
  ['api', 'suites', ['测试套件', '新建套件']],
  ['api', 'plans', ['执行计划', '新建计划', '搜索执行计划', '全部状态']],
  ['testsuite', 'docs', ['需求文档', '导入 / 登记', '新建文档', '全部状态', '全部来源']],
  ['testsuite', 'function-modules', ['功能模块', '新建功能模块', '全部状态']],
  ['testsuite', 'business-rules', ['业务规则', '新建业务规则', '全部模块', '全部状态', '只看待更新']],
  ['testsuite', 'testpoints', ['测试点', '新建测试点', '全部模块', '全部分类', '全部优先级', '只看待更新']],
  ['testsuite', 'cases', ['用例总数', 'AI 生成用例', '新建用例', '全部功能模块', '全部评审结论', '只看待更新']],
  ['testsuite', 'clarifications', ['待澄清事项', '新建待澄清', '全部模块', '全部状态']],
  [
    'testsuite',
    'settings-data',
    [
      '项目设置与数据',
      '数据与备份',
      'AI 写入批次',
      '导出备份 JSON',
      '恢复备份',
      '确认口令',
      '备份 JSON',
      '审计日志',
      '恢复方式',
      '覆盖当前工作区（保留当前安全配置）',
      '导入到新建空白工作区（重置安全配置）',
    ],
  ],
  ['testsuite', 'experience', ['经验沉淀', '新建经验']],
  ['testsuite', 'case-specs', ['当前规范', '版本历史与对比', '新建规范']],
  [
    'testsuite',
    'traceability',
    ['追溯矩阵', '模块矩阵', '用例追溯', '覆盖审计', '需求覆盖率', '缺测试设计模块', '用例关联测试点'],
  ],
  ['testsuite', 'change-impact', ['变更影响', '回归清单与批次', '仓库与基线', '分析变更影响', '可能受影响的模块']],
]
for (const [moduleId, pageId, expectedList] of pageCases) {
  const html = renderInitialView({ moduleId, pageId })
  for (const expected of expectedList) {
    assert(html.includes(expected), `${moduleId}:${pageId} render is missing ${JSON.stringify(expected)}`)
  }
  assert(!html.includes('这个页面还没有实现'), `${moduleId}:${pageId} must render a real page`)
  assert(!html.includes('undefined'), `${moduleId}:${pageId} leaked undefined values`)
}

const apiReportsHtml = renderInitialView({ moduleId: 'api', pageId: 'reports' })
for (const expected of ['测试报告', '运行记录', '全部状态', '后台执行', '取消', '刷新', '接口调试']) {
  assert(apiReportsHtml.includes(expected), `api:reports render is missing ${JSON.stringify(expected)}`)
}
for (const expected of ['排队中', '执行中', '通过', '失败', '错误', '已取消']) {
  assert(clientBundleText.includes(expected), `api:reports bundle is missing status option ${JSON.stringify(expected)}`)
}
assert(!apiReportsHtml.includes('这个页面还没有实现'), 'api:reports must render the real RunsTab')

// 宽表格契约：tp-table 统一包进 tp-table-frame > tp-table-scroll；折叠按钮只由运行时测量产生，SSR 不渲染。
const tableHtml = renderInitialView({ moduleId: 'api', pageId: 'reports' })
const renderedTableCount = (tableHtml.match(/<table/g) || []).length
const renderedFrameCount = (tableHtml.match(/class="tp-table-frame/g) || []).length
assert(
  renderedFrameCount === renderedTableCount,
  `every tp-table must be wrapped by tp-table-frame (frames=${renderedFrameCount}, tables=${renderedTableCount})`,
)
assert(clientBundleText.includes('tp-table-scroll'), 'tables must stay inside tp-table-scroll')
assert(!tableHtml.includes('tp-table-cols-toggle'), 'table fold toggle must not render before layout measurement')

// 抽屉宽度契约：跟随内容区测宽变量，并保留标准/宽版/流程三种上下限（#79）。
assert(
  clientBundleText.includes(
    '.tp-drawer { box-sizing: border-box; width: clamp(420px, var(--tp-content-w, 480px), 560px);',
  ),
  'standard drawer width must stay responsive within 420–560px',
)
assert(
  clientBundleText.includes('.tp-drawer-wide { width: clamp(560px, var(--tp-content-w, 680px), 760px); }'),
  'wide drawer width must stay responsive within 560–760px',
)
assert(
  clientBundleText.includes('.tp-drawer-flow { width: clamp(520px, var(--tp-content-w, 600px), 700px); }'),
  'flow drawer width must stay responsive within 520–700px',
)

// 移动卡片操作区契约：主操作触控目标与按钮间距不能因紧凑化回退（#92）。
const mobileCardActions =
  '.tp-content[data-tp-w="xs"] .tp-table-frame[data-tp-cards] table.tp-table tbody > tr > td[data-tp-cell="actions"]'
assert(
  clientBundleText.includes(
    `${mobileCardActions} { order: 99; flex: 0 0 auto; margin-left: auto; display: flex !important; flex-wrap: nowrap; align-items: center; min-height: 44px; gap: 8px; overflow: visible !important; }`,
  ),
  'mobile card actions must keep an 8px gap',
)
assert(
  clientBundleText.includes(`${mobileCardActions} .tp-row-actions { width: auto; flex-wrap: nowrap; gap: 8px; }`),
  'mobile card action groups must keep an 8px gap',
)
assert(
  clientBundleText.includes(
    `${mobileCardActions} .tp-btn, ${mobileCardActions} button, ${mobileCardActions} a[role="button"], ${mobileCardActions} a.tp-btn { min-height: 44px; min-width: 44px; height: 44px; padding: 0 10px; flex: 0 0 auto; justify-content: center; white-space: nowrap; }`,
  ),
  'mobile card actions must keep 44px touch targets',
)
const mobileDefectTitle = '.tp-content[data-tp-w="xs"] .tp-table-frame[data-tp-cards] table.tp-defect-list'
assert(
  clientBundleText.includes(
    `${mobileDefectTitle} tbody > tr > td.tp-defect-title-cell { flex: 1 1 calc(100% - 32px) !important; white-space: normal !important; overflow: visible !important; text-overflow: clip !important; }`,
  ),
  'mobile defect list must give the title a full-width first row',
)
assert(
  clientBundleText.includes(`${mobileDefectTitle} tbody > tr::after { display: none; }`),
  'mobile defect list must keep its #244 title + status + actions layout without the generic row break',
)
assert(
  clientBundleText.includes(
    `${mobileDefectTitle} .tp-defect-title-toggle .tp-clamp-2 { display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; white-space: normal; overflow-wrap: anywhere; line-height: 1.45; }`,
  ),
  'mobile defect titles must keep the two-line clamp while collapsed',
)
assert(
  clientBundleText.includes(
    `${mobileDefectTitle} .tp-defect-title-toggle[aria-expanded="true"] .tp-clamp-2 { display: block; -webkit-line-clamp: unset; overflow: visible; }`,
  ),
  'mobile defect titles must be expandable without the clamp',
)
assert(
  clientBundleText.includes(
    `${mobileDefectTitle} tbody > tr > td[data-tp-cell="actions"] .tp-row-actions-direct { display: none !important; }`,
  ),
  'mobile defect rows must not repeat direct actions outside More',
)
assert(
  clientBundleText.includes(
    `${mobileDefectTitle} tbody > tr > td[data-tp-cell="actions"] .tp-row-actions-menu .tp-row-actions-mobile-only { display: flex; }`,
  ),
  'mobile defect More must contain the overflowed View/Edit actions',
)
const defectTitleToggleStart = clientBundleText.indexOf('className: "tp-defect-title-toggle"')
const defectTitleToggleBundle =
  defectTitleToggleStart >= 0 ? clientBundleText.slice(defectTitleToggleStart, defectTitleToggleStart + 470) : ''
assert(
  defectTitleToggleBundle.includes('"aria-expanded": expandedTitleId === item.id') &&
    defectTitleToggleBundle.includes('? "收起" : "展开"}完整标题：${item.title}') &&
    defectTitleToggleBundle.includes('onClick: () => setExpandedTitleId'),
  'defect title toggle must expose its expanded state and click handler to assistive technology',
)

// 「缺陷管理 → 缺陷列表」（defect:defects）SSR：指标、筛选、列表区、空态必须直接可见。
const defectHtml = renderInitialView({
  moduleId: 'defect',
  pageId: 'defects',
  settings: { modules: { defect: true }, submenus: {} },
})
for (const expected of [
  '缺陷管理',
  '缺陷列表',
  '缺陷总数',
  '草稿',
  '待处理',
  '处理中',
  '已解决',
  '已关闭',
  '已拒绝',
  '重复',
  '无法复现',
  '搜索缺陷编号或标题…',
  '按指派人筛选…',
  '全部状态',
  '全部严重级',
  '新建缺陷',
  'tp-defect-assignees',
  '暂无缺陷',
  '严重级分布',
  '列表视图',
  '看板视图',
]) {
  assert(defectHtml.includes(expected), `defect:defects render is missing ${JSON.stringify(expected)}`)
}
assert(
  !defectHtml.includes('这个页面还没有实现'),
  'defect:defects must render the real DefectPage, not the placeholder',
)
assert(!defectHtml.includes('undefined'), 'defect:defects leaked undefined values')
// #76：缺陷列表的视图切换、搜索与三个筛选在同一工具栏，导出/新建在主操作组且顺序稳定。
assert(defectHtml.includes('tp-defect-toolbar'), 'defect toolbar must use the shared single-row toolbar wrapper')
const defectToolbarOrder = [
  '列表视图',
  '搜索缺陷',
  '状态筛选',
  '严重级筛选',
  '按指派人筛选',
  '导出 Markdown',
  '新建缺陷',
].map((text) => defectHtml.indexOf(text))
assert(
  defectToolbarOrder.every(
    (index, position) => index > 0 && (position === 0 || index > defectToolbarOrder[position - 1]),
  ),
  'defect toolbar must keep view switch, search, filters, then export/create in order',
)
assert(!apiReportsHtml.includes('undefined'), 'api:reports leaked undefined values')
// #63：页面主标题移除多余 InfoTip 后，用「接口自动化 → 测试报告」面板的 InfoTip 校验 aria-describedby。
const describedTips = [...apiReportsHtml.matchAll(/aria-describedby="([^"]+)"/g)].map((match) => match[1])
assert(describedTips.length > 0, 'InfoTip must expose aria-describedby')
for (const id of describedTips) {
  assert(apiReportsHtml.includes(`id="${id}"`), `InfoTip aria-describedby target is missing: ${id}`)
}

// web:report 同样渲染后台执行/取消提示（运行列表可取消、active 时 2s 轮询）。
for (const expected of ['后台执行', '取消']) {
  assert(webReportHtml.includes(expected), `web:report render is missing ${JSON.stringify(expected)}`)
}

// 交互路径 SSR 到不了（勾选后台执行、取消按钮、轮询超时提示），用构建产物断言文案与端点。
for (const expected of [
  '预执行环境',
  'AI 失败归因',
  '项目数据库（可选）',
  '执行进度（',
  '环境表现',
  '最近执行 ',
  '导入接口文档',
  '导入接口文档',
  '生成测试用例',
  '查看结果报告',
  '近 30 天',
  '导入接口文档',
  '直接解析 OpenAPI',
  '在线地址',
  '用例（',
  '关联用例（',
  '严重级分布',
  '导出汇总报告',
  '导出 / 导入',
  '导出报告',
  '添加夹具步骤',
  '保存断言与提取',
  '同步接口断言',
  '添加提取规则',
  '保存请求头',
  '表单字段',
  'multipart/form-data',
  '归类：',
  '用例问题',
  '环境问题',
  '产品缺陷',
  '测试夹具（可选）',
  '不使用夹具',
  '导出 Markdown',
  '导出 JSON',
  '导出 HTML',
  '报告包含请求/响应',
  '缺陷列表',
  '缺陷总数',
  '新建缺陷',
  '后台执行（可离开此页）',
  '后台执行（',
  '?async=1',
  '/cancel',
  '取消中…',
  '轮询超时',
  '自动刷新中…',
  '按运行状态筛选',
  '&status=',
  '/tp/api/runs?kind=web&limit=100',
  '已在后台开始执行',
  '每 1.5 秒刷新状态',
  '每 2 秒自动刷新，可取消',
  // SSE 事件流与新工作台回归断言
  '/events?',
  'new EventSource(',
  'tp-split-workbench',
  '+ 断言',
  '+ 提取',
  'tp-sql-workbench',
  'tp-sql-sidebar',
  '导出 CSV',
  '导出 JSON',
  '查前20',
]) {
  assert(clientBundleText.includes(expected), `run-center async/cancel UI is missing ${JSON.stringify(expected)}`)
}
assert(
  !clientBundleText.includes('tp-ai-pill'),
  'removed topbar AI copilot pill class should not appear in client bundle',
)
assert(!mainHtml.includes('AI 副驾'), 'removed topbar AI copilot button should not render in main shell')
for (const expected of ['tp-error-card', 'unhandledrejection', '/tp/api/client-errors', '当前页面渲染遇到异常']) {
  assert(clientBundleText.includes(expected), `error-boundary feature missing ${JSON.stringify(expected)}`)
}

// #78：统一百分比格式（5/9 → 55.6%，1/1 → 100.0%，0/0 → —）直接验证共享源码。
const utilsBundle = await build({
  entryPoints: [new URL('../src/shared/utils.ts', import.meta.url).pathname],
  bundle: true,
  write: false,
  format: 'esm',
  platform: 'node',
})
const { formatPercent, formatDate } = await import(
  `data:text/javascript;base64,${Buffer.from(utilsBundle.outputFiles[0].text).toString('base64')}`
)
assert(formatPercent(5 / 9) === '55.6%', `formatPercent(5/9) should be 55.6%, got ${formatPercent(5 / 9)}`)
assert(formatPercent(1 / 1) === '100.0%', `formatPercent(1/1) should be 100.0%, got ${formatPercent(1 / 1)}`)
assert(formatPercent(0 / 0) === '—', `formatPercent(0/0) should be —, got ${formatPercent(0 / 0)}`)
assert(formatPercent(0) === '0.0%', `formatPercent(0) should be 0.0%, got ${formatPercent(0)}`)
assert(formatPercent(5 / 9, 2) === '55.56%', `formatPercent(5/9, 2) should be 55.56%`)
const dateForFormat = new Date(2026, 11, 4, 15, 21, 32).toISOString()
assert(formatDate(dateForFormat) === '2026/12/04', `#61 date should be YYYY/MM/DD, got ${formatDate(dateForFormat)}`)
assert(
  formatDate(dateForFormat, { withTime: true }) === '2026/12/04 15:21',
  '#61 default date-time should omit seconds',
)
assert(
  formatDate(dateForFormat, { withTime: true, withSeconds: true }) === '2026/12/04 15:21:32',
  '#61 audit/log date-time should include zero-padded seconds',
)
assert(
  formatDate('2026-12-04', { withTime: true, withSeconds: true }) === '2026/12/04',
  '#61 date-only values must not gain a fake time',
)
assert(
  formatDate('not-a-date', { withTime: true }) === 'not-a-date',
  '#61 invalid date values must be returned unchanged',
)
assert(clientBundleText.includes('withSeconds: true'), '#61 audit and AI-write log timestamps should request seconds')

// #86：表格列显示偏好按 tableId/表头签名隔离，旧键随 reset 清理，且不误删无关键。
const columnPrefBundle = await build({
  entryPoints: [new URL('../src/client/table.ts', import.meta.url).pathname],
  bundle: true,
  write: false,
  format: 'esm',
  platform: 'node',
})
const { COLUMN_PREF_PREFIX, columnPreferenceKey, readColumnPref, writeColumnPref, resetColumnPrefs } = await import(
  `data:text/javascript;base64,${Buffer.from(columnPrefBundle.outputFiles[0].text).toString('base64')}`
)
const columnPrefStore = new Map([
  ['dsh-testpilot:table-cols-all:v1:legacy-header', '1'],
  ['unrelated-setting', 'keep-me'],
])
globalThis.window.localStorage = {
  get length() {
    return columnPrefStore.size
  },
  key(index) {
    return [...columnPrefStore.keys()][index] ?? null
  },
  getItem(key) {
    return columnPrefStore.has(key) ? columnPrefStore.get(key) : null
  },
  setItem(key, value) {
    columnPrefStore.set(key, String(value))
  },
  removeItem(key) {
    columnPrefStore.delete(key)
  },
}
const sameHeaders = ['编号', '名称', '状态']
const tablePrefA = columnPreferenceKey('cases:main', sameHeaders)
const tablePrefB = columnPreferenceKey('cases:secondary', sameHeaders)
assert(
  tablePrefA === 'id:cases:main' && tablePrefB === 'id:cases:secondary',
  '#86 tableId should isolate same-header tables',
)
assert(tablePrefA !== tablePrefB, '#86 same-page tables must not share a preference key')
const signaturePrefA = columnPreferenceKey(undefined, sameHeaders)
const signaturePrefB = columnPreferenceKey(undefined, [...sameHeaders, '备注'])
assert(
  signaturePrefA.startsWith('sig:') && signaturePrefA !== signaturePrefB,
  '#86 changed headers should expire old signature preference',
)
assert(COLUMN_PREF_PREFIX === 'dsh-testpilot:table-cols-all:v2:', '#86 preference prefix must carry its version')
writeColumnPref(tablePrefA, true)
writeColumnPref(tablePrefB, false)
assert(
  readColumnPref(tablePrefA) === true && readColumnPref(tablePrefB) === false,
  '#86 preference round-trip should preserve per-table state',
)
assert(readColumnPref('missing') === null, '#86 absent preference should use defaults')
assert(resetColumnPrefs() === 3, '#86 reset should clear both v2 entries and the legacy preference')
assert(
  readColumnPref(tablePrefA) === null && readColumnPref(tablePrefB) === null,
  '#86 reset should restore default visibility for every table',
)
assert(columnPrefStore.get('unrelated-setting') === 'keep-me', '#86 reset must not remove unrelated localStorage keys')

// #112：字段级覆盖文案的单源纯函数（无团队规范、空覆盖、部分覆盖、全量覆盖及重复键去重）。
const coverageBundle = await build({
  entryPoints: [new URL('../src/shared/case-spec-fields.ts', import.meta.url).pathname],
  bundle: true,
  write: false,
  format: 'esm',
  platform: 'node',
})
const { caseSpecCoverageLabel } = await import(
  `data:text/javascript;base64,${Buffer.from(coverageBundle.outputFiles[0].text).toString('base64')}`
)
assert(
  caseSpecCoverageLabel({ caseSpecCoveredFields: ['title'] }) === '全部按内置规范',
  '无团队规范时应按全部内置规范显示',
)
assert(
  caseSpecCoverageLabel({ caseSpecId: 'CSPEC-001', caseSpecCoveredFields: [] }) === '全部按内置规范',
  '团队规范空覆盖数组应按全部内置规范显示',
)
assert(
  caseSpecCoverageLabel({ caseSpecId: 'CSPEC-001', caseSpecCoveredFields: ['cleanup', 'title', 'expected'] }) ===
    '标题、预期结果、清理步骤（其余 7 项按内置规范）',
  '部分覆盖时应按规范字段顺序显示中文名与剩余内置字段数量',
)
assert(
  caseSpecCoverageLabel({ caseSpecId: 'CSPEC-001', caseSpecCoveredFields: ['title', 'title'] }) ===
    '标题（其余 9 项按内置规范）',
  '覆盖字段重复键不应多算已覆盖字段数量',
)
assert(
  caseSpecCoverageLabel({
    caseSpecId: 'CSPEC-001',
    caseSpecCoveredFields: [
      'title',
      'precondition',
      'steps',
      'expected',
      'priority',
      'tags',
      'module',
      'dataSetup',
      'cleanup',
      'forbidden',
    ],
  }) === '标题、前置条件、操作步骤、预期结果、优先级、标签、模块归属、数据构造、清理步骤、禁止模式',
  '全量覆盖时不应附加内置兜底提示',
)
assert(
  clientBundleText.includes('团队覆盖') && clientBundleText.includes('全部按内置规范'),
  'functional case drawer is missing #112 team coverage labels',
)

// #42：节点流 / 接口详情跨页进入 API 用例库时必须携带上下文，不能跳去功能测试用例页。
const interfaceWorkbenchSource =
  (await readFile(new URL('../src/client/modules/api/interfaces-workbench.ts', import.meta.url), 'utf8')) +
  '\n' +
  (await readFile(new URL('../src/client/modules/api/interfaces-workbench-tabs.ts', import.meta.url), 'utf8'))
assert(
  !interfaceWorkbenchSource.includes("navigateWorkbench('testsuite', 'cases')"),
  'API interface detail must no longer navigate to the functional cases page',
)
assert(
  interfaceWorkbenchSource.includes("requestPageAction('api', 'cases', API_ACTIONS.filterCases"),
  'API interface detail must request the API cases page with a context payload',
)
assert(
  clientBundleText.includes('filterCases: "api:ctx-cases"') &&
    clientBundleText.includes('label: "查看关联用例"') &&
    clientBundleText.includes('label: `节点流：${scenario.name}`') &&
    clientBundleText.includes('label: `接口：${item.name}`') &&
    clientBundleText.includes('清除用例来源上下文') &&
    clientBundleText.includes('caseContext?.scenarioId') &&
    clientBundleText.includes('caseContext?.interfaceId'),
  'API cases library is missing #42 scenario/interface context filtering and clear affordance',
)

// #198：APP 串行套件必须回传真实运行结果；旧工作区只有 app://脚本 运行记录时也要能回退。
const suiteStatusBundle = await build({
  entryPoints: [new URL('../src/client/modules/app/suite-run-status.ts', import.meta.url).pathname],
  bundle: true,
  write: false,
  format: 'esm',
  platform: 'node',
})
const { latestAppSuiteRuns } = await import(
  `data:text/javascript;base64,${Buffer.from(suiteStatusBundle.outputFiles[0].text).toString('base64')}`
)
const statusSuites = [
  { id: 'SUITE-012', appScriptIds: ['APP-008'] },
  { id: 'SUITE-NEVER', appScriptIds: ['APP-999'] },
]
const statusRuns = [
  { id: 'RUN-OLD', status: 'failed', startedAt: '2026-12-20T01:00:00.000Z', request: { url: 'app://APP-008' } },
  { id: 'RUN-LATEST', status: 'passed', startedAt: '2026-12-21T01:00:00.000Z', request: { url: 'app://APP-008' } },
  {
    id: 'RUN-OTHER-SCRIPT',
    status: 'failed',
    startedAt: '2026-12-21T02:00:00.000Z',
    request: { url: 'app://APP-0080' },
  },
  {
    id: 'RUN-OTHER-KIND',
    status: 'failed',
    startedAt: '2026-12-21T03:00:00.000Z',
    request: { url: 'https://example.com/APP-008' },
  },
]
const legacyStatus = latestAppSuiteRuns(statusSuites, statusRuns, [])
assert(
  legacyStatus.get('SUITE-012')?.id === 'RUN-LATEST' && legacyStatus.get('SUITE-012')?.status === 'passed',
  '#198 历史套件运行应按成员脚本精确回退取最新 RUN',
)
assert(legacyStatus.get('SUITE-012')?.source === 'run', '#198 回退结果应标记为 run 来源')
assert(!legacyStatus.has('SUITE-NEVER'), '#198 没有真实运行记录的套件不应伪造状态')
const parentBatch = {
  id: 'BRUN-LATEST',
  kind: 'suite',
  scope: 'app',
  suiteId: 'SUITE-012',
  status: 'failed',
  createdAt: '2026-12-21T04:00:00.000Z',
}
const batchStatus = latestAppSuiteRuns(statusSuites, statusRuns, [
  parentBatch,
  { ...parentBatch, id: 'BRUN-WEB', kind: 'regression' },
])
assert(
  batchStatus.get('SUITE-012')?.id === 'BRUN-LATEST' && batchStatus.get('SUITE-012')?.status === 'failed',
  '#198 有 APP 父批次时应优先采用批次真实状态',
)
assert(batchStatus.get('SUITE-012')?.source === 'batch', '#198 父批次结果应标记为 batch 来源')
const wrongScope = latestAppSuiteRuns(statusSuites, statusRuns, [{ ...parentBatch, id: 'BRUN-WEB', scope: 'web' }])
assert(wrongScope.get('SUITE-012')?.id === 'RUN-LATEST', '#198 非 APP 批次不能污染 APP 套件状态')
assert(
  clientBundleText.includes('latestAppSuiteRuns(') &&
    clientBundleText.includes('尚无 APP 运行记录') &&
    clientBundleText.includes('未执行'),
  '#198 APP 串行套件页应接入真实运行状态并保留未执行文案',
)
// #256：模拟器启动后直接进入设备工作台，必须自动派生当前模拟器与可操作画面序列号，无需手动重选。
const workbenchSelectionBundle = await build({
  entryPoints: [new URL('../src/client/modules/app/workbench-selection.ts', import.meta.url).pathname],
  bundle: true,
  write: false,
  format: 'esm',
  platform: 'node',
})
const { resolveWorkbenchSelection } = await import(
  `data:text/javascript;base64,${Buffer.from(workbenchSelectionBundle.outputFiles[0].text).toString('base64')}`
)
const emulatorBooting = { name: 'Booting_Phone', serial: 'emulator-5556', state: 'booting' }
const emulatorOnline = { name: 'Small_Phone', serial: 'emulator-5554', state: 'online' }
const autoSelected = resolveWorkbenchSelection([], [emulatorBooting, emulatorOnline], null, null)
assert(
  autoSelected.selectedEmulator?.serial === 'emulator-5554' &&
    autoSelected.screenSerial === 'emulator-5554' &&
    autoSelected.selected === null,
  '#256 启动模拟器后未手选时工作台应自动选中 online 模拟器并派生画面序列号',
)
const bootingFallback = resolveWorkbenchSelection([], [emulatorBooting], null, null)
assert(
  bootingFallback.selectedEmulator?.serial === 'emulator-5556' && bootingFallback.screenSerial === 'emulator-5556',
  '#256 模拟器仍在启动且尚无 online 会话时，工作台应展示已启动会话并保留其画面序列号',
)
const autoWithoutSession = resolveWorkbenchSelection([], [], null, null)
assert(
  autoWithoutSession.selected === null && autoWithoutSession.screenSerial === null,
  '#256 没有任何设备或模拟器会话时不得伪造选中设备或画面序列号',
)
const explicitSerial = resolveWorkbenchSelection([], [emulatorBooting, emulatorOnline], null, 'emulator-5556')
assert(
  explicitSerial.selectedEmulator?.serial === 'emulator-5556' && explicitSerial.screenSerial === 'emulator-5556',
  '#256 手动选中的模拟器序列号应优先于自动派生结果',
)
const androidDevice = { id: 'DEV-1', name: 'Pixel', platform: 'android', serial: 'R58M123', status: 'online' }
const onlineDevice = resolveWorkbenchSelection([androidDevice], [emulatorOnline], null, null)
assert(
  onlineDevice.selected?.id === 'DEV-1' &&
    onlineDevice.selectedEmulator === null &&
    onlineDevice.screenSerial === 'R58M123',
  '#256 已登记的 online 设备仍应优先于运行中模拟器',
)
const missingExplicitSerial = resolveWorkbenchSelection([], [emulatorOnline], null, 'emulator-9999')
assert(
  missingExplicitSerial.selectedEmulator === null &&
    missingExplicitSerial.selected === null &&
    missingExplicitSerial.screenSerial === null,
  '#256 已手选但不存在的模拟器不得回退成首项',
)
const onlineWithoutSerial = { id: 'DEV-NO-SERIAL', name: 'Pix', platform: 'android', serial: '', status: 'online' }
const preferOnlineEmulator = resolveWorkbenchSelection([onlineWithoutSerial], [emulatorOnline], null, null)
assert(
  preferOnlineEmulator.selectedEmulator?.serial === 'emulator-5554' &&
    preferOnlineEmulator.screenSerial === 'emulator-5554' &&
    preferOnlineEmulator.selected === null,
  '#426 无序列号在线设备与运行中模拟器共存时，应优先选中运行中模拟器并派生 screenSerial',
)
const preferSerialDevice = resolveWorkbenchSelection([onlineWithoutSerial, androidDevice], [emulatorOnline], null, null)
assert(
  preferSerialDevice.selected?.id === 'DEV-1' &&
    preferSerialDevice.selectedEmulator === null &&
    preferSerialDevice.screenSerial === 'R58M123',
  '#426 无序列号设备、带序列号在线 Android 设备与运行中模拟器共存时，应优先选中带序列号设备',
)
// #62：列表页大小不再提供 100 条/页；分页表要把过滤后的总行数（含表头）写入 aria-rowcount。
assert(
  clientBundleText.includes('PAGE_SIZE_OPTIONS = [10, 20, 50]'),
  '#62 page-size options should stop at 50 rows per page',
)
assert(
  !clientBundleText.includes('PAGE_SIZE_OPTIONS = [10, 20, 50, 100]'),
  '#62 must not keep the 100-row page size option',
)
assert(
  clientBundleText.includes('table.setAttribute("data-tp-rowcount", "pager")') &&
    clientBundleText.includes('table.getAttribute("data-tp-rowcount") !== "pager"') &&
    clientBundleText.includes('table.setAttribute("aria-rowcount", rowCount)'),
  '#62 pager-owned tables should expose filtered total rows as aria-rowcount without being overwritten by the live DOM-row counter',
)

// #234：导出资产前必须确认，并明确 *** 掩码的敏感数据范围及不可直接回放的限制。
const dataSectionSource = await readFile(new URL('../src/client/modules/functional/data.ts', import.meta.url), 'utf8')
assert(
  dataSectionSource.includes('const confirmed = await confirmDialog(') &&
    dataSectionSource.includes('Authorization/Cookie/token/password') &&
    dataSectionSource.includes('不能直接用于带鉴权的导入或回放') &&
    dataSectionSource.indexOf('await confirmDialog(') <
      dataSectionSource.indexOf("call('/tp/api/assets/export?format=yaml')") &&
    dataSectionSource.includes('if (!confirmed) return'),
  '#234 asset export must ask for confirmation and explain sensitive-field masking and replay impact before downloading',
)

// #80：功能用例详情底部只保留删除/编辑；评审工作流收进头部操作菜单，Esc 先关菜单而不关父抽屉。
const functionalModulesSource =
  (await readFile(new URL('../src/client/modules/functional/cases.ts', import.meta.url), 'utf8')) +
  '\n' +
  (await readFile(new URL('../src/client/modules/functional/cases-drawers.ts', import.meta.url), 'utf8'))
const uiPrimitivesSource = await readFile(new URL('../src/client/ui/primitives.ts', import.meta.url), 'utf8')
assert(
  functionalModulesSource.includes('ActionMenu,') &&
    functionalModulesSource.includes('h(ActionMenu, {') &&
    functionalModulesSource.includes("label: '评审操作'") &&
    functionalModulesSource.includes("label: '撤回评审'") &&
    functionalModulesSource.includes("label: '打回修订'") &&
    functionalModulesSource.includes("label: '评审通过'") &&
    functionalModulesSource.includes("label: '标记废弃'"),
  '#80 drawer review workflow should live in the header ActionMenu',
)
assert(
  /className:\s*'tp-btn tp-btn-sm tp-btn-danger',\s*disabled:\s*p\.busy,\s*onClick:\s*\(\)\s*=>\s*\{\s*void p\.removeCase\(detail\)\s*\},?\s*\},\s*'删除'/.test(
    functionalModulesSource,
  ) &&
    /className:\s*'tp-btn tp-btn-sm tp-btn-primary',\s*onClick:\s*\(\)\s*=>\s*p\.openEdit\(detail\),?\s*\},\s*'编辑'/.test(
      functionalModulesSource,
    ),
  '#80 drawer footer should keep only danger-outline delete and primary edit',
)
assert(
  uiPrimitivesSource.includes("document.querySelector('.tp-select-menu, .tp-action-menu')"),
  '#80 Escape inside the header menu must close the menu before the parent drawer',
)

// #81：预执行环境的数据库下拉必须按引擎分组、禁用 AI 不可读连接并保留原因，且可搜索。
const databaseOptionsBundle = await build({
  entryPoints: [new URL('../src/client/modules/api/database-options.ts', import.meta.url).pathname],
  bundle: true,
  write: false,
  format: 'esm',
  platform: 'node',
})
const { dbConnectionUnavailableReason, groupDbConnectionOptions } = await import(
  `data:text/javascript;base64,${Buffer.from(databaseOptionsBundle.outputFiles[0].text).toString('base64')}`
)
const groupedDbOptions = groupDbConnectionOptions([
  {
    id: 'DB-1',
    name: '生产报表',
    kind: 'postgresql',
    envTag: 'prod',
    path: '',
    host: 'db.prod',
    port: 5432,
    username: 'reader',
    database: 'report',
  },
  {
    id: 'DB-2',
    name: '缺路径 SQLite',
    kind: 'sqlite',
    envTag: 'dev',
    path: '',
    host: '',
    port: null,
    username: '',
    database: '',
  },
  {
    id: 'DB-3',
    name: '缺主机 MySQL',
    kind: 'mysql',
    envTag: 'test',
    path: '',
    host: '',
    port: 3306,
    username: 'qa',
    database: 'demo',
  },
  {
    id: 'DB-4',
    name: '本地样本',
    kind: 'sqlite',
    envTag: 'dev',
    path: '/tmp/demo.sqlite',
    host: '',
    port: null,
    username: '',
    database: '',
  },
])
assert(
  groupedDbOptions.map((group) => group.label).join(',') === 'PostgreSQL,MySQL,SQLite' &&
    groupedDbOptions.find((group) => group.kind === 'postgresql')?.items[0]?.disabled === true &&
    groupedDbOptions
      .find((group) => group.kind === 'postgresql')
      ?.items[0]?.reason?.includes('生产标签连接禁止 AI 读取') &&
    groupedDbOptions.find((group) => group.kind === 'mysql')?.items[0]?.reason?.includes('缺少主机地址') &&
    groupedDbOptions.find((group) => group.kind === 'sqlite')?.items[0]?.disabled === true &&
    groupedDbOptions.find((group) => group.kind === 'sqlite')?.items[1]?.disabled === false &&
    dbConnectionUnavailableReason({
      id: 'DB-5',
      name: '缺用户',
      kind: 'postgresql',
      envTag: 'dev',
      path: '',
      host: 'localhost',
      port: 5432,
      username: '',
      database: 'db',
    })?.includes('缺少用户名'),
  '#81 database options must group by engine and expose disabled reasons for prod/incomplete/sqlite-without-path connections',
)
const interfacesFormSource = await readFile(
  new URL('../src/client/modules/api/interfaces-form.ts', import.meta.url),
  'utf8',
)
assert(
  interfacesFormSource.includes('groupDbConnectionOptions(dbItems)') &&
    /'aria-label':\s*'项目数据库',\s*searchable:\s*true/.test(interfacesFormSource) &&
    /h\(\s*'optgroup',/.test(interfacesFormSource) &&
    interfacesFormSource.includes('title: item.reason') &&
    clientBundleText.includes('tp-select-group') &&
    uiPrimitivesSource.includes("position: 'fixed'") &&
    uiPrimitivesSource.includes('menuPosition') &&
    uiPrimitivesSource.includes("window.addEventListener('scroll', onScrollOrResize, true)"),
  '#81 database select must render grouped/searchable options, explain disabled items, and escape clipped modal bodies',
)

// #164：性能对比支持任选两次运行、标识跨场景对照，并绘制逐秒曲线。
const perfRecordsOverviewSource = await readFile(
  new URL('../src/client/modules/perf/records-overview.ts', import.meta.url),
  'utf8',
)
assert(
  perfRecordsOverviewSource.includes("makePerfCompareSeriesChart(h: ClientKit['h'])") &&
    perfRecordsOverviewSource.includes("'aria-label': '当前运行'") &&
    perfRecordsOverviewSource.includes("'aria-label': '基线运行'") &&
    perfRecordsOverviewSource.includes('两次运行来自不同场景') &&
    perfRecordsOverviewSource.includes("title: '逐秒请求量'") &&
    perfRecordsOverviewSource.includes("title: '逐秒平均延迟'") &&
    perfRecordsOverviewSource.includes("title: '逐秒失败请求'") &&
    clientBundleText.includes('tp-compare-charts') &&
    clientBundleText.includes('tp-compare-selectors') &&
    clientBundleText.includes('P99 延迟') &&
    clientBundleText.includes('scenarioMismatch'),
  '#164 compare drawer must support two selectable runs, warn on cross-scenario comparisons, and render three per-second charts',
)

// #157：运行中心支持真实类型（含 debug/interface）与本地时间范围筛选，空结果可一键清空。
const runsSectionSource = await readFile(new URL('../src/client/modules/runs.ts', import.meta.url), 'utf8')
const queryBarSource = await readFile(new URL('../src/client/ui/query-bar.ts', import.meta.url), 'utf8')
assert(
  runsSectionSource.includes("value: 'debug', label: '接口调试'") &&
    runsSectionSource.includes("value: 'interface', label: '接口自动化'") &&
    runsSectionSource.includes("value: 'perf', label: '压测'") &&
    !runsSectionSource.includes("value: 'single'") &&
    runsSectionSource.includes("key: 'startedAt'") &&
    runsSectionSource.includes("inputType: 'datetime-local'") &&
    runsSectionSource.includes("c.field === 'startedAt' && c.op === 'gte'") &&
    runsSectionSource.includes("c.field === 'startedAt' && c.op === 'lte'") &&
    runsSectionSource.includes('toISOString()') &&
    runsSectionSource.includes('没有符合筛选条件的运行记录。') &&
    runsSectionSource.includes('onClick: clearRunFilters') &&
    queryBarSource.includes("'gte' | 'lte'") &&
    queryBarSource.includes('operators?:'),
  '#157 Run Center must accept real run kinds, filter by an inclusive local datetime range, and offer a clear-filter empty state',
)
assert(
  clientBundleText.includes('开始时间') &&
    clientBundleText.includes('不早于') &&
    clientBundleText.includes('不晚于') &&
    clientBundleText.includes('没有符合筛选条件的运行记录。'),
  '#157 built client must include the time-range labels and no-match copy',
)

// #175：hash 路由只承载 module/page/id 白名单，详情切换要写入且能还原实体 id。
const hashRouteBundle = await build({
  entryPoints: [new URL('../src/client/ui/hash-route.ts', import.meta.url).pathname],
  bundle: true,
  write: false,
  format: 'esm',
  platform: 'node',
})
const { parseHashRoute, buildHashRoute, createHashEntityHook } = await import(
  `data:text/javascript;base64,${Buffer.from(hashRouteBundle.outputFiles[0].text).toString('base64')}`
)
const parsedHash = parseHashRoute('#/api/interfaces?id=API-012&token=secret&status=draft')
assert(
  buildHashRoute('api', 'interfaces') === '#/api/interfaces' &&
    buildHashRoute('api', 'interfaces', 'API-012') === '#/api/interfaces?id=API-012' &&
    buildHashRoute('api', 'interfaces', 'API 012') === '#/api/interfaces?id=API%20012',
  '#175 buildHashRoute should emit stable page/entity hashes with whitelist encoding',
)
assert(
  parsedHash?.moduleId === 'api' &&
    parsedHash?.pageId === 'interfaces' &&
    parsedHash?.entityId === 'API-012' &&
    Object.keys(parsedHash ?? {}).join(',') === 'moduleId,pageId,entityId' &&
    parseHashRoute('#/api/interfaces?id=API%20012')?.entityId === 'API 012' &&
    parseHashRoute('#/api/interfaces')?.entityId === undefined &&
    parseHashRoute('#not-a-route') === null,
  '#175 parseHashRoute should accept safe module/page/id fields only and reject malformed hashes',
)
const clientSource = await readFile(new URL('../src/client/client.tsx', import.meta.url), 'utf8')
assert(
  typeof createHashEntityHook === 'function' &&
    clientBundleText.includes('createHashEntityHook(React)') &&
    clientBundleText.includes('drawer-copy-page-link') &&
    clientBundleText.includes('history.pushState') &&
    clientBundleText.includes('history.replaceState') &&
    !clientBundleText.includes('history.back') &&
    clientSource.includes('createHashEntityHook(React)') &&
    (await readFile(new URL('../src/client/modules/runs.ts', import.meta.url), 'utf8')).includes(
      "useHashEntity('api', 'reports')",
    ) &&
    (await readFile(new URL('../src/client/modules/api/interfaces.ts', import.meta.url), 'utf8')).includes(
      "kit.useHashEntity('api', 'interfaces')",
    ) &&
    (await readFile(new URL('../src/client/modules/scenario.ts', import.meta.url), 'utf8')).includes(
      "kit.useHashEntity('api', 'cases')",
    ) &&
    (await readFile(new URL('../src/client/modules/defect.ts', import.meta.url), 'utf8')).includes(
      "kit.useHashEntity('defect', 'defects')",
    ),
  '#175 workbench should sync history and wire all four asset detail drawers to hash entities',
)

assert(
  clientBundleText.includes('逐秒分位曲线（P50 / P95 / P99）') &&
    clientBundleText.includes('perf-percentile-series') &&
    clientBundleText.includes('逐秒 P95 延迟'),
  '#288 perf report and comparison should render per-second percentile curves',
)

assert(
  clientBundleText.includes('contract-jump-cases') &&
    clientBundleText.includes('contract-jump-scenarios') &&
    clientBundleText.includes('contract-preview-jump-scenario') &&
    clientBundleText.includes('interface-detail-review-required') &&
    clientBundleText.includes('待复核'),
  '#166 contract change should provide affected asset jump entries and visible review-required badge in interface detail',
)

assert(
  clientBundleText.includes('/tp/api/android/stream/status') &&
    clientBundleText.includes('/tp/api/android/stream?serial=') &&
    clientBundleText.includes('VideoDecoder') &&
    clientBundleText.includes('adb 轮询'),
  '#150 APP workbench should integrate scrcpy stream status, VideoDecoder playback, and adb polling fallback',
)

assert(
  clientBundleText.includes('tp-case-create-kind') &&
    clientBundleText.includes('tp-case-edit-kind') &&
    clientBundleText.includes('APP / 移动端') &&
    clientBundleText.includes('超时与缺数据兜底') &&
    clientBundleText.includes('启动 AI 瓶颈分析超时'),
  '#230 functional case form should expose app/mobile kind selector and perf quick-start AI analysis should include timeout fallback',
)

assert(
  clientBundleText.includes('tp-case-automation-filter') &&
    clientBundleText.includes('测试用例(web)') &&
    clientBundleText.includes('测试用例(app)') &&
    clientBundleText.includes('/tp/api/app/appium/status'),
  '#189 functional cases list should provide web/app/unlinked automation filter and gate APP generation on Appium capability',
)

assert(
  clientBundleText.includes('contract-ai-heal-draft') &&
    clientBundleText.includes('contract-preview-ai-heal') &&
    clientBundleText.includes('一键交 AI 修复草稿') &&
    clientBundleText.includes('db-ai-field-mappings') &&
    clientBundleText.includes('AI 生成字段映射草稿') &&
    clientBundleText.includes('tp db field-mappings'),
  '#284 should provide contract change AI repair draft entry and db-sql-assistant L1 field-mapping draft workflow',
)

assert(
  clientBundleText.includes('self-heal-rollback-btn') &&
    clientBundleText.includes('一键回退旧版') &&
    clientBundleText.includes('/self-heal/rollback'),
  '#285 run detail panel should expose one-click self-heal rollback button',
)

assert(
  clientBundleText.includes('runs-batch-triage-btn') &&
    clientBundleText.includes('批量聚类归因') &&
    clientBundleText.includes('/tp/api/runs/batch-triage') &&
    clientBundleText.includes('起草防重缺陷'),
  '#286 runs page should provide batch failure triage clustering and anti-dup defect drafting',
)

assert(
  clientBundleText.includes('regression-batch-summary') &&
    clientBundleText.includes('regression-batch-ai-triage') &&
    clientBundleText.includes('regression-jump-domain-report') &&
    clientBundleText.includes('草稿不可勾选') &&
    clientBundleText.includes('直达本域报告'),
  '#287 change regression tab should disable draft checkboxes and render in-page batch summary view with AI triage and domain report jumps',
)

// #366：接口调试 {{ 环境变量自动补全纯函数单测
const envAcBundle = await build({
  entryPoints: [new URL('../src/client/modules/api/env-var-autocomplete.ts', import.meta.url).pathname],
  bundle: true,
  write: false,
  format: 'esm',
  platform: 'node',
})
const envAcMod = await import(
  `data:text/javascript;base64,${Buffer.from(envAcBundle.outputFiles[0].text).toString('base64')}`
)
const acSuggestions = envAcMod.collectEnvVarSuggestions(
  {
    id: 'ENV-1',
    name: '测试环境',
    baseUrl: 'http://127.0.0.1',
    updatedAt: '',
    variables: [
      { key: 'api_token', value: 'tok-123', secret: false },
      { key: 'secret_key', value: 'plain-secret', secret: true, masked: '••••••' },
    ],
  },
  JSON.stringify({ custom_id: '42', api_token: 'override-tok' }),
)
assert(
  acSuggestions.filter((x) => x.source !== '内置动态变量').length === 3 &&
    acSuggestions.find((x) => x.key === 'secret_key')?.preview === '••••••' &&
    acSuggestions.find((x) => x.key === 'api_token')?.source === '自定义覆盖' &&
    acSuggestions.find((x) => x.key === 'custom_id')?.source === '自定义变量' &&
    acSuggestions.some((x) => x.key === '$uuid' && x.source === '内置动态变量'),
  '#366 collectEnvVarSuggestions should merge env & custom vars, mask secrets, and append built-in dynamic vars',
)
const hit = envAcMod.findVarTokenMatch('Bearer {{api_', 13)
assert(
  hit && hit.start === 7 && hit.end === 13 && hit.query === 'api_',
  '#366 findVarTokenMatch should locate active {{ token',
)
const filtered = envAcMod.filterVarSuggestions(acSuggestions, 'api')
assert(filtered.length === 1 && filtered[0].key === 'api_token', '#366 filterVarSuggestions should match prefix')
const applied = envAcMod.applyVarSuggestion('Bearer {{api_}}', hit, 'api_token')
assert(
  applied.value === 'Bearer {{api_token}}' && applied.cursor === 20,
  '#366 applyVarSuggestion should not duplicate closing braces',
)

// #369：提取变量候选池与引用变量解析预览单测
const acWithExtracts = envAcMod.collectEnvVarSuggestions(
  {
    id: 'ENV-1',
    name: '测试环境',
    variables: [{ key: 'env_tok', value: 'abc', secret: false }],
  },
  '',
  {
    extracted: { runtime_id: '999' },
    extractRules: [{ name: 'rule_code', expr: '$.code', from: 'jsonpath' }],
  },
)
assert(
  acWithExtracts.find((x) => x.key === 'runtime_id')?.source === '本次提取' &&
    acWithExtracts.find((x) => x.key === 'rule_code')?.source === '提取规则',
  '#369 collectEnvVarSuggestions should include extracted values and extract rules',
)
const previewResolved = envAcMod.resolveReferencedVars('{{env_tok}} {{runtime_id}} {{missing_var}}', acWithExtracts)
assert(
  previewResolved.length === 3 &&
    previewResolved[0].resolved === true &&
    previewResolved[0].preview === 'abc' &&
    previewResolved[1].resolved === true &&
    previewResolved[1].preview === '999' &&
    previewResolved[2].resolved === false &&
    previewResolved[2].preview === '未定义',
  '#369 resolveReferencedVars should resolve defined vars and flag missing vars',
)

// #432：内置动态变量 {{$uuid}} / {{$timestamp}} 等自动补全与解析预览单测
const dynHit = envAcMod.findVarTokenMatch('{"traceId":"{{$uu', 17)
assert(
  dynHit && dynHit.start === 12 && dynHit.end === 17 && dynHit.query === '$uu',
  '#432 findVarTokenMatch should match $ dynamic var prefix',
)
const dynFiltered = envAcMod.filterVarSuggestions(acSuggestions, '$')
assert(
  dynFiltered.length === 8 &&
    dynFiltered.some((x) => x.key === '$uuid') &&
    dynFiltered.some((x) => x.key === '$randomEmail'),
  '#432 filterVarSuggestions($) should return all 8 built-in dynamic vars',
)
const dynResolved = envAcMod.resolveReferencedVars('{{$uuid}} {{$timestamp}} {{$unknown_dyn}}', acSuggestions)
assert(
  dynResolved.length === 3 &&
    dynResolved[0].resolved === true &&
    dynResolved[0].source === '内置动态变量' &&
    dynResolved[1].resolved === true &&
    dynResolved[2].resolved === false &&
    dynResolved[2].preview === '未定义',
  '#432 resolveReferencedVars should resolve built-in dynamic vars and flag unknown $ vars',
)

// #430 / #431 / #436 / #458 STABLE_MODULES：全站 7 大业务模块与设置页均已正式验收，不再渲染「实验性」徽标。
for (const [moduleId, pageId] of [
  ['testsuite', 'overview'],
  ['testsuite', 'cases'],
  ['testsuite', 'docs'],
  ['api', 'overview'],
  ['api', 'interfaces'],
  ['api', 'dependency-graph'],
  ['web', 'overview'],
  ['web', 'cases'],
  ['app', 'quickstart'],
  ['app', 'devices'],
  ['app', 'device-workbench'],
  ['app', 'env-simulator'],
  ['app', 'serial-suites'],
  ['app', 'reports'],
  ['perf', 'overview'],
  ['perf', 'scenarios'],
  ['perf', 'collectors'],
  ['perf', 'datasets'],
  ['perf', 'plans'],
  ['perf', 'records'],
  ['db', 'quickstart'],
  ['db', 'connections'],
  ['db', 'sql-query'],
  ['defect', 'quickstart'],
  ['defect', 'defects'],
  ['settings', 'settings'],
]) {
  const html = renderToStaticMarkup(
    React.createElement(mains[0].component, {
      initialView: { moduleId, pageId, settings: { modules: { [moduleId]: true }, submenus: {} } },
    }),
  )
  assert(!html.includes('tp-exp-badge'), `#458 ${moduleId}:${pageId} should not render experimental badge`)
}

// #435：Web 脚本编辑器包含 Playwright 录制器（codegen）入口与接口路径
assert(
  clientBundleText.includes('/tp/api/webscripts/codegen') &&
    clientBundleText.includes('录制脚本') &&
    clientBundleText.includes('开始录制'),
  '#435 web script drawer should include Playwright codegen recorder UI',
)

// #437：功能测试回归清单支持版本/里程碑放行概览与输入
assert(
  clientBundleText.includes('版本 / 里程碑放行概览') &&
    clientBundleText.includes('回归版本里程碑') &&
    clientBundleText.includes('可放行'),
  '#437 regression panel should include milestone readiness UI',
)

// #438 / #439 / #446：接口调试工作台支持本机轻量 Mock 预览、复制地址与自定义状态码/延迟/响应体规则
assert(
  clientBundleText.includes('/tp/api/mock-preview') &&
    clientBundleText.includes('Mock 预览') &&
    clientBundleText.includes('复制 Mock 地址') &&
    clientBundleText.includes('保存 Mock 规则') &&
    clientBundleText.includes('恢复自动生成') &&
    clientBundleText.includes('Mock 弱网延迟毫秒'),
  '#446 interface workbench should include local Mock preview, custom rule, and delay UI',
)

// #441：响应 JSON 字段速采（120 节点上限、搜索筛选、存在性断言 + 存在）单测与 UI 断言
const jsonPickerBundle = await build({
  entryPoints: [new URL('../src/client/modules/api/response-json-picker.ts', import.meta.url).pathname],
  bundle: true,
  write: false,
  format: 'esm',
  platform: 'node',
})
const jsonPickerMod = await import(
  `data:text/javascript;base64,${Buffer.from(jsonPickerBundle.outputFiles[0].text).toString('base64')}`
)
const sampleLeaves = jsonPickerMod.extractJsonLeaves(
  JSON.stringify({ code: 0, data: { users: [{ id: 101, name: 'alice', email: 'a@example.com' }] } }),
)
assert(
  sampleLeaves.some((l) => l.path === '$.data.users[0].name' && l.value === 'alice' && l.type === 'string') &&
    jsonPickerMod.filterJsonLeaves(sampleLeaves, 'email').length === 1 &&
    clientBundleText.includes('筛选响应字段') &&
    clientBundleText.includes('+ 存在'),
  '#441 response-json-picker should extract nested JSONPath, filter leaves, and expose exists quick-assert',
)

// #442：Web 证据区支持视觉回归基线设置与像素级对比
assert(
  clientBundleText.includes('设为视觉基线') &&
    clientBundleText.includes('与基线对比') &&
    clientBundleText.includes('/visual-diff'),
  '#442 web evidence should include visual regression baseline and diff UI',
)

// #443：性能测试压测记录双次同屏对比与趋势图
assert(
  clientBundleText.includes('双次压测同屏对比') &&
    clientBundleText.includes('近期压测趋势') &&
    clientBundleText.includes('勾选 2 条记录可同屏对比'),
  '#443 perf records page should include side-by-side comparison and trend chart UI',
)

// #444：Web 受控版智能探索巡检入口与面板
assert(
  clientBundleText.includes('/tp/api/webscripts/explore') &&
    clientBundleText.includes('智能巡检') &&
    clientBundleText.includes('受控智能探索巡检'),
  '#444 web cases page should include controlled exploration UI',
)

// #445：功能用例共享步骤库抽屉与接口路径
assert(
  clientBundleText.includes('/tp/api/shared-steps') &&
    clientBundleText.includes('共享步骤库') &&
    clientBundleText.includes('功能用例共享步骤库'),
  '#445 functional cases page should include shared steps library UI',
)

// #447：APP 环境与模拟页包含 adb 端口转发管理面板
assert(
  clientBundleText.includes('/tp/api/android/ports') &&
    clientBundleText.includes('端口转发（adb reverse / forward）') &&
    clientBundleText.includes('添加转发'),
  '#447 app simulator page should include adb port forwarding panel',
)

// #459：缺陷详情包含 GitHub Issues 双向同步区块与操作入口
assert(
  clientBundleText.includes('/tp/api/defects/github/status') &&
    clientBundleText.includes('GitHub Issues 同步') &&
    clientBundleText.includes('推送至 GitHub') &&
    clientBundleText.includes('拉取 GitHub 状态'),
  '#459 defect drawer should include GitHub Issues sync UI',
)

// #460 / #465：Web 自动化脚本、套件与报告页包含多浏览器兼容性矩阵选择器及统计条
assert(
  clientBundleText.includes('浏览器兼容性矩阵') &&
    clientBundleText.includes('浏览器兼容性矩阵统计') &&
    clientBundleText.includes('默认浏览器') &&
    clientBundleText.includes('Firefox') &&
    clientBundleText.includes('WebKit'),
  '#460/#465 web module should include multi-browser compatibility matrix UI and report summary',
)

// #489：workbench-config.ts 中所有页面副标题与导航分组标题必须走 locale.ts 双语键，且 en 无中文残留
const wbConfigSrc = await readFile(new URL('../src/client/workbench-config.ts', import.meta.url), 'utf8')
const modulesSection = wbConfigSrc.slice(wbConfigSrc.indexOf('export const MODULES:'))
assert(!/subtitle:\s*'/.test(modulesSection), '#489 MODULES 不应再包含硬编码 subtitle')
assert(!/\btitle:\s*'/.test(modulesSection), '#489 MODULES 不应再包含硬编码 group title')
const localeSrc = await readFile(new URL('../src/client/locale.ts', import.meta.url), 'utf8')
const zhBlock = localeSrc.slice(localeSrc.indexOf('zh: {'), localeSrc.indexOf('en: {'))
const enBlock = localeSrc.slice(localeSrc.indexOf('en: {'))
const extractEntries = (block) => {
  const map = new Map()
  for (const m of block.matchAll(/^\s{4}(\w+):\s*'((?:\\'|[^'])*)'/gm)) map.set(m[1], m[2])
  return map
}
const zhMap = extractEntries(zhBlock)
const enMap = extractEntries(enBlock)
assert(zhMap.size === enMap.size, `#489 locale.ts 中 zh(${zhMap.size}) 与 en(${enMap.size}) 键数量不一致`)
for (const [k, v] of zhMap) {
  assert(enMap.has(k), `#489 locale.ts 英文缺失键：${k}`)
  assert(!/[\u4e00-\u9fff]/.test(enMap.get(k)), `#489 locale.ts 英文键包含中文：${k} = ${enMap.get(k)}`)
  assert(typeof v === 'string' && v.length > 0, `#489 locale.ts 中文键为空：${k}`)
}
for (const m of modulesSection.matchAll(/(?:subtitleKey|titleKey|labelKey):\s*'(\w+)'/g)) {
  assert(zhMap.has(m[1]) && enMap.has(m[1]), `#489 workbench-config.ts 引用了未定义的 locale 键：${m[1]}`)
}

// #525：顶栏及其右侧菜单容器不得创建会遮挡宿主侧栏控件（leadingSeat z-index:15 / peek z-index:40）的层叠上下文
const coreCssSrc = await readFile(new URL('../src/client/styles/02-core.css', import.meta.url), 'utf8')
const topBarRule = coreCssSrc.match(/^\.tp-workbench-top\s*\{([^}]*)\}/m)?.[1] ?? ''
const topBarRightRule = coreCssSrc.match(/^\.tp-workbench-top-right\s*\{([^}]*)\}/m)?.[1] ?? ''
const stackingCtxProp =
  /\b(?:z-index|backdrop-filter|isolation|transform|filter|contain|container-type|will-change)\s*:/
assert(
  topBarRule.length > 0 && !stackingCtxProp.test(topBarRule),
  '#525 .tp-workbench-top 不应声明 z-index 或创建层叠上下文，以免遮挡宿主展开/收起侧边栏按钮',
)
assert(
  topBarRightRule.length > 0 && !stackingCtxProp.test(topBarRightRule),
  '#525 .tp-workbench-top-right 不应创建层叠上下文，以免顶栏下拉菜单被粘性表头或批量操作栏遮挡',
)

console.log('client smoke ok')
console.log(`module id: ${captured.id}`)
console.log(
  `slots (${registeredSlots.length}): ${registeredSlots.map((slot) => (slot.meta.name === 'main' ? `main:${slot.meta.key}` : `sidebar:${slot.meta.id}`)).join(', ')}`,
)
console.log(
  `sidebar entries: ${sidebars.map((slot) => `${slot.meta.id}@${slot.meta.order}=${slot.meta.label()}`).join(' | ')}`,
)
console.log(`assertions: ${assertionCount}`)
console.log(`rendered bytes: main=${mainHtml.length} icon=${iconMarkup.length} apiReports=${apiReportsHtml.length}`)
console.log(
  `rendered web pages: cases=${webCasesHtml.length} reports=${webReportHtml.length} overview=${webOverviewHtml.length}`,
)
