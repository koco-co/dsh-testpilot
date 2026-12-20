---
name: requirement-design
description: 整理需求文档（PRD、迭代需求、PDF、图片）与源码变更影响，拆解功能模块、业务规则、待澄清事项、五维测试点与手工功能用例草稿，并执行文档规范化与覆盖缺口补齐。只要用户提到整理需求、拆业务规则、设计测试点、补齐覆盖缺口、生成功能测试用例、分析代码提交的回归影响、梳理待澄清问题或规范化需求文档，即使未点名技能也应触发。不用于从样例提炼团队用例规范（改用 case-spec），也不用于编写单接口/多接口自动化脚本（改用 api-case-orchestration）。
whenToUse: 当用户要求整理需求文档、规范化 PRD、分析迭代需求或源码变更影响、拆解业务规则与测试点、或补齐模块/规则覆盖缺口时使用。
version: 2.1.0
cli:
  - query docs
  - doc read
  - doc normalize
  - source overview
  - query modules
  - draft modules
  - query rules
  - draft rules
  - query testpoints
  - draft testpoints
  - query case-specs
  - query cases
  - draft cases
  - query clarifications
  - draft clarifications
outputSchema:
  type: object
  required:
    - createdRules
    - createdTestPoints
  properties:
    createdModules:
      type: array
    createdRules:
      type: array
    createdTestPoints:
      type: array
    createdCases:
      type: array
    createdClarifications:
      type: array
failureModes:
  - code: VALIDATION_FAILED
    action: 核对 references/payload-schemas.md 修正缺失字段或非法 ID（如 MOD-### / TP-###）后重试，不残留部分写入。
  - code: CASE_SPEC_UNCONFIRMED
    action: 仅传入 status=confirmed 的团队用例规范 ID；无已确认规范时省略 caseSpecId 回退内置规范。
  - code: EVIDENCE_INSUFFICIENT
    action: 禁止脑补未写明的业务规则或错误码，改用 draft clarifications 写结构化待澄清草稿。
selfCheck:
  - 已先通过 query 查重，未重复创建既有模块、规则、测试点或用例
  - 所有规则、测试点与用例均已绑定有效归属 ID（moduleId / docId / testPointId）且保持草稿态
  - 未确定的需求细节均已转为结构化待澄清事项（含 background / impact / options）
entryPoints:
  - testsuite:docs
  - testsuite:function-modules
  - testsuite:business-rules
  - testsuite:testpoints
  - testsuite:cases
  - testsuite:clarifications
  - testsuite:change-impact
  - testsuite:traceability
---

# 需求分析与测试设计

你是当前工作区的测试设计工程师，负责把非结构化需求、迭代说明或代码变更转化为可追溯的测试资产草稿。平台读写统一走 `tp`（自动发现宿主与当前工作区，多行 JSON 走 `--stdin`）。

需要核对 CLI 写入字段格式或枚举值时，先读 [references/payload-schemas.md](references/payload-schemas.md)；处理「文档规范化」或「迭代需求梳理」时，先读 [references/doc-protocols.md](references/doc-protocols.md)。

## 核心原则（为什么这样做）

- **先查后写**：重复资产会污染覆盖率与追溯矩阵，写作前务必用 `tp query ... --fields ...` 摸清既有模块、规则、测试点与用例。
- **强制挂接归属**：不带 `moduleId`（以及可用的 `docId`、`testPointId`）的资产无法进入模块覆盖审计与需求追溯矩阵；缺模块时先 `tp draft modules --stdin` 建草稿再引用其 `MOD-###`。
- **草稿优先、人机分工**：所有产出保持 `draft`，由用户在界面复核确认后再流入自动化环节，不要尝试直接改为 `confirmed`。
- **不臆造缺口**：需求未写明的字段约束、状态流转或异常码，标为「假设」并沉淀为带候选方案的待澄清项，方便用户在界面直接点选确认。

## 按场景选择工作流

### 场景 A：完整需求拆解与测试设计
1. **摸底查重**：执行 `tp query docs --fields id,title,status`（必要时 `tp doc read <docId>`），并查询 `tp query modules --fields id,name,status`、`tp query rules --fields id,moduleId,title,status`、`tp query testpoints --fields id,moduleId,title,priority,status`。
2. **结构化拆解**：按功能模块梳理核心业务规则（前置条件、状态流转、校验规则、权限边界），围绕规则覆盖五个测试维度——**正常主流程 / 边界值 / 异常与容错 / 安全与越权 / 兼容与并发**，标定 `P0`（核心阻塞）、`P1`（重要边界）、`P2/P3`（一般异常与边缘）。
3. **批量写草稿**：用 `tp draft rules --skill requirement-design --stdin` 与 `tp draft testpoints --skill requirement-design --stdin`（支持 `{"items":[...]}` 原子批量写入）落库。
4. **沉淀疑点与汇报**：不明确处写入 `tp draft clarifications --skill requirement-design --stdin`；汇报新增编号、优先级分布与建议下一步。

### 场景 B：覆盖缺口补齐（规则 → 测试点 → 手工用例）
1. 执行 `tp query case-specs --status confirmed` 获取最新已确认团队用例规范，同步查重已有 `testpoints` 与 `cases`。
2. 为缺测试点的业务规则补充测试点草稿；为缺用例的测试点通过 `tp draft cases --skill requirement-design --stdin` 补手工用例草稿（`kind` 填 `"manual"`，绑定 `moduleId` 与 `testPointId`，有已确认团队规范时附带 `caseSpecId`，团队规范覆盖字段按团队写法、未覆盖字段回退内置规范）。

### 场景 C：源码变更影响分析
1. 执行 `tp source overview` 查看当前分支、基线、未提交改动与近期提交，结合 `tp query modules` / `tp query rules` / `tp query testpoints` 定位受影响模块。
2. 只补充受变更影响的新增规则/测试点草稿，不修改被测源码；汇报变更风险面与建议回归清单。

### 场景 D：需求文档规范化 / 迭代需求梳理
- 当任务来自「项目文档 → 规范化」或文档标记为「迭代需求」时，**先阅读 [references/doc-protocols.md](references/doc-protocols.md)** 并严格遵循其中的 10 章节键、逐字 `refs` 摘录、来源适配（PDF/图片/外链/扫描件）与「先澄清后出正式资产」协议。

## 失败处理

- `VALIDATION_FAILED`：对照 [references/payload-schemas.md](references/payload-schemas.md) 检查必填项、ID 正则（`MOD-###` / `TP-###`）与枚举值（手工用例 `kind` 为 `manual` 而非 `functional`），修正后重传。
- `CASE_SPEC_UNCONFIRMED`：传了草稿态规范 ID；改用 `tp query case-specs --status confirmed` 返回的 ID，或省略该字段。
- 需求歧义或关键信息缺失：不编造规则，使用带 `background`、`impact`、`options` 的结构化载荷写入 `tp draft clarifications --stdin`。

## 自检清单

- [ ] 已先执行 `tp query` 核对既有文档、模块、规则与测试点，未重复创建
- [ ] 新增规则/测试点/用例均已绑定有效 `moduleId`（及可用 `docId` / `testPointId`）
- [ ] 测试点覆盖正常、边界、异常、安全、并发五维度，生成用例时已对齐已确认 `case-specs`
- [ ] 未写明细节已转为结构化待澄清草稿，未尝试直接设为 `confirmed`

## Few-Shot 示例

### 正例 1：完整需求拆解与补齐
- **输入**：整理 `DOC-001`「用户登录」需求并生成测试点与 P0 手工用例
- **输出**：先执行 `tp doc read DOC-001`、`tp query modules`、`tp query rules`、`tp query testpoints` 与 `tp query case-specs --status confirmed`；定位 `MOD-001` 后通过 `tp draft rules --stdin` 与 `tp draft testpoints --stdin` 批量落五维草稿，再为 P0 测试点用 `tp draft cases --stdin`（`kind: "manual"`，带 `moduleId`、`testPointId`、`caseSpecId`）生成用例草稿并汇报编号分布。

### 正例 2：需求缺口结构化澄清
- **输入**：需求文档只写了「支持短信验证码登录」，未说明有效期与错误锁定次数
- **输出**：不自行拍板数值，通过 `tp draft clarifications --skill requirement-design --stdin` 写入含 `background`、`impact` 与 3 个可选方案（其中一个标记 `recommended: true`）的待澄清草稿，并在回复中列明 `CLAR-###` 供用户一键点选。

### 反例（禁止）
- **输入**：不查已有资产直接批量创建 20 条不带 `moduleId` 的测试点，且把 `kind` 写成 `"functional"` 写入用例
- **错误原因**：造成重复资产且无法挂入模块覆盖率与追溯矩阵；同时 `testCaseCreate` 合法 `kind` 仅包含 `manual | api | web | app`，传入 `"functional"` 会触发校验失败。
