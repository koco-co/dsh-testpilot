/** 路由处理器共享上下文：将宿主服务与作用域存储表注入各领域路由模块。 */

import type { IncomingMessage, ServerResponse } from 'node:http'
import type { WorkspaceRegistryLike } from './http.js'
import type {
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
  KnowledgeFolder,
  PublicSpec,
  GenerationRecord,
  AiGenerationKind,
  ImportRecord,
  Interface,
  PerfPlan,
  PerfResult,
  PerfScenario,
  Plan,
  Project,
  Run,
  RunAnalysis,
  Scenario,
  ScenarioStep,
  SelfHealProposal,
  SourceArchive,
  SourceReport,
  Suite,
  TestCase,
  TestPoint,
  WebBrowser,
  WebScript,
  WebTraceMode,
  Assertion,
  ExtractRule,
  FormField,
} from '../../shared/entities.js'
import type { AndroidAppsService } from '../android/apps.js'
import type { AndroidAvdsService } from '../android/avds.js'
import type { AndroidImagesService } from '../android/images.js'
import type { AndroidRemoteService } from '../android/remote.js'
import type { AndroidSessionsService } from '../android/sessions.js'
import type { AndroidStreamService } from '../android/stream.js'
import type { AndroidToolchainService, AndroidToolchainState } from '../android/toolchain.js'
import type { ExecOutcome } from '../executor.js'
import type { ProtocolAction } from '../protocol-executor.js'
import type { DbAssertOutcome, DbAssertRequest, executeScenario } from '../scenario.js'
import type { WebSpawnFn } from '../web.js'
import type { CredentialFacility, Domain, KvTable, SourceConfig } from './storage.js'

export interface LlmStreamChunkLike {
  type: string
  text?: string
  reason?: { kind?: string; failure?: { message?: string; code?: string } }
}

export interface LlmFacility {
  stream(options: {
    provider: string
    model: string
    system?: string
    messages: Array<{ role: 'user'; content: Array<{ type: 'text'; text: string }> }>
    temperature?: number
    sessionId?: string
    signal?: AbortSignal
  }): AsyncIterable<LlmStreamChunkLike>
}

export interface AgentDefaultModelFacility {
  currentSelection(): { provider: string; model: string }
}

export interface HostAppContext {
  credentials?: CredentialFacility
  llm?: LlmFacility
  agentDefaultModel?: AgentDefaultModelFacility
  subprocess?: {
    resolveExecutable(command: string): Promise<string>
    spawn: WebSpawnFn
  }
  workspaceRegistry?: WorkspaceRegistryLike
}

export interface EnvironmentServices {
  credentialName: (environmentId: string, key: string) => string
  describeEnvironment: (env: Environment) => Promise<Environment>
  resolveEnvironment: (env: Environment) => Promise<Environment>
}

export interface AiServices {
  formatLlmFailure: (rawMessage: string) => string
  callModelForJson: <T>(options: {
    selection: { provider: string; model: string }
    system: string
    prompt: string
    temperature: number
    schema: { safeParse: (input: unknown) => { success: true; data: T } | { success: false } }
    label: string
  }) => Promise<T>
  analyzeRun: (run: Run) => Promise<RunAnalysis>
  proposeSelfHeal: (input: {
    target: 'scenario' | 'interface'
    run: Run
    scenario?: Scenario
    iface?: Interface
    interfaces?: Interface[]
  }) => Promise<{ proposal: SelfHealProposal; model: string }>
  resolveTeamCaseSpec: (
    workspaceId: string,
    requestedId?: string,
  ) => Promise<{ spec: CaseSpec; from: 'requested' | 'latest' } | null>
  generateCasesForInterface: (
    iface: Interface,
    input: { count?: number; focus?: string; caseSpecId?: string },
    workspaceId?: string,
  ) => Promise<{ created: TestCase[]; model: string; notes: string | null }>
  generateCasesForScenario: (
    scenario: Scenario,
    input: { count?: number; focus?: string; caseSpecId?: string },
    workspaceId?: string,
  ) => Promise<{ created: TestCase[]; model: string; notes: string | null }>
}

export interface ExecutionServices {
  scenarioWithFixture: (
    scenario: Scenario,
    workspaceId?: string,
    env?: Environment,
  ) => Promise<{ scenario: Scenario; teardownSteps: ScenarioStep[] }>
  createDbAssertRunner: (workspaceId: string) => (req: DbAssertRequest) => Promise<DbAssertOutcome>
  executeScenarioAndRecord: (
    scenario: Scenario,
    env: Environment,
    input: {
      variables?: Record<string, string>
      timeoutMs?: number
      stopAfterStep?: number
      dataRow?: { name: string; index: number }
      sourceCaseId?: string | null
    },
    workspaceId?: string,
  ) => Promise<{ run: Run; result: Awaited<ReturnType<typeof executeScenario>> }>
  runInterfaceAttempt: (options: {
    iface: Interface | null
    env: Environment | null
    variables?: Record<string, string>
    method?: string
    url?: string
    headers?: Record<string, string>
    replaceHeaders?: boolean
    body?: string | null
    contentType?: string
    formData?: FormField[]
    assertions?: Assertion[]
    extracts?: ExtractRule[]
    timeoutMs?: number
    protocolAction?: ProtocolAction
    protocolWaitMessage?: boolean
    protocolQos?: 0 | 1
    protocolRetain?: boolean
    dataRow?: { name: string; index: number } | null
    sourceCaseId?: string | null
  }) => Promise<{ run: Run; outcome: ExecOutcome }>
  runSuiteScenariosShared: (
    scenarioIds: string[],
    environmentId: string,
    variables: Record<string, string> | undefined,
    timeoutMs: number | undefined,
    workspaceId: string,
  ) => Promise<Array<{ scenarioId: string; runId: string; status: string }>>
  runSuiteWebScriptsShared: (
    webScriptIds: string[],
    environmentId: string,
    variables: Record<string, string> | undefined,
    timeoutMs: number | undefined,
    workspaceId: string,
    options?: {
      browser?: WebBrowser
      traceMode?: WebTraceMode
      replayMode?: 'script' | 'ai'
      evidenceLevel?: 'standard' | 'minimal' | 'none'
      headless?: boolean
      loginStateId?: string | null
      deviceMode?: 'pc' | 'h5-webkit'
      dataRow?: { name: string; index: number }
    },
  ) => Promise<Array<{ scriptId: string; runId: string; status: string; browser?: 'chromium' | 'firefox' | 'webkit' }>>
}

export interface PerfServices {
  applyEnvironmentVariables: (template: string, variables: Record<string, string>) => string
  collectUnresolvedPlaceholders: (texts: string[]) => string[]
  validatePerfHeaders: (headers: Record<string, string>, options?: { requirePlaceholderForSensitive?: boolean }) => void
  validatePerfBody: (httpMethod: string, body: string | null, headers: Record<string, string>) => void
  assertPerfEnvironment: (environmentId: string | null | undefined) => Promise<void>
  runPerfScenarioShared: (
    scenario: PerfScenario,
    workspaceId?: string,
    signal?: AbortSignal,
    existingRunId?: string,
  ) => Promise<{ run: Run; result: PerfResult }>
}

export interface SchedulerServices {
  schedulePlan: (plan: Plan) => void
  clearPlanTimer: (planId: string) => void
  planNextRunAt: (plan: Plan) => Date | null
  planScheduleError: (plan: Plan) => string | null
  schedulePerfPlan: (plan: PerfPlan) => void
  clearPerfPlanTimer: (planId: string) => void
  perfPlanNextRunAt: (plan: PerfPlan) => Date | null
  perfPlanScheduleError: (plan: PerfPlan) => string | null
}

export interface WorkspaceAndArtifactServices {
  writeAudit: (action: string, target: string, detail?: string, workspaceId?: string) => Promise<void>
  readSourceConfig: () => Promise<SourceConfig>
  saveSourceConfig: (next: SourceConfig) => Promise<SourceConfig>
  resolveSourceDir: (workspaceId: string) => Promise<string>
  readRunsConfig: () => Promise<{ artifactsDir: string }>
  saveRunsConfig: (next: { artifactsDir: string }) => Promise<{ artifactsDir: string }>
  resolveArtifactPaths: (workspaceId: string) => Promise<{
    root: string
    source: 'env' | 'setting' | 'workspace' | 'legacy'
    legacyRoot: string
    workspaceRoot: string | null
  }>
  normalizeArtifactsDir: (
    raw: string,
    workspaceId: string,
  ) => Promise<{ ok: true; value: string } | { ok: false; error: string }>
  describeRunArtifacts: (
    workspaceId: string,
    runId: string,
    recordDir?: string | null,
  ) => Promise<{ dir: string; exists: boolean; legacy: boolean; root: string; pinned: boolean }>
  revealInFileManager: (dir: string) => Promise<void>
}

export interface AndroidServices {
  readAndroidToolchainState: () => Promise<AndroidToolchainState>
  saveAndroidToolchainState: (patch: Partial<AndroidToolchainState>) => Promise<void>
  getAndroidToolchain: () => AndroidToolchainService
  getAndroidImages: () => AndroidImagesService
  getAndroidAvds: () => AndroidAvdsService
  getAndroidSessions: () => AndroidSessionsService
  getAndroidRemote: () => AndroidRemoteService
  getAndroidStream: () => AndroidStreamService
  getAndroidApps: () => AndroidAppsService
  readAndroidDefaultAvd: (workspaceId: string) => Promise<string | null>
  saveAndroidDefaultAvd: (workspaceId: string, name: string) => Promise<void>
  clearAndroidDefaultAvd: (workspaceId: string, name: string) => Promise<void>
}

export interface GenerationTrackingServices {
  recordGenerated: (
    kind: AiGenerationKind,
    ids: string[],
    meta?: { op?: 'create' | 'update'; model?: string; skill?: string; promptVersion?: string },
  ) => Promise<void>
  describeGeneration: (
    record: GenerationRecord,
  ) => Promise<{ pending: { rules: number; points: number; clarifications: number }; total: number }>
}

export type RouteServices = EnvironmentServices &
  AiServices &
  ExecutionServices &
  PerfServices &
  SchedulerServices &
  WorkspaceAndArtifactServices &
  AndroidServices &
  GenerationTrackingServices

export interface RouteContext {
  req: IncomingMessage
  res: ServerResponse
  url: URL
  path: string
  method: string
  token: string
  activeProjectId: string
  domain: Domain
  store: Domain
  ctx: HostAppContext
  activeRuns: Map<string, AbortController>
  maxActiveRuns: number
  idMatch: (base: string) => string | null
  tableOf: <T>(tableName: string) => KvTable<T>
  tables: {
    projects: KvTable<Project>
    docs: KvTable<Doc>
    docVersions: KvTable<DocVersion>
    testpoints: KvTable<TestPoint>
    cases: KvTable<TestCase>
    functionModules: KvTable<FunctionModule>
    businessRules: KvTable<BusinessRule>
    publicSpecs: KvTable<PublicSpec>
    knowledgeFolders: KvTable<KnowledgeFolder>
    sourceArchives: KvTable<SourceArchive>
    sourceReports: KvTable<SourceReport>
    interfaces: KvTable<Interface>
    environments: KvTable<Environment>
    webscripts: KvTable<WebScript>
    scenarios: KvTable<Scenario>
    runs: KvTable<Run>
    fixtures: KvTable<Fixture>
    suites: KvTable<Suite>
    plans: KvTable<Plan>
    clarifications: KvTable<Clarification>
    defects: KvTable<Defect>
    caseSpecs: KvTable<CaseSpec>
    caseSpecSuggestions: KvTable<CaseSpecSuggestion>
    apiSpecs: KvTable<ApiTestSpec>
    importRecords: KvTable<ImportRecord>
    generationRecords: KvTable<GenerationRecord>
    smoke: KvTable<{ id: string; at: string; note: string }>
  }
  services: RouteServices
}
