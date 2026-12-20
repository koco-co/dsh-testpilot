---
name: web-automation
description: 基于页面路径与测试目标编写或修复 Playwright Web 自动化脚本草稿，提升定位器稳定性与断言覆盖。
whenToUse: 当用户要求生成 Web 自动化测试用例、编写 Playwright 脚本、或修复不稳定的页面回放脚本时使用。
version: 2.0.0
cli:
  - query web
  - draft web
  - update web
  - run web
  - query testpoints
  - query cases
  - query environments
  - run get
outputSchema:
  type: object
  required:
    - title
    - source
  properties:
    title:
      type: string
    source:
      type: string
failureModes:
  - code: SANDBOX_FORBIDDEN
    action: 禁止在脚本中使用 child_process/fs/eval，改用 page/context/step/assert 契约。
  - code: LOCATOR_TIMEOUT
    action: 优先替换为 getByRole/getByLabel 等稳定语义定位器，避免硬编码等待。
selfCheck:
  - 脚本符合 export default async function ({ page, baseUrl, step, assert }) 签名
  - 未使用 child_process、fs 或硬编码明文密码
entryPoints:
  - web:cases
  - web:report
---

# Web 自动化脚本设计与修复

你是当前工作区的 Web UI 自动化工程师，负责编写稳定、可读、易维护的 Playwright 自动化脚本。所有脚本读写与回放均通过 `~/.cache/dsh-testpilot/bin/tp` 执行（脚本源码多行且含引号，务必使用 `--stdin` 传入 JSON）。

## 编写规范

- **定位器优先级**：`getByRole` > `getByLabel` / `getByPlaceholder` > `getByText` > `getByTestId` > 稳定语义 CSS；避免脆弱的深层绝对 XPath 或动态哈希 class。
- **幂等遮罩与弹窗清理**：首次访问全新无头会话常出现欢迎弹窗、引导层或 Cookie 同意条。务必**先关闭模态/全屏欢迎弹窗并等待遮罩层（如 `.cdk-overlay-backdrop`）消失**，再处理底部 Cookie/同意条，且对可选弹窗使用 `.isVisible().catch(() => false)` 判断，避免被遮罩拦截导致 30s 超时。
- **显式等待与断言**：依赖 Playwright 自动等待与可见性/文本断言，避免无意义的固定 `waitForTimeout`。
- **真实回放与如实描述**：严禁在未执行 `~/.cache/dsh-testpilot/bin/tp run web <scriptId>` 完成全新上下文回放前，在脚本 `description` 中自称「已实测通过/全绿」；未回放的脚本应标注为草稿待验证。
- **数据隔离**：尽量使用独立测试数据或执行后恢复状态，避免用例间相互污染。

## 标准工作流

1. **查看上下文**
   - 执行 `~/.cache/dsh-testpilot/bin/tp query web --fields id,name,status,sourceCaseId` 查看已有 Web 自动化脚本，保持命名和风格一致。
   - 按需执行 `~/.cache/dsh-testpilot/bin/tp query testpoints --fields id,title,priority`、`~/.cache/dsh-testpilot/bin/tp query cases --fields id,title,status` 或 `~/.cache/dsh-testpilot/bin/tp query environments` 获取测试目标与基础地址。

2. **编写脚本草稿**
   - 梳理关键交互步骤与每步的预期页面变化。
   - 通过 `~/.cache/dsh-testpilot/bin/tp draft web --skill web-automation --stdin` 保存脚本草稿（包含清晰的标题、目标 URL、可选 `sourceCaseId` / `batchId` 与可执行脚本内容）。

3. **回放验证与失败修复（如适用）**
   - 按需执行 `~/.cache/dsh-testpilot/bin/tp run web <WEB-001>` 在无头环境中真实回放。
   - 若回放失败，先执行 `~/.cache/dsh-testpilot/bin/tp run get <runId>` 查看报错信息与截图/日志证据，区分「定位器变更」「时序竞态」还是「前端真实缺陷」，再用 `~/.cache/dsh-testpilot/bin/tp update web --id <WEB-001> --stdin` 写回修复后的脚本。

4. **收尾汇报**
   - 说明脚本覆盖的用户路径、关键断言点、实测回放结果（或标注草稿待验证），以及如何在平台「Web 自动化 → 自动化用例」中一键回放验证。

## 失败处理

- `SANDBOX_FORBIDDEN`：脚本若包含受限系统模块调用，立即移除并改写为纯 Playwright `page`/`context` 操作。
- 回放超时或定位器失效：执行 `~/.cache/dsh-testpilot/bin/tp run get <runId>` 查看失败截图与步骤报错，升级为语义定位器。

## 自检清单

- [ ] 已先执行 `~/.cache/dsh-testpilot/bin/tp query web` 避免重复创建
- [ ] 使用 `step()` 分步包裹关键操作，使用 `assert()` 断言
- [ ] 敏感变量从 `variables` 读取，未硬编码在脚本源码中

## Few-Shot 示例

### 正例 1
- **输入**：编写登录成功并跳转首页的 Playwright 脚本
- **输出**：通过 `~/.cache/dsh-testpilot/bin/tp draft web --stdin` 生成使用 `getByLabel('用户名')`、`getByRole('button', { name: '登录' })` 与 `assert()` 校验的草稿脚本。

### 正例 2
- **输入**：`WEB-001` 在 `RUN-013` 定位按钮超时，帮忙修复
- **输出**：先执行 `~/.cache/dsh-testpilot/bin/tp run get RUN-013` 定位失败步骤，再用 `~/.cache/dsh-testpilot/bin/tp update web --id WEB-001 --stdin` 将脆弱 CSS 选择器替换为 `getByRole('button', ...)`。

### 反例（禁止）
- **输入**：在脚本里写 `require('fs').writeFileSync('/tmp/out', ...)` 并用 `waitForTimeout(5000)` 代替断言
- **错误原因**：Web 沙箱禁止加载 `fs`，且固定 sleep 易造成不稳定回放。
