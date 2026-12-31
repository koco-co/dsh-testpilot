/** 请求级工作区解析与 RouteContext 构建助手。 */

import type { IncomingMessage, ServerResponse } from 'node:http'
import type {
  AiGeneration,
  ApiTestSpec,
  BusinessRule,
  CaseSpec,
  CaseSpecSuggestion,
  Clarification,
  Defect,
  Doc,
  DocVersion,
  Environment,
  Fixture,
  FunctionModule,
  GenerationRecord,
  ImportRecord,
  Interface,
  KnowledgeFolder,
  Plan,
  Project,
  PublicSpec,
  Run,
  Scenario,
  SourceArchive,
  SourceReport,
  Suite,
  TestCase,
  TestPoint,
  WebScript,
} from '../../shared/entities.js'
import { DEFAULT_PROJECT_ID, isAiOrCliRequest, type WorkspaceRegistryLike } from '../core/http.js'
import { createScopedDomain, resolveActiveProjectId, type Domain, type KvTable } from '../core/storage.js'
import type {
  AiServices,
  AndroidServices,
  EnvironmentServices,
  PerfServices,
  RouteContext,
  SchedulerServices,
  WorkspaceAndArtifactServices,
} from '../core/route-context.js'
import type { DbAssertOutcome, DbAssertRequest } from '../scenario.js'
import { createGenerationTracker } from './generation-tracking.js'
import type { ScenarioRunnerService } from './scenario-runner.js'

export interface PresetFacility {
  list(): Promise<Array<{ id: string; name?: string; description?: string; order?: number; broken?: string }>>
}

export interface PresetProbeState {
  state: 'pending' | 'ok' | 'error' | 'skipped'
  error: string | null
}

export async function probeTestModePreset(
  agentPresets: PresetFacility | undefined,
  presetState: PresetProbeState,
): Promise<void> {
  if (!agentPresets) {
    presetState.state = 'skipped'
    return
  }
  try {
    let declared: { id: string; broken?: string } | undefined
    for (let attempt = 0; attempt < 20 && !declared; attempt += 1) {
      const roster = await agentPresets.list()
      declared = roster.find((item) => item.id === 'test-mode')
      if (!declared) await new Promise((resolve) => setTimeout(resolve, 100))
    }
    presetState.state = !declared || declared.broken ? 'error' : 'ok'
    if (!declared) presetState.error = '未找到 test-mode 预设声明，请重新安装或升级 dsh-testpilot bundle'
    else if (declared.broken) presetState.error = declared.broken
  } catch (error) {
    presetState.state = 'error'
    presetState.error = error instanceof Error ? error.message : String(error)
  }
}

export async function resolveRequestWorkspace(
  req: IncomingMessage,
  url: URL,
  workspaceRegistry: WorkspaceRegistryLike | undefined,
  legacyDefaultWorkspaceId: string | null,
): Promise<{ projectId: string; title: string; source: 'header' | 'cwd' | 'default' }> {
  const explicitId = String(
    req.headers['x-tp-workspace'] ?? req.headers['x-tp-project'] ?? url.searchParams.get('workspaceId') ?? '',
  ).trim()
  const explicitName = decodeURIComponent(String(req.headers['x-tp-workspace-name'] ?? '').trim())
  if (explicitId) {
    return {
      projectId: resolveActiveProjectId(req, url, legacyDefaultWorkspaceId),
      title: explicitName,
      source: 'header',
    }
  }
  const cwd = String(req.headers['x-tp-cwd'] ?? '').trim()
  if (cwd && workspaceRegistry?.resolveByPath) {
    try {
      const ws = await workspaceRegistry.resolveByPath(cwd)
      if (ws?.id) {
        const id = String(ws.id)
        return {
          projectId: legacyDefaultWorkspaceId && id === legacyDefaultWorkspaceId ? DEFAULT_PROJECT_ID : id,
          title: typeof ws.title === 'string' ? ws.title : '',
          source: 'cwd',
        }
      }
    } catch {
      /* 无法按目录反查时回退默认工作区 */
    }
  }
  return { projectId: DEFAULT_PROJECT_ID, title: '', source: 'default' }
}

export function buildRouteContext(deps: {
  req: IncomingMessage
  res: ServerResponse
  url: URL
  path: string
  method: string
  token: string
  activeProjectId: string
  requestBatchId: string
  requestSkill: string
  domain: Domain
  ctx: RouteContext['ctx']
  activeRuns: Map<string, AbortController>
  maxActiveRuns: number
  envSecrets: EnvironmentServices
  aiService: AiServices
  scenarioRunner: ScenarioRunnerService
  createDbAssertRunner: (workspaceId: string) => (req: DbAssertRequest) => Promise<DbAssertOutcome>
  writeAudit: (
    action: string,
    target: string,
    detail?: string,
    workspaceId?: string,
    meta?: { actor?: 'ai' | 'human'; batchId?: string | null; credentialId?: string | null },
  ) => Promise<void>
  perfHelpers: Pick<
    PerfServices,
    'applyEnvironmentVariables' | 'collectUnresolvedPlaceholders' | 'validatePerfHeaders' | 'validatePerfBody'
  >
  perfService: Pick<PerfServices, 'assertPerfEnvironment' | 'runPerfScenarioShared'>
  schedulers: SchedulerServices
  sourceService: Pick<WorkspaceAndArtifactServices, 'readSourceConfig' | 'saveSourceConfig' | 'resolveSourceDir'>
  artifactService: Pick<
    WorkspaceAndArtifactServices,
    | 'readRunsConfig'
    | 'saveRunsConfig'
    | 'resolveArtifactPaths'
    | 'normalizeArtifactsDir'
    | 'describeRunArtifacts'
    | 'revealInFileManager'
  >
  androidServices: AndroidServices
}): RouteContext {
  const { req, activeProjectId, requestBatchId, requestSkill, domain } = deps
  const store = createScopedDomain(domain, activeProjectId)
  const scopedTableOf = <T>(tableName: string): KvTable<T> => store.table<T>(tableName)
  const tables: RouteContext['tables'] = {
    projects: store.table<Project>('projects'),
    docs: store.table<Doc>('docs'),
    docVersions: store.table<DocVersion>('docversions'),
    testpoints: store.table<TestPoint>('testpoints'),
    cases: store.table<TestCase>('cases'),
    functionModules: store.table<FunctionModule>('functionmodules'),
    businessRules: store.table<BusinessRule>('businessrules'),
    publicSpecs: store.table<PublicSpec>('publicspecs'),
    knowledgeFolders: store.table<KnowledgeFolder>('knowledgefolders'),
    sourceArchives: store.table<SourceArchive>('sourcearchives'),
    sourceReports: store.table<SourceReport>('sourcereports'),
    interfaces: store.table<Interface>('interfaces'),
    environments: store.table<Environment>('environments'),
    webscripts: store.table<WebScript>('webscripts'),
    scenarios: store.table<Scenario>('scenarios'),
    runs: store.table<Run>('runs'),
    fixtures: store.table<Fixture>('fixtures'),
    suites: store.table<Suite>('suites'),
    plans: store.table<Plan>('plans'),
    clarifications: store.table<Clarification>('clarifications'),
    defects: store.table<Defect>('defects'),
    caseSpecs: store.table<CaseSpec>('casespecs'),
    caseSpecSuggestions: store.table<CaseSpecSuggestion>('casespecsuggestions'),
    apiSpecs: store.table<ApiTestSpec>('apispecs'),
    importRecords: store.table<ImportRecord>('importrecords'),
    generationRecords: store.table<GenerationRecord>('generationrecords'),
    smoke: store.table<{ id: string; at: string; note: string }>('smoke'),
  }
  const { recordGenerated, describeGeneration } = createGenerationTracker({
    req,
    store,
    activeProjectId,
    requestBatchId,
    requestSkill,
    tableOf: scopedTableOf,
    generationRecords: tables.generationRecords,
    aiGenerations: store.table<AiGeneration>('aigenerations'),
    businessRules: tables.businessRules,
    testpoints: tables.testpoints,
    clarifications: tables.clarifications,
  })
  const idMatch = (base: string): string | null => {
    if (!deps.path.startsWith(`${base}/`)) return null
    const rest = deps.path.slice(base.length + 1)
    return rest.length > 0 && !rest.includes('/') ? decodeURIComponent(rest) : null
  }

  return {
    req,
    res: deps.res,
    url: deps.url,
    path: deps.path,
    method: deps.method,
    token: deps.token,
    activeProjectId,
    domain,
    store,
    ctx: deps.ctx,
    activeRuns: deps.activeRuns,
    maxActiveRuns: deps.maxActiveRuns,
    idMatch,
    tableOf: scopedTableOf,
    tables,
    services: {
      ...deps.envSecrets,
      ...deps.aiService,
      scenarioWithFixture: deps.scenarioRunner.scenarioWithFixture,
      createDbAssertRunner: deps.createDbAssertRunner,
      executeScenarioAndRecord: deps.scenarioRunner.executeScenarioAndRecord,
      runInterfaceAttempt: (options) =>
        deps.scenarioRunner.runInterfaceAttemptForWorkspace(activeProjectId, tables.runs, store, options),
      runSuiteScenariosShared: deps.scenarioRunner.runSuiteScenariosShared,
      runSuiteWebScriptsShared: deps.scenarioRunner.runSuiteWebScriptsShared,
      writeAudit: (action, target, detail = '', workspaceId) =>
        deps.writeAudit(action, target, detail, workspaceId ?? activeProjectId, {
          actor: isAiOrCliRequest(req) ? 'ai' : 'human',
          batchId: requestBatchId || null,
        }),
      ...deps.perfHelpers,
      ...deps.perfService,
      schedulePlan: deps.schedulers.schedulePlan,
      clearPlanTimer: deps.schedulers.clearPlanTimer,
      planNextRunAt: deps.schedulers.planNextRunAt,
      planScheduleError: deps.schedulers.planScheduleError,
      schedulePerfPlan: deps.schedulers.schedulePerfPlan,
      clearPerfPlanTimer: deps.schedulers.clearPerfPlanTimer,
      perfPlanNextRunAt: deps.schedulers.perfPlanNextRunAt,
      perfPlanScheduleError: deps.schedulers.perfPlanScheduleError,
      ...deps.sourceService,
      ...deps.artifactService,
      ...deps.androidServices,
      recordGenerated,
      describeGeneration,
    },
  }
}
