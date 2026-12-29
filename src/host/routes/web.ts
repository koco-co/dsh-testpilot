/** Host 路由模块：web */

import { copyFile, mkdir, readdir, readFile, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { basename, join, resolve as resolvePath, sep } from 'node:path'
import { diffPngBuffers } from '../visual-diff.js'
import {
  webFlowCreate,
  webFlowPatch,
  type WebFlow,
  type Environment,
  type Run,
  type WebScript,
  webScriptCreate,
  webScriptPatch,
} from '../../shared/entities.js'
import { DEFAULT_PROJECT_ID, HttpError, assertHumanUiAction, assertVersionMatch, checkTargetUrlStrict, createdByOf, formatZodIssue, getWorkspaceSecurityConfig, hasValidUiNonce, isAiOrCliRequest, nextVersion, nowIso, paginateItems, readJson, send } from "../core/http.js"
import { assertCanDeleteAutomationAsset, markDeletedAssetReferences } from "../core/references.js"
import { collect, nextEntityId } from "../core/storage.js"
import type { RouteContext } from "../core/route-context.js"
import { describeHostError } from "../errors.js"
import { artifactsRoot, buildControlledExploreScript, probeWritableDir, runWebCodegen, runWebScript, writeRunLog, type WebOutcome } from "../web.js"
import { redactText } from "../redact.js"
import { emitRunEvent } from "../core/run-events.js"
import { consumeOneTimeCredential } from "../core/credentials.js"
import { recomputeCasesForRun } from "../core/traceability.js"
import { RUN_WORKER_ID, putRunIfNotTerminal, startRunHeartbeat } from "../core/run-lifecycle.js"
import { toErrorMessage } from '../../shared/utils.js'

/** Web 主文案与底层驱动详情分离；原始 Playwright/运行进程错误仍可供排查（#133）。 */
function webOutcomeError(
  error: unknown,
  secrets: string[],
  fallback = 'Web 脚本执行失败，请检查脚本与目标页面状态',
): { error: string | null; errorDetail: string | null } {
  if (!error) return { error: null, errorDetail: null }
  const described = describeHostError(error, { fallback })
  return { error: redactText(described.message, secrets), errorDetail: redactText(described.detail, secrets) }
}

export async function handleWebRoutes(rc: RouteContext): Promise<boolean> {
  const { req, res, url, path, method, activeProjectId, domain, store, ctx, activeRuns, maxActiveRuns: MAX_ACTIVE_RUNS, tableOf } = rc
  const {
    environments,
    webscripts, runs,
  } = rc.tables
  const {
    resolveEnvironment, writeAudit,
    resolveArtifactPaths, recordGenerated,
  } = rc.services

  /** Web 执行审计的字段与运行记录保持一致（#152）。 */
  const makeWebAudit = (script: WebScript, networkAccessed: boolean) => ({
    scriptId: script.id,
    scriptName: script.name,
    scriptCreator: script.createdBy,
    sourceCaseId: script.sourceCaseId ?? null,
    batchId: script.batchId ?? null,
    permissionMode: 'vm-isolated' as const,
    networkAccessed,
  })
  const webAuditDetail = (script: WebScript, status: string, networkAccessed: boolean | undefined, runId: string): string => {
    const source = [
      `脚本来源=${script.id} ${script.name}（${script.createdBy === 'ai' ? 'AI 生成' : '人工创建'}）`,
      script.sourceCaseId ? `来源用例=${script.sourceCaseId}` : '',
      script.batchId ? `来源批次=${script.batchId}` : '',
    ].filter(Boolean).join(' ')
    const network = networkAccessed === undefined ? '待执行' : networkAccessed ? '是' : '否'
    return `${source} 权限模式=vm-isolated 网络访问=${network} 状态=${status} 运行=${runId}`
  }

  /* ---------------- Web 公共流程（v1.5）：可复用步骤片段 ---------------- */

  const webFlows = async (): Promise<WebFlow[]> => {
    const rows: WebFlow[] = []
    for await (const [, flow] of tableOf<WebFlow>('webflows').entries()) rows.push(flow)
    return rows.sort((a, b) => a.id.localeCompare(b.id))
  }

  if (method === 'GET' && path === '/tp/api/weflows') {
    send(res, 200, { ok: true, items: await webFlows() })
    return true
  }

  if (method === 'POST' && path === '/tp/api/weflows') {
    const input = webFlowCreate.safeParse(await readJson(req))
    if (!input.success) throw new HttpError(422, formatZodIssue(input.error.issues))
    const id = await nextEntityId(store, DEFAULT_PROJECT_ID, 'flow')
    const at = nowIso()
    const flow: WebFlow = {
      id,
      name: input.data.name,
      description: input.data.description ?? '',
      content: input.data.content,
      meta: { createdAt: at, updatedAt: at, createdBy: createdByOf(req) },
    }
    await tableOf<WebFlow>('webflows').put(id, flow)
    send(res, 201, { ok: true, item: flow })
    return true
  }

  {
    const flowMatch = /^\/tp\/api\/weflows\/([^/]+)$/.exec(path)
    if (flowMatch) {
      const flowId = decodeURIComponent(flowMatch[1])
      const table = tableOf<WebFlow>('webflows')
      const existing = (await table.get(flowId)) ?? null
      if (!existing) throw new HttpError(404, `公共流程不存在：${flowId}`)
      if (method === 'GET') {
        send(res, 200, { ok: true, item: existing })
        return true
      }
      if (method === 'PATCH') {
        const rawBody = (await readJson(req)) as Record<string, unknown>
        if (typeof rawBody?.expectedUpdatedAt === 'string' && rawBody.expectedUpdatedAt.trim().length > 0 && rawBody.expectedUpdatedAt !== existing.meta.updatedAt) {
          throw new HttpError(409, '该资产已被他处修改，请刷新后合并处理', 'VERSION_CONFLICT')
        }
        assertVersionMatch({ version: (existing.meta as { version?: number }).version ?? 1 }, rawBody?.expectedVersion ?? rawBody?.version)
        const input = webFlowPatch.safeParse(rawBody)
        if (!input.success) throw new HttpError(422, formatZodIssue(input.error.issues))
        const updated: WebFlow = {
          ...existing,
          ...(input.data.name !== undefined ? { name: input.data.name } : {}),
          ...(input.data.description !== undefined ? { description: input.data.description } : {}),
          ...(input.data.content !== undefined ? { content: input.data.content } : {}),
          meta: { ...existing.meta, updatedAt: nowIso(), version: nextVersion({ version: (existing.meta as { version?: number }).version ?? 1 }) } as WebFlow['meta'],
        }
        await table.put(flowId, updated)
        send(res, 200, { ok: true, item: updated })
        return true
      }
      if (method === 'DELETE') {
        await table.delete?.(flowId)
        send(res, 200, { ok: true })
        return true
      }
      throw new HttpError(404, '未知的公共流程路由')
    }
  }


  /* ---------- M3：Web 自动化脚本与执行 ---------- */

  const UNVERIFIED_CLAIM_RE =
    /(?:[（(]\s*)?(?:已(?:在本地)?(?:实测|验证)(?:连续[^，,。；;）)\n]{0,16})?(?:回放)?(?:全绿|通过)|(?:在)?本地回放(?:连续[^，,。；;）)\n]{0,12})?(?:全绿|通过)|实测(?:连续[^，,。；;）)\n]{0,16})?(?:回放)?(?:全绿|通过))(?:\s*[）)])?/g

  const sanitizeUnverifiedWebDescription = (description: string, hasPassedRun: boolean): string => {
    if (hasPassedRun || !description) return description
    const cleaned = description
      .replace(UNVERIFIED_CLAIM_RE, '')
      .replace(/[；;，,、\s]{2,}/g, '，')
      .replace(/^[；;，,。、\s]+|[；;，,、\s]+$/g, '')
    return cleaned
  }

  const passedWebScriptIds = async (): Promise<Set<string>> => {
    const passed = new Set<string>()
    for await (const [, run] of runs.entries()) {
      if (run.kind !== 'web' || run.status !== 'passed') continue
      const m = /^web:\/\/([^/?#]+)/.exec(run.request?.url ?? '')
      if (m?.[1]) passed.add(m[1])
    }
    return passed
  }

  const hasPassedPlatformRun = async (scriptId: string): Promise<boolean> => {
    const passed = await passedWebScriptIds()
    return passed.has(scriptId)
  }

  if (method === 'GET' && path === '/tp/api/webscripts') {
    const passedIds = await passedWebScriptIds()
    const all = (await collect(webscripts))
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      .map((item) => ({
        ...item,
        description: sanitizeUnverifiedWebDescription(item.description, passedIds.has(item.id)),
      }))
    send(res, 200, { ok: true, ...paginateItems(all, url.searchParams, 50, 200) })
    return true
  }

  if (method === 'POST' && path === '/tp/api/webscripts') {
    const input = webScriptCreate.safeParse(await readJson(req))
    if (!input.success) throw new HttpError(422, formatZodIssue(input.error.issues))
    const sourceCaseId = input.data.sourceCaseId ?? null
    const casesTable = tableOf<import('../../shared/entities.js').TestCase>('cases')
    let existingCase: import('../../shared/entities.js').TestCase | undefined
    if (sourceCaseId) {
      existingCase = await casesTable.get(sourceCaseId)
      if (!existingCase) throw new HttpError(404, `来源用例不存在：${sourceCaseId}`)
      if (existingCase.webScriptId && !input.data.rebind) {
        throw new HttpError(409, `用例 ${sourceCaseId} 已关联脚本 ${existingCase.webScriptId}，如需改绑请传 rebind=true`)
      }
    }
    if (input.data.status === 'confirmed') {
      assertHumanUiAction(req, '直接创建已确认 Web 脚本')
    }
    const id = await nextEntityId(domain, DEFAULT_PROJECT_ID, 'web')
    const at = nowIso()
    const item: WebScript = {
      id,
      projectId: activeProjectId,
      name: input.data.name,
      description: sanitizeUnverifiedWebDescription(input.data.description ?? '', false),
      source: input.data.source,
      headless: input.data.headless ?? true,
      ...(input.data.browser ? { browser: input.data.browser } : {}),
      lastRunId: null,
      sourceCaseId,
      batchId: input.data.batchId ?? null,
      status: input.data.status ?? (!isAiOrCliRequest(req) && hasValidUiNonce(req) ? 'confirmed' : 'draft'),
      createdAt: at,
      updatedAt: at,
      createdBy: createdByOf(req),
    }
    await webscripts.put(id, item)
    if (existingCase && sourceCaseId) {
      await casesTable.put(sourceCaseId, { ...existingCase, webScriptId: id, updatedAt: at })
    }
    await recordGenerated('webscript', [id])
    send(res, 201, { ok: true, item })
    return true
  }

  const webMatch = /^\/tp\/api\/webscripts\/([^/]+)(\/execute)?$/.exec(path)

  if (method === 'GET' && webMatch && !webMatch[2]) {
    const id = decodeURIComponent(webMatch[1])
    const item = await webscripts.get(id)
    if (!item) throw new HttpError(404, `Web 脚本不存在：${id}`)
    const verified = await hasPassedPlatformRun(id)
    send(res, 200, { ok: true, item: { ...item, description: sanitizeUnverifiedWebDescription(item.description, verified) } })
    return true
  }

  if (method === 'PATCH' && webMatch && !webMatch[2]) {
    const id = decodeURIComponent(webMatch[1])
    const existing = await webscripts.get(id)
    if (!existing) throw new HttpError(404, `Web 脚本不存在：${id}`)
    const input = webScriptPatch.safeParse(await readJson(req))
    if (!input.success) throw new HttpError(422, formatZodIssue(input.error.issues))
    assertVersionMatch(existing, input.data.expectedVersion)
    const { expectedVersion: _ev, ...patch } = input.data
    const verified = await hasPassedPlatformRun(id)
    const nextDescription =
      patch.description !== undefined
        ? sanitizeUnverifiedWebDescription(patch.description, verified)
        : sanitizeUnverifiedWebDescription(existing.description, verified)
    const item: WebScript = { ...existing, ...patch, description: nextDescription, updatedAt: nowIso(), version: nextVersion(existing) }
    await webscripts.put(id, item)
    await recordGenerated('webscript', [id], { op: 'update' })
    send(res, 200, { ok: true, item })
    return true
  }

  if (method === 'DELETE' && webMatch && !webMatch[2]) {
    const id = decodeURIComponent(webMatch[1])
    const existing = await webscripts.get(id)
    if (!existing) throw new HttpError(404, `Web 脚本不存在：${id}`)
    await assertCanDeleteAutomationAsset(rc.tableOf, 'web', id)
    await webscripts.delete?.(id)
    await markDeletedAssetReferences(rc.tableOf, 'web', id)
    send(res, 200, { ok: true, id })
    return true
  }

  if (method === 'POST' && webMatch && webMatch[2]) {
    const id = decodeURIComponent(webMatch[1])
    const script = await webscripts.get(id)
    if (!script) throw new HttpError(404, `Web 脚本不存在：${id}`)
    const body = (await readJson(req)) as Record<string, unknown>
    const isTrial = script.status === 'draft' || body.trialRun === true
    if (script.status === 'draft') {
      await consumeOneTimeCredential(
        domain,
        typeof body.credentialId === 'string' ? body.credentialId : null,
        'l2_onetime',
        'draft_trial_run',
        script.id,
      )
    }
    let baseUrl = typeof body.baseUrl === 'string' && body.baseUrl.trim() ? body.baseUrl.trim() : ''
    let environmentId: string | null = null
    let envVariables: Environment['variables'] = []
    let webSecrets: string[] = []
    if (typeof body.environmentId === 'string' && body.environmentId) {
      const rawEnv = await environments.get(body.environmentId)
      if (!rawEnv) throw new HttpError(404, `环境不存在：${body.environmentId}`)
      environmentId = rawEnv.id
      if (!baseUrl) baseUrl = rawEnv.baseUrl
      const env = await resolveEnvironment(rawEnv)
      envVariables = env.variables
      webSecrets = env.variables.filter((item) => item.secret).map((item) => item.value)
    }
    if (!baseUrl) throw new HttpError(422, '请选择测试环境或提供 baseUrl')
    const wsSec = await getWorkspaceSecurityConfig(domain, activeProjectId)
    const urlCheck = await checkTargetUrlStrict(baseUrl, wsSec.allowlist)
    if (!urlCheck.ok) {
      throw new HttpError(422, urlCheck.message, urlCheck.allowlistBlocked ? 'ALLOWLIST_BLOCKED' : undefined)
    }
    if (!ctx.subprocess) throw new HttpError(503, '当前宿主未提供 subprocess 服务，无法执行 Web 脚本')

    const variables: Record<string, string> = {}
    for (const entry of envVariables) variables[entry.key] = entry.value
    if (body.variables && typeof body.variables === 'object') {
      for (const [key, value] of Object.entries(body.variables as Record<string, unknown>)) {
        if (typeof value === 'string') variables[key] = value
      }
    }
    const targetBrowser: 'chromium' | 'firefox' | 'webkit' =
      body.browser === 'firefox' || body.browser === 'webkit' || body.browser === 'chromium'
        ? body.browser
        : script.browser === 'firefox' || script.browser === 'webkit'
          ? script.browser
          : 'chromium'

    if (url.searchParams.get('async') === '1') {
      if (activeRuns.size >= MAX_ACTIVE_RUNS) {
        throw new HttpError(429, `当前并发执行已达上限（${MAX_ACTIVE_RUNS}），请稍后重试`)
      }
      const runId = await nextEntityId(domain, DEFAULT_PROJECT_ID, 'run')
      // #122 返修：开跑前确认产物根目录可写，并固化到运行记录。
      const webArtifactRoot = await resolveArtifactPaths(activeProjectId)
        .then((paths) => paths.root)
        .catch(() => artifactsRoot())
      try {
        await probeWritableDir(webArtifactRoot)
      } catch (error) {
        throw new HttpError(422, toErrorMessage(error))
      }
      const createdAt = nowIso()
      const controller = new AbortController()
      const stub: Run = {
        id: runId,
        projectId: activeProjectId,
        kind: 'web',
        artifactsDir: webArtifactRoot,
        interfaceId: null,
        environmentId,
        sourceCaseId: script.sourceCaseId ?? null,
        request: { method: 'GET', url: `web://${script.id}`, headers: {}, body: null },
        browser: targetBrowser,
        ...(isTrial ? { isTrialRun: true } : {}),
        response: null,
        assertions: [],
        extracted: {},
        steps: [],
        artifacts: [],
        defectId: null,
        analysis: null,
        status: 'queued',
        error: null,
        heartbeatAt: createdAt,
        workerId: RUN_WORKER_ID,
        startedAt: createdAt,
        finishedAt: createdAt,
        createdAt,
        updatedAt: createdAt,
        createdBy: 'human',
      }
      await runs.put(runId, stub)
      activeRuns.set(runId, controller)
      await writeAudit('web.execute.start', script.id, webAuditDetail(script, 'running', undefined, runId)).catch(() => undefined)
      send(res, 202, { ok: true, run: stub, async: true })
      void (async () => {
        const startedAt = nowIso()
        const stopHeartbeat = startRunHeartbeat(runs, runId, activeRuns)
        try {
          const runningRun: Run = { ...stub, status: 'running', heartbeatAt: startedAt, workerId: RUN_WORKER_ID, startedAt, updatedAt: startedAt }
          await putRunIfNotTerminal(runs, runningRun)
          emitRunEvent(runId, { type: 'snapshot', run: runningRun, at: startedAt })
          const outcome = await runWebScript({
            script: script.source,
            baseUrl,
            variables,
            headless: script.headless,
            timeoutMs: typeof body.timeoutMs === 'number' ? body.timeoutMs : 60_000,
            runId,
            spawn: ctx.subprocess!.spawn.bind(ctx.subprocess),
            resolveExecutable: (command) => ctx.subprocess!.resolveExecutable(command),
            artifactsRoot: webArtifactRoot,
            allowlist: wsSec.allowlist,
            signal: controller.signal,
            traceMode: body.traceMode === 'on-failure' || body.traceMode === 'on-first-retry' ? body.traceMode : 'always',
            attempt: typeof body.attempt === 'number' && body.attempt >= 0 ? Math.floor(body.attempt) : 0,
            browser: targetBrowser,
          })
          const finishedAt = nowIso()
          const status = controller.signal.aborted ? 'canceled' : outcome.status
          const described = webOutcomeError(controller.signal.aborted ? null : outcome.error, webSecrets)
          const finalRun: Run = {
            ...stub,
            steps: outcome.steps.map((step, index) => {
              const stepError = webOutcomeError(step.error, webSecrets, 'Web 步骤执行失败，请查看失败证据与原始详情')
              return {
                index,
                nodeId: `N${index + 1}`,
                name: step.name,
                kind: 'web' as const,
                status: step.status,
                statusCode: null,
                ms: step.ms,
                assertions: [],
                extracted: {},
                error: stepError.error,
                errorDetail: stepError.errorDetail,
              }
            }),
            artifacts: outcome.artifacts,
            webAudit: makeWebAudit(script, outcome.networkAccessed === true),
            status,
            error: controller.signal.aborted ? '执行已取消' : described.error,
            errorDetail: described.errorDetail,
            startedAt,
            finishedAt,
            updatedAt: finishedAt,
          }
          const persisted = await putRunIfNotTerminal(runs, finalRun)
          await webscripts.put(script.id, { ...script, lastRunId: runId, updatedAt: finishedAt })
          await writeAudit('web.execute', script.id, webAuditDetail(script, persisted.status, persisted.webAudit?.networkAccessed, runId)).catch(() => undefined)
          await writeRunLog(webArtifactRoot, runId, persisted).catch(() => undefined)
          emitRunEvent(runId, { type: 'done', run: persisted, at: finishedAt })
        } catch (error) {
          const finishedAt = nowIso()
          const described = webOutcomeError(controller.signal.aborted ? null : error, webSecrets, 'Web 脚本执行异常')
          const failedRun: Run = {
            ...stub,
            webAudit: makeWebAudit(script, false),
            status: controller.signal.aborted ? 'canceled' : 'error',
            error: controller.signal.aborted ? '执行已取消' : described.error,
            errorDetail: described.errorDetail,
            heartbeatAt: finishedAt,
            workerId: RUN_WORKER_ID,
            startedAt,
            finishedAt,
            updatedAt: finishedAt,
          }
          const persisted = await putRunIfNotTerminal(runs, failedRun)
          await writeAudit('web.execute', script.id, webAuditDetail(script, persisted.status, false, runId)).catch(() => undefined)
          await writeRunLog(webArtifactRoot, runId, persisted).catch(() => undefined)
          emitRunEvent(runId, { type: 'done', run: persisted, at: finishedAt })
        } finally {
          stopHeartbeat()
          activeRuns.delete(runId)
        }
      })()
      return true
    }

    const runId = await nextEntityId(domain, DEFAULT_PROJECT_ID, 'run')
    const webArtifactRoot = await resolveArtifactPaths(activeProjectId)
      .then((paths) => paths.root)
      .catch(() => artifactsRoot())
    try {
      await probeWritableDir(webArtifactRoot)
    } catch (error) {
      throw new HttpError(422, toErrorMessage(error))
    }
    const startedAt = nowIso()
    await writeAudit('web.execute.start', script.id, webAuditDetail(script, 'running', undefined, runId)).catch(() => undefined)
    const outcome: WebOutcome = await runWebScript({
      script: script.source,
      baseUrl,
      variables,
      headless: script.headless,
      timeoutMs: typeof body.timeoutMs === 'number' ? body.timeoutMs : 60_000,
      runId,
      spawn: ctx.subprocess.spawn.bind(ctx.subprocess),
      resolveExecutable: (command) => ctx.subprocess!.resolveExecutable(command),
      artifactsRoot: webArtifactRoot,
      allowlist: wsSec.allowlist,
      traceMode: body.traceMode === 'on-failure' || body.traceMode === 'on-first-retry' ? body.traceMode : 'always',
      attempt: typeof body.attempt === 'number' && body.attempt >= 0 ? Math.floor(body.attempt) : 0,
      browser: targetBrowser,
    })
    const finishedAt = nowIso()
    const webAudit = makeWebAudit(script, outcome.networkAccessed === true)
    const described = webOutcomeError(outcome.error, webSecrets)
    const run: Run = {
      id: runId,
      projectId: activeProjectId,
      kind: 'web',
      artifactsDir: webArtifactRoot,
      interfaceId: null,
      environmentId,
      sourceCaseId: script.sourceCaseId ?? null,
      request: { method: 'GET', url: `web://${script.id}`, headers: {}, body: null },
      browser: targetBrowser,
      ...(isTrial ? { isTrialRun: true } : {}),
      response: null,
      assertions: [],
      extracted: {},
      steps: outcome.steps.map((step, index) => {
        const stepError = webOutcomeError(step.error, webSecrets, 'Web 步骤执行失败，请查看失败证据与原始详情')
        return {
          index,
          nodeId: `N${index + 1}`,
          name: step.name,
          kind: 'web' as const,
          status: step.status,
          statusCode: null,
          ms: step.ms,
          assertions: [],
          extracted: {},
          error: stepError.error,
          errorDetail: stepError.errorDetail,
        }
      }),
      artifacts: outcome.artifacts,
      webAudit,
      defectId: null,
      analysis: null,
      status: outcome.status,
      error: described.error,
      errorDetail: described.errorDetail,
      startedAt,
      finishedAt,
      createdAt: startedAt,
      updatedAt: finishedAt,
      createdBy: 'human',
    }
    await runs.put(runId, run)
    await webscripts.put(script.id, { ...script, lastRunId: runId, updatedAt: finishedAt })
    await writeAudit('web.execute', script.id, webAuditDetail(script, run.status, webAudit.networkAccessed, runId)).catch(() => undefined)
    if (!isTrial) await recomputeCasesForRun(rc.tableOf, run)
    await writeRunLog(webArtifactRoot, runId, { ...run, projectId: activeProjectId }).catch(() => undefined)
    send(res, 200, { ok: true, run, result: outcome })
    return true
  }

  /* ---------------- 批量生成 Web 自动化批次（#188） ---------------- */

  const batchesTable = tableOf<import('../../shared/entities.js').AutomationBatch>('automationbatches')

  if (method === 'GET' && path === '/tp/api/automation-batches') {
    const allBatches = (await collect(batchesTable)).sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    const allScripts = await collect(webscripts)
    const allCases = await collect(tableOf<import('../../shared/entities.js').TestCase>('cases'))
    const caseById = new Map(allCases.map((c) => [c.id, c]))
    const scriptById = new Map(allScripts.map((s) => [s.id, s]))
    const items = allBatches.map((batch) => {
      const entries = batch.caseIds.map((cid) => {
        const tc = caseById.get(cid)
        const linkedScript = tc?.webScriptId ? scriptById.get(tc.webScriptId) : undefined
        const isGenerated = Boolean(
          linkedScript && (linkedScript.batchId === batch.id || linkedScript.createdAt >= batch.createdAt),
        )
        const state: 'generated' | 'pending' | 'unlinked' = isGenerated
          ? 'generated'
          : batch.status === 'finished'
            ? 'unlinked'
            : 'pending'
        return {
          caseId: cid,
          title: tc?.title ?? cid,
          webScriptId: isGenerated ? linkedScript!.id : null,
          state,
        }
      })
      const counts = {
        total: entries.length,
        generated: entries.filter((e) => e.state === 'generated').length,
        pending: entries.filter((e) => e.state === 'pending').length,
        unlinked: entries.filter((e) => e.state === 'unlinked').length,
      }
      return { ...batch, entries, counts }
    })
    send(res, 200, { ok: true, items })
    return true
  }

  if (method === 'POST' && path === '/tp/api/automation-batches') {
    const raw = (await readJson(req)) as Record<string, unknown>
    const name = typeof raw?.name === 'string' && raw.name.trim() ? raw.name.trim().slice(0, 120) : ''
    const docId = typeof raw?.docId === 'string' && /^DOC-\d{3,}$/.test(raw.docId) ? raw.docId : null
    const rawIds = Array.isArray(raw?.caseIds) ? raw.caseIds.filter((x): x is string => typeof x === 'string' && /^CASE-\d{3,}$/.test(x)) : []
    const caseIds = Array.from(new Set(rawIds))
    if (!name || caseIds.length === 0) throw new HttpError(422, '缺少批次名称或目标用例列表 caseIds')
    const casesTable = tableOf<import('../../shared/entities.js').TestCase>('cases')
    for (const cid of caseIds) {
      if (!(await casesTable.get(cid))) throw new HttpError(404, `用例不存在：${cid}`)
    }
    const id = await nextEntityId(domain, DEFAULT_PROJECT_ID, 'abatch')
    const at = nowIso()
    const item: import('../../shared/entities.js').AutomationBatch = {
      id,
      projectId: activeProjectId,
      name,
      docId,
      caseIds,
      status: 'active',
      createdAt: at,
      updatedAt: at,
      createdBy: createdByOf(req),
    }
    await batchesTable.put(id, item)
    send(res, 201, { ok: true, item })
    return true
  }

  if (method === 'POST' && /^\/tp\/api\/automation-batches\/[^/]+\/finish$/.test(path)) {
    const id = decodeURIComponent(path.slice('/tp/api/automation-batches/'.length, -'/finish'.length))
    const existing = await batchesTable.get(id)
    if (!existing) throw new HttpError(404, `批次不存在：${id}`)
    const updated = { ...existing, status: 'finished' as const, updatedAt: nowIso() }
    await batchesTable.put(id, updated)
    send(res, 200, { ok: true, item: updated })
    return true
  }

  if (method === 'POST' && path === '/tp/api/webscripts/codegen') {
    const raw = (await readJson(req)) as { url?: unknown; environmentId?: unknown; timeoutMs?: unknown }
    const envId = typeof raw.environmentId === 'string' && raw.environmentId.trim() ? raw.environmentId.trim() : undefined
    let envBaseUrl: string | undefined
    if (envId) {
      const env = await environments.get(envId)
      if (!env) throw new HttpError(404, `测试环境不存在：${envId}`)
      envBaseUrl = env.baseUrl
    }
    const targetUrl = (typeof raw.url === 'string' ? raw.url.trim() : '') || envBaseUrl || ''
    if (!targetUrl || !/^https?:\/\//i.test(targetUrl)) {
      throw new HttpError(422, '请填写以 http:// 或 https:// 开头的合法录制地址')
    }
    const wsSec = await getWorkspaceSecurityConfig(domain, activeProjectId)
    const urlCheck = await checkTargetUrlStrict(targetUrl, wsSec.allowlist)
    if (!urlCheck.ok) {
      throw new HttpError(422, urlCheck.message, urlCheck.allowlistBlocked ? 'ALLOWLIST_BLOCKED' : undefined)
    }
    if (!ctx.subprocess) throw new HttpError(503, '当前宿主未提供 subprocess 服务，无法启动 Playwright 录制器')
    const nodeExe = await ctx.subprocess.resolveExecutable('node')
    const outcome = await runWebCodegen(ctx.subprocess.spawn.bind(ctx.subprocess), nodeExe, {
      url: targetUrl,
      baseUrl: envBaseUrl,
      timeoutMs: typeof raw.timeoutMs === 'number' ? raw.timeoutMs : undefined,
    })
    if (!outcome.ok) {
      throw new HttpError(500, outcome.error ?? '启动 Playwright 录制器失败')
    }
    send(res, 200, {
      ok: true,
      url: targetUrl,
      source: outcome.source,
      rawSource: outcome.rawSource,
      empty: outcome.empty,
    })
    return true
  }

  const resolveRunScreenshotFile = async (runId: string, artifactPath: string): Promise<{ artRoot: string; file: string }> => {
    if (!/^[A-Za-z0-9_-]{1,80}$/.test(runId)) throw new HttpError(422, 'runId 格式不合法')
    const { root: artRoot } = await resolveArtifactPaths(activeProjectId)
    const runDir = resolvePath(artRoot, 'runs', runId)
    const file = resolvePath(runDir, artifactPath)
    if (!file.startsWith(runDir + sep) || !existsSync(file)) {
      throw new HttpError(404, `运行截图产物不存在：${runId}/${artifactPath}`)
    }
    return { artRoot, file }
  }

  {
    const baselineMatch = /^\/tp\/api\/webscripts\/([^/]+)\/baseline$/.exec(path)
    if (baselineMatch) {
      const scriptId = decodeURIComponent(baselineMatch[1])
      const script = await webscripts.get(scriptId)
      if (!script) throw new HttpError(404, `Web 脚本不存在：${scriptId}`)
      const { root: artRoot } = await resolveArtifactPaths(activeProjectId)
      const baseDir = join(artRoot, 'baselines', scriptId)
      if (method === 'GET') {
        const items = existsSync(baseDir)
          ? (await readdir(baseDir)).filter((f) => f.endsWith('.png')).sort()
          : []
        send(res, 200, { ok: true, scriptId, items })
        return true
      }
      if (method === 'POST') {
        const raw = (await readJson(req)) as { runId?: unknown; artifactPath?: unknown }
        const runId = typeof raw.runId === 'string' ? raw.runId.trim() : ''
        const artifactPath = typeof raw.artifactPath === 'string' ? raw.artifactPath.trim() : ''
        if (!runId || !artifactPath) throw new HttpError(422, '需要提供 runId 与 artifactPath')
        const { file } = await resolveRunScreenshotFile(runId, artifactPath)
        const name = basename(artifactPath)
        if (!name.toLowerCase().endsWith('.png')) throw new HttpError(422, '仅支持 PNG 截图作为视觉基线')
        await mkdir(baseDir, { recursive: true })
        await copyFile(file, join(baseDir, name))
        await writeAudit('web.baseline.set', scriptId, `runId=${runId} file=${name}`)
        send(res, 200, { ok: true, scriptId, name })
        return true
      }
    }
  }

  {
    const diffMatch = /^\/tp\/api\/webscripts\/([^/]+)\/visual-diff$/.exec(path)
    if (diffMatch && method === 'POST') {
      const scriptId = decodeURIComponent(diffMatch[1])
      const script = await webscripts.get(scriptId)
      if (!script) throw new HttpError(404, `Web 脚本不存在：${scriptId}`)
      const raw = (await readJson(req)) as { runId?: unknown; artifactPath?: unknown; thresholdPercent?: unknown }
      const runId = typeof raw.runId === 'string' ? raw.runId.trim() : ''
      const artifactPath = typeof raw.artifactPath === 'string' ? raw.artifactPath.trim() : ''
      const thresholdPercent = typeof raw.thresholdPercent === 'number' && raw.thresholdPercent >= 0 && raw.thresholdPercent <= 100
        ? raw.thresholdPercent
        : 0.1
      if (!runId || !artifactPath) throw new HttpError(422, '需要提供 runId 与 artifactPath')
      const { artRoot, file } = await resolveRunScreenshotFile(runId, artifactPath)
      const name = basename(artifactPath)
      const baselineFile = join(artRoot, 'baselines', scriptId, name)
      if (!existsSync(baselineFile)) {
        throw new HttpError(404, `该脚本尚未为「${name}」设置视觉基线，请先在通过的运行中点击「设为视觉基线」`)
      }
      const [baseBuf, actualBuf] = await Promise.all([readFile(baselineFile), readFile(file)])
      const diff = diffPngBuffers(baseBuf, actualBuf, { thresholdPercent })
      const diffRelPath = `screenshots/diff-${name}`
      const diffOutFile = join(artRoot, 'runs', runId, diffRelPath)
      await mkdir(join(artRoot, 'runs', runId, 'screenshots'), { recursive: true })
      await writeFile(diffOutFile, diff.diffPng)
      send(res, 200, {
        ok: true,
        scriptId,
        runId,
        name,
        matched: diff.matched,
        sizeMismatch: diff.sizeMismatch,
        width: diff.width,
        height: diff.height,
        baselineWidth: diff.baselineWidth,
        baselineHeight: diff.baselineHeight,
        diffPixels: diff.diffPixels,
        totalPixels: diff.totalPixels,
        diffPercent: diff.diffPercent,
        thresholdPercent: diff.thresholdPercent,
        diffArtifactPath: diffRelPath,
      })
      return true
    }
  }

  if (method === 'POST' && path === '/tp/api/webscripts/explore') {
    const raw = (await readJson(req)) as { url?: unknown; environmentId?: unknown; maxSteps?: unknown }
    const envId = typeof raw.environmentId === 'string' && raw.environmentId.trim() ? raw.environmentId.trim() : undefined
    let envBaseUrl: string | undefined
    if (envId) {
      const env = await environments.get(envId)
      if (!env) throw new HttpError(404, `测试环境不存在：${envId}`)
      envBaseUrl = env.baseUrl
    }
    const targetUrl = (typeof raw.url === 'string' ? raw.url.trim() : '') || envBaseUrl || ''
    if (!targetUrl || !/^https?:\/\//i.test(targetUrl)) {
      throw new HttpError(422, '请填写以 http:// 或 https:// 开头的合法巡检地址')
    }
    const wsSec = await getWorkspaceSecurityConfig(domain, activeProjectId)
    const urlCheck = await checkTargetUrlStrict(targetUrl, wsSec.allowlist)
    if (!urlCheck.ok) {
      throw new HttpError(422, urlCheck.message, urlCheck.allowlistBlocked ? 'ALLOWLIST_BLOCKED' : undefined)
    }
    if (!ctx.subprocess) throw new HttpError(503, '当前宿主未提供 subprocess 服务，无法启动受控巡检')
    const maxSteps = typeof raw.maxSteps === 'number' && Number.isFinite(raw.maxSteps)
      ? Math.min(Math.max(Math.round(raw.maxSteps), 1), 20)
      : 10
    const runId = await nextEntityId(domain, DEFAULT_PROJECT_ID, 'run')
    const startedAt = nowIso()
    const { root: artRoot } = await resolveArtifactPaths(activeProjectId)
    const outcome = await runWebScript({
      runId,
      script: buildControlledExploreScript(maxSteps),
      baseUrl: targetUrl,
      variables: {},
      headless: true,
      timeoutMs: 90_000,
      spawn: ctx.subprocess.spawn.bind(ctx.subprocess),
      resolveExecutable: (command) => ctx.subprocess!.resolveExecutable(command),
      artifactsRoot: artRoot,
      allowlist: wsSec.allowlist,
    })
    const finishedAt = nowIso()
    const run: Run = {
      id: runId,
      projectId: activeProjectId,
      kind: 'web',
      artifactsDir: artRoot,
      status: outcome.status === 'passed' ? 'passed' : outcome.status === 'failed' ? 'failed' : 'error',
      interfaceId: null,
      environmentId: envId ?? null,
      sourceCaseId: null,
      request: { method: 'GET', url: targetUrl, headers: {}, body: null },
      response: null,
      assertions: [],
      extracted: {},
      steps: outcome.steps.map((s, idx) => ({
        index: idx,
        nodeId: `N${idx + 1}`,
        name: s.name,
        kind: 'web' as const,
        status: s.status === 'passed' ? 'passed' : 'failed',
        statusCode: null,
        ms: s.ms,
        assertions: [],
        extracted: {},
        error: s.error,
        errorDetail: null,
      })),
      artifacts: outcome.artifacts,
      defectId: null,
      analysis: null,
      error: outcome.error,
      errorDetail: null,
      startedAt,
      finishedAt,
      createdAt: startedAt,
      updatedAt: finishedAt,
      createdBy: createdByOf(req),
    }
    await runs.put(runId, run)
    await writeAudit('web.explore', runId, `url=${targetUrl} maxSteps=${maxSteps} status=${run.status}`)
    send(res, 200, { ok: true, run, url: targetUrl, maxSteps })
    return true
  }

  return false
}
