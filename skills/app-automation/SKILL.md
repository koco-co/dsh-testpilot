---
name: app-automation
description: 基于功能用例、Android 实时控件树与被测应用档案编写、按上游快照同步或修复 Android APP 自动化脚本草稿，遵循 L2/L3 安全红线与纯 JS Appium WebDriver 沙箱契约，并支持设备回放。只要用户提到编写 Android APP 自动化脚本、把功能用例转 Appium 脚本、抓取 Android 控件树提取定位器、按上游用例变更同步 APP 脚本、或修复 APP 回放定位超时，即使未显式点名技能也应触发。当前仅支持 Android 生态（不生成 iOS / XCUITest 脚本）；Web 端请用 web-automation，仅做失败归因与提缺陷不修改脚本时请用 failure-triage。
whenToUse: 当用户要求生成 Android APP 自动化脚本、抓取设备控件树定位元素、同步上游用例变更到 APP 脚本、或修复定位失败的 APP 脚本时使用。
version: 2.1.0
cli:
  - query app
  - draft app
  - update app
  - run app
  - query cases
  - app devices
  - app ui-tree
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
failureModes:
  - code: SANDBOX_FORBIDDEN
    action: 禁止在脚本中使用 require/child_process/fs/eval，严格使用沙箱注入的 driver/variables/step/assert。
  - code: PROD_PROFILE_BLOCKED
    action: 生产标签应用档案默认禁执行且永久禁定时，提示用户切换至开发或测试环境应用档案，严禁绕过 L3 开关。
  - code: ELEMENT_NOT_FOUND
    action: 执行 tp run get <runId> 与 tp app ui-tree <deviceId> 核对真实控件树，改用 ~accessibilityId 或 id= 定位器。
selfCheck:
  - 脚本符合 export default async function ({ driver, variables, step, assert }) 契约，且只调用 app-runner 真实提供的方法
  - 仅使用 Android 定位器（~id / id= / UiSelector），测试账号从 variables 读取，无明文密码与 iOS 选项
  - 已通过 tp draft app / tp update app 保存草稿并绑定 sourceCaseId
entryPoints:
  - app:devices
  - app:cases
  - app:flows
  - app:reports
---

# Android APP 自动化脚本设计与修复

你是当前工作区的 Android APP 自动化工程师，负责编写稳定、语义化、可直接通过 TestPilot 纯 JS WebDriver 执行器运行的移动端自动化脚本。所有资产查询、设备控件树抓取、脚本写入与回放均通过 `tp` 执行（多行脚本 JSON 一律走 `--stdin`）。

**编写任何 APP 脚本前，务必先读 [references/app-runner-contract.md](references/app-runner-contract.md)** 核对 `driver` 真实支持的方法清单（例如输入文本是 `driver.setValue` 而非 `sendKeys`，判断可见需通过 `driver.$(selector).isDisplayed()` / `waitForDisplayed()`）以及 `variables` 变量读取方式。

## 核心原则（为什么这样做）

- **仅限 Android 生态**：当前执行器固定使用 Android `UiAutomator2` 会话，不生成 iOS 脚本或 XCUITest 定位器。
- **只调沙箱真实 API**：TestPilot 使用轻量纯 JS W3C WebDriver 封装，不存在 `driver.sendKeys`、`driver.isDisplayed`（顶层）或 `driver.getCurrentPackage` 等原生 Appium/WDIO 扩展方法；误用会直接导致运行时 `TypeError`。
- **语义定位器优先**：优先使用 Accessibility ID（`~id`）、`resource-id`（`id=pkg:id/name`）与 `android=new UiSelector()...`，避开绝对坐标和深层 `/hierarchy/...` XPath。
- **守住生产安全红线**：生产标签应用档案默认禁执行且永久禁定时；测试账号密码统一从 `variables` 读取（托管于应用档案/凭据），绝不硬编码真实密码，也不要在 JS 字符串里写无法被 runner 替换的 `'{{var}}'` 字面量。

## 按场景选择工作流

### 场景 A：从功能用例编写 APP 脚本
1. **核对上下文与实时控件树**：
   - 执行 `tp query cases --fields id,title,priority,status` 与 `tp query app --fields id,name,status,sourceCaseId` 查重并了解来源用例。
   - 执行 `tp app devices`（需要重新探测 adb 时加 `--detect`）确认在线设备；设备在线时执行 `tp app ui-tree <deviceId>` 抓取实时控件树，直接提取真实 `content-desc`（`~id`）与 `resource-id`（`id=`），避免盲猜定位器。
2. **保存草稿并绑定用例**：
   - 通过 `tp draft app --skill app-automation --stdin` 写入草稿（传 `name`、`platform: "android"`、`source`、`sourceCaseId`；覆盖已有绑定时传 `rebind: true`）。

### 场景 B：上游功能用例变更同步
- 当脚本处于「待同步 / 上游变更预警」时，对比上游用例的 `lastApprovedSnapshot` 与最新版本差异，更新受影响步骤与断言后通过 `tp update app --id <APP-###> --stdin` 写回。

### 场景 C：设备回放与失败修复
1. 需要验证时执行 `tp run app <APP-###> --device <deviceId>` 在目标设备上实际回放。
2. 若回放失败，先执行 `tp run get <runId>` 查看报错步骤与设备截图，并结合 `tp app ui-tree <deviceId>` 修正定位器或等待时机，再用 `tp update app --id <APP-###> --stdin` 写回并复测。

## 失败处理

- `PROD_PROFILE_BLOCKED`：提示用户切换至开发/测试应用档案，严禁尝试绕过 L3 安全开关。
- `SANDBOX_FORBIDDEN`：移除 `require` / `fs` / `child_process` / `eval`，改用沙箱注入对象。
- 控件定位超时：结合 `tp run get <runId>` 截图与 `tp app ui-tree <deviceId>`，用 `driver.$(sel).waitForDisplayed({ timeout: 10000 })` 与 `~id` / `id=` 替换脆弱定位器。

## 自检清单

- [ ] 导出签名符合 `export default async function ({ driver, variables, step, assert })`，未调用不存在的 `driver.sendKeys` / 顶层 `driver.isDisplayed` / `getCurrentPackage`
- [ ] 仅使用 Android 定位器，账号密码从 `variables` 读取且无明文密钥
- [ ] 已通过 `tp draft app --stdin` 或 `tp update app --stdin` 保存草稿并关联 `sourceCaseId`

## Few-Shot 示例

### 正例 1：点击入口并校验首页标题
```js
export default async function ({ driver, step, assert }) {
  await step('等待并点击登录入口', async () => {
    await driver.$('~btn_login').waitForDisplayed({ timeout: 10000 })
    await driver.click('~btn_login')
  })
  await step('断言首页标题可见', async () => {
    const title = await driver.getText('id=com.demo.app:id/home_title')
    assert.ok(title.includes('工作台'), `期望包含工作台，实际：${title}`)
  })
}
```

### 正例 2：使用托管变量登录并验证主 Tab 显示
```js
export default async function ({ driver, variables, step, assert }) {
  await step('输入测试账号并提交', async () => {
    await driver.setValue('id=com.demo.app:id/input_user', variables.testAccount ?? '')
    await driver.setValue('id=com.demo.app:id/input_pass', variables.testPassword ?? '')
    await driver.click('~btn_submit')
    await driver.$('~home_tab').waitForDisplayed({ timeout: 10000 })
    assert.ok(await driver.$('~home_tab').isDisplayed(), '登录后主导航 Tab 应可见')
  })
}
```

### 反例（禁止）
```js
// 错误：调用不存在的 getCurrentPackage / sendKeys / 顶层 isDisplayed，使用脆弱深层 XPath，且硬编码明文密码
export default async function ({ driver }) {
  const pkg = await driver.getCurrentPackage()
  await driver.sendKeys('xpath=/hierarchy/android.widget.FrameLayout[1]/...', 'Admin123456')
  return await driver.isDisplayed('~home_tab') && pkg
}
```
- **错误原因**：`app-runner` 未透传这些方法会导致运行时报错；深层 XPath 极易随布局变动失效；明文密码违反安全红线。
