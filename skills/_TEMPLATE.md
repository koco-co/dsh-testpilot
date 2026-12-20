---
name: tp-skill-template
description: 标准测试技能模板（仅作规范参考，不直接触发）。
whenToUse: 新建或重构测试模式 Skill 时复制本模板。
version: 2.0.0
cli:
  - doctor
  - query docs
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

## CLI 约定

所有平台操作统一通过本机跨工作区 CLI 入口 `~/.cache/dsh-testpilot/bin/tp`（Windows 下为 `node ~/.cache/dsh-testpilot/bin/tp.cjs`）执行；连接地址、令牌与当前工作区均自动识别，无需手动拼接端口或环境变量。多行或含引号的 JSON 载荷一律使用 `--stdin` 管道传入。

## 适用场景

说明适用输入、上下文与边界。

## 标准工作流

1. 先查后写（如 `~/.cache/dsh-testpilot/bin/tp query docs --fields id,title,status`）；
2. 结构化拆解；
3. 通过 `draft` / `update` 落草稿并汇报。

## 失败处理

- `VALIDATION_FAILED`：提示非法字段并重新校验。
- 证据不足：不臆造结论，输出待确认事项。

## 自检清单

- [ ] 已先通过 `~/.cache/dsh-testpilot/bin/tp query <resource>` 查重
- [ ] 已绑定归属编号（moduleId / interfaceId / runId 等）
- [ ] 未泄露明文密钥或个人路径

## Few-Shot 示例

### 正例 1
- **输入**：示例输入 1
- **输出**：先执行 `~/.cache/dsh-testpilot/bin/tp query docs --fields id,title`，再通过 `--stdin` 写入草稿。

### 正例 2
- **输入**：示例输入 2
- **输出**：示例输出 2

### 反例（禁止）
- **输入**：未查重直接批量创建
- **错误原因**：违反先查后写原则，应先执行 `~/.cache/dsh-testpilot/bin/tp query <resource>` 核对既有资产。
