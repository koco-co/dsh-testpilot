/** Host 功能测试路由：测试用例管理、评审流转与脚本关联。 */

import {
  sharedStepCreate,
  sharedStepPatch,
  runCaseRequest,
  type SharedStep,
  testCaseCreate,
  testCasePatch,
  testCaseRestore,
  structuredStepsFromLegacySteps,
  type CaseSpec,
  type TestCase,
} from '../../../shared/entities.js'
import {
  DEFAULT_PROJECT_ID,
  HttpError,
  assertHumanUiAction,
  assertVersionMatch,
  createdByOf,
  formatZodIssue,
  hasValidUiNonce,
  isAiOrCliRequest,
  nextVersion,
  nowIso,
  paginateItems,
  readJson,
  send,
  sortItems,
} from '../../core/http.js'
import { consumeOneTimeCredential } from '../../core/credentials.js'
import { createRouter, defineRoute } from '../../core/router.js'
import {
  computeCaseAggregatedStatus,
  findPendingUpdateBlocker,
  propagateCaseSyncStatus,
} from '../../core/traceability.js'
import { collect, coveredCaseSpecFields, nextEntityId } from '../../core/storage.js'
import { evaluateAiPreReview } from '../../../shared/ai-pre-review.js'
import { parseCaseTable } from '../../../shared/case-import.js'
import type { RouteContext } from '../../core/route-context.js'
import { runAtomicBatch } from './batch.js'

const SHARED_STEPS_KEY = 'functional_shared_steps'

const readSharedSteps = async (rc: RouteContext): Promise<SharedStep[]> => {
  const row = (await rc.tableOf<{ key: string; value?: unknown }>('settings').get(SHARED_STEPS_KEY)) ?? null
  const list = (row?.value as { items?: unknown } | undefined)?.items
  return Array.isArray(list) ? (list as SharedStep[]) : []
}

const writeSharedSteps = async (rc: RouteContext, items: SharedStep[]): Promise<void> => {
  await rc.tableOf<{ key: string; value: unknown }>('settings').put(SHARED_STEPS_KEY, {
    key: SHARED_STEPS_KEY,
    value: { items, updatedAt: nowIso() },
  })
}

const dispatchFunctionalCasesRoutes = createRouter([
  defineRoute({
    method: 'GET',
    pattern: '/tp/api/cases',
    guard: 'read',
    handler: async ({ rc }) => {
      const { res, url, tableOf } = rc
      const { cases } = rc.tables
      const statusFilter = url.searchParams.get('status')
      const priorityFilter = url.searchParams.get('priority')
      const q = url.searchParams.get('q')?.trim().toLowerCase() ?? ''
      const filtered = (await collect(cases))
        .filter(
          (item) =>
            (!statusFilter || item.status === statusFilter) && (!priorityFilter || item.priority === priorityFilter),
        )
        .filter((item) => !q || item.id.toLowerCase().includes(q) || item.title.toLowerCase().includes(q))
      const all = sortItems(
        filtered,
        url.searchParams,
        ['id', 'title', 'priority', 'status', 'updatedAt'],
        'updatedAt',
        'desc',
      )
      const page = paginateItems(all, url.searchParams, 200, 1000)
      const enrichedItems = await Promise.all(
        page.items.map(async (tc) => {
          const agg = await computeCaseAggregatedStatus(tableOf, tc)
          return {
            ...tc,
            aggregatedStatus: agg.aggregatedStatus,
            linkedScriptSummaries: agg.scripts,
          }
        }),
      )
      send(res, 200, { ok: true, ...page, items: enrichedItems })
    },
  }),

  defineRoute({
    method: 'POST',
    pattern: '/tp/api/cases',
    guard: 'write',
    schema: testCaseCreate,
    handler: async ({ rc, body }) => {
      const { req, res, activeProjectId, domain, tableOf } = rc
      const { cases } = rc.tables
      const { recordGenerated } = rc.services
      const pendingBlocker = await findPendingUpdateBlocker(tableOf, {
        testPointId: body.testPointId ?? null,
        moduleId: body.moduleId ?? null,
      })
      if (pendingBlocker) throw new HttpError(409, pendingBlocker, 'PENDING_UPDATE_BLOCKED')
      if (body.protocol && (body.kind ?? 'api') !== 'api') {
        throw new HttpError(422, '协议用例的类型必须为接口用例（api）')
      }
      const at = nowIso()
      const id = await nextEntityId(domain, DEFAULT_PROJECT_ID, 'case')
      const item: TestCase = {
        id,
        projectId: activeProjectId,
        testPointId: body.testPointId ?? null,
        moduleId: body.moduleId ?? null,
        interfaceId: body.interfaceId ?? null,
        scenarioId: body.scenarioId ?? null,
        caseSpecId: body.caseSpecId ?? null,
        caseSpecVersion: body.caseSpecVersion ?? 0,
        caseSpecCoveredFields: body.caseSpecCoveredFields ?? [],
        title: body.title,
        kind: body.kind ?? (body.protocol ? 'api' : 'manual'),
        ...(body.protocol ? { protocol: body.protocol } : {}),
        priority: body.priority ?? 'P2',
        ...(body.preconditions !== undefined ? { preconditions: body.preconditions } : {}),
        ...(body.testData !== undefined ? { testData: body.testData } : {}),
        ...(body.tags !== undefined ? { tags: body.tags } : {}),
        ...(body.executionDisposition !== undefined ? { executionDisposition: body.executionDisposition } : {}),
        ...(body.dispositionReason !== undefined ? { dispositionReason: body.dispositionReason } : {}),
        steps: body.steps ?? [],
        ...(body.sharedStepIds !== undefined ? { sharedStepIds: body.sharedStepIds } : {}),
        ...(body.structuredSteps !== undefined
          ? { structuredSteps: body.structuredSteps }
          : body.steps?.length
            ? { structuredSteps: structuredStepsFromLegacySteps(body.steps) }
            : {}),
        status: 'draft',
        review: 'pending',
        reviewStage: 'draft',
        createdAt: at,
        updatedAt: at,
        createdBy: createdByOf(req),
      }
      await cases.put(id, item)
      await recordGenerated('testcase', [id])
      send(res, 201, { ok: true, item })
    },
  }),

  /* 批量操作撤销（#90）：按前端快照回写 status / review / updatedAt，仅用于最近一次批量操作。 */
  defineRoute({
    method: 'POST',
    pattern: '/tp/api/cases/restore',
    guard: 'write',
    schema: testCaseRestore,
    handler: async ({ rc, body }) => {
      const { res } = rc
      const { cases } = rc.tables
      const restored: string[] = []
      const failures: Array<{ id: string; reason: string }> = []
      for (const entry of body.items) {
        const existing = await cases.get(entry.id)
        if (!existing) {
          failures.push({ id: entry.id, reason: '用例不存在' })
          continue
        }
        const item: TestCase = {
          ...existing,
          status: entry.status,
          review: entry.review,
          updatedAt: entry.updatedAt ?? existing.updatedAt,
        }
        await cases.put(entry.id, item)
        restored.push(entry.id)
      }
      send(res, 200, { ok: true, restored: restored.length, failures })
    },
  }),

  defineRoute({
    method: 'POST',
    pattern: '/tp/api/cases/bulk-approve',
    guard: 'human-ui',
    guardLevel: 'L3',
    guardLabel: '功能用例批量评审通过',
    handler: async ({ rc }) => {
      const { req, res, tableOf } = rc
      const { cases } = rc.tables
      const raw = (await readJson(req)) as { ids?: string[] }
      const ids = Array.isArray(raw?.ids) ? raw.ids : []
      if (ids.length === 0) throw new HttpError(422, '请选择需要批量通过的功能用例')
      const at = nowIso()
      const updatedIds: string[] = []
      for (const cid of ids) {
        const existing = await cases.get(cid)
        if (!existing || existing.status === 'deprecated') continue
        const snapshot = {
          title: existing.title,
          ...(existing.preconditions ? { preconditions: existing.preconditions } : {}),
          ...(existing.testData ? { testData: existing.testData } : {}),
          steps: [...existing.steps],
          approvedAt: at,
        }
        const approvedCase: TestCase = {
          ...existing,
          status: 'confirmed',
          review: 'passed',
          reviewStage: 'approved',
          pendingUpdate: false,
          lastApprovedSnapshot: snapshot,
          version: nextVersion(existing),
          updatedAt: at,
        }
        await cases.put(cid, approvedCase)
        if (existing.lastApprovedSnapshot) {
          await propagateCaseSyncStatus(tableOf, approvedCase, 'pending_sync')
        }
        updatedIds.push(cid)
      }
      send(res, 200, { ok: true, approvedCount: updatedIds.length, ids: updatedIds })
    },
  }),

  defineRoute({
    method: 'POST',
    pattern: '/tp/api/cases/batch',
    guard: 'write',
    handler: async ({ rc }) => {
      const { req, activeProjectId, tableOf } = rc
      const { cases, caseSpecs } = rc.tables
      const rawBody = (await readJson(req)) as Record<string, unknown>
      // #102 & #348：AI/CLI 批量写入用例时自动锁定团队已确认用例规范；显式传入未确认规范返回 422。
      let defaultSpec: CaseSpec | null = null
      const explicitTopSpecId =
        typeof rawBody?.caseSpecId === 'string' && rawBody.caseSpecId.trim() ? rawBody.caseSpecId.trim() : null
      if (explicitTopSpecId) {
        const found = await caseSpecs.get(explicitTopSpecId)
        if (!found || found.status !== 'confirmed') {
          throw new HttpError(422, `用例规范 ${explicitTopSpecId} 尚未确认，不能用于生成`, 'CASE_SPEC_UNCONFIRMED')
        }
        defaultSpec = found
      } else if (isAiOrCliRequest(req)) {
        const confirmedSpecs = (await collect(caseSpecs))
          .filter((s) => s.status === 'confirmed')
          .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
        defaultSpec = confirmedSpecs[0] ?? null
      }
      const rawItems = Array.isArray(rawBody?.items) ? rawBody.items : []
      for (const rawItem of rawItems) {
        if (
          rawItem &&
          typeof rawItem === 'object' &&
          typeof (rawItem as Record<string, unknown>).caseSpecId === 'string'
        ) {
          const sid = String((rawItem as Record<string, unknown>).caseSpecId).trim()
          if (sid) {
            const found = await caseSpecs.get(sid)
            if (!found || found.status !== 'confirmed') {
              throw new HttpError(422, `用例规范 ${sid} 尚未确认，不能用于生成`, 'CASE_SPEC_UNCONFIRMED')
            }
          }
        }
      }
      const specMap = new Map<string, CaseSpec>()
      if (defaultSpec) specMap.set(defaultSpec.id, defaultSpec)
      for (const rawItem of rawItems) {
        if (
          rawItem &&
          typeof rawItem === 'object' &&
          typeof (rawItem as Record<string, unknown>).caseSpecId === 'string'
        ) {
          const sid = String((rawItem as Record<string, unknown>).caseSpecId).trim()
          if (sid && !specMap.has(sid)) {
            const found = await caseSpecs.get(sid)
            if (found) specMap.set(sid, found)
          }
        }
      }
      const creator = createdByOf(req)
      await runAtomicBatch(rc, {
        endpoint: 'cases',
        rawBody,
        schema: testCaseCreate,
        idKind: 'case',
        table: cases,
        recordKind: 'testcase',
        validateExtra: async (data) =>
          findPendingUpdateBlocker(tableOf, {
            testPointId: data.testPointId ?? null,
            moduleId: data.moduleId ?? null,
          }),
        buildRecord: (id, data, at): TestCase => {
          const spec = (data.caseSpecId ? specMap.get(data.caseSpecId) : null) ?? defaultSpec
          const covered =
            data.caseSpecCoveredFields && data.caseSpecCoveredFields.length > 0
              ? data.caseSpecCoveredFields
              : spec
                ? coveredCaseSpecFields(spec.fields)
                : []
          return {
            id,
            projectId: activeProjectId,
            testPointId: data.testPointId ?? null,
            moduleId: data.moduleId ?? null,
            interfaceId: data.interfaceId ?? null,
            scenarioId: data.scenarioId ?? null,
            caseSpecId: data.caseSpecId ?? spec?.id ?? null,
            caseSpecVersion: data.caseSpecVersion || spec?.version || 0,
            caseSpecCoveredFields: covered,
            title: data.title,
            kind: data.kind ?? (data.protocol ? 'api' : 'manual'),
            ...(data.protocol ? { protocol: data.protocol } : {}),
            priority: data.priority ?? 'P2',
            ...(data.preconditions !== undefined ? { preconditions: data.preconditions } : {}),
            ...(data.testData !== undefined ? { testData: data.testData } : {}),
            ...(data.tags !== undefined ? { tags: data.tags } : {}),
            ...(data.executionDisposition !== undefined ? { executionDisposition: data.executionDisposition } : {}),
            ...(data.dispositionReason !== undefined ? { dispositionReason: data.dispositionReason } : {}),
            steps: data.steps ?? [],
            ...(data.sharedStepIds ? { sharedStepIds: data.sharedStepIds } : {}),
            ...(data.structuredSteps !== undefined
              ? { structuredSteps: data.structuredSteps }
              : data.steps?.length
                ? { structuredSteps: structuredStepsFromLegacySteps(data.steps) }
                : {}),
            status: 'draft',
            review: 'pending',
            reviewStage: 'draft',
            createdAt: at,
            updatedAt: at,
            createdBy: creator,
          }
        },
      })
    },
  }),

  /* ---------------- CSV / Markdown 表格批量导入用例（#450） ---------------- */
  defineRoute({
    method: 'POST',
    pattern: '/tp/api/cases/import-table',
    guard: 'write',
    handler: async ({ rc }) => {
      const { req, res, domain } = rc
      const { cases } = rc.tables
      const body = (await readJson(req)) as Record<string, unknown>
      const text = typeof body?.text === 'string' ? body.text : ''
      if (!text.trim()) throw new HttpError(422, '请提供非空的 CSV 或 Markdown 表格内容')
      if (text.length > 512_000) throw new HttpError(422, '导入表格文本不能超过 512KB')
      const fmtRaw = body?.format
      const format: 'auto' | 'csv' | 'markdown' = fmtRaw === 'csv' || fmtRaw === 'markdown' ? fmtRaw : 'auto'
      const moduleId = typeof body?.moduleId === 'string' && body.moduleId.trim() ? body.moduleId.trim() : null
      const dryRun = body?.dryRun === true
      const skipDuplicateTitle = body?.skipDuplicateTitle !== false

      const parsed = parseCaseTable(text, format)
      const existingCases = await collect(cases)
      const existingTitles = new Set(existingCases.map((c) => c.title.trim().toLowerCase()))
      const seenInBatch = new Set<string>()

      const toCreate: typeof parsed.rows = []
      const duplicates: Array<{ rowIndex: number; title: string }> = []
      for (const row of parsed.rows) {
        const key = row.title.trim().toLowerCase()
        const isDup = existingTitles.has(key) || seenInBatch.has(key)
        if (isDup && skipDuplicateTitle) {
          duplicates.push({ rowIndex: row.rowIndex, title: row.title })
          continue
        }
        seenInBatch.add(key)
        toCreate.push(row)
      }

      if (dryRun) {
        send(res, 200, {
          ok: true,
          dryRun: true,
          format: parsed.format,
          headers: parsed.headers,
          totalParsed: parsed.rows.length,
          importableCount: toCreate.length,
          duplicateCount: duplicates.length,
          duplicates: duplicates.slice(0, 20),
          warnings: parsed.warnings,
          preview: toCreate.slice(0, 10),
        })
        return
      }

      const at = nowIso()
      const creator = createdByOf(req)
      const created: TestCase[] = []
      for (const row of toCreate) {
        const id = await nextEntityId(domain, DEFAULT_PROJECT_ID, 'case')
        const item: TestCase = {
          id,
          projectId: DEFAULT_PROJECT_ID,
          moduleId,
          testPointId: null,
          interfaceId: null,
          scenarioId: null,
          caseSpecId: null,
          caseSpecVersion: 0,
          caseSpecCoveredFields: [],
          title: row.title,
          kind: row.kind,
          priority: row.priority,
          preconditions: row.preconditions || undefined,
          tags: row.tags.length > 0 ? row.tags : undefined,
          steps: row.steps,
          structuredSteps: row.structuredSteps.length > 0 ? row.structuredSteps : undefined,
          status: 'draft',
          review: 'pending',
          version: 1,
          createdAt: at,
          updatedAt: at,
          createdBy: creator,
        }
        await cases.put(id, item)
        created.push(item)
      }
      if (created.length > 0) {
        await rc.services.writeAudit(
          'case.import_table',
          created[0].id,
          `表格导入 ${created.length} 条用例（跳过重复 ${duplicates.length} 条）`,
        )
      }
      send(res, 201, {
        ok: true,
        format: parsed.format,
        importedCount: created.length,
        duplicateCount: duplicates.length,
        warnings: parsed.warnings,
        items: created,
      })
    },
  }),

  defineRoute({
    method: 'POST',
    pattern: '/tp/api/cases/:id/submit-review',
    guard: 'write',
    handler: async ({ rc, params }) => {
      const { res, tableOf } = rc
      const { cases } = rc.tables
      const id = params.id
      const existing = await cases.get(id)
      if (!existing) throw new HttpError(404, `用例不存在：${id}`)
      const pendingBlocker = await findPendingUpdateBlocker(tableOf, {
        testPointId: existing.testPointId,
        moduleId: existing.moduleId,
      })
      if (pendingBlocker) throw new HttpError(409, pendingBlocker, 'PENDING_UPDATE_BLOCKED')
      const allCases = await collect(cases)
      const aiPreReview = { ...evaluateAiPreReview(existing, allCases), at: nowIso() }
      const item: TestCase = {
        ...existing,
        review: 'pending',
        reviewStage: 'pending_review',
        aiPreReview,
        version: nextVersion(existing),
        updatedAt: nowIso(),
      }
      await cases.put(id, item)
      send(res, 200, { ok: true, item, aiPreReview })
    },
  }),

  defineRoute({
    method: 'POST',
    pattern: '/tp/api/cases/:id/withdraw',
    guard: 'write',
    handler: async ({ rc, params }) => {
      const { res } = rc
      const { cases } = rc.tables
      const id = params.id
      const existing = await cases.get(id)
      if (!existing) throw new HttpError(404, `用例不存在：${id}`)
      const item: TestCase = {
        ...existing,
        status: 'draft',
        review: 'pending',
        reviewStage: 'draft',
        version: nextVersion(existing),
        updatedAt: nowIso(),
      }
      await cases.put(id, item)
      send(res, 200, { ok: true, item })
    },
  }),

  defineRoute({
    method: 'POST',
    pattern: '/tp/api/cases/:id/confirm-no-update',
    guard: 'human-ui',
    guardLevel: 'L3',
    guardLabel: '确认功能用例无需修订',
    handler: async ({ rc, params }) => {
      const { req, res, domain, tableOf } = rc
      const { cases } = rc.tables
      const id = params.id
      const existing = await cases.get(id)
      if (!existing) throw new HttpError(404, `用例不存在：${id}`)
      const body = (await readJson(req).catch(() => ({}))) as { credentialId?: unknown }
      await consumeOneTimeCredential(
        domain,
        typeof body?.credentialId === 'string' ? body.credentialId : null,
        'l2_onetime',
        'case_confirm_no_update',
        id,
      )
      const cleared: TestCase = {
        ...existing,
        pendingUpdate: false,
        version: nextVersion(existing),
        updatedAt: nowIso(),
      }
      const agg = await computeCaseAggregatedStatus(tableOf, cleared)
      const item: TestCase = { ...cleared, aggregatedStatus: agg.aggregatedStatus }
      await cases.put(id, item)
      await rc.services.writeAudit('case.confirm_no_update', id, 'L2 确认无需修订，清除待更新标记')
      send(res, 200, { ok: true, item, aggregatedStatus: agg.aggregatedStatus })
    },
  }),

  defineRoute({
    method: 'GET',
    pattern: '/tp/api/cases/:id/aggregated-status',
    guard: 'read',
    handler: async ({ rc, params }) => {
      const { res, tableOf } = rc
      const { cases } = rc.tables
      const id = params.id
      const existing = await cases.get(id)
      if (!existing) throw new HttpError(404, `用例不存在：${id}`)
      const agg = await computeCaseAggregatedStatus(tableOf, existing)
      send(res, 200, { ok: true, caseId: id, ...agg })
    },
  }),

  defineRoute({
    method: 'POST',
    pattern: '/tp/api/cases/:id/link-scripts',
    guard: 'write',
    handler: async ({ rc, params }) => {
      const { req, res } = rc
      const { cases } = rc.tables
      const id = params.id
      const existing = await cases.get(id)
      if (!existing) throw new HttpError(404, `用例不存在：${id}`)
      if (existing.pendingUpdate) {
        throw new HttpError(
          409,
          `用例 ${id} 带有「待更新」标记，请先修订或确认无需修订后再发起转自动化`,
          'PENDING_UPDATE_BLOCKED',
        )
      }
      const body = (await readJson(req)) as { scenarioIds?: string[]; webScriptIds?: string[]; appScriptIds?: string[] }
      const item: TestCase = {
        ...existing,
        linkedScenarios: Array.from(new Set([...(existing.linkedScenarios ?? []), ...(body.scenarioIds ?? [])])),
        linkedWebScripts: Array.from(new Set([...(existing.linkedWebScripts ?? []), ...(body.webScriptIds ?? [])])),
        linkedAppScripts: Array.from(new Set([...(existing.linkedAppScripts ?? []), ...(body.appScriptIds ?? [])])),
        version: nextVersion(existing),
        updatedAt: nowIso(),
      }
      await cases.put(id, item)
      send(res, 200, { ok: true, item })
    },
  }),

  defineRoute({
    method: 'POST',
    pattern: '/tp/api/cases/:id/run',
    guard: 'write',
    handler: async ({ rc, params }) => {
      const { res, req } = rc
      const input = runCaseRequest.safeParse(await readJson(req))
      if (!input.success) throw new HttpError(422, formatZodIssue(input.error.issues))
      const existing = await rc.tables.cases.get(params.id)
      if (!existing) throw new HttpError(404, `用例不存在：${params.id}`)
      if (existing.status === 'deprecated') throw new HttpError(422, '用例已停用，不能运行')
      if (existing.status !== 'confirmed') throw new HttpError(422, '用例尚未确认启用，草稿用例不提供执行')
      const rawEnv = await rc.tables.environments.get(input.data.environmentId)
      if (!rawEnv) throw new HttpError(404, `测试环境不存在：${input.data.environmentId}`)
      const env = await rc.services.resolveEnvironment(rawEnv)
      if (existing.scenarioId) {
        const scenario = await rc.tables.scenarios.get(existing.scenarioId)
        if (!scenario) throw new HttpError(422, `关联节点流不存在：${existing.scenarioId}`)
        const { run, result } = await rc.services.executeScenarioAndRecord(
          scenario,
          env,
          {
            variables: input.data.variables,
            timeoutMs: input.data.timeoutMs,
            sourceCaseId: existing.id,
          },
          rc.activeProjectId,
        )
        send(res, 200, { ok: true, caseId: existing.id, run, result })
        return
      }
      if (!existing.interfaceId) throw new HttpError(422, '该用例未关联接口或节点流，暂时无法运行')
      const iface = await rc.tables.interfaces.get(existing.interfaceId)
      if (!iface) throw new HttpError(404, `关联接口不存在：${existing.interfaceId}`)
      if (existing.protocol && iface.protocol !== existing.protocol) {
        throw new HttpError(422, '用例协议与关联接口协议不一致')
      }
      const { run, outcome } = await rc.services.runInterfaceAttempt({
        iface,
        env,
        variables: input.data.variables,
        timeoutMs: input.data.timeoutMs,
        sourceCaseId: existing.id,
      })
      send(res, 200, { ok: true, caseId: existing.id, run, result: outcome })
    },
  }),

  defineRoute({
    method: 'PATCH',
    pattern: '/tp/api/cases/:id',
    guard: 'write',
    handler: async ({ rc, params }) => {
      const { req, res, tableOf } = rc
      const { cases } = rc.tables
      const id = params.id
      const existing = await cases.get(id)
      if (!existing) throw new HttpError(404, `用例不存在：${id}`)
      const rawBody = (await readJson(req)) as Record<string, unknown>
      assertVersionMatch(existing, rawBody?.expectedVersion ?? rawBody?.version)
      const input = testCasePatch.safeParse(rawBody)
      if (!input.success) throw new HttpError(422, formatZodIssue(input.error.issues))
      const nextKind = input.data.kind ?? existing.kind
      const nextProtocol = input.data.protocol !== undefined ? input.data.protocol : existing.protocol
      if (nextProtocol && nextKind !== 'api') {
        throw new HttpError(422, '协议用例的类型必须为接口用例（api）')
      }
      if (
        input.data.reviewStage === 'approved' ||
        input.data.review === 'passed' ||
        input.data.status === 'confirmed' ||
        rawBody?.pendingUpdate === false
      ) {
        assertHumanUiAction(req, '终审通过功能用例或清除待更新标记')
      }
      const contentEdited =
        input.data.title !== undefined ||
        input.data.steps !== undefined ||
        input.data.structuredSteps !== undefined ||
        input.data.preconditions !== undefined ||
        input.data.testData !== undefined
      const demoteApproved =
        existing.review === 'passed' &&
        contentEdited &&
        input.data.review === undefined &&
        input.data.status === undefined
      const demoteRejected =
        existing.review === 'rejected' &&
        contentEdited &&
        input.data.review === undefined &&
        input.data.reviewStage === undefined &&
        input.data.status === undefined
      const structuredStepsPatch =
        input.data.structuredSteps === undefined && input.data.steps !== undefined
          ? { structuredSteps: structuredStepsFromLegacySteps(input.data.steps) }
          : {}
      const at = nowIso()
      const snapshotPatch =
        demoteApproved && !existing.lastApprovedSnapshot
          ? {
              lastApprovedSnapshot: {
                title: existing.title,
                ...(existing.preconditions ? { preconditions: existing.preconditions } : {}),
                ...(existing.testData ? { testData: existing.testData } : {}),
                steps: [...existing.steps],
                approvedAt: existing.updatedAt,
              },
            }
          : input.data.review === 'passed'
            ? {
                lastApprovedSnapshot: {
                  title: input.data.title ?? existing.title,
                  ...((input.data.preconditions ?? existing.preconditions)
                    ? { preconditions: input.data.preconditions ?? existing.preconditions }
                    : {}),
                  ...((input.data.testData ?? existing.testData)
                    ? { testData: input.data.testData ?? existing.testData }
                    : {}),
                  steps: [...(input.data.steps ?? existing.steps)],
                  approvedAt: at,
                },
              }
            : {}
      const isReApproving = input.data.review === 'passed' || input.data.reviewStage === 'approved'
      const isDeprecating = input.data.reviewStage === 'deprecated' || input.data.status === 'deprecated'
      const isRestoringFromDeprecated =
        (existing.reviewStage === 'deprecated' || existing.status === 'deprecated') &&
        (input.data.reviewStage === 'draft' || input.data.status === 'draft')
      const item: TestCase = {
        ...existing,
        ...input.data,
        ...structuredStepsPatch,
        ...snapshotPatch,
        ...(demoteApproved ? { status: 'draft', review: 'pending', reviewStage: 'draft', pendingUpdate: false } : {}),
        ...(demoteRejected ? { status: 'draft', review: 'pending', reviewStage: 'draft', pendingUpdate: false } : {}),
        ...(isReApproving
          ? { status: 'confirmed', review: 'passed', reviewStage: 'approved', pendingUpdate: false }
          : {}),
        ...(isDeprecating ? { status: 'deprecated', reviewStage: 'deprecated' } : {}),
        ...(isRestoringFromDeprecated ? { status: 'draft', reviewStage: 'draft' } : {}),
        ...(!isAiOrCliRequest(req) && hasValidUiNonce(req) ? { humanEdited: true } : {}),
        version: nextVersion(existing),
        updatedAt: at,
      }
      await cases.put(id, item)
      if (demoteApproved) {
        await propagateCaseSyncStatus(tableOf, item, 'upstream_warning')
      } else if (isReApproving && existing.lastApprovedSnapshot) {
        await propagateCaseSyncStatus(tableOf, item, 'pending_sync')
      } else if (isDeprecating) {
        await propagateCaseSyncStatus(tableOf, item, 'upstream_deprecated')
      } else if (isRestoringFromDeprecated) {
        await propagateCaseSyncStatus(tableOf, item, 'upstream_warning', { onlyFrom: 'upstream_deprecated' })
      }
      const agg = await computeCaseAggregatedStatus(tableOf, item)
      if (item.aggregatedStatus !== agg.aggregatedStatus) {
        item.aggregatedStatus = agg.aggregatedStatus
        await cases.put(id, item)
      }
      send(res, 200, { ok: true, item })
    },
  }),

  defineRoute({
    method: 'DELETE',
    pattern: '/tp/api/cases/:id',
    guard: 'human-ui',
    guardLevel: 'L2',
    guardLabel: '删除测试用例',
    handler: async ({ rc, params }) => {
      const { res } = rc
      const { cases } = rc.tables
      const id = params.id
      const existing = await cases.get(id)
      if (!existing) throw new HttpError(404, `用例不存在：${id}`)
      await cases.delete?.(id)
      send(res, 200, { ok: true, id })
    },
  }),

  /* ---------------- 功能用例级共享步骤库（#445） ---------------- */

  defineRoute({
    method: 'GET',
    pattern: '/tp/api/shared-steps',
    guard: 'read',
    handler: async ({ rc }) => {
      const items = await readSharedSteps(rc)
      send(rc.res, 200, { ok: true, items })
    },
  }),

  defineRoute({
    method: 'POST',
    pattern: '/tp/api/shared-steps',
    guard: 'write',
    schema: sharedStepCreate,
    handler: async ({ rc, body }) => {
      const items = await readSharedSteps(rc)
      const maxNum = items.reduce((m, s) => Math.max(m, Number(s.id.replace(/^SSTEP-/, '')) || 0), 0)
      const id = `SSTEP-${String(maxNum + 1).padStart(3, '0')}`
      const at = nowIso()
      const created: SharedStep = {
        id,
        name: body.name,
        description: body.description ?? '',
        steps: body.steps,
        createdAt: at,
        updatedAt: at,
      }
      await writeSharedSteps(rc, [created, ...items])
      await rc.services.writeAudit('shared_step.create', id, created.name)
      send(rc.res, 201, { ok: true, item: created })
    },
  }),

  defineRoute({
    method: 'PATCH',
    pattern: '/tp/api/shared-steps/:id',
    guard: 'write',
    schema: sharedStepPatch,
    handler: async ({ rc, params, body }) => {
      const id = params.id
      const items = await readSharedSteps(rc)
      const idx = items.findIndex((s) => s.id === id)
      if (idx < 0) throw new HttpError(404, `共享步骤不存在：${id}`)
      const updated: SharedStep = {
        ...items[idx],
        ...(body.name !== undefined ? { name: body.name } : {}),
        ...(body.description !== undefined ? { description: body.description } : {}),
        ...(body.steps !== undefined ? { steps: body.steps } : {}),
        updatedAt: nowIso(),
      }
      const next = [...items]
      next[idx] = updated
      await writeSharedSteps(rc, next)
      await rc.services.writeAudit('shared_step.update', id, updated.name)
      send(rc.res, 200, { ok: true, item: updated })
    },
  }),

  defineRoute({
    method: 'DELETE',
    pattern: '/tp/api/shared-steps/:id',
    guard: 'human-ui',
    guardLevel: 'L2',
    guardLabel: '删除共享步骤',
    handler: async ({ rc, params }) => {
      const id = params.id
      const items = await readSharedSteps(rc)
      const idx = items.findIndex((s) => s.id === id)
      if (idx < 0) throw new HttpError(404, `共享步骤不存在：${id}`)
      const allCases = await collect(rc.tables.cases)
      const refs = allCases.filter((c) => Array.isArray(c.sharedStepIds) && c.sharedStepIds.includes(id))
      if (refs.length > 0) {
        const preview = refs
          .slice(0, 3)
          .map((c) => c.id)
          .join('、')
        throw new HttpError(
          409,
          `共享步骤 ${id} 仍被 ${refs.length} 条用例引用（${preview}${refs.length > 3 ? ' 等' : ''}），请先解除引用后再删除`,
        )
      }
      const next = items.filter((s) => s.id !== id)
      await writeSharedSteps(rc, next)
      await rc.services.writeAudit('shared_step.delete', id, items[idx].name)
      send(rc.res, 200, { ok: true, id })
    },
  }),
])

export async function handleFunctionalCasesRoutes(rc: RouteContext): Promise<boolean> {
  return dispatchFunctionalCasesRoutes(rc)
}
