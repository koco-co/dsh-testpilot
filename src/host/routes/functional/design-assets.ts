/** Host 功能测试路由：功能模块、业务规则、测试点与待澄清事项。 */

import {
  bulkStatusRequest,
  businessRuleCreate,
  businessRulePatch,
  clarificationCreate,
  clarificationPatch,
  functionModuleCreate,
  functionModulePatch,
  testPointCreate,
  testPointPatch,
  type BusinessRule,
  type Clarification,
  type FunctionModule,
  type TestCase,
  type TestPoint,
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
  optionalPaginateItems,
  paginateItems,
  readJson,
  send,
} from '../../core/http.js'
import { consumeOneTimeCredential } from '../../core/credentials.js'
import { createRouter, defineRoute } from '../../core/router.js'
import { collect, nextEntityId } from '../../core/storage.js'
import type { RouteContext } from '../../core/route-context.js'
import { runAtomicBatch } from './batch.js'

const handleBulkTestPointsOrCases =
  (kind: 'testpoints' | 'cases') =>
  async ({ rc }: { rc: RouteContext }): Promise<void> => {
    const { req, res } = rc
    const { testpoints, cases, functionModules } = rc.tables
    const rawBody = (await readJson(req)) as { ids?: unknown; status?: unknown; moduleId?: unknown }
    const ids = Array.isArray(rawBody?.ids)
      ? rawBody.ids.filter((id): id is string => typeof id === 'string' && id.trim().length > 0)
      : []
    if (ids.length === 0) throw new HttpError(422, 'ids 不能为空')
    if (
      rawBody.status !== undefined &&
      rawBody.status !== 'draft' &&
      rawBody.status !== 'confirmed' &&
      rawBody.status !== 'deprecated'
    ) {
      throw new HttpError(422, 'status 仅支持 draft / confirmed / deprecated')
    }
    if (rawBody.status === 'confirmed') {
      assertHumanUiAction(req, kind === 'testpoints' ? '批量确认测试点' : '批量确认功能用例')
    }
    if (rawBody.status === undefined && rawBody.moduleId === undefined) {
      const input = bulkStatusRequest.safeParse(rawBody)
      if (!input.success) throw new HttpError(422, formatZodIssue(input.error.issues))
    }
    let nextModuleId: string | null | undefined = undefined
    if (rawBody.moduleId !== undefined) {
      if (rawBody.moduleId === null || rawBody.moduleId === '') nextModuleId = null
      else if (typeof rawBody.moduleId === 'string') {
        const mod = (await functionModules.get(rawBody.moduleId)) ?? null
        if (!mod) throw new HttpError(404, `功能模块不存在：${rawBody.moduleId}`)
        nextModuleId = rawBody.moduleId
      } else {
        throw new HttpError(422, 'moduleId 格式不合法')
      }
    }
    let updated = 0
    if (kind === 'testpoints') {
      for (const id of ids) {
        const existing = await testpoints.get(id)
        if (!existing) continue
        await testpoints.put(id, {
          ...existing,
          ...(rawBody.status !== undefined ? { status: rawBody.status as TestPoint['status'] } : {}),
          ...(nextModuleId !== undefined ? { moduleId: nextModuleId } : {}),
          updatedAt: nowIso(),
          version: nextVersion(existing),
        })
        updated += 1
      }
    } else {
      for (const id of ids) {
        const existing = await cases.get(id)
        if (!existing) continue
        await cases.put(id, {
          ...existing,
          ...(rawBody.status !== undefined ? { status: rawBody.status as TestCase['status'] } : {}),
          ...(nextModuleId !== undefined ? { moduleId: nextModuleId } : {}),
          updatedAt: nowIso(),
          version: nextVersion(existing),
        })
        updated += 1
      }
    }
    send(res, 200, { ok: true, updated, requested: ids.length })
  }

const deleteBusinessRuleHandler = async ({
  rc,
  params,
}: {
  rc: RouteContext
  params: Record<string, string>
}): Promise<void> => {
  // #124：只删规则实体，不动生成记录、运行记录与产物文件。
  const id = params.id
  const { businessRules } = rc.tables
  const existing = await businessRules.get(id)
  if (!existing) throw new HttpError(404, `业务规则不存在：${id}`)
  await businessRules.delete?.(id)
  send(rc.res, 200, { ok: true, id })
}

const dispatchFunctionalDesignAssetsRoutes = createRouter([
  defineRoute({
    method: 'GET',
    pattern: '/tp/api/function-modules',
    guard: 'read',
    handler: async ({ rc }) => {
      const { res, url } = rc
      const { testpoints, cases, functionModules, businessRules, clarifications } = rc.tables
      const q = (url.searchParams.get('q') ?? '').trim().toLowerCase()
      const [allRules, allCases, allPoints, allClarifications] = await Promise.all([
        collect(businessRules),
        collect(cases),
        collect(testpoints),
        collect(clarifications),
      ])
      const items = (await collect(functionModules))
        .filter((module) => !q || `${module.id} ${module.name} ${module.description ?? ''}`.toLowerCase().includes(q))
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
        .map((module) => ({
          ...module,
          ruleCount: allRules.filter((rule) => rule.moduleId === module.id).length,
          testpointCount: allPoints.filter((point) => point.moduleId === module.id).length,
          caseCount: allCases.filter((item) => item.moduleId === module.id).length,
          openClarificationCount: allClarifications.filter(
            (item) => item.moduleId === module.id && item.status === 'open',
          ).length,
        }))
      send(res, 200, { ok: true, ...optionalPaginateItems(items, url.searchParams) })
    },
  }),

  defineRoute({
    method: 'POST',
    pattern: '/tp/api/function-modules',
    guard: 'write',
    schema: functionModuleCreate,
    handler: async ({ rc, body }) => {
      const { req, res, activeProjectId, domain } = rc
      const { functionModules } = rc.tables
      const name = body.name.trim()
      if (name.length === 0) throw new HttpError(422, '功能模块名称不能为空')
      const duplicate = (await collect(functionModules)).find((module) => module.name.trim() === name)
      if (duplicate) throw new HttpError(409, `功能模块名称已存在：${name}（${duplicate.id}），请换一个名称`)
      const at = nowIso()
      const id = await nextEntityId(domain, DEFAULT_PROJECT_ID, 'mod')
      const item: FunctionModule = {
        id,
        projectId: activeProjectId,
        name,
        description: body.description ?? '',
        status: 'draft',
        requirementDocId: body.requirementDocId ?? null,
        requirementText: body.requirementText ?? '',
        attachments: [],
        revisions: [
          {
            id: `MREV-${Date.now()}${Math.floor(Math.random() * 900 + 100)}`,
            at,
            actor: createdByOf(req),
            summary: '创建功能模块',
            changedFields: ['name', 'description'],
          },
        ],
        createdAt: at,
        updatedAt: at,
        createdBy: createdByOf(req),
      }
      await functionModules.put(id, item)
      send(res, 201, { ok: true, item })
    },
  }),

  defineRoute({
    method: 'PATCH',
    pattern: '/tp/api/function-modules/:id',
    guard: 'write',
    handler: async ({ rc, params }) => {
      const { req, res } = rc
      const { functionModules } = rc.tables
      const id = params.id
      const existing = await functionModules.get(id)
      if (!existing) throw new HttpError(404, `功能模块不存在：${id}`)
      const rawBody = (await readJson(req)) as Record<string, unknown>
      assertVersionMatch(existing, rawBody?.expectedVersion ?? rawBody?.version)
      const input = functionModulePatch.safeParse(rawBody)
      if (!input.success) throw new HttpError(422, formatZodIssue(input.error.issues))
      if (input.data.name !== undefined) {
        const name = input.data.name.trim()
        if (name.length === 0) throw new HttpError(422, '功能模块名称不能为空')
        const duplicate = (await collect(functionModules)).find(
          (module) => module.id !== id && module.name.trim() === name,
        )
        if (duplicate) throw new HttpError(409, `功能模块名称已存在：${name}（${duplicate.id}），请换一个名称`)
      }
      const changedFields = Object.keys(input.data)
      const item: FunctionModule = {
        ...existing,
        ...input.data,
        attachments: existing.attachments ?? [],
        revisions: [
          ...(existing.revisions ?? []),
          {
            id: `MREV-${Date.now()}${Math.floor(Math.random() * 900 + 100)}`,
            at: nowIso(),
            actor: createdByOf(req),
            summary: `更新功能模块：${changedFields.join('、') || '无字段变化'}`,
            changedFields,
          },
        ],
        updatedAt: nowIso(),
        version: nextVersion(existing),
      }
      await functionModules.put(id, item)
      send(res, 200, { ok: true, item })
    },
  }),

  defineRoute({
    method: 'DELETE',
    pattern: '/tp/api/function-modules/:id',
    guard: 'human-ui',
    guardLevel: 'L2',
    guardLabel: '删除功能模块',
    handler: async ({ rc, params }) => {
      const { res } = rc
      const { testpoints, cases, functionModules, businessRules, clarifications } = rc.tables
      const id = params.id
      const existing = await functionModules.get(id)
      if (!existing) throw new HttpError(404, `功能模块不存在：${id}`)
      const [allRules, allPoints, allCases, allClarifications] = await Promise.all([
        collect(businessRules),
        collect(testpoints),
        collect(cases),
        collect(clarifications),
      ])
      const refParts: string[] = []
      const ruleCnt = allRules.filter((item) => item.moduleId === id).length
      const pointCnt = allPoints.filter((item) => item.moduleId === id).length
      const caseCnt = allCases.filter((item) => item.moduleId === id).length
      const clarCnt = allClarifications.filter((item) => item.moduleId === id).length
      if (ruleCnt > 0) refParts.push(`${ruleCnt} 条业务规则`)
      if (pointCnt > 0) refParts.push(`${pointCnt} 个测试点`)
      if (caseCnt > 0) refParts.push(`${caseCnt} 条测试用例`)
      if (clarCnt > 0) refParts.push(`${clarCnt} 条待澄清事项`)
      if (refParts.length > 0) {
        throw new HttpError(409, `功能模块正被 ${refParts.join('、')} 引用，请先解绑或将模块标记为「已废弃」`)
      }
      await functionModules.delete?.(id)
      send(res, 200, { ok: true, id })
    },
  }),

  defineRoute({
    method: 'GET',
    pattern: '/tp/api/business-rules',
    guard: 'read',
    handler: async ({ rc }) => {
      const { res, url } = rc
      const { businessRules } = rc.tables
      const moduleId = url.searchParams.get('moduleId')
      const q = (url.searchParams.get('q') ?? '').trim().toLowerCase()
      const items = (await collect(businessRules))
        .filter(
          (rule) =>
            (!moduleId || rule.moduleId === moduleId) &&
            (!q || `${rule.id} ${rule.title} ${rule.content ?? ''}`.toLowerCase().includes(q)),
        )
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      send(res, 200, { ok: true, ...optionalPaginateItems(items, url.searchParams) })
    },
  }),

  defineRoute({
    method: 'POST',
    pattern: '/tp/api/business-rules',
    guard: 'write',
    schema: businessRuleCreate,
    handler: async ({ rc, body }) => {
      const { req, res, activeProjectId, domain } = rc
      const { businessRules } = rc.tables
      const { recordGenerated } = rc.services
      const at = nowIso()
      const id = await nextEntityId(domain, DEFAULT_PROJECT_ID, 'br')
      const item: BusinessRule = {
        id,
        projectId: activeProjectId,
        moduleId: body.moduleId ?? null,
        title: body.title,
        content: body.content ?? '',
        priority: body.priority ?? 'P1',
        status: body.status ?? 'draft',
        createdAt: at,
        updatedAt: at,
        createdBy: createdByOf(req),
      }
      await businessRules.put(id, item)
      await recordGenerated('rule', [id])
      send(res, 201, { ok: true, item })
    },
  }),

  defineRoute({
    method: 'POST',
    pattern: '/tp/api/business-rules/batch',
    guard: 'write',
    handler: async ({ rc }) => {
      const { req, activeProjectId } = rc
      const { businessRules } = rc.tables
      await runAtomicBatch(rc, {
        endpoint: 'business-rules',
        rawBody: await readJson(req),
        schema: businessRuleCreate,
        idKind: 'br',
        table: businessRules,
        recordKind: 'rule',
        buildRecord: (id, data, at): BusinessRule => ({
          id,
          projectId: activeProjectId,
          moduleId: data.moduleId ?? null,
          title: data.title,
          content: data.content ?? '',
          priority: data.priority ?? 'P1',
          status: data.status ?? 'draft',
          createdAt: at,
          updatedAt: at,
          createdBy: 'human',
        }),
      })
    },
  }),

  defineRoute({
    method: 'PATCH',
    pattern: '/tp/api/business-rules/bulk',
    guard: 'write',
    handler: async ({ rc }) => {
      const { req, res } = rc
      const { functionModules, businessRules } = rc.tables
      const body = (await readJson(req)) as { ids?: unknown; status?: unknown; moduleId?: unknown }
      const ids = Array.isArray(body?.ids)
        ? body.ids.filter((id): id is string => typeof id === 'string' && id.trim().length > 0)
        : []
      if (ids.length === 0) throw new HttpError(422, 'ids 不能为空')
      if (
        body.status !== undefined &&
        body.status !== 'draft' &&
        body.status !== 'confirmed' &&
        body.status !== 'deprecated'
      ) {
        throw new HttpError(422, 'status 仅支持 draft / confirmed / deprecated')
      }
      if (body.status === 'confirmed') {
        assertHumanUiAction(req, '批量确认业务规则')
      }
      let nextModuleId: string | null | undefined = undefined
      if (body.moduleId !== undefined) {
        if (body.moduleId === null || body.moduleId === '') nextModuleId = null
        else if (typeof body.moduleId === 'string') {
          const mod = (await functionModules.get(body.moduleId)) ?? null
          if (!mod) throw new HttpError(404, `功能模块不存在：${body.moduleId}`)
          nextModuleId = body.moduleId
        } else {
          throw new HttpError(422, 'moduleId 格式不合法')
        }
      }
      let updated = 0
      for (const id of ids) {
        const existing = await businessRules.get(id)
        if (!existing) continue
        const clearPending =
          !isAiOrCliRequest(req) && hasValidUiNonce(req) && existing.pendingUpdate && body.status === 'confirmed'
        await businessRules.put(id, {
          ...existing,
          ...(body.status !== undefined ? { status: body.status as BusinessRule['status'] } : {}),
          ...(nextModuleId !== undefined ? { moduleId: nextModuleId } : {}),
          ...(clearPending ? { pendingUpdate: false } : {}),
          updatedAt: nowIso(),
          version: nextVersion(existing),
        })
        updated += 1
      }
      send(res, 200, { ok: true, updated, requested: ids.length })
    },
  }),

  defineRoute({
    method: 'POST',
    pattern: '/tp/api/business-rules/:id/confirm-no-update',
    guard: 'human-ui',
    guardLevel: 'L3',
    guardLabel: '确认业务规则无需修订',
    handler: async ({ rc, params }) => {
      const { req, res, domain } = rc
      const { businessRules } = rc.tables
      const id = params.id
      const existing = await businessRules.get(id)
      if (!existing) throw new HttpError(404, `业务规则不存在：${id}`)
      const body = (await readJson(req).catch(() => ({}))) as { credentialId?: unknown }
      await consumeOneTimeCredential(
        domain,
        typeof body?.credentialId === 'string' ? body.credentialId : null,
        'l2_onetime',
        'rule_confirm_no_update',
        id,
      )
      const item: BusinessRule = {
        ...existing,
        pendingUpdate: false,
        version: nextVersion(existing),
        updatedAt: nowIso(),
      }
      await businessRules.put(id, item)
      await rc.services.writeAudit('rule.confirm_no_update', id, 'L2 确认无需修订，清除业务规则待更新标记')
      send(res, 200, { ok: true, item })
    },
  }),

  defineRoute({
    method: 'DELETE',
    pattern: '/tp/api/business-rules/:id',
    guard: 'human-ui',
    guardLevel: 'L2',
    guardLabel: '删除业务规则',
    handler: deleteBusinessRuleHandler,
  }),

  defineRoute({
    method: 'DELETE',
    pattern: '/tp/api/rules/:id',
    guard: 'human-ui',
    guardLevel: 'L2',
    guardLabel: '删除业务规则',
    handler: deleteBusinessRuleHandler,
  }),

  defineRoute({
    method: 'PATCH',
    pattern: '/tp/api/business-rules/:id',
    guard: 'write',
    handler: async ({ rc, params }) => {
      const { req, res } = rc
      const { businessRules } = rc.tables
      const id = params.id
      const existing = await businessRules.get(id)
      if (!existing) throw new HttpError(404, `业务规则不存在：${id}`)
      const rawBody = (await readJson(req)) as Record<string, unknown>
      assertVersionMatch(existing, rawBody?.expectedVersion ?? rawBody?.version)
      const input = businessRulePatch.safeParse(rawBody)
      if (!input.success) throw new HttpError(422, formatZodIssue(input.error.issues))
      if (rawBody?.pendingUpdate === false || input.data.status === 'confirmed') {
        assertHumanUiAction(req, '确认业务规则或清除待更新标记')
      }
      const clearPending =
        !isAiOrCliRequest(req) &&
        hasValidUiNonce(req) &&
        existing.pendingUpdate &&
        (input.data.status === 'confirmed' || input.data.title !== undefined || input.data.content !== undefined)
      const item: BusinessRule = {
        ...existing,
        ...input.data,
        ...(clearPending ? { pendingUpdate: false } : {}),
        updatedAt: nowIso(),
        version: nextVersion(existing),
      }
      await businessRules.put(id, item)
      send(res, 200, { ok: true, item })
    },
  }),

  defineRoute({
    method: 'GET',
    pattern: '/tp/api/testpoints',
    guard: 'read',
    handler: async ({ rc }) => {
      const { res, url } = rc
      const { testpoints, cases } = rc.tables
      const [rawPoints, allCases] = await Promise.all([collect(testpoints), collect(cases)])
      const caseCountByTp = new Map<string, number>()
      for (const tc of allCases) {
        if (tc.testPointId) caseCountByTp.set(tc.testPointId, (caseCountByTp.get(tc.testPointId) ?? 0) + 1)
      }
      const all = rawPoints
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
        .map((tp) => ({ ...tp, caseCount: caseCountByTp.get(tp.id) ?? 0 }))
      send(res, 200, { ok: true, ...paginateItems(all, url.searchParams, 200, 1000) })
    },
  }),

  defineRoute({
    method: 'POST',
    pattern: '/tp/api/testpoints',
    guard: 'write',
    schema: testPointCreate,
    handler: async ({ rc, body }) => {
      const { req, res, activeProjectId, domain } = rc
      const { testpoints } = rc.tables
      const { recordGenerated } = rc.services
      const at = nowIso()
      const id = await nextEntityId(domain, DEFAULT_PROJECT_ID, 'tp')
      const tp: TestPoint = {
        id,
        projectId: activeProjectId,
        docId: body.docId ?? null,
        moduleId: body.moduleId ?? null,
        title: body.title,
        category: body.category ?? 'functional',
        priority: body.priority ?? 'P2',
        description: body.description ?? '',
        status: 'draft',
        createdAt: at,
        updatedAt: at,
        createdBy: createdByOf(req),
      }
      await testpoints.put(id, tp)
      await recordGenerated('point', [id])
      send(res, 201, { ok: true, item: tp })
    },
  }),

  defineRoute({
    method: 'POST',
    pattern: '/tp/api/testpoints/batch',
    guard: 'write',
    handler: async ({ rc }) => {
      const { req, activeProjectId } = rc
      const { testpoints } = rc.tables
      await runAtomicBatch(rc, {
        endpoint: 'testpoints',
        rawBody: await readJson(req),
        schema: testPointCreate,
        idKind: 'tp',
        table: testpoints,
        recordKind: 'point',
        buildRecord: (id, data, at): TestPoint => ({
          id,
          projectId: activeProjectId,
          docId: data.docId ?? null,
          moduleId: data.moduleId ?? null,
          title: data.title,
          category: data.category ?? 'functional',
          priority: data.priority ?? 'P2',
          description: data.description ?? '',
          status: 'draft',
          createdAt: at,
          updatedAt: at,
          createdBy: 'human',
        }),
      })
    },
  }),

  defineRoute({
    method: 'PATCH',
    pattern: '/tp/api/testpoints/bulk',
    guard: 'write',
    handler: handleBulkTestPointsOrCases('testpoints'),
  }),

  defineRoute({
    method: 'PATCH',
    pattern: '/tp/api/cases/bulk',
    guard: 'write',
    handler: handleBulkTestPointsOrCases('cases'),
  }),

  defineRoute({
    method: 'POST',
    pattern: '/tp/api/testpoints/:id/confirm-no-update',
    guard: 'human-ui',
    guardLevel: 'L3',
    guardLabel: '确认测试点无需修订',
    handler: async ({ rc, params }) => {
      const { req, res, domain } = rc
      const { testpoints } = rc.tables
      const id = params.id
      const existing = await testpoints.get(id)
      if (!existing) throw new HttpError(404, `测试点不存在：${id}`)
      const body = (await readJson(req).catch(() => ({}))) as { credentialId?: unknown }
      await consumeOneTimeCredential(
        domain,
        typeof body?.credentialId === 'string' ? body.credentialId : null,
        'l2_onetime',
        'testpoint_confirm_no_update',
        id,
      )
      const item: TestPoint = { ...existing, pendingUpdate: false, version: nextVersion(existing), updatedAt: nowIso() }
      await testpoints.put(id, item)
      await rc.services.writeAudit('testpoint.confirm_no_update', id, 'L2 确认无需修订，清除测试点待更新标记')
      send(res, 200, { ok: true, item })
    },
  }),

  defineRoute({
    method: 'DELETE',
    pattern: '/tp/api/testpoints/:id',
    guard: 'human-ui',
    guardLevel: 'L2',
    guardLabel: '删除测试点',
    handler: async ({ rc, params }) => {
      const { res } = rc
      const { testpoints, cases } = rc.tables
      const id = params.id
      const existing = await testpoints.get(id)
      if (!existing) throw new HttpError(404, `测试点不存在：${id}`)
      const linkedCases = (await collect(cases)).filter((tc) => tc.testPointId === id)
      if (linkedCases.length > 0) {
        const sampleIds = linkedCases
          .slice(0, 5)
          .map((tc) => tc.id)
          .join('、')
        throw new HttpError(
          409,
          `测试点正被 ${linkedCases.length} 条测试用例引用（${sampleIds}${linkedCases.length > 5 ? ' 等' : ''}），请先解绑或改为「已废弃」`,
        )
      }
      await testpoints.delete?.(id)
      send(res, 200, { ok: true, id })
    },
  }),

  defineRoute({
    method: 'PATCH',
    pattern: '/tp/api/testpoints/:id',
    guard: 'write',
    handler: async ({ rc, params }) => {
      const { req, res } = rc
      const { testpoints } = rc.tables
      const id = params.id
      const existing = await testpoints.get(id)
      if (!existing) throw new HttpError(404, `测试点不存在：${id}`)
      const rawBody = (await readJson(req)) as Record<string, unknown>
      assertVersionMatch(existing, rawBody?.expectedVersion ?? rawBody?.version)
      const input = testPointPatch.safeParse(rawBody)
      if (!input.success) throw new HttpError(422, formatZodIssue(input.error.issues))
      if (rawBody?.pendingUpdate === false || input.data.status === 'confirmed') {
        assertHumanUiAction(req, '确认测试点或清除待更新标记')
      }
      const clearPending =
        !isAiOrCliRequest(req) &&
        hasValidUiNonce(req) &&
        existing.pendingUpdate &&
        (input.data.status === 'confirmed' || input.data.title !== undefined || input.data.description !== undefined)
      const item: TestPoint = {
        ...existing,
        ...input.data,
        ...(clearPending ? { pendingUpdate: false } : {}),
        updatedAt: nowIso(),
        version: nextVersion(existing),
      }
      await testpoints.put(id, item)
      send(res, 200, { ok: true, item })
    },
  }),

  /* ---------------- 待澄清事项（v1.2，功能测试） ---------------- */

  defineRoute({
    method: 'GET',
    pattern: '/tp/api/clarifications',
    guard: 'read',
    handler: async ({ rc }) => {
      const { res, url } = rc
      const { clarifications } = rc.tables
      const moduleId = url.searchParams.get('moduleId')
      const status = url.searchParams.get('status')
      const q = (url.searchParams.get('q') ?? '').trim().toLowerCase()
      const all = await collect(clarifications)
      const items = all
        .filter(
          (item) =>
            (!moduleId || item.moduleId === moduleId) &&
            (!status || item.status === status) &&
            (!q || `${item.id} ${item.title} ${item.detail} ${item.answer ?? ''}`.toLowerCase().includes(q)),
        )
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      send(res, 200, {
        ok: true,
        ...optionalPaginateItems(items, url.searchParams),
        counts: { total: all.length, open: all.filter((item) => item.status === 'open').length },
      })
    },
  }),

  defineRoute({
    method: 'POST',
    pattern: '/tp/api/clarifications/batch',
    guard: 'write',
    handler: async ({ rc }) => {
      const { req, activeProjectId } = rc
      const { functionModules, clarifications } = rc.tables
      await runAtomicBatch(rc, {
        endpoint: 'clarifications',
        rawBody: await readJson(req),
        maxItems: 20,
        schema: clarificationCreate,
        idKind: 'clar',
        table: clarifications,
        recordKind: 'clarification',
        validateExtra: async (data) => {
          if (data.moduleId) {
            const mod = (await functionModules.get(data.moduleId)) ?? null
            if (!mod) return `功能模块不存在：${data.moduleId}`
          }
          return null
        },
        buildRecord: (id, data, at): Clarification => ({
          id,
          projectId: activeProjectId,
          moduleId: data.moduleId ?? null,
          title: data.title,
          detail: data.detail ?? '',
          ...(data.background !== undefined ? { background: data.background } : {}),
          ...(data.impact !== undefined ? { impact: data.impact } : {}),
          ...(data.options !== undefined ? { options: data.options } : {}),
          status: 'open',
          createdAt: at,
          updatedAt: at,
          createdBy: 'human',
        }),
      })
    },
  }),

  defineRoute({
    method: 'POST',
    pattern: '/tp/api/clarifications',
    guard: 'write',
    schema: clarificationCreate,
    handler: async ({ rc, body }) => {
      const { req, res, activeProjectId, domain } = rc
      const { functionModules, clarifications } = rc.tables
      const { recordGenerated } = rc.services
      if (body.moduleId) {
        const mod = (await functionModules.get(body.moduleId)) ?? null
        if (!mod) throw new HttpError(404, `功能模块不存在：${body.moduleId}`)
      }
      const at = nowIso()
      const id = await nextEntityId(domain, DEFAULT_PROJECT_ID, 'clar')
      const item: Clarification = {
        id,
        projectId: activeProjectId,
        moduleId: body.moduleId ?? null,
        title: body.title,
        detail: body.detail ?? '',
        ...(body.background !== undefined ? { background: body.background } : {}),
        ...(body.impact !== undefined ? { impact: body.impact } : {}),
        ...(body.options !== undefined ? { options: body.options } : {}),
        status: 'open',
        createdAt: at,
        updatedAt: at,
        createdBy: createdByOf(req),
      }
      await clarifications.put(id, item)
      await recordGenerated('clarification', [id])
      send(res, 201, { ok: true, item })
    },
  }),

  defineRoute({
    method: 'PATCH',
    pattern: '/tp/api/clarifications/bulk',
    guard: 'write',
    handler: async ({ rc }) => {
      const { req, res } = rc
      const { functionModules, clarifications } = rc.tables
      const body = (await readJson(req)) as {
        ids?: unknown
        status?: unknown
        moduleId?: unknown
        answer?: unknown
        selectedOption?: unknown
      }
      const ids = Array.isArray(body?.ids)
        ? body.ids.filter((id): id is string => typeof id === 'string' && id.trim().length > 0)
        : []
      if (ids.length === 0) throw new HttpError(422, 'ids 不能为空')
      if (body.status !== undefined && body.status !== 'open' && body.status !== 'resolved') {
        throw new HttpError(422, 'status 仅支持 open 或 resolved')
      }
      let nextModuleId: string | null | undefined = undefined
      if (body.moduleId !== undefined) {
        if (body.moduleId === null || body.moduleId === '') {
          nextModuleId = null
        } else if (typeof body.moduleId === 'string') {
          const mod = (await functionModules.get(body.moduleId)) ?? null
          if (!mod) throw new HttpError(404, `功能模块不存在：${body.moduleId}`)
          nextModuleId = body.moduleId
        } else {
          throw new HttpError(422, 'moduleId 格式不合法')
        }
      }
      const at = nowIso()
      const updated: Clarification[] = []
      for (const id of ids) {
        const current = (await clarifications.get(id)) ?? null
        if (!current) continue
        const nextStatus = (body.status as 'open' | 'resolved' | undefined) ?? current.status
        const resolvedAt =
          nextStatus === 'resolved'
            ? current.status === 'resolved' && current.resolvedAt
              ? current.resolvedAt
              : at
            : null
        const item: Clarification = {
          ...current,
          ...(nextModuleId !== undefined ? { moduleId: nextModuleId } : {}),
          ...(typeof body.answer === 'string' ? { answer: body.answer } : {}),
          ...(body.selectedOption === null || typeof body.selectedOption === 'string'
            ? { selectedOption: body.selectedOption }
            : {}),
          status: nextStatus,
          resolvedAt,
          updatedAt: at,
          version: nextVersion(current),
        }
        await clarifications.put(id, item)
        updated.push(item)
      }
      send(res, 200, { ok: true, count: updated.length, items: updated })
    },
  }),

  defineRoute({
    method: 'PATCH',
    pattern: '/tp/api/clarifications/:id',
    guard: 'write',
    handler: async ({ rc, params }) => {
      const { req, res } = rc
      const { functionModules, clarifications } = rc.tables
      const id = params.id
      const current = (await clarifications.get(id)) ?? null
      if (!current) throw new HttpError(404, `待澄清事项不存在：${id}`)
      const rawBody = (await readJson(req)) as Record<string, unknown>
      assertVersionMatch(current, rawBody?.expectedVersion ?? rawBody?.version)
      const input = clarificationPatch.safeParse(rawBody)
      if (!input.success) throw new HttpError(422, formatZodIssue(input.error.issues))
      if (input.data.moduleId) {
        const mod = (await functionModules.get(input.data.moduleId)) ?? null
        if (!mod) throw new HttpError(404, `功能模块不存在：${input.data.moduleId}`)
      }
      const at = nowIso()
      const nextStatus = input.data.status ?? current.status
      const resolvedAt =
        nextStatus === 'resolved'
          ? current.status === 'resolved' && current.resolvedAt
            ? current.resolvedAt
            : at
          : null
      const item: Clarification = {
        ...current,
        ...input.data,
        resolvedAt,
        updatedAt: at,
        version: nextVersion(current),
      }
      await clarifications.put(id, item)
      send(res, 200, { ok: true, item })
    },
  }),

  defineRoute({
    method: 'DELETE',
    pattern: '/tp/api/clarifications/:id',
    guard: 'human-ui',
    guardLevel: 'L2',
    guardLabel: '删除待澄清事项',
    handler: async ({ rc, params }) => {
      const { res } = rc
      const { clarifications } = rc.tables
      const id = params.id
      const current = (await clarifications.get(id)) ?? null
      if (!current) throw new HttpError(404, `待澄清事项不存在：${id}`)
      await clarifications.delete?.(id)
      send(res, 200, { ok: true, id })
    },
  }),
])

export async function handleFunctionalDesignAssetsRoutes(rc: RouteContext): Promise<boolean> {
  return dispatchFunctionalDesignAssetsRoutes(rc)
}
