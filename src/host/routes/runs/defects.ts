/** Host 路由子模块：缺陷管理、批量聚类、GitHub 同步与一键复测 */
import {
  defectCreate,
  defectPatch,
  type AppScript,
  type Defect,
  type DefectStatus,
  type Suite,
  type Run,
  DEFECT_STATUS,
} from '../../../shared/entities.js'
import {
  DEFAULT_PROJECT_ID,
  DEFECT_TRANSITIONS,
  HttpError,
  assertVersionMatch,
  createdByOf,
  formatZodIssue,
  getGlobalSecurityLimits,
  nextVersion,
  nowIso,
  paginateItems,
  readJson,
  send,
  sortItems,
} from '../../core/http.js'
import { createRouter, defineRoute } from '../../core/router.js'
import { toErrorMessage } from '../../../shared/utils.js'
import { collect, nextEntityId } from '../../core/storage.js'
import type { RouteContext } from '../../core/route-context.js'
import { deriveDefectFromRun } from '../../core/reports.js'
import { createRunAppSuiteScripts } from './shared.js'

const dispatchDefectsRoutes = createRouter([
  defineRoute({
    method: 'GET',
    pattern: '/tp/api/defects/export',
    guard: 'read',
    handler: async ({ rc }) => {
      const { res, tableOf } = rc
      const all: Defect[] = []
      for await (const [, item] of tableOf<Defect>('defects').entries()) all.push(item)
      const sorted = all.sort((a, b) => a.id.localeCompare(b.id))
      const label: Record<string, string> = { blocker: '阻断', critical: '严重', normal: '一般', minor: '轻微' }
      const lines = [
        '# 缺陷台账',
        '',
        `- 导出时间：${nowIso()}`,
        `- 缺陷总数：${sorted.length}（未关闭 ${sorted.filter((item) => item.status !== 'closed').length}）`,
        '',
        '| 编号 | 标题 | 严重级 | 状态 | 关联运行 | 更新时间 |',
        '| --- | --- | --- | --- | --- | --- |',
        ...sorted.map(
          (item) =>
            `| ${item.id} | ${item.title.replace(/\|/g, '\\|')} | ${label[item.severity] ?? item.severity} | ${item.status} | ${item.runId ?? '-'} | ${item.updatedAt} |`,
        ),
        '',
        '## 明细',
        '',
        ...sorted.flatMap((item) => [
          `### ${item.id} ${item.title}`,
          '',
          `- 严重级：${label[item.severity] ?? item.severity}；状态：${item.status}`,
          `- 关联运行：${item.runId ?? '-'}`,
          ...(item.description ? [`- 描述：${item.description}`] : []),
          ...(item.expected ? [`- 预期：${item.expected}`] : []),
          ...(item.actual ? [`- 实际：${item.actual}`] : []),
          ...(item.steps.length > 0
            ? [
                '- 复现步骤：',
                ...item.steps.map((step, index) => `  ${index + 1}. ${step.replace(/^\s*\d+[.、)]\s+/, '')}`),
              ]
            : []),
          '',
        ]),
      ]
      send(res, 200, {
        ok: true,
        filename: `defects-${new Date().toISOString().slice(0, 10)}.md`,
        contentType: 'text/markdown; charset=utf-8',
        count: sorted.length,
        content: lines.join('\n'),
      })
    },
  }),

  defineRoute({
    method: 'GET',
    pattern: '/tp/api/defects/github/status',
    guard: 'read',
    handler: async ({ rc }) => {
      const { res } = rc
      const { probeGitHubStatus } = await import('../../github-sync.js')
      const status = await probeGitHubStatus()
      send(res, 200, { ok: true, ...status })
    },
  }),

  defineRoute({
    method: 'GET',
    pattern: '/tp/api/defects',
    guard: 'read',
    handler: async ({ rc }) => {
      const { res, url } = rc
      const { defects } = rc.tables
      const status = url.searchParams.get('status')
      const severity = url.searchParams.get('severity')
      const q = url.searchParams.get('q')?.trim().toLowerCase() ?? ''
      const assignee = url.searchParams.get('assignee')?.trim() ?? ''
      const all = await collect(defects)
      const filtered = sortItems(
        all
          .filter((item) => !status || item.status === status)
          .filter((item) => !severity || item.severity === severity)
          .filter((item) => !assignee || item.assignee === assignee)
          .filter((item) => !q || item.id.toLowerCase().includes(q) || item.title.toLowerCase().includes(q)),
        url.searchParams,
        ['id', 'title', 'severity', 'status', 'assignee', 'updatedAt'],
        'updatedAt',
        'desc',
      )
      const paged = paginateItems(filtered, url.searchParams, 50, 200)
      const byStatus = Object.fromEntries(DEFECT_STATUS.options.map((s) => [s, 0])) as Record<DefectStatus, number>
      for (const item of filtered) byStatus[item.status] += 1
      send(res, 200, {
        ok: true,
        ...paged,
        counts: {
          total: filtered.length,
          open: filtered.filter((item) => item.status !== 'closed').length,
          byStatus,
        },
      })
    },
  }),

  defineRoute({
    method: 'POST',
    pattern: '/tp/api/runs/batch-triage',
    guard: 'write',
    handler: async ({ rc }) => {
      const { req, res, domain, tableOf } = rc
      const { runs, defects } = rc.tables
      const body = (await readJson(req).catch(() => ({}))) as { runIds?: string[]; batchRunId?: string }
      const { clusterFailedRuns, checkDefectDedup } = await import('../../../shared/defect-triage.js')
      let targetRuns: Run[] = []
      if (Array.isArray(body.runIds) && body.runIds.length > 0) {
        for (const rid of body.runIds.slice(0, 200)) {
          const r = await runs.get(rid)
          if (r && r.status === 'failed') targetRuns.push(r)
        }
      } else if (typeof body.batchRunId === 'string' && body.batchRunId.trim()) {
        const batch = await tableOf<{ id: string; childRunIds?: string[] }>('batchruns').get(body.batchRunId.trim())
        if (!batch) throw new HttpError(404, `批次运行不存在：${body.batchRunId}`)
        for (const rid of (batch.childRunIds ?? []).slice(0, 200)) {
          const r = await runs.get(rid)
          if (r && r.status === 'failed') targetRuns.push(r)
        }
      } else {
        targetRuns = (await collect(runs))
          .filter((r) => r.status === 'failed')
          .sort((a, b) => b.startedAt.localeCompare(a.startedAt))
          .slice(0, 100)
      }
      const clusters = clusterFailedRuns(
        targetRuns.map((r) => {
          const failedStep = (r.steps ?? []).find((s) => s.status === 'failed')
          const failedAssert = failedStep?.assertions?.find((a) => !a.ok)
          return {
            id: r.id,
            kind: r.kind,
            url: r.request?.url,
            target: r.perf?.scenarioId ?? r.interfaceId ?? r.app?.scriptId ?? r.request?.url,
            statusCode: r.response?.status ?? failedStep?.statusCode ?? null,
            error: r.error ?? failedStep?.error ?? null,
            failedStep: failedStep?.name ?? null,
            assertionMessage: failedAssert?.message ?? null,
          }
        }),
      )
      const limits = await getGlobalSecurityLimits(domain)
      const allDefects = await collect(defects)
      const enrichedClusters = clusters.map((c) => ({
        ...c,
        dedup: checkDefectDedup(
          { title: c.suggestedDefectDraft.title, similarSignature: c.signature },
          allDefects,
          limits.defectDedupWindowDays,
        ),
      }))
      send(res, 200, {
        ok: true,
        totalFailed: targetRuns.length,
        clusterCount: enrichedClusters.length,
        clusters: enrichedClusters,
      })
    },
  }),

  defineRoute({
    method: 'POST',
    pattern: '/tp/api/defects/dedup-check',
    guard: 'write',
    handler: async ({ rc }) => {
      const { req, res, domain } = rc
      const { defects } = rc.tables
      const body = (await readJson(req)) as {
        title?: string
        similarSignature?: string
        webScriptId?: string
        appScriptId?: string
      }
      const limits = await getGlobalSecurityLimits(domain)
      const all = await collect(defects)
      const { checkDefectDedup } = await import('../../../shared/defect-triage.js')
      const result = checkDefectDedup(body, all, limits.defectDedupWindowDays)
      send(res, 200, { ok: true, ...result })
    },
  }),

  defineRoute({
    method: 'POST',
    pattern: '/tp/api/defects/:id/sync-github',
    guard: 'write',
    handler: async ({ rc, params }) => {
      const { req, res } = rc
      const { defects } = rc.tables
      const { writeAudit } = rc.services
      const id = params.id
      const d = await defects.get(id)
      if (!d) throw new HttpError(404, `缺陷不存在：${id}`)
      const body = (await readJson(req).catch(() => ({}))) as { repo?: unknown; mode?: unknown }
      const mode = body.mode === 'push' || body.mode === 'pull' ? body.mode : 'auto'
      const { probeGitHubStatus, createGitHubIssue, fetchGitHubIssueState, isValidGitHubRepo } =
        await import('../../github-sync.js')
      const ghStatus = await probeGitHubStatus()
      if (!ghStatus.available || !ghStatus.authenticated) {
        throw new HttpError(503, ghStatus.error ?? 'GitHub CLI（gh）未就绪，请先安装并执行 gh auth login')
      }
      const reqRepo = typeof body.repo === 'string' ? body.repo.trim() : ''
      const repo = reqRepo || d.externalRepo || ghStatus.defaultRepo || ''
      if (!repo || !isValidGitHubRepo(repo)) {
        throw new HttpError(422, '请提供有效的 GitHub 仓库（格式 owner/repo），或在已关联 GitHub 远端的工作区下重试')
      }
      const at = nowIso()
      const shouldPush = mode === 'push' || (mode === 'auto' && !d.externalId)
      if (shouldPush) {
        if (d.externalId && mode === 'push') {
          throw new HttpError(409, `该缺陷已关联 GitHub Issue ${d.externalRepo ?? repo}${d.externalId}，请使用拉取同步`)
        }
        let created
        try {
          created = await createGitHubIssue(repo, d)
        } catch (err) {
          throw new HttpError(502, `推送至 GitHub 失败：${toErrorMessage(err)}`)
        }
        const updated: Defect = {
          ...d,
          externalSource: 'github',
          externalRepo: created.repo,
          externalId: `#${created.number}`,
          externalUrl: created.url,
          externalState: created.state,
          lastSyncedAt: at,
          updatedAt: at,
          version: nextVersion(d),
        }
        await defects.put(id, updated)
        await writeAudit('defect.sync_github', id, `push ${created.repo}#${created.number}`).catch(() => undefined)
        send(res, 200, { ok: true, action: 'pushed', item: updated, issue: created })
        return
      }

      if (!d.externalId) {
        throw new HttpError(422, '该缺陷尚未关联 GitHub Issue，请先推送创建')
      }
      let remote
      try {
        remote = await fetchGitHubIssueState(d.externalRepo || repo, d.externalId)
      } catch (err) {
        throw new HttpError(502, `拉取 GitHub Issue 状态失败：${toErrorMessage(err)}`)
      }
      let nextStatus = d.status
      let nextReopenCount = d.reopenCount
      if (remote.state === 'closed' && (d.status === 'open' || d.status === 'in_progress' || d.status === 'resolved')) {
        nextStatus = 'closed'
      } else if (remote.state === 'open' && d.status === 'closed') {
        nextStatus = 'open'
        nextReopenCount = (d.reopenCount ?? 0) + 1
      }
      const updated: Defect = {
        ...d,
        status: nextStatus,
        ...(nextReopenCount !== undefined ? { reopenCount: nextReopenCount } : {}),
        externalSource: 'github',
        externalRepo: remote.repo,
        externalId: `#${remote.number}`,
        externalUrl: remote.url,
        externalState: remote.state,
        lastSyncedAt: at,
        updatedAt: at,
        version: nextVersion(d),
      }
      await defects.put(id, updated)
      await writeAudit(
        'defect.sync_github',
        id,
        `pull ${remote.repo}#${remote.number} state=${remote.state} local=${nextStatus}`,
      ).catch(() => undefined)
      send(res, 200, { ok: true, action: 'pulled', item: updated, issue: remote })
    },
  }),

  defineRoute({
    method: 'POST',
    pattern: '/tp/api/defects/:id/retest',
    guard: 'human-ui',
    guardLevel: 'L3',
    guardLabel: '缺陷一键复测',
    handler: async ({ rc, params }) => {
      const { req, res, token, tableOf } = rc
      const { interfaces, environments, webscripts, scenarios, runs, defects } = rc.tables
      const { writeAudit, runSuiteScenariosShared, runSuiteWebScriptsShared } = rc.services
      const runAppSuiteScripts = createRunAppSuiteScripts(rc)
      const id = params.id
      const d = await defects.get(id)
      if (!d) throw new HttpError(404, `缺陷不存在：${id}`)
      if (d.status !== 'resolved') throw new HttpError(422, '仅「已解决」状态的缺陷支持一键复测')
      const body = (await readJson(req).catch(() => ({}))) as {
        environmentId?: unknown
        deviceId?: unknown
        appiumUrl?: unknown
        appProfileId?: unknown
        credentialId?: unknown
        browsers?: unknown
      }
      const origRun = d.runId ? ((await runs.get(d.runId)) ?? null) : null
      const envIdArg =
        typeof body?.environmentId === 'string' && body.environmentId.trim() ? body.environmentId.trim() : ''
      const resolveEnvId = async (): Promise<string> => {
        if (envIdArg) return envIdArg
        if (origRun?.environmentId) return origRun.environmentId
        const allEnvs = await collect(environments)
        if (allEnvs.length > 0) return allEnvs[0].id
        throw new HttpError(422, '复测缺少可用测试环境（environmentId），请先配置测试环境')
      }

      const webFromRun = origRun?.kind === 'web' ? (/^web:\/\/([^/?#]+)/.exec(origRun.request.url)?.[1] ?? null) : null
      const webScriptId = d.webScriptId ?? webFromRun ?? d.linkedWebScripts?.[0] ?? null
      const appScriptId = d.appScriptId ?? origRun?.app?.scriptId ?? d.linkedAppScripts?.[0] ?? null
      const scenarioFromRun =
        origRun?.kind === 'scenario' ? (/^scenario:\/\/([^/?#]+)/.exec(origRun.request.url)?.[1] ?? null) : null
      const scenarioId = scenarioFromRun ?? d.linkedScenarios?.[0] ?? null
      const interfaceId = origRun?.interfaceId ?? null

      let retestRunId: string
      let outcome: 'passed' | 'failed'

      if (webScriptId) {
        const ws = await webscripts.get(webScriptId)
        if (!ws) throw new HttpError(409, '脚本已删除，复测不可用', 'SCRIPT_DELETED')
        const envId = await resolveEnvId()
        const list = await runSuiteWebScriptsShared([webScriptId], envId, undefined, undefined, d.projectId)
        const first = list[0]
        if (!first) throw new HttpError(500, 'Web 脚本复测未产生运行记录')
        retestRunId = first.runId
        outcome = first.status === 'passed' ? 'passed' : 'failed'
      } else if (appScriptId) {
        const appScript = await tableOf<AppScript>('appscripts').get(appScriptId)
        if (!appScript) throw new HttpError(409, '脚本已删除，复测不可用', 'SCRIPT_DELETED')
        const syntheticSuite: Suite = {
          id: 'SUITE-000',
          projectId: d.projectId,
          name: `retest-${id}`,
          description: '',
          kind: 'app',
          scenarioIds: [],
          webScriptIds: [],
          appScriptIds: [appScriptId],
          retryCount: 0,
          executionMode: 'serial',
          concurrency: 1,
          disabledIds: [],
          createdAt: nowIso(),
          updatedAt: nowIso(),
          createdBy: 'human',
        }
        const list = await runAppSuiteScripts(syntheticSuite, {
          deviceId: (typeof body?.deviceId === 'string' && body.deviceId.trim()) || origRun?.app?.deviceId || undefined,
          appiumUrl:
            (typeof body?.appiumUrl === 'string' && body.appiumUrl.trim()) || origRun?.app?.appiumUrl || undefined,
          appProfileId: typeof body?.appProfileId === 'string' ? body.appProfileId : undefined,
          credentialId: typeof body?.credentialId === 'string' ? body.credentialId : undefined,
        })
        const first = list[0]
        if (!first) throw new HttpError(500, 'APP 脚本复测未产生运行记录')
        retestRunId = first.runId
        outcome = first.status === 'passed' ? 'passed' : 'failed'
      } else if (scenarioId) {
        const scn = await scenarios.get(scenarioId)
        if (!scn) throw new HttpError(409, '脚本已删除，复测不可用', 'SCRIPT_DELETED')
        const envId = await resolveEnvId()
        const list = await runSuiteScenariosShared([scenarioId], envId, undefined, undefined, d.projectId)
        const first = list[0]
        if (!first) throw new HttpError(500, '接口节点流复测未产生运行记录')
        retestRunId = first.runId
        outcome = first.status === 'passed' ? 'passed' : 'failed'
      } else if (interfaceId) {
        const iface = await interfaces.get(interfaceId)
        if (!iface) throw new HttpError(409, '脚本已删除，复测不可用', 'SCRIPT_DELETED')
        const envId = await resolveEnvId()
        const baseOrigin = req.headers.host ? `http://${req.headers.host}` : ''
        if (!baseOrigin) throw new HttpError(503, '宿主服务地址尚未就绪，稍后重试')
        const response = await fetch(`${baseOrigin}/tp/api/execute`, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'x-tp-token': token,
            ...(d.projectId ? { 'x-tp-workspace': d.projectId } : {}),
          },
          body: JSON.stringify({ interfaceId, environmentId: envId }),
          signal: AbortSignal.timeout(120_000),
        })
        const data = (await response.json().catch(() => ({}))) as { error?: string; run?: Run }
        if (!response.ok || !data.run) {
          throw new HttpError(response.status >= 400 ? response.status : 502, data.error ?? '接口复测执行失败')
        }
        retestRunId = data.run.id
        outcome = data.run.status === 'passed' ? 'passed' : 'failed'
      } else {
        throw new HttpError(409, '脚本已删除或未关联可执行脚本，复测不可用', 'SCRIPT_DELETED')
      }

      const at = nowIso()
      const nextRetestIds = [...(d.retestRunIds ?? []), retestRunId]
      const nextStatus: Defect['status'] = outcome === 'failed' ? 'open' : 'resolved'
      const updated: Defect = { ...d, status: nextStatus, retestRunIds: nextRetestIds, updatedAt: at }
      await defects.put(id, updated)
      await writeAudit('defect.retest', id, `run=${retestRunId} outcome=${outcome} nextStatus=${nextStatus}`).catch(
        () => undefined,
      )
      send(res, 200, {
        ok: true,
        retestRunId,
        outcome,
        item: updated,
        suggestClose: outcome === 'passed',
        suggestExperience: outcome === 'passed',
      })
    },
  }),

  defineRoute({
    method: 'POST',
    pattern: '/tp/api/defects',
    guard: 'write',
    schema: defectCreate,
    handler: async ({ rc, body }) => {
      const { req, res, activeProjectId, domain } = rc
      const { interfaces, runs, defects } = rc.tables
      const { recordGenerated } = rc.services
      const runId = body.runId ?? null
      let run: Run | null = null
      if (runId) {
        run = (await runs.get(runId)) ?? null
        if (!run) throw new HttpError(404, `运行记录不存在：${runId}`)
        if (run.defectId) throw new HttpError(409, `该运行已关联缺陷：${run.defectId}`)
      }
      const iface = run?.interfaceId ? ((await interfaces.get(run.interfaceId)) ?? null) : null
      const derived = run ? deriveDefectFromRun(run, iface) : null
      const at = nowIso()
      const id = await nextEntityId(domain, DEFAULT_PROJECT_ID, 'bug')
      const item: Defect = {
        id,
        projectId: activeProjectId,
        runId,
        title: body.title?.trim() || derived?.title || '未命名缺陷',
        severity: body.severity ?? 'normal',
        status: (body as { status?: Defect['status'] }).status ?? 'open',
        description: body.description?.trim() ? body.description : (derived?.description ?? ''),
        expected: body.expected ?? derived?.expected ?? '',
        actual: body.actual ?? derived?.actual ?? '',
        steps: body.steps ?? derived?.steps ?? [],
        assignee: body.assignee?.trim() ?? '',
        ...(body.milestone?.trim() ? { milestone: body.milestone.trim() } : {}),
        createdAt: at,
        updatedAt: at,
        createdBy: createdByOf(req),
      }
      await defects.put(id, item)
      await recordGenerated('defect', [id])
      let updatedRun: Run | null = null
      if (run) {
        updatedRun = { ...run, defectId: id, updatedAt: at }
        await runs.put(run.id, updatedRun)
      }
      send(res, 201, { ok: true, item, run: updatedRun })
    },
  }),

  defineRoute({
    method: 'GET',
    pattern: '/tp/api/defects/:id/export',
    guard: 'read',
    handler: async ({ rc, params }) => {
      const { res } = rc
      const { defects } = rc.tables
      const id = params.id
      const d = await defects.get(id)
      if (!d) throw new HttpError(404, `缺陷不存在：${id}`)
      const md = [
        `# ${d.id} ${d.title}`,
        '',
        `- **严重级**：${d.severity}`,
        `- **状态**：${d.status}`,
        `- **关联运行**：${d.runId ?? '—'}`,
        `- **复现次数**：${d.reproduceCount ?? 1}`,
        '',
        '## 问题描述',
        d.description || '—',
        '',
        '## 预期结果',
        d.expected || '—',
        '',
        '## 实际结果',
        d.actual || '—',
        '',
        '## 复现步骤',
        ...(d.steps.length > 0 ? d.steps.map((s, idx) => `${idx + 1}. ${s}`) : ['—']),
      ].join('\n')
      send(res, 200, { ok: true, format: 'md', filename: `${d.id}.md`, content: md })
    },
  }),

  defineRoute({
    method: 'PATCH',
    pattern: '/tp/api/defects/:id',
    guard: 'write',
    handler: async ({ rc, params }) => {
      const { req, res } = rc
      const { defects, runs } = rc.tables
      const id = params.id
      const rawBody = (await readJson(req)) as Record<string, unknown>
      const input = defectPatch.safeParse(rawBody)
      if (!input.success) throw new HttpError(422, formatZodIssue(input.error.issues))
      const existing = await defects.get(id)
      if (!existing) throw new HttpError(404, `缺陷不存在：${id}`)
      assertVersionMatch(existing, rawBody?.expectedVersion ?? rawBody?.version)
      let previousLinkedRun: Run | null = null
      let nextLinkedRun: Run | null = null
      if (input.data.runId !== undefined) {
        if (input.data.runId) {
          nextLinkedRun = (await runs.get(input.data.runId)) ?? null
          if (!nextLinkedRun) throw new HttpError(404, `运行记录不存在：${input.data.runId}`)
          if (nextLinkedRun.defectId && nextLinkedRun.defectId !== id) {
            throw new HttpError(409, `该运行已关联缺陷：${nextLinkedRun.defectId}`)
          }
        }
        if (existing.runId && existing.runId !== input.data.runId) {
          previousLinkedRun = (await runs.get(existing.runId)) ?? null
        }
      }
      const next = input.data.status
      let nextReopenCount = existing.reopenCount
      if (next && next !== existing.status) {
        const allowed = DEFECT_TRANSITIONS[existing.status] ?? []
        if (!allowed.includes(next)) {
          throw new HttpError(422, `缺陷状态不能从 ${existing.status} 直接变为 ${next}`)
        }
        if (
          (existing.status === 'resolved' || existing.status === 'closed') &&
          (next === 'open' || next === 'in_progress')
        ) {
          nextReopenCount = (existing.reopenCount ?? 0) + 1
        }
      }
      const updated: Defect = {
        ...existing,
        ...input.data,
        ...(input.data.milestone !== undefined ? { milestone: input.data.milestone.trim() || undefined } : {}),
        ...(nextReopenCount !== undefined ? { reopenCount: nextReopenCount } : {}),
        updatedAt: nowIso(),
        version: nextVersion(existing),
      }
      await defects.put(id, updated)
      if (previousLinkedRun && previousLinkedRun.defectId === id) {
        await runs.put(previousLinkedRun.id, { ...previousLinkedRun, defectId: null, updatedAt: nowIso() })
      }
      if (nextLinkedRun && nextLinkedRun.defectId !== id) {
        await runs.put(nextLinkedRun.id, { ...nextLinkedRun, defectId: id, updatedAt: nowIso() })
      }
      send(res, 200, { ok: true, item: updated })
    },
  }),

  defineRoute({
    method: 'DELETE',
    pattern: '/tp/api/defects/:id',
    guard: 'human-ui',
    guardLevel: 'L2',
    guardLabel: '删除缺陷',
    handler: async ({ rc, params }) => {
      const { res } = rc
      const { runs, defects } = rc.tables
      const id = params.id
      const existing = await defects.get(id)
      if (!existing) throw new HttpError(404, `缺陷不存在：${id}`)
      if (existing.runId) {
        const linked = await runs.get(existing.runId)
        if (linked && linked.defectId === id) {
          await runs.put(linked.id, { ...linked, defectId: null, updatedAt: nowIso() })
        }
      }
      await defects.delete?.(id)
      send(res, 200, { ok: true, id })
    },
  }),
])

export async function handleDefectsRoutes(rc: RouteContext): Promise<boolean> {
  return dispatchDefectsRoutes(rc)
}
