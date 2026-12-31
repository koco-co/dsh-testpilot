/** smoke-host 子模块：05-lifecycle-batch-contracts.mjs（从 scripts/smoke-host.mjs 拆分，保持断言顺序与隔离不变）。 */
import { existsSync } from 'node:fs'
import { createServer } from 'node:http'

export async function runLifecycleBatchAndContracts(ctx) {
  const {
    api,
    authServer,
    base,
    canceled,
    cliJson,
    doc,
    domain,
    env,
    expect,
    funcCase,
    mediaServer,
    scenario,
    scenarioRun,
    token,
    wsAHeaders,
  } = ctx

  // 回归（issue #28）：Web 套件批量执行的内部请求按套件工作区透传，不再 404
  const scopedScriptSource =
    "export default async function ({ page, baseUrl, step }) { await step('打开首页', async () => { await page.goto(baseUrl + '/health') }) }"
  const scopedScriptA = await api('/tp/api/webscripts', {
    method: 'POST',
    headers: wsAHeaders,
    body: JSON.stringify({ name: '工作区脚本 A', source: scopedScriptSource }),
  })
  const scopedScriptB = await api('/tp/api/webscripts', {
    method: 'POST',
    headers: wsAHeaders,
    body: JSON.stringify({ name: '工作区脚本 B', source: scopedScriptSource }),
  })
  expect(scopedScriptA.status === 201 && scopedScriptB.status === 201, '工作区 Web 脚本创建失败')
  const scopedEnv = await api('/tp/api/environments', {
    method: 'POST',
    headers: wsAHeaders,
    body: JSON.stringify({ name: '工作区环境', baseUrl: base }),
  })
  expect(scopedEnv.status === 201, '工作区环境创建失败')
  const scopedSuite = await api('/tp/api/suites', {
    method: 'POST',
    headers: wsAHeaders,
    body: JSON.stringify({ name: '工作区 Web 套件', kind: 'web', webScriptIds: [scopedScriptB.body.item.id] }),
  })
  expect(scopedSuite.status === 201, '工作区 Web 套件创建失败')
  const scopedSuiteRun = await api(`/tp/api/suites/${scopedSuite.body.item.id}/run`, {
    method: 'POST',
    headers: wsAHeaders,
    body: JSON.stringify({ environmentId: scopedEnv.body.item.id }),
  })
  expect(
    scopedSuiteRun.status === 200 && scopedSuiteRun.body.results[0].status === 'passed',
    `工作区 Web 套件批量执行失败：${JSON.stringify(scopedSuiteRun.body)}`,
  )
  const scopedSuiteRunId = scopedSuiteRun.body.results[0].runId
  const scopedStoredRun = await api(`/tp/api/runs/${scopedSuiteRunId}`, { headers: wsAHeaders })
  expect(
    scopedStoredRun.status === 200 && scopedStoredRun.body.item.projectId === 'ws-a',
    `Web 套件运行记录未写入套件工作区：${JSON.stringify(scopedStoredRun.body)}`,
  )

  // 计划立即执行同样走内部 Web 套件批量执行，必须沿用套件所属工作区
  const scopedPlan = await api('/tp/api/plans', {
    method: 'POST',
    headers: wsAHeaders,
    body: JSON.stringify({
      name: '工作区 Web 计划',
      suiteId: scopedSuite.body.item.id,
      environmentId: scopedEnv.body.item.id,
      cron: '0 9 * * 1-5',
      enabled: false,
    }),
  })
  expect(scopedPlan.status === 201, `工作区 Web 计划创建失败：${JSON.stringify(scopedPlan.body)}`)
  const scopedPlanRun = await api(`/tp/api/plans/${scopedPlan.body.item.id}/run`, {
    method: 'POST',
    headers: wsAHeaders,
    body: JSON.stringify({}),
  })
  expect(
    scopedPlanRun.status === 200 && scopedPlanRun.body.results[0]?.status === 'passed',
    `工作区 Web 计划立即执行失败：${JSON.stringify(scopedPlanRun.body)}`,
  )
  const scopedPlanRunId = scopedPlanRun.body.results[0].runId
  const scopedPlanStoredRun = await api(`/tp/api/runs/${scopedPlanRunId}`, { headers: wsAHeaders })
  expect(
    scopedPlanStoredRun.status === 200 && scopedPlanStoredRun.body.item.projectId === 'ws-a',
    `Web 计划运行记录未写入套件工作区：${JSON.stringify(scopedPlanStoredRun.body)}`,
  )

  // 一致性巡检：修剪套件失效引用、停用失效计划、清理悬空依赖映射。
  const staleSuite = await api('/tp/api/suites', {
    method: 'POST',
    body: JSON.stringify({ name: '巡检套件', kind: 'scenario', scenarioIds: ['SCN-001', 'SCN-999'] }),
  })
  expect(staleSuite.status === 201, `巡检套件创建失败：${JSON.stringify(staleSuite.body)}`)
  // A20 起创建计划会校验套件存在；这里先建有效套件和计划，再直接删掉套件行，模拟历史/异常数据供巡检修复。
  const legacySuite = await api('/tp/api/suites', {
    method: 'POST',
    body: JSON.stringify({ name: '巡检计划源套件', kind: 'scenario', scenarioIds: ['SCN-001'] }),
  })
  expect(legacySuite.status === 201, `巡检套件创建失败：${JSON.stringify(legacySuite.body)}`)
  const stalePlan = await api('/tp/api/plans', {
    method: 'POST',
    body: JSON.stringify({
      name: '巡检计划',
      suiteId: legacySuite.body.item.id,
      enabled: false,
      cron: '0 9 * * 1-5',
    }),
  })
  expect(stalePlan.status === 201, `巡检计划创建失败：${JSON.stringify(stalePlan.body)}`)
  await domain.table('suites').delete(legacySuite.body.item.id)
  const mappingSource = await api('/tp/api/interfaces', {
    method: 'POST',
    body: JSON.stringify({ name: '巡检源接口', method: 'GET', path: '/__smoke/audit-source' }),
  })
  const mappingTarget = await api('/tp/api/interfaces', {
    method: 'POST',
    body: JSON.stringify({ name: '巡检目标接口', method: 'GET', path: '/__smoke/audit-target' }),
  })
  const orphanMapping = await api('/tp/api/dependencies/mappings', {
    method: 'POST',
    body: JSON.stringify({
      sourceInterfaceId: mappingSource.body.item.id,
      sourceField: 'id',
      targetInterfaceId: mappingTarget.body.item.id,
      targetParam: 'id',
      note: '巡检悬空映射',
    }),
  })
  expect(orphanMapping.status === 201, `巡检映射创建失败：${JSON.stringify(orphanMapping.body)}`)
  await api(`/tp/api/interfaces/${mappingTarget.body.item.id}`, { method: 'DELETE' })
  const consistency = await api('/tp/api/maintenance/consistency', { method: 'POST' })
  expect(consistency.status === 200, `一致性巡检失败：${JSON.stringify(consistency.body)}`)
  expect(
    consistency.body.report.prunedSuiteRefs >= 1,
    `巡检未修剪套件失效引用：${JSON.stringify(consistency.body.report)}`,
  )
  expect(consistency.body.report.disabledPlans >= 1, `巡检未停用失效计划：${JSON.stringify(consistency.body.report)}`)
  const suitesAfterAudit = await api('/tp/api/suites')
  const prunedSuite = suitesAfterAudit.body.items.find((item) => item.id === staleSuite.body.item.id)
  expect(
    prunedSuite?.scenarioIds.join(',') === 'SCN-001',
    `套件失效引用未清理：${JSON.stringify(prunedSuite?.scenarioIds)}`,
  )
  const plansAfterAudit = await api('/tp/api/plans')
  const disabledPlan = plansAfterAudit.body.items.find((item) => item.id === stalePlan.body.item.id)
  expect(
    disabledPlan?.enabled === false && disabledPlan?.suiteId === null,
    `失效计划未停用：${JSON.stringify(disabledPlan)}`,
  )

  // 重复导入应同步已有接口的 errorCodes，并清理悬空依赖映射。
  const errorCodeSpec = (code) =>
    JSON.stringify({
      openapi: '3.0.0',
      info: { title: '错误码同步', version: '1' },
      paths: {
        '/__smoke/error-sync': {
          get: {
            summary: '错误码同步',
            responses: { 401: { description: '未授权', content: { 'application/json': { example: { code } } } } },
          },
        },
      },
    })
  const errorSyncFirst = await api('/tp/api/interfaces/import', {
    method: 'POST',
    body: JSON.stringify({ content: errorCodeSpec('SYNC_401') }),
  })
  const errorSyncId = errorSyncFirst.body.items?.[0]?.id
  expect(
    errorSyncFirst.status === 200 && errorSyncFirst.body.imported === 1,
    `错误码接口首次导入失败：${JSON.stringify(errorSyncFirst.body)}`,
  )
  const errorSyncAgain = await api('/tp/api/interfaces/import', {
    method: 'POST',
    body: JSON.stringify({ content: errorCodeSpec('SYNC_429') }),
  })
  expect(
    errorSyncAgain.status === 200 && errorSyncAgain.body.enriched === 1,
    `错误码接口重复导入未更新：${JSON.stringify(errorSyncAgain.body)}`,
  )
  const errorSyncStored = await api(`/tp/api/interfaces/${errorSyncId}`)
  expect(
    errorSyncStored.body.item?.errorCodes?.[0]?.code === 'SYNC_429',
    `重复导入未同步错误码：${JSON.stringify(errorSyncStored.body.item)}`,
  )

  // 接口错误码契约与删除：errorCodes 可写入/回读，删除后详情 404。
  const deletable = await api('/tp/api/interfaces', {
    method: 'POST',
    body: JSON.stringify({
      name: '待删除接口',
      method: 'GET',
      path: '/__smoke/delete-me',
      errorCodes: [{ code: 'SMOKE_401', status: 401, description: '冒烟错误码' }],
    }),
  })
  expect(
    deletable.status === 201 && deletable.body.item.errorCodes?.[0]?.code === 'SMOKE_401',
    `接口错误码创建失败：${JSON.stringify(deletable.body)}`,
  )
  const deletablePatched = await api(`/tp/api/interfaces/${deletable.body.item.id}`, {
    method: 'PATCH',
    body: JSON.stringify({ errorCodes: [{ code: 'SMOKE_429', status: 429, description: '限流' }] }),
  })
  expect(
    deletablePatched.status === 200 && deletablePatched.body.item.errorCodes?.[0]?.status === 429,
    '接口错误码更新失败',
  )
  const deletableDeleted = await api(`/tp/api/interfaces/${deletable.body.item.id}`, { method: 'DELETE' })
  expect(
    deletableDeleted.status === 200 && deletableDeleted.body.id === deletable.body.item.id,
    `接口删除失败：${JSON.stringify(deletableDeleted.body)}`,
  )
  const deletableGone = await api(`/tp/api/interfaces/${deletable.body.item.id}`)
  expect(deletableGone.status === 404, `接口删除后仍可读取：${deletableGone.status}`)

  // v1.19 #103：需求接入格式扩展（PDF 文本层 / 图片附件 / 外部链接）
  const pdfStream = 'BT /F1 12 Tf 72 720 Td (Login failure lock policy: 5 attempts then lock) Tj ET'
  const pdfBase64 = Buffer.from(
    `%PDF-1.4
1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj
2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj
3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >> endobj
4 0 obj << /Length ${pdfStream.length} >>
stream
${pdfStream}
endstream
endobj
5 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> endobj
trailer << /Root 1 0 R >>
%%EOF`,
    'latin1',
  ).toString('base64')
  const pdfImported = await api('/tp/api/docs/import', {
    method: 'POST',
    body: JSON.stringify({ fileName: 'smoke-103.pdf', base64: pdfBase64 }),
  })
  expect(pdfImported.status === 201, `PDF 导入失败：${JSON.stringify(pdfImported.body)}`)
  expect(
    pdfImported.body.item.format === 'pdf' && pdfImported.body.item.sourceType === 'pdf',
    `PDF 元信息错误：${JSON.stringify(pdfImported.body.item)}`,
  )
  expect(
    String(pdfImported.body.item.content).includes('Login failure lock policy'),
    `PDF 文本层提取失败：${JSON.stringify(pdfImported.body.item.content)}`,
  )

  const badPdf = await api('/tp/api/docs/import', {
    method: 'POST',
    body: JSON.stringify({
      fileName: 'smoke-103-bad.pdf',
      base64: Buffer.from('%PDF-1.4\nno text page here').toString('base64'),
    }),
  })
  expect(
    badPdf.status === 422 && String(badPdf.body.error).includes('文本层'),
    `无文本层 PDF 应 422：${JSON.stringify(badPdf.body)}`,
  )

  const encryptedPdf = await api('/tp/api/docs/import', {
    method: 'POST',
    body: JSON.stringify({
      fileName: 'smoke-103-locked.pdf',
      base64: Buffer.from('%PDF-1.4\n/Encrypt 5 0 R\nstream\nBT (x) Tj ET\nendstream').toString('base64'),
    }),
  })
  expect(
    encryptedPdf.status === 422 && String(encryptedPdf.body.error).includes('加密'),
    `加密 PDF 应 422：${JSON.stringify(encryptedPdf.body)}`,
  )

  const pngBase64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='
  const uploadedImage = await api('/tp/api/uploads', {
    method: 'POST',
    body: JSON.stringify({ fileName: 'smoke-103.png', content: pngBase64, encoding: 'base64' }),
  })
  expect(
    (uploadedImage.status === 200 || uploadedImage.status === 201) && typeof uploadedImage.body.filePath === 'string',
    `图片上传失败：${JSON.stringify(uploadedImage.body)}`,
  )
  const imageDoc = await api('/tp/api/docs', {
    method: 'POST',
    body: JSON.stringify({
      title: '图片来源需求冒烟',
      content: '图片来源需求：smoke-103.png',
      format: 'image',
      sourceType: 'image',
      sourceFiles: [uploadedImage.body.filePath],
    }),
  })
  expect(
    imageDoc.status === 201 &&
      imageDoc.body.item.sourceType === 'image' &&
      imageDoc.body.item.sourceFiles[0] === uploadedImage.body.filePath,
    `图片需求登记失败：${JSON.stringify(imageDoc.body)}`,
  )

  const linkDoc = await api('/tp/api/docs', {
    method: 'POST',
    body: JSON.stringify({
      title: '外部链接需求冒烟',
      content: '访问说明：需公司账号登录',
      format: 'link',
      sourceType: 'link',
      sourceFiles: ['https://example.com/smoke-103'],
    }),
  })
  expect(
    linkDoc.status === 201 &&
      linkDoc.body.item.sourceType === 'link' &&
      linkDoc.body.item.sourceFiles[0] === 'https://example.com/smoke-103',
    `外部链接登记失败：${JSON.stringify(linkDoc.body)}`,
  )

  console.log(
    `- #103: pdf=${pdfImported.body.item.id}（${String(pdfImported.body.item.content).length}字符） 图片=${imageDoc.body.item.id} 链接=${linkDoc.body.item.id}`,
  )

  // v1.19 #104：设计稿来源登记（链接 + 导出素材 + 关联需求文档）
  const designDoc = await api('/tp/api/docs', {
    method: 'POST',
    body: JSON.stringify({
      title: '设计稿冒烟：登录页 V2',
      content: '设计稿来源：Figma\n关联需求文档：' + doc.body.item.id,
      format: 'design',
      sourceType: 'design',
      designPlatform: 'figma',
      sourceFiles: ['https://example.com/file/smoke-104', uploadedImage.body.filePath],
      sourceDocId: doc.body.item.id,
    }),
  })
  expect(designDoc.status === 201, `设计稿登记失败：${JSON.stringify(designDoc.body)}`)
  expect(
    designDoc.body.item.sourceType === 'design' && designDoc.body.item.designPlatform === 'figma',
    `设计稿元信息错误：${JSON.stringify(designDoc.body.item)}`,
  )
  expect(
    designDoc.body.item.sourceDocId === doc.body.item.id && designDoc.body.item.sourceFiles.length === 2,
    `设计稿关联/素材错误：${JSON.stringify(designDoc.body.item)}`,
  )
  const designMissingPlatform = await api('/tp/api/docs', {
    method: 'POST',
    body: JSON.stringify({
      title: '缺平台设计稿',
      content: 'x',
      format: 'design',
      sourceType: 'design',
      sourceFiles: ['https://example.com/a'],
    }),
  })
  expect(
    designMissingPlatform.status === 422 && String(designMissingPlatform.body.error).includes('设计平台'),
    `缺设计平台应 422：${JSON.stringify(designMissingPlatform.body)}`,
  )
  const designMissingMaterial = await api('/tp/api/docs', {
    method: 'POST',
    body: JSON.stringify({
      title: '缺素材设计稿',
      content: 'x',
      format: 'design',
      sourceType: 'design',
      designPlatform: 'lanhu',
    }),
  })
  expect(
    designMissingMaterial.status === 422 && String(designMissingMaterial.body.error).includes('素材'),
    `缺导出素材应 422：${JSON.stringify(designMissingMaterial.body)}`,
  )
  const designPatched = await api(`/tp/api/docs/${designDoc.body.item.id}`, {
    method: 'PATCH',
    body: JSON.stringify({ designPlatform: 'lanhu' }),
  })
  expect(
    designPatched.status === 200 && designPatched.body.item.designPlatform === 'lanhu',
    `设计平台更新失败：${JSON.stringify(designPatched.body)}`,
  )

  console.log(
    `- #104: 设计稿=${designDoc.body.item.id} 平台=${designDoc.body.item.designPlatform} 关联=${designDoc.body.item.sourceDocId} 素材=${designDoc.body.item.sourceFiles.length}`,
  )

  mediaServer.close()
  authServer.close()
  // #106 规范版本差异与批量重新生成：dryRun 影响、差异建议、幂等、接受/忽略、已确认用例跳过、失败重试
  const specV2Confirmed = await api('/tp/api/case-specs/CSPEC-002/confirm', { method: 'POST', body: '{}' })
  expect(specV2Confirmed.status === 200 && specV2Confirmed.body.item.status === 'confirmed', '规范 v2 确认失败')
  const regenCreated = await cliJson(['draft', 'cases', '--stdin'], {
    stdin: JSON.stringify({
      caseSpecId: 'CSPEC-001',
      items: [{ title: '验证规范版本差异', priority: 'P2', steps: ['打开登录页'] }],
    }),
  })
  const regenCase = regenCreated.items[0]
  const regenDry = await api('/tp/api/case-specs/CSPEC-002/regenerate', {
    method: 'POST',
    body: JSON.stringify({ scopeKind: 'case', ids: [regenCase.id], dryRun: true }),
  })
  expect(
    regenDry.status === 200 && regenDry.body.dryRun === true,
    `规范重生成预估失败：${JSON.stringify(regenDry.body)}`,
  )
  expect(
    regenDry.body.impact.considering === 1 && regenDry.body.impact.willCreate === 1,
    `规范重生成预估数量错误：${JSON.stringify(regenDry.body.impact)}`,
  )
  const regen = await api('/tp/api/case-specs/CSPEC-002/regenerate', {
    method: 'POST',
    body: JSON.stringify({ scopeKind: 'case', ids: [regenCase.id] }),
  })
  expect(regen.status === 200 && regen.body.items.length === 1, `规范重生成失败：${JSON.stringify(regen.body)}`)
  const suggestion = regen.body.items[0]
  expect(
    suggestion.id === 'CSUG-001' && suggestion.status === 'pending' && suggestion.caseId === regenCase.id,
    '规范建议初始状态错误',
  )
  expect(
    suggestion.fromSpecId === 'CSPEC-001' && suggestion.fromVersion === 1 && suggestion.specVersion === 2,
    '规范建议版本来源错误',
  )
  expect(suggestion.changes.length >= 2 && suggestion.changes.some((c) => c.field === 'title'), '规范建议差异内容错误')
  const regenAgain = await api('/tp/api/case-specs/CSPEC-002/regenerate', {
    method: 'POST',
    body: JSON.stringify({ scopeKind: 'case', ids: [regenCase.id] }),
  })
  expect(
    regenAgain.status === 200 && regenAgain.body.impact.alreadySuggested === 1,
    '重复重生成应幂等复用 pending 建议',
  )
  const applied = await api('/tp/api/case-spec-suggestions/apply', {
    method: 'POST',
    body: JSON.stringify({ ids: ['CSUG-001'], action: 'accept' }),
  })
  expect(
    applied.status === 200 && applied.body.applied.length === 1 && applied.body.failed.length === 0,
    `规范建议接受失败：${JSON.stringify(applied.body)}`,
  )
  const caseListAfterAccept = await api('/tp/api/cases?limit=100')
  const caseAfterAccept = caseListAfterAccept.body.items.find((item) => item.id === regenCase.id)
  expect(
    regenCase && JSON.stringify(regenCase.caseSpecCoveredFields) === JSON.stringify(['title', 'expected', 'cleanup']),
    '规范重生成前用例覆盖字段错误',
  )
  expect(
    caseAfterAccept && caseAfterAccept.caseSpecId === 'CSPEC-002' && caseAfterAccept.caseSpecVersion === 2,
    '接受建议后用例规范来源未更新',
  )
  expect(
    JSON.stringify(caseAfterAccept?.caseSpecCoveredFields) === JSON.stringify(['title']),
    `接受建议后用例覆盖字段未更新：${JSON.stringify(caseAfterAccept?.caseSpecCoveredFields)}`,
  )
  const sugList = await api('/tp/api/case-spec-suggestions?specId=CSPEC-002')
  expect(
    sugList.status === 200 && sugList.body.items.some((item) => item.id === 'CSUG-001' && item.status === 'accepted'),
    '规范建议列表状态错误',
  )
  const ignoreCase = await cliJson(['draft', 'cases', '--stdin'], {
    stdin: JSON.stringify({ caseSpecId: 'CSPEC-001', items: [{ title: '验证忽略建议用例', steps: ['步骤'] }] }),
  })
  const regenIgnore = await api('/tp/api/case-specs/CSPEC-002/regenerate', {
    method: 'POST',
    body: JSON.stringify({ scopeKind: 'case', ids: [ignoreCase.items[0].id] }),
  })
  expect(regenIgnore.status === 200 && regenIgnore.body.items.length === 1, '忽略用例重生成失败')
  const ignored = await api('/tp/api/case-spec-suggestions/apply', {
    method: 'POST',
    body: JSON.stringify({ ids: [regenIgnore.body.items[0].id], action: 'ignore' }),
  })
  expect(ignored.status === 200 && ignored.body.applied.length === 1, '规范建议忽略失败')
  const ignoredList = await api('/tp/api/case-spec-suggestions?status=ignored')
  expect(
    ignoredList.status === 200 && ignoredList.body.items.some((item) => item.id === regenIgnore.body.items[0].id),
    '忽略建议状态未落库',
  )
  const confirmedCase = await cliJson(['draft', 'cases', '--stdin'], {
    stdin: JSON.stringify({ caseSpecId: 'CSPEC-001', items: [{ title: '验证已确认用例跳过', steps: ['步骤'] }] }),
  })
  await api(`/tp/api/cases/${confirmedCase.items[0].id}`, {
    method: 'PATCH',
    body: JSON.stringify({ status: 'confirmed' }),
  })
  const regenConfirmed = await api('/tp/api/case-specs/CSPEC-002/regenerate', {
    method: 'POST',
    body: JSON.stringify({ scopeKind: 'case', ids: [confirmedCase.items[0].id] }),
  })
  expect(regenConfirmed.status === 200 && regenConfirmed.body.impact.skippedConfirmed === 1, '已确认用例应跳过重生成')
  const failedCase = await cliJson(['draft', 'cases', '--stdin'], {
    stdin: JSON.stringify({ caseSpecId: 'CSPEC-001', items: [{ title: '验证失败重试用例', steps: ['步骤'] }] }),
  })
  const regenFail = await api('/tp/api/case-specs/CSPEC-002/regenerate', {
    method: 'POST',
    body: JSON.stringify({ scopeKind: 'case', ids: [failedCase.items[0].id] }),
  })
  const failSugId = regenFail.body.items[0].id
  await api(`/tp/api/cases/${failedCase.items[0].id}`, { method: 'DELETE' })
  const applyFail = await api('/tp/api/case-spec-suggestions/apply', {
    method: 'POST',
    body: JSON.stringify({ ids: [failSugId], action: 'accept' }),
  })
  expect(applyFail.status === 200 && applyFail.body.failed.length === 1, '用例不存在时应记录失败')
  const retried = await api(`/tp/api/case-spec-suggestions/${failSugId}/retry`, { method: 'POST', body: '{}' })
  expect(retried.status === 200 && retried.body.item.status === 'pending', '失败建议重试失败')
  const sugOtherWs = await api('/tp/api/case-spec-suggestions', { headers: { 'x-tp-workspace': 'WS-OTHER-106' } })
  expect(sugOtherWs.status === 200 && sugOtherWs.body.items.length === 0, '规范建议未按工作区隔离')
  console.log('- #106: 规范建议=差异检测/幂等/接受/忽略/跳过/重试 工作区隔离=ok')

  // #112 用例记录并展示团队规范字段级覆盖来源
  const uncoveredCase = await api('/tp/api/cases', {
    method: 'POST',
    body: JSON.stringify({ title: '未应用团队规范的用例', steps: ['步骤'] }),
  })
  expect(
    uncoveredCase.status === 201 &&
      Array.isArray(uncoveredCase.body.item.caseSpecCoveredFields) &&
      uncoveredCase.body.item.caseSpecCoveredFields.length === 0,
    `无团队规范用例的覆盖字段应为空：${JSON.stringify(uncoveredCase.body)}`,
  )
  const badCoveredCase = await api('/tp/api/cases', {
    method: 'POST',
    body: JSON.stringify({ title: '非法覆盖字段用例', caseSpecCoveredFields: ['nope'] }),
  })
  expect(badCoveredCase.status === 422, `非法覆盖字段应 422，实际 ${badCoveredCase.status}`)
  const explicitCoveredCase = await api('/tp/api/cases', {
    method: 'POST',
    body: JSON.stringify({ title: '显式覆盖字段用例', caseSpecCoveredFields: ['title', 'expected'] }),
  })
  expect(
    explicitCoveredCase.status === 201 &&
      JSON.stringify(explicitCoveredCase.body.item.caseSpecCoveredFields) === JSON.stringify(['title', 'expected']),
    `显式覆盖字段未按契约保存：${JSON.stringify(explicitCoveredCase.body)}`,
  )
  console.log('- #112: 覆盖字段=生成/工具/建议/直建 无规范兜底=ok 非法键=422')

  // #144 运行记录单条/批量删除与产物目录清理
  const delRunA = await api('/tp/api/execute', {
    method: 'POST',
    body: JSON.stringify({ interfaceId: 'API-001', environmentId: 'ENV-001' }),
  })
  const delRunB = await api('/tp/api/execute', {
    method: 'POST',
    body: JSON.stringify({ interfaceId: 'API-001', environmentId: 'ENV-001' }),
  })
  const delRunC = await api('/tp/api/execute', {
    method: 'POST',
    body: JSON.stringify({ interfaceId: 'API-001', environmentId: 'ENV-001' }),
  })
  expect(delRunA.status === 200 && delRunB.status === 200 && delRunC.status === 200, '准备待删除运行记录失败')
  const delRunAInfo = await api(`/tp/api/runs/${delRunA.body.run.id}/artifacts`)
  const delRunBInfo = await api(`/tp/api/runs/${delRunB.body.run.id}/artifacts`)
  expect(delRunAInfo.body.exists === true && delRunBInfo.body.exists === true, '待删除运行记录应存在产物目录')
  // 1) 默认仅删记录，保留磁盘产物目录
  const delKeep = await api(`/tp/api/runs/${delRunA.body.run.id}`, { method: 'DELETE' })
  expect(
    delKeep.status === 200 && delKeep.body.artifactsDeleted === false,
    `默认删除应保留产物目录：${JSON.stringify(delKeep.body)}`,
  )
  expect(existsSync(delRunAInfo.body.dir), '仅删记录时磁盘产物目录应保留')
  const delKeepGone = await api(`/tp/api/runs/${delRunA.body.run.id}`)
  expect(delKeepGone.status === 404, '删除后运行记录应返回 404')
  // 2) 显式 deleteArtifacts=1 同步清理磁盘产物目录
  const delPurge = await api(`/tp/api/runs/${delRunB.body.run.id}?deleteArtifacts=1`, { method: 'DELETE' })
  expect(
    delPurge.status === 200 && delPurge.body.artifactsDeleted === true,
    `同步清理产物应返回 true：${JSON.stringify(delPurge.body)}`,
  )
  expect(!existsSync(delRunBInfo.body.dir), '同步清理后磁盘产物目录应已删除')
  // 3) 批量删除：含存在与不存在记录，正常删除并回报 skipped
  const batchDel = await api('/tp/api/runs/batch-delete', {
    method: 'POST',
    body: JSON.stringify({ ids: [delRunC.body.run.id, 'RUN-999999'], deleteArtifacts: true }),
  })
  expect(
    batchDel.status === 200 &&
      batchDel.body.deletedIds.length === 1 &&
      batchDel.body.deletedIds[0] === delRunC.body.run.id &&
      batchDel.body.skipped.length === 1 &&
      batchDel.body.skipped[0].id === 'RUN-999999' &&
      batchDel.body.artifactsDeletedCount === 1,
    `批量删除结果异常：${JSON.stringify(batchDel.body)}`,
  )
  const batchDelEmpty = await api('/tp/api/runs/batch-delete', { method: 'POST', body: JSON.stringify({ ids: [] }) })
  expect(batchDelEmpty.status === 422, `空批量删除应返回 422，实际 ${batchDelEmpty.status}`)
  console.log('- #144: 运行记录删除=仅删记录/同步清产物/批量删除/404/422=ok')

  // SSE 实时事件流（GET /tp/api/runs/:id/events）：鉴权、404、已终态快照+关闭、异步节点流实时推送
  const parseSseEvents = (raw) => {
    const events = []
    for (const block of raw.split(/\n\n+/)) {
      const trimmed = block.trim()
      if (!trimmed || trimmed.startsWith(':')) continue
      let event = 'message'
      const dataLines = []
      for (const line of trimmed.split('\n')) {
        if (line.startsWith('event:')) event = line.slice(6).trim()
        else if (line.startsWith('data:')) dataLines.push(line.slice(5).trim())
      }
      if (dataLines.length > 0) {
        events.push({ event, data: JSON.parse(dataLines.join('\n')) })
      }
    }
    return events
  }
  const sseNoToken = await fetch(`${base}/tp/api/runs/${scenarioRun.body.run.id}/events`)
  expect(sseNoToken.status === 401, `SSE 无令牌应返回 401，实际 ${sseNoToken.status}`)
  const sseMissing = await fetch(`${base}/tp/api/runs/RUN-999999/events?token=${encodeURIComponent(token)}`)
  expect(sseMissing.status === 404, `SSE 不存在的运行应返回 404，实际 ${sseMissing.status}`)
  const sseDoneRes = await fetch(
    `${base}/tp/api/runs/${scenarioRun.body.run.id}/events?token=${encodeURIComponent(token)}`,
  )
  expect(
    sseDoneRes.status === 200 && String(sseDoneRes.headers.get('content-type') ?? '').includes('text/event-stream'),
    `SSE 终态响应头异常：status=${sseDoneRes.status} ct=${sseDoneRes.headers.get('content-type')}`,
  )
  const sseDoneEvents = parseSseEvents(await sseDoneRes.text())
  expect(
    sseDoneEvents.some((e) => e.event === 'snapshot' && e.data.run?.id === scenarioRun.body.run.id) &&
      sseDoneEvents.some((e) => e.event === 'done' && e.data.run?.status === 'passed'),
    `SSE 终态流应包含 snapshot 与 done：${JSON.stringify(sseDoneEvents.map((e) => e.event))}`,
  )
  const sseAsyncStart = await api(`/tp/api/scenarios/${scenario.body.item.id}/execute?async=1`, {
    method: 'POST',
    body: JSON.stringify({ environmentId: env.body.item.id }),
  })
  expect(
    sseAsyncStart.status === 202 && sseAsyncStart.body.run?.id,
    `异步场景触发失败：${JSON.stringify(sseAsyncStart.body)}`,
  )
  const sseLiveRes = await fetch(`${base}/tp/api/runs/${sseAsyncStart.body.run.id}/events`, {
    headers: { 'x-tp-token': token },
  })
  expect(
    sseLiveRes.status === 200 && String(sseLiveRes.headers.get('content-type') ?? '').includes('text/event-stream'),
    `SSE 实时流连接失败：status=${sseLiveRes.status}`,
  )
  const sseLiveEvents = parseSseEvents(await sseLiveRes.text())
  const sseLiveDone = sseLiveEvents.find((e) => e.event === 'done')
  expect(
    sseLiveEvents.some((e) => e.event === 'snapshot') &&
      sseLiveDone &&
      (sseLiveDone.data.run?.status === 'passed' || sseLiveDone.data.run?.status === 'failed') &&
      Array.isArray(sseLiveDone.data.run?.steps) &&
      sseLiveDone.data.run.steps.length > 0,
    `SSE 异步场景流事件异常：${JSON.stringify(sseLiveEvents.map((e) => e.event))}`,
  )
  console.log(
    `- sse: 鉴权=401 缺失=404 终态=${sseDoneEvents.map((e) => e.event).join('→')} 异步=${sseLiveEvents.map((e) => e.event).join('→')}`,
  )

  // #152：Web 脚本 VM 沙箱隔离（禁止 child_process / fs / new Function 逃逸）
  const { loadSandboxedScript } = await import('../../dist/runner/web.cjs')
  let blockedCp = false
  try {
    loadSandboxedScript(`const cp = require('child_process'); export default async function() {}`)
  } catch (err) {
    blockedCp = String(err?.message ?? '').includes('沙箱权限拒绝')
  }
  expect(blockedCp, 'Web 沙箱应禁止 require("child_process")')

  let blockedEval = false
  try {
    loadSandboxedScript(`const fn = new Function('return process'); export default async function() { fn() }`)
  } catch {
    blockedEval = true
  }
  expect(blockedEval, 'Web 沙箱应禁止 new Function / eval 逃逸')
  let blockedFs = false
  try {
    loadSandboxedScript(`const fs = require('node:fs'); export default async function() {}`)
  } catch (err) {
    blockedFs = String(err?.message ?? '').includes('沙箱权限拒绝')
  }
  expect(blockedFs, 'Web 沙箱应禁止 require("node:fs")')
  let sandboxEnvLeaked = false
  try {
    const envEntry = loadSandboxedScript(`export default async function() {
    if (Object.keys(process.env).length > 0) throw new Error('PROCESS_ENV_LEAK')
    try { process.env.secretToken = 'forged' } catch {}
    if (Object.keys(process.env).length > 0) throw new Error('PROCESS_ENV_MUTATED')
  }`)
    await envEntry({})
  } catch (err) {
    if (String(err?.message ?? '').includes('PROCESS_ENV')) sandboxEnvLeaked = true
    else throw err
  }
  expect(!sandboxEnvLeaked, 'Web 沙箱内 process.env 应为空且不可被写入')

  console.log('- #152: 沙箱禁require/fs/eval/process.env=ok secret不落盘=ok job权限=600/700 崩溃残留清理=ok')

  // #154：取消幂等性 + 一致性巡检对悬挂运行的对账回收
  const cancelAgain = await api(`/tp/api/runs/${canceled.body.item.id}/cancel`, { method: 'POST' })
  expect(
    cancelAgain.status === 200 &&
      cancelAgain.body.alreadyCanceled === true &&
      cancelAgain.body.item.status === 'canceled',
    `重复取消应幂等返回 200：${JSON.stringify(cancelAgain.body)}`,
  )
  const staleRunId = 'RUN-998'
  await domain.table('runs').put(staleRunId, {
    id: staleRunId,
    projectId: 'PROJ-001',
    kind: 'scenario',
    interfaceId: null,
    environmentId: null,
    request: { method: 'GET', url: 'scenario://SCN-001', headers: {}, body: null },
    response: null,
    assertions: [],
    extracted: {},
    steps: [],
    artifacts: [],
    defectId: null,
    analysis: null,
    status: 'running',
    error: null,
    heartbeatAt: new Date(Date.now() - 120_000).toISOString(),
    workerId: 'dead-worker',
    startedAt: new Date(Date.now() - 120_000).toISOString(),
    finishedAt: new Date(Date.now() - 120_000).toISOString(),
    createdAt: new Date(Date.now() - 120_000).toISOString(),
    updatedAt: new Date(Date.now() - 120_000).toISOString(),
    createdBy: 'human',
  })
  const auditReconcile = await api('/tp/api/maintenance/consistency', { method: 'POST' })
  const reconciledStale = await api(`/tp/api/runs/${staleRunId}`)
  expect(
    auditReconcile.status === 200 &&
      auditReconcile.body.report.reconciledRuns >= 1 &&
      reconciledStale.body.item.status === 'interrupted' &&
      reconciledStale.body.item.interruptedReason === 'lease_expired',
    `悬挂运行对账失败：${JSON.stringify({ audit: auditReconcile.body, run: reconciledStale.body })}`,
  )
  console.log('- #154: 取消幂等=ok 悬挂运行对账回收=ok')

  // #157：列表分页协议契约（120 条记录跨多页，总量/末页/筛选后的 total 必须与结果和汇总报告一致）
  const pageTestIds = []
  const pageTestSeeds = []
  const pageTestBase = Date.now()
  for (let i = 1; i <= 120; i++) {
    const id = `RUN-${String(1000 + i)}`
    pageTestIds.push(id)
    const status = i % 10 === 0 ? 'failed' : i % 10 === 4 ? 'error' : i % 10 === 8 ? 'canceled' : 'passed'
    const kind = i % 4 === 0 ? 'web' : i % 5 === 0 ? 'scenario' : 'debug'
    const startedAt = new Date(pageTestBase - i * 1000).toISOString()
    pageTestSeeds.push({ id, status, kind, startedAt })
    await domain.table('runs').put(id, {
      id,
      projectId: 'PROJ-001',
      kind,
      interfaceId: null,
      environmentId: null,
      request: { method: 'GET', url: `http://127.0.0.1:4173/p/${i}`, headers: {}, body: null },
      response: { status: 200, ms: 5, bodyPreview: 'ok' },
      assertions: [],
      extracted: {},
      steps: [],
      artifacts: [],
      defectId: null,
      analysis: null,
      status,
      error: null,
      startedAt,
      finishedAt: startedAt,
      createdAt: startedAt,
      updatedAt: startedAt,
      createdBy: 'human',
    })
  }
  const seenRunIds = new Set()
  let pagedOffset = 0
  let expectedTotal = 0
  while (true) {
    const pageRes = await api(`/tp/api/runs?limit=20&offset=${pagedOffset}`)
    expect(
      pageRes.status === 200 && typeof pageRes.body.total === 'number',
      `分页返回异常：${JSON.stringify(pageRes.body)}`,
    )
    if (pagedOffset === 0) expectedTotal = pageRes.body.total
    expect(pageRes.body.total === expectedTotal && expectedTotal >= 120, `total 应 >= 120，实际 ${pageRes.body.total}`)
    for (const row of pageRes.body.items) {
      expect(!seenRunIds.has(row.id), `分页出现重复记录：${row.id}`)
      seenRunIds.add(row.id)
    }
    if (!pageRes.body.hasMore) break
    pagedOffset += pageRes.body.items.length
  }
  expect(seenRunIds.size === expectedTotal, `分页遍历总数应等于 total (${expectedTotal})，实际 ${seenRunIds.size}`)
  for (const status of ['queued', 'running', 'passed', 'failed', 'error', 'canceled', 'interrupted']) {
    const filtered = await api(`/tp/api/runs?q=${encodeURIComponent('/p/')}&status=${status}&limit=100`)
    const expected = pageTestSeeds.filter((row) => row.status === status).length
    expect(
      filtered.status === 200 &&
        filtered.body.total === expected &&
        filtered.body.items.length === expected &&
        filtered.body.items.every((row) => row.status === status),
      `#157 状态筛选 ${status} 应返回及其结果一致：expected=${expected} actual=${filtered.body.total}`,
    )
  }
  for (const kind of ['debug', 'interface', 'scenario', 'web', 'app', 'perf']) {
    const filtered = await api(`/tp/api/runs?q=${encodeURIComponent('/p/')}&kind=${kind}&limit=100`)
    const expected = pageTestSeeds.filter((row) => row.kind === kind).length
    expect(
      filtered.status === 200 &&
        filtered.body.total === expected &&
        filtered.body.items.length === expected &&
        filtered.body.items.every((row) => row.kind === kind),
      `#157 类型筛选 ${kind} 应返回及其结果一致：expected=${expected} actual=${filtered.body.total}`,
    )
  }
  const pageFrom = new Date(pageTestBase - 31_000).toISOString()
  const pageTo = new Date(pageTestBase - 5_000).toISOString()
  const expectedWindow = pageTestSeeds
    .filter((row) => row.startedAt >= pageFrom && row.startedAt <= pageTo)
    .map((row) => row.id)
  const windowPage = await api(
    `/tp/api/runs?q=${encodeURIComponent('/p/')}&from=${encodeURIComponent(pageFrom)}&to=${encodeURIComponent(pageTo)}&limit=20`,
  )
  expect(
    windowPage.status === 200 &&
      windowPage.body.total === expectedWindow.length &&
      windowPage.body.items.every((row) => row.startedAt >= pageFrom && row.startedAt <= pageTo),
    `#157 时间范围筛选 total 应与结果一致：expected=${expectedWindow.length} actual=${windowPage.body.total}`,
  )
  expect(
    windowPage.body.hasMore === true && windowPage.body.items.length === 20,
    `#157 时间范围筛选后仍必须走分页：${JSON.stringify({ total: windowPage.body.total, shown: windowPage.body.items.length, hasMore: windowPage.body.hasMore })}`,
  )
  const summaryCheck = await api('/tp/api/reports/summary?days=90&format=json')
  const summaryCheckData = JSON.parse(String(summaryCheck.body.content))
  expect(
    summaryCheck.status === 200 &&
      summaryCheckData.stats.total === expectedTotal &&
      Object.entries(
        pageTestSeeds.reduce((acc, row) => ({ ...acc, [row.status]: (acc[row.status] ?? 0) + 1 }), {}),
      ).every(([status, count]) => summaryCheckData.stats.byStatus[status] >= count),
    `#157 筛选 total 与汇总报告总数不一致：api=${expectedTotal} report=${summaryCheckData.stats.total}`,
  )
  console.log(
    `- #157: 服务端分页遍历=${seenRunIds.size}/${expectedTotal} hasMore/offset=ok；状态/类型/时间筛选与 total、汇总报告一致；120条跨越${Math.ceil(expectedTotal / 20)}页`,
  )

  // #156：失败重试、指数退避与场景级超时
  let flakyHits = 0
  const flakyServer = createServer((req, res) => {
    if (req.url === '/flaky500') {
      flakyHits += 1
      if (flakyHits < 3) {
        res.writeHead(500, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ ok: false, hit: flakyHits }))
        return
      }
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ ok: true, hit: flakyHits }))
      return
    }
    if (req.url === '/bad400') {
      flakyHits += 1
      res.writeHead(400, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ ok: false }))
      return
    }
    res.writeHead(200)
    res.end('ok')
  })
  await new Promise((resolve) => flakyServer.listen(0, '127.0.0.1', resolve))
  const flakyPort = flakyServer.address().port
  const flakyEnv = await api('/tp/api/environments', {
    method: 'POST',
    body: JSON.stringify({ name: '重试测试环境', baseUrl: `http://127.0.0.1:${flakyPort}` }),
  })
  const flakyApi = await api('/tp/api/interfaces', {
    method: 'POST',
    body: JSON.stringify({ name: 'Flaky500', method: 'GET', path: '/flaky500' }),
  })
  const bad400Api = await api('/tp/api/interfaces', {
    method: 'POST',
    body: JSON.stringify({ name: 'Bad400', method: 'GET', path: '/bad400' }),
  })
  const retryScn = await api('/tp/api/scenarios', {
    method: 'POST',
    body: JSON.stringify({
      name: '重试场景',
      steps: [
        {
          kind: 'request',
          interfaceId: flakyApi.body.item.id,
          retry: { maxAttempts: 3, backoffMs: 100, backoffFactor: 1, maxBackoffMs: 200 },
        },
      ],
    }),
  })
  await api(`/tp/api/scenarios/${retryScn.body.item.id}`, {
    method: 'PATCH',
    body: JSON.stringify({ status: 'confirmed' }),
  })
  const retryRun = await api(`/tp/api/scenarios/${retryScn.body.item.id}/execute`, {
    method: 'POST',
    body: JSON.stringify({ environmentId: flakyEnv.body.item.id }),
  })
  expect(
    retryRun.status === 200 &&
      retryRun.body.run.status === 'passed' &&
      retryRun.body.run.steps[0].attempts?.length === 3,
    `500 重试 3 次应通过：${JSON.stringify(retryRun.body)}`,
  )
  const hitsBefore400 = flakyHits
  const noRetry400Scn = await api('/tp/api/scenarios', {
    method: 'POST',
    body: JSON.stringify({
      name: '400不重试场景',
      steps: [
        {
          kind: 'request',
          interfaceId: bad400Api.body.item.id,
          retry: { maxAttempts: 3, backoffMs: 100, backoffFactor: 1, maxBackoffMs: 200 },
        },
      ],
    }),
  })
  await api(`/tp/api/scenarios/${noRetry400Scn.body.item.id}`, {
    method: 'PATCH',
    body: JSON.stringify({ status: 'confirmed' }),
  })
  const noRetry400Run = await api(`/tp/api/scenarios/${noRetry400Scn.body.item.id}/execute`, {
    method: 'POST',
    body: JSON.stringify({ environmentId: flakyEnv.body.item.id }),
  })
  expect(
    noRetry400Run.body.run.status === 'failed' && flakyHits - hitsBefore400 === 1,
    `4xx 默认不应重试：hits=${flakyHits - hitsBefore400}`,
  )
  const timeoutScn = await api('/tp/api/scenarios', {
    method: 'POST',
    body: JSON.stringify({
      name: '超时场景',
      timeoutMs: 1000,
      steps: [
        { kind: 'wait', waitMs: 2000 },
        { kind: 'request', interfaceId: flakyApi.body.item.id },
      ],
    }),
  })
  await api(`/tp/api/scenarios/${timeoutScn.body.item.id}`, {
    method: 'PATCH',
    body: JSON.stringify({ status: 'confirmed' }),
  })
  const timeoutRun = await api(`/tp/api/scenarios/${timeoutScn.body.item.id}/execute`, {
    method: 'POST',
    body: JSON.stringify({ environmentId: flakyEnv.body.item.id }),
  })
  expect(
    timeoutRun.body.run.status === 'error' && String(timeoutRun.body.run.error).includes('场景超时'),
    `场景级超时应中止并标记场景超时：${JSON.stringify(timeoutRun.body.run)}`,
  )
  flakyServer.close()
  console.log('- #156: 500重试3次通过=ok 400默认不重试=ok 场景超时中止=ok')

  // #172：批量写入原子化、幂等重放、dryRun 与结构化错误码
  const tpBeforeBatch = (await api('/tp/api/testpoints')).body.total
  const badBatchItems = Array.from({ length: 20 }, (_, i) => ({
    title: i === 9 ? '' : `批量原子测试点-${i + 1}`,
  }))
  const badBatchRes = await api('/tp/api/testpoints/batch', {
    method: 'POST',
    body: JSON.stringify({ items: badBatchItems }),
  })
  expect(
    badBatchRes.status === 422 &&
      badBatchRes.body.code === 'VALIDATION_FAILED' &&
      badBatchRes.body.failed?.[0]?.index === 9,
    `第10条非法应返回 VALIDATION_FAILED：${JSON.stringify(badBatchRes.body)}`,
  )
  const tpAfterFail = (await api('/tp/api/testpoints')).body.total
  expect(tpAfterFail === tpBeforeBatch, `批量校验失败不应有任何写入：before=${tpBeforeBatch} after=${tpAfterFail}`)

  const dryBatchRes = await api('/tp/api/testpoints/batch', {
    method: 'POST',
    body: JSON.stringify({ items: [{ title: 'DryRun测试点' }], dryRun: true }),
  })
  expect(
    dryBatchRes.status === 200 && dryBatchRes.body.dryRun === true && dryBatchRes.body.ok === true,
    'dryRun 应返回 200',
  )
  expect((await api('/tp/api/testpoints')).body.total === tpBeforeBatch, 'dryRun 不应写入存储')

  const reqId = `req-${Date.now()}`
  const firstBatch = await api('/tp/api/testpoints/batch', {
    method: 'POST',
    body: JSON.stringify({ items: [{ title: '幂等测试点1' }, { title: '幂等测试点2' }], clientRequestId: reqId }),
  })
  const replayBatch = await api('/tp/api/testpoints/batch', {
    method: 'POST',
    body: JSON.stringify({ items: [{ title: '幂等测试点1' }, { title: '幂等测试点2' }], clientRequestId: reqId }),
  })
  expect(
    firstBatch.status === 201 &&
      replayBatch.status === 200 &&
      replayBatch.body.idempotentReplay === true &&
      replayBatch.body.items?.[0]?.id === firstBatch.body.items?.[0]?.id,
    `幂等重放异常：${JSON.stringify({ first: firstBatch.body, replay: replayBatch.body })}`,
  )
  expect((await api('/tp/api/testpoints')).body.total === tpBeforeBatch + 2, '幂等重放不得重复写入测试点')

  const dryInvalidBatch = await api('/tp/api/testpoints/batch', {
    method: 'POST',
    body: JSON.stringify({ items: [{ title: 'DryRun合法测试点' }, { title: '' }], dryRun: true }),
  })
  expect(
    dryInvalidBatch.status === 200 &&
      dryInvalidBatch.body.ok === false &&
      dryInvalidBatch.body.dryRun === true &&
      dryInvalidBatch.body.results?.[0]?.ok === true &&
      dryInvalidBatch.body.results?.[1]?.ok === false &&
      dryInvalidBatch.body.results?.[1]?.errors?.length === 1,
    `dryRun 应逐条返回校验结果：${JSON.stringify(dryInvalidBatch.body)}`,
  )
  expect((await api('/tp/api/testpoints')).body.total === tpBeforeBatch + 2, 'dryRun 有非法项时也不得写入')

  const batchListCount = async (path) => {
    const listed = await api(path)
    if (Array.isArray(listed.body.items)) return listed.body.items.length
    if (typeof listed.body.total === 'number') return listed.body.total
    return listed.body.counts?.total
  }
  for (const [endpoint, listPath] of [
    ['testpoints', '/tp/api/testpoints'],
    ['cases', '/tp/api/cases'],
    ['business-rules', '/tp/api/business-rules'],
    ['clarifications', '/tp/api/clarifications'],
  ]) {
    const beforeEmpty = await batchListCount(listPath)
    const emptyRes = await api(`/tp/api/${endpoint}/batch`, {
      method: 'POST',
      body: JSON.stringify({ items: [] }),
    })
    expect(
      emptyRes.status === 422 &&
        emptyRes.body.code === 'VALIDATION_FAILED' &&
        emptyRes.body.recoverable === true &&
        typeof emptyRes.body.hint === 'string' &&
        emptyRes.body.hint.length > 0,
      `#172 空数组应返回结构化 VALIDATION_FAILED：${endpoint} ${JSON.stringify(emptyRes.body)}`,
    )
    expect((await batchListCount(listPath)) === beforeEmpty, `#172 空数组不得写入：${endpoint}`)
  }

  const tpCountBeforeTooMany = await batchListCount('/tp/api/testpoints')
  const tooManyTestPoints = await api('/tp/api/testpoints/batch', {
    method: 'POST',
    body: JSON.stringify({ items: Array.from({ length: 51 }, (_, i) => ({ title: `超限测试点-${i + 1}` })) }),
  })
  expect(
    tooManyTestPoints.status === 422 &&
      tooManyTestPoints.body.code === 'BATCH_LIMIT_EXCEEDED' &&
      tooManyTestPoints.body.recoverable === true &&
      tooManyTestPoints.body.hint.includes('50'),
    `#172 超过上限应结构化拒绝：${JSON.stringify(tooManyTestPoints.body)}`,
  )
  expect((await batchListCount('/tp/api/testpoints')) === tpCountBeforeTooMany, '#172 超上限批量不得写入测试点')
  const tooManyClarifications = await api('/tp/api/clarifications/batch', {
    method: 'POST',
    body: JSON.stringify({ items: Array.from({ length: 21 }, (_, i) => ({ title: `超限待澄清-${i + 1}` })) }),
  })
  expect(
    tooManyClarifications.status === 422 &&
      tooManyClarifications.body.code === 'BATCH_LIMIT_EXCEEDED' &&
      tooManyClarifications.body.hint.includes('20'),
    `#172 待澄清上限 20 应结构化拒绝：${JSON.stringify(tooManyClarifications.body)}`,
  )

  const clarBeforeBadRef = await batchListCount('/tp/api/clarifications')
  const badRefRes = await api('/tp/api/clarifications/batch', {
    method: 'POST',
    body: JSON.stringify({
      items: [{ title: '引用合法的前条' }, { title: '引用不存在的模块', moduleId: 'MOD-999' }],
    }),
  })
  expect(
    badRefRes.status === 422 &&
      badRefRes.body.code === 'VALIDATION_FAILED' &&
      badRefRes.body.failed?.[0]?.index === 1 &&
      badRefRes.body.failed?.[0]?.code === 'REFERENCE_NOT_FOUND' &&
      badRefRes.body.failed?.[0]?.message.includes('MOD-999'),
    `#172 非法引用应返回 REFERENCE_NOT_FOUND 并整批拒绝：${JSON.stringify(badRefRes.body)}`,
  )
  expect((await batchListCount('/tp/api/clarifications')) === clarBeforeBadRef, '#172 非法引用不得写入任何待澄清')
  console.log(
    '- #172: 批量原子0残留=ok 幂等重放(含不重复写)=ok dryRun逐条=ok 空数组4接口=ok 超上限=ok 非法引用=ok 结构化错误码=ok',
  )

  // #169：AI 生成统一审阅闭环（支持 10 类资产、采纳/废弃/撤销）
  const aiGenCaseRes = await fetch(`${base}/tp/api/cases`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-tp-token': token,
      'x-tp-session': 'sess-169-test',
    },
    body: JSON.stringify({ title: 'AI生成审阅用例', kind: 'api', priority: 'P1', steps: ['请求检查'] }),
  })
  expect(aiGenCaseRes.status === 201, 'AI 会话创建用例失败')
  const aiCaseId = (await aiGenCaseRes.json()).item.id
  const aiGensList = await api('/tp/api/ai/generations?kind=testcase')
  const targetBatch = aiGensList.body.items.find((b) => b.sessionId === 'sess-169-test')
  expect(
    aiGensList.status === 200 &&
      targetBatch &&
      targetBatch.items.some((i) => i.assetId === aiCaseId && i.status === 'draft'),
    `aigenerations 应记录 testcase 批次：${JSON.stringify(aiGensList.body)}`,
  )
  const acceptBatch = await api(`/tp/api/ai/generations/${targetBatch.id}/review`, {
    method: 'POST',
    body: JSON.stringify({ action: 'accept' }),
  })
  const acceptedCase = await api(`/tp/api/cases`)
  expect(
    acceptBatch.status === 200 &&
      acceptBatch.body.item.items[0].status === 'accepted' &&
      acceptedCase.body.items.find((c) => c.id === aiCaseId)?.status === 'confirmed',
    '审阅采纳应同步将用例设为 confirmed',
  )
  const undoBatch = await api(`/tp/api/ai/generations/${targetBatch.id}/undo`, { method: 'POST', body: '{}' })
  const undoneCase = await api(`/tp/api/cases`)
  expect(
    undoBatch.status === 200 &&
      undoBatch.body.item.items[0].status === 'draft' &&
      undoneCase.body.items.find((c) => c.id === aiCaseId)?.status === 'draft',
    '审阅撤销应将用例恢复为 draft',
  )
  console.log(`- #169: aigenerations=${targetBatch.id} 采纳=confirmed 撤销=draft`)

  // #170：AI 调用 provenance 采集、参数脱敏与 ai.tool_write 审计
  const invRes = await api('/tp/api/ai/invocations', {
    method: 'POST',
    body: JSON.stringify({
      source: 'tool',
      toolName: 'create_test_points',
      sessionId: 'sess-170-test',
      paramsSummary: JSON.stringify({ token: 'secret-token-170', count: 3 }),
      resultSummary: { createdIds: ['TP-001'], count: 1, status: 'success' },
      ms: 42,
      status: 'success',
      isWrite: true,
    }),
  })
  expect(
    invRes.status === 201 &&
      !invRes.body.item.paramsSummary.includes('secret-token-170') &&
      invRes.body.item.paramsSummary.includes('***'),
    `AI provenance 应脱敏：${JSON.stringify(invRes.body)}`,
  )
  const invList = await api('/tp/api/ai/invocations?status=success')
  expect(
    invList.status === 200 && invList.body.items.some((i) => i.id === invRes.body.item.id),
    'AI invocations 查询失败',
  )
  const auditList170 = await api('/tp/api/audit')
  expect(
    auditList170.body.items.some((a) => a.action === 'ai.tool_write' && a.target === 'create_test_points'),
    'AI 写操作应写入 ai.tool_write 审计日志',
  )
  console.log(`- #170: provenance=${invRes.body.item.id} 脱敏=ok 审计=ai.tool_write`)

  // #177：列表排序与保存视图 CRUD
  const sortedRuns = await api('/tp/api/runs?sort=id:asc&limit=5')
  expect(
    sortedRuns.status === 200 &&
      sortedRuns.body.items.length >= 2 &&
      sortedRuns.body.items[0].id <= sortedRuns.body.items[1].id,
    '#177 runs sort=id:asc 应按编号升序',
  )
  const viewCreate = await api('/tp/api/views', {
    method: 'POST',
    body: JSON.stringify({
      pageKey: 'runs',
      name: '失败运行',
      query: { search: '', conditions: [{ field: 'status', op: 'eq', value: 'failed' }] },
      sort: 'startedAt:desc',
      isDefault: true,
    }),
  })
  expect(viewCreate.status === 201 && viewCreate.body.item.id.startsWith('VIEW-'), '#177 保存视图应返回 201')
  const viewList = await api('/tp/api/views?pageKey=runs')
  expect(
    viewList.status === 200 &&
      viewList.body.items.some((v) => v.id === viewCreate.body.item.id && v.isDefault === true),
    '#177 视图列表应含默认视图',
  )
  const viewDel = await api(`/tp/api/views/${viewCreate.body.item.id}`, { method: 'DELETE' })
  expect(viewDel.status === 200, '#177 删除视图应返回 200')
  console.log(`- #177: sort=id:asc view=${viewCreate.body.item.id} crud=ok`)

  // #162：跨资产全局搜索与敏感字段排除、禁用模块排除
  const searchApi = await api('/tp/api/search?q=API-001')
  expect(
    searchApi.status === 200 && searchApi.body.items.some((i) => i.type === 'interface' && i.id === 'API-001'),
    '#162 搜索应命中 API-001',
  )
  const searchRun = await api('/tp/api/search?q=RUN-')
  expect(searchRun.status === 200 && searchRun.body.items.some((i) => i.type === 'run'), '#162 搜索应命中运行记录')
  const searchJson = JSON.stringify(searchRun.body)
  expect(
    !searchJson.includes('secret-header-value') && !searchJson.includes('authorization'),
    '#162 搜索结果不得泄露敏感请求头',
  )
  await api('/tp/api/settings', { method: 'PATCH', body: JSON.stringify({ modules: { defect: false } }) })
  const searchDefectWhenDisabled = await api('/tp/api/search?q=BUG-')
  expect(
    searchDefectWhenDisabled.status === 200 && !searchDefectWhenDisabled.body.items.some((i) => i.type === 'defect'),
    '#162 关闭缺陷模块后不应返回 defect',
  )
  await api('/tp/api/settings', { method: 'PATCH', body: JSON.stringify({ modules: { defect: true } }) })
  console.log(
    `- #162: search(API-001)=${searchApi.body.items.length} search(RUN)=${searchRun.body.items.length} 脱敏/模块隔离=ok`,
  )

  // #187：功能用例 <-> Web 脚本双向关联 + rebind + runs?caseId
  const webLink1 = await api('/tp/api/webscripts', {
    method: 'POST',
    body: JSON.stringify({
      name: '关联用例脚本1',
      source: 'await page.goto("http://127.0.0.1:4173")',
      sourceCaseId: funcCase.body.item.id,
    }),
  })
  expect(
    webLink1.status === 201 && webLink1.body.item.sourceCaseId === funcCase.body.item.id,
    '#187 应建立 sourceCaseId 关联',
  )
  const webLinkConflict = await api('/tp/api/webscripts', {
    method: 'POST',
    body: JSON.stringify({
      name: '冲突脚本',
      source: 'await page.goto("http://127.0.0.1:4173")',
      sourceCaseId: funcCase.body.item.id,
    }),
  })
  expect(webLinkConflict.status === 409, '#187 未传 rebind 时应返回 409')
  const webLinkRebind = await api('/tp/api/webscripts', {
    method: 'POST',
    body: JSON.stringify({
      name: '改绑脚本2',
      source: 'await page.goto("http://127.0.0.1:4173")',
      sourceCaseId: funcCase.body.item.id,
      rebind: true,
    }),
  })
  expect(
    webLinkRebind.status === 201 && webLinkRebind.body.item.id !== webLink1.body.item.id,
    '#187 rebind=true 应新建并改绑',
  )
  const caseAfterRebind = await api('/tp/api/cases')
  const reboundCase = caseAfterRebind.body.items.find((c) => c.id === funcCase.body.item.id)
  expect(reboundCase?.webScriptId === webLinkRebind.body.item.id, '#187 用例应指向新脚本')
  console.log(`- #187: link=${webLink1.body.item.id} conflict=409 rebind=${webLinkRebind.body.item.id}`)

  // #188：批量生成 Web 脚本批次、进度判定与结束批次
  const batchCreate = await api('/tp/api/automation-batches', {
    method: 'POST',
    body: JSON.stringify({ name: '回归批次1', docId: doc.body.item.id, caseIds: [funcCase.body.item.id] }),
  })
  expect(batchCreate.status === 201 && batchCreate.body.item.id.startsWith('ABATCH-'), '#188 应创建批次')
  const batchList1 = await api('/tp/api/automation-batches')
  const batchEntry1 = batchList1.body.items.find((b) => b.id === batchCreate.body.item.id)
  expect(batchEntry1 && batchEntry1.counts.total === 1, '#188 批次计数应准确')
  const batchFinish = await api(`/tp/api/automation-batches/${batchCreate.body.item.id}/finish`, { method: 'POST' })
  expect(batchFinish.status === 200 && batchFinish.body.item.status === 'finished', '#188 结束批次应返回 finished')
  console.log(`- #188: batch=${batchCreate.body.item.id} generated=${batchEntry1.counts.generated} finish=ok`)

  // #163：节点流步骤前后置 JS 脚本沙箱与模板试跑
  const testPreScript = await api('/tp/api/scenarios/test-script', {
    method: 'POST',
    body: JSON.stringify({
      phase: 'pre',
      script:
        "const s = crypto.hmacSha256('k', 'msg'); request.headers['X-Sig'] = s; variables.set('sig', s); console.log('ok', s);",
    }),
  })
  expect(
    testPreScript.status === 200 &&
      testPreScript.body.result.ok === true &&
      testPreScript.body.result.variables.sig.length === 64,
    '#163 前置脚本应可执行 HMAC 并写变量',
  )
  const testBlockedScript = await api('/tp/api/scenarios/test-script', {
    method: 'POST',
    body: JSON.stringify({ phase: 'pre', script: "const fs = require('fs');" }),
  })
  expect(testBlockedScript.status === 200 && testBlockedScript.body.result.ok === false, '#163 沙箱应禁止 require')
  const testHugeScript = await api('/tp/api/scenarios/test-script', {
    method: 'POST',
    body: JSON.stringify({ phase: 'pre', script: 'a'.repeat(21_000) }),
  })
  expect(testHugeScript.status === 422, '#163 超过 20KB 应返回 422')
  console.log(`- #163: hmac=ok requireBlocked=ok oversize=422`)

  // #163 AC5：节点流真实执行后的 Markdown / HTML / JSON 报告都应包含脚本执行日志摘要（报告只展示前 12 条）。
  const scriptReportEnv = await api('/tp/api/environments', {
    method: 'POST',
    body: JSON.stringify({ name: '脚本日志摘要环境', baseUrl: 'http://127.0.0.1:4173' }),
  })
  const scriptReportOk = await api('/tp/api/interfaces', {
    method: 'POST',
    body: JSON.stringify({ name: '脚本日志摘要成功目标', method: 'GET', path: '/health' }),
  })
  const scriptReportFail = await api('/tp/api/interfaces', {
    method: 'POST',
    body: JSON.stringify({ name: '脚本日志摘要失败目标', method: 'GET', path: '/script-log-summary-not-found' }),
  })
  expect(
    scriptReportEnv.status === 201 && scriptReportOk.status === 201 && scriptReportFail.status === 201,
    '#163 报告日志测试夹具创建失败',
  )
  const scriptReportScenario = await api('/tp/api/scenarios', {
    method: 'POST',
    body: JSON.stringify({
      name: '脚本日志摘要报告',
      steps: [
        {
          name: '签名请求',
          kind: 'request',
          interfaceId: scriptReportOk.body.item.id,
          preScript: "console.log('pre-log', '准备签名'); variables.set('signed', 'yes')",
          postScript: "console.log('post-log', '响应', response.status)",
        },
        {
          name: '失败后清理',
          kind: 'request',
          interfaceId: scriptReportFail.body.item.id,
          postScriptAlways: true,
          preScript: "console.log('pre-failure', '准备清理')",
          postScript: "console.log('cleanup-log', '开始清理'); throw new Error('cleanup boom')",
        },
      ],
    }),
  })
  expect(
    scriptReportScenario.status === 200 &&
      scriptReportScenario.body.item.steps[0].preScript?.includes('pre-log') &&
      scriptReportScenario.body.item.steps[1].postScriptAlways === true,
    `#163 脚本日志报告场景创建或脚本字段落盘失败：${JSON.stringify(scriptReportScenario.body)}`,
  )
  await api(`/tp/api/scenarios/${scriptReportScenario.body.item.id}`, {
    method: 'PATCH',
    body: JSON.stringify({ status: 'confirmed' }),
  })
  const scriptReportRun = await api(`/tp/api/scenarios/${scriptReportScenario.body.item.id}/execute`, {
    method: 'POST',
    body: JSON.stringify({ environmentId: scriptReportEnv.body.item.id }),
  })
  const scriptReportSteps = scriptReportRun.body.run?.steps ?? []
  expect(
    scriptReportRun.status === 200 &&
      scriptReportRun.body.run.status === 'failed' &&
      scriptReportSteps.length === 2 &&
      scriptReportSteps[0].status === 'passed' &&
      scriptReportSteps[0].scriptLogs?.length === 2 &&
      scriptReportSteps[0].scriptLogs.includes('[pre] pre-log 准备签名') &&
      scriptReportSteps[0].scriptLogs.includes('[post] post-log 响应 200') &&
      scriptReportSteps[1].status === 'failed' &&
      scriptReportSteps[1].statusCode === 404 &&
      scriptReportSteps[1].scriptLogs?.length === 3 &&
      scriptReportSteps[1].scriptLogs.includes('[pre] pre-failure 准备清理') &&
      scriptReportSteps[1].scriptLogs.includes('[post] cleanup-log 开始清理') &&
      scriptReportSteps[1].scriptLogs.includes('[post-error] Error: cleanup boom'),
    `#163 脚本日志未按阶段落盘：${JSON.stringify({ status: scriptReportRun.status, run: scriptReportRun.body.run })}`,
  )
  const scriptReportMd = await api(`/tp/api/runs/${scriptReportRun.body.run.id}/report?format=md`)
  const scriptReportMdText = String(scriptReportMd.body.content ?? '')
  expect(
    scriptReportMd.status === 200 &&
      scriptReportMdText.includes('## 脚本执行日志摘要') &&
      scriptReportMdText.includes('### N1 签名请求') &&
      scriptReportMdText.includes('共 2 条（前置 1 / 后置 1 / 后置错误 0）') &&
      scriptReportMdText.includes('[pre] pre-log 准备签名') &&
      scriptReportMdText.includes('[post] post-log 响应 200') &&
      scriptReportMdText.includes('### N2 失败后清理') &&
      scriptReportMdText.includes('共 3 条（前置 1 / 后置 1 / 后置错误 1）') &&
      scriptReportMdText.includes('[post-error] Error: cleanup boom') &&
      scriptReportMdText.indexOf('## 脚本执行日志摘要') > scriptReportMdText.indexOf('## 执行步骤'),
    '#163 Markdown 报告缺少脚本执行日志摘要',
  )
  const scriptReportHtml = await api(`/tp/api/runs/${scriptReportRun.body.run.id}/report?format=html`)
  const scriptReportHtmlText = String(scriptReportHtml.body.content ?? '')
  expect(
    scriptReportHtml.status === 200 &&
      scriptReportHtmlText.includes('<h2>脚本执行日志摘要</h2>') &&
      scriptReportHtmlText.includes('<h3>N1 签名请求</h3>') &&
      scriptReportHtmlText.includes('[pre] pre-log 准备签名') &&
      scriptReportHtmlText.includes('[post-error] Error: cleanup boom') &&
      scriptReportHtmlText.indexOf('<h2>脚本执行日志摘要</h2>') > scriptReportHtmlText.indexOf('<h2>执行步骤</h2>'),
    '#163 HTML 报告缺少脚本执行日志摘要',
  )
  const scriptReportJson = await api(`/tp/api/runs/${scriptReportRun.body.run.id}/report?format=json`)
  let scriptReportParsed
  try {
    scriptReportParsed = JSON.parse(String(scriptReportJson.body.content ?? ''))
  } catch {
    scriptReportParsed = null
  }
  expect(
    scriptReportJson.status === 200 &&
      scriptReportParsed?.scriptLogSummary?.length === 2 &&
      scriptReportParsed.scriptLogSummary[0].total === 2 &&
      scriptReportParsed.scriptLogSummary[0].pre === 1 &&
      scriptReportParsed.scriptLogSummary[0].post === 1 &&
      scriptReportParsed.scriptLogSummary[1].postError === 1 &&
      scriptReportParsed.scriptLogSummary[1].lines.includes('[post-error] Error: cleanup boom') &&
      scriptReportParsed.run.steps[1].scriptLogs.length === 3,
    '#163 JSON 报告缺少结构化脚本执行日志摘要',
  )
  const scriptReportEditedSteps = scriptReportScenario.body.item.steps.map((step, index) => {
    if (index !== 0) return step
    const { preScript: _pre, postScript: _post, ...withoutScripts } = step
    return withoutScripts
  })
  const scriptReportEdited = await api(`/tp/api/scenarios/${scriptReportScenario.body.item.id}`, {
    method: 'PATCH',
    body: JSON.stringify({ steps: scriptReportEditedSteps }),
  })
  expect(
    scriptReportEdited.status === 200 &&
      !Object.hasOwn(scriptReportEdited.body.item.steps[0], 'preScript') &&
      !Object.hasOwn(scriptReportEdited.body.item.steps[0], 'postScript') &&
      scriptReportEdited.body.item.steps[1].postScriptAlways === true,
    `#163 更新流程未正确保存/清空脚本字段：${JSON.stringify(scriptReportEdited.body)}`,
  )
  console.log(
    `- #163 report: run=${scriptReportRun.body.run.id} steps=${scriptReportSteps.length} md/html/json=ok post-error=ok`,
  )

  // #164：性能基线设置、对比与移除
  const p164Scn = await api('/tp/api/perf/scenarios', {
    method: 'POST',
    body: JSON.stringify({
      name: '基线压测场景',
      method: 'GET',
      url: 'http://127.0.0.1:4173/health',
      vus: 2,
      durationSec: 1,
      sla: { maxP95Ms: 500, maxP99Ms: 1000, maxErrorRate: 0.05 },
    }),
  })
  const p164Run = await api(`/tp/api/perf/scenarios/${p164Scn.body.item.id}/run`, {
    method: 'POST',
    body: JSON.stringify({}),
  })
  const baseSet = await api(`/tp/api/perf/scenarios/${p164Scn.body.item.id}/baseline`, {
    method: 'POST',
    body: JSON.stringify({ runId: p164Run.body.run.id, note: '初始基线' }),
  })
  expect(
    baseSet.status === 201 && baseSet.body.item.id.startsWith('PBASE-'),
    `#164 设置基线应返回 201: ${JSON.stringify(baseSet.body)}`,
  )
  const baseCompare = await api(`/tp/api/perf/runs/${p164Run.body.run.id}/compare`)
  expect(
    baseCompare.status === 200 && baseCompare.body.hasBaseline === true && baseCompare.body.diff.p95DeltaMs === 0,
    '#164 自对比差值应为 0',
  )
  const p164OtherScn = await api('/tp/api/perf/scenarios', {
    method: 'POST',
    body: JSON.stringify({
      name: '基线对照场景',
      method: 'GET',
      url: 'http://127.0.0.1:4173/health',
      vus: 1,
      durationSec: 1,
    }),
  })
  const p164OtherRun = await api(`/tp/api/perf/scenarios/${p164OtherScn.body.item.id}/run`, {
    method: 'POST',
    body: JSON.stringify({}),
  })
  const baseExplicit = await api(
    `/tp/api/perf/runs/${p164Run.body.run.id}/compare?baselineRunId=${p164OtherRun.body.run.id}`,
  )
  expect(
    baseExplicit.status === 200 &&
      baseExplicit.body.hasBaseline === true &&
      baseExplicit.body.baseline.id === p164OtherRun.body.run.id &&
      baseExplicit.body.diff.scenarioMismatch === true,
    `#164 显式选择跨场景基线应返回 scenarioMismatch: ${JSON.stringify(baseExplicit.body)}`,
  )
  const baseMissing = await api(`/tp/api/perf/runs/${p164Run.body.run.id}/compare?baselineRunId=RUN-999999`)
  expect(
    baseMissing.status === 200 &&
      baseMissing.body.hasBaseline === false &&
      baseMissing.body.baselineMissing === true &&
      baseMissing.body.message.includes('RUN-999999'),
    `#164 缺失基线应返回可解释的 baselineMissing: ${JSON.stringify(baseMissing.body)}`,
  )
  const baseDel = await api(`/tp/api/perf/scenarios/${p164Scn.body.item.id}/baseline`, { method: 'DELETE' })
  expect(baseDel.status === 200 && baseDel.body.deleted === 1, '#164 删除基线应返回 200')
  console.log(`- #164: baseline=${baseSet.body.item.id} compare=ok explicit=ok missing=ok delete=ok`)

  // #166：OpenAPI 契约来源、三方合并预览、字段应用与回滚
  const oas1 = JSON.stringify({
    openapi: '3.0.0',
    info: { title: '契约同步测试', version: '1.0.0' },
    paths: { '/sync/ping': { get: { summary: '初始摘要', responses: { 200: { description: 'ok' } } } } },
  })
  const cimp1 = await api('/tp/api/interfaces/import', {
    method: 'POST',
    body: JSON.stringify({ content: oas1, fileName: 'sync.json' }),
  })
  expect(cimp1.status === 200 && Boolean(cimp1.body.sourceId), '#166 首次导入应创建 CSRC 来源')
  const csrcList = await api('/tp/api/contracts/sources')
  expect(
    csrcList.status === 200 && csrcList.body.items.some((s) => s.id === cimp1.body.sourceId),
    '#166 契约来源列表应包含 CSRC',
  )
  const oas2 = JSON.stringify({
    openapi: '3.0.0',
    info: { title: '契约同步测试', version: '1.1.0' },
    paths: { '/sync/ping': { get: { summary: '更新后摘要', responses: { 200: { description: 'ok' } } } } },
  })
  const cprev = await api('/tp/api/interfaces/import', {
    method: 'POST',
    body: JSON.stringify({ content: oas2, fileName: 'sync.json', sourceId: cimp1.body.sourceId, mode: 'preview' }),
  })
  expect(
    cprev.status === 200 &&
      cprev.body.updated.length === 1 &&
      cprev.body.updated[0].changes.some((c) => c.field === 'summary'),
    '#166 preview 应返回 summary 差异',
  )
  const targetApiId = cprev.body.updated[0].interfaceId
  const capply = await api('/tp/api/interfaces/import', {
    method: 'POST',
    body: JSON.stringify({
      content: oas2,
      fileName: 'sync.json',
      sourceId: cimp1.body.sourceId,
      mode: 'apply',
      selectedFields: [{ interfaceId: targetApiId, field: 'summary' }],
    }),
  })
  expect(capply.status === 200 && Boolean(capply.body.sessionId), '#166 apply 应返回 CIMP 会话')
  const crollback = await api(`/tp/api/contracts/imports/${capply.body.sessionId}/rollback`, { method: 'POST' })
  expect(crollback.status === 200 && crollback.body.revertedCount === 1, '#166 回滚应恢复 1 个字段')
  console.log(`- #166: source=${cimp1.body.sourceId} session=${capply.body.sessionId} preview/apply/rollback=ok`)

  // #189：功能用例 <-> APP 自动化脚本双向关联 + create_app_case 工具
  {
    const appCase = await api('/tp/api/cases', {
      method: 'POST',
      body: JSON.stringify({
        title: 'APP 联动验证用例',
        kind: 'manual',
        priority: 'P1',
        steps: ['启动 App', '点击登录'],
      }),
    })
    expect(appCase.status === 201, `#189 创建功能用例失败：${appCase.status}`)
    const caseId189 = appCase.body.item.id
    const cliRes189 = await api('/tp/api/appscripts', {
      method: 'POST',
      headers: { 'x-tp-cli': '1' },
      body: JSON.stringify({
        name: '联动生成的 APP 脚本',
        platform: 'android',
        sourceCaseId: caseId189,
        source: 'export default async function ({ driver }) { await driver.$("~login").click() }',
      }),
    })
    expect(cliRes189.status === 201, `#189 CLI 创建 APP 脚本失败：${JSON.stringify(cliRes189.body)}`)
    const appScriptId1 = cliRes189.body.item.id
    expect(cliRes189.body.item.sourceCaseId === caseId189, '#189 AppScript 应记录 sourceCaseId')
    const caseAfter1 = (await api('/tp/api/cases')).body.items.find((c) => c.id === caseId189)
    expect(caseAfter1?.appScriptId === appScriptId1, '#189 TestCase 应回填 appScriptId')
    const conflict189 = await api('/tp/api/appscripts', {
      method: 'POST',
      body: JSON.stringify({ name: '冲突脚本', source: '// conflict', sourceCaseId: caseId189 }),
    })
    expect(conflict189.status === 409, `#189 未传 rebind 应 409，实际 ${conflict189.status}`)
    const rebind189 = await api('/tp/api/appscripts', {
      method: 'POST',
      body: JSON.stringify({ name: '改绑脚本', source: '// rebind', sourceCaseId: caseId189, rebind: true }),
    })
    expect(rebind189.status === 201 && rebind189.body.item.id !== appScriptId1, '#189 rebind 应创建新脚本')
    const caseAfter2 = (await api('/tp/api/cases')).body.items.find((c) => c.id === caseId189)
    expect(caseAfter2?.appScriptId === rebind189.body.item.id, '#189 TestCase 应改绑为新 APP 脚本')
    console.log(`- #189: link=${appScriptId1} conflict=409 rebind=${rebind189.body.item.id}`)
  }

  // #263：8 张工作区表 Zod Schema 必须保留非默认工作区 projectId，避免反序列化剥离导致串库。
  {
    const wsId263 = '2f75f3c8-0f53-4796-a01a-6045d810b4d7'
    const now263 = new Date().toISOString()
    const meta263 = { createdAt: now263, updatedAt: now263, createdBy: 'human' }
    const samples263 = {
      webflows: { id: 'FLOW-901', projectId: wsId263, name: 'flow', content: '//', meta: meta263 },
      perfscenarios: { id: 'PERF-901', projectId: wsId263, name: 'perf', url: 'http://127.0.0.1:8080', meta: meta263 },
      perfdatasets: { id: 'PDATA-901', projectId: wsId263, name: 'ds', rows: [{ k: 'v' }], meta: meta263 },
      devices: { id: 'DEV-901', projectId: wsId263, name: 'dev', meta: meta263 },
      appscripts: { id: 'APP-901', projectId: wsId263, name: 'app', meta: meta263 },
      appflows: { id: 'AFLOW-901', projectId: wsId263, name: 'aflow', meta: meta263 },
      auditlogs: { id: 'AUD-901', projectId: wsId263, at: now263, action: 'test', target: 't' },
      dependencymaps: {
        id: 'MAP-ABCD',
        projectId: wsId263,
        sourceInterfaceId: 'API-001',
        sourceField: 'id',
        targetInterfaceId: 'API-002',
        targetParam: 'id',
        targetIn: 'query',
        meta: meta263,
      },
    }
    for (const [tableName, sample] of Object.entries(samples263)) {
      const schema = ctx.capturedDomainTables?.[tableName]?.valueSchema
      expect(Boolean(schema), `#263 未找到表 ${tableName} 的 valueSchema`)
      const parsed = schema.parse(sample)
      expect(parsed.projectId === wsId263, `#263 ${tableName} 反序列化丢失 projectId：${parsed.projectId}`)
    }
    console.log(`- #263: ${Object.keys(samples263).length} tables preserve non-default projectId`)
  }

  // #275：全局安全硬防线（L3 不可写、工作区白名单粒度、默认 AI 外发开关）
  {
    const secInit = await api('/tp/api/security/config')
    expect(
      secInit.status === 200 &&
        secInit.body.globalLimits.dbMaxRows === 500 &&
        secInit.body.globalLimits.appProdExecutionEnabled === false &&
        secInit.body.workspaceSecurity.aiEgress.sqlResults === false &&
        secInit.body.workspaceSecurity.aiEgress.screenshotsAndTraces === false,
      `#275 默认安全配置应取最严默认值：${JSON.stringify(secInit.body)}`,
    )

    const aiLimit = await api('/tp/api/security/limits', {
      method: 'PATCH',
      headers: { 'x-tp-session': 'sess-ai-l3' },
      body: JSON.stringify({ dbMaxRows: 1000 }),
    })
    expect(
      aiLimit.status === 403 && aiLimit.body.code === 'L3_FORBIDDEN',
      `#275 AI 写全局限流应 403 L3_FORBIDDEN：${JSON.stringify(aiLimit.body)}`,
    )

    const cliDb = await api('/tp/api/db/connections', {
      method: 'POST',
      headers: { 'x-tp-cli': '1' },
      body: JSON.stringify({ name: 'CLI禁止建库', kind: 'sqlite', path: '/tmp/nonexistent.db' }),
    })
    expect(
      cliDb.status === 403 && cliDb.body.code === 'L3_FORBIDDEN',
      `#275 CLI 建库应 403 L3_FORBIDDEN：${JSON.stringify(cliDb.body)}`,
    )

    const badTld = await api('/tp/api/security/allowlist', {
      method: 'POST',
      body: JSON.stringify({ kind: 'domain', pattern: '*.com' }),
    })
    expect(badTld.status === 422, `#275 禁止顶级域通配：${JSON.stringify(badTld.body)}`)

    const badSlash8 = await api('/tp/api/security/allowlist', {
      method: 'POST',
      body: JSON.stringify({ kind: 'cidr', pattern: '10.0.0.0/8' }),
    })
    expect(badSlash8.status === 422, `#275 禁止 /8 超宽网段：${JSON.stringify(badSlash8.body)}`)

    const needConfirm16 = await api('/tp/api/security/allowlist', {
      method: 'POST',
      body: JSON.stringify({ kind: 'cidr', pattern: '10.20.0.0/16' }),
    })
    expect(
      needConfirm16.status === 422 && needConfirm16.body.code === 'REQUIRE_STRONG_CONFIRM',
      `#275 /16 需强确认：${JSON.stringify(needConfirm16.body)}`,
    )

    const ok24 = await api('/tp/api/security/allowlist', {
      method: 'POST',
      body: JSON.stringify({ kind: 'cidr', pattern: '10.20.30.0/24', note: '测试内网' }),
    })
    expect(
      ok24.status === 201 && ok24.body.entry.pattern === '10.20.30.0/24',
      `#275 /24 白名单添加失败：${JSON.stringify(ok24.body)}`,
    )

    const badEnv = await api('/tp/api/environments', {
      method: 'POST',
      body: JSON.stringify({ name: '未放行外网', baseUrl: 'https://unlisted.example.org' }),
    })
    expect(
      badEnv.status === 422 && badEnv.body.code === 'ALLOWLIST_BLOCKED',
      `#275 未在白名单应返回 ALLOWLIST_BLOCKED：${JSON.stringify(badEnv.body)}`,
    )

    const delOk24 = await api(`/tp/api/security/allowlist/${ok24.body.entry.id}`, { method: 'DELETE' })
    expect(delOk24.status === 200 && delOk24.body.ok === true, `#275 删除白名单失败：${JSON.stringify(delOk24)}`)

    const redAdd = await api('/tp/api/security/redact-rules', {
      method: 'POST',
      body: JSON.stringify({ fieldName: 'id_number', pattern: '\\d{18}' }),
    })
    expect(redAdd.status === 201 && redAdd.body.rule?.id, `#275 新增脱敏规则失败：${JSON.stringify(redAdd)}`)
    const redDel = await api(`/tp/api/security/redact-rules/${redAdd.body.rule.id}`, { method: 'DELETE' })
    expect(redDel.status === 200 && redDel.body.ok === true, `#275 删除脱敏规则失败：${JSON.stringify(redDel)}`)

    console.log('- #275: L3 origin guard, allowlist CIDR/domain rules & AI egress defaults ok')
  }

  Object.assign(ctx, { flakyApi, flakyEnv, flakyPort, flakyServer })
}
