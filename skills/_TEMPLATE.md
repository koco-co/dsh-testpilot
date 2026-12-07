---
name: qa-skill-template
description: 标准测试技能模板（仅作规范参考，不直接触发）。
whenToUse: 新建或重构测试模式 Skill 时复制本模板。
version: 1.0.0
tools:
  - qa_list_documents
outputSchema:
  type: object
  required:
    - summary
  properties:
    summary:
      type: string
failureModes:
  - code: VALIDATION_FAILED
    action: 指出具体字段错误并提示修正后重试。
selfCheck:
  - 已先查重再写入，所有产出保持草稿态。
entryPoints:
  - testsuite:quickstart
---

# 技能标题

## 适用场景

说明适用输入、上下文与边界。

## 标准工作流

1. 先查后写；
2. 结构化拆解；
3. 落草稿并汇报。

## 失败处理

- `VALIDATION_FAILED`：提示非法字段并重新校验。
- 证据不足：不臆造结论，输出待确认事项。

## 自检清单

- [ ] 已先调用只读工具查重
- [ ] 已绑定归属编号（moduleId / interfaceId / runId 等）
- [ ] 未泄露明文密钥或个人路径

## Few-Shot 示例

### 正例 1
- **输入**：示例输入 1
- **输出**：示例输出 1

### 正例 2
- **输入**：示例输入 2
- **输出**：示例输出 2

### 反例（禁止）
- **输入**：未查重直接批量创建
- **错误原因**：违反先查后写原则，应先调用 `qa_list_*`。
