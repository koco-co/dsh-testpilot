/** A22：AI 失败分析/真实自愈复跑/生效与回退服务（接口与节点流场景）。 */
import {
  type Environment,
  type ExperienceRecord,
  type Interface,
  type Run,
  type Scenario,
  type SelfHealProposal,
  type WebScript,
} from '../../../shared/entities.js'
import {
  checkTargetUrlStrict,
  DEFAULT_PROJECT_ID,
  getGlobalSecurityLimits,
  getWorkspaceSecurityConfig,
  HttpError,
  nextVersion,
  nowIso,
  readJson,
  send,
} from '../../core/http.js'
import { artifactsRoot, runWebScript } from '../../web.js'
import { collect, nextEntityId } from '../../core/storage.js'
import { sanitizeRun } from '../../redact.js'
import { analysisFromSelfHealProposal, applyInterfacePatch, applyScenarioStepPatches } from '../../core/self-heal.js'
import type { RouteContext } from '../../core/route-context.js'
import { toErrorMessage } from '../../../shared/utils.js'

function clip(value: string | null | undefined, max: number): string | undefined {
  if (value === null || value === undefined) return undefined
  return value.length > max ? value.slice(0, max) : value
}

function scenarioIdOfRun(run: Run): string | null {
  return /^scenario:\/\/([^/?#]+)/.exec(run.request?.url ?? '')?.[1] ?? null
}

function failureReasonOfRun(run: Run): string {
  const failedStep = run.steps.find((step) => step.status === 'failed' || step.status === 'error')
  const failedAssertion = [...run.assertions, ...run.steps.flatMap((step) => step.assertions)].find((item) => !item.ok)
  if (failedAssertion) {
    return `${failedAssertion.message || failedAssertion.type}（期望 ${String(failedAssertion.expected ?? '—')}，实际 ${String(failedAssertion.actual ?? '—')}）`
  }
  return (
    failedStep?.error ??
    failedStep?.errorDetail ??
    run.error ??
    run.errorDetail ??
    `运行状态 ${run.status}，未提供详细错误`
  )
}

/** 将失败原因标记为 blocked（不编造验证运行）；保留 AI 给出的分类、摘要和证据。 */
async function saveBlocked(
  rc: RouteContext,
  run: Run,
  input: {
    attempt: number
    at: string
    proposal?: SelfHealProposal
    model?: string
    reason: string
    errorCode?: string
  },
): Promise<Record<string, unknown>> {
  const { runs } = rc.tables
  const proposal = input.proposal
  const merged: Run = {
    ...run,
    ...(proposal
      ? {
          analysis: {
            ...analysisFromSelfHealProposal(proposal, input.model ?? 'unknown', input.at),
            ...(input.errorCode ? { summary: `${proposal.summary || ''}`.trim() || proposal.summary } : {}),
          },
          selfHealClassification: proposal.classification,
          selfHealModel: clip(input.model, 200),
          selfHealSummary: clip(proposal.summary, 2000),
          selfHealPatchDescription: clip(proposal.patchDescription, 1000),
          selfHealStepPatches: proposal.stepPatches.slice(0, 30),
          ...(proposal.interfacePatch ? { selfHealInterfacePatch: proposal.interfacePatch } : {}),
        }
      : {}),
    selfHealAttempts: input.attempt,
    selfHealStatus: 'blocked',
    ...(proposal ? { selfHealClassification: proposal.classification } : {}),
    selfHealReason: clip(input.reason, 2000),
    selfHealLastVerifyRunId: null,
    updatedAt: input.at,
  }
  await runs.put(run.id, merged)
  await rc.services.writeAudit(
    'run.self_heal',
    run.id,
    `AI 自愈核查受阻（第 ${input.attempt} 次）：${clip(input.reason, 300) ?? ''}`,
  )
  return {
    ok: true,
    attempt: input.attempt,
    maxRetries: (await getGlobalSecurityLimits(rc.domain)).selfHealMaxRetries,
    status: 'blocked',
    classification: proposal?.classification ?? 'blocked',
    model: input.model ?? null,
    summary: proposal?.summary ?? null,
    reason: input.reason,
    patchDescription: proposal?.patchDescription ?? null,
    verifyRun: null,
    sourceRun: sanitizeRun(merged),
    ...(input.errorCode ? { code: input.errorCode } : {}),
  }
}

/**
 * POST /tp/api/runs/:id/self-heal —— 接口/节点流场景：AI 分析后仅生成候选补丁，真实执行复跑并记录实际状态。
 * Web/App 保留既有文本补丁自愈流程。
 */
export async function handleRunSelfHeal(rc: RouteContext, id: string): Promise<unknown> {
  const { res, tables } = rc
  const run = await tables.runs.get(id)
  if (!run) throw new HttpError(404, `运行记录不存在：${id}`)
  if (run.triageConclusion && run.triageConclusion !== 'script_or_contract') {
    throw new HttpError(422, '仅归因为「脚本或契约变化」的失败运行才允许发起自愈')
  }
  const limits = await getGlobalSecurityLimits(rc.domain)
  const nextAttempt = (run.selfHealAttempts ?? 0) + 1
  if (nextAttempt > limits.selfHealMaxRetries) {
    throw new HttpError(
      422,
      `已达到单次故障自愈上限（${limits.selfHealMaxRetries} 次），已丢弃失败副本，请转人工排查`,
      'SELF_HEAL_LIMIT_REACHED',
    )
  }
  const scenarioId = run.kind === 'scenario' ? scenarioIdOfRun(run) : null
  const isScenario = run.kind === 'scenario' && Boolean(scenarioId)
  const isInterface = (run.kind === 'interface' || run.kind === 'debug') && Boolean(run.interfaceId)
  const isApiTarget = isScenario || isInterface
  if (!isApiTarget) {
    const body = (await readJson(rc.req).catch(() => ({}))) as {
      patchedSource?: string
      healInput?: import('../../../shared/self-heal-engine.js').SelfHealInput
    }
    let healResult: import('../../../shared/self-heal-engine.js').SelfHealResult | null = null
    if (body?.healInput && typeof body.healInput === 'object') {
      const { healFailureCandidate } = await import('../../../shared/self-heal-engine.js')
      healResult = healFailureCandidate(body.healInput)
    }
    const at = nowIso()
    const webId = /^web:\/\/([^/?#]+)/.exec(run.request?.url ?? '')?.[1] ?? null
    if (!webId) {
      const blocked = await saveBlocked(rc, run, {
        attempt: nextAttempt,
        at,
        reason: '非接口运行（如 APP/未知类型）须经对应真实执行器复跑验证，未执行不得标为通过',
      })
      sendResult(res, blocked)
      return blocked
    }
    const ws = await rc.tableOf<WebScript>('webscripts').get(webId)
    if (!ws) {
      const blocked = await saveBlocked(rc, run, {
        attempt: nextAttempt,
        at,
        reason: `关联 Web 脚本不存在或已删除：${webId}，未执行复跑不得标为通过`,
      })
      sendResult(res, blocked)
      return blocked
    }
    if (!rc.ctx.subprocess) {
      const blocked = await saveBlocked(rc, run, {
        attempt: nextAttempt,
        at,
        reason: '当前宿主未提供 subprocess 服务，无法真实复跑 Web 脚本（未执行不得标为通过）',
      })
      sendResult(res, blocked)
      return blocked
    }
    let baseUrl = ''
    if (run.environmentId) {
      const rawEnv = await tables.environments.get(run.environmentId)
      if (rawEnv?.baseUrl) baseUrl = rawEnv.baseUrl
    }
    if (!baseUrl) {
      const allEnvs = await collect(tables.environments)
      const picked =
        allEnvs.find((e) => e.scope === 'web' && e.isDefault)?.baseUrl ??
        allEnvs.find((e) => e.isDefault)?.baseUrl ??
        allEnvs.find((e) => Boolean(e.baseUrl))?.baseUrl ??
        ''
      baseUrl = picked
    }
    if (!baseUrl) {
      const blocked = await saveBlocked(rc, run, {
        attempt: nextAttempt,
        at,
        reason: '未配置 Web 复跑环境 baseUrl，无法真实复跑验证（未执行不得标为通过）',
      })
      sendResult(res, blocked)
      return blocked
    }
    const wsSec = await getWorkspaceSecurityConfig(rc.domain, rc.activeProjectId)
    const urlCheck = await checkTargetUrlStrict(baseUrl, wsSec.allowlist)
    if (!urlCheck.ok) {
      const blocked = await saveBlocked(rc, run, {
        attempt: nextAttempt,
        at,
        reason: `目标地址未通过安全校验（${urlCheck.message}），未执行复跑不得标为通过`,
      })
      sendResult(res, blocked)
      return blocked
    }
    const patchedSource =
      typeof body?.patchedSource === 'string' && body.patchedSource.trim().length > 0
        ? body.patchedSource
        : (healResult?.patchedSource ?? ws.source)
    const verifyRunId = await nextEntityId(rc.domain, rc.activeProjectId ?? DEFAULT_PROJECT_ID, 'run')
    const webArtifactRoot = await rc.services
      .resolveArtifactPaths(rc.activeProjectId)
      .then((paths) => paths.root)
      .catch(() => artifactsRoot())
    const startedAt = nowIso()
    const outcome = await runWebScript({
      script: patchedSource,
      baseUrl,
      variables: {},
      headless: ws.headless,
      timeoutMs: 60_000,
      runId: verifyRunId,
      spawn: rc.ctx.subprocess.spawn.bind(rc.ctx.subprocess),
      resolveExecutable: (command) => rc.ctx.subprocess!.resolveExecutable(command),
      artifactsRoot: webArtifactRoot,
      allowlist: wsSec.allowlist,
      browser: ws.browser ?? 'chromium',
    })
    const finishedAt = nowIso()
    const actualStatus: Run['status'] = outcome.status
    const verifyRun: Run = {
      ...run,
      id: verifyRunId,
      kind: 'web',
      status: actualStatus,
      error: outcome.error ?? null,
      steps: outcome.steps.map((step, index) => ({
        index,
        nodeId: `N${index + 1}`,
        name: step.name,
        kind: 'web' as const,
        status: step.status,
        statusCode: null,
        ms: step.ms,
        assertions: [],
        extracted: {},
        error: step.error ?? null,
      })),
      artifacts: outcome.artifacts,
      isTrialRun: true,
      selfHealCopyOf: id,
      selfHealAttempt: nextAttempt,
      selfHealStatus: actualStatus === 'passed' ? 'passed' : 'failed',
      selfHealPatchedSource: patchedSource,
      ...(healResult ? { selfHealDiagnosis: healResult } : {}),
      startedAt,
      finishedAt,
      createdAt: finishedAt,
      updatedAt: finishedAt,
    }
    await tables.runs.put(verifyRunId, verifyRun)
    const sourceRun = {
      ...run,
      selfHealAttempts: nextAttempt,
      selfHealStatus: actualStatus === 'passed' ? ('passed' as const) : ('failed' as const),
      selfHealLastVerifyRunId: verifyRunId,
      updatedAt: finishedAt,
    }
    await tables.runs.put(id, sourceRun)
    const payload = {
      ok: true,
      attempt: nextAttempt,
      maxRetries: limits.selfHealMaxRetries,
      status: actualStatus,
      verifyRun,
    }
    send(res, 201, {
      ...payload,
      ...(healResult ? { healResult } : {}),
    })
    return payload
  }

  if (run.status !== 'failed' && run.status !== 'error') {
    throw new HttpError(422, '仅失败或错误的运行可以发起 AI 自愈核查')
  }
  const scenario = isScenario ? ((await tables.scenarios.get(scenarioId as string)) ?? null) : null
  const iface = isInterface && run.interfaceId ? ((await tables.interfaces.get(run.interfaceId)) ?? null) : null
  const at = nowIso()
  if (isScenario && !scenario) {
    const blocked = await saveBlocked(rc, run, {
      attempt: nextAttempt,
      at,
      reason: `关联场景不存在或已删除：${scenarioId ?? 'unknown'}`,
    })
    sendResult(res, blocked)
    return blocked
  }
  if (isInterface && !iface) {
    const blocked = await saveBlocked(rc, run, {
      attempt: nextAttempt,
      at,
      reason: `关联接口不存在或已删除：${run.interfaceId ?? 'unknown'}`,
    })
    sendResult(res, blocked)
    return blocked
  }

  let proposal: SelfHealProposal
  let model: string
  try {
    const result = await rc.services.proposeSelfHeal({
      target: isScenario ? 'scenario' : 'interface',
      run,
      ...(scenario ? { scenario } : {}),
      ...(iface ? { iface } : {}),
    })
    proposal = result.proposal
    model = result.model
  } catch (error) {
    const reason = `AI 自愈分析失败：${toErrorMessage(error)}`
    const blocked = await saveBlocked(rc, run, {
      attempt: nextAttempt,
      at: nowIso(),
      reason,
      errorCode: 'SELF_HEAL_AI_FAILED',
    })
    sendResult(res, blocked)
    return blocked
  }

  if (!proposal.fixable || proposal.classification !== 'script_or_contract') {
    const reason =
      proposal.blockedReason ||
      (proposal.classification === 'real_defect'
        ? 'AI 判断为被测接口真实缺陷，不应修改断言或脚本'
        : proposal.classification === 'env_or_flaky'
          ? 'AI 判断为环境/数据/偶发问题，不应修改断言或脚本'
          : proposal.classification === 'script_or_contract'
            ? 'AI 未给出可执行的修复方案'
            : '证据不足或被受阻，未修改断言或脚本')
    const blocked = await saveBlocked(rc, run, {
      attempt: nextAttempt,
      at: nowIso(),
      proposal,
      model,
      reason,
    })
    sendResult(res, blocked)
    return blocked
  }

  let patchedScenario: Scenario | undefined
  let patchedInterface: Interface | undefined
  let changes: string[] = []
  try {
    if (isScenario && scenario) {
      const applied = applyScenarioStepPatches(scenario, proposal.stepPatches)
      patchedScenario = applied.patched
      changes = applied.changes
    } else if (iface) {
      const applied = applyInterfacePatch(iface, proposal.interfacePatch ?? {})
      patchedInterface = applied.patched
      changes = applied.changes
    }
  } catch (error) {
    const reason = `AI 修复方案未通过安全校验：${toErrorMessage(error)}`
    const blocked = await saveBlocked(rc, run, {
      attempt: nextAttempt,
      at: nowIso(),
      proposal,
      model,
      reason,
    })
    sendResult(res, blocked)
    return blocked
  }

  if (!run.environmentId) {
    const blocked = await saveBlocked(rc, run, {
      attempt: nextAttempt,
      at: nowIso(),
      proposal,
      model,
      reason: '未绑定测试环境，无法真实复跑验证',
    })
    sendResult(res, blocked)
    return blocked
  }
  const rawEnv = await tables.environments.get(run.environmentId)
  if (!rawEnv) {
    const blocked = await saveBlocked(rc, run, {
      attempt: nextAttempt,
      at: nowIso(),
      proposal,
      model,
      reason: `测试环境不存在：${run.environmentId}`,
    })
    sendResult(res, blocked)
    return blocked
  }
  let resolvedEnv: Environment
  try {
    resolvedEnv = await rc.services.resolveEnvironment(rawEnv)
  } catch (error) {
    const blocked = await saveBlocked(rc, run, {
      attempt: nextAttempt,
      at: nowIso(),
      proposal,
      model,
      reason: `测试环境密钥或配置不可用：${toErrorMessage(error)}`,
    })
    sendResult(res, blocked)
    return blocked
  }

  let executedRun: Run | null = null
  try {
    if (isScenario && patchedScenario) {
      const executed = await rc.services.executeScenarioAndRecord(
        patchedScenario,
        resolvedEnv,
        {
          ...(run.dataRow ? { dataRow: run.dataRow } : {}),
          ...(run.sourceCaseId ? { sourceCaseId: run.sourceCaseId } : {}),
        },
        rc.activeProjectId,
      )
      executedRun = executed.run
    } else if (patchedInterface) {
      const executed = await rc.services.runInterfaceAttempt({
        iface: patchedInterface,
        env: resolvedEnv,
        ...(run.dataRow ? { dataRow: run.dataRow } : {}),
        ...(run.sourceCaseId ? { sourceCaseId: run.sourceCaseId } : {}),
      })
      executedRun = executed.run
    }
  } catch (error) {
    const blocked = await saveBlocked(rc, run, {
      attempt: nextAttempt,
      at: nowIso(),
      proposal,
      model,
      reason: `真实复跑执行异常，未生成验证结果：${toErrorMessage(error)}`,
    })
    sendResult(res, blocked)
    return blocked
  }

  if (!executedRun) {
    const blocked = await saveBlocked(rc, run, {
      attempt: nextAttempt,
      at: nowIso(),
      proposal,
      model,
      reason: '真实复跑未产生运行记录',
    })
    sendResult(res, blocked)
    return blocked
  }

  const finishedAt = nowIso()
  const verifyStatus: 'passed' | 'failed' = executedRun.status === 'passed' ? 'passed' : 'failed'
  const verifyReason =
    verifyStatus === 'passed'
      ? undefined
      : `真实复跑仍失败（验证运行 ${executedRun.id}）：${failureReasonOfRun(executedRun)}`
  const proposalFields = {
    selfHealClassification: proposal.classification,
    selfHealModel: clip(model, 200),
    selfHealSummary: clip(proposal.summary, 2000),
    selfHealPatchDescription: clip(proposal.patchDescription, 1000),
    selfHealStepPatches: proposal.stepPatches.slice(0, 30),
    ...(proposal.interfacePatch ? { selfHealInterfacePatch: proposal.interfacePatch } : {}),
  }
  const verifyRun: Run = {
    ...executedRun,
    isTrialRun: true,
    selfHealCopyOf: id,
    selfHealAttempt: nextAttempt,
    selfHealStatus: verifyStatus,
    selfHealClassification: proposal.classification,
    selfHealModel: clip(model, 200),
    selfHealSummary: clip(proposal.summary, 2000),
    selfHealPatchDescription: clip(proposal.patchDescription, 1000),
    selfHealStepPatches: proposal.stepPatches.slice(0, 30),
    ...(proposal.interfacePatch ? { selfHealInterfacePatch: proposal.interfacePatch } : {}),
    ...(patchedScenario ? { selfHealPatchedScenario: patchedScenario } : {}),
    ...(patchedInterface && proposal.interfacePatch
      ? { selfHealPatchedInterface: { assetId: patchedInterface.id, patch: proposal.interfacePatch } }
      : {}),
    ...(verifyReason ? { selfHealReason: clip(verifyReason, 2000) } : {}),
    updatedAt: finishedAt,
  }
  await tables.runs.put(executedRun.id, verifyRun)
  const sourceRun: Run = {
    ...run,
    ...proposalFields,
    analysis: analysisFromSelfHealProposal(proposal, model, finishedAt),
    selfHealAttempts: nextAttempt,
    selfHealStatus: verifyStatus,
    ...(verifyReason ? { selfHealReason: clip(verifyReason, 2000) } : { selfHealReason: undefined }),
    selfHealLastVerifyRunId: verifyRun.id,
    updatedAt: finishedAt,
  }
  await tables.runs.put(id, sourceRun)
  await rc.services.writeAudit(
    'run.self_heal',
    id,
    `AI 自愈真实复跑 ${verifyStatus}（第 ${nextAttempt} 次，验证运行 ${verifyRun.id}）`,
  )
  const payload = {
    ok: true,
    attempt: nextAttempt,
    maxRetries: limits.selfHealMaxRetries,
    status: verifyStatus,
    classification: proposal.classification,
    model,
    summary: proposal.summary,
    reason: verifyReason ?? null,
    patchDescription: proposal.patchDescription,
    changes,
    verifyRun: sanitizeRun(verifyRun),
    sourceRun: sanitizeRun(sourceRun),
  }
  sendResult(res, payload)
  return payload
}

function sendResult(res: RouteContext['res'], payload: unknown): void {
  send(res, 200, payload)
}

/** POST /tp/api/runs/:id/self-heal/apply —— L3 人工确认将真实复跑通过的候选补丁写入资产。 */
export async function handleRunSelfHealApply(rc: RouteContext, verifyRunId: string): Promise<unknown> {
  const { tables } = rc
  const verifyRun = await tables.runs.get(verifyRunId)
  if (!verifyRun) throw new HttpError(404, `自愈验证运行不存在：${verifyRunId}`)
  const at = nowIso()
  if (!verifyRun.isTrialRun || !verifyRun.selfHealCopyOf) {
    throw new HttpError(422, '仅真实复跑生成的 AI 自愈验证运行可以确认生效')
  }
  if (verifyRun.status !== 'passed') {
    throw new HttpError(422, `真实验证运行状态为 ${verifyRun.status}，未通过复跑，不能生效`)
  }
  if (verifyRun.selfHealStatus && verifyRun.selfHealStatus !== 'passed') {
    throw new HttpError(422, 'AI 自愈验证状态不是通过，不能生效')
  }
  if (verifyRun.selfHealVerified) throw new HttpError(409, `自愈验证 ${verifyRunId} 已确认生效`)
  let prevSnapshot: NonNullable<Run['selfHealPrevSnapshot']> | null = null
  let appliedAssetId: string | null = null

  if (verifyRun.selfHealPatchedScenario) {
    const scenarioId = verifyRun.selfHealCopyOf
      ? scenarioIdOfRun((await tables.runs.get(verifyRun.selfHealCopyOf)) ?? verifyRun)
      : scenarioIdOfRun(verifyRun)
    const current = scenarioId ? await tables.scenarios.get(scenarioId) : null
    if (!current) throw new HttpError(404, '待生效的场景已不存在，无法应用自愈修复')
    prevSnapshot = {
      assetKind: 'scenario',
      assetId: current.id,
      previousVersion: current.version ?? 1,
      previousUpdatedAt: current.updatedAt,
      previousScenario: current,
    }
    const nextScenario: Scenario = {
      ...verifyRun.selfHealPatchedScenario,
      id: current.id,
      projectId: current.projectId,
      createdAt: current.createdAt,
      createdBy: current.createdBy,
      updatedAt: at,
      version: nextVersion(current),
    }
    await tables.scenarios.put(current.id, nextScenario)
    appliedAssetId = current.id
  } else if (verifyRun.selfHealPatchedInterface) {
    const assetId = verifyRun.selfHealPatchedInterface.assetId
    const current = await tables.interfaces.get(assetId)
    if (!current) throw new HttpError(404, '待生效的接口已不存在，无法应用自愈修复')
    prevSnapshot = {
      assetKind: 'interface',
      assetId: current.id,
      previousVersion: current.version ?? 1,
      previousUpdatedAt: current.updatedAt,
      previousInterface: current,
    }
    const nextInterface: Interface = {
      ...(verifyRun.selfHealPatchedInterface.patch
        ? applyInterfacePatch(current, verifyRun.selfHealPatchedInterface.patch).patched
        : current),
      id: current.id,
      projectId: current.projectId,
      createdAt: current.createdAt,
      createdBy: current.createdBy,
      updatedAt: at,
      version: nextVersion(current),
    }
    await tables.interfaces.put(current.id, nextInterface)
    appliedAssetId = current.id
  } else {
    // 旧版 Web/App 文本补丁自愈。
    const webIdMatch = /^web:\/\/([^/?#]+)/.exec(verifyRun.request?.url ?? '')
    const appId = verifyRun.app?.scriptId ?? /^app:\/\/([^/?#]+)/.exec(verifyRun.request?.url ?? '')?.[1] ?? null
    if (webIdMatch?.[1]) {
      const wsTable = rc.tableOf<import('../../../shared/entities.js').WebScript>('webscripts')
      const ws = await wsTable.get(webIdMatch[1])
      if (ws) {
        prevSnapshot = {
          assetKind: 'web',
          assetId: ws.id,
          previousVersion: ws.version ?? 1,
          previousSource: ws.source,
          previousUpdatedAt: ws.updatedAt,
        }
        if (verifyRun.selfHealPatchedSource) {
          await wsTable.put(ws.id, {
            ...ws,
            source: verifyRun.selfHealPatchedSource,
            updatedAt: at,
            version: nextVersion(ws),
          })
          appliedAssetId = ws.id
        }
      }
    } else if (appId) {
      const asTable = rc.tableOf<import('../../../shared/entities.js').AppScript>('appscripts')
      const as = await asTable.get(appId)
      if (as) {
        prevSnapshot = {
          assetKind: 'app',
          assetId: as.id,
          previousVersion: (as as { version?: number }).version ?? 1,
          previousSource: as.source,
          previousUpdatedAt: as.meta?.updatedAt ?? at,
        }
        if (verifyRun.selfHealPatchedSource) {
          await asTable.put(as.id, {
            ...as,
            source: verifyRun.selfHealPatchedSource,
            meta: { ...as.meta, updatedAt: at },
          })
          appliedAssetId = as.id
        }
      }
    }
  }

  const formalRun: Run = {
    ...verifyRun,
    isTrialRun: false,
    selfHealVerified: true,
    selfHealRolledBack: false,
    ...(prevSnapshot ? { selfHealPrevSnapshot: prevSnapshot } : {}),
    selfHealAppliedAt: at,
    selfHealVerifiedAt: verifyRun.finishedAt || at,
    updatedAt: at,
  }
  await tables.runs.put(verifyRunId, formalRun)
  if (verifyRun.selfHealCopyOf) {
    const source = await tables.runs.get(verifyRun.selfHealCopyOf)
    if (source) {
      await tables.runs.put(source.id, { ...source, selfHealVerifiedAt: at, updatedAt: at })
    }
  }
  await rc.services.writeAudit(
    'run.self_heal.apply',
    verifyRunId,
    `L2 确认 AI 自愈新版本生效，转为首条自愈验证正式运行${prevSnapshot ? `（已留存 ${prevSnapshot.assetId} 旧版快照 v${prevSnapshot.previousVersion}）` : ''}`,
  )
  const { recomputeCasesForRun } = await import('../../core/traceability.js')
  const recomputedCases = await recomputeCasesForRun(rc.tableOf, formalRun)
  // A22：自愈生效后自动沉淀修复经验到知识库，供人工审核与后续引用。
  let experienceId: string | null = null
  try {
    const expId = await nextEntityId(rc.domain, DEFAULT_PROJECT_ID, 'exp')
    const sourceRunForExp = verifyRun.selfHealCopyOf ? await tables.runs.get(verifyRun.selfHealCopyOf) : null
    const observation = sourceRunForExp ? failureReasonOfRun(sourceRunForExp) : (verifyRun.selfHealReason ?? '')
    const exp: ExperienceRecord = {
      id: expId,
      projectId: rc.activeProjectId,
      title: `自愈修复：${appliedAssetId ?? verifyRun.id}`.slice(0, 200),
      content: [
        verifyRun.selfHealSummary ? `修复摘要：${verifyRun.selfHealSummary}` : '',
        verifyRun.selfHealPatchDescription ? `补丁说明：${verifyRun.selfHealPatchDescription}` : '',
        `验证运行：${verifyRunId}（已真实复跑通过并确认生效）`,
      ]
        .filter(Boolean)
        .join('\n'),
      tags: ['AI自愈', prevSnapshot?.assetKind ?? 'api'],
      kind: 'experience',
      channel: 'AI自愈沉淀',
      observation: observation.slice(0, 2000),
      businessContext: appliedAssetId ? `关联资产：${appliedAssetId}` : '',
      externalNo: verifyRunId,
      moduleIds: [],
      sourceBasis: verifyRunId,
      attachmentName: '',
      attachmentContent: '',
      folderId: null,
      meta: { createdAt: at, updatedAt: at, createdBy: 'ai' },
    }
    await rc.tableOf<ExperienceRecord>('experiences').put(expId, exp)
    experienceId = expId
  } catch {
    /* 经验沉淀失败不阻断自愈生效主流程 */
  }
  const payload = { ok: true, item: formalRun, restoredAssetId: appliedAssetId, recomputedCases, experienceId }
  send(rc.res, 200, payload)
  return payload
}

/** POST /tp/api/runs/:id/self-heal/rollback —— 恢复生效前保存的场景/接口/Web/App 快照。 */
export async function handleRunSelfHealRollback(rc: RouteContext, runId: string): Promise<unknown> {
  const { tables, tableOf } = rc
  const run = await tables.runs.get(runId)
  if (!run) throw new HttpError(404, `运行记录不存在：${runId}`)
  if (!run.selfHealVerified) throw new HttpError(422, '仅「自愈验证」生效的运行记录支持一键回退旧版')
  if (run.selfHealRolledBack) throw new HttpError(409, `运行 ${runId} 的自愈版本已回退，请勿重复操作`)
  const at = nowIso()
  const snap = run.selfHealPrevSnapshot
  let restoredAssetId: string | null = null
  if (snap?.assetKind === 'scenario' && snap.previousScenario) {
    const current = await tableOf<Scenario>('scenarios').get(snap.assetId)
    if (current) {
      await tableOf<Scenario>('scenarios').put(current.id, {
        ...snap.previousScenario,
        id: current.id,
        updatedAt: at,
        version: nextVersion(current),
      })
      restoredAssetId = current.id
    }
  } else if (snap?.assetKind === 'interface' && snap.previousInterface) {
    const current = await tableOf<Interface>('interfaces').get(snap.assetId)
    if (current) {
      await tableOf<Interface>('interfaces').put(current.id, {
        ...snap.previousInterface,
        id: current.id,
        updatedAt: at,
        version: nextVersion(current),
      })
      restoredAssetId = current.id
    }
  } else if (snap && snap.previousSource !== undefined) {
    if (snap.assetKind === 'web') {
      const wsTable = tableOf<import('../../../shared/entities.js').WebScript>('webscripts')
      const ws = await wsTable.get(snap.assetId)
      if (ws) {
        await wsTable.put(ws.id, { ...ws, source: snap.previousSource, updatedAt: at, version: nextVersion(ws) })
        restoredAssetId = ws.id
      }
    } else if (snap.assetKind === 'app') {
      const asTable = tableOf<import('../../../shared/entities.js').AppScript>('appscripts')
      const as = await asTable.get(snap.assetId)
      if (as) {
        await asTable.put(as.id, {
          ...as,
          source: snap.previousSource,
          meta: { ...as.meta, updatedAt: at },
        })
        restoredAssetId = as.id
      }
    }
  }
  const updatedRun: Run = {
    ...run,
    selfHealRolledBack: true,
    selfHealRolledBackAt: at,
    updatedAt: at,
  }
  await tables.runs.put(runId, updatedRun)
  await rc.services.writeAudit(
    'run.self_heal.rollback',
    runId,
    `一键回退自愈旧版${restoredAssetId ? `（已恢复 ${restoredAssetId}）` : ''}`,
  )
  const { recomputeCasesForRun } = await import('../../core/traceability.js')
  const recomputedCases = await recomputeCasesForRun(tableOf, updatedRun)
  const payload = { ok: true, item: updatedRun, restoredAssetId, recomputedCases }
  send(rc.res, 200, payload)
  return payload
}
