# 数据库只读查询 — 方言要点与 SQL 模板契约

严格对齐 `src/shared/entities.ts`（`sqlSnippetCreate`）与 `src/host/routes/db.ts`。

## 1. 支持的三种数据库方言差异速查

| 维度 | PostgreSQL | MySQL | SQLite |
| :--- | :--- | :--- | :--- |
| 标识符引号 | `"col_name"` | `` `col_name` `` | `"col_name"` |
| 字符串拼接 | `a \|\| b` 或 `CONCAT(...)` | `CONCAT(a, b)` | `a \|\| b` |
| 不区分大小写匹配 | `ILIKE '%kw%'` | `LIKE '%kw%'`（随排序规则） | `LOWER(col) LIKE '%kw%'` |
| 当前时间 | `NOW()` | `NOW()` | `datetime('now')` |
| 最近 7 天 | `created_at >= NOW() - INTERVAL '7 days'` | `created_at >= DATE_SUB(NOW(), INTERVAL 7 DAY)` | `created_at >= datetime('now', '-7 days')` |
| 分页限制 | `LIMIT 50 OFFSET 0` | `LIMIT 50 OFFSET 0` | `LIMIT 50 OFFSET 0` |

## 2. 公共 SQL 模板保存载荷（`tp db snippet-save --stdin`）

```json
{
  "name": "核对订单已支付落库",
  "description": "供支付节点流 db_assert 步骤校验订单状态",
  "connectionId": "DB-001",
  "sql": "SELECT id, status, amount FROM orders WHERE id = {{orderId}} AND status = 'PAID' LIMIT 1"
}
```
- `name`：1–120 字符（必填）
- `sql`：1–20000 字符（必填，必须为只读查询）
- `connectionId`：可选 `DB-###`（绑定默认连接）
- `description`：可选，≤ 500 字符

## 3. 执行验证命令示例

```bash
printf '%s\n' "SELECT id, status FROM orders ORDER BY created_at DESC LIMIT 10" | tp db sql DB-001 --limit 10 --stdin
```
