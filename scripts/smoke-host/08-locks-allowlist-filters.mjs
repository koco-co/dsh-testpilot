/** smoke-host 子模块：08-locks-allowlist-filters.mjs（从 scripts/smoke-host.mjs 拆分，保持断言顺序与隔离不变）。 */
import { createServer } from 'node:http'
import { networkInterfaces } from 'node:os'

export async function runLocksAllowlistAndFilters(ctx) {
  const { api, expect, tables } = ctx

  /* ===== 隐藏模块后台计划提醒回归：overview.hiddenPlanAlerts / 自动暂停 / 恢复 / 清理 ===== */
  {
    console.log('- hidden-plans: start')
    const isoAgo = (ms) => new Date(Date.now() - ms).toISOString()
    const mkSuiteKind = async (name, kind) => {
      const created = await api('/tp/api/suites', {
        method: 'POST',
        body: JSON.stringify({ name, kind, description: 'hidden-plan-alert regression' }),
      })
      expect(created.status === 201, `[hidden-alerts] 创建 ${kind} 套件失败：${JSON.stringify(created.body)}`)
      return created.body.item
    }
    const mkStoredPlan = async (name, suiteId, patch = {}) => {
      const created = await api('/tp/api/plans', {
        method: 'POST',
        body: JSON.stringify({ name, suiteId, cron: '0 9 * * 1-5', enabled: false }),
      })
      expect(created.status === 201, `[hidden-alerts] 创建计划失败：${JSON.stringify(created.body)}`)
      const id = created.body.item.id
      tables.get('plans').set(id, { ...tables.get('plans').get(id), environmentId: 'ENV-001', ...patch })
      return id
    }
    const suiteApi = await mkSuiteKind('隐藏提醒API套件', 'scenario')
    const suiteWeb = await mkSuiteKind('隐藏提醒Web套件', 'web')
    const suiteApp = await mkSuiteKind('隐藏提醒APP套件', 'app')
    const planWebRun = await mkStoredPlan('隐藏后仍在跑的Web计划', suiteWeb.id, {
      enabled: true,
      paused: false,
      cron: '* * * * *',
      lastRunAt: isoAgo(3 * 60_000),
      createdAt: isoAgo(10 * 60_000),
      updatedAt: isoAgo(3 * 60_000),
    })
    const planApiOdd = await mkStoredPlan('异常状态API计划', suiteApi.id, {
      enabled: true,
      paused: true,
      cron: '0 9 * * 1-5',
    })
    const planAppAutoPaused = await mkStoredPlan('校验失败自动暂停APP计划', suiteApp.id, {
      enabled: false,
      paused: true,
      lastError: 'L2 授权凭证已失效，请重新签发',
      lastRunAt: isoAgo(60_000),
    })
    const planWebManualPaused = await mkStoredPlan('已手动暂停的Web计划', suiteWeb.id, {
      enabled: false,
      paused: true,
      lastError: null,
    })
    const planWebOff = await mkStoredPlan('已关闭的Web计划', suiteWeb.id, { enabled: false, paused: false })

    // 1) 仅隐藏 web：只提醒 web 模块的启用计划；api/app 虽启用但模块可见 → 不出现
    const hideWeb = await api('/tp/api/settings', {
      method: 'PATCH',
      body: JSON.stringify({ modules: { web: false } }),
    })
    expect(hideWeb.status === 200, `[hidden-alerts] 隐藏 web 失败：${JSON.stringify(hideWeb.body)}`)
    const ovWeb = await api('/tp/api/overview')
    expect(
      ovWeb.status === 200 && ovWeb.body.hiddenPlanAlerts,
      `[hidden-alerts] overview 缺少 hiddenPlanAlerts：${JSON.stringify(ovWeb.body).slice(0, 300)}`,
    )
    let alerts = ovWeb.body.hiddenPlanAlerts
    expect(
      JSON.stringify(alerts.hiddenModules) === JSON.stringify(['web']),
      `[hidden-alerts] 仅隐藏 web 时 hiddenModules 应为 ['web']，实际 ${JSON.stringify(alerts.hiddenModules)}`,
    )
    expect(
      alerts.items.every((item) => item.moduleId === 'web'),
      `[hidden-alerts] 可见模块/api/app 计划不应出现：${JSON.stringify(alerts.items.map((i) => i.moduleId + ':' + i.planId))}`,
    )
    const webItem = alerts.items.find((item) => item.planId === planWebRun)
    expect(
      webItem && webItem.planType === 'plan' && webItem.moduleId === 'web' && webItem.running === true,
      `[hidden-alerts] web 启用计划应标记 running：${JSON.stringify(webItem)}`,
    )
    expect(
      webItem.failed === false &&
        webItem.missed === true &&
        webItem.missedCount >= 2 &&
        webItem.missedCount <= 5 &&
        typeof webItem.missedSince === 'string',
      `[hidden-alerts] 已错过推算异常：${JSON.stringify({ missed: webItem.missed, count: webItem.missedCount, since: webItem.missedSince })}`,
    )
    expect(
      webItem.cron === '* * * * *' &&
        typeof webItem.nextRunAt === 'string' &&
        webItem.suiteId === suiteWeb.id &&
        webItem.suiteName === suiteWeb.name,
      `[hidden-alerts] cron/nextRunAt/suite 映射异常：${JSON.stringify(webItem)}`,
    )
    expect(
      !alerts.items.some((item) =>
        [planApiOdd, planAppAutoPaused, planWebManualPaused, planWebOff].includes(item.planId),
      ),
      '[hidden-alerts] 可见模块计划、已手动暂停或已关闭计划不应出现',
    )
    expect(
      alerts.modules.length === 1 &&
        alerts.modules[0].moduleId === 'web' &&
        alerts.modules[0].runningCount >= 1 &&
        alerts.modules[0].missedPlanCount >= 1,
      `[hidden-alerts] web 模块汇总异常：${JSON.stringify(alerts.modules)}`,
    )
    expect(
      alerts.totals.running >= 1 && alerts.totals.missedRuns >= 2,
      `[hidden-alerts] totals 异常：${JSON.stringify(alerts.totals)}`,
    )

    // 2) 全部隐藏 + 压测计划：校验 perf 映射、自动暂停失败提醒、enabled+paused 不一致
    const perfScenario = await api('/tp/api/perf/scenarios', {
      method: 'POST',
      body: JSON.stringify({
        name: '隐藏提醒压测场景',
        url: 'http://127.0.0.1:1/hidden-alert',
        vus: 1,
        durationSec: 1,
      }),
    })
    expect(perfScenario.status === 201, `[hidden-alerts] 创建压测场景失败：${JSON.stringify(perfScenario.body)}`)
    const perfPlan = await api('/tp/api/perf/plans', {
      method: 'POST',
      body: JSON.stringify({
        name: '隐藏模块压测计划',
        scenarioId: perfScenario.body.item.id,
        cron: '0 9 * * 1-5',
        enabled: false,
      }),
    })
    expect(perfPlan.status === 201, `[hidden-alerts] 创建压测计划失败：${JSON.stringify(perfPlan.body)}`)
    const perfPlanId = perfPlan.body.item.id
    tables.get('perfplans').set(perfPlanId, {
      ...tables.get('perfplans').get(perfPlanId),
      enabled: true,
      paused: false,
      lastError: '上次压测运行失败：HTTP 500',
      lastRunAt: isoAgo(2 * 60_000),
      updatedAt: isoAgo(2 * 60_000),
    })
    const hideAll = await api('/tp/api/settings', {
      method: 'PATCH',
      body: JSON.stringify({ modules: { api: false, web: false, app: false, perf: false } }),
    })
    expect(hideAll.status === 200, `[hidden-alerts] 隐藏全部模块失败：${JSON.stringify(hideAll.body)}`)
    const ovAll = await api('/tp/api/overview')
    alerts = ovAll.body.hiddenPlanAlerts
    expect(
      JSON.stringify(alerts.hiddenModules) === JSON.stringify(['api', 'web', 'app', 'perf']),
      `[hidden-alerts] 全部隐藏时 hiddenModules 异常：${JSON.stringify(alerts.hiddenModules)}`,
    )
    const apiItem = alerts.items.find((item) => item.planId === planApiOdd)
    expect(
      apiItem &&
        apiItem.moduleId === 'api' &&
        apiItem.running === true &&
        apiItem.inconsistent === true &&
        apiItem.failed === false,
      `[hidden-alerts] enabled+paused 歧义计划应按 running+inconsistent 处理：${JSON.stringify(apiItem)}`,
    )
    const appItem = alerts.items.find((item) => item.planId === planAppAutoPaused)
    expect(
      appItem &&
        appItem.moduleId === 'app' &&
        appItem.running === false &&
        appItem.autoPaused === true &&
        appItem.failed === true &&
        appItem.lastError === 'L2 授权凭证已失效，请重新签发',
      `[hidden-alerts] 自动暂停计划应 autoPaused+failed 且不算 running：${JSON.stringify(appItem)}`,
    )
    expect(
      !alerts.items.some((item) => [planWebManualPaused, planWebOff].includes(item.planId)),
      '[hidden-alerts] 已手动暂停/已关闭计划不应出现',
    )
    const perfItem = alerts.items.find((item) => item.planId === perfPlanId)
    expect(
      perfItem &&
        perfItem.moduleId === 'perf' &&
        perfItem.planType === 'perfplan' &&
        perfItem.running === true &&
        perfItem.failed === true &&
        perfItem.missed === false &&
        perfItem.lastError === '上次压测运行失败：HTTP 500' &&
        perfItem.scenarioId === perfScenario.body.item.id &&
        perfItem.scenarioName === '隐藏提醒压测场景' &&
        perfItem.suiteId === null,
      `[hidden-alerts] perf 计划映射/失败提醒异常：${JSON.stringify(perfItem)}`,
    )
    expect(
      alerts.totals.failed >= 2 && alerts.totals.autoPaused >= 1 && alerts.totals.running >= 3,
      `[hidden-alerts] 全部隐藏 totals 异常：${JSON.stringify(alerts.totals)}`,
    )
    expect(
      alerts.modules.map((m) => m.moduleId).join(',') === 'api,web,app,perf',
      `[hidden-alerts] 模块汇总顺序异常：${JSON.stringify(alerts.modules.map((m) => m.moduleId))}`,
    )

    // 3) PATCH 暂停真实生效：普通 plan / perfplan（保留 lastError 并标记 paused）
    const pausePlan = await api(`/tp/api/plans/${planWebRun}`, {
      method: 'PATCH',
      body: JSON.stringify({ enabled: false, paused: true }),
    })
    expect(
      pausePlan.status === 200 && pausePlan.body.item.enabled === false && pausePlan.body.item.paused === true,
      `[hidden-alerts] PATCH plan 暂停 ${planWebRun} 失败：${JSON.stringify(pausePlan.body).slice(0, 300)}`,
    )
    const pausePerf = await api(`/tp/api/perf/plans/${perfPlanId}`, {
      method: 'PATCH',
      body: JSON.stringify({ enabled: false, paused: true }),
    })
    expect(
      pausePerf.status === 200 &&
        pausePerf.body.item.enabled === false &&
        pausePerf.body.item.paused === true &&
        pausePerf.body.item.lastError === '上次压测运行失败：HTTP 500',
      `[hidden-alerts] PATCH perfplan 暂停失败或 lastError 丢失：${JSON.stringify(pausePerf.body).slice(0, 300)}`,
    )
    const ovPaused = await api('/tp/api/overview')
    alerts = ovPaused.body.hiddenPlanAlerts
    const pausedPerfItem = alerts.items.find((item) => item.planId === perfPlanId)
    expect(
      pausedPerfItem &&
        pausedPerfItem.running === false &&
        pausedPerfItem.autoPaused === true &&
        pausedPerfItem.failed === true,
      `[hidden-alerts] perf 暂停后应移出后台运行但保留失败提醒：${JSON.stringify(pausedPerfItem)}`,
    )
    expect(
      !alerts.items.some((item) => item.planId === planWebRun),
      '[hidden-alerts] 无 lastError 的普通计划暂停成功后应移出提醒',
    )
    expect(alerts.totals.running >= 2, `[hidden-alerts] 暂停后 running 计数应下降：${JSON.stringify(alerts.totals)}`)
    console.log('- hidden-plans: overview.hiddenPlanAlerts / pause regression ok')

    // 4) 恢复设置与清理
    const restore = await api('/tp/api/settings', {
      method: 'PATCH',
      body: JSON.stringify({ modules: { api: null, web: null, app: null, perf: null } }),
    })
    expect(restore.status === 200, `[hidden-alerts] 恢复模块显示失败：${JSON.stringify(restore.body)}`)
    const ovRestored = await api('/tp/api/overview')
    expect(
      JSON.stringify(ovRestored.body.hiddenPlanAlerts.hiddenModules) === '[]',
      `[hidden-alerts] 恢复后 hiddenModules 应为空：${JSON.stringify(ovRestored.body.hiddenPlanAlerts.hiddenModules)}`,
    )
    for (const [tableName, id] of [
      ['plans', planWebRun],
      ['plans', planApiOdd],
      ['plans', planAppAutoPaused],
      ['plans', planWebManualPaused],
      ['plans', planWebOff],
      ['perfplans', perfPlanId],
      ['suites', suiteApi.id],
      ['suites', suiteWeb.id],
      ['suites', suiteApp.id],
      ['perfscenarios', perfScenario.body.item.id],
    ]) {
      try {
        tables.get(tableName)?.delete(id)
      } catch {
        /* ignore */
      }
    }
    console.log('- hidden-plans: restore & cleanup ok')
  }

  // #301 & #302: 功能测试模块 D1-D8 专项回归（文档导入上限、乐观锁、废弃联动、覆盖审计、强引用保护与基线校验）
  {
    const wsHeaders = { 'x-tp-workspace': 'WS-FUNC-301' }
    const wsApi = (p, init = {}) => api(p, { ...init, headers: { ...wsHeaders, ...(init.headers ?? {}) } })

    // D1: docs/import 允许 >1000KB JSON 请求体（上限约 6 MB / 8MB base64）
    const d1Mid = await wsApi('/tp/api/docs/import', {
      method: 'POST',
      body: JSON.stringify({ fileName: 'mid.txt', base64: Buffer.from('X'.repeat(1_200_000)).toString('base64') }),
    })
    expect(
      d1Mid.status === 422 && /过长/.test(String(d1Mid.body?.error)),
      `[#301 D1] 1.2MB 不应被 1000KB 上限误杀：${d1Mid.status} ${JSON.stringify(d1Mid.body)}`,
    )
    const d1Over = await wsApi('/tp/api/docs/import', {
      method: 'POST',
      body: JSON.stringify({ fileName: 'over.txt', base64: 'A'.repeat(8 * 1024 * 1024 + 100) }),
    })
    expect(
      d1Over.status === 413 && /6 MB/.test(String(d1Over.body?.error)),
      `[#301 D1] 超 6MB 应返回 413：${d1Over.status} ${JSON.stringify(d1Over.body)}`,
    )

    // D2: 新建文档 version:0 兼容 assertVersionMatch 且 expectedUpdatedAt 拦截并发覆盖
    const d2Doc = await wsApi('/tp/api/docs', {
      method: 'POST',
      body: JSON.stringify({ title: 'D2 文档', content: '初始正文' }),
    })
    expect(
      d2Doc.status === 201 && d2Doc.body.item.version === 0,
      `[#301 D2] 新建文档失败：${JSON.stringify(d2Doc.body)}`,
    )
    const d2T0 = d2Doc.body.item.updatedAt
    await new Promise((r) => setTimeout(r, 15))
    const d2Edit1 = await wsApi(`/tp/api/docs/${d2Doc.body.item.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ title: 'D2 修订1', expectedVersion: 0, expectedUpdatedAt: d2T0 }),
    })
    const d2Stale = await wsApi(`/tp/api/docs/${d2Doc.body.item.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ title: 'D2 并发覆盖', expectedVersion: 0, expectedUpdatedAt: d2T0 }),
    })
    expect(
      d2Edit1.status === 200 && d2Stale.status === 409,
      `[#301 D2] 文档乐观锁异常：edit1=${d2Edit1.status} stale=${d2Stale.status}`,
    )

    // D3: 用例规范 PATCH 支持 expectedUpdatedAt 乐观锁
    const d3Spec = await wsApi('/tp/api/case-specs', { method: 'POST', body: JSON.stringify({ title: 'D3 规范' }) })
    const d3T0 = d3Spec.body.item.updatedAt
    await new Promise((r) => setTimeout(r, 15))
    const d3Edit1 = await wsApi(`/tp/api/case-specs/${d3Spec.body.item.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ title: 'D3 修订1', expectedUpdatedAt: d3T0 }),
    })
    const d3Stale = await wsApi(`/tp/api/case-specs/${d3Spec.body.item.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ title: 'D3 并发覆盖', expectedUpdatedAt: d3T0 }),
    })
    expect(
      d3Edit1.status === 200 && d3Stale.status === 409,
      `[#301 D3] 用例规范乐观锁异常：edit1=${d3Edit1.status} stale=${d3Stale.status}`,
    )

    // D4 / D5 / D6 / D7: 用例 expectedVersion、status:'deprecated' 联动、覆盖审计剔除、linkedScenarios 撤销强引用保护
    const dMod = await wsApi('/tp/api/function-modules', {
      method: 'POST',
      body: JSON.stringify({ name: 'D4-7 回归模块' }),
    })
    const dTp = await wsApi('/tp/api/testpoints', {
      method: 'POST',
      body: JSON.stringify({ title: 'D6 测试点', moduleId: dMod.body.item.id, docId: d2Doc.body.item.id }),
    })
    const dCase = await wsApi('/tp/api/cases', {
      method: 'POST',
      body: JSON.stringify({
        title: 'D4-7 用例',
        moduleId: dMod.body.item.id,
        testPointId: dTp.body.item.id,
        steps: ['步骤1'],
      }),
    })
    const dCaseId = dCase.body.item.id
    const dCaseV0 = dCase.body.item.version ?? 1
    const d4Edit1 = await wsApi(`/tp/api/cases/${dCaseId}`, {
      method: 'PATCH',
      body: JSON.stringify({ title: 'D4 修订1', expectedVersion: dCaseV0 }),
    })
    const d4Stale = await wsApi(`/tp/api/cases/${dCaseId}`, {
      method: 'PATCH',
      body: JSON.stringify({ title: 'D4 覆盖', expectedVersion: dCaseV0 }),
    })
    expect(
      d4Edit1.status === 200 && d4Stale.status === 409,
      `[#301 D4] 用例 expectedVersion 乐观锁异常：edit1=${d4Edit1.status} stale=${d4Stale.status}`,
    )

    const dIface = await wsApi('/tp/api/interfaces', {
      method: 'POST',
      body: JSON.stringify({ name: 'D5 接口', method: 'GET', path: '/health' }),
    })
    const dScn = await wsApi('/tp/api/scenarios', {
      method: 'POST',
      body: JSON.stringify({
        name: 'D5 场景',
        steps: [{ kind: 'request', interfaceId: dIface.body.item.id, name: 's1' }],
      }),
    })
    const dScnId = dScn.body.item.id
    await wsApi(`/tp/api/scenarios/${dScnId}`, { method: 'PATCH', body: JSON.stringify({ status: 'confirmed' }) })
    await wsApi(`/tp/api/cases/${dCaseId}/link-scripts`, {
      method: 'POST',
      body: JSON.stringify({ scenarioIds: [dScnId] }),
    })

    const d5Dep = await wsApi(`/tp/api/cases/${dCaseId}`, {
      method: 'PATCH',
      body: JSON.stringify({ status: 'deprecated' }),
    })
    const d5ScnDep = (await wsApi('/tp/api/scenarios')).body.items.find((s) => s.id === dScnId)
    expect(
      d5Dep.body.item.reviewStage === 'deprecated' && d5ScnDep?.syncStatus === 'upstream_deprecated',
      `[#301 D5] 废弃联动异常：stage=${d5Dep.body.item.reviewStage} sync=${d5ScnDep?.syncStatus}`,
    )

    const d6Cov = await wsApi('/tp/api/coverage/requirements')
    expect(
      d6Cov.body.summary.cases === 0 && d6Cov.body.summary.coveredTestPoints === 0,
      `[#301 D6] 覆盖审计未剔除废弃用例：${JSON.stringify(d6Cov.body.summary)}`,
    )

    const d5Rest = await wsApi(`/tp/api/cases/${dCaseId}`, {
      method: 'PATCH',
      body: JSON.stringify({ status: 'draft' }),
    })
    const d5ScnRest = (await wsApi('/tp/api/scenarios')).body.items.find((s) => s.id === dScnId)
    expect(
      d5Rest.body.item.reviewStage === 'draft' && d5ScnRest?.syncStatus === 'upstream_warning',
      `[#301 D5] 恢复联动异常：stage=${d5Rest.body.item.reviewStage} sync=${d5ScnRest?.syncStatus}`,
    )

    const d7Linked = await wsApi('/tp/api/cases', {
      method: 'POST',
      body: JSON.stringify({ title: 'D7 关联未编辑草稿', moduleId: dMod.body.item.id, steps: ['s'] }),
    })
    await wsApi(`/tp/api/cases/${d7Linked.body.item.id}/link-scripts`, {
      method: 'POST',
      body: JSON.stringify({ scenarioIds: [dScnId] }),
    })
    const d7Free = await wsApi('/tp/api/cases', {
      method: 'POST',
      body: JSON.stringify({ title: 'D7 无引用草稿', moduleId: dMod.body.item.id, steps: ['s'] }),
    })
    const d7Batch = await wsApi('/tp/api/ai-batches', {
      method: 'POST',
      body: JSON.stringify({
        skill: 'functional-cases',
        objectType: 'case',
        targetIds: [d7Linked.body.item.id, d7Free.body.item.id],
      }),
    })
    const d7Cred = await wsApi('/tp/api/credentials/issue', {
      method: 'POST',
      body: JSON.stringify({ kind: 'l2_onetime', action: 'ai_batch_revert', targetId: d7Batch.body.batch.id }),
    })
    const d7Rev = await wsApi(`/tp/api/ai-batches/${d7Batch.body.batch.id}/revert`, {
      method: 'POST',
      body: JSON.stringify({ credentialId: d7Cred.body.credential.id }),
    })
    const d7Skip = (d7Rev.body.skippedItems ?? []).find((s) => s.id === d7Linked.body.item.id)
    expect(
      d7Rev.status === 200 && d7Rev.body.revertedCount === 1 && Boolean(d7Skip && /接口场景/.test(d7Skip.reason)),
      `[#301 D7] AI 批次撤销强引用保护异常：${JSON.stringify(d7Rev.body)}`,
    )

    // D8: source/baseline 支持可选 commit/ref 校验与参数注入防护（兼容 CI 浅克隆 fetch-depth=1）
    await wsApi('/tp/api/source/config', { method: 'PATCH', body: JSON.stringify({ sourceDir: process.cwd() }) })
    const d8Head = await wsApi('/tp/api/source/baseline', { method: 'POST', body: '{}' })
    const d8Short = await wsApi('/tp/api/source/baseline', {
      method: 'POST',
      body: JSON.stringify({ commit: String(d8Head.body.baseline).slice(0, 7) }),
    })
    const d8Bad = await wsApi('/tp/api/source/baseline', {
      method: 'POST',
      body: JSON.stringify({ commit: 'deadbeef00000000000000000000000000000000' }),
    })
    const d8Flag = await wsApi('/tp/api/source/baseline', {
      method: 'POST',
      body: JSON.stringify({ commit: '--help' }),
    })
    expect(
      d8Head.status === 200 &&
        d8Short.status === 200 &&
        d8Short.body.baseline === d8Head.body.baseline &&
        d8Bad.status === 422 &&
        d8Bad.body.code === 'INVALID_COMMIT' &&
        d8Flag.status === 422 &&
        d8Flag.body.code === 'INVALID_COMMIT',
      `[#301 D8] 基线提交校验异常：head=${d8Head.status} short=${d8Short.status} bad=${d8Bad.status}/${d8Bad.body?.code} flag=${d8Flag.status}/${d8Flag.body?.code}`,
    )

    // #304: 测试套件与压测场景 PATCH expectedVersion 乐观锁不被 Zod 剥离
    const s304 = await wsApi('/tp/api/suites', {
      method: 'POST',
      body: JSON.stringify({ name: '套件乐观锁回归', scenarioIds: [dScnId] }),
    })
    const s304V0 = s304.body.item.version ?? 1
    const s304Edit1 = await wsApi(`/tp/api/suites/${s304.body.item.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ name: '套件乐观锁v1', expectedVersion: s304V0 }),
    })
    const s304Stale = await wsApi(`/tp/api/suites/${s304.body.item.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ name: '套件并发覆盖', expectedVersion: s304V0 }),
    })
    expect(
      s304Edit1.status === 200 && s304Stale.status === 409,
      `[#304] 套件乐观锁异常：edit1=${s304Edit1.status} stale=${s304Stale.status}`,
    )

    const p304 = await wsApi('/tp/api/perf/scenarios', {
      method: 'POST',
      body: JSON.stringify({
        name: '压测乐观锁回归',
        method: 'GET',
        url: 'http://127.0.0.1:4173/health',
        vus: 2,
        durationSec: 5,
      }),
    })
    const p304V0 = p304.body.item.meta?.version ?? 1
    const p304Edit1 = await wsApi(`/tp/api/perf/scenarios/${p304.body.item.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ description: '修订1', expectedVersion: p304V0 }),
    })
    const p304Stale = await wsApi(`/tp/api/perf/scenarios/${p304.body.item.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ description: '并发覆盖', expectedVersion: p304V0 }),
    })
    expect(
      p304Edit1.status === 200 && p304Stale.status === 409,
      `[#304] 压测场景乐观锁异常：edit1=${p304Edit1.status} stale=${p304Stale.status}`,
    )

    // #305: Web 公共流程 PATCH 乐观锁（expectedVersion & expectedUpdatedAt）
    const wf305 = await wsApi('/tp/api/weflows', {
      method: 'POST',
      body: JSON.stringify({ name: 'Web公共流程乐观锁', description: 'desc', content: 'step 1' }),
    })
    const wf305T0 = wf305.body.item.meta?.updatedAt
    await new Promise((r) => setTimeout(r, 15))
    const wf305Edit1 = await wsApi(`/tp/api/weflows/${wf305.body.item.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ name: 'Web公共流程v1', expectedVersion: 1, expectedUpdatedAt: wf305T0 }),
    })
    const wf305Stale = await wsApi(`/tp/api/weflows/${wf305.body.item.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ name: 'Web公共流程覆盖', expectedVersion: 1, expectedUpdatedAt: wf305T0 }),
    })
    expect(
      wf305Edit1.status === 200 && wf305Stale.status === 409,
      `[#305] Web公共流程乐观锁异常：edit1=${wf305Edit1.status} stale=${wf305Stale.status}`,
    )

    // #306: 压测数据集、压测计划与采集器 PATCH 乐观锁
    const ds306 = await wsApi('/tp/api/perf/datasets', {
      method: 'POST',
      body: JSON.stringify({ name: '压测数据集锁', rows: [{ k: '1' }] }),
    })
    const ds306Edit1 = await wsApi(`/tp/api/perf/datasets/${ds306.body.item.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ name: '压测数据集v1', expectedVersion: 1 }),
    })
    const ds306Stale = await wsApi(`/tp/api/perf/datasets/${ds306.body.item.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ name: '压测数据集覆盖', expectedVersion: 1 }),
    })
    expect(
      ds306Edit1.status === 200 && ds306Stale.status === 409,
      `[#306] 压测数据集乐观锁异常：edit1=${ds306Edit1.status} stale=${ds306Stale.status}`,
    )

    const pp306 = await wsApi('/tp/api/perf/plans', {
      method: 'POST',
      body: JSON.stringify({ name: '压测计划锁', scenarioId: p304.body.item.id, cron: '0 */6 * * *', enabled: false }),
    })
    const pp306Edit1 = await wsApi(`/tp/api/perf/plans/${pp306.body.item.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ name: '压测计划v1', expectedVersion: 1 }),
    })
    const pp306Stale = await wsApi(`/tp/api/perf/plans/${pp306.body.item.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ name: '压测计划覆盖', expectedVersion: 1 }),
    })
    expect(
      pp306Edit1.status === 200 && pp306Stale.status === 409,
      `[#306] 压测计划乐观锁异常：edit1=${pp306Edit1.status} stale=${pp306Stale.status}`,
    )

    const pc306 = await wsApi('/tp/api/perf/collectors', {
      method: 'POST',
      body: JSON.stringify({ name: '采集器锁', baseUrl: 'http://127.0.0.1:9090' }),
    })
    const pc306Edit1 = await wsApi(`/tp/api/perf/collectors/${pc306.body.item.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ name: '采集器v1', expectedVersion: 1 }),
    })
    const pc306Stale = await wsApi(`/tp/api/perf/collectors/${pc306.body.item.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ name: '采集器覆盖', expectedVersion: 1 }),
    })
    expect(
      pc306Edit1.status === 200 && pc306Stale.status === 409,
      `[#306] 采集器乐观锁异常：edit1=${pc306Edit1.status} stale=${pc306Stale.status}`,
    )

    // #307: 数据库连接与公共 SQL 片段 PATCH 乐观锁
    const db307 = await wsApi('/tp/api/db/connections', {
      method: 'POST',
      body: JSON.stringify({
        name: 'PG锁测试',
        kind: 'postgresql',
        host: '127.0.0.1',
        port: 5432,
        database: 'pagila',
        username: 'postgres',
      }),
    })
    const db307Edit1 = await wsApi(`/tp/api/db/connections/${db307.body.item.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ name: 'PG锁v1', expectedVersion: 1 }),
    })
    const db307Stale = await wsApi(`/tp/api/db/connections/${db307.body.item.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ name: 'PG锁覆盖', expectedVersion: 1 }),
    })
    expect(
      db307Edit1.status === 200 && db307Stale.status === 409,
      `[#307] 数据库连接乐观锁异常：edit1=${db307Edit1.status} stale=${db307Stale.status}`,
    )

    const sn307 = await wsApi('/tp/api/sqlsnippets', {
      method: 'POST',
      body: JSON.stringify({ name: 'SQL锁测试', sql: 'SELECT 1', connectionId: db307.body.item.id }),
    })
    const sn307Edit1 = await wsApi(`/tp/api/sqlsnippets/${sn307.body.item.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ name: 'SQL锁v1', expectedVersion: 1 }),
    })
    const sn307Stale = await wsApi(`/tp/api/sqlsnippets/${sn307.body.item.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ name: 'SQL锁覆盖', expectedVersion: 1 }),
    })
    expect(
      sn307Edit1.status === 200 && sn307Stale.status === 409,
      `[#307] SQL片段乐观锁异常：edit1=${sn307Edit1.status} stale=${sn307Stale.status}`,
    )

    console.log(
      '- #301/#304/#305/#306/#307: full cross-module functional/api/web/perf/db optimistic lock & D1-D8 regression ok',
    )
  }

  // #211: OpenAPI 3 servers 的路径前缀必须并入导入接口路径（operation/path/root 三级覆盖）。
  {
    const prefixedOpenapi = JSON.stringify({
      openapi: '3.0.3',
      info: { title: 'server prefix smoke', version: '1.0' },
      servers: [{ url: 'https://petstore3.swagger.io/api/v3/' }],
      paths: {
        '/pet': { get: { summary: 'root server' } },
        '/override': {
          servers: [{ url: '/path-base' }],
          get: { servers: [{ url: '/v2' }], summary: 'operation server' },
          post: { summary: 'path server' },
        },
      },
    })
    const serverImport = await api('/tp/api/interfaces/import', {
      method: 'POST',
      body: JSON.stringify({ content: prefixedOpenapi }),
    })
    const serverPaths = (serverImport.body.items || []).map((item) => `${item.method} ${item.path}`).sort()
    expect(
      serverImport.status === 200 &&
        serverImport.body.imported === 3 &&
        JSON.stringify(serverPaths) ===
          JSON.stringify(['GET /api/v3/pet', 'GET /v2/override', 'POST /path-base/override']),
      `[#211] OpenAPI servers 前缀未并入导入路径：${JSON.stringify({ status: serverImport.status, paths: serverPaths })}`,
    )
  }

  // #151：出站 allowlist 必须透传到接口直跑、节点流、性能压测与远程数据库四条路径。
  {
    const lan = Object.values(networkInterfaces())
      .flat()
      .find((item) => item && item.family === 'IPv4' && !item.internal)?.address
    expect(Boolean(lan), '#151 自动回归需要本机非回环 IPv4 地址')
    const lanCidr = `${lan.split('.').slice(0, 3).join('.')}.0/24`
    let okHits = 0
    let redirectHits = 0
    const allowTargetServer = createServer((req, res) => {
      if (req.url === '/redirect') {
        redirectHits += 1
        res.writeHead(302, { location: `http://${lan}:${allowTargetServer.address().port}/ok` })
        res.end()
        return
      }
      if (req.url?.includes('/api/v1/query_range')) {
        redirectHits += 1
        res.writeHead(302, { location: `http://${lan}:${allowTargetServer.address().port}/ok` })
        res.end()
        return
      }
      if (req.url === '/ok') okHits += 1
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ ok: true }))
    })
    await new Promise((resolve) => allowTargetServer.listen(0, '0.0.0.0', resolve))
    const allowTargetPort = allowTargetServer.address().port
    const lanUrl = `http://${lan}:${allowTargetPort}/ok`
    const created = { perf: [], db: [], scenarios: [], interfaces: [], environments: [], allowlist: [], collectors: [] }
    try {
      const allowEnv = await api('/tp/api/environments', {
        method: 'POST',
        body: JSON.stringify({ scope: 'api', name: '#151回环入口', baseUrl: `http://127.0.0.1:${allowTargetPort}` }),
      })
      expect(allowEnv.status === 201, `[#151] 回环测试环境创建失败：${JSON.stringify(allowEnv.body)}`)
      created.environments.push(allowEnv.body.item.id)
      const allowIface = await api('/tp/api/interfaces', {
        method: 'POST',
        body: JSON.stringify({ name: '#151跳转接口', method: 'GET', path: '/redirect' }),
      })
      expect(allowIface.status === 201, `[#151] 跳转测试接口创建失败：${JSON.stringify(allowIface.body)}`)
      created.interfaces.push(allowIface.body.item.id)
      const allowScenario = await api('/tp/api/scenarios', {
        method: 'POST',
        body: JSON.stringify({
          name: '#151白名单透传回归',
          steps: [{ kind: 'request', interfaceId: allowIface.body.item.id, name: '跳转白名单验证' }],
        }),
      })
      const allowScenarioId = allowScenario.body.item.id
      created.scenarios.push(allowScenarioId)
      const allowConfirm = await api(`/tp/api/scenarios/${allowScenarioId}`, {
        method: 'PATCH',
        body: JSON.stringify({ status: 'confirmed' }),
      })
      expect(
        allowConfirm.status === 200 && allowConfirm.body.item?.status === 'confirmed',
        `[#151] 节点流确认失败：${JSON.stringify(allowConfirm.body)}`,
      )

      const blockedScenario = await api(`/tp/api/scenarios/${allowScenarioId}/execute`, {
        method: 'POST',
        body: JSON.stringify({ environmentId: allowEnv.body.item.id }),
      })
      expect(
        blockedScenario.status === 200 &&
          blockedScenario.body.run?.status !== 'passed' &&
          /白名单/.test(JSON.stringify(blockedScenario.body)),
        `[#151] 未放行时节点流 302 应被拦截：${JSON.stringify(blockedScenario.body)}`,
      )
      const blockedDirect = await api('/tp/api/execute', {
        method: 'POST',
        body: JSON.stringify({ method: 'GET', url: lanUrl, timeoutMs: 1000 }),
      })
      expect(
        blockedDirect.status === 200 &&
          blockedDirect.body.result?.ok === false &&
          /白名单/.test(String(blockedDirect.body.result?.error)),
        `[#151] 未放行时接口直跑应被拦截：${JSON.stringify(blockedDirect.body)}`,
      )
      const blockedPerf = await api('/tp/api/perf/scenarios', {
        method: 'POST',
        body: JSON.stringify({ name: '#151未放行性能场景', url: lanUrl, vus: 1, durationSec: 1 }),
      })
      expect(
        blockedPerf.status === 422 && blockedPerf.body.code === 'ALLOWLIST_BLOCKED',
        `[#151] 未放行时性能场景应被拦截：${JSON.stringify(blockedPerf.body)}`,
      )
      const dbPayload = {
        name: '#151未放行数据库',
        kind: 'mysql',
        host: lan,
        port: 3306,
        database: 'audit151',
        username: 'audit',
        password: 'audit-not-secret',
      }
      const blockedDb = await api('/tp/api/db/connections', { method: 'POST', body: JSON.stringify(dbPayload) })
      expect(
        blockedDb.status === 422 && blockedDb.body.code === 'ALLOWLIST_BLOCKED',
        `[#151] 未放行时数据库连接应被拦截：${JSON.stringify(blockedDb.body)}`,
      )
      const blockedCollector = await api('/tp/api/perf/collectors', {
        method: 'POST',
        body: JSON.stringify({ name: '#151未放行采集器', baseUrl: lanUrl }),
      })
      expect(
        blockedCollector.status === 422 && blockedCollector.body.code === 'ALLOWLIST_BLOCKED',
        `[#151] 未放行时性能采集器应被拦截：${JSON.stringify(blockedCollector.body)}`,
      )

      const added = await api('/tp/api/security/allowlist', {
        method: 'POST',
        body: JSON.stringify({ kind: 'cidr', pattern: lanCidr, note: '#151 smoke regression' }),
      })
      expect(
        added.status === 201 && added.body.entry?.pattern === lanCidr,
        `[#151] 测试 allowlist 创建失败：${JSON.stringify(added.body)}`,
      )
      created.allowlist.push(added.body.entry.id)

      const passedDirect = await api('/tp/api/execute', {
        method: 'POST',
        body: JSON.stringify({ method: 'GET', url: lanUrl, timeoutMs: 3000 }),
      })
      expect(
        passedDirect.status === 200 &&
          passedDirect.body.result?.ok === true &&
          passedDirect.body.run?.status === 'passed',
        `[#151] 放行后接口直跑应命中：${JSON.stringify(passedDirect.body)}`,
      )
      const passedScenario = await api(`/tp/api/scenarios/${allowScenarioId}/execute`, {
        method: 'POST',
        body: JSON.stringify({ environmentId: allowEnv.body.item.id }),
      })
      expect(
        passedScenario.status === 200 && passedScenario.body.run?.status === 'passed',
        `[#151] 放行后节点流 302 应命中：${JSON.stringify(passedScenario.body)}`,
      )
      const allowedPerf = await api('/tp/api/perf/scenarios', {
        method: 'POST',
        body: JSON.stringify({ name: '#151放行性能场景', url: lanUrl, vus: 1, durationSec: 1 }),
      })
      expect(allowedPerf.status === 201, `[#151] 放行后性能场景应可创建：${JSON.stringify(allowedPerf.body)}`)
      created.perf.push(allowedPerf.body.item.id)
      const perfRan = await api(`/tp/api/perf/scenarios/${allowedPerf.body.item.id}/run`, {
        method: 'POST',
        body: JSON.stringify({}),
      })
      expect(
        perfRan.status === 200 && perfRan.body.run?.status === 'passed' && okHits > 0,
        `[#151] 放行后性能请求应命中：${JSON.stringify({ status: perfRan.status, run: perfRan.body.run?.status, hits: okHits })}`,
      )
      const allowedDb = await api('/tp/api/db/connections', { method: 'POST', body: JSON.stringify(dbPayload) })
      expect(allowedDb.status === 201, `[#151] 放行后数据库连接应可保存：${JSON.stringify(allowedDb.body)}`)
      created.db.push(allowedDb.body.item.id)
      const allowedCollector = await api('/tp/api/perf/collectors', {
        method: 'POST',
        body: JSON.stringify({ name: '#151放行采集器', baseUrl: lanUrl }),
      })
      expect(
        allowedCollector.status === 201,
        `[#151] 放行后性能采集器应可创建：${JSON.stringify(allowedCollector.body)}`,
      )
      created.collectors.push(allowedCollector.body.item.id)
      const redirectingCollector = await api(`/tp/api/perf/collectors/${allowedCollector.body.item.id}/test`, {
        method: 'POST',
      })
      expect(
        redirectingCollector.status === 424 && /重定向/.test(String(redirectingCollector.body.error)),
        `[#151] 放行后采集器也不得自动跟随 302：${JSON.stringify(redirectingCollector.body)}`,
      )

      const removed = await api(`/tp/api/security/allowlist/${added.body.entry.id}`, { method: 'DELETE' })
      expect(removed.status === 200, `[#151] 临时 allowlist 清理失败：${JSON.stringify(removed.body)}`)
      created.allowlist = []
      const blockedAgain = await api('/tp/api/execute', {
        method: 'POST',
        body: JSON.stringify({ method: 'GET', url: lanUrl, timeoutMs: 1000 }),
      })
      expect(
        blockedAgain.status === 200 &&
          blockedAgain.body.result?.ok === false &&
          /白名单/.test(String(blockedAgain.body.result?.error)),
        `[#151] 移除 allowlist 后应再次拦截：${JSON.stringify(blockedAgain.body)}`,
      )
      const blockedCollectorAgain = await api(`/tp/api/perf/collectors/${allowedCollector.body.item.id}/test`, {
        method: 'POST',
      })
      expect(
        blockedCollectorAgain.status === 422 && blockedCollectorAgain.body.code === 'ALLOWLIST_BLOCKED',
        `[#151] 移除 allowlist 后采集器应再次被拦截：${JSON.stringify(blockedCollectorAgain.body)}`,
      )
      expect(redirectHits > 0 && okHits > 0, `[#151] 白名单回归服务未观测到请求：redirect=${redirectHits} ok=${okHits}`)
    } finally {
      for (const id of created.collectors) await api(`/tp/api/perf/collectors/${id}`, { method: 'DELETE' })
      for (const id of created.perf) await api(`/tp/api/perf/scenarios/${id}`, { method: 'DELETE' })
      for (const id of created.db) await api(`/tp/api/db/connections/${id}`, { method: 'DELETE' })
      for (const id of created.scenarios) await api(`/tp/api/scenarios/${id}`, { method: 'DELETE' })
      for (const id of created.interfaces) await api(`/tp/api/interfaces/${id}`, { method: 'DELETE' })
      for (const id of created.environments) await api(`/tp/api/environments/${id}`, { method: 'DELETE' })
      for (const id of created.allowlist) await api(`/tp/api/security/allowlist/${id}`, { method: 'DELETE' })
      await new Promise((resolve) => allowTargetServer.close(resolve))
    }
    console.log(`- #151: allowlist 在接口/节点流/性能/数据库四条路径均命中，未放行与移除后拒绝 ok (hits=${okHits})`)
  }

  // #361 cURL 多条导入与敏感头脱敏验证
  {
    const curlPayload = [
      "curl 'https://api.example.com/v1/orders?page=1' -H 'Authorization: Bearer secret-tok' -b 'sid=abc' -d '{\"sku\":\"A1\"}'",
      "curl -X GET 'https://api.example.com/v1/health'",
    ].join('\n')
    const curlImported = await api('/tp/api/interfaces/import', {
      method: 'POST',
      body: JSON.stringify({ content: curlPayload, mode: 'apply' }),
    })
    expect(
      curlImported.status === 200 && curlImported.body.imported === 2,
      `cURL 导入失败：${JSON.stringify(curlImported.body)}`,
    )
    const createdCurlApis = curlImported.body.items ?? []
    const orderApi = createdCurlApis.find((a) => a.path === '/v1/orders')
    expect(
      Boolean(orderApi) &&
        orderApi.method === 'POST' &&
        orderApi.headers?.Authorization === 'Bearer {{TP_TOKEN}}' &&
        orderApi.headers?.Cookie === '{{TP_COOKIE}}',
      `cURL 导入结果或脱敏不符合预期：${JSON.stringify(orderApi)}`,
    )
    for (const a of createdCurlApis) {
      await api(`/tp/api/interfaces/${a.id}`, { method: 'DELETE' })
    }
    console.log('- #361: cURL 批量导入、方法推断与敏感请求头脱敏占位符 ok')
  }

  // #386 四域隔离过滤契约（environments?scope / suites?kind 多值 / runs?kind & excludeKind）
  {
    const eApi = await api('/tp/api/environments', {
      method: 'POST',
      body: JSON.stringify({ scope: 'api', name: 'ISO_API_386', baseUrl: 'http://127.0.0.1:18081' }),
    })
    const eWeb = await api('/tp/api/environments', {
      method: 'POST',
      body: JSON.stringify({ scope: 'web', name: 'ISO_WEB_386', baseUrl: 'http://127.0.0.1:18082' }),
    })
    const ePerf = await api('/tp/api/environments', {
      method: 'POST',
      body: JSON.stringify({ scope: 'perf', name: 'ISO_PERF_386', baseUrl: 'http://127.0.0.1:18083' }),
    })
    expect(eApi.status === 201 && eWeb.status === 201 && ePerf.status === 201, '#386 创建三域环境应返回 201')
    try {
      const apiEnvs = await api('/tp/api/environments?scope=api')
      const webEnvs = await api('/tp/api/environments?scope=web')
      const perfEnvs = await api('/tp/api/environments?scope=perf')
      expect(
        (apiEnvs.body.items ?? []).some((e) => e.id === eApi.body.item.id) &&
          !(apiEnvs.body.items ?? []).some((e) => e.id === eWeb.body.item.id || e.id === ePerf.body.item.id),
        '#386 scope=api 环境隔离失败',
      )
      expect(
        (webEnvs.body.items ?? []).some((e) => e.id === eWeb.body.item.id) &&
          !(webEnvs.body.items ?? []).some((e) => e.id === eApi.body.item.id),
        '#386 scope=web 环境隔离失败',
      )
      expect(
        (perfEnvs.body.items ?? []).some((e) => e.id === ePerf.body.item.id) &&
          !(perfEnvs.body.items ?? []).some((e) => e.id === eApi.body.item.id),
        '#386 scope=perf 环境隔离失败',
      )

      const sScn = await api('/tp/api/suites?kind=scenario')
      const sWeb = await api('/tp/api/suites?kind=web')
      const sMulti = await api('/tp/api/suites?kind=scenario,web')
      expect(
        (sScn.body.items ?? []).every((s) => s.kind === 'scenario'),
        '#386 suites?kind=scenario 不应混入非节点流套件',
      )
      expect(
        (sWeb.body.items ?? []).every((s) => s.kind === 'web'),
        '#386 suites?kind=web 不应混入非 Web 套件',
      )
      expect(
        (sMulti.body.items ?? []).every((s) => s.kind === 'scenario' || s.kind === 'web'),
        '#386 suites?kind=scenario,web 过滤异常',
      )

      const rNoOther = await api('/tp/api/runs?limit=200&excludeKind=web,app,perf')
      const rPerf = await api('/tp/api/runs?limit=200&kind=perf')
      const rMulti = await api('/tp/api/runs?limit=200&kind=debug,scenario')
      expect(
        (rNoOther.body.items ?? []).every((r) => !['web', 'app', 'perf'].includes(r.kind)),
        '#386 excludeKind=web,app,perf 过滤失败',
      )
      expect(
        (rPerf.body.items ?? []).every((r) => r.kind === 'perf'),
        '#386 kind=perf 过滤失败',
      )
      expect(
        (rMulti.body.items ?? []).every((r) => r.kind === 'debug' || r.kind === 'scenario'),
        '#386 多值 kind 过滤失败',
      )
    } finally {
      await api(`/tp/api/environments/${eApi.body.item.id}`, { method: 'DELETE' })
      await api(`/tp/api/environments/${eWeb.body.item.id}`, { method: 'DELETE' })
      await api(`/tp/api/environments/${ePerf.body.item.id}`, { method: 'DELETE' })
    }
    console.log('- #386: environments?scope / suites?kind 多值 / runs?kind & excludeKind 四域隔离 ok')
  }
}
