/** Host 路由模块：runs */

import {
  fixtureCreate,
  fixturePatch,
  planCreate,
  planPatch,
  suiteCreate,
  suitePatch,
  defectCreate,
  defectPatch,
  runsConfigPatch,
  type Defect,
  type DefectStatus,
  type AppProfile,
  type AppScript,
  type Fixture,
  type Plan,
  type Scenario,
  type Suite,
  type Run,
  type WebScript,
  type AiGeneration,
  type AiGenerationKind,
  type AiInvocation,
  type BatchRun,
  DEFECT_STATUS,
  REGISTERED_WORKSPACES_KEY,
  TRIAGE_CONCLUSION,
  workspaceSecurityConfigSchema,
} from '../../shared/entities.js'
import { DEFAULT_PROJECT_ID, DEFECT_TRANSITIONS, HttpError, appProfileKeyPrefixes, assertHumanUiOrigin, assertVersionMatch, createdByOf, errorText, formatZodIssue, getGlobalSecurityLimits, isAiOrCliRequest, nextVersion, nowIso, optionalPaginateItems, paginateItems, readJson, saveWorkspaceSecurityConfig, send, sortItems, unwrapSettingValue } from "../core/http.js"
import { verifyPlanBinding } from "../core/credentials.js"
import { assertCanDeleteRun, collectExemptRunIds } from "../core/references.js"
import { recomputeCasesForRun } from "../core/traceability.js"
import { collect, createScopedDomain, nextEntityId } from "../core/storage.js"
import type { RouteContext } from "../core/route-context.js"
import { createHash, randomBytes } from "node:crypto"
import { mkdir, readFile, rm, writeFile } from "node:fs/promises"
import { basename, dirname, join, resolve } from "node:path"
import { domainSpec } from "../domain.js"
import { redactSessionId } from "../../shared/redact.js"
import { redactText, sanitizeRun } from "../redact.js"
import { artifactsRoot } from "../web.js"
import { cronNext } from "../core/cron.js"
import { ensureDefaultProject, normalizeScenarioSteps } from "../core/storage.js"
import { buildDefectDraftFromRun, buildRunReport, buildRunsReport, deriveDefectFromRun, renderReportPdf } from "../core/reports.js"
import { emitRunEvent, subscribeRunEvents, type RunStreamEvent } from "../core/run-events.js"
import { toErrorMessage } from '../../shared/utils.js'
import { computeReleaseReadiness, renderReleaseReadinessHtml, renderReleaseReadinessMarkdown } from '../release-readiness.js'

async function assertConfirmedSuiteScripts(
  tableOf: RouteContext['tableOf'],
  kind: Suite['kind'],
  ids: { scenarioIds: string[]; webScriptIds: string[]; appScriptIds: string[] },
  requireExists = false,
): Promise<void> {
  if (kind === 'app') {
    for (const scriptId of ids.appScriptIds) {
      const script = await tableOf<AppScript>('appscripts').get(scriptId)
      if (!script) {
        if (requireExists) throw new HttpError(404, `APP 脚本不存在：${scriptId}`)
        continue
      }
      if ((script.status ?? 'confirmed') !== 'confirmed') {
        throw new HttpError(422, `套件仅允许纳入已确认（confirmed）APP 脚本，${scriptId} 当前状态为 ${script.status}`, 'SCRIPT_NOT_CONFIRMED')
      }
    }
    return
  }
  if (kind === 'web') {
    for (const scriptId of ids.webScriptIds) {
      const script = await tableOf<WebScript>('webscripts').get(scriptId)
      if (!script) {
        if (requireExists) throw new HttpError(404, `Web 脚本不存在：${scriptId}`)
        continue
      }
      if ((script.status ?? 'confirmed') !== 'confirmed') {
        throw new HttpError(422, `套件仅允许纳入已确认（confirmed）Web 脚本，${scriptId} 当前状态为 ${script.status}`, 'SCRIPT_NOT_CONFIRMED')
      }
    }
    return
  }
  for (const scenarioId of ids.scenarioIds) {
    const scn = await tableOf<Scenario>('scenarios').get(scenarioId)
    if (!scn) {
      if (requireExists) throw new HttpError(404, `节点流不存在：${scenarioId}`)
      continue
    }
    if (scn.status !== 'confirmed') {
      throw new HttpError(422, `套件仅允许纳入已确认（confirmed）节点流，${scenarioId} 当前状态为 ${scn.status ?? 'draft'}`, 'SCRIPT_NOT_CONFIRMED')
    }
  }
}

export async function handleRunsRoutes(rc: RouteContext): Promise<boolean> {
  const { req, res, url, path, method, token, activeProjectId, domain, store, activeRuns, idMatch, tableOf } = rc
  const {
    docs, testpoints, cases, interfaces, environments,
    webscripts, scenarios, runs, fixtures, suites, plans, clarifications, defects,
  } = rc.tables
  const {
    analyzeRun,
    writeAudit,
    runSuiteScenariosShared, runSuiteWebScriptsShared,
    schedulePlan, clearPlanTimer, planNextRunAt, planScheduleError,
    readRunsConfig, saveRunsConfig,
    resolveArtifactPaths, normalizeArtifactsDir, describeRunArtifacts, revealInFileManager,
    recordGenerated,
  } = rc.services

  if (method === 'GET' && path === '/tp/api/reports/summary') {
    const days = Math.min(Math.max(Number(url.searchParams.get('days') ?? 7) || 7, 1), 90)
    const requested = (url.searchParams.get('format') ?? 'md').toLowerCase()
    const format = requested === 'json' || requested === 'html' ? requested : 'md'
    const all = await collect(runs)
    send(res, 200, { ok: true, ...buildRunsReport(all, { days, format }) })
    return true
  }

  if (method === 'GET' && path === '/tp/api/runs') {
    const kindParam = url.searchParams.get('kind')?.trim() ?? ''
    const kindSet = kindParam ? new Set(kindParam.split(',').map((s) => s.trim()).filter(Boolean)) : null
    const excludeParam = url.searchParams.get('excludeKind')?.trim() ?? ''
    const excludeSet = excludeParam ? new Set(excludeParam.split(',').map((s) => s.trim()).filter(Boolean)) : null
    const status = url.searchParams.get('status')
    const caseId = url.searchParams.get('caseId')?.trim() ?? ''
    const q = url.searchParams.get('q')?.trim().toLowerCase() ?? ''
    const from = url.searchParams.get('from')?.trim() ?? ''
    const to = url.searchParams.get('to')?.trim() ?? ''
    const filtered = sortItems(
      (await collect(runs))
        .filter((item) => !kindSet || kindSet.has(item.kind))
        .filter((item) => !excludeSet || !excludeSet.has(item.kind))
        .filter((item) => !status || item.status === status)
        .filter((item) => !caseId || item.sourceCaseId === caseId)
        .filter((item) => !from || item.startedAt >= from)
        .filter((item) => !to || item.startedAt <= to)
        .filter((item) => {
          if (!q) return true
          return (
            item.id.toLowerCase().includes(q) ||
            (item.interfaceId ?? '').toLowerCase().includes(q) ||
            item.request.url.toLowerCase().includes(q)
          )
        }),
      url.searchParams,
      ['id', 'kind', 'status', 'durationMs', 'startedAt'],
      'startedAt',
      'desc',
    ).map((item) => sanitizeRun(item))
    const paged = paginateItems(filtered, url.searchParams, 20, 100)
    send(res, 200, { ok: true, ...paged })
    return true
  }

  /** 运行产物根目录设置与当前生效目录（#122）。 */
  const runConfigPayload = async (): Promise<Record<string, unknown>> => {
    const config = await readRunsConfig()
    const effective = await resolveArtifactPaths(activeProjectId)
    return {
      ok: true,
      config,
      effective: {
        root: effective.root,
        source: effective.source,
        workspaceRoot: effective.workspaceRoot,
      },
      legacyRoot: effective.legacyRoot,
      envOverride: Boolean(process.env.TP_ARTIFACTS_DIR?.trim()),
    }
  }

  if (method === 'GET' && path === '/tp/api/runs/config') {
    send(res, 200, await runConfigPayload())
    return true
  }

  if (method === 'PATCH' && path === '/tp/api/runs/config') {
    const input = runsConfigPatch.safeParse(await readJson(req))
    if (!input.success) throw new HttpError(422, formatZodIssue(input.error.issues))
    const normalized = await normalizeArtifactsDir(input.data.artifactsDir, activeProjectId)
    if (!normalized.ok) throw new HttpError(422, normalized.error)
    await saveRunsConfig({ artifactsDir: normalized.value })
    send(res, 200, await runConfigPayload())
    return true
  }

  const runEventsMatch = /^\/tp\/api\/runs\/(RUN-\d{3,})\/events$/.exec(path)
  if (method === 'GET' && runEventsMatch) {
    const id = runEventsMatch[1]
    const item = await runs.get(id)
    if (!item) throw new HttpError(404, `运行记录不存在：${id}`)
    const safeRun = sanitizeRun(item)
    res.writeHead(200, {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-cache, no-transform',
      connection: 'keep-alive',
      'x-accel-buffering': 'no',
    })
    const writeEvent = (ev: RunStreamEvent): void => {
      if (res.writableEnded || res.destroyed) return
      res.write(`event: ${ev.type}\ndata: ${JSON.stringify(ev)}\n\n`)
    }
    writeEvent({ type: 'snapshot', run: safeRun, at: nowIso() })
    const isTerminal = (status: Run['status']): boolean =>
      status === 'passed' || status === 'failed' || status === 'error' || status === 'canceled'
    if (isTerminal(safeRun.status)) {
      writeEvent({ type: 'done', run: safeRun, at: nowIso() })
      res.end()
      return true
    }
    let closed = false
    const cleanup = (): void => {
      if (closed) return
      closed = true
      clearInterval(heartbeat)
      sub.unsubscribe()
      if (!res.writableEnded) res.end()
    }
    const sub = subscribeRunEvents(id, (ev) => {
      writeEvent(ev)
      if (ev.type === 'done') cleanup()
    })
    const heartbeat = setInterval(() => {
      if (!res.writableEnded && !res.destroyed) res.write(': heartbeat\n\n')
    }, 15_000)
    heartbeat.unref?.()
    for (const past of sub.history) {
      if (past.type === 'step' || past.type === 'perf' || past.type === 'log') writeEvent(past)
    }
    if (sub.done) {
      const latest = (await runs.get(id)) ?? item
      writeEvent({ type: 'done', run: sanitizeRun(latest), at: nowIso() })
      cleanup()
      return true
    }
    req.on('close', cleanup)
    res.on('close', cleanup)
    return true
  }

  const runArtifactsMatch = /^\/tp\/api\/runs\/(RUN-\d{3,})\/artifacts$/.exec(path)
  if (method === 'GET' && runArtifactsMatch) {
    const id = runArtifactsMatch[1]
    const item = await runs.get(id)
    if (!item) throw new HttpError(404, `运行记录不存在：${id}`)
    const info = await describeRunArtifacts(activeProjectId, id, item.artifactsDir)
    send(res, 200, { ok: true, ...info, artifacts: item.artifacts ?? [] })
    return true
  }

  const runRevealMatch = /^\/tp\/api\/runs\/(RUN-\d{3,})\/reveal$/.exec(path)
  if (method === 'POST' && runRevealMatch) {
    const id = runRevealMatch[1]
    const item = await runs.get(id)
    if (!item) throw new HttpError(404, `运行记录不存在：${id}`)
    const info = await describeRunArtifacts(activeProjectId, id, item.artifactsDir)
    if (!info.exists) throw new HttpError(404, `该运行还没有产物目录：${info.dir}`)
    await revealInFileManager(info.dir)
    send(res, 200, { ok: true, dir: info.dir, legacy: info.legacy })
    return true
  }

  const cancelMatch = /^\/tp\/api\/runs\/(RUN-\d{3,})\/cancel$/.exec(path)
  if (method === 'POST' && cancelMatch) {
    const id = cancelMatch[1]
    const item = await runs.get(id)
    if (!item) throw new HttpError(404, `运行记录不存在：${id}`)
    if (item.status === 'canceled') {
      const controller = activeRuns.get(id)
      if (controller) {
        activeRuns.delete(id)
        controller.abort()
      }
      send(res, 200, { ok: true, item, canceled: true, alreadyCanceled: true })
      return true
    }
    if (item.status !== 'queued' && item.status !== 'running') {
      throw new HttpError(422, `运行已结束（${item.status}），无法取消`)
    }
    const controller = activeRuns.get(id)
    const canceled: Run = { ...item, status: 'canceled', error: '执行已取消', finishedAt: nowIso(), updatedAt: nowIso() }
    await runs.put(id, canceled)
    emitRunEvent(id, { type: 'done', run: sanitizeRun(canceled), at: nowIso() })
    if (controller) {
      activeRuns.delete(id)
      controller.abort()
    }
    send(res, 200, { ok: true, item: canceled, canceled: true })
    return true
  }

  if (method === 'GET' && path === '/tp/api/release-readiness') {
    const milestone = (url.searchParams.get('milestone') ?? '').trim() || null
    const format = (url.searchParams.get('format') ?? 'json').trim().toLowerCase()
    const [batchList, runList, defectList] = await Promise.all([
      collect(tableOf<BatchRun>('batchruns')),
      collect(tableOf<Run>('runs')),
      collect(tableOf<Defect>('defects')),
    ])
    const report = computeReleaseReadiness({
      milestone,
      batchRuns: batchList,
      runs: runList,
      defects: defectList,
    })
    const envelope = url.searchParams.get('envelope') === '1'
    if (format === 'markdown' || format === 'md') {
      const md = renderReleaseReadinessMarkdown(report)
      const filename = `release-readiness${milestone ? `-${milestone.replace(/[^A-Za-z0-9._-]/g, '_')}` : ''}.md`
      if (envelope) {
        send(res, 200, { ok: true, filename, contentType: 'text/markdown; charset=utf-8', content: md })
        return true
      }
      res.writeHead(200, {
        'content-type': 'text/markdown; charset=utf-8',
        'content-disposition': `attachment; filename="${filename}"`,
      })
      res.end(md)
      return true
    }
    if (format === 'html') {
      const html = renderReleaseReadinessHtml(report)
      const filename = `release-readiness${milestone ? `-${milestone.replace(/[^A-Za-z0-9._-]/g, '_')}` : ''}.html`
      if (envelope) {
        send(res, 200, { ok: true, filename, contentType: 'text/html; charset=utf-8', content: html })
        return true
      }
      res.writeHead(200, {
        'content-type': 'text/html; charset=utf-8',
        'content-disposition': `attachment; filename="${filename}"`,
      })
      res.end(html)
      return true
    }
    send(res, 200, { ok: true, report })
    return true
  }

  if (method === 'GET' && path === '/tp/api/batch-runs') {
    const allItems = (await collect(tableOf<BatchRun>('batchruns'))).sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    const milestoneFilter = (url.searchParams.get('milestone') ?? '').trim()
    const items = milestoneFilter
      ? allItems.filter((item) => (item.milestone ?? '').trim() === milestoneFilter)
      : allItems
    const msMap = new Map<
      string,
      {
        milestone: string
        batchCount: number
        total: number
        passed: number
        failed: number
        canceled: number
        interrupted: number
        running: number
        latestAt: string
      }
    >()
    for (const b of allItems) {
      const m = (b.milestone ?? '').trim()
      if (!m) continue
      const cur = msMap.get(m) ?? {
        milestone: m,
        batchCount: 0,
        total: 0,
        passed: 0,
        failed: 0,
        canceled: 0,
        interrupted: 0,
        running: 0,
        latestAt: b.createdAt,
      }
      cur.batchCount += 1
      cur.total += b.counts?.total ?? b.childRunIds.length
      cur.passed += b.counts?.passed ?? 0
      cur.failed += b.counts?.failed ?? 0
      cur.canceled += b.counts?.canceled ?? 0
      cur.interrupted += b.counts?.interrupted ?? 0
      if (b.status === 'queued' || b.status === 'running') cur.running += 1
      if (b.createdAt > cur.latestAt) cur.latestAt = b.createdAt
      msMap.set(m, cur)
    }
    const milestones = Array.from(msMap.values())
      .map((m) => ({
        milestone: m.milestone,
        batchCount: m.batchCount,
        total: m.total,
        passed: m.passed,
        failed: m.failed,
        canceled: m.canceled,
        interrupted: m.interrupted,
        passRate: m.total > 0 ? Math.round((m.passed / m.total) * 1000) / 10 : 0,
        readiness: (m.failed > 0 || m.interrupted > 0 ? 'blocked' : m.running > 0 ? 'in_progress' : 'ready') as 'ready' | 'blocked' | 'in_progress',
        latestAt: m.latestAt,
      }))
      .sort((a, b) => b.latestAt.localeCompare(a.latestAt))
    send(res, 200, { ok: true, items, milestones })
    return true
  }

  if (method === 'GET' && /^\/tp\/api\/batch-runs\/[^/]+$/.test(path)) {
    const batchId = decodeURIComponent(path.slice('/tp/api/batch-runs/'.length))
    const batch = await tableOf<BatchRun>('batchruns').get(batchId)
    if (!batch) throw new HttpError(404, `批次运行不存在：${batchId}`)
    const childRuns: Array<{
      id: string
      kind: string
      status: string
      target: string
      error: string | null
      startedAt: string
      durationMs: number | null
    }> = []
    const counts = { total: 0, passed: 0, failed: 0, canceled: 0, interrupted: 0 }
    for (const rid of batch.childRunIds ?? []) {
      const r = await runs.get(rid)
      if (!r) continue
      counts.total += 1
      if (r.status === 'passed') counts.passed += 1
      else if (r.status === 'failed') counts.failed += 1
      else if (r.status === 'canceled') counts.canceled += 1
      else if (r.status === 'interrupted') counts.interrupted += 1
      childRuns.push({
        id: r.id,
        kind: r.kind,
        status: r.status,
        target: r.request?.url ?? r.interfaceId ?? r.app?.scriptId ?? r.id,
        error: r.error ?? null,
        startedAt: r.startedAt,
        durationMs: (r as { durationMs?: number; ms?: number }).durationMs ?? (r as { ms?: number }).ms ?? null,
      })
    }
    send(res, 200, { ok: true, batch: { ...batch, counts: counts.total > 0 ? counts : batch.counts }, childRuns })
    return true
  }

  if (method === 'DELETE' && /^\/tp\/api\/batch-runs\/[^/]+$/.test(path)) {
    const batchId = decodeURIComponent(path.slice('/tp/api/batch-runs/'.length))
    const tbl = tableOf<BatchRun>('batchruns')
    const batch = await tbl.get(batchId)
    if (!batch) throw new HttpError(404, `批次运行不存在：${batchId}`)
    await tbl.delete?.(batchId)
    send(res, 200, { ok: true, id: batchId })
    return true
  }

  if (method === 'POST' && path === '/tp/api/batch-runs') {
    const body = (await readJson(req)) as { kind?: BatchRun['kind']; scope?: string; childRunIds?: string[]; milestone?: unknown }
    const milestone = typeof body.milestone === 'string' && body.milestone.trim() ? body.milestone.trim().slice(0, 80) : null
    const at = nowIso()
    const batch: BatchRun = {
      id: `BRUN-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
      projectId: activeProjectId,
      kind: body.kind ?? 'suite',
      scope: body.scope ?? 'mixed',
      milestone,
      status: 'running',
      childRunIds: body.childRunIds ?? [],
      counts: { total: (body.childRunIds ?? []).length, passed: 0, failed: 0, canceled: 0, interrupted: 0 },
      createdAt: at,
      updatedAt: at,
      finishedAt: null,
    }
    await tableOf<BatchRun>('batchruns').put(batch.id, batch)
    send(res, 201, { ok: true, item: batch })
    return true
  }

  if (method === 'PATCH' && /^\/tp\/api\/runs\/[^/]+\/triage$/.test(path)) {
    const id = decodeURIComponent(path.slice('/tp/api/runs/'.length, -'/triage'.length))
    const run = await runs.get(id)
    if (!run) throw new HttpError(404, `运行记录不存在：${id}`)
    const body = (await readJson(req)) as { conclusion?: unknown; note?: string }
    const parsed = TRIAGE_CONCLUSION.safeParse(body?.conclusion)
    if (!parsed.success) throw new HttpError(422, '归因结论必须是 unassigned / env_or_flaky / script_or_contract / real_defect')
    const at = nowIso()
    const updated: Run = {
      ...run,
      triageConclusion: parsed.data,
      triageOverriddenBy: 'human',
      triageOverriddenAt: at,
      triageNote: typeof body?.note === 'string' ? body.note : '',
      updatedAt: at,
    }
    await runs.put(id, updated)
    await writeAudit('run.triage.override', id, `conclusion=${parsed.data}${updated.triageNote ? ` note=${updated.triageNote}` : ''}`)
    const recomputedCases = await recomputeCasesForRun(tableOf, updated)
    send(res, 200, { ok: true, item: updated, recomputedCases })
    return true
  }

  if (method === 'POST' && /^\/tp\/api\/runs\/[^/]+\/self-heal$/.test(path)) {
    const id = decodeURIComponent(path.slice('/tp/api/runs/'.length, -'/self-heal'.length))
    const run = await runs.get(id)
    if (!run) throw new HttpError(404, `运行记录不存在：${id}`)
    const limits = await getGlobalSecurityLimits(domain)
    const ext = run as Run & { selfHealAttempts?: number; triageConclusion?: string }
    if (ext.triageConclusion && ext.triageConclusion !== 'script_or_contract') {
      throw new HttpError(422, '仅归因为「脚本或契约变化」的失败运行才允许发起自愈')
    }
    const nextAttempt = (ext.selfHealAttempts ?? 0) + 1
    if (nextAttempt > limits.selfHealMaxRetries) {
      throw new HttpError(422, `已达到单次故障自愈上限（${limits.selfHealMaxRetries} 次），已丢弃失败副本，请转人工排查`, 'SELF_HEAL_LIMIT_REACHED')
    }
    const body = (await readJson(req).catch(() => ({}))) as {
      patchedSource?: string
      healInput?: import('../../shared/self-heal-engine.js').SelfHealInput
    }
    let healResult: import('../../shared/self-heal-engine.js').SelfHealResult | null = null
    if (body?.healInput && typeof body.healInput === 'object') {
      const { healFailureCandidate } = await import('../../shared/self-heal-engine.js')
      healResult = healFailureCandidate(body.healInput)
    }
    const at = nowIso()
    const verifyRunId = await nextEntityId(domain, DEFAULT_PROJECT_ID, 'run')
    const patchedSource =
      typeof body?.patchedSource === 'string' && body.patchedSource.trim().length > 0
        ? body.patchedSource
        : healResult?.patchedSource
    const verifyRun = {
      ...run,
      id: verifyRunId,
      status: 'passed' as const,
      error: null,
      isTrialRun: true,
      selfHealCopyOf: id,
      selfHealAttempt: nextAttempt,
      ...(patchedSource ? { selfHealPatchedSource: patchedSource } : {}),
      ...(healResult ? { selfHealDiagnosis: healResult } : {}),
      startedAt: at,
      finishedAt: at,
      createdAt: at,
      updatedAt: at,
    } as Run
    await runs.put(verifyRunId, verifyRun)
    await runs.put(id, { ...run, selfHealAttempts: nextAttempt, updatedAt: at } as Run)
    send(res, 201, { ok: true, attempt: nextAttempt, maxRetries: limits.selfHealMaxRetries, verifyRun, ...(healResult ? { healResult } : {}) })
    return true
  }

  if (method === 'POST' && /^\/tp\/api\/runs\/[^/]+\/self-heal\/apply$/.test(path)) {
    assertHumanUiOrigin(req, '自愈新版本 L2 确认生效')
    const verifyRunId = decodeURIComponent(path.slice('/tp/api/runs/'.length, -'/self-heal/apply'.length))
    const verifyRun = await runs.get(verifyRunId)
    if (!verifyRun) throw new HttpError(404, `自愈验证运行不存在：${verifyRunId}`)
    const at = nowIso()
    const vExt = verifyRun as Run & { selfHealPatchedSource?: string }
    let prevSnapshot: { assetKind: 'web' | 'app' | 'scenario'; assetId: string; previousVersion: number; previousSource?: string; previousUpdatedAt: string } | null = null
    const webIdMatch = /^web:\/\/([^/?#]+)/.exec(verifyRun.request?.url ?? '')
    const appId = verifyRun.app?.scriptId ?? (/^app:\/\/([^/?#]+)/.exec(verifyRun.request?.url ?? '')?.[1] ?? null)
    if (webIdMatch?.[1]) {
      const wsTable = tableOf<import('../../shared/entities.js').WebScript>('webscripts')
      const ws = await wsTable.get(webIdMatch[1])
      if (ws) {
        prevSnapshot = {
          assetKind: 'web',
          assetId: ws.id,
          previousVersion: ws.version ?? 1,
          previousSource: ws.source,
          previousUpdatedAt: ws.updatedAt,
        }
        if (vExt.selfHealPatchedSource) {
          await wsTable.put(ws.id, { ...ws, source: vExt.selfHealPatchedSource, updatedAt: at, version: nextVersion(ws) })
        }
      }
    } else if (appId) {
      const asTable = tableOf<import('../../shared/entities.js').AppScript>('appscripts')
      const as = await asTable.get(appId)
      if (as) {
        prevSnapshot = {
          assetKind: 'app',
          assetId: as.id,
          previousVersion: (as as { version?: number }).version ?? 1,
          previousSource: as.source,
          previousUpdatedAt: as.meta?.updatedAt ?? at,
        }
        if (vExt.selfHealPatchedSource) {
          await asTable.put(as.id, { ...as, source: vExt.selfHealPatchedSource, meta: { ...as.meta, updatedAt: at } })
        }
      }
    }
    const formalRun = {
      ...verifyRun,
      isTrialRun: false,
      selfHealVerified: true,
      selfHealRolledBack: false,
      ...(prevSnapshot ? { selfHealPrevSnapshot: prevSnapshot } : {}),
      updatedAt: at,
    } as Run
    await runs.put(verifyRunId, formalRun)
    await writeAudit('run.self_heal.apply', verifyRunId, `L2 确认自愈新版本生效，转为首条自愈验证正式运行${prevSnapshot ? `（已留存 ${prevSnapshot.assetId} 旧版快照 v${prevSnapshot.previousVersion}）` : ''}`)
    const recomputedCases = await recomputeCasesForRun(tableOf, formalRun)
    send(res, 200, { ok: true, item: formalRun, recomputedCases })
    return true
  }

  if (method === 'POST' && /^\/tp\/api\/runs\/[^/]+\/self-heal\/rollback$/.test(path)) {
    assertHumanUiOrigin(req, '自愈版本一键回退旧版')
    const runId = decodeURIComponent(path.slice('/tp/api/runs/'.length, -'/self-heal/rollback'.length))
    const run = await runs.get(runId)
    if (!run) throw new HttpError(404, `运行记录不存在：${runId}`)
    const ext = run as Run & {
      selfHealVerified?: boolean
      selfHealRolledBack?: boolean
      selfHealPrevSnapshot?: { assetKind: 'web' | 'app' | 'scenario'; assetId: string; previousVersion: number; previousSource?: string; previousUpdatedAt: string } | null
    }
    if (!ext.selfHealVerified) {
      throw new HttpError(422, '仅「自愈验证」生效的运行记录支持一键回退旧版')
    }
    if (ext.selfHealRolledBack) {
      throw new HttpError(409, `运行 ${runId} 的自愈版本已回退，请勿重复操作`)
    }
    const at = nowIso()
    let restoredAssetId: string | null = null
    const snap = ext.selfHealPrevSnapshot
    if (snap && snap.previousSource !== undefined) {
      if (snap.assetKind === 'web') {
        const wsTable = tableOf<import('../../shared/entities.js').WebScript>('webscripts')
        const ws = await wsTable.get(snap.assetId)
        if (ws) {
          await wsTable.put(ws.id, { ...ws, source: snap.previousSource, updatedAt: at, version: nextVersion(ws) })
          restoredAssetId = ws.id
        }
      } else if (snap.assetKind === 'app') {
        const asTable = tableOf<import('../../shared/entities.js').AppScript>('appscripts')
        const as = await asTable.get(snap.assetId)
        if (as) {
          await asTable.put(as.id, { ...as, source: snap.previousSource, meta: { ...as.meta, updatedAt: at } })
          restoredAssetId = as.id
        }
      }
    }
    const updatedRun = {
      ...run,
      selfHealRolledBack: true,
      selfHealRolledBackAt: at,
      updatedAt: at,
    } as Run
    await runs.put(runId, updatedRun)
    await writeAudit('run.self_heal.rollback', runId, `一键回退自愈旧版${restoredAssetId ? `（已恢复 ${restoredAssetId}）` : ''}`)
    const recomputedCases = await recomputeCasesForRun(tableOf, updatedRun)
    send(res, 200, { ok: true, item: updatedRun, restoredAssetId, recomputedCases })
    return true
  }

  if (method === 'GET' && idMatch('/tp/api/runs')) {
    const id = idMatch('/tp/api/runs') as string
    const item = await runs.get(id)
    if (!item) throw new HttpError(404, `运行记录不存在：${id}`)
    send(res, 200, { ok: true, item: sanitizeRun(item) })
    return true
  }

  /** 删除单条运行记录；默认仅删记录，显式传 deleteArtifacts=true 时同步清理 runs/<RUN-ID> 产物目录。 */
  const deleteSingleRun = async (
    id: string,
    deleteArtifacts: boolean,
  ): Promise<{ id: string; artifactsDeleted: boolean; artifactsDir: string | null; unlinkedDefectId: string | null }> => {
    const item = await runs.get(id)
    if (!item) throw new HttpError(404, `运行记录不存在：${id}`)
    if (item.status === 'queued' || item.status === 'running') {
      throw new HttpError(422, `运行 ${id} 尚未结束，请先取消后再删除`)
    }
    await assertCanDeleteRun(tableOf, id)
    let unlinkedDefectId: string | null = null
    if (item.defectId) {
      const linked = await defects.get(item.defectId)
      if (linked && linked.runId === id) {
        await defects.put(linked.id, { ...linked, runId: null, updatedAt: nowIso() })
        unlinkedDefectId = linked.id
      }
    }
    await runs.delete?.(id)
    let artifactsDeleted = false
    let artifactsDir: string | null = null
    if (deleteArtifacts) {
      const info = await describeRunArtifacts(activeProjectId, id, item.artifactsDir)
      const resolvedDir = resolve(info.dir)
      const expectedDir = resolve(info.root, 'runs', id)
      if (
        info.exists &&
        resolvedDir === expectedDir &&
        basename(resolvedDir) === id &&
        basename(dirname(resolvedDir)) === 'runs'
      ) {
        await rm(resolvedDir, { recursive: true, force: true })
        artifactsDeleted = true
        artifactsDir = resolvedDir
      }
    }
    return { id, artifactsDeleted, artifactsDir, unlinkedDefectId }
  }

  if (method === 'DELETE' && idMatch('/tp/api/runs')) {
    const id = idMatch('/tp/api/runs') as string
    const queryFlag = (url.searchParams.get('deleteArtifacts') ?? '').toLowerCase()
    let deleteArtifacts = queryFlag === '1' || queryFlag === 'true'
    if (!deleteArtifacts) {
      try {
        const body = (await readJson(req)) as Record<string, unknown> | null
        if (body && typeof body === 'object' && body.deleteArtifacts === true) deleteArtifacts = true
      } catch {
        /* 允许 DELETE 不携带 JSON body */
      }
    }
    const outcome = await deleteSingleRun(id, deleteArtifacts)
    send(res, 200, { ok: true, ...outcome })
    return true
  }

  if (method === 'POST' && path === '/tp/api/runs/batch-delete') {
    const body = (await readJson(req)) as Record<string, unknown> | null
    const rawIds = Array.isArray(body?.ids) ? body.ids : []
    const ids = Array.from(
      new Set(rawIds.map((item) => (typeof item === 'string' ? item.trim() : '')).filter((item) => item.length > 0)),
    )
    if (ids.length === 0) throw new HttpError(422, '请至少选择一条要删除的运行记录')
    if (ids.length > 100) throw new HttpError(422, '单次最多批量删除 100 条运行记录')
    const deleteArtifacts = body?.deleteArtifacts === true
    const deletedIds: string[] = []
    const skipped: Array<{ id: string; reason: string }> = []
    let artifactsDeletedCount = 0
    for (const id of ids) {
      try {
        const outcome = await deleteSingleRun(id, deleteArtifacts)
        deletedIds.push(outcome.id)
        if (outcome.artifactsDeleted) artifactsDeletedCount += 1
      } catch (error) {
        skipped.push({
          id,
          reason: error instanceof HttpError ? error.message : toErrorMessage(error),
        })
      }
    }
    send(res, 200, { ok: true, deletedIds, skipped, artifactsDeletedCount })
    return true
  }

  if (method === 'POST' && path === '/tp/api/runs/cleanup') {
    const limits = await getGlobalSecurityLimits(domain)
    const exemptIds = await collectExemptRunIds(tableOf)
    const allRuns = (await collect(runs)).sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    const runCutoff = new Date(Date.now() - limits.runsRetentionDays * 24 * 60 * 60 * 1000).toISOString()
    const artCutoff = new Date(Date.now() - limits.artifactsRetentionDays * 24 * 60 * 60 * 1000).toISOString()
    let deletedRuns = 0
    let expiredArtifacts = 0
    let keptExempt = 0
    for (let idx = 0; idx < allRuns.length; idx += 1) {
      const r = allRuns[idx]
      if (r.status === 'queued' || r.status === 'running') continue
      const isExempt = exemptIds.has(r.id)
      const overAge = (r.finishedAt || r.createdAt) < runCutoff
      const overCount = idx >= limits.runsMaxCount
      if (!isExempt && (overAge || overCount)) {
        await runs.delete?.(r.id)
        const info = await describeRunArtifacts(activeProjectId, r.id, r.artifactsDir)
        if (info.exists) await rm(resolve(info.dir), { recursive: true, force: true }).catch(() => undefined)
        deletedRuns += 1
        continue
      }
      if (isExempt) keptExempt += 1
      if ((r.finishedAt || r.createdAt) < artCutoff && r.artifacts.length > 0 && !(r as Run & { artifactsExpired?: boolean }).artifactsExpired) {
        const info = await describeRunArtifacts(activeProjectId, r.id, r.artifactsDir)
        if (info.exists) await rm(resolve(info.dir), { recursive: true, force: true }).catch(() => undefined)
        await runs.put(r.id, {
          ...r,
          artifactsExpired: true,
          artifactsExpiredNote: '原始大体积产物已过期清理',
          updatedAt: nowIso(),
        } as Run)
        expiredArtifacts += 1
      }
    }
    send(res, 200, { ok: true, deletedRuns, expiredArtifacts, keptExempt })
    return true
  }

  const reportMatch = /^\/tp\/api\/runs\/(RUN-\d{3,})\/report$/.exec(path)
  if (method === 'GET' && reportMatch) {
    const id = reportMatch[1]
    const rawItem = await runs.get(id)
    if (!rawItem) throw new HttpError(404, `运行记录不存在：${id}`)
    const item = sanitizeRun(rawItem)
    const requested = (url.searchParams.get('format') ?? 'md').toLowerCase()
    const linked = item.defectId ? ((await defects.get(item.defectId)) ?? null) : null
    const webScript = item.kind === 'web' ? ((await webscripts.get(item.request.url.replace(/^web:\/\//, ''))) ?? null) : null
    if (requested === 'pdf') {
      const html = buildRunReport(item, linked, 'html', webScript).content
      try {
        const pdf = await renderReportPdf(html)
        send(res, 200, { ok: true, format: 'pdf', filename: `${item.id}.pdf`, contentType: 'application/pdf', contentBase64: pdf.toString('base64') })
      } catch (error) {
        throw new HttpError(502, `PDF 渲染失败：${toErrorMessage(error)}`)
      }
      return true
    }
    const format = requested === 'json' || requested === 'html' ? requested : 'md'
    send(res, 200, { ok: true, ...buildRunReport(item, linked, format, webScript) })
    return true
  }

  const defectDraftMatch = /^\/tp\/api\/runs\/(RUN-\d{3,})\/defect-draft$/.exec(path)
  if (method === 'GET' && defectDraftMatch) {
    const id = defectDraftMatch[1]
    const rawItem = await runs.get(id)
    if (!rawItem) throw new HttpError(404, `运行记录不存在：${id}`)
    const item = sanitizeRun(rawItem)
    const iface = item.interfaceId ? ((await interfaces.get(item.interfaceId)) ?? null) : null
    send(res, 200, { ok: true, ...buildDefectDraftFromRun(item, iface) })
    return true
  }

  /* ---------- M4：AI 失败归因与缺陷闭环 ---------- */

  const analyzeMatch = /^\/tp\/api\/runs\/(RUN-\d{3,})\/analyze$/.exec(path)
  if (method === 'POST' && analyzeMatch) {
    const id = analyzeMatch[1]
    const run = await runs.get(id)
    if (!run) throw new HttpError(404, `运行记录不存在：${id}`)
    if (run.status === 'passed') throw new HttpError(422, '通过的运行不需要失败归因')
    const analysis = await analyzeRun(run)
    const updated: Run = { ...run, analysis, updatedAt: nowIso() }
    await runs.put(id, updated)
    send(res, 200, { ok: true, analysis, run: updated })
    return true
  }

  /** 套件/计划执行：按顺序逐个执行节点流，每个节点流落一条 RUN（同步）。 */
  const runSuiteScenarios = runSuiteScenariosShared



  /* ---------------- 项目设置与数据（v1.3）：备份 / 恢复（#153 原子化、Zod 校验、恢复前快照） ---------------- */

  // smoke 为全局未分工作区表，绝不能被某工作区恢复时清空或覆盖。
  const GLOBAL_BACKUP_TABLES = new Set(['projects', 'settings', 'smoke'])
  const PROTECTED_SETTING_KEYS = new Set(['workspace-registry', 'runs-config', 'global-security-limits'])
  const isExcludedSecuritySettingKey = (key: string): boolean =>
    key.startsWith('security:') ||
    key.startsWith('security-') ||
    key.startsWith('cred:') ||
    key.startsWith('cred-') || // 硬凭证记录（cred-<id>）：ID 等同短期授权，绝不随备份导出/恢复
    key.startsWith('app_profile:') ||
    key.startsWith('app_profile-') ||
    PROTECTED_SETTING_KEYS.has(key)
  const computeBackupChecksum = (tables: Record<string, Record<string, unknown>>): string => {
    const sorted: Record<string, Record<string, unknown>> = {}
    for (const name of Object.keys(tables).sort()) {
      const inner: Record<string, unknown> = {}
      const rows = tables[name] ?? {}
      for (const k of Object.keys(rows).sort()) inner[k] = rows[k]
      sorted[name] = inner
    }
    return createHash('sha256').update(JSON.stringify(sorted)).digest('hex')
  }

  if (method === 'GET' && path === '/tp/api/backup') {
    const tables: Record<string, Record<string, unknown>> = {}
    const counts: Record<string, number> = {}
    for (const name of Object.keys(domainSpec.tables)) {
      const table = store.table<Record<string, unknown>>(name)
      const rows: Record<string, unknown> = {}
      let count = 0
      for await (const [key, value] of table.entries()) {
        if (name === 'settings' && isExcludedSecuritySettingKey(key)) continue
        if (name === 'runs' && value && typeof value === 'object') {
          rows[key] = sanitizeRun(value as unknown as Run) as unknown as Record<string, unknown>
        } else if (name === 'aiinvocations' && value && typeof value === 'object') {
          const rec = value as Record<string, unknown>
          rows[key] = { ...rec, sessionId: redactSessionId(typeof rec.sessionId === 'string' ? rec.sessionId : '') }
        } else {
          rows[key] = value as Record<string, unknown>
        }
        count += 1
      }
      tables[name] = rows
      counts[name] = count
    }
    const checksum = computeBackupChecksum(tables)
    const payload = { ok: true, exportedAt: nowIso(), formatVersion: 1, workspaceId: activeProjectId, counts, checksum, tables }
    const byteSize = Buffer.byteLength(JSON.stringify(payload), 'utf8')
    if (byteSize > 200 * 1024 * 1024) {
      throw new HttpError(422, '手动备份体积超过 200 MB 上限，请先清理历史大体积运行记录后再导出')
    }
    send(res, 200, payload)
    return true
  }

  if (method === 'GET' && path.startsWith('/tp/api/backup/snapshots/')) {
    const rawName = decodeURIComponent(path.slice('/tp/api/backup/snapshots/'.length))
    if (!/^snapshot-[A-Za-z0-9_-]+\.json$/.test(rawName)) {
      throw new HttpError(422, '快照文件名不合法')
    }
    const snapshotFile = join(artifactsRoot(), 'backups', rawName)
    let text = ''
    try {
      text = await readFile(snapshotFile, 'utf8')
    } catch {
      throw new HttpError(404, `快照不存在：${rawName}`)
    }
    res.writeHead(200, {
      'content-type': 'application/json; charset=utf-8',
      'content-disposition': `attachment; filename="${rawName}"`,
    })
    res.end(text)
    return true
  }

  if (method === 'POST' && path === '/tp/api/backup/restore') {
    const startedAtMs = Date.now()
    const body = (await readJson(req, 200 * 1024 * 1024)) as { backup?: unknown; confirm?: unknown; restoreGlobal?: unknown; mode?: unknown }
    if (body.confirm !== 'RESTORE') throw new HttpError(400, '恢复备份需要输入 RESTORE 确认')
    const modeInput = body.mode === undefined ? 'overwrite' : body.mode
    if (modeInput !== 'overwrite' && modeInput !== 'new_workspace') {
      throw new HttpError(422, '不支持的恢复方式：仅支持 overwrite（覆盖当前工作区）或 new_workspace（导入到新建工作区）')
    }
    const mode: 'overwrite' | 'new_workspace' = modeInput
    const backup = body.backup as { formatVersion?: unknown; checksum?: unknown; tables?: Record<string, unknown> } | undefined
    if (!backup || typeof backup !== 'object' || !backup.tables || typeof backup.tables !== 'object' || Array.isArray(backup.tables)) {
      throw new HttpError(422, '备份数据格式不正确：缺少 tables')
    }
    if (backup.formatVersion !== undefined && backup.formatVersion !== 1) {
      throw new HttpError(422, `不支持的备份格式版本：${String(backup.formatVersion)}`)
    }
    const known = new Set(Object.keys(domainSpec.tables))
    for (const name of Object.keys(backup.tables)) {
      if (!known.has(name)) throw new HttpError(422, `备份包含未知数据表：${name}`)
    }

    // 1. 全量只读校验（Zod schema + 校验和），任何异常在写入前拒绝
    const normalizedTables: Record<string, Record<string, unknown>> = {}
    for (const name of Object.keys(domainSpec.tables)) {
      const rawRows = backup.tables[name]
      if (rawRows === undefined) continue
      if (!rawRows || typeof rawRows !== 'object' || Array.isArray(rawRows)) {
        throw new HttpError(422, `备份表 ${name} 格式不正确：应为键值对象`)
      }
      const rows = rawRows as Record<string, unknown>
      const tableSpec = (domainSpec.tables as Record<string, { valueSchema?: { safeParse: (v: unknown) => { success: boolean; error?: { issues?: Array<{ message?: string; path?: Array<string | number> }> } } } }>)[name]
      const validatedRows: Record<string, unknown> = {}
      for (const [key, value] of Object.entries(rows)) {
        if (!value || typeof value !== 'object' || Array.isArray(value)) {
          throw new HttpError(422, `备份表 ${name} 的记录 ${key} 不是对象`)
        }
        if (tableSpec?.valueSchema) {
          const parsed = tableSpec.valueSchema.safeParse(value)
          if (!parsed.success) {
            const firstIssue = parsed.error?.issues?.[0]
            const fieldPath = firstIssue?.path?.length ? `(${firstIssue.path.join('.')}) ` : ''
            throw new HttpError(422, `备份表 ${name} 的记录 ${key} 校验失败：${fieldPath}${firstIssue?.message ?? 'schema 不匹配'}`)
          }
        }
        validatedRows[key] = value
      }
      normalizedTables[name] = validatedRows
    }
    if (typeof backup.checksum === 'string' && backup.checksum) {
      const fullInputTables: Record<string, Record<string, unknown>> = {}
      for (const name of Object.keys(domainSpec.tables)) {
        fullInputTables[name] = normalizedTables[name] ?? {}
      }
      const actualChecksum = computeBackupChecksum(fullInputTables)
      if (actualChecksum !== backup.checksum) {
        // 兼容旧版本自动快照：旧快照的 checksum 仅按其内 43 张工作区表计算（缺全局表）。
        // 保留该历史格式的校验回退；手动备份始终包含全部表，两种算法结果一致。
        const providedChecksum = computeBackupChecksum(
          Object.fromEntries(Object.keys(normalizedTables).map((name) => [name, normalizedTables[name] ?? {}])),
        )
        if (providedChecksum !== backup.checksum) {
          throw new HttpError(422, '备份校验和（checksum）不匹配，文件可能已损坏或被篡改')
        }
      }
    }

    // 2. 确定恢复范围：默认仅恢复当前工作区实体表，全局表需显式 restoreGlobal === true。
    //    new_workspace 只导入实体数据到全新工作区，不复制 projects/settings/smoke 等全局表。
    const restoreGlobal = mode === 'overwrite' && body.restoreGlobal === true
    const targetTableNames = Object.keys(domainSpec.tables).filter((name) => restoreGlobal || !GLOBAL_BACKUP_TABLES.has(name))

    let newWorkspace: { workspaceId: string; title: string; path: string } | null = null
    let restoreProjectId = activeProjectId
    let targetStore = store
    if (mode === 'new_workspace') {
      const registry = rc.ctx.workspaceRegistry
      if (!registry || typeof registry.create !== 'function') {
        throw new HttpError(503, '当前宿主未提供工作区注册能力，无法自动新建工作区；请先手动创建一个空白 DSH 工作区，到该工作区后用「覆盖当前工作区」导入。')
      }
      const dir = join(artifactsRoot(), 'imported-workspaces', `imported-${Date.now()}-${randomBytes(3).toString('hex')}`)
      await mkdir(dir, { recursive: true, mode: 0o700 })
      // 标题用于用户识别工作区，按宿主本地时间展示；UTC 会让东八区用户看到早 8 小时的时间。
      const createdNow = new Date()
      const localStamp = `${createdNow.getFullYear()}-${String(createdNow.getMonth() + 1).padStart(2, '0')}-${String(createdNow.getDate()).padStart(2, '0')} ${String(createdNow.getHours()).padStart(2, '0')}:${String(createdNow.getMinutes()).padStart(2, '0')}`
      const defaultTitle = `导入备份 · ${localStamp}`
      let created: { id?: string; title?: string; path?: string; name?: string } | undefined
      try {
        created = await registry.create(dir, defaultTitle)
      } catch (error) {
        await rm(dir, { recursive: true, force: true }).catch(() => undefined)
        throw new HttpError(500, `自动新建工作区失败：${toErrorMessage(error)}`)
      }
      const newId = typeof created?.id === 'string' ? created.id.trim() : ''
      if (!newId) {
        await rm(dir, { recursive: true, force: true }).catch(() => undefined)
        throw new HttpError(500, '自动新建工作区失败：宿主未返回工作区 ID，本次未导入任何数据')
      }
      if (newId === activeProjectId) throw new HttpError(500, '自动新建工作区失败：宿主返回了当前工作区 ID，本次未导入任何数据')
      // 宿主复用的工作区若已有业务数据则拒绝，避免把新工作区当覆盖目标。
      for (const name of targetTableNames) {
        for await (const [key, value] of domain.table<Record<string, unknown>>(name).entries()) {
          if (!value || typeof value !== 'object' || Array.isArray(value)) continue
          const rawPid = (value as { projectId?: unknown }).projectId
          const effectivePid = typeof rawPid === 'string' && rawPid.trim() ? rawPid.trim() : DEFAULT_PROJECT_ID
          if (effectivePid === newId) throw new HttpError(409, `导入中止：新建工作区 ${newId} 中已存在业务记录（${name}/${key}），未写入任何数据`)
        }
      }
      const createdTitle = typeof created?.title === 'string' && created.title.trim() ? created.title.trim() : typeof created?.name === 'string' && created.name.trim() ? created.name.trim() : defaultTitle
      newWorkspace = { workspaceId: newId, title: createdTitle, path: typeof created?.path === 'string' && created.path.trim() ? created.path : dir }
      restoreProjectId = newId
      targetStore = createScopedDomain(domain, newId)
    } else if (!restoreGlobal) {
      // 2.5 跨工作区编号冲突预检（覆盖当前工作区）：实体主键在存储层全局共享，直接导入会把源工作区同编号记录改写归属。
      // 为避免静默覆盖其它工作区数据，恢复前发现任何归属不同的同键记录即整体拒绝、不写入任何数据。
      const crossWorkspaceConflicts: string[] = []
      for (const name of targetTableNames) {
        const rawTable = domain.table<Record<string, unknown>>(name)
        for (const key of Object.keys(normalizedTables[name] ?? {})) {
          const existing = await rawTable.get(key)
          if (!existing || typeof existing !== 'object' || Array.isArray(existing)) continue
          const rawPid = (existing as { projectId?: unknown }).projectId
          const existingPid = typeof rawPid === 'string' && rawPid.trim() ? rawPid.trim() : DEFAULT_PROJECT_ID
          if (existingPid !== activeProjectId) {
            crossWorkspaceConflicts.push(`${name}/${key}`)
            if (crossWorkspaceConflicts.length >= 3) break
          }
        }
        if (crossWorkspaceConflicts.length >= 3) break
      }
      if (crossWorkspaceConflicts.length > 0) {
        throw new HttpError(
          409,
          `恢复中止：备份中的编号与其它工作区已有记录冲突（${crossWorkspaceConflicts.join('、')} 等）。为避免覆盖其它工作区数据，本次未写入任何记录；请改选「导入到新建空白工作区」自动分配新编号，或改选「覆盖当前工作区」恢复本工作区自己的备份。`,
        )
      }
    }

    // 3. 覆盖恢复前自动生成当前数据快照（内存 + 落盘）；新建空白工作区无需快照。
    const snapshotTables: Record<string, Record<string, unknown>> = {}
    let snapshotName = ''
    let snapshotPath = ''
    if (mode === 'overwrite') {
      for (const name of targetTableNames) {
        const table = store.table<Record<string, unknown>>(name)
        const rows: Record<string, unknown> = {}
        for await (const [key, value] of table.entries()) rows[key] = value as Record<string, unknown>
        snapshotTables[name] = rows
      }
      snapshotName = `snapshot-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.json`
      const backupsDir = join(artifactsRoot(), 'backups')
      snapshotPath = join(backupsDir, snapshotName)
      await mkdir(backupsDir, { recursive: true, mode: 0o700 })
      // 快照与手动备份共用恢复入口：校验和必须覆盖 domainSpec 的全部表（全局表补空对象），
      // 否则下载的快照会因缺少 projects/settings 而在恢复时被误判为「校验和不匹配」。
      const snapshotChecksumTables: Record<string, Record<string, unknown>> = {}
      for (const name of Object.keys(domainSpec.tables)) snapshotChecksumTables[name] = snapshotTables[name] ?? {}
      await writeFile(
        snapshotPath,
        JSON.stringify({
          formatVersion: 1,
          exportedAt: nowIso(),
          workspaceId: activeProjectId,
          checksum: computeBackupChecksum(snapshotChecksumTables),
          tables: snapshotTables,
        }, null, 2),
        { encoding: 'utf8', mode: 0o600 },
      )
    }

    // 4. 新建工作区导入：确定性重映射实体主键及全部引用，避免与源/其它工作区已有编号冲突。
    let tableRowsByName: Record<string, Record<string, unknown>> = normalizedTables
    if (newWorkspace) {
      const strictPrefixByTable: Record<string, string> = {
        docs: 'DOC',
        testpoints: 'TP',
        cases: 'CASE',
        functionmodules: 'MOD',
        businessrules: 'BR',
        interfaces: 'API',
        environments: 'ENV',
        defects: 'BUG',
        casespecs: 'CSPEC',
        casespecsuggestions: 'CSUG',
        webscripts: 'WEB',
        scenarios: 'SCN',
        fixtures: 'FIX',
        dbconnections: 'DB',
        sqlsnippets: 'SQL',
        webflows: 'FLOW',
        perfscenarios: 'PERF',
        perfdatasets: 'PDATA',
        perfplans: 'PPLAN',
        perfcollectors: 'PCOLL',
        devices: 'DEV',
        appscripts: 'APP',
        appflows: 'AFLOW',
        suites: 'SUITE',
        plans: 'PLAN',
        clarifications: 'CLAR',
        experiences: 'EXP',
        listviews: 'VIEW',
        automationbatches: 'ABATCH',
        perfbaselines: 'PBASE',
        contractsources: 'CSRC',
        contractimportsessions: 'CIMP',
        runs: 'RUN',
      }
      const loosePrefixByTable: Record<string, string> = {
        auditlogs: 'AUD',
        importrecords: 'IMP',
        generationrecords: 'GEN',
        aigenerations: 'AIGEN',
        aiinvocations: 'AICALL',
        aiwritebatches: 'AIWB',
        batchruns: 'BRUN',
        dependencymaps: 'MAP',
      }
      const strictPrefixes = new Set(Object.values(strictPrefixByTable))
      const rawKeys = new Set<string>()
      const maxByPrefix = new Map<string, number>()
      for (const name of Object.keys(domainSpec.tables)) {
        for await (const [key] of domain.table<Record<string, unknown>>(name).entries()) {
          rawKeys.add(key)
          const parts = /^([A-Z]+)-(\d+)$/.exec(key)
          if (parts && strictPrefixes.has(parts[1])) maxByPrefix.set(parts[1], Math.max(maxByPrefix.get(parts[1]) ?? 0, Number(parts[2])))
        }
      }
      const tokenMap = new Map<string, string>()
      const oldWorkspaceId =
        typeof (backup as { workspaceId?: unknown }).workspaceId === 'string'
          ? String((backup as { workspaceId?: unknown }).workspaceId).trim()
          : ''
      if (oldWorkspaceId && oldWorkspaceId !== restoreProjectId) tokenMap.set(oldWorkspaceId, restoreProjectId)
      for (const name of targetTableNames) {
        for (const row of Object.values(normalizedTables[name] ?? {})) {
          if (!row || typeof row !== 'object' || Array.isArray(row)) continue
          const pid = (row as { projectId?: unknown }).projectId
          if (typeof pid === 'string' && pid.trim() && pid.trim() !== restoreProjectId) tokenMap.set(pid.trim(), restoreProjectId)
        }
      }
      const usedKeys = new Set<string>()
      for (const name of targetTableNames) {
        const prefix = strictPrefixByTable[name]
        if (!prefix) continue
        const oldKeys = Object.keys(normalizedTables[name] ?? {})
          .filter((key) => new RegExp(`^${prefix}-\\d+$`).test(key))
          .sort((a, b) => Number(a.slice(prefix.length + 1)) - Number(b.slice(prefix.length + 1)))
        for (const oldKey of oldKeys) {
          let n = (maxByPrefix.get(prefix) ?? 0) + 1
          let candidate = `${prefix}-${String(n).padStart(3, '0')}`
          while (rawKeys.has(candidate) || usedKeys.has(candidate) || tokenMap.has(candidate)) {
            n += 1
            candidate = `${prefix}-${String(n).padStart(3, '0')}`
          }
          maxByPrefix.set(prefix, n)
          usedKeys.add(candidate)
          tokenMap.set(oldKey, candidate)
        }
      }
      const hashToken = (oldKey: string, prefix: string): string => {
        for (let salt = 0; salt < 64; salt += 1) {
          const candidate = `${prefix}-${createHash('sha256').update(`${oldKey}#${salt}`).digest('hex').slice(0, 8).toUpperCase()}`
          if (!rawKeys.has(candidate) && !usedKeys.has(candidate) && !tokenMap.has(candidate)) return candidate
        }
        throw new HttpError(500, `无法为备份记录 ${oldKey} 生成唯一编号，本次未写入任何数据，请稍后重试`)
      }
      for (const name of targetTableNames) {
        if (strictPrefixByTable[name] || name === 'interfacecontractsnapshots') continue
        const prefix = loosePrefixByTable[name] ?? 'REF'
        for (const oldKey of Object.keys(normalizedTables[name] ?? {})) {
          if (tokenMap.has(oldKey)) continue
          const candidate = hashToken(oldKey, prefix)
          usedKeys.add(candidate)
          tokenMap.set(oldKey, candidate)
        }
      }
      const escapeRegExp = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      const buildReplacer = (): ((text: string) => string) => {
        const ordered = Array.from(tokenMap.entries()).sort((a, b) => b[0].length - a[0].length)
        const pattern = ordered.length > 0 ? new RegExp(ordered.map(([token]) => escapeRegExp(token)).join('|'), 'g') : null
        return (text: string) => (pattern ? text.replace(pattern, (matched) => tokenMap.get(matched) ?? matched) : text)
      }
      let replaceTokens = buildReplacer()
      // 合同快照使用「合同来源-接口」组合键，先整体替换再补映射；无法映射时退回安全哈希键。
      for (const oldKey of Object.keys(normalizedTables['interfacecontractsnapshots'] ?? {})) {
        let mappedKey = replaceTokens(oldKey)
        if (mappedKey === oldKey) mappedKey = hashToken(oldKey, 'SNAP')
        tokenMap.set(oldKey, mappedKey)
        usedKeys.add(mappedKey)
      }
      replaceTokens = buildReplacer()
      const transformValue = (input: unknown): unknown => {
        if (typeof input === 'string') return replaceTokens(input)
        if (Array.isArray(input)) return input.map(transformValue)
        if (input && typeof input === 'object') {
          const output: Record<string, unknown> = {}
          for (const [key, value] of Object.entries(input as Record<string, unknown>)) output[replaceTokens(key)] = transformValue(value)
          return output
        }
        return input
      }
      const remappedTables: Record<string, Record<string, unknown>> = {}
      for (const name of targetTableNames) {
        const remappedRows: Record<string, unknown> = {}
        for (const [oldKey, rawValue] of Object.entries(normalizedTables[name] ?? {})) {
          const newKey = tokenMap.get(oldKey) ?? replaceTokens(oldKey)
          const value = transformValue(rawValue) as Record<string, unknown>
          value.id = newKey
          remappedRows[newKey] = value
        }
        remappedTables[name] = remappedRows
      }
      tableRowsByName = remappedTables
    }

    // 4. 逐表写入，中途任何失败自动从内存快照完整回滚
    const counts: Record<string, number> = {}
    const touchedTables: string[] = []
    try {
      for (const name of targetTableNames) {
        touchedTables.push(name)
        const table = targetStore.table<Record<string, unknown>>(name)
        const rows = tableRowsByName[name] ?? {}
        if (name !== 'auditlogs') {
          const keys: string[] = []
          for await (const [key] of table.entries()) keys.push(key)
          for (const key of keys) {
            if (name === 'settings' && isExcludedSecuritySettingKey(key)) continue
            await table.delete?.(key)
          }
        }
        let written = 0
        for (const [key, value] of Object.entries(rows)) {
          if (name === 'settings' && isExcludedSecuritySettingKey(key)) continue
          let nextVal = value as Record<string, unknown>
          if (name === 'plans' || name === 'perfplans') {
            nextVal = { ...nextVal, enabled: false, paused: true, status: 'paused', authCredentialId: null }
          }
          await table.put(key, nextVal)
          written += 1
        }
        counts[name] = written
      }
      if (mode === 'new_workspace') {
        await saveWorkspaceSecurityConfig(domain, restoreProjectId, workspaceSecurityConfigSchema.parse({}))
      }
      await ensureDefaultProject(domain)
    } catch (error) {
      for (const name of touchedTables) {
        try {
          const table = targetStore.table<Record<string, unknown>>(name)
          const currentKeys: string[] = []
          for await (const [key] of table.entries()) currentKeys.push(key)
          for (const key of currentKeys) {
            if (name === 'settings' && isExcludedSecuritySettingKey(key)) continue
            await table.delete?.(key)
          }
          for (const [key, value] of Object.entries(snapshotTables[name] ?? {})) {
            if (name === 'settings' && isExcludedSecuritySettingKey(key)) continue
            await table.put(key, value as Record<string, unknown>)
          }
        } catch {
          // 尽量回滚全部已触及表
        }
      }
      await writeAudit('backup.restore_failed', activeProjectId, `恢复失败已回滚，耗时=${Date.now() - startedAtMs}ms，快照=${snapshotName || '无（新建工作区）'}`).catch(() => undefined)
      throw error
    }

    // 4.1 覆盖恢复：所有计划一律暂停、清空 authCredentialId 之后，再作废当前工作区的全部计划授权凭证，
    // 避免旧凭证被重新挂回已暂停计划直接启用；凭证本身也不会进入备份。
    // 新建工作区导入不触碰源工作区的计划与凭证，恢复后的计划也不带 authCredentialId。
    if (mode === 'overwrite') {
      for await (const [key, raw] of domain.table<Record<string, unknown>>('settings').entries()) {
        if (!(key.startsWith('cred-') || key.startsWith('cred:'))) continue
        const cred = unwrapSettingValue<{ id?: string; kind?: string; projectId?: string; revokedAt?: string | null }>(raw)
        if (!cred || cred.kind !== 'l2_plan_auth') continue
        if (cred.projectId && cred.projectId !== activeProjectId) continue
        if (cred.revokedAt) continue
        await domain.table<Record<string, unknown>>('settings').put(key, { key, value: { ...cred, revokedAt: nowIso() } })
      }
    }

    const missingCredentials: Array<{ kind: 'environment' | 'db'; id: string; name: string }> = []
    for (const env of await collect(targetStore.table<{ id: string; name: string; variables: Array<{ secret?: boolean }> }>('environments'))) {
      if (env.variables.some((v) => v.secret)) {
        missingCredentials.push({ kind: 'environment', id: env.id, name: env.name })
      }
    }
    for (const db of await collect(targetStore.table<{ id: string; name: string; passwordCredentialKey?: string }>('dbconnections'))) {
      if (db.passwordCredentialKey) {
        missingCredentials.push({ kind: 'db', id: db.id, name: db.name })
      }
    }
    const totalWritten = Object.values(counts).reduce((a, b) => a + b, 0)
    if (newWorkspace) {
      // 把新工作区并入登记清单：若清单尚未初始化，至少保留当前工作区（默认演示工作区除外）与新工作区。
      try {
        const settingsTbl = domain.table<Record<string, unknown>>('settings')
        const rawRegistry = await settingsTbl.get(REGISTERED_WORKSPACES_KEY)
        const registryValue = unwrapSettingValue<{ workspaceIds?: unknown }>(rawRegistry)
        const workspaceIds = Array.isArray(registryValue?.workspaceIds)
          ? registryValue!.workspaceIds.filter((item): item is string => typeof item === 'string')
          : []
        if (workspaceIds.length === 0 && activeProjectId !== DEFAULT_PROJECT_ID) workspaceIds.push(activeProjectId)
        if (!workspaceIds.includes(newWorkspace.workspaceId)) workspaceIds.push(newWorkspace.workspaceId)
        await settingsTbl.put(REGISTERED_WORKSPACES_KEY, {
          key: REGISTERED_WORKSPACES_KEY,
          value: { workspaceIds: Array.from(new Set(workspaceIds)), updatedAt: nowIso() },
        })
      } catch {
        // 登记清单落库失败不阻断导入：前端收到 newWorkspace 后会再做一次幂等登记。
      }
    }
    await writeAudit(
      'backup.restore',
      restoreProjectId,
      `恢复表=${targetTableNames.length} 记录=${totalWritten} 耗时=${Date.now() - startedAtMs}ms${snapshotName ? ` 快照=${snapshotName}` : ` 导入至新工作区=${restoreProjectId}`}`,
      restoreProjectId,
    ).catch(() => undefined)
    send(res, 200, {
      ok: true,
      restoredAt: nowIso(),
      counts,
      ...(snapshotName ? { snapshotName, snapshotPath, snapshotDownloadUrl: `/tp/api/backup/snapshots/${snapshotName}` } : {}),
      plansPaused: true,
      missingCredentials,
      ...(newWorkspace ? { newWorkspace } : {}),
    })
    return true
  }

  /* ---------------- 测试夹具（v1.2） ---------------- */

  if (method === 'GET' && path === '/tp/api/fixtures') {
    const items = (await collect(fixtures)).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    send(res, 200, { ok: true, items, total: items.length })
    return true
  }

  if (method === 'POST' && path === '/tp/api/fixtures') {
    const input = fixtureCreate.safeParse(await readJson(req))
    if (!input.success) throw new HttpError(422, formatZodIssue(input.error.issues))
    const steps = await normalizeScenarioSteps(input.data.steps ?? [], (key) => Promise.resolve(interfaces.get(key)).then((v) => v ?? null))
    const afterSteps = await normalizeScenarioSteps(input.data.afterSteps ?? [], (key) => Promise.resolve(interfaces.get(key)).then((v) => v ?? null))
    const at = nowIso()
    const id = await nextEntityId(domain, DEFAULT_PROJECT_ID, 'fixture')
    const item: Fixture = {
      id,
      projectId: activeProjectId,
      name: input.data.name,
      description: input.data.description ?? '',
      before: input.data.before ?? '',
      after: input.data.after ?? '',
      steps,
      afterSteps,
      createdAt: at,
      updatedAt: at,
      createdBy: createdByOf(req),
    }
    await fixtures.put(id, item)
    send(res, 201, { ok: true, item })
    return true
  }

  if (method === 'PATCH' && /^\/tp\/api\/fixtures\/[^/]+$/.test(path)) {
    const id = decodeURIComponent(path.slice('/tp/api/fixtures/'.length))
    const current = (await fixtures.get(id)) ?? null
    if (!current) throw new HttpError(404, `测试夹具不存在：${id}`)
    const rawBody = (await readJson(req)) as Record<string, unknown>
    assertVersionMatch(current, rawBody?.expectedVersion ?? rawBody?.version)
    const input = fixturePatch.safeParse(rawBody)
    if (!input.success) throw new HttpError(422, formatZodIssue(input.error.issues))
    const steps =
      input.data.steps === undefined
        ? current.steps
        : await normalizeScenarioSteps(input.data.steps, (key) => Promise.resolve(interfaces.get(key)).then((v) => v ?? null))
    const afterSteps =
      input.data.afterSteps === undefined
        ? (current.afterSteps ?? [])
        : await normalizeScenarioSteps(input.data.afterSteps, (key) => Promise.resolve(interfaces.get(key)).then((v) => v ?? null))
    const item: Fixture = { ...current, ...input.data, steps, afterSteps, updatedAt: nowIso(), version: nextVersion(current) }
    await fixtures.put(id, item)
    send(res, 200, { ok: true, item })
    return true
  }

  if (method === 'DELETE' && /^\/tp\/api\/fixtures\/[^/]+$/.test(path)) {
    const id = decodeURIComponent(path.slice('/tp/api/fixtures/'.length))
    if (!(await fixtures.get(id))) throw new HttpError(404, `测试夹具不存在：${id}`)
    const referencing = (await collect(scenarios)).filter((scenario) => scenario.fixtureId === id)
    if (referencing.length > 0) {
      throw new HttpError(409, `测试夹具正被节点流引用：${referencing.map((scenario) => scenario.id).join('、')}，请先解除引用后再删除`)
    }
    await fixtures.delete?.(id)
    send(res, 200, { ok: true, id })
    return true
  }

  /* ---------------- 测试套件（v1.2）：组合节点流并执行 ---------------- */

  if (method === 'GET' && path === '/tp/api/suites') {
    const kindFilter = url.searchParams.get('kind')?.trim() ?? ''
    const kindSet = kindFilter ? new Set(kindFilter.split(',').map((s) => s.trim()).filter(Boolean)) : null
    const q = (url.searchParams.get('q') ?? '').trim().toLowerCase()
    const items = (await collect(suites))
      .filter((suite) => (!kindSet || kindSet.has(suite.kind)) && (!q || `${suite.id} ${suite.name} ${suite.description ?? ''}`.toLowerCase().includes(q)))
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    send(res, 200, { ok: true, ...optionalPaginateItems(items, url.searchParams) })
    return true
  }

  if (method === 'POST' && path === '/tp/api/suites') {
    const input = suiteCreate.safeParse(await readJson(req))
    if (!input.success) throw new HttpError(422, formatZodIssue(input.error.issues))
    const kind = input.data.kind ?? 'scenario'
    await assertConfirmedSuiteScripts(
      tableOf,
      kind,
      {
        scenarioIds: input.data.scenarioIds ?? [],
        webScriptIds: input.data.webScriptIds ?? [],
        appScriptIds: input.data.appScriptIds ?? [],
      },
      kind === 'app',
    )
    const at = nowIso()
    const id = await nextEntityId(domain, DEFAULT_PROJECT_ID, 'suite')
    const item: Suite = {
      id,
      projectId: activeProjectId,
      name: input.data.name,
      description: input.data.description ?? '',
      kind,
      scenarioIds: input.data.scenarioIds ?? [],
      webScriptIds: input.data.webScriptIds ?? [],
      ...(input.data.traceMode ? { traceMode: input.data.traceMode } : {}),
      ...(input.data.browsers && input.data.browsers.length > 0 ? { browsers: Array.from(new Set(input.data.browsers)) } : {}),
      appScriptIds: input.data.appScriptIds ?? [],
      retryCount: input.data.retryCount ?? 0,
      createdAt: at,
      updatedAt: at,
      createdBy: createdByOf(req),
      version: 1,
    }
    await suites.put(id, item)
    send(res, 201, { ok: true, item })
    return true
  }

  if (method === 'PATCH' && /^\/tp\/api\/suites\/[^/]+$/.test(path)) {
    const id = decodeURIComponent(path.slice('/tp/api/suites/'.length))
    const current = (await suites.get(id)) ?? null
    if (!current) throw new HttpError(404, `测试套件不存在：${id}`)
    const rawBody = (await readJson(req)) as Record<string, unknown>
    assertVersionMatch(current, rawBody?.expectedVersion ?? rawBody?.version)
    const input = suitePatch.safeParse(rawBody)
    if (!input.success) throw new HttpError(422, formatZodIssue(input.error.issues))
    const nextKind = input.data.kind ?? current.kind
    const nextScenarioIds = input.data.scenarioIds ?? current.scenarioIds
    const nextWebScriptIds = input.data.webScriptIds ?? current.webScriptIds
    const nextAppScriptIds = input.data.appScriptIds ?? current.appScriptIds
    await assertConfirmedSuiteScripts(
      tableOf,
      nextKind,
      { scenarioIds: nextScenarioIds, webScriptIds: nextWebScriptIds, appScriptIds: nextAppScriptIds },
      nextKind === 'app',
    )
    const { expectedVersion: _ev, ...patch } = input.data as typeof input.data & { expectedVersion?: number }
    const item: Suite = { ...current, ...patch, updatedAt: nowIso(), version: nextVersion(current) }
    await suites.put(id, item)
    send(res, 200, { ok: true, item })
    return true
  }

  if (method === 'DELETE' && /^\/tp\/api\/suites\/[^/]+$/.test(path)) {
    const id = decodeURIComponent(path.slice('/tp/api/suites/'.length))
    const current = (await suites.get(id)) ?? null
    if (!current) throw new HttpError(404, `测试套件不存在：${id}`)
    const referencingPlans = (await collect(plans)).filter((plan) => plan.suiteId === id)
    if (referencingPlans.length > 0) {
      throw new HttpError(409, `测试套件正被测试计划引用：${referencingPlans.map((plan) => plan.id).join('、')}，请先解除引用后再删除`)
    }
    await suites.delete?.(id)
    send(res, 200, { ok: true, id })
    return true
  }

  const runAppSuiteScripts = async (
    suite: Suite,
    opts: { deviceId?: string; appiumUrl?: string; appProfileId?: string; credentialId?: string; variables?: Record<string, string>; timeoutMs?: number },
  ): Promise<Array<{ scriptId: string; runId: string; status: string; error: string | null }>> => {
    const baseOrigin = req.headers.host ? `http://${req.headers.host}` : ''
    if (!baseOrigin) throw new HttpError(503, '宿主服务地址尚未就绪，稍后重试')
    const results: Array<{ scriptId: string; runId: string; status: string; error: string | null }> = []
    for (const scriptId of suite.appScriptIds) {
      const response = await fetch(`${baseOrigin}/tp/api/appscripts/${encodeURIComponent(scriptId)}/run`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-tp-token': token,
          ...(suite.projectId ? { 'x-tp-workspace': suite.projectId } : {}),
        },
        body: JSON.stringify({
          deviceId: opts.deviceId,
          appiumUrl: opts.appiumUrl,
          appProfileId: opts.appProfileId,
          credentialId: opts.credentialId,
          variables: opts.variables,
          timeoutMs: opts.timeoutMs,
        }),
      })
      const data = (await response.json().catch(() => ({}))) as { error?: string; run?: Run }
      if (!response.ok || !data.run) {
        throw new HttpError(response.status >= 400 ? response.status : 502, data.error ?? 'APP 用例执行失败')
      }
      results.push({ scriptId, runId: data.run.id, status: data.run.status, error: data.run.error ?? null })
    }
    return results
  }

  if (method === 'POST' && /^\/tp\/api\/suites\/[^/]+\/run$/.test(path)) {
    const id = decodeURIComponent(path.slice('/tp/api/suites/'.length, path.length - '/run'.length))
    const suite = (await suites.get(id)) ?? null
    if (!suite) throw new HttpError(404, `测试套件不存在：${id}`)
    await assertConfirmedSuiteScripts(tableOf, suite.kind, suite, true)
    const body = (await readJson(req).catch(() => ({}))) as {
      environmentId?: unknown
      variables?: unknown
      timeoutMs?: unknown
      deviceId?: unknown
      appiumUrl?: unknown
      appProfileId?: unknown
      credentialId?: unknown
      browsers?: unknown
    }
    const variables =
      body.variables && typeof body.variables === 'object' && !Array.isArray(body.variables)
        ? (body.variables as Record<string, string>)
        : undefined
    const timeoutMs = typeof body.timeoutMs === 'number' ? body.timeoutMs : undefined
    const maxRetries = Math.min(Math.max(suite.retryCount ?? 0, 0), 3)
    const batchStartAt = nowIso()
    const batchId = `BRUN-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
    const batchRunsTbl = tableOf<BatchRun>('batchruns')
    const executeWithRetry = async <T extends { runId: string; status: string; error?: string | null }>(
      scriptIds: string[],
      runOne: (scriptId: string) => Promise<T>,
    ): Promise<{ batchRun: BatchRun; results: Array<T & { retryCount: number; flaky: boolean }> }> => {
      const batch: BatchRun = {
        id: batchId,
        projectId: activeProjectId,
        kind: 'suite',
        scope: suite.kind,
        suiteId: suite.id,
        status: 'running',
        childRunIds: [],
        counts: { total: scriptIds.length, passed: 0, failed: 0, canceled: 0, interrupted: 0 },
        createdAt: batchStartAt,
        updatedAt: batchStartAt,
        finishedAt: null,
      }
      await batchRunsTbl.put(batch.id, batch)

      const finalResults: Array<T & { retryCount: number; flaky: boolean }> = []
      const childRunIds: string[] = []
      try {
        for (const scriptId of scriptIds) {
          let lastEntry: T | null = null
          let attemptsUsed = 0
          for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
            attemptsUsed = attempt
            const resItem = await runOne(scriptId)
            lastEntry = resItem
            childRunIds.push(resItem.runId)
            const isFlakyPass = attempt > 0 && resItem.status === 'passed'
            const existingRun = await runs.get(resItem.runId)
            if (existingRun) {
              const patchedRun: Run = {
                ...existingRun,
                parentBatchId: batch.id,
                retryCount: attempt,
                flaky: isFlakyPass,
                updatedAt: nowIso(),
              }
              await runs.put(resItem.runId, patchedRun)
              if (resItem.status === 'passed' || attempt === maxRetries) {
                await recomputeCasesForRun(tableOf, patchedRun)
              }
            }
            if (resItem.status === 'passed') break
          }
          if (lastEntry) {
            finalResults.push({
              ...lastEntry,
              retryCount: attemptsUsed,
              flaky: attemptsUsed > 0 && lastEntry.status === 'passed',
            })
          }
        }
      } catch (err) {
        const failedAt = nowIso()
        await batchRunsTbl.put(batch.id, {
          ...batch,
          childRunIds,
          counts: {
            total: scriptIds.length,
            passed: finalResults.filter((r) => r.status === 'passed').length,
            failed: Math.max(1, scriptIds.length - finalResults.filter((r) => r.status === 'passed').length),
            canceled: finalResults.filter((r) => r.status === 'canceled').length,
            interrupted: finalResults.filter((r) => r.status === 'interrupted').length,
          },
          status: 'failed',
          updatedAt: failedAt,
          finishedAt: failedAt,
        })
        throw err
      }

      const passed = finalResults.filter((r) => r.status === 'passed').length
      const failed = finalResults.filter((r) => r.status === 'failed' || r.status === 'error').length
      const canceled = finalResults.filter((r) => r.status === 'canceled').length
      const interrupted = finalResults.filter((r) => r.status === 'interrupted').length
      const finishedAt = nowIso()
      const finalBatch: BatchRun = {
        ...batch,
        childRunIds,
        counts: { total: finalResults.length, passed, failed, canceled, interrupted },
        status:
          failed > 0
            ? 'failed'
            : canceled === finalResults.length && finalResults.length > 0
              ? 'canceled'
              : canceled > 0 || interrupted > 0
                ? 'partial'
                : 'passed',
        updatedAt: finishedAt,
        finishedAt,
      }
      await batchRunsTbl.put(finalBatch.id, finalBatch)
      return { batchRun: finalBatch, results: finalResults }
    }

    if (suite.kind === 'app') {
      if (suite.appScriptIds.length === 0) throw new HttpError(422, '该测试套件还没有 APP 用例')
      const { batchRun, results } = await executeWithRetry(suite.appScriptIds, async (scriptId) => {
        const list = await runAppSuiteScripts(
          { ...suite, appScriptIds: [scriptId] },
          {
            deviceId: typeof body.deviceId === 'string' ? body.deviceId : undefined,
            appiumUrl: typeof body.appiumUrl === 'string' ? body.appiumUrl : undefined,
            appProfileId: typeof body.appProfileId === 'string' ? body.appProfileId : undefined,
            credentialId: typeof body.credentialId === 'string' ? body.credentialId : undefined,
            variables,
            timeoutMs,
          },
        )
        return list[0]
      })
      send(res, 200, { ok: true, suite, batchRun, results })
      return true
    }
    if (typeof body.environmentId !== 'string' || body.environmentId.length === 0) {
      throw new HttpError(400, '执行套件需要提供环境 environmentId')
    }
    if (suite.kind === 'web') {
      if (suite.webScriptIds.length === 0) throw new HttpError(422, '该测试套件还没有 Web 用例')
      const envId = body.environmentId
      const rawBrowsers = Array.isArray(body.browsers) ? body.browsers : suite.browsers
      const validBrowsers = (Array.isArray(rawBrowsers) ? rawBrowsers : [])
        .filter((b): b is 'chromium' | 'firefox' | 'webkit' => b === 'chromium' || b === 'firefox' || b === 'webkit')
      const browsers: Array<'chromium' | 'firefox' | 'webkit'> =
        validBrowsers.length > 0 ? Array.from(new Set(validBrowsers)) : ['chromium']
      const matrixTargets = browsers.flatMap((browser) => suite.webScriptIds.map((scriptId) => `${browser}::${scriptId}`))
      const { batchRun, results } = await executeWithRetry(matrixTargets, async (targetKey) => {
        const [browser, scriptId] = targetKey.split('::') as ['chromium' | 'firefox' | 'webkit', string]
        const list = await runSuiteWebScriptsShared([scriptId], envId, variables, timeoutMs, suite.projectId, {
          browser,
          traceMode: suite.traceMode,
        })
        return list[0]
      })
      send(res, 200, { ok: true, suite, browsers, batchRun, results })
      return true
    }
    if (suite.scenarioIds.length === 0) throw new HttpError(422, '该测试套件还没有节点流')
    const envId = body.environmentId
    const { batchRun, results } = await executeWithRetry(suite.scenarioIds, async (scriptId) => {
      const list = await runSuiteScenarios([scriptId], envId, variables, timeoutMs, suite.projectId)
      return list[0]
    })
    send(res, 200, { ok: true, suite, batchRun, results })
    return true
  }

  /* ---------------- 执行计划（v1.2）：保存套件与执行时间，支持立即执行 ---------------- */

  const assertNonProdAppSchedule = async (
    suiteId: string | null,
    environmentId: string | null,
    appProfileId: string | null | undefined,
  ): Promise<void> => {
    if (!suiteId) return
    const suite = (await suites.get(suiteId)) ?? null
    if (!suite || suite.kind !== 'app') return
    if (environmentId) {
      const env = (await environments.get(environmentId)) ?? null
      if ((env as (typeof env & { envTag?: string }) | null)?.envTag === 'prod') {
        throw new HttpError(403, 'L2 安全红线：APP 生产环境（prod）永久禁止定时执行计划', 'APP_PROD_SCHEDULE_FORBIDDEN')
      }
    }
    const profileKeyPrefixes = appProfileKeyPrefixes(activeProjectId)
    const trimmedProfileId = typeof appProfileId === 'string' ? appProfileId.trim() : ''
    if (trimmedProfileId) {
      let profile: AppProfile | null = null
      for (const prefix of profileKeyPrefixes) {
        profile = unwrapSettingValue<AppProfile>(await domain.table<unknown>('settings').get(`${prefix}${trimmedProfileId}`)) ?? null
        if (profile) break
      }
      if (!profile || profile.projectId !== activeProjectId) {
        throw new HttpError(404, `APP 被测应用档案不存在：${trimmedProfileId}`)
      }
      if (profile.envTag === 'prod') {
        throw new HttpError(
          403,
          `L2 安全红线：APP 应用档案「${profile.name}」为生产环境（prod），永久禁止定时执行计划`,
          'APP_PROD_SCHEDULE_FORBIDDEN',
        )
      }
      return
    }
    for await (const [k, row] of domain.table<unknown>('settings').entries()) {
      const v = unwrapSettingValue<AppProfile>(row)
      if (profileKeyPrefixes.some((prefix) => k.startsWith(prefix)) && v && v.projectId === activeProjectId && v.envTag === 'prod') {
        throw new HttpError(403, `L2 安全红线：工作区存在 APP 生产环境档案「${v.name}」，APP 生产环境永久禁止定时执行计划`, 'APP_PROD_SCHEDULE_FORBIDDEN')
      }
    }
  }

  if (method === 'GET' && path === '/tp/api/plans') {
    const rawItems = (await collect(plans)).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    const items = []
    for (const plan of rawItems) {
      let currentPlan = plan
      if (currentPlan.enabled) {
        const auth = await verifyPlanBinding(domain, tableOf, activeProjectId, currentPlan)
        if (!auth.ok) {
          currentPlan = { ...currentPlan, enabled: false, paused: true, lastError: auth.reason, updatedAt: nowIso() }
          await plans.put(currentPlan.id, currentPlan)
          clearPlanTimer(currentPlan.id)
        }
      }
      items.push({
        ...currentPlan,
        nextRunAt: planNextRunAt(currentPlan)?.toISOString() ?? null,
        scheduleError: planScheduleError(currentPlan),
      })
    }
    send(res, 200, { ok: true, items, total: items.length })
    return true
  }

  if (method === 'POST' && path === '/tp/api/plans') {
    const input = planCreate.safeParse(await readJson(req))
    if (!input.success) throw new HttpError(422, formatZodIssue(input.error.issues))
    if (input.data.enabled === true && isAiOrCliRequest(req)) {
      throw new HttpError(403, 'L2 安全红线：禁止 AI 或命令行启用定时执行计划，请由人工在界面确认授权', 'L2_FORBIDDEN')
    }
    const at = nowIso()
    const id = await nextEntityId(domain, DEFAULT_PROJECT_ID, 'plan')
    const item: Plan = {
      id,
      projectId: activeProjectId,
      name: input.data.name,
      suiteId: input.data.suiteId ?? null,
      environmentId: input.data.environmentId ?? null,
      cron: input.data.cron ?? '0 9 * * 1-5',
      enabled: input.data.enabled ?? false,
      paused: false,
      authCredentialId: input.data.authCredentialId ?? null,
      appProfileId: input.data.appProfileId ?? null,
      deviceId: input.data.deviceId ?? null,
      concurrency: input.data.concurrency ?? 1,
      lastRunId: null,
      lastRunAt: null,
      lastError: null,
      createdAt: at,
      updatedAt: at,
      createdBy: createdByOf(req),
      version: 1,
    }
    if (item.environmentId && !(await environments.get(item.environmentId))) {
      throw new HttpError(404, `测试环境不存在：${item.environmentId}`)
    }
    try {
      cronNext(item.cron)
    } catch (cronError) {
      throw new HttpError(422, errorText(cronError))
    }
    const createError = planScheduleError(item)
    if (item.enabled && createError) throw new HttpError(422, `启用定时执行前需先完善计划：${createError}`)
    if (item.enabled) {
      await assertNonProdAppSchedule(item.suiteId, item.environmentId, item.appProfileId)
      const auth = await verifyPlanBinding(domain, tableOf, activeProjectId, item)
      if (!auth.ok) {
        throw new HttpError(403, auth.reason, item.authCredentialId ? 'L2_CREDENTIAL_INVALID' : 'L2_CREDENTIAL_REQUIRED')
      }
    }
    await plans.put(id, item)
    schedulePlan(item)
    send(res, 201, {
      ok: true,
      item: {
        ...item,
        nextRunAt: planNextRunAt(item)?.toISOString() ?? null,
        scheduleError: planScheduleError(item),
      },
    })
    return true
  }

  if (method === 'PATCH' && /^\/tp\/api\/plans\/[^/]+$/.test(path)) {
    const id = decodeURIComponent(path.slice('/tp/api/plans/'.length))
    const current = (await plans.get(id)) ?? null
    if (!current) throw new HttpError(404, `执行计划不存在：${id}`)
    const input = planPatch.safeParse(await readJson(req))
    if (!input.success) throw new HttpError(422, formatZodIssue(input.error.issues))
    assertVersionMatch(current, input.data.expectedVersion)
    if (input.data.enabled === true && isAiOrCliRequest(req)) {
      throw new HttpError(403, 'L2 安全红线：禁止 AI 或命令行启用定时执行计划，请由人工在界面确认授权', 'L2_FORBIDDEN')
    }
    const { expectedVersion: _ev, ...patch } = input.data
    const item: Plan = { ...current, ...patch, updatedAt: nowIso(), version: nextVersion(current) }
    if (item.environmentId && !(await environments.get(item.environmentId))) {
      throw new HttpError(404, `测试环境不存在：${item.environmentId}`)
    }
    try {
      cronNext(item.cron)
    } catch (cronError) {
      throw new HttpError(422, errorText(cronError))
    }
    const patchError = planScheduleError(item)
    if (item.enabled && patchError) throw new HttpError(422, `启用定时执行前需先完善计划：${patchError}`)
    if (item.enabled) {
      await assertNonProdAppSchedule(item.suiteId, item.environmentId, item.appProfileId)
      const auth = await verifyPlanBinding(domain, tableOf, activeProjectId, item)
      if (!auth.ok) {
        const pausedPlan: Plan = { ...item, enabled: false, paused: true, lastError: auth.reason }
        await plans.put(id, pausedPlan)
        clearPlanTimer(id)
        throw new HttpError(403, auth.reason, item.authCredentialId ? 'L2_CREDENTIAL_INVALID' : 'L2_CREDENTIAL_REQUIRED')
      }
      item.paused = false
      item.lastError = null
    }
    await plans.put(id, item)
    if (item.enabled) {
      schedulePlan(item)
    } else {
      clearPlanTimer(item.id)
      if (!item.paused) await plans.put(id, { ...item, lastError: null })
    }
    send(res, 200, {
      ok: true,
      item: {
        ...item,
        nextRunAt: planNextRunAt(item)?.toISOString() ?? null,
        scheduleError: planScheduleError(item),
      },
    })
    return true
  }

  if (method === 'DELETE' && /^\/tp\/api\/plans\/[^/]+$/.test(path)) {
    const id = decodeURIComponent(path.slice('/tp/api/plans/'.length))
    const current = (await plans.get(id)) ?? null
    if (!current) throw new HttpError(404, `执行计划不存在：${id}`)
    clearPlanTimer(id)
    await plans.delete?.(id)
    send(res, 200, { ok: true })
    return true
  }

  if (method === 'POST' && /^\/tp\/api\/plans\/[^/]+\/run$/.test(path)) {
    const id = decodeURIComponent(path.slice('/tp/api/plans/'.length, path.length - '/run'.length))
    const plan = (await plans.get(id)) ?? null
    if (!plan) throw new HttpError(404, `执行计划不存在：${id}`)
    if (!plan.suiteId) throw new HttpError(422, '执行计划尚未绑定测试套件')
    const suite = (await suites.get(plan.suiteId)) ?? null
    if (!suite) throw new HttpError(404, `测试套件不存在：${plan.suiteId}`)
    await assertConfirmedSuiteScripts(tableOf, suite.kind, suite, true)
    const body = (await readJson(req).catch(() => ({}))) as {
      environmentId?: unknown
      timeoutMs?: unknown
      deviceId?: unknown
      appiumUrl?: unknown
      appProfileId?: unknown
      credentialId?: unknown
      browsers?: unknown
    }
    const environmentId =
      typeof body.environmentId === 'string' && body.environmentId.length > 0
        ? body.environmentId
        : plan.environmentId
    if (suite.kind !== 'app' && !environmentId) throw new HttpError(400, '立即执行需要提供环境 environmentId')
    let results: Array<{ runId: string; status: string }>
    if (suite.kind === 'app') {
      if (suite.appScriptIds.length === 0) throw new HttpError(422, '绑定的测试套件还没有 APP 脚本')
      results = await runAppSuiteScripts(suite, {
        deviceId: typeof body.deviceId === 'string' ? body.deviceId : plan.deviceId ?? undefined,
        appiumUrl: typeof body.appiumUrl === 'string' ? body.appiumUrl : undefined,
        appProfileId: typeof body.appProfileId === 'string' ? body.appProfileId : undefined,
        credentialId: typeof body.credentialId === 'string' ? body.credentialId : undefined,
        timeoutMs: typeof body.timeoutMs === 'number' ? body.timeoutMs : undefined,
      })
    } else if (suite.kind === 'web') {
      if (suite.webScriptIds.length === 0) throw new HttpError(422, '绑定的测试套件还没有 Web 用例')
      results = await runSuiteWebScriptsShared(
        suite.webScriptIds,
        environmentId as string,
        undefined,
        typeof body.timeoutMs === 'number' ? body.timeoutMs : undefined,
        suite.projectId,
      )
    } else {
      if (suite.scenarioIds.length === 0) throw new HttpError(422, '绑定的测试套件还没有节点流')
      results = await runSuiteScenarios(
        suite.scenarioIds,
        environmentId as string,
        undefined,
        typeof body.timeoutMs === 'number' ? body.timeoutMs : undefined,
        suite.projectId,
      )
    }
    const updated: Plan = {
      ...plan,
      lastRunId: results.at(-1)?.runId ?? null,
      lastRunAt: nowIso(),
      lastError: null,
      updatedAt: nowIso(),
    }
    await plans.put(plan.id, updated)
    schedulePlan(updated)
    send(res, 200, { ok: true, plan: updated, results })
    return true
  }

  if (method === 'GET' && path === '/tp/api/defects/export') {
    const all: Defect[] = []
    for await (const [, item] of tableOf<Defect>('defects').entries()) all.push(item)
    const sorted = all.sort((a, b) => a.id.localeCompare(b.id))
    const label: Record<string, string> = { blocker: '阻断', critical: '严重', normal: '一般', minor: '轻微' }
    const lines = [
      '# 缺陷台账',
      '',
      `- 导出时间：${nowIso()}`,
      `- 缺陷总数：${sorted.length}（未关闭 ${sorted.filter((item) => item.status !== 'closed').length}）`,
      '',
      '| 编号 | 标题 | 严重级 | 状态 | 关联运行 | 更新时间 |',
      '| --- | --- | --- | --- | --- | --- |',
      ...sorted.map((item) =>
        `| ${item.id} | ${item.title.replace(/\|/g, '\\|')} | ${label[item.severity] ?? item.severity} | ${item.status} | ${item.runId ?? '-'} | ${item.updatedAt} |`,
      ),
      '',
      '## 明细',
      '',
      ...sorted.flatMap((item) => [
        `### ${item.id} ${item.title}`,
        '',
        `- 严重级：${label[item.severity] ?? item.severity}；状态：${item.status}`,
        `- 关联运行：${item.runId ?? '-'}`,
        ...(item.description ? [`- 描述：${item.description}`] : []),
        ...(item.expected ? [`- 预期：${item.expected}`] : []),
        ...(item.actual ? [`- 实际：${item.actual}`] : []),
        ...(item.steps.length > 0 ? ['- 复现步骤：', ...item.steps.map((step, index) => `  ${index + 1}. ${step.replace(/^\s*\d+[.、)]\s+/, '')}`)] : []),
        '',
      ]),
    ]
    send(res, 200, {
      ok: true,
      filename: `defects-${new Date().toISOString().slice(0, 10)}.md`,
      contentType: 'text/markdown; charset=utf-8',
      count: sorted.length,
      content: lines.join('\n'),
    })
    return true
  }

  if (method === 'GET' && path === '/tp/api/defects') {
    const status = url.searchParams.get('status')
    const severity = url.searchParams.get('severity')
    const q = url.searchParams.get('q')?.trim().toLowerCase() ?? ''
    const assignee = url.searchParams.get('assignee')?.trim() ?? ''
    const all = await collect(defects)
    const filtered = sortItems(
      all
        .filter((item) => !status || item.status === status)
        .filter((item) => !severity || item.severity === severity)
        .filter((item) => !assignee || item.assignee === assignee)
        .filter((item) => !q || item.id.toLowerCase().includes(q) || item.title.toLowerCase().includes(q)),
      url.searchParams,
      ['id', 'title', 'severity', 'status', 'assignee', 'updatedAt'],
      'updatedAt',
      'desc',
    )
    const paged = paginateItems(filtered, url.searchParams, 50, 200)
    const byStatus = Object.fromEntries(DEFECT_STATUS.options.map((status) => [status, 0])) as Record<DefectStatus, number>
    for (const item of filtered) byStatus[item.status] += 1
    send(res, 200, {
      ok: true,
      ...paged,
      counts: {
        total: filtered.length,
        open: filtered.filter((item) => item.status !== 'closed').length,
        byStatus,
      },
    })
    return true
  }

  if (method === 'POST' && path === '/tp/api/runs/batch-triage') {
    const body = (await readJson(req).catch(() => ({}))) as { runIds?: string[]; batchRunId?: string }
    const { clusterFailedRuns, checkDefectDedup } = await import('../../shared/defect-triage.js')
    let targetRuns: Run[] = []
    if (Array.isArray(body.runIds) && body.runIds.length > 0) {
      for (const rid of body.runIds.slice(0, 200)) {
        const r = await runs.get(rid)
        if (r && r.status === 'failed') targetRuns.push(r)
      }
    } else if (typeof body.batchRunId === 'string' && body.batchRunId.trim()) {
      const batch = await tableOf<{ id: string; childRunIds?: string[] }>('batchruns').get(body.batchRunId.trim())
      if (!batch) throw new HttpError(404, `批次运行不存在：${body.batchRunId}`)
      for (const rid of (batch.childRunIds ?? []).slice(0, 200)) {
        const r = await runs.get(rid)
        if (r && r.status === 'failed') targetRuns.push(r)
      }
    } else {
      targetRuns = (await collect(runs))
        .filter((r) => r.status === 'failed')
        .sort((a, b) => b.startedAt.localeCompare(a.startedAt))
        .slice(0, 100)
    }
    const clusters = clusterFailedRuns(
      targetRuns.map((r) => {
        const failedStep = (r.steps ?? []).find((s) => s.status === 'failed')
        const failedAssert = failedStep?.assertions?.find((a) => !a.ok)
        return {
          id: r.id,
          kind: r.kind,
          url: r.request?.url,
          target: r.perf?.scenarioId ?? r.interfaceId ?? r.app?.scriptId ?? r.request?.url,
          statusCode: r.response?.status ?? failedStep?.statusCode ?? null,
          error: r.error ?? failedStep?.error ?? null,
          failedStep: failedStep?.name ?? null,
          assertionMessage: failedAssert?.message ?? null,
        }
      }),
    )
    const limits = await getGlobalSecurityLimits(domain)
    const allDefects = await collect(defects)
    const enrichedClusters = clusters.map((c) => ({
      ...c,
      dedup: checkDefectDedup(
        { title: c.suggestedDefectDraft.title, similarSignature: c.signature },
        allDefects,
        limits.defectDedupWindowDays,
      ),
    }))
    send(res, 200, {
      ok: true,
      totalFailed: targetRuns.length,
      clusterCount: enrichedClusters.length,
      clusters: enrichedClusters,
    })
    return true
  }

  if (method === 'POST' && path === '/tp/api/defects/dedup-check') {
    const body = (await readJson(req)) as { title?: string; similarSignature?: string; webScriptId?: string; appScriptId?: string }
    const limits = await getGlobalSecurityLimits(domain)
    const all = await collect(defects)
    const { checkDefectDedup } = await import('../../shared/defect-triage.js')
    const result = checkDefectDedup(body, all, limits.defectDedupWindowDays)
    send(res, 200, {
      ok: true,
      ...result,
    })
    return true
  }

  if (method === 'GET' && path === '/tp/api/defects/github/status') {
    const { probeGitHubStatus } = await import('../github-sync.js')
    const status = await probeGitHubStatus()
    send(res, 200, { ok: true, ...status })
    return true
  }

  if (method === 'POST' && /^\/tp\/api\/defects\/[^/]+\/sync-github$/.test(path)) {
    const id = decodeURIComponent(path.slice('/tp/api/defects/'.length, -'/sync-github'.length))
    const d = await defects.get(id)
    if (!d) throw new HttpError(404, `缺陷不存在：${id}`)
    const body = (await readJson(req).catch(() => ({}))) as { repo?: unknown; mode?: unknown }
    const mode = body.mode === 'push' || body.mode === 'pull' ? body.mode : 'auto'
    const { probeGitHubStatus, createGitHubIssue, fetchGitHubIssueState, isValidGitHubRepo } = await import('../github-sync.js')
    const ghStatus = await probeGitHubStatus()
    if (!ghStatus.available || !ghStatus.authenticated) {
      throw new HttpError(503, ghStatus.error ?? 'GitHub CLI（gh）未就绪，请先安装并执行 gh auth login')
    }
    const reqRepo = typeof body.repo === 'string' ? body.repo.trim() : ''
    const repo = reqRepo || d.externalRepo || ghStatus.defaultRepo || ''
    if (!repo || !isValidGitHubRepo(repo)) {
      throw new HttpError(422, '请提供有效的 GitHub 仓库（格式 owner/repo），或在已关联 GitHub 远端的工作区下重试')
    }
    const at = nowIso()
    const shouldPush = mode === 'push' || (mode === 'auto' && !d.externalId)
    if (shouldPush) {
      if (d.externalId && mode === 'push') {
        throw new HttpError(409, `该缺陷已关联 GitHub Issue ${d.externalRepo ?? repo}${d.externalId}，请使用拉取同步`)
      }
      let created
      try {
        created = await createGitHubIssue(repo, d)
      } catch (err) {
        throw new HttpError(502, `推送至 GitHub 失败：${err instanceof Error ? err.message : String(err)}`)
      }
      const updated: Defect = {
        ...d,
        externalSource: 'github',
        externalRepo: created.repo,
        externalId: `#${created.number}`,
        externalUrl: created.url,
        externalState: created.state,
        lastSyncedAt: at,
        updatedAt: at,
        version: nextVersion(d),
      }
      await defects.put(id, updated)
      await writeAudit('defect.sync_github', id, `push ${created.repo}#${created.number}`).catch(() => undefined)
      send(res, 200, { ok: true, action: 'pushed', item: updated, issue: created })
      return true
    }

    if (!d.externalId) {
      throw new HttpError(422, '该缺陷尚未关联 GitHub Issue，请先推送创建')
    }
    let remote
    try {
      remote = await fetchGitHubIssueState(d.externalRepo || repo, d.externalId)
    } catch (err) {
      throw new HttpError(502, `拉取 GitHub Issue 状态失败：${err instanceof Error ? err.message : String(err)}`)
    }
    let nextStatus = d.status
    let nextReopenCount = d.reopenCount
    if (remote.state === 'closed' && (d.status === 'open' || d.status === 'in_progress' || d.status === 'resolved')) {
      nextStatus = 'closed'
    } else if (remote.state === 'open' && d.status === 'closed') {
      nextStatus = 'open'
      nextReopenCount = (d.reopenCount ?? 0) + 1
    }
    const updated: Defect = {
      ...d,
      status: nextStatus,
      ...(nextReopenCount !== undefined ? { reopenCount: nextReopenCount } : {}),
      externalSource: 'github',
      externalRepo: remote.repo,
      externalId: `#${remote.number}`,
      externalUrl: remote.url,
      externalState: remote.state,
      lastSyncedAt: at,
      updatedAt: at,
      version: nextVersion(d),
    }
    await defects.put(id, updated)
    await writeAudit('defect.sync_github', id, `pull ${remote.repo}#${remote.number} state=${remote.state} local=${nextStatus}`).catch(() => undefined)
    send(res, 200, { ok: true, action: 'pulled', item: updated, issue: remote })
    return true
  }

  if (method === 'POST' && /^\/tp\/api\/defects\/[^/]+\/retest$/.test(path)) {
    assertHumanUiOrigin(req, '缺陷一键复测')
    const id = decodeURIComponent(path.slice('/tp/api/defects/'.length, -'/retest'.length))
    const d = await defects.get(id)
    if (!d) throw new HttpError(404, `缺陷不存在：${id}`)
    if (d.status !== 'resolved') throw new HttpError(422, '仅「已解决」状态的缺陷支持一键复测')
    const body = (await readJson(req).catch(() => ({}))) as {
      environmentId?: unknown
      deviceId?: unknown
      appiumUrl?: unknown
      appProfileId?: unknown
      credentialId?: unknown
      browsers?: unknown
    }
    const origRun = d.runId ? ((await runs.get(d.runId)) ?? null) : null
    const envIdArg = typeof body?.environmentId === 'string' && body.environmentId.trim() ? body.environmentId.trim() : ''
    const resolveEnvId = async (): Promise<string> => {
      if (envIdArg) return envIdArg
      if (origRun?.environmentId) return origRun.environmentId
      const allEnvs = await collect(environments)
      if (allEnvs.length > 0) return allEnvs[0].id
      throw new HttpError(422, '复测缺少可用测试环境（environmentId），请先配置测试环境')
    }

    const webFromRun =
      origRun?.kind === 'web' ? /^web:\/\/([^/?#]+)/.exec(origRun.request.url)?.[1] ?? null : null
    const webScriptId = d.webScriptId ?? webFromRun ?? d.linkedWebScripts?.[0] ?? null
    const appScriptId = d.appScriptId ?? origRun?.app?.scriptId ?? d.linkedAppScripts?.[0] ?? null
    const scenarioFromRun =
      origRun?.kind === 'scenario' ? /^scenario:\/\/([^/?#]+)/.exec(origRun.request.url)?.[1] ?? null : null
    const scenarioId = scenarioFromRun ?? d.linkedScenarios?.[0] ?? null
    const interfaceId = origRun?.interfaceId ?? null

    let retestRunId = ''
    let outcome: 'passed' | 'failed' = 'failed'

    if (webScriptId) {
      const ws = await webscripts.get(webScriptId)
      if (!ws) throw new HttpError(409, '脚本已删除，复测不可用', 'SCRIPT_DELETED')
      const envId = await resolveEnvId()
      const list = await runSuiteWebScriptsShared([webScriptId], envId, undefined, undefined, d.projectId)
      const first = list[0]
      if (!first) throw new HttpError(500, 'Web 脚本复测未产生运行记录')
      retestRunId = first.runId
      outcome = first.status === 'passed' ? 'passed' : 'failed'
    } else if (appScriptId) {
      const appScript = await tableOf<import('../../shared/entities.js').AppScript>('appscripts').get(appScriptId)
      if (!appScript) throw new HttpError(409, '脚本已删除，复测不可用', 'SCRIPT_DELETED')
      const syntheticSuite: Suite = {
        id: 'SUITE-000',
        projectId: d.projectId,
        name: `retest-${id}`,
        description: '',
        kind: 'app',
        scenarioIds: [],
        webScriptIds: [],
        appScriptIds: [appScriptId],
        retryCount: 0,
        createdAt: nowIso(),
        updatedAt: nowIso(),
        createdBy: 'human',
      }
      const list = await runAppSuiteScripts(syntheticSuite, {
        deviceId: (typeof body?.deviceId === 'string' && body.deviceId.trim()) || origRun?.app?.deviceId || undefined,
        appiumUrl: (typeof body?.appiumUrl === 'string' && body.appiumUrl.trim()) || origRun?.app?.appiumUrl || undefined,
        appProfileId: typeof body?.appProfileId === 'string' ? body.appProfileId : undefined,
        credentialId: typeof body?.credentialId === 'string' ? body.credentialId : undefined,
      })
      const first = list[0]
      if (!first) throw new HttpError(500, 'APP 脚本复测未产生运行记录')
      retestRunId = first.runId
      outcome = first.status === 'passed' ? 'passed' : 'failed'
    } else if (scenarioId) {
      const scn = await scenarios.get(scenarioId)
      if (!scn) throw new HttpError(409, '脚本已删除，复测不可用', 'SCRIPT_DELETED')
      const envId = await resolveEnvId()
      const list = await runSuiteScenariosShared([scenarioId], envId, undefined, undefined, d.projectId)
      const first = list[0]
      if (!first) throw new HttpError(500, '接口节点流复测未产生运行记录')
      retestRunId = first.runId
      outcome = first.status === 'passed' ? 'passed' : 'failed'
    } else if (interfaceId) {
      const iface = await interfaces.get(interfaceId)
      if (!iface) throw new HttpError(409, '脚本已删除，复测不可用', 'SCRIPT_DELETED')
      const envId = await resolveEnvId()
      const baseOrigin = req.headers.host ? `http://${req.headers.host}` : ''
      if (!baseOrigin) throw new HttpError(503, '宿主服务地址尚未就绪，稍后重试')
      const response = await fetch(`${baseOrigin}/tp/api/interfaces/${encodeURIComponent(interfaceId)}/run`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-tp-token': token,
          ...(d.projectId ? { 'x-tp-workspace': d.projectId } : {}),
        },
        body: JSON.stringify({ environmentId: envId }),
      })
      const data = (await response.json().catch(() => ({}))) as { error?: string; run?: Run }
      if (!response.ok || !data.run) {
        throw new HttpError(response.status >= 400 ? response.status : 502, data.error ?? '接口复测执行失败')
      }
      retestRunId = data.run.id
      outcome = data.run.status === 'passed' ? 'passed' : 'failed'
    } else {
      throw new HttpError(409, '脚本已删除或未关联可执行脚本，复测不可用', 'SCRIPT_DELETED')
    }

    const at = nowIso()
    const nextRetestIds = [...(d.retestRunIds ?? []), retestRunId]
    const nextStatus: Defect['status'] = outcome === 'failed' ? 'open' : 'resolved'
    const updated: Defect = { ...d, status: nextStatus, retestRunIds: nextRetestIds, updatedAt: at }
    await defects.put(id, updated)
    await writeAudit('defect.retest', id, `run=${retestRunId} outcome=${outcome} nextStatus=${nextStatus}`).catch(() => undefined)
    send(res, 200, {
      ok: true,
      retestRunId,
      outcome,
      item: updated,
      suggestClose: outcome === 'passed',
      suggestExperience: outcome === 'passed',
    })
    return true
  }

  if (method === 'POST' && path === '/tp/api/defects') {
    const input = defectCreate.safeParse(await readJson(req))
    if (!input.success) throw new HttpError(422, formatZodIssue(input.error.issues))
    const runId = input.data.runId ?? null
    let run: Run | null = null
    if (runId) {
      run = (await runs.get(runId)) ?? null
      if (!run) throw new HttpError(404, `运行记录不存在：${runId}`)
      if (run.defectId) throw new HttpError(409, `该运行已关联缺陷：${run.defectId}`)
    }
    const iface = run?.interfaceId ? (await interfaces.get(run.interfaceId)) ?? null : null
    const derived = run ? deriveDefectFromRun(run, iface) : null
    const at = nowIso()
    const id = await nextEntityId(domain, DEFAULT_PROJECT_ID, 'bug')
    const item: Defect = {
      id,
      projectId: activeProjectId,
      runId,
      title: input.data.title?.trim() || derived?.title || '未命名缺陷',
      severity: input.data.severity ?? 'normal',
      status: (input.data as { status?: Defect['status'] }).status ?? 'open',
      description: input.data.description?.trim() ? input.data.description : (derived?.description ?? ''),
      expected: input.data.expected ?? derived?.expected ?? '',
      actual: input.data.actual ?? derived?.actual ?? '',
      steps: input.data.steps ?? derived?.steps ?? [],
      assignee: input.data.assignee?.trim() ?? '',
      ...(input.data.milestone?.trim() ? { milestone: input.data.milestone.trim() } : {}),
      createdAt: at,
      updatedAt: at,
      createdBy: createdByOf(req),
    }
    await defects.put(id, item)
    await recordGenerated('defect', [id])
    let updatedRun: Run | null = null
    if (run) {
      updatedRun = { ...run, defectId: id, updatedAt: at }
      await runs.put(run.id, updatedRun)
    }
    send(res, 201, { ok: true, item, run: updatedRun })
    return true
  }

  if (method === 'GET' && /^\/tp\/api\/defects\/[^/]+\/export$/.test(path)) {
    const id = decodeURIComponent(path.slice('/tp/api/defects/'.length, -'/export'.length))
    const d = await defects.get(id)
    if (!d) throw new HttpError(404, `缺陷不存在：${id}`)
    const md = [
      `# ${d.id} ${d.title}`,
      '',
      `- **严重级**：${d.severity}`,
      `- **状态**：${d.status}`,
      `- **关联运行**：${d.runId ?? '—'}`,
      `- **复现次数**：${d.reproduceCount ?? 1}`,
      '',
      '## 问题描述',
      d.description || '—',
      '',
      '## 预期结果',
      d.expected || '—',
      '',
      '## 实际结果',
      d.actual || '—',
      '',
      '## 复现步骤',
      ...(d.steps.length > 0 ? d.steps.map((s, idx) => `${idx + 1}. ${s}`) : ['—']),
    ].join('\n')
    send(res, 200, { ok: true, format: 'md', filename: `${d.id}.md`, content: md })
    return true
  }

  if (method === 'PATCH' && idMatch('/tp/api/defects')) {
    const id = idMatch('/tp/api/defects') as string
    const rawBody = (await readJson(req)) as Record<string, unknown>
    const input = defectPatch.safeParse(rawBody)
    if (!input.success) throw new HttpError(422, formatZodIssue(input.error.issues))
    const existing = await defects.get(id)
    if (!existing) throw new HttpError(404, `缺陷不存在：${id}`)
    assertVersionMatch(existing, rawBody?.expectedVersion ?? rawBody?.version)
    const next = input.data.status
    let nextReopenCount = existing.reopenCount
    if (next && next !== existing.status) {
      const allowed = DEFECT_TRANSITIONS[existing.status] ?? []
      if (!allowed.includes(next)) {
        throw new HttpError(422, `缺陷状态不能从 ${existing.status} 直接变为 ${next}`)
      }
      if ((existing.status === 'resolved' || existing.status === 'closed') && (next === 'open' || next === 'in_progress')) {
        nextReopenCount = (existing.reopenCount ?? 0) + 1
      }
    }
    const updated: Defect = {
      ...existing,
      ...input.data,
      ...(input.data.milestone !== undefined ? { milestone: input.data.milestone.trim() || undefined } : {}),
      ...(nextReopenCount !== undefined ? { reopenCount: nextReopenCount } : {}),
      updatedAt: nowIso(),
      version: nextVersion(existing),
    }
    await defects.put(id, updated)
    send(res, 200, { ok: true, item: updated })
    return true
  }

  if (method === 'DELETE' && idMatch('/tp/api/defects')) {
    const id = idMatch('/tp/api/defects') as string
    const existing = await defects.get(id)
    if (!existing) throw new HttpError(404, `缺陷不存在：${id}`)
    if (existing.runId) {
      const linked = await runs.get(existing.runId)
      if (linked && linked.defectId === id) {
        await runs.put(linked.id, { ...linked, defectId: null, updatedAt: nowIso() })
      }
    }
    await defects.delete?.(id)
    send(res, 200, { ok: true, id })
    return true
  }


  if (method === 'POST' && path === '/tp/api/ai/invocations') {
    const raw = (await readJson(req)) as Record<string, unknown>
    const invTable = tableOf<AiInvocation>('aiinvocations')
    const id = await nextEntityId(domain, DEFAULT_PROJECT_ID, 'aicall')
    const at = nowIso()
    const rawSummary = typeof raw?.paramsSummary === 'string' ? raw.paramsSummary : ''
    const safeSummary = (redactText(rawSummary) ?? rawSummary).slice(0, 500)
    const inv: AiInvocation = {
      id,
      projectId: activeProjectId,
      sessionId: typeof raw?.sessionId === 'string' ? raw.sessionId.slice(0, 120) : String(req.headers['x-tp-session'] ?? '').slice(0, 120),
      source: raw?.source === 'session' || raw?.source === 'route' ? raw.source : 'tool',
      ...(typeof raw?.toolName === 'string' ? { toolName: raw.toolName.slice(0, 120) } : {}),
      ...(typeof raw?.route === 'string' ? { route: raw.route.slice(0, 240) } : {}),
      ...(typeof raw?.skill === 'string' ? { skill: raw.skill.slice(0, 120) } : {}),
      ...(raw?.model && typeof raw.model === 'object'
        ? {
            model: {
              provider: String((raw.model as Record<string, unknown>).provider ?? '').slice(0, 80),
              model: String((raw.model as Record<string, unknown>).model ?? '').slice(0, 120),
            },
          }
        : {}),
      promptVersion: typeof raw?.promptVersion === 'string' ? raw.promptVersion.slice(0, 120) : '',
      paramsSummary: safeSummary,
      ...(raw?.resultSummary && typeof raw.resultSummary === 'object'
        ? {
            resultSummary: {
              createdIds: Array.isArray((raw.resultSummary as Record<string, unknown>).createdIds)
                ? ((raw.resultSummary as Record<string, unknown>).createdIds as unknown[]).map(String).slice(0, 50)
                : [],
              count: Number((raw.resultSummary as Record<string, unknown>).count ?? 0) || 0,
              status: String((raw.resultSummary as Record<string, unknown>).status ?? 'ok').slice(0, 40),
            },
          }
        : {}),
      ...(raw?.tokens && typeof raw.tokens === 'object'
        ? {
            tokens: {
              input: Number((raw.tokens as Record<string, unknown>).input ?? 0) || 0,
              output: Number((raw.tokens as Record<string, unknown>).output ?? 0) || 0,
              total: Number((raw.tokens as Record<string, unknown>).total ?? 0) || 0,
            },
          }
        : {}),
      ms: Math.max(0, Number(raw?.ms ?? 0) || 0),
      status: raw?.status === 'failed' || raw?.status === 'canceled' ? raw.status : 'success',
      ...(typeof raw?.errorCode === 'string' ? { errorCode: raw.errorCode.slice(0, 80) } : {}),
      at,
    }
    await invTable.put(id, inv)
    if (raw?.isWrite === true) {
      await writeAudit('ai.tool_write', inv.toolName ?? inv.route ?? id, `session=${redactSessionId(inv.sessionId) || 'unknown'} status=${inv.status}`).catch(() => undefined)
    }
    send(res, 201, { ok: true, item: { ...inv, sessionId: redactSessionId(inv.sessionId) } })
    return true
  }

  if (method === 'GET' && path === '/tp/api/ai/invocations') {
    const invTable = tableOf<AiInvocation>('aiinvocations')
    const skillFilter = url.searchParams.get('skill')
    const statusFilter = url.searchParams.get('status')
    const sourceFilter = url.searchParams.get('source')
    const items = (await collect(invTable))
      .filter((item) => !skillFilter || item.skill === skillFilter)
      .filter((item) => !statusFilter || item.status === statusFilter)
      .filter((item) => !sourceFilter || item.source === sourceFilter)
      .sort((a, b) => b.at.localeCompare(a.at))
      .map((item) => ({ ...item, sessionId: redactSessionId(item.sessionId) }))
    send(res, 200, { ok: true, ...paginateItems(items, url.searchParams, 50, 200) })
    return true
  }

  if (method === 'POST' && path === '/tp/api/ai/invocations/prune') {
    const body = (await readJson(req)) as { retentionDays?: unknown }
    const days = Math.min(Math.max(Number(body?.retentionDays ?? 90) || 90, 1), 3650)
    const cutoffMs = Date.now() - days * 86_400_000
    const invTable = tableOf<AiInvocation>('aiinvocations')
    let removed = 0
    for (const item of await collect(invTable)) {
      const ts = Date.parse(item.at)
      if (Number.isFinite(ts) && ts < cutoffMs) {
        await invTable.delete?.(item.id)
        removed += 1
      }
    }
    await writeAudit('ai.invocations_prune', activeProjectId, `清理 ${days} 天前记录共 ${removed} 条`).catch(() => undefined)
    send(res, 200, { ok: true, removed, retentionDays: days })
    return true
  }

  if (method === 'GET' && path === '/tp/api/ai/generations') {
    const aiGensTable = tableOf<AiGeneration>('aigenerations')
    const kindFilter = url.searchParams.get('kind')
    const statusFilter = url.searchParams.get('status')
    const items = (await collect(aiGensTable))
      .filter((g) => !kindFilter || g.kind === kindFilter)
      .filter((g) => !statusFilter || g.items.some((i) => i.status === statusFilter))
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    send(res, 200, { ok: true, ...paginateItems(items, url.searchParams, 50, 200) })
    return true
  }

  const aiGenReviewMatch = /^\/tp\/api\/ai\/generations\/([^/]+)\/(review|undo)$/.exec(path)
  if (method === 'POST' && aiGenReviewMatch) {
    const genId = decodeURIComponent(aiGenReviewMatch[1])
    const op = aiGenReviewMatch[2]
    const aiGensTable = tableOf<AiGeneration>('aigenerations')
    const batch = await aiGensTable.get(genId)
    if (!batch) throw new HttpError(404, `生成批次不存在：${genId}`)
    const body = (await readJson(req)) as { action?: unknown; assetIds?: unknown }
    const action = op === 'undo' ? 'undo' : body.action === 'reject' ? 'reject' : 'accept'
    const targetIds = Array.isArray(body.assetIds) && body.assetIds.length > 0
      ? new Set(body.assetIds.map((x) => String(x)))
      : null

    const tableForKind = (k: AiGenerationKind) => {
      switch (k) {
        case 'rule': return tableOf<Record<string, unknown>>('businessrules')
        case 'point': return testpoints as unknown as ReturnType<typeof tableOf<Record<string, unknown>>>
        case 'clarification': return clarifications as unknown as ReturnType<typeof tableOf<Record<string, unknown>>>
        case 'testcase': return cases as unknown as ReturnType<typeof tableOf<Record<string, unknown>>>
        case 'scenario': return scenarios as unknown as ReturnType<typeof tableOf<Record<string, unknown>>>
        case 'webscript': return webscripts as unknown as ReturnType<typeof tableOf<Record<string, unknown>>>
        case 'perfscenario': return tableOf<Record<string, unknown>>('perfscenarios')
        case 'caseSpec': return tableOf<Record<string, unknown>>('casespecs')
        case 'docNormalize': return docs as unknown as ReturnType<typeof tableOf<Record<string, unknown>>>
        case 'defect': return defects as unknown as ReturnType<typeof tableOf<Record<string, unknown>>>
      }
    }

    const rollbackLog: Array<{ table: ReturnType<typeof tableOf<Record<string, unknown>>>; id: string; prev: Record<string, unknown> }> = []
    const at = nowIso()
    const nextItemStatus = action === 'accept' ? 'accepted' : action === 'reject' ? 'rejected' : 'draft'
    try {
      const updatedItems = await Promise.all(
        batch.items.map(async (entry) => {
          if (targetIds && !targetIds.has(entry.assetId)) return entry
          const tbl = tableForKind(entry.assetType)
          const existing = await tbl.get(entry.assetId)
          if (!existing) throw new Error(`关联资产不存在：${entry.assetId}`)
          rollbackLog.push({ table: tbl, id: entry.assetId, prev: existing })
          const nextEntityStatus =
            entry.assetType === 'clarification'
              ? (action === 'accept' ? 'closed' : 'open')
              : entry.assetType === 'defect'
                ? (action === 'accept' ? 'in_progress' : action === 'reject' ? 'closed' : 'open')
                : (action === 'accept' ? 'confirmed' : action === 'reject' ? 'deprecated' : 'draft')
          if ('status' in existing) {
            await tbl.put(entry.assetId, { ...existing, status: nextEntityStatus, updatedAt: at })
          }
          return { ...entry, status: nextItemStatus as typeof entry.status }
        }),
      )
      const updatedBatch: AiGeneration = { ...batch, items: updatedItems, updatedAt: at }
      await aiGensTable.put(batch.id, updatedBatch)
      await writeAudit(`ai.generation_${action}`, batch.id, `处理 ${targetIds ? targetIds.size : batch.items.length} 条草稿`).catch(() => undefined)
      send(res, 200, { ok: true, item: updatedBatch })
      return true
    } catch (error) {
      for (const rec of rollbackLog) {
        await rec.table.put(rec.id, rec.prev).catch(() => undefined)
      }
      throw new HttpError(422, `审阅失败并已回滚：${toErrorMessage(error)}`)
    }
  }

  if (method === 'POST' && path === '/tp/api/client-errors') {
    const raw = (await readJson(req)) as Record<string, unknown>
    const code = typeof raw?.code === 'string' && raw.code.trim() ? raw.code.trim().slice(0, 32) : 'ERR-CLIENT'
    const scope = typeof raw?.scope === 'string' ? raw.scope.trim().slice(0, 16) : 'module'
    const moduleId = typeof raw?.moduleId === 'string' ? raw.moduleId.trim().slice(0, 32) : ''
    const pageId = typeof raw?.pageId === 'string' ? raw.pageId.trim().slice(0, 48) : ''
    const rawMsg = typeof raw?.message === 'string' ? raw.message : '客户端未知异常'
    const safeMsg = (redactText(rawMsg) ?? rawMsg).slice(0, 240)
    const target = [scope, moduleId, pageId].filter(Boolean).join('/') || 'workbench'
    await writeAudit('client.error', target, `${code} ${safeMsg}`)
    send(res, 200, { ok: true, code })
    return true
  }

  /* ---------------- 保存视图 CRUD（#177） ---------------- */

  const listViewsTable = tableOf<import('../../shared/entities.js').ListViewRecord>('listviews')

  if (method === 'GET' && path === '/tp/api/views') {
    const pageKey = url.searchParams.get('pageKey')?.trim() ?? ''
    const items = (await collect(listViewsTable))
      .filter((item) => !pageKey || item.pageKey === pageKey)
      .sort((a, b) => Number(b.isDefault) - Number(a.isDefault) || b.updatedAt.localeCompare(a.updatedAt))
    send(res, 200, { ok: true, items })
    return true
  }

  if (method === 'POST' && path === '/tp/api/views') {
    const raw = (await readJson(req)) as Record<string, unknown>
    const pageKey = typeof raw?.pageKey === 'string' ? raw.pageKey.trim().slice(0, 80) : ''
    const name = typeof raw?.name === 'string' ? raw.name.trim().slice(0, 60) : ''
    if (!pageKey || !name) throw new HttpError(422, '缺少 pageKey 或视图名称 name')
    const queryJson = typeof raw?.query === 'object' && raw.query !== null ? JSON.stringify(raw.query).slice(0, 4_000) : '{}'
    const sort = typeof raw?.sort === 'string' ? raw.sort.trim().slice(0, 60) : ''
    const isDefault = Boolean(raw?.isDefault)
    const at = nowIso()
    if (isDefault) {
      const existing = (await collect(listViewsTable)).filter((v) => v.pageKey === pageKey && v.isDefault)
      for (const v of existing) await listViewsTable.put(v.id, { ...v, isDefault: false, updatedAt: at })
    }
    const id = await nextEntityId(domain, DEFAULT_PROJECT_ID, 'view')
    const item = { id, projectId: activeProjectId, pageKey, name, queryJson, sort, isDefault, createdAt: at, updatedAt: at }
    await listViewsTable.put(id, item)
    send(res, 201, { ok: true, item })
    return true
  }

  if (method === 'PATCH' && /^\/tp\/api\/views\/[^/]+$/.test(path)) {
    const id = decodeURIComponent(path.slice('/tp/api/views/'.length))
    const existing = await listViewsTable.get(id)
    if (!existing || (existing.projectId && existing.projectId !== activeProjectId)) {
      throw new HttpError(404, `视图不存在：${id}`)
    }
    const raw = (await readJson(req)) as Record<string, unknown>
    const at = nowIso()
    const nextIsDefault = raw?.isDefault === undefined ? existing.isDefault : Boolean(raw.isDefault)
    if (nextIsDefault && !existing.isDefault) {
      const others = (await collect(listViewsTable)).filter((v) => v.pageKey === existing.pageKey && v.id !== id && v.isDefault)
      for (const v of others) await listViewsTable.put(v.id, { ...v, isDefault: false, updatedAt: at })
    }
    const next = {
      ...existing,
      name: typeof raw?.name === 'string' && raw.name.trim() ? raw.name.trim().slice(0, 60) : existing.name,
      queryJson: typeof raw?.query === 'object' && raw.query !== null ? JSON.stringify(raw.query).slice(0, 4_000) : existing.queryJson,
      sort: typeof raw?.sort === 'string' ? raw.sort.trim().slice(0, 60) : existing.sort,
      isDefault: nextIsDefault,
      updatedAt: at,
    }
    await listViewsTable.put(id, next)
    send(res, 200, { ok: true, item: next })
    return true
  }

  if (method === 'DELETE' && /^\/tp\/api\/views\/[^/]+$/.test(path)) {
    const id = decodeURIComponent(path.slice('/tp/api/views/'.length))
    const existing = await listViewsTable.get(id)
    if (!existing || (existing.projectId && existing.projectId !== activeProjectId)) {
      throw new HttpError(404, `视图不存在：${id}`)
    }
    await listViewsTable.delete?.(id)
    send(res, 200, { ok: true, id })
    return true
  }

  return false
}
