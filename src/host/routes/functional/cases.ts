/** Host 功能测试路由：测试用例管理、评审流转与脚本关联。 */

import {
  sharedStepCreate,
  sharedStepPatch,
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
  assertHumanUiOrigin,
  assertVersionMatch,
  createdByOf,
  formatZodIssue,
  isAiOrCliRequest,
  nextVersion,
  nowIso,
  paginateItems,
  readJson,
  send,
  sortItems,
} from "../../core/http.js"
import { consumeOneTimeCredential } from "../../core/credentials.js"
import { computeCaseAggregatedStatus, findPendingUpdateBlocker, propagateCaseSyncStatus } from "../../core/traceability.js"
import { collect, nextEntityId } from "../../core/storage.js"
import { evaluateAiPreReview } from '../../../shared/ai-pre-review.js'
import { parseCaseTable } from '../../../shared/case-import.js'
import type { RouteContext } from "../../core/route-context.js"
import { coveredCaseSpecFields } from "../../core/storage.js"
import { runAtomicBatch } from "./batch.js"

export async function handleFunctionalCasesRoutes(rc: RouteContext): Promise<boolean> {
  const { req, res, url, path, method, activeProjectId, domain, idMatch, tableOf } = rc
  const { cases, caseSpecs } = rc.tables
  const { recordGenerated } = rc.services

  if (method === 'GET' && path === '/tp/api/cases') {
    const statusFilter = url.searchParams.get('status')
    const priorityFilter = url.searchParams.get('priority')
    const q = url.searchParams.get('q')?.trim().toLowerCase() ?? ''
    const filtered = (await collect(cases))
      .filter((item) => (!statusFilter || item.status === statusFilter) && (!priorityFilter || item.priority === priorityFilter))
      .filter((item) => !q || item.id.toLowerCase().includes(q) || item.title.toLowerCase().includes(q))
    const all = sortItems(filtered, url.searchParams, ['id', 'title', 'priority', 'status', 'updatedAt'], 'updatedAt', 'desc')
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
    return true
  }

  if (method === 'POST' && path === '/tp/api/cases') {
    const input = testCaseCreate.safeParse(await readJson(req))
    if (!input.success) throw new HttpError(422, formatZodIssue(input.error.issues))
    const pendingBlocker = await findPendingUpdateBlocker(tableOf, {
      testPointId: input.data.testPointId ?? null,
      moduleId: input.data.moduleId ?? null,
    })
    if (pendingBlocker) throw new HttpError(409, pendingBlocker, 'PENDING_UPDATE_BLOCKED')
    const at = nowIso()
    const id = await nextEntityId(domain, DEFAULT_PROJECT_ID, 'case')
    const item: TestCase = {
      id,
      projectId: activeProjectId,
      testPointId: input.data.testPointId ?? null,
      moduleId: input.data.moduleId ?? null,
      interfaceId: input.data.interfaceId ?? null,
      scenarioId: input.data.scenarioId ?? null,
      caseSpecId: input.data.caseSpecId ?? null,
      caseSpecVersion: input.data.caseSpecVersion ?? 0,
      caseSpecCoveredFields: input.data.caseSpecCoveredFields ?? [],
      title: input.data.title,
      kind: input.data.kind ?? 'manual',
      priority: input.data.priority ?? 'P2',
      ...(input.data.preconditions !== undefined ? { preconditions: input.data.preconditions } : {}),
      ...(input.data.testData !== undefined ? { testData: input.data.testData } : {}),
      ...(input.data.tags !== undefined ? { tags: input.data.tags } : {}),
      steps: input.data.steps ?? [],
      ...(input.data.sharedStepIds !== undefined ? { sharedStepIds: input.data.sharedStepIds } : {}),
      ...(input.data.structuredSteps !== undefined
        ? { structuredSteps: input.data.structuredSteps }
        : input.data.steps?.length
          ? { structuredSteps: structuredStepsFromLegacySteps(input.data.steps) }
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
    return true
  }

  /* 批量操作撤销（#90）：按前端快照回写 status / review / updatedAt，仅用于最近一次批量操作。 */
  if (method === 'POST' && path === '/tp/api/cases/restore') {
    const input = testCaseRestore.safeParse(await readJson(req))
    if (!input.success) throw new HttpError(422, formatZodIssue(input.error.issues))
    const restored: string[] = []
    const failures: Array<{ id: string; reason: string }> = []
    for (const entry of input.data.items) {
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
    return true
  }

  if (method === 'POST' && path === '/tp/api/cases/bulk-approve') {
    assertHumanUiOrigin(req, '功能用例批量评审通过')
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
    return true
  }

  if (method === 'POST' && path.startsWith('/tp/api/cases/') && path.endsWith('/submit-review')) {
    const id = decodeURIComponent(path.slice('/tp/api/cases/'.length, -'/submit-review'.length))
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
    return true
  }

  if (method === 'POST' && path.startsWith('/tp/api/cases/') && path.endsWith('/withdraw')) {
    const id = decodeURIComponent(path.slice('/tp/api/cases/'.length, -'/withdraw'.length))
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
    return true
  }

  if (method === 'POST' && path.startsWith('/tp/api/cases/') && path.endsWith('/confirm-no-update')) {
    assertHumanUiOrigin(req, '确认功能用例无需修订')
    const id = decodeURIComponent(path.slice('/tp/api/cases/'.length, -'/confirm-no-update'.length))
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
    const cleared: TestCase = { ...existing, pendingUpdate: false, version: nextVersion(existing), updatedAt: nowIso() }
    const agg = await computeCaseAggregatedStatus(tableOf, cleared)
    const item: TestCase = { ...cleared, aggregatedStatus: agg.aggregatedStatus }
    await cases.put(id, item)
    await rc.services.writeAudit('case.confirm_no_update', id, 'L2 确认无需修订，清除待更新标记')
    send(res, 200, { ok: true, item, aggregatedStatus: agg.aggregatedStatus })
    return true
  }

  if (method === 'GET' && path.startsWith('/tp/api/cases/') && path.endsWith('/aggregated-status')) {
    const id = decodeURIComponent(path.slice('/tp/api/cases/'.length, -'/aggregated-status'.length))
    const existing = await cases.get(id)
    if (!existing) throw new HttpError(404, `用例不存在：${id}`)
    const agg = await computeCaseAggregatedStatus(tableOf, existing)
    send(res, 200, { ok: true, caseId: id, ...agg })
    return true
  }

  if (method === 'POST' && path.startsWith('/tp/api/cases/') && path.endsWith('/link-scripts')) {
    const id = decodeURIComponent(path.slice('/tp/api/cases/'.length, -'/link-scripts'.length))
    const existing = await cases.get(id)
    if (!existing) throw new HttpError(404, `用例不存在：${id}`)
    if (existing.pendingUpdate) {
      throw new HttpError(409, `用例 ${id} 带有「待更新」标记，请先修订或确认无需修订后再发起转自动化`, 'PENDING_UPDATE_BLOCKED')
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
    return true
  }

  if (method === 'PATCH' && idMatch('/tp/api/cases')) {
    const id = idMatch('/tp/api/cases') as string
    const existing = await cases.get(id)
    if (!existing) throw new HttpError(404, `用例不存在：${id}`)
    const rawBody = (await readJson(req)) as Record<string, unknown>
    assertVersionMatch(existing, rawBody?.expectedVersion ?? rawBody?.version)
    const input = testCasePatch.safeParse(rawBody)
    if (!input.success) throw new HttpError(422, formatZodIssue(input.error.issues))
    if (
      isAiOrCliRequest(req) &&
      (input.data.reviewStage === 'approved' ||
        input.data.review === 'passed' ||
        input.data.status === 'confirmed' ||
        rawBody?.pendingUpdate === false)
    ) {
      throw new HttpError(403, '安全红线：禁止 AI 或命令行直接终审通过功能用例或清除待更新标记', 'L2_FORBIDDEN')
    }
    const contentEdited =
      input.data.title !== undefined ||
      input.data.steps !== undefined ||
      input.data.structuredSteps !== undefined ||
      input.data.preconditions !== undefined ||
      input.data.testData !== undefined
    const demoteApproved = existing.review === 'passed' && contentEdited && input.data.review === undefined && input.data.status === undefined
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
                ...((input.data.preconditions ?? existing.preconditions) ? { preconditions: input.data.preconditions ?? existing.preconditions } : {}),
                ...((input.data.testData ?? existing.testData) ? { testData: input.data.testData ?? existing.testData } : {}),
                steps: [...(input.data.steps ?? existing.steps)],
                approvedAt: at,
              },
            }
          : {}
    const isReApproving =
      input.data.review === 'passed' || input.data.reviewStage === 'approved'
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
      ...(isReApproving ? { status: 'confirmed', review: 'passed', reviewStage: 'approved', pendingUpdate: false } : {}),
      ...(isDeprecating ? { status: 'deprecated', reviewStage: 'deprecated' } : {}),
      ...(isRestoringFromDeprecated ? { status: 'draft', reviewStage: 'draft' } : {}),
      ...(!isAiOrCliRequest(req) ? { humanEdited: true } : {}),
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
    return true
  }

  if (method === 'DELETE' && idMatch('/tp/api/cases')) {
    const id = idMatch('/tp/api/cases') as string
    const existing = await cases.get(id)
    if (!existing) throw new HttpError(404, `用例不存在：${id}`)
    await cases.delete?.(id)
    send(res, 200, { ok: true, id })
    return true
  }

  if (method === 'POST' && path === '/tp/api/cases/batch') {
    const rawBody = (await readJson(req)) as Record<string, unknown>
    // #102 & #348：AI/CLI 批量写入用例时自动锁定团队已确认用例规范；显式传入未确认规范返回 422。
    let defaultSpec: CaseSpec | null = null
    const explicitTopSpecId = typeof rawBody?.caseSpecId === 'string' && rawBody.caseSpecId.trim() ? rawBody.caseSpecId.trim() : null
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
      if (rawItem && typeof rawItem === 'object' && typeof (rawItem as Record<string, unknown>).caseSpecId === 'string') {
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
      if (rawItem && typeof rawItem === 'object' && typeof (rawItem as Record<string, unknown>).caseSpecId === 'string') {
        const sid = String((rawItem as Record<string, unknown>).caseSpecId).trim()
        if (sid && !specMap.has(sid)) {
          const found = await caseSpecs.get(sid)
          if (found) specMap.set(sid, found)
        }
      }
    }
    const creator = createdByOf(req)
    return runAtomicBatch(rc, {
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
          kind: data.kind ?? 'manual',
          priority: data.priority ?? 'P2',
          steps: data.steps ?? [],
          ...(data.sharedStepIds ? { sharedStepIds: data.sharedStepIds } : {}),
          status: 'draft',
          review: 'pending',
          createdAt: at,
          updatedAt: at,
          createdBy: creator,
        }
      },
    })
  }

  /* ---------------- CSV / Markdown 表格批量导入用例（#450） ---------------- */
  if (method === 'POST' && path === '/tp/api/cases/import-table') {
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
      return true
    }

    const at = nowIso()
    const creator = createdByOf(req)
    const created: TestCase[] = []
    for (const row of toCreate) {
      const id = await nextEntityId(rc.domain, DEFAULT_PROJECT_ID, 'case')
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
      await rc.services.writeAudit('case.import_table', created[0].id, `表格导入 ${created.length} 条用例（跳过重复 ${duplicates.length} 条）`)
    }
    send(res, 201, {
      ok: true,
      format: parsed.format,
      importedCount: created.length,
      duplicateCount: duplicates.length,
      warnings: parsed.warnings,
      items: created,
    })
    return true
  }

  /* ---------------- 功能用例级共享步骤库（#445） ---------------- */
  const SHARED_STEPS_KEY = 'functional_shared_steps'
  const readSharedSteps = async (): Promise<SharedStep[]> => {
    const row = (await rc.tableOf<{ key: string; value?: unknown }>('settings').get(SHARED_STEPS_KEY)) ?? null
    const list = (row?.value as { items?: unknown } | undefined)?.items
    return Array.isArray(list) ? (list as SharedStep[]) : []
  }
  const writeSharedSteps = async (items: SharedStep[]): Promise<void> => {
    await rc.tableOf<{ key: string; value: unknown }>('settings').put(SHARED_STEPS_KEY, {
      key: SHARED_STEPS_KEY,
      value: { items, updatedAt: nowIso() },
    })
  }

  if (method === 'GET' && path === '/tp/api/shared-steps') {
    const items = await readSharedSteps()
    send(res, 200, { ok: true, items })
    return true
  }

  if (method === 'POST' && path === '/tp/api/shared-steps') {
    const parsed = sharedStepCreate.safeParse(await readJson(req))
    if (!parsed.success) throw new HttpError(422, formatZodIssue(parsed.error.issues))
    const items = await readSharedSteps()
    const maxNum = items.reduce((m, s) => Math.max(m, Number(s.id.replace(/^SSTEP-/, '')) || 0), 0)
    const id = `SSTEP-${String(maxNum + 1).padStart(3, '0')}`
    const at = nowIso()
    const created: SharedStep = {
      id,
      name: parsed.data.name,
      description: parsed.data.description ?? '',
      steps: parsed.data.steps,
      createdAt: at,
      updatedAt: at,
    }
    await writeSharedSteps([created, ...items])
    await rc.services.writeAudit('shared_step.create', id, created.name)
    send(res, 201, { ok: true, item: created })
    return true
  }

  {
    const ssMatch = /^\/tp\/api\/shared-steps\/([^/]+)$/.exec(path)
    if (ssMatch) {
      const id = decodeURIComponent(ssMatch[1])
      const items = await readSharedSteps()
      const idx = items.findIndex((s) => s.id === id)
      if (idx < 0) throw new HttpError(404, `共享步骤不存在：${id}`)
      if (method === 'PATCH') {
        const parsed = sharedStepPatch.safeParse(await readJson(req))
        if (!parsed.success) throw new HttpError(422, formatZodIssue(parsed.error.issues))
        const updated: SharedStep = {
          ...items[idx],
          ...(parsed.data.name !== undefined ? { name: parsed.data.name } : {}),
          ...(parsed.data.description !== undefined ? { description: parsed.data.description } : {}),
          ...(parsed.data.steps !== undefined ? { steps: parsed.data.steps } : {}),
          updatedAt: nowIso(),
        }
        const next = [...items]
        next[idx] = updated
        await writeSharedSteps(next)
        await rc.services.writeAudit('shared_step.update', id, updated.name)
        send(res, 200, { ok: true, item: updated })
        return true
      }
      if (method === 'DELETE') {
        const allCases = await collect(cases)
        const refs = allCases.filter((c) => Array.isArray(c.sharedStepIds) && c.sharedStepIds.includes(id))
        if (refs.length > 0) {
          const preview = refs.slice(0, 3).map((c) => c.id).join('、')
          throw new HttpError(409, `共享步骤 ${id} 仍被 ${refs.length} 条用例引用（${preview}${refs.length > 3 ? ' 等' : ''}），请先解除引用后再删除`)
        }
        const next = items.filter((s) => s.id !== id)
        await writeSharedSteps(next)
        await rc.services.writeAudit('shared_step.delete', id, items[idx].name)
        send(res, 200, { ok: true, id })
        return true
      }
    }
  }

  return false
}
