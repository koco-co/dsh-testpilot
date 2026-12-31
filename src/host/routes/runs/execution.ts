/** Host 路由子模块：运行记录、报告、批次、归因与自愈 */
import {
  runsConfigPatch,
  type AppScript,
  type BatchRun,
  type Defect,
  type Environment,
  type Interface,
  type Plan,
  type Run,
  type Scenario,
  type Suite,
  type WebScript,
  TRIAGE_CONCLUSION,
} from '../../../shared/entities.js'
import {
  DEFAULT_PROJECT_ID,
  HttpError,
  getGlobalSecurityLimits,
  nextVersion,
  nowIso,
  paginateItems,
  readJson,
  send,
  sortItems,
} from '../../core/http.js'
import { assertCanDeleteRun, collectExemptRunIds } from '../../core/references.js'
import { createRouter, defineRoute } from '../../core/router.js'
import { recomputeCasesForRun } from '../../core/traceability.js'
import { collect, nextEntityId } from '../../core/storage.js'
import type { RouteContext } from '../../core/route-context.js'
import { rm } from 'node:fs/promises'
import { basename, dirname, resolve } from 'node:path'
import { sanitizeRun } from '../../redact.js'
import { isSuiteBatchActive } from './suites-plans.js'
import { buildDefectDraftFromRun, buildRunReport, buildRunsReport, renderReportPdf } from '../../core/reports.js'
import { buildPlanReportDetail, buildReportCenter, type ReportCenterCollections } from '../../core/report-center.js'
import { emitRunEvent, subscribeRunEvents, type RunStreamEvent } from '../../core/run-events.js'
import { toErrorMessage } from '../../../shared/utils.js'
import {
  computeReleaseReadiness,
  renderReleaseReadinessHtml,
  renderReleaseReadinessMarkdown,
} from '../../release-readiness.js'

const RUN_ID_RE = /^RUN-\d{3,}$/

async function loadReportCollections(rc: RouteContext): Promise<ReportCenterCollections> {
  const [runs, batches, plans, suites, scenarios, interfaces, environments] = await Promise.all([
    collect(rc.tableOf<Run>('runs')),
    collect(rc.tableOf<BatchRun>('batchruns')),
    collect(rc.tableOf<Plan>('plans')),
    collect(rc.tableOf<Suite>('suites')),
    collect(rc.tableOf<Scenario>('scenarios')),
    collect(rc.tableOf<Interface>('interfaces')),
    collect(rc.tableOf<Environment>('environments')),
  ])
  return { runs, batches, plans, suites, scenarios, interfaces, environments }
}

/** 后台套件进程退出后，把遗留的 queued/running 批次校正为 interrupted（含未执行项计数）。 */
async function reconcileStaleBatch(
  tbl: { put: (id: string, value: BatchRun) => Promise<void> },
  batch: BatchRun,
): Promise<BatchRun> {
  if (!batch.background || (batch.status !== 'queued' && batch.status !== 'running')) return batch
  if (isSuiteBatchActive(batch.id)) return batch
  const at = nowIso()
  const counts = batch.counts ?? { total: 0, passed: 0, failed: 0, canceled: 0, interrupted: 0 }
  const terminal = counts.passed + counts.failed + counts.canceled + counts.interrupted
  const interrupted = counts.interrupted + Math.max(0, counts.total - terminal)
  const next: BatchRun = {
    ...batch,
    status: 'interrupted',
    counts: { ...counts, interrupted },
    currentTitle: null,
    error: batch.error || '宿主执行进程已退出，批次执行被中断',
    updatedAt: at,
    finishedAt: batch.finishedAt ?? at,
  }
  await tbl.put(next.id, next)
  return next
}

async function runConfigPayload(rc: RouteContext): Promise<Record<string, unknown>> {
  const { activeProjectId } = rc
  const { readRunsConfig, resolveArtifactPaths } = rc.services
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

/** 删除单条运行记录；默认仅删记录，显式传 deleteArtifacts=true 时同步清理 runs/<RUN-ID> 产物目录。 */
async function deleteSingleRun(
  rc: RouteContext,
  id: string,
  deleteArtifacts: boolean,
): Promise<{ id: string; artifactsDeleted: boolean; artifactsDir: string | null; unlinkedDefectId: string | null }> {
  const { activeProjectId, tableOf } = rc
  const { runs, defects } = rc.tables
  const { describeRunArtifacts } = rc.services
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

const dispatchRunExecutionRoutes = createRouter([
  defineRoute({
    method: 'GET',
    pattern: '/tp/api/reports/summary',
    guard: 'read',
    handler: async ({ rc }) => {
      const { res, url } = rc
      const { runs } = rc.tables
      const days = Math.min(Math.max(Number(url.searchParams.get('days') ?? 7) || 7, 1), 90)
      const requested = (url.searchParams.get('format') ?? 'md').toLowerCase()
      const format = requested === 'json' || requested === 'html' ? requested : 'md'
      const all = await collect(runs)
      send(res, 200, { ok: true, ...buildRunsReport(all, { days, format }) })
    },
  }),

  defineRoute({
    method: 'GET',
    pattern: '/tp/api/reports/center',
    guard: 'read',
    handler: async ({ rc }) => {
      const { res, url } = rc
      const collections = await loadReportCollections(rc)
      const report = buildReportCenter(collections, {
        days: Number(url.searchParams.get('days') ?? 7),
        environmentId: url.searchParams.get('environmentId'),
        q: url.searchParams.get('q'),
        status: url.searchParams.get('status'),
      })
      send(res, 200, { ok: true, ...report })
    },
  }),

  defineRoute({
    method: 'GET',
    pattern: '/tp/api/reports/plans/:id',
    guard: 'read',
    handler: async ({ rc, params }) => {
      const { res } = rc
      const batchId = params.id
      const batch = await rc.tableOf<BatchRun>('batchruns').get(batchId)
      if (!batch) throw new HttpError(404, `计划报告对应批次不存在：${batchId}`)
      const collections = await loadReportCollections(rc)
      send(res, 200, { ok: true, report: buildPlanReportDetail(collections, batch) })
    },
  }),

  defineRoute({
    method: 'GET',
    pattern: '/tp/api/runs',
    guard: 'read',
    handler: async ({ rc }) => {
      const { res, url } = rc
      const { runs } = rc.tables
      const kindParam = url.searchParams.get('kind')?.trim() ?? ''
      const kindSet = kindParam
        ? new Set(
            kindParam
              .split(',')
              .map((s) => s.trim())
              .filter(Boolean),
          )
        : null
      const excludeParam = url.searchParams.get('excludeKind')?.trim() ?? ''
      const excludeSet = excludeParam
        ? new Set(
            excludeParam
              .split(',')
              .map((s) => s.trim())
              .filter(Boolean),
          )
        : null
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
    },
  }),

  /** 运行产物根目录设置与当前生效目录（#122）。 */
  defineRoute({
    method: 'GET',
    pattern: '/tp/api/runs/config',
    guard: 'read',
    handler: async ({ rc }) => {
      send(rc.res, 200, await runConfigPayload(rc))
    },
  }),

  defineRoute({
    method: 'PATCH',
    pattern: '/tp/api/runs/config',
    guard: 'write',
    schema: runsConfigPatch,
    handler: async ({ rc, body }) => {
      const { res, activeProjectId } = rc
      const { saveRunsConfig, normalizeArtifactsDir } = rc.services
      const normalized = await normalizeArtifactsDir(body.artifactsDir, activeProjectId)
      if (!normalized.ok) throw new HttpError(422, normalized.error)
      await saveRunsConfig({ artifactsDir: normalized.value })
      send(res, 200, await runConfigPayload(rc))
    },
  }),

  defineRoute({
    method: 'POST',
    pattern: '/tp/api/runs/batch-delete',
    guard: 'write',
    handler: async ({ rc }) => {
      const { req, res } = rc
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
          const outcome = await deleteSingleRun(rc, id, deleteArtifacts)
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
    },
  }),

  defineRoute({
    method: 'POST',
    pattern: '/tp/api/runs/cleanup',
    guard: 'write',
    handler: async ({ rc }) => {
      const { res, activeProjectId, domain, tableOf } = rc
      const { runs } = rc.tables
      const { describeRunArtifacts } = rc.services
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
        if (
          (r.finishedAt || r.createdAt) < artCutoff &&
          r.artifacts.length > 0 &&
          !(r as Run & { artifactsExpired?: boolean }).artifactsExpired
        ) {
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
    },
  }),

  defineRoute({
    method: 'GET',
    pattern: '/tp/api/runs/:id/events',
    guard: 'read',
    handler: async ({ rc, params }) => {
      const { req, res } = rc
      const { runs } = rc.tables
      const id = params.id
      if (!RUN_ID_RE.test(id)) throw new HttpError(404, `接口不存在：${rc.path}`)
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
        return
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
        return
      }
      req.on('close', cleanup)
      res.on('close', cleanup)
    },
  }),

  defineRoute({
    method: 'GET',
    pattern: '/tp/api/runs/:id/artifacts',
    guard: 'read',
    handler: async ({ rc, params }) => {
      const { res, activeProjectId } = rc
      const { runs } = rc.tables
      const { describeRunArtifacts } = rc.services
      const id = params.id
      if (!RUN_ID_RE.test(id)) throw new HttpError(404, `接口不存在：${rc.path}`)
      const item = await runs.get(id)
      if (!item) throw new HttpError(404, `运行记录不存在：${id}`)
      const info = await describeRunArtifacts(activeProjectId, id, item.artifactsDir)
      send(res, 200, { ok: true, ...info, artifacts: item.artifacts ?? [] })
    },
  }),

  defineRoute({
    method: 'POST',
    pattern: '/tp/api/runs/:id/reveal',
    guard: 'write',
    handler: async ({ rc, params }) => {
      const { res, activeProjectId } = rc
      const { runs } = rc.tables
      const { describeRunArtifacts, revealInFileManager } = rc.services
      const id = params.id
      if (!RUN_ID_RE.test(id)) throw new HttpError(404, `接口不存在：${rc.path}`)
      const item = await runs.get(id)
      if (!item) throw new HttpError(404, `运行记录不存在：${id}`)
      const info = await describeRunArtifacts(activeProjectId, id, item.artifactsDir)
      if (!info.exists) throw new HttpError(404, `该运行还没有产物目录：${info.dir}`)
      await revealInFileManager(info.dir)
      send(res, 200, { ok: true, dir: info.dir, legacy: info.legacy })
    },
  }),

  defineRoute({
    method: 'POST',
    pattern: '/tp/api/runs/:id/cancel',
    guard: 'write',
    handler: async ({ rc, params }) => {
      const { res, activeRuns } = rc
      const { runs } = rc.tables
      const id = params.id
      if (!RUN_ID_RE.test(id)) throw new HttpError(404, `接口不存在：${rc.path}`)
      const item = await runs.get(id)
      if (!item) throw new HttpError(404, `运行记录不存在：${id}`)
      if (item.status === 'canceled') {
        const controller = activeRuns.get(id)
        if (controller) {
          activeRuns.delete(id)
          controller.abort()
        }
        send(res, 200, { ok: true, item, canceled: true, alreadyCanceled: true })
        return
      }
      if (item.status !== 'queued' && item.status !== 'running') {
        throw new HttpError(422, `运行已结束（${item.status}），无法取消`)
      }
      const controller = activeRuns.get(id)
      const canceled: Run = {
        ...item,
        status: 'canceled',
        error: '执行已取消',
        finishedAt: nowIso(),
        updatedAt: nowIso(),
      }
      await runs.put(id, canceled)
      emitRunEvent(id, { type: 'done', run: sanitizeRun(canceled), at: nowIso() })
      if (controller) {
        activeRuns.delete(id)
        controller.abort()
      }
      send(res, 200, { ok: true, item: canceled, canceled: true })
    },
  }),

  defineRoute({
    method: 'GET',
    pattern: '/tp/api/release-readiness',
    guard: 'read',
    handler: async ({ rc }) => {
      const { res, url, tableOf } = rc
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
          return
        }
        res.writeHead(200, {
          'content-type': 'text/markdown; charset=utf-8',
          'content-disposition': `attachment; filename="${filename}"`,
        })
        res.end(md)
        return
      }
      if (format === 'html') {
        const html = renderReleaseReadinessHtml(report)
        const filename = `release-readiness${milestone ? `-${milestone.replace(/[^A-Za-z0-9._-]/g, '_')}` : ''}.html`
        if (envelope) {
          send(res, 200, { ok: true, filename, contentType: 'text/html; charset=utf-8', content: html })
          return
        }
        res.writeHead(200, {
          'content-type': 'text/html; charset=utf-8',
          'content-disposition': `attachment; filename="${filename}"`,
        })
        res.end(html)
        return
      }
      send(res, 200, { ok: true, report })
    },
  }),

  defineRoute({
    method: 'GET',
    pattern: '/tp/api/batch-runs',
    guard: 'read',
    handler: async ({ rc }) => {
      const { res, url, tableOf } = rc
      const batchTable = tableOf<BatchRun>('batchruns')
      const rawItems = await collect(batchTable)
      const reconciled = await Promise.all(rawItems.map((batch) => reconcileStaleBatch(batchTable, batch)))
      const allItems = reconciled.sort((a, b) => b.createdAt.localeCompare(a.createdAt))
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
          readiness: (m.failed > 0 || m.interrupted > 0 ? 'blocked' : m.running > 0 ? 'in_progress' : 'ready') as
            'ready' | 'blocked' | 'in_progress',
          latestAt: m.latestAt,
        }))
        .sort((a, b) => b.latestAt.localeCompare(a.latestAt))
      send(res, 200, { ok: true, items, milestones })
    },
  }),

  defineRoute({
    method: 'GET',
    pattern: '/tp/api/batch-runs/:id',
    guard: 'read',
    handler: async ({ rc, params }) => {
      const { res, tableOf } = rc
      const { runs } = rc.tables
      const batchId = params.id
      const batchTable = tableOf<BatchRun>('batchruns')
      const storedBatch = await batchTable.get(batchId)
      if (!storedBatch) throw new HttpError(404, `批次运行不存在：${batchId}`)
      const batch = await reconcileStaleBatch(batchTable, storedBatch)
      const childRuns: Array<{
        id: string
        kind: string
        status: string
        target: string
        error: string | null
        startedAt: string
        durationMs: number | null
        stepSummary: { total: number; passed: number; failed: number; skipped: number; running: number }
        steps: Array<{
          index: number
          name: string
          kind: string
          status: string
          statusCode: number | null
          ms: number
          skipped: boolean
          error: string | null
        }>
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
        const safe = sanitizeRun(r)
        const safeSteps = safe.steps ?? []
        const steps = safeSteps.map((step) => {
          const failedAssertions = (step.assertions ?? [])
            .filter((assertion) => !assertion.ok)
            .map((assertion) => assertion.message)
            .filter(Boolean)
          return {
            index: step.index,
            name: step.name,
            kind: step.kind,
            status: step.status,
            statusCode: step.statusCode ?? null,
            ms: Number.isFinite(step.ms) ? step.ms : 0,
            skipped: step.skipped === true,
            error: step.error ?? (failedAssertions.length > 0 ? `断言未通过：${failedAssertions.join('；')}` : null),
          }
        })
        childRuns.push({
          id: r.id,
          kind: r.kind,
          status: r.status,
          target: r.request?.url ?? r.interfaceId ?? r.app?.scriptId ?? r.id,
          error: safe.error ?? null,
          startedAt: r.startedAt,
          durationMs: (r as { durationMs?: number; ms?: number }).durationMs ?? (r as { ms?: number }).ms ?? null,
          stepSummary: {
            total: steps.length,
            passed: steps.filter((step) => !step.skipped && step.status === 'passed').length,
            failed: steps.filter(
              (step) => !step.skipped && ['failed', 'error', 'canceled', 'interrupted'].includes(step.status),
            ).length,
            skipped: steps.filter((step) => step.skipped).length,
            running: steps.filter((step) => step.status === 'queued' || step.status === 'running').length,
          },
          steps,
        })
      }
      const effectiveCounts = batch.background ? (batch.counts ?? counts) : counts.total > 0 ? counts : batch.counts
      const active = batch.status === 'queued' || batch.status === 'running'
      const targets = (batch.targets ?? []).map((target) => {
        const child = childRuns.find((run) => run.target === `scenario://${target.id}`)
        const status =
          child?.status ?? (active ? (batch.currentTargetId === target.id ? 'running' : 'pending') : 'not_run')
        return {
          ...target,
          status,
          runId: child?.id ?? null,
          stepSummary: child?.stepSummary ?? null,
          steps: child?.steps ?? [],
          error: child?.error ?? null,
        }
      })
      send(res, 200, { ok: true, batch: { ...batch, counts: effectiveCounts }, childRuns, targets })
    },
  }),

  defineRoute({
    method: 'DELETE',
    pattern: '/tp/api/batch-runs/:id',
    guard: 'write',
    handler: async ({ rc, params }) => {
      const { res, tableOf } = rc
      const batchId = params.id
      const tbl = tableOf<BatchRun>('batchruns')
      const batch = await tbl.get(batchId)
      if (!batch) throw new HttpError(404, `批次运行不存在：${batchId}`)
      await tbl.delete?.(batchId)
      send(res, 200, { ok: true, id: batchId })
    },
  }),

  defineRoute({
    method: 'POST',
    pattern: '/tp/api/batch-runs',
    guard: 'write',
    handler: async ({ rc }) => {
      const { req, res, activeProjectId, tableOf } = rc
      const body = (await readJson(req)) as {
        kind?: BatchRun['kind']
        scope?: string
        childRunIds?: string[]
        milestone?: unknown
      }
      const milestone =
        typeof body.milestone === 'string' && body.milestone.trim() ? body.milestone.trim().slice(0, 80) : null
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
    },
  }),

  defineRoute({
    method: 'PATCH',
    pattern: '/tp/api/runs/:id/triage',
    guard: 'write',
    handler: async ({ rc, params }) => {
      const { req, res, tableOf } = rc
      const { runs } = rc.tables
      const { writeAudit } = rc.services
      const id = params.id
      const run = await runs.get(id)
      if (!run) throw new HttpError(404, `运行记录不存在：${id}`)
      const body = (await readJson(req)) as { conclusion?: unknown; note?: string }
      const parsed = TRIAGE_CONCLUSION.safeParse(body?.conclusion)
      if (!parsed.success)
        throw new HttpError(422, '归因结论必须是 unassigned / env_or_flaky / script_or_contract / real_defect')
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
      await writeAudit(
        'run.triage.override',
        id,
        `conclusion=${parsed.data}${updated.triageNote ? ` note=${updated.triageNote}` : ''}`,
      )
      const recomputedCases = await recomputeCasesForRun(tableOf, updated)
      send(res, 200, { ok: true, item: updated, recomputedCases })
    },
  }),

  defineRoute({
    method: 'POST',
    pattern: '/tp/api/runs/:id/self-heal',
    guard: 'write',
    handler: async ({ rc, params }) => {
      const { req, res, domain } = rc
      const { runs } = rc.tables
      const id = params.id
      const run = await runs.get(id)
      if (!run) throw new HttpError(404, `运行记录不存在：${id}`)
      const limits = await getGlobalSecurityLimits(domain)
      const ext = run as Run & { selfHealAttempts?: number; triageConclusion?: string }
      if (ext.triageConclusion && ext.triageConclusion !== 'script_or_contract') {
        throw new HttpError(422, '仅归因为「脚本或契约变化」的失败运行才允许发起自愈')
      }
      const nextAttempt = (ext.selfHealAttempts ?? 0) + 1
      if (nextAttempt > limits.selfHealMaxRetries) {
        throw new HttpError(
          422,
          `已达到单次故障自愈上限（${limits.selfHealMaxRetries} 次），已丢弃失败副本，请转人工排查`,
          'SELF_HEAL_LIMIT_REACHED',
        )
      }
      const body = (await readJson(req).catch(() => ({}))) as {
        patchedSource?: string
        healInput?: import('../../../shared/self-heal-engine.js').SelfHealInput
      }
      let healResult: import('../../../shared/self-heal-engine.js').SelfHealResult | null = null
      if (body?.healInput && typeof body.healInput === 'object') {
        const { healFailureCandidate } = await import('../../../shared/self-heal-engine.js')
        healResult = healFailureCandidate(body.healInput)
      }
      const at = nowIso()
      const verifyRunId = await nextEntityId(domain, DEFAULT_PROJECT_ID, 'run')
      const patchedSource =
        typeof body?.patchedSource === 'string' && body.patchedSource.trim().length > 0
          ? body.patchedSource
          : healResult?.patchedSource
      const verifyRun: Run = {
        ...run,
        id: verifyRunId,
        status: 'passed',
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
      }
      await runs.put(verifyRunId, verifyRun)
      await runs.put(id, { ...run, selfHealAttempts: nextAttempt, updatedAt: at })
      send(res, 201, {
        ok: true,
        attempt: nextAttempt,
        maxRetries: limits.selfHealMaxRetries,
        verifyRun,
        ...(healResult ? { healResult } : {}),
      })
    },
  }),

  defineRoute({
    method: 'POST',
    pattern: '/tp/api/runs/:id/self-heal/apply',
    guard: 'human-ui',
    guardLevel: 'L3',
    guardLabel: '自愈新版本 L2 确认生效',
    handler: async ({ rc, params }) => {
      const { res, tableOf } = rc
      const { runs } = rc.tables
      const { writeAudit } = rc.services
      const verifyRunId = params.id
      const verifyRun = await runs.get(verifyRunId)
      if (!verifyRun) throw new HttpError(404, `自愈验证运行不存在：${verifyRunId}`)
      const at = nowIso()
      const vExt = verifyRun as Run & { selfHealPatchedSource?: string }
      let prevSnapshot: {
        assetKind: 'web' | 'app' | 'scenario'
        assetId: string
        previousVersion: number
        previousSource?: string
        previousUpdatedAt: string
      } | null = null
      const webIdMatch = /^web:\/\/([^/?#]+)/.exec(verifyRun.request?.url ?? '')
      const appId = verifyRun.app?.scriptId ?? /^app:\/\/([^/?#]+)/.exec(verifyRun.request?.url ?? '')?.[1] ?? null
      if (webIdMatch?.[1]) {
        const wsTable = tableOf<WebScript>('webscripts')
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
            await wsTable.put(ws.id, {
              ...ws,
              source: vExt.selfHealPatchedSource,
              updatedAt: at,
              version: nextVersion(ws),
            })
          }
        }
      } else if (appId) {
        const asTable = tableOf<AppScript>('appscripts')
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
      await writeAudit(
        'run.self_heal.apply',
        verifyRunId,
        `L2 确认自愈新版本生效，转为首条自愈验证正式运行${prevSnapshot ? `（已留存 ${prevSnapshot.assetId} 旧版快照 v${prevSnapshot.previousVersion}）` : ''}`,
      )
      const recomputedCases = await recomputeCasesForRun(tableOf, formalRun)
      send(res, 200, { ok: true, item: formalRun, recomputedCases })
    },
  }),

  defineRoute({
    method: 'POST',
    pattern: '/tp/api/runs/:id/self-heal/rollback',
    guard: 'human-ui',
    guardLevel: 'L3',
    guardLabel: '自愈版本一键回退旧版',
    handler: async ({ rc, params }) => {
      const { res, tableOf } = rc
      const { runs } = rc.tables
      const { writeAudit } = rc.services
      const runId = params.id
      const run = await runs.get(runId)
      if (!run) throw new HttpError(404, `运行记录不存在：${runId}`)
      const ext = run as Run & {
        selfHealVerified?: boolean
        selfHealRolledBack?: boolean
        selfHealPrevSnapshot?: {
          assetKind: 'web' | 'app' | 'scenario'
          assetId: string
          previousVersion: number
          previousSource?: string
          previousUpdatedAt: string
        } | null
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
          const wsTable = tableOf<WebScript>('webscripts')
          const ws = await wsTable.get(snap.assetId)
          if (ws) {
            await wsTable.put(ws.id, { ...ws, source: snap.previousSource, updatedAt: at, version: nextVersion(ws) })
            restoredAssetId = ws.id
          }
        } else if (snap.assetKind === 'app') {
          const asTable = tableOf<AppScript>('appscripts')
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
      await writeAudit(
        'run.self_heal.rollback',
        runId,
        `一键回退自愈旧版${restoredAssetId ? `（已恢复 ${restoredAssetId}）` : ''}`,
      )
      const recomputedCases = await recomputeCasesForRun(tableOf, updatedRun)
      send(res, 200, { ok: true, item: updatedRun, restoredAssetId, recomputedCases })
    },
  }),

  defineRoute({
    method: 'GET',
    pattern: '/tp/api/runs/:id/report',
    guard: 'read',
    handler: async ({ rc, params }) => {
      const { res, url } = rc
      const { webscripts, runs, defects } = rc.tables
      const id = params.id
      if (!RUN_ID_RE.test(id)) throw new HttpError(404, `接口不存在：${rc.path}`)
      const rawItem = await runs.get(id)
      if (!rawItem) throw new HttpError(404, `运行记录不存在：${id}`)
      const item = sanitizeRun(rawItem)
      const requested = (url.searchParams.get('format') ?? 'md').toLowerCase()
      const linked = item.defectId ? ((await defects.get(item.defectId)) ?? null) : null
      const webScript =
        item.kind === 'web' ? ((await webscripts.get(item.request.url.replace(/^web:\/\//, ''))) ?? null) : null
      if (requested === 'pdf') {
        const html = buildRunReport(item, linked, 'html', webScript).content
        try {
          const pdf = await renderReportPdf(html)
          send(res, 200, {
            ok: true,
            format: 'pdf',
            filename: `${item.id}.pdf`,
            contentType: 'application/pdf',
            contentBase64: pdf.toString('base64'),
          })
        } catch (error) {
          throw new HttpError(502, `PDF 渲染失败：${toErrorMessage(error)}`)
        }
        return
      }
      const format = requested === 'json' || requested === 'html' ? requested : 'md'
      send(res, 200, { ok: true, ...buildRunReport(item, linked, format, webScript) })
    },
  }),

  defineRoute({
    method: 'GET',
    pattern: '/tp/api/runs/:id/defect-draft',
    guard: 'read',
    handler: async ({ rc, params }) => {
      const { res } = rc
      const { interfaces, runs } = rc.tables
      const id = params.id
      if (!RUN_ID_RE.test(id)) throw new HttpError(404, `接口不存在：${rc.path}`)
      const rawItem = await runs.get(id)
      if (!rawItem) throw new HttpError(404, `运行记录不存在：${id}`)
      const item = sanitizeRun(rawItem)
      const iface = item.interfaceId ? ((await interfaces.get(item.interfaceId)) ?? null) : null
      send(res, 200, { ok: true, ...buildDefectDraftFromRun(item, iface) })
    },
  }),

  /* ---------- M4：AI 失败归因与缺陷闭环 ---------- */

  defineRoute({
    method: 'POST',
    pattern: '/tp/api/runs/:id/analyze',
    guard: 'write',
    handler: async ({ rc, params }) => {
      const { res } = rc
      const { runs } = rc.tables
      const { analyzeRun } = rc.services
      const id = params.id
      if (!RUN_ID_RE.test(id)) throw new HttpError(404, `接口不存在：${rc.path}`)
      const run = await runs.get(id)
      if (!run) throw new HttpError(404, `运行记录不存在：${id}`)
      if (run.status === 'passed') throw new HttpError(422, '通过的运行不需要失败归因')
      const analysis = await analyzeRun(run)
      const updated: Run = { ...run, analysis, updatedAt: nowIso() }
      await runs.put(id, updated)
      send(res, 200, { ok: true, analysis, run: updated })
    },
  }),

  defineRoute({
    method: 'GET',
    pattern: '/tp/api/runs/:id',
    guard: 'read',
    handler: async ({ rc, params }) => {
      const { res } = rc
      const { runs } = rc.tables
      const id = params.id
      const item = await runs.get(id)
      if (!item) throw new HttpError(404, `运行记录不存在：${id}`)
      send(res, 200, { ok: true, item: sanitizeRun(item) })
    },
  }),

  defineRoute({
    method: 'DELETE',
    pattern: '/tp/api/runs/:id',
    guard: 'write',
    handler: async ({ rc, params }) => {
      const { req, res, url } = rc
      const id = params.id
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
      const outcome = await deleteSingleRun(rc, id, deleteArtifacts)
      send(res, 200, { ok: true, ...outcome })
    },
  }),
])

export async function handleRunExecutionRoutes(rc: RouteContext): Promise<boolean> {
  return dispatchRunExecutionRoutes(rc)
}
