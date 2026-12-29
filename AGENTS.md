# AGENTS.md

项目级协作规范。如与历史文档冲突，以**当前代码实现**、`docs/adr/README.md` 及本文件为准。

## 1. 架构与运行基准（v1.22.0）

- **产品形态**：DSH 赋能测试领域的插件，侧边栏唯一入口为 **TestPilot**（禁止拆分多入口）。
- **模块与工作区**：
  - 顶部 7 个模块：功能测试（核心模块，不可关闭）、接口自动化、Web 自动化、APP 自动化、性能测试、数据库配置、缺陷管理。菜单显隐由 TestPilot 右上角「设置」控制（全页视图，含工作区管理与菜单显隐开关）。
  - 右上角切换全局工作区（仅显示手动登记的工作区），各工作区数据严格隔离。
  - 页面默认保留「实验性」标识，未经用户验收确认不得移除；已验收模块登记在 `STABLE_MODULES`（`src/client/workbench-config.ts`），当前全部 7 大业务模块与「设置」页均已验收摘除实验性标识。
- **Agent 集成**：`test-mode` 通过 `cordis.patch.yml` 随 bundle 声明；采用 **CLI-first 统一主通道**（0 个内置 Tools，Host 启动时自动将 `~/.cache/dsh-testpilot/bin` 注入 `PATH` 并安全软链至 `~/.local/bin/{tp,testpilot}`，全部资产读写与执行统一经全局短命令 `tp` 完成，支持 `runtime.json` 零配置发现与按 `cwd` 自动隔离工作区），内置 `skills/` 下 8 个测试技能。页面联动 Agent 时，须预填带技能名、关键路径和上下文的中文提示词并开启新会话。
- **存储与数据库**：
  - 插件数据存入 DSH `storageDomain`（`testpilot` v27，45 张表，单条记录存 JSON）。
  - 数据库模块仅做只读查询，支持 PostgreSQL（`pg`）、MySQL（`mysql2`）和 SQLite（调用本机 `sqlite3` CLI）。
- **运行时硬约束**：
  - 宿主环境：DSH `0.4.0-rc.1`（兼容 `0.2.2-rc.5+` 工作区字段） / Electron Node 24，**严禁引入原生编译模块**（如 `better-sqlite3`）。
  - 前端环境：Web Client external 为 **React 18.3.1**（禁用 React 19 API）。
  - 路由与挂载：不设 URL 路由（仅用内部状态或 hash）；主面板常驻不卸载，重型页面按 `active` 状态按需渲染。

## 2. 目录结构

| 路径                                         | 用途                                    |
| :------------------------------------------- | :-------------------------------------- |
| `src/host/`                                  | Host 侧插件代码                         |
| `src/cli/`                                   | CLI-first 本地命令行主通道（`dist/cli/tp.cjs`） |
| `src/client/`                                | Web Client 前端代码                     |
| `src/shared/`                                | 跨端类型与校验契约                      |
| `src/runner/`                                | 独立子进程执行引擎                      |
| `skills/`                                    | 测试模式内置技能                        |
| `.agents/skills/`                            | 本仓库的 Agent 协作技能（当前含 `test-arena`） |
| `locale/`                                    | 多语言文案                              |
| `examples/target/`                           | 演示靶场与示例数据                      |
| `scripts/`                                   | 构建与冒烟脚本（含 `audit-host.command`） |
| `docs/{product,architecture,adr,reference,guide}/` | 产品、架构、ADR、参考资料与使用指南 |
| `artifacts/`、`dist/`                        | 本地证据截图与构建产物（已 gitignore）  |

> 文档维护：新增文档登记至 `docs/README.md`，架构决策记入 `docs/adr/README.md`，暂缓项记入 `docs/product/roadmap.md`。

## 3. 调试与本地验证

**安装与生效规则**：
- 通过 `plugin_manager install_bundle <本仓库绝对路径>` 安装，**严禁手动修改 `~/.dsh` 配置**。
- 改 Client：`pnpm build` 后刷新页面；改 Host：重启宿主。

**截图与录屏验证规范**：
- 在插件内进行截图或录屏验证时，**必须先收起 DSH 侧边栏**（点击 DSH 侧边栏右上角收起按钮；自动化定位器 `button[aria-label="收起侧边栏"]:not(.tp-subnav-toggle)`），桌面端保持 TestPilot 自身左侧子菜单展开（与 `scripts/narrow-audit.mjs` 一致）。
- 仅在专门验证侧边栏入口、工作区树或 AI 会话切换等依赖 DSH 侧边栏的场景下允许例外展开。

**提交前按改动范围执行验证**：

```bash
# 1. 类型检查与构建（必跑）
pnpm typecheck && pnpm build

# 2. 自动化测试（可按需跑 test:host / test:smoke / test:web）
pnpm test

# 3. 启动审计宿主（默认释放 7801 端口，输出带 Token 的访问地址；日志在 /tmp/tp-audit/host-7801.log）
./scripts/audit-host.command [自定义端口]

# 4. UI 巡检与端到端交互回归（在宿主启动后执行）
pnpm audit:ui      # 涉及样式/布局改动时必跑：桌面 1600×944 & 移动 402×874 & 移动 350×874，横向溢出或多主按钮即失败
pnpm test:e2e      # 涉及 UI 表单/抽屉/弹窗/图表或交互链路改动时必跑：全量 38 组真实交互闭环（新增定位器优先用 aria-label / data-testid / .tp-field 文本，禁止硬编码 .nth() 索引）
pnpm audit:narrow      # 9 档窄屏辅助回归（按需）
pnpm test:app:emulator # APP 自动化真实模拟器 + Appium 全链路冒烟（需已就绪 Android SDK/AVD/Appium，按需）
```
