/** smoke-host 子模块：09-cli-ci-mock-features.mjs（从 scripts/smoke-host.mjs 拆分，保持断言顺序与隔离不变）。 */
import { migrateLegacyDefaultWorkspaceMap, wrapValidatedDomain } from '../../dist/host/index.js'
import { execFile } from 'node:child_process'
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

export async function runCliCiMockAndFeatures(ctx) {
  const { api, artifactsDir, base, cliRun, env, expect, server, suite, token, webRunId, ws } = ctx

  // #391 DELETE /tp/api/scenarios/:id 补齐与 404 校验
  {
    const tmpIf = await api('/tp/api/interfaces', {
      method: 'POST',
      body: JSON.stringify({ name: 'TMP_IF_391', method: 'GET', path: '/tmp-391' }),
    })
    expect(tmpIf.status === 201 && Boolean(tmpIf.body.item?.id), '#391 创建临时接口应返回 201')
    const tmpScn = await api('/tp/api/scenarios', {
      method: 'POST',
      body: JSON.stringify({
        name: 'TMP_DELETE_SCN_391',
        steps: [{ nodeId: 'N1', name: 's1', kind: 'request', interfaceId: tmpIf.body.item.id }],
      }),
    })
    expect(
      (tmpScn.status === 200 || tmpScn.status === 201) && Boolean(tmpScn.body.item?.id),
      `#391 创建临时节点流应成功：${JSON.stringify(tmpScn.body)}`,
    )
    const delIfBlocked = await api(`/tp/api/interfaces/${tmpIf.body.item.id}`, { method: 'DELETE' })
    expect(delIfBlocked.status === 409, `#391 被节点流引用的接口删除应返回 409：${delIfBlocked.status}`)
    const delOk = await api(`/tp/api/scenarios/${tmpScn.body.item.id}`, { method: 'DELETE' })
    expect(delOk.status === 200 && delOk.body.ok === true, `#391 删除节点流应返回 200：${JSON.stringify(delOk.body)}`)
    const delMissing = await api(`/tp/api/scenarios/${tmpScn.body.item.id}`, { method: 'DELETE' })
    expect(delMissing.status === 404, `#391 重复删除不存在节点流应返回 404：${delMissing.status}`)
    const delIfOk = await api(`/tp/api/interfaces/${tmpIf.body.item.id}`, { method: 'DELETE' })
    expect(delIfOk.status === 200, `#391 节点流删除后解绑接口应可删除：${delIfOk.status}`)
    console.log('- #391: DELETE /tp/api/scenarios/:id 删除、解绑接口与 404 校验 ok')
  }

  // #409: 回归 #397/#400/#401/#403/#404/#405（formatZodIssue、DEV-* 设备解析、按需分页/q、audit-logs 分页、batch-runs DELETE）
  {
    const badCase = await api('/tp/api/cases', { method: 'POST', body: JSON.stringify({}) })
    expect(
      badCase.status === 422 && String(badCase.body.error ?? '').startsWith('title:'),
      `#405 cases 422 应带字段路径：${JSON.stringify(badCase.body)}`,
    )
    const badWeb = await api('/tp/api/webscripts', { method: 'POST', body: JSON.stringify({ name: 'TMP_BAD_WEB' }) })
    expect(
      badWeb.status === 422 && String(badWeb.body.error ?? '').startsWith('source:'),
      `#404 webscripts 422 应带字段路径：${JSON.stringify(badWeb.body)}`,
    )

    const audPaged = await api('/tp/api/audit-logs?limit=2&offset=0')
    expect(
      audPaged.status === 200 &&
        Array.isArray(audPaged.body.items) &&
        audPaged.body.items.length <= 2 &&
        audPaged.body.limit === 2 &&
        typeof audPaged.body.total === 'number',
      `#397 audit-logs 分页契约异常：${JSON.stringify(audPaged.body)}`,
    )

    const modPaged = await api('/tp/api/function-modules?limit=1')
    expect(
      modPaged.status === 200 &&
        modPaged.body.items.length <= 1 &&
        modPaged.body.limit === 1 &&
        typeof modPaged.body.total === 'number',
      '#401 function-modules 按需分页失败',
    )
    const rulePaged = await api('/tp/api/business-rules?limit=1')
    expect(
      rulePaged.status === 200 && rulePaged.body.items.length <= 1 && rulePaged.body.limit === 1,
      '#401 business-rules 按需分页失败',
    )
    const envSearch = await api('/tp/api/environments?q=__nonexistent_env_409__')
    expect(envSearch.status === 200 && envSearch.body.items.length === 0, '#401 environments q 过滤失败')

    const tmpBatch = await api('/tp/api/batch-runs', {
      method: 'POST',
      body: JSON.stringify({ kind: 'suite', scope: 'app' }),
    })
    expect(tmpBatch.status === 201 && Boolean(tmpBatch.body.item?.id), '#400 创建临时批次失败')
    const delBatch = await api(`/tp/api/batch-runs/${tmpBatch.body.item.id}`, { method: 'DELETE' })
    expect(delBatch.status === 200 && delBatch.body.ok === true, '#400 DELETE batch-runs 失败')
    const delBatch404 = await api(`/tp/api/batch-runs/${tmpBatch.body.item.id}`, { method: 'DELETE' })
    expect(delBatch404.status === 404, '#400 重复删除 batch-runs 应返回 404')

    const tmpProf = await api('/tp/api/app/profiles', {
      method: 'POST',
      body: JSON.stringify({ name: 'TMP_PROF_409', envTag: 'test', packageName: 'com.tmp.test409' }),
    })
    expect(tmpProf.status === 201 && Boolean(tmpProf.body.item?.id), '#403 创建临时应用档案失败')
    const tmpApp = await api('/tp/api/appscripts', {
      method: 'POST',
      body: JSON.stringify({
        name: 'TMP_APP_409',
        platform: 'android',
        source: 'export default async function () {}',
        status: 'confirmed',
      }),
    })
    expect(tmpApp.status === 201 && Boolean(tmpApp.body.item?.id), '#403 创建临时 APP 脚本失败')
    const noSerialDev = await api('/tp/api/devices', {
      method: 'POST',
      body: JSON.stringify({ name: 'TMP_DEV_NOSERIAL_409', platform: 'android', serial: '' }),
    })
    expect(noSerialDev.status === 201 && Boolean(noSerialDev.body.item?.id), '#403 创建无 serial 设备失败')
    try {
      const devMissing = await api(`/tp/api/appscripts/${tmpApp.body.item.id}/run`, {
        method: 'POST',
        body: JSON.stringify({
          appProfileId: tmpProf.body.item.id,
          deviceId: 'DEV-99999',
          appiumUrl: 'http://127.0.0.1:4723',
        }),
      })
      // 若当前环境未启动 Appium 会先报 422 不可达；在线时必报 404 设备不存在
      expect(
        devMissing.status === 404 ||
          (devMissing.status === 422 && String(devMissing.body.error ?? '').includes('Appium')),
        `#403 DEV-99999 错误异常：${JSON.stringify(devMissing.body)}`,
      )
      const devNoSerial = await api(`/tp/api/appscripts/${tmpApp.body.item.id}/run`, {
        method: 'POST',
        body: JSON.stringify({
          appProfileId: tmpProf.body.item.id,
          deviceId: noSerialDev.body.item.id,
          appiumUrl: 'http://127.0.0.1:4723',
        }),
      })
      expect(devNoSerial.status === 422, `#403 无 serial 设备应返回 422：${JSON.stringify(devNoSerial.body)}`)
    } finally {
      await api(`/tp/api/devices/${noSerialDev.body.item.id}`, { method: 'DELETE' })
      await api(`/tp/api/appscripts/${tmpApp.body.item.id}`, { method: 'DELETE' })
      await api(`/tp/api/app/profiles/${tmpProf.body.item.id}`, { method: 'DELETE' })
    }
    console.log(
      '- #409: formatZodIssue / audit-logs 分页 / optionalPaginateItems / batch-runs DELETE / DEV-* 校验回归 ok',
    )
  }

  // #432：内置动态变量（{{$uuid}} / {{$timestamp}} / {{$randomEmail}} / 用户显式覆盖 / 未知 $ 变量返回 422）
  const dynExec = await api('/tp/api/execute', {
    method: 'POST',
    body: JSON.stringify({
      interfaceId: 'API-001',
      environmentId: 'ENV-001',
      headers: {
        'x-trace-id': '{{$uuid}}',
        'x-ts': '{{$timestamp}}',
        'x-ts-ms': '{{$timestampMs}}',
        'x-iso': '{{$isoTimestamp}}',
        'x-rand-int': '{{$randomInt}}',
        'x-rand-str': '{{$randomString}}',
        'x-email': '{{$randomEmail}}',
        'x-phone': '{{$randomPhone}}',
      },
      variables: { $timestamp: '1700000000' },
    }),
  })
  expect(dynExec.status === 200 && dynExec.body.run.status === 'passed', '#432 动态变量执行应通过')
  const dynHeaders = dynExec.body.run.request.headers
  expect(/^[0-9a-f-]{36}$/i.test(dynHeaders['x-trace-id']), '#432 $uuid 应替换为 UUID v4')
  expect(dynHeaders['x-ts'] === '1700000000', '#432 用户显式变量应覆盖同名内置动态变量')
  expect(/^\d{13,}$/.test(dynHeaders['x-ts-ms']), '#432 $timestampMs 应替换为毫秒时间戳')
  expect(/^\d{4}-\d{2}-\d{2}T/.test(dynHeaders['x-iso']), '#432 $isoTimestamp 应替换为 ISO 时间')
  expect(/^\d+$/.test(dynHeaders['x-rand-int']), '#432 $randomInt 应替换为数字')
  expect(/^[a-z0-9]{8}$/.test(dynHeaders['x-rand-str']), '#432 $randomString 应替换为 8 位字母数字')
  expect(/^tp_[a-z0-9]{8}@example\.com$/.test(dynHeaders['x-email']), '#432 $randomEmail 应替换为测试邮箱')
  expect(/^138\d{8}$/.test(dynHeaders['x-phone']), '#432 $randomPhone 应替换为 11 位测试手机号')

  const dynUnknown = await api('/tp/api/execute', {
    method: 'POST',
    body: JSON.stringify({
      interfaceId: 'API-001',
      environmentId: 'ENV-001',
      headers: { 'x-bad': '{{$not_a_builtin}}' },
    }),
  })
  expect(
    dynUnknown.status === 422 && /\$not_a_builtin/.test(dynUnknown.body.error ?? ''),
    '#432 未知 $ 变量应返回 422 缺变量错误',
  )

  // #433：tp CLI CI 友好度（tp run suite + --fail-on-error 退出码 + --junit XML 报告）
  const suiteJunitPath = join(artifactsDir, 'junit', 'suite.xml')
  const cliSuiteRes = await cliRun([
    'run',
    'suite',
    suite.body.item.id,
    '--env',
    env.body.item.id,
    '--fail-on-error',
    '--junit',
    suiteJunitPath,
  ])
  expect(
    cliSuiteRes.code === 0,
    `#433 tp run suite 通过时退出码应为 0，实际 ${cliSuiteRes.code} stderr=${cliSuiteRes.stderr}`,
  )
  const cliSuiteJson = JSON.parse(cliSuiteRes.stdout)
  expect(
    cliSuiteJson.batchRun?.status === 'passed' &&
      Array.isArray(cliSuiteJson.results) &&
      cliSuiteJson.results.length >= 1,
    '#433 tp run suite 返回批次结构异常',
  )
  expect(existsSync(suiteJunitPath), '#433 --junit 应写出套件 XML 报告')
  const suiteJunitXml = readFileSync(suiteJunitPath, 'utf8')
  expect(
    suiteJunitXml.includes('<testsuites') &&
      suiteJunitXml.includes('failures="0"') &&
      suiteJunitXml.includes('<testcase'),
    '#433 套件 JUnit XML 格式不完整',
  )

  const failWebScript = await api('/tp/api/webscripts', {
    method: 'POST',
    body: JSON.stringify({
      name: 'CLI 失败退出码验证脚本',
      description: '用于验证 --fail-on-error 退出码与 JUnit 失败报告',
      source: '// FAIL_STEP\nexport default async function ({ page, baseUrl }) { await page.goto(baseUrl) }\n',
    }),
  })
  expect(
    failWebScript.status === 201,
    `#433 创建失败 Web 脚本失败: status=${failWebScript.status} body=${JSON.stringify(failWebScript.body)}`,
  )
  await api(`/tp/api/webscripts/${encodeURIComponent(failWebScript.body.item.id)}/status`, {
    method: 'POST',
    body: JSON.stringify({ status: 'confirmed' }),
  })
  const failJunitPath = join(artifactsDir, 'junit', 'fail-web.xml')
  const cliFailRes = await cliRun([
    'run',
    'web',
    failWebScript.body.item.id,
    '--env',
    env.body.item.id,
    '--fail-on-error',
    '--junit',
    failJunitPath,
  ])
  expect(cliFailRes.code === 2, `#433 --fail-on-error 失败时退出码应为 2，实际 ${cliFailRes.code}`)
  const cliFailJson = JSON.parse(cliFailRes.stdout)
  expect(cliFailJson.run?.status === 'failed', '#433 失败运行 JSON 状态应为 failed')
  expect(existsSync(failJunitPath), '#433 失败运行仍应写出 --junit XML 报告')
  const failJunitXml = readFileSync(failJunitPath, 'utf8')
  expect(
    failJunitXml.includes('failures="1"') && failJunitXml.includes('<failure'),
    '#433 失败 JUnit XML 应包含 failure 节点',
  )

  // #434：OpenAPI 重新导入删除接口时，affectedCases / affectedScenarios 应纳入已移除接口
  const oaV1 = JSON.stringify({
    openapi: '3.0.3',
    info: { title: 'DiffImpactSpec', version: '1.0.0' },
    paths: {
      '/v1/keep': { get: { summary: '保留接口', responses: { 200: { description: 'ok' } } } },
      '/v1/drop': { get: { summary: '待移除接口', responses: { 200: { description: 'ok' } } } },
    },
  })
  const oaApply1 = await api('/tp/api/interfaces/import', {
    method: 'POST',
    body: JSON.stringify({ content: oaV1, fileName: 'diff-impact.json', mode: 'apply' }),
  })
  expect(oaApply1.status === 200 && oaApply1.body.imported === 2, '#434 初次导入 DiffImpactSpec 应新增 2 个接口')
  const dropApi = oaApply1.body.items.find((x) => x.path === '/v1/drop')
  expect(Boolean(dropApi), '#434 应找到 /v1/drop 接口')
  const dropScenario = await api('/tp/api/scenarios', {
    method: 'POST',
    body: JSON.stringify({
      name: '引用待移除接口的节点流',
      steps: [{ kind: 'request', name: '调用待移除接口', interfaceId: dropApi.id }],
    }),
  })
  expect(
    dropScenario.status === 200 && dropScenario.body.item?.id,
    `#434 创建引用节点流失败: status=${dropScenario.status} body=${JSON.stringify(dropScenario.body)}`,
  )
  const oaV2 = JSON.stringify({
    openapi: '3.0.3',
    info: { title: 'DiffImpactSpec', version: '2.0.0' },
    paths: {
      '/v1/keep': { get: { summary: '保留接口', responses: { 200: { description: 'ok' } } } },
    },
  })
  const oaPreview2 = await api('/tp/api/interfaces/import', {
    method: 'POST',
    body: JSON.stringify({ content: oaV2, fileName: 'diff-impact.json', mode: 'preview' }),
  })
  expect(
    oaPreview2.status === 200 &&
      oaPreview2.body.unchanged === false &&
      Array.isArray(oaPreview2.body.removed) &&
      oaPreview2.body.removed.some((r) => r.interfaceId === dropApi.id) &&
      Array.isArray(oaPreview2.body.affectedScenarios) &&
      oaPreview2.body.affectedScenarios.some((s) => s.id === dropScenario.body.item.id),
    `#434 OpenAPI 移除接口时预览应识别 removed 与 affectedScenarios：${JSON.stringify(oaPreview2.body)}`,
  )

  // #435：Web Playwright codegen 录制器路由校验（非法地址/非回环拒绝 + 录制脚本转换回填）
  const codegenBadUrl = await api('/tp/api/webscripts/codegen', {
    method: 'POST',
    body: JSON.stringify({ url: 'not-a-url' }),
  })
  expect(codegenBadUrl.status === 422, `#435 非法录制地址应返回 422，实际 ${codegenBadUrl.status}`)
  const codegenNonLoopback = await api('/tp/api/webscripts/codegen', {
    method: 'POST',
    body: JSON.stringify({ url: 'http://example.com/login' }),
  })
  expect(codegenNonLoopback.status === 422, `#435 非回环未放行录制地址应返回 422，实际 ${codegenNonLoopback.status}`)
  const codegenOk = await api('/tp/api/webscripts/codegen', {
    method: 'POST',
    body: JSON.stringify({ url: `${env.body.item.baseUrl}/login`, environmentId: env.body.item.id }),
  })
  expect(
    codegenOk.status === 200 &&
      codegenOk.body.ok === true &&
      codegenOk.body.empty === false &&
      typeof codegenOk.body.source === 'string' &&
      codegenOk.body.source.includes('export default async function ({ page, baseUrl, step, assert })') &&
      codegenOk.body.source.includes('page.goto(baseUrl + "/login")') &&
      codegenOk.body.source.includes("page.getByRole('button', { name: '登录' }).click()") &&
      !codegenOk.body.source.includes('chromium.launch'),
    `#435 codegen 录制脚本转换异常：${JSON.stringify(codegenOk.body)}`,
  )

  // #437：回归清单与批次「版本 / 里程碑」标记、过滤与聚合放行汇总
  const msConfirm = await api('/tp/api/source/regression-confirm', {
    method: 'POST',
    body: JSON.stringify({ scriptIds: [ws.body.item.id], milestone: 'v1.18.0' }),
  })
  expect(
    msConfirm.status === 201 && msConfirm.body.batch?.milestone === 'v1.18.0',
    `#437 带里程碑回归确认失败：${JSON.stringify(msConfirm.body)}`,
  )
  const msAllBatches = await api('/tp/api/batch-runs')
  expect(
    msAllBatches.status === 200 &&
      Array.isArray(msAllBatches.body.milestones) &&
      msAllBatches.body.milestones.some(
        (m) => m.milestone === 'v1.18.0' && m.batchCount >= 1 && m.passed >= 1 && m.readiness === 'ready',
      ),
    `#437 GET /tp/api/batch-runs 应返回 milestones 聚合汇总：${JSON.stringify(msAllBatches.body.milestones)}`,
  )
  const msFiltered = await api('/tp/api/batch-runs?milestone=v1.18.0')
  expect(
    msFiltered.status === 200 &&
      msFiltered.body.items.length >= 1 &&
      msFiltered.body.items.every((b) => b.milestone === 'v1.18.0'),
    '#437 GET /tp/api/batch-runs?milestone=v1.18.0 过滤结果异常',
  )

  // #438：基于接口契约的本地轻量 Mock 服务（/tp/api/mock-preview 与 /tp/api/mock/*）
  const mockApiCreated = await api('/tp/api/interfaces', {
    method: 'POST',
    body: JSON.stringify({
      name: 'Mock 订单详情',
      method: 'GET',
      path: '/mock-orders/{orderId}',
      responseFields: ['code', 'data.orderId', 'data.email', 'data.amount'],
    }),
  })
  expect(
    mockApiCreated.status === 200 || mockApiCreated.status === 201,
    `#438 创建 Mock 接口失败：${JSON.stringify(mockApiCreated.body)}`,
  )
  const mockApiId = mockApiCreated.body.item.id
  const mockPreview = await api(`/tp/api/mock-preview?interfaceId=${encodeURIComponent(mockApiId)}`)
  expect(
    mockPreview.status === 200 &&
      mockPreview.body.mockPath === '/tp/api/mock/mock-orders/{orderId}' &&
      mockPreview.body.payload?.code === 0 &&
      mockPreview.body.payload?.data?.amount === 99.5,
    `#438 /tp/api/mock-preview 返回异常：${JSON.stringify(mockPreview.body)}`,
  )
  const mockLiveRes = await fetch(`${base}/tp/api/mock/mock-orders/ORD-9527`)
  const mockLiveBody = await mockLiveRes.json()
  expect(
    mockLiveRes.status === 200 &&
      mockLiveRes.headers.get('x-tp-mock') === 'true' &&
      mockLiveRes.headers.get('x-tp-mock-interface') === mockApiId &&
      mockLiveBody.code === 0 &&
      mockLiveBody.data?.orderId === 'ORD-9527' &&
      /^tp_[a-z0-9]{8}@example\.com$/.test(mockLiveBody.data?.email ?? '') &&
      mockLiveBody.data?.amount === 99.5,
    `#438 实时 Mock 请求返回异常：status=${mockLiveRes.status} body=${JSON.stringify(mockLiveBody)}`,
  )
  const mockMissRes = await fetch(`${base}/tp/api/mock/not-exist-route`)
  expect(mockMissRes.status === 404, `#438 未匹配 Mock 路径应返回 404，实际 ${mockMissRes.status}`)

  // #439：本机轻量 Mock 自定义状态码与固定响应体覆写 + 清空恢复自动生成
  const mockRulePatch = await api(`/tp/api/interfaces/${encodeURIComponent(mockApiId)}`, {
    method: 'PATCH',
    body: JSON.stringify({ mockStatus: 400, mockBody: JSON.stringify({ code: 40001, message: '订单号无效' }) }),
  })
  expect(mockRulePatch.status === 200 && mockRulePatch.body.item.mockStatus === 400, '#439 保存 Mock 自定义规则失败')
  const mockCustomRes = await fetch(`${base}/tp/api/mock/mock-orders/ORD-BAD`)
  const mockCustomBody = await mockCustomRes.json()
  expect(
    mockCustomRes.status === 400 &&
      mockCustomRes.headers.get('x-tp-mock-custom') === 'true' &&
      mockCustomBody.code === 40001 &&
      mockCustomBody.message === '订单号无效',
    `#439 自定义 Mock 规则未生效：status=${mockCustomRes.status} body=${JSON.stringify(mockCustomBody)}`,
  )
  const mockRuleClear = await api(`/tp/api/interfaces/${encodeURIComponent(mockApiId)}`, {
    method: 'PATCH',
    body: JSON.stringify({ mockStatus: null, mockBody: null }),
  })
  expect(mockRuleClear.status === 200, '#439 清空 Mock 自定义规则失败')
  const mockResetRes = await fetch(`${base}/tp/api/mock/mock-orders/ORD-9527`)
  expect(
    mockResetRes.status === 200 && mockResetRes.headers.get('x-tp-mock-custom') === 'false',
    `#439 清空规则后应恢复自动生成 200：status=${mockResetRes.status}`,
  )

  // #442：Web 视觉回归基线设置与零依赖 PNG 像素级 Diff 对比
  const setBaseRes = await api(`/tp/api/webscripts/${encodeURIComponent(ws.body.item.id)}/baseline`, {
    method: 'POST',
    body: JSON.stringify({ runId: webRunId, artifactPath: 'screenshots/final.png' }),
  })
  expect(
    setBaseRes.status === 200 && setBaseRes.body.name === 'final.png',
    `#442 设置视觉基线失败：${JSON.stringify(setBaseRes.body)}`,
  )
  const listBaseRes = await api(`/tp/api/webscripts/${encodeURIComponent(ws.body.item.id)}/baseline`)
  expect(listBaseRes.status === 200 && listBaseRes.body.items.includes('final.png'), '#442 查询视觉基线列表失败')
  const diffSameRes = await api(`/tp/api/webscripts/${encodeURIComponent(ws.body.item.id)}/visual-diff`, {
    method: 'POST',
    body: JSON.stringify({ runId: webRunId, artifactPath: 'screenshots/final.png' }),
  })
  expect(
    diffSameRes.status === 200 &&
      diffSameRes.body.matched === true &&
      diffSameRes.body.diffPercent === 0 &&
      diffSameRes.body.diffPixels === 0 &&
      existsSync(join(artifactsDir, 'runs', webRunId, diffSameRes.body.diffArtifactPath)),
    `#442 同图视觉对比应匹配且生成 diff PNG：${JSON.stringify(diffSameRes.body)}`,
  )
  // 写入一张不同颜色的 1x1 PNG 触发视觉差异检出
  const redPng = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC',
    'base64',
  )
  writeFileSync(join(artifactsDir, 'runs', webRunId, 'screenshots', 'final.png'), redPng)
  const diffChangedRes = await api(`/tp/api/webscripts/${encodeURIComponent(ws.body.item.id)}/visual-diff`, {
    method: 'POST',
    body: JSON.stringify({ runId: webRunId, artifactPath: 'screenshots/final.png' }),
  })
  expect(
    diffChangedRes.status === 200 &&
      diffChangedRes.body.matched === false &&
      diffChangedRes.body.diffPixels > 0 &&
      diffChangedRes.body.diffPercent > 0,
    `#442 异图视觉对比应检出差异：${JSON.stringify(diffChangedRes.body)}`,
  )

  // #444：Web 受控版智能探索巡检（安全拦截 422 + 合法回环执行落盘 Run）
  const exploreBad = await api('/tp/api/webscripts/explore', {
    method: 'POST',
    body: JSON.stringify({ url: 'http://example.com/' }),
  })
  expect(exploreBad.status === 422, `#444 非回环巡检地址应被 422 拦截，实际 ${exploreBad.status}`)
  const exploreOk = await api('/tp/api/webscripts/explore', {
    method: 'POST',
    body: JSON.stringify({ url: env.body.item.baseUrl, maxSteps: 5 }),
  })
  expect(
    exploreOk.status === 200 &&
      exploreOk.body.ok === true &&
      exploreOk.body.maxSteps === 5 &&
      exploreOk.body.run?.id?.startsWith('RUN-'),
    `#444 受控巡检执行失败：${JSON.stringify(exploreOk.body)}`,
  )

  // #445：功能用例级共享步骤库 CRUD、用例引用与被引用删除 409 防护
  const ssCreated = await api('/tp/api/shared-steps', {
    method: 'POST',
    body: JSON.stringify({
      name: '管理员登录前置',
      description: '复用后台登录步骤',
      steps: ['打开登录页', '输入管理员凭据并提交'],
    }),
  })
  expect(
    ssCreated.status === 201 && ssCreated.body.item?.id === 'SSTEP-001',
    `#445 创建共享步骤失败：${JSON.stringify(ssCreated.body)}`,
  )
  const ssCase = await api('/tp/api/cases', {
    method: 'POST',
    body: JSON.stringify({
      title: '引用共享步骤的订单查询用例',
      sharedStepIds: ['SSTEP-001'],
      steps: ['进入订单列表校验数据'],
    }),
  })
  expect(
    (ssCase.status === 200 || ssCase.status === 201) &&
      Array.isArray(ssCase.body.item?.sharedStepIds) &&
      ssCase.body.item.sharedStepIds.includes('SSTEP-001'),
    `#445 创建引用共享步骤用例失败：${JSON.stringify(ssCase.body)}`,
  )
  const ssDelBlocked = await api('/tp/api/shared-steps/SSTEP-001', { method: 'DELETE' })
  expect(ssDelBlocked.status === 409, `#445 被引用共享步骤删除应返回 409，实际 ${ssDelBlocked.status}`)
  const ssUpdated = await api('/tp/api/shared-steps/SSTEP-001', {
    method: 'PATCH',
    body: JSON.stringify({ steps: ['打开登录页', '输入管理员凭据并提交', '验证进入控制台'] }),
  })
  expect(ssUpdated.status === 200 && ssUpdated.body.item?.steps?.length === 3, '#445 更新共享步骤失败')

  // #446：本机轻量 Mock 弱网延迟模拟（mockDelayMs）
  const mockDelayPatch = await api(`/tp/api/interfaces/${encodeURIComponent(mockApiId)}`, {
    method: 'PATCH',
    body: JSON.stringify({ mockDelayMs: 120 }),
  })
  expect(mockDelayPatch.status === 200 && mockDelayPatch.body.item.mockDelayMs === 120, '#446 设置 mockDelayMs 失败')
  const tDelayStart = Date.now()
  const mockDelayedRes = await fetch(`${base}/tp/api/mock/mock-orders/ORD-SLOW`)
  const delayElapsed = Date.now() - tDelayStart
  expect(
    mockDelayedRes.status === 200 && mockDelayedRes.headers.get('x-tp-mock-delay-ms') === '120' && delayElapsed >= 100,
    `#446 Mock 弱网延迟未生效：status=${mockDelayedRes.status} delayHeader=${mockDelayedRes.headers.get('x-tp-mock-delay-ms')} elapsed=${delayElapsed}ms`,
  )
  await api(`/tp/api/interfaces/${encodeURIComponent(mockApiId)}`, {
    method: 'PATCH',
    body: JSON.stringify({ mockDelayMs: null }),
  })

  // #447：Android adb 端口转发参数安全校验（非法端口与非法 serial 返回 422）
  const portBadSerial = await api('/tp/api/android/ports', {
    method: 'POST',
    body: JSON.stringify({ serial: 'bad;rm -rf /', direction: 'reverse', localPort: 7801, remotePort: 7801 }),
  })
  expect(portBadSerial.status === 422, `#447 非法 serial 应返回 422，实际 ${portBadSerial.status}`)
  const portBadNum = await api('/tp/api/android/ports', {
    method: 'POST',
    body: JSON.stringify({ serial: 'emulator-5554', direction: 'reverse', localPort: 70000, remotePort: 7801 }),
  })
  expect(portBadNum.status === 422, `#447 越界端口应返回 422，实际 ${portBadNum.status}`)
  const portListRes = await api('/tp/api/android/ports')
  expect(
    portListRes.status === 200 && Array.isArray(portListRes.body.reverse) && Array.isArray(portListRes.body.forward),
    '#447 GET /tp/api/android/ports 返回结构异常',
  )

  // #448：Web 按需录制与保留 Trace（on-failure 通过剔除、失败保留；on-first-retry 首次不留、重试保留）
  const tracePassDrop = await api(`/tp/api/webscripts/${encodeURIComponent(ws.body.item.id)}/execute`, {
    method: 'POST',
    body: JSON.stringify({ environmentId: env.body.item.id, traceMode: 'on-failure' }),
  })
  expect(
    tracePassDrop.status === 200 &&
      tracePassDrop.body.run?.status === 'passed' &&
      !(tracePassDrop.body.run?.artifacts ?? []).includes('trace.zip'),
    `#448 on-failure 通过运行不应保留 trace.zip：${JSON.stringify(tracePassDrop.body.run?.artifacts)}`,
  )
  const traceFailKeep = await api(`/tp/api/webscripts/${encodeURIComponent(failWebScript.body.item.id)}/execute`, {
    method: 'POST',
    body: JSON.stringify({ environmentId: env.body.item.id, traceMode: 'on-failure' }),
  })
  expect(
    traceFailKeep.status === 200 &&
      traceFailKeep.body.run?.status === 'failed' &&
      (traceFailKeep.body.run?.artifacts ?? []).includes('trace.zip'),
    `#448 on-failure 失败运行应保留 trace.zip：${JSON.stringify(traceFailKeep.body.run?.artifacts)}`,
  )
  const traceRetryFirst = await api(`/tp/api/webscripts/${encodeURIComponent(failWebScript.body.item.id)}/execute`, {
    method: 'POST',
    body: JSON.stringify({ environmentId: env.body.item.id, traceMode: 'on-first-retry', attempt: 0 }),
  })
  expect(
    traceRetryFirst.status === 200 && !(traceRetryFirst.body.run?.artifacts ?? []).includes('trace.zip'),
    '#448 on-first-retry attempt=0 不应保留 trace.zip',
  )
  const traceRetrySecond = await api(`/tp/api/webscripts/${encodeURIComponent(failWebScript.body.item.id)}/execute`, {
    method: 'POST',
    body: JSON.stringify({ environmentId: env.body.item.id, traceMode: 'on-first-retry', attempt: 1 }),
  })
  expect(
    traceRetrySecond.status === 200 && (traceRetrySecond.body.run?.artifacts ?? []).includes('trace.zip'),
    '#448 on-first-retry attempt=1 应保留 trace.zip',
  )

  // #449 JSON Schema 自动推断 + 子路径 schema 断言 + 字符串 schema 兜底
  const { inferJsonSchema } = await import('../../dist/shared/json-schema.js').catch(() =>
    import('../../src/shared/json-schema.ts').catch(() => ({ inferJsonSchema: null })),
  )
  const schemaMod = inferJsonSchema
    ? { inferJsonSchema }
    : await (async () => {
        const esbuild = await import('esbuild')
        const out = await esbuild.build({
          entryPoints: ['src/shared/json-schema.ts'],
          bundle: true,
          format: 'esm',
          write: false,
        })
        return import(`data:text/javascript;base64,${Buffer.from(out.outputFiles[0].text).toString('base64')}`)
      })()
  const inferred = schemaMod.inferJsonSchema({
    code: 0,
    data: { id: 101, name: 'alice', tags: ['qa', 'dev'] },
    items: [
      { id: 1, title: 'a' },
      { id: 2, title: 'b', extra: true },
    ],
  })
  expect(
    inferred.type === 'object' && Array.isArray(inferred.required) && inferred.required.includes('data'),
    '#449 inferJsonSchema 应推断顶层对象必填键',
  )
  expect(
    inferred.properties?.items?.type === 'array' &&
      inferred.properties.items.items?.required?.includes('id') &&
      !inferred.properties.items.items?.required?.includes('extra'),
    '#449 inferJsonSchema 应对数组对象元素求交集必填字段',
  )
  // 复用本地目标服务发起带子路径 $.data 的 schema 断言（通过 & 失败）
  const schemaApi = await api('/tp/api/interfaces', {
    method: 'POST',
    body: JSON.stringify({
      name: 'Schema Subpath Check',
      method: 'GET',
      path: '/tp/api/health',
      assertions: [
        {
          type: 'schema',
          expected: JSON.stringify({ type: 'object', required: ['ok'], properties: { ok: { type: 'boolean' } } }),
        },
        { type: 'schema', path: '$.ok', expected: { type: 'boolean' } },
      ],
    }),
  })
  expect(schemaApi.status === 201, `#449 创建带 schema 断言接口应成功，实际 ${schemaApi.status}`)
  const schemaPassRun = await api('/tp/api/execute', {
    method: 'POST',
    body: JSON.stringify({ interfaceId: schemaApi.body.item.id, environmentId: 'ENV-001' }),
  })
  expect(
    schemaPassRun.status === 200 &&
      schemaPassRun.body.run.status === 'passed' &&
      schemaPassRun.body.result.assertions.length === 2 &&
      schemaPassRun.body.result.assertions.every((a) => a.ok),
    `#449 schema 字符串与子路径断言应全部通过，实际: ${JSON.stringify(schemaPassRun.body.result?.assertions)}`,
  )
  const schemaFailPatch = await api(`/tp/api/interfaces/${schemaApi.body.item.id}`, {
    method: 'PATCH',
    body: JSON.stringify({ assertions: [{ type: 'schema', path: '$.ok', expected: { type: 'number' } }] }),
  })
  expect(schemaFailPatch.status === 200, '#449 更新 schema 断言应成功')
  const schemaFailRun = await api('/tp/api/execute', {
    method: 'POST',
    body: JSON.stringify({ interfaceId: schemaApi.body.item.id, environmentId: 'ENV-001' }),
  })
  expect(
    schemaFailRun.status === 200 &&
      schemaFailRun.body.run.status === 'failed' &&
      String(schemaFailRun.body.result.assertions[0]?.message ?? '').includes('$.ok'),
    `#449 schema 子路径断言失败应包含路径提示，实际: ${JSON.stringify(schemaFailRun.body.result?.assertions)}`,
  )

  // #450 功能用例 CSV / Markdown 表格批量导入（dryRun 预览 + 重名跳过 + 真实落库）
  const csvSample = [
    '标题,优先级,前置条件,步骤,预期结果,标签',
    '表格导入登录校验,P1,已有测试账号,"1.输入账号密码;2.点击登录","1.校验通过;2.进入工作台",冒烟/鉴权',
    '表格导入密码错误,P2,已有测试账号,"1.输入错误密码","提示密码错误",异常',
  ].join('\n')
  const csvPreview = await api('/tp/api/cases/import-table', {
    method: 'POST',
    body: JSON.stringify({ text: csvSample, dryRun: true }),
  })
  expect(
    csvPreview.status === 200 && csvPreview.body.format === 'csv' && csvPreview.body.importableCount === 2,
    `#450 CSV dryRun 预览应解析 2 条，实际 ${JSON.stringify(csvPreview.body)}`,
  )
  const csvCommit = await api('/tp/api/cases/import-table', {
    method: 'POST',
    body: JSON.stringify({ text: csvSample, dryRun: false }),
  })
  expect(
    csvCommit.status === 201 &&
      csvCommit.body.importedCount === 2 &&
      csvCommit.body.items[0].structuredSteps?.length === 2,
    `#450 CSV 真实导入应落库 2 条并带结构化步骤，实际 ${JSON.stringify(csvCommit.body)}`,
  )
  const mdSample = [
    '| 标题 | 优先级 | 步骤 | 预期结果 |',
    '| --- | --- | --- | --- |',
    '| 表格导入登录校验 | P1 | 重复项测试 | 应跳过 |',
    '| Markdown新增用例 | P0 | 打开设置页 | 展示配置项 |',
  ].join('\n')
  const mdCommit = await api('/tp/api/cases/import-table', {
    method: 'POST',
    body: JSON.stringify({ text: mdSample, format: 'auto', skipDuplicateTitle: true }),
  })
  expect(
    mdCommit.status === 201 &&
      mdCommit.body.format === 'markdown' &&
      mdCommit.body.importedCount === 1 &&
      mdCommit.body.duplicateCount === 1,
    `#450 Markdown 导入应跳过 1 条重名并新增 1 条，实际 ${JSON.stringify(mdCommit.body)}`,
  )

  // #451 跨模块发版质量评估报告（JSON / Markdown / HTML）
  const readinessJson = await api('/tp/api/release-readiness')
  expect(
    readinessJson.status === 200 &&
      ['READY', 'CONDITIONAL', 'BLOCKED'].includes(readinessJson.body.report?.decision) &&
      Array.isArray(readinessJson.body.report?.reasons),
    `#451 release-readiness JSON 应返回放行结论与依据，实际 ${JSON.stringify(readinessJson.body)}`,
  )
  const readinessMdRes = await fetch(`${base}/tp/api/release-readiness?format=markdown`, {
    headers: { 'x-tp-token': token },
  })
  const readinessMdText = await readinessMdRes.text()
  expect(
    readinessMdRes.status === 200 &&
      readinessMdText.includes('# 发版质量评估报告') &&
      readinessMdText.includes('质量维度汇总'),
    `#451 release-readiness Markdown 导出应包含标题与质量维度汇总，实际 status=${readinessMdRes.status}`,
  )
  const readinessHtmlRes = await fetch(`${base}/tp/api/release-readiness?format=html`, {
    headers: { 'x-tp-token': token },
  })
  const readinessHtmlText = await readinessHtmlRes.text()
  expect(
    readinessHtmlRes.status === 200 &&
      readinessHtmlText.includes('<!doctype html>') &&
      readinessHtmlText.includes('发版质量评估报告'),
    `#451 release-readiness HTML 导出应包含完整 HTML 文档，实际 status=${readinessHtmlRes.status}`,
  )

  // #452 接口编排器步骤分组与单步禁用（跳过执行）
  const groupedScn = await api('/tp/api/scenarios', {
    method: 'POST',
    body: JSON.stringify({
      name: '分组与禁用回归场景',
      steps: [
        { kind: 'wait', name: '被禁用长等待', waitMs: 5000, group: '准备阶段', disabled: true },
        { kind: 'wait', name: '有效短等待', waitMs: 10, group: '主流程', disabled: false },
      ],
    }),
  })
  expect(
    groupedScn.status === 200 &&
      groupedScn.body.item.steps[0].group === '准备阶段' &&
      groupedScn.body.item.steps[0].disabled === true,
    `#452 创建带分组与禁用步骤的场景应成功，实际 ${JSON.stringify(groupedScn.body)}`,
  )
  await api(`/tp/api/scenarios/${groupedScn.body.item.id}`, {
    method: 'PATCH',
    body: JSON.stringify({ status: 'confirmed' }),
  })
  const groupedRun = await api(`/tp/api/scenarios/${groupedScn.body.item.id}/execute`, {
    method: 'POST',
    body: JSON.stringify({ environmentId: 'ENV-001' }),
  })
  expect(
    groupedRun.status === 200 &&
      groupedRun.body.run.status === 'passed' &&
      groupedRun.body.run.steps[0]?.skipped === true &&
      groupedRun.body.run.steps[0]?.ms === 0 &&
      groupedRun.body.run.steps[1]?.skipped !== true,
    `#452 禁用步骤应跳过且耗时 0ms，实际 ${JSON.stringify(groupedRun.body)}`,
  )

  // #453 tp CLI milestone status 与 defect list --open 实测（异步执行，避免阻塞同进程 HTTP server）
  const { promisify: promisify453 } = await import('node:util')
  const execFileAsync453 = promisify453(execFile)
  const cliMilestoneOut = await execFileAsync453(
    process.execPath,
    [join(process.cwd(), 'dist/cli/tp.cjs'), 'milestone', 'status', '--base-url', base, '--token', token],
    { encoding: 'utf8' },
  )
  const cliMilestoneJson = JSON.parse(cliMilestoneOut.stdout)
  expect(
    cliMilestoneJson.ok === true && ['READY', 'CONDITIONAL', 'BLOCKED'].includes(cliMilestoneJson.report?.decision),
    `#453 tp milestone status 应输出发版评估结论，实际 ${cliMilestoneOut.stdout}`,
  )
  const cliDefectOut = await execFileAsync453(
    process.execPath,
    [join(process.cwd(), 'dist/cli/tp.cjs'), 'defect', 'list', '--open', '--base-url', base, '--token', token],
    { encoding: 'utf8' },
  )
  const cliDefectJson = JSON.parse(cliDefectOut.stdout)
  expect(
    cliDefectJson.ok === true && Array.isArray(cliDefectJson.items) && typeof cliDefectJson.total === 'number',
    `#453 tp defect list --open 应返回未关闭缺陷列表，实际 ${cliDefectOut.stdout}`,
  )

  // #454 缺陷里程碑关联、重开计数递增与发版门禁联动
  const msDefect = await api('/tp/api/defects', {
    method: 'POST',
    body: JSON.stringify({
      title: '发版阻断支付超时',
      severity: 'critical',
      milestone: 'v1.20.0-rc1',
    }),
  })
  expect(
    msDefect.status === 201 && msDefect.body.item.milestone === 'v1.20.0-rc1',
    `#454 创建带 milestone 缺陷应成功，实际 ${JSON.stringify(msDefect.body)}`,
  )
  const msReadinessBlocked = await api('/tp/api/release-readiness?milestone=v1.20.0-rc1')
  expect(
    msReadinessBlocked.status === 200 &&
      msReadinessBlocked.body.report.decision === 'BLOCKED' &&
      msReadinessBlocked.body.report.defects.blockingCount >= 1,
    `#454 存在未关闭 critical 缺陷时该里程碑应判 BLOCKED，实际 ${JSON.stringify(msReadinessBlocked.body)}`,
  )
  await api(`/tp/api/defects/${msDefect.body.item.id}`, {
    method: 'PATCH',
    body: JSON.stringify({ status: 'in_progress' }),
  })
  await api(`/tp/api/defects/${msDefect.body.item.id}`, {
    method: 'PATCH',
    body: JSON.stringify({ status: 'resolved' }),
  })
  const reopenedDefect = await api(`/tp/api/defects/${msDefect.body.item.id}`, {
    method: 'PATCH',
    body: JSON.stringify({ status: 'open' }),
  })
  expect(
    reopenedDefect.status === 200 && reopenedDefect.body.item.reopenCount === 1,
    `#454 resolved → open 应自动递增 reopenCount=1，实际 ${JSON.stringify(reopenedDefect.body)}`,
  )

  // #459 缺陷管理 GitHub Issues 轻量双向同步（离线 mock 模式：push 建单 → pull closed → pull reopen）
  const prevGhMock = process.env.TP_GH_SYNC_MOCK
  const prevGhState = process.env.TP_GH_SYNC_MOCK_STATE
  process.env.TP_GH_SYNC_MOCK = '1'
  process.env.TP_GH_SYNC_MOCK_REPO = 'demo-org/demo-repo'
  process.env.TP_GH_SYNC_MOCK_ISSUE = '777'
  try {
    const ghStatusRes = await api('/tp/api/defects/github/status')
    expect(
      ghStatusRes.status === 200 &&
        ghStatusRes.body.available === true &&
        ghStatusRes.body.authenticated === true &&
        ghStatusRes.body.defaultRepo === 'demo-org/demo-repo',
      `#459 gh status 探测异常：${JSON.stringify(ghStatusRes.body)}`,
    )
    const pushGhRes = await api(`/tp/api/defects/${msDefect.body.item.id}/sync-github`, {
      method: 'POST',
      body: JSON.stringify({ mode: 'push' }),
    })
    expect(
      pushGhRes.status === 200 &&
        pushGhRes.body.action === 'pushed' &&
        pushGhRes.body.item.externalSource === 'github' &&
        pushGhRes.body.item.externalRepo === 'demo-org/demo-repo' &&
        pushGhRes.body.item.externalId === '#777' &&
        pushGhRes.body.item.externalState === 'open' &&
        Boolean(pushGhRes.body.item.lastSyncedAt),
      `#459 推送 GitHub Issue 失败：${JSON.stringify(pushGhRes.body)}`,
    )
    process.env.TP_GH_SYNC_MOCK_STATE = 'closed'
    const pullClosedRes = await api(`/tp/api/defects/${msDefect.body.item.id}/sync-github`, {
      method: 'POST',
      body: JSON.stringify({ mode: 'pull' }),
    })
    expect(
      pullClosedRes.status === 200 &&
        pullClosedRes.body.action === 'pulled' &&
        pullClosedRes.body.item.externalState === 'closed' &&
        pullClosedRes.body.item.status === 'closed',
      `#459 拉取远端 closed 状态应同步关闭本地缺陷：${JSON.stringify(pullClosedRes.body)}`,
    )
    process.env.TP_GH_SYNC_MOCK_STATE = 'open'
    const pullReopenRes = await api(`/tp/api/defects/${msDefect.body.item.id}/sync-github`, {
      method: 'POST',
      body: JSON.stringify({ mode: 'pull' }),
    })
    expect(
      pullReopenRes.status === 200 &&
        pullReopenRes.body.item.externalState === 'open' &&
        pullReopenRes.body.item.status === 'open' &&
        pullReopenRes.body.item.reopenCount === 2,
      `#459 拉取远端重新打开应自动重开本地缺陷并递增 reopenCount=2：${JSON.stringify(pullReopenRes.body)}`,
    )
  } finally {
    if (prevGhMock === undefined) delete process.env.TP_GH_SYNC_MOCK
    else process.env.TP_GH_SYNC_MOCK = prevGhMock
    if (prevGhState === undefined) delete process.env.TP_GH_SYNC_MOCK_STATE
    else process.env.TP_GH_SYNC_MOCK_STATE = prevGhState
    delete process.env.TP_GH_SYNC_MOCK_REPO
    delete process.env.TP_GH_SYNC_MOCK_ISSUE
  }

  // #460 Web 多浏览器兼容性矩阵：脚本默认浏览器 + 套件多浏览器矩阵持久化校验
  const matrixScript = await api('/tp/api/webscripts', {
    method: 'POST',
    body: JSON.stringify({
      name: '多浏览器矩阵测试脚本',
      source: 'export default async function ({ page, baseUrl }) { await page.goto(baseUrl) }',
      status: 'confirmed',
      browser: 'firefox',
    }),
  })
  expect(
    matrixScript.status === 201 && matrixScript.body.item.browser === 'firefox',
    `#460 创建指定 browser=firefox 的 Web 脚本失败：${JSON.stringify(matrixScript.body)}`,
  )
  const matrixSuite = await api('/tp/api/suites', {
    method: 'POST',
    body: JSON.stringify({
      name: '多浏览器矩阵套件',
      kind: 'web',
      webScriptIds: [matrixScript.body.item.id],
      browsers: ['chromium', 'firefox', 'webkit'],
    }),
  })
  expect(
    matrixSuite.status === 201 &&
      Array.isArray(matrixSuite.body.item.browsers) &&
      matrixSuite.body.item.browsers.join(',') === 'chromium,firefox,webkit',
    `#460 创建多浏览器 Web 套件失败：${JSON.stringify(matrixSuite.body)}`,
  )
  const badBrowserSuite = await api('/tp/api/suites', {
    method: 'POST',
    body: JSON.stringify({
      name: '非法浏览器套件',
      kind: 'web',
      webScriptIds: [matrixScript.body.item.id],
      browsers: ['ie6'],
    }),
  })
  expect(badBrowserSuite.status === 422, `#460 非法浏览器枚举应返回 422，实际 ${badBrowserSuite.status}`)

  // #500：storageDomain 写前 Zod Schema 校验护栏回归
  {
    const backing = new Map()
    const validated = wrapValidatedDomain({
      table() {
        return {
          get size() {
            return backing.size
          },
          async get(k) {
            return backing.get(k)
          },
          async put(k, v) {
            backing.set(k, v)
          },
          async delete(k) {
            backing.delete(k)
          },
          async *entries() {
            for (const entry of backing.entries()) yield entry
          },
        }
      },
    })
    let blockedCode = ''
    try {
      await validated.table('runs').put('RUN-9999', {
        id: 'RUN-9999',
        kind: 'web',
        request: { method: 'EXPLORE', url: 'http://127.0.0.1:18082' },
        steps: [{ name: 'bad-step', status: 'passed', ms: 10, error: null }],
      })
    } catch (err) {
      blockedCode = err?.code || ''
    }
    expect(
      blockedCode === 'STORAGE_SCHEMA_VIOLATION',
      `#500 畸形 Run 写入应抛出 STORAGE_SCHEMA_VIOLATION，实际 ${blockedCode}`,
    )
    expect(backing.size === 0, '#500 校验失败的记录不得写入底层存储')
  }

  // P0-2 (#507)：标题为 dsh-testpilot 的新工作区不得再落到默认工作区 PROJ-001，必须严格隔离。
  {
    const sameTitleHeaders = {
      'x-tp-workspace': 'ws-same-title-isolated',
      'x-tp-workspace-name': encodeURIComponent('dsh-testpilot'),
    }
    const whoamiSameTitle = await api('/tp/api/whoami', { headers: sameTitleHeaders })
    expect(
      whoamiSameTitle.status === 200 && whoamiSameTitle.body.projectId === 'ws-same-title-isolated',
      `标题为 dsh-testpilot 的新工作区不应映射到 PROJ-001，实际：${JSON.stringify(whoamiSameTitle.body)}`,
    )
    const defaultDocs = await api('/tp/api/docs')
    expect(
      defaultDocs.status === 200 && (defaultDocs.body.items?.length ?? 0) > 0,
      '默认工作区 PROJ-001 应存在历史文档用于隔离对照',
    )
    const sameTitleDocs = await api('/tp/api/docs', { headers: sameTitleHeaders })
    expect(
      sameTitleDocs.status === 200 && (sameTitleDocs.body.items?.length ?? 0) === 0,
      `新建同名工作区不应看到 PROJ-001 文档，实际看到 ${sameTitleDocs.body.items?.length ?? -1} 条`,
    )
    const createdIsolated = await api('/tp/api/docs', {
      method: 'POST',
      headers: sameTitleHeaders,
      body: JSON.stringify({ title: 'P0-2 同名工作区隔离文档', format: 'md', content: 'isolated' }),
    })
    expect(
      createdIsolated.status === 201 && createdIsolated.body.item?.projectId === 'ws-same-title-isolated',
      `同名工作区写入文档的 projectId 应为 ws-same-title-isolated，实际：${JSON.stringify(createdIsolated.body.item)}`,
    )
    // 一次性迁移函数单测：旧用户有 registered-workspaces 时锁定原 ID；全新安装固化 null。
    const makeMiniDomain = (initSettings = {}) => {
      const map = new Map(Object.entries(initSettings))
      return {
        map,
        table() {
          return {
            get size() {
              return map.size
            },
            async get(k) {
              return map.get(k)
            },
            async put(k, v) {
              map.set(k, v)
            },
            async delete(k) {
              map.delete(k)
            },
            async *entries() {
              for (const e of map.entries()) yield e
            },
          }
        },
      }
    }
    const fresh = makeMiniDomain()
    const freshMapped = await migrateLegacyDefaultWorkspaceMap(fresh)
    expect(
      freshMapped === null && fresh.map.get('legacy-default-workspace-map')?.value?.workspaceId === null,
      '全新安装应固化 null 映射',
    )
    const upgraded = makeMiniDomain({
      'registered-workspaces': { key: 'registered-workspaces', value: { workspaceIds: ['ws-other', 'ws-old-main'] } },
    })
    const upgradedMapped = await migrateLegacyDefaultWorkspaceMap(upgraded, {
      async get(id) {
        return id === 'ws-old-main' ? { id, title: 'dsh-testpilot' } : { id, title: 'other' }
      },
    })
    expect(upgradedMapped === 'ws-old-main', `升级迁移应锁定原工作区 ID，实际 ${upgradedMapped}`)
    const secondRun = await migrateLegacyDefaultWorkspaceMap(upgraded, {
      async get(id) {
        return { id, title: 'renamed' }
      },
    })
    expect(secondRun === 'ws-old-main', '重复启动迁移应保持幂等')
    console.log('- P0-2 (#507): 同名 dsh-testpilot 工作区隔离与一次性迁移映射验证 ok')
  }

  server.close()

  if (ctx.ownedTargetProc) {
    try {
      ctx.ownedTargetProc.kill()
    } catch {
      /* ignore */
    }
  }
  rmSync(artifactsDir, { recursive: true, force: true })
  expect(ctx.disposed === false, 'effect 未执行不应触发 dispose')
}
