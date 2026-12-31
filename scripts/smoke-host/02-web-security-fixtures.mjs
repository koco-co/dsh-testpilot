/** smoke-host 子模块：02-web-security-fixtures.mjs（从 scripts/smoke-host.mjs 拆分，保持断言顺序与隔离不变）。 */
import { cronNext } from '../../dist/host/index.js'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

export async function runWebSecurityAndFixtures(ctx) {
  const {
    PNG_BYTES,
    again,
    api,
    artifactsDir,
    base,
    cliJson,
    credentials,
    expect,
    mediaBase,
    packageVersion,
    pollRun,
    presetRoster,
    scenario,
    token,
    webSpawns,
  } = ctx

  /* ---------- M3：Web 自动化（fake runner 子进程） ---------- */
  const ws = await api('/tp/api/webscripts', {
    method: 'POST',
    body: JSON.stringify({
      name: '靶场冒烟',
      description: '打开靶场首页并检查标题',
      source:
        "export default async function ({ page, baseUrl, step, assert }) {\n  await step('打开首页', async () => { await page.goto(baseUrl + '/health') })\n  await step('检查标题', async () => { assert((await page.content()).includes('MuSen')) })\n}\n",
    }),
  })
  expect(ws.status === 201 && ws.body.item.id === 'WEB-001', `Web 脚本创建失败：${JSON.stringify(ws.body)}`)
  const wsList = await api('/tp/api/webscripts')
  expect(wsList.body.items.length === 1, 'Web 脚本列表应 1 条')
  const wsPatched = await api('/tp/api/webscripts/WEB-001', {
    method: 'PATCH',
    body: JSON.stringify({ headless: true }),
  })
  expect(wsPatched.status === 200 && wsPatched.body.item.headless === true, 'Web 脚本 PATCH 失败')
  const webNonLoopback = await api('/tp/api/webscripts/WEB-001/execute', {
    method: 'POST',
    body: JSON.stringify({ baseUrl: 'http://example.com' }),
  })
  expect(webNonLoopback.status === 422, `Web 非回环执行应 422，实际 ${webNonLoopback.status}`)
  const webRun = await api('/tp/api/webscripts/WEB-001/execute', {
    method: 'POST',
    body: JSON.stringify({ baseUrl: 'http://127.0.0.1:4173' }),
  })
  expect(
    webRun.status === 200 &&
      webRun.body.run.kind === 'web' &&
      webRun.body.run.status === 'passed' &&
      webRun.body.run.steps.length === 2 &&
      webRun.body.run.artifacts.length === 2 &&
      webRun.body.result.browser === 'fake-chrome/1.0',
    `Web 执行失败：${JSON.stringify(webRun.body)}`,
  )
  expect(
    webSpawns.length === 1 && webSpawns[0].argv.length === 4,
    `runner 未按预期 spawn：${JSON.stringify(webSpawns)}`,
  )
  const webRunId = webRun.body.run.id
  const webAudit = webRun.body.run.webAudit
  expect(
    webAudit &&
      webAudit.scriptId === 'WEB-001' &&
      webAudit.scriptName === '靶场冒烟' &&
      webAudit.scriptCreator === 'human' &&
      webAudit.permissionMode === 'vm-isolated' &&
      webAudit.networkAccessed === true,
    `同步 Web 运行应落盘完整沙箱审计：${JSON.stringify(webAudit)}`,
  )
  const webAuditLogs = await api('/tp/api/audit-logs?q=web.execute')
  const webStartAudit = webAuditLogs.body.items.find(
    (item) => item.action === 'web.execute.start' && item.target === 'WEB-001',
  )
  const webFinishAudit = webAuditLogs.body.items.find(
    (item) => item.action === 'web.execute' && item.target === 'WEB-001',
  )
  expect(
    webStartAudit &&
      webStartAudit.detail.includes('脚本来源=WEB-001 靶场冒烟（人工创建）') &&
      webStartAudit.detail.includes('权限模式=vm-isolated') &&
      webStartAudit.detail.includes(`运行=${webRunId}`) &&
      webStartAudit.detail.includes('网络访问=待执行') &&
      webFinishAudit &&
      webFinishAudit.detail.includes(`运行=${webRunId}`) &&
      webFinishAudit.detail.includes('网络访问=是') &&
      webFinishAudit.detail.includes('状态=passed'),
    `Web 执行前后审计缺失：${JSON.stringify({ start: webStartAudit, finish: webFinishAudit })}`,
  )
  const wsAfter = await api('/tp/api/webscripts/WEB-001')
  expect(wsAfter.body.item.lastRunId === webRunId, 'lastRunId 未回填')
  const artifactPng = await fetch(
    `${base}/tp/api/artifacts/${webRunId}/screenshots/final.png?token=${encodeURIComponent(token)}`,
  )
  expect(
    artifactPng.status === 200 && artifactPng.headers.get('content-type') === 'image/png',
    `证据图片读取失败：${artifactPng.status}`,
  )
  const artifactTraversal = await fetch(
    `${base}/tp/api/artifacts/${webRunId}/..%2F..%2F..%2Fetc%2Fpasswd?token=${encodeURIComponent(token)}`,
  )
  expect(artifactTraversal.status >= 400, `路径穿越应被拒绝，实际 ${artifactTraversal.status}`)

  // Web 失败运行可派生 Web 语义的缺陷（步骤名 / 失败原因，而不是 HTTP 状态码）。
  const wsFail = await api('/tp/api/webscripts', {
    method: 'POST',
    body: JSON.stringify({
      name: '失败脚本',
      description: '用于验证失败运行派生缺陷',
      source:
        "export default async function ({ step, assert }) {\n  await step('打开首页', async () => {})\n  await step('检查标题', async () => { assert(false, '标题应含 FAIL_STEP') })\n}\n",
    }),
  })
  expect(wsFail.status === 201 && wsFail.body.item.id === 'WEB-002', `失败脚本创建失败：${JSON.stringify(wsFail.body)}`)
  const webFailRun = await api('/tp/api/webscripts/WEB-002/execute', {
    method: 'POST',
    body: JSON.stringify({ baseUrl: 'http://127.0.0.1:4173' }),
  })
  expect(
    webFailRun.status === 200 && webFailRun.body.run.status === 'failed',
    `失败 Web 执行未失败：${JSON.stringify(webFailRun.body)}`,
  )
  expect(
    webFailRun.body.run.webAudit?.networkAccessed === false,
    `未联网的失败运行应记录 networkAccessed=false：${JSON.stringify(webFailRun.body.run.webAudit)}`,
  )
  const webDefect = await api('/tp/api/defects', {
    method: 'POST',
    body: JSON.stringify({ runId: webFailRun.body.run.id }),
  })
  expect(webDefect.status === 201, `Web 运行派生缺陷失败：${JSON.stringify(webDefect.body)}`)
  const webDefectItem = webDefect.body.item
  expect(
    webDefectItem.title.includes('Web 用例') && webDefectItem.title.includes('检查标题'),
    `Web 缺陷标题应包含脚本与失败步骤：${webDefectItem.title}`,
  )
  expect(webDefectItem.expected === '步骤「检查标题」执行通过', `Web 缺陷预期错误：${webDefectItem.expected}`)
  expect(webDefectItem.actual.includes('标题应含 FAIL_STEP'), `Web 缺陷实际错误：${webDefectItem.actual}`)
  expect(
    webDefectItem.steps.some((step) => step.includes('步骤2「检查标题」')),
    `Web 缺陷复现步骤应包含失败步骤：${JSON.stringify(webDefectItem.steps)}`,
  )

  const webAsync = await api('/tp/api/webscripts/WEB-001/execute?async=1', {
    method: 'POST',
    body: JSON.stringify({ baseUrl: 'http://127.0.0.1:4173' }),
  })
  expect(
    webAsync.status === 202 && webAsync.body.run.status === 'queued',
    `异步 Web 执行应 202 queued：${JSON.stringify(webAsync.body)}`,
  )
  const webAsyncDone = await pollRun(webAsync.body.run.id)
  expect(
    webAsyncDone.status === 'passed' &&
      webAsyncDone.artifacts.length === 2 &&
      webAsyncDone.webAudit?.networkAccessed === true &&
      webAsyncDone.webAudit?.permissionMode === 'vm-isolated',
    `异步 Web 执行未通过：${JSON.stringify(webAsyncDone)}`,
  )

  /* ---------- F10：环境密钥、运行记录脱敏、并发上限 ---------- */
  const secretEnv = await api('/tp/api/environments', {
    method: 'POST',
    body: JSON.stringify({
      name: '密钥环境',
      baseUrl: 'http://127.0.0.1:4173',
      variables: [
        { key: 'username', value: 'demo', secret: false },
        { key: 'secretToken', value: 'sekret-123', secret: true },
      ],
    }),
  })
  expect(
    secretEnv.status === 201 && secretEnv.body.item.id === 'ENV-002',
    `带密钥环境创建失败：${JSON.stringify(secretEnv.body)}`,
  )
  const secretVar = secretEnv.body.item.variables.find((item) => item.key === 'secretToken')
  expect(
    secretVar && secretVar.value === '' && JSON.stringify(secretEnv.body.item).includes('sekret-123') === false,
    `密钥明文不应返回：${JSON.stringify(secretEnv.body.item)}`,
  )
  const maskedList = await api('/tp/api/environments')
  const maskedVar = maskedList.body.items
    .find((item) => item.id === 'ENV-002')
    .variables.find((item) => item.key === 'secretToken')
  expect(
    maskedVar.value === '' &&
      maskedVar.masked === '已配置' &&
      JSON.stringify(maskedList.body).includes('sekret-123') === false,
    `密钥变量只应回传「已配置」事实、不得含任何凭据字符：${JSON.stringify(maskedVar)}`,
  )
  expect(credentials.get('TESTPILOT_ENV_002_SECRETTOKEN') === 'sekret-123', '密钥未写入 DSH 凭证')

  // 局部 PATCH 环境（不传 variables）不得清空已有变量与 DSH 凭证
  const partialEnvPatch = await api('/tp/api/environments/ENV-002', {
    method: 'PATCH',
    body: JSON.stringify({ authConfig: { type: 'api_key', headerName: 'X-Api-Key', tokenRef: 'secretToken' } }),
  })
  expect(
    partialEnvPatch.status === 200 &&
      partialEnvPatch.body.item.variables.length === 2 &&
      credentials.get('TESTPILOT_ENV_002_SECRETTOKEN') === 'sekret-123',
    `局部 PATCH 环境不应清空变量与密钥：${JSON.stringify(partialEnvPatch.body)}`,
  )
  await api('/tp/api/environments/ENV-002', {
    method: 'PATCH',
    body: JSON.stringify({ authConfig: { type: 'none' } }),
  })
  const secretWebRun = await api('/tp/api/webscripts/WEB-001/execute', {
    method: 'POST',
    body: JSON.stringify({ environmentId: 'ENV-002' }),
  })
  const secretWebSnapshot = webSpawns[webSpawns.length - 1]?.smokeSnapshot
  expect(
    secretWebRun.status === 200 &&
      secretWebRun.body.run.status === 'passed' &&
      secretWebRun.body.run.webAudit?.networkAccessed === true &&
      secretWebRun.body.run.webAudit?.scriptId === 'WEB-001',
    `带密钥环境 Web 执行失败：${JSON.stringify(secretWebRun.body)}`,
  )
  expect(
    secretWebSnapshot &&
      secretWebSnapshot.jobMode === 0o600 &&
      secretWebSnapshot.jobDirMode === 0o700 &&
      secretWebSnapshot.varsEncMode === 0o600 &&
      !secretWebSnapshot.jobText.includes('sekret-123') &&
      !secretWebSnapshot.varsEncText.includes('sekret-123') &&
      !webSpawns[webSpawns.length - 1].argv.join(' ').includes('sekret-123'),
    `Web 密钥不得明文落入 job/argv：${JSON.stringify(secretWebSnapshot && { ...secretWebSnapshot, jobText: undefined, varsEncText: undefined })}`,
  )
  expect(!existsSync(secretWebSnapshot.jobDir), 'Web 运行结束后应清理临时 job 目录')

  const duplicateEnv = await api('/tp/api/environments', {
    method: 'POST',
    body: JSON.stringify({ name: '密钥环境', baseUrl: 'http://127.0.0.1:4173' }),
  })
  expect(
    duplicateEnv.status === 422 && String(duplicateEnv.body.error).includes('同名'),
    `重名环境应 422：${JSON.stringify(duplicateEnv.body)}`,
  )
  const duplicateRenameEnv = await api('/tp/api/environments/ENV-002', {
    method: 'PATCH',
    body: JSON.stringify({ name: '本地冒烟' }),
  })
  expect(
    duplicateRenameEnv.status === 422 && String(duplicateRenameEnv.body.error).includes('同名'),
    `重命名冲突应 422：${JSON.stringify(duplicateRenameEnv.body)}`,
  )

  const secretRun = await api('/tp/api/execute', {
    method: 'POST',
    body: JSON.stringify({
      environmentId: 'ENV-002',
      url: 'http://127.0.0.1:4173/health',
      headers: { token: '{{secretToken}}' },
      assertions: [{ type: 'status', expected: 200 }],
    }),
  })
  expect(
    secretRun.status === 200 &&
      secretRun.body.run.status === 'passed' &&
      secretRun.body.run.request.headers.token === '***' &&
      JSON.stringify(secretRun.body.run).includes('sekret-123') === false,
    `密钥执行/脱敏错误：${JSON.stringify(secretRun.body.run)}`,
  )
  credentials.delete('TESTPILOT_ENV_002_SECRETTOKEN')
  const missingSecret = await api('/tp/api/execute', {
    method: 'POST',
    body: JSON.stringify({ environmentId: 'ENV-002', url: 'http://127.0.0.1:4173/health' }),
  })
  expect(
    missingSecret.status === 422 && String(missingSecret.body.error).includes('密钥未配置'),
    `缺密钥应 422：${JSON.stringify(missingSecret.body)}`,
  )
  credentials.set('TESTPILOT_ENV_002_SECRETTOKEN', 'sekret-123')

  /* ---------- 接口请求体：PATCH 保存、调试执行与节点流请求步骤 ---------- */

  const definedBody = '{"username":"demo","password":"demo123"}'
  const bodyPatch = await api('/tp/api/interfaces/API-007', {
    method: 'PATCH',
    body: JSON.stringify({ body: definedBody }),
  })
  expect(
    bodyPatch.status === 200 && bodyPatch.body.item.body === definedBody,
    `接口请求体保存失败：${JSON.stringify(bodyPatch.body)}`,
  )
  const bodyRead = await api('/tp/api/interfaces/API-007')
  expect(bodyRead.body.item.body === definedBody, '接口请求体未持久化')

  const redactedBody = '{"username":"demo","password":"***"}'
  const bodyRun = await api('/tp/api/execute', {
    method: 'POST',
    body: JSON.stringify({ interfaceId: 'API-007', environmentId: 'ENV-002' }),
  })
  expect(
    bodyRun.body.run.status === 'passed' &&
      bodyRun.body.run.request.body === redactedBody &&
      !JSON.stringify(bodyRun.body.run).includes('demo123') &&
      !JSON.stringify(bodyRun.body.result).includes('demo123') &&
      bodyRun.body.run.response.status === 200 &&
      bodyRun.body.run.response.bodyPreview.includes('"username":"demo"') &&
      bodyRun.body.run.response.bodyPreview.includes('"token":"***"'),
    `调试执行未携带接口请求体或未脱敏：${JSON.stringify(bodyRun.body.run)}`,
  )

  const bodyScenario = await api('/tp/api/scenarios', {
    method: 'POST',
    body: JSON.stringify({
      name: '登录请求体节点流',
      steps: [{ kind: 'request', interfaceId: 'API-007', name: '登录' }],
    }),
  })
  await api(`/tp/api/scenarios/${bodyScenario.body.item.id}`, {
    method: 'PATCH',
    body: JSON.stringify({ status: 'confirmed' }),
  })
  const bodyScenarioRun = await api(`/tp/api/scenarios/${bodyScenario.body.item.id}/execute`, {
    method: 'POST',
    body: JSON.stringify({ environmentId: 'ENV-002' }),
  })
  expect(
    bodyScenarioRun.status === 200 &&
      bodyScenarioRun.body.run.status === 'passed' &&
      Boolean(bodyScenarioRun.body.run.artifactsDir) &&
      bodyScenarioRun.body.run.steps[0].request.body === redactedBody &&
      !JSON.stringify(bodyScenarioRun.body.run).includes('demo123') &&
      bodyScenarioRun.body.run.steps[0].response.status === 200 &&
      bodyScenarioRun.body.run.steps[0].response.bodyPreview.includes('"username":"demo"') &&
      bodyScenarioRun.body.run.steps[0].response.bodyPreview.includes('"token":"***"'),
    `节点流请求步骤未携带接口请求体或未脱敏/未落盘：${JSON.stringify(bodyScenarioRun.body.run)}`,
  )

  const stepBodyOverride = '{"username":"demo","password":"demo123","note":"override"}'
  const overrideScenario = await api('/tp/api/scenarios', {
    method: 'POST',
    body: JSON.stringify({
      name: '登录请求体步骤覆盖',
      steps: [{ kind: 'request', interfaceId: 'API-007', name: '登录', body: stepBodyOverride }],
    }),
  })
  expect(
    overrideScenario.body.item.steps[0].body === stepBodyOverride,
    `节点流步骤请求体未保存：${JSON.stringify(overrideScenario.body.item)}`,
  )
  await api(`/tp/api/scenarios/${overrideScenario.body.item.id}`, {
    method: 'PATCH',
    body: JSON.stringify({ status: 'confirmed' }),
  })
  const overrideScenarioRun = await api(`/tp/api/scenarios/${overrideScenario.body.item.id}/execute`, {
    method: 'POST',
    body: JSON.stringify({ environmentId: 'ENV-002' }),
  })
  expect(
    overrideScenarioRun.status === 200 &&
      overrideScenarioRun.body.run.status === 'passed' &&
      overrideScenarioRun.body.run.steps[0].request.body.includes('"note":"override"') &&
      overrideScenarioRun.body.run.steps[0].request.body.includes('"password":"***"') &&
      !overrideScenarioRun.body.run.steps[0].request.body.includes('demo123'),
    `节点流步骤请求体未覆盖接口定义：${JSON.stringify(overrideScenarioRun.body.run)}`,
  )

  const congestionScenario = await api('/tp/api/scenarios', {
    method: 'POST',
    body: JSON.stringify({ name: '并发占位', steps: [{ nodeId: 'N1', name: '等待', waitMs: 1500, kind: 'wait' }] }),
  })
  expect(congestionScenario.status === 200, `并发场景创建失败：${JSON.stringify(congestionScenario.body)}`)
  await api(`/tp/api/scenarios/${congestionScenario.body.item.id}`, {
    method: 'PATCH',
    body: JSON.stringify({ status: 'confirmed' }),
  })
  const congestionRuns = []
  for (let index = 0; index < 4; index += 1) {
    congestionRuns.push(
      await api(`/tp/api/scenarios/${congestionScenario.body.item.id}/execute?async=1`, {
        method: 'POST',
        body: JSON.stringify({ environmentId: 'ENV-001' }),
      }),
    )
  }
  expect(
    congestionRuns.filter((item) => item.status === 202).length === 3 &&
      congestionRuns[3].status === 429 &&
      String(congestionRuns[3].body.error).includes('并发执行已达上限'),
    `并发上限错误：${JSON.stringify(congestionRuns.map((item) => item.status))}`,
  )
  for (const item of congestionRuns.slice(0, 3)) {
    await api(`/tp/api/runs/${item.body.run.id}/cancel`, { method: 'POST' })
  }
  for (const item of congestionRuns.slice(0, 3)) await pollRun(item.body.run.id)

  // v1.2：测试夹具 / 待澄清事项 / 测试套件 / 执行计划
  const fixture = await api('/tp/api/fixtures', {
    method: 'POST',
    body: JSON.stringify({
      name: '登录前置',
      description: '复用于需要登录的节点流',
      before: '调用 /api/auth/login 获取 token',
      after: '退出登录',
    }),
  })
  expect(fixture.status === 201, `创建测试夹具失败：${JSON.stringify(fixture.body)}`)
  const fixturePatched = await api(`/tp/api/fixtures/${fixture.body.item.id}`, {
    method: 'PATCH',
    body: JSON.stringify({ description: '更新后的说明' }),
  })
  expect(fixturePatched.body.item.description === '更新后的说明', '测试夹具更新失败')
  const fixtureList = await api('/tp/api/fixtures')
  expect(fixtureList.body.total === 1 && fixtureList.body.items[0].id === fixture.body.item.id, '测试夹具列表错误')

  // v1.2.5：测试夹具接入节点流执行
  const fixtureWithSteps = await api(`/tp/api/fixtures/${fixture.body.item.id}`, {
    method: 'PATCH',
    body: JSON.stringify({
      steps: [
        { kind: 'request', interfaceId: 'API-001', name: '检查服务健康' },
        { kind: 'wait', waitMs: 1 },
      ],
    }),
  })
  expect(fixtureWithSteps.body.item.steps.length === 2, `夹具步骤保存失败：${JSON.stringify(fixtureWithSteps.body)}`)
  expect(
    fixtureWithSteps.body.item.steps[0].nodeId === 'N1' && fixtureWithSteps.body.item.steps[1].nodeId === 'N2',
    '夹具步骤编号错误',
  )
  const fixtureScenario = await api('/tp/api/scenarios', {
    method: 'POST',
    body: JSON.stringify({
      name: '夹具 + 节点流冒烟',
      fixtureId: fixture.body.item.id,
      steps: [{ kind: 'request', interfaceId: 'API-001', name: '再次检查健康' }],
    }),
  })
  expect(
    fixtureScenario.status === 200 && fixtureScenario.body.item.fixtureId === fixture.body.item.id,
    `绑定夹具失败：${JSON.stringify(fixtureScenario.body)}`,
  )
  await api(`/tp/api/scenarios/${fixtureScenario.body.item.id}`, {
    method: 'PATCH',
    body: JSON.stringify({ status: 'confirmed' }),
  })
  const fixtureRun = await api(`/tp/api/scenarios/${fixtureScenario.body.item.id}/execute`, {
    method: 'POST',
    body: JSON.stringify({ environmentId: 'ENV-001' }),
  })
  expect(fixtureRun.body.run.status === 'passed', `夹具节点流执行失败：${JSON.stringify(fixtureRun.body)}`)
  expect(
    fixtureRun.body.run.steps.length === 3 &&
      fixtureRun.body.run.steps[0].nodeId === 'P1' &&
      fixtureRun.body.run.steps[0].name.startsWith('夹具·'),
    `夹具步骤未参与执行：${JSON.stringify(fixtureRun.body.run.steps)}`,
  )
  const fixtureMissing = await api('/tp/api/scenarios', {
    method: 'POST',
    body: JSON.stringify({ name: '坏夹具', fixtureId: 'FIX-999', steps: [] }),
  })
  expect(fixtureMissing.status === 422, `不存在的夹具应 422：${JSON.stringify(fixtureMissing.body)}`)

  // v1.17：夹具删除（被节点流引用时保护，未引用可删除）
  const fixtureUnused = await api('/tp/api/fixtures', { method: 'POST', body: JSON.stringify({ name: '待删除夹具' }) })
  const fixtureBlocked = await api(`/tp/api/fixtures/${fixture.body.item.id}`, { method: 'DELETE' })
  expect(
    fixtureBlocked.status === 409 &&
      String(fixtureBlocked.body.error).includes('正被引用') &&
      String(fixtureBlocked.body.error).includes('节点流'),
    `被引用的夹具应 409：${JSON.stringify(fixtureBlocked.body)}`,
  )
  const fixtureDeleted = await api(`/tp/api/fixtures/${fixtureUnused.body.item.id}`, { method: 'DELETE' })
  expect(fixtureDeleted.status === 200, `删除夹具失败：${JSON.stringify(fixtureDeleted.body)}`)
  const fixtureDeletedAgain = await api(`/tp/api/fixtures/${fixtureUnused.body.item.id}`, { method: 'DELETE' })
  expect(fixtureDeletedAgain.status === 404, `重复删除夹具应 404：${JSON.stringify(fixtureDeletedAgain.body)}`)
  const fixtureListAfterDelete = await api('/tp/api/fixtures')
  expect(fixtureListAfterDelete.body.total === 1, '删除后夹具数量错误')

  const clarification = await api('/tp/api/clarifications', {
    method: 'POST',
    body: JSON.stringify({
      moduleId: 'MOD-001',
      title: '密码错误次数上限？',
      detail: '需求未说明锁定策略',
      background: '需求文档未约定连续输错密码后的锁定策略',
      impact: '影响登录模块风控与异常测试用例',
      options: [
        { label: '5次锁定15分钟', description: '兼顾安全与用户体验', recommended: true },
        { label: '3次锁定30分钟', description: '更严格的风控策略' },
      ],
    }),
  })
  expect(
    clarification.status === 201 &&
      clarification.body.item.status === 'open' &&
      clarification.body.item.options?.length === 2 &&
      clarification.body.item.options[0].recommended === true,
    `创建结构化待澄清失败：${JSON.stringify(clarification.body)}`,
  )
  const clarList = await api('/tp/api/clarifications')
  expect(clarList.body.counts.open === 1 && clarList.body.items.length === 1, '待澄清列表错误')
  const clarResolved = await api(`/tp/api/clarifications/${clarification.body.item.id}`, {
    method: 'PATCH',
    body: JSON.stringify({
      status: 'resolved',
      selectedOption: '5次锁定15分钟',
      answer: '按产品确认：连续输错 5 次后锁定 15 分钟',
    }),
  })
  expect(
    clarResolved.body.item.status === 'resolved' &&
      clarResolved.body.item.selectedOption === '5次锁定15分钟' &&
      clarResolved.body.item.answer?.includes('锁定 15 分钟') &&
      typeof clarResolved.body.item.resolvedAt === 'string',
    `待澄清关单与结论保存失败：${JSON.stringify(clarResolved.body)}`,
  )
  // 批量更新与删除待澄清（验证后清理临时条，保持后续计数为 1）
  const clarTemp = await api('/tp/api/clarifications', {
    method: 'POST',
    body: JSON.stringify({ moduleId: 'MOD-001', title: '临时待澄清（用于批量与删除校验）' }),
  })
  expect(clarTemp.status === 201, `创建临时待澄清失败：${JSON.stringify(clarTemp.body)}`)
  const clarBulk = await api('/tp/api/clarifications/bulk', {
    method: 'PATCH',
    body: JSON.stringify({ ids: [clarTemp.body.item.id], status: 'resolved', answer: '批量确认结论' }),
  })
  expect(
    clarBulk.status === 200 && clarBulk.body.count === 1 && clarBulk.body.items[0].status === 'resolved',
    `待澄清批量更新失败：${JSON.stringify(clarBulk.body)}`,
  )
  const clarDel = await api(`/tp/api/clarifications/${clarTemp.body.item.id}`, { method: 'DELETE' })
  expect(
    clarDel.status === 200 && clarDel.body.id === clarTemp.body.item.id,
    `待澄清删除失败：${JSON.stringify(clarDel.body)}`,
  )
  const clarMissingModule = await api('/tp/api/clarifications', {
    method: 'POST',
    body: JSON.stringify({ moduleId: 'MOD-999', title: '不存在的模块' }),
  })
  expect(clarMissingModule.status === 404, `待澄清模块校验错误：${JSON.stringify(clarMissingModule.body)}`)

  await api(`/tp/api/scenarios/${scenario.body.item.id}`, {
    method: 'PATCH',
    body: JSON.stringify({ status: 'confirmed' }),
  })
  const suite = await api('/tp/api/suites', {
    method: 'POST',
    body: JSON.stringify({ name: '冒烟套件', description: '按顺序执行节点流', scenarioIds: [scenario.body.item.id] }),
  })
  expect(
    suite.status === 201 && suite.body.item.scenarioIds.length === 1,
    `创建测试套件失败：${JSON.stringify(suite.body)}`,
  )
  const suiteNoEnv = await api(`/tp/api/suites/${suite.body.item.id}/run`, { method: 'POST', body: JSON.stringify({}) })
  expect(suiteNoEnv.status === 400, `套件缺环境应 400：${JSON.stringify(suiteNoEnv.body)}`)
  const suiteRun = await api(`/tp/api/suites/${suite.body.item.id}/run`, {
    method: 'POST',
    body: JSON.stringify({ environmentId: 'ENV-001' }),
  })
  expect(
    suiteRun.body.results.length === 1 && suiteRun.body.results[0].status === 'passed',
    `套件执行失败：${JSON.stringify(suiteRun.body)}`,
  )

  const plan = await api('/tp/api/plans', {
    method: 'POST',
    body: JSON.stringify({ name: '每日冒烟', suiteId: suite.body.item.id, cron: '0 9 * * 1-5', enabled: false }),
  })
  expect(
    plan.status === 201 && plan.body.item.suiteId === suite.body.item.id,
    `创建执行计划失败：${JSON.stringify(plan.body)}`,
  )
  const planNoEnv = await api(`/tp/api/plans/${plan.body.item.id}/run`, { method: 'POST', body: JSON.stringify({}) })
  expect(planNoEnv.status === 400, '计划缺环境应 400')
  const planRun = await api(`/tp/api/plans/${plan.body.item.id}/run`, {
    method: 'POST',
    body: JSON.stringify({ environmentId: 'ENV-001' }),
  })
  expect(
    planRun.body.results.length === 1 && planRun.body.plan.lastRunId === planRun.body.results[0].runId,
    `计划执行失败：${JSON.stringify(planRun.body)}`,
  )
  const planEnableMissingEnv = await api(`/tp/api/plans/${plan.body.item.id}`, {
    method: 'PATCH',
    body: JSON.stringify({ enabled: true }),
  })
  expect(planEnableMissingEnv.status === 422, `启用缺环境应 422：${JSON.stringify(planEnableMissingEnv.body)}`)
  const planBadCron = await api(`/tp/api/plans/${plan.body.item.id}`, {
    method: 'PATCH',
    body: JSON.stringify({ cron: 'bad cron' }),
  })
  expect(planBadCron.status === 422, `非法 cron 应 422：${JSON.stringify(planBadCron.body)}`)
  await api(`/tp/api/plans/${plan.body.item.id}`, {
    method: 'PATCH',
    body: JSON.stringify({ environmentId: 'ENV-001' }),
  })
  const planAuthIssue = await api('/tp/api/credentials/issue', {
    method: 'POST',
    body: JSON.stringify({ kind: 'l2_plan_auth', action: 'plan_enable', targetId: plan.body.item.id }),
  })
  expect(planAuthIssue.status === 201, `签发计划授权凭证失败：${JSON.stringify(planAuthIssue.body)}`)
  const planEnable = await api(`/tp/api/plans/${plan.body.item.id}`, {
    method: 'PATCH',
    body: JSON.stringify({
      enabled: true,
      environmentId: 'ENV-001',
      authCredentialId: planAuthIssue.body.credential.id,
    }),
  })
  expect(
    planEnable.status === 200 &&
      planEnable.body.item.enabled === true &&
      typeof planEnable.body.item.nextRunAt === 'string',
    `启用计划失败：${JSON.stringify(planEnable.body)}`,
  )
  const planDisable = await api(`/tp/api/plans/${plan.body.item.id}`, {
    method: 'PATCH',
    body: JSON.stringify({ enabled: false }),
  })
  expect(planDisable.body.item.nextRunAt === null, '停用计划后 nextRunAt 应为 null')
  const planList = await api('/tp/api/plans')
  expect(planList.body.items[0].nextRunAt === null, '停用计划不应有 nextRunAt')
  const planDisposable = await api('/tp/api/plans', {
    method: 'POST',
    body: JSON.stringify({
      name: '待删除计划',
      suiteId: suite.body.item.id,
      environmentId: 'ENV-001',
      cron: '0 9 * * 1-5',
      enabled: false,
    }),
  })
  const planDeleted = await api(`/tp/api/plans/${planDisposable.body.item.id}`, { method: 'DELETE' })
  expect(
    planDeleted.status === 200 && planDeleted.body.ok === true,
    `删除计划失败：${JSON.stringify(planDeleted.body)}`,
  )
  const planDeleteAgain = await api(`/tp/api/plans/${planDisposable.body.item.id}`, { method: 'DELETE' })
  expect(planDeleteAgain.status === 404, `重复删除计划应 404：${planDeleteAgain.status}`)
  const planAfterDelete = await api('/tp/api/plans')
  expect(
    !planAfterDelete.body.items.some((entry) => entry.id === planDisposable.body.item.id),
    '删除后计划不应在计划列表中',
  )
  const cronFrom = new Date(2026, 11, 3, 10, 0, 0)
  const cronNextAt = cronNext('0 9 * * 1-5', cronFrom)
  expect(
    cronNextAt.getTime() > cronFrom.getTime() &&
      cronNextAt.getHours() === 9 &&
      cronNextAt.getMinutes() === 0 &&
      cronNextAt.getDay() >= 1 &&
      cronNextAt.getDay() <= 5,
    `cronNext 结果错误：${cronNextAt.toISOString()}`,
  )

  const overviewV12 = await api('/tp/api/overview')
  expect(
    overviewV12.body.counts.fixtures === 1 &&
      overviewV12.body.counts.suites === 1 &&
      overviewV12.body.counts.plans === 1 &&
      overviewV12.body.counts.clarifications === 1,
    `overview 资源计数错误：${JSON.stringify(overviewV12.body.counts)}`,
  )
  // 概览「功能模块进度」表需要每模块的测试点数与待澄清数（视频对齐）。
  const overviewModuleTracked = (overviewV12.body.modules || []).find((item) => item.id === 'MOD-001')
  expect(
    overviewModuleTracked &&
      typeof overviewModuleTracked.testpointCount === 'number' &&
      typeof overviewModuleTracked.openClarificationCount === 'number',
    `overview 模块跟踪字段缺失：${JSON.stringify(overviewV12.body.modules)}`,
  )

  // v1.2.3：Web 测试套件（脚本批量执行）
  const webSuite = await api('/tp/api/suites', {
    method: 'POST',
    body: JSON.stringify({ name: 'Web 冒烟套件', kind: 'web', webScriptIds: ['WEB-001'] }),
  })
  expect(
    webSuite.status === 201 && webSuite.body.item.kind === 'web',
    `创建 Web 套件失败：${JSON.stringify(webSuite.body)}`,
  )
  const webSuiteList = await api('/tp/api/suites?kind=web')
  expect(webSuiteList.body.total === 1, '按 kind=web 过滤套件失败')
  const webSuiteNoEnv = await api(`/tp/api/suites/${webSuite.body.item.id}/run`, {
    method: 'POST',
    body: JSON.stringify({}),
  })
  expect(webSuiteNoEnv.status === 400, 'Web 套件缺环境应 400')
  const webSuiteRun = await api(`/tp/api/suites/${webSuite.body.item.id}/run`, {
    method: 'POST',
    body: JSON.stringify({ environmentId: 'ENV-001' }),
  })
  expect(
    webSuiteRun.body.results.length === 1 &&
      webSuiteRun.body.results[0].scriptId === 'WEB-001' &&
      webSuiteRun.body.results[0].status === 'passed',
    `Web 套件执行失败：${JSON.stringify(webSuiteRun.body)}`,
  )
  const webSuiteEmpty = await api('/tp/api/suites', {
    method: 'POST',
    body: JSON.stringify({ name: '空 Web 套件', kind: 'web' }),
  })
  const webSuiteEmptyRun = await api(`/tp/api/suites/${webSuiteEmpty.body.item.id}/run`, {
    method: 'POST',
    body: JSON.stringify({ environmentId: 'ENV-001' }),
  })
  expect(webSuiteEmptyRun.status === 422, `空 Web 套件应 422：${JSON.stringify(webSuiteEmptyRun.body)}`)

  // v1.9：执行计划支持绑定 Web 套件（立即执行走 webScriptIds，不再报「还没有节点流」）
  const webPlan = await api('/tp/api/plans', {
    method: 'POST',
    body: JSON.stringify({
      name: 'Web 回归计划',
      suiteId: webSuite.body.item.id,
      environmentId: 'ENV-001',
      cron: '0 9 * * 1-5',
      enabled: false,
    }),
  })
  expect(webPlan.status === 201, `创建 Web 套件计划失败：${JSON.stringify(webPlan.body)}`)
  const webPlanRun = await api(`/tp/api/plans/${webPlan.body.item.id}/run`, {
    method: 'POST',
    body: JSON.stringify({}),
  })
  expect(
    webPlanRun.status === 200 &&
      webPlanRun.body.results.length === 1 &&
      webPlanRun.body.results[0].scriptId === 'WEB-001' &&
      webPlanRun.body.results[0].status === 'passed',
    `Web 套件计划执行失败：${JSON.stringify(webPlanRun.body)}`,
  )

  // v1.2.4：Postman Collection 导入
  const postmanCollection = {
    info: { name: 'Postman Demo', schema: 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json' },
    item: [
      {
        name: '认证',
        item: [
          {
            name: '登录',
            request: {
              method: 'POST',
              url: { raw: 'http://127.0.0.1:4173/api/third-party/login' },
              header: [
                { key: 'Content-Type', value: 'application/json' },
                { key: 'Authorization', value: 'Bearer super-secret-token' },
                { key: 'X-Request-Id', value: 'req-1' },
              ],
              body: { mode: 'raw', raw: JSON.stringify({ username: 'demo', password: 'demo123' }) },
            },
          },
        ],
      },
      {
        name: '商品详情',
        request: { method: 'GET', url: { raw: '/api/reports/{report_id}' } },
      },
    ],
  }
  const postmanImport = await api('/tp/api/interfaces/import', {
    method: 'POST',
    body: JSON.stringify({ content: JSON.stringify(postmanCollection) }),
  })
  expect(
    postmanImport.status === 200 &&
      postmanImport.body.imported === 2 &&
      postmanImport.body.items[0].module === '认证' &&
      postmanImport.body.items[0].path === '/api/third-party/login' &&
      postmanImport.body.items[0].method === 'POST' &&
      postmanImport.body.items[0].params.some((param) => param.name === 'username' && param.in === 'body') &&
      postmanImport.body.items[1].path === '/api/reports/{report_id}' &&
      postmanImport.body.items[1].params.some((param) => param.name === 'report_id' && param.in === 'path') &&
      postmanImport.body.items[0].headers.Authorization === 'Bearer {{TP_TOKEN}}' &&
      postmanImport.body.items[0].headers['Content-Type'] === 'application/json' &&
      !JSON.stringify(postmanImport.body).includes('super-secret-token') &&
      postmanImport.body.items[0].docSource &&
      postmanImport.body.items[0].docSource.title === 'Postman Demo',
    `Postman 导入失败：${JSON.stringify(postmanImport.body)}`,
  )
  const postmanAgain = await api('/tp/api/interfaces/import', {
    method: 'POST',
    body: JSON.stringify({ content: JSON.stringify(postmanCollection) }),
  })
  expect(
    postmanAgain.body.imported === 0 && postmanAgain.body.skippedExisting === 2,
    `Postman 重复导入应跳过：${JSON.stringify(postmanAgain.body)}`,
  )

  // v1.17.0：导入保真度（参数必填/类型、顶层数组响应展开、鉴权头占位、import_interfaces 工具）
  const fidelitySpec = {
    openapi: '3.0.3',
    info: { title: '保真度验证', version: '1.0.0' },
    components: { securitySchemes: { bearerAuth: { type: 'http', scheme: 'bearer' } } },
    security: [{ bearerAuth: [] }],
    paths: {
      '/api/fidelity-orders': {
        post: {
          summary: '创建订单',
          parameters: [
            { name: 'X-Trace-Id', in: 'header', required: true, schema: { type: 'string' } },
            { name: 'page', in: 'query', schema: { type: 'integer' } },
          ],
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['productId'],
                  properties: { productId: { type: 'integer' }, note: { type: 'string' } },
                },
              },
            },
          },
          responses: {
            200: {
              description: 'ok',
              content: {
                'application/json': {
                  example: [{ id: 'ord-1', amount: 12.5, token: 'should-be-masked' }],
                  schema: {
                    type: 'array',
                    items: { type: 'object', properties: { id: { type: 'string' }, amount: { type: 'number' } } },
                  },
                },
              },
            },
          },
        },
      },
    },
  }
  const fidelityImport = await api('/tp/api/interfaces/import', {
    method: 'POST',
    body: JSON.stringify({ content: JSON.stringify(fidelitySpec) }),
  })
  const fidelityApi = fidelityImport.body.items && fidelityImport.body.items[0]
  expect(
    fidelityImport.status === 200 &&
      fidelityImport.body.imported === 1 &&
      fidelityApi &&
      fidelityApi.headers.Authorization === 'Bearer {{TP_TOKEN}}',
    '导入落库未保留鉴权头：' + JSON.stringify(fidelityImport.body),
  )
  const traceParam = (fidelityApi.params || []).find((item) => item.name === 'X-Trace-Id')
  expect(
    traceParam && traceParam.in === 'header' && traceParam.required === true && traceParam.type === 'string',
    'header 参数必填/类型未解析：' + JSON.stringify(fidelityApi.params),
  )
  const pageParam = (fidelityApi.params || []).find((item) => item.name === 'page')
  expect(
    pageParam && pageParam.in === 'query' && pageParam.required === false && pageParam.type === 'integer',
    'query 参数类型未解析：' + JSON.stringify(fidelityApi.params),
  )
  const productParam = (fidelityApi.params || []).find((item) => item.name === 'productId')
  expect(
    productParam && productParam.required === true && productParam.type === 'integer',
    '请求体必填/类型未解析：' + JSON.stringify(fidelityApi.params),
  )
  expect(
    fidelityApi.responseFields.includes('id') && fidelityApi.responseFields.includes('amount'),
    '顶层数组响应字段未展开：' + JSON.stringify(fidelityApi.responseFields),
  )
  expect(
    fidelityApi.docSource && fidelityApi.docSource.title === '保真度验证',
    '导入未写入来源文档：' + JSON.stringify(fidelityApi.docSource),
  )
  expect(
    Array.isArray(fidelityApi.responseExamples) &&
      fidelityApi.responseExamples.length === 1 &&
      fidelityApi.responseExamples[0].includes('ord-1') &&
      !fidelityApi.responseExamples[0].includes('should-be-masked'),
    '响应示例未收集或未脱敏：' + JSON.stringify(fidelityApi.responseExamples),
  )
  const toolImport = await cliJson(['api', 'import', '--stdin'], {
    stdin: JSON.stringify({
      content: JSON.stringify({
        openapi: '3.0.0',
        info: { title: 'tool', version: '1' },
        paths: { '/api/tool-imported': { get: { summary: 'CLI导入' } } },
      }),
    }),
  })
  expect(
    toolImport.ok === true && toolImport.imported === 1 && toolImport.items[0].path === '/api/tool-imported',
    'CLI api import 失败：' + JSON.stringify(toolImport),
  )

  // v1.18.0：multipart 文件上传与二进制响应（OpenAPI / Postman 保留表单字段，执行时文件取本机路径）
  const mediaSpec = {
    openapi: '3.0.3',
    info: { title: '媒体接口', version: '1.0.0' },
    paths: {
      '/api/upload': {
        post: {
          summary: '上传附件',
          requestBody: {
            content: {
              'multipart/form-data': {
                schema: {
                  type: 'object',
                  required: ['file'],
                  properties: { file: { type: 'string', format: 'binary' }, note: { type: 'string' } },
                },
              },
            },
          },
          responses: { 200: { description: 'ok', content: { 'image/png': {} } } },
        },
      },
    },
  }
  const mediaImport = await api('/tp/api/interfaces/import', {
    method: 'POST',
    body: JSON.stringify({ content: JSON.stringify(mediaSpec) }),
  })
  const uploadApi = mediaImport.body.items && mediaImport.body.items[0]
  expect(
    mediaImport.status === 200 &&
      mediaImport.body.imported === 1 &&
      uploadApi.contentType === 'multipart/form-data' &&
      (uploadApi.formData || []).some(
        (field) => field.name === 'file' && field.type === 'file' && field.required === true,
      ) &&
      (uploadApi.formData || []).some(
        (field) => field.name === 'note' && field.type === 'text' && field.required === false,
      ),
    'OpenAPI multipart 表单字段未导入：' + JSON.stringify(mediaImport.body),
  )
  expect(
    uploadApi.body.includes('"file": ""') &&
      uploadApi.responseExamples.some((example) => example.includes('二进制响应 image/png')),
    'multipart 请求体示例/二进制响应占位缺失：' +
      JSON.stringify({ body: uploadApi.body, examples: uploadApi.responseExamples }),
  )
  const formCollection = {
    info: { name: '表单 Collection', schema: 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json' },
    item: [
      {
        name: '上传头像',
        request: {
          method: 'POST',
          url: { raw: 'http://127.0.0.1:4173/api/avatar' },
          body: {
            mode: 'formdata',
            formdata: [
              { key: 'avatar', type: 'file', src: '/tmp/a.png' },
              { key: 'nickname', type: 'text', value: 'demo' },
            ],
          },
        },
      },
    ],
  }
  const formImport = await api('/tp/api/interfaces/import', {
    method: 'POST',
    body: JSON.stringify({ content: JSON.stringify(formCollection) }),
  })
  const formApi = formImport.body.items && formImport.body.items[0]
  expect(
    formImport.status === 200 &&
      formImport.body.imported === 1 &&
      formApi.contentType === 'multipart/form-data' &&
      formApi.formData.some((field) => field.name === 'avatar' && field.type === 'file') &&
      formApi.formData.some((field) => field.name === 'nickname' && field.type === 'text') &&
      formApi.body.includes('"nickname": "demo"'),
    'Postman formdata 未保留：' + JSON.stringify(formImport.body),
  )
  const uploadFile = join(artifactsDir, 'upload.png')
  writeFileSync(uploadFile, PNG_BYTES)
  const uploadRun = await api('/tp/api/execute', {
    method: 'POST',
    body: JSON.stringify({
      interfaceId: uploadApi.id,
      url: mediaBase + '/echo',
      body: JSON.stringify({ file: uploadFile, note: 'hello' }),
    }),
  })
  expect(
    uploadRun.status === 200 &&
      uploadRun.body.run.status === 'passed' &&
      uploadRun.body.result.bodyPreview.includes('"hasFilename":true') &&
      uploadRun.body.result.bodyPreview.includes('"note":"hello"'),
    'multipart 文件上传执行失败：' + JSON.stringify(uploadRun.body.result),
  )
  const binaryApi = await api('/tp/api/interfaces', {
    method: 'POST',
    body: JSON.stringify({ name: '下载图片', method: 'GET', path: '/binary.png' }),
  })
  const binaryRun = await api('/tp/api/execute', {
    method: 'POST',
    body: JSON.stringify({ interfaceId: binaryApi.body.item.id, url: mediaBase + '/binary.png' }),
  })
  expect(
    binaryRun.status === 200 &&
      binaryRun.body.run.status === 'passed' &&
      binaryRun.body.result.bodyPreview.includes('二进制响应 image/png') &&
      binaryRun.body.run.artifacts.includes('response.bin'),
    '二进制响应未保存为运行产物：' + JSON.stringify(binaryRun.body),
  )
  const binaryArtifact = await fetch(
    `${base}/tp/api/artifacts/${binaryRun.body.run.id}/response.bin?token=${encodeURIComponent(token)}`,
  )
  const binaryBytes = Buffer.from(await binaryArtifact.arrayBuffer())
  expect(
    binaryArtifact.status === 200 &&
      String(binaryArtifact.headers.get('content-type') || '').includes('octet-stream') &&
      binaryBytes.equals(PNG_BYTES),
    '响应产物下载内容不一致',
  )

  // #122 运行产物根目录：环境变量最高优先、只允许工作区内路径、运行记录固化实际目录。
  const runsConfig = await api('/tp/api/runs/config')
  expect(
    runsConfig.status === 200 &&
      runsConfig.body.config.artifactsDir === '' &&
      runsConfig.body.envOverride === true &&
      runsConfig.body.effective.root === artifactsDir,
    '运行产物根目录解析异常：' + JSON.stringify(runsConfig.body),
  )
  const outsideRunsConfig = await api('/tp/api/runs/config', {
    method: 'PATCH',
    body: JSON.stringify({ artifactsDir: join(tmpdir(), 'dsh-tp-smoke-outside-artifacts') }),
  })
  expect(
    outsideRunsConfig.status === 422 && String(outsideRunsConfig.body.error || '').includes('工作区内'),
    '工作区外的产物根目录未被拦截：' + JSON.stringify(outsideRunsConfig.body),
  )
  const relativeRunsConfig = await api('/tp/api/runs/config', {
    method: 'PATCH',
    body: JSON.stringify({ artifactsDir: 'artifacts' }),
  })
  expect(
    relativeRunsConfig.status === 200 && relativeRunsConfig.body.config.artifactsDir === 'artifacts',
    '工作区内相对路径未被接受：' + JSON.stringify(relativeRunsConfig.body),
  )
  const restoredRunsConfig = await api('/tp/api/runs/config', {
    method: 'PATCH',
    body: JSON.stringify({ artifactsDir: '' }),
  })
  expect(
    restoredRunsConfig.status === 200 && restoredRunsConfig.body.config.artifactsDir === '',
    '产物根目录未能恢复默认',
  )
  const runArtifacts = await api(`/tp/api/runs/${binaryRun.body.run.id}/artifacts`)
  expect(
    runArtifacts.status === 200 &&
      runArtifacts.body.exists === true &&
      runArtifacts.body.pinned === true &&
      runArtifacts.body.dir === join(artifactsDir, 'runs', binaryRun.body.run.id) &&
      runArtifacts.body.artifacts.includes('response.bin'),
    '运行产物目录查询异常：' + JSON.stringify(runArtifacts.body),
  )
  expect(
    binaryRun.body.run.artifactsDir === artifactsDir,
    '运行记录没有固化产物根目录：' + JSON.stringify(binaryRun.body.run.artifactsDir),
  )
  const pinnedDownload = await fetch(
    `${base}/tp/api/artifacts/${binaryRun.body.run.id}/response.bin?token=${encodeURIComponent(token)}`,
  )
  expect(pinnedDownload.status === 200, '固化目录下的证据下载失败')
  console.log(
    `- v1.20: 产物根目录=${runsConfig.body.effective.source} 工作区外=422 记录固化=${runArtifacts.body.pinned ? 'ok' : 'missing'}`,
  )

  // #124 删除业务规则与接口：只删实体、引用中的接口返回 409、跨工作区拒绝。
  const tempRule = await api('/tp/api/business-rules', {
    method: 'POST',
    body: JSON.stringify({ moduleId: 'MOD-001', title: '待删除的业务规则', content: '仅用于校验删除链路' }),
  })
  const tempRuleDel = await api(`/tp/api/business-rules/${encodeURIComponent(tempRule.body.item.id)}`, {
    method: 'DELETE',
  })
  expect(
    tempRuleDel.status === 200 && tempRuleDel.body.ok === true,
    '删除业务规则失败：' + JSON.stringify(tempRuleDel.body),
  )
  const tempRuleDelAgain = await api(`/tp/api/business-rules/${encodeURIComponent(tempRule.body.item.id)}`, {
    method: 'DELETE',
  })
  expect(tempRuleDelAgain.status === 404, '重复删除业务规则应返回 404')
  const aliasRule = await api('/tp/api/business-rules', {
    method: 'POST',
    body: JSON.stringify({ title: '别名接口删除的规则', content: '验证 /tp/api/rules 别名' }),
  })
  const aliasRuleDel = await api(`/tp/api/rules/${encodeURIComponent(aliasRule.body.item.id)}`, { method: 'DELETE' })
  expect(aliasRuleDel.status === 200, 'DELETE /tp/api/rules/<id> 别名不可用：' + JSON.stringify(aliasRuleDel.body))
  const crossRuleDel = await api(`/tp/api/business-rules/${encodeURIComponent(aliasRule.body.item.id)}`, {
    method: 'DELETE',
    headers: { 'x-tp-workspace': 'WS-SMOKE-OTHER' },
  })
  expect(crossRuleDel.status === 404, '跨工作区删除业务规则应被拒绝')
  // #316 功能模块删除引用保护、业务规则批量更新、测试点删除引用保护与计数聚合
  const fm316 = await api('/tp/api/function-modules', {
    method: 'POST',
    body: JSON.stringify({ name: '316 临时模块', description: '用于验证聚合计数与删除保护' }),
  })
  expect(fm316.status === 201, `创建临时模块失败：${JSON.stringify(fm316.body)}`)
  const br316 = await api('/tp/api/business-rules', {
    method: 'POST',
    body: JSON.stringify({ moduleId: fm316.body.item.id, title: '316 临时规则' }),
  })
  const brBulk316 = await api('/tp/api/business-rules/bulk', {
    method: 'PATCH',
    body: JSON.stringify({ ids: [br316.body.item.id], status: 'confirmed' }),
  })
  expect(
    brBulk316.status === 200 && brBulk316.body.updated === 1,
    `业务规则批量确认失败：${JSON.stringify(brBulk316.body)}`,
  )
  const tp316 = await api('/tp/api/testpoints', {
    method: 'POST',
    body: JSON.stringify({ moduleId: fm316.body.item.id, title: '316 临时测试点' }),
  })
  const fmList316 = await api('/tp/api/function-modules')
  const fmRec316 = fmList316.body.items.find((m) => m.id === fm316.body.item.id)
  expect(
    fmRec316 && fmRec316.ruleCount === 1 && fmRec316.testpointCount === 1 && fmRec316.openClarificationCount === 0,
    `功能模块聚合计数错误：${JSON.stringify(fmRec316)}`,
  )
  const fmDelBlocked = await api(`/tp/api/function-modules/${encodeURIComponent(fm316.body.item.id)}`, {
    method: 'DELETE',
  })
  expect(fmDelBlocked.status === 409, `有引用时删除模块应返回 409：${JSON.stringify(fmDelBlocked.body)}`)
  const tpDelOk = await api(`/tp/api/testpoints/${encodeURIComponent(tp316.body.item.id)}`, { method: 'DELETE' })
  expect(
    tpDelOk.status === 200 && tpDelOk.body.id === tp316.body.item.id,
    `删除无引用测试点失败：${JSON.stringify(tpDelOk.body)}`,
  )
  await api(`/tp/api/business-rules/${encodeURIComponent(br316.body.item.id)}`, { method: 'DELETE' })
  const fmDelOk = await api(`/tp/api/function-modules/${encodeURIComponent(fm316.body.item.id)}`, { method: 'DELETE' })
  expect(
    fmDelOk.status === 200 && fmDelOk.body.id === fm316.body.item.id,
    `解绑后删除模块失败：${JSON.stringify(fmDelOk.body)}`,
  )
  const delInterface = await api('/tp/api/interfaces', {
    method: 'POST',
    body: JSON.stringify({ name: '待删除接口', method: 'GET', path: '/api/to-delete' }),
  })
  const delInterfaceId = delInterface.body.item.id
  const referencingCase = await api('/tp/api/cases', {
    method: 'POST',
    body: JSON.stringify({ title: '引用待删除接口的用例', interfaceId: delInterfaceId, priority: 'P2' }),
  })
  const blockedInterfaceDel = await api(`/tp/api/interfaces/${encodeURIComponent(delInterfaceId)}`, {
    method: 'DELETE',
  })
  expect(
    blockedInterfaceDel.status === 409 && String(blockedInterfaceDel.body.error || '').includes('条用例引用'),
    '被用例引用的接口未返回 409：' + JSON.stringify(blockedInterfaceDel.body),
  )
  const caseDel = await api(`/tp/api/cases/${encodeURIComponent(referencingCase.body.item.id)}`, { method: 'DELETE' })
  expect(caseDel.status === 200, '删除引用用例失败')
  const interfaceDel = await api(`/tp/api/interfaces/${encodeURIComponent(delInterfaceId)}`, { method: 'DELETE' })
  expect(
    interfaceDel.status === 200 && interfaceDel.body.ok === true,
    '删除接口失败：' + JSON.stringify(interfaceDel.body),
  )
  const interfaceDelAgain = await api(`/tp/api/interfaces/${encodeURIComponent(delInterfaceId)}`, { method: 'DELETE' })
  expect(interfaceDelAgain.status === 404, '重复删除接口应返回 404')
  console.log('- v1.22: 删规则=ok 别名=ok 接口被引用=409 删接口=ok 跨工作区=404')

  // #125 并发导入：两次请求同时发出时，实体编号必须各自唯一，定义不能互相覆盖。
  const concurrentYaml = (tag) => `openapi: 3.0.0
info: { title: 并发导入 ${tag}, version: '1.0' }
paths:
  /tp/api/concurrent-${tag}:
    get: { summary: 并发导入 ${tag} }
`
  ctx.setProjectWriteDelayMs(25)
  const [concurrentA, concurrentB, concurrentC] = await Promise.all([
    api('/tp/api/interfaces/import', { method: 'POST', body: JSON.stringify({ content: concurrentYaml('a') }) }),
    api('/tp/api/interfaces/import', { method: 'POST', body: JSON.stringify({ content: concurrentYaml('b') }) }),
    api('/tp/api/interfaces/import', { method: 'POST', body: JSON.stringify({ content: concurrentYaml('c') }) }),
  ])
  for (const [label, result] of [
    ['A', concurrentA],
    ['B', concurrentB],
    ['C', concurrentC],
  ]) {
    expect(
      result.status === 200 && result.body.imported === 1,
      `并发导入 ${label} 应新增 1 个接口：${JSON.stringify(result.body)}`,
    )
  }
  const concurrentIds = [concurrentA, concurrentB, concurrentC].map((result) => result.body.items[0].id)
  expect(new Set(concurrentIds).size === 3, `并发导入拿到重复编号：${concurrentIds.join(',')}`)
  const concurrentRecords = [concurrentA, concurrentB, concurrentC].map((result) => result.body.record.id)
  expect(new Set(concurrentRecords).size === 3, `并发导入记录编号重复：${concurrentRecords.join(',')}`)
  const afterConcurrent = await api('/tp/api/interfaces?limit=100')
  const concurrentPaths = ['/tp/api/concurrent-a', '/tp/api/concurrent-b', '/tp/api/concurrent-c']
  const concurrentRows = afterConcurrent.body.items.filter((item) => concurrentPaths.includes(item.path))
  expect(concurrentRows.length === 3, `并发导入后应有 3 份定义，实际 ${concurrentRows.length}`)
  const allInterfaceIds = afterConcurrent.body.items.map((item) => item.id)
  expect(new Set(allInterfaceIds).size === allInterfaceIds.length, '接口列表存在重复编号')
  for (const row of concurrentRows) {
    const removed = await api(`/tp/api/interfaces/${encodeURIComponent(row.id)}`, { method: 'DELETE' })
    expect(removed.status === 200, `清理并发导入接口失败：${row.id}`)
  }
  ctx.setProjectWriteDelayMs(0)
  console.log('- v1.25: 并发导入编号唯一=ok 三份定义都在=ok')

  // #126 跨进程计数器回滚：伪装成另一个宿主持有旧计数器副本（内存计数与共享序号文件同时回到 1），
  // 分配时必须按表里已有的最大编号顺延，不能复用 API-0xx 覆盖别人的记录。
  const interfacesBefore = await api('/tp/api/interfaces?limit=100')
  const maxApiNumber = interfacesBefore.body.items.reduce((max, item) => {
    const value = Number(String(item.id).split('-')[1])
    return Number.isFinite(value) && value > max ? value : max
  }, 0)
  ctx.setStaleCounterOnce(true)
  mkdirSync(artifactsDir, { recursive: true })
  writeFileSync(process.env.TP_COUNTER_FILE, JSON.stringify({ api: 1 }), 'utf8')
  const rollbackImport = await api('/tp/api/interfaces/import', {
    method: 'POST',
    body: JSON.stringify({
      content: `openapi: 3.0.0
info: { title: 序号回滚, version: '1.0' }
paths:
  /tp/api/counter-rollback:
    get: { summary: 序号回滚 }
`,
    }),
  })
  expect(
    rollbackImport.status === 200 && rollbackImport.body.imported === 1,
    `序号回滚后导入应新增 1 个接口：${JSON.stringify(rollbackImport.body)}`,
  )
  const rollbackId = rollbackImport.body.items[0].id
  const rollbackNumber = Number(String(rollbackId).split('-')[1])
  expect(rollbackNumber > maxApiNumber, `计数器回滚后应顺延分配，实际拿到 ${rollbackId}，已有最大 API-${maxApiNumber}`)
  expect(
    !interfacesBefore.body.items.some((item) => item.id === rollbackId),
    `顺延后的编号仍与已有记录冲突：${rollbackId}`,
  )
  const counterAfterRollback = JSON.parse(readFileSync(process.env.TP_COUNTER_FILE, 'utf8'))
  expect(
    counterAfterRollback.api === rollbackNumber,
    `共享序号文件未推进到分配值：${JSON.stringify(counterAfterRollback)}`,
  )
  const rollbackRemoved = await api(`/tp/api/interfaces/${encodeURIComponent(rollbackId)}`, { method: 'DELETE' })
  expect(rollbackRemoved.status === 200, `清理序号回滚接口失败：${rollbackId}`)
  console.log('- v1.26: 计数器回滚顺延=ok 编号不覆盖=ok')

  const presetPatch = readFileSync(new URL('../../cordis.patch.yml', import.meta.url), 'utf8')
  const preset = presetRoster.find((item) => item.id === 'test-mode')
  expect(preset, '测试模式 preset roster 缺失')
  expect(
    presetPatch.includes('id: preset-test-mode') &&
      presetPatch.includes('id: test-mode') &&
      presetPatch.includes('name: dsh-testpilot/preset-agent') &&
      presetPatch.includes("name: '@deepseek-ai/dsh-progress-updates'") &&
      presetPatch.includes("name: '@deepseek-ai/dsh-tool-bash'") &&
      presetPatch.includes("name: '@deepseek-ai/dsh-skill-filesystem'") &&
      presetPatch.includes("name: '@deepseek-ai/dsh-tool-web'") &&
      !presetPatch.includes('@deepseek-ai/dsh-workflow-ptc') &&
      !presetPatch.includes('@deepseek-ai/dsh-tool-workflow') &&
      !presetPatch.includes('workflowEngine'),
    'cordis.patch.yml 未对齐 DSH 0.4.0-rc.1 的 test-mode preset 声明',
  )
  const { readWorkspaceDirectory } = await import('../../dist/host/index.js')
  expect(
    readWorkspaceDirectory(
      { environments: { mainDirectory: (id) => (id === 'env-1' ? '/tmp/ws-v3' : undefined) } },
      { id: 'w1', defaultEnvironmentId: 'env-1' },
    ) === '/tmp/ws-v3',
    'readWorkspaceDirectory 未支持 DSH 0.4.0+ defaultEnvironmentId',
  )
  expect(
    readWorkspaceDirectory(undefined, { id: 'w0', path: '/tmp/ws-v2' }) === '/tmp/ws-v2',
    'readWorkspaceDirectory 未兼容旧版 path 字段',
  )
  const health2 = await api('/tp/api/health')
  expect(
    health2.body.version === packageVersion &&
      health2.body.tools.count === 0 &&
      health2.body.tools.mode === 'cli-first' &&
      health2.body.preset.state === 'ok' &&
      health2.body.storage.tables.webScripts >= 1 &&
      health2.body.storage.tables.runs >= 2 &&
      health2.body.storage.tables.scenarios >= 3 &&
      health2.body.storage.tables.environments === 2 &&
      health2.body.storage.tables.functionModules === 1 &&
      health2.body.storage.tables.businessRules === 1 &&
      health2.body.storage.tables.defects >= 2 &&
      health2.body.storage.tables.fixtures === 1 &&
      health2.body.storage.tables.suites === 3 &&
      health2.body.storage.tables.plans === 2 &&
      health2.body.storage.tables.clarifications === 1,
    `health 工具/preset 状态错误：${JSON.stringify({ tools: health2.body.tools, preset: health2.body.preset, tables: health2.body.storage.tables })}`,
  )
  expect(health2.body.activeRuns === 0, `health.activeRuns 应为 0，实际 ${health2.body.activeRuns}`)

  // #123 数据维护：删除导入记录与生成记录，只删记录不动资产。
  const deletedImport = await api(`/tp/api/imports/${encodeURIComponent(again.body.record.id)}`, { method: 'DELETE' })
  expect(
    deletedImport.status === 200 && deletedImport.body.ok === true,
    '删除导入记录失败：' + JSON.stringify(deletedImport.body),
  )
  const importListAfterDelete = await api('/tp/api/imports?limit=50')
  expect(
    !(importListAfterDelete.body.items ?? []).some((item) => item.id === again.body.record.id),
    '删除后导入记录仍在列表里',
  )
  const missingImportDelete = await api('/tp/api/imports/IMP-NOT-EXIST', { method: 'DELETE' })
  expect(
    missingImportDelete.status === 404,
    '删除不存在的导入记录应返回 404：' + JSON.stringify(missingImportDelete.body),
  )
  const sessionHeader = { 'x-tp-session': 'SMOKE-DELETE-SESSION' }
  const generatedRule = await api('/tp/api/business-rules', {
    method: 'POST',
    headers: sessionHeader,
    body: JSON.stringify({ moduleId: 'MOD-001', title: '删除记录用规则', content: '仅用于校验删除链路' }),
  })
  const generationLatest = await api('/tp/api/generations/latest', { headers: sessionHeader })
  expect(
    generationLatest.status === 200 &&
      generationLatest.body.record &&
      generationLatest.body.record.ruleIds.includes(generatedRule.body.item.id),
    '生成记录未登记：' + JSON.stringify(generationLatest.body),
  )
  const generationId = generationLatest.body.record.id
  const deletedGeneration = await api(`/tp/api/generations/${encodeURIComponent(generationId)}`, { method: 'DELETE' })
  expect(
    deletedGeneration.status === 200 && deletedGeneration.body.ok === true,
    '删除生成记录失败：' + JSON.stringify(deletedGeneration.body),
  )
  const generationAfterDelete = await api('/tp/api/generations/latest', { headers: sessionHeader })
  expect(
    !generationAfterDelete.body.record || generationAfterDelete.body.record.id !== generationId,
    '删除后生成记录仍被读取到',
  )
  const rulesAfterDelete = await api('/tp/api/business-rules?limit=100')
  expect(
    (rulesAfterDelete.body.items ?? []).some((item) => item.id === generatedRule.body.item.id),
    '删除生成记录不应删掉已生成资产',
  )
  const crossWorkspaceDelete = await api(`/tp/api/imports/${encodeURIComponent(again.body.record.id)}`, {
    method: 'DELETE',
    headers: { 'x-tp-workspace': 'WS-SMOKE-OTHER' },
  })
  expect(crossWorkspaceDelete.status === 404, '跨工作区删除应被拒绝：' + JSON.stringify(crossWorkspaceDelete.body))
  console.log('- v1.21: 删除导入记录=ok 删除生成记录=ok 跨工作区=404')

  // 构造最小 DOCX（单个 word/document.xml，store 压缩）用于知识库导入冒烟。
  function makeDocx(paragraphs) {
    const xml =
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>' +
      paragraphs.map((text) => `<w:p><w:r><w:t>${text}</w:t></w:r></w:p>`).join('') +
      '</w:body></w:document>'
    const name = Buffer.from('word/document.xml')
    const data = Buffer.from(xml)
    const local = Buffer.alloc(30)
    local.writeUInt32LE(0x04034b50, 0)
    local.writeUInt16LE(20, 4)
    local.writeUInt16LE(0, 6)
    local.writeUInt16LE(0, 8)
    local.writeUInt16LE(0, 12)
    local.writeUInt32LE(data.length, 18)
    local.writeUInt32LE(data.length, 22)
    local.writeUInt16LE(name.length, 26)
    local.writeUInt16LE(0, 28)
    const central = Buffer.alloc(46)
    central.writeUInt32LE(0x02014b50, 0)
    central.writeUInt16LE(20, 4)
    central.writeUInt16LE(20, 6)
    central.writeUInt16LE(0, 8)
    central.writeUInt16LE(0, 10)
    central.writeUInt16LE(0, 12)
    central.writeUInt32LE(0, 16)
    central.writeUInt32LE(data.length, 20)
    central.writeUInt32LE(data.length, 24)
    central.writeUInt16LE(name.length, 28)
    central.writeUInt16LE(0, 30)
    central.writeUInt16LE(0, 32)
    central.writeUInt32LE(0, 38)
    central.writeUInt32LE(0, 42)
    const centralOffset = local.length + data.length + name.length
    const eocd = Buffer.alloc(22)
    eocd.writeUInt32LE(0x06054b50, 0)
    eocd.writeUInt16LE(1, 8)
    eocd.writeUInt16LE(1, 10)
    eocd.writeUInt32LE(central.length + name.length, 12)
    eocd.writeUInt32LE(centralOffset, 16)
    return Buffer.concat([local, name, data, central, name, eocd])
  }

  Object.assign(ctx, {
    binaryRun,
    clarification,
    congestionRuns,
    fixture,
    formApi,
    makeDocx,
    maskedVar,
    plan,
    planRun,
    preset,
    secretEnv,
    secretRun,
    suite,
    suiteRun,
    uploadRun,
    webAsyncDone,
    webRun,
    webRunId,
    ws,
  })
}
