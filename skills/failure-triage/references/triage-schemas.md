# 失败归因与缺陷闭环 — CLI 载荷与状态枚举契约

严格对齐 `src/shared/entities.ts` 与 `src/host/routes/runs.ts`。

## 1. 缺陷查重预检（`tp defect dedup --stdin`）

```json
{
  "title": "提交订单接口在优惠券为空时返回 500",
  "similarSignature": "POST /api/orders 500 NullPointerException",
  "webScriptId": "WEB-001"
}
```
返回重点字段：`matchedOpen`（未关闭疑似重复）、`matchedRecentClosed`（近期已关闭）、`matchedRejectedOrCannotRepro`。命中 `matchedOpen` 时优先复用，不重复建单。

## 2. 起草缺陷单（`tp draft defects --skill failure-triage --stdin`）

- `severity` 枚举：`blocker` | `critical` | `normal` | `minor`
- `status` 枚举：`draft` | `open` | `in_progress` | `resolved` | `closed` | `rejected` | `duplicate` | `cannot_reproduce`

```json
{
  "title": "提交订单接口在优惠券字段为 null 时返回 500",
  "severity": "critical",
  "runId": "RUN-012",
  "description": "在 ENV-001 环境调用 POST /api/orders，couponId 为 null 时服务端抛出 NullPointerException。",
  "expected": "HTTP 200 正常创建订单并忽略空优惠券",
  "actual": "HTTP 500 {\"message\":\"NullPointerException\"}",
  "steps": [
    "使用测试账号登录获取有效 token",
    "向 POST /api/orders 发送 couponId: null 的合法订单载荷",
    "观察响应状态码与错误信息"
  ]
}
```

## 3. 流转缺陷状态（`tp defect status`）

```bash
tp defect status BUG-001 --to in_progress --assignee zhangsan --note "已定位到空指针位置"
```

## 4. 沉淀测试经验（`tp draft experiences --skill failure-triage --stdin`）

```json
{
  "title": "本地联调前需确认靶场端口 18082 已启动",
  "content": "出现 ECONNREFUSED 127.0.0.1:18082 时优先检查目标服务状态，无需提交产品缺陷。",
  "tags": ["env", "triage"]
}
```
