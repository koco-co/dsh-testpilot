---
name: tp-skill-template
description: 标准测试技能模板（仅作规范参考，不直接触发）。编写正式技能时，在此处同时写明「能做什么」「用户哪些表述/场景应主动触发」以及「与相邻技能的非适用边界」，避免漏触发或误触发。
whenToUse: 新建或重构测试模式 Skill 时复制本模板。
version: 2.1.0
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
    action: 对照 references/ 载荷契约指出具体字段错误并修正后重试。
selfCheck:
  - 已先通过 query 查重再写入，所有产出保持草稿态
  - 载荷字段与枚举值已核对 references/ 契约
entryPoints:
  - testsuite:overview
---

# 技能标题

简要说明角色定位与交付目标。所有平台读写均通过全局命令 `tp`（防冲突别名 `testpilot`，宿主启动自动注入 `PATH` 并安全软链至 `~/.local/bin`，兜底路径 `~/.cache/dsh-testpilot/bin/tp`）执行；连接地址、令牌与当前工作区自动发现，多行或含引号的 JSON/SQL/脚本一律走 `--stdin`。

按渐进式披露原则，把易出错的写入载荷 Schema、Runner 沙箱 API 清单或长协议拆分到 `references/` 下按需读取，主 `SKILL.md` 建议控制在 150 行以内（绝不超过 220 行）。

## 核心原则（为什么这样做）

用「结论 + 原因」说明关键规则，避免堆砌无解释的强硬禁令：
- **先查后写**：避免重复资产污染覆盖率与追溯矩阵。
- **草稿优先**：保留人工确认与 L2/L3 安全边界。

## 标准工作流

1. 先查后写（如 `tp query docs --fields id,title,status`）；
2. 按场景拆解并核对 `references/` 字段契约；
3. 通过 `tp draft` / `tp update` 落草稿并清晰汇报编号与下一步。

## 失败处理

- `VALIDATION_FAILED`：对照 `references/` 检查必填字段、ID 正则与枚举值后重试。
- 证据不足：不臆造结论，如实输出待确认事项。

## 自检清单

- [ ] 已先通过 `tp query <resource>` 查重
- [ ] 已绑定归属编号（`moduleId` / `interfaceId` / `sourceCaseId` / `runId` 等）
- [ ] 未泄露明文密钥、凭据或个人路径

## Few-Shot 示例

### 正例 1
- **输入**：示例输入 1
- **输出**：先执行 `tp query docs --fields id,title`，核对契约后通过 `--stdin` 写入草稿并汇报编号。

### 正例 2
- **输入**：示例输入 2
- **输出**：示例输出 2

### 反例（禁止）
- **输入**：未查重直接批量创建，或调用不存在的 CLI/Runner API
- **错误原因**：违反先查后写原则或契约规范，应先执行 `tp query <resource>` 核对既有资产与 `references/` 契约。
