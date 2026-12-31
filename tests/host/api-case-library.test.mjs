/**
 * 用例库 A10 单测：协议用例建单校验、草稿禁止执行、确认后真实运行并回传 sourceCaseId、关联测试点。
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { createServer } from 'node:http'
import { startFakeHost } from '../helpers/fake-host.mjs'

test('用例库：协议用例创建校验、草稿禁跑与确认后执行记录 sourceCaseId', async () => {
  const server = createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ ok: true, path: req.url }))
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const port = server.address().port
  const host = await startFakeHost()
  try {
    const env = await host.api('/tp/api/environments', {
      method: 'POST',
      body: JSON.stringify({ name: 'A10 本地环境', baseUrl: `http://127.0.0.1:${port}`, variables: [] }),
    })
    assert.equal(env.status, 201)
    const iface = await host.api('/tp/api/interfaces', {
      method: 'POST',
      body: JSON.stringify({
        name: 'A10 健康检查',
        method: 'GET',
        path: '/health',
        module: '系统',
        summary: '',
        status: 'confirmed',
      }),
    })
    assert.equal(iface.status, 201)
    const caseCreated = await host.api('/tp/api/cases', {
      method: 'POST',
      body: JSON.stringify({
        title: 'A10 接口用例',
        kind: 'api',
        priority: 'P1',
        steps: ['调用健康检查'],
        interfaceId: iface.body.item.id,
      }),
    })
    assert.equal(caseCreated.status, 201)
    const caseId = caseCreated.body.item.id

    const draftRun = await host.api(`/tp/api/cases/${caseId}/run`, {
      method: 'POST',
      body: JSON.stringify({ environmentId: env.body.item.id }),
    })
    assert.equal(draftRun.status, 422)
    assert.ok(JSON.stringify(draftRun.body).includes('草稿用例不提供执行'))

    const confirmed = await host.api(`/tp/api/cases/${caseId}`, {
      method: 'PATCH',
      body: JSON.stringify({ status: 'confirmed' }),
    })
    assert.equal(confirmed.status, 200)
    const run = await host.api(`/tp/api/cases/${caseId}/run`, {
      method: 'POST',
      body: JSON.stringify({ environmentId: env.body.item.id }),
    })
    assert.equal(run.status, 200, JSON.stringify(run.body))
    assert.equal(run.body.caseId, caseId)
    assert.equal(run.body.run.sourceCaseId, caseId)
    assert.equal(run.body.run.status, 'passed')
    assert.equal(run.body.result.status, 200)

    const runs = await host.api(`/tp/api/runs?caseId=${encodeURIComponent(caseId)}`)
    assert.equal(runs.status, 200)
    assert.ok(runs.body.items.some((item) => item.id === run.body.run.id))

    const protocolCase = await host.api('/tp/api/cases', {
      method: 'POST',
      body: JSON.stringify({ title: 'A10 协议用例', kind: 'api', protocol: 'websocket', steps: ['连接'] }),
    })
    assert.equal(protocolCase.status, 201)
    assert.equal(protocolCase.body.item.protocol, 'websocket')
    assert.equal(protocolCase.body.item.kind, 'api')

    const badProtocol = await host.api('/tp/api/cases', {
      method: 'POST',
      body: JSON.stringify({ title: 'A10 非法协议用例', kind: 'manual', protocol: 'mqtt', steps: ['订阅'] }),
    })
    assert.equal(badProtocol.status, 422)
    assert.ok(JSON.stringify(badProtocol.body).includes('协议用例的类型必须为接口用例'))

    const point = await host.api('/tp/api/testpoints', {
      method: 'POST',
      body: JSON.stringify({ title: 'A10 测试点', category: 'functional', priority: 'P2' }),
    })
    assert.ok([200, 201].includes(point.status), JSON.stringify(point.body))
    const linked = await host.api(`/tp/api/cases/${caseId}`, {
      method: 'PATCH',
      body: JSON.stringify({ testPointId: point.body.item.id }),
    })
    assert.equal(linked.status, 200)
    assert.equal(linked.body.item.testPointId, point.body.item.id)
  } finally {
    await host.close()
    await new Promise((resolve) => server.close(resolve))
  }
})
