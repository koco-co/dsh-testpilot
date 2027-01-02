/**
 * Web 自动化 W2/W6/W7 后端契约与视频 Range 流单测。
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { startFakeHost } from '../helpers/fake-host.mjs'

test('W2/W6/W7：登录态凭据保护、回收站/保存套件、schema 校验与 Range 206 视频流', async () => {
  const host = await startFakeHost()
  try {
    const json = (path, method = 'GET', body) =>
      host.api(path, {
        method,
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      })

    // 1. 可复用登录态：密码仅走 credentials 引用，不落明文
    const createdState = await json('/tp/api/web/login-states', 'POST', {
      name: '买家登录',
      roleLabel: '买家',
      loginUrl: 'http://127.0.0.1:4173/login',
      accountHint: 'user01',
      password: 'SuperSecretPassword!1',
    })
    assert.equal(createdState.status, 201, JSON.stringify(createdState.body))
    const stateId = createdState.body.item.id
    assert.equal(createdState.body.item.hasSecret, true)
    assert.ok(createdState.body.item.secretCredentialRef)
    assert.ok(!JSON.stringify(createdState.body).includes('SuperSecretPassword!1'))
    const storedState = host.tables.get('webloginstates')?.get(stateId)
    if (storedState) assert.ok(!JSON.stringify(storedState).includes('SuperSecretPassword!1'))

    // 无 uiNonce DELETE 登录态 -> 403
    assert.equal((await host.tokenOnly(`/tp/api/web/login-states/${stateId}`, { method: 'DELETE' })).status, 403)

    // 2. W2 用例库：绑定登录态/模块 -> 引用禁删 409 -> 移入回收站/恢复 -> 保存套件
    const s1 = await json('/tp/api/webscripts', 'POST', {
      name: '首页搜索断言',
      source: 'export default async function ({ page, baseUrl, step, assert }) { await step("打开", async () => { await page.goto(baseUrl) }); assert(true, "ok") }',
      status: 'confirmed',
      originKind: 'manual',
      loginStateId: stateId,
      moduleId: 'MOD-001',
    })
    assert.equal(s1.status, 201, JSON.stringify(s1.body))
    const sid = s1.body.item.id

    // 登录态被脚本引用时删除返回 409
    assert.equal((await json(`/tp/api/web/login-states/${stateId}`, 'DELETE')).status, 409)

    // 移入回收站 -> save-suite 拒绝 -> 恢复 -> save-suite 成功
    const trashed = await json(`/tp/api/webscripts/${sid}/trash`, 'POST', {})
    assert.equal(trashed.status, 200)
    assert.ok(trashed.body.item.deletedAt)
    assert.equal(
      (await json('/tp/api/webscripts/save-suite', 'POST', { name: '测试套件', webScriptIds: [sid] })).status,
      404,
    )
    const restored = await json(`/tp/api/webscripts/${sid}/restore`, 'POST', {})
    assert.equal(restored.status, 200)
    assert.equal(restored.body.item.deletedAt, null)

    const savedSuite = await json('/tp/api/webscripts/save-suite', 'POST', {
      name: '核心冒烟套件',
      webScriptIds: [sid],
      browsers: ['chromium'],
    })
    assert.equal(savedSuite.status, 201, JSON.stringify(savedSuite.body))
    assert.equal(savedSuite.body.item.kind, 'web')
    assert.deepEqual(savedSuite.body.item.webScriptIds, [sid])

    // 无 uiNonce 彻底删除脚本 -> 403
    assert.equal((await host.tokenOnly(`/tp/api/webscripts/${sid}`, { method: 'DELETE' })).status, 403)

    // 3. W6/W7 runStepSchema 与 batchRunSchema 落库校验（wrapValidatedDomain）
    const runRecord = {
      id: 'RUN-099',
      projectId: 'PROJ-001',
      kind: 'web',
      interfaceId: null,
      environmentId: null,
      request: { method: 'GET', url: `web://${sid}`, headers: {}, body: null },
      response: null,
      assertions: [],
      extracted: {},
      browser: 'chromium',
      replayMode: 'script',
      evidenceLevel: 'standard',
      deviceMode: 'pc',
      loginStateId: stateId,
      videoArtifact: 'video/run.webm',
      livePreviewArtifact: 'screenshots/live.png',
      steps: [
        {
          index: 0,
          nodeId: 'N1',
          name: '打开首页',
          kind: 'web',
          status: 'passed',
          statusCode: null,
          ms: 520,
          assertions: [],
          extracted: {},
          actionKind: 'goto',
          targetElement: 'https://shop.mstest.vip/',
          beforeUrl: 'about:blank',
          afterUrl: 'https://shop.mstest.vip/',
          beforeScreenshot: 'screenshots/step-01-before.png',
          afterScreenshot: 'screenshots/step-01-after.png',
          timing: { waitMs: 120, actionMs: 280, screenshotMs: 120 },
          stepLogs: ['12:00:00 · step-start · 打开首页', '12:00:01 · step-end · passed (520ms)'],
          error: null,
        },
      ],
      artifacts: ['screenshots/step-01-before.png', 'screenshots/step-01-after.png', 'video/run.webm'],
      artifactsDir: null,
      defectId: null,
      analysis: null,
      status: 'passed',
      error: null,
      startedAt: '2027-01-02T00:00:00.000Z',
      finishedAt: '2027-01-02T00:00:01.000Z',
      createdAt: '2027-01-02T00:00:00.000Z',
      updatedAt: '2027-01-02T00:00:01.000Z',
      createdBy: 'human',
    }
    if (!host.tables.has('runs')) host.tables.set('runs', new Map())
    host.tables.get('runs').set('RUN-099', runRecord)
    const batchRecord = {
      id: 'BRUN-W6-TEST',
      projectId: 'PROJ-001',
      kind: 'suite',
      scope: 'web',
      suiteId: savedSuite.body.item.id,
      status: 'passed',
      childRunIds: ['RUN-099'],
      counts: { total: 1, passed: 1, failed: 0, canceled: 0, interrupted: 0 },
      batchName: '冒烟批次 #1',
      replayMode: 'script',
      evidenceLevel: 'standard',
      headless: true,
      browsers: ['chromium'],
      dataSetCount: 2,
      loginStateId: stateId,
      createdAt: '2027-01-02T00:00:00.000Z',
      updatedAt: '2027-01-02T00:00:01.000Z',
      finishedAt: '2027-01-02T00:00:01.000Z',
    }
    if (!host.tables.has('batchruns')) host.tables.set('batchruns', new Map())
    host.tables.get('batchruns').set('BRUN-W6-TEST', batchRecord)
    const live = await json('/tp/api/batch-runs/BRUN-W6-TEST/live')
    assert.equal(live.status, 200, JSON.stringify(live.body))
    assert.equal(live.body.items.length, 1)
    assert.equal(live.body.items[0].videoArtifact, 'video/run.webm')

    // 4. Range 206 视频流支持（经真实 /tp/api/artifacts 路由）
    const videoDir = join(host.env.dir, 'artifacts', 'runs', 'RUN-099', 'video')
    mkdirSync(videoDir, { recursive: true })
    writeFileSync(join(videoDir, 'run.webm'), Buffer.from('0123456789abcdef'))
    const res = await fetch(
      `${host.base}/tp/api/artifacts/RUN-099/video/run.webm?token=${encodeURIComponent(host.token)}`,
      { headers: { range: 'bytes=0-7' } },
    )
    assert.equal(res.status, 206)
    assert.equal(res.headers.get('content-type'), 'video/webm')
    assert.equal(res.headers.get('content-range'), 'bytes 0-7/16')
    assert.equal(await res.text(), '01234567')
  } finally {
    await host.close()
  }
})
