/**
 * 功能测试 F1–F9 后端增量：概览统计、文档版本/解析/归档、模块需求与附件、
 * 公共规范、知识库文章与图谱、源码 ZIP 校验/回归清单与报告确认。
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { startFakeHost } from '../helpers/fake-host.mjs'

test('F1–F9 功能测试增量：文档、模块、公共规范、知识库、源码与概览', async () => {
  const host = await startFakeHost()
  try {
    const json = (path, method = 'GET', body) =>
      host.api(path, {
        method,
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      })

    const emptyOverview = await json('/tp/api/overview')
    assert.equal(emptyOverview.status, 200, JSON.stringify(emptyOverview.body))
    assert.deepEqual(emptyOverview.body.functionalBoard.docs, {
      total: 0,
      archived: 0,
      parsed: 0,
      unparsed: 0,
      failed: 0,
    })

    // F2 文档创建/编辑版本/恢复/归档/解析
    const docCreated = await json('/tp/api/docs', 'POST', { title: '需求说明', content: '第一版：登录与订单' })
    assert.equal(docCreated.status, 201, JSON.stringify(docCreated.body))
    const doc = docCreated.body.item
    assert.equal(doc.currentVersion, 1)
    assert.equal(doc.parseStatus, 'parsed')
    const docPatched = await json(`/tp/api/docs/${doc.id}`, 'PATCH', {
      content: '第二版：登录与订单，新增退款规则',
    })
    assert.equal(docPatched.status, 200, JSON.stringify(docPatched.body))
    assert.equal(docPatched.body.item.currentVersion, 2)
    const versions = await json(`/tp/api/docs/${doc.id}/versions`)
    assert.equal(versions.status, 200, JSON.stringify(versions.body))
    assert.deepEqual(
      versions.body.items.map((item) => item.version).sort((a, b) => a - b),
      [1, 2],
    )
    assert.match(versions.body.items.find((item) => item.version === 1).content, /第一版/)
    const restored = await json(`/tp/api/docs/${doc.id}/versions/1/restore`, 'POST')
    assert.equal(restored.status, 200, JSON.stringify(restored.body))
    assert.match(restored.body.item.content, /第一版/)
    assert.equal(restored.body.item.currentVersion, 3)
    const archived = await json('/tp/api/docs/bulk-archive', 'POST', { ids: [doc.id], archived: true })
    assert.equal(archived.status, 200, JSON.stringify(archived.body))
    assert.equal(archived.body.updated, 1)
    const docsNow = await json('/tp/api/docs')
    const docAfter = docsNow.body.items.find((item) => item.id === doc.id)
    assert.equal(docAfter.archived, true)
    const parsed = await json(`/tp/api/docs/${doc.id}/parse`, 'POST')
    assert.equal(parsed.status, 200, JSON.stringify(parsed.body))
    assert.equal(parsed.body.item.parseStatus, 'parsed')

    // F4 模块需求正文/文档/附件/修订记录
    const modCreated = await json('/tp/api/function-modules', 'POST', {
      name: '订单模块',
      description: '订单创建与退款',
    })
    assert.equal(modCreated.status, 201, JSON.stringify(modCreated.body))
    const mod = modCreated.body.item
    const modPatched = await json(`/tp/api/function-modules/${mod.id}`, 'PATCH', {
      requirementDocId: doc.id,
      requirementText: '订单必须支持退款与库存回滚',
    })
    assert.equal(modPatched.status, 200, JSON.stringify(modPatched.body))
    const attachment = await json(`/tp/api/function-modules/${mod.id}/attachments`, 'POST', {
      fileName: '订单流程图.png',
      mimeType: 'image/png',
      url: 'https://example.test/order.png',
      description: '订单主流程',
      astNo: 'AST-001',
    })
    assert.equal(attachment.status, 201, JSON.stringify(attachment.body))
    const attachmentId = attachment.body.item.id
    const attachmentPatched = await json(`/tp/api/function-modules/${mod.id}/attachments/${attachmentId}`, 'PATCH', {
      description: '订单主流程（已复核）',
      astNo: 'AST-002',
    })
    assert.equal(attachmentPatched.status, 200, JSON.stringify(attachmentPatched.body))
    assert.equal(attachmentPatched.body.item.astNo, 'AST-002')
    assert.equal(attachmentPatched.body.item.status, 'recognized')
    assert.match(modPatched.body.item.requirementText, /退款/)
    const modulesNow = await json('/tp/api/function-modules')
    assert.equal(modulesNow.status, 200, JSON.stringify(modulesNow.body))
    const modDetail = modulesNow.body.items.find((item) => item.id === mod.id)
    assert.equal(modDetail.attachments.length, 1)
    assert.ok(modDetail.revisions.length >= 2, JSON.stringify(modDetail.revisions))
    const attachmentDeleted = await json(`/tp/api/function-modules/${mod.id}/attachments/${attachmentId}`, 'DELETE')
    assert.equal(attachmentDeleted.status, 200, JSON.stringify(attachmentDeleted.body))

    // F5 公共规范草稿/确认/废止/删除
    const specCreated = await json('/tp/api/public-specs', 'POST', {
      title: '接口安全公共规范',
      content: '所有需要鉴权的接口都必须校验令牌失效与越权访问。',
      moduleId: mod.id,
      source: 'manual',
    })
    assert.equal(specCreated.status, 201, JSON.stringify(specCreated.body))
    const spec = specCreated.body.item
    assert.equal(spec.status, 'draft')
    const specConfirmed = await json(`/tp/api/public-specs/${spec.id}`, 'PATCH', { status: 'confirmed' })
    assert.equal(specConfirmed.status, 200, JSON.stringify(specConfirmed.body))
    assert.equal(specConfirmed.body.item.status, 'confirmed')
    assert.ok(specConfirmed.body.item.confirmedAt)
    const specList = await json('/tp/api/public-specs?status=confirmed')
    assert.equal(specList.body.items.length, 1)
    const specDeprecated = await json(`/tp/api/public-specs/${spec.id}`, 'PATCH', { status: 'deprecated' })
    assert.equal(specDeprecated.body.item.status, 'deprecated')
    const specDeleted = await json(`/tp/api/public-specs/${spec.id}`, 'DELETE')
    assert.equal(specDeleted.status, 200, JSON.stringify(specDeleted.body))

    // F6 业务规则优先级与 F7 用例洞察
    const ruleCreated = await json('/tp/api/business-rules', 'POST', {
      title: '订单金额必须大于 0',
      content: '订单金额小于等于 0 时应拒绝创建并返回参数错误。',
      moduleId: mod.id,
      priority: 'P0',
    })
    assert.equal(ruleCreated.status, 201, JSON.stringify(ruleCreated.body))
    const rule = ruleCreated.body.item
    assert.equal(rule.priority, 'P0')
    const rulePatched = await json(`/tp/api/business-rules/${rule.id}`, 'PATCH', { priority: 'P1' })
    assert.equal(rulePatched.status, 200, JSON.stringify(rulePatched.body))
    assert.equal(rulePatched.body.item.priority, 'P1')
    const rules = await json('/tp/api/business-rules?priority=P1')
    assert.ok(rules.body.items.some((item) => item.id === rule.id))

    // F7 用例见解：绑定功能模块的用例在回归清单确认后进入待更新
    const pendingCase = await json('/tp/api/cases', 'POST', {
      title: '订单退款回归用例',
      moduleId: mod.id,
      priority: 'P1',
      steps: ['提交退款申请', '核对退款流水'],
    })
    assert.equal(pendingCase.status, 201, JSON.stringify(pendingCase.body))
    const pendingCaseId = pendingCase.body.item.id

    // F8 知识目录/文章/图谱与接口经验同步
    const folder = await json('/tp/api/knowledge/folders', 'POST', { name: '项目资料' })
    assert.equal(folder.status, 201, JSON.stringify(folder.body))
    const subFolder = await json('/tp/api/knowledge/folders', 'POST', {
      name: '接口经验',
      parentId: folder.body.item.id,
    })
    assert.equal(subFolder.status, 201, JSON.stringify(subFolder.body))
    const article = await json('/tp/api/knowledge/articles', 'POST', {
      title: '订单退款经验',
      content: '退款前需校验订单状态与库存回滚规则。',
      folderId: subFolder.body.item.id,
      channel: '测试复盘',
      observation: '退款金额大于原订单金额时后端拒绝',
      businessContext: '订单退款',
      externalNo: 'REF-001',
      moduleIds: [mod.id],
      sourceBasis: '线上复盘',
      attachmentName: '复盘.txt',
      attachmentContent: '完整复盘内容',
      tags: ['订单', '退款'],
    })
    assert.equal(article.status, 201, JSON.stringify(article.body))
    const articleId = article.body.item.id
    const articlePatched = await json(`/tp/api/knowledge/articles/${articleId}`, 'PATCH', {
      observation: '退款金额大于原订单金额时后端拒绝并返回 400',
    })
    assert.equal(articlePatched.status, 200, JSON.stringify(articlePatched.body))
    const articles = await json(`/tp/api/knowledge/articles?q=${encodeURIComponent('退款')}`)
    assert.equal(articles.body.items.length, 1)
    const graph = await json('/tp/api/knowledge/graph')
    assert.equal(graph.status, 200, JSON.stringify(graph.body))
    assert.equal(graph.body.folders.length, 2)
    assert.equal(graph.body.edges.length, 1)
    assert.equal(graph.body.articles.length, 1)

    // F8 统一视图：AI 自愈沉淀经验（kind: 'experience'）同样出现在知识库与图谱，并支持归类目录及按 kind 筛选
    const selfHealExp = await json('/tp/api/experiences', 'POST', {
      title: '自愈沉淀：订单断言修正',
      content: '将过期业务码断言 99999 修正为 0。',
      channel: 'AI自愈沉淀',
      tags: ['AI自愈'],
    })
    assert.equal(selfHealExp.status, 201, JSON.stringify(selfHealExp.body))
    const selfHealExpId = selfHealExp.body.item.id
    const unifiedArticles = await json('/tp/api/knowledge/articles')
    assert.equal(unifiedArticles.status, 200, JSON.stringify(unifiedArticles.body))
    assert.equal(unifiedArticles.body.items.length, 2)
    assert.ok(unifiedArticles.body.items.some((item) => item.id === selfHealExpId))
    const onlyExp = await json('/tp/api/knowledge/articles?kind=experience')
    assert.equal(onlyExp.body.items.length, 1)
    assert.equal(onlyExp.body.items[0].id, selfHealExpId)
    const onlyProj = await json('/tp/api/knowledge/articles?kind=project')
    assert.equal(onlyProj.body.items.length, 1)
    assert.equal(onlyProj.body.items[0].id, articleId)
    const movedExp = await json(`/tp/api/knowledge/articles/${selfHealExpId}`, 'PATCH', {
      folderId: subFolder.body.item.id,
    })
    assert.equal(movedExp.status, 200, JSON.stringify(movedExp.body))
    assert.equal(movedExp.body.item.folderId, subFolder.body.item.id)
    const unifiedGraph = await json('/tp/api/knowledge/graph')
    assert.equal(unifiedGraph.status, 200, JSON.stringify(unifiedGraph.body))
    assert.equal(unifiedGraph.body.articles.length, 2)
    const graphExpNode = unifiedGraph.body.articles.find((item) => item.id === selfHealExpId)
    assert.equal(graphExpNode.kind, 'experience')
    assert.equal(graphExpNode.channel, 'AI自愈沉淀')

    // 无 uiNonce 调用知识库目录/文章 DELETE 必须返回 403
    assert.equal(
      (await host.tokenOnly(`/tp/api/knowledge/folders/${subFolder.body.item.id}`, { method: 'DELETE' })).status,
      403,
    )
    assert.equal((await host.tokenOnly(`/tp/api/knowledge/articles/${articleId}`, { method: 'DELETE' })).status, 403)

    // F9 源码 ZIP 上传校验与手工回归清单/确认
    const zipDir = mkdtempSync(join(tmpdir(), 'tp-source-zip-'))
    let zipBase64 = ''
    try {
      writeFileSync(join(zipDir, 'order.ts'), 'export function refundOrder() { return true }\n', 'utf8')
      execFileSync('zip', ['-q', '-r', 'source.zip', '.'], { cwd: zipDir })
      zipBase64 = readFileSync(join(zipDir, 'source.zip')).toString('base64')
    } finally {
      rmSync(zipDir, { recursive: true, force: true })
    }
    const archive = await json('/tp/api/source/archives', 'POST', {
      name: '订单服务源码',
      version: 'v1.2.0',
      fileName: 'source.zip',
      remark: '退款调整',
      base64: zipBase64,
    })
    assert.equal(archive.status, 201, JSON.stringify(archive.body))
    const archiveId = archive.body.item.id
    assert.equal(archive.body.item.fileCount, 1)
    assert.equal(archive.body.item.archiveVersion, 'v1.2.0')
    const invalidArchive = await json('/tp/api/source/archives', 'POST', {
      name: '非法压缩包',
      fileName: 'bad.zip',
      base64: Buffer.from('not-a-zip').toString('base64'),
    })
    assert.equal(invalidArchive.status, 422, JSON.stringify(invalidArchive.body))
    const report = await json('/tp/api/source/reports', 'POST', {
      kind: 'regression',
      archiveId,
      changedFiles: ['src/order/refund.ts'],
      hint: '退款',
      markPendingUpdate: true,
    })
    assert.equal(report.status, 201, JSON.stringify(report.body))
    const reportId = report.body.item.id
    assert.equal(report.body.item.kind, 'regression')
    assert.equal(report.body.item.status, 'draft')
    const reportConfirmed = await json(`/tp/api/source/reports/${reportId}/confirm`, 'POST', {})
    assert.equal(reportConfirmed.status, 200, JSON.stringify(reportConfirmed.body))
    assert.equal(reportConfirmed.body.item.status, 'confirmed')
    assert.ok(reportConfirmed.body.item.confirmedAt)
    assert.equal(reportConfirmed.body.markedCases, 1, JSON.stringify(reportConfirmed.body))
    const pendingCaseAfter = (await json('/tp/api/cases')).body.items.find((item) => item.id === pendingCaseId)
    assert.equal(pendingCaseAfter.pendingUpdate, true)
    const reportList = await json('/tp/api/source/reports')
    assert.ok(reportList.body.items.some((item) => item.id === reportId && item.status === 'confirmed'))

    // F1 概览反映真实落库数据
    const overview = await json('/tp/api/overview')
    assert.equal(overview.status, 200, JSON.stringify(overview.body))
    const board = overview.body.functionalBoard
    assert.equal(board.docs.total, 1)
    assert.equal(board.docs.archived, 1)
    assert.ok(board.publicSpecs.confirmed === 0)
    assert.ok(board.knowledge.folders >= 2)
    assert.equal(board.knowledge.articles, 2)
    assert.equal(board.source.archives, 1)
    assert.equal(board.source.reports, 1)
    assert.equal(board.source.confirmedReports, 1)
    assert.equal(board.rulesByPriority.P1, 1)
    assert.ok(board.modules.some((item) => item.id === mod.id && item.attachmentCount === 0))
    const insights = await json('/tp/api/functional/case-insights')
    assert.equal(insights.status, 200, JSON.stringify(insights.body))
    assert.equal(insights.body.openClarifications, 0)
    assert.equal(insights.body.pendingUpdate, 1)

    // F2 导入文档先生成未解析 V1，显式解析后刷新状态
    const imported = await json('/tp/api/docs/import', 'POST', {
      fileName: '订单退款补充说明.md',
      base64: Buffer.from('# 订单退款补充说明\n客户在签收后 7 天内可申请退款。', 'utf8').toString('base64'),
    })
    assert.equal(imported.status, 201, JSON.stringify(imported.body))
    assert.equal(imported.body.item.parseStatus, 'unparsed')
    assert.equal(imported.body.item.currentVersion, 1)
    const importedParsed = await json(`/tp/api/docs/${imported.body.item.id}/parse`, 'POST', {})
    assert.equal(importedParsed.status, 200, JSON.stringify(importedParsed.body))
    assert.equal(importedParsed.body.item.parseStatus, 'parsed')

    // 原型图组链接含访问令牌必须被服务端拒绝
    const rejectedDesign = await json('/tp/api/docs', 'POST', {
      title: '敏感原型链接',
      content: '不应落库',
      format: 'design',
      sourceType: 'design',
      designPlatform: 'figma',
      sourceFiles: ['https://design.example.com/file?token=secret'],
    })
    assert.equal(rejectedDesign.status, 422, JSON.stringify(rejectedDesign.body))

    // F3 结构化草稿必须经人工确认接口才落库，并保留来源引用
    const confirmDrafts = await json('/tp/api/functional/design-summary/confirm', 'POST', {
      title: 'AI 需求解析草稿确认测试',
      content: '# 测试设计汇总\n人工确认的结构化草稿',
      applyDrafts: true,
      drafts: {
        modules: [
          { name: '退款中心', description: '处理签收后的订单退款申请', sourceRefs: ['DOC-001《退款说明》片段 1/1'] },
        ],
        rules: [
          {
            title: '7 天退款窗口',
            content: '签收后 7 天内可申请退款',
            priority: 'P0',
            moduleName: '退款中心',
            sourceRefs: ['DOC-001片段1'],
          },
        ],
        publicSpecs: [
          {
            title: '退款金额一致性',
            content: '退款金额不得超过实付金额',
            moduleName: '退款中心',
            sourceRefs: ['DOC-001片段1'],
          },
        ],
        cases: [
          {
            title: '签收 7 天内申请退款成功',
            moduleName: '退款中心',
            priority: 'P0',
            preconditions: '已签收未退款订单',
            testData: '实付 100 元',
            steps: [{ action: '提交全额退款申请', expected: '退款单创建成功且金额为 100 元' }],
            sourceRefs: ['DOC-001片段1'],
          },
        ],
        clarifications: [
          {
            title: '7 天从签收还是发货时间起算？',
            detail: '规则未明确时间起点',
            moduleName: '退款中心',
            sourceRefs: ['DOC-001片段1'],
          },
        ],
        coverageGaps: ['未说明部分退款与优惠券退还策略'],
      },
    })
    assert.equal(confirmDrafts.status, 201, JSON.stringify(confirmDrafts.body))
    assert.equal(confirmDrafts.body.created.modules.length, 1)
    assert.equal(confirmDrafts.body.created.rules.length, 1)
    assert.equal(confirmDrafts.body.created.publicSpecs.length, 1)
    assert.equal(confirmDrafts.body.created.cases.length, 1)
    assert.equal(confirmDrafts.body.created.clarifications.length, 1)
    const draftCase = (await json('/tp/api/cases')).body.items.find(
      (item) => item.id === confirmDrafts.body.created.cases[0],
    )
    assert.equal(draftCase.status, 'draft')
    assert.equal(draftCase.review, 'pending')
    assert.deepEqual(draftCase.sourceRefs, ['DOC-001片段1'])
    assert.equal(draftCase.steps[0], '提交全额退款申请 → 退款单创建成功且金额为 100 元')
    const draftClarification = (await json('/tp/api/clarifications')).body.items.find(
      (item) => item.id === confirmDrafts.body.created.clarifications[0],
    )
    assert.equal(draftClarification.status, 'open')
    assert.deepEqual(draftClarification.sourceRefs, ['DOC-001片段1'])
    const draftRule = (await json('/tp/api/business-rules')).body.items.find(
      (item) => item.id === confirmDrafts.body.created.rules[0],
    )
    assert.equal(draftRule.status, 'draft')
    assert.deepEqual(draftRule.sourceRefs, ['DOC-001片段1'])

    // 无 uiNonce 调用源码归档/报告 DELETE 必须返回 403
    assert.equal((await host.tokenOnly(`/tp/api/source/archives/${archiveId}`, { method: 'DELETE' })).status, 403)
    assert.equal((await host.tokenOnly(`/tp/api/source/reports/${reportId}`, { method: 'DELETE' })).status, 403)

    // 已确认的分析报告可删除，重复删除返回 404
    const deletedReport = await json(`/tp/api/source/reports/${reportId}`, 'DELETE')
    assert.equal(deletedReport.status, 200, JSON.stringify(deletedReport.body))
    const deletedAgain = await json(`/tp/api/source/reports/${reportId}`, 'DELETE')
    assert.equal(deletedAgain.status, 404, JSON.stringify(deletedAgain.body))
  } finally {
    await host.close()
  }
})
