# 接口自动化 — CLI 载荷与断言契约

以下结构严格对齐 `src/shared/entities.ts`，使用 `--stdin` 管道传入 `tp draft` / `tp update`。

## 1. 接口定义（`tp draft interfaces --stdin`）
- `method`：`GET` | `POST` | `PUT` | `PATCH` | `DELETE` | `HEAD` | `OPTIONS`；多协议资产另有 `WS`（`protocol: "websocket"`）与 `PUBLISH` / `SUBSCRIBE`（`protocol: "mqtt"`），可附 `protocolDoc` 协议文档（A5/A6）
- `params[].in`：`path` | `query` | `header` | `body`
- `params[].type`：`string` | `number` | `integer` | `boolean` | `object` | `array`
- `assertions[].type`：`status` | `jsonpath` | `contains` | `max_ms` | `schema` | `header` | `regex` | `exists` | `not_equals` | `gt` | `lt` | `gte` | `lte`
- `extracts[].from`：`jsonpath` | `regex` | `header`（`name` 须匹配 `^[A-Za-z_][A-Za-z0-9_]{0,40}$`）

```json
{
  "name": "用户登录",
  "method": "POST",
  "path": "/api/v1/auth/login",
  "module": "用户认证",
  "contentType": "application/json",
  "headers": { "X-Api-Key": "{{TP_API_KEY}}" },
  "params": [
    { "name": "username", "in": "body", "type": "string", "required": true },
    { "name": "password", "in": "body", "type": "string", "required": true }
  ],
  "body": "{\"username\":\"{{testUser}}\",\"password\":\"{{testPass}}\"}",
  "responseFields": ["data.token", "data.expiresIn"],
  "assertions": [
    { "type": "status", "expected": 200 },
    { "type": "exists", "path": "$.data.token" }
  ],
  "extracts": [
    { "name": "token", "from": "jsonpath", "expr": "$.data.token" }
  ]
}
```

## 2. 接口测试用例（`tp draft cases --stdin`）
```json
{
  "items": [
    {
      "title": "验证错误密码登录返回 401",
      "kind": "api",
      "priority": "P0",
      "interfaceId": "API-001",
      "caseSpecId": "CSPEC-001",
      "preconditions": "测试环境 ENV-001 可达，账号 demo_user 已存在",
      "steps": [
        "向 POST /api/v1/auth/login 提交正确 username 与错误 password",
        "校验响应状态码为 401 且不返回 data.token"
      ]
    }
  ]
}
```

## 3. 多接口节点流（`tp draft scenarios --stdin`）
- `steps[].kind`：`request` | `wait` | `condition` | `loop` | `db_assert`
- 多协议 `request` 步骤：引用 `protocol: "websocket" | "mqtt"`（`method: WS | PUBLISH | SUBSCRIBE`）的接口时，可设置 `protocolAction`（`connect` | `send` | `receive` | `publish` | `subscribe`）、`protocolWaitMessage`（等待一条消息）、`protocolQos`（`0` | `1`）与 `protocolRetain`；断言与提取沿用步骤级 `assertions`/`extracts`。
```json
{
  "name": "登录并查询订单详情",
  "description": "串行验证鉴权令牌传递与订单查询断言",
  "fixtureId": "FIX-001",
  "steps": [
    {
      "name": "登录获取令牌",
      "kind": "request",
      "interfaceId": "API-001",
      "assertions": [{ "type": "status", "expected": 200 }],
      "extracts": [{ "name": "token", "from": "jsonpath", "expr": "$.data.token" }]
    },
    {
      "name": "携带令牌查订单",
      "kind": "request",
      "interfaceId": "API-002",
      "headers": { "Authorization": "Bearer {{token}}" },
      "assertions": [
        { "type": "status", "expected": 200 },
        { "type": "jsonpath", "path": "$.data.status", "expected": "PAID" }
      ]
    }
  ]
}
```

## 4. 前置/后置夹具（`tp draft fixtures --stdin`）
`tp draft fixtures --stdin` 创建的都是草稿（`status: "draft"`），必须由人在界面的测试夹具详情里点击「确认夹具」后才能被节点流或父夹具引用；AI 不得调用确认。每个夹具可用 `outputs` 声明可供后续步骤 `{{变量}}` 引用的产出变量，实际值在步骤的 `extracts` 或前后置脚本中写入；`before`/`after` 仍是说明文字，真正执行的是 `steps`/`afterSteps`。`steps` 在节点流开始前串行执行；`afterSteps` 无论主流程成败都在 `finally` 中执行。清理顺序为：当前夹具清理 → 子夹具清理 → 登录夹具清理。

夹具步骤支持 `request`、`wait`、`fixture_ref`（不能使用 `condition`、`loop`、`db_assert`）。`fixture_ref` 只允许出现在夹具的 `steps`/`afterSteps` 中，用 `fixtureId` 引用另一个**已确认**的夹具；草稿夹具也可引用已确认夹具（草稿在人工确认前不能被节点流或其他夹具引用或执行）；禁止引用自己或形成循环，不能设置 `parallel_with_next`，也不能带断言/提取。被其他夹具引用的夹具不能删除。
```json
{
  "name": "测试订单夹具",
  "description": "前置创建测试订单，后置自动清理",
  "before": "调用创建订单接口并提取 orderId",
  "after": "调用删除订单接口释放测试数据",
  "outputs": ["orderId"],
  "steps": [
    { "name": "造测试订单", "kind": "request", "interfaceId": "API-010", "extracts": [{ "name": "orderId", "from": "jsonpath", "expr": "$.data.id" }] },
    { "name": "复用已确认的登录夹具", "kind": "fixture_ref", "fixtureId": "FIX-001" }
  ],
  "afterSteps": [
    { "name": "清理测试订单", "kind": "request", "interfaceId": "API-011", "continueOnError": true }
  ]
}
```

`steps` 中引用的子夹具会在其主步骤完成后自动纳入清理顺序；不要在同一个夹具的 `afterSteps` 中再次引用它，以免清理重复执行。`afterSteps` 中的 `fixture_ref` 适用于只提供清理步骤的夹具或确实需要额外清理的夹具。
若引用了尚未确认的夹具或目标已不可用，执行前校验会失败，节点流结果会把它标为禁用占位步骤而不是静默跳过。

## 5. 依赖映射草稿（`tp api deps-draft --stdin`）
- 可传 JSON 数组，或 `{ "items": [ ... ] }`；提交后返回 `created` 与 `skipped`（含 `index`、`reason`）。
- `sourceField` 必须是源接口 `responseFields` 中存在的字段（按叶字段名匹配并规范化为真实字段名）；`targetParam` 必须在目标接口对应 `targetIn` 的 `params`/`headers` 中存在。
- 若目标参数已有待验证/已确认映射或草稿，会跳过并返回 `目标参数已存在推断、手工或草稿映射`。
- 草稿由人工在界面确认或丢弃；CLI 无确认/删除命令。规则解析可执行 `tp api deps-parse`。
```json
[
  {
    "sourceInterfaceId": "API-001",
    "sourceField": "data.token",
    "targetInterfaceId": "API-002",
    "targetParam": "Authorization",
    "targetIn": "header",
    "basis": "登录响应 token 用于下游 Bearer 鉴权头",
    "confidence": "high",
    "note": "目标接口请求头鉴权"
  }
]
```
