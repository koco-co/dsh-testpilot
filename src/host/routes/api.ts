/** Host 路由模块：api */

import {
  newmanImportRequest,
  dependencyMappingCreate,
  environmentCreate,
  environmentPatch,
  executeRequest,
  dataDrivenRequest,
  generateCasesRequest,
  generateAndRunRequest,
  interfaceCreate,
  interfaceImport,
  interfacePatch,
  scenarioCreate,
  scenarioExecuteRequest,
  environmentImportRequest,
  rotateSecretRequest,
  scenarioPatch,
  type DependencyMappingRecord,
  type ImportRecord,
  type Environment,
  type Interface,
  type Run,
  type Scenario,
  type BatchRun,
} from '../../shared/entities.js'
import { DEFAULT_PROJECT_ID, HttpError, assertVersionMatch, checkTargetUrlStrict, createdByOf, formatZodIssue, getWorkspaceSecurityConfig, nextVersion, nowIso, optionalPaginateItems, paginateItems, readJson, send, sortItems } from "../core/http.js"
import { markDeletedAssetReferences } from "../core/references.js"
import { resolveMockResponse } from "../mock.js"
import { runScenarioScript } from "../scenario.js"
import { collect, nextEntityId } from "../core/storage.js"
import type { RouteContext } from "../core/route-context.js"
import { createHash, randomBytes, randomUUID } from "node:crypto"
import { mkdir, readFile, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { basename, join } from "node:path"
import { buildDependencyGraph } from "../dependency.js"
import { describeHostError } from "../errors.js"
import { parseNewmanReport } from "../newman.js"
import { parseOpenApi } from "../openapi.js"
import { isPostmanCollection, parsePostmanCollection } from "../postman.js"
import { parseCurlImport } from "../curl.js"
import { isCurlCommand } from "../../shared/curl.js"
import { redactExtracted, redactRunSteps, redactText } from "../redact.js"
import { executeScenario } from "../scenario.js"
import { artifactsRoot, prepareArtifactDir, writeRunLog } from "../web.js"
import { normalizeScenarioSteps } from "../core/storage.js"
import { emitRunEvent } from "../core/run-events.js"
import { consumeOneTimeCredential } from "../core/credentials.js"
import { recomputeCasesForRun } from "../core/traceability.js"
import { RUN_WORKER_ID, putRunIfNotTerminal, startRunHeartbeat } from "../core/run-lifecycle.js"
import { toErrorMessage } from '../../shared/utils.js'

export async function handleApiRoutes(rc: RouteContext): Promise<boolean> {
  const { req, res, url, path, method, activeProjectId, domain, store, ctx, activeRuns, maxActiveRuns: MAX_ACTIVE_RUNS, idMatch, tableOf } = rc
  const {
    cases, interfaces, environments,
    scenarios, runs, fixtures, importRecords, smoke,
  } = rc.tables
  const {
    credentialName, describeEnvironment, resolveEnvironment, formatLlmFailure, generateCasesForInterface, generateCasesForScenario,
    scenarioWithFixture, createDbAssertRunner, executeScenarioAndRecord, runInterfaceAttempt, writeAudit,
    resolveArtifactPaths, recordGenerated,
  } = rc.services

  if (method === 'POST' && path === '/tp/api/environments/import') {
    const input = environmentImportRequest.safeParse(await readJson(req))
    if (!input.success) throw new HttpError(422, formatZodIssue(input.error.issues))
    const credentials = ctx.credentials
    if (!credentials) throw new HttpError(503, '当前宿主未提供凭据服务，无法保存密钥环境变量')
    const env = await tableOf<Environment>('environments').get(input.data.environmentId)
    if (!env) throw new HttpError(404, `环境不存在：${input.data.environmentId}`)
    const variables = [...env.variables]
    for (const item of input.data.variables) {
      if (item.secret) {
        await credentials.set(credentialName(env.id, item.key), item.value)
        const existing = variables.find((v) => v.key === item.key)
        if (existing) {
          existing.secret = true
          existing.value = ''
        } else {
          variables.push({ key: item.key, value: '', secret: true })
        }
      } else {
        const existing = variables.find((v) => v.key === item.key)
        if (existing) {
          existing.value = item.value
          existing.secret = false
        } else {
          variables.push({ key: item.key, value: item.value, secret: false })
        }
      }
    }
    const updated: Environment = { ...env, variables, updatedAt: nowIso() }
    await tableOf<Environment>('environments').put(env.id, updated)
    await writeAudit('env.import', env.id, `导入变量 ${input.data.variables.length} 个`)
    send(res, 200, { ok: true, item: await describeEnvironment(updated) })
    return true
  }

  const rotateMatch = /^\/tp\/api\/environments\/([^/]+)\/rotate-secret$/.exec(path)
  if (method === 'POST' && rotateMatch) {
    const id = decodeURIComponent(rotateMatch[1] as string)
    const credentials = ctx.credentials
    if (!credentials) throw new HttpError(503, '当前宿主未提供凭据服务，无法轮换密钥')
    const input = rotateSecretRequest.safeParse(await readJson(req))
    if (!input.success) throw new HttpError(422, formatZodIssue(input.error.issues))
    const env = await tableOf<Environment>('environments').get(id)
    if (!env) throw new HttpError(404, `环境不存在：${id}`)
    const variable = env.variables.find((item) => item.key === input.data.key)
    if (!variable || !variable.secret) throw new HttpError(422, `环境变量 ${input.data.key} 不是密钥变量`)
    await credentials.set(credentialName(env.id, variable.key), input.data.value)
    await writeAudit('env.rotate_secret', env.id, `轮换密钥变量 ${variable.key}`)
    send(res, 200, { ok: true, key: variable.key })
    return true
  }

  if (method === 'POST' && path === '/tp/api/ai/chat') {
    if (!ctx.llm || !ctx.agentDefaultModel) {
      throw new HttpError(503, '当前宿主未提供 llm/agentDefaultModel 服务，无法执行 AI 对话')
    }
    const selection = ctx.agentDefaultModel.currentSelection()
    if (!selection) throw new HttpError(503, '未配置默认模型，请在宿主设置中选择模型后再试')
    const body = (await readJson(req)) as { prompt?: unknown; context?: unknown }
    const prompt = typeof body.prompt === 'string' ? body.prompt.trim() : ''
    if (!prompt) throw new HttpError(422, '请输入问题')
    if (prompt.length > 4000) throw new HttpError(422, '问题不能超过 4000 字符')
    const context = typeof body.context === 'string' ? body.context.slice(0, 4000) : ''
    const system = [
      '你是 TestPilot 测试平台的内嵌助手，面向软件测试工程师。',
      '只依据用户提供的问题与上下文回答；需要事实时先说明不知道，不要编造接口字段、编号或执行结果。',
      '回答用中文，简洁、可执行；涉及写操作时提示用户到对应页面操作（本助手不直接改数据）。',
    ].join('\n')
    const messages = [{ role: 'user' as const, content: [{ type: 'text' as const, text: context ? `上下文：\n${context}\n\n问题：\n${prompt}` : prompt }] }]
    let text = ''
    let failure: string | null = null
    const sessionId = `tp-${randomUUID()}`
    try {
      for await (const chunk of ctx.llm.stream({ ...selection, system, messages, temperature: 0.3, sessionId })) {
        if (chunk.type === 'text-delta') text += chunk.text
        if (chunk.type === 'finish') {
          const reason = chunk.reason as { kind?: string; failure?: { message?: string } } | undefined
          if (reason && reason.kind !== 'stop' && reason.kind !== 'tool-calls') {
            const raw = reason.failure?.message ?? reason.kind ?? '未知原因'
            console.warn('[dsh-testpilot] ai chat finish failure:', redactText(raw) ?? raw)
            failure = formatLlmFailure(raw)
          }
        }
      }
    } catch (error) {
      const raw = toErrorMessage(error)
      console.warn('[dsh-testpilot] ai chat stream error:', redactText(raw) ?? raw)
      throw new HttpError(502, formatLlmFailure(raw))
    }
    if (failure) throw new HttpError(502, failure)
    send(res, 200, { ok: true, text, model: `${selection.provider}/${selection.model}` })
    return true
  }

  /* ---------- M2：接口 ---------- */

  if (method === 'GET' && path === '/tp/api/interfaces') {
    const moduleFilter = url.searchParams.get('module')
    const statusFilter = url.searchParams.get('status')
    const methodFilter = url.searchParams.get('method')
    const q = url.searchParams.get('q')?.trim().toLowerCase() ?? ''
    const filtered = sortItems(
      (await collect(interfaces))
        .filter((item) => (!moduleFilter || item.module === moduleFilter) && (!statusFilter || item.status === statusFilter))
        .filter((item) => !methodFilter || item.method === methodFilter)
        .filter((item) => !q || item.id.toLowerCase().includes(q) || item.name.toLowerCase().includes(q) || item.path.toLowerCase().includes(q)),
      url.searchParams,
      ['id', 'name', 'method', 'path', 'module', 'status', 'updatedAt'],
      'updatedAt',
      'desc',
    )
    const paged = paginateItems(filtered, url.searchParams, 200, 500)
    send(res, 200, { ok: true, ...paged })
    return true
  }

  if (method === 'POST' && path === '/tp/api/uploads') {
    const body = (await readJson(req, 12_000_000)) as {
      fileName?: unknown
      content?: unknown
      encoding?: unknown
    }
    const rawName = typeof body.fileName === 'string' ? body.fileName.trim() : ''
    if (!rawName) throw new HttpError(422, '缺少文件名 fileName')
    if (typeof body.content !== 'string') throw new HttpError(422, '缺少文件内容 content')
    const encoding = body.encoding === 'base64' ? 'base64' : 'utf8'
    const safeName = basename(rawName).replace(/[^a-zA-Z0-9._\-\u4e00-\u9fa5]/g, '_').slice(0, 120) || 'document.txt'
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
    return true
  }

  if (method === 'GET' && path === '/tp/api/mock-preview') {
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
    return true
  }

  if (method === 'POST' && path === '/tp/api/interfaces/import') {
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
    let rawContent = typeof rawBody.content === 'string' ? rawBody.content : ''
    if (!rawContent && typeof rawBody.filePath === 'string' && rawBody.filePath.trim()) {
      try {
        rawContent = await readFile(rawBody.filePath.trim(), 'utf8')
      } catch (error) {
        throw new HttpError(422, `无法读取文件：${toErrorMessage(error)}`)
      }
    }
    const input = interfaceImport.safeParse({ content: rawContent })
    if (!input.success) throw new HttpError(422, formatZodIssue(input.error.issues))
    const definitionHash = createHash('sha256').update(input.data.content).digest('hex')
    const rawFileName =
      typeof rawBody.fileName === 'string' && rawBody.fileName.trim()
        ? basename(rawBody.fileName.trim())
        : typeof rawBody.filePath === 'string' && rawBody.filePath.trim()
          ? basename(rawBody.filePath.trim()).replace(/^\d+-[0-9a-f]+-/, '')
          : ''
    const fileName = rawFileName.slice(0, 200)
    const curlDocument = isCurlCommand(input.data.content)
    const postmanDocument = !curlDocument && isPostmanCollection(input.data.content)
    let parsed: ReturnType<typeof parseOpenApi>
    try {
      parsed = curlDocument
        ? parseCurlImport(input.data.content, { fileName })
        : postmanDocument
          ? parsePostmanCollection(input.data.content, { fileName })
          : parseOpenApi(input.data.content, { fileName })
    } catch (error) {
      throw new HttpError(422, toErrorMessage(error))
    }

    const contractSources = tableOf<import('../../shared/entities.js').ContractSource>('contractsources')
    const snapshotsTable = tableOf<import('../../shared/entities.js').InterfaceContractSnapshot>('interfacecontractsnapshots')
    const sessionsTable = tableOf<import('../../shared/entities.js').ContractImportSession>('contractimportsessions')
    const reqSourceId = typeof rawBody.sourceId === 'string' && /^CSRC-\d{3,}$/.test(rawBody.sourceId) ? rawBody.sourceId : undefined
    const existingSource = reqSourceId
      ? await contractSources.get(reqSourceId)
      : (await collect(contractSources)).find((s) => (fileName && s.fileName === fileName) || s.name === (parsed.title || fileName))

    const existing = await collect(interfaces)
    const existingByKey = new Map<string, Interface>(existing.map((item) => [`${item.method} ${item.path}`, item]))
    const allSnaps = await collect(snapshotsTable)
    const snapByApiId = new Map(allSnaps.filter((s) => !existingSource || s.sourceId === existingSource.id).map((s) => [s.interfaceId, s]))

    const DIFF_FIELDS = ['name', 'summary', 'params', 'body', 'headers', 'responseFields', 'errorCodes'] as const
    const computeSnapshotFields = (item: Partial<Interface>) => ({
      name: item.name ?? '',
      summary: item.summary ?? '',
      params: item.params ?? [],
      body: item.body ?? '',
      headers: item.headers ?? {},
      responseFields: item.responseFields ?? [],
      errorCodes: item.errorCodes ?? [],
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
    const affectedCases = (await collect(tableOf<import('../../shared/entities.js').TestCase>('cases')))
      .filter((c) => c.interfaceId && changedIds.has(c.interfaceId))
      .map((c) => ({ id: c.id, title: c.title, interfaceId: c.interfaceId }))
    const affectedScenarios = (await collect(tableOf<import('../../shared/entities.js').Scenario>('scenarios')))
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
      return true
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
          ...(updatedIds.has(duplicate.id) && (affectedCases.length > 0 || affectedScenarios.length > 0) ? { reviewRequired: true } : {}),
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
          const fillHeaders = Object.keys(duplicate.headers).length === 0 && Object.keys(item.headers ?? {}).length > 0
          const fillDocSource = duplicate.docSource === null && item.docSource !== undefined
          const fillResponseExamples =
            duplicate.responseExamples.length === 0 && (item.responseExamples ?? []).length > 0
          const fillContentType =
            (duplicate.contentType === undefined || duplicate.contentType === 'application/json') &&
            item.contentType !== undefined &&
            item.contentType !== 'application/json'
          const fillFormData = duplicate.formData.length === 0 && (item.formData ?? []).length > 0
          const incomingErrorCodes = item.errorCodes ?? []
          const syncErrorCodes =
            incomingErrorCodes.length > 0 && JSON.stringify(duplicate.errorCodes ?? []) !== JSON.stringify(incomingErrorCodes)
          if (fillParams || fillResponseFields || fillBody || fillHeaders || fillDocSource || fillResponseExamples || fillContentType || fillFormData || syncErrorCodes) {
            const next: Interface = {
              ...duplicate,
              params: fillParams ? item.params : duplicate.params,
              responseFields: fillResponseFields ? item.responseFields : duplicate.responseFields,
              body: fillBody ? (item.body as string) : duplicate.body,
              headers: fillHeaders ? (item.headers as Record<string, string>) : duplicate.headers,
              docSource: fillDocSource ? ({ title: parsed.title || fileName || duplicate.name, ...(item.docSource ?? {}), sourceId, definitionHash, lastImportedAt: atImport }) : nextDocSource,
              responseExamples: fillResponseExamples
                ? (item.responseExamples as string[])
                : duplicate.responseExamples,
              contentType: fillContentType ? (item.contentType as string) : duplicate.contentType,
              formData: fillFormData ? (item.formData as Interface['formData']) : duplicate.formData,
              errorCodes: syncErrorCodes ? incomingErrorCodes : duplicate.errorCodes,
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
        path: item.path,
        module: item.module,
        summary: item.summary,
        headers: item.headers ?? {},
        body: item.body ?? '',
        assertions: [],
        extracts: [],
        params: item.params,
        responseFields: item.responseFields,
        docSource: { ...(item.docSource ?? { title: parsed.title || fileName || item.name }), sourceId, definitionHash, lastImportedAt: at },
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
      name: (typeof rawBody.sourceName === 'string' && rawBody.sourceName.trim()) || parsed.title || fileName || sourceId,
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
    return true
  }

  if (method === 'GET' && path === '/tp/api/imports') {
    // 同一毫秒内连续导入两次时 createdAt 相同，按时间排序无法区分先后；记录本身按写入顺序存储，倒序即为最新在前。
    const all = (await collect(importRecords)).reverse()
    send(res, 200, { ok: true, ...paginateItems(all, url.searchParams, 30, 200) })
    return true
  }

  if (method === 'DELETE' && idMatch('/tp/api/imports')) {
    // #123：只删记录，不动已导入接口与产物文件。
    const id = idMatch('/tp/api/imports') as string
    const existing = await importRecords.get(id)
    if (!existing) throw new HttpError(404, `导入记录不存在：${id}`)
    await importRecords.delete?.(id)
    send(res, 200, { ok: true, id })
    return true
  }

  if (method === 'POST' && path === '/tp/api/interfaces') {
    const input = interfaceCreate.safeParse(await readJson(req))
    if (!input.success) throw new HttpError(422, formatZodIssue(input.error.issues))
    const at = nowIso()
    const id = await nextEntityId(domain, DEFAULT_PROJECT_ID, 'api')
    const item: Interface = {
      id,
      projectId: activeProjectId,
      name: input.data.name,
      method: input.data.method,
      path: input.data.path,
      module: input.data.module ?? '默认',
      summary: input.data.summary ?? '',
      headers: input.data.headers ?? {},
      body: input.data.body ?? '',
      assertions: input.data.assertions ?? [],
      extracts: input.data.extracts ?? [],
      params: input.data.params ?? [],
      responseFields: input.data.responseFields ?? [],
      docSource: input.data.docSource ?? null,
      responseExamples: input.data.responseExamples ?? [],
      errorCodes: input.data.errorCodes ?? [],
      contentType: input.data.contentType ?? 'application/json',
      formData: input.data.formData ?? [],
      source: 'manual',
      status: 'draft',
      createdAt: at,
      updatedAt: at,
      createdBy: createdByOf(req),
    }
    await interfaces.put(id, item)
    send(res, 201, { ok: true, item })
    return true
  }

  if (method === 'GET' && idMatch('/tp/api/interfaces')) {
    const id = idMatch('/tp/api/interfaces') as string
    const item = await interfaces.get(id)
    if (!item) throw new HttpError(404, `接口不存在：${id}`)
    send(res, 200, { ok: true, item })
    return true
  }

  if (method === 'PATCH' && idMatch('/tp/api/interfaces')) {
    const id = idMatch('/tp/api/interfaces') as string
    const existing = await interfaces.get(id)
    if (!existing) throw new HttpError(404, `接口不存在：${id}`)
    const rawBody = (await readJson(req)) as Record<string, unknown>
    assertVersionMatch(existing, rawBody?.expectedVersion ?? rawBody?.version)
    const input = interfacePatch.safeParse(rawBody)
    if (!input.success) throw new HttpError(422, formatZodIssue(input.error.issues))
    const item: Interface = { ...existing, ...input.data, updatedAt: nowIso(), version: nextVersion(existing) }
    await interfaces.put(id, item)
    send(res, 200, { ok: true, item })
    return true
  }

  if (method === 'DELETE' && idMatch('/tp/api/interfaces')) {
    const id = idMatch('/tp/api/interfaces') as string
    const existing = await interfaces.get(id)
    if (!existing) throw new HttpError(404, `接口不存在：${id}`)
    // #124：先查引用再删，避免用例与节点流指向不存在的接口；不做级联删除。
    const referencingCases = (await collect(cases)).filter((item) => item.interfaceId === id)
    if (referencingCases.length > 0) {
      const preview = referencingCases.slice(0, 3).map((item) => item.id).join('、')
      throw new HttpError(
        409,
        `该接口还有 ${referencingCases.length} 条用例引用（${preview}${referencingCases.length > 3 ? ' 等' : ''}），请先删除或改绑这些用例，再删除接口。`,
      )
    }
    const referencingScenarios = (await collect(scenarios)).filter((item) =>
      (item.steps ?? []).some((step) => step.interfaceId === id),
    )
    if (referencingScenarios.length > 0) {
      const preview = referencingScenarios.slice(0, 3).map((item) => item.id).join('、')
      throw new HttpError(
        409,
        `该接口还被 ${referencingScenarios.length} 个节点流引用（${preview}${referencingScenarios.length > 3 ? ' 等' : ''}），请先调整节点流步骤，再删除接口。`,
      )
    }
    await interfaces.delete?.(id)
    await markDeletedAssetReferences(tableOf, 'interface', id)
    // 清理引用该接口的依赖映射，避免图谱里留下悬空节点。
    const mappings = await collect(tableOf<Record<string, any>>('dependencymaps'))
    for (const mapping of mappings) {
      if (mapping.fromInterfaceId === id || mapping.toInterfaceId === id) {
        await tableOf<Record<string, any>>('dependencymaps').delete?.(String(mapping.id))
      }
    }
    send(res, 200, { ok: true, id })
    return true
  }

  const generateMatch = /^\/tp\/api\/interfaces\/([^/]+)\/generate-cases$/.exec(path)
  if (method === 'POST' && generateMatch) {
    const iface = await interfaces.get(decodeURIComponent(generateMatch[1] as string))
    if (!iface) throw new HttpError(404, `接口不存在：${generateMatch[1]}`)
    const input = generateCasesRequest.safeParse(await readJson(req))
    if (!input.success) throw new HttpError(422, formatZodIssue(input.error.issues))
    const result = await generateCasesForInterface(iface, input.data, activeProjectId)
    send(res, 201, { ok: true, ...result })
    return true
  }

  if (method === 'POST' && /^\/tp\/api\/interfaces\/([^/]+)\/generate-and-run$/.test(path)) {
    const match = /^\/tp\/api\/interfaces\/([^/]+)\/generate-and-run$/.exec(path) as RegExpExecArray
    const interfaceId = decodeURIComponent(match[1])
    const iface = await interfaces.get(interfaceId)
    if (!iface) throw new HttpError(404, `接口不存在：${interfaceId}`)
    const input = generateAndRunRequest.safeParse(await readJson(req))
    if (!input.success) throw new HttpError(422, formatZodIssue(input.error.issues))
    const rawEnv = await environments.get(input.data.environmentId)
    if (!rawEnv) throw new HttpError(404, `环境不存在：${input.data.environmentId}`)
    if (!domain) throw new HttpError(503, '测试资产存储尚未就绪，请稍后重试')
    const env = await resolveEnvironment(rawEnv)
    const generated = await generateCasesForInterface(iface, {
      count: input.data.count,
      focus: input.data.focus,
      caseSpecId: input.data.caseSpecId,
    }, activeProjectId)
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
    const { run, result } = await executeScenarioAndRecord(scenario, env, {
      variables: input.data.variables,
      timeoutMs: input.data.timeoutMs,
    }, activeProjectId)
    send(res, 201, {
      ok: true,
      ...generated,
      scenario,
      run,
      result,
    })
    return true
  }

  if (method === 'GET' && path === '/tp/api/dependencies') {
    const all = await collect(interfaces)
    const manual = await collect(tableOf<DependencyMappingRecord>('dependencymaps'))
    const graph = buildDependencyGraph(all, nowIso(), manual)
    send(res, 200, { ok: true, ...graph })
    return true
  }

  if (method === 'POST' && path === '/tp/api/dependencies/mappings') {
    const input = dependencyMappingCreate.safeParse(await readJson(req))
    if (!input.success) throw new HttpError(422, formatZodIssue(input.error.issues))
    const data = input.data
    const source = await interfaces.get(data.sourceInterfaceId)
    if (!source) throw new HttpError(404, `接口不存在：${data.sourceInterfaceId}`)
    const target = await interfaces.get(data.targetInterfaceId)
    if (!target) throw new HttpError(404, `接口不存在：${data.targetInterfaceId}`)
    const table = tableOf<DependencyMappingRecord>('dependencymaps')
    const exists = (await collect(table)).some(
      (item) =>
        item.targetInterfaceId === data.targetInterfaceId &&
        item.targetParam === data.targetParam &&
        item.sourceInterfaceId === data.sourceInterfaceId,
    )
    if (exists) throw new HttpError(409, '该映射已存在')
    const at = nowIso()
    const record: DependencyMappingRecord = {
      id: `MAP-${randomUUID().replace(/-/g, '').slice(0, 8).toUpperCase()}`,
      sourceInterfaceId: data.sourceInterfaceId,
      sourceField: data.sourceField,
      targetInterfaceId: data.targetInterfaceId,
      targetParam: data.targetParam,
      targetIn: data.targetIn ?? 'body',
      note: data.note ?? '',
      meta: { createdAt: at, updatedAt: at, createdBy: createdByOf(req) },
    }
    await table.put(record.id, record)
    send(res, 201, { ok: true, item: record })
    return true
  }

  {
    const mappingMatch = /^\/tp\/api\/dependencies\/mappings\/(MAP-[A-Z0-9]{4,16})$/.exec(path)
    if (mappingMatch && method === 'DELETE') {
      const id = mappingMatch[1]
      const table = tableOf<DependencyMappingRecord>('dependencymaps')
      const existing = await table.get(id)
      if (!existing) throw new HttpError(404, `映射不存在：${id}`)
      await table.delete?.(id)
      send(res, 200, { ok: true })
      return true
    }
  }

  /* ---------- v1.8：批量状态流转与 newman 报告导入 ---------- */

  if (method === 'POST' && path === '/tp/api/newman/import') {
    const input = newmanImportRequest.safeParse(await readJson(req))
    if (!input.success) throw new HttpError(422, formatZodIssue(input.error.issues))
    let parsed
    try {
      parsed = parseNewmanReport(input.data.content)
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
          method: ((['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'] as const).includes(item.method as never)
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
    return true
  }

  /* ---------- M2：环境 ---------- */

  if (method === 'GET' && path === '/tp/api/environments') {
    const scopeFilter = url.searchParams.get('scope')?.trim()
    const q = (url.searchParams.get('q') ?? '').trim().toLowerCase()
    const items = (await collect(environments))
      .filter((item) => (!scopeFilter || (item.scope ?? 'api') === scopeFilter) && (!q || `${item.id} ${item.name} ${item.baseUrl}`.toLowerCase().includes(q)))
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    const paged = optionalPaginateItems(items, url.searchParams)
    send(res, 200, { ok: true, ...paged, items: await Promise.all(paged.items.map((item) => describeEnvironment(item))) })
    return true
  }

  if (method === 'POST' && path === '/tp/api/environments') {
    const input = environmentCreate.safeParse(await readJson(req))
    if (!input.success) throw new HttpError(422, formatZodIssue(input.error.issues))
    const wsSec = await getWorkspaceSecurityConfig(domain, activeProjectId)
    const baseUrlCheck = await checkTargetUrlStrict(input.data.baseUrl, wsSec.allowlist)
    if (!baseUrlCheck.ok) {
      throw new HttpError(422, baseUrlCheck.message, baseUrlCheck.allowlistBlocked ? 'ALLOWLIST_BLOCKED' : undefined)
    }
    const scope = input.data.scope ?? 'api'
    const trimmedName = input.data.name.trim()
    if ((await collect(environments)).some((env) => (env.scope ?? 'api') === scope && env.name.trim() === trimmedName)) {
      throw new HttpError(422, `已存在同名测试环境：${trimmedName}`)
    }
    const at = nowIso()
    const id = await nextEntityId(domain, DEFAULT_PROJECT_ID, 'env')
    const variables: Environment['variables'] = []
    for (const variable of input.data.variables ?? []) {
      if (!variable.secret) {
        variables.push(variable)
        continue
      }
      if (!ctx.credentials) throw new HttpError(503, '当前宿主未提供 credentials 服务，无法保存环境密钥')
      if (!variable.value) throw new HttpError(422, `密钥变量 ${variable.key} 需要提供值`)
      await ctx.credentials.set(credentialName(id, variable.key), variable.value)
      variables.push({ ...variable, value: '' })
    }
    const item: Environment = {
      id,
      projectId: activeProjectId,
      scope,
      name: input.data.name,
      baseUrl: input.data.baseUrl,
      variables,
      ...(input.data.authConfig !== undefined ? { authConfig: input.data.authConfig } : {}),
      ...(input.data.defaultDbConnectionId !== undefined ? { defaultDbConnectionId: input.data.defaultDbConnectionId } : {}),
      createdAt: at,
      updatedAt: at,
      createdBy: createdByOf(req),
    }
    await environments.put(id, item)
    send(res, 201, { ok: true, item })
    return true
  }

  if (method === 'PATCH' && idMatch('/tp/api/environments')) {
    const id = idMatch('/tp/api/environments') as string
    const existing = await environments.get(id)
    if (!existing) throw new HttpError(404, `环境不存在：${id}`)
    const rawBody = (await readJson(req)) as Record<string, unknown>
    assertVersionMatch(existing, rawBody?.expectedVersion ?? rawBody?.version)
    const input = environmentPatch.safeParse(rawBody)
    if (!input.success) throw new HttpError(422, formatZodIssue(input.error.issues))
    if (input.data.baseUrl !== undefined) {
      const wsSec = await getWorkspaceSecurityConfig(domain, activeProjectId)
      const baseUrlCheck = await checkTargetUrlStrict(input.data.baseUrl, wsSec.allowlist)
      if (!baseUrlCheck.ok) {
        throw new HttpError(422, baseUrlCheck.message, baseUrlCheck.allowlistBlocked ? 'ALLOWLIST_BLOCKED' : undefined)
      }
    }
    if (input.data.name !== undefined) {
      const trimmedName = input.data.name.trim()
      if ((await collect(environments)).some((env) => env.id !== id && env.name.trim() === trimmedName)) {
        throw new HttpError(422, `已存在同名测试环境：${trimmedName}`)
      }
    }
    const item: Environment = {
      ...existing,
      ...input.data,
      variables: rawBody.variables !== undefined && input.data.variables ? input.data.variables : existing.variables,
      updatedAt: nowIso(),
      version: nextVersion(existing),
    }
    if (rawBody.variables !== undefined && input.data.variables) {
      if (input.data.variables.some((variable) => variable.secret) && !ctx.credentials) {
        throw new HttpError(503, '当前宿主未提供 credentials 服务，无法保存环境密钥')
      }
      const keptSecretKeys = new Set(input.data.variables.filter((variable) => variable.secret).map((variable) => variable.key))
      for (const oldVariable of existing.variables) {
        if (oldVariable.secret && !keptSecretKeys.has(oldVariable.key)) {
          await ctx.credentials?.unset(credentialName(id, oldVariable.key))
        }
      }
      const variables: Environment['variables'] = []
      for (const variable of input.data.variables) {
        if (!variable.secret) {
          variables.push(variable)
          continue
        }
        if (variable.value) {
          await ctx.credentials!.set(credentialName(id, variable.key), variable.value)
        } else if (!existing.variables.some((oldVariable) => oldVariable.secret && oldVariable.key === variable.key)) {
          throw new HttpError(422, `密钥变量 ${variable.key} 需要提供值`)
        }
        variables.push({ ...variable, value: '' })
      }
      item.variables = variables
    }
    await environments.put(id, item)
    send(res, 200, { ok: true, item: await describeEnvironment(item) })
    return true
  }

  if (method === 'DELETE' && idMatch('/tp/api/environments')) {
    const id = idMatch('/tp/api/environments') as string
    const existing = await environments.get(id)
    if (!existing) throw new HttpError(404, `环境不存在：${id}`)
    for (const variable of existing.variables) {
      if (variable.secret) {
        await ctx.credentials?.unset(credentialName(id, variable.key)).catch(() => { /* 关联凭据可能未写入，删除失败不阻断环境删除 */ })
      }
    }
    await environments.delete?.(id)
    send(res, 200, { ok: true })
    return true
  }

  /* ---------- M3：用例编排（节点流） ---------- */

  if (method === 'GET' && path === '/tp/api/scenarios') {
    const all = (await collect(scenarios)).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    send(res, 200, { ok: true, ...paginateItems(all, url.searchParams, 50, 200) })
    return true
  }

  if (method === 'POST' && path === '/tp/api/scenarios') {
    const input = scenarioCreate.safeParse(await readJson(req))
    if (!input.success) throw new HttpError(422, formatZodIssue(input.error.issues))
    const steps = await normalizeScenarioSteps(input.data.steps ?? [], (id) => Promise.resolve(interfaces.get(id)).then((v) => v ?? null))
    const fixtureId = input.data.fixtureId ?? null
    if (fixtureId) {
      const fixture = (await fixtures.get(fixtureId)) ?? null
      if (!fixture) throw new HttpError(422, `测试夹具不存在：${fixtureId}`)
    }
    const at = nowIso()
    const id = await nextEntityId(domain, DEFAULT_PROJECT_ID, 'scenario')
    const item: Scenario = {
      id,
      projectId: activeProjectId,
      name: input.data.name,
      description: input.data.description ?? '',
      fixtureId,
      ...(typeof input.data.timeoutMs === 'number' ? { timeoutMs: input.data.timeoutMs } : {}),
      steps,
      status: 'draft',
      createdAt: at,
      updatedAt: at,
      createdBy: createdByOf(req),
    }
    await scenarios.put(id, item)
    await recordGenerated('scenario', [id])
    send(res, 200, { ok: true, item })
    return true
  }

  const generateScenarioMatch = /^\/tp\/api\/scenarios\/([^/]+)\/generate-cases$/.exec(path)
  if (method === 'POST' && generateScenarioMatch) {
    const id = decodeURIComponent(generateScenarioMatch[1] as string)
    const scenario = await scenarios.get(id)
    if (!scenario) throw new HttpError(404, `节点流不存在：${id}`)
    const input = generateCasesRequest.safeParse(await readJson(req))
    if (!input.success) throw new HttpError(422, formatZodIssue(input.error.issues))
    const result = await generateCasesForScenario(scenario, input.data, activeProjectId)
    send(res, 201, { ok: true, ...result })
    return true
  }

  if (method === 'POST' && /^\/tp\/api\/scenarios\/([^/]+)\/generate-and-run$/.test(path)) {
    const match = /^\/tp\/api\/scenarios\/([^/]+)\/generate-and-run$/.exec(path) as RegExpExecArray
    const scenarioId = decodeURIComponent(match[1])
    const scenario = await scenarios.get(scenarioId)
    if (!scenario) throw new HttpError(404, `节点流不存在：${scenarioId}`)
    const input = generateAndRunRequest.safeParse(await readJson(req))
    if (!input.success) throw new HttpError(422, formatZodIssue(input.error.issues))
    const rawEnv = await environments.get(input.data.environmentId)
    if (!rawEnv) throw new HttpError(404, `环境不存在：${input.data.environmentId}`)
    const env = await resolveEnvironment(rawEnv)
    const generated = await generateCasesForScenario(scenario, {
      count: input.data.count,
      focus: input.data.focus,
      caseSpecId: input.data.caseSpecId,
    }, activeProjectId)
    const { run, result } = await executeScenarioAndRecord(scenario, env, {
      variables: input.data.variables,
      timeoutMs: input.data.timeoutMs,
    }, activeProjectId)
    send(res, 201, { ok: true, ...generated, run, result })
    return true
  }

  const scenarioMatch = /^\/tp\/api\/scenarios\/([^/]+)(\/execute)?$/.exec(path)
  if (method === 'GET' && scenarioMatch && !scenarioMatch[2]) {
    const id = decodeURIComponent(scenarioMatch[1])
    const item = await scenarios.get(id)
    if (!item) throw new HttpError(404, `节点流不存在：${id}`)
    send(res, 200, { ok: true, item })
    return true
  }

  if (method === 'PATCH' && scenarioMatch && !scenarioMatch[2]) {
    const id = decodeURIComponent(scenarioMatch[1])
    const existing = await scenarios.get(id)
    if (!existing) throw new HttpError(404, `节点流不存在：${id}`)
    const rawBody = (await readJson(req)) as Record<string, unknown>
    assertVersionMatch(existing, rawBody?.expectedVersion ?? rawBody?.version)
    const input = scenarioPatch.safeParse(rawBody)
    if (!input.success) throw new HttpError(422, formatZodIssue(input.error.issues))
    const steps =
      input.data.steps === undefined
        ? existing.steps
        : await normalizeScenarioSteps(input.data.steps, (key) => Promise.resolve(interfaces.get(key)).then((v) => v ?? null))
    if (input.data.fixtureId) {
      const fixture = (await fixtures.get(input.data.fixtureId)) ?? null
      if (!fixture) throw new HttpError(422, `测试夹具不存在：${input.data.fixtureId}`)
    }
    const item: Scenario = {
      ...existing,
      ...input.data,
      steps,
      updatedAt: nowIso(),
      version: nextVersion(existing),
    }
    await scenarios.put(id, item)
    await recordGenerated('scenario', [id], { op: 'update' })
    send(res, 200, { ok: true, item })
    return true
  }

  if (method === 'DELETE' && scenarioMatch && !scenarioMatch[2]) {
    const id = decodeURIComponent(scenarioMatch[1])
    const existing = await scenarios.get(id)
    if (!existing) throw new HttpError(404, `节点流不存在：${id}`)
    const referencingCases = (await collect(cases)).filter((item) => item.scenarioId === id)
    if (referencingCases.length > 0) {
      const preview = referencingCases.slice(0, 3).map((item) => item.id).join('、')
      throw new HttpError(
        409,
        `该节点流还有 ${referencingCases.length} 条用例引用（${preview}${referencingCases.length > 3 ? ' 等' : ''}），请先解绑或删除这些用例，再删除节点流。`,
      )
    }
    const referencingSuites = (await collect(rc.tables.suites)).filter((suite) => (suite.scenarioIds ?? []).includes(id))
    if (referencingSuites.length > 0) {
      const preview = referencingSuites.slice(0, 3).map((s) => s.id).join('、')
      throw new HttpError(
        409,
        `该节点流还被 ${referencingSuites.length} 个套件引用（${preview}${referencingSuites.length > 3 ? ' 等' : ''}），请先从套件移出，再删除节点流。`,
      )
    }
    await scenarios.delete?.(id)
    await markDeletedAssetReferences(tableOf, 'scenario', id)
    send(res, 200, { ok: true })
    return true
  }

  if (method === 'POST' && scenarioMatch && scenarioMatch[2]) {
    const id = decodeURIComponent(scenarioMatch[1])
    const scenario = await scenarios.get(id)
    if (!scenario) throw new HttpError(404, `节点流不存在：${id}`)
    const rawBody = (await readJson(req)) as Record<string, unknown>
    const input = scenarioExecuteRequest.safeParse(rawBody)
    if (!input.success) throw new HttpError(422, formatZodIssue(input.error.issues))
    const isTrial = scenario.status === 'draft' || rawBody?.trialRun === true
    if (scenario.status === 'draft') {
      await consumeOneTimeCredential(
        domain,
        typeof rawBody.credentialId === 'string' ? rawBody.credentialId : null,
        'l2_onetime',
        'draft_trial_run',
        scenario.id,
      )
    }
    const rawEnv = await environments.get(input.data.environmentId)
    if (!rawEnv) throw new HttpError(404, `环境不存在：${input.data.environmentId}`)
    const env = await resolveEnvironment(rawEnv)
    const envSecrets = env.variables.filter((item) => item.secret).map((item) => item.value)

    if (input.data.dataRows && input.data.dataRows.length > 0 && url.searchParams.get('async') === '1') {
      const dataRows = input.data.dataRows
      const batchId = `BRUN-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
      const startAt = nowIso()
      const batchRunsTbl = rc.tableOf<BatchRun>('batchruns')
      const batch: BatchRun = {
        id: batchId,
        projectId: activeProjectId,
        kind: 'suite',
        scope: 'scenario',
        status: 'running',
        childRunIds: [],
        counts: { total: dataRows.length, passed: 0, failed: 0, canceled: 0, interrupted: 0 },
        createdAt: startAt,
        updatedAt: startAt,
        finishedAt: null,
      }
      await batchRunsTbl.put(batchId, batch)
      send(res, 202, { ok: true, async: true, batchRun: batch })
      void (async () => {
        const childRunIds: string[] = []
        let passed = 0
        let failed = 0
        for (let index = 0; index < dataRows.length; index += 1) {
          const row = dataRows[index]
          try {
            const executed = await executeScenarioAndRecord(
              scenario,
              env,
              {
                variables: { ...(input.data.variables ?? {}), ...row.variables },
                timeoutMs: input.data.timeoutMs,
                dataRow: { name: row.name ?? `第 ${index + 1} 行`, index: index + 1 },
              },
              activeProjectId,
            )
            const patchedRun: Run = {
              ...executed.run,
              parentBatchId: batchId,
              ...(isTrial ? { isTrialRun: true } : {}),
            }
            await runs.put(executed.run.id, patchedRun)
            if (!isTrial) await recomputeCasesForRun(rc.tableOf, patchedRun)
            childRunIds.push(executed.run.id)
            if (patchedRun.status === 'passed') passed += 1
            else failed += 1
          } catch (err) {
            failed += 1
            const errAt = nowIso()
            const errRunId = await nextEntityId(domain, DEFAULT_PROJECT_ID, 'run').catch(() => `RUN-ERR-${Date.now()}-${index}`)
            const errRun: Run = {
              id: errRunId,
              projectId: activeProjectId,
              kind: 'scenario',
              artifactsDir: artifactsRoot(),
              interfaceId: null,
              environmentId: env.id,
              parentBatchId: batchId,
              dataRow: { name: row.name ?? `第 ${index + 1} 行`, index: index + 1 },
              request: { method: 'GET', url: `scenario://${scenario.id}`, headers: {}, body: null },
              ...(isTrial ? { isTrialRun: true } : {}),
              response: null,
              assertions: [],
              extracted: {},
              steps: [],
              artifacts: [],
              defectId: null,
              analysis: null,
              status: 'error',
              ...(() => {
                const described = describeHostError(err, { fallback: '数据驱动单行执行异常' })
                return {
                  error: redactText(described.message, envSecrets),
                  errorDetail: redactText(described.detail, envSecrets),
                }
              })(),
              startedAt: errAt,
              finishedAt: errAt,
              createdAt: errAt,
              updatedAt: errAt,
              createdBy: 'human',
            }
            await runs.put(errRunId, errRun).catch(() => undefined)
            childRunIds.push(errRunId)
            if (!isTrial) await recomputeCasesForRun(rc.tableOf, errRun).catch(() => undefined)
          }
        }
        const finishedAt = nowIso()
        await batchRunsTbl.put(batchId, {
          ...batch,
          childRunIds,
          counts: { total: dataRows.length, passed, failed, canceled: 0, interrupted: 0 },
          status: failed > 0 ? 'failed' : 'passed',
          updatedAt: finishedAt,
          finishedAt,
        })
      })()
      return true
    }

    if (url.searchParams.get('async') === '1') {
      if (activeRuns.size >= MAX_ACTIVE_RUNS) {
        throw new HttpError(429, `当前并发执行已达上限（${MAX_ACTIVE_RUNS}），请稍后重试`)
      }
      const runId = await nextEntityId(domain, DEFAULT_PROJECT_ID, 'run')
      const scenarioArtifactRoot = await resolveArtifactPaths(activeProjectId)
        .then((paths) => paths.root)
        .catch(() => artifactsRoot())
      const createdAt = nowIso()
      const controller = new AbortController()
      const stub: Run = {
        id: runId,
        projectId: activeProjectId,
        kind: 'scenario',
        artifactsDir: scenarioArtifactRoot,
        interfaceId: null,
        environmentId: env.id,
        request: { method: 'GET', url: `scenario://${scenario.id}`, headers: {}, body: null },
        ...(isTrial ? { isTrialRun: true } : {}),
        response: null,
        assertions: [],
        extracted: {},
        steps: [],
        artifacts: [],
        defectId: null,
        analysis: null,
        status: 'queued',
        error: null,
        heartbeatAt: createdAt,
        workerId: RUN_WORKER_ID,
        startedAt: createdAt,
        finishedAt: createdAt,
        createdAt,
        updatedAt: createdAt,
        createdBy: 'human',
      }
      await runs.put(runId, stub)
      activeRuns.set(runId, controller)
      send(res, 202, { ok: true, run: stub, async: true })
      void (async () => {
        const startedAt = nowIso()
        const stopHeartbeat = startRunHeartbeat(runs, runId, activeRuns)
        try {
          const runningRun: Run = { ...stub, status: 'running', heartbeatAt: startedAt, workerId: RUN_WORKER_ID, startedAt, updatedAt: startedAt }
          await putRunIfNotTerminal(runs, runningRun)
          emitRunEvent(runId, { type: 'snapshot', run: runningRun, at: startedAt })
          const { scenario: effective, teardownSteps } = await scenarioWithFixture(scenario, activeProjectId, env)
          const prefixCount = effective.steps.length - scenario.steps.length
          const adjustedStopAfter =
            typeof input.data.stopAfterStep === 'number' ? input.data.stopAfterStep + prefixCount : undefined
          const wsSec = await getWorkspaceSecurityConfig(domain, activeProjectId)
          const outcome = await executeScenario(
            {
              scenario: effective,
              environment: env,
              lookupInterface: (key) => Promise.resolve(interfaces.get(key)).then((v) => v ?? null),
              variables: input.data.variables,
              timeoutMs: input.data.timeoutMs,
              teardownSteps,
              stopAfterStep: adjustedStopAfter,
              runDbAssert: createDbAssertRunner(activeProjectId),
              allowlist: wsSec.allowlist,
              onStep: (step, totalSteps) => {
                const safeStep = redactRunSteps([step], envSecrets)[0] ?? step
                emitRunEvent(runId, { type: 'step', runId, step: safeStep, totalSteps, at: nowIso() })
              },
            },
            controller.signal,
          )
          const finishedAt = nowIso()
          const finalRun: Run = {
            ...stub,
            status: outcome.status,
            error: redactText(outcome.error, envSecrets),
            errorDetail: redactText(outcome.errorDetail, envSecrets),
            extracted: redactExtracted(outcome.extracted, envSecrets),
            steps: redactRunSteps(outcome.steps, envSecrets),
            heartbeatAt: finishedAt,
            workerId: RUN_WORKER_ID,
            startedAt,
            finishedAt,
            updatedAt: finishedAt,
          }
          const persisted = await putRunIfNotTerminal(runs, finalRun)
          if (!isTrial) await recomputeCasesForRun(rc.tableOf, persisted).catch(() => undefined)
          await writeRunLog(scenarioArtifactRoot, runId, persisted).catch(() => undefined)
          emitRunEvent(runId, { type: 'done', run: persisted, at: finishedAt })
        } catch (error) {
          const finishedAt = nowIso()
          const described = controller.signal.aborted
            ? { message: '执行已取消', detail: null }
            : describeHostError(error, { fallback: '节点流执行异常' })
          const failedRun: Run = {
            ...stub,
            status: controller.signal.aborted ? 'canceled' : 'error',
            error: redactText(described.message, envSecrets),
            errorDetail: redactText(described.detail, envSecrets),
            heartbeatAt: finishedAt,
            workerId: RUN_WORKER_ID,
            startedAt,
            finishedAt,
            updatedAt: finishedAt,
          }
          const persisted = await putRunIfNotTerminal(runs, failedRun)
          if (!isTrial) await recomputeCasesForRun(rc.tableOf, persisted).catch(() => undefined)
          await writeRunLog(scenarioArtifactRoot, runId, persisted).catch(() => undefined)
          emitRunEvent(runId, { type: 'done', run: persisted, at: finishedAt })
        } finally {
          stopHeartbeat()
          activeRuns.delete(runId)
        }
      })()
      return true
    }

    if (input.data.dataRows && input.data.dataRows.length > 0) {
      const rows: Array<Record<string, unknown>> = []
      for (let index = 0; index < input.data.dataRows.length; index += 1) {
        const row = input.data.dataRows[index]
        const executed = await executeScenarioAndRecord(scenario, env, {
          variables: { ...(input.data.variables ?? {}), ...row.variables },
          timeoutMs: input.data.timeoutMs,
          dataRow: { name: row.name ?? `第 ${index + 1} 行`, index: index + 1 },
        }, activeProjectId)
        let rowRun = executed.run
        if (isTrial && !rowRun.isTrialRun) {
          rowRun = { ...rowRun, isTrialRun: true }
          await runs.put(rowRun.id, rowRun)
        } else if (!isTrial) {
          await recomputeCasesForRun(rc.tableOf, rowRun)
        }
        rows.push({
          index: index + 1,
          name: rowRun.dataRow?.name ?? `第 ${index + 1} 行`,
          runId: rowRun.id,
          status: rowRun.status,
          error: rowRun.error,
        })
      }
      const passed = rows.filter((row) => row.status === 'passed').length
      send(res, 200, {
        ok: true,
        summary: { total: rows.length, passed, failed: rows.length - passed },
        rows,
      })
      return true
    }
    const { run, result } = await executeScenarioAndRecord(scenario, env, {
      variables: input.data.variables,
      timeoutMs: input.data.timeoutMs,
      stopAfterStep: input.data.stopAfterStep,
    }, activeProjectId)
    let finalRun = run
    if (isTrial && !run.isTrialRun) {
      finalRun = { ...run, isTrialRun: true }
      await runs.put(run.id, finalRun)
    } else if (!isTrial) {
      await recomputeCasesForRun(rc.tableOf, finalRun)
    }
    send(res, 200, { ok: true, run: finalRun, result })
    return true
  }

  /* ---------- M2：调试执行与运行记录 ---------- */

  if (method === 'POST' && path === '/tp/api/execute') {
    const input = executeRequest.safeParse(await readJson(req))
    if (!input.success) {
      const issue = input.error.issues[0]
      if (issue?.path.join('.') === 'url') {
        throw new HttpError(422, '请求地址格式不正确，请检查协议（http/https）与主机名', undefined, 'Invalid URL')
      }
      throw new HttpError(422, issue?.message ?? '参数不合法')
    }
    const data = input.data

    const iface = data.interfaceId ? ((await interfaces.get(data.interfaceId)) ?? null) : null
    if (data.interfaceId && !iface) throw new HttpError(404, `接口不存在：${data.interfaceId}`)
    const rawEnv = data.environmentId ? ((await environments.get(data.environmentId)) ?? null) : null
    if (data.environmentId && !rawEnv) throw new HttpError(404, `环境不存在：${data.environmentId}`)
    const env = rawEnv ? await resolveEnvironment(rawEnv) : null

    const { run, outcome } = await runInterfaceAttempt({
      iface,
      env,
      variables: data.variables,
      method: data.method,
      url: data.url,
      headers: data.headers,
      replaceHeaders: true,
      body: data.body,
      contentType: data.contentType,
      formData: data.formData,
      assertions: data.assertions,
      extracts: data.extracts,
      timeoutMs: data.timeoutMs,
    })
    send(res, 200, { ok: true, run, result: outcome })
    return true
  }

  if (method === 'POST' && path === '/tp/api/execute/data-driven') {
    const input = dataDrivenRequest.safeParse(await readJson(req))
    if (!input.success) throw new HttpError(422, formatZodIssue(input.error.issues))
    const data = input.data
    const iface = (await interfaces.get(data.interfaceId)) ?? null
    if (!iface) throw new HttpError(404, `接口不存在：${data.interfaceId}`)
    const rawEnv = (await environments.get(data.environmentId)) ?? null
    if (!rawEnv) throw new HttpError(404, `环境不存在：${data.environmentId}`)
    const env = await resolveEnvironment(rawEnv)

    if (activeRuns.size >= MAX_ACTIVE_RUNS) {
      throw new HttpError(429, `当前并发执行已达上限（${MAX_ACTIVE_RUNS}），请等待或取消后再试`)
    }

    const runId = await nextEntityId(domain, DEFAULT_PROJECT_ID, 'run')
    const createdAt = nowIso()
    const controller = new AbortController()
    const totalRows = data.dataRows.length
    const overallTimeoutMs = Math.min(totalRows * (data.timeoutMs ?? 15_000) + 15_000, 10 * 60_000)
    const stub: Run = {
      id: runId,
      projectId: activeProjectId,
      kind: 'interface',
      artifactsDir: null,
      interfaceId: iface.id,
      environmentId: env.id,
      dataRow: { name: `数据驱动（共 ${totalRows} 行）`, index: 1 },
      request: { method: iface.method, url: `${env.baseUrl.replace(/\/$/, '')}${iface.path}`, headers: {}, body: null },
      response: null,
      assertions: [],
      extracted: {},
      steps: [],
      artifacts: [],
      defectId: null,
      analysis: null,
      status: 'queued',
      error: null,
      heartbeatAt: createdAt,
      workerId: RUN_WORKER_ID,
      startedAt: createdAt,
      finishedAt: createdAt,
      createdAt,
      updatedAt: createdAt,
      createdBy: 'human',
    }
    await runs.put(runId, stub)
    activeRuns.set(runId, controller)
    send(res, 202, { ok: true, runId, run: stub, totalRows, async: true })

    void (async () => {
      const startedAt = nowIso()
      const startedMs = Date.now()
      const stopHeartbeat = startRunHeartbeat(runs, runId, activeRuns)
      const steps: Run['steps'] = []
      const envSecrets = (env.variables ?? []).filter((v) => v.secret && v.value.length >= 4).map((v) => v.value)
      try {
        const runningRun: Run = {
          ...stub,
          status: 'running',
          heartbeatAt: startedAt,
          workerId: RUN_WORKER_ID,
          startedAt,
          updatedAt: startedAt,
        }
        await putRunIfNotTerminal(runs, runningRun)
        emitRunEvent(runId, { type: 'snapshot', run: runningRun, at: startedAt })

        for (let index = 0; index < totalRows; index += 1) {
          const row = data.dataRows[index]
          const rowName = row.name ?? `第 ${index + 1} 行`
          if (controller.signal.aborted || Date.now() - startedMs > overallTimeoutMs) {
            for (let rest = index; rest < totalRows; rest += 1) {
              const restName = data.dataRows[rest].name ?? `第 ${rest + 1} 行`
              steps.push({
                index: rest,
                nodeId: `ROW-${rest + 1}`,
                name: restName,
                kind: 'request',
                status: 'canceled',
                statusCode: null,
                ms: 0,
                assertions: [],
                extracted: {},
                error: controller.signal.aborted ? '已取消跳过' : '整体超时跳过',
              })
            }
            break
          }
          const attempt = await runInterfaceAttempt({
            iface,
            env,
            variables: row.variables,
            replaceHeaders: true,
            timeoutMs: data.timeoutMs,
            dataRow: { name: rowName, index: index + 1 },
          })
          const rowRun = attempt.run
          const step: Run['steps'][number] = {
            index,
            nodeId: `ROW-${index + 1}`,
            name: rowName,
            kind: 'request',
            status: rowRun.status === 'passed' ? 'passed' : rowRun.status === 'error' ? 'error' : 'failed',
            statusCode: rowRun.response?.status ?? null,
            ms: attempt.outcome.ms,
            assertions: rowRun.assertions,
            extracted: rowRun.extracted,
            error: redactText(rowRun.error, envSecrets),
            ...(rowRun.errorDetail ? { errorDetail: redactText(rowRun.errorDetail, envSecrets) } : {}),
          }
          steps.push(step)
          const stepAt = nowIso()
          await putRunIfNotTerminal(runs, {
            ...runningRun,
            steps: [...steps],
            heartbeatAt: stepAt,
            updatedAt: stepAt,
          })
          emitRunEvent(runId, { type: 'step', runId, step, totalSteps: totalRows, at: stepAt })
        }

        const finishedAt = nowIso()
        const timedOut = !controller.signal.aborted && Date.now() - startedMs > overallTimeoutMs
        const hasFailed = steps.some((s) => s.status === 'failed' || s.status === 'error')
        const finalStatus: Run['status'] = controller.signal.aborted
          ? 'canceled'
          : timedOut
            ? 'error'
            : hasFailed
              ? 'failed'
              : 'passed'
        const finalRun: Run = {
          ...stub,
          status: finalStatus,
          error: controller.signal.aborted ? '执行已取消' : timedOut ? `数据驱动整体超时（${overallTimeoutMs}ms）` : null,
          steps,
          heartbeatAt: finishedAt,
          workerId: RUN_WORKER_ID,
          startedAt,
          finishedAt,
          updatedAt: finishedAt,
        }
        const persisted = await putRunIfNotTerminal(runs, finalRun)
        emitRunEvent(runId, { type: 'done', run: persisted, at: finishedAt })
      } catch (error) {
        const finishedAt = nowIso()
        const described = controller.signal.aborted
          ? { message: '执行已取消', detail: null }
          : describeHostError(error, { fallback: '数据驱动执行异常' })
        const failedRun: Run = {
          ...stub,
          status: controller.signal.aborted ? 'canceled' : 'error',
          error: redactText(described.message, envSecrets),
          errorDetail: redactText(described.detail, envSecrets),
          steps,
          heartbeatAt: finishedAt,
          workerId: RUN_WORKER_ID,
          startedAt,
          finishedAt,
          updatedAt: finishedAt,
        }
        const persisted = await putRunIfNotTerminal(runs, failedRun)
        emitRunEvent(runId, { type: 'done', run: persisted, at: finishedAt })
      } finally {
        stopHeartbeat()
        activeRuns.delete(runId)
      }
    })()
    return true
  }


  if (method === 'POST' && path === '/tp/api/scenarios/test-script') {
    const raw = (await readJson(req)) as Record<string, unknown>
    const phase = raw?.phase === 'post' ? 'post' : 'pre'
    const script = typeof raw?.script === 'string' ? raw.script : ''
    if (!script.trim()) throw new HttpError(422, '脚本内容不能为空')
    if (Buffer.byteLength(script, 'utf8') > 20 * 1024) throw new HttpError(422, '脚本文本超过 20 KB 上限')
    const reqObj = raw?.request && typeof raw.request === 'object' ? (raw.request as Record<string, unknown>) : null
    const scriptRequest = {
      method: typeof reqObj?.method === 'string' ? reqObj.method : 'GET',
      url: typeof reqObj?.url === 'string' ? reqObj.url : 'http://127.0.0.1:4173/health',
      headers: (reqObj?.headers && typeof reqObj.headers === 'object' ? reqObj.headers : {}) as Record<string, string>,
      body: typeof reqObj?.body === 'string' ? reqObj.body : null,
    }
    const respObj = raw?.response && typeof raw.response === 'object' ? (raw.response as Record<string, unknown>) : null
    const scriptResponse = respObj
      ? {
          status: typeof respObj.status === 'number' ? respObj.status : null,
          body: typeof respObj.body === 'string' ? respObj.body : '',
        }
      : undefined
    const result = await runScenarioScript({
      phase,
      script,
      variables: (raw?.variables && typeof raw.variables === 'object' ? raw.variables : {}) as Record<string, string>,
      environment: (raw?.environment && typeof raw.environment === 'object' ? raw.environment : {}) as Record<string, string>,
      request: scriptRequest,
      response: scriptResponse,
    })
    send(res, 200, { ok: true, result })
    return true
  }

  if (method === 'GET' && path === '/tp/api/contracts/sources') {
    const items = (await collect(tableOf<import('../../shared/entities.js').ContractSource>('contractsources'))).sort((a, b) =>
      b.updatedAt.localeCompare(a.updatedAt),
    )
    send(res, 200, { ok: true, items })
    return true
  }

  if (method === 'GET' && path === '/tp/api/contracts/imports') {
    const items = (await collect(tableOf<import('../../shared/entities.js').ContractImportSession>('contractimportsessions'))).sort(
      (a, b) => b.createdAt.localeCompare(a.createdAt),
    )
    send(res, 200, { ok: true, items })
    return true
  }

  if (method === 'POST' && /^\/tp\/api\/contracts\/imports\/[^/]+\/rollback$/.test(path)) {
    const id = decodeURIComponent(path.slice('/tp/api/contracts/imports/'.length, -'/rollback'.length))
    const sessionsTable = tableOf<import('../../shared/entities.js').ContractImportSession>('contractimportsessions')
    const session = await sessionsTable.get(id)
    if (!session) throw new HttpError(404, `契约导入会话不存在：${id}`)
    if (session.rolledBack) throw new HttpError(409, '该契约导入会话已回滚')
    const conflicts: string[] = []
    for (const ch of session.changes) {
      const cur = await interfaces.get(ch.interfaceId)
      if (!cur) continue
      const curVal = (cur as Record<string, unknown>)[ch.field]
      if (JSON.stringify(curVal) !== JSON.stringify(ch.after)) {
        conflicts.push(`${ch.interfaceId}.${ch.field}`)
      }
    }
    if (conflicts.length > 0) {
      throw new HttpError(409, `以下字段在导入后已被人工修改，无法安全回滚：${conflicts.join('、')}`)
    }
    const at = nowIso()
    for (const ch of session.changes) {
      const cur = await interfaces.get(ch.interfaceId)
      if (!cur) continue
      await interfaces.put(ch.interfaceId, { ...cur, [ch.field]: ch.before, updatedAt: at })
    }
    await sessionsTable.put(id, { ...session, rolledBack: true })
    send(res, 200, { ok: true, id, revertedCount: session.changes.length })
    return true
  }

  if (method === 'POST' && path === '/tp/api/smoke') {
    const body = (await readJson(req)) as { note?: unknown }
    const id = `SMOKE-${Date.now()}`
    await smoke.put(id, {
      id,
      at: nowIso(),
      note: typeof body.note === 'string' ? body.note.slice(0, 200) : 'm2 smoke',
    })
    send(res, 200, { ok: true, total: smoke.size })
    return true
  }

  return false
}
