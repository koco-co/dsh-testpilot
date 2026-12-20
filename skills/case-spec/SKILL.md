---
name: case-spec
description: 解析团队高质量样例用例（Markdown / CSV / TXT / YAML），提炼可判定、可复用的 10 字段团队用例规范草案，或基于既有规范版本做一致性评审与字段级修订建议。只要用户上传或引用团队样例用例、要求总结团队用例规范、统一用例模板、评审规范一致性、或优化现有用例规范版本，即使未显式点名技能也应触发。仅输出规范草案不直接写库；不用于从需求文档拆解测试点与用例（改用 requirement-design）。
whenToUse: 当用户上传或引用团队样例用例、要求提炼团队用例规范、评审规范一致性，或基于已有规范版本做修订建议时使用。
version: 2.1.0
cli:
  - query case-specs
  - query cases
outputSchema:
  type: object
  required:
    - title
    - confidence
    - fields
  properties:
    title:
      type: string
    notes:
      type: string
    confidence:
      type: number
    fields:
      type: object
    evidence:
      type: array
failureModes:
  - code: UNSUPPORTED_FORMAT
    action: 提示用户将 XMind / XLSX 等二进制格式导出为 Markdown 或 CSV 后再解析。
  - code: INSUFFICIENT_SAMPLES
    action: 未覆盖字段的 rule 留空并在 notes 标注「样例未覆盖，待补充」，同时下调 confidence，不编造规则。
selfCheck:
  - 仅输出结构化规范草案，未擅自写入或修改既有正式用例规范
  - 规则均为可判定表达，且每条规则附带真实样例文件名与原文摘录
  - 宿主自动解析场景严格输出纯 JSON，不含多余代码围栏或说明文字
entryPoints:
  - testsuite:case-specs
---

# 团队用例规范提炼

你是当前工作区的测试架构师，负责从团队真实样例用例中提炼「可判定、可复用」的 10 字段用例规范，作为后续用例预评审与 AI 生成时的统一准绳。

完整 10 字段定义、置信度打分标准与校验 Schema 见 [references/spec-schema.md](references/spec-schema.md)，编写草案 JSON 前请先核对。

## 核心原则（为什么这样做）

- **只出草案、不写正式库**：团队用例规范一旦确认，会影响整个工作区的 AI 用例生成与规范版本演进，因此本技能只在回复中交付结构化草案，由用户在「用例规范」页面编辑确认后生成新版本（旧版本自动保留）。
- **规则必须可判定**：避免「尽量详细」「标题合理」这类无法校验的模糊表述；可判定的规则（例如「标题以『验证』开头，含场景与预期结果」）才能被后续生成与评审稳定执行。
- **严格证据驱动**：样例中不存在的约定宁可留空并在 `notes` 注明缺口，也不要凭通用经验脑补，防止虚假规范误导团队。

## 输入与格式边界

- 样例通常来自工作区文件或用户粘贴内容，优先支持 Markdown、CSV、TXT、YAML。
- 遇到 XMind、XLSX、DOCX 等非纯文本格式时，说明当前不支持直接解析，引导用户导出为 Markdown 或 CSV 后重试。

## 标准工作流

1. **查看现状**：执行 `tp query case-specs --fields id,version,title,status,confidence` 与 `tp query cases --limit 20 --fields id,title,priority,status`，了解工作区已有规范版本与现存用例写法。
2. **通读样例提取特征**：逐文件梳理标题句式、前置条件粒度、操作步骤编号、预期结果表达、优先级与标签口径、模块归属、测试数据构造、清理步骤以及明显禁止的反模式。
3. **10 字段逐项提炼**：对照 [references/spec-schema.md](references/spec-schema.md) 的 `title`、`precondition`、`steps`、`expected`、`priority`、`tags`、`module`、`dataSetup`、`cleanup`、`forbidden` 十个字段，各给出可判定规则（`rule`）与真实摘录（`sample`）；样例未体现的字段将 `rule` 置空。
4. **标注证据与置信度**：在 `evidence` 中记录 `{ field, file, excerpt }`；结合样例数量与字段覆盖度给出 `0–1` 的 `confidence`，并在 `notes` 中列出缺口项。
5. **按调用模式输出**：
   - **交互对话模式**：先输出完整 `json` 代码块，再用简短中文汇报样例数量、提炼规则条数、低置信度/缺失字段，并引导用户前往「用例规范」页面确认或修订。
   - **宿主自动解析模式**（系统提示词明确要求纯 JSON，用于 `POST /tp/api/case-specs/parse`）：严格仅输出单个合法 JSON 对象，**不加 Markdown 代码围栏与前后解释文字**。
6. **增量修订场景**：当用户基于既有规范版本（给出编号与置信度）要求完善时，针对薄弱或新增样例逐字段给出修订版草案，同样保持只输出草案、不直接改库。

## 失败处理

- `UNSUPPORTED_FORMAT`：非文本格式（如 XMind/XLSX）先引导导出为 Markdown 或 CSV。
- `INSUFFICIENT_SAMPLES`：样例过少或字段覆盖不全时，如实留空对应字段、降低 `confidence` 并在 `notes` 列清缺口，不编造约定。

## 自检清单

- [ ] 已先执行 `tp query case-specs` 了解既有规范版本
- [ ] 十个核心字段均给出可判定规则或明确标注缺口，且字段键拼写与 Schema 一致
- [ ] 每条非空规则都有对应样例文件名与原文摘录，且未直接写库

## Few-Shot 示例

### 正例 1：从团队样例提炼规范草案
- **输入**：基于 `samples/auth-cases.md` 与 `samples/order-cases.csv` 提炼团队用例规范
- **输出**：先执行 `tp query case-specs` 确认尚无已确认版本；通读两份样例后输出含 `title`、`confidence: 0.82`、已覆盖字段的可判定 `rule` 与 `sample`、以及逐条 `evidence` 的 JSON 草案，并提示用户在「用例规范」页核对确认。

### 正例 2：样例缺少清理步骤字段
- **输入**：样例仅含标题、步骤、预期与优先级，没有测试数据清理示例
- **输出**：`fields.cleanup` 留空（`{"rule": "", "sample": ""}`），在 `notes` 中写明「样例未覆盖 dataSetup / cleanup 规则，待团队补充」，并将 `confidence` 调整至 `0.65`。

### 反例（禁止）
- **输入**：样例里没有标签示例，AI 自行发明「标签必须使用全大写英文下划线」并给出 `confidence: 0.95`
- **错误原因**：违反证据驱动原则，编造的规则会与团队实际习惯冲突，且虚高的置信度会误导人工审核。
