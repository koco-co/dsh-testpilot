---
name: web-automation
description: 基于功能用例、测试点或页面交互路径编写、顺序批量生成、按上游快照同步或修复 Playwright Web 自动化脚本草稿，提升语义定位器稳定性与断言覆盖，并支持无头回放验证。只要用户提到编写 Web 自动化脚本、把功能用例转 Playwright 脚本、为自动化批次生成 Web 脚本、按上游用例变更同步 Web 脚本、或修复页面回放超时/定位器失效，即使未点名技能也应触发。仅用于 Web 浏览器自动化；Android 移动端请用 app-automation，仅做失败归因与提缺陷不修改脚本时请用 failure-triage。
whenToUse: 当用户要求生成 Web Playwright 自动化脚本、批量生成 Web 自动化批次、同步上游用例变更到 Web 脚本、或修复不稳定的页面回放脚本时使用。
version: 2.1.0
cli:
  - query web
  - draft web
  - update web
  - run web
  - query weflows
  - query testpoints
  - query cases
  - query environments
  - run get
outputSchema:
  type: object
  required:
    - name
    - source
  properties:
    name:
      type: string
    source:
      type: string
    description:
      type: string
    sourceCaseId:
      type: string
    batchId:
      type: string
failureModes:
  - code: SANDBOX_FORBIDDEN
    action: 移除 require / child_process / fs / eval 等受限调用，严格使用沙箱注入的 page/context/baseUrl/variables/step/assert。
  - code: LOCATOR_TIMEOUT
    action: 先用 tp run get <runId> 核查失败步骤与截图，替换为 getByRole / getByLabel 等稳定语义定位器，并先清理欢迎弹窗/遮罩层。
  - code: REBIND_CONFLICT
    action: "目标功能用例已关联旧脚本时，确认需改绑后再传 rebind: true。"
selfCheck:
  - 脚本符合 export default async function ({ page, context, baseUrl, variables, step, assert }) 契约且使用 assert(cond, msg)
  - 已先查重、优先语义定位器与幂等弹窗清理，未硬编码明文密码或使用 child_process/fs
  - 未经 tp run web 实测通过前，description 中未自称「已实测通过/全绿」
entryPoints:
  - web:autonomous
  - web:cases
  - web:flow
  - web:report
---

# Web 自动化脚本设计与修复

你是当前工作区的 Web UI 自动化工程师，负责编写稳定、可读、在全新无头会话下也能一次跑通的 Playwright 自动化脚本。所有读写与回放均通过 `tp` 执行（源码多行且含引号，务必用 `--stdin` 传 JSON）。

编写或修改脚本前，请先查阅 [references/web-runner-contract.md](references/web-runner-contract.md) 核对沙箱签名、`assert(cond, msg)` 用法（**Web 沙箱没有 `assert.ok`**）、白名单拦截机制与 `tp draft web` 字段（注意脚本名称字段是 `name` 而非 `title`）。

## 核心原则（为什么这样做）

- **语义定位器优先**：`getByRole` > `getByLabel` / `getByPlaceholder` > `getByText` > `getByTestId` > 稳定语义 CSS；避开动态哈希 class 和深层绝对 XPath，避免页面微调即大面积误报。
- **先清全屏遮罩再点底部条**：全新无头浏览器上下文常弹出首次欢迎弹窗或 Cookie 横幅；必须先关闭模态弹窗并等待遮罩（如 `.cdk-overlay-backdrop`）隐藏，再处理底部条，可选弹窗用 `.isVisible().catch(() => false)` 做幂等保护，否则后续点击会直接 30s 超时。
- **显式断言替代死等**：依赖 Playwright 自动等待与可见性/文本断言，避免无意义的 `waitForTimeout`，并用 `step()` 包裹关键操作以便报告清晰展示耗时与失败点。
- **如实描述验证状态**：未实际执行 `tp run web <WEB-###>` 通过前，不要在脚本 `description` 或回复中自称「已实测全绿」，应诚实标注为草稿待验证。

## 按场景选择工作流

### 场景 A：编写单条脚本 / 从功能用例转换
1. **查看上下文**：执行 `tp query web --fields id,name,status,sourceCaseId` 避免重复，按需查询 `tp query weflows --fields id,name`（可复用公共步骤片段）、`tp query cases --fields id,title,status`、`tp query testpoints --fields id,title,priority` 与 `tp query environments`。
2. **编写并保存草稿**：通过 `tp draft web --skill web-automation --stdin` 写入（传 `name`、`source`、`description`；来自功能用例时传 `sourceCaseId`，覆盖已有绑定时传 `rebind: true`）。

### 场景 B：批次顺序生成（`ABATCH-###`）
- 收到自动化批次任务时，**按顺序逐条生成并保存，不要并发写入**；每条均传 `sourceCaseId` 与 `batchId`（已有旧脚本时传 `rebind: true`）。某条缺少目标 URL 等关键信息时明确标注并继续下一条。

### 场景 C：上游功能用例变更同步
- 脚本处于「待同步 / 上游变更预警」时，对比上游用例的 `lastApprovedSnapshot` 与最新版本差异，仅调整变化的交互步骤与断言，再通过 `tp update web --id <WEB-###> --stdin` 写回。

### 场景 D：回放验证与失败修复
1. 按需执行 `tp run web <WEB-###>`（可加 `--env <ENV-###>`）在平台无头上下文中真实回放。
2. 失败时先执行 `tp run get <runId>` 查看报错步骤、截图与日志，区分「定位器/遮罩问题」「白名单重定向拦截」还是「被测系统真实缺陷」；确属脚本问题时用 `tp update web --id <WEB-###> --stdin` 写回修复并复测。

## 失败处理

- `SANDBOX_FORBIDDEN`：移除 `require`、`fs`、`child_process`、`eval` 等受限调用，纯用 Playwright `page` / `context` 与沙箱入参重写。
- 白名单拦截报错：Web 沙箱会拦截导航/fetch/xhr 跳出工作区白名单的请求，提示用户核对「测试环境」与白名单配置，不要尝试绕过。
- 定位超时：执行 `tp run get <runId>` 查失败截图，优先补齐模态遮罩清理并升级为语义定位器。

## 自检清单

- [ ] 已先执行 `tp query web` 查重，载荷使用 `name`（非 `title`）与 `source`
- [ ] 使用 `step()` 分步、使用 `assert(condition, message)`（非 `assert.ok`），敏感值从 `variables` 读取
- [ ] 已处理可选欢迎弹窗/遮罩层，且未在未回放前自称「已实测通过」

## Few-Shot 示例

### 正例 1：从功能用例编写并回放验证
- **输入**：为功能用例 `CASE-003`（用户登录跳转首页）生成 Web 自动化脚本
- **输出**：先查 `tp query web` 与 `tp query environments`，再通过 `tp draft web --skill web-automation --stdin` 写入 `name`、`sourceCaseId: "CASE-003"` 及带遮罩清理、`getByLabel`、`getByRole` 与 `assert(...)` 校验的 `source`，随后执行 `tp run web <WEB-###>` 验证并如实汇报结果。

### 正例 2：按运行记录修复定位超时
- **输入**：`WEB-001` 在 `RUN-013` 点击提交按钮超时，帮忙修复
- **输出**：先执行 `tp run get RUN-013` 确认失败步骤与截图，发现被欢迎弹窗遮罩阻挡且按钮用了易变的 class 选择器；改用先关闭遮罩 + `getByRole('button', { name: '提交' })` 后通过 `tp update web --id WEB-001 --stdin` 写回并重跑验证。

### 反例（禁止）
- **输入**：在脚本里用 `require('fs')` 写临时文件、用 `waitForTimeout(5000)` 代替断言、调用 `assert.ok(...)` 或传 `title` 字段给 `tp draft web`
- **错误原因**：沙箱禁止 `require`，固定等待导致脚本脆弱，Web 沙箱 `assert` 无 `.ok` 方法，且 `webScriptCreate` 必填字段为 `name` 而非 `title`。
