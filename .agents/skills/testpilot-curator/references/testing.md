# 测试与验证

## 前置条件

| 依赖 | 用于 |
|---|---|
| Node ≥ 22、pnpm 10.33.0 | 全部 |
| `sqlite3` CLI | `pnpm test`（host 冒烟） |
| 演示靶场 `examples/target/server.mjs`（`pnpm test` 与 `node:test` 自动启停；也可手动 `pnpm target`） | host 冒烟与手工联调 |
| 系统 Chrome | `test:web` 与所有真实宿主巡检 |
| `dsh` CLI、macOS 或带 `lsof` 的类 Unix 环境 | `scripts/audit-host.command` |
| JDK 17+、Android SDK、镜像、AVD、Appium | `test:app:emulator` |

## 基础门禁（任何代码改动）

```bash
pnpm typecheck && pnpm check:types && pnpm check:skills && pnpm audit:tokens && pnpm build
pnpm test
```

`pnpm test` 是 `&&` 串联，前一个脚本失败后面不会执行（会先运行 `tests/host/*.test.mjs`，含约 35s 的隔离 `smoke-host-isolated.test.mjs`；若只需快速单测可运行 `pnpm test:unit`，不含 `smoke-host-isolated.test.mjs`）。定位时单独跑 `node scripts/<name>.mjs`。

`smoke-host` 会读取本机 Android 环境，结果可能随机器不同。遇到 `#109` 一类 Android 断言失败时，先在未改动的基线上复跑，区分环境问题与回归。

## 按改动位置选择

| 改动 | 追加验证 |
|---|---|
| `src/host/**` | `pnpm test:host`；重启宿主后实测 |
| `src/cli/**` | `pnpm test:cli`、`pnpm check:skills` |
| `src/client/**` | `pnpm test:smoke`、`pnpm audit:empty`、`pnpm audit:ui`、涉及交互时 `pnpm test:e2e` |
| `src/runner/web-runner.ts`、`host/web.ts` | `pnpm test:web` |
| `src/runner/app-runner.ts`、`host/android/**` | `pnpm test:app:emulator` |
| `host/visual-diff.ts`、视觉脚本 | `pnpm test:visual` |
| `shared/ai-pre-review.ts` | `pnpm eval:prereview` |
| `shared/self-heal-engine.ts` | `pnpm eval:self-heal` |
| `shared/defect-triage.ts` | `pnpm eval:defect-triage` |
| `skills/**`、`client/prompts.ts`、`preset-agent.ts` | `pnpm check:skills`，并在测试模式新会话里试触发 |

## 按业务模块验证

| 模块 | 主要代码 | 自动化 | 首选测试对象 / 降级靶场（见 test-arena.md） |
|---|---|---|---|
| 功能测试 | `routes/functional*`、`modules/functional/` | host、client、e2e | `shop.mstest.vip`（降级 Juice Shop / APP 轨 My Demo App） |
| 接口自动化 | `routes/api*`、`executor.ts`、`scenario.ts`、`modules/api/`、`modules/scenario*` | host、cli、e2e | `shop.mstest.vip/docs`（降级 Petstore） |
| Web 自动化 | `routes/web.ts`、`web.ts`、`runner/web-runner.ts` | web、e2e | `shop.mstest.vip`（降级 Juice Shop） |
| APP 自动化 | `routes/app.ts`、`android/`、`runner/app-runner.ts` | app:emulator | My Demo App（本地 Android 模拟器） |
| 性能测试 | `routes/perf.ts`、`perf.ts`、`core/perf-service.ts` | host、e2e | `shop.mstest.vip`（≤10 并发/≤60s；降级 QuickPizza） |
| 数据库 | `routes/db.ts`、`db.ts`、`sqlite.ts` | host、e2e | Pagila（本地 PostgreSQL） |
| 缺陷管理 | `routes/runs/defects.ts`、`modules/defect.ts` | host、e2e、keyboard | 复用 `shop.mstest.vip` / 当前靶场 |

## 真实宿主验证

1. 用 `plugin_manager install_bundle <仓库绝对路径>` 安装，不手改 `~/.dsh`。
2. `pnpm build` 后，client 改动刷新页面，host 改动重启宿主。
3. `./scripts/audit-host.command [端口]` 启动审计宿主（默认 7801，日志 `/tmp/tp-audit/host-<端口>.log`）。它会结束其他 `dsh qa-audit` 进程，启动前确认没有别人在用。
4. 截图和录屏前收起 DSH 侧边栏（`button[aria-label="收起侧边栏"]:not(.tp-subnav-toggle)`），桌面端保留 TestPilot 子菜单。
5. 定位器优先 `aria-label`、`data-testid`、`.tp-field` 文本，不写 `.nth()`。

## 测试数据清理

```bash
node scripts/cleanup-test-artifacts.mjs --workspace <workspaceId>          # 只读预览
node scripts/cleanup-test-artifacts.mjs --workspace <workspaceId> --apply  # 核对清单后执行
```

## 修 Bug

先写能复现的断言并看它失败，再改代码看它通过。无法自动化时记录手工复现步骤与前后证据（放 `artifacts/`）。
