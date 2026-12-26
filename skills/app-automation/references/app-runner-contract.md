# Android APP 自动化 — Runner 沙箱与 CLI 契约

严格对齐 `src/runner/app-runner.ts` 与 `src/shared/entities.ts`（`appScriptCreate` / `appScriptPatch`）。

## 1. 脚本导出签名与注入对象

```ts
export default async function ({ driver, deviceId, appiumUrl, variables, step, assert, log }) {
  // ...
}
```

### `driver` 真实支持的方法
- `driver.sessionId`：当前 WebDriver 会话 ID
- `driver.$(selector)`：返回元素句柄，支持以下方法：
  - `click()`
  - `setValue(text)`（自动先 clear 再输入）
  - `getText()`
  - `isDisplayed()`（返回 `boolean`，未找到元素时返回 `false`）
  - `waitForDisplayed({ timeout?: number })`（默认 10000ms，超时抛错）
- `driver.$$(selector)`：返回匹配元素数组
- `driver.click(selector)`：快捷点击（等价 `driver.$(selector).click()`）
- `driver.setValue(selector, text)`：快捷输入（等价 `driver.$(selector).setValue(text)`）
- `driver.getText(selector)`：快捷取文本
- `driver.pause(ms)`：暂停（上限 30000ms，仅在确需过渡动画等待时少量使用）
- `driver.back()`：系统返回键
- `driver.getPageSource()`：获取当前页面 XML 控件树
- `driver.getCurrentPackage()`：安全只读获取前台应用包名（调用 W3C Appium `current_package`，比 `getPageSource()` 更快）
- `driver.takeScreenshot()`：返回 Base64 截图
- `driver.execute(script, args)`：调用 Appium `execute/sync`（如 `mobile: scrollGesture`）
- `driver.activateApp(appId)` / `driver.terminateApp(appId)`：切换或关闭应用

> **注意**：`driver.sendKeys` 与顶层 `driver.isDisplayed(sel)` **均不存在**，请勿调用（输入用 `setValue`，判断可见用 `driver.$(sel).isDisplayed()`）。

### `assert` 支持的用法
- `assert(cond, msg?)`
- `assert.ok(cond, msg?)`
- `assert.equal(actual, expected, msg?)`

### 支持的选择器前缀（`parseSelector`）
| 写法 | 解析策略 | 推荐度 |
| :--- | :--- | :--- |
| `~btn_login` | `accessibility id`（Android `content-desc`） | 首选 |
| `id=com.demo.app:id/input_user` 或 `com.demo.app:id/input_user` | `id`（Android `resource-id`） | 首选 |
| `android=new UiSelector().text("登录")` 或 `new UiSelector()...` | `-android uiautomator` | 推荐 |
| `登录`（纯文本） | 回退为匹配 `@text` 或 `@content-desc` 的 XPath | 可用 |
| `//...` 或 `xpath=...` | `xpath` | 仅作兜底，避免深层绝对路径 |

## 2. CLI 写入载荷（`tp draft app --stdin` / `tp update app --id <APP-###> --stdin`）

```json
{
  "name": "账号密码正常登录",
  "platform": "android",
  "description": "草稿待回放验证：验证登录并进入工作台首页",
  "source": "export default async function ({ driver, variables, step, assert }) { ... }",
  "sourceCaseId": "CASE-012",
  "rebind": false
}
```
- `sourceCaseId`（可选）：关联功能用例 `CASE-###`；若该用例已关联旧 APP 脚本，改绑须传 `"rebind": true`。
- 更新已有脚本建议传 `--version <n>` 触发乐观锁保护。
