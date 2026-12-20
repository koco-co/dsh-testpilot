# 性能测试 — CLI 载荷与 SLA 契约

严格对齐 `src/shared/entities.ts`（`perfScenarioCreate` / `perfDatasetCreate`）。

## 1. 压测场景（`tp draft perf --stdin`）

注意：场景名称字段是 **`name`**（不是 `scenarioName`）。

| 字段 | 类型与限制 | 说明 |
| :--- | :--- | :--- |
| `name` | string (1–120，必填) | 场景名称 |
| `url` | string (1–2000，必填) | 目标 URL（可含 `{{baseUrl}}` 等环境占位符） |
| `method` | HTTP 方法（默认 `GET`） | `GET/POST/PUT/PATCH/DELETE/HEAD/OPTIONS` |
| `vus` | int (1–500，默认 5) | 并发虚拟用户数 |
| `rampUpSec` | int (0–600，默认 0) | 阶梯爬坡秒数 |
| `durationSec` | int (1–120，默认 10) | 持续压测秒数 |
| `environmentId` | `ENV-###`（可选） | 绑定测试环境以解析 `{{变量}}` 与凭据 |
| `scenarioId` | `SCN-###`（可选） | 关联已登记的接口节点流 |
| `datasetId` | `PDATA-###`（可选） | 绑定压测数据集按行轮换替换 `{{key}}` |
| `sla` | object（可选） | `maxP95Ms` (≤60000)、`maxP99Ms` (≤120000)、`maxErrorRate` (0–1)、`degradeThresholdPct` (1–200) |

```json
{
  "name": "订单列表接口负载压测（20 VUs）",
  "description": "阶梯爬坡 10s，稳态 30s，验证 P95 < 500ms 且错误率 < 1%",
  "method": "GET",
  "url": "{{baseUrl}}/api/orders?page=1&size=20",
  "headers": { "Authorization": "Bearer {{TP_TOKEN}}" },
  "environmentId": "ENV-001",
  "datasetId": "PDATA-001",
  "vus": 20,
  "rampUpSec": 10,
  "durationSec": 30,
  "sla": {
    "maxP95Ms": 500,
    "maxP99Ms": 1200,
    "maxErrorRate": 0.01,
    "degradeThresholdPct": 20
  }
}
```

## 2. 压测数据集（`tp draft perf-datasets --stdin`）
按行轮换替换请求中的 `{{变量名}}`，避免重复单一入参触发缓存失真：
```json
{
  "name": "压测查询关键词集",
  "description": "轮换不同商品类目关键词",
  "columns": ["keyword", "page"],
  "rows": [
    { "keyword": "apple", "page": "1" },
    { "keyword": "juice", "page": "2" }
  ]
}
```
