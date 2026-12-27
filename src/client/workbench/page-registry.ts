/**
 * 工作台页面注册中心：统一装配 7 大业务模块、设置页、侧栏入口图标与崩溃探测组件（#469）。
 */
import type { ClientKit } from '../kit.js'
import { createDbModule } from '../modules/db.js'
import { createScenarioModule } from '../modules/scenario.js'
import { createPerfModule } from '../modules/perf.js'
import { createAppModule } from '../modules/app.js'
import { createWebModule } from '../modules/web.js'
import { createApiModule } from '../modules/api.js'
import { createFunctionalModule } from '../modules/functional.js'
import { createRunsSection } from '../modules/runs.js'
import { createGuidesSection } from '../modules/guides.js'
import { createSettingsSection } from '../modules/settings.js'

const ICON_PROPS = {
  width: 20,
  height: 20,
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.7,
  strokeLinecap: 'round',
  strokeLinejoin: 'round',
} as const

export function createWorkbenchPageRegistry(
  kit: ClientKit,
  deps: {
    DefectPage: () => JSX.Element
    onGenerateCasesDrawer: (comp: any) => void
  },
) {
  const { h } = kit

  function PlaceholderPage(): JSX.Element {
    return h('div', { className: 'tp-placeholder' }, '这个页面还没有实现，后续版本补齐。')
  }

  function WorkbenchIcon(): JSX.Element {
    return h(
      'svg',
      ICON_PROPS,
      h('rect', { x: 3.5, y: 4.5, width: 17, height: 15, rx: 2 }),
      h('path', { d: 'M3.5 9.5h17' }),
      h('path', { d: 'M8 13.5h3.5M8 16.5h5.5' }),
      h('path', { d: 'm16.2 14.4 1.2 1.2 2.1-2.5' }),
    )
  }

  function CrashProbe(props: { crashKey: string; cleared: boolean; moduleId: string; pageId?: string }): null {
    if (typeof window !== 'undefined' && !props.cleared) {
      let crashTarget = typeof window.location?.search === 'string'
        ? new URLSearchParams(window.location.search).get('tp-crash')
        : null
      if (!crashTarget) {
        try {
          crashTarget = window.sessionStorage?.getItem('tp-crash') ?? null
        } catch {
          crashTarget = null
        }
      }
      if (crashTarget && (crashTarget === props.pageId || crashTarget === `${props.moduleId}:${props.pageId ?? ''}` || crashTarget === props.moduleId)) {
        throw new Error(`Simulated page crash for ${crashTarget}`)
      }
    }
    return null
  }

  const { RunsTab } = createRunsSection(kit)
  const {
    InterfacesTab,
    GenerateCasesDrawer,
    EnvironmentsTab,
    ApiOverviewPage,
    CoveragePage,
    DependencyGraphPage,
    BusinessFlowsPage,
    FixturesPage,
    SuitesPage,
    PlansPage,
  } = createApiModule(kit)
  deps.onGenerateCasesDrawer(GenerateCasesDrawer)
  const fullKit = { ...kit, GenerateCasesDrawer }

  const { ScenarioPage } = createScenarioModule(fullKit)
  const {
    ApiStandardsPage,
    TSuiteStandardsPage,
    DbDesignPage,
    DbQuickstartPage,
    DefectQuickstartPage,
  } = createGuidesSection(fullKit)
  const { DbConnectionsPage, DbSchemaPage, DbQueryPage, DbSharedSqlPage } = createDbModule(fullKit)
  const {
    PerfScenariosPage,
    PerfDatasetsPage,
    PerfPlansPage,
    PerfRecordsPage,
    PerfOverviewPage,
    PerfCollectorsPage,
  } = createPerfModule(fullKit)
  const {
    DevicesPage,
    AppScriptsPage,
    AppFlowsPage,
    AppSuitesPage,
    AppRegressionsPage,
    AppReportsPage,
    AppCoveragePage,
    AppQuickstartPage,
    AppDeviceWorkbenchPage,
    AppEnvSimulatorPage,
  } = createAppModule(fullKit)
  const {
    WebCasesPage,
    WebReportPage,
    WebOverviewPage,
    WebFlowsPage,
    WebSuitesPage,
  } = createWebModule(fullKit)
  const {
    OverviewTab,
    DocsTab,
    TestPointsTab,
    CaseSpecsPage,
    FunctionModulesPage,
    BusinessRulesPage,
    FunctionalCasesPage,
    ClarificationsPage,
    CoverageAuditPage,
    KnowledgeDataPage,
    SettingsDataPage,
    SourcePage,
    ExperiencePage,
    RequirementCoveragePage,
    TraceabilityPage,
    KnowledgePage,
    BusinessAnalysisPage,
    ChangeImpactPage,
    RegressionPage,
  } = createFunctionalModule(fullKit)

  const PAGE_RENDERERS: Record<string, () => JSX.Element> = {
    'app:quickstart': AppQuickstartPage,
    'db:quickstart': DbQuickstartPage,
    'defect:quickstart': DefectQuickstartPage,
    'testsuite:overview': OverviewTab,
    'testsuite:docs': DocsTab,
    'testsuite:testpoints': TestPointsTab,
    'testsuite:case-specs': CaseSpecsPage,
    'testsuite:function-modules': FunctionModulesPage,
    'testsuite:business-rules': BusinessRulesPage,
    'testsuite:cases': FunctionalCasesPage,
    'testsuite:standards': TSuiteStandardsPage,
    'testsuite:db-design': DbDesignPage,
    'testsuite:clarifications': ClarificationsPage,
    'testsuite:coverage': CoverageAuditPage,
    'testsuite:requirement-coverage': RequirementCoveragePage,
    'testsuite:traceability': TraceabilityPage,
    'testsuite:source': SourcePage,
    'testsuite:knowledge': KnowledgePage,
    'testsuite:business-analysis': BusinessAnalysisPage,
    'testsuite:change-impact': ChangeImpactPage,
    'testsuite:regression': RegressionPage,
    'testsuite:experience': ExperiencePage,
    'testsuite:data': KnowledgeDataPage,
    'testsuite:settings-data': SettingsDataPage,
    'api:overview': ApiOverviewPage,
    'api:interfaces': InterfacesTab,
    'api:interface-coverage': CoveragePage,
    'api:dependency-graph': DependencyGraphPage,
    'api:cases': ScenarioPage,
    'api:standards': ApiStandardsPage,
    'api:business-flows': BusinessFlowsPage,
    'api:fixtures': FixturesPage,
    'api:suites': SuitesPage,
    'api:plans': () => h(PlansPage, { moduleKind: 'scenario' }),
    'api:environments': () => h(EnvironmentsTab, { scope: 'api' }),
    'api:reports': RunsTab,
    'web:cases': WebCasesPage,
    'web:overview': WebOverviewPage,
    'web:env': () => h(EnvironmentsTab, { scope: 'web' }),
    'web:plans': () => h(PlansPage, { moduleKind: 'web' }),
    'web:suite': WebSuitesPage,
    'web:flow': WebFlowsPage,
    'web:report': WebReportPage,
    'defect:defects': deps.DefectPage,
    'app:devices': DevicesPage,
    'app:cases': AppScriptsPage,
    'app:plans': () => h(PlansPage, { moduleKind: 'app' }),
    'perf:overview': PerfOverviewPage,
    'perf:scenarios': PerfScenariosPage,
    'perf:records': PerfRecordsPage,
    'perf:environments': () => h(EnvironmentsTab, { scope: 'perf' }),
    'db:connections': DbConnectionsPage,
    'db:schema': DbSchemaPage,
    'db:sql-query': DbQueryPage,
    'db:shared-sql': DbSharedSqlPage,
    'app:device-workbench': AppDeviceWorkbenchPage,
    'app:env-simulator': AppEnvSimulatorPage,
    'app:flows': AppFlowsPage,
    'app:serial-suites': AppSuitesPage,
    'app:regressions': AppRegressionsPage,
    'app:reports': AppReportsPage,
    'app:coverage': AppCoveragePage,
    'perf:collectors': PerfCollectorsPage,
    'perf:datasets': PerfDatasetsPage,
    'perf:plans': PerfPlansPage,
  }

  const { WorkbenchSettingsPage } = createSettingsSection(fullKit)

  return {
    PlaceholderPage,
    WorkbenchIcon,
    CrashProbe,
    PAGE_RENDERERS,
    WorkbenchSettingsPage,
  }
}
