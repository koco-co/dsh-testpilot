/**
 * Web 自动化 W1/W3/W4/W5 契约单测：
 * - 定时调度启用与 DELETE 强制 uiNonce（403）
 * - 非法 cron 返回 422
 * - h5-webkit 默认视口 390×844
 * - 自主测试运行暂停/继续/停止状态流转
 * - 一键转自动化用例草稿（originKind: 'autonomous', status: 'draft'）
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { startFakeHost } from '../helpers/fake-host.mjs'

test('W3/W4/W5：自主测试任务安全护栏、h5-webkit 视口、控制流转与转用例草稿', async () => {
  const host = await startFakeHost()
  try {
    const json = (path, method = 'GET', body) =>
      host.api(path, {
        method,
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      })

    // 1. 创建 H5 WebKit 任务：自动套用 390×844 视口
    const createdH5 = await json('/tp/api/web/auto-tasks', 'POST', {
      name: 'H5 商品浏览核对',
      goal: '在手机视口下打开首页并核对列表接口',
      settings: { deviceMode: 'h5-webkit' },
    })
    assert.equal(createdH5.status, 201, JSON.stringify(createdH5.body))
    const h5Task = createdH5.body.item
    assert.match(h5Task.id, /^WTASK-\d{3,}$/)
    assert.equal(h5Task.settings.deviceMode, 'h5-webkit')
    assert.equal(h5Task.settings.viewportWidth, 390)
    assert.equal(h5Task.settings.viewportHeight, 844)

    // 2. 非法 cron 返回 422
    const badCron = await json('/tp/api/web/auto-tasks', 'POST', {
      name: '非法定时任务',
      goal: '测试 cron 校验',
      schedule: { enabled: false, cron: 'invalid cron' },
    })
    assert.equal(badCron.status, 422, JSON.stringify(badCron.body))

    // 3. 无 uiNonce 启用定时调度返回 403
    const unauthSched = await host.tokenOnly('/tp/api/web/auto-tasks', {
      method: 'POST',
      body: JSON.stringify({
        name: '未授权定时任务',
        goal: '测试人工红线',
        schedule: { enabled: true, cron: '0 2 * * *' },
      }),
    })
    assert.equal(unauthSched.status, 403, JSON.stringify(unauthSched.body))

    const unauthPatchSched = await host.tokenOnly(`/tp/api/web/auto-tasks/${h5Task.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ schedule: { enabled: true, cron: '0 3 * * *' } }),
    })
    assert.equal(unauthPatchSched.status, 403, JSON.stringify(unauthPatchSched.body))

    // 4. 带 uiNonce 可合法启用定时调度
    const okSched = await json(`/tp/api/web/auto-tasks/${h5Task.id}`, 'PATCH', {
      schedule: { enabled: true, cron: '0 3 * * *' },
    })
    assert.equal(okSched.status, 200, JSON.stringify(okSched.body))
    assert.equal(okSched.body.item.schedule.enabled, true)

    // 5. 模拟一条运行中的 WRUN 测暂停 -> 继续 -> 停止状态机
    if (!host.tables.has('webautoruns')) host.tables.set('webautoruns', new Map())
    const runRecord = {
      id: 'WRUN-901',
      projectId: 'PROJ-001',
      taskId: h5Task.id,
      artifactRunId: null,
      goal: h5Task.goal,
      environmentId: null,
      loginStateId: null,
      deviceMode: 'h5-webkit',
      phase: 'executing',
      status: 'running',
      stepBudget: { used: 1, max: 10 },
      liveUrl: 'https://shop.mstest.vip/',
      lastEvidenceAt: '2027-01-02T00:00:00.000Z',
      liveScreenshot: 'screenshots/live.png',
      plannedScenarios: [
        { id: 'S1', title: '打开首页', expected: '渲染商品列表', action: 'goto', path: '/', status: 'passed' },
      ],
      testPointResults: [
        {
          id: 'S1',
          title: '首页加载核对',
          expected: '展示商品与分类',
          actualPage: '已展示商品列表',
          actualApi: 'GET /api/products 200',
          crossCheck: 'match',
          status: 'passed',
          stepIndex: 0,
        },
      ],
      findings: [],
      screenshots: [],
      dataSummary: { executedCount: 1, crossMatchCount: 1 },
      logs: [],
      summary: '核对一致',
      model: 'deepseek/deepseek-v4.1-flash',
      startedAt: '2027-01-02T00:00:00.000Z',
      finishedAt: null,
      error: null,
      createdAt: '2027-01-02T00:00:00.000Z',
      updatedAt: '2027-01-02T00:00:00.000Z',
      createdBy: 'human',
    }
    host.tables.get('webautoruns').set('WRUN-901', runRecord)

    const paused = await json('/tp/api/web/auto-runs/WRUN-901/control', 'POST', { action: 'pause' })
    assert.equal(paused.status, 200)
    assert.equal(paused.body.item.status, 'paused')
    assert.equal(paused.body.item.phase, 'paused')

    const resumed = await json('/tp/api/web/auto-runs/WRUN-901/control', 'POST', { action: 'resume' })
    assert.equal(resumed.status, 200)
    assert.equal(resumed.body.item.status, 'running')

    const stopped = await json('/tp/api/web/auto-runs/WRUN-901/control', 'POST', { action: 'stop' })
    assert.equal(stopped.status, 200)
    assert.equal(stopped.body.item.status, 'stopped')
    assert.equal(stopped.body.item.phase, 'stopped')

    // 6. 一键转自动化用例草稿（originKind: 'autonomous', status: 'draft'）
    const converted = await json('/tp/api/web/auto-runs/WRUN-901/convert-case', 'POST', {
      resultIndex: 0,
      name: '首页浏览核对草稿',
    })
    assert.equal(converted.status, 201, JSON.stringify(converted.body))
    assert.match(converted.body.item.id, /^WEB-\d{3,}$/)
    assert.equal(converted.body.item.originKind, 'autonomous')
    assert.equal(converted.body.item.status, 'draft')
    assert.equal(converted.body.item.browser, 'webkit')
    assert.ok(converted.body.item.source.includes('export default async function'))

    const updatedRun = await json('/tp/api/web/auto-runs/WRUN-901')
    assert.equal(updatedRun.body.item.testPointResults[0].convertedScriptId, converted.body.item.id)

    // 7. 无 uiNonce DELETE 自主测试任务 -> 403；带 uiNonce -> 200
    assert.equal(
      (await host.tokenOnly(`/tp/api/web/auto-tasks/${h5Task.id}`, { method: 'DELETE' })).status,
      403,
    )
    assert.equal((await json(`/tp/api/web/auto-tasks/${h5Task.id}`, 'DELETE')).status, 200)
  } finally {
    await host.close()
  }
})
