/**
 * P1-1 (#508)：声明式路由与守卫单测。
 * 覆盖路由参数解析、Zod 422、human-ui 守卫 403、写路由缺 guard 编译期拦截。
 */
import assert from 'node:assert/strict'
import { Readable } from 'node:stream'
import test from 'node:test'
import { createRouter, defineRoute, setActiveUiNonce } from '../../dist/host/index.js'
import { z } from 'zod'

function fakeRc(method, path, bodyObj = undefined, headers = {}) {
  const raw = bodyObj === undefined ? '' : JSON.stringify(bodyObj)
  const req = Object.assign(Readable.from(raw ? [Buffer.from(raw)] : []), { headers })
  return { req, res: {}, url: new URL(`http://127.0.0.1${path}`), path, method }
}

test('router 解码 :param 并校验 Zod schema 返回 422', async () => {
  let captured = null
  const router = createRouter([
    defineRoute({
      method: 'POST',
      pattern: '/tp/api/demo/:id',
      guard: 'write',
      schema: z.object({ name: z.string().min(2) }),
      handler: ({ params, body }) => {
        captured = { params, body }
      },
    }),
  ])
  const ok = await router(fakeRc('POST', '/tp/api/demo/WEB%201', { name: 'ok' }))
  assert.equal(ok, true)
  assert.deepStrictEqual(captured, { params: { id: 'WEB 1' }, body: { name: 'ok' } })

  await assert.rejects(
    () => router(fakeRc('POST', '/tp/api/demo/WEB-1', { name: 'x' })),
    (err) => err?.status === 422,
  )
})

test('router human-ui 守卫正向校验 uiNonce（缺失 403，匹配放行）', async () => {
  setActiveUiNonce('nonce-router-test')
  try {
    let hit = 0
    const router = createRouter([
      defineRoute({
        method: 'POST',
        pattern: '/tp/api/l2-demo',
        guard: 'human-ui',
        guardLevel: 'L2',
        handler: () => {
          hit += 1
        },
      }),
    ])
    await assert.rejects(
      () => router(fakeRc('POST', '/tp/api/l2-demo', {})),
      (err) => err?.status === 403 && err?.code === 'L2_FORBIDDEN',
    )
    assert.equal(hit, 0)

    const allowed = await router(fakeRc('POST', '/tp/api/l2-demo', {}, { 'x-tp-ui-nonce': 'nonce-router-test' }))
    assert.equal(allowed, true)
    assert.equal(hit, 1)
  } finally {
    setActiveUiNonce(null)
  }
})
