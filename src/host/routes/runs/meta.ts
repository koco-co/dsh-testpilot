/** Host 路由子模块：AI 调用审计、生成批次、前端错误与保存视图 */
import {
  
  
  
  
  
  
  
  
  
  
  
  
  
  
  
  
  
  
  
  type AiGeneration,
  type AiGenerationKind,
  type AiInvocation } from "../../../shared/entities.js"
import { DEFAULT_PROJECT_ID,  HttpError,          nowIso,  paginateItems, readJson,  send } from "../../core/http.js"

import { collect,  nextEntityId } from "../../core/storage.js"
import type { RouteContext } from "../../core/route-context.js"

import { redactSessionId } from "../../../shared/redact.js"
import { redactText } from "../../redact.js"

import { toErrorMessage } from "../../../shared/utils.js"

export async function handleRunsMetaRoutes(rc: RouteContext): Promise<boolean> {
  const { req, res, url, path, method,  activeProjectId, domain,    tableOf } = rc
  const {
    docs, testpoints, cases,  
    webscripts, scenarios,     clarifications, defects } = rc.tables
  const {
    
    writeAudit } = rc.services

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

  const listViewsTable = tableOf<import("../../../shared/entities.js").ListViewRecord>('listviews')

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
