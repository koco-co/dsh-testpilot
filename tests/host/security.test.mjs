/**
 * P0-1 (#506) 独立域测试：bootstrap 鉴权与 L2/L3 正向 uiNonce 防线。
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { startFakeHost } from '../helpers/fake-host.mjs'

test('bootstrap 在 auth() 中强制 required 且带令牌+伪造头拒绝签发 uiNonce', async () => {
  const host = await startFakeHost()
  try {
    assert.equal(
      host.route.auth({ headers: { 'x-tp-token': host.token }, url: new URL(`${host.base}/tp/api/bootstrap`) }),
      'required',
    )
    const spoofed = await fetch(`${host.base}/tp/api/bootstrap`, {
      headers: {
        'x-tp-token': host.token,
        'sec-fetch-site': 'same-origin',
        'sec-fetch-mode': 'cors',
        origin: host.base,
        referer: `${host.base}/`,
      },
    }).then((r) => r.json())
    assert.equal(Boolean(spoofed.uiNonce), false)
  } finally {
    await host.close()
  }
})

test('仅持令牌请求无法确认用例、规则、测试点或启用定时计划', async () => {
  const host = await startFakeHost()
  try {
    const c = await host.tokenOnly('/tp/api/cases', { method: 'POST', body: JSON.stringify({ title: 'c1', steps: ['s'] }) })
    assert.equal(c.status, 201)
    assert.equal((await host.tokenOnly(`/tp/api/cases/${c.body.item.id}`, { method: 'PATCH', body: JSON.stringify({ status: 'confirmed' }) })).status, 403)
    assert.equal((await host.tokenOnly('/tp/api/cases/bulk', { method: 'PATCH', body: JSON.stringify({ ids: [c.body.item.id], status: 'confirmed' }) })).status, 403)
    assert.equal((await host.tokenOnly('/tp/api/plans', { method: 'POST', body: JSON.stringify({ name: 'p', enabled: true }) })).status, 403)
    assert.equal((await host.tokenOnly('/tp/api/webscripts', { method: 'POST', body: JSON.stringify({ name: 'w', source: '//', status: 'confirmed' }) })).status, 403)
    assert.equal((await host.tokenOnly('/tp/api/webscripts', { method: 'POST', body: JSON.stringify({ name: 'wd', source: '//' }) })).body.item.status, 'draft')
  } finally {
    await host.close()
  }
})
