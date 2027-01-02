/** 夹具合并、节点流/接口/套件执行与脱敏记录服务。 */

import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type {
  Assertion,
  Environment,
  ExtractRule,
  Fixture,
  FormField,
  Interface,
  Run,
  Scenario,
  ScenarioStep,
  WebBrowser,
  WebTraceMode,
} from '../../shared/entities.js'
import { isHttpMethod } from '../../shared/entities.js'
import { toErrorMessage } from '../../shared/utils.js'
import { executeWithRetry, type ExecOutcome } from '../executor.js'
import {
  buildProtocolTargetUrl,
  executeProtocol,
  type ProtocolAction,
  type ProtocolKind,
} from '../protocol-executor.js'
import { joinUrl, substitutePathParams } from '../http-util.js'
import { redactAssertions, redactExtracted, redactHeaders, redactRunSteps, redactText } from '../redact.js'
import { applyEnvironmentAuth, executeScenario, type DbAssertOutcome, type DbAssertRequest } from '../scenario.js'
import { artifactsRoot, prepareArtifactDir, probeWritableDir, writeRunLog } from '../web.js'
import {
  DEFAULT_PROJECT_ID,
  HttpError,
  getWorkspaceSecurityConfig,
  nowIso,
  substituteOrHttpError,
} from '../core/http.js'
import { createScopedDomain, nextEntityId, type Domain, type KvTable } from '../core/storage.js'
import { fixtureStatus } from './fixtures.js'

export interface ScenarioRunnerService {
  scenarioWithFixture: (
    scenario: Scenario,
    workspaceId?: string,
    env?: Environment | null,
  ) => Promise<{ scenario: Scenario; teardownSteps: ScenarioStep[] }>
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
  runInterfaceAttemptForWorkspace: (
    activeProjectId: string,
    runs: KvTable<Run>,
    store: Domain,
    options: {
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
    },
  ) => Promise<{ run: Run; outcome: ExecOutcome }>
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

export function createScenarioRunnerService(deps: {
  getDomain: () => Domain | null
  tableOf: <T>(tableName: string) => KvTable<T>
  resolveEnvironment: (env: Environment) => Promise<Environment>
  resolveArtifactPaths: (workspaceId: string) => Promise<{ root: string }>
  createDbAssertRunner: (workspaceId: string) => (req: DbAssertRequest) => Promise<DbAssertOutcome>
  origin: () => string | null
  token: string
}): ScenarioRunnerService {
  const scenarioWithFixture = async (
    scenario: Scenario,
    workspaceId: string = scenario.projectId || DEFAULT_PROJECT_ID,
    env?: Environment | null,
  ): Promise<{ scenario: Scenario; teardownSteps: ScenarioStep[] }> => {
    const domain = deps.getDomain()
    if (!domain) return { scenario, teardownSteps: [] }
    const fixtureTable = createScopedDomain(domain, workspaceId).table<Fixture>('fixtures')
    const prefixSteps: ScenarioStep[] = []
    const loadFixture = async (id: string): Promise<Fixture> => {
      const fixture = (await fixtureTable.get(id)) ?? null
      if (!fixture) throw new HttpError(422, `测试夹具不存在或已删除：${id}`)
      if (fixtureStatus(fixture) !== 'confirmed') {
        throw new HttpError(409, `测试夹具尚未确认，不能执行：${id}`)
      }
      return fixture
    }
    const placeholderFor = (step: ScenarioStep): ScenarioStep => ({
      nodeId: step.nodeId,
      name: step.name,
      kind: 'wait',
      interfaceId: null,
      waitMs: 0,
      body: null,
      assertions: [],
      extracts: [],
      disabled: true,
      ...(step.group ? { group: step.group } : {}),
    })
    const pushCleanupStep = (queue: ScenarioStep[], step: ScenarioStep): void => {
      queue.push(step.kind === 'fixture_ref' ? placeholderFor(step) : step)
    }
    const appendCleanupFixture = async (id: string, stack: string[], queue: ScenarioStep[]): Promise<void> => {
      if (stack.includes(id)) throw new HttpError(422, `测试夹具引用存在循环：${[...stack, id].join(' → ')}`)
      if (stack.length >= 20) throw new HttpError(422, '测试夹具引用层级过深（最多 20 层）')
      const fixture = await loadFixture(id)
      const nextStack = [...stack, id]
      for (const step of fixture.steps) {
        if (step.kind !== 'fixture_ref') {
          pushCleanupStep(queue, step)
          continue
        }
        if (step.disabled) {
          pushCleanupStep(queue, step)
          continue
        }
        if (!step.fixtureId) throw new HttpError(422, `夹具 ${fixture.id} 的引用步骤缺少 fixtureId`)
        await appendCleanupFixture(step.fixtureId, nextStack, queue)
      }
      for (const step of fixture.afterSteps ?? []) {
        if (step.kind !== 'fixture_ref') {
          pushCleanupStep(queue, step)
          continue
        }
        if (step.disabled) {
          pushCleanupStep(queue, step)
          continue
        }
        if (!step.fixtureId) throw new HttpError(422, `夹具 ${fixture.id} 的清理步骤缺少 fixtureId`)
        await appendCleanupFixture(step.fixtureId, nextStack, queue)
      }
    }
    const expandPrefixFixture = async (id: string, stack: string[], label: string): Promise<ScenarioStep[]> => {
      if (stack.includes(id)) throw new HttpError(422, `测试夹具引用存在循环：${[...stack, id].join(' → ')}`)
      if (stack.length >= 20) throw new HttpError(422, '测试夹具引用层级过深（最多 20 层）')
      const fixture = await loadFixture(id)
      const nextStack = [...stack, id]
      const childCleanups: ScenarioStep[][] = []
      for (const step of fixture.steps) {
        if (step.kind === 'fixture_ref') {
          if (step.disabled) {
            const placeholder = placeholderFor(step)
            prefixSteps.push({
              ...placeholder,
              nodeId: `P${prefixSteps.length + 1}`,
              name: step.name,
            })
            continue
          }
          if (!step.fixtureId) throw new HttpError(422, `夹具 ${fixture.id} 的引用步骤缺少 fixtureId`)
          childCleanups.push(await expandPrefixFixture(step.fixtureId, nextStack, '夹具'))
          continue
        }
        const name = step.name.startsWith(label) ? step.name : `${label}·${step.name}`
        prefixSteps.push({ ...step, nodeId: `P${prefixSteps.length + 1}`, name })
      }
      // 当前夹具的清理排在它引用的子夹具清理之前（子夹具后清理）。
      const ownCleanup: ScenarioStep[] = []
      for (const step of fixture.afterSteps ?? []) {
        if (step.kind !== 'fixture_ref') {
          pushCleanupStep(ownCleanup, step)
          continue
        }
        if (step.disabled) {
          pushCleanupStep(ownCleanup, step)
          continue
        }
        if (!step.fixtureId) throw new HttpError(422, `夹具 ${fixture.id} 的清理步骤缺少 fixtureId`)
        await appendCleanupFixture(step.fixtureId, nextStack, ownCleanup)
      }
      for (const cleanup of childCleanups) ownCleanup.push(...cleanup)
      return ownCleanup
    }

    const loginFixtureId = env?.authConfig?.type === 'login_fixture' ? (env.authConfig.fixtureId ?? null) : null
    let loginCleanup: ScenarioStep[] = []
    let scenarioCleanup: ScenarioStep[] = []
    if (loginFixtureId && loginFixtureId !== scenario.fixtureId) {
      loginCleanup = await expandPrefixFixture(loginFixtureId, [], '登录鉴权')
    }
    if (scenario.fixtureId) {
      scenarioCleanup = await expandPrefixFixture(scenario.fixtureId, [], '夹具')
    }
    // scenario-required login fixture and scenario fixture execute setup in order, cleanup in reverse.
    const prefixQueue = [...scenarioCleanup, ...loginCleanup]
    const teardownSteps: ScenarioStep[] = prefixQueue.map((step, index) => ({
      ...step,
      nodeId: `T${index + 1}`,
      name: step.name.startsWith('清理') ? step.name : `清理·${step.name}`.slice(0, 120),
    }))

    return {
      scenario: prefixSteps.length > 0 ? { ...scenario, steps: [...prefixSteps, ...scenario.steps] } : scenario,
      teardownSteps,
    }
  }

  const executeScenarioAndRecord = async (
    scenario: Scenario,
    env: Environment,
    input: {
      variables?: Record<string, string>
      timeoutMs?: number
      stopAfterStep?: number
      dataRow?: { name: string; index: number }
      sourceCaseId?: string | null
    },
    workspaceId: string = DEFAULT_PROJECT_ID,
  ): Promise<{ run: Run; result: Awaited<ReturnType<typeof executeScenario>> }> => {
    const domain = deps.getDomain()
    if (!domain) throw new HttpError(503, '测试资产存储尚未就绪，请稍后重试')
    const scoped = createScopedDomain(domain, workspaceId)
    const wsSec = await getWorkspaceSecurityConfig(domain, workspaceId)
    const interfaceTable = scoped.table<Interface>('interfaces')
    const runTable = scoped.table<Run>('runs')
    const envSecrets = env.variables.filter((item) => item.secret).map((item) => item.value)
    const startedAt = nowIso()
    const { scenario: effective, teardownSteps } = await scenarioWithFixture(scenario, workspaceId, env)
    const prefixCount = effective.steps.length - scenario.steps.length
    const adjustedStopAfter = typeof input.stopAfterStep === 'number' ? input.stopAfterStep + prefixCount : undefined
    const outcome = await executeScenario({
      scenario: effective,
      environment: env,
      lookupInterface: (key) => Promise.resolve(interfaceTable.get(key)).then((v) => v ?? null),
      runDbAssert: deps.createDbAssertRunner(workspaceId),
      allowlist: wsSec.allowlist,
      variables: input.variables,
      timeoutMs: input.timeoutMs,
      teardownSteps,
      stopAfterStep: adjustedStopAfter,
    })
    const finishedAt = nowIso()
    const runId = await nextEntityId(domain, DEFAULT_PROJECT_ID, 'run')
    const artifactRoot = await deps
      .resolveArtifactPaths(workspaceId)
      .then((paths) => paths.root)
      .catch(() => artifactsRoot())
    const run: Run = {
      id: runId,
      projectId: workspaceId,
      kind: 'scenario',
      artifactsDir: artifactRoot,
      interfaceId: null,
      environmentId: env.id,
      ...(input.sourceCaseId ? { sourceCaseId: input.sourceCaseId } : {}),
      dataRow: input.dataRow ?? null,
      request: { method: 'GET', url: `scenario://${scenario.id}`, headers: {}, body: null },
      response: null,
      assertions: [],
      extracted: redactExtracted(outcome.extracted, envSecrets),
      steps: redactRunSteps(outcome.steps, envSecrets),
      artifacts: [],
      defectId: null,
      analysis: null,
      status: outcome.status,
      error: redactText(outcome.error, envSecrets),
      errorDetail: redactText(outcome.errorDetail, envSecrets),
      startedAt,
      finishedAt,
      createdAt: startedAt,
      updatedAt: finishedAt,
      createdBy: 'human',
    }
    await runTable.put(runId, run)
    try {
      await writeRunLog(artifactRoot, runId, run)
    } catch {
      /* 产物目录不可写时保持运行结果可用 */
    }
    return {
      run,
      result: {
        ...outcome,
        steps: run.steps,
        extracted: run.extracted,
        error: run.error,
        errorDetail: run.errorDetail ?? null,
      },
    }
  }

  const runInterfaceAttemptForWorkspace: ScenarioRunnerService['runInterfaceAttemptForWorkspace'] = async (
    activeProjectId,
    runs,
    store,
    options,
  ) => {
    const domain = deps.getDomain()
    const data = options
    const iface = data.iface
    const env = data.env
    const protocol: ProtocolKind | 'http' =
      iface?.protocol === 'websocket' || iface?.protocol === 'mqtt'
        ? iface.protocol
        : iface && !isHttpMethod(iface.method)
          ? iface.method === 'WS'
            ? 'websocket'
            : 'mqtt'
          : 'http'
    let urlText = data.url
    if (protocol === 'http' && !urlText) {
      if (!iface) throw new HttpError(422, '缺少 url：未选择接口时必须给完整 URL')
      if (!env) throw new HttpError(422, '缺少 url：未选择环境时无法拼接接口路径，请直接给完整 URL')
      urlText = joinUrl(env.baseUrl, iface.path)
    }
    const variables: Record<string, string> = {}
    for (const item of env?.variables ?? []) variables[item.key] = item.value
    Object.assign(variables, data.variables ?? {})
    if (urlText) urlText = substitutePathParams(substituteOrHttpError(urlText, variables), variables)
    const headers: Record<string, string> = data.replaceHeaders
      ? { ...(data.headers ?? {}) }
      : { ...(iface?.headers ?? {}), ...(data.headers ?? {}) }
    for (const key of Object.keys(headers)) headers[key] = substituteOrHttpError(headers[key], variables)
    applyEnvironmentAuth(env, headers, variables)
    const definedBody = data.body === undefined ? (iface?.body?.trim() ? iface.body : null) : data.body
    const body = definedBody === null ? null : substituteOrHttpError(definedBody, variables)
    const method = (data.method ?? iface?.method ?? 'GET').toUpperCase()
    const assertions = data.assertions ?? iface?.assertions ?? []
    const extracts = data.extracts ?? iface?.extracts ?? []
    const contentType = data.contentType ?? iface?.contentType ?? 'application/json'
    const formData = data.formData ?? iface?.formData ?? []
    const ifacePath = iface ? substitutePathParams(substituteOrHttpError(iface.path ?? '', variables), variables) : ''
    const artifactRoot = await deps
      .resolveArtifactPaths(activeProjectId)
      .then((paths) => paths.root)
      .catch(() => artifactsRoot())
    try {
      await probeWritableDir(artifactRoot)
    } catch (error) {
      throw new HttpError(422, toErrorMessage(error))
    }
    const startedAt = nowIso()
    if (!domain) throw new HttpError(503, '测试资产存储尚未就绪，请稍后重试')
    const wsSec = await getWorkspaceSecurityConfig(domain, activeProjectId)
    let outcome: ExecOutcome
    if (protocol === 'http') {
      const executed = await executeWithRetry(
        {
          method,
          url: urlText ?? '',
          headers,
          body,
          contentType,
          formData,
          assertions,
          extracts,
          timeoutMs: data.timeoutMs,
          allowlist: wsSec.allowlist,
        },
        iface?.retry,
      )
      outcome = executed.outcome
    } else {
      if (!env && !data.url) throw new HttpError(422, '缺少服务地址：协议调试需要选择环境（base_url）或提供完整 URL')
      const baseUrl = data.url ?? env?.baseUrl ?? ''
      const action: ProtocolAction = data.protocolAction
        ? data.protocolAction
        : protocol === 'websocket'
          ? 'connect'
          : iface?.method === 'SUBSCRIBE'
            ? 'subscribe'
            : 'publish'
      const allowed: ProtocolAction[] =
        protocol === 'websocket' ? ['connect', 'send', 'receive'] : ['publish', 'subscribe', 'receive']
      if (!allowed.includes(action)) {
        throw new HttpError(
          422,
          `${protocol === 'websocket' ? 'WebSocket' : 'MQTT'} 不支持动作 ${action}，可选：${allowed.join(' / ')}`,
        )
      }
      const targetUrl = protocol === 'websocket' ? buildProtocolTargetUrl(baseUrl, ifacePath, 'websocket') : baseUrl
      if (!targetUrl) throw new HttpError(422, '缺少协议目标地址，请检查环境 base_url 与接口路径')
      urlText = protocol === 'mqtt' ? `${targetUrl} · 主题 ${ifacePath}` : targetUrl
      outcome = await executeProtocol({
        protocol,
        action,
        url: targetUrl,
        topic: ifacePath,
        headers,
        body,
        timeoutMs: data.timeoutMs ?? 5000,
        waitMessage: data.protocolWaitMessage,
        qos: data.protocolQos,
        retain: data.protocolRetain,
        variables,
        assertions,
        extracts,
        allowlist: wsSec.allowlist,
      })
    }
    const finishedAt = nowIso()
    const runId = await nextEntityId(store, DEFAULT_PROJECT_ID, 'run')
    const runStatus: Run['status'] = outcome.ok
      ? 'passed'
      : outcome.error && outcome.status === null
        ? 'error'
        : 'failed'
    const secrets = (env?.variables ?? []).filter((item) => item.secret).map((item) => item.value)
    const artifacts: string[] = []
    if (outcome.binary) {
      try {
        const artifactDir = await prepareArtifactDir(artifactRoot, 'runs', runId)
        await writeFile(join(artifactDir, 'response.bin'), outcome.binary.data, { mode: 0o600 })
        artifacts.push('response.bin')
      } catch {
        /* 产物落盘失败不影响运行结果 */
      }
    }
    const run: Run = {
      id: runId,
      projectId: activeProjectId,
      kind: 'debug',
      artifactsDir: artifactRoot,
      interfaceId: data.iface?.id ?? null,
      environmentId: data.env?.id ?? null,
      ...(data.sourceCaseId ? { sourceCaseId: data.sourceCaseId } : {}),
      dataRow: data.dataRow ?? null,
      request: {
        method: method as Run['request']['method'],
        url: redactText(urlText ?? '', secrets) ?? '',
        headers: redactHeaders(headers, secrets),
        body: redactText(body, secrets),
      },
      response:
        outcome.status === null
          ? null
          : { status: outcome.status, ms: outcome.ms, bodyPreview: redactText(outcome.bodyPreview, secrets) ?? '' },
      assertions: redactAssertions(outcome.assertions, secrets),
      extracted: redactExtracted(outcome.extracted, secrets),
      steps: [],
      artifacts,
      defectId: null,
      analysis: null,
      status: runStatus,
      error: redactText(outcome.error, secrets),
      errorDetail: redactText(outcome.errorDetail, secrets),
      ...(outcome.protocolLogs
        ? { protocolLogs: outcome.protocolLogs.map((line) => redactText(line, secrets) ?? '') }
        : {}),
      startedAt,
      finishedAt,
      createdAt: startedAt,
      updatedAt: finishedAt,
      createdBy: 'human',
    }
    await runs.put(runId, run)
    try {
      await writeRunLog(artifactRoot, runId, run)
    } catch {
      /* 产物目录不可写时保持运行结果可用 */
    }
    const safeOutcome = {
      ...outcome,
      responseHeaders: redactHeaders(outcome.responseHeaders, secrets),
      bodyPreview: redactText(outcome.bodyPreview, secrets) ?? '',
      assertions: run.assertions,
      extracted: run.extracted,
      error: run.error,
      errorDetail: run.errorDetail ?? null,
      ...(outcome.protocolLogs ? { protocolLogs: run.protocolLogs } : {}),
    }
    return { run, outcome: safeOutcome }
  }

  const runSuiteScenariosShared = async (
    scenarioIds: string[],
    environmentId: string,
    variables: Record<string, string> | undefined,
    timeoutMs: number | undefined,
    workspaceId: string,
  ): Promise<Array<{ scenarioId: string; runId: string; status: string }>> => {
    if (!environmentId) throw new HttpError(400, '执行套件需要提供环境 environmentId')
    const env = (await deps.tableOf<Environment>('environments').get(environmentId)) ?? null
    if (!env) throw new HttpError(404, `测试环境不存在：${environmentId}`)
    const resolved = await deps.resolveEnvironment(env)
    const results: Array<{ scenarioId: string; runId: string; status: string }> = []
    for (const scenarioId of scenarioIds) {
      const scenario = (await deps.tableOf<Scenario>('scenarios').get(scenarioId)) ?? null
      if (!scenario) throw new HttpError(404, `节点流不存在：${scenarioId}`)
      const executed = await executeScenarioAndRecord(scenario, resolved, { variables, timeoutMs }, workspaceId)
      results.push({ scenarioId, runId: executed.run.id, status: executed.run.status })
    }
    return results
  }

  const runSuiteWebScriptsShared = async (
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
  ): Promise<
    Array<{ scriptId: string; runId: string; status: string; browser?: 'chromium' | 'firefox' | 'webkit' }>
  > => {
    if (!environmentId) throw new HttpError(400, '执行 Web 套件需要提供环境 environmentId')
    const base = deps.origin()
    if (!base) throw new HttpError(503, '宿主服务地址尚未就绪，稍后重试')
    const results: Array<{
      scriptId: string
      runId: string
      status: string
      browser?: 'chromium' | 'firefox' | 'webkit'
    }> = []
    for (const scriptId of webScriptIds) {
      const response = await fetch(`${base}/tp/api/webscripts/${encodeURIComponent(scriptId)}/execute`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-tp-token': deps.token,
          ...(workspaceId ? { 'x-tp-workspace': workspaceId } : {}),
        },
        body: JSON.stringify({
          environmentId,
          variables,
          timeoutMs,
          ...(options?.browser ? { browser: options.browser } : {}),
          ...(options?.traceMode ? { traceMode: options.traceMode } : {}),
          ...(options?.replayMode ? { replayMode: options.replayMode } : {}),
          ...(options?.evidenceLevel ? { evidenceLevel: options.evidenceLevel } : {}),
          ...(typeof options?.headless === 'boolean' ? { headless: options.headless } : {}),
          ...(options?.loginStateId ? { loginStateId: options.loginStateId } : {}),
          ...(options?.deviceMode ? { deviceMode: options.deviceMode } : {}),
          ...(options?.dataRow ? { dataRow: options.dataRow } : {}),
        }),
        signal: AbortSignal.timeout(Math.max(30_000, (timeoutMs ?? 60_000) + 30_000)),
      })
      const data = (await response.json().catch(() => ({}))) as { error?: string; run?: Run }
      if (!response.ok || !data.run) {
        throw new HttpError(response.status >= 400 ? response.status : 502, data.error ?? 'Web 用例执行失败')
      }
      results.push({
        scriptId,
        runId: data.run.id,
        status: data.run.status,
        ...(data.run.browser ? { browser: data.run.browser } : {}),
      })
    }
    return results
  }

  return {
    scenarioWithFixture,
    executeScenarioAndRecord,
    runInterfaceAttemptForWorkspace,
    runSuiteScenariosShared,
    runSuiteWebScriptsShared,
  }
}
