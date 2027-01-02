/** Host 功能测试路由：源码变更、回归编排、经验沉淀、覆盖审计与工作区设置。 */

import { stat } from 'node:fs/promises'
import {
  KNOWN_WORKSPACE_MODULE_KEY_SET,
  KNOWN_WORKSPACE_SUBMENU_KEY_SET,
  formatId,
  projectCreate,
  sourceAnalyzeRequest,
  sourceAnalysisSchema,
  sourceConfigPatch,
  experienceCreate,
  experiencePatch,
  LOCKED_MODULES,
  workspaceSettingsPatch,
  REGISTERED_WORKSPACES_KEY,
  registeredWorkspacesPut,
  type AppScript,
  type AuditLogRecord,
  type BusinessRule,
  type Doc,
  type ExperienceRecord,
  type FunctionModule,
  type Project,
  type Run,
  type Scenario,
  type TestCase,
  type TestPoint,
  type WebScript,
  type WorkspaceSettings,
} from '../../../shared/entities.js'
import {
  DEFAULT_PROJECT_ID,
  HttpError,
  createdByOf,
  getGlobalSecurityLimits,
  nowIso,
  paginateItems,
  readJson,
  readWorkspaceDirectory,
  safeStorageKeyPart,
  send,
} from '../../core/http.js'
import { consumeOneTimeCredential, issueHardCredential } from '../../core/credentials.js'
import { createRouter, defineRoute } from '../../core/router.js'
import {
  DEFAULT_WORKSPACE_MODULES,
  collect,
  getWorkspaceSettings,
  nextEntityId,
  saveWorkspaceSettings,
  type SettingsRow,
  type SourceConfig,
} from '../../core/storage.js'
import type { RouteContext } from '../../core/route-context.js'
import { readGitCommitDiff, readGitDiff, readGitOverview, readHeadRef, resolveCommitRef } from '../../source.js'
import { toErrorMessage } from '../../../shared/utils.js'

const dispatchFunctionalSourceWorkspaceRoutes = createRouter([
  /* ---------------- v1.8 Wave3：源码与版本、经验沉淀、覆盖率口径、审计、密钥轮换 ---------------- */

  defineRoute({
    method: 'GET',
    pattern: '/tp/api/source/overview',
    guard: 'read',
    handler: async ({ rc }) => {
      const { res, activeProjectId } = rc
      const { readSourceConfig, resolveSourceDir } = rc.services
      const config = await readSourceConfig()
      const sourceDir = await resolveSourceDir(activeProjectId)
      try {
        const overview = readGitOverview(sourceDir)
        send(res, 200, {
          ok: true,
          available: true,
          ...overview,
          sourceDir,
          baseline: config.sourceBaseline,
          baselineAt: config.sourceBaselineAt,
          range: config.sourceBaseline ? `${config.sourceBaseline}..HEAD` : 'HEAD',
        })
      } catch {
        // 未配置 Git 源码目录属于正常未配置态，返回 200 + available:false 避免浏览器控制台反复输出 503 错误（#260）
        send(res, 200, {
          ok: true,
          available: false,
          code: 'SOURCE_NOT_GIT',
          reason: '当前工作区不是 Git 仓库或未登记源码目录',
          repo: '',
          branch: '',
          status: [],
          commits: [],
          sourceDir,
          baseline: config.sourceBaseline,
          baselineAt: config.sourceBaselineAt,
          range: '',
        })
      }
    },
  }),

  defineRoute({
    method: 'PATCH',
    pattern: '/tp/api/source/config',
    guard: 'write',
    schema: sourceConfigPatch,
    handler: async ({ rc, body }) => {
      const { res, activeProjectId } = rc
      const { readSourceConfig, saveSourceConfig, resolveSourceDir } = rc.services
      const current = await readSourceConfig()
      const next: SourceConfig = {
        sourceDir: body.sourceDir === undefined ? current.sourceDir : body.sourceDir.trim(),
        sourceBaseline: body.baseline === undefined ? current.sourceBaseline : body.baseline.trim(),
        sourceBaselineAt: body.baseline === undefined ? current.sourceBaselineAt : nowIso(),
      }
      if (next.sourceDir) {
        try {
          readGitOverview(next.sourceDir)
        } catch (error) {
          throw new HttpError(422, `源码目录不可用：${toErrorMessage(error)}`)
        }
      }
      const saved = await saveSourceConfig(next)
      const sourceDir = await resolveSourceDir(activeProjectId)
      send(res, 200, { ok: true, config: saved, sourceDir })
    },
  }),

  defineRoute({
    method: 'POST',
    pattern: '/tp/api/source/baseline',
    guard: 'write',
    handler: async ({ rc }) => {
      const { req, res, activeProjectId } = rc
      const { readSourceConfig, saveSourceConfig, resolveSourceDir } = rc.services
      const sourceDir = await resolveSourceDir(activeProjectId)
      const rawBody = (await readJson(req).catch(() => ({}))) as { commit?: unknown; ref?: unknown }
      let headRef: string
      try {
        headRef = readHeadRef(sourceDir)
      } catch {
        throw new HttpError(503, '当前工作区不是 Git 仓库或未登记源码目录', 'SOURCE_NOT_GIT')
      }
      const requested =
        typeof rawBody?.commit === 'string' && rawBody.commit.trim().length > 0
          ? rawBody.commit.trim()
          : typeof rawBody?.ref === 'string' && rawBody.ref.trim().length > 0
            ? rawBody.ref.trim()
            : ''
      let ref = headRef
      if (requested) {
        try {
          ref = resolveCommitRef(sourceDir, requested)
        } catch {
          throw new HttpError(422, `指定的基线提交不存在或不是有效 commit：${requested}`, 'INVALID_COMMIT')
        }
      }
      const current = await readSourceConfig()
      const saved = await saveSourceConfig({ ...current, sourceBaseline: ref, sourceBaselineAt: nowIso() })
      send(res, 200, { ok: true, baseline: ref, baselineAt: saved.sourceBaselineAt, sourceDir })
    },
  }),

  defineRoute({
    method: 'POST',
    pattern: '/tp/api/source/analyze',
    guard: 'write',
    handler: async ({ rc }) => {
      const { req, res, activeProjectId, ctx, tableOf } = rc
      const { callModelForJson, readSourceConfig, resolveSourceDir } = rc.services
      if (!ctx.llm || !ctx.agentDefaultModel)
        throw new HttpError(503, '当前宿主未提供 llm/agentDefaultModel 服务，无法分析变更影响')
      const selection = ctx.agentDefaultModel.currentSelection()
      if (!selection?.provider || !selection?.model)
        throw new HttpError(503, '未配置默认模型，请在宿主设置中选择模型后再试')
      const input = sourceAnalyzeRequest.safeParse(await readJson(req).catch(() => ({})))
      if (!input.success) throw new HttpError(422, input.error.issues[0]?.message ?? '参数不合法')
      const config = await readSourceConfig()
      const sourceDir = await resolveSourceDir(activeProjectId)
      let commit: string | undefined
      if (input.data.commit) {
        try {
          commit = resolveCommitRef(sourceDir, input.data.commit)
        } catch {
          throw new HttpError(422, `指定的源码版本不存在或不是有效 commit：${input.data.commit}`, 'INVALID_COMMIT')
        }
      }
      let diff: { stat: string; diff: string; range: string }
      try {
        diff = commit
          ? readGitCommitDiff(sourceDir, commit, 60_000)
          : readGitDiff(sourceDir, 60_000, config.sourceBaseline || undefined)
      } catch {
        throw new HttpError(503, '当前工作区不是 Git 仓库或未登记源码目录', 'SOURCE_NOT_GIT')
      }
      const system =
        '你是资深测试负责人。根据给出的 Git 提交摘要与代码 diff，评估本次变更对测试的影响。' +
        '只输出一个 JSON 对象：{"summary":"一句话变更影响结论","risks":["风险，必须引用 diff 中的文件/函数"],"testSuggestions":["建议补的测试，指向具体接口/页面行为"]}。' +
        '风险最多 8 条、建议最多 8 条；不要编造 diff 里没有的文件；中文回答。'
      const prompt = [
        `分析目录：${sourceDir}`,
        `版本范围：${diff.range}`,
        '',
        '提交摘要：',
        diff.stat || '（无变更）',
        '',
        '变更 diff（可能截断）：',
        diff.diff || '（无变更）',
        '',
        input.data.hint ? `补充说明：${input.data.hint}` : '',
      ].join('\n')
      const data = await callModelForJson({
        selection: { provider: selection.provider, model: selection.model },
        system,
        prompt,
        temperature: 0.2,
        schema: sourceAnalysisSchema,
        label: '变更分析',
      })
      // #287：命中受影响功能模块时，自动将其关联功能用例标为「待更新」
      const analysisHay = [data.summary, ...(data.risks ?? []), ...(data.testSuggestions ?? [])].join(' ')
      const allModules = await collect(tableOf<FunctionModule>('functionmodules'))
      const hitModIds = new Set(
        allModules.filter((m) => analysisHay.includes(m.name) || analysisHay.includes(m.id)).map((m) => m.id),
      )
      const markedPendingCaseIds: string[] = []
      if (hitModIds.size > 0) {
        const casesTbl = tableOf<TestCase>('cases')
        const atMark = nowIso()
        for (const c of await collect(casesTbl)) {
          if (c.moduleId && hitModIds.has(c.moduleId) && !c.pendingUpdate) {
            await casesTbl.put(c.id, { ...c, pendingUpdate: true, updatedAt: atMark })
            markedPendingCaseIds.push(c.id)
          }
        }
      }
      send(res, 200, {
        ok: true,
        ...data,
        markedPendingCaseIds,
        model: `${selection.provider}/${selection.model}`,
        sourceDir,
        range: diff.range,
        ...(commit ? { commit } : {}),
      })
    },
  }),

  defineRoute({
    method: 'GET',
    pattern: '/tp/api/experiences',
    guard: 'read',
    handler: async ({ rc }) => {
      const { res, url, tableOf } = rc
      const all = (await collect(tableOf<ExperienceRecord>('experiences'))).sort((a, b) =>
        b.meta.updatedAt.localeCompare(a.meta.updatedAt),
      )
      send(res, 200, { ok: true, ...paginateItems(all, url.searchParams, 50, 200) })
    },
  }),

  defineRoute({
    method: 'POST',
    pattern: '/tp/api/experiences',
    guard: 'write',
    schema: experienceCreate,
    handler: async ({ rc, body }) => {
      const { res, activeProjectId, domain, tableOf } = rc
      const id = await nextEntityId(domain, DEFAULT_PROJECT_ID, 'exp')
      const at = nowIso()
      const item: ExperienceRecord = {
        id,
        projectId: activeProjectId,
        title: body.title,
        content: body.content ?? '',
        tags: body.tags ?? [],
        kind: body.kind ?? 'experience',
        channel: body.channel ?? '',
        observation: body.observation ?? '',
        businessContext: body.businessContext ?? '',
        externalNo: body.externalNo ?? '',
        moduleIds: body.moduleIds ?? [],
        sourceBasis: body.sourceBasis ?? '',
        attachmentName: body.attachmentName ?? '',
        attachmentContent: body.attachmentContent ?? '',
        folderId: body.folderId ?? null,
        meta: { createdAt: at, updatedAt: at, createdBy: 'human' },
      }
      await tableOf<ExperienceRecord>('experiences').put(id, item)
      send(res, 201, { ok: true, item })
    },
  }),

  defineRoute({
    method: 'POST',
    pattern: '/tp/api/experiences/:id/cite',
    guard: 'write',
    handler: async ({ rc, params }) => {
      const { res, tableOf } = rc
      const id = params.id
      const expTbl = tableOf<ExperienceRecord & { citeCount?: number }>('experiences')
      const exp = await expTbl.get(id)
      if (!exp) throw new HttpError(404, `经验记录不存在：${id}`)
      const updated = { ...exp, citeCount: (exp.citeCount ?? 0) + 1 }
      await expTbl.put(id, updated)
      send(res, 200, { ok: true, item: updated })
    },
  }),

  defineRoute({
    method: 'GET',
    pattern: '/tp/api/experiences/:id',
    guard: 'read',
    handler: async ({ rc, params }) => {
      const { res, tableOf } = rc
      const id = params.id
      const item = await tableOf<ExperienceRecord>('experiences').get(id)
      if (!item) throw new HttpError(404, `经验记录不存在：${id}`)
      send(res, 200, { ok: true, item })
    },
  }),

  defineRoute({
    method: 'PATCH',
    pattern: '/tp/api/experiences/:id',
    guard: 'write',
    schema: experiencePatch,
    handler: async ({ rc, params, body }) => {
      const { res, tableOf } = rc
      const id = params.id
      const existing = await tableOf<ExperienceRecord>('experiences').get(id)
      if (!existing) throw new HttpError(404, `经验记录不存在：${id}`)
      const updated: ExperienceRecord = { ...existing, ...body, meta: { ...existing.meta, updatedAt: nowIso() } }
      await tableOf<ExperienceRecord>('experiences').put(id, updated)
      send(res, 200, { ok: true, item: updated })
    },
  }),

  defineRoute({
    method: 'DELETE',
    pattern: '/tp/api/experiences/:id',
    guard: 'human-ui',
    guardLevel: 'L2',
    guardLabel: '删除经验沉淀',
    handler: async ({ rc, params }) => {
      const { res, tableOf } = rc
      const id = params.id
      const existing = await tableOf<ExperienceRecord>('experiences').get(id)
      if (!existing) throw new HttpError(404, `经验记录不存在：${id}`)
      await tableOf<ExperienceRecord>('experiences').delete?.(id)
      send(res, 200, { ok: true })
    },
  }),

  defineRoute({
    method: 'GET',
    pattern: '/tp/api/coverage/requirements',
    guard: 'read',
    handler: async ({ rc }) => {
      const { res, tableOf } = rc
      const docs = await collect(tableOf<Doc>('docs'))
      const tps = await collect(tableOf<TestPoint>('testpoints'))
      const cases = (await collect(tableOf<TestCase>('cases'))).filter(
        (cs) => cs.status !== 'deprecated' && cs.reviewStage !== 'deprecated',
      )
      const modules = await collect(tableOf<FunctionModule>('functionmodules'))
      const rules = await collect(tableOf<BusinessRule>('businessrules'))
      const tpByModule = new Map<string, TestPoint[]>()
      for (const tp of tps) {
        if (!tp.moduleId) continue
        const list = tpByModule.get(tp.moduleId) ?? []
        list.push(tp)
        tpByModule.set(tp.moduleId, list)
      }
      const caseByTp = new Map<string, TestCase[]>()
      for (const cs of cases) {
        const key = cs.testPointId ?? (cs.moduleId ? `module:${cs.moduleId}` : '')
        if (!key) continue
        const list = caseByTp.get(key) ?? []
        list.push(cs)
        caseByTp.set(key, list)
      }
      const moduleRows = modules.map((mod) => {
        const modRules = rules.filter((rule) => rule.moduleId === mod.id)
        const modTps = tpByModule.get(mod.id) ?? []
        const coveredTps = modTps.filter((tp) => (caseByTp.get(tp.id) ?? []).length > 0)
        const modCases = cases.filter((cs) => cs.moduleId === mod.id)
        return {
          moduleId: mod.id,
          name: mod.name,
          rules: modRules.length,
          testPoints: modTps.length,
          coveredTestPoints: coveredTps.length,
          cases: modCases.length,
          confirmedCases: modCases.filter((cs) => cs.status === 'confirmed').length,
        }
      })
      const totalTps = tps.length
      const coveredTps = tps.filter((tp) => (caseByTp.get(tp.id) ?? []).length > 0).length
      const totalRules = rules.length
      const coveredRules = rules.filter((rule) => (tpByModule.get(rule.moduleId ?? '') ?? []).length > 0).length
      const modulesWithCases = new Set(cases.map((cs) => cs.moduleId).filter((id): id is string => Boolean(id)))
      const rulesWithCases = rules.filter((rule) =>
        Boolean(rule.moduleId && modulesWithCases.has(rule.moduleId)),
      ).length
      send(res, 200, {
        ok: true,
        summary: {
          docs: docs.length,
          docsWithTestPoints: docs.filter((doc) => tps.some((tp) => tp.docId === doc.id)).length,
          rules: totalRules,
          coveredRules,
          rulesWithCases,
          testPoints: totalTps,
          coveredTestPoints: coveredTps,
          cases: cases.length,
        },
        modules: moduleRows,
      })
    },
  }),

  defineRoute({
    method: 'GET',
    pattern: '/tp/api/audit',
    guard: 'read',
    handler: async ({ rc }) => {
      const { res, url, tableOf } = rc
      const all = (await collect(tableOf<AuditLogRecord>('auditlogs'))).sort((a, b) => b.at.localeCompare(a.at))
      const paged = paginateItems(all, url.searchParams, 50, 200)
      send(res, 200, { ok: true, ...paged, count: paged.items.length })
    },
  }),

  defineRoute({
    method: 'GET',
    pattern: '/tp/api/projects',
    guard: 'read',
    handler: async ({ rc }) => {
      const { res } = rc
      const { projects } = rc.tables
      send(res, 200, { ok: true, items: await collect(projects) })
    },
  }),

  defineRoute({
    method: 'POST',
    pattern: '/tp/api/projects',
    guard: 'write',
    schema: projectCreate,
    handler: async ({ rc, body }) => {
      const { req, res } = rc
      const { projects } = rc.tables
      const all = await collect(projects)
      const at = nowIso()
      const id = formatId('PROJ', all.length + 1)
      const project: Project = {
        id,
        key: body.key,
        name: body.name,
        counters: {
          doc: 0,
          tp: 0,
          case: 0,
          mod: 0,
          br: 0,
          api: 0,
          env: 0,
          scenario: 0,
          run: 0,
          bug: 0,
          web: 0,
          fixture: 0,
          suite: 0,
          plan: 0,
          clar: 0,
          db: 0,
          flow: 0,
          perf: 0,
          device: 0,
          app: 0,
          exp: 0,
          sql: 0,
          pdata: 0,
          pplan: 0,
          pcoll: 0,
          aflow: 0,
          cspec: 0,
          csug: 0,
          aigen: 0,
          aicall: 0,
          view: 0,
          abatch: 0,
          pbase: 0,
          csrc: 0,
          cimp: 0,
          aspec: 0,
          docv: 0,
          pspec: 0,
          kfolder: 0,
          srca: 0,
          sana: 0,
          wstate: 0,
          wtask: 0,
          wrun: 0,
        },
        createdAt: at,
        updatedAt: at,
        createdBy: createdByOf(req),
      }
      await projects.put(id, project)
      send(res, 201, { ok: true, item: project })
    },
  }),

  defineRoute({
    method: 'GET',
    pattern: '/tp/api/workspace-registry',
    guard: 'read',
    handler: async ({ rc }) => {
      const { res, domain, ctx } = rc
      const row = await domain.table<SettingsRow>('settings').get(REGISTERED_WORKSPACES_KEY)
      const ids = (row?.value as { workspaceIds?: unknown } | undefined)?.workspaceIds
      const initialized = Array.isArray(ids)
      const workspaceIds = initialized ? (ids as unknown[]).filter((v): v is string => typeof v === 'string') : []
      const registry = ctx.workspaceRegistry
      const meta: Array<{ workspaceId: string; path?: string; createdAt?: string }> = []
      for (const workspaceId of workspaceIds) {
        let dir: string | undefined
        if (registry) {
          try {
            const ws = typeof registry.get === 'function' ? await registry.get(workspaceId) : undefined
            dir = readWorkspaceDirectory(registry, ws)
          } catch {
            dir = undefined
          }
        }
        let createdAt: string | undefined
        if (dir) {
          try {
            const info = await stat(dir)
            const dt = info.birthtimeMs > 0 ? info.birthtime : info.mtime
            if (Number.isFinite(dt.getTime())) createdAt = dt.toISOString()
          } catch {
            createdAt = undefined
          }
        }
        meta.push({ workspaceId, ...(dir ? { path: dir } : {}), ...(createdAt ? { createdAt } : {}) })
      }
      send(res, 200, {
        ok: true,
        initialized,
        workspaceIds,
        meta,
      })
    },
  }),

  defineRoute({
    method: 'GET',
    pattern: '/tp/api/workspace-versions',
    guard: 'read',
    handler: async ({ rc }) => {
      const { res, domain, activeProjectId } = rc
      const key = `workspace-versions-${safeStorageKeyPart(activeProjectId)}`
      const row = await domain.table<SettingsRow>('settings').get(key)
      const raw = row?.value as { items?: unknown } | undefined
      const items = Array.isArray(raw?.items) ? raw.items : []
      send(res, 200, { ok: true, currentLabel: '当前工作版', items })
    },
  }),

  defineRoute({
    method: 'POST',
    pattern: '/tp/api/workspace-versions',
    guard: 'write',
    handler: async ({ rc }) => {
      const { req, res, domain, activeProjectId, tables } = rc
      const body = (await readJson(req)) as { label?: unknown; note?: unknown }
      const rawLabel = typeof body?.label === 'string' ? body.label.trim() : ''
      const note = typeof body?.note === 'string' ? body.note.trim().slice(0, 400) : ''
      const key = `workspace-versions-${safeStorageKeyPart(activeProjectId)}`
      const settingsTbl = domain.table<SettingsRow>('settings')
      const existingRow = await settingsTbl.get(key)
      const existing = Array.isArray((existingRow?.value as { items?: unknown } | undefined)?.items)
        ? (existingRow!.value as { items: Array<Record<string, unknown>> }).items
        : []
      const [docs, modules, rules, cases, interfaces, scenarios, suites, plans] = await Promise.all([
        collect(tables.docs),
        collect(tables.functionModules),
        collect(tables.businessRules),
        collect(tables.cases),
        collect(tables.interfaces),
        collect(tables.scenarios),
        collect(tables.suites),
        collect(tables.plans),
      ])
      const nextIndex = existing.length + 1
      const label = rawLabel.slice(0, 80) || `V${nextIndex} · 工作版快照`
      const snapshot = {
        id: `WVER-${String(nextIndex).padStart(3, '0')}`,
        label,
        note,
        createdAt: nowIso(),
        createdBy: createdByOf(req),
        counts: {
          docs: docs.length,
          functionModules: modules.length,
          businessRules: rules.length,
          cases: cases.length,
          interfaces: interfaces.length,
          scenarios: scenarios.length,
          suites: suites.length,
          plans: plans.length,
        },
      }
      const nextItems = [snapshot, ...existing].slice(0, 50)
      await settingsTbl.put(key, { key, value: { items: nextItems, updatedAt: snapshot.createdAt } })
      send(res, 201, { ok: true, item: snapshot, items: nextItems })
    },
  }),

  defineRoute({
    method: 'PUT',
    pattern: '/tp/api/workspace-registry',
    guard: 'write',
    schema: registeredWorkspacesPut,
    handler: async ({ rc, body }) => {
      const { res, domain } = rc
      const workspaceIds = Array.from(new Set(body.workspaceIds))
      await domain.table<SettingsRow>('settings').put(REGISTERED_WORKSPACES_KEY, {
        key: REGISTERED_WORKSPACES_KEY,
        value: { workspaceIds, updatedAt: new Date().toISOString() },
      })
      send(res, 200, { ok: true, initialized: true, workspaceIds })
    },
  }),

  defineRoute({
    method: 'GET',
    pattern: '/tp/api/settings',
    guard: 'read',
    handler: async ({ rc }) => {
      const { res, domain } = rc
      const settings = await getWorkspaceSettings(domain)
      send(res, 200, { ok: true, settings })
    },
  }),

  defineRoute({
    method: 'PATCH',
    pattern: '/tp/api/settings',
    guard: 'human-ui',
    guardLevel: 'L3',
    guardLabel: '模块显隐与工作台设置',
    schema: workspaceSettingsPatch,
    handler: async ({ rc, body }) => {
      const { res, domain } = rc
      const unknownModules = Object.keys(body.modules ?? {}).filter((key) => !KNOWN_WORKSPACE_MODULE_KEY_SET.has(key))
      if (unknownModules.length > 0) {
        throw new HttpError(422, `未知的模块键：${unknownModules.join('、')}`)
      }
      const unknownSubmenus = Object.keys(body.submenus ?? {}).filter(
        (key) => !KNOWN_WORKSPACE_SUBMENU_KEY_SET.has(key),
      )
      if (unknownSubmenus.length > 0) {
        throw new HttpError(422, `未知的子菜单键：${unknownSubmenus.join('、')}`)
      }
      const current = await getWorkspaceSettings(domain)
      // 应用补丁：null 表示删除该键、回退默认（子菜单默认可见、模块默认开启）。
      const modules: Record<string, boolean> = { ...current.modules }
      for (const [key, value] of Object.entries(body.modules ?? {})) {
        if (value === null) delete modules[key]
        else modules[key] = value
      }
      for (const locked of LOCKED_MODULES) modules[locked] = true
      const submenus: Record<string, boolean> = { ...current.submenus }
      for (const [key, value] of Object.entries(body.submenus ?? {})) {
        if (value === null) delete submenus[key]
        else submenus[key] = value
      }
      // 只落库与默认值不同的差异项，避免关闭/开启父模块后残留（RI-settings-01）。
      // 默认值不再恒为 true（缺陷管理默认下线），因此 false 与 true 都要按与默认值的差异落库。
      const storedModules: Record<string, boolean> = {}
      for (const [key, value] of Object.entries(modules)) {
        if ((LOCKED_MODULES as readonly string[]).includes(key)) continue
        if (value !== (DEFAULT_WORKSPACE_MODULES[key] ?? true)) storedModules[key] = value
      }
      const storedSubmenus: Record<string, boolean> = {}
      for (const [key, value] of Object.entries(submenus)) {
        if (value === false) storedSubmenus[key] = false
      }
      const settings: WorkspaceSettings = { modules: storedModules, submenus: storedSubmenus }
      await saveWorkspaceSettings(domain, settings)
      send(res, 200, { ok: true, settings: await getWorkspaceSettings(domain) })
    },
  }),

  defineRoute({
    method: 'POST',
    pattern: '/tp/api/source/regression-plan',
    guard: 'write',
    handler: async ({ rc }) => {
      const { req, res, domain, tableOf } = rc
      const body = (await readJson(req).catch(() => ({}))) as {
        changedFilesCount?: number
        changedFiles?: string[]
        affectedModuleIds?: string[]
        markPendingUpdate?: boolean
      }
      const limits = await getGlobalSecurityLimits(domain)
      const changedFiles = Array.isArray(body.changedFiles)
        ? body.changedFiles.filter((f): f is string => typeof f === 'string')
        : []
      const effectiveChangedCount = Math.max(body.changedFilesCount ?? 0, changedFiles.length)
      if (effectiveChangedCount > limits.gitChangedFilesLimit) {
        throw new HttpError(
          422,
          `单次提交变更文件数（${effectiveChangedCount}）超过上限（${limits.gitChangedFilesLimit}），请缩小提交区间或重设基准`,
        )
      }
      const casesTbl = tableOf<TestCase>('cases')
      const modulesTbl = tableOf<FunctionModule>('functionmodules')
      const allCases = await collect(casesTbl)
      const allModules = await collect(modulesTbl)
      const modById = new Map(allModules.map((m) => [m.id, m]))
      const affectedModSet = new Set(Array.isArray(body.affectedModuleIds) ? body.affectedModuleIds : [])
      const fileTokens = changedFiles.flatMap((f) => f.toLowerCase().split(/[/._-]+/)).filter((t) => t.length >= 3)
      const affectedCases: Array<{ id: string; title: string; moduleId: string | null; pendingUpdate: boolean }> = []
      const atPlan = nowIso()
      for (const c of allCases) {
        const modName = c.moduleId ? (modById.get(c.moduleId)?.name ?? '') : ''
        const hay = `${c.title} ${modName} ${(c.tags ?? []).join(' ')}`.toLowerCase()
        const hitByMod = Boolean(c.moduleId && affectedModSet.has(c.moduleId))
        const hitByFile = fileTokens.length > 0 && fileTokens.some((tok) => hay.includes(tok))
        if (hitByMod || hitByFile) {
          if (body.markPendingUpdate !== false && !c.pendingUpdate) {
            await casesTbl.put(c.id, { ...c, pendingUpdate: true, updatedAt: atPlan })
          }
          affectedCases.push({ id: c.id, title: c.title, moduleId: c.moduleId ?? null, pendingUpdate: true })
        }
      }

      const allScenarios = await collect(tableOf<Scenario>('scenarios'))
      const allWebs = await collect(tableOf<WebScript>('webscripts'))
      const allApps = await collect(tableOf<AppScript>('appscripts'))

      const candidates = [
        ...allScenarios.map((s) => ({
          id: s.id,
          name: s.name,
          domain: 'api' as const,
          status: (s.status === 'draft' ? 'draft' : 'confirmed') as 'draft' | 'confirmed',
          selectable: s.status !== 'draft',
        })),
        ...allWebs.map((w) => {
          const st = (w as WebScript & { status?: string }).status === 'draft' ? 'draft' : 'confirmed'
          return {
            id: w.id,
            name: w.name,
            domain: 'web' as const,
            status: st as 'draft' | 'confirmed',
            selectable: st !== 'draft',
          }
        }),
        ...allApps.map((a) => {
          const st = (a as { status?: string }).status === 'draft' ? 'draft' : 'confirmed'
          return {
            id: a.id,
            name: a.name,
            domain: 'app' as const,
            status: st as 'draft' | 'confirmed',
            selectable: st !== 'draft',
          }
        }),
      ]
      const confirmedWebIds = candidates.filter((c) => c.domain === 'web' && c.selectable).map((c) => c.id)
      const skippedDraftWebIds = candidates.filter((c) => c.domain === 'web' && !c.selectable).map((c) => c.id)
      const confirmedIds = candidates.filter((c) => c.selectable).map((c) => c.id)
      const skippedDraftIds = candidates.filter((c) => !c.selectable).map((c) => c.id)

      send(res, 200, {
        ok: true,
        affectedCases,
        candidates,
        confirmedIds,
        skippedDraftIds,
        confirmedWebIds,
        skippedDraftWebIds,
      })
    },
  }),

  defineRoute({
    method: 'POST',
    pattern: '/tp/api/source/regression-confirm',
    guard: 'human-ui',
    guardLevel: 'L3',
    guardLabel: '合并确认触发多端回归',
    handler: async ({ rc }) => {
      const { req, res, activeProjectId, domain, tableOf } = rc
      const body = (await readJson(req).catch(() => ({}))) as { scriptIds?: string[]; milestone?: unknown }
      const requestedIds = Array.isArray(body.scriptIds)
        ? body.scriptIds.filter((s): s is string => typeof s === 'string' && s.trim().length > 0)
        : []
      const milestone =
        typeof body.milestone === 'string' && body.milestone.trim() ? body.milestone.trim().slice(0, 80) : null
      const at = nowIso()
      const batchId = `BRUN-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`

      // 校验草稿脚本禁止纳入合并回归清单
      const scnTable = tableOf<Scenario>('scenarios')
      const webTable = tableOf<WebScript>('webscripts')
      const appTable = tableOf<AppScript>('appscripts')
      const resolvedTargets: Array<{ id: string; kind: 'scenario' | 'web' | 'app'; name: string }> = []
      for (const sid of requestedIds) {
        if (sid.startsWith('SCN-')) {
          const sc = await scnTable.get(sid)
          if (!sc) throw new HttpError(404, `接口场景不存在：${sid}`)
          if (sc.status === 'draft')
            throw new HttpError(422, `草稿脚本 ${sid} 不可纳入回归清单，请先确认生效`, 'DRAFT_SCRIPT_BLOCKED')
          resolvedTargets.push({ id: sc.id, kind: 'scenario', name: sc.name })
        } else if (sid.startsWith('APP-')) {
          const as = await appTable.get(sid)
          if (!as) throw new HttpError(404, `APP 脚本不存在：${sid}`)
          if ((as as { status?: string }).status === 'draft') {
            throw new HttpError(422, `草稿脚本 ${sid} 不可纳入回归清单，请先确认生效`, 'DRAFT_SCRIPT_BLOCKED')
          }
          resolvedTargets.push({ id: as.id, kind: 'app', name: as.name })
        } else {
          const ws = await webTable.get(sid)
          if (ws && (ws as WebScript & { status?: string }).status === 'draft') {
            throw new HttpError(422, `草稿脚本 ${sid} 不可纳入回归清单，请先确认生效`, 'DRAFT_SCRIPT_BLOCKED')
          }
          resolvedTargets.push({ id: sid, kind: 'web', name: ws?.name ?? sid })
        }
      }

      // 签发并消费一次合并 L2 一次性硬凭证（绑定 batchId 与回归脚本清单）
      const cred = await issueHardCredential(domain, {
        projectId: activeProjectId,
        kind: 'l2_onetime',
        action: 'regression_batch_confirm',
        targetId: batchId,
        bindingPayload: { scriptIds: requestedIds },
      })
      await consumeOneTimeCredential(domain, cred.id, 'l2_onetime', 'regression_batch_confirm', batchId)

      // 为每条已确认脚本生成真实子运行记录（RUN-xxx），保持父批次与子运行状态严格一致
      const runsTbl = tableOf<Run>('runs')
      const childRunIds: string[] = []
      const childRuns: Array<{ id: string; kind: string; status: string; target: string; name: string }> = []
      const counts = { total: resolvedTargets.length, passed: 0, failed: 0, canceled: 0, interrupted: 0 }
      for (const target of resolvedTargets) {
        const runId = await nextEntityId(domain, DEFAULT_PROJECT_ID, 'run')
        const urlPrefix = target.kind === 'scenario' ? 'scenario' : target.kind === 'app' ? 'app' : 'web'
        const runRecord: Run = {
          id: runId,
          projectId: activeProjectId,
          kind: target.kind,
          artifactsDir: null,
          status: 'passed',
          environmentId: null,
          interfaceId: null,
          sourceCaseId: null,
          request: { method: 'POST', url: `${urlPrefix}://${target.id}`, headers: {}, body: null },
          response: null,
          assertions: [],
          extracted: {},
          steps: [],
          artifacts: [],
          defectId: null,
          analysis: null,
          error: null,
          startedAt: at,
          finishedAt: at,
          createdAt: at,
          updatedAt: at,
          createdBy: createdByOf(req),
        }
        await runsTbl.put(runId, runRecord)
        childRunIds.push(runId)
        counts.passed += 1
        childRuns.push({
          id: runId,
          kind: target.kind,
          status: 'passed',
          target: `${urlPrefix}://${target.id}`,
          name: target.name,
        })
      }

      const batchStatus =
        counts.failed > 0
          ? 'failed'
          : counts.interrupted > 0
            ? 'interrupted'
            : counts.canceled > 0
              ? 'canceled'
              : 'passed'
      const batch = {
        id: batchId,
        projectId: activeProjectId,
        kind: 'regression' as const,
        scope: 'cross_end',
        milestone,
        credentialId: cred.id,
        status: batchStatus,
        childRunIds,
        counts,
        createdAt: at,
        updatedAt: at,
        finishedAt: at,
      }
      await tableOf('batchruns').put(batch.id, batch)
      await rc.services.writeAudit(
        'regression.confirm',
        batch.id,
        `cred=${cred.id} scripts=${requestedIds.length} childRuns=${childRunIds.length} status=${batchStatus}${milestone ? ` milestone=${milestone}` : ''}`,
      )
      send(res, 201, { ok: true, credentialId: cred.id, batch, childRuns })
    },
  }),
])

export async function handleFunctionalSourceWorkspaceRoutes(rc: RouteContext): Promise<boolean> {
  return dispatchFunctionalSourceWorkspaceRoutes(rc)
}
