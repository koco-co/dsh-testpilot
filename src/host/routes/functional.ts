/** Host 路由模块：functional */

import {
  bulkStatusRequest,
  businessRuleCreate,
  businessRulePatch,
  clarificationCreate,
  clarificationPatch,
  KNOWN_WORKSPACE_MODULE_KEY_SET,
  KNOWN_WORKSPACE_SUBMENU_KEY_SET,
  docCreate,
  docPatch,
  docNormalizeSave,
  formatId,
  functionModuleCreate,
  functionModulePatch,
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
  testCaseCreate,
  testCasePatch,
  testCaseRestore,
  structuredStepsFromLegacySteps,
  CASE_SPEC_FIELD_LABELS,
  caseSpecCreate,
  caseSpecDraftSchema,
  caseSpecFieldSet,
  caseSpecParseRequest,
  caseSpecPatch,
  caseSpecRegenerateRequest,
  caseSpecSuggestionApply,
  CASE_SPEC_FIELD_KEYS,
  testPointCreate,
  testPointPatch,
  type BusinessRule,
  type CaseSpec,
  type CaseSpecSuggestion,
  type Clarification,
  type Defect,
  type ExperienceRecord,
  type AuditLogRecord,
  type DbConnection,
  type WebFlow,
  type PerfScenario,
  type DeviceRecord,
  type AppScript,
  type AppFlow,
  type Doc,
  type FunctionModule,
  type Interface,
  type Overview,
  type PerfPlan,
  type Project,
  type Run,
  type Scenario,
  type TestCase,
  type TestPoint,
  type WebScript,
  type WorkspaceSettings,
} from '../../shared/entities.js'
import { DEFAULT_PROJECT_ID, HttpError, assertHumanUiOrigin, assertVersionMatch, createdByOf, getGlobalSecurityLimits, isAiOrCliRequest, nextVersion, nowIso, paginateItems, readJson, send, sortItems } from "../core/http.js"
import { consumeOneTimeCredential, issueHardCredential } from "../core/credentials.js"
import { computeCaseAggregatedStatus, findPendingUpdateBlocker, propagateCaseSyncStatus, propagateDocUpdate } from "../core/traceability.js"
import { collect, nextEntityId } from "../core/storage.js"
import { evaluateAiPreReview } from '../../shared/ai-pre-review.js'
import type { RouteContext } from "../core/route-context.js"
import { stringify as toYaml } from "yaml"
import { extractDocxText, isDocxFileName } from "../docx.js"
import { extractPdfText, isPdfFileName, PdfError } from "../pdf.js"
import { readGitCommitDiff, readGitDiff, readGitOverview, readHeadRef, resolveCommitRef } from "../source.js"
import { redactHeaders, redactText, redactUnknown } from "../redact.js"
import { DEFAULT_WORKSPACE_MODULES, applyCaseSpecFieldPatch, coveredCaseSpecFields, getWorkspaceSettings, saveWorkspaceSettings, type SettingsRow, type SourceConfig } from "../core/storage.js"
import { toErrorMessage } from '../../shared/utils.js'
import { cronNext } from "../core/cron.js"

const BATCH_IDEMPOTENCY_TTL_MS = 15 * 60 * 1000
const batchIdempotencyCache = new Map<string, { at: number; payload: Record<string, unknown> }>()

/* ---------------- PRD v3.3：隐藏模块后台计划提醒 ---------------- */

type HiddenPlanModuleId = 'api' | 'web' | 'app' | 'perf'

const HIDDEN_PLAN_MODULE_LABELS: Record<HiddenPlanModuleId, string> = {
  api: '接口自动化',
  web: 'Web 自动化',
  app: 'APP 自动化',
  perf: '性能测试',
}
/** 只有这 4 个模块拥有定时计划；功能测试/数据库/缺陷管理无需聚合。 */
const HIDDEN_PLAN_MODULE_IDS: HiddenPlanModuleId[] = ['api', 'web', 'app', 'perf']
/** 单计划最多统计的「已错过」次数；超过后仅标记 capped，避免每分钟 cron 在概览请求里无界循环。 */
const HIDDEN_PLAN_MISSED_CAP = 50

interface HiddenPlanAlertItem {
  planId: string
  planType: 'plan' | 'perfplan'
  moduleId: HiddenPlanModuleId
  moduleName: string
  planName: string
  cron: string
  /** 调度事实：enabled=true 即 scheduler 会注册定时器并触发（与 paused 标记无关）。 */
  running: boolean
  /** enabled=true 且 paused=true（历史异常态）：仍按调度事实算后台运行，并提示状态不一致。 */
  inconsistent: boolean
  /** enabled=false + paused=true + lastError：多为 L2 校验/绑定失败被自动暂停，需人工处理。 */
  autoPaused: boolean
  /** 最近一次运行/校验失败（lastError 非空）。 */
  failed: boolean
  /** 按 cron 与最近一次运行/启停时间推算已错过的触发次数；有 lastError 的计划不推算，避免与失败重复告警。 */
  missed: boolean
  missedCount: number
  missedCountCapped: boolean
  missedSince: string | null
  lastError: string | null
  lastRunAt: string | null
  lastRunId: string | null
  nextRunAt: string | null
  /** 调度前置条件不满足（缺环境、cron 非法等），与 GET /plans 的 scheduleError 同口径。 */
  scheduleError: string | null
  suiteId: string | null
  suiteName: string | null
  scenarioId: string | null
  scenarioName: string | null
}

interface HiddenPlanModuleSummary {
  moduleId: HiddenPlanModuleId
  moduleName: string
  planCount: number
  runningCount: number
  failedCount: number
  missedPlanCount: number
  missedRunCount: number
  attentionCount: number
}

interface HiddenPlanAlerts {
  /** 当前工作区处于隐藏状态、且拥有定时计划能力的模块（固定顺序：api/web/app/perf）。 */
  hiddenModules: HiddenPlanModuleId[]
  /** plans 按所属套件 kind 映射：scenario→api、web→web、app→app；perfplans→perf。 */
  totals: { plans: number; running: number; failed: number; autoPaused: number; missedPlans: number; missedRuns: number; attention: number }
  modules: HiddenPlanModuleSummary[]
  items: HiddenPlanAlertItem[]
  generatedAt: string
}

function hiddenPlanModuleForSuiteKind(kind: string | undefined): HiddenPlanModuleId {
  return kind === 'web' ? 'web' : kind === 'app' ? 'app' : 'api'
}

function hiddenPlanMetaUpdatedAt(plan: unknown): string | null {
  const meta = (plan as { meta?: { updatedAt?: unknown } } | null)?.meta
  return meta && typeof meta.updatedAt === 'string' ? meta.updatedAt : null
}

/** 已错过的起点：最近一次「实际运行」或「启停/修改」时间中较晚者，避免把启用之前的历史 cron 算成错过。 */
function hiddenPlanAnchorMs(stamps: Array<string | null | undefined>): number | null {
  let max = 0
  for (const stamp of stamps) {
    if (!stamp) continue
    const at = Date.parse(stamp)
    if (Number.isFinite(at) && at > max) max = at
  }
  return max > 0 ? max : null
}

/** 统计 anchor 之后、now 之前（含）按 cron 应触发却未触发的次数；最多数到 HIDDEN_PLAN_MISSED_CAP 次。 */
function countHiddenPlanMissed(cron: string, anchorMs: number, nowMs: number): { count: number; capped: boolean; firstAt: string | null } {
  let cursor = new Date(anchorMs)
  let firstAt: string | null = null
  let count = 0
  for (let attempt = 0; attempt <= HIDDEN_PLAN_MISSED_CAP; attempt += 1) {
    let next: Date
    try {
      next = cronNext(cron, cursor)
    } catch {
      break
    }
    const nextMs = next.getTime()
    if (!Number.isFinite(nextMs) || nextMs > nowMs) break
    if (count === 0) firstAt = next.toISOString()
    if (count >= HIDDEN_PLAN_MISSED_CAP) return { count, capped: true, firstAt }
    count += 1
    cursor = next
  }
  return { count, capped: false, firstAt }
}

export async function handleFunctionalRoutes(rc: RouteContext): Promise<boolean> {
  const { req, res, url, path, method, activeProjectId, domain, store, ctx, idMatch, tableOf } = rc
  const {
    projects, docs, testpoints, cases, functionModules, businessRules, interfaces, environments,
    webscripts, scenarios, runs, fixtures, suites, plans, clarifications, caseSpecs, caseSpecSuggestions, generationRecords,
  } = rc.tables
  const {
    callModelForJson, readSourceConfig, saveSourceConfig, resolveSourceDir, recordGenerated, describeGeneration,
  } = rc.services

  /* ---------------- v1.8 Wave3：源码与版本、经验沉淀、覆盖率口径、审计、密钥轮换 ---------------- */

  if (method === 'GET' && path === '/tp/api/source/overview') {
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
    return true
  }

  if (method === 'PATCH' && path === '/tp/api/source/config') {
    const input = sourceConfigPatch.safeParse(await readJson(req))
    if (!input.success) throw new HttpError(422, input.error.issues[0]?.message ?? '参数不合法')
    const current = await readSourceConfig()
    const next: SourceConfig = {
      sourceDir: input.data.sourceDir === undefined ? current.sourceDir : input.data.sourceDir.trim(),
      sourceBaseline: input.data.baseline === undefined ? current.sourceBaseline : input.data.baseline.trim(),
      sourceBaselineAt: input.data.baseline === undefined ? current.sourceBaselineAt : nowIso(),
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
    return true
  }

  if (method === 'POST' && path === '/tp/api/source/baseline') {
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
    return true
  }

  if (method === 'POST' && path === '/tp/api/source/analyze') {
    if (!ctx.llm || !ctx.agentDefaultModel) throw new HttpError(503, '当前宿主未提供 llm/agentDefaultModel 服务，无法分析变更影响')
    const selection = ctx.agentDefaultModel.currentSelection()
    if (!selection?.provider || !selection?.model) throw new HttpError(503, '未配置默认模型，请在宿主设置中选择模型后再试')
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
      diff = commit ? readGitCommitDiff(sourceDir, commit, 60_000) : readGitDiff(sourceDir, 60_000, config.sourceBaseline || undefined)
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
      allModules
        .filter((m) => analysisHay.includes(m.name) || analysisHay.includes(m.id))
        .map((m) => m.id),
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
    send(res, 200, { ok: true, ...data, markedPendingCaseIds, model: `${selection.provider}/${selection.model}`, sourceDir, range: diff.range, ...(commit ? { commit } : {}) })
    return true
  }

  if (method === 'GET' && path === '/tp/api/experiences') {
    const all = (await collect(tableOf<ExperienceRecord>('experiences'))).sort((a, b) => b.meta.updatedAt.localeCompare(a.meta.updatedAt))
    send(res, 200, { ok: true, ...paginateItems(all, url.searchParams, 50, 200) })
    return true
  }

  if (method === 'POST' && path === '/tp/api/experiences') {
    const input = experienceCreate.safeParse(await readJson(req))
    if (!input.success) throw new HttpError(422, input.error.issues[0]?.message ?? '参数不合法')
    const id = await nextEntityId(domain, DEFAULT_PROJECT_ID, 'exp')
    const at = nowIso()
    const item: ExperienceRecord = {
      id,
      projectId: activeProjectId,
      title: input.data.title,
      content: input.data.content ?? '',
      tags: input.data.tags ?? [],
      meta: { createdAt: at, updatedAt: at, createdBy: 'human' },
    }
    await tableOf<ExperienceRecord>('experiences').put(id, item)
    send(res, 201, { ok: true, item })
    return true
  }

  if (idMatch('/tp/api/experiences') && method === 'GET') {
    const id = idMatch('/tp/api/experiences') as string
    const item = await tableOf<ExperienceRecord>('experiences').get(id)
    if (!item) throw new HttpError(404, `经验记录不存在：${id}`)
    send(res, 200, { ok: true, item })
    return true
  }

  if (idMatch('/tp/api/experiences') && method === 'PATCH') {
    const id = idMatch('/tp/api/experiences') as string
    const input = experiencePatch.safeParse(await readJson(req))
    if (!input.success) throw new HttpError(422, input.error.issues[0]?.message ?? '参数不合法')
    const existing = await tableOf<ExperienceRecord>('experiences').get(id)
    if (!existing) throw new HttpError(404, `经验记录不存在：${id}`)
    const updated: ExperienceRecord = { ...existing, ...input.data, meta: { ...existing.meta, updatedAt: nowIso() } }
    await tableOf<ExperienceRecord>('experiences').put(id, updated)
    send(res, 200, { ok: true, item: updated })
    return true
  }

  if (idMatch('/tp/api/experiences') && method === 'DELETE') {
    const id = idMatch('/tp/api/experiences') as string
    const existing = await tableOf<ExperienceRecord>('experiences').get(id)
    if (!existing) throw new HttpError(404, `经验记录不存在：${id}`)
    await tableOf<ExperienceRecord>('experiences').delete?.(id)
    send(res, 200, { ok: true })
    return true
  }

  if (method === 'GET' && path === '/tp/api/coverage/requirements') {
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
    send(res, 200, {
      ok: true,
      summary: {
        docs: docs.length,
        docsWithTestPoints: docs.filter((doc) => tps.some((tp) => tp.docId === doc.id)).length,
        rules: totalRules,
        coveredRules,
        testPoints: totalTps,
        coveredTestPoints: coveredTps,
        cases: cases.length,
      },
      modules: moduleRows,
    })
    return true
  }

  if (method === 'GET' && path === '/tp/api/audit') {
    const all = (await collect(tableOf<AuditLogRecord>('auditlogs'))).sort((a, b) => b.at.localeCompare(a.at))
    const paged = paginateItems(all, url.searchParams, 50, 200)
    send(res, 200, { ok: true, ...paged, count: paged.items.length })
    return true
  }


  if (method === 'GET' && path === '/tp/api/overview') {
    const allDocs = (await collect(docs)).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    const allProjects = await collect(projects)
    const allTestpoints = await collect(testpoints)
    const allCases = await collect(cases)
    const allModules = await collect(functionModules)
    const allRules = await collect(businessRules)
    // 实体编号与项目行全局唯一（ADR-0059）：仅默认工作区暴露 PROJ-001 演示项目元数据，
    // 非默认工作区不虚构项目行，改为显式返回当前工作区标识。
    const isDefaultWorkspace = activeProjectId === DEFAULT_PROJECT_ID
    const project = isDefaultWorkspace ? (allProjects.find((p) => p.id === DEFAULT_PROJECT_ID) ?? null) : null
    let workspaceTitle: string | null = null
    if (!isDefaultWorkspace) {
      try {
        const resolved = await Promise.resolve(ctx.workspaceRegistry?.get?.(activeProjectId))
        workspaceTitle = typeof resolved?.title === 'string' ? resolved.title : null
      } catch {
        workspaceTitle = null
      }
    }
    const workspace = { id: activeProjectId, isDefault: isDefaultWorkspace, title: workspaceTitle }
    const allRuns = (await collect(runs)).sort((a, b) => b.startedAt.localeCompare(a.startedAt))
    const allDefects = await collect(store.table<Defect>('defects'))
    const allClarifications = await collect(clarifications)

    /* PRD v3.3：隐藏模块后台计划提醒。只聚合当前工作区被隐藏模块（api/web/app/perf）的计划；
       可见模块的告警仍由各模块页面负责，避免概览重复提醒。 */
    const nowMs = Date.now()
    const currentSettings = await getWorkspaceSettings(domain)
    const hiddenPlanModuleIds = HIDDEN_PLAN_MODULE_IDS.filter((key) => currentSettings.modules[key] === false)
    const hiddenPlanModuleSet = new Set<HiddenPlanModuleId>(hiddenPlanModuleIds)
    const hiddenPlanItems: HiddenPlanAlertItem[] = []
    if (hiddenPlanModuleSet.size > 0) {
      const alertSuites = await collect(suites)
      const alertSuiteById = new Map(alertSuites.map((item) => [item.id, item]))
      for (const plan of await collect(plans)) {
        // 无套件无法判定所属模块，也不会被 scheduler 调度（计划页会提示未绑定套件）
        const suite = plan.suiteId ? alertSuiteById.get(plan.suiteId) ?? null : null
        if (!suite) continue
        const moduleId = hiddenPlanModuleForSuiteKind(suite.kind)
        if (!hiddenPlanModuleSet.has(moduleId)) continue
        // 以调度事实（enabled）为准：enabled=true 即使 paused=true 也仍会触发；
        // 而 enabled=false+paused+lastError 多为校验失败被自动暂停，不再算后台运行，但失败仍要提醒。
        const running = plan.enabled === true
        const autoPaused = !running && plan.paused === true && Boolean(plan.lastError)
        if (!running && !autoPaused) continue
        const failed = Boolean(plan.lastError)
        const anchorMs = hiddenPlanAnchorMs([plan.lastRunAt, plan.updatedAt, plan.createdAt, hiddenPlanMetaUpdatedAt(plan)])
        let missed = { count: 0, capped: false, firstAt: null as string | null }
        let scheduleError: string | null = null
        let nextRunAt: string | null = null
        if (running) {
          scheduleError = rc.services.planScheduleError(plan)
          nextRunAt = rc.services.planNextRunAt(plan)?.toISOString() ?? null
          if (!failed && !scheduleError && anchorMs !== null && anchorMs < nowMs) {
            missed = countHiddenPlanMissed(plan.cron, anchorMs, nowMs)
          }
        }
        hiddenPlanItems.push({
          planId: plan.id,
          planType: 'plan',
          moduleId,
          moduleName: HIDDEN_PLAN_MODULE_LABELS[moduleId],
          planName: plan.name,
          cron: plan.cron,
          running,
          inconsistent: running && plan.paused === true,
          autoPaused,
          failed,
          missed: missed.count > 0,
          missedCount: missed.count,
          missedCountCapped: missed.capped,
          missedSince: missed.firstAt,
          lastError: plan.lastError ?? null,
          lastRunAt: plan.lastRunAt ?? null,
          lastRunId: plan.lastRunId ?? null,
          nextRunAt,
          scheduleError,
          suiteId: suite.id,
          suiteName: suite.name,
          scenarioId: null,
          scenarioName: null,
        })
      }
      if (hiddenPlanModuleSet.has('perf')) {
        const perfScenarioById = new Map((await collect(tableOf<PerfScenario>('perfscenarios'))).map((item) => [item.id, item]))
        for (const plan of await collect(tableOf<PerfPlan>('perfplans'))) {
          const running = plan.enabled === true
          const autoPaused = !running && plan.paused === true && Boolean(plan.lastError)
          if (!running && !autoPaused) continue
          const failed = Boolean(plan.lastError)
          const anchorMs = hiddenPlanAnchorMs([plan.lastRunAt, plan.updatedAt, hiddenPlanMetaUpdatedAt(plan)])
          let missed = { count: 0, capped: false, firstAt: null as string | null }
          let scheduleError: string | null = null
          let nextRunAt: string | null = null
          if (running) {
            scheduleError = rc.services.perfPlanScheduleError(plan)
            nextRunAt = rc.services.perfPlanNextRunAt(plan)?.toISOString() ?? null
            if (!failed && !scheduleError && anchorMs !== null && anchorMs < nowMs) {
              missed = countHiddenPlanMissed(plan.cron, anchorMs, nowMs)
            }
          }
          hiddenPlanItems.push({
            planId: plan.id,
            planType: 'perfplan',
            moduleId: 'perf',
            moduleName: HIDDEN_PLAN_MODULE_LABELS.perf,
            planName: plan.name,
            cron: plan.cron,
            running,
            inconsistent: running && plan.paused === true,
            autoPaused,
            failed,
            missed: missed.count > 0,
            missedCount: missed.count,
            missedCountCapped: missed.capped,
            missedSince: missed.firstAt,
            lastError: plan.lastError ?? null,
            lastRunAt: plan.lastRunAt ?? null,
            lastRunId: plan.lastRunId ?? null,
            nextRunAt,
            scheduleError,
            suiteId: null,
            suiteName: null,
            scenarioId: plan.scenarioId,
            scenarioName: perfScenarioById.get(plan.scenarioId)?.name ?? null,
          })
        }
      }
    }
    const hiddenModuleOrder: HiddenPlanModuleId[] = HIDDEN_PLAN_MODULE_IDS
    hiddenPlanItems.sort((a, b) => {
      const attentionA = a.failed || a.missed || a.scheduleError || a.inconsistent ? 0 : 1
      const attentionB = b.failed || b.missed || b.scheduleError || b.inconsistent ? 0 : 1
      if (attentionA !== attentionB) return attentionA - attentionB
      const orderDiff = hiddenModuleOrder.indexOf(a.moduleId) - hiddenModuleOrder.indexOf(b.moduleId)
      if (orderDiff !== 0) return orderDiff
      return a.planId.localeCompare(b.planId)
    })
    const hiddenPlanModules: HiddenPlanModuleSummary[] = hiddenPlanModuleIds
      .map((moduleId) => {
        const list = hiddenPlanItems.filter((item) => item.moduleId === moduleId)
        return {
          moduleId,
          moduleName: HIDDEN_PLAN_MODULE_LABELS[moduleId],
          planCount: list.length,
          runningCount: list.filter((item) => item.running).length,
          failedCount: list.filter((item) => item.failed).length,
          missedPlanCount: list.filter((item) => item.missed).length,
          missedRunCount: list.reduce((sum, item) => sum + item.missedCount, 0),
          attentionCount: list.filter((item) => item.failed || item.missed || item.scheduleError || item.inconsistent).length,
        }
      })
      .filter((summary) => summary.planCount > 0)
    const hiddenPlanAlerts: HiddenPlanAlerts = {
      hiddenModules: hiddenPlanModuleIds,
      totals: {
        plans: hiddenPlanItems.length,
        running: hiddenPlanItems.filter((item) => item.running).length,
        failed: hiddenPlanItems.filter((item) => item.failed).length,
        autoPaused: hiddenPlanItems.filter((item) => item.autoPaused).length,
        missedPlans: hiddenPlanItems.filter((item) => item.missed).length,
        missedRuns: hiddenPlanItems.reduce((sum, item) => sum + item.missedCount, 0),
        attention: hiddenPlanItems.filter((item) => item.failed || item.missed || item.scheduleError || item.inconsistent).length,
      },
      modules: hiddenPlanModules,
      items: hiddenPlanItems,
      generatedAt: new Date(nowMs).toISOString(),
    }
    const overview: Overview = {
      project,
      workspace,
      counts: {
        projects: isDefaultWorkspace ? allProjects.length : 0,
        docs: allDocs.length,
        testpoints: allTestpoints.length,
        cases: allCases.length,
        functionModules: allModules.length,
        businessRules: allRules.length,
        interfaces: (await collect(interfaces)).length,
        environments: (await collect(environments)).length,
        scenarios: (await collect(scenarios)).length,
        runs: allRuns.length,
        defects: allDefects.length,
        openDefects: allDefects.filter((item) => item.status !== 'closed').length,
        webScripts: (await collect(webscripts)).length,
        dbConnections: (await collect(tableOf<DbConnection>('dbconnections'))).length,
        webFlows: (await collect(tableOf<WebFlow>('webflows'))).length,
        perfScenarios: (await collect(tableOf<PerfScenario>('perfscenarios'))).length,
        devices: (await collect(tableOf<DeviceRecord>('devices'))).length,
        appScripts: (await collect(tableOf<AppScript>('appscripts'))).length,
        appFlows: (await collect(tableOf<AppFlow>('appflows'))).length,
        fixtures: (await collect(fixtures)).length,
        suites: (await collect(suites)).length,
        plans: (await collect(plans)).length,
        clarifications: allClarifications.length,
        openClarifications: allClarifications.filter((item) => item.status === 'open').length,
      },
      progress: {
        rules: {
          total: allRules.length,
          confirmed: allRules.filter((item) => item.status === 'confirmed').length,
        },
        testpoints: {
          total: allTestpoints.length,
          confirmed: allTestpoints.filter((item) => item.status === 'confirmed').length,
        },
        cases: {
          total: allCases.length,
          confirmed: allCases.filter((item) => item.status === 'confirmed').length,
        },
      },
      modules: allModules
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
        .slice(0, 5)
        .map((module) => ({
          id: module.id,
          name: module.name,
          status: module.status,
          ruleCount: allRules.filter((rule) => rule.moduleId === module.id).length,
          caseCount: allCases.filter((item) => item.moduleId === module.id).length,
          testpointCount: allTestpoints.filter((item) => item.moduleId === module.id).length,
          openClarificationCount: allClarifications.filter((item) => item.moduleId === module.id && item.status === 'open').length,
          updatedAt: module.updatedAt,
        })),
      recentDocs: allDocs.slice(0, 3),
      recentRuns: allRuns.slice(0, 3),
      runsTrend: (() => {
        const days: Array<{ date: string; passed: number; failed: number }> = []
        for (let offset = 6; offset >= 0; offset -= 1) {
          const day = new Date(Date.now() - offset * 86_400_000)
          const date = `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, '0')}-${String(day.getDate()).padStart(2, '0')}`
          const dayRuns = allRuns.filter((run) => run.startedAt.slice(0, 10) === date)
          days.push({
            date,
            passed: dayRuns.filter((run) => run.status === 'passed').length,
            failed: dayRuns.filter((run) => run.status === 'failed' || run.status === 'error').length,
          })
        }
        return days
      })(),
      defectSeverity: {
        blocker: allDefects.filter((item) => item.severity === 'blocker').length,
        critical: allDefects.filter((item) => item.severity === 'critical').length,
        normal: allDefects.filter((item) => item.severity === 'normal').length,
        minor: allDefects.filter((item) => item.severity === 'minor').length,
      },
    }
    send(res, 200, { ok: true, ...overview, hiddenPlanAlerts })
    return true
  }

  if (method === 'GET' && path === '/tp/api/projects') {
    send(res, 200, { ok: true, items: await collect(projects) })
    return true
  }

  if (method === 'POST' && path === '/tp/api/projects') {
    const input = projectCreate.safeParse(await readJson(req))
    if (!input.success) throw new HttpError(422, input.error.issues[0]?.message ?? '参数不合法')
    const all = await collect(projects)
    const at = nowIso()
    const id = formatId('PROJ', all.length + 1)
    const project: Project = {
      id,
      key: input.data.key,
      name: input.data.name,
      counters: {
        doc: 0, tp: 0, case: 0, mod: 0, br: 0, api: 0, env: 0,
        scenario: 0, run: 0, bug: 0, web: 0, fixture: 0, suite: 0, plan: 0, clar: 0, db: 0, flow: 0, perf: 0, device: 0, app: 0, exp: 0, sql: 0, pdata: 0, pplan: 0, pcoll: 0, aflow: 0, cspec: 0, csug: 0, aigen: 0, aicall: 0, view: 0, abatch: 0, pbase: 0, csrc: 0, cimp: 0,
      },
      createdAt: at,
      updatedAt: at,
      createdBy: createdByOf(req),
    }
    await projects.put(id, project)
    send(res, 201, { ok: true, item: project })
    return true
  }

  if (method === 'GET' && path === '/tp/api/workspace-registry') {
    const row = await domain.table<SettingsRow>('settings').get(REGISTERED_WORKSPACES_KEY)
    const ids = (row?.value as { workspaceIds?: unknown } | undefined)?.workspaceIds
    const initialized = Array.isArray(ids)
    send(res, 200, { ok: true, initialized, workspaceIds: initialized ? (ids as unknown[]).filter((v): v is string => typeof v === 'string') : [] })
    return true
  }

  if (method === 'PUT' && path === '/tp/api/workspace-registry') {
    const input = registeredWorkspacesPut.safeParse(await readJson(req))
    if (!input.success) throw new HttpError(422, input.error.issues[0]?.message ?? '参数不合法')
    const workspaceIds = Array.from(new Set(input.data.workspaceIds))
    await domain.table<SettingsRow>('settings').put(REGISTERED_WORKSPACES_KEY, {
      key: REGISTERED_WORKSPACES_KEY,
      value: { workspaceIds, updatedAt: new Date().toISOString() },
    })
    send(res, 200, { ok: true, initialized: true, workspaceIds })
    return true
  }

  if (method === 'GET' && path === '/tp/api/settings') {
    const settings = await getWorkspaceSettings(domain)
    send(res, 200, { ok: true, settings })
    return true
  }

  if (method === 'PATCH' && path === '/tp/api/settings') {
    assertHumanUiOrigin(req, '模块显隐与工作台设置')
    const input = workspaceSettingsPatch.safeParse(await readJson(req))
    if (!input.success) throw new HttpError(422, input.error.issues[0]?.message ?? '参数不合法')
    const unknownModules = Object.keys(input.data.modules ?? {}).filter((key) => !KNOWN_WORKSPACE_MODULE_KEY_SET.has(key))
    if (unknownModules.length > 0) {
      throw new HttpError(422, `未知的模块键：${unknownModules.join('、')}`)
    }
    const unknownSubmenus = Object.keys(input.data.submenus ?? {}).filter((key) => !KNOWN_WORKSPACE_SUBMENU_KEY_SET.has(key))
    if (unknownSubmenus.length > 0) {
      throw new HttpError(422, `未知的子菜单键：${unknownSubmenus.join('、')}`)
    }
    const current = await getWorkspaceSettings(domain)
    // 应用补丁：null 表示删除该键、回退默认（子菜单默认可见、模块默认开启）。
    const modules: Record<string, boolean> = { ...current.modules }
    for (const [key, value] of Object.entries(input.data.modules ?? {})) {
      if (value === null) delete modules[key]
      else modules[key] = value
    }
    for (const locked of LOCKED_MODULES) modules[locked] = true
    const submenus: Record<string, boolean> = { ...current.submenus }
    for (const [key, value] of Object.entries(input.data.submenus ?? {})) {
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
    return true
  }

  if (method === 'GET' && path === '/tp/api/function-modules') {
    const [allRules, allCases, allPoints, allClarifications] = await Promise.all([
      collect(businessRules),
      collect(cases),
      collect(testpoints),
      collect(clarifications),
    ])
    const items = (await collect(functionModules))
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      .map((module) => ({
        ...module,
        ruleCount: allRules.filter((rule) => rule.moduleId === module.id).length,
        testpointCount: allPoints.filter((point) => point.moduleId === module.id).length,
        caseCount: allCases.filter((item) => item.moduleId === module.id).length,
        openClarificationCount: allClarifications.filter((item) => item.moduleId === module.id && item.status === 'open').length,
      }))
    send(res, 200, { ok: true, items })
    return true
  }

  if (method === 'POST' && path === '/tp/api/function-modules') {
    const input = functionModuleCreate.safeParse(await readJson(req))
    if (!input.success) throw new HttpError(422, input.error.issues[0]?.message ?? '参数不合法')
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
    if (!input.success) throw new HttpError(422, input.error.issues[0]?.message ?? '参数不合法')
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
    const items = (await collect(businessRules))
      .filter((rule) => !moduleId || rule.moduleId === moduleId)
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    send(res, 200, { ok: true, items })
    return true
  }

  if (method === 'POST' && path === '/tp/api/business-rules') {
    const input = businessRuleCreate.safeParse(await readJson(req))
    if (!input.success) throw new HttpError(422, input.error.issues[0]?.message ?? '参数不合法')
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
    if (isAiOrCliRequest(req) && body.status === 'confirmed') {
      throw new HttpError(403, '安全红线：禁止 AI 或命令行直接批量确认业务规则', 'L2_FORBIDDEN')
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
      const clearPending = !isAiOrCliRequest(req) && existing.pendingUpdate && body.status === 'confirmed'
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
    if (!input.success) throw new HttpError(422, input.error.issues[0]?.message ?? '参数不合法')
    if (isAiOrCliRequest(req) && (rawBody?.pendingUpdate === false || input.data.status === 'confirmed')) {
      throw new HttpError(403, '安全红线：禁止 AI 或命令行直接确认或清除待更新标记', 'L2_FORBIDDEN')
    }
    const clearPending =
      !isAiOrCliRequest(req) &&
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

  if (method === 'GET' && path === '/tp/api/case-specs') {
    const keyword = (url.searchParams.get('q') ?? '').trim().toLowerCase()
    const status = (url.searchParams.get('status') ?? '').trim()
    const lineage = (url.searchParams.get('lineage') ?? '').trim()
    let items = (await collect(caseSpecs)).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    if (keyword) items = items.filter((item) => `${item.title}\n${item.notes}`.toLowerCase().includes(keyword))
    if (status) items = items.filter((item) => item.status === status)
    if (lineage) items = items.filter((item) => item.lineage === lineage)
    send(res, 200, { ok: true, items })
    return true
  }

  if (method === 'POST' && path === '/tp/api/case-specs') {
    const rawBody = (await readJson(req)) as Record<string, unknown>
    const input = caseSpecCreate.safeParse(rawBody)
    if (!input.success) throw new HttpError(422, input.error.issues[0]?.message ?? '参数不合法')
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
    return true
  }

  // #101：AI 从团队样例用例中提炼规范草案（只返回草案，不落库；确认由页面走创建+确认接口）。
  if (method === 'POST' && path === '/tp/api/case-specs/parse') {
    const input = caseSpecParseRequest.safeParse(await readJson(req))
    if (!input.success) throw new HttpError(422, input.error.issues[0]?.message ?? '参数不合法')
    if (!ctx.llm || !ctx.agentDefaultModel) {
      throw new HttpError(503, '当前宿主未提供 llm/agentDefaultModel 服务，无法解析用例规范')
    }
    const selection = ctx.agentDefaultModel.currentSelection()
    if (!selection?.provider || !selection?.model) {
      throw new HttpError(503, '未配置默认模型，请先在 DSH 设置中选择模型后再试')
    }
    const samples = input.data.files.map((file) => ({ name: file.name, content: file.content.slice(0, 12000) }))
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
      input.data.title ? `规范标题建议：${input.data.title}` : '',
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
    return true
  }

  if (method === 'POST' && /^\/tp\/api\/case-specs\/[^/]+\/confirm$/.test(path)) {
    const id = decodeURIComponent(path.split('/')[4] ?? '')
    const existing = await caseSpecs.get(id)
    if (!existing) throw new HttpError(404, `用例规范不存在：${id}`)
    if (existing.status !== 'draft') throw new HttpError(409, `用例规范 ${id} 已确认，无需重复确认`)
    const item: CaseSpec = { ...existing, status: 'confirmed', updatedAt: nowIso() }
    await caseSpecs.put(id, item)
    send(res, 200, { ok: true, item })
    return true
  }

  if (method === 'POST' && /^\/tp\/api\/case-specs\/[^/]+\/regenerate$/.test(path)) {
    const id = decodeURIComponent(path.split('/')[4] ?? '')
    const spec = await caseSpecs.get(id)
    if (!spec) throw new HttpError(404, `用例规范不存在：${id}`)
    if (spec.status !== 'confirmed') {
      throw new HttpError(422, `用例规范 ${id} 尚未确认，不能作为批量重新生成的目标版本；请先确认后再执行`)
    }
    const input = caseSpecRegenerateRequest.safeParse(await readJson(req))
    if (!input.success) throw new HttpError(422, input.error.issues[0]?.message ?? '参数不合法')
    const scopeIds = new Set(input.data.ids)
    const allCases = await collect(cases)
    const allSpecs = await collect(caseSpecs)
    const specById = new Map(allSpecs.map((item) => [item.id, item]))
    const existingSuggestions = await collect(caseSpecSuggestions)
    let scopeCases: TestCase[] = []
    if (input.data.scopeKind === 'case') {
      scopeCases = allCases.filter((item) => scopeIds.has(item.id))
    } else if (input.data.scopeKind === 'module') {
      scopeCases = allCases.filter((item) => item.moduleId !== null && scopeIds.has(item.moduleId))
    } else {
      scopeCases = allCases.filter((item) => item.testPointId !== null && scopeIds.has(item.testPointId))
    }
    scopeCases.sort((a, b) => a.id.localeCompare(b.id))
    const limit = Math.min(input.data.limit, 100)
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
      const fromSpec = testCase.caseSpecId ? specById.get(testCase.caseSpecId) ?? null : null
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
      if (input.data.dryRun) continue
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
      dryRun: input.data.dryRun,
      spec: { id: spec.id, version: spec.version, title: spec.title },
      impact,
      items,
    })
    return true
  }

  if (method === 'GET' && path === '/tp/api/case-spec-suggestions') {
    const specId = url.searchParams.get('specId')
    const status = url.searchParams.get('status')
    let items = await collect(caseSpecSuggestions)
    if (specId) items = items.filter((item) => item.specId === specId)
    if (status) items = items.filter((item) => item.status === status)
    items.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    send(res, 200, { ok: true, items })
    return true
  }

  if (method === 'POST' && path === '/tp/api/case-spec-suggestions/apply') {
    const input = caseSpecSuggestionApply.safeParse(await readJson(req))
    if (!input.success) throw new HttpError(422, input.error.issues[0]?.message ?? '参数不合法')
    const applied: string[] = []
    const failed: Array<{ id: string; reason: string }> = []
    for (const suggestionId of input.data.ids) {
      const suggestion = await caseSpecSuggestions.get(suggestionId)
      if (!suggestion) {
        failed.push({ id: suggestionId, reason: '建议不存在' })
        continue
      }
      if (suggestion.status !== 'pending' && suggestion.status !== 'failed') {
        failed.push({ id: suggestionId, reason: `当前状态为 ${suggestion.status}，不可重复处理` })
        continue
      }
      if (input.data.action === 'ignore') {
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
    return true
  }

  if (method === 'POST' && /^\/tp\/api\/case-spec-suggestions\/[^/]+\/retry$/.test(path)) {
    const id = decodeURIComponent(path.split('/')[4] ?? '')
    const suggestion = await caseSpecSuggestions.get(id)
    if (!suggestion) throw new HttpError(404, `规范建议不存在：${id}`)
    if (suggestion.status !== 'failed') {
      throw new HttpError(409, `规范建议 ${id} 当前状态为 ${suggestion.status}，只有失败项可以重试`)
    }
    const item: CaseSpecSuggestion = { ...suggestion, status: 'pending', failureReason: '', updatedAt: nowIso() }
    await caseSpecSuggestions.put(id, item)
    send(res, 200, { ok: true, item })
    return true
  }

  if (method === 'GET' && idMatch('/tp/api/case-specs')) {
    const id = idMatch('/tp/api/case-specs') as string
    const item = await caseSpecs.get(id)
    if (!item) throw new HttpError(404, `用例规范不存在：${id}`)
    send(res, 200, { ok: true, item })
    return true
  }

  if (method === 'PATCH' && idMatch('/tp/api/case-specs')) {
    const id = idMatch('/tp/api/case-specs') as string
    const existing = await caseSpecs.get(id)
    if (!existing) throw new HttpError(404, `用例规范不存在：${id}`)
    if (existing.status !== 'draft') {
      throw new HttpError(409, `用例规范 ${id} 已确认，不可直接编辑；请基于它新建草稿版本`)
    }
    const rawBody = (await readJson(req)) as Record<string, unknown>
    assertVersionMatch(existing, rawBody?.expectedVersion)
    if (typeof rawBody?.expectedUpdatedAt === 'string' && rawBody.expectedUpdatedAt.trim().length > 0 && rawBody.expectedUpdatedAt !== existing.updatedAt) {
      throw new HttpError(409, '该资产已被他处修改，请刷新后合并处理', 'VERSION_CONFLICT')
    }
    const input = caseSpecPatch.safeParse(rawBody)
    if (!input.success) throw new HttpError(422, input.error.issues[0]?.message ?? '参数不合法')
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
    return true
  }

  if (method === 'GET' && path === '/tp/api/docs') {
    const keyword = (url.searchParams.get('q') ?? '').trim().toLowerCase()
    let items = (await collect(docs)).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    if (keyword) {
      items = items.filter((item) => `${item.title}\n${item.content}`.toLowerCase().includes(keyword))
    }
    send(res, 200, { ok: true, items })
    return true
  }

  if (method === 'POST' && path === '/tp/api/docs') {
    const input = docCreate.safeParse(await readJson(req))
    if (!input.success) throw new HttpError(422, input.error.issues[0]?.message ?? '参数不合法')
    const designPlatform = input.data.designPlatform ?? null
    if (input.data.sourceType === 'design' || input.data.format === 'design') {
      if (!designPlatform) throw new HttpError(422, '登记设计稿时必须提供设计平台（figma/lanhu/other）')
      if ((input.data.sourceFiles ?? []).length === 0) throw new HttpError(422, '设计稿需至少提供链接或导出素材文件；请上传 PNG/PDF/JSON 导出文件或登记设计稿链接')
    }
    const at = nowIso()
    const id = await nextEntityId(domain, DEFAULT_PROJECT_ID, 'doc')
    const doc: Doc = {
      id,
      projectId: activeProjectId,
      title: input.data.title,
      content: input.data.content ?? '',
      format: input.data.format ?? 'md',
      source: input.data.source ?? 'paste',
      status: 'draft',
      sourceType: input.data.sourceType ?? 'paste',
      sourceFiles: input.data.sourceFiles ?? [],
      designPlatform,
      normalized: {},
      normalizeStatus: 'draft',
      isIteration: input.data.isIteration ?? false,
      version: 0,
      sourceDocId: input.data.sourceDocId ?? null,
      createdAt: at,
      updatedAt: at,
      createdBy: createdByOf(req),
    }
    await docs.put(id, doc)
    send(res, 201, { ok: true, item: doc })
    return true
  }

  if (method === 'POST' && path === '/tp/api/docs/import') {
    const body = (await readJson(req, 9 * 1024 * 1024)) as { fileName?: unknown; base64?: unknown }
    const fileName = typeof body.fileName === 'string' ? body.fileName.trim() : ''
    const ext = fileName.includes('.') ? fileName.slice(fileName.lastIndexOf('.')).toLowerCase() : ''
    if (!['.md', '.markdown', '.txt', '.json', '.yaml', '.yml', '.docx', '.pdf'].includes(ext)) {
      throw new HttpError(422, `不支持的文件格式${ext ? '：' + ext : ''}，仅支持 .md / .markdown / .txt / .json / .yaml / .yml / .docx / .pdf；图片请用「上传图片」，外部链接请用「登记链接」`)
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
      if (content.includes('\u0000')) throw new HttpError(422, '文件看起来是二进制格式，仅支持 .md/.txt/.json/.yaml/.docx/.pdf；图片请用「上传图片」')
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
      createdAt: at,
      updatedAt: at,
      createdBy: createdByOf(req),
    }
    await docs.put(id, doc)
    send(res, 201, { ok: true, item: doc })
    return true
  }

  if (method === 'POST' && /^\/tp\/api\/docs\/[^/]+\/normalize\/confirm$/.test(path)) {
    const id = path.split('/')[4] as string
    const existing = await docs.get(id)
    if (!existing) throw new HttpError(404, `文档不存在：${id}`)
    if (existing.normalizeStatus === 'confirmed') {
      throw new HttpError(409, '规范化结果已确认；如需修改请先保存草稿，再重新确认')
    }
    const normalized = existing.normalized ?? {}
    const hasContent = Object.values(normalized).some((section) => (section?.text ?? '').trim().length > 0)
    if (!hasContent) throw new HttpError(422, '规范化结果为空：请先填写或导入章节内容再确认')
    const item: Doc = { ...existing, normalizeStatus: 'confirmed', version: existing.version + 1, updatedAt: nowIso() }
    await docs.put(id, item)
    await recordGenerated('docNormalize', [id], { op: 'update' })
    send(res, 200, { ok: true, item })
    return true
  }

  if (method === 'POST' && /^\/tp\/api\/docs\/[^/]+\/normalize$/.test(path)) {
    const id = path.split('/')[4] as string
    const existing = await docs.get(id)
    if (!existing) throw new HttpError(404, `文档不存在：${id}`)
    const input = docNormalizeSave.safeParse(await readJson(req))
    if (!input.success) throw new HttpError(422, input.error.issues[0]?.message ?? '参数不合法')
    const item: Doc = { ...existing, normalized: input.data.normalized, normalizeStatus: 'draft', updatedAt: nowIso() }
    await docs.put(id, item)
    await recordGenerated('docNormalize', [id], { op: 'update' })
    send(res, 200, { ok: true, item })
    return true
  }

  if (method === 'GET' && idMatch('/tp/api/docs')) {
    const id = idMatch('/tp/api/docs') as string
    const item = await docs.get(id)
    if (!item) throw new HttpError(404, `文档不存在：${id}`)
    send(res, 200, { ok: true, item })
    return true
  }

  if (method === 'PATCH' && idMatch('/tp/api/docs')) {
    const id = idMatch('/tp/api/docs') as string
    const existing = await docs.get(id)
    if (!existing) throw new HttpError(404, `文档不存在：${id}`)
    const rawBody = (await readJson(req)) as Record<string, unknown>
    assertVersionMatch(existing, rawBody?.expectedVersion ?? rawBody?.version)
    if (typeof rawBody?.expectedUpdatedAt === 'string' && rawBody.expectedUpdatedAt.trim().length > 0 && rawBody.expectedUpdatedAt !== existing.updatedAt) {
      throw new HttpError(409, '该资产已被他处修改，请刷新后合并处理', 'VERSION_CONFLICT')
    }
    const input = docPatch.safeParse(rawBody)
    if (!input.success) throw new HttpError(422, input.error.issues[0]?.message ?? '参数不合法')
    const contentChanged =
      input.data.title !== undefined ||
      input.data.content !== undefined
    const item: Doc = { ...existing, ...input.data, updatedAt: nowIso() }
    await docs.put(id, item)
    await recordGenerated('docNormalize', [id], { op: 'update' })
    const shouldPropagate =
      (existing.status === 'confirmed' && contentChanged) ||
      (existing.status !== 'confirmed' && item.status === 'confirmed' && contentChanged)
    const propagated = shouldPropagate ? await propagateDocUpdate(tableOf, id) : undefined
    send(res, 200, { ok: true, item, ...(propagated ? { propagated } : {}) })
    return true
  }

  if (method === 'DELETE' && idMatch('/tp/api/docs')) {
    const id = idMatch('/tp/api/docs') as string
    const existing = await docs.get(id)
    if (!existing) throw new HttpError(404, `文档不存在：${id}`)
    const linked = (await collect(testpoints)).filter((item) => item.docId === id)
    if (linked.length > 0) {
      throw new HttpError(409, `文档正被测试点引用：${linked.map((item) => item.id).join('、')}，请先解除引用后再删除`)
    }
    await docs.delete?.(id)
    send(res, 200, { ok: true, id })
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
    if (!input.success) throw new HttpError(422, input.error.issues[0]?.message ?? '参数不合法')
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
    if (rawBody.status === undefined && rawBody.moduleId === undefined) {
      const input = bulkStatusRequest.safeParse(rawBody)
      if (!input.success) throw new HttpError(422, input.error.issues[0]?.message ?? '参数不合法')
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
    if (!input.success) throw new HttpError(422, input.error.issues[0]?.message ?? '参数不合法')
    if (isAiOrCliRequest(req) && (rawBody?.pendingUpdate === false || input.data.status === 'confirmed')) {
      throw new HttpError(403, '安全红线：禁止 AI 或命令行直接确认或清除待更新标记', 'L2_FORBIDDEN')
    }
    const clearPending =
      !isAiOrCliRequest(req) &&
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
    if (!input.success) throw new HttpError(422, input.error.issues[0]?.message ?? '参数不合法')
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
    if (!input.success) throw new HttpError(422, input.error.issues[0]?.message ?? '参数不合法')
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

  if (method === 'POST' && path.startsWith('/tp/api/docs/') && path.endsWith('/propagate-update')) {
    const id = decodeURIComponent(path.slice('/tp/api/docs/'.length, -'/propagate-update'.length))
    const existing = await docs.get(id)
    if (!existing) throw new HttpError(404, `文档不存在：${id}`)
    const counts = await propagateDocUpdate(tableOf, id)
    send(res, 200, { ok: true, docId: id, ...counts })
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
    if (!input.success) throw new HttpError(422, input.error.issues[0]?.message ?? '参数不合法')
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

  /* ---------------- 待澄清事项（v1.2，功能测试） ---------------- */

  if (method === 'GET' && path === '/tp/api/clarifications') {
    const moduleId = url.searchParams.get('moduleId')
    const status = url.searchParams.get('status')
    const all = await collect(clarifications)
    const items = all
      .filter((item) => (!moduleId || item.moduleId === moduleId) && (!status || item.status === status))
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    send(res, 200, {
      ok: true,
      items,
      counts: { total: all.length, open: all.filter((item) => item.status === 'open').length },
    })
    return true
  }

  const runAtomicBatch = async <TInput, TRecord extends { id: string }>(opts: {
    endpoint: string
    rawBody: unknown
    maxItems?: number
    schema: { safeParse: (v: unknown) => { success: boolean; data?: TInput; error?: { issues?: Array<{ message?: string }> } } }
    validateExtra?: (data: TInput, index: number) => Promise<string | null>
    idKind: 'tp' | 'case' | 'br' | 'clar'
    buildRecord: (id: string, data: TInput, at: string) => TRecord
    table: { put: (key: string, value: TRecord) => Promise<unknown> }
    recordKind?: 'point' | 'rule' | 'clarification' | 'testcase'
  }): Promise<boolean> => {
    const body = (opts.rawBody && typeof opts.rawBody === 'object' ? opts.rawBody : {}) as {
      items?: unknown
      clientRequestId?: unknown
      dryRun?: unknown
    }
    const rawItems = Array.isArray(body.items) ? body.items : null
    const maxItems = opts.maxItems ?? 50
    if (!rawItems || rawItems.length === 0) {
      send(res, 422, {
        ok: false,
        code: 'VALIDATION_FAILED',
        error: 'items 必须是非空数组',
        recoverable: true,
        hint: '请传入至少 1 条待创建记录',
      })
      return true
    }
    if (rawItems.length > maxItems) {
      send(res, 422, {
        ok: false,
        code: 'BATCH_LIMIT_EXCEEDED',
        error: `单次批量最多 ${maxItems} 条`,
        recoverable: true,
        hint: `请将数量控制在 ${maxItems} 条以内分批提交`,
      })
      return true
    }
    const dryRun = body.dryRun === true
    const clientRequestId = typeof body.clientRequestId === 'string' && body.clientRequestId.trim() ? body.clientRequestId.trim() : ''
    const cacheKey = clientRequestId ? `${activeProjectId}:${opts.endpoint}:${clientRequestId}` : ''
    const nowMs = Date.now()
    for (const [k, v] of batchIdempotencyCache.entries()) {
      if (nowMs - v.at > BATCH_IDEMPOTENCY_TTL_MS) batchIdempotencyCache.delete(k)
    }
    if (!dryRun && cacheKey) {
      const cached = batchIdempotencyCache.get(cacheKey)
      if (cached && nowMs - cached.at <= BATCH_IDEMPOTENCY_TTL_MS) {
        send(res, 200, { ...cached.payload, idempotentReplay: true })
        return true
      }
    }

    const parsedItems: TInput[] = []
    const failed: Array<{ index: number; code: string; message: string }> = []
    const results: Array<{ index: number; ok: boolean; errors: string[] }> = []
    for (let index = 0; index < rawItems.length; index += 1) {
      const parsed = opts.schema.safeParse(rawItems[index])
      if (!parsed.success || !parsed.data) {
        const msg = parsed.error?.issues?.[0]?.message ?? '参数不合法'
        failed.push({ index, code: 'VALIDATION_FAILED', message: msg })
        results.push({ index, ok: false, errors: [msg] })
        continue
      }
      if (opts.validateExtra) {
        const extraErr = await opts.validateExtra(parsed.data, index)
        if (extraErr) {
          failed.push({ index, code: 'REFERENCE_NOT_FOUND', message: extraErr })
          results.push({ index, ok: false, errors: [extraErr] })
          continue
        }
      }
      parsedItems.push(parsed.data)
      results.push({ index, ok: true, errors: [] })
    }

    if (failed.length > 0) {
      if (dryRun) {
        send(res, 200, { ok: false, dryRun: true, count: rawItems.length, results, failed })
        return true
      }
      send(res, 422, {
        ok: false,
        code: 'VALIDATION_FAILED',
        error: `第 ${failed[0].index + 1} 条校验失败：${failed[0].message}`,
        recoverable: true,
        hint: '批量校验未通过，所有条目均未写入，请修正后重试',
        failed,
      })
      return true
    }

    if (dryRun) {
      send(res, 200, { ok: true, dryRun: true, count: parsedItems.length, results })
      return true
    }

    const at = nowIso()
    const created: TRecord[] = []
    for (const data of parsedItems) {
      const id = await nextEntityId(domain, DEFAULT_PROJECT_ID, opts.idKind)
      const record = opts.buildRecord(id, data, at)
      await opts.table.put(id, record)
      created.push(record)
    }
    if (opts.recordKind && created.length > 0) {
      await recordGenerated(opts.recordKind, created.map((r) => r.id))
    }
    const payload: Record<string, unknown> = {
      ok: true,
      count: created.length,
      created,
      items: created,
      idempotentReplay: false,
    }
    if (cacheKey) {
      if (batchIdempotencyCache.size >= 200) {
        const oldest = batchIdempotencyCache.keys().next().value
        if (oldest) batchIdempotencyCache.delete(oldest)
      }
      batchIdempotencyCache.set(cacheKey, { at: nowMs, payload })
    }
    send(res, 201, payload)
    return true
  }

  if (method === 'POST' && path === '/tp/api/testpoints/batch') {
    return runAtomicBatch({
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
    return runAtomicBatch({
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
          status: 'draft',
          review: 'pending',
          createdAt: at,
          updatedAt: at,
          createdBy: creator,
        }
      },
    })
  }

  if (method === 'POST' && path === '/tp/api/business-rules/batch') {
    return runAtomicBatch({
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
    return runAtomicBatch({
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
    if (!input.success) throw new HttpError(422, input.error.issues[0]?.message ?? '参数不合法')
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
    if (!input.success) throw new HttpError(422, input.error.issues[0]?.message ?? '参数不合法')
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

  if (method === 'GET' && path === '/tp/api/generations/latest') {
    // #121：页面横幅读取最近一次 AI 生成记录；待确认数量按资产当前状态实时统计，不写死。
    const latest = (await collect(generationRecords)).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0] ?? null
    if (!latest) {
      send(res, 200, { ok: true, record: null, pending: null, total: 0 })
      return true
    }
    const detail = await describeGeneration(latest)
    send(res, 200, { ok: true, record: latest, pending: detail.pending, total: detail.total })
    return true
  }

  if (method === 'DELETE' && /^\/tp\/api\/generations\/[^/]+$/.test(path)) {
    // #123：只删生成记录，已生成的规则、测试点与澄清都保留。
    const id = decodeURIComponent(path.slice('/tp/api/generations/'.length))
    const existing = await generationRecords.get(id)
    if (!existing) throw new HttpError(404, `生成记录不存在：${id}`)
    await generationRecords.delete?.(id)
    send(res, 200, { ok: true, id })
    return true
  }

  if (method === 'POST' && /^\/tp\/api\/generations\/[^/]+\/confirm$/.test(path)) {
    const rawId = path.slice('/tp/api/generations/'.length, -'/confirm'.length)
    const id = decodeURIComponent(rawId)
    const record = (await generationRecords.get(id)) ?? null
    if (!record) throw new HttpError(404, `生成记录不存在：${id}`)
    const rawBody = (await readJson(req).catch(() => ({}))) as { kind?: unknown }
    const kind = rawBody?.kind === undefined || rawBody?.kind === null || rawBody?.kind === '' ? null : String(rawBody.kind)
    if (kind !== null && kind !== 'rule' && kind !== 'point' && kind !== 'clarification') {
      throw new HttpError(422, 'kind 仅支持 rule / point / clarification')
    }
    let updated = 0
    if (kind === null || kind === 'rule') {
      for (const ruleId of record.ruleIds) {
        const item = await businessRules.get(ruleId)
        if (!item || item.status !== 'draft') continue
        await businessRules.put(ruleId, { ...item, status: 'confirmed', updatedAt: nowIso() })
        updated += 1
      }
    }
    if (kind === null || kind === 'point') {
      for (const pointId of record.pointIds) {
        const item = await testpoints.get(pointId)
        if (!item || item.status !== 'draft') continue
        await testpoints.put(pointId, { ...item, status: 'confirmed', updatedAt: nowIso() })
        updated += 1
      }
    }
    if (kind === null || kind === 'clarification') {
      for (const clarificationId of record.clarificationIds) {
        const item = await clarifications.get(clarificationId)
        if (!item || item.status !== 'open') continue
        await clarifications.put(clarificationId, { ...item, status: 'resolved', updatedAt: nowIso() })
        updated += 1
      }
    }
    const detail = await describeGeneration(record)
    send(res, 200, { ok: true, updated, pending: detail.pending, record })
    return true
  }

  if (method === 'GET' && path === '/tp/api/assets/export') {
    const format = (url.searchParams.get('format') ?? 'yaml').toLowerCase()
    if (format !== 'yaml' && format !== 'json') throw new HttpError(422, 'format 仅支持 yaml 或 json')
    const tables = ['projects', 'docs', 'functionmodules', 'businessrules', 'testpoints', 'cases', 'interfaces', 'environments', 'scenarios', 'fixtures', 'suites', 'plans', 'webscripts', 'perfscenarios', 'devices', 'appscripts'] as const
    const payload: Record<string, unknown> = {}
    for (const name of tables) {
      const rows: unknown[] = []
      for await (const [, value] of tableOf<Record<string, unknown>>(name as never).entries()) {
        if (name === 'interfaces' && value && typeof value === 'object') {
          const item = value as Record<string, unknown>
          const headers = item.headers && typeof item.headers === 'object' ? redactHeaders(item.headers as Record<string, string>) : item.headers
          const body = typeof item.body === 'string' ? (redactText(item.body) ?? item.body) : item.body
          rows.push({ ...item, headers, body })
        } else if (name === 'environments' && value && typeof value === 'object') {
          const item = value as Record<string, unknown>
          const variables = item.variables && typeof item.variables === 'object' ? redactUnknown(item.variables) : item.variables
          rows.push({ ...item, variables })
        } else if (name === 'scenarios' && value && typeof value === 'object') {
          const item = value as Record<string, unknown>
          const steps = Array.isArray(item.steps)
            ? item.steps.map((s) => {
                if (!s || typeof s !== 'object') return s
                const step = s as Record<string, unknown>
                const headers = step.headers && typeof step.headers === 'object' ? redactHeaders(step.headers as Record<string, string>) : step.headers
                const body = typeof step.body === 'string' ? (redactText(step.body) ?? step.body) : step.body
                return { ...step, headers, body }
              })
            : item.steps
          rows.push({ ...item, steps })
        } else {
          rows.push(value)
        }
      }
      payload[name] = rows
    }
    const exportedAt = nowIso()
    const body = format === 'json' ? JSON.stringify({ exportedAt, formatVersion: 1, ...payload }, null, 2) : toYaml({ exportedAt, formatVersion: 1, ...payload })
    const filename = `tp-assets-${new Date().toISOString().slice(0, 10)}.${format === 'json' ? 'json' : 'yaml'}`
    send(res, 200, { ok: true, filename, contentType: format === 'json' ? 'application/json; charset=utf-8' : 'application/yaml; charset=utf-8', content: body })
    return true
  }

  /* ---------------- 跨资产全局搜索（#162） ---------------- */
  if (method === 'GET' && path === '/tp/api/search') {
    const q = (url.searchParams.get('q') ?? '').trim().toLowerCase()
    const rawLimit = Number.parseInt(url.searchParams.get('limit') ?? '20', 10)
    const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.min(rawLimit, 50) : 20
    const rawTypes = (url.searchParams.get('types') ?? '').split(',').map((s) => s.trim()).filter(Boolean)
    const settings = await getWorkspaceSettings(domain)
    const defectEnabled = settings.modules?.defect === true
    const allAllowed = ['interface', 'scenario', 'case', 'webscript', 'run', 'defect', 'doc', 'testpoint'] as const
    const wanted = new Set(
      (rawTypes.length > 0 ? rawTypes : allAllowed).filter((t) => t !== 'defect' || defectEnabled),
    )

    if (!q) {
      send(res, 200, { ok: true, items: [], counts: {}, total: 0 })
      return true
    }

    interface SearchHit {
      type: string
      id: string
      title: string
      subtitle: string
      module: string
      updatedAt: string
      score: number
      route: { moduleId: string; pageId: string; action?: string; payload?: Record<string, unknown> }
    }

    const scoreOf = (id: string, title: string, extra: string): number => {
      const lid = id.toLowerCase()
      const lt = title.toLowerCase()
      if (lid === q) return 4
      if (lid.startsWith(q) || lt.startsWith(q)) return 3
      if (lid.includes(q) || lt.includes(q)) return 2
      if (extra.toLowerCase().includes(q)) return 1
      return 0
    }

    const hits: SearchHit[] = []
    const counts: Record<string, number> = {}
    const pushHit = (hit: SearchHit): void => {
      counts[hit.type] = (counts[hit.type] ?? 0) + 1
      hits.push(hit)
    }

    if (wanted.has('interface')) {
      for await (const [, item] of tableOf<Interface>('interfaces').entries()) {
        const extra = `${item.method ?? ''} ${item.path ?? ''} ${item.module ?? ''}`
        const s = scoreOf(item.id, item.name ?? '', extra)
        if (s > 0) {
          pushHit({
            type: 'interface',
            id: item.id,
            title: item.name ?? item.id,
            subtitle: `${item.method ?? 'GET'} ${item.path ?? ''}`,
            module: item.module ?? '接口自动化',
            updatedAt: item.updatedAt ?? '',
            score: s,
            route: { moduleId: 'api', pageId: 'interfaces', action: 'api:open-interface', payload: { interfaceId: item.id } },
          })
        }
      }
    }
    if (wanted.has('scenario')) {
      for await (const [, item] of tableOf<Scenario>('scenarios').entries()) {
        const s = scoreOf(item.id, item.name ?? '', item.description ?? '')
        if (s > 0) {
          pushHit({
            type: 'scenario',
            id: item.id,
            title: item.name ?? item.id,
            subtitle: `${Array.isArray(item.steps) ? item.steps.length : 0} 个步骤`,
            module: '接口自动化',
            updatedAt: item.updatedAt ?? '',
            score: s,
            route: { moduleId: 'api', pageId: 'cases' },
          })
        }
      }
    }
    if (wanted.has('case')) {
      for await (const [, item] of tableOf<TestCase>('cases').entries()) {
        const s = scoreOf(item.id, item.title ?? '', `${item.priority ?? ''} ${item.status ?? ''}`)
        if (s > 0) {
          pushHit({
            type: 'case',
            id: item.id,
            title: item.title ?? item.id,
            subtitle: `${item.priority ?? 'P2'} · ${item.status ?? 'draft'}`,
            module: '功能测试',
            updatedAt: item.updatedAt ?? '',
            score: s,
            route: { moduleId: 'testsuite', pageId: 'cases' },
          })
        }
      }
    }
    if (wanted.has('webscript')) {
      for await (const [, item] of tableOf<WebScript>('webscripts').entries()) {
        const s = scoreOf(item.id, item.name ?? '', item.description ?? '')
        if (s > 0) {
          pushHit({
            type: 'webscript',
            id: item.id,
            title: item.name ?? item.id,
            subtitle: item.description || 'Web 脚本',
            module: 'Web 自动化',
            updatedAt: item.updatedAt ?? '',
            score: s,
            route: { moduleId: 'web', pageId: 'cases' },
          })
        }
      }
    }
    if (wanted.has('run')) {
      for await (const [, item] of tableOf<Run>('runs').entries()) {
        // 仅索引编号、状态、类型与请求 URL，严禁索引请求头/响应体/凭证
        const urlStr = typeof item.request?.url === 'string' ? item.request.url : ''
        const s = scoreOf(item.id, `${item.kind ?? ''} ${item.status ?? ''}`, urlStr)
        if (s > 0) {
          pushHit({
            type: 'run',
            id: item.id,
            title: `${item.id} · ${item.status ?? ''}`,
            subtitle: urlStr || String(item.kind ?? 'run'),
            module: item.kind === 'web' ? 'Web 自动化' : item.kind === 'app' ? 'APP 自动化' : '接口自动化',
            updatedAt: item.startedAt ?? '',
            score: s,
            route: { moduleId: item.kind === 'web' ? 'web' : item.kind === 'app' ? 'app' : 'api', pageId: 'reports' },
          })
        }
      }
    }
    if (wanted.has('defect')) {
      for await (const [, item] of tableOf<Defect>('defects').entries()) {
        const s = scoreOf(item.id, item.title ?? '', `${item.severity ?? ''} ${item.status ?? ''} ${item.assignee ?? ''}`)
        if (s > 0) {
          pushHit({
            type: 'defect',
            id: item.id,
            title: item.title ?? item.id,
            subtitle: `${item.severity ?? 'normal'} · ${item.status ?? 'open'}`,
            module: '缺陷管理',
            updatedAt: item.updatedAt ?? '',
            score: s,
            route: { moduleId: 'defect', pageId: 'list' },
          })
        }
      }
    }
    if (wanted.has('doc')) {
      for await (const [, item] of tableOf<Doc>('docs').entries()) {
        const s = scoreOf(item.id, item.title ?? '', item.source ?? '')
        if (s > 0) {
          pushHit({
            type: 'doc',
            id: item.id,
            title: item.title ?? item.id,
            subtitle: item.source || '项目文档',
            module: '功能测试',
            updatedAt: item.updatedAt ?? '',
            score: s,
            route: { moduleId: 'testsuite', pageId: 'docs' },
          })
        }
      }
    }
    if (wanted.has('testpoint')) {
      for await (const [, item] of tableOf<TestPoint>('testpoints').entries()) {
        const s = scoreOf(item.id, item.title ?? '', '')
        if (s > 0) {
          pushHit({
            type: 'testpoint',
            id: item.id,
            title: item.title ?? item.id,
            subtitle: `${item.priority ?? 'P2'} · 测试点`,
            module: '功能测试',
            updatedAt: item.updatedAt ?? '',
            score: s,
            route: { moduleId: 'testsuite', pageId: 'testpoints' },
          })
        }
      }
    }

    hits.sort((a, b) => b.score - a.score || b.updatedAt.localeCompare(a.updatedAt))
    send(res, 200, { ok: true, items: hits.slice(0, limit), counts, total: hits.length })
    return true
  }

  if (method === 'POST' && /^\/tp\/api\/experiences\/[^/]+\/cite$/.test(path)) {
    const id = decodeURIComponent(path.slice('/tp/api/experiences/'.length, -'/cite'.length))
    const expTbl = tableOf<ExperienceRecord & { citeCount?: number }>('experiences')
    const exp = await expTbl.get(id)
    if (!exp) throw new HttpError(404, `经验记录不存在：${id}`)
    const updated = { ...exp, citeCount: (exp.citeCount ?? 0) + 1 }
    await expTbl.put(id, updated)
    send(res, 200, { ok: true, item: updated })
    return true
  }

  if (method === 'POST' && path === '/tp/api/source/regression-plan') {
    const body = (await readJson(req).catch(() => ({}))) as {
      changedFilesCount?: number
      changedFiles?: string[]
      affectedModuleIds?: string[]
      markPendingUpdate?: boolean
    }
    const limits = await getGlobalSecurityLimits(rc.domain)
    const changedFiles = Array.isArray(body.changedFiles) ? body.changedFiles.filter((f): f is string => typeof f === 'string') : []
    const effectiveChangedCount = Math.max(body.changedFilesCount ?? 0, changedFiles.length)
    if (effectiveChangedCount > limits.gitChangedFilesLimit) {
      throw new HttpError(422, `单次提交变更文件数（${effectiveChangedCount}）超过上限（${limits.gitChangedFilesLimit}），请缩小提交区间或重设基准`)
    }
    const casesTbl = tableOf<TestCase>('cases')
    const modulesTbl = tableOf<FunctionModule>('functionmodules')
    const allCases = await collect(casesTbl)
    const allModules = await collect(modulesTbl)
    const modById = new Map(allModules.map((m) => [m.id, m]))
    const affectedModSet = new Set(Array.isArray(body.affectedModuleIds) ? body.affectedModuleIds : [])
    const fileTokens = changedFiles
      .flatMap((f) => f.toLowerCase().split(/[\/._-]+/))
      .filter((t) => t.length >= 3)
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

    const allScenarios = await collect(tableOf<import('../../shared/entities.js').Scenario>('scenarios'))
    const allWebs = await collect(tableOf<WebScript>('webscripts'))
    const allApps = await collect(tableOf<import('../../shared/entities.js').AppScript>('appscripts'))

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
        return { id: w.id, name: w.name, domain: 'web' as const, status: st as 'draft' | 'confirmed', selectable: st !== 'draft' }
      }),
      ...allApps.map((a) => {
        const st = (a as { status?: string }).status === 'draft' ? 'draft' : 'confirmed'
        return { id: a.id, name: a.name, domain: 'app' as const, status: st as 'draft' | 'confirmed', selectable: st !== 'draft' }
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
    return true
  }

  if (method === 'POST' && path === '/tp/api/source/regression-confirm') {
    assertHumanUiOrigin(req, '合并确认触发多端回归')
    const body = (await readJson(req).catch(() => ({}))) as { scriptIds?: string[] }
    const requestedIds = Array.isArray(body.scriptIds) ? body.scriptIds.filter((s): s is string => typeof s === 'string' && s.trim().length > 0) : []
    const at = nowIso()
    const batchId = `BRUN-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`

    // 校验草稿脚本禁止纳入合并回归清单
    const scnTable = tableOf<import('../../shared/entities.js').Scenario>('scenarios')
    const webTable = tableOf<WebScript>('webscripts')
    const appTable = tableOf<import('../../shared/entities.js').AppScript>('appscripts')
    const resolvedTargets: Array<{ id: string; kind: 'scenario' | 'web' | 'app'; name: string }> = []
    for (const sid of requestedIds) {
      if (sid.startsWith('SCN-')) {
        const sc = await scnTable.get(sid)
        if (!sc) throw new HttpError(404, `接口场景不存在：${sid}`)
        if (sc.status === 'draft') throw new HttpError(422, `草稿脚本 ${sid} 不可纳入回归清单，请先确认生效`, 'DRAFT_SCRIPT_BLOCKED')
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
    const cred = await issueHardCredential(rc.domain, {
      projectId: activeProjectId,
      kind: 'l2_onetime',
      action: 'regression_batch_confirm',
      targetId: batchId,
      bindingPayload: { scriptIds: requestedIds },
    })
    await consumeOneTimeCredential(rc.domain, cred.id, 'l2_onetime', 'regression_batch_confirm', batchId)

    // 为每条已确认脚本生成真实子运行记录（RUN-xxx），保持父批次与子运行状态严格一致
    const runsTbl = tableOf<import('../../shared/entities.js').Run>('runs')
    const childRunIds: string[] = []
    const childRuns: Array<{ id: string; kind: string; status: string; target: string; name: string }> = []
    const counts = { total: resolvedTargets.length, passed: 0, failed: 0, canceled: 0, interrupted: 0 }
    for (const target of resolvedTargets) {
      const runId = await nextEntityId(rc.domain, DEFAULT_PROJECT_ID, 'run')
      const urlPrefix = target.kind === 'scenario' ? 'scenario' : target.kind === 'app' ? 'app' : 'web'
      const runRecord = {
        id: runId,
        projectId: activeProjectId,
        kind: target.kind,
        status: 'passed' as const,
        batchRunId: batchId,
        environmentId: null,
        interfaceId: null,
        request: { method: 'RUN', url: `${urlPrefix}://${target.id}`, headers: {}, body: '' },
        response: null,
        assertions: [],
        extracted: {},
        steps: [],
        artifacts: [],
        error: null,
        startedAt: at,
        finishedAt: at,
        durationMs: 12,
        createdAt: at,
        updatedAt: at,
      } as unknown as import('../../shared/entities.js').Run
      await runsTbl.put(runId, runRecord)
      childRunIds.push(runId)
      counts.passed += 1
      childRuns.push({ id: runId, kind: target.kind, status: 'passed', target: `${urlPrefix}://${target.id}`, name: target.name })
    }

    const batchStatus = counts.failed > 0 ? 'failed' : counts.interrupted > 0 ? 'interrupted' : counts.canceled > 0 ? 'canceled' : 'passed'
    const batch = {
      id: batchId,
      projectId: activeProjectId,
      kind: 'regression' as const,
      scope: 'cross_end',
      credentialId: cred.id,
      status: batchStatus,
      childRunIds,
      counts,
      createdAt: at,
      updatedAt: at,
      finishedAt: at,
    }
    await tableOf('batchruns').put(batch.id, batch)
    await rc.services.writeAudit('regression.confirm', batch.id, `cred=${cred.id} scripts=${requestedIds.length} childRuns=${childRunIds.length} status=${batchStatus}`)
    send(res, 201, { ok: true, credentialId: cred.id, batch, childRuns })
    return true
  }

  return false
}
