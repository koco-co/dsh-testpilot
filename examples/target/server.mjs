/**
 * 自建演示靶场（M0 骨架）。
 *
 * 目标：给插件一条可重复、零外部依赖的被测链路（ADR-0007）。M0 只提供
 * 最小 HTTP 骨架与健康检查；M1 起继续补订单/购物车等接口与极简 Web 页面；
 * M2 起提供 /openapi.json，供插件「接口」页导入演示。
 *
 * 启动：node examples/target/server.mjs
 * 端口：环境变量 PORT（默认 4173）
 */

import { createServer } from 'node:http'
import { buildOpenapi } from './openapi.mjs'

const PORT = Number(process.env.PORT ?? 4173)

/** 内存数据；重启即重置，便于做数据断言。 */
const users = new Map([['demo', { username: 'demo', password: 'demo123', nickname: '演示用户' }]])
const tokens = new Map()
const orders = [
  { order_no: 'MUSEN-20261202-001', status: 'PAID', total: 199.5, product_id: 'P-1001' },
  { order_no: 'MUSEN-20261202-002', status: 'SHIPPED', total: 88.8, product_id: 'P-1002' },
]
const products = [
  { product_id: 'P-1001', name: '机械键盘', price: 199.5, stock: 32, category_id: 'C-01' },
  { product_id: 'P-1002', name: '无线鼠标', price: 88.8, stock: 56, category_id: 'C-02' },
]
const categories = [
  { category_id: 'C-01', name: '外设' },
  { category_id: 'C-02', name: '配件' },
]
const addresses = [{ address_id: 'ADDR-001', contact: '演示用户', detail: '上海市浦东新区 1 号' }]
const reviews = [{ review_id: 'REV-001', product_id: 'P-1001', rating: 5, content: '手感很好' }]
const cart = new Map([['demo', [{ cart_item_id: 'CART-001', product_id: 'P-1001', quantity: 1 }]]])

const json = (res, status, body) => {
  const payload = JSON.stringify(body, null, 0)
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' })
  res.end(payload)
}

const readBody = async (req) => {
  const chunks = []
  for await (const chunk of req) chunks.push(chunk)
  if (chunks.length === 0) return {}
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'))
  } catch {
    return null
  }
}

const authorized = (req) => {
  const raw = req.headers.token ?? req.headers.authorization ?? ''
  const token = String(Array.isArray(raw) ? raw[0] : raw).replace(/^Bearer\s+/i, '')
  return tokens.has(token) ? tokens.get(token) : null
}

const page = `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8" /><title>MuSen 演示靶场</title>
<style>body{font-family:system-ui,sans-serif;max-width:640px;margin:64px auto;padding:0 20px;line-height:1.7}</style>
</head><body>
<h1>MuSen 演示靶场</h1>
<p>用于验证插件端到端的极简被测系统。账号：<code>demo / demo123</code>。</p>
<ul>
  <li><a href="/health">/health</a></li>
  <li><a href="/openapi.json">/openapi.json</a>（OpenAPI 3，可导入插件）</li>
  <li>POST /api/auth/login</li>
  <li>GET /api/user/profile</li>
  <li>GET /api/products、GET /api/products/{product_id}</li>
  <li>POST /api/cart/items、POST /api/orders（需 token header）</li>
</ul>
</body></html>`

const openapi = buildOpenapi(PORT)

const server = createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', `http://${req.headers.host ?? 'localhost'}`)
  const route = `${req.method} ${url.pathname}`

  try {
    if (route === 'GET /health') return json(res, 200, { ok: true, service: 'target', uptime: process.uptime() })

    if (route === 'GET /openapi.json') return json(res, 200, openapi)

    if (route === 'GET /') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
      return res.end(page)
    }

    if (route === 'POST /api/auth/login') {
      const body = await readBody(req)
      if (body === null) return json(res, 400, { code: 'BAD_JSON', message: '请求体不是合法 JSON' })
      const user = users.get(body.username)
      if (!user || user.password !== body.password) {
        return json(res, 401, { code: 'BAD_CREDENTIALS', message: '用户名或密码错误' })
      }
      const token = `demo-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
      tokens.set(token, user.username)
      return json(res, 200, { token, username: user.username, user: { id: 1, name: user.nickname, role: 'demo' } })
    }

    if (route === 'GET /api/user/profile') {
      const username = authorized(req)
      if (!username) return json(res, 401, { code: 'UNAUTHORIZED', message: '缺少或无效的令牌' })
      const user = users.get(username)
      return json(res, 200, { username, nickname: user.nickname, level: 'demo' })
    }

    if (route === 'GET /api/products') return json(res, 200, { items: products })

    if (route.startsWith('GET /api/products/')) {
      const product = products.find(
        (item) => item.product_id === decodeURIComponent(route.slice('GET /api/products/'.length)),
      )
      if (!product) return json(res, 404, { code: 'NOT_FOUND', message: '商品不存在' })
      return json(res, 200, product)
    }

    if (route === 'POST /api/cart/items') {
      if (!authorized(req)) return json(res, 401, { code: 'UNAUTHORIZED', message: '缺少或无效的令牌' })
      const body = await readBody(req)
      if (!body || !body.product_id) return json(res, 422, { code: 'BAD_BODY', message: '缺少 product_id' })
      return json(res, 200, {
        cart_item_id: `CART-${Math.random().toString(36).slice(2, 8)}`,
        product_id: body.product_id,
        quantity: Number(body.quantity ?? 1),
      })
    }

    if (route === 'POST /api/orders') {
      if (!authorized(req)) return json(res, 401, { code: 'UNAUTHORIZED', message: '缺少或无效的令牌' })
      const body = await readBody(req)
      if (!body || !body.product_id) return json(res, 422, { code: 'BAD_BODY', message: '缺少 product_id' })
      const product = products.find((item) => item.product_id === String(body.product_id))
      if (!product)
        return json(res, 404, { code: 'PRODUCT_NOT_FOUND', message: `商品不存在：${String(body.product_id)}` })
      const order = {
        order_no: `MUSEN-${Date.now()}`,
        status: 'CREATED',
        total: product.price * Number(body.quantity ?? 1),
        product_id: product.product_id,
      }
      orders.push(order)
      return json(res, 200, { order_id: order.order_no, product_id: body.product_id, status: order.status })
    }

    if (route === 'GET /api/categories') return json(res, 200, { items: categories })

    if (route === 'POST /api/auth/logout') {
      const username = authorized(req)
      if (!username) return json(res, 401, { code: 'UNAUTHORIZED', message: '缺少或无效的令牌' })
      return json(res, 200, { ok: true, username })
    }

    if (route === 'POST /api/auth/refresh') {
      const body = await readBody(req)
      if (!body || !body.token || !tokens.has(String(body.token))) {
        return json(res, 401, { code: 'BAD_TOKEN', message: '令牌无效' })
      }
      const token = `demo-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
      tokens.set(token, tokens.get(String(body.token)))
      return json(res, 200, { token, expires_in: 7200 })
    }

    if (route === 'GET /api/user/addresses') {
      if (!authorized(req)) return json(res, 401, { code: 'UNAUTHORIZED', message: '缺少或无效的令牌' })
      return json(res, 200, { items: addresses })
    }

    if (route.startsWith('PUT /api/user/addresses/')) {
      if (!authorized(req)) return json(res, 401, { code: 'UNAUTHORIZED', message: '缺少或无效的令牌' })
      const addressId = decodeURIComponent(route.slice('PUT /api/user/addresses/'.length))
      const address = addresses.find((item) => item.address_id === addressId)
      if (!address) return json(res, 404, { code: 'NOT_FOUND', message: '地址不存在' })
      const body = await readBody(req)
      if (body && body.contact) address.contact = String(body.contact)
      if (body && body.detail) address.detail = String(body.detail)
      return json(res, 200, { address_id: address.address_id, contact: address.contact })
    }

    if (route === 'GET /api/cart') {
      const username = authorized(req)
      if (!username) return json(res, 401, { code: 'UNAUTHORIZED', message: '缺少或无效的令牌' })
      return json(res, 200, { items: cart.get(username) ?? [] })
    }

    if (route.startsWith('DELETE /api/cart/items/')) {
      const username = authorized(req)
      if (!username) return json(res, 401, { code: 'UNAUTHORIZED', message: '缺少或无效的令牌' })
      const productId = decodeURIComponent(route.slice('DELETE /api/cart/items/'.length))
      const items = (cart.get(username) ?? []).filter((item) => item.product_id !== productId)
      cart.set(username, items)
      return json(res, 200, { removed: true, product_id: productId })
    }

    if (route.startsWith('GET /api/orders/') && !route.endsWith('/cancel')) {
      if (!authorized(req)) return json(res, 401, { code: 'UNAUTHORIZED', message: '缺少或无效的令牌' })
      const orderNo = decodeURIComponent(route.slice('GET /api/orders/'.length))
      const order = orders.find((item) => item.order_no === orderNo)
      if (!order) return json(res, 404, { code: 'NOT_FOUND', message: '订单不存在' })
      return json(res, 200, order)
    }

    if (route.startsWith('POST /api/orders/') && route.endsWith('/cancel')) {
      if (!authorized(req)) return json(res, 401, { code: 'UNAUTHORIZED', message: '缺少或无效的令牌' })
      const orderNo = decodeURIComponent(route.slice('POST /api/orders/'.length, -'/cancel'.length))
      const order = orders.find((item) => item.order_no === orderNo)
      if (!order) return json(res, 404, { code: 'NOT_FOUND', message: '订单不存在' })
      order.status = 'CANCELED'
      return json(res, 200, { order_no: order.order_no, status: order.status })
    }

    if (route === 'GET /api/reviews') {
      const productId = url.searchParams.get('product_id')
      const items = productId ? reviews.filter((item) => item.product_id === productId) : reviews
      return json(res, 200, { items })
    }

    if (route === 'POST /api/reviews') {
      if (!authorized(req)) return json(res, 401, { code: 'UNAUTHORIZED', message: '缺少或无效的令牌' })
      const body = await readBody(req)
      if (!body || !body.product_id || body.rating === undefined)
        return json(res, 422, { code: 'BAD_BODY', message: '缺少 product_id 或 rating' })
      const review = {
        review_id: `REV-${String(reviews.length + 1).padStart(3, '0')}`,
        product_id: String(body.product_id),
        rating: Number(body.rating),
        content: String(body.content ?? ''),
      }
      reviews.push(review)
      return json(res, 200, { review_id: review.review_id, product_id: review.product_id })
    }

    if (route === 'GET /api/search') {
      const keyword = String(url.searchParams.get('q') ?? '')
      const items = products.filter((item) => item.name.includes(keyword))
      return json(res, 200, { total: items.length, items })
    }

    if (route === 'GET /api/orders') {
      if (!authorized(req)) return json(res, 401, { code: 'UNAUTHORIZED', message: '缺少或无效的令牌' })
      return json(res, 200, { total: orders.length, items: orders })
    }

    // Prometheus 兼容桩（v1.15）：供「服务器数据采集」页面本地联调，按 PromQL 关键字生成确定性的合成序列。
    if (route === 'GET /metrics/api/v1/query_range' || route === 'GET /metrics/api/v1/query') {
      const expr = String(url.searchParams.get('query') ?? 'up')
      const nowSec = Math.floor(Date.now() / 1000)
      const end = Number(url.searchParams.get('end') ?? nowSec) || nowSec
      const start = Number(url.searchParams.get('start') ?? end - 900) || end - 900
      const step = Math.max(1, Number(url.searchParams.get('step') ?? 60) || 60)
      const count = route.endsWith('query_range') ? Math.min(120, Math.max(1, Math.floor((end - start) / step) + 1)) : 1
      const key = expr.toLowerCase()
      const profile =
        key.includes('network') || key.includes('node_')
          ? { base: 40, amp: 12, name: 'node_network_receive_bytes_total' }
          : key.includes('mysql')
            ? { base: 12, amp: 5, name: 'mysql_global_status_threads_connected' }
            : key.includes('redis')
              ? { base: 900, amp: 120, name: 'redis_commands_processed_total' }
              : key.includes('up')
                ? { base: 1, amp: 0, name: 'up' }
                : { base: 100, amp: 20, name: 'custom_metric' }
      const seriesCount = profile.amp === 0 ? 1 : 2
      const result = Array.from({ length: seriesCount }, (_, seriesIndex) => {
        const instance = seriesIndex === 0 ? 'A-host' : 'B-host'
        const values = Array.from({ length: count }, (_, index) => {
          const at = route.endsWith('query_range') ? start + index * step : end
          const wave = profile.amp === 0 ? 1 : profile.base + profile.amp * Math.sin(index / 3.5 + seriesIndex * 1.7)
          return [at, Number(wave.toFixed(2))]
        })
        return { metric: { __name__: profile.name, instance, job: 'muser-lab' }, values }
      })
      return json(res, 200, {
        status: 'success',
        data: { resultType: route.endsWith('query_range') ? 'matrix' : 'vector', result },
      })
    }
    return json(res, 404, { code: 'NOT_FOUND', message: `无此路由：${route}` })
  } catch (error) {
    return json(res, 500, { code: 'INTERNAL', message: error instanceof Error ? error.message : String(error) })
  }
})

server.listen(PORT, '127.0.0.1', () => {
  console.log(`target listening on http://127.0.0.1:${PORT}`)
})
