/**
 * 演示靶场的 OpenAPI 3 文档（与 server.mjs 同源，openapi.json 由它生成）。
 *
 * 除接口清单外，还包含请求参数与响应字段，用于插件「依赖图谱」的推断演示：
 * 登录返回的 token 流向下游 header，商品列表返回的 product_id 流向商品详情/购物车/下单。
 */

export function buildOpenapi(port) {
  const json = (description, properties) => ({
    description,
    content: { 'application/json': { schema: { type: 'object', properties } } },
  })
  return {
    openapi: '3.0.0',
    info: { title: 'MuSen 演示靶场', version: '0.3.0' },
    servers: [{ url: `http://127.0.0.1:${port}` }],
    paths: {
      '/health': {
        get: {
          summary: '健康检查',
          tags: ['系统'],
          responses: { 200: json('ok', { ok: { type: 'boolean' }, service: { type: 'string' } }) },
        },
      },
      '/api/auth/login': {
        post: {
          summary: '登录并获取令牌',
          tags: ['认证'],
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: { username: { type: 'string' }, password: { type: 'string' } },
                  required: ['username', 'password'],
                },
              },
            },
          },
          responses: {
            200: json('登录成功', {
              token: { type: 'string' },
              username: { type: 'string' },
              user: {
                type: 'object',
                properties: { id: { type: 'integer' }, name: { type: 'string' }, role: { type: 'string' } },
              },
            }),
            401: { description: '用户名或密码错误' },
          },
        },
      },
      '/api/user/profile': {
        get: {
          summary: '当前用户信息',
          tags: ['用户'],
          parameters: [{ name: 'token', in: 'header', required: true, schema: { type: 'string' } }],
          responses: {
            200: json('当前用户', {
              username: { type: 'string' },
              nickname: { type: 'string' },
              level: { type: 'string' },
            }),
            401: { description: '缺少或无效的令牌' },
          },
        },
      },
      '/api/products': {
        get: {
          summary: '商品列表',
          tags: ['商品'],
          responses: {
            200: json('商品列表', {
              items: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    product_id: { type: 'string' },
                    name: { type: 'string' },
                    price: { type: 'number' },
                    stock: { type: 'integer' },
                  },
                },
              },
            }),
          },
        },
      },
      '/api/products/{product_id}': {
        get: {
          summary: '商品详情',
          tags: ['商品'],
          parameters: [{ name: 'product_id', in: 'path', required: true, schema: { type: 'string' } }],
          responses: {
            200: json('商品详情', {
              product_id: { type: 'string' },
              name: { type: 'string' },
              price: { type: 'number' },
              stock: { type: 'integer' },
            }),
            404: { description: '商品不存在' },
          },
        },
      },
      '/api/cart/items': {
        post: {
          summary: '加入购物车',
          tags: ['购物车'],
          parameters: [{ name: 'token', in: 'header', required: true, schema: { type: 'string' } }],
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: { product_id: { type: 'string' }, quantity: { type: 'integer' } },
                  required: ['product_id'],
                },
              },
            },
          },
          responses: {
            200: json('已加入购物车', {
              cart_item_id: { type: 'string' },
              product_id: { type: 'string' },
              quantity: { type: 'integer' },
            }),
          },
        },
      },
      '/api/categories': {
        get: {
          summary: '商品分类列表',
          tags: ['商品'],
          responses: {
            200: json('分类列表', {
              items: {
                type: 'array',
                items: { type: 'object', properties: { category_id: { type: 'string' }, name: { type: 'string' } } },
              },
            }),
          },
        },
      },
      '/api/auth/logout': {
        post: {
          summary: '退出登录',
          tags: ['认证'],
          parameters: [{ name: 'token', in: 'header', required: true, schema: { type: 'string' } }],
          responses: { 200: json('已退出', { ok: { type: 'boolean' }, username: { type: 'string' } }) },
        },
      },
      '/api/auth/refresh': {
        post: {
          summary: '刷新令牌',
          tags: ['认证'],
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: { type: 'object', properties: { token: { type: 'string' } }, required: ['token'] },
              },
            },
          },
          responses: { 200: json('新令牌', { token: { type: 'string' }, expires_in: { type: 'integer' } }) },
        },
      },
      '/api/user/addresses': {
        get: {
          summary: '收货地址列表',
          tags: ['用户'],
          parameters: [{ name: 'token', in: 'header', required: true, schema: { type: 'string' } }],
          responses: {
            200: json('地址列表', {
              items: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    address_id: { type: 'string' },
                    contact: { type: 'string' },
                    detail: { type: 'string' },
                  },
                },
              },
            }),
          },
        },
      },
      '/api/user/addresses/{address_id}': {
        put: {
          summary: '修改收货地址',
          tags: ['用户'],
          parameters: [
            { name: 'token', in: 'header', required: true, schema: { type: 'string' } },
            { name: 'address_id', in: 'path', required: true, schema: { type: 'string' } },
          ],
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: { type: 'object', properties: { contact: { type: 'string' }, detail: { type: 'string' } } },
              },
            },
          },
          responses: { 200: json('地址已更新', { address_id: { type: 'string' }, contact: { type: 'string' } }) },
        },
      },
      '/api/cart': {
        get: {
          summary: '查看购物车',
          tags: ['购物车'],
          parameters: [{ name: 'token', in: 'header', required: true, schema: { type: 'string' } }],
          responses: {
            200: json('购物车', {
              items: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    cart_item_id: { type: 'string' },
                    product_id: { type: 'string' },
                    quantity: { type: 'integer' },
                  },
                },
              },
            }),
          },
        },
      },
      '/api/cart/items/{product_id}': {
        delete: {
          summary: '移除购物车商品',
          tags: ['购物车'],
          parameters: [
            { name: 'token', in: 'header', required: true, schema: { type: 'string' } },
            { name: 'product_id', in: 'path', required: true, schema: { type: 'string' } },
          ],
          responses: { 200: json('已移除', { removed: { type: 'boolean' }, product_id: { type: 'string' } }) },
        },
      },
      '/api/orders/{order_no}': {
        get: {
          summary: '订单详情',
          tags: ['订单'],
          parameters: [
            { name: 'token', in: 'header', required: true, schema: { type: 'string' } },
            { name: 'order_no', in: 'path', required: true, schema: { type: 'string' } },
          ],
          responses: {
            200: json('订单详情', {
              order_no: { type: 'string' },
              status: { type: 'string' },
              total: { type: 'number' },
              product_id: { type: 'string' },
            }),
            404: { description: '订单不存在' },
          },
        },
      },
      '/api/orders/{order_no}/cancel': {
        post: {
          summary: '取消订单',
          tags: ['订单'],
          parameters: [
            { name: 'token', in: 'header', required: true, schema: { type: 'string' } },
            { name: 'order_no', in: 'path', required: true, schema: { type: 'string' } },
          ],
          responses: { 200: json('已取消', { order_no: { type: 'string' }, status: { type: 'string' } }) },
        },
      },
      '/api/reviews': {
        get: {
          summary: '商品评价列表',
          tags: ['评价'],
          parameters: [{ name: 'product_id', in: 'query', required: false, schema: { type: 'string' } }],
          responses: {
            200: json('评价列表', {
              items: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    review_id: { type: 'string' },
                    product_id: { type: 'string' },
                    rating: { type: 'integer' },
                  },
                },
              },
            }),
          },
        },
        post: {
          summary: '发表商品评价',
          tags: ['评价'],
          parameters: [{ name: 'token', in: 'header', required: true, schema: { type: 'string' } }],
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    product_id: { type: 'string' },
                    rating: { type: 'integer' },
                    content: { type: 'string' },
                  },
                  required: ['product_id', 'rating'],
                },
              },
            },
          },
          responses: { 200: json('评价已创建', { review_id: { type: 'string' }, product_id: { type: 'string' } }) },
        },
      },
      '/api/search': {
        get: {
          summary: '搜索商品',
          tags: ['商品'],
          parameters: [{ name: 'q', in: 'query', required: true, schema: { type: 'string' } }],
          responses: {
            200: json('搜索结果', {
              total: { type: 'integer' },
              items: {
                type: 'array',
                items: { type: 'object', properties: { product_id: { type: 'string' }, name: { type: 'string' } } },
              },
            }),
          },
        },
      },
      '/api/orders': {
        get: {
          summary: '订单列表',
          tags: ['订单'],
          parameters: [{ name: 'token', in: 'header', required: true, schema: { type: 'string' } }],
          responses: {
            200: json('订单列表', {
              total: { type: 'integer' },
              items: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    order_no: { type: 'string' },
                    status: { type: 'string' },
                    total: { type: 'number' },
                    product_id: { type: 'string' },
                  },
                },
              },
            }),
          },
        },
        post: {
          summary: '创建订单',
          tags: ['订单'],
          parameters: [{ name: 'token', in: 'header', required: true, schema: { type: 'string' } }],
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: { product_id: { type: 'string' }, quantity: { type: 'integer' } },
                  required: ['product_id'],
                },
              },
            },
          },
          responses: {
            200: json('订单已创建', {
              order_id: { type: 'string' },
              product_id: { type: 'string' },
              status: { type: 'string' },
            }),
          },
        },
      },
    },
  }
}
