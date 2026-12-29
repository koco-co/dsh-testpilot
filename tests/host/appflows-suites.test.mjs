/**
 * 独立域测试：APP 公共流程 CRUD、APP 串行套件引用校验与档案门禁（原 smoke-host v1.14）。
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { startFakeHost } from '../helpers/fake-host.mjs'

test('appflows CRUD 与 app 套件引用校验及无档案阻断', async () => {
  const host = await startFakeHost()
  try {
    const aflow = await host.api('/tp/api/appflows', {
      method: 'POST',
      body: JSON.stringify({ name: '登录并进入首页', description: 'unit', content: '1. 打开 App\n2. 点击登录' }),
    })
    assert.equal(aflow.status, 201)
    const flowId = aflow.body.item.id
    assert.equal(flowId, 'AFLOW-001')

    const list = await host.api('/tp/api/appflows')
    assert.equal(list.body.items.length, 1)
    assert.match(list.body.items[0].content, /点击登录/)

    const patched = await host.api(`/tp/api/appflows/${flowId}`, {
      method: 'PATCH',
      body: JSON.stringify({ description: 'unit2' }),
    })
    assert.equal(patched.status, 200)
    assert.equal(patched.body.item.description, 'unit2')

    const script = await host.api('/tp/api/appscripts', {
      method: 'POST',
      body: JSON.stringify({ name: '登录脚本', platform: 'android', source: '// unit app script' }),
    })
    assert.equal(script.status, 201)
    const scriptId = script.body.item.id

    const suite = await host.api('/tp/api/suites', {
      method: 'POST',
      body: JSON.stringify({ name: '登录串行套件', description: 'unit', kind: 'app', appScriptIds: [scriptId] }),
    })
    assert.equal(suite.status, 201)
    assert.equal(suite.body.item.kind, 'app')
    assert.equal(suite.body.item.appScriptIds[0], scriptId)

    const suitePatched = await host.api(`/tp/api/suites/${suite.body.item.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ description: 'unit2' }),
    })
    assert.equal(suitePatched.status, 200)
    assert.equal(suitePatched.body.item.description, 'unit2')

    const badSuite = await host.api('/tp/api/suites', {
      method: 'POST',
      body: JSON.stringify({ name: '坏套件', kind: 'app', appScriptIds: ['APP-999'] }),
    })
    assert.equal(badSuite.status, 404)

    const noProfileBlocked = await host.api(`/tp/api/appscripts/${scriptId}/run`, {
      method: 'POST',
      body: JSON.stringify({ deviceId: 'emulator-5554', appiumUrl: 'http://127.0.0.1:47999' }),
    })
    assert.equal(noProfileBlocked.status, 403)
    assert.equal(noProfileBlocked.body.code, 'APP_PROFILE_REQUIRED')

    const profile = await host.api('/tp/api/app/profiles', {
      method: 'POST',
      body: JSON.stringify({ name: '单测档案', packageName: 'com.example.unit', envTag: 'test' }),
    })
    assert.equal(profile.status, 201)

    const suiteRun = await host.api(`/tp/api/suites/${suite.body.item.id}/run`, {
      method: 'POST',
      body: JSON.stringify({ appiumUrl: 'http://127.0.0.1:47999' }),
    })
    assert.equal(suiteRun.status, 422)
    assert.match(String(suiteRun.body.error), /Appium/)

    const appSuites = await host.api('/tp/api/suites?kind=app')
    assert.equal(appSuites.body.items.length, 1)
    assert.equal(appSuites.body.items[0].id, suite.body.item.id)

    const overview = await host.api('/tp/api/overview')
    assert.equal(overview.body.counts.appFlows, 1)

    const deleted = await host.api(`/tp/api/appflows/${flowId}`, { method: 'DELETE' })
    assert.equal(deleted.status, 200)
    assert.equal((await host.api('/tp/api/appflows')).body.items.length, 0)
  } finally {
    await host.close()
  }
})
