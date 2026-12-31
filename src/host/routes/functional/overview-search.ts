/** Host 功能测试路由：工作台概览、隐藏计划提醒、生成记录、资产导出与全局搜索。 */

import {
  type Defect,
  type DbConnection,
  type WebFlow,
  type PerfScenario,
  type DeviceRecord,
  type AppScript,
  type AppFlow,
  type Doc,
  type ExperienceRecord,
  type Interface,
  type Overview,
  type PerfPlan,
  type Run,
  type Scenario,
  type TestCase,
  type TestPoint,
  type WebScript,
} from '../../../shared/entities.js'
import { DEFAULT_PROJECT_ID, HttpError, nowIso, readJson, send } from '../../core/http.js'
import { createRouter, defineRoute } from '../../core/router.js'
import { collect, getWorkspaceSettings } from '../../core/storage.js'
import { planSuiteIds } from '../../core/suite-members.js'
import type { RouteContext } from '../../core/route-context.js'
import { stringify as toYaml } from 'yaml'
import { redactHeaders, redactText, redactUnknown } from '../../redact.js'
import { cronNext } from '../../core/cron.js'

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
  /** enabled=false + paused+true + lastError：多为 L2 校验/绑定失败被自动暂停，需人工处理。 */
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
  totals: {
    plans: number
    running: number
    failed: number
    autoPaused: number
    missedPlans: number
    missedRuns: number
    attention: number
  }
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
function countHiddenPlanMissed(
  cron: string,
  anchorMs: number,
  nowMs: number,
): { count: number; capped: boolean; firstAt: string | null } {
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

const dispatchFunctionalOverviewSearchRoutes = createRouter([
  defineRoute({
    method: 'GET',
    pattern: '/tp/api/overview',
    guard: 'read',
    handler: async ({ rc }) => {
      const { res, activeProjectId, domain, store, ctx, tableOf } = rc
      const {
        projects,
        docs,
        testpoints,
        cases,
        functionModules,
        businessRules,
        interfaces,
        environments,
        webscripts,
        scenarios,
        runs,
        fixtures,
        suites,
        plans,
        clarifications,
      } = rc.tables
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
          const suite =
            planSuiteIds(plan)
              .map((suiteId) => alertSuiteById.get(suiteId))
              .find((item) => Boolean(item)) ?? null
          if (!suite) continue
          const moduleId = hiddenPlanModuleForSuiteKind(suite.kind)
          if (!hiddenPlanModuleSet.has(moduleId)) continue
          // 以调度事实（enabled）为准：enabled=true 即使 paused=true 也仍会触发；
          // 而 enabled=false+paused+lastError 多为校验失败被自动暂停，不再算后台运行，但失败仍要提醒。
          const running = plan.enabled === true
          const autoPaused = !running && plan.paused === true && Boolean(plan.lastError)
          if (!running && !autoPaused) continue
          const failed = Boolean(plan.lastError)
          const anchorMs = hiddenPlanAnchorMs([
            plan.lastRunAt,
            plan.updatedAt,
            plan.createdAt,
            hiddenPlanMetaUpdatedAt(plan),
          ])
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
          const perfScenarioById = new Map(
            (await collect(tableOf<PerfScenario>('perfscenarios'))).map((item) => [item.id, item]),
          )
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
            attentionCount: list.filter((item) => item.failed || item.missed || item.scheduleError || item.inconsistent)
              .length,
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
          attention: hiddenPlanItems.filter(
            (item) => item.failed || item.missed || item.scheduleError || item.inconsistent,
          ).length,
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
            openClarificationCount: allClarifications.filter(
              (item) => item.moduleId === module.id && item.status === 'open',
            ).length,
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
      const publicSpecs = await collect(rc.tables.publicSpecs)
      const knowledgeFolders = await collect(rc.tables.knowledgeFolders)
      const knowledgeArticles = (await collect(rc.tableOf<ExperienceRecord>('experiences'))).filter(
        (item) => (item.kind ?? 'experience') === 'project',
      )
      const sourceArchives = await collect(rc.tables.sourceArchives)
      const sourceReports = await collect(rc.tables.sourceReports)
      const allInterfaces = await collect(interfaces)
      const allScenarios = await collect(scenarios)
      const coveredInterfaceIds = new Set(
        allScenarios.flatMap((scenario) => scenario.steps.map((step) => step.interfaceId).filter(Boolean)),
      )
      const coveredScenarioIds = new Set(
        allCases.flatMap((item) => [...(item.scenarioId ? [item.scenarioId] : []), ...(item.linkedScenarios ?? [])]),
      )
      const scenarioCoverage = {
        interfaces: {
          total: allInterfaces.length,
          covered: allInterfaces.filter((item) => coveredInterfaceIds.has(item.id)).length,
        },
        scenarios: {
          total: allScenarios.length,
          covered: allScenarios.filter((item) => coveredScenarioIds.has(item.id)).length,
        },
        cases: {
          total: allCases.length,
          effective: allCases.filter((item) => (item.structuredSteps?.length ?? 0) > 0 || (item.steps?.length ?? 0) > 0)
            .length,
        },
      }
      const functionalBoard = {
        docs: {
          total: allDocs.length,
          archived: allDocs.filter((item) => item.archived === true).length,
          parsed: allDocs.filter((item) => item.parseStatus === 'parsed').length,
          unparsed: allDocs.filter((item) => item.parseStatus === 'unparsed' || !item.parseStatus).length,
          failed: allDocs.filter((item) => item.parseStatus === 'failed').length,
        },
        publicSpecs: {
          total: publicSpecs.length,
          confirmed: publicSpecs.filter((item) => item.status === 'confirmed').length,
          draft: publicSpecs.filter((item) => item.status === 'draft').length,
          deprecated: publicSpecs.filter((item) => item.status === 'deprecated').length,
        },
        knowledge: {
          folders: knowledgeFolders.length,
          articles: knowledgeArticles.length,
          interfaceArticles: knowledgeArticles.filter((item) => Boolean(item.interfaceId)).length,
        },
        source: {
          archives: sourceArchives.length,
          reports: sourceReports.length,
          confirmedReports: sourceReports.filter((item) => item.status === 'confirmed').length,
          drafts: sourceReports.filter((item) => item.status === 'draft').length,
        },
        rulesByPriority: {
          P0: allRules.filter((item) => (item.priority ?? 'P1') === 'P0').length,
          P1: allRules.filter((item) => (item.priority ?? 'P1') === 'P1').length,
          P2: allRules.filter((item) => (item.priority ?? 'P1') === 'P2').length,
          P3: allRules.filter((item) => (item.priority ?? 'P1') === 'P3').length,
        },
        cases: {
          total: allCases.length,
          effective: allCases.filter((item) => (item.structuredSteps?.length ?? 0) > 0 || (item.steps?.length ?? 0) > 0)
            .length,
          pending: allCases.filter(
            (item) => !((item.structuredSteps?.length ?? 0) > 0 || (item.steps?.length ?? 0) > 0),
          ).length,
          pendingUpdate: allCases.filter((item) => item.pendingUpdate === true).length,
        },
        coverage: scenarioCoverage,
        modules: allModules.map((module) => ({
          id: module.id,
          name: module.name,
          status: module.status,
          ruleCount: allRules.filter((rule) => rule.moduleId === module.id).length,
          caseCount: allCases.filter((item) => item.moduleId === module.id).length,
          testpointCount: allTestpoints.filter((item) => item.moduleId === module.id).length,
          attachmentCount: (module.attachments ?? []).length,
          pendingAttachmentCount: (module.attachments ?? []).filter((item) => item.status === 'pending').length,
        })),
      }
      send(res, 200, { ok: true, ...overview, hiddenPlanAlerts, functionalBoard })
    },
  }),

  defineRoute({
    method: 'GET',
    pattern: '/tp/api/generations/latest',
    guard: 'read',
    handler: async ({ rc }) => {
      const { res } = rc
      const { generationRecords } = rc.tables
      const { describeGeneration } = rc.services
      // #121：页面横幅读取最近一次 AI 生成记录；待确认数量按资产当前状态实时统计，不写死。
      const latest =
        (await collect(generationRecords)).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0] ?? null
      if (!latest) {
        send(res, 200, { ok: true, record: null, pending: null, total: 0 })
        return
      }
      const detail = await describeGeneration(latest)
      send(res, 200, { ok: true, record: latest, pending: detail.pending, total: detail.total })
    },
  }),

  defineRoute({
    method: 'DELETE',
    pattern: '/tp/api/generations/:id',
    guard: 'write',
    handler: async ({ rc, params }) => {
      const { res } = rc
      const { generationRecords } = rc.tables
      // #123：只删生成记录，已生成的规则、测试点与澄清都保留。
      const id = params.id
      const existing = await generationRecords.get(id)
      if (!existing) throw new HttpError(404, `生成记录不存在：${id}`)
      await generationRecords.delete?.(id)
      send(res, 200, { ok: true, id })
    },
  }),

  defineRoute({
    method: 'POST',
    pattern: '/tp/api/generations/:id/confirm',
    guard: 'write',
    handler: async ({ rc, params }) => {
      const { req, res } = rc
      const { testpoints, businessRules, clarifications, generationRecords } = rc.tables
      const { describeGeneration } = rc.services
      const id = params.id
      const record = (await generationRecords.get(id)) ?? null
      if (!record) throw new HttpError(404, `生成记录不存在：${id}`)
      const rawBody = (await readJson(req).catch(() => ({}))) as { kind?: unknown }
      const kind =
        rawBody?.kind === undefined || rawBody?.kind === null || rawBody?.kind === '' ? null : String(rawBody.kind)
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
    },
  }),

  defineRoute({
    method: 'GET',
    pattern: '/tp/api/assets/export',
    guard: 'read',
    handler: async ({ rc }) => {
      const { res, url, tableOf } = rc
      const format = (url.searchParams.get('format') ?? 'yaml').toLowerCase()
      if (format !== 'yaml' && format !== 'json') throw new HttpError(422, 'format 仅支持 yaml 或 json')
      const tables = [
        'projects',
        'docs',
        'functionmodules',
        'businessrules',
        'testpoints',
        'cases',
        'interfaces',
        'environments',
        'scenarios',
        'fixtures',
        'suites',
        'plans',
        'webscripts',
        'perfscenarios',
        'devices',
        'appscripts',
      ] as const
      const payload: Record<string, unknown> = {}
      for (const name of tables) {
        const rows: unknown[] = []
        for await (const [, value] of tableOf<Record<string, unknown>>(name as never).entries()) {
          if (name === 'interfaces' && value && typeof value === 'object') {
            const item = value as Record<string, unknown>
            const headers =
              item.headers && typeof item.headers === 'object'
                ? redactHeaders(item.headers as Record<string, string>)
                : item.headers
            const body = typeof item.body === 'string' ? (redactText(item.body) ?? item.body) : item.body
            rows.push({ ...item, headers, body })
          } else if (name === 'environments' && value && typeof value === 'object') {
            const item = value as Record<string, unknown>
            const variables =
              item.variables && typeof item.variables === 'object' ? redactUnknown(item.variables) : item.variables
            rows.push({ ...item, variables })
          } else if (name === 'scenarios' && value && typeof value === 'object') {
            const item = value as Record<string, unknown>
            const steps = Array.isArray(item.steps)
              ? item.steps.map((s) => {
                  if (!s || typeof s !== 'object') return s
                  const step = s as Record<string, unknown>
                  const headers =
                    step.headers && typeof step.headers === 'object'
                      ? redactHeaders(step.headers as Record<string, string>)
                      : step.headers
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
      const body =
        format === 'json'
          ? JSON.stringify({ exportedAt, formatVersion: 1, ...payload }, null, 2)
          : toYaml({ exportedAt, formatVersion: 1, ...payload })
      const filename = `tp-assets-${new Date().toISOString().slice(0, 10)}.${format === 'json' ? 'json' : 'yaml'}`
      send(res, 200, {
        ok: true,
        filename,
        contentType: format === 'json' ? 'application/json; charset=utf-8' : 'application/yaml; charset=utf-8',
        content: body,
      })
    },
  }),

  /* ---------------- 跨资产全局搜索（#162） ---------------- */
  defineRoute({
    method: 'GET',
    pattern: '/tp/api/search',
    guard: 'read',
    handler: async ({ rc }) => {
      const { res, url, domain, tableOf } = rc
      const q = (url.searchParams.get('q') ?? '').trim().toLowerCase()
      const rawLimit = Number.parseInt(url.searchParams.get('limit') ?? '20', 10)
      const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.min(rawLimit, 50) : 20
      const rawTypes = (url.searchParams.get('types') ?? '')
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
      const settings = await getWorkspaceSettings(domain)
      const defectEnabled = settings.modules?.defect === true
      const allAllowed = ['interface', 'scenario', 'case', 'webscript', 'run', 'defect', 'doc', 'testpoint'] as const
      const wanted = new Set(
        (rawTypes.length > 0 ? rawTypes : allAllowed).filter((t) => t !== 'defect' || defectEnabled),
      )

      if (!q) {
        send(res, 200, { ok: true, items: [], counts: {}, total: 0 })
        return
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
              route: {
                moduleId: 'api',
                pageId: 'interfaces',
                action: 'api:open-interface',
                payload: { interfaceId: item.id },
              },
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
          const s = scoreOf(
            item.id,
            item.title ?? '',
            `${item.severity ?? ''} ${item.status ?? ''} ${item.assignee ?? ''}`,
          )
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
    },
  }),
])

export async function handleFunctionalOverviewSearchRoutes(rc: RouteContext): Promise<boolean> {
  return dispatchFunctionalOverviewSearchRoutes(rc)
}
