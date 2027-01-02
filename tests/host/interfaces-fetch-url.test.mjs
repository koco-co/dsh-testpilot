/**
 * A4 在线 URL 抓取导入与 YApi / Postman / OpenAPI 多来源导入回归单测。
 */
import assert from 'node:assert/strict'
import http from 'node:http'
import test from 'node:test'
import { startFakeHost } from '../helpers/fake-host.mjs'

const OPENAPI_SAMPLE = {
  openapi: '3.0.3',
  info: { title: 'Remote Shop API', version: '1.0.0' },
  paths: {
    '/api/health': {
      get: {
        tags: ['探活'],
        summary: '健康检查',
        responses: { 200: { description: 'OK' } },
      },
    },
    '/api/items': {
      get: {
        tags: ['商品'],
        summary: '商品列表',
        parameters: [{ name: 'page', in: 'query', schema: { type: 'integer' } }],
        responses: { 200: { description: 'OK' } },
      },
    },
  },
}

const YAPI_SAMPLE = [
  {
    name: '用户中心',
    list: [
      {
        title: '获取用户资料',
        method: 'GET',
        path: '/api/users/{id}',
        req_params: [{ name: 'id' }],
        req_query: [{ name: 'detail', required: '1' }],
        req_headers: [{ name: 'Authorization', required: '1' }],
        res_body: JSON.stringify({ code: 0, data: { id: 'u1', name: 'alice' } }),
      },
      {
        title: '更新昵称',
        method: 'PATCH',
        path: '/api/users/profile',
        req_body_other: JSON.stringify({ nickname: 'bob' }),
        res_body: JSON.stringify({ code: 0 }),
      },
    ],
  },
]

test('A4 fetch-url：FastAPI /docs HTML 自动探测 /openapi.json、白名单拦截与 YApi/幂等导入', async () => {
  const server = http.createServer((req, res) => {
    if (req.url === '/docs') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
      res.end("<!doctype html><html><script>SwaggerUIBundle({ url: '/openapi.json' })</script></html>")
      return
    }
    if (req.url === '/openapi.json') {
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify(OPENAPI_SAMPLE))
      return
    }
    res.writeHead(404)
    res.end('not found')
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const port = server.address().port
  const host = await startFakeHost()
  try {
    // 1. 非白名单外网域名拦截
    const blocked = await host.api('/tp/api/interfaces/fetch-url', {
      method: 'POST',
      body: JSON.stringify({ url: 'https://unlisted-example.invalid/openapi.json' }),
    })
    assert.equal(blocked.status, 422, JSON.stringify(blocked.body))
    assert.equal(blocked.body.code, 'ALLOWLIST_BLOCKED')

    // 2. HTML /docs 自动探测 /openapi.json
    const fetched = await host.api('/tp/api/interfaces/fetch-url', {
      method: 'POST',
      body: JSON.stringify({ url: `http://127.0.0.1:${port}/docs` }),
    })
    assert.equal(fetched.status, 200, JSON.stringify(fetched.body))
    assert.equal(fetched.body.resolvedUrl, `http://127.0.0.1:${port}/openapi.json`)
    assert.equal(fetched.body.format, 'openapi')
    assert.equal(fetched.body.interfaceCount, 2)

    // 3. 导入 + 重复导入幂等
    const firstImport = await host.api('/tp/api/interfaces/import', {
      method: 'POST',
      body: JSON.stringify({ content: fetched.body.content, fileName: fetched.body.resolvedUrl, mode: 'apply' }),
    })
    assert.equal(firstImport.status, 200, JSON.stringify(firstImport.body))
    assert.equal(firstImport.body.imported, 2)

    const secondImport = await host.api('/tp/api/interfaces/import', {
      method: 'POST',
      body: JSON.stringify({ content: fetched.body.content, fileName: fetched.body.resolvedUrl, mode: 'apply' }),
    })
    assert.equal(secondImport.status, 200, JSON.stringify(secondImport.body))
    assert.equal(secondImport.body.imported, 0)
    assert.equal(secondImport.body.skippedExisting, 2)

    // 4. YApi JSON 解析与导入
    const yapiImport = await host.api('/tp/api/interfaces/import', {
      method: 'POST',
      body: JSON.stringify({ content: JSON.stringify(YAPI_SAMPLE), fileName: 'yapi-export.json', mode: 'apply' }),
    })
    assert.equal(yapiImport.status, 200, JSON.stringify(yapiImport.body))
    assert.equal(yapiImport.body.imported, 2)

    const list = await host.api('/tp/api/interfaces')
    assert.equal(list.status, 200)
    const userGet = list.body.items.find((i) => i.path === '/api/users/{id}')
    assert.ok(userGet, 'YApi 接口应已导入')
    assert.equal(userGet.module, '用户中心')
    assert.equal(userGet.headers.Authorization, '{{TP_TOKEN}}')
  } finally {
    await host.close()
    await new Promise((resolve) => server.close(resolve))
  }
})
