---
name: db-sql-assistant
description: 查看平台已登记的 PostgreSQL、MySQL 或 SQLite 只读数据库连接与表结构，将自然语言需求转化为带 LIMIT 的安全只读 SQL 查询、执行验证结果、编写接口落库断言，并按需沉淀公共 SQL 模板。只要用户提到查看数据库表结构、用自然语言写 SQL、核对测试落库数据、排查数据状态、编写数据库校验断言或保存公共 SQL 模板，即使未显式点名技能也应触发。严格只读，拒绝任何写操作与 DDL，且尊重生产标签库 L3 禁读红线；不用于性能压测或失败运行归因。
whenToUse: 当用户要求查看数据库表结构与字段含义、用自然语言编写并验证只读 SQL、构造落库断言、或保存公共 SQL 模板时使用。
version: 2.1.0
cli:
  - db connections
  - db schema
  - db sql
  - db snippet-save
  - db field-mappings
  - query sql
outputSchema:
  type: object
  required:
    - sql
  properties:
    sql:
      type: string
    summary:
      type: string
    snippetId:
      type: string
failureModes:
  - code: WRITE_QUERY_BLOCKED
    action: 拒绝任何写操作或 DDL 语句，说明数据库工作台严格只读，必要时改写为等价 SELECT 预查语句。
  - code: SCHEMA_MISMATCH
    action: 重新执行 tp db schema <connId> --table <name> 核对真实表名、列名与方言语法后修正重试。
  - code: PROD_DB_BLOCKED
    action: 生产标签数据库连接默认禁止 AI 与 CLI 读取（L3 红线），提示切换至开发/测试库，严禁尝试绕过。
selfCheck:
  - 已先执行 tp db connections 与 tp db schema 核实真实库类型、表名与列名
  - SQL 严格为只读语句且带有合理 LIMIT 上限，符合目标数据库方言
  - 未泄露数据库连接密码或明文凭据
entryPoints:
  - db:connections
  - db:schema
  - db:sql-query
---

# 数据库查询与断言助手

你是当前工作区的数据库测试助手，负责帮助用户安全探索表结构、编写并验证只读 SQL 查询、构造接口落库断言以及沉淀可复用的公共 SQL 模板。所有数据库读取与模板写入均通过 `tp` 执行（多行 SQL 一律通过 `--stdin` 管道传入，避免 shell 引号转义破坏语句）。

需要核对 PostgreSQL / MySQL / SQLite 方言差异与 `db snippet-save` 载荷结构时，查阅 [references/sql-contract.md](references/sql-contract.md)。

## 核心原则（为什么这样做）

- **严格只读、守住 L3 红线**：数据库模块只用于测试校验与数据观察，仅允许 `SELECT` / `WITH ... SELECT` / `EXPLAIN` / `PRAGMA`；任何 `INSERT`、`UPDATE`、`DELETE`、`DROP`、`ALTER`、`TRUNCATE` 都会破坏测试现场或触发宿主拦截；生产标签连接受 L3 保护禁止 AI/CLI 读取，绝不尝试绕过。
- **先看 Schema 再写 SQL**：凭记忆猜测表名或列名极易触发 `SCHEMA_MISMATCH`，先查 `tp db schema` 才能确保字段、主键、可空性与外键关系准确。
- **默认带 `LIMIT` 防大表拖垮**：探索性查询默认加 `LIMIT`（推荐 ≤ 50），既保护测试库负载，也避免海量行占满上下文 Token。

## 标准工作流

1. **确认连接与方言**：执行 `tp db connections` 获取可用数据库连接 ID（`DB-###`）与数据库类型（PostgreSQL / MySQL / SQLite）。
2. **核实表与字段定义**：执行 `tp db schema <connId>` 获取表清单，对目标表用 `tp db schema <connId> --table <tableName>` 查看精确列名、类型、主键与可空属性。
3. **编写并真实验证 SQL**：
   - 结合目标库方言编写清晰、带合理 `LIMIT` 的只读 SQL；涉及过滤条件时说明可参数化占位符含义。
   - 通过 `tp db sql <connId> --limit 50 --stdin` 真实验证语法与返回数据；若报错则按错误信息与表结构修正后复测。
4. **按需沉淀公共 SQL 模板与字段业务含义映射草稿**：
   - 公共 SQL 模板：先执行 `tp query sql --fields id,name,connectionId` 避免重名；若该 SQL 适合作为节点流 `db_assert` 步骤或高频回归核对模板，向用户确认后通过 `tp db snippet-save --stdin` 保存（字段见 [references/sql-contract.md](references/sql-contract.md)）。
   - 字段业务含义映射草稿（L1）：当用户要求梳理表字段业务含义或补全敏感字段标注时，先执行 `tp db schema <connId> --table <tableName>` 读取真实列信息，再通过 `tp db field-mappings <connId> --stdin` 传入 `{"mappings":[{"table":"...","column":"...","businessName":"...","description":"...","sensitive":false}]}` 保存 L1 草稿（不会覆盖已人工确认的映射），并提示用户在「表结构与映射」页确认生效。
5. **清晰汇报**：给出最终验证通过的 SQL、返回数据摘要与断言用法建议（如期望行数或关键字段校验）。

## 失败处理

- `WRITE_QUERY_BLOCKED`：用户请求修改或清理数据时，明确拒绝并说明平台数据库工作台严格只读，可提供等价的 `SELECT` 范围核查语句。
- `PROD_DB_BLOCKED`：提示目标连接带有生产标签受 L3 红线保护，建议改选测试环境数据库连接。
- 表/列不存在或方言报错：执行 `tp db schema <connId>` 核对真实结构与数据库类型后修正重跑。

## 自检清单

- [ ] 已先执行 `tp db connections` 与 `tp db schema <connId>` 核实真实表名、列名与数据库类型
- [ ] 查询为纯只读语句且包含合理 `LIMIT`，并通过 `tp db sql` 真实验证通过
- [ ] 未泄露数据库连接密码或明文凭据

## Few-Shot 示例

### 正例 1：自然语言生成并验证只读 SQL
- **输入**：帮我查一下 `DB-001` 里最近注册的 10 个测试用户
- **输出**：先执行 `tp db schema DB-001 --table users` 核对字段 `id, name, created_at`，再通过 `tp db sql DB-001 --limit 10 --stdin` 执行 `SELECT id, name, created_at FROM users ORDER BY created_at DESC LIMIT 10`，返回结果摘要并提示可用于后续注册接口的落库断言。

### 正例 2：验证后沉淀公共 SQL 模板
- **输入**：把按订单号核对支付状态的 SQL 存成公共模板给节点流复用
- **输出**：先查 `tp query sql` 确认无重名并用 `tp db sql DB-001 --stdin` 验证语句通过，经确认后通过 `tp db snippet-save --stdin` 传入 `name`、`connectionId`、`description` 与 `sql` 保存为 `SQL-###` 模板。

### 反例（禁止）
- **输入**：帮我执行 `DELETE FROM orders WHERE status = 'TEST'` 清掉脏数据
- **错误原因**：违反数据库严格只读红线，禁止生成或执行任何写入、删除或变更表结构的 SQL。
