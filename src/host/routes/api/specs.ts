/** Host 接口自动化路由：接口测试规范（A17）。 */
import {
  API_SPEC_CATEGORIES,
  apiSpecCreate,
  apiSpecNewVersion,
  apiSpecPatch,
  type ApiTestSpec,
  type BusinessRule,
  type Doc,
  type ExperienceRecord,
} from '../../../shared/entities.js'
import { buildApiSpecInventory } from '../../../shared/api-spec-inventory.js'
import { DEFAULT_PROJECT_ID, HttpError, createdByOf, formatZodIssue, nowIso, readJson, send } from '../../core/http.js'
import { createRouter, defineRoute } from '../../core/router.js'
import { collect, nextEntityId } from '../../core/storage.js'
import type { RouteContext } from '../../core/route-context.js'

function normalizeModule(value: string): string {
  return value.trim().toLowerCase()
}

function appliesToModule(scope: string, module: string): { applicable: boolean; reason: string } {
  const target = normalizeModule(module)
  const rawScope = scope.trim()
  if (!rawScope || rawScope.includes('全部') || rawScope === '*') {
    return { applicable: true, reason: '全部接口适用' }
  }
  if (!target) return { applicable: true, reason: '未限定目标模块，返回全部生效规范' }
  const tokens = rawScope
    .split(/[,，、;；\s]+/)
    .map(normalizeModule)
    .filter(Boolean)
  const matched = tokens.some(
    (token) => token === '*' || token === target || target.includes(token) || token.includes(target),
  )
  return matched
    ? { applicable: true, reason: `适用范围命中「${rawScope}」` }
    : { applicable: false, reason: `限定其他范围「${rawScope}」` }
}

function applyPatch(item: ApiTestSpec, patch: ReturnType<typeof apiSpecPatch.parse>): ApiTestSpec {
  const next: ApiTestSpec = { ...item }
  if (patch.title !== undefined) next.title = patch.title
  if (patch.category !== undefined) next.category = patch.category
  if (patch.content !== undefined) next.content = patch.content
  if (patch.scope !== undefined) next.scope = patch.scope
  if (patch.source !== undefined) next.source = patch.source
  if (patch.sourceRefs !== undefined) next.sourceRefs = patch.sourceRefs
  return next
}

const apiSpecsRouter = createRouter([
  defineRoute({
    method: 'GET',
    pattern: '/tp/api/api-specs',
    guard: 'read',
    handler: async ({ rc }) => {
      const { res, url, tables } = rc
      const keyword = (url.searchParams.get('q') ?? '').trim().toLowerCase()
      const status = (url.searchParams.get('status') ?? '').trim()
      const category = (url.searchParams.get('category') ?? '').trim()
      const lineage = (url.searchParams.get('lineage') ?? '').trim()
      const all = (await collect(tables.apiSpecs)).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      const categoryCounts: Record<string, number> = Object.fromEntries(API_SPEC_CATEGORIES.map((item) => [item, 0]))
      for (const item of all) categoryCounts[item.category] = (categoryCounts[item.category] ?? 0) + 1
      const stats = {
        total: all.length,
        published: all.filter((item) => item.status === 'published').length,
        draft: all.filter((item) => item.status === 'draft').length,
        knowledge: all.filter((item) => item.source === 'knowledge').length,
      }
      let items = all
      if (status) items = items.filter((item) => item.status === status)
      if (category) items = items.filter((item) => item.category === category)
      if (lineage) items = items.filter((item) => item.lineage === lineage)
      if (keyword) {
        items = items.filter((item) =>
          `${item.id}\n${item.title}\n${item.content}\n${item.scope}`.toLowerCase().includes(keyword),
        )
      }
      send(res, 200, { ok: true, items, stats, categoryCounts })
    },
  }),

  defineRoute({
    method: 'GET',
    pattern: '/tp/api/api-specs/inventory',
    guard: 'read',
    handler: async ({ rc }) => {
      const { res, tables, tableOf } = rc
      const [docs, experiences, rules] = await Promise.all([
        collect<Doc>(tables.docs),
        collect<ExperienceRecord>(tableOf<ExperienceRecord>('experiences')),
        collect<BusinessRule>(tables.businessRules),
      ])
      const inventory = buildApiSpecInventory({
        docs: docs.map((item) => ({ kind: 'doc', id: item.id, title: item.title, content: item.content })),
        experiences: experiences.map((item) => ({
          kind: 'experience',
          id: item.id,
          title: item.title,
          content: item.content,
        })),
        rules: rules.map((item) => ({ kind: 'rule', id: item.id, title: item.title, content: item.content })),
      })
      send(res, 200, { ok: true, ...inventory })
    },
  }),

  defineRoute({
    method: 'GET',
    pattern: '/tp/api/api-specs/applicable',
    guard: 'read',
    handler: async ({ rc }) => {
      const { res, url, tables } = rc
      const module = (url.searchParams.get('module') ?? '').trim()
      const published = (await collect(tables.apiSpecs))
        .filter((item) => item.status === 'published')
        .sort(
          (a, b) =>
            API_SPEC_CATEGORIES.indexOf(a.category) - API_SPEC_CATEGORIES.indexOf(b.category) ||
            a.title.localeCompare(b.title),
        )
      const items = published.map((item) => ({ ...item, ...appliesToModule(item.scope, module) }))
      send(res, 200, {
        ok: true,
        module,
        items,
        applicableCount: items.filter((item) => item.applicable).length,
      })
    },
  }),

  defineRoute({
    method: 'POST',
    pattern: '/tp/api/api-specs',
    guard: 'write',
    handler: async ({ rc }) => {
      const { req, res, activeProjectId, domain, tables } = rc
      const input = apiSpecCreate.safeParse(await readJson(req))
      if (!input.success) throw new HttpError(422, formatZodIssue(input.error.issues))
      const at = nowIso()
      const id = await nextEntityId(domain, activeProjectId ?? DEFAULT_PROJECT_ID, 'aspec')
      const item: ApiTestSpec = {
        id,
        projectId: activeProjectId,
        lineage: id,
        title: input.data.title,
        category: input.data.category,
        content: input.data.content,
        scope: input.data.scope ?? '',
        status: 'draft',
        source: input.data.source ?? 'manual',
        sourceRefs: input.data.sourceRefs ?? [],
        publishedAt: null,
        supersededAt: null,
        createdAt: at,
        updatedAt: at,
        createdBy: createdByOf(req),
        version: 1,
      }
      await tables.apiSpecs.put(id, item)
      send(res, 201, { ok: true, item })
    },
  }),

  defineRoute({
    method: 'GET',
    pattern: '/tp/api/api-specs/:id',
    guard: 'read',
    handler: async ({ rc, params }) => {
      const { res, tables } = rc
      const item = await tables.apiSpecs.get(params.id)
      if (!item) throw new HttpError(404, `接口测试规范不存在：${params.id}`)
      const versions = (await collect(tables.apiSpecs))
        .filter((entry) => entry.lineage === item.lineage)
        .sort((a, b) => a.version - b.version)
      send(res, 200, { ok: true, item, versions })
    },
  }),

  defineRoute({
    method: 'PATCH',
    pattern: '/tp/api/api-specs/:id',
    guard: 'write',
    handler: async ({ rc, params }) => {
      const { req, res, tables } = rc
      const existing = await tables.apiSpecs.get(params.id)
      if (!existing) throw new HttpError(404, `接口测试规范不存在：${params.id}`)
      if (existing.status !== 'draft') {
        throw new HttpError(409, `${existing.id} 已发布或已取代，不可直接修改；请基于已发布版本创建新版本草稿`)
      }
      const input = apiSpecPatch.safeParse(await readJson(req))
      if (!input.success) throw new HttpError(422, formatZodIssue(input.error.issues))
      const updated = applyPatch(existing, input.data)
      if (!updated.content.trim()) throw new HttpError(422, '规范内容不能为空')
      updated.updatedAt = nowIso()
      await tables.apiSpecs.put(existing.id, updated)
      send(res, 200, { ok: true, item: updated })
    },
  }),

  defineRoute({
    method: 'DELETE',
    pattern: '/tp/api/api-specs/:id',
    guard: 'human-ui',
    guardLevel: 'L2',
    guardLabel: '删除接口测试规范草稿',
    handler: async ({ rc, params }) => {
      const { res, tables } = rc
      const existing = await tables.apiSpecs.get(params.id)
      if (!existing) throw new HttpError(404, `接口测试规范不存在：${params.id}`)
      if (existing.status !== 'draft') {
        throw new HttpError(409, '仅草稿状态的接口测试规范可删除；已发布与已取代版本需保留历史')
      }
      await tables.apiSpecs.delete?.(params.id)
      send(res, 200, { ok: true })
    },
  }),

  defineRoute({
    method: 'POST',
    pattern: '/tp/api/api-specs/:id/publish',
    guard: 'human-ui',
    guardLevel: 'L2',
    guardLabel: '发布接口测试规范',
    handler: async ({ rc, params }) => {
      const { res, tables } = rc
      const existing = await tables.apiSpecs.get(params.id)
      if (!existing) throw new HttpError(404, `接口测试规范不存在：${params.id}`)
      if (existing.status !== 'draft') throw new HttpError(409, '仅待发布草稿可以发布')
      if (!existing.title.trim() || !existing.content.trim()) {
        throw new HttpError(422, '规范名称与规范内容不能为空，无法发布')
      }
      const at = nowIso()
      const superseded: string[] = []
      for (const other of await collect(tables.apiSpecs)) {
        if (other.id === existing.id || other.lineage !== existing.lineage || other.status !== 'published') continue
        await tables.apiSpecs.put(other.id, { ...other, status: 'superseded', supersededAt: at, updatedAt: at })
        superseded.push(other.id)
      }
      const published: ApiTestSpec = {
        ...existing,
        status: 'published',
        publishedAt: at,
        supersededAt: null,
        updatedAt: at,
      }
      await tables.apiSpecs.put(existing.id, published)
      send(res, 200, { ok: true, item: published, superseded })
    },
  }),

  defineRoute({
    method: 'POST',
    pattern: '/tp/api/api-specs/:id/new-version',
    guard: 'write',
    handler: async ({ rc, params }) => {
      const { req, res, activeProjectId, domain, tables } = rc
      const existing = await tables.apiSpecs.get(params.id)
      if (!existing) throw new HttpError(404, `接口测试规范不存在：${params.id}`)
      if (existing.status !== 'published') throw new HttpError(409, '仅已发布规范可创建新版本草稿')
      const all = await collect(tables.apiSpecs)
      const pendingDraft = all.find((entry) => entry.lineage === existing.lineage && entry.status === 'draft')
      if (pendingDraft) {
        throw new HttpError(409, `该规范已有待发布草稿 ${pendingDraft.id}，请先编辑或发布后再创建新版本`)
      }
      const parsed = apiSpecNewVersion.safeParse(await readJson(req).catch(() => ({})))
      if (!parsed.success) throw new HttpError(422, formatZodIssue(parsed.error.issues))
      const version =
        all
          .filter((entry) => entry.lineage === existing.lineage)
          .reduce((max, entry) => Math.max(max, entry.version), 0) + 1
      const at = nowIso()
      const id = await nextEntityId(domain, activeProjectId ?? DEFAULT_PROJECT_ID, 'aspec')
      const draft = applyPatch(
        {
          ...existing,
          id,
          lineage: existing.lineage,
          status: 'draft',
          version,
          publishedAt: null,
          supersededAt: null,
          createdAt: at,
          createdBy: createdByOf(req),
        },
        parsed.data,
      )
      if (!draft.content.trim()) throw new HttpError(422, '规范内容不能为空')
      draft.updatedAt = at
      await tables.apiSpecs.put(id, draft)
      send(res, 201, { ok: true, item: draft })
    },
  }),
])

export async function handleApiSpecRoutes(rc: RouteContext): Promise<boolean> {
  return apiSpecsRouter(rc)
}
