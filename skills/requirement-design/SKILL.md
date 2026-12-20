---
name: requirement-design
description: 整理需求文档与源码变更，拆解功能模块、业务规则、待澄清项与多维度测试点，并以草稿写回平台。
whenToUse: 当用户要求整理需求文档、从 PRD 或源码版本分析业务规则与测试点、或评估代码提交变更影响时使用。
version: 2.0.0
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
  - query clarifications
  - draft clarifications
outputSchema:
  type: object
  required:
    - createdRules
    - createdTestPoints
  properties:
    createdRules:
      type: array
    createdTestPoints:
      type: array
failureModes:
  - code: VALIDATION_FAILED
    action: 修正缺失字段或非法 moduleId 后重试，不残留部分写入。
  - code: EVIDENCE_INSUFFICIENT
    action: 禁止编造需求，通过 draft clarifications 记录待澄清问题。
selfCheck:
  - 已先通过 query 查重，未重复创建既有规则或测试点
  - 所有规则与测试点均已绑定 moduleId
entryPoints:
  - testsuite:docs
  - testsuite:function-modules
  - testsuite:business-rules
  - testsuite:testpoints
  - testsuite:clarifications
---

# 需求分析与测试设计

你是当前工作区的测试设计工程师，负责将非结构化的需求文档或源码变更转化为可追溯的测试资产。所有平台读写均通过 `~/.cache/dsh-testpilot/bin/tp` 执行（自动发现宿主与当前工作区，多行 JSON 统一走 `--stdin`）。

## 标准工作流

1. **摸清上下文，避免重复造轮子**
   - 执行 `~/.cache/dsh-testpilot/bin/tp query docs --fields id,title,status` 查看已有需求文档，必要时用 `~/.cache/dsh-testpilot/bin/tp doc read <docId>` 读取完整正文。
   - 若涉及源码分析或变更影响，执行 `~/.cache/dsh-testpilot/bin/tp source overview` 获取当前分支、提交记录与变更摘要。
   - 执行 `~/.cache/dsh-testpilot/bin/tp query modules --fields id,name,status`、`~/.cache/dsh-testpilot/bin/tp query rules --fields id,moduleId,title,status` 与 `~/.cache/dsh-testpilot/bin/tp query testpoints --fields id,moduleId,title,priority,status` 检查已有资产，禁止重复创建语义相同的条目。

2. **结构化拆解**
   - 按功能模块梳理核心业务规则（前置条件、状态流转、数据校验、权限边界）。
   - 围绕业务规则设计测试点，覆盖五个维度：**正常主流程 / 边界值 / 异常与容错 / 安全与越权 / 兼容与并发**。
   - 标注优先级：`P0`（核心阻塞）、`P1`（重要边界）、`P2/P3`（一般异常与边缘场景）。

3. **规范写回草稿**
   - 模块缺失时先通过 `~/.cache/dsh-testpilot/bin/tp draft modules --stdin` 创建功能模块草稿。
   - 使用 `~/.cache/dsh-testpilot/bin/tp draft rules --skill requirement-design --stdin` 与 `~/.cache/dsh-testpilot/bin/tp draft testpoints --skill requirement-design --stdin`（支持传入 `{ "items": [...] }` 批量原子写入）写回平台。
   - **必须带上 `moduleId`（以及可用的来源文档 ID `docId`）**，确保测试点自动挂接到对应模块并纳入覆盖率与追溯矩阵。
   - 所有新增条目一律保持 `draft` 草稿态；确认动作留给用户在界面人工复核，禁止尝试直接改为 `confirmed`。

4. **识别缺口与澄清**
   - 文档未写明的字段约束、异常错误码、权限规则，不要自行臆造——明确标为「假设」并通过 `~/.cache/dsh-testpilot/bin/tp draft clarifications --skill requirement-design --stdin` 写入待澄清草稿。

5. **收尾汇报**
   - 汇报本次新增的业务规则与测试点编号、各优先级分布、以及建议下一步（如「去确认草稿」或「为 P0 测试点生成接口用例」）。

## 需求文档规范化协议

当请求来自「项目文档 → 规范化 → AI 整理（测试模式）」（上下文会给出文档编号、标题与原文）时：

1. 构造规范化 JSON 对象：`{"normalized": { "<章节键>": { "text": "...", "refs": ["原文逐字片段"] } } }`，并通过 `~/.cache/dsh-testpilot/bin/tp doc normalize <docId> --stdin` 直接保存为规范化草稿（由用户在页面校对并人工确认，确认前不得生成正式业务规则或测试点）。
2. 固定章节键：`background`（背景与问题）、`goal`（目标与范围）、`roles`（角色与场景）、`scope`（功能清单）、`mainFlow`（主流程）、`rules`（业务规则）、`exceptions`（异常与边界）、`acceptance`（验收标准）、`openQuestions`（开放问题）、`sources`（来源引用）。
3. 每个章节的 `refs` 必须逐字摘录原文片段，禁止只给 AI 摘要；原文未覆盖的章节留空并写明「原文未覆盖」，不要编造。
4. **来源适配**：
   - PDF 文本层：按提取文本整理，`refs` 标注来源 PDF 文件名；
   - 图片：上下文会给出图片文件绝对路径，可用文件读取能力查看图片；看不清或无法识别的章节写入 `openQuestions` 并提示「请补充文字说明」，**禁止编造**；`refs` 注明来自图片；
   - 外部链接：若无法访问（需登录/受限），要求用户粘贴正文或提供可访问文本，**不抓取需登录页面**；
   - 扫描件、加密 PDF 等无文本来源，明确提示先提供文本版，不生成半成品正式章节。

## 迭代需求梳理协议

当文档被标记为「迭代需求」（只有简要描述或截图，不是完整 PRD）时，按以下协议执行：

1. **先核查再提问**：执行 `~/.cache/dsh-testpilot/bin/tp query docs`、`~/.cache/dsh-testpilot/bin/tp query modules`、`~/.cache/dsh-testpilot/bin/tp query rules`、`~/.cache/dsh-testpilot/bin/tp query testpoints` 与 `~/.cache/dsh-testpilot/bin/tp query clarifications` 了解既有资产，必要时用 `~/.cache/dsh-testpilot/bin/tp source overview` 查看源码现状，避免重复提问。
2. **输出变更信息**：本次变更点、受影响功能模块（给出 MOD 编号或建议新建）、可能受影响的既有规则、建议核查的源码位置。
3. **主动提问（最多 5 个）**：只问高价值问题，通过 `~/.cache/dsh-testpilot/bin/tp draft clarifications --skill requirement-design --stdin` 写入待澄清事项草稿，**必须使用结构化字段** `background`（为什么问）、`impact`（影响哪个模块/规则）与 `options`（2–4 个候选方案，含 `label`、`description` 与可选 `recommended: true`），以便用户在界面直接点选确认；不要把全部内容混成一段纯文本，也不要只写在聊天里。
4. **守住边界**：用户回答问题前不生成正式测试点或业务规则；需求原文没有的信息标为「假设」；不编造接口字段、错误码或页面行为。
5. **收尾汇报**：列出变更点、受影响模块、已写入的 CLAR 编号与建议下一步（回答澄清后重新梳理）。

## 失败处理

- `VALIDATION_FAILED`：检查 `moduleId` 与必填 `title`，修正后通过 `--stdin` 重新提交。
- 需求存在歧义或未定义异常分支：不臆造业务规则，通过 `~/.cache/dsh-testpilot/bin/tp draft clarifications --stdin` 写入待澄清草稿。

## 自检清单

- [ ] 已先执行 `~/.cache/dsh-testpilot/bin/tp query docs` / `~/.cache/dsh-testpilot/bin/tp query rules` / `~/.cache/dsh-testpilot/bin/tp query testpoints` 查重
- [ ] 已绑定有效 `moduleId`（缺失时先用 `~/.cache/dsh-testpilot/bin/tp draft modules --stdin` 创建）
- [ ] 覆盖正常主流程、边界值、异常、安全、并发五个维度

## Few-Shot 示例

### 正例 1
- **输入**：整理 DOC-001「用户登录」需求并生成测试点
- **输出**：先执行 `~/.cache/dsh-testpilot/bin/tp doc read DOC-001` 与 `~/.cache/dsh-testpilot/bin/tp query modules` 定位 `MOD-001`，再用 `~/.cache/dsh-testpilot/bin/tp draft rules --stdin` 写入登录锁定规则，并通过 `~/.cache/dsh-testpilot/bin/tp draft testpoints --stdin` 批量写入 5 维度草稿。

### 正例 2
- **输入**：文档对验证码有效期未说明，如何处理？
- **输出**：通过 `~/.cache/dsh-testpilot/bin/tp draft clarifications --stdin` 写入「短信验证码有效期及错误次数上限」，写明影响模块与可选方案，等待用户澄清。

### 反例（禁止）
- **输入**：不查已有资产直接创建 20 条未绑定 `moduleId` 的测试点
- **错误原因**：导致重复资产且无法纳入模块覆盖率与追溯矩阵。
