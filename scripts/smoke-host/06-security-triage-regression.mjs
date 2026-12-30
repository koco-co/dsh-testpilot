/** smoke-host 子模块：06-security-triage-regression.mjs（从 scripts/smoke-host.mjs 拆分，保持断言顺序与隔离不变）。 */
export async function runSecurityTriageAndRegression(ctx) {
  const { api, defect, expect, failRun, webRunId } = ctx

  // #276：数据治理与无损迁移（乐观锁冲突、强引用删保、备份排除安全配置与暂停计划）
  {
    const c276 = await api('/tp/api/cases', {
      method: 'POST',
      body: JSON.stringify({ title: '乐观锁测试276', steps: ['s1'], expected: 'e1', kind: 'manual', priority: 'P1' }),
    })
    expect(c276.status === 201, `#276 创建用例失败：${JSON.stringify(c276.body)}`)
    const p1 = await api(`/tp/api/cases/${c276.body.item.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ title: '乐观锁更新276', version: c276.body.item.version ?? 1 }),
    })
    expect(p1.status === 200 && p1.body.item.version === 2, `#276 版本号应递增为 2：${JSON.stringify(p1.body)}`)
    const conflict = await api(`/tp/api/cases/${c276.body.item.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ title: '旧版本覆盖', version: 1 }),
    })
    expect(
      conflict.status === 409 && conflict.body.code === 'VERSION_CONFLICT',
      `#276 乐观锁冲突应 409：${JSON.stringify(conflict.body)}`,
    )

    const delBlockedRun = await api(`/tp/api/runs/${defect.body.item.runId}`, { method: 'DELETE' })
    expect(
      delBlockedRun.status === 409 && delBlockedRun.body.code === 'STRONG_REFERENCE_BLOCKED',
      `#276 被缺陷引用的运行记录应禁删：${JSON.stringify(delBlockedRun.body)}`,
    )

    const bk = await api('/tp/api/backup')
    expect(
      bk.status === 200 &&
        !Object.keys(bk.body.tables?.settings ?? {}).some(
          (k) =>
            k.startsWith('security:') ||
            k.startsWith('cred-') ||
            k.startsWith('cred:') ||
            k === 'global-security-limits',
        ),
      '#276 备份应排除工作区安全配置、硬凭证与全局限流参数',
    )
    console.log('- #276: optimistic lock, strong reference protection & backup security isolation ok')
  }

  // #277：L2/L1 硬凭证、AI 写入批次（>50 摘要确认与部分撤销）、防篡改审计日志与 CLI 产物校验
  {
    const aiIssue = await api('/tp/api/credentials/issue', {
      method: 'POST',
      headers: { 'x-tp-cli': '1' },
      body: JSON.stringify({ kind: 'l2_onetime', action: 'ai_batch_revert', targetId: 'AIB-1' }),
    })
    expect(
      aiIssue.status === 403 && aiIssue.body.code === 'L3_FORBIDDEN',
      `#277 AI/CLI 不可自造凭证：${JSON.stringify(aiIssue.body)}`,
    )

    const over50 = await api('/tp/api/ai-batches', {
      method: 'POST',
      body: JSON.stringify({ skill: 'requirement-design', objectType: 'case', totalCount: 55 }),
    })
    expect(
      over50.status === 403 && over50.body.code === 'L2_CREDENTIAL_REQUIRED',
      `#277 超 50 条未带凭证应拦截：${JSON.stringify(over50.body)}`,
    )

    const l1Cred = await api('/tp/api/credentials/issue', {
      method: 'POST',
      body: JSON.stringify({ kind: 'l1_batch_confirm', action: 'ai_batch_write', targetId: 'requirement-design' }),
    })
    expect(l1Cred.status === 201, `#277 签发 L1 凭证失败：${JSON.stringify(l1Cred.body)}`)

    const cAi1 = await api('/tp/api/cases', {
      method: 'POST',
      headers: { 'x-tp-cli': '1' },
      body: JSON.stringify({ title: 'AI草稿1', steps: ['s'], expected: 'e', kind: 'manual', priority: 'P1' }),
    })
    const cAi2 = await api('/tp/api/cases', {
      method: 'POST',
      headers: { 'x-tp-cli': '1' },
      body: JSON.stringify({ title: 'AI草稿2-人工编辑', steps: ['s'], expected: 'e', kind: 'manual', priority: 'P1' }),
    })
    expect(
      cAi1.body.item.createdBy === 'ai' && cAi2.body.item.createdBy === 'ai',
      '#277 CLI 创建用例应标记 createdBy=ai',
    )

    // 人工编辑 cAi2，整批撤销时应跳过 cAi2 并标 partial_reverted
    await api(`/tp/api/cases/${cAi2.body.item.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ title: 'AI草稿2-人工已改' }),
    })

    const batchOk = await api('/tp/api/ai-batches', {
      method: 'POST',
      body: JSON.stringify({
        skill: 'requirement-design',
        objectType: 'case',
        totalCount: 55,
        targetIds: [cAi1.body.item.id, cAi2.body.item.id],
        credentialId: l1Cred.body.credential.id,
      }),
    })
    expect(batchOk.status === 201, `#277 带凭证建批次失败：${JSON.stringify(batchOk.body)}`)

    const l2Cred = await api('/tp/api/credentials/issue', {
      method: 'POST',
      body: JSON.stringify({ kind: 'l2_onetime', action: 'ai_batch_revert', targetId: batchOk.body.batch.id }),
    })
    const revertRes = await api(`/tp/api/ai-batches/${batchOk.body.batch.id}/revert`, {
      method: 'POST',
      body: JSON.stringify({ credentialId: l2Cred.body.credential.id }),
    })
    expect(
      revertRes.status === 200 &&
        revertRes.body.batch.status === 'partial_reverted' &&
        revertRes.body.revertedCount === 1 &&
        revertRes.body.skippedItems.length === 1 &&
        revertRes.body.skippedItems[0].id === cAi2.body.item.id,
      `#277 部分撤销逻辑异常：${JSON.stringify(revertRes.body)}`,
    )

    const tamperAudit = await api('/tp/api/audit-logs', { method: 'DELETE' })
    expect(tamperAudit.status === 403 && tamperAudit.body.code === 'L3_FORBIDDEN', '#277 审计日志应禁止删除')

    console.log('- #277: hard credentials, >50 batch confirm, partial_reverted & tamper-proof audit ok')
  }

  // #278：环境三域隔离（api/web/perf）与缺陷管理默认开启
  {
    const defSettings = await api('/tp/api/settings')
    expect(
      defSettings.status === 200 && defSettings.body.settings.modules.defect === true,
      `#278 缺陷管理应默认开启：${JSON.stringify(defSettings.body)}`,
    )

    const webEnv = await api('/tp/api/environments', {
      method: 'POST',
      body: JSON.stringify({ scope: 'web', name: 'Web前端环境', baseUrl: 'http://127.0.0.1:4173' }),
    })
    const perfEnv = await api('/tp/api/environments', {
      method: 'POST',
      body: JSON.stringify({ scope: 'perf', name: 'Web前端环境', baseUrl: 'http://127.0.0.1:4173' }),
    })
    expect(webEnv.status === 201 && perfEnv.status === 201, '#278 不同域允许同名环境且互不干扰')

    const webList = await api('/tp/api/environments?scope=web')
    const perfList = await api('/tp/api/environments?scope=perf')
    expect(
      webList.body.items.some((e) => e.id === webEnv.body.item.id) &&
        !webList.body.items.some((e) => e.id === perfEnv.body.item.id) &&
        perfList.body.items.some((e) => e.id === perfEnv.body.item.id),
      '#278 环境按 scope 严格隔离',
    )
    await api(`/tp/api/environments/${webEnv.body.item.id}`, { method: 'DELETE' })
    await api(`/tp/api/environments/${perfEnv.body.item.id}`, { method: 'DELETE' })
    console.log('- #278: 3-domain environment isolation & default defect module enabled ok')
  }

  // #279：功能测试 P0（结构化用例、AI 预评审 3 项判据、L2 批量通过、修改已通过用例保留快照）
  {
    const legacyCreate = await api('/tp/api/cases', {
      method: 'POST',
      body: JSON.stringify({ title: '仅旧步骤创建279', steps: ['打开登录页', '检查工作台'] }),
    })
    expect(
      legacyCreate.status === 201 &&
        legacyCreate.body.item.steps.length === 2 &&
        legacyCreate.body.item.structuredSteps?.length === 2 &&
        legacyCreate.body.item.structuredSteps[1].action === '检查工作台',
      `#279 只传旧 steps 创建应补齐结构化步骤：${JSON.stringify(legacyCreate.body)}`,
    )
    await api(`/tp/api/cases/${legacyCreate.body.item.id}`, { method: 'DELETE' })

    const c279 = await api('/tp/api/cases', {
      method: 'POST',
      body: JSON.stringify({
        title: '结构化用例279',
        preconditions: '用户已登录',
        testData: '{"user":"alice"}',
        tags: ['核心'],
        steps: ['打开首页'],
        structuredSteps: [{ seq: 1, action: '打开首页', expected: '展示工作台' }],
        kind: 'manual',
        priority: 'P0',
      }),
    })
    expect(c279.status === 201 && c279.body.item.preconditions === '用户已登录', '#279 结构化字段保存失败')

    const preRev = await api(`/tp/api/cases/${c279.body.item.id}/submit-review`, { method: 'POST' })
    expect(
      preRev.status === 200 &&
        preRev.body.aiPreReview?.specCompliant === true &&
        preRev.body.aiPreReview.coverageOk === false &&
        preRev.body.aiPreReview.noDuplicate === true &&
        typeof preRev.body.aiPreReview.summary === 'string',
      `#279 AI 预评审应返回真实 3 项判据：${JSON.stringify(preRev.body.aiPreReview)}`,
    )

    const rejected279 = await api(`/tp/api/cases/${c279.body.item.id}`, {
      method: 'PATCH',
      body: JSON.stringify({
        review: 'rejected',
        reviewStage: 'rejected',
        rejectReason: '缺少异常分支与边界数据',
        expectedVersion: preRev.body.item.version,
      }),
    })
    expect(
      rejected279.status === 200 &&
        rejected279.body.item.review === 'rejected' &&
        rejected279.body.item.reviewStage === 'rejected',
      `#279 应能带原因打回修订：${JSON.stringify(rejected279.body)}`,
    )
    const revised279 = await api(`/tp/api/cases/${c279.body.item.id}`, {
      method: 'PATCH',
      body: JSON.stringify({
        title: '结构化用例279-按打回意见修订',
        steps: ['打开首页', '提交错误密码', '断言提示与失败次数'],
        structuredSteps: [
          { seq: 1, action: '打开首页', expected: '展示登录表单' },
          { seq: 2, action: '提交错误密码', expected: '提示凭据错误并累计失败次数' },
          { seq: 3, action: '再次提交错误密码', expected: '达到上限后锁定账号' },
        ],
        moduleId: 'MOD-001',
        testPointId: 'TP-001',
        expectedVersion: rejected279.body.item.version,
      }),
    })
    expect(
      revised279.status === 200 &&
        revised279.body.item.status === 'draft' &&
        revised279.body.item.review === 'pending' &&
        revised279.body.item.reviewStage === 'draft' &&
        revised279.body.item.rejectReason === '缺少异常分支与边界数据' &&
        revised279.body.item.structuredSteps?.length === 3,
      `#279 打回后修订内容应退回草稿待评审并保留打回原因：${JSON.stringify(revised279.body.item)}`,
    )

    const bulk = await api('/tp/api/cases/bulk-approve', {
      method: 'POST',
      body: JSON.stringify({ ids: [c279.body.item.id] }),
    })
    expect(
      bulk.status === 200 && bulk.body.approvedCount === 1,
      `#279 修订后 L2 批量通过失败：${JSON.stringify(bulk.body)}`,
    )

    const approved279 = (await api('/tp/api/cases?limit=1000')).body.items.find((item) => item.id === c279.body.item.id)
    expect(
      approved279?.status === 'confirmed' &&
        approved279.review === 'passed' &&
        approved279.lastApprovedSnapshot?.title === '结构化用例279-按打回意见修订',
      `#279 批量通过应生效并记录审批快照：${JSON.stringify(approved279)}`,
    )

    const demoted = await api(`/tp/api/cases/${c279.body.item.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ title: '结构化用例279-修改退回草稿', expectedVersion: approved279.version }),
    })
    expect(
      demoted.status === 200 &&
        demoted.body.item.status === 'draft' &&
        demoted.body.item.lastApprovedSnapshot?.title === '结构化用例279-按打回意见修订',
      `#279 修改已通过用例应退回草稿并保留 lastApprovedSnapshot：${JSON.stringify(demoted.body.item)}`,
    )

    const restored = await api(`/tp/api/cases/${c279.body.item.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ status: 'deprecated', expectedVersion: demoted.body.item.version }),
    })
    const restoredAgain = await api(`/tp/api/cases/${c279.body.item.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ status: 'draft', expectedVersion: restored.body.item.version }),
    })
    expect(
      restored.status === 200 &&
        restored.body.item.reviewStage === 'deprecated' &&
        restoredAgain.status === 200 &&
        restoredAgain.body.item.reviewStage === 'draft' &&
        restoredAgain.body.item.status === 'draft',
      '#279 废弃与恢复草稿应保持评审阶段一致',
    )
    console.log(
      '- #279: structured cases, legacy migration, 3-criteria AI pre-review, rejected revision, bulk approve, snapshot & restore ok',
    )
  }

  // #280：自动化与性能 P0（APP 应用档案 L3、DB 生产禁 AI 读取、压测 >50 并发强确认）
  {
    const aiProf = await api('/tp/api/app/profiles', {
      method: 'POST',
      headers: { 'x-tp-cli': '1' },
      body: JSON.stringify({ name: 'CLI禁止建档案', packageName: 'com.demo.app', envTag: 'prod' }),
    })
    expect(aiProf.status === 403 && aiProf.body.code === 'L3_FORBIDDEN', '#280 应用档案应禁止 CLI 写入')

    const okProf = await api('/tp/api/app/profiles', {
      method: 'POST',
      body: JSON.stringify({ name: '测试包档案', packageName: 'com.demo.test', envTag: 'test' }),
    })
    expect(okProf.status === 201 && okProf.body.item.envTag === 'test', '#280 界面创建应用档案失败')

    const highVus = await api('/tp/api/perf/scenarios', {
      method: 'POST',
      body: JSON.stringify({ name: '高并发80', url: 'http://127.0.0.1:4173/health', vus: 80, durationSec: 1 }),
    })
    expect(highVus.status === 201, '#280 应允许创建 >50 并发（≤200）场景')
    const needConfirm = await api(`/tp/api/perf/scenarios/${highVus.body.item.id}/run`, { method: 'POST' })
    expect(
      needConfirm.status === 403 && needConfirm.body.code === 'L2_CREDENTIAL_REQUIRED',
      `#280 >50 并发未带 L2 凭证应拦截：${JSON.stringify(needConfirm.body)}`,
    )
    console.log('- #280: APP L3 profiles & perf >50 VUs l2_onetime credential ok')
  }

  // #281：缺陷管理 P0（完整状态机、Markdown 导出）
  {
    const d281 = await api('/tp/api/defects', {
      method: 'POST',
      body: JSON.stringify({ title: 'P0缺陷状态机测试', severity: 'critical', status: 'draft' }),
    })
    expect(d281.status === 201 && d281.body.item.status === 'draft', '#281 应支持创建 draft 缺陷')
    const toOpen = await api(`/tp/api/defects/${d281.body.item.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ status: 'open' }),
    })
    const toCannot = await api(`/tp/api/defects/${d281.body.item.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ status: 'cannot_reproduce' }),
    })
    const reopen = await api(`/tp/api/defects/${d281.body.item.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ status: 'open' }),
    })
    expect(toOpen.status === 200 && toCannot.status === 200 && reopen.status === 200, '#281 缺陷新状态机流转失败')
    const mdExp = await api(`/tp/api/defects/${d281.body.item.id}/export`)
    expect(mdExp.status === 200 && mdExp.body.content.includes('P0缺陷状态机测试'), '#281 缺陷 Markdown 导出失败')
    const draft281 = await api(`/tp/api/runs/${failRun.body.run.id}/defect-draft`)
    expect(
      draft281.status === 200 &&
        draft281.body.filename === `defect-draft-${failRun.body.run.id}.md` &&
        draft281.body.contentType.startsWith('text/markdown') &&
        draft281.body.content.includes(`# 缺陷草稿 ${failRun.body.run.id}`) &&
        draft281.body.content.includes(`- **关联运行**：${failRun.body.run.id}`) &&
        draft281.body.content.includes('## 问题描述') &&
        draft281.body.content.includes('## 预期结果') &&
        draft281.body.content.includes('## 实际结果') &&
        draft281.body.content.includes('## 复现步骤') &&
        draft281.body.content.includes('【AI 失败归因') &&
        draft281.body.content.includes('1. GET '),
      `#281 隐藏缺陷管理后的失败归因草稿导出异常：${JSON.stringify(draft281.body)}`,
    )
    console.log('- #281: defect extended statuses & Markdown export ok')
  }

  // #283 / #284 / #285：关联聚合、变更传播、父子批次、条件/DB断言节点、归因覆写与副本自愈上限
  {
    // #283: 关联未确认/已确认脚本聚合与待更新阻断
    const c283 = await api('/tp/api/cases', {
      method: 'POST',
      body: JSON.stringify({ title: '关联聚合用例283', steps: ['s'], expected: 'e', kind: 'manual', priority: 'P1' }),
    })
    const w283 = await api('/tp/api/webscripts', {
      method: 'POST',
      body: JSON.stringify({ name: '关联脚本283', source: 'export default async function(){}', status: 'draft' }),
    })
    const linkRes = await api(`/tp/api/cases/${c283.body.item.id}/link-scripts`, {
      method: 'POST',
      body: JSON.stringify({ webScriptIds: [w283.body.item.id] }),
    })
    expect(linkRes.status === 200, '#283 一对多关联失败')

    const aggBefore = await api(`/tp/api/cases/${c283.body.item.id}/aggregated-status`)
    expect(
      aggBefore.status === 200 && aggBefore.body.aggregatedStatus === 'unlinked',
      `#283 草稿脚本不应计入聚合：${JSON.stringify(aggBefore.body)}`,
    )

    const brun = await api('/tp/api/batch-runs', {
      method: 'POST',
      body: JSON.stringify({ kind: 'suite', scope: 'web', childRunIds: [webRunId] }),
    })
    expect(brun.status === 201 && brun.body.item.counts.total === 1, '#283 父子批次创建失败')

    // #285: 归因覆写 + 自愈副本上限（默认 2 次）+ L2 生效
    const triageRes = await api(`/tp/api/runs/${webRunId}/triage`, {
      method: 'PATCH',
      body: JSON.stringify({ conclusion: 'script_or_contract', note: '按钮文案变化' }),
    })
    expect(
      triageRes.status === 200 && triageRes.body.item.triageConclusion === 'script_or_contract',
      '#285 归因覆写失败',
    )

    const h1 = await api(`/tp/api/runs/${webRunId}/self-heal`, { method: 'POST' })
    const h2 = await api(`/tp/api/runs/${webRunId}/self-heal`, { method: 'POST' })
    const h3 = await api(`/tp/api/runs/${webRunId}/self-heal`, { method: 'POST' })
    expect(
      h1.status === 201 && h2.status === 201 && h3.status === 422 && h3.body.code === 'SELF_HEAL_LIMIT_REACHED',
      '#285 自愈上限 N=2 拦截失败',
    )

    const applyHeal = await api(`/tp/api/runs/${h2.body.verifyRun.id}/self-heal/apply`, { method: 'POST' })
    expect(
      applyHeal.status === 200 &&
        applyHeal.body.item.selfHealVerified === true &&
        applyHeal.body.item.isTrialRun === false,
      '#285 自愈生效转为正式运行失败',
    )
    const rollbackHeal = await api(`/tp/api/runs/${h2.body.verifyRun.id}/self-heal/rollback`, { method: 'POST' })
    expect(
      rollbackHeal.status === 200 && rollbackHeal.body.item.selfHealRolledBack === true,
      `#285 自愈一键回退旧版失败：${JSON.stringify(rollbackHeal.body)}`,
    )
    const rollbackAgain = await api(`/tp/api/runs/${h2.body.verifyRun.id}/self-heal/rollback`, { method: 'POST' })
    expect(rollbackAgain.status === 409, `#285 重复回退应 409，实际 ${rollbackAgain.status}`)

    const dev285 = await api('/tp/api/devices', {
      method: 'POST',
      body: JSON.stringify({ name: 'Pixel285', serial: 'emu-285' }),
    })
    const uiTree = await api(`/tp/api/app/devices/${dev285.body.item.id}/ui-tree`)
    expect(uiTree.status === 200 && Array.isArray(uiTree.body.nodes), '#285 Android 控件树拾取接口异常')

    console.log('- #283/#284/#285: 1-to-many aggregation, batch runs, triage override, self-heal limit & UI tree ok')
  }

  // #286 / #287 / #288：防重预检、一键复测重开、变更回归 >200 文件拦截与链路压测复杂分支拦截
  {
    const dedup = await api('/tp/api/defects/dedup-check', {
      method: 'POST',
      body: JSON.stringify({ title: 'P0缺陷状态机测试' }),
    })
    expect(
      dedup.status === 200 && dedup.body.recommendation === 'merge_existing',
      `#286 相似防重应命中未关闭缺陷：${JSON.stringify(dedup.body)}`,
    )

    const batchTriage = await api('/tp/api/runs/batch-triage', {
      method: 'POST',
      body: JSON.stringify({}),
    })
    expect(
      batchTriage.status === 200 &&
        typeof batchTriage.body.totalFailed === 'number' &&
        Array.isArray(batchTriage.body.clusters),
      `#286 套件批量归因聚类接口异常：${batchTriage.status} ${JSON.stringify(batchTriage.body)}`,
    )

    // 关联一个真实必然失败的节点流，验证复测真实重跑失败后自动重开缺陷
    const failScn286 = await api('/tp/api/scenarios', {
      method: 'POST',
      body: JSON.stringify({
        name: '复测失败场景286',
        steps: [
          {
            kind: 'request',
            interfaceId: 'API-005',
            name: '故意失败断言',
            assertions: [{ type: 'status', expected: 599 }],
          },
        ],
      }),
    })
    await api(`/tp/api/scenarios/${failScn286.body.item.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ status: 'confirmed' }),
    })
    const failRun286 = await api(`/tp/api/scenarios/${failScn286.body.item.id}/execute`, {
      method: 'POST',
      body: JSON.stringify({ environmentId: 'ENV-001' }),
    })
    const dRetest = await api('/tp/api/defects', {
      method: 'POST',
      body: JSON.stringify({ title: '复测重开缺陷286', status: 'resolved', runId: failRun286.body.run.id }),
    })
    const retestFail = await api(`/tp/api/defects/${dRetest.body.item.id}/retest`, {
      method: 'POST',
      body: JSON.stringify({}),
    })
    expect(
      retestFail.status === 200 && retestFail.body.outcome === 'failed' && retestFail.body.item.status === 'open',
      `#286 复测失败应自动重开置待处理：${JSON.stringify(retestFail.body)}`,
    )

    const exp286 = await api('/tp/api/experiences', {
      method: 'POST',
      body: JSON.stringify({ title: '经验引用286', content: 'tips' }),
    })
    const cite = await api(`/tp/api/experiences/${exp286.body.item.id}/cite`, { method: 'POST' })
    expect(cite.status === 200 && cite.body.item.citeCount === 1, '#286 经验被引用计数未递增')

    const overFiles = await api('/tp/api/source/regression-plan', {
      method: 'POST',
      body: JSON.stringify({ changedFilesCount: 250 }),
    })
    expect(overFiles.status === 422, '#287 >200 文件变更应拦截')

    const draftWeb287 = await api('/tp/api/webscripts', {
      method: 'POST',
      body: JSON.stringify({ name: '草稿回归脚本287', status: 'draft', source: 'export default async function () {}' }),
    })
    const regPlan287 = await api('/tp/api/source/regression-plan', {
      method: 'POST',
      body: JSON.stringify({
        changedFiles: ['src/auth/login.ts'],
        affectedModuleIds: ['MOD-001'],
        markPendingUpdate: true,
      }),
    })
    expect(
      regPlan287.status === 200 &&
        Array.isArray(regPlan287.body.candidates) &&
        regPlan287.body.candidates.some((c) => c.id === draftWeb287.body.item.id && c.selectable === false) &&
        Array.isArray(regPlan287.body.affectedCases),
      `#287 回归计划应标待更新并置灰草稿脚本：${JSON.stringify(regPlan287.body).slice(0, 300)}`,
    )
    const blockedDraftConfirm = await api('/tp/api/source/regression-confirm', {
      method: 'POST',
      body: JSON.stringify({ scriptIds: [draftWeb287.body.item.id] }),
    })
    expect(
      blockedDraftConfirm.status === 422 && blockedDraftConfirm.body.code === 'DRAFT_SCRIPT_BLOCKED',
      '#287 合并确认应拒绝草稿脚本',
    )

    const regConfirm = await api('/tp/api/source/regression-confirm', {
      method: 'POST',
      body: JSON.stringify({ scriptIds: ['WEB-001', 'SCN-001'] }),
    })
    expect(
      regConfirm.status === 201 &&
        typeof regConfirm.body.credentialId === 'string' &&
        regConfirm.body.credentialId.startsWith('CRED-') &&
        regConfirm.body.batch.kind === 'regression' &&
        regConfirm.body.batch.status === 'passed' &&
        regConfirm.body.batch.childRunIds.length === 2 &&
        regConfirm.body.batch.childRunIds.every((id) => /^RUN-\d+$/.test(id)) &&
        regConfirm.body.batch.counts.total === 2 &&
        regConfirm.body.batch.counts.passed === 2,
      `#287 合并确认应签发 L2 凭证、生成真实子运行并保持父子状态一致：${JSON.stringify(regConfirm.body).slice(0, 400)}`,
    )
    const batchSummary287 = await api(`/tp/api/batch-runs/${regConfirm.body.batch.id}`)
    expect(
      batchSummary287.status === 200 &&
        batchSummary287.body.childRuns.length === 2 &&
        batchSummary287.body.batch.counts.passed === 2,
      `#287 批次汇总视图接口异常：${JSON.stringify(batchSummary287.body).slice(0, 300)}`,
    )

    const complexScn = await api('/tp/api/scenarios', {
      method: 'POST',
      body: JSON.stringify({
        name: '含分支场景288',
        steps: [{ nodeId: 'N1', name: '条件判断', kind: 'condition', conditionExpr: 'status == 200' }],
      }),
    })
    const blockedPerfLink = await api('/tp/api/perf/scenarios', {
      method: 'POST',
      body: JSON.stringify({
        name: '复杂链路拦截288',
        url: 'http://127.0.0.1:4173/health',
        scenarioId: complexScn.body.item.id,
      }),
    })
    expect(
      blockedPerfLink.status === 422 && blockedPerfLink.body.code === 'COMPLEX_SCENARIO_BLOCKED',
      '#288 复杂分支场景应禁止链路压测',
    )

    console.log('- #286/#287/#288: defect dedup/retest, regression >200 guard & perf complex scenario block ok')
  }
}
