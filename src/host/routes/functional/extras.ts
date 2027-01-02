/** 功能测试视频对齐补齐：文档版本/归档、设计汇总、模块需求附件、公共规范、知识库、源码归档与报告。 */

import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { z } from 'zod'
import {
  experienceCreate,
  experiencePatch,
  knowledgeFolderCreate,
  knowledgeFolderPatch,
  publicSpecCreate,
  publicSpecPatch,
  sourceArchiveCreate,
  sourceReportConfirm,
  sourceReportCreate,
  type AppScript,
  type BusinessRule,
  type Clarification,
  type TestCase,
  type Doc,
  type DocVersion,
  type ExperienceRecord,
  type FunctionModule,
  type KnowledgeFolder,
  type ModuleAttachment,
  type PublicSpec,
  type Scenario,
  type SourceArchive,
  type SourceReport,
  type WebScript,
} from '../../../shared/entities.js'
import {
  DEFAULT_PROJECT_ID,
  HttpError,
  assertHumanUiAction,
  createdByOf,
  nowIso,
  readJson,
  send,
} from '../../core/http.js'
import { createRouter, defineRoute } from '../../core/router.js'
import { collect, nextEntityId } from '../../core/storage.js'
import type { RouteContext } from '../../core/route-context.js'

const MAX_ARCHIVE_BYTES = 1024 * 1024 * 1024
const MAX_ARCHIVE_FILES = 50_000
const TEXT_PREVIEW_EXT =
  /\.(md|txt|rst|json|ya?ml|ts|tsx|js|jsx|mjs|cjs|py|java|kt|kts|go|rs|rb|php|cs|vue|svelte|html?|css|scss|less|sql|sh|bash|xml|toml|ini|gradle|properties)$/i

const designSummarySchema = z.object({
  summary: z.string().max(4000).default(''),
  scope: z.string().max(2000).default(''),
  testDesign: z.string().max(8000).default(''),
  risks: z.array(z.string().max(1000)).max(20).default([]),
  clarifications: z.array(z.string().max(500)).max(20).default([]),
})

const draftSourceRefs = z.array(z.string().max(300)).max(20).default([])

const designDraftModuleSchema = z.object({
  name: z.string().trim().min(1).max(120),
  description: z.string().max(2000).default(''),
  sourceRefs: draftSourceRefs,
})

const designDraftRuleSchema = z.object({
  title: z.string().trim().min(1).max(200),
  content: z.string().max(4000).default(''),
  priority: z.enum(['P0', 'P1', 'P2', 'P3']).default('P1'),
  moduleName: z.string().max(120).default(''),
  sourceRefs: draftSourceRefs,
})

const designDraftSpecSchema = z.object({
  title: z.string().trim().min(1).max(200),
  content: z.string().max(20_000).default(''),
  moduleName: z.string().max(120).default(''),
  sourceRefs: draftSourceRefs,
})

const designDraftCaseSchema = z.object({
  title: z.string().trim().min(1).max(200),
  moduleName: z.string().max(120).default(''),
  priority: z.enum(['P0', 'P1', 'P2', 'P3']).default('P1'),
  preconditions: z.string().max(2000).default(''),
  testData: z.string().max(2000).default(''),
  steps: z
    .array(z.object({ action: z.string().max(500), expected: z.string().max(500) }))
    .max(30)
    .default([]),
  sourceRefs: draftSourceRefs,
})

const designDraftClarificationSchema = z.object({
  title: z.string().trim().min(1).max(200),
  detail: z.string().max(4000).default(''),
  moduleName: z.string().max(120).default(''),
  sourceRefs: draftSourceRefs,
})

const designDraftsSchema = z.object({
  modules: z.array(designDraftModuleSchema).max(20).default([]),
  rules: z.array(designDraftRuleSchema).max(60).default([]),
  publicSpecs: z.array(designDraftSpecSchema).max(30).default([]),
  cases: z.array(designDraftCaseSchema).max(80).default([]),
  clarifications: z.array(designDraftClarificationSchema).max(40).default([]),
  coverageGaps: z.array(z.string().max(1000)).max(30).default([]),
})

const designExtractionSchema = z.object({
  modules: z.array(designDraftModuleSchema).max(20).default([]),
  rules: z.array(designDraftRuleSchema).max(60).default([]),
  publicSpecs: z.array(designDraftSpecSchema).max(30).default([]),
  cases: z.array(designDraftCaseSchema).max(80).default([]),
  clarifications: z.array(designDraftClarificationSchema).max(40).default([]),
  coverageGaps: z.array(z.string().max(1000)).max(30).default([]),
})

const archiveAnalysisSchema = z.object({
  summary: z.string().max(2000).default(''),
  risks: z.array(z.string().max(1000)).max(20).default([]),
  testSuggestions: z.array(z.string().max(1000)).max(20).default([]),
  affectedModuleIds: z.array(z.string()).max(100).default([]),
  affectedCaseIds: z.array(z.string()).max(300).default([]),
  affectedScriptIds: z.array(z.string()).max(100).default([]),
})

const publicSpecAiSchema = z.object({
  title: z.string().trim().min(1).max(200),
  content: z.string().max(20_000),
  moduleId: z.string().nullable().optional(),
})

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

async function ensureDocVersion(rc: RouteContext, doc: Doc): Promise<DocVersion[]> {
  const { docVersions } = rc.tables
  let rows = (await collect(docVersions)).filter((item) => item.docId === doc.id)
  if (rows.length === 0) {
    const at = doc.updatedAt || nowIso()
    const version: DocVersion = {
      id: await nextEntityId(rc.domain, DEFAULT_PROJECT_ID, 'docv'),
      projectId: doc.projectId,
      docId: doc.id,
      version: doc.currentVersion ?? 1,
      title: doc.title,
      content: doc.content,
      format: doc.format,
      sourceType: doc.sourceType ?? 'file',
      sourceFiles: doc.sourceFiles ?? [],
      parseStatus: doc.parseStatus ?? 'parsed',
      parseError: doc.parseError ?? null,
      createdAt: at,
      createdBy: doc.createdBy ?? 'human',
    }
    await docVersions.put(version.id, version)
    rows = [version]
  }
  return rows.sort((a, b) => b.version - a.version)
}

async function appendDocVersion(rc: RouteContext, doc: Doc): Promise<DocVersion> {
  const { docVersions } = rc.tables
  const existing = (await collect(docVersions)).filter((item) => item.docId === doc.id)
  const version: DocVersion = {
    id: await nextEntityId(rc.domain, DEFAULT_PROJECT_ID, 'docv'),
    projectId: doc.projectId,
    docId: doc.id,
    version: doc.currentVersion ?? existing.length + 1,
    title: doc.title,
    content: doc.content,
    format: doc.format,
    sourceType: doc.sourceType ?? 'file',
    sourceFiles: doc.sourceFiles ?? [],
    parseStatus: doc.parseStatus ?? 'parsed',
    parseError: doc.parseError ?? null,
    createdAt: nowIso(),
    createdBy: doc.createdBy ?? 'human',
  }
  await docVersions.put(version.id, version)
  return version
}

function moduleWithDefaults(module: FunctionModule): FunctionModule {
  return {
    ...module,
    requirementDocId: module.requirementDocId ?? null,
    requirementText: module.requirementText ?? '',
    attachments: module.attachments ?? [],
    revisions: module.revisions ?? [],
  }
}

function revision(module: FunctionModule, actor: 'human' | 'ai', summary: string, changedFields: string[]) {
  return [
    ...(module.revisions ?? []),
    {
      id: `MREV-${Date.now()}${Math.floor(Math.random() * 900 + 100)}`,
      at: nowIso(),
      actor,
      summary: summary.slice(0, 500),
      changedFields: changedFields.slice(0, 20),
    },
  ]
}

async function inspectZip(buffer: Buffer, fileName: string) {
  if (buffer.length === 0) throw new HttpError(422, 'ZIP 文件为空')
  if (buffer.length > MAX_ARCHIVE_BYTES) throw new HttpError(422, 'ZIP 文件超过 1 GiB 上限')
  if (!fileName.toLowerCase().endsWith('.zip')) throw new HttpError(422, '仅支持 .zip 源码压缩包')
  const dir = await mkdtemp(join(tmpdir(), 'tp-src-'))
  const file = join(dir, 'upload.zip')
  try {
    await writeFile(file, buffer)
    let entriesOutput = ''
    try {
      entriesOutput = execFileSync('zipinfo', ['-1', file], {
        encoding: 'utf8',
        maxBuffer: 24 * 1024 * 1024,
        timeout: 10_000,
      })
    } catch {
      throw new HttpError(422, '不是有效的 ZIP 文件（无法读取目录）')
    }
    const entries = entriesOutput
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean)
    if (entries.length > MAX_ARCHIVE_FILES) throw new HttpError(422, `ZIP 文件数超过 ${MAX_ARCHIVE_FILES} 上限`)
    for (const entry of entries) {
      if (entry.startsWith('/') || entry.startsWith('\\') || entry.split(/[\\/]/).includes('..')) {
        throw new HttpError(422, `ZIP 包含不安全路径：${entry.slice(0, 120)}`)
      }
    }
    let verbose = ''
    try {
      verbose = execFileSync('zipinfo', ['-v', file], {
        encoding: 'utf8',
        maxBuffer: 24 * 1024 * 1024,
        timeout: 10_000,
      })
    } catch {
      verbose = ''
    }
    if (/file security status:\s*encrypted/i.test(verbose)) {
      throw new HttpError(422, '不支持加密 ZIP，请上传未加密源码包')
    }
    let listOutput = ''
    try {
      listOutput = execFileSync('unzip', ['-l', file], {
        encoding: 'utf8',
        maxBuffer: 24 * 1024 * 1024,
        timeout: 10_000,
      })
    } catch {
      throw new HttpError(422, 'ZIP 校验失败，请确认压缩包未损坏')
    }
    const match = listOutput.match(/(\d+)\s+bytes uncompressed/i)
    const totalUncompressed = match ? Number(match[1]) : 0
    if (totalUncompressed > MAX_ARCHIVE_BYTES) throw new HttpError(422, 'ZIP 解压后超过 1 GiB 上限')
    const fileRows = entries
      .filter((entry) => !entry.endsWith('/'))
      .slice(0, 500)
      .map((path) => ({ path, size: 0, preview: '' }))
    const index = new Map(fileRows.map((row) => [row.path, row]))
    let previewBudget = 20
    for (const entry of entries) {
      if (previewBudget <= 0) break
      const row = index.get(entry)
      if (!row || !TEXT_PREVIEW_EXT.test(entry)) continue
      try {
        const out = execFileSync('unzip', ['-p', file, entry], {
          maxBuffer: 512 * 1024,
          timeout: 2_000,
          encoding: 'utf8',
        })
        row.preview = out.split(String.fromCharCode(0)).join('').slice(0, 4000)
        row.size = Buffer.byteLength(out)
        previewBudget -= 1
      } catch {
        /* 二进制或超大文本文件只保留路径 */
      }
    }
    return {
      fileCount: entries.length,
      totalUncompressed,
      files: fileRows,
      checksum: createHash('sha256').update(buffer).digest('hex'),
    }
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

function buildAiConnections(rc: RouteContext) {
  const { ctx } = rc
  if (!ctx.llm || !ctx.agentDefaultModel) {
    throw new HttpError(503, '当前宿主未提供 llm/agentDefaultModel 服务，无法执行 AI 任务')
  }
  const selection = ctx.agentDefaultModel.currentSelection()
  if (!selection?.provider || !selection?.model) {
    throw new HttpError(503, '未配置默认模型，请在宿主设置中选择模型后再试')
  }
  return selection
}

export function createFunctionalExtrasHandler(): (rc: RouteContext) => Promise<boolean> {
  const dispatch = createRouter([
    /* ---------------- F2 文档版本、归档、解析 ---------------- */
    defineRoute({
      method: 'GET',
      pattern: '/tp/api/docs/:id/versions',
      guard: 'read',
      handler: async ({ rc, params }) => {
        const doc = await rc.tables.docs.get(params.id)
        if (!doc) throw new HttpError(404, `文档不存在：${params.id}`)
        const versions = await ensureDocVersion(rc, doc)
        send(rc.res, 200, { ok: true, docId: doc.id, items: versions })
      },
    }),
    defineRoute({
      method: 'POST',
      pattern: '/tp/api/docs/:id/versions/:version/restore',
      guard: 'write',
      handler: async ({ rc, params }) => {
        const doc = await rc.tables.docs.get(params.id)
        if (!doc) throw new HttpError(404, `文档不存在：${params.id}`)
        const versionNum = Number(params.version)
        if (!Number.isInteger(versionNum) || versionNum < 1) throw new HttpError(422, '版本号不合法')
        const versions = await ensureDocVersion(rc, doc)
        const target = versions.find((item) => item.version === versionNum)
        if (!target) throw new HttpError(404, `文档版本不存在：${params.version}`)
        const currentVersion = Math.max(doc.currentVersion ?? 1, ...versions.map((v) => v.version)) + 1
        const next: Doc = {
          ...doc,
          title: target.title,
          content: target.content,
          format: target.format,
          parseStatus: target.parseStatus,
          parseError: target.parseError ?? null,
          currentVersion,
          version: doc.version + 1,
          updatedAt: nowIso(),
        }
        await rc.tables.docs.put(next.id, next)
        await appendDocVersion(rc, next)
        send(rc.res, 200, { ok: true, item: next })
      },
    }),
    defineRoute({
      method: 'POST',
      pattern: '/tp/api/docs/:id/parse',
      guard: 'write',
      handler: async ({ rc, params }) => {
        const doc = await rc.tables.docs.get(params.id)
        if (!doc) throw new HttpError(404, `文档不存在：${params.id}`)
        const empty = doc.content.trim().length === 0
        const next: Doc = {
          ...doc,
          parseStatus: empty ? 'failed' : 'parsed',
          parseError: empty ? '文档正文为空，无法解析' : null,
          version: doc.version + 1,
          updatedAt: nowIso(),
        }
        await rc.tables.docs.put(next.id, next)
        send(rc.res, 200, { ok: true, item: next })
      },
    }),
    defineRoute({
      method: 'POST',
      pattern: '/tp/api/docs/bulk-archive',
      guard: 'write',
      handler: async ({ rc }) => {
        const raw = await readJson(rc.req)
        const body = isRecord(raw) ? raw : {}
        const ids = Array.isArray(body.ids) ? body.ids.filter((id): id is string => typeof id === 'string') : []
        const archived = typeof body.archived === 'boolean' ? body.archived : true
        if (ids.length === 0) throw new HttpError(422, 'ids 不能为空')
        let updated = 0
        for (const id of ids) {
          const doc = await rc.tables.docs.get(id)
          if (!doc) continue
          await rc.tables.docs.put(id, {
            ...doc,
            archived,
            archivedAt: archived ? nowIso() : null,
            updatedAt: nowIso(),
            version: doc.version + 1,
          })
          updated += 1
        }
        send(rc.res, 200, { ok: true, updated })
      },
    }),

    /* ---------------- F3 AI 用例设计汇总（分片续读 + 结构化草稿人工确认） ---------------- */
    defineRoute({
      method: 'POST',
      pattern: '/tp/api/functional/design-summary',
      guard: 'write',
      handler: async ({ rc }) => {
        const raw = await readJson(rc.req).catch(() => ({}))
        const body = isRecord(raw) ? raw : {}
        const selection = buildAiConnections(rc)
        const [docs, modules, rules, cases, specs, clarifications, exps] = await Promise.all([
          collect(rc.tables.docs),
          collect(rc.tables.functionModules),
          collect(rc.tables.businessRules),
          collect(rc.tables.cases),
          collect(rc.tables.publicSpecs),
          collect(rc.tables.clarifications),
          collect(rc.tableOf<ExperienceRecord>('experiences')),
        ])
        const docIds = Array.isArray(body.docIds)
          ? body.docIds.filter((id): id is string => typeof id === 'string')
          : []
        const selectedDocs = docIds.length
          ? docs.filter((doc) => docIds.includes(doc.id))
          : docs.filter((doc) => !doc.archived)
        if (selectedDocs.length === 0) throw new HttpError(422, '没有可用于 AI 解析的需求文档，请先新建或上传文档')
        const CHUNK_CHARS = 5000
        const MAX_CHUNKS = 40
        const chunks: Array<{ ref: string; text: string }> = []
        for (const doc of selectedDocs) {
          const content = (doc.content ?? '').trim()
          if (!content) continue
          const total = Math.ceil(content.length / CHUNK_CHARS)
          for (let i = 0; i < total; i += 1) {
            chunks.push({
              ref: `${doc.id}《${doc.title}》片段 ${i + 1}/${total}`,
              text: content.slice(i * CHUNK_CHARS, (i + 1) * CHUNK_CHARS),
            })
          }
        }
        if (chunks.length === 0) throw new HttpError(422, '选中文档正文为空，无法解析')
        if (chunks.length > MAX_CHUNKS) {
          throw new HttpError(
            422,
            `选中文档共 ${chunks.length} 个片段，超过单次 ${MAX_CHUNKS} 片上限；请分批选择需求文档`,
          )
        }
        const allowedRefs = new Set(chunks.map((chunk) => chunk.ref))
        const moduleNames = modules.map((m) => m.name).filter(Boolean)
        const attachmentsText = modules
          .flatMap((m) =>
            (m.attachments ?? []).map(
              (a) =>
                `${m.name}｜${a.id} ${a.fileName}｜识别状态 ${a.status}｜AST ${a.astNo || '—'}｜说明 ${a.description || '—'}`,
            ),
          )
          .join('\n')
        const merged: z.infer<typeof designDraftsSchema> = {
          modules: [],
          rules: [],
          publicSpecs: [],
          cases: [],
          clarifications: [],
          coverageGaps: [],
        }
        const mergeRefs = (refs: string[], fallback: string): string[] => {
          const valid = refs.map((r) => r.trim()).filter((r) => allowedRefs.has(r))
          return Array.from(new Set(valid.length ? valid : [fallback])).slice(0, 20)
        }
        for (const chunk of chunks) {
          const prompt = [
            '你是资深功能测试分析师。请只依据给定的需求文本片段提取结构化草稿，不编造文本中没有的功能。',
            `已有模块（可复用同名模块）：${moduleNames.join('、') || '（无）'}`,
            `已有模块附图（仅作为人工识别参考，不代表已自动看图）：\n${attachmentsText || '（无）'}`,
            `当前片段来源引用必须逐字使用：${chunk.ref}`,
            `【${chunk.ref}】\n${chunk.text}`,
            body.hint ? `补充关注点：${String(body.hint).slice(0, 500)}` : '',
            '仅输出 JSON：{"modules":[{"name":"模块名","description":"该片段定义的职责/范围","sourceRefs":["来源引用"]}],' +
              '"rules":[{"title":"业务规则标题","content":"规则内容","priority":"P0/P1/P2/P3","moduleName":"所属模块名或空","sourceRefs":["来源引用"]}],' +
              '"publicSpecs":[{"title":"公共规范标题","content":"可复用的跨模块规范","moduleName":"","sourceRefs":["来源引用"]}],' +
              '"cases":[{"title":"测试用例标题","moduleName":"所属模块名或空","priority":"P0/P1/P2/P3","preconditions":"","testData":"","steps":[{"action":"操作步骤","expected":"预期结果"}],"sourceRefs":["来源引用"]}],' +
              '"clarifications":[{"title":"待澄清问题","detail":"问题说明","moduleName":"所属模块名或空","sourceRefs":["来源引用"]}],' +
              '"coverageGaps":["尚未明确的覆盖缺口"]}。' +
              '每个条目的 sourceRefs 必须来自本次输入片段引用，禁止编造页码或图片。',
          ]
            .filter(Boolean)
            .join('\n')
          const extracted = await rc.services.callModelForJson({
            selection: { provider: selection.provider, model: selection.model },
            system: '你是功能需求解析与测试设计助手，只输出可被人工确认的草稿，引用必须可追溯。',
            prompt,
            temperature: 0.1,
            schema: designExtractionSchema,
            label: '功能需求分片解析',
          })
          for (const m of extracted.modules) {
            const key = m.name.trim().toLowerCase()
            const hit = merged.modules.find((x) => x.name.trim().toLowerCase() === key)
            const refs = mergeRefs(m.sourceRefs, chunk.ref)
            if (hit) {
              if (m.description && !hit.description.includes(m.description))
                hit.description = `${hit.description}\n${m.description}`.slice(0, 2000)
              hit.sourceRefs = Array.from(new Set([...hit.sourceRefs, ...refs])).slice(0, 20)
            } else {
              merged.modules.push({ ...m, sourceRefs: refs })
            }
          }
          for (const r of extracted.rules) {
            const key = `${(r.moduleName ?? '').toLowerCase()}|${r.title.toLowerCase()}`
            if (merged.rules.some((x) => `${(x.moduleName ?? '').toLowerCase()}|${x.title.toLowerCase()}` === key))
              continue
            merged.rules.push({ ...r, sourceRefs: mergeRefs(r.sourceRefs, chunk.ref) })
          }
          for (const sp of extracted.publicSpecs) {
            const key = sp.title.toLowerCase()
            if (merged.publicSpecs.some((x) => x.title.toLowerCase() === key)) continue
            merged.publicSpecs.push({ ...sp, sourceRefs: mergeRefs(sp.sourceRefs, chunk.ref) })
          }
          for (const c of extracted.cases) {
            const key = `${(c.moduleName ?? '').toLowerCase()}|${c.title.toLowerCase()}`
            if (merged.cases.some((x) => `${(x.moduleName ?? '').toLowerCase()}|${x.title.toLowerCase()}` === key))
              continue
            merged.cases.push({ ...c, sourceRefs: mergeRefs(c.sourceRefs, chunk.ref) })
          }
          for (const c of extracted.clarifications) {
            const key = c.title.toLowerCase()
            if (merged.clarifications.some((x) => x.title.toLowerCase() === key)) continue
            merged.clarifications.push({ ...c, sourceRefs: mergeRefs(c.sourceRefs, chunk.ref) })
          }
          for (const gap of extracted.coverageGaps) {
            const text = gap.trim()
            if (text && !merged.coverageGaps.includes(text)) merged.coverageGaps.push(text)
          }
        }
        const prompt = [
          '请基于以下需求文档元信息、已提取的草稿条目与真实项目资产，生成功能测试设计汇总（中文）。',
          `需求文档：${selectedDocs.map((d) => `${d.id}《${d.title}》(${d.format}, V${d.currentVersion ?? 1}, ${(d.content ?? '').length}字)`).join('；')}`,
          `分片解析共 ${chunks.length} 段，已识别草稿：模块 ${merged.modules.map((x) => x.name).join('、') || '0'}；规则 ${merged.rules.length} 条；公共规范 ${merged.publicSpecs.length} 条；用例 ${merged.cases.length} 条；待澄清 ${merged.clarifications.length} 条。`,
          `覆盖缺口草稿：${merged.coverageGaps.join('；') || '（无）'}`,
          `已有模块：${moduleNames.join('、') || '（无）'}`,
          `已有规则：${
            rules
              .slice(0, 30)
              .map((r) => `${r.id} ${r.title}`)
              .join('；') || '（无）'
          }`,
          `已确认公共规范：${
            specs
              .filter((sp) => sp.status === 'confirmed')
              .map((sp) => `${sp.id} ${sp.title}`)
              .join('；') || '（无）'
          }`,
          `现有用例：${
            cases
              .slice(0, 50)
              .map((c) => `${c.id} ${c.title}`)
              .join('；') || '（无）'
          }`,
          `未决待澄清：${
            clarifications
              .filter((c) => c.status === 'open')
              .map((c) => `${c.id} ${c.title}`)
              .join('；') || '（无）'
          }`,
          `项目经验：${
            exps
              .filter((e) => e.kind === 'project')
              .slice(0, 20)
              .map((e) => `${e.id} ${e.title}`)
              .join('；') || '（无）'
          }`,
          body.hint ? `补充要求：${String(body.hint).slice(0, 500)}` : '',
          '仅输出 JSON：{"summary":"一句话结论","scope":"测试范围","testDesign":"按模块的测试设计要点、用例拆解与回归建议","risks":["风险"],"clarifications":["待澄清问题"]}。不要编造不存在的模块或已执行结果。',
        ]
          .filter(Boolean)
          .join('\n')
        const summary = await rc.services.callModelForJson({
          selection: { provider: selection.provider, model: selection.model },
          system: '你是资深测试架构师，负责把需求、规范、规则和已有资产汇总为可执行的功能测试设计。',
          prompt,
          temperature: 0.2,
          schema: designSummarySchema,
          label: '功能测试设计汇总',
        })
        send(rc.res, 200, {
          ok: true,
          item: {
            ...summary,
            drafts: merged,
            generatedAt: nowIso(),
            model: `${selection.provider}/${selection.model}`,
            docIds: selectedDocs.map((doc) => doc.id),
            chunkCount: chunks.length,
            sourceRefs: chunks.map((chunk) => chunk.ref).slice(0, 80),
          },
        })
      },
    }),
    defineRoute({
      method: 'POST',
      pattern: '/tp/api/functional/design-summary/confirm',
      guard: 'write',
      handler: async ({ rc }) => {
        const raw = await readJson(rc.req)
        const body = isRecord(raw) ? raw : {}
        const title =
          typeof body.title === 'string' && body.title.trim()
            ? body.title.trim().slice(0, 200)
            : `功能测试用例设计汇总-${new Date().toISOString().slice(0, 10)}`
        const content = typeof body.content === 'string' ? body.content.slice(0, 200_000) : ''
        if (!content.trim()) throw new HttpError(422, '设计汇总内容不能为空')
        let drafts: z.infer<typeof designDraftsSchema> | null = null
        if (body.drafts !== undefined && body.drafts !== null) {
          const parsed = designDraftsSchema.safeParse(body.drafts)
          if (!parsed.success) throw new HttpError(422, '结构化草稿格式不合法，请重新生成后再确认')
          drafts = parsed.data
        }
        const applyDrafts = body.applyDrafts !== false
        const at = nowIso()
        const actor = createdByOf(rc.req)
        const id = await nextEntityId(rc.domain, DEFAULT_PROJECT_ID, 'doc')
        const item: Doc = {
          id,
          projectId: rc.activeProjectId,
          title,
          content,
          format: 'md',
          source: 'paste',
          status: 'draft',
          sourceType: 'paste',
          sourceFiles: [],
          designPlatform: null,
          normalized: {},
          normalizeStatus: 'draft',
          isIteration: false,
          version: 0,
          sourceDocId: null,
          archived: false,
          parseStatus: 'parsed',
          parseError: null,
          currentVersion: 1,
          archivedAt: null,
          createdAt: at,
          updatedAt: at,
          createdBy: actor,
        }
        await rc.tables.docs.put(id, item)
        await appendDocVersion(rc, item)
        const created = {
          modules: [] as string[],
          rules: [] as string[],
          publicSpecs: [] as string[],
          cases: [] as string[],
          clarifications: [] as string[],
          summaryDocId: id,
        }
        if (drafts && applyDrafts) {
          const existingModules = await collect(rc.tables.functionModules)
          const existingRules = await collect(rc.tables.businessRules)
          const existingClarifications = await collect(rc.tables.clarifications)
          const moduleMap = new Map(existingModules.map((m) => [m.name.trim().toLowerCase(), m.id]))
          const ruleExists = (title: string, moduleName: string): boolean => {
            const modId = moduleMap.get(moduleName.trim().toLowerCase())
            return existingRules.some(
              (r) =>
                r.title.trim().toLowerCase() === title.trim().toLowerCase() && (r.moduleId ?? null) === (modId ?? null),
            )
          }
          const clarificationExists = (title: string): boolean =>
            existingClarifications.some((c) => c.title.trim().toLowerCase() === title.trim().toLowerCase())
          const ensureModule = async (name: string, description: string, refs: string[]): Promise<string | null> => {
            const clean = name.trim().slice(0, 120)
            if (!clean) return null
            const key = clean.toLowerCase()
            const hit = moduleMap.get(key)
            if (hit) return hit
            const modId = await nextEntityId(rc.domain, DEFAULT_PROJECT_ID, 'mod')
            const mod: FunctionModule = {
              id: modId,
              projectId: rc.activeProjectId,
              name: clean,
              description: description.slice(0, 4000),
              status: 'draft',
              requirementDocId: null,
              requirementText: description.slice(0, 200_000),
              attachments: [],
              sourceRefs: refs,
              revisions: [
                {
                  id: `MREV-${Date.now()}${Math.floor(Math.random() * 900 + 100)}`,
                  at,
                  actor: 'ai',
                  summary: 'AI 需求解析草稿（人工确认落库）',
                  changedFields: ['name', 'description', 'sourceRefs'],
                },
              ],
              createdAt: at,
              updatedAt: at,
              createdBy: actor,
            }
            await rc.tables.functionModules.put(modId, mod)
            moduleMap.set(key, modId)
            created.modules.push(modId)
            return modId
          }
          for (const m of drafts.modules) await ensureModule(m.name, m.description, m.sourceRefs)
          for (const r of drafts.rules) {
            if (ruleExists(r.title, r.moduleName)) continue
            const modId = r.moduleName ? await ensureModule(r.moduleName, '', r.sourceRefs) : null
            const rid = await nextEntityId(rc.domain, DEFAULT_PROJECT_ID, 'br')
            const br: BusinessRule = {
              id: rid,
              projectId: rc.activeProjectId,
              moduleId: modId,
              title: r.title.slice(0, 200),
              content: r.content.slice(0, 4000),
              priority: r.priority,
              status: 'draft',
              sourceRefs: r.sourceRefs,
              createdAt: at,
              updatedAt: at,
              createdBy: actor,
            }
            await rc.tables.businessRules.put(rid, br)
            await rc.services.recordGenerated('rule', [rid])
            created.rules.push(rid)
          }
          for (const sp of drafts.publicSpecs) {
            const modId = sp.moduleName ? await ensureModule(sp.moduleName, '', sp.sourceRefs) : null
            const sid = await nextEntityId(rc.domain, DEFAULT_PROJECT_ID, 'pspec')
            const spec: PublicSpec = {
              id: sid,
              projectId: rc.activeProjectId,
              title: sp.title.slice(0, 200),
              content: sp.content.slice(0, 20_000),
              moduleId: modId,
              status: 'draft',
              source: 'ai',
              sourceRef: sp.sourceRefs.join('；').slice(0, 300),
              confirmedAt: null,
              confirmedBy: null,
              createdAt: at,
              updatedAt: at,
              createdBy: actor,
            }
            await rc.tables.publicSpecs.put(sid, spec)
            created.publicSpecs.push(sid)
          }
          for (const c of drafts.cases) {
            const modId = c.moduleName ? await ensureModule(c.moduleName, '', c.sourceRefs) : null
            const cid = await nextEntityId(rc.domain, DEFAULT_PROJECT_ID, 'case')
            const steps = c.steps.map((s) => `${s.action}${s.expected ? ` → ${s.expected}` : ''}`).slice(0, 100)
            const tc: TestCase = {
              id: cid,
              projectId: rc.activeProjectId,
              testPointId: null,
              moduleId: modId,
              interfaceId: null,
              scenarioId: null,
              caseSpecId: null,
              caseSpecVersion: 0,
              caseSpecCoveredFields: [],
              title: c.title.slice(0, 200),
              kind: 'manual',
              priority: c.priority,
              ...(c.preconditions ? { preconditions: c.preconditions } : {}),
              ...(c.testData ? { testData: c.testData } : {}),
              tags: ['AI需求解析'],
              sourceRefs: c.sourceRefs,
              steps,
              structuredSteps: c.steps
                .map((s, i) => ({ seq: i + 1, action: s.action.slice(0, 500), expected: s.expected.slice(0, 500) }))
                .slice(0, 100),
              status: 'draft',
              review: 'pending',
              reviewStage: 'draft',
              createdAt: at,
              updatedAt: at,
              createdBy: actor,
            }
            await rc.tables.cases.put(cid, tc)
            await rc.services.recordGenerated('testcase', [cid])
            created.cases.push(cid)
          }
          for (const c of drafts.clarifications) {
            if (clarificationExists(c.title)) continue
            const modId = c.moduleName ? await ensureModule(c.moduleName, '', c.sourceRefs) : null
            const cid = await nextEntityId(rc.domain, DEFAULT_PROJECT_ID, 'clar')
            const clar: Clarification = {
              id: cid,
              projectId: rc.activeProjectId,
              moduleId: modId,
              title: c.title.slice(0, 200),
              detail: c.detail.slice(0, 20_000),
              sourceRefs: c.sourceRefs,
              status: 'open',
              createdAt: at,
              updatedAt: at,
              createdBy: actor,
            }
            await rc.tables.clarifications.put(cid, clar)
            await rc.services.recordGenerated('clarification', [cid])
            created.clarifications.push(cid)
          }
        }
        send(rc.res, 201, { ok: true, item, created })
      },
    }),

    /* ---------------- F4 模块需求、附件与修订 ---------------- */
    defineRoute({
      method: 'POST',
      pattern: '/tp/api/function-modules/:id/attachments',
      guard: 'write',
      handler: async ({ rc, params }) => {
        const existing = await rc.tables.functionModules.get(params.id)
        if (!existing) throw new HttpError(404, `功能模块不存在：${params.id}`)
        const raw = await readJson(rc.req)
        const body = isRecord(raw) ? raw : {}
        const fileName = typeof body.fileName === 'string' ? body.fileName.trim().slice(0, 240) : ''
        if (!fileName) throw new HttpError(422, 'fileName 不能为空')
        const mimeType =
          typeof body.mimeType === 'string' && body.mimeType.trim() ? body.mimeType.trim().slice(0, 100) : 'image/png'
        const url = typeof body.url === 'string' ? body.url.slice(0, 400_000) : ''
        const validImage = mimeType.startsWith('image/') && (url === '' || /^data:image\/|^https?:\/\//i.test(url))
        const at = nowIso()
        const attachment: ModuleAttachment = {
          id: `MIMG-${Date.now()}${Math.floor(Math.random() * 900 + 100)}`,
          fileName,
          mimeType,
          url,
          astNo: typeof body.astNo === 'string' ? body.astNo.trim().slice(0, 80) : '',
          description: typeof body.description === 'string' ? body.description.slice(0, 1000) : '',
          status: validImage ? 'pending' : 'failed',
          createdAt: at,
          updatedAt: at,
        }
        const module = moduleWithDefaults(existing)
        const next: FunctionModule = {
          ...module,
          attachments: [...module.attachments, attachment],
          revisions: revision(module, createdByOf(rc.req), `上传需求附件 ${fileName}`, ['attachments']),
          updatedAt: at,
          version: (module.version ?? 0) + 1,
        }
        await rc.tables.functionModules.put(next.id, next)
        send(rc.res, 201, { ok: true, item: attachment, module: next })
      },
    }),
    defineRoute({
      method: 'PATCH',
      pattern: '/tp/api/function-modules/:id/attachments/:attachmentId',
      guard: 'write',
      handler: async ({ rc, params }) => {
        const existing = await rc.tables.functionModules.get(params.id)
        if (!existing) throw new HttpError(404, `功能模块不存在：${params.id}`)
        const raw = await readJson(rc.req)
        const body = isRecord(raw) ? raw : {}
        const module = moduleWithDefaults(existing)
        const attachment = module.attachments.find((item) => item.id === params.attachmentId)
        if (!attachment) throw new HttpError(404, `附件不存在：${params.attachmentId}`)
        const astNo = typeof body.astNo === 'string' ? body.astNo.trim().slice(0, 80) : attachment.astNo
        const description =
          typeof body.description === 'string' ? body.description.slice(0, 1000) : attachment.description
        const updated: ModuleAttachment = {
          ...attachment,
          astNo,
          description,
          status: attachment.status === 'failed' ? 'failed' : astNo || description ? 'recognized' : 'pending',
          updatedAt: nowIso(),
        }
        const next: FunctionModule = {
          ...module,
          attachments: module.attachments.map((item) => (item.id === updated.id ? updated : item)),
          revisions: revision(module, createdByOf(rc.req), `更新附件 ${attachment.fileName} 识别信息`, ['attachments']),
          updatedAt: nowIso(),
          version: (module.version ?? 0) + 1,
        }
        await rc.tables.functionModules.put(next.id, next)
        send(rc.res, 200, { ok: true, item: updated, module: next })
      },
    }),
    defineRoute({
      method: 'DELETE',
      pattern: '/tp/api/function-modules/:id/attachments/:attachmentId',
      guard: 'human-ui',
      guardLevel: 'L2',
      guardLabel: '删除模块附图',
      handler: async ({ rc, params }) => {
        const existing = await rc.tables.functionModules.get(params.id)
        if (!existing) throw new HttpError(404, `功能模块不存在：${params.id}`)
        const module = moduleWithDefaults(existing)
        if (!module.attachments.some((item) => item.id === params.attachmentId)) {
          throw new HttpError(404, `附件不存在：${params.attachmentId}`)
        }
        const next: FunctionModule = {
          ...module,
          attachments: module.attachments.filter((item) => item.id !== params.attachmentId),
          revisions: revision(module, createdByOf(rc.req), `删除需求附件 ${params.attachmentId}`, ['attachments']),
          updatedAt: nowIso(),
          version: (module.version ?? 0) + 1,
        }
        await rc.tables.functionModules.put(next.id, next)
        send(rc.res, 200, { ok: true, id: params.attachmentId })
      },
    }),

    /* ---------------- F5 公共规范库 ---------------- */
    defineRoute({
      method: 'GET',
      pattern: '/tp/api/public-specs',
      guard: 'read',
      handler: async ({ rc }) => {
        const q = (rc.url.searchParams.get('q') ?? '').trim().toLowerCase()
        const status = rc.url.searchParams.get('status') ?? ''
        const moduleId = rc.url.searchParams.get('moduleId') ?? ''
        const items = (await collect(rc.tables.publicSpecs))
          .filter((item) => (!status || item.status === status) && (!moduleId || item.moduleId === moduleId))
          .filter((item) => !q || `${item.id} ${item.title} ${item.content}`.toLowerCase().includes(q))
          .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
        send(rc.res, 200, { ok: true, items })
      },
    }),
    defineRoute({
      method: 'POST',
      pattern: '/tp/api/public-specs',
      guard: 'write',
      schema: publicSpecCreate,
      handler: async ({ rc, body }) => {
        const at = nowIso()
        const item: PublicSpec = {
          id: await nextEntityId(rc.domain, DEFAULT_PROJECT_ID, 'pspec'),
          projectId: rc.activeProjectId,
          title: body.title.trim(),
          content: body.content ?? '',
          moduleId: body.moduleId ?? null,
          status: 'draft',
          source: body.source ?? 'manual',
          sourceRef: body.sourceRef ?? '',
          confirmedAt: null,
          confirmedBy: null,
          createdAt: at,
          updatedAt: at,
          createdBy: createdByOf(rc.req),
        }
        await rc.tables.publicSpecs.put(item.id, item)
        send(rc.res, 201, { ok: true, item })
      },
    }),
    defineRoute({
      method: 'PATCH',
      pattern: '/tp/api/public-specs/:id',
      guard: 'write',
      schema: publicSpecPatch,
      handler: async ({ rc, params, body }) => {
        const existing = await rc.tables.publicSpecs.get(params.id)
        if (!existing) throw new HttpError(404, `公共规范不存在：${params.id}`)
        if (body.status === 'confirmed') assertHumanUiAction(rc.req, '确认公共规范')
        const at = nowIso()
        const item: PublicSpec = {
          ...existing,
          ...body,
          ...(body.status === 'confirmed' ? { confirmedAt: at, confirmedBy: createdByOf(rc.req) } : {}),
          updatedAt: at,
          version: (existing.version ?? 0) + 1,
        }
        await rc.tables.publicSpecs.put(item.id, item)
        send(rc.res, 200, { ok: true, item })
      },
    }),
    defineRoute({
      method: 'DELETE',
      pattern: '/tp/api/public-specs/:id',
      guard: 'human-ui',
      guardLevel: 'L2',
      guardLabel: '删除公共规范',
      handler: async ({ rc, params }) => {
        const existing = await rc.tables.publicSpecs.get(params.id)
        if (!existing) throw new HttpError(404, `公共规范不存在：${params.id}`)
        await rc.tables.publicSpecs.delete?.(params.id)
        send(rc.res, 200, { ok: true, id: params.id })
      },
    }),
    defineRoute({
      method: 'POST',
      pattern: '/tp/api/public-specs/ai',
      guard: 'write',
      handler: async ({ rc }) => {
        const raw = await readJson(rc.req).catch(() => ({}))
        const body = isRecord(raw) ? raw : {}
        const selection = buildAiConnections(rc)
        const docs = await collect(rc.tables.docs)
        const existing = await collect(rc.tables.publicSpecs)
        const rules = await collect(rc.tables.businessRules)
        const prompt = [
          '根据项目需求文档、业务规则与已有公共规范，起草一条可复用的功能测试公共规范（中文）。',
          `需求文档摘要：\n${
            docs
              .slice(0, 6)
              .map((doc) => `【${doc.title}】\n${doc.content.slice(0, 2500)}`)
              .join('\n') || '（无）'
          }`,
          `业务规则：\n${
            rules
              .slice(0, 60)
              .map((rule) => `${rule.id} ${rule.title}：${rule.content}`)
              .join('\n') || '（无）'
          }`,
          `已有规范：\n${
            existing
              .slice(0, 30)
              .map((item) => `${item.id} ${item.title}`)
              .join('\n') || '（无）'
          }`,
          body.hint ? `补充要求：${String(body.hint).slice(0, 500)}` : '',
          '仅输出 JSON：{"title":"规范标题","content":"Markdown 正文，包含适用场景、检查项、反例","moduleId":"可选真实 MOD 编号或 null"}。不得编造真实业务规则之外的事实。',
        ].join('\n')
        const data = await rc.services.callModelForJson({
          selection: { provider: selection.provider, model: selection.model },
          system: '你是资深测试规范编写者，产出可落地的人工确认草稿。',
          prompt,
          temperature: 0.2,
          schema: publicSpecAiSchema,
          label: '公共规范起草',
        })
        const at = nowIso()
        const moduleId = data.moduleId && (await rc.tables.functionModules.get(data.moduleId)) ? data.moduleId : null
        const item: PublicSpec = {
          id: await nextEntityId(rc.domain, DEFAULT_PROJECT_ID, 'pspec'),
          projectId: rc.activeProjectId,
          title: data.title.trim().slice(0, 200),
          content: data.content.slice(0, 20_000),
          moduleId,
          status: 'draft',
          source: 'ai',
          sourceRef: `${selection.provider}/${selection.model}`,
          confirmedAt: null,
          confirmedBy: null,
          createdAt: at,
          updatedAt: at,
          createdBy: 'ai',
        }
        await rc.tables.publicSpecs.put(item.id, item)
        send(rc.res, 201, { ok: true, item, model: item.sourceRef })
      },
    }),

    /* ---------------- F8 项目知识库 ---------------- */
    defineRoute({
      method: 'GET',
      pattern: '/tp/api/knowledge/folders',
      guard: 'read',
      handler: async ({ rc }) => {
        const items = (await collect(rc.tables.knowledgeFolders)).sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'))
        send(rc.res, 200, { ok: true, items })
      },
    }),
    defineRoute({
      method: 'POST',
      pattern: '/tp/api/knowledge/folders',
      guard: 'write',
      schema: knowledgeFolderCreate,
      handler: async ({ rc, body }) => {
        if (body.parentId) {
          const parent = await rc.tables.knowledgeFolders.get(body.parentId)
          if (!parent) throw new HttpError(404, `上级目录不存在：${body.parentId}`)
        }
        const at = nowIso()
        const item: KnowledgeFolder = {
          id: await nextEntityId(rc.domain, DEFAULT_PROJECT_ID, 'kfolder'),
          projectId: rc.activeProjectId,
          name: body.name.trim(),
          parentId: body.parentId ?? null,
          createdAt: at,
          updatedAt: at,
          createdBy: createdByOf(rc.req),
        }
        await rc.tables.knowledgeFolders.put(item.id, item)
        send(rc.res, 201, { ok: true, item })
      },
    }),
    defineRoute({
      method: 'PATCH',
      pattern: '/tp/api/knowledge/folders/:id',
      guard: 'write',
      schema: knowledgeFolderPatch,
      handler: async ({ rc, params, body }) => {
        const existing = await rc.tables.knowledgeFolders.get(params.id)
        if (!existing) throw new HttpError(404, `目录不存在：${params.id}`)
        if (body.parentId === params.id) throw new HttpError(422, '目录不能作为自己的上级')
        if (body.parentId) {
          const parent = await rc.tables.knowledgeFolders.get(body.parentId)
          if (!parent) throw new HttpError(404, `上级目录不存在：${body.parentId}`)
        }
        const item: KnowledgeFolder = { ...existing, ...body, updatedAt: nowIso() }
        await rc.tables.knowledgeFolders.put(item.id, item)
        send(rc.res, 200, { ok: true, item })
      },
    }),
    defineRoute({
      method: 'DELETE',
      pattern: '/tp/api/knowledge/folders/:id',
      guard: 'human-ui',
      guardLevel: 'L2',
      guardLabel: '删除知识目录',
      handler: async ({ rc, params }) => {
        const existing = await rc.tables.knowledgeFolders.get(params.id)
        if (!existing) throw new HttpError(404, `目录不存在：${params.id}`)
        const folders = await collect(rc.tables.knowledgeFolders)
        if (folders.some((folder) => folder.parentId === params.id))
          throw new HttpError(409, '存在子目录，请先移动或删除子目录')
        const articles = await collect(rc.tableOf<ExperienceRecord>('experiences'))
        if (
          articles.some((article) => (article.kind ?? 'experience') === 'project' && article.folderId === params.id)
        ) {
          throw new HttpError(409, '目录下仍有知识文章，请先移动文章')
        }
        await rc.tables.knowledgeFolders.delete?.(params.id)
        send(rc.res, 200, { ok: true, id: params.id })
      },
    }),
    defineRoute({
      method: 'GET',
      pattern: '/tp/api/knowledge/articles',
      guard: 'read',
      handler: async ({ rc }) => {
        const table = rc.tableOf<ExperienceRecord>('experiences')
        const q = (rc.url.searchParams.get('q') ?? '').trim().toLowerCase()
        const folderId = rc.url.searchParams.get('folderId') ?? ''
        const kind = rc.url.searchParams.get('kind') ?? ''
        const items = (await collect(table))
          .filter((item) => (item.kind ?? 'experience') === (kind || 'project'))
          .filter((item) => !folderId || item.folderId === folderId)
          .filter(
            (item) =>
              !q ||
              `${item.id} ${item.title} ${item.content} ${item.tags.join(' ')} ${item.channel} ${item.businessContext} ${item.externalNo}`
                .toLowerCase()
                .includes(q),
          )
          .sort((a, b) => b.meta.updatedAt.localeCompare(a.meta.updatedAt))
        send(rc.res, 200, { ok: true, items })
      },
    }),
    defineRoute({
      method: 'POST',
      pattern: '/tp/api/knowledge/articles',
      guard: 'write',
      schema: experienceCreate,
      handler: async ({ rc, body }) => {
        const table = rc.tableOf<ExperienceRecord>('experiences')
        const folderId = body.folderId ?? null
        if (folderId && !(await rc.tables.knowledgeFolders.get(folderId))) {
          throw new HttpError(404, `目录不存在：${folderId}`)
        }
        const at = nowIso()
        const item: ExperienceRecord = {
          id: await nextEntityId(rc.domain, DEFAULT_PROJECT_ID, 'exp'),
          projectId: rc.activeProjectId,
          title: body.title.trim(),
          content: body.content ?? '',
          tags: body.tags ?? [],
          meta: { createdAt: at, updatedAt: at, createdBy: createdByOf(rc.req) },
          folderId,
          kind: 'project',
          channel: body.channel ?? '',
          observation: body.observation ?? '',
          businessContext: body.businessContext ?? '',
          externalNo: body.externalNo ?? '',
          moduleIds: body.moduleIds ?? [],
          sourceBasis: body.sourceBasis ?? '',
          attachmentName: body.attachmentName ?? '',
          attachmentContent: body.attachmentContent ?? '',
        }
        await table.put(item.id, item)
        send(rc.res, 201, { ok: true, item })
      },
    }),
    defineRoute({
      method: 'PATCH',
      pattern: '/tp/api/knowledge/articles/:id',
      guard: 'write',
      schema: experiencePatch,
      handler: async ({ rc, params, body }) => {
        const table = rc.tableOf<ExperienceRecord>('experiences')
        const existing = await table.get(params.id)
        if (!existing || (existing.kind ?? 'experience') !== 'project') {
          throw new HttpError(404, `知识文章不存在：${params.id}`)
        }
        if (body.folderId && !(await rc.tables.knowledgeFolders.get(body.folderId))) {
          throw new HttpError(404, `目录不存在：${body.folderId}`)
        }
        const item: ExperienceRecord = {
          ...existing,
          ...body,
          meta: { ...existing.meta, updatedAt: nowIso() },
        }
        await table.put(item.id, item)
        send(rc.res, 200, { ok: true, item })
      },
    }),
    defineRoute({
      method: 'DELETE',
      pattern: '/tp/api/knowledge/articles/:id',
      guard: 'human-ui',
      guardLevel: 'L2',
      guardLabel: '删除知识文章',
      handler: async ({ rc, params }) => {
        const table = rc.tableOf<ExperienceRecord>('experiences')
        const existing = await table.get(params.id)
        if (!existing || (existing.kind ?? 'experience') !== 'project') {
          throw new HttpError(404, `知识文章不存在：${params.id}`)
        }
        await table.delete?.(params.id)
        send(rc.res, 200, { ok: true, id: params.id })
      },
    }),
    defineRoute({
      method: 'POST',
      pattern: '/tp/api/knowledge/sync-interface',
      guard: 'write',
      handler: async ({ rc }) => {
        const raw = await readJson(rc.req)
        const body = isRecord(raw) ? raw : {}
        const interfaceId = typeof body.interfaceId === 'string' ? body.interfaceId : ''
        if (!interfaceId) throw new HttpError(422, 'interfaceId 不能为空')
        const iface = await rc.tables.interfaces.get(interfaceId)
        if (!iface) throw new HttpError(404, `接口不存在：${interfaceId}`)
        const table = rc.tableOf<ExperienceRecord>('experiences')
        const all = await collect(table)
        const existing = all.find((item) => item.kind === 'project' && item.interfaceId === interfaceId)
        const at = nowIso()
        const title =
          typeof body.title === 'string' && body.title.trim()
            ? body.title.trim().slice(0, 120)
            : `接口经验：${iface.method} ${iface.path}`
        const content =
          typeof body.content === 'string' && body.content.trim()
            ? body.content.slice(0, 50_000)
            : `${iface.name}\n方法：${iface.method}\n路径：${iface.path}\n\n说明：${iface.summary ?? ''}`
        if (existing) {
          const item: ExperienceRecord = {
            ...existing,
            title,
            content,
            tags: Array.from(new Set([...existing.tags, '接口', iface.method])).slice(0, 10),
            moduleIds: /^MOD-\d{3,}$/.test(iface.module)
              ? Array.from(new Set([...(existing.moduleIds ?? []), iface.module]))
              : existing.moduleIds,
            attachmentName: '',
            attachmentContent: '',
            meta: { ...existing.meta, updatedAt: at },
          }
          await table.put(item.id, item)
          send(rc.res, 200, { ok: true, item, created: false })
          return
        }
        const item: ExperienceRecord = {
          id: await nextEntityId(rc.domain, DEFAULT_PROJECT_ID, 'exp'),
          projectId: rc.activeProjectId,
          title,
          content,
          tags: ['接口', iface.method],
          meta: { createdAt: at, updatedAt: at, createdBy: createdByOf(rc.req) },
          folderId: null,
          kind: 'project',
          channel: '接口文档',
          observation: '',
          businessContext: '',
          externalNo: iface.id,
          moduleIds: /^MOD-\d{3,}$/.test(iface.module) ? [iface.module] : [],
          sourceBasis: `接口管理 ${iface.source}`,
          attachmentName: '',
          attachmentContent: '',
          interfaceId,
        }
        await table.put(item.id, item)
        send(rc.res, 201, { ok: true, item, created: true })
      },
    }),
    defineRoute({
      method: 'GET',
      pattern: '/tp/api/knowledge/graph',
      guard: 'read',
      handler: async ({ rc }) => {
        const articles = (await collect(rc.tableOf<ExperienceRecord>('experiences'))).filter(
          (item) => (item.kind ?? 'experience') === 'project',
        )
        const folders = await collect(rc.tables.knowledgeFolders)
        const nodes = folders.map((folder) => ({
          id: folder.id,
          name: folder.name,
          parentId: folder.parentId,
          articleCount: articles.filter((article) => article.folderId === folder.id).length,
        }))
        const edges = folders
          .filter((folder) => folder.parentId)
          .map((folder) => ({ from: folder.parentId, to: folder.id, label: '包含' }))
        const interfaceLinks = articles
          .filter((article) => article.interfaceId)
          .map((article) => ({ articleId: article.id, interfaceId: article.interfaceId, title: article.title }))
        send(rc.res, 200, {
          ok: true,
          folders: nodes,
          edges,
          articles: articles.map((article) => ({
            id: article.id,
            title: article.title,
            folderId: article.folderId ?? null,
            tags: article.tags,
            moduleIds: article.moduleIds ?? [],
            interfaceId: article.interfaceId ?? null,
            updatedAt: article.meta.updatedAt,
          })),
          interfaceLinks,
        })
      },
    }),
    defineRoute({
      method: 'GET',
      pattern: '/tp/api/functional/case-insights',
      guard: 'read',
      handler: async ({ rc }) => {
        const cases = await collect(rc.tables.cases)
        const clarifications = await collect(rc.tables.clarifications)
        const openClarifications = clarifications.filter((item) => item.status === 'open')
        const byPriority = { P0: 0, P1: 0, P2: 0, P3: 0 } as Record<string, number>
        let effective = 0
        let pending = 0
        let pendingUpdate = 0
        const pendingByCase: Record<string, number> = {}
        for (const item of cases) {
          byPriority[item.priority ?? 'P1'] = (byPriority[item.priority ?? 'P1'] ?? 0) + 1
          const steps = item.structuredSteps?.length ? item.structuredSteps : (item.steps ?? [])
          if (steps.length > 0) effective += 1
          else pending += 1
          if (item.pendingUpdate) pendingUpdate += 1
          const linkedClar = openClarifications.filter((clar) =>
            Boolean(item.moduleId && clar.moduleId && clar.moduleId === item.moduleId),
          )
          pendingByCase[item.id] = linkedClar.length
        }
        send(rc.res, 200, {
          ok: true,
          total: cases.length,
          effective,
          pending,
          pendingUpdate,
          byPriority,
          openClarifications: openClarifications.length,
          pendingByCase,
        })
      },
    }),

    /* ---------------- F9 源码归档、版本分析与回归报告 ---------------- */
    defineRoute({
      method: 'GET',
      pattern: '/tp/api/source/archives',
      guard: 'read',
      handler: async ({ rc }) => {
        const items = (await collect(rc.tables.sourceArchives)).sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        send(rc.res, 200, { ok: true, items })
      },
    }),
    defineRoute({
      method: 'POST',
      pattern: '/tp/api/source/archives',
      guard: 'write',
      schema: sourceArchiveCreate,
      handler: async ({ rc, body }) => {
        if (body.base64.length > Math.ceil((MAX_ARCHIVE_BYTES * 4) / 3)) {
          throw new HttpError(422, 'ZIP 文件超过 1 GiB 上限')
        }
        let buffer: Buffer
        try {
          buffer = Buffer.from(body.base64, 'base64')
        } catch {
          throw new HttpError(422, 'base64 内容不合法')
        }
        const info = await inspectZip(buffer, body.fileName)
        const at = nowIso()
        const item: SourceArchive = {
          id: await nextEntityId(rc.domain, DEFAULT_PROJECT_ID, 'srca'),
          projectId: rc.activeProjectId,
          name: body.name.trim().slice(0, 160),
          archiveVersion: body.version?.trim() ?? '',
          fileName: body.fileName.trim().slice(0, 240),
          remark: body.remark ?? '',
          size: buffer.length,
          fileCount: info.fileCount,
          checksum: info.checksum,
          files: info.files,
          status: 'ready',
          createdAt: at,
          updatedAt: at,
          createdBy: createdByOf(rc.req),
        }
        await rc.tables.sourceArchives.put(item.id, item)
        send(rc.res, 201, { ok: true, item })
      },
    }),
    defineRoute({
      method: 'DELETE',
      pattern: '/tp/api/source/archives/:id',
      guard: 'human-ui',
      guardLevel: 'L2',
      guardLabel: '删除源码归档',
      handler: async ({ rc, params }) => {
        const archive = await rc.tables.sourceArchives.get(params.id)
        if (!archive) throw new HttpError(404, `源码归档不存在：${params.id}`)
        await rc.tables.sourceArchives.delete?.(params.id)
        send(rc.res, 200, { ok: true, id: params.id })
      },
    }),
    defineRoute({
      method: 'POST',
      pattern: '/tp/api/source/archives/:id/analyze',
      guard: 'write',
      handler: async ({ rc, params }) => {
        const archive = await rc.tables.sourceArchives.get(params.id)
        if (!archive) throw new HttpError(404, `源码归档不存在：${params.id}`)
        const raw = await readJson(rc.req).catch(() => ({}))
        const body = isRecord(raw) ? raw : {}
        const selection = buildAiConnections(rc)
        const modules = await collect(rc.tables.functionModules)
        const cases = await collect(rc.tables.cases)
        const scenarios = await collect(rc.tableOf<Scenario>('scenarios'))
        const webs = await collect(rc.tableOf<WebScript>('webscripts'))
        const apps = await collect(rc.tableOf<AppScript>('appscripts'))
        const fileList = archive.files.map((file) => `${file.path} (${file.size} bytes)`).join('\n')
        const previews = archive.files
          .filter((file) => file.preview)
          .slice(0, 10)
          .map((file) => `--- ${file.path} ---\n${file.preview}`)
          .join('\n')
        const prompt = [
          `分析源码归档「${archive.name} ${archive.archiveVersion}」的变更影响，文件名：${archive.fileName}。`,
          `包含 ${archive.fileCount} 个文件（展示前 500 个）：\n${fileList || '（无）'}`,
          `部分源码内容预览：\n${previews || '（无文本预览）'}`,
          '',
          `功能模块候选：\n${modules.map((m) => `${m.id} ${m.name}`).join('\n') || '（无）'}`,
          `功能用例候选：\n${
            cases
              .slice(0, 200)
              .map((c) => `${c.id} ${c.title}`)
              .join('\n') || '（无）'
          }`,
          `自动化脚本候选：\n${
            scenarios
              .slice(0, 200)
              .map((s) => `${s.id} ${s.name}`)
              .join('\n') || '（无）'
          }\n${webs
            .slice(0, 100)
            .map((w) => `${w.id} ${w.name}`)
            .join('\n')}\n${apps
            .slice(0, 100)
            .map((a) => `${a.id} ${a.name}`)
            .join('\n')}`,
          body.hint ? `补充说明：${String(body.hint).slice(0, 500)}` : '',
          '仅输出 JSON：{"summary":"版本影响结论","risks":["风险"],"testSuggestions":["测试建议"],"affectedModuleIds":["候选清单中命中的 MOD 编号"],"affectedCaseIds":["候选清单中命中的 CASE 编号"],"affectedScriptIds":["候选清单中命中的 SCN/WEB/APP 编号"]}。',
        ].join('\n')
        const data = await rc.services.callModelForJson({
          selection: { provider: selection.provider, model: selection.model },
          system: '你是资深测试负责人，依据真实源码文件清单与节选分析版本影响与回归范围。',
          prompt,
          temperature: 0.2,
          schema: archiveAnalysisSchema,
          label: '源码归档版本分析',
        })
        const moduleIds = new Set(modules.map((m) => m.id))
        const caseIds = new Set(cases.map((c) => c.id))
        const scriptMap = new Map<string, { id: string; name: string; domain: string }>()
        for (const item of scenarios) scriptMap.set(item.id, { id: item.id, name: item.name, domain: 'api' })
        for (const item of webs) scriptMap.set(item.id, { id: item.id, name: item.name, domain: 'web' })
        for (const item of apps) scriptMap.set(item.id, { id: item.id, name: item.name, domain: 'app' })
        const at = nowIso()
        const item: SourceReport = {
          id: await nextEntityId(rc.domain, DEFAULT_PROJECT_ID, 'sana'),
          projectId: rc.activeProjectId,
          kind: 'version',
          archiveId: archive.id,
          title: `版本分析-${archive.name}${archive.archiveVersion ? `-${archive.archiveVersion}` : ''}`.slice(0, 200),
          summary: data.summary,
          risks: data.risks,
          testSuggestions: data.testSuggestions,
          affectedModuleIds: data.affectedModuleIds.filter((id) => moduleIds.has(id)),
          affectedCaseIds: data.affectedCaseIds.filter((id) => caseIds.has(id)),
          scripts: data.affectedScriptIds
            .map((id) => scriptMap.get(id))
            .filter((item): item is { id: string; name: string; domain: string } => Boolean(item)),
          model: `${selection.provider}/${selection.model}`,
          status: 'draft',
          confirmedAt: null,
          createdAt: at,
          updatedAt: at,
          createdBy: 'ai',
        }
        await rc.tables.sourceReports.put(item.id, item)
        send(rc.res, 201, { ok: true, item })
      },
    }),
    defineRoute({
      method: 'GET',
      pattern: '/tp/api/source/reports',
      guard: 'read',
      handler: async ({ rc }) => {
        const items = (await collect(rc.tables.sourceReports)).sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        send(rc.res, 200, { ok: true, items })
      },
    }),
    defineRoute({
      method: 'POST',
      pattern: '/tp/api/source/reports',
      guard: 'write',
      schema: sourceReportCreate,
      handler: async ({ rc, body }) => {
        const kind = body.kind === 'version' ? 'version' : 'regression'
        const modules = await collect(rc.tables.functionModules)
        const cases = await collect(rc.tables.cases)
        const scenarios = await collect(rc.tableOf<Scenario>('scenarios'))
        const webs = await collect(rc.tableOf<WebScript>('webscripts'))
        const apps = await collect(rc.tableOf<AppScript>('appscripts'))
        const changed = (body.changedFiles ?? []).map((file) => file.toLowerCase())
        const tokens = changed.flatMap((file) => file.split(/[/._-]+/)).filter((token) => token.length >= 3)
        const hayModule = (module: FunctionModule) =>
          `${module.id} ${module.name} ${module.description ?? ''}`.toLowerCase()
        const hitModules = modules.filter(
          (module) =>
            tokens.some((token) => hayModule(module).includes(token)) ||
            (body.hint ? hayModule(module).includes(body.hint.toLowerCase()) : false),
        )
        const moduleIds = new Set(hitModules.map((item) => item.id))
        const hitCases = cases.filter(
          (item) =>
            (item.moduleId && moduleIds.has(item.moduleId)) ||
            tokens.some((token) => `${item.title} ${item.id}`.toLowerCase().includes(token)),
        )
        const at = nowIso()
        const item: SourceReport = {
          id: await nextEntityId(rc.domain, DEFAULT_PROJECT_ID, 'sana'),
          projectId: rc.activeProjectId,
          kind,
          archiveId: body.archiveId ?? null,
          title: `${kind === 'regression' ? '回归清单' : '版本分析'}草稿-${new Date().toISOString().slice(0, 10)}`,
          summary:
            kind === 'regression'
              ? `根据 ${body.changedFiles?.length ?? 0} 个变更文件匹配 ${hitModules.length} 个模块、${hitCases.length} 条功能用例，生成回归范围草稿。`
              : '版本分析草稿，请确认影响范围。',
          risks: tokens.slice(0, 8).map((token) => `变更涉及关键词：${token}`),
          testSuggestions: hitModules.slice(0, 8).map((module) => `回归模块 ${module.name} 的核心功能与关联用例`),
          affectedModuleIds: hitModules.map((item) => item.id),
          affectedCaseIds: hitCases.map((item) => item.id),
          scripts: [
            ...scenarios.map((item) => ({ id: item.id, name: item.name, domain: 'api' })),
            ...webs.map((item) => ({ id: item.id, name: item.name, domain: 'web' })),
            ...apps.map((item) => ({ id: item.id, name: item.name, domain: 'app' })),
          ],
          model: '',
          status: 'draft',
          confirmedAt: null,
          createdAt: at,
          updatedAt: at,
          createdBy: createdByOf(rc.req),
        }
        await rc.tables.sourceReports.put(item.id, item)
        send(rc.res, 201, { ok: true, item })
      },
    }),
    defineRoute({
      method: 'POST',
      pattern: '/tp/api/source/reports/:id/confirm',
      guard: 'write',
      schema: sourceReportConfirm,
      handler: async ({ rc, params }) => {
        assertHumanUiAction(rc.req, '确认源码分析/回归清单草稿')
        const existing = await rc.tables.sourceReports.get(params.id)
        if (!existing) throw new HttpError(404, `分析报告不存在：${params.id}`)
        const at = nowIso()
        const item: SourceReport = { ...existing, status: 'confirmed', confirmedAt: at, updatedAt: at }
        await rc.tables.sourceReports.put(item.id, item)
        let markedCases = 0
        for (const caseId of item.affectedCaseIds) {
          const testCase = await rc.tables.cases.get(caseId)
          if (testCase && !testCase.pendingUpdate) {
            await rc.tables.cases.put(caseId, { ...testCase, pendingUpdate: true, updatedAt: at })
            markedCases += 1
          }
        }
        send(rc.res, 200, { ok: true, item, markedCases })
      },
    }),
    defineRoute({
      method: 'DELETE',
      pattern: '/tp/api/source/reports/:id',
      guard: 'human-ui',
      guardLevel: 'L2',
      guardLabel: '删除源码分析报告',
      handler: async ({ rc, params }) => {
        const existing = await rc.tables.sourceReports.get(params.id)
        if (!existing) throw new HttpError(404, `分析报告不存在：${params.id}`)
        await rc.tables.sourceReports.delete?.(params.id)
        send(rc.res, 200, { ok: true, id: params.id })
      },
    }),
  ])
  return (rc: RouteContext) => dispatch(rc)
}
