/** Host 功能测试路由：需求文档与团队用例规范。 */

import {
  docCreate,
  docPatch,
  docNormalizeSave,
  CASE_SPEC_FIELD_LABELS,
  caseSpecCreate,
  caseSpecDraftSchema,
  caseSpecFieldSet,
  caseSpecParseRequest,
  caseSpecPatch,
  caseSpecRegenerateRequest,
  caseSpecSuggestionApply,
  CASE_SPEC_FIELD_KEYS,
  type CaseSpec,
  type CaseSpecSuggestion,
  type Doc,
  type DocVersion,
  type TestCase,
} from '../../../shared/entities.js'
import {
  DEFAULT_PROJECT_ID,
  HttpError,
  assertVersionMatch,
  createdByOf,
  formatZodIssue,
  nowIso,
  readJson,
  send,
} from '../../core/http.js'
import { createRouter, defineRoute } from '../../core/router.js'
import { propagateDocUpdate } from '../../core/traceability.js'
import { applyCaseSpecFieldPatch, collect, coveredCaseSpecFields, nextEntityId } from '../../core/storage.js'
import type { RouteContext } from '../../core/route-context.js'
import { extractDocxText, isDocxFileName } from '../../docx.js'
import { extractPdfText, isPdfFileName, PdfError } from '../../pdf.js'

const dispatchFunctionalDocsSpecsRoutes = createRouter([
  defineRoute({
    method: 'GET',
    pattern: '/tp/api/case-specs',
    guard: 'read',
    handler: async ({ rc }) => {
      const { res, url } = rc
      const { caseSpecs } = rc.tables
      const keyword = (url.searchParams.get('q') ?? '').trim().toLowerCase()
      const status = (url.searchParams.get('status') ?? '').trim()
      const lineage = (url.searchParams.get('lineage') ?? '').trim()
      let items = (await collect(caseSpecs)).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      if (keyword) items = items.filter((item) => `${item.title}\n${item.notes}`.toLowerCase().includes(keyword))
      if (status) items = items.filter((item) => item.status === status)
      if (lineage) items = items.filter((item) => item.lineage === lineage)
      send(res, 200, { ok: true, items })
    },
  }),

  defineRoute({
    method: 'POST',
    pattern: '/tp/api/case-specs',
    guard: 'write',
    handler: async ({ rc }) => {
      const { req, res, activeProjectId, domain } = rc
      const { caseSpecs } = rc.tables
      const rawBody = (await readJson(req)) as Record<string, unknown>
      const input = caseSpecCreate.safeParse(rawBody)
      if (!input.success) throw new HttpError(422, formatZodIssue(input.error.issues))
      const at = nowIso()
      const id = await nextEntityId(domain, DEFAULT_PROJECT_ID, 'cspec')
      const lineage = input.data.lineage ?? id
      const sameLineage = (await collect(caseSpecs)).filter((item) => item.lineage === lineage)
      if (input.data.lineage && sameLineage.length === 0) {
        throw new HttpError(422, `用例规范谱系不存在：${lineage}`)
      }
      const version = sameLineage.reduce((max, item) => Math.max(max, item.version), 0) + 1
      const fields = caseSpecFieldSet.parse({})
      applyCaseSpecFieldPatch(fields, rawBody.fields)
      const item: CaseSpec = {
        id,
        projectId: activeProjectId,
        lineage,
        version,
        title: input.data.title,
        status: 'draft',
        source: input.data.source ?? 'manual',
        sourceFiles: input.data.sourceFiles ?? [],
        notes: input.data.notes ?? '',
        confidence: input.data.confidence ?? null,
        fields,
        createdAt: at,
        updatedAt: at,
        createdBy: createdByOf(req),
      }
      await caseSpecs.put(id, item)
      send(res, 201, { ok: true, item })
    },
  }),

  // #101：AI 从团队样例用例中提炼规范草案（只返回草案，不落库；确认由页面走创建+确认接口）。
  defineRoute({
    method: 'POST',
    pattern: '/tp/api/case-specs/parse',
    guard: 'write',
    schema: caseSpecParseRequest,
    handler: async ({ rc, body }) => {
      const { res, ctx } = rc
      const { callModelForJson } = rc.services
      if (!ctx.llm || !ctx.agentDefaultModel) {
        throw new HttpError(503, '当前宿主未提供 llm/agentDefaultModel 服务，无法解析用例规范')
      }
      const selection = ctx.agentDefaultModel.currentSelection()
      if (!selection?.provider || !selection?.model) {
        throw new HttpError(503, '未配置默认模型，请先在 DSH 设置中选择模型后再试')
      }
      const samples = body.files.map((file) => ({ name: file.name, content: file.content.slice(0, 12000) }))
      const fieldHints = CASE_SPEC_FIELD_KEYS.map((key) => `${key}（${CASE_SPEC_FIELD_LABELS[key]}）`).join('、')
      const system =
        '你是一名资深测试架构师，负责从团队提供的样例用例中提炼可复用的用例规范。只输出一个 JSON 对象，不要 Markdown 代码围栏、不要额外解释；不要编造样例里不存在的约定，无法判断的字段给空规则。'
      const prompt = [
        '请阅读下面这些团队样例用例，提炼一份可执行的团队用例规范草案。',
        '要求：',
        `1. 输出字段必须且仅包含这些键：${fieldHints}；每个字段给出 rule（一句话可执行的规则，中文）与 sample（样例中对应的示例摘录，尽量短）。`,
        '2. 规范要能直接用于评审新用例，规则需可判定（避免「尽量」「合理」这类模糊表述）。',
        '3. confidence 取 0-1：样例覆盖越充分越高；证据不足时给低置信度。',
        '4. evidence 数组逐条引用文件与原文摘录（每条不超过 200 字），引用必须来自样例原文。',
        '5. 只输出 JSON：{"title":"团队用例规范","notes":"可选补充说明","confidence":0.8,"fields":{"title":{"rule":"...","sample":"..."}},"evidence":[{"field":"title","file":"a.md","excerpt":"..."}]}',
        body.title ? `规范标题建议：${body.title}` : '',
        '',
        '样例文件：',
        JSON.stringify(samples, null, 2),
      ]
        .filter((line) => line !== '')
        .join('\n')
      const draft = await callModelForJson({
        selection: { provider: selection.provider, model: selection.model },
        system,
        prompt,
        temperature: 0,
        schema: caseSpecDraftSchema,
        label: '用例规范',
      })
      send(res, 200, { ok: true, draft, model: `${selection.provider}/${selection.model}` })
    },
  }),

  defineRoute({
    method: 'POST',
    pattern: '/tp/api/case-specs/:id/confirm',
    guard: 'write',
    handler: async ({ rc, params }) => {
      const { res } = rc
      const { caseSpecs } = rc.tables
      const id = params.id
      const existing = await caseSpecs.get(id)
      if (!existing) throw new HttpError(404, `用例规范不存在：${id}`)
      if (existing.status !== 'draft') throw new HttpError(409, `用例规范 ${id} 已确认，无需重复确认`)
      const item: CaseSpec = { ...existing, status: 'confirmed', updatedAt: nowIso() }
      await caseSpecs.put(id, item)
      send(res, 200, { ok: true, item })
    },
  }),

  defineRoute({
    method: 'POST',
    pattern: '/tp/api/case-specs/:id/regenerate',
    guard: 'write',
    schema: caseSpecRegenerateRequest,
    handler: async ({ rc, params, body }) => {
      const { res, activeProjectId, domain } = rc
      const { cases, caseSpecs, caseSpecSuggestions } = rc.tables
      const id = params.id
      const spec = await caseSpecs.get(id)
      if (!spec) throw new HttpError(404, `用例规范不存在：${id}`)
      if (spec.status !== 'confirmed') {
        throw new HttpError(422, `用例规范 ${id} 尚未确认，不能作为批量重新生成的目标版本；请先确认后再执行`)
      }
      const scopeIds = new Set(body.ids)
      const allCases = await collect(cases)
      const allSpecs = await collect(caseSpecs)
      const specById = new Map(allSpecs.map((item) => [item.id, item]))
      const existingSuggestions = await collect(caseSpecSuggestions)
      let scopeCases: TestCase[]
      if (body.scopeKind === 'case') {
        scopeCases = allCases.filter((item) => scopeIds.has(item.id))
      } else if (body.scopeKind === 'module') {
        scopeCases = allCases.filter((item) => item.moduleId !== null && scopeIds.has(item.moduleId))
      } else {
        scopeCases = allCases.filter((item) => item.testPointId !== null && scopeIds.has(item.testPointId))
      }
      scopeCases.sort((a, b) => a.id.localeCompare(b.id))
      const limit = Math.min(body.limit, 100)
      const selected = scopeCases.slice(0, limit)
      const impact = {
        scopeCount: scopeCases.length,
        considering: selected.length,
        skippedConfirmed: 0,
        aligned: 0,
        alreadySuggested: 0,
        willCreate: 0,
      }
      const items: CaseSpecSuggestion[] = []
      for (const testCase of selected) {
        if (testCase.status === 'confirmed') {
          impact.skippedConfirmed += 1
          continue
        }
        const fromSpec = testCase.caseSpecId ? (specById.get(testCase.caseSpecId) ?? null) : null
        const changes: CaseSpecSuggestion['changes'] = []
        for (const key of CASE_SPEC_FIELD_KEYS) {
          const before = fromSpec?.fields?.[key]
          const after = spec.fields[key]
          const beforeRule = (before?.rule ?? '').trim()
          const afterRule = (after.rule ?? '').trim()
          const parts: string[] = []
          if (beforeRule !== afterRule) {
            parts.push(`规则：${beforeRule || '（空）'} → ${afterRule || '（空）'}`)
          }
          if (Boolean(before?.required) !== Boolean(after.required)) {
            parts.push(after.required ? '新规范要求必填' : '新规范取消必填')
          }
          if (parts.length > 0) {
            changes.push({
              field: key,
              label: CASE_SPEC_FIELD_LABELS[key],
              reason: parts.join('；').slice(0, 1800),
            })
          }
        }
        if (changes.length === 0) {
          impact.aligned += 1
          continue
        }
        const dup = existingSuggestions.find(
          (item) => item.caseId === testCase.id && item.specId === spec.id && item.status === 'pending',
        )
        if (dup) {
          impact.alreadySuggested += 1
          if (items.length < 100) items.push(dup)
          continue
        }
        impact.willCreate += 1
        if (body.dryRun) continue
        const at = nowIso()
        const sid = await nextEntityId(domain, DEFAULT_PROJECT_ID, 'csug')
        const created: CaseSpecSuggestion = {
          id: sid,
          projectId: activeProjectId,
          specId: spec.id,
          specVersion: spec.version,
          caseId: testCase.id,
          fromSpecId: testCase.caseSpecId,
          fromVersion: testCase.caseSpecVersion,
          status: 'pending',
          changes,
          failureReason: '',
          createdAt: at,
          updatedAt: at,
          createdBy: 'human',
        }
        await caseSpecSuggestions.put(sid, created)
        items.push(created)
      }
      send(res, 200, {
        ok: true,
        dryRun: body.dryRun,
        spec: { id: spec.id, version: spec.version, title: spec.title },
        impact,
        items,
      })
    },
  }),

  defineRoute({
    method: 'GET',
    pattern: '/tp/api/case-spec-suggestions',
    guard: 'read',
    handler: async ({ rc }) => {
      const { res, url } = rc
      const { caseSpecSuggestions } = rc.tables
      const specId = url.searchParams.get('specId')
      const status = url.searchParams.get('status')
      let items = await collect(caseSpecSuggestions)
      if (specId) items = items.filter((item) => item.specId === specId)
      if (status) items = items.filter((item) => item.status === status)
      items.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      send(res, 200, { ok: true, items })
    },
  }),

  defineRoute({
    method: 'POST',
    pattern: '/tp/api/case-spec-suggestions/apply',
    guard: 'write',
    schema: caseSpecSuggestionApply,
    handler: async ({ rc, body }) => {
      const { res } = rc
      const { cases, caseSpecs, caseSpecSuggestions } = rc.tables
      const applied: string[] = []
      const failed: Array<{ id: string; reason: string }> = []
      for (const suggestionId of body.ids) {
        const suggestion = await caseSpecSuggestions.get(suggestionId)
        if (!suggestion) {
          failed.push({ id: suggestionId, reason: '建议不存在' })
          continue
        }
        if (suggestion.status !== 'pending' && suggestion.status !== 'failed') {
          failed.push({ id: suggestionId, reason: `当前状态为 ${suggestion.status}，不可重复处理` })
          continue
        }
        if (body.action === 'ignore') {
          await caseSpecSuggestions.put(suggestionId, {
            ...suggestion,
            status: 'ignored',
            updatedAt: nowIso(),
          })
          applied.push(suggestionId)
          continue
        }
        const testCase = await cases.get(suggestion.caseId)
        if (!testCase) {
          await caseSpecSuggestions.put(suggestionId, {
            ...suggestion,
            status: 'failed',
            failureReason: `用例不存在：${suggestion.caseId}，无法应用规范版本`,
            updatedAt: nowIso(),
          })
          failed.push({ id: suggestionId, reason: `用例不存在：${suggestion.caseId}` })
          continue
        }
        if (testCase.status === 'confirmed') {
          await caseSpecSuggestions.put(suggestionId, {
            ...suggestion,
            status: 'skipped',
            failureReason: '用例已人工确认，不覆盖；如需调整请先在用例详情中改为草稿',
            updatedAt: nowIso(),
          })
          failed.push({ id: suggestionId, reason: '用例已人工确认，不覆盖' })
          continue
        }
        const targetSpec = await caseSpecs.get(suggestion.specId)
        const updated: TestCase = {
          ...testCase,
          caseSpecId: suggestion.specId,
          caseSpecVersion: suggestion.specVersion,
          caseSpecCoveredFields: coveredCaseSpecFields(targetSpec),
          updatedAt: nowIso(),
        }
        await cases.put(updated.id, updated)
        await caseSpecSuggestions.put(suggestionId, {
          ...suggestion,
          status: 'accepted',
          failureReason: '',
          updatedAt: nowIso(),
        })
        applied.push(suggestionId)
      }
      send(res, 200, { ok: true, applied, failed })
    },
  }),

  defineRoute({
    method: 'POST',
    pattern: '/tp/api/case-spec-suggestions/:id/retry',
    guard: 'write',
    handler: async ({ rc, params }) => {
      const { res } = rc
      const { caseSpecSuggestions } = rc.tables
      const id = params.id
      const suggestion = await caseSpecSuggestions.get(id)
      if (!suggestion) throw new HttpError(404, `规范建议不存在：${id}`)
      if (suggestion.status !== 'failed') {
        throw new HttpError(409, `规范建议 ${id} 当前状态为 ${suggestion.status}，只有失败项可以重试`)
      }
      const item: CaseSpecSuggestion = { ...suggestion, status: 'pending', failureReason: '', updatedAt: nowIso() }
      await caseSpecSuggestions.put(id, item)
      send(res, 200, { ok: true, item })
    },
  }),

  defineRoute({
    method: 'GET',
    pattern: '/tp/api/case-specs/:id',
    guard: 'read',
    handler: async ({ rc, params }) => {
      const { res } = rc
      const { caseSpecs } = rc.tables
      const id = params.id
      const item = await caseSpecs.get(id)
      if (!item) throw new HttpError(404, `用例规范不存在：${id}`)
      send(res, 200, { ok: true, item })
    },
  }),

  defineRoute({
    method: 'PATCH',
    pattern: '/tp/api/case-specs/:id',
    guard: 'write',
    handler: async ({ rc, params }) => {
      const { req, res } = rc
      const { caseSpecs } = rc.tables
      const id = params.id
      const existing = await caseSpecs.get(id)
      if (!existing) throw new HttpError(404, `用例规范不存在：${id}`)
      if (existing.status !== 'draft') {
        throw new HttpError(409, `用例规范 ${id} 已确认，不可直接编辑；请基于它新建草稿版本`)
      }
      const rawBody = (await readJson(req)) as Record<string, unknown>
      assertVersionMatch(existing, rawBody?.expectedVersion)
      if (
        typeof rawBody?.expectedUpdatedAt === 'string' &&
        rawBody.expectedUpdatedAt.trim().length > 0 &&
        rawBody.expectedUpdatedAt !== existing.updatedAt
      ) {
        throw new HttpError(409, '该资产已被他处修改，请刷新后合并处理', 'VERSION_CONFLICT')
      }
      const input = caseSpecPatch.safeParse(rawBody)
      if (!input.success) throw new HttpError(422, formatZodIssue(input.error.issues))
      const fields = { ...existing.fields }
      applyCaseSpecFieldPatch(fields, rawBody.fields)
      const item: CaseSpec = {
        ...existing,
        title: input.data.title ?? existing.title,
        sourceFiles: input.data.sourceFiles ?? existing.sourceFiles,
        notes: input.data.notes ?? existing.notes,
        confidence: input.data.confidence === undefined ? existing.confidence : input.data.confidence,
        fields,
        updatedAt: nowIso(),
      }
      await caseSpecs.put(id, item)
      send(res, 200, { ok: true, item })
    },
  }),

  defineRoute({
    method: 'GET',
    pattern: '/tp/api/docs',
    guard: 'read',
    handler: async ({ rc }) => {
      const { res, url } = rc
      const { docs } = rc.tables
      const keyword = (url.searchParams.get('q') ?? '').trim().toLowerCase()
      let items = (await collect(docs)).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      if (keyword) {
        items = items.filter((item) => `${item.title}\n${item.content}`.toLowerCase().includes(keyword))
      }
      send(res, 200, { ok: true, items })
    },
  }),

  defineRoute({
    method: 'POST',
    pattern: '/tp/api/docs',
    guard: 'write',
    schema: docCreate,
    handler: async ({ rc, body }) => {
      const { req, res, activeProjectId, domain } = rc
      const { docs } = rc.tables
      const designPlatform = body.designPlatform ?? null
      if (body.sourceType === 'design' || body.format === 'design') {
        if (!designPlatform) throw new HttpError(422, '登记设计稿时必须提供设计平台（figma/lanhu/other）')
        if ((body.sourceFiles ?? []).length === 0)
          throw new HttpError(422, '设计稿需至少提供链接或导出素材文件；请上传 PNG/PDF/JSON 导出文件或登记设计稿链接')
        for (const sourceFile of body.sourceFiles ?? []) {
          if (sourceFile.length > 300) throw new HttpError(422, '设计稿链接或素材路径不能超过 300 字符')
          if (/^https?:\/\//i.test(sourceFile)) {
            try {
              const parsed = new URL(sourceFile)
              if (
                [...parsed.searchParams.keys()].some((key) => /^(token|access_token|sign|signature|code)$/i.test(key))
              ) {
                throw new HttpError(422, '设计稿链接包含访问令牌等查询参数，请先移除敏感参数后重试')
              }
            } catch (err) {
              if (err instanceof HttpError) throw err
              throw new HttpError(422, '设计稿链接格式不合法，请使用 http(s) 地址')
            }
          }
        }
      }
      const at = nowIso()
      const id = await nextEntityId(domain, DEFAULT_PROJECT_ID, 'doc')
      const doc: Doc = {
        id,
        projectId: activeProjectId,
        title: body.title,
        content: body.content ?? '',
        format: body.format ?? 'md',
        source: body.source ?? 'paste',
        status: 'draft',
        sourceType: body.sourceType ?? 'paste',
        sourceFiles: body.sourceFiles ?? [],
        designPlatform,
        normalized: {},
        normalizeStatus: 'draft',
        isIteration: body.isIteration ?? false,
        version: 0,
        sourceDocId: body.sourceDocId ?? null,
        archived: false,
        parseStatus: (body.content ?? '').trim() ? 'parsed' : 'unparsed',
        parseError: null,
        currentVersion: 1,
        archivedAt: null,
        createdAt: at,
        updatedAt: at,
        createdBy: createdByOf(req),
      }
      await docs.put(id, doc)
      const versionId = await nextEntityId(domain, DEFAULT_PROJECT_ID, 'docv')
      await rc.tables.docVersions.put(versionId, {
        id: versionId,
        projectId: activeProjectId,
        docId: id,
        version: 1,
        title: doc.title,
        content: doc.content,
        format: doc.format,
        sourceType: doc.sourceType ?? 'file',
        sourceFiles: doc.sourceFiles ?? [],
        parseStatus: doc.parseStatus ?? 'parsed',
        parseError: null,
        createdAt: at,
        createdBy: createdByOf(req),
      } as DocVersion)
      send(res, 201, { ok: true, item: doc })
    },
  }),

  defineRoute({
    method: 'POST',
    pattern: '/tp/api/docs/import',
    guard: 'write',
    handler: async ({ rc }) => {
      const { req, res, activeProjectId, domain } = rc
      const { docs } = rc.tables
      const body = (await readJson(req, 9 * 1024 * 1024)) as { fileName?: unknown; base64?: unknown }
      const fileName = typeof body.fileName === 'string' ? body.fileName.trim() : ''
      const ext = fileName.includes('.') ? fileName.slice(fileName.lastIndexOf('.')).toLowerCase() : ''
      if (!['.md', '.markdown', '.txt', '.json', '.yaml', '.yml', '.docx', '.pdf'].includes(ext)) {
        throw new HttpError(
          422,
          `不支持的文件格式${ext ? '：' + ext : ''}，仅支持 .md / .markdown / .txt / .json / .yaml / .yml / .docx / .pdf；图片请用「上传图片」，外部链接请用「登记链接」`,
        )
      }
      if (typeof body.base64 !== 'string' || body.base64.trim().length === 0) {
        throw new HttpError(422, '缺少文件内容（base64）')
      }
      if (body.base64.length > 8 * 1024 * 1024) throw new HttpError(413, '上传文件过大（上限约 6 MB）')
      let buffer: Buffer
      try {
        buffer = Buffer.from(body.base64, 'base64')
      } catch {
        throw new HttpError(422, '文件内容不是合法的 base64')
      }
      if (buffer.length === 0) throw new HttpError(422, '上传文件为空')
      const lower = fileName.toLowerCase()
      let format: 'md' | 'txt' | 'json' | 'yaml' | 'docx' | 'pdf' = 'txt'
      let content = ''
      let sourceType: 'file' | 'pdf' = 'file'
      if (lower.endsWith('.pdf') || isPdfFileName(fileName)) {
        format = 'pdf'
        sourceType = 'pdf'
        try {
          content = extractPdfText(buffer)
        } catch (error) {
          if (error instanceof PdfError) throw new HttpError(422, error.message)
          throw new HttpError(422, 'PDF 解析失败，请确认文件可正常打开后重试')
        }
      } else if (lower.endsWith('.docx') || isDocxFileName(fileName)) {
        format = 'docx'
        try {
          content = extractDocxText(buffer)
        } catch (error) {
          throw new HttpError(422, error instanceof Error ? error.message : 'DOCX 解析失败')
        }
      } else {
        content = buffer.toString('utf8')
        if (content.includes('\u0000'))
          throw new HttpError(
            422,
            '文件看起来是二进制格式，仅支持 .md/.txt/.json/.yaml/.docx/.pdf；图片请用「上传图片」',
          )
        if (lower.endsWith('.md') || lower.endsWith('.markdown')) format = 'md'
        else if (lower.endsWith('.json')) format = 'json'
        else if (lower.endsWith('.yaml') || lower.endsWith('.yml')) format = 'yaml'
      }
      if (content.trim().length === 0) throw new HttpError(422, '文档中没有可导入的文字内容')
      if (content.length > 200_000) throw new HttpError(422, `文档正文过长（${content.length} 字符，上限 200000）`)
      const duplicate = (await collect(docs)).find((item) => item.content === content)
      if (duplicate) throw new HttpError(409, `该文档已存在（${duplicate.id}），未重复导入`)
      const bareName = fileName.replace(/\.[^.]+$/, '').trim()
      const title = (bareName.length > 0 ? bareName : '导入文档').slice(0, 200)
      const at = nowIso()
      const id = await nextEntityId(domain, DEFAULT_PROJECT_ID, 'doc')
      const doc: Doc = {
        id,
        projectId: activeProjectId,
        title,
        content,
        format,
        source: 'file',
        status: 'draft',
        sourceType,
        sourceFiles: [fileName],
        normalized: {},
        normalizeStatus: 'draft',
        isIteration: false,
        version: 0,
        sourceDocId: null,
        archived: false,
        parseStatus: 'unparsed',
        parseError: null,
        currentVersion: 1,
        archivedAt: null,
        createdAt: at,
        updatedAt: at,
        createdBy: createdByOf(req),
      }
      await docs.put(id, doc)
      const versionId = await nextEntityId(domain, DEFAULT_PROJECT_ID, 'docv')
      await rc.tables.docVersions.put(versionId, {
        id: versionId,
        projectId: activeProjectId,
        docId: id,
        version: 1,
        title: doc.title,
        content: doc.content,
        format: doc.format,
        sourceType: doc.sourceType ?? 'file',
        sourceFiles: doc.sourceFiles ?? [],
        parseStatus: 'unparsed',
        parseError: null,
        createdAt: at,
        createdBy: createdByOf(req),
      } as DocVersion)
      send(res, 201, { ok: true, item: doc })
    },
  }),

  defineRoute({
    method: 'POST',
    pattern: '/tp/api/docs/:id/normalize/confirm',
    guard: 'write',
    handler: async ({ rc, params }) => {
      const { res } = rc
      const { docs } = rc.tables
      const { recordGenerated } = rc.services
      const id = params.id
      const existing = await docs.get(id)
      if (!existing) throw new HttpError(404, `文档不存在：${id}`)
      if (existing.normalizeStatus === 'confirmed') {
        throw new HttpError(409, '规范化结果已确认；如需修改请先保存草稿，再重新确认')
      }
      const normalized = existing.normalized ?? {}
      const hasContent = Object.values(normalized).some((section) => (section?.text ?? '').trim().length > 0)
      if (!hasContent) throw new HttpError(422, '规范化结果为空：请先填写或导入章节内容再确认')
      const item: Doc = {
        ...existing,
        normalizeStatus: 'confirmed',
        version: existing.version + 1,
        updatedAt: nowIso(),
      }
      await docs.put(id, item)
      await recordGenerated('docNormalize', [id], { op: 'update' })
      send(res, 200, { ok: true, item })
    },
  }),

  defineRoute({
    method: 'POST',
    pattern: '/tp/api/docs/:id/normalize',
    guard: 'write',
    schema: docNormalizeSave,
    handler: async ({ rc, params, body }) => {
      const { res } = rc
      const { docs } = rc.tables
      const { recordGenerated } = rc.services
      const id = params.id
      const existing = await docs.get(id)
      if (!existing) throw new HttpError(404, `文档不存在：${id}`)
      const item: Doc = { ...existing, normalized: body.normalized, normalizeStatus: 'draft', updatedAt: nowIso() }
      await docs.put(id, item)
      await recordGenerated('docNormalize', [id], { op: 'update' })
      send(res, 200, { ok: true, item })
    },
  }),

  defineRoute({
    method: 'POST',
    pattern: '/tp/api/docs/:id/propagate-update',
    guard: 'write',
    handler: async ({ rc, params }) => {
      const { res, tableOf } = rc
      const { docs } = rc.tables
      const id = params.id
      const existing = await docs.get(id)
      if (!existing) throw new HttpError(404, `文档不存在：${id}`)
      const counts = await propagateDocUpdate(tableOf, id)
      send(res, 200, { ok: true, docId: id, ...counts })
    },
  }),

  defineRoute({
    method: 'GET',
    pattern: '/tp/api/docs/:id',
    guard: 'read',
    handler: async ({ rc, params }) => {
      const { res } = rc
      const { docs } = rc.tables
      const id = params.id
      const item = await docs.get(id)
      if (!item) throw new HttpError(404, `文档不存在：${id}`)
      send(res, 200, { ok: true, item })
    },
  }),

  defineRoute({
    method: 'PATCH',
    pattern: '/tp/api/docs/:id',
    guard: 'write',
    handler: async ({ rc, params }) => {
      const { req, res, tableOf, activeProjectId } = rc
      const { docs, docVersions } = rc.tables
      const { recordGenerated } = rc.services
      const id = params.id
      const existing = await docs.get(id)
      if (!existing) throw new HttpError(404, `文档不存在：${id}`)
      const rawBody = (await readJson(req)) as Record<string, unknown>
      assertVersionMatch(existing, rawBody?.expectedVersion ?? rawBody?.version)
      if (
        typeof rawBody?.expectedUpdatedAt === 'string' &&
        rawBody.expectedUpdatedAt.trim().length > 0 &&
        rawBody.expectedUpdatedAt !== existing.updatedAt
      ) {
        throw new HttpError(409, '该资产已被他处修改，请刷新后合并处理', 'VERSION_CONFLICT')
      }
      const input = docPatch.safeParse(rawBody)
      if (!input.success) throw new HttpError(422, formatZodIssue(input.error.issues))
      const contentChanged = input.data.title !== undefined || input.data.content !== undefined
      const currentVersion = contentChanged ? (existing.currentVersion ?? 1) + 1 : (existing.currentVersion ?? 1)
      const item: Doc = { ...existing, ...input.data, currentVersion, updatedAt: nowIso() }
      await docs.put(id, item)
      if (contentChanged) {
        const versionId = await nextEntityId(rc.domain, DEFAULT_PROJECT_ID, 'docv')
        const snapshot: DocVersion = {
          id: versionId,
          projectId: activeProjectId,
          docId: id,
          version: currentVersion,
          title: item.title,
          content: item.content,
          format: item.format,
          sourceType: item.sourceType ?? 'file',
          sourceFiles: item.sourceFiles ?? [],
          parseStatus: item.parseStatus ?? 'parsed',
          parseError: item.parseError ?? null,
          createdAt: nowIso(),
          createdBy: createdByOf(req),
        }
        await docVersions.put(versionId, snapshot)
      }
      await recordGenerated('docNormalize', [id], { op: 'update' })
      const shouldPropagate =
        (existing.status === 'confirmed' && contentChanged) ||
        (existing.status !== 'confirmed' && item.status === 'confirmed' && contentChanged)
      const propagated = shouldPropagate ? await propagateDocUpdate(tableOf, id) : undefined
      send(res, 200, { ok: true, item, ...(propagated ? { propagated } : {}) })
    },
  }),

  defineRoute({
    method: 'DELETE',
    pattern: '/tp/api/docs/:id',
    guard: 'human-ui',
    guardLevel: 'L2',
    guardLabel: '删除项目文档',
    handler: async ({ rc, params }) => {
      const { res } = rc
      const { docs, testpoints } = rc.tables
      const id = params.id
      const existing = await docs.get(id)
      if (!existing) throw new HttpError(404, `文档不存在：${id}`)
      const linked = (await collect(testpoints)).filter((item) => item.docId === id)
      if (linked.length > 0) {
        throw new HttpError(
          409,
          `文档正被测试点引用：${linked.map((item) => item.id).join('、')}，请先解除引用后再删除`,
        )
      }
      await docs.delete?.(id)
      send(res, 200, { ok: true, id })
    },
  }),
])

export async function handleFunctionalDocsSpecsRoutes(rc: RouteContext): Promise<boolean> {
  return dispatchFunctionalDocsSpecsRoutes(rc)
}
