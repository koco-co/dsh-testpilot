/** Host 路由子模块：接口 CRUD、文件上传、Mock 预览、多格式导入与依赖图谱 */
import {
  newmanImportRequest,
  dependencyMappingCreate,
  dependencyDraftRequest,
  generateCasesRequest,
  generateAndRunRequest,
  interfaceCreate,
  interfaceImport,
  interfacePatch,
  type ContractImportSession,
  type ContractSource,
  type DependencyMappingRecord,
  type ImportRecord,
  type Interface,
  type InterfaceContractSnapshot,
  type Run,
  type Scenario,
  type TestCase,
} from '../../../shared/entities.js'
import {
  DEFAULT_PROJECT_ID,
  HttpError,
  assertVersionMatch,
  checkNetworkTargetUrlStrict,
  createdByOf,
  formatZodIssue,
  getWorkspaceSecurityConfig,
  nextVersion,
  nowIso,
  paginateItems,
  readJson,
  send,
  sortItems,
} from '../../core/http.js'
import { markDeletedAssetReferences } from '../../core/references.js'
import { createRouter, defineRoute } from '../../core/router.js'
import { resolveMockResponse } from '../../mock.js'
import { collect, nextEntityId } from '../../core/storage.js'
import type { RouteContext } from '../../core/route-context.js'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { buildDependencyGraph, leafName } from '../../dependency.js'
import { dependencyTargetParamsOf, proposeDependencyDrafts } from '../../dependency-analysis.js'
import { parseNewmanReport } from '../../newman.js'
import { parseOpenApi } from '../../openapi.js'
import { parseProtocolDocument } from '../../protocol-doc.js'
import { isPostmanCollection, parsePostmanCollection } from '../../postman.js'
import { parseCurlImport } from '../../curl.js'
import { isYApiJson, parseYApiJson } from '../../yapi.js'
import { extractInterfaceDocument, findEmbeddedContract, type InterfaceDocFormat } from '../../interface-doc.js'
import { isCurlCommand } from '../../../shared/curl.js'
import { artifactsRoot, prepareArtifactDir } from '../../web.js'
import { toErrorMessage } from '../../../shared/utils.js'

const MAX_FETCH_BYTES = 5_000_000
const MAX_FETCH_REDIRECTS = 5

async function safeFetchText(
  rawUrl: string,
  allowlist: Parameters<typeof checkNetworkTargetUrlStrict>[1],
): Promise<{ resolvedUrl: string; contentType: string; text: string }> {
  let current = rawUrl.trim()
  for (let hop = 0; hop <= MAX_FETCH_REDIRECTS; hop += 1) {
    const check = await checkNetworkTargetUrlStrict(current, allowlist)
    if (!check.ok) {
      throw new HttpError(422, check.message, check.allowlistBlocked ? 'ALLOWLIST_BLOCKED' : undefined)
    }
    const response = await fetch(current, {
      method: 'GET',
      redirect: 'manual',
      signal: AbortSignal.timeout(15_000),
      headers: {
        Accept: 'application/json, application/yaml, text/yaml, text/plain, text/html, */*',
        'User-Agent': 'TestPilot-Importer/1.0',
      },
    })
    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get('location')
      if (!location) throw new HttpError(422, `远程地址返回重定向 (${response.status}) 但缺少 Location`)
      current = new URL(location, current).toString()
      continue
    }
    if (!response.ok) {
      throw new HttpError(422, `抓取在线文档失败：HTTP ${response.status} (${current})`)
    }
    const declaredLen = Number(response.headers.get('content-length') ?? 0)
    if (declaredLen > MAX_FETCH_BYTES) {
      throw new HttpError(422, `在线文档体积超过 5MB 上限（${declaredLen} bytes）`)
    }
    const buffer = Buffer.from(await response.arrayBuffer())
    if (buffer.byteLength > MAX_FETCH_BYTES) {
      throw new HttpError(422, `在线文档体积超过 5MB 上限（${buffer.byteLength} bytes）`)
    }
    return {
      resolvedUrl: current,
      contentType: (response.headers.get('content-type') ?? '').toLowerCase(),
      text: buffer.toString('utf8'),
    }
  }
  throw new HttpError(422, '在线文档重定向次数超过上限（5 次）')
}

function extractSpecCandidates(html: string, baseUrl: string): string[] {
  const base = new URL(baseUrl)
  const raw = new Set<string>()
  const patterns = [
    /url\s*:\s*['"]([^'"]+\.(?:json|ya?ml)(?:\?[^'"]*)?)['"]/gi,
    /spec-url\s*=\s*['"]([^'"]+)['"]/gi,
    /['"]([^'"\s]*?(?:openapi|swagger|api-docs)\.(?:json|ya?ml)(?:\?[^'"\s]*)?)['"]/gi,
    /['"]([^'"\s]*\/(?:openapi\.json|v3\/api-docs|swagger\.json))['"]/gi,
  ]
  for (const re of patterns) {
    let match: RegExpExecArray | null
    while ((match = re.exec(html)) !== null) {
      if (match[1]) raw.add(match[1])
    }
  }
  for (const fallback of ['openapi.json', '/openapi.json', '/v3/api-docs', '/swagger.json', '/api-docs']) {
    raw.add(fallback)
  }
  const resolved: string[] = []
  const seen = new Set<string>()
  for (const item of raw) {
    try {
      const next = new URL(item, base)
      if (next.origin !== base.origin) continue
      if (next.protocol !== 'http:' && next.protocol !== 'https:') continue
      const str = next.toString()
      if (str === base.toString() || seen.has(str)) continue
      seen.add(str)
      resolved.push(str)
    } catch {
      /* 忽略非法相对链接 */
    }
  }
  return resolved
}

function detectContractFormat(text: string): 'curl' | 'postman' | 'yapi' | 'openapi' {
  if (isCurlCommand(text)) return 'curl'
  if (isPostmanCollection(text)) return 'postman'
  if (isYApiJson(text)) return 'yapi'
  return 'openapi'
}

function parseContractText(
  text: string,
  fileName: string,
): { parsed: ReturnType<typeof parseOpenApi>; content: string } {
  const curlDocument = isCurlCommand(text)
  const postmanDocument = !curlDocument && isPostmanCollection(text)
  const yapiDocument = !curlDocument && !postmanDocument && isYApiJson(text)
  const parsed = curlDocument
    ? parseCurlImport(text, { fileName })
    : postmanDocument
      ? parsePostmanCollection(text, { fileName })
      : yapiDocument
        ? parseYApiJson(text, { fileName })
        : parseOpenApi(text, { fileName })
  return { parsed, content: text }
}

/**
 * A4：解析接口导入内容。PDF/Word 必须从中提取到内嵌契约；
 * Markdown/文本直接解析失败时回退到内嵌的 OpenAPI/Postman/cURL 片段。
 */
function parseInterfaceDocumentText(
  text: string,
  fileName: string,
  format: InterfaceDocFormat | null,
): { parsed: ReturnType<typeof parseOpenApi>; content: string } {
  if (format === 'pdf' || format === 'docx') {
    const embedded = findEmbeddedContract(text, fileName)
    if (embedded) return parseContractText(embedded.content, fileName)
    const protocol = parseProtocolDocument(text, { fileName })
    if (protocol) return { parsed: protocol, content: text }
    throw new HttpError(
      422,
      `未能从 ${format === 'pdf' ? 'PDF' : 'Word'} 文档中提取到可导入的 OpenAPI/Postman/cURL 或 MQTT/WebSocket 协议定义。非标文档请使用页面「解析并进入 AI 对话」，由 AI 转为接口草稿后再确认。`,
    )
  }
  try {
    return parseContractText(text, fileName)
  } catch (error) {
    const embedded = findEmbeddedContract(text, fileName)
    if (embedded) return parseContractText(embedded.content, fileName)
    const protocol = parseProtocolDocument(text, { fileName })
    if (protocol) return { parsed: protocol, content: text }
    const lowerName = fileName.toLowerCase()
    const looksMarkdown =
      format === 'markdown' || lowerName.endsWith('.md') || lowerName.endsWith('.markdown') || /^#{1,6}\s/m.test(text)
    const looksText = format === 'text' && (lowerName.endsWith('.txt') || !/\.(json|ya?ml)$/i.test(lowerName))
    if (looksMarkdown || looksText) {
      throw new HttpError(
        422,
        `未能从文档中提取到可导入的 OpenAPI/Postman/cURL 或 MQTT/WebSocket 协议定义。非标文档请使用页面「解析并进入 AI 对话」，由 AI 转为接口草稿后再确认（解析器提示：${toErrorMessage(error)}）`,
      )
    }
    throw new HttpError(422, toErrorMessage(error))
  }
}

const dispatchApiInterfaceRoutes = createRouter([
  /* ---------- M2：接口 ---------- */

  defineRoute({
    method: 'GET',
    pattern: '/tp/api/interfaces',
    guard: 'read',
    handler: async ({ rc }) => {
      const { res, url } = rc
      const { interfaces } = rc.tables
      const moduleFilter = url.searchParams.get('module')
      const statusFilter = url.searchParams.get('status')
      const methodFilter = url.searchParams.get('method')
      const q = url.searchParams.get('q')?.trim().toLowerCase() ?? ''
      const filtered = sortItems(
        (await collect(interfaces))
          .filter(
            (item) =>
              (!moduleFilter || item.module === moduleFilter) && (!statusFilter || item.status === statusFilter),
          )
          .filter((item) => !methodFilter || item.method === methodFilter)
          .filter(
            (item) =>
              !q ||
              item.id.toLowerCase().includes(q) ||
              item.name.toLowerCase().includes(q) ||
              item.path.toLowerCase().includes(q),
          ),
        url.searchParams,
        ['id', 'name', 'method', 'path', 'module', 'status', 'updatedAt'],
        'updatedAt',
        'desc',
      )
      const paged = paginateItems(filtered, url.searchParams, 200, 500)
      send(res, 200, { ok: true, ...paged })
    },
  }),

  defineRoute({
    method: 'POST',
    pattern: '/tp/api/uploads',
    guard: 'write',
    handler: async ({ rc }) => {
      const { req, res, activeProjectId } = rc
      const { resolveArtifactPaths } = rc.services
      const body = (await readJson(req, 12_000_000)) as {
        fileName?: unknown
        content?: unknown
        encoding?: unknown
      }
      const rawName = typeof body.fileName === 'string' ? body.fileName.trim() : ''
      if (!rawName) throw new HttpError(422, '缺少文件名 fileName')
      if (typeof body.content !== 'string') throw new HttpError(422, '缺少文件内容 content')
      const encoding = body.encoding === 'base64' ? 'base64' : 'utf8'
      const safeName =
        basename(rawName)
          .replace(/[^a-zA-Z0-9._\-\u4e00-\u9fa5]/g, '_')
          .slice(0, 120) || 'document.txt'
      // #122：上传原件与运行产物同根，落在 <产物根>/uploads/，可随工作区一起归档；
      // 目录不可写或越界时回退系统临时目录，保证上传不中断。
      const uploadRoot = await resolveArtifactPaths(activeProjectId)
        .then((paths) => paths.root)
        .catch(() => artifactsRoot())
      let uploadDir: string
      try {
        uploadDir = await prepareArtifactDir(uploadRoot, 'uploads')
      } catch {
        uploadDir = join(tmpdir(), 'dsh-testpilot-uploads')
        await mkdir(uploadDir, { recursive: true, mode: 0o700 })
      }
      const filePath = join(uploadDir, `${Date.now()}-${randomBytes(4).toString('hex')}-${safeName}`)
      const buf = encoding === 'base64' ? Buffer.from(body.content, 'base64') : Buffer.from(body.content, 'utf8')
      await writeFile(filePath, buf, { mode: 0o600 })
      send(res, 201, { ok: true, fileName: safeName, filePath, size: buf.byteLength })
    },
  }),

  defineRoute({
    method: 'POST',
    pattern: '/tp/api/interfaces/extract',
    guard: 'write',
    handler: async ({ rc }) => {
      const { req, res } = rc
      const body = (await readJson(req, 12_000_000)) as {
        filePath?: unknown
        fileName?: unknown
        content?: unknown
      }
      const filePath = typeof body.filePath === 'string' ? body.filePath.trim() : ''
      const fileNameInput = typeof body.fileName === 'string' ? body.fileName.trim() : ''
      let buffer: Buffer
      let fileName: string
      if (typeof body.content === 'string' && body.content.length > 0) {
        buffer = Buffer.from(body.content, 'utf8')
        fileName = fileNameInput || 'pasted.txt'
      } else if (filePath) {
        try {
          buffer = await readFile(filePath)
        } catch (error) {
          throw new HttpError(422, `无法读取文件：${toErrorMessage(error)}`)
        }
        fileName = fileNameInput || basename(filePath).replace(/^\d+-[0-9a-f]+-/, '')
      } else {
        throw new HttpError(422, '缺少 filePath 或 content')
      }
      const extracted = extractInterfaceDocument(buffer, fileName)
      send(res, 200, {
        ok: true,
        fileName: extracted.fileName,
        format: extracted.format,
        text: extracted.text,
        charCount: extracted.text.length,
      })
    },
  }),

  defineRoute({
    method: 'GET',
    pattern: '/tp/api/mock-preview',
    guard: 'read',
    handler: async ({ rc }) => {
      const { res, url } = rc
      const { interfaces } = rc.tables
      const id = (url.searchParams.get('interfaceId') ?? '').trim()
      if (!id) throw new HttpError(422, '缺少 interfaceId 参数')
      const iface = await interfaces.get(id)
      if (!iface) throw new HttpError(404, `接口不存在：${id}`)
      const normalizedPath = iface.path.startsWith('/') ? iface.path : `/${iface.path}`
      const resolved = resolveMockResponse(iface)
      send(res, 200, {
        ok: true,
        interfaceId: iface.id,
        method: iface.method,
        path: normalizedPath,
        mockPath: `/tp/api/mock${normalizedPath}`,
        status: resolved.status,
        custom: resolved.custom,
        delayMs: resolved.delayMs,
        payload: resolved.payload,
      })
    },
  }),

  defineRoute({
    method: 'POST',
    pattern: '/tp/api/interfaces/fetch-url',
    guard: 'write',
    handler: async ({ rc }) => {
      const { req, res, domain, activeProjectId } = rc
      const body = (await readJson(req)) as { url?: unknown }
      const rawUrl = typeof body?.url === 'string' ? body.url.trim() : ''
      if (!rawUrl) throw new HttpError(422, '缺少在线文档地址 url')
      let parsedUrl: URL
      try {
        parsedUrl = new URL(rawUrl)
      } catch {
        throw new HttpError(422, '请输入合法的文档地址，需以 http:// 或 https:// 开头')
      }
      if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') {
        throw new HttpError(422, '仅支持 http:// 或 https:// 协议的在线文档地址')
      }
      const wsSec = await getWorkspaceSecurityConfig(domain, activeProjectId)
      const fetched = await safeFetchText(parsedUrl.toString(), wsSec.allowlist)
      const fileNameFromUrl = (urlStr: string): string => {
        try {
          const u = new URL(urlStr)
          const last = u.pathname.split('/').filter(Boolean).pop() ?? 'remote-spec.json'
          return last.slice(0, 120)
        } catch {
          return 'remote-spec.json'
        }
      }
      try {
        const result = parseInterfaceDocumentText(fetched.text, fileNameFromUrl(fetched.resolvedUrl), null)
        send(res, 200, {
          ok: true,
          resolvedUrl: fetched.resolvedUrl,
          format: detectContractFormat(result.content),
          title: result.parsed.title,
          version: result.parsed.version,
          interfaceCount: result.parsed.interfaces.length,
          content: result.content,
        })
        return
      } catch (firstErr) {
        const looksHtml =
          fetched.contentType.includes('html') || /^\s*(?:<!doctype html|<html)/i.test(fetched.text)
        if (!looksHtml) {
          throw new HttpError(422, `未能解析该在线文档：${toErrorMessage(firstErr)}`)
        }
        const candidates = extractSpecCandidates(fetched.text, fetched.resolvedUrl)
        for (const candidate of candidates) {
          try {
            const sub = await safeFetchText(candidate, wsSec.allowlist)
            const result = parseInterfaceDocumentText(sub.text, fileNameFromUrl(sub.resolvedUrl), null)
            send(res, 200, {
              ok: true,
              resolvedUrl: sub.resolvedUrl,
              sourcePageUrl: fetched.resolvedUrl,
              format: detectContractFormat(result.content),
              title: result.parsed.title,
              version: result.parsed.version,
              interfaceCount: result.parsed.interfaces.length,
              content: result.content,
            })
            return
          } catch {
            /* 继续探测下一候选契约地址 */
          }
        }
        throw new HttpError(
          422,
          '未能从该网页自动探测到可导入的 OpenAPI / Swagger / Postman / YApi 文档，请直接填写 /openapi.json 地址或改用「解析并进入 AI 对话」。',
        )
      }
    },
  }),

  defineRoute({
    method: 'POST',
    pattern: '/tp/api/interfaces/import',
    guard: 'write',
    handler: async ({ rc }) => {
      const { req, res, activeProjectId, domain, tableOf } = rc
      const { interfaces, importRecords } = rc.tables
      const rawBody = (await readJson(req, 2_000_000)) as {
        content?: unknown
        filePath?: unknown
        fileName?: unknown
        mode?: unknown
        sourceId?: unknown
        sourceName?: unknown
        selectedFields?: unknown
      }
      const mode = rawBody.mode === 'preview' ? 'preview' : 'apply'
      const rawFileName =
        typeof rawBody.fileName === 'string' && rawBody.fileName.trim()
          ? basename(rawBody.fileName.trim())
          : typeof rawBody.filePath === 'string' && rawBody.filePath.trim()
            ? basename(rawBody.filePath.trim()).replace(/^\d+-[0-9a-f]+-/, '')
            : ''
      const fileName = rawFileName.slice(0, 200)
      let rawContent = typeof rawBody.content === 'string' ? rawBody.content : ''
      let documentFormat: InterfaceDocFormat | null = null
      if (!rawContent && typeof rawBody.filePath === 'string' && rawBody.filePath.trim()) {
        try {
          const buffer = await readFile(rawBody.filePath.trim())
          const extracted = extractInterfaceDocument(buffer, fileName || basename(rawBody.filePath.trim()))
          rawContent = extracted.text
          documentFormat = extracted.format
        } catch (error) {
          if (error instanceof HttpError) throw error
          throw new HttpError(422, `无法读取文件：${toErrorMessage(error)}`)
        }
      }
      const input = interfaceImport.safeParse({ content: rawContent })
      if (!input.success) throw new HttpError(422, formatZodIssue(input.error.issues))
      let parseResult: { parsed: ReturnType<typeof parseOpenApi>; content: string }
      let parsed: ReturnType<typeof parseOpenApi>
      try {
        parseResult = parseInterfaceDocumentText(input.data.content, fileName, documentFormat)
        parsed = parseResult.parsed
      } catch (error) {
        if (error instanceof HttpError) throw error
        throw new HttpError(422, toErrorMessage(error))
      }
      const definitionHash = createHash('sha256').update(parseResult.content).digest('hex')
      const curlDocument = isCurlCommand(parseResult.content)
      const postmanDocument = !curlDocument && isPostmanCollection(parseResult.content)

      const contractSources = tableOf<ContractSource>('contractsources')
      const snapshotsTable = tableOf<InterfaceContractSnapshot>('interfacecontractsnapshots')
      const sessionsTable = tableOf<ContractImportSession>('contractimportsessions')
      const reqSourceId =
        typeof rawBody.sourceId === 'string' && /^CSRC-\d{3,}$/.test(rawBody.sourceId) ? rawBody.sourceId : undefined
      const existingSource = reqSourceId
        ? await contractSources.get(reqSourceId)
        : (await collect(contractSources)).find(
            (s) => (fileName && s.fileName === fileName) || s.name === (parsed.title || fileName),
          )

      const existing = await collect(interfaces)
      const existingByKey = new Map<string, Interface>(existing.map((item) => [`${item.method} ${item.path}`, item]))
      const allSnaps = await collect(snapshotsTable)
      const snapByApiId = new Map(
        allSnaps.filter((s) => !existingSource || s.sourceId === existingSource.id).map((s) => [s.interfaceId, s]),
      )

      const DIFF_FIELDS = [
        'name',
        'summary',
        'params',
        'body',
        'headers',
        'responseFields',
        'errorCodes',
        'protocolDoc',
      ] as const
      const computeSnapshotFields = (item: Partial<Interface>) => ({
        name: item.name ?? '',
        summary: item.summary ?? '',
        params: item.params ?? [],
        body: item.body ?? '',
        headers: item.headers ?? {},
        responseFields: item.responseFields ?? [],
        errorCodes: item.errorCodes ?? [],
        protocolDoc: item.protocolDoc ?? null,
      })

      const addedPreview: Array<{ key: string; name: string; method: string; path: string }> = []
      const updatedPreview: Array<{
        interfaceId: string
        key: string
        name: string
        changes: Array<{ field: string; before: unknown; after: unknown; conflict: boolean }>
      }> = []
      const incomingKeys = new Set<string>()
      for (const item of parsed.interfaces) {
        const key = `${item.method} ${item.path}`
        incomingKeys.add(key)
        const dup = existingByKey.get(key)
        if (!dup) {
          addedPreview.push({ key, name: item.name, method: item.method, path: item.path })
          continue
        }
        const snap = snapByApiId.get(dup.id)
        let snapFields: Record<string, unknown> | null = null
        if (snap) {
          try {
            snapFields = JSON.parse(snap.fieldsJson) as Record<string, unknown>
          } catch {
            // 历史快照 JSON 损坏时降级为无基准快照，避免阻断导入预览
            snapFields = null
          }
        }
        const incFields = computeSnapshotFields(item as Partial<Interface>) as Record<string, unknown>
        const curFields = computeSnapshotFields(dup) as Record<string, unknown>
        const changes: Array<{ field: string; before: unknown; after: unknown; conflict: boolean }> = []
        for (const field of DIFF_FIELDS) {
          const incStr = JSON.stringify(incFields[field])
          const curStr = JSON.stringify(curFields[field])
          if (incStr === curStr) continue
          const snapStr = snapFields ? JSON.stringify(snapFields[field]) : curStr
          const conflict = Boolean(snapFields && curStr !== snapStr)
          changes.push({ field, before: curFields[field], after: incFields[field], conflict })
        }
        if (changes.length > 0) updatedPreview.push({ interfaceId: dup.id, key, name: dup.name, changes })
      }
      const removedPreview = existingSource
        ? existing
            .filter((i) => existingSource.interfaceIds.includes(i.id) && !incomingKeys.has(`${i.method} ${i.path}`))
            .map((i) => ({ interfaceId: i.id, name: i.name, method: i.method, path: i.path }))
        : []

      const updatedIds = new Set(updatedPreview.map((u) => u.interfaceId))
      const changedIds = new Set<string>([...updatedIds, ...removedPreview.map((r) => r.interfaceId)])
      const affectedCases = (await collect(tableOf<TestCase>('cases')))
        .filter((c) => c.interfaceId && changedIds.has(c.interfaceId))
        .map((c) => ({ id: c.id, title: c.title, interfaceId: c.interfaceId }))
      const affectedScenarios = (await collect(tableOf<Scenario>('scenarios')))
        .filter((s) => s.steps.some((st) => st.interfaceId && changedIds.has(st.interfaceId)))
        .map((s) => ({ id: s.id, name: s.name }))

      if (mode === 'preview') {
        send(res, 200, {
          ok: true,
          mode: 'preview',
          sourceId: existingSource?.id ?? null,
          hash: definitionHash,
          unchanged: Boolean(
            existingSource &&
            existingSource.hash === definitionHash &&
            addedPreview.length === 0 &&
            updatedPreview.length === 0 &&
            removedPreview.length === 0,
          ),
          added: addedPreview,
          updated: updatedPreview,
          removed: removedPreview,
          affectedCases,
          affectedScenarios,
        })
        return
      }

      const selectedFieldSet = Array.isArray(rawBody.selectedFields)
        ? new Set(
            rawBody.selectedFields
              .filter((x): x is { interfaceId?: string; field?: string } => Boolean(x && typeof x === 'object'))
              .map((x) => `${x.interfaceId ?? ''}:${x.field ?? ''}`),
          )
        : null

      const atImport = nowIso()
      const sourceId = existingSource?.id ?? (await nextEntityId(domain, DEFAULT_PROJECT_ID, 'csrc'))
      const seen = new Set(existingByKey.keys())
      const created: Interface[] = []
      const sessionChanges: Array<{ interfaceId: string; field: string; before: unknown; after: unknown }> = []
      const syncedInterfaceIds = new Set<string>(existingSource?.interfaceIds ?? [])
      let enriched = 0
      for (const item of parsed.interfaces) {
        const key = `${item.method} ${item.path}`
        const duplicate = existingByKey.get(key)
        if (duplicate) {
          syncedInterfaceIds.add(duplicate.id)
          const nextDocSource = {
            ...(duplicate.docSource ?? { title: parsed.title || fileName || duplicate.name }),
            sourceId,
            definitionHash,
            lastImportedAt: atImport,
            ...(updatedIds.has(duplicate.id) && (affectedCases.length > 0 || affectedScenarios.length > 0)
              ? { reviewRequired: true }
              : {}),
          }
          if (selectedFieldSet) {
            const previewEntry = updatedPreview.find((u) => u.interfaceId === duplicate.id)
            const next: Record<string, unknown> = { ...duplicate, docSource: nextDocSource, updatedAt: atImport }
            let changed = false
            for (const ch of previewEntry?.changes ?? []) {
              if (!selectedFieldSet.has(`${duplicate.id}:${ch.field}`)) continue
              sessionChanges.push({ interfaceId: duplicate.id, field: ch.field, before: ch.before, after: ch.after })
              next[ch.field] = ch.after
              changed = true
            }
            if (changed || duplicate.docSource?.sourceId !== sourceId) {
              await interfaces.put(duplicate.id, next as Interface)
              if (changed) enriched += 1
            }
          } else {
            // 兼容原有自动补全逻辑（仅在原值为空时写入，不覆盖人工修改）
            const fillParams = duplicate.params.length === 0 && item.params.length > 0
            const fillResponseFields = duplicate.responseFields.length === 0 && item.responseFields.length > 0
            const fillBody = duplicate.body.trim() === '' && (item.body ?? '').trim() !== ''
            const fillHeaders =
              Object.keys(duplicate.headers).length === 0 && Object.keys(item.headers ?? {}).length > 0
            const fillDocSource = duplicate.docSource === null && item.docSource !== undefined
            const fillResponseExamples =
              duplicate.responseExamples.length === 0 && (item.responseExamples ?? []).length > 0
            const fillContentType =
              (duplicate.contentType === undefined || duplicate.contentType === 'application/json') &&
              item.contentType !== undefined &&
              item.contentType !== 'application/json'
            const fillFormData = duplicate.formData.length === 0 && (item.formData ?? []).length > 0
            const fillProtocolDoc = duplicate.protocolDoc == null && Boolean(item.protocolDoc)
            const incomingErrorCodes = item.errorCodes ?? []
            const syncErrorCodes =
              incomingErrorCodes.length > 0 &&
              JSON.stringify(duplicate.errorCodes ?? []) !== JSON.stringify(incomingErrorCodes)
            if (
              fillParams ||
              fillResponseFields ||
              fillBody ||
              fillHeaders ||
              fillDocSource ||
              fillResponseExamples ||
              fillContentType ||
              fillFormData ||
              fillProtocolDoc ||
              syncErrorCodes
            ) {
              const next: Interface = {
                ...duplicate,
                params: fillParams ? item.params : duplicate.params,
                responseFields: fillResponseFields ? item.responseFields : duplicate.responseFields,
                body: fillBody ? (item.body as string) : duplicate.body,
                headers: fillHeaders ? (item.headers as Record<string, string>) : duplicate.headers,
                docSource: fillDocSource
                  ? {
                      title: parsed.title || fileName || duplicate.name,
                      ...(item.docSource ?? {}),
                      sourceId,
                      definitionHash,
                      lastImportedAt: atImport,
                    }
                  : nextDocSource,
                responseExamples: fillResponseExamples
                  ? (item.responseExamples as string[])
                  : duplicate.responseExamples,
                contentType: fillContentType ? (item.contentType as string) : duplicate.contentType,
                formData: fillFormData ? (item.formData as Interface['formData']) : duplicate.formData,
                errorCodes: syncErrorCodes ? incomingErrorCodes : duplicate.errorCodes,
                protocol: fillProtocolDoc ? (item.protocol ?? duplicate.protocol) : duplicate.protocol,
                protocolDoc: fillProtocolDoc ? (item.protocolDoc ?? null) : duplicate.protocolDoc,
                updatedAt: atImport,
              }
              await interfaces.put(next.id, next)
              enriched += 1
            }
          }
          await snapshotsTable.put(`${sourceId}-${duplicate.id}`, {
            id: `${sourceId}-${duplicate.id}`,
            projectId: activeProjectId,
            sourceId,
            interfaceId: duplicate.id,
            method: duplicate.method,
            path: duplicate.path,
            fieldsJson: JSON.stringify(computeSnapshotFields(item as Partial<Interface>)),
            hash: definitionHash,
            updatedAt: atImport,
          })
          continue
        }
        if (seen.has(key)) continue
        seen.add(key)
        const at = nowIso()
        const id = await nextEntityId(domain, DEFAULT_PROJECT_ID, 'api')
        const api: Interface = {
          id,
          projectId: activeProjectId,
          name: item.name,
          method: item.method,
          protocol: item.protocol ?? 'http',
          protocolDoc: item.protocolDoc ?? null,
          path: item.path,
          module: item.module,
          summary: item.summary,
          headers: item.headers ?? {},
          body: item.body ?? '',
          assertions: [],
          extracts: [],
          params: item.params,
          responseFields: item.responseFields,
          docSource: {
            ...(item.docSource ?? { title: parsed.title || fileName || item.name }),
            sourceId,
            definitionHash,
            lastImportedAt: at,
          },
          responseExamples: item.responseExamples ?? [],
          errorCodes: item.errorCodes ?? [],
          contentType: item.contentType ?? 'application/json',
          formData: item.formData ?? [],
          source: 'openapi',
          status: 'draft',
          createdAt: at,
          updatedAt: at,
          createdBy: createdByOf(req),
        }
        await interfaces.put(id, api)
        syncedInterfaceIds.add(id)
        await snapshotsTable.put(`${sourceId}-${id}`, {
          id: `${sourceId}-${id}`,
          projectId: activeProjectId,
          sourceId,
          interfaceId: id,
          method: api.method,
          path: api.path,
          fieldsJson: JSON.stringify(computeSnapshotFields(api)),
          hash: definitionHash,
          updatedAt: at,
        })
        created.push(api)
      }

      await contractSources.put(sourceId, {
        id: sourceId,
        projectId: activeProjectId,
        name:
          (typeof rawBody.sourceName === 'string' && rawBody.sourceName.trim()) || parsed.title || fileName || sourceId,
        kind: 'openapi',
        fileName,
        version: parsed.version ?? '',
        hash: definitionHash,
        lastImportAt: atImport,
        interfaceIds: Array.from(syncedInterfaceIds),
        createdAt: existingSource?.createdAt ?? atImport,
        updatedAt: atImport,
      })

      let sessionId: string | null = null
      if (sessionChanges.length > 0 || created.length > 0) {
        sessionId = await nextEntityId(domain, DEFAULT_PROJECT_ID, 'cimp')
        await sessionsTable.put(sessionId, {
          id: sessionId,
          projectId: activeProjectId,
          sourceId,
          hash: definitionHash,
          changes: sessionChanges,
          rolledBack: false,
          createdAt: atImport,
        })
      }
      // 导入后清理指向已不存在接口的依赖映射，避免删除/重建接口后留下悬空引用。
      let cleanedMappings = 0
      const mappingTable = tableOf<DependencyMappingRecord>('dependencymaps')
      for (const mapping of await collect(mappingTable)) {
        const [source, target] = await Promise.all([
          interfaces.get(mapping.sourceInterfaceId),
          interfaces.get(mapping.targetInterfaceId),
        ])
        if (!source || !target) {
          await mappingTable.delete?.(mapping.id)
          cleanedMappings += 1
        }
      }
      // #120：导入结果落一条记录，供接口管理回看历史；数字与接口返回保持同一口径，不做二次加工。
      const importRecord: ImportRecord = {
        // 毫秒级时间戳会撞号（连续两次导入落在同一毫秒），补两位随机后缀保证唯一。
        id: `IMP-${Date.now().toString(36).toUpperCase()}${randomBytes(2).toString('hex').toUpperCase()}`,
        projectId: activeProjectId,
        title: parsed.title,
        version: parsed.version,
        fileName,
        source: postmanDocument ? 'postman' : 'openapi',
        imported: created.length,
        enriched,
        skippedExisting: parsed.interfaces.length - created.length,
        skipped: parsed.skipped,
        cleanedMappings,
        createdAt: nowIso(),
        createdBy: req.headers['x-tp-session'] ? 'ai' : 'human',
      }
      await importRecords.put(importRecord.id, importRecord)
      send(res, 200, {
        ok: true,
        sourceId,
        sessionId,
        affectedCases,
        affectedScenarios,
        title: parsed.title,
        version: parsed.version,
        imported: created.length,
        enriched,
        skippedExisting: parsed.interfaces.length - created.length,
        skipped: parsed.skipped,
        cleanedMappings,
        items: created,
        record: importRecord,
      })
    },
  }),

  defineRoute({
    method: 'GET',
    pattern: '/tp/api/imports',
    guard: 'read',
    handler: async ({ rc }) => {
      const { res, url } = rc
      const { importRecords } = rc.tables
      // 同一毫秒内连续导入两次时 createdAt 相同，按时间排序无法区分先后；记录本身按写入顺序存储，倒序即为最新在前。
      const all = (await collect(importRecords)).reverse()
      send(res, 200, { ok: true, ...paginateItems(all, url.searchParams, 30, 200) })
    },
  }),

  defineRoute({
    method: 'DELETE',
    pattern: '/tp/api/imports/:id',
    guard: 'human-ui',
    guardLevel: 'L2',
    guardLabel: '删除接口导入记录',
    handler: async ({ rc, params }) => {
      const { res } = rc
      const { importRecords } = rc.tables
      // #123：只删记录，不动已导入接口与产物文件。
      const id = params.id
      const existing = await importRecords.get(id)
      if (!existing) throw new HttpError(404, `导入记录不存在：${id}`)
      await importRecords.delete?.(id)
      send(res, 200, { ok: true, id })
    },
  }),

  defineRoute({
    method: 'POST',
    pattern: '/tp/api/interfaces',
    guard: 'write',
    schema: interfaceCreate,
    handler: async ({ rc, body }) => {
      const { req, res, activeProjectId, domain } = rc
      const { interfaces } = rc.tables
      const at = nowIso()
      const id = await nextEntityId(domain, DEFAULT_PROJECT_ID, 'api')
      const item: Interface = {
        id,
        projectId: activeProjectId,
        name: body.name,
        method: body.method,
        protocol: protocolOfMethod(body.method),
        protocolDoc: null,
        path: body.path,
        module: body.module ?? '默认',
        summary: body.summary ?? '',
        headers: body.headers ?? {},
        body: body.body ?? '',
        assertions: body.assertions ?? [],
        extracts: body.extracts ?? [],
        params: body.params ?? [],
        responseFields: body.responseFields ?? [],
        docSource: body.docSource ?? null,
        responseExamples: body.responseExamples ?? [],
        errorCodes: body.errorCodes ?? [],
        contentType: body.contentType ?? 'application/json',
        formData: body.formData ?? [],
        source: 'manual',
        status: 'draft',
        createdAt: at,
        updatedAt: at,
        createdBy: createdByOf(req),
      }
      await interfaces.put(id, item)
      send(res, 201, { ok: true, item })
    },
  }),

  defineRoute({
    method: 'GET',
    pattern: '/tp/api/interfaces/:id',
    guard: 'read',
    handler: async ({ rc, params }) => {
      const { res } = rc
      const { interfaces } = rc.tables
      const id = params.id
      const item = await interfaces.get(id)
      if (!item) throw new HttpError(404, `接口不存在：${id}`)
      send(res, 200, { ok: true, item })
    },
  }),

  defineRoute({
    method: 'PATCH',
    pattern: '/tp/api/interfaces/:id',
    guard: 'write',
    handler: async ({ rc, params }) => {
      const { req, res } = rc
      const { interfaces } = rc.tables
      const id = params.id
      const existing = await interfaces.get(id)
      if (!existing) throw new HttpError(404, `接口不存在：${id}`)
      const rawBody = (await readJson(req)) as Record<string, unknown>
      assertVersionMatch(existing, rawBody?.expectedVersion ?? rawBody?.version)
      const input = interfacePatch.safeParse(rawBody)
      if (!input.success) throw new HttpError(422, formatZodIssue(input.error.issues))
      const nextMethod = input.data.method ?? existing.method
      const nextProtocol = protocolOfMethod(nextMethod)
      const item: Interface = {
        ...existing,
        ...input.data,
        protocol: nextProtocol,
        protocolDoc: nextProtocol === 'http' ? null : existing.protocolDoc,
        updatedAt: nowIso(),
        version: nextVersion(existing),
      }
      await interfaces.put(id, item)
      send(res, 200, { ok: true, item })
    },
  }),

  defineRoute({
    method: 'DELETE',
    pattern: '/tp/api/interfaces/:id',
    guard: 'human-ui',
    guardLevel: 'L2',
    guardLabel: '删除接口',
    handler: async ({ rc, params }) => {
      const { res, tableOf } = rc
      const { cases, interfaces, scenarios } = rc.tables
      const id = params.id
      const existing = await interfaces.get(id)
      if (!existing) throw new HttpError(404, `接口不存在：${id}`)
      // #124：先查引用再删，避免用例与节点流指向不存在的接口；不做级联删除。
      const referencingCases = (await collect(cases)).filter((item) => item.interfaceId === id)
      if (referencingCases.length > 0) {
        const preview = referencingCases
          .slice(0, 3)
          .map((item) => item.id)
          .join('、')
        throw new HttpError(
          409,
          `该接口还有 ${referencingCases.length} 条用例引用（${preview}${referencingCases.length > 3 ? ' 等' : ''}），请先删除或改绑这些用例，再删除接口。`,
        )
      }
      const referencingScenarios = (await collect(scenarios)).filter((item) =>
        (item.steps ?? []).some((step) => step.interfaceId === id),
      )
      if (referencingScenarios.length > 0) {
        const preview = referencingScenarios
          .slice(0, 3)
          .map((item) => item.id)
          .join('、')
        throw new HttpError(
          409,
          `该接口还被 ${referencingScenarios.length} 个节点流引用（${preview}${referencingScenarios.length > 3 ? ' 等' : ''}），请先调整节点流步骤，再删除接口。`,
        )
      }
      await interfaces.delete?.(id)
      await markDeletedAssetReferences(tableOf, 'interface', id)
      // 清理引用该接口的依赖映射，避免图谱里留下悬空节点。
      const mappings = await collect(tableOf<Record<string, unknown>>('dependencymaps'))
      for (const mapping of mappings) {
        if (
          mapping.sourceInterfaceId === id ||
          mapping.targetInterfaceId === id ||
          mapping.fromInterfaceId === id ||
          mapping.toInterfaceId === id
        ) {
          await tableOf<Record<string, unknown>>('dependencymaps').delete?.(String(mapping.id))
        }
      }
      send(res, 200, { ok: true, id })
    },
  }),

  defineRoute({
    method: 'POST',
    pattern: '/tp/api/interfaces/:id/generate-cases',
    guard: 'write',
    schema: generateCasesRequest,
    handler: async ({ rc, params, body }) => {
      const { res, activeProjectId } = rc
      const { interfaces } = rc.tables
      const { generateCasesForInterface } = rc.services
      const iface = await interfaces.get(params.id)
      if (!iface) throw new HttpError(404, `接口不存在：${params.id}`)
      const result = await generateCasesForInterface(iface, body, activeProjectId)
      send(res, 201, { ok: true, ...result })
    },
  }),

  defineRoute({
    method: 'POST',
    pattern: '/tp/api/interfaces/:id/generate-and-run',
    guard: 'write',
    schema: generateAndRunRequest,
    handler: async ({ rc, params, body }) => {
      const { res, activeProjectId, domain, store } = rc
      const { interfaces, environments } = rc.tables
      const { resolveEnvironment, generateCasesForInterface, executeScenarioAndRecord } = rc.services
      const interfaceId = params.id
      const iface = await interfaces.get(interfaceId)
      if (!iface) throw new HttpError(404, `接口不存在：${interfaceId}`)
      const rawEnv = await environments.get(body.environmentId)
      if (!rawEnv) throw new HttpError(404, `环境不存在：${body.environmentId}`)
      if (!domain) throw new HttpError(503, '测试资产存储尚未就绪，请稍后重试')
      const env = await resolveEnvironment(rawEnv)
      const generated = await generateCasesForInterface(
        iface,
        {
          count: body.count,
          focus: body.focus,
          caseSpecId: body.caseSpecId,
        },
        activeProjectId,
      )
      const scenarioTable = store.table<Scenario>('scenarios')
      const scenarioId = await nextEntityId(domain, DEFAULT_PROJECT_ID, 'scenario')
      const at = nowIso()
      const scenario: Scenario = {
        id: scenarioId,
        projectId: activeProjectId,
        name: `接口场景：${iface.name}`,
        description: `由「生成并运行」根据接口 ${iface.id} 自动创建，可继续编排为多步业务流程。`,
        fixtureId: null,
        steps: [
          {
            nodeId: 'N1',
            name: `调用 ${iface.method} ${iface.path}`,
            kind: 'request',
            interfaceId: iface.id,
            waitMs: 0,
            body: null,
            assertions: iface.assertions,
            extracts: iface.extracts,
          },
        ],
        status: 'draft',
        createdAt: at,
        updatedAt: at,
        createdBy: 'ai',
      }
      await scenarioTable.put(scenarioId, scenario)
      const { run, result } = await executeScenarioAndRecord(
        scenario,
        env,
        {
          variables: body.variables,
          timeoutMs: body.timeoutMs,
        },
        activeProjectId,
      )
      send(res, 201, {
        ok: true,
        ...generated,
        scenario,
        run,
        result,
      })
    },
  }),

  defineRoute({
    method: 'GET',
    pattern: '/tp/api/dependencies',
    guard: 'read',
    handler: async ({ rc }) => {
      const { res, tableOf } = rc
      const { interfaces } = rc.tables
      const all = await collect(interfaces)
      const manual = await collect(tableOf<DependencyMappingRecord>('dependencymaps'))
      const graph = buildDependencyGraph(all, nowIso(), manual)
      send(res, 200, { ok: true, ...graph })
    },
  }),

  defineRoute({
    method: 'POST',
    pattern: '/tp/api/dependencies/drafts',
    guard: 'write',
    schema: dependencyDraftRequest,
    handler: async ({ rc, body }) => {
      const { req, res, tableOf } = rc
      const table = tableOf<DependencyMappingRecord>('dependencymaps')
      const all = await collect(rc.tables.interfaces)
      const stored = await collect(table)
      const graph = buildDependencyGraph(all, nowIso(), stored)
      const byId = new Map(all.map((api) => [api.id, api]))
      const existingTargets = new Set(
        graph.mappings.map(
          (item) => `${item.targetInterfaceId}|${item.targetIn}|${item.targetParam.trim().toLowerCase()}`,
        ),
      )
      const created: DependencyMappingRecord[] = []
      const skipped: Array<{ index: number; reason: string; sourceInterfaceId: string; targetInterfaceId: string }> = []
      const operator = createdByOf(req)
      for (let index = 0; index < body.items.length; index += 1) {
        const item = body.items[index]
        const source = byId.get(item.sourceInterfaceId)
        const target = byId.get(item.targetInterfaceId)
        if (!source || !target) {
          skipped.push({
            index,
            reason: source ? `目标接口不存在：${item.targetInterfaceId}` : `源接口不存在：${item.sourceInterfaceId}`,
            sourceInterfaceId: item.sourceInterfaceId,
            targetInterfaceId: item.targetInterfaceId,
          })
          continue
        }
        const wantedSourceLeaf = leafName(item.sourceField)
        const sourceField = source.responseFields.find((field) => leafName(field) === wantedSourceLeaf)
        if (!sourceField) {
          skipped.push({
            index,
            reason: `源响应字段不存在：${item.sourceField}`,
            sourceInterfaceId: item.sourceInterfaceId,
            targetInterfaceId: item.targetInterfaceId,
          })
          continue
        }
        const targetParam = dependencyTargetParamsOf(target).find(
          (param) =>
            param.in === item.targetIn && param.name.trim().toLowerCase() === item.targetParam.trim().toLowerCase(),
        )
        if (!targetParam) {
          skipped.push({
            index,
            reason: `目标请求参数不存在：${item.targetIn} ${item.targetParam}`,
            sourceInterfaceId: item.sourceInterfaceId,
            targetInterfaceId: item.targetInterfaceId,
          })
          continue
        }
        const targetKey = `${target.id}|${targetParam.in}|${targetParam.name.trim().toLowerCase()}`
        if (existingTargets.has(targetKey)) {
          skipped.push({
            index,
            reason: '目标参数已存在推断、手工或草稿映射',
            sourceInterfaceId: item.sourceInterfaceId,
            targetInterfaceId: item.targetInterfaceId,
          })
          continue
        }
        const at = nowIso()
        const record: DependencyMappingRecord = {
          id: `MAP-${randomUUID().replace(/-/g, '').slice(0, 8).toUpperCase()}`,
          sourceInterfaceId: source.id,
          sourceField,
          targetInterfaceId: target.id,
          targetParam: targetParam.name,
          targetIn: targetParam.in,
          status: 'draft',
          origin: operator === 'ai' ? 'ai' : 'manual',
          basis: item.basis,
          confidence: item.confidence,
          note: item.note ?? '',
          meta: { createdAt: at, updatedAt: at, createdBy: operator },
        }
        await table.put(record.id, record)
        existingTargets.add(targetKey)
        created.push(record)
      }
      send(res, 201, { ok: true, created: created.length, items: created, skipped })
    },
  }),

  defineRoute({
    method: 'POST',
    pattern: '/tp/api/dependencies/parse',
    guard: 'write',
    handler: async ({ rc }) => {
      const { req, res, tableOf } = rc
      const table = tableOf<DependencyMappingRecord>('dependencymaps')
      const all = await collect(rc.tables.interfaces)
      const stored = await collect(table)
      const graph = buildDependencyGraph(all, nowIso(), stored)
      const proposals = proposeDependencyDrafts(all, graph.mappings)
      const created: DependencyMappingRecord[] = []
      const operator = createdByOf(req)
      for (const proposal of proposals) {
        const at = nowIso()
        const record: DependencyMappingRecord = {
          id: `MAP-${randomUUID().replace(/-/g, '').slice(0, 8).toUpperCase()}`,
          ...proposal,
          status: 'draft',
          origin: 'parse',
          note: proposal.note ?? '',
          meta: { createdAt: at, updatedAt: at, createdBy: operator },
        }
        await table.put(record.id, record)
        created.push(record)
      }
      send(res, 201, { ok: true, proposals: proposals.length, created: created.length, items: created })
    },
  }),

  defineRoute({
    method: 'POST',
    pattern: '/tp/api/dependencies/drafts/:id/confirm',
    guard: 'human-ui',
    guardLevel: 'L2',
    guardLabel: '确认依赖映射草稿',
    handler: async ({ rc, params }) => {
      const { res, tableOf } = rc
      const id = params.id
      if (!/^MAP-[A-Z0-9]{4,16}$/.test(id)) throw new HttpError(404, `映射不存在：${id}`)
      const table = tableOf<DependencyMappingRecord>('dependencymaps')
      const existing = await table.get(id)
      if (!existing) throw new HttpError(404, `映射不存在：${id}`)
      if (existing.status !== 'draft') throw new HttpError(409, '仅草稿状态的映射可以确认')
      const at = nowIso()
      const updated: DependencyMappingRecord = {
        ...existing,
        status: 'confirmed',
        meta: { ...existing.meta, updatedAt: at },
      }
      await table.put(id, updated)
      send(res, 200, { ok: true, item: updated })
    },
  }),

  defineRoute({
    method: 'POST',
    pattern: '/tp/api/dependencies/mappings',
    guard: 'write',
    schema: dependencyMappingCreate,
    handler: async ({ rc, body }) => {
      const { req, res, tableOf } = rc
      const { interfaces } = rc.tables
      const source = await interfaces.get(body.sourceInterfaceId)
      if (!source) throw new HttpError(404, `接口不存在：${body.sourceInterfaceId}`)
      const target = await interfaces.get(body.targetInterfaceId)
      if (!target) throw new HttpError(404, `接口不存在：${body.targetInterfaceId}`)
      const table = tableOf<DependencyMappingRecord>('dependencymaps')
      const exists = (await collect(table)).some(
        (item) =>
          item.targetInterfaceId === body.targetInterfaceId &&
          item.targetParam === body.targetParam &&
          item.sourceInterfaceId === body.sourceInterfaceId,
      )
      if (exists) throw new HttpError(409, '该映射已存在')
      const at = nowIso()
      const record: DependencyMappingRecord = {
        id: `MAP-${randomUUID().replace(/-/g, '').slice(0, 8).toUpperCase()}`,
        sourceInterfaceId: body.sourceInterfaceId,
        sourceField: body.sourceField,
        targetInterfaceId: body.targetInterfaceId,
        targetParam: body.targetParam,
        targetIn: body.targetIn ?? 'body',
        status: 'confirmed',
        origin: 'manual',
        note: body.note ?? '',
        meta: { createdAt: at, updatedAt: at, createdBy: createdByOf(req) },
      }
      await table.put(record.id, record)
      send(res, 201, { ok: true, item: record })
    },
  }),

  defineRoute({
    method: 'DELETE',
    pattern: '/tp/api/dependencies/mappings/:id',
    guard: 'human-ui',
    guardLevel: 'L2',
    guardLabel: '丢弃或删除依赖映射',
    handler: async ({ rc, params }) => {
      const { res, tableOf } = rc
      const id = params.id
      if (!/^MAP-[A-Z0-9]{4,16}$/.test(id)) {
        throw new HttpError(404, `接口不存在：${rc.path}`)
      }
      const table = tableOf<DependencyMappingRecord>('dependencymaps')
      const existing = await table.get(id)
      if (!existing) throw new HttpError(404, `映射不存在：${id}`)
      await table.delete?.(id)
      send(res, 200, { ok: true })
    },
  }),

  /* ---------- v1.8：批量状态流转与 newman 报告导入 ---------- */

  defineRoute({
    method: 'POST',
    pattern: '/tp/api/newman/import',
    guard: 'write',
    schema: newmanImportRequest,
    handler: async ({ rc, body }) => {
      const { res, activeProjectId, domain, tableOf } = rc
      let parsed
      try {
        parsed = parseNewmanReport(body.content)
      } catch (error) {
        throw new HttpError(422, error instanceof Error ? error.message : 'newman 报告解析失败')
      }
      const runTable = tableOf<Run>('runs')
      const imported: string[] = []
      for (const item of parsed.runs) {
        const id = await nextEntityId(domain, DEFAULT_PROJECT_ID, 'run')
        const at = nowIso()
        const run: Run = {
          id,
          projectId: activeProjectId,
          kind: 'debug',
          artifactsDir: null,
          interfaceId: null,
          environmentId: null,
          dataRow: null,
          request: {
            method: ((['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'] as const).includes(
              item.method as never,
            )
              ? item.method
              : 'GET') as Run['request']['method'],
            url: item.url,
            headers: {},
            body: null,
          },
          response: {
            status: item.statusCode,
            ms: item.responseTime ?? 0,
            bodyPreview: '',
          },
          assertions: item.assertions,
          extracted: {},
          steps: [],
          artifacts: [],
          defectId: null,
          analysis: null,
          status: item.status,
          error: item.error,
          startedAt: at,
          finishedAt: at,
          createdAt: at,
          updatedAt: at,
          createdBy: 'human',
        }
        await runTable.put(id, run)
        imported.push(id)
      }
      send(res, 200, { ok: true, imported: imported.length, skipped: parsed.skipped, runs: imported })
    },
  }),
])

const protocolOfMethod = (method: string): 'http' | 'websocket' | 'mqtt' =>
  method === 'WS' ? 'websocket' : method === 'PUBLISH' || method === 'SUBSCRIBE' ? 'mqtt' : 'http'

export async function handleApiInterfaceRoutes(rc: RouteContext): Promise<boolean> {
  return dispatchApiInterfaceRoutes(rc)
}
