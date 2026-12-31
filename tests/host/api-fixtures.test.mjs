/**
 * A13 公共测试夹具：草稿/确认权限、变量清单、引用图约束、嵌套展开与真实清理顺序。
 */
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import test from 'node:test'
import { startFakeHost } from '../helpers/fake-host.mjs'

async function createInterface(host, name, path) {
  const res = await host.api('/tp/api/interfaces', {
    method: 'POST',
    body: JSON.stringify({ name, method: 'GET', path, module: 'A13 夹具', summary: 'A13', status: 'confirmed' }),
  })
  assert.equal(res.status, 201, JSON.stringify(res.body))
  return res.body.item
}

async function createFixture(host, body) {
  const res = await host.api('/tp/api/fixtures', { method: 'POST', body: JSON.stringify(body) })
  assert.equal(res.status, 201, JSON.stringify(res.body))
  return res.body.item
}

test('A13 夹具草稿与确认权限、产出变量校验、引用图防环与删除保护', async () => {
  const host = await startFakeHost()
  try {
    const base = await createFixture(host, {
      name: 'A13 基础夹具',
      steps: [{ kind: 'wait', name: '准备', waitMs: 1 }],
      afterSteps: [{ kind: 'wait', name: '清理', waitMs: 1 }],
      outputs: [' token ', 'order_id', 'token', '   '],
    })
    assert.equal(base.status, 'confirmed')
    assert.deepEqual(base.outputs, ['token', 'order_id'])

    const invalid = await host.api('/tp/api/fixtures', {
      method: 'POST',
      body: JSON.stringify({ name: 'A13 非法变量', steps: [], outputs: ['1bad-name'] }),
    })
    assert.equal(invalid.status, 422)
    assert.match(String(invalid.body.error), /产出变量名不合法/)

    const child = await createFixture(host, {
      name: 'A13 引用夹具',
      steps: [{ kind: 'fixture_ref', fixtureId: base.id, name: '引用基础夹具' }],
    })
    assert.equal(child.steps[0].kind, 'fixture_ref')
    assert.equal(child.steps[0].fixtureId, base.id)

    const selfRef = await host.api(`/tp/api/fixtures/${base.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ steps: [{ kind: 'fixture_ref', fixtureId: base.id, name: '自引用' }] }),
    })
    assert.equal(selfRef.status, 422)
    assert.match(String(selfRef.body.error), /不能引用自身/)

    const cycle = await host.api(`/tp/api/fixtures/${base.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ steps: [{ kind: 'fixture_ref', fixtureId: child.id, name: '形成循环' }] }),
    })
    assert.equal(cycle.status, 422)
    assert.match(String(cycle.body.error), /循环/)

    const referenced = await host.api(`/tp/api/fixtures/${base.id}`, { method: 'DELETE' })
    assert.equal(referenced.status, 409)
    assert.match(String(referenced.body.error), /正被引用/)
    assert.match(String(referenced.body.error), new RegExp(child.id))

    const draftRes = await host.tokenOnly('/tp/api/fixtures', {
      method: 'POST',
      headers: { 'x-tp-cli': '1' },
      body: JSON.stringify({ name: 'A13 AI 草稿', status: 'draft', steps: [{ kind: 'wait', waitMs: 1 }] }),
    })
    assert.equal(draftRes.status, 201, JSON.stringify(draftRes.body))
    assert.equal(draftRes.body.item.status, 'draft')
    const draft = draftRes.body.item

    const draftWithRef = await host.api(`/tp/api/fixtures/${draft.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ steps: [{ kind: 'fixture_ref', fixtureId: base.id, name: '草稿引用' }] }),
    })
    assert.equal(draftWithRef.status, 200, JSON.stringify(draftWithRef.body))
    assert.equal(draftWithRef.body.item.status, 'draft')
    assert.equal(draftWithRef.body.item.steps[0].kind, 'fixture_ref')
    assert.equal(draftWithRef.body.item.steps[0].fixtureId, base.id)

    const aiConfirm = await host.tokenOnly(`/tp/api/fixtures/${draft.id}/confirm`, {
      method: 'POST',
      headers: { 'x-tp-cli': '1' },
      body: JSON.stringify({ expectedVersion: draftWithRef.body.item.version ?? 1 }),
    })
    assert.equal(aiConfirm.status, 403, JSON.stringify(aiConfirm.body))

    const confirmed = await host.api(`/tp/api/fixtures/${draft.id}/confirm`, {
      method: 'POST',
      body: JSON.stringify({ expectedVersion: draftWithRef.body.item.version ?? 1 }),
    })
    assert.equal(confirmed.status, 200, JSON.stringify(confirmed.body))
    assert.equal(confirmed.body.item.status, 'confirmed')

    const again = await host.api(`/tp/api/fixtures/${draft.id}/confirm`, {
      method: 'POST',
      body: JSON.stringify({ expectedVersion: confirmed.body.item.version ?? 1 }),
    })
    assert.equal(again.status, 409)

    const draft2 = await createFixture(host, {
      name: 'A13 待确认夹具',
      status: 'draft',
      steps: [{ kind: 'wait', waitMs: 1 }],
    })
    const bindDraft = await host.api('/tp/api/scenarios', {
      method: 'POST',
      body: JSON.stringify({ name: 'A13 绑定草稿', fixtureId: draft2.id, steps: [] }),
    })
    assert.equal(bindDraft.status, 422)
    assert.match(String(bindDraft.body.error), /尚未确认/)

    const nodeRef = await host.api('/tp/api/scenarios', {
      method: 'POST',
      body: JSON.stringify({
        name: 'A13 节点流引用拒绝',
        steps: [{ kind: 'fixture_ref', fixtureId: base.id, name: '非法节点' }],
      }),
    })
    assert.equal(nodeRef.status, 422)
    assert.match(String(nodeRef.body.error), /节点流步骤不支持夹具引用/)
  } finally {
    await host.close()
  }
})

test('A13 节点流真实执行：登录与父子夹具依次展开、变量提取供节点流使用、成功与失败均清理', async () => {
  const requests = []
  const server = createServer((req, res) => {
    req.resume()
    requests.push(req.url ?? '')
    res.writeHead(req.url === '/fail' ? 500 : 200, { 'content-type': 'application/json' })
    if (req.url === '/parent-seed') res.end(JSON.stringify({ token: 'tok-a13' }))
    else res.end(JSON.stringify({ ok: true }))
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const baseUrl = `http://127.0.0.1:${server.address().port}`
  const host = await startFakeHost()
  try {
    const paths = {
      loginSeed: '/login-seed',
      loginClean: '/login-clean',
      parentSeed: '/parent-seed',
      parentClean: '/parent-clean',
      childSeed: '/child-seed',
      childClean: '/child-clean',
      verify: '/verify?token={{token}}',
      fail: '/fail',
    }
    const interfaces = {}
    for (const [key, path] of Object.entries(paths)) {
      interfaces[key] = await createInterface(host, `A13 ${key}`, path)
    }
    const child = await createFixture(host, {
      name: 'A13 子夹具',
      steps: [{ kind: 'request', interfaceId: interfaces.childSeed.id, name: '子准备' }],
      afterSteps: [{ kind: 'request', interfaceId: interfaces.childClean.id, name: '子清理' }],
    })
    const parent = await createFixture(host, {
      name: 'A13 父夹具',
      steps: [
        {
          kind: 'request',
          interfaceId: interfaces.parentSeed.id,
          name: '父准备',
          extracts: [{ name: 'token', from: 'jsonpath', expr: '$.token' }],
        },
        { kind: 'fixture_ref', fixtureId: child.id, name: '嵌套子夹具' },
      ],
      afterSteps: [{ kind: 'request', interfaceId: interfaces.parentClean.id, name: '父清理' }],
    })
    const login = await createFixture(host, {
      name: 'A13 登录夹具',
      steps: [{ kind: 'request', interfaceId: interfaces.loginSeed.id, name: '登录准备' }],
      afterSteps: [{ kind: 'request', interfaceId: interfaces.loginClean.id, name: '登录清理' }],
    })
    const envRes = await host.api('/tp/api/environments', {
      method: 'POST',
      body: JSON.stringify({
        name: 'A13 本地靶机环境',
        baseUrl,
        variables: [],
        authConfig: { type: 'login_fixture', fixtureId: login.id },
      }),
    })
    assert.ok([200, 201].includes(envRes.status), JSON.stringify(envRes.body))
    const env = envRes.body.item

    const success = await host.api('/tp/api/scenarios', {
      method: 'POST',
      body: JSON.stringify({
        name: 'A13 夹具成功流程',
        fixtureId: parent.id,
        steps: [
          {
            kind: 'request',
            interfaceId: interfaces.verify.id,
            name: '使用夹具变量验证',
            assertions: [{ type: 'status', expected: 200 }],
          },
        ],
      }),
    })
    assert.equal(success.status, 200, JSON.stringify(success.body))
    const successConfirm = await host.api(`/tp/api/scenarios/${success.body.item.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ status: 'confirmed' }),
    })
    assert.equal(successConfirm.status, 200, JSON.stringify(successConfirm.body))
    const run = await host.api(`/tp/api/scenarios/${success.body.item.id}/execute`, {
      method: 'POST',
      body: JSON.stringify({ environmentId: env.id, timeoutMs: 8000 }),
    })
    assert.equal(run.status, 200, JSON.stringify(run.body))
    assert.equal(run.body.result.status, 'passed', JSON.stringify(run.body.result))
    assert.deepEqual(requests, [
      '/login-seed',
      '/parent-seed',
      '/child-seed',
      '/verify?token=tok-a13',
      '/parent-clean',
      '/child-clean',
      '/login-clean',
    ])
    assert.deepEqual(
      run.body.result.steps.map((step) => step.name),
      [
        '登录鉴权·登录准备',
        '夹具·父准备',
        '夹具·子准备',
        '使用夹具变量验证',
        '清理·父清理',
        '清理·子清理',
        '清理·登录清理',
      ],
    )

    requests.length = 0
    const failing = await host.api('/tp/api/scenarios', {
      method: 'POST',
      body: JSON.stringify({
        name: 'A13 夹具失败清理',
        fixtureId: parent.id,
        steps: [
          {
            kind: 'request',
            interfaceId: interfaces.fail.id,
            name: '失败步骤',
            assertions: [{ type: 'status', expected: 200 }],
          },
        ],
      }),
    })
    assert.equal(failing.status, 200, JSON.stringify(failing.body))
    const failingConfirm = await host.api(`/tp/api/scenarios/${failing.body.item.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ status: 'confirmed' }),
    })
    assert.equal(failingConfirm.status, 200, JSON.stringify(failingConfirm.body))
    const failedRun = await host.api(`/tp/api/scenarios/${failing.body.item.id}/execute`, {
      method: 'POST',
      body: JSON.stringify({ environmentId: env.id, timeoutMs: 8000 }),
    })
    assert.equal(failedRun.status, 200, JSON.stringify(failedRun.body))
    assert.equal(failedRun.body.result.status, 'failed', JSON.stringify(failedRun.body.result))
    assert.deepEqual(
      requests.slice(-3),
      ['/parent-clean', '/child-clean', '/login-clean'],
      `失败后仍应按父→子→登录顺序清理：${requests.join(', ')}`,
    )
  } finally {
    await host.close()
    server.closeAllConnections?.()
    await new Promise((resolve) => server.close(resolve))
  }
})
