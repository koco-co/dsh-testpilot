# Web 自动化 — Runner 沙箱与 CLI 契约

严格对齐 `src/runner/web-runner.ts` 与 `src/shared/entities.ts`（`webScriptCreate` / `webScriptPatch`）。

## 1. 脚本导出签名与可用入参

```ts
export default async function ({ page, context, baseUrl, variables, step, assert }) {
  await step('打开首页并清理可选欢迎弹窗', async () => {
    await page.goto(baseUrl)
    const dismiss = page.getByRole('button', { name: /dismiss|关闭|我知道了/i })
    if (await dismiss.isVisible().catch(() => false)) {
      await dismiss.click()
      await page.locator('.cdk-overlay-backdrop').waitFor({ state: 'hidden', timeout: 5000 }).catch(() => {})
    }
  })

  await step('登录并校验跳转', async () => {
    await page.getByLabel('用户名').fill(variables.testUser ?? '')
    await page.getByLabel('密码').fill(variables.testPass ?? '')
    await page.getByRole('button', { name: '登录' }).click()
    const heading = await page.getByRole('heading', { name: /首页|工作台/ }).isVisible()
    assert(heading, '登录后应展示首页标题')
  })
}
```

### 入参说明
- `page` / `context`：Playwright `Page` / `BrowserContext`（默认单步超时 `min(timeoutMs, 30000)`）。
- `baseUrl`：来自所选测试环境的入口地址。
- `variables`：`Record<string, string>`，环境变量与托管凭据（日志与异常自动脱敏）。
- `step(name, fn)`：分步计时并记录步骤状态到运行报告。
- `assert(condition, message)`：**纯函数**（无 `assert.ok` / `assert.equal`），条件为假时抛出 `new Error(message)`。

### 沙箱限制
- 禁止 `require(...)`（`fs`、`child_process` 等全部拦截）、禁止 `new Function` / `eval` / WebAssembly，`process.env` 为空冻结对象。
- 导航、`fetch` 与 `xhr` 请求受工作区白名单与 DNS 反重绑定校验，目标跳转超出白名单会被 `blockedbyclient` 拦截。

## 2. CLI 写入载荷（`tp draft web --stdin` / `tp update web --id <WEB-###> --stdin`）

注意：脚本名字段是 **`name`**（不是 `title`）。

```json
{
  "name": "用户正常登录并跳转首页",
  "description": "草稿待回放验证：覆盖欢迎弹窗清理与登录成功断言",
  "source": "export default async function ({ page, baseUrl, variables, step, assert }) { ... }",
  "headless": true,
  "sourceCaseId": "CASE-003",
  "batchId": "ABATCH-001",
  "rebind": false
}
```
- `sourceCaseId`（可选）：关联功能用例 `CASE-###`，Host 自动建立双向关联；若该用例已关联旧脚本，需显式传 `"rebind": true`。
- `batchId`（可选）：批量生成批次 `ABATCH-###`。
- 更新已有脚本时建议传 `--version <n>` 触发乐观锁保护。
