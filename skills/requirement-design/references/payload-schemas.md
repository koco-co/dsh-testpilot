# 需求分析与测试设计 — CLI 载荷契约

以下字段严格对齐 `src/shared/entities.ts`，使用 `tp draft <resource> --skill requirement-design --stdin` 传入。`rules`、`testpoints`、`cases`、`clarifications` 均支持传入 `{"items": [...]}` 批量原子写入。

## 1. 功能模块（`tp draft modules --stdin`）
```json
{
  "name": "用户认证",
  "description": "登录、登出、验证码与会话管理"
}
```

## 2. 业务规则（`tp draft rules --stdin`）
```json
{
  "items": [
    {
      "moduleId": "MOD-001",
      "title": "密码连续错误 5 次锁定 15 分钟",
      "content": "同一账号 15 分钟内连续密码错误达 5 次触发锁定，返回 423 并提示剩余冷却时间。"
    }
  ]
}
```

## 3. 测试点（`tp draft testpoints --stdin`）
- `category` 枚举：`functional` | `api` | `web` | `perf` | `security` | `compat`
- `priority` 枚举：`P0` | `P1` | `P2` | `P3`
```json
{
  "items": [
    {
      "moduleId": "MOD-001",
      "docId": "DOC-001",
      "title": "连续 5 次错误密码后账号被锁定",
      "category": "security",
      "priority": "P0",
      "description": "验证第 5 次错误触发锁定，第 6 次即使输入正确密码仍拒绝登录"
    }
  ]
}
```

## 4. 功能测试用例（`tp draft cases --stdin`）
- `kind` 枚举：`manual` | `api` | `web` | `app`（**手工功能用例务必传 `"manual"`，不能传 `"functional"`**）
- `priority` 枚举：`P0` | `P1` | `P2` | `P3`
- `caseSpecId`：仅在存在 `status=confirmed` 的团队规范时传入（`CSPEC-###`）；同时可传 `caseSpecCoveredFields` 标明实际按团队规范书写的字段键。
```json
{
  "items": [
    {
      "title": "验证连续错误密码 5 次触发账号锁定",
      "kind": "manual",
      "priority": "P0",
      "moduleId": "MOD-001",
      "testPointId": "TP-001",
      "caseSpecId": "CSPEC-001",
      "preconditions": "测试账号已注册且处于正常状态",
      "testData": "账号 demo_user，错误密码 Wrong#123",
      "tags": ["auth", "security"],
      "steps": [
        "连续 5 次使用错误密码提交登录",
        "第 6 次使用正确密码尝试登录"
      ],
      "structuredSteps": [
        { "seq": 1, "action": "连续 5 次输入错误密码并点击登录", "expected": "前 4 次提示密码错误，第 5 次提示账号已锁定 15 分钟" },
        { "seq": 2, "action": "立即输入正确密码尝试登录", "expected": "登录被拒绝并保持锁定提示" }
      ]
    }
  ]
}
```

## 5. 待澄清事项（`tp draft clarifications --stdin`）
务必使用结构化字段 `background`、`impact` 与 `options`（2–4 个候选方案），以便用户在页面直接点选确认：
```json
{
  "items": [
    {
      "moduleId": "MOD-001",
      "title": "短信验证码有效期及连续错误上限",
      "background": "DOC-001 仅说明支持短信验证码登录，未约定验证码过期时间与错误重试策略。",
      "impact": "影响 MOD-001 认证模块的边界与安全测试点设计。",
      "options": [
        { "label": "5 分钟有效，最多允许错误 5 次", "description": "常见风控基线，兼顾体验与防爆破", "recommended": true },
        { "label": "10 分钟有效，不限错误次数但 60 秒重发冷却", "description": "偏宽松策略，需确认是否满足安全要求" }
      ]
    }
  ]
}
```
