/**
 * A22 回归单测：
 * 1. 非 API（Web/App）未真实复跑时绝不伪造 status: 'passed'（返回 blocked，verifyRun: null）；
 * 2. 自愈生效（apply）后自动沉淀经验记录到知识库（channel: 'AI自愈沉淀'）。
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { startFakeHost } from '../helpers/fake-host.mjs'

const now = '2027-01-02T00:00:00.000Z'

function put(host, table, id, row) {
  host.tables.get(table).set(id, row)
}

test('A22 非 API 无法真实复跑时不伪造 passed，且自愈 apply 自动沉淀经验', async () => {
  const host = await startFakeHost()
  try {
    // 1. 缺失脚本的 web 运行 -> 必须返回 blocked，绝不伪造 passed
    put(host, 'runs', 'RUN-801', {
      id: 'RUN-801',
      projectId: 'PROJ-001',
      kind: 'web',
      artifactsDir: null,
      interfaceId: null,
      environmentId: null,
      dataRow: null,
      request: { method: 'GET', url: 'web://WEB-404', headers: {}, body: null },
      response: null,
      assertions: [],
      extracted: {},
      steps: [],
      artifacts: [],
      defectId: null,
      analysis: null,
      status: 'failed',
      error: '元素未找到',
      startedAt: now,
      finishedAt: now,
      createdAt: now,
      updatedAt: now,
      createdBy: 'human',
    })
    const webBlocked = await host.api('/tp/api/runs/RUN-801/self-heal', { method: 'POST', body: '{}' })
    assert.equal(webBlocked.status, 200, JSON.stringify(webBlocked.body))
    assert.equal(webBlocked.body.status, 'blocked')
    assert.equal(webBlocked.body.verifyRun, null)

    // 2. APP 运行无真实执行器 -> 同样返回 blocked，绝不伪造 passed
    put(host, 'runs', 'RUN-802', {
      id: 'RUN-802',
      projectId: 'PROJ-001',
      kind: 'app',
      artifactsDir: null,
      interfaceId: null,
      environmentId: null,
      dataRow: null,
      request: { method: 'GET', url: 'app://APP-001', headers: {}, body: null },
      response: null,
      assertions: [],
      extracted: {},
      steps: [],
      artifacts: [],
      defectId: null,
      analysis: null,
      status: 'failed',
      error: '控件超时',
      startedAt: now,
      finishedAt: now,
      createdAt: now,
      updatedAt: now,
      createdBy: 'human',
    })
    const appBlocked = await host.api('/tp/api/runs/RUN-802/self-heal', { method: 'POST', body: '{}' })
    assert.equal(appBlocked.status, 200, JSON.stringify(appBlocked.body))
    assert.equal(appBlocked.body.status, 'blocked')
    assert.equal(appBlocked.body.verifyRun, null)

    // 3. 自愈生效 apply -> 自动沉淀经验记录到 experiences
    put(host, 'scenarios', 'SCN-801', {
      id: 'SCN-801',
      projectId: 'PROJ-001',
      name: '自愈经验沉淀测试场景',
      description: '',
      fixtureId: null,
      steps: [
        {
          nodeId: 'N1',
          name: '查询',
          kind: 'request',
          interfaceId: null,
          waitMs: 0,
          body: null,
          assertions: [{ type: 'jsonpath', path: '$.code', expected: 99999 }],
          extracts: [],
        },
      ],
      status: 'confirmed',
      version: 1,
      createdAt: now,
      updatedAt: now,
      createdBy: 'human',
    })
    put(host, 'runs', 'RUN-803', {
      id: 'RUN-803',
      projectId: 'PROJ-001',
      kind: 'scenario',
      artifactsDir: null,
      interfaceId: null,
      environmentId: null,
      dataRow: null,
      request: { method: 'GET', url: 'scenario://SCN-801', headers: {}, body: null },
      response: null,
      assertions: [],
      extracted: {},
      steps: [],
      artifacts: [],
      defectId: null,
      analysis: null,
      status: 'failed',
      error: '断言 code===99999 失败',
      startedAt: now,
      finishedAt: now,
      createdAt: now,
      updatedAt: now,
      createdBy: 'human',
    })
    put(host, 'runs', 'RUN-804', {
      id: 'RUN-804',
      projectId: 'PROJ-001',
      kind: 'scenario',
      artifactsDir: null,
      interfaceId: null,
      environmentId: null,
      dataRow: null,
      request: { method: 'GET', url: 'scenario://SCN-801', headers: {}, body: null },
      response: null,
      assertions: [],
      extracted: {},
      steps: [],
      artifacts: [],
      defectId: null,
      analysis: null,
      status: 'passed',
      error: null,
      isTrialRun: true,
      selfHealCopyOf: 'RUN-803',
      selfHealAttempt: 1,
      selfHealStatus: 'passed',
      selfHealSummary: '修正过期断言期望值 99999 -> 0',
      selfHealPatchDescription: '将 $.code 期望值从 99999 改为 0',
      selfHealPatchedScenario: {
        ...host.tables.get('scenarios').get('SCN-801'),
        steps: [
          {
            ...host.tables.get('scenarios').get('SCN-801').steps[0],
            assertions: [{ type: 'jsonpath', path: '$.code', expected: 0 }],
          },
        ],
      },
      startedAt: now,
      finishedAt: now,
      createdAt: now,
      updatedAt: now,
      createdBy: 'human',
    })
    const apply = await host.api('/tp/api/runs/RUN-804/self-heal/apply', { method: 'POST', body: '{}' })
    assert.equal(apply.status, 200, JSON.stringify(apply.body))
    assert.ok(apply.body.experienceId, '自愈生效须自动返回 experienceId')
    const exps = await host.api('/tp/api/experiences')
    assert.equal(exps.status, 200)
    const exp = exps.body.items.find((e) => e.id === apply.body.experienceId)
    assert.ok(exp, '知识库应已写入自愈经验')
    assert.equal(exp.channel, 'AI自愈沉淀')
    assert.match(exp.content, /99999 -> 0/)
  } finally {
    await host.close()
  }
})
