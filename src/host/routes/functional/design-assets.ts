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
  assertHumanUiOrigin,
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
} from "../../core/http.js"
import { consumeOneTimeCredential } from "../../core/credentials.js"
import { collect, nextEntityId } from "../../core/storage.js"
import type { RouteContext } from "../../core/route-context.js"
import { runAtomicBatch } from "./batch.js"

export async function handleFunctionalDesignAssetsRoutes(rc: RouteContext): Promise<boolean> {
  const { req, res, url, path, method, activeProjectId, domain, idMatch } = rc
  const { testpoints, cases, functionModules, businessRules, clarifications } = rc.tables
  const { recordGenerated } = rc.services

  if (method === 'GET' && path === '/tp/api/function-modules') {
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
        openClarificationCount: allClarifications.filter((item) => item.moduleId === module.id && item.status === 'open').length,
      }))
    send(res, 200, { ok: true, ...optionalPaginateItems(items, url.searchParams) })
    return true
  }

  if (method === 'POST' && path === '/tp/api/function-modules') {
    const input = functionModuleCreate.safeParse(await readJson(req))
    if (!input.success) throw new HttpError(422, formatZodIssue(input.error.issues))
    const name = input.data.name.trim()
    if (name.length === 0) throw new HttpError(422, '功能模块名称不能为空')
    const duplicate = (await collect(functionModules)).find((module) => module.name.trim() === name)
    if (duplicate) throw new HttpError(409, `功能模块名称已存在：${name}（${duplicate.id}），请换一个名称`)
    const at = nowIso()
    const id = await nextEntityId(domain, DEFAULT_PROJECT_ID, 'mod')
    const item: FunctionModule = {
      id,
      projectId: activeProjectId,
      name,
      description: input.data.description ?? '',
      status: 'draft',
      createdAt: at,
      updatedAt: at,
      createdBy: createdByOf(req),
    }
    await functionModules.put(id, item)
    send(res, 201, { ok: true, item })
    return true
  }

  if (method === 'PATCH' && idMatch('/tp/api/function-modules')) {
    const id = idMatch('/tp/api/function-modules') as string
    const existing = await functionModules.get(id)
    if (!existing) throw new HttpError(404, `功能模块不存在：${id}`)
    const rawBody = (await readJson(req)) as Record<string, unknown>
    assertVersionMatch(existing, rawBody?.expectedVersion ?? rawBody?.version)
    const input = functionModulePatch.safeParse(rawBody)
    if (!input.success) throw new HttpError(422, formatZodIssue(input.error.issues))
    if (input.data.name !== undefined) {
      const name = input.data.name.trim()
      if (name.length === 0) throw new HttpError(422, '功能模块名称不能为空')
      const duplicate = (await collect(functionModules)).find((module) => module.id !== id && module.name.trim() === name)
      if (duplicate) throw new HttpError(409, `功能模块名称已存在：${name}（${duplicate.id}），请换一个名称`)
    }
    const item: FunctionModule = { ...existing, ...input.data, updatedAt: nowIso(), version: nextVersion(existing) }
    await functionModules.put(id, item)
    send(res, 200, { ok: true, item })
    return true
  }

  if (method === 'DELETE' && idMatch('/tp/api/function-modules')) {
    const id = idMatch('/tp/api/function-modules') as string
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
    return true
  }

  if (method === 'GET' && path === '/tp/api/business-rules') {
    const moduleId = url.searchParams.get('moduleId')
    const q = (url.searchParams.get('q') ?? '').trim().toLowerCase()
    const items = (await collect(businessRules))
      .filter((rule) => (!moduleId || rule.moduleId === moduleId) && (!q || `${rule.id} ${rule.title} ${rule.content ?? ''}`.toLowerCase().includes(q)))
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    send(res, 200, { ok: true, ...optionalPaginateItems(items, url.searchParams) })
    return true
  }

  if (method === 'POST' && path === '/tp/api/business-rules') {
    const input = businessRuleCreate.safeParse(await readJson(req))
    if (!input.success) throw new HttpError(422, formatZodIssue(input.error.issues))
    const at = nowIso()
    const id = await nextEntityId(domain, DEFAULT_PROJECT_ID, 'br')
    const item: BusinessRule = {
      id,
      projectId: activeProjectId,
      moduleId: input.data.moduleId ?? null,
      title: input.data.title,
      content: input.data.content ?? '',
      status: input.data.status ?? 'draft',
      createdAt: at,
      updatedAt: at,
      createdBy: createdByOf(req),
    }
    await businessRules.put(id, item)
    await recordGenerated('rule', [id])
    send(res, 201, { ok: true, item })
    return true
  }

  if (method === 'DELETE' && (idMatch('/tp/api/business-rules') || idMatch('/tp/api/rules'))) {
    // #124：只删规则实体，不动生成记录、运行记录与产物文件。
    const id = (idMatch('/tp/api/business-rules') ?? idMatch('/tp/api/rules')) as string
    const existing = await businessRules.get(id)
    if (!existing) throw new HttpError(404, `业务规则不存在：${id}`)
    await businessRules.delete?.(id)
    send(res, 200, { ok: true, id })
    return true
  }

  if (method === 'POST' && path.startsWith('/tp/api/business-rules/') && path.endsWith('/confirm-no-update')) {
    assertHumanUiOrigin(req, '确认业务规则无需修订')
    const id = decodeURIComponent(path.slice('/tp/api/business-rules/'.length, -'/confirm-no-update'.length))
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
    const item: BusinessRule = { ...existing, pendingUpdate: false, version: nextVersion(existing), updatedAt: nowIso() }
    await businessRules.put(id, item)
    await rc.services.writeAudit('rule.confirm_no_update', id, 'L2 确认无需修订，清除业务规则待更新标记')
    send(res, 200, { ok: true, item })
    return true
  }

  if (method === 'PATCH' && path === '/tp/api/business-rules/bulk') {
    const body = (await readJson(req)) as { ids?: unknown; status?: unknown; moduleId?: unknown }
    const ids = Array.isArray(body?.ids) ? body.ids.filter((id): id is string => typeof id === 'string' && id.trim().length > 0) : []
    if (ids.length === 0) throw new HttpError(422, 'ids 不能为空')
    if (body.status !== undefined && body.status !== 'draft' && body.status !== 'confirmed' && body.status !== 'deprecated') {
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
      const clearPending = !isAiOrCliRequest(req) && hasValidUiNonce(req) && existing.pendingUpdate && body.status === 'confirmed'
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
    return true
  }

  if (method === 'PATCH' && idMatch('/tp/api/business-rules')) {
    const id = idMatch('/tp/api/business-rules') as string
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
    return true
  }

  if (method === 'GET' && path === '/tp/api/testpoints') {
    const [rawPoints, allCases] = await Promise.all([collect(testpoints), collect(cases)])
    const caseCountByTp = new Map<string, number>()
    for (const tc of allCases) {
      if (tc.testPointId) caseCountByTp.set(tc.testPointId, (caseCountByTp.get(tc.testPointId) ?? 0) + 1)
    }
    const all = rawPoints
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      .map((tp) => ({ ...tp, caseCount: caseCountByTp.get(tp.id) ?? 0 }))
    send(res, 200, { ok: true, ...paginateItems(all, url.searchParams, 200, 1000) })
    return true
  }

  if (method === 'POST' && path === '/tp/api/testpoints') {
    const input = testPointCreate.safeParse(await readJson(req))
    if (!input.success) throw new HttpError(422, formatZodIssue(input.error.issues))
    const at = nowIso()
    const id = await nextEntityId(domain, DEFAULT_PROJECT_ID, 'tp')
    const tp: TestPoint = {
      id,
      projectId: activeProjectId,
      docId: input.data.docId ?? null,
      moduleId: input.data.moduleId ?? null,
      title: input.data.title,
      category: input.data.category ?? 'functional',
      priority: input.data.priority ?? 'P2',
      description: input.data.description ?? '',
      status: 'draft',
      createdAt: at,
      updatedAt: at,
      createdBy: createdByOf(req),
    }
    await testpoints.put(id, tp)
    await recordGenerated('point', [id])
    send(res, 201, { ok: true, item: tp })
    return true
  }

  if (method === 'PATCH' && (path === '/tp/api/testpoints/bulk' || path === '/tp/api/cases/bulk')) {
    const rawBody = (await readJson(req)) as { ids?: unknown; status?: unknown; moduleId?: unknown }
    const ids = Array.isArray(rawBody?.ids) ? rawBody.ids.filter((id): id is string => typeof id === 'string' && id.trim().length > 0) : []
    if (ids.length === 0) throw new HttpError(422, 'ids 不能为空')
    if (rawBody.status !== undefined && rawBody.status !== 'draft' && rawBody.status !== 'confirmed' && rawBody.status !== 'deprecated') {
      throw new HttpError(422, 'status 仅支持 draft / confirmed / deprecated')
    }
    if (rawBody.status === 'confirmed') {
      assertHumanUiAction(req, path.includes('testpoints') ? '批量确认测试点' : '批量确认功能用例')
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
    if (path.includes('testpoints')) {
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
    return true
  }

  if (method === 'DELETE' && idMatch('/tp/api/testpoints')) {
    const id = idMatch('/tp/api/testpoints') as string
    const existing = await testpoints.get(id)
    if (!existing) throw new HttpError(404, `测试点不存在：${id}`)
    const linkedCases = (await collect(cases)).filter((tc) => tc.testPointId === id)
    if (linkedCases.length > 0) {
      const sampleIds = linkedCases.slice(0, 5).map((tc) => tc.id).join('、')
      throw new HttpError(409, `测试点正被 ${linkedCases.length} 条测试用例引用（${sampleIds}${linkedCases.length > 5 ? ' 等' : ''}），请先解绑或改为「已废弃」`)
    }
    await testpoints.delete?.(id)
    send(res, 200, { ok: true, id })
    return true
  }

  if (method === 'POST' && path.startsWith('/tp/api/testpoints/') && path.endsWith('/confirm-no-update')) {
    assertHumanUiOrigin(req, '确认测试点无需修订')
    const id = decodeURIComponent(path.slice('/tp/api/testpoints/'.length, -'/confirm-no-update'.length))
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
    return true
  }

  if (method === 'PATCH' && idMatch('/tp/api/testpoints')) {
    const id = idMatch('/tp/api/testpoints') as string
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
    return true
  }

  /* ---------------- 待澄清事项（v1.2，功能测试） ---------------- */

  if (method === 'GET' && path === '/tp/api/clarifications') {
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
    return true
  }

  if (method === 'POST' && path === '/tp/api/testpoints/batch') {
    return runAtomicBatch(rc, {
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
  }

  if (method === 'POST' && path === '/tp/api/business-rules/batch') {
    return runAtomicBatch(rc, {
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
        status: data.status ?? 'draft',
        createdAt: at,
        updatedAt: at,
        createdBy: 'human',
      }),
    })
  }

  if (method === 'POST' && path === '/tp/api/clarifications/batch') {
    return runAtomicBatch(rc, {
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
  }

  if (method === 'POST' && path === '/tp/api/clarifications') {
    const input = clarificationCreate.safeParse(await readJson(req))
    if (!input.success) throw new HttpError(422, formatZodIssue(input.error.issues))
    if (input.data.moduleId) {
      const mod = (await functionModules.get(input.data.moduleId)) ?? null
      if (!mod) throw new HttpError(404, `功能模块不存在：${input.data.moduleId}`)
    }
    const at = nowIso()
    const id = await nextEntityId(domain, DEFAULT_PROJECT_ID, 'clar')
    const item: Clarification = {
      id,
      projectId: activeProjectId,
      moduleId: input.data.moduleId ?? null,
      title: input.data.title,
      detail: input.data.detail ?? '',
      ...(input.data.background !== undefined ? { background: input.data.background } : {}),
      ...(input.data.impact !== undefined ? { impact: input.data.impact } : {}),
      ...(input.data.options !== undefined ? { options: input.data.options } : {}),
      status: 'open',
      createdAt: at,
      updatedAt: at,
      createdBy: createdByOf(req),
    }
    await clarifications.put(id, item)
    await recordGenerated('clarification', [id])
    send(res, 201, { ok: true, item })
    return true
  }

  if (method === 'PATCH' && path === '/tp/api/clarifications/bulk') {
    const body = (await readJson(req)) as {
      ids?: unknown
      status?: unknown
      moduleId?: unknown
      answer?: unknown
      selectedOption?: unknown
    }
    const ids = Array.isArray(body?.ids) ? body.ids.filter((id): id is string => typeof id === 'string' && id.trim().length > 0) : []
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
        ...(body.selectedOption === null || typeof body.selectedOption === 'string' ? { selectedOption: body.selectedOption } : {}),
        status: nextStatus,
        resolvedAt,
        updatedAt: at,
        version: nextVersion(current),
      }
      await clarifications.put(id, item)
      updated.push(item)
    }
    send(res, 200, { ok: true, count: updated.length, items: updated })
    return true
  }

  if (method === 'PATCH' && /^\/tp\/api\/clarifications\/[^/]+$/.test(path)) {
    const id = decodeURIComponent(path.slice('/tp/api/clarifications/'.length))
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
    return true
  }

  if (method === 'DELETE' && /^\/tp\/api\/clarifications\/[^/]+$/.test(path)) {
    const id = decodeURIComponent(path.slice('/tp/api/clarifications/'.length))
    const current = (await clarifications.get(id)) ?? null
    if (!current) throw new HttpError(404, `待澄清事项不存在：${id}`)
    await clarifications.delete?.(id)
    send(res, 200, { ok: true, id })
    return true
  }

  return false
}
