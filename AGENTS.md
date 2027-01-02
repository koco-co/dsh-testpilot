# AGENTS.md

本文件规定在 `dsh-testpilot` 仓库工作时必须遵守的约束。与历史文档冲突时，以**当前代码实现**、`docs/adr/README.md` 和本文件为准。

## 1. 项目基线（v1.22.0）

TestPilot 是一个面向测试领域的 DeepSeek Harness（DSH）插件：单包、双端（Host + Web Client），附带本地 CLI `tp`，没有独立服务端。

| 项目 | 基线 |
| :--- | :--- |
| 宿主 | DSH `0.4.0-rc.1`（兼容 `0.2.2-rc.5+` 工作区字段），Electron Node 24 |
| 前端 | React 18.3.1，由宿主提供 |
| 语言与构建 | TypeScript strict、esbuild、pnpm 10.33.0、Node ≥ 22 |
| 存储 | DSH `storageDomain`：`testpilot` v29，51 张表，单条记录存 JSON |
| Agent 通道 | CLI-first，0 个内置 Tool；`test-mode` 预设挂载 `skills/` 下 8 个技能 |

架构细节见 `docs/architecture/overview.md`。

## 2. 不可违反的约束

### 运行时

- 禁止引入原生编译模块（如 `better-sqlite3`）。
- 禁用 React 19 API。
- 不设 URL 路由（用内部状态或 hash）；主面板常驻，重型页面按 `active` 状态渲染。

### 安全与数据

- `/tp/api/*` 只接受本机回环访问并校验令牌。
- 被测目标默认限于回环地址或工作区白名单。
- 数据库功能只做只读查询（PostgreSQL、MySQL、SQLite）。
- 密钥与密码只以 DSH `credentials` 引用保存，不落明文。开发阶段按 ADR-0080 无需兼容或迁移旧存储数据，也不再额外投入脱敏逻辑。
- 各工作区数据严格隔离。
- AI 会话闭环与人工红线（ADR-0080）：允许 AI 经 `tp` CLI 配置测试环境（密钥自动写入 `credentials` 引用），并允许对草稿资产直接发起预执行验证与自愈复跑；预执行范围（仅只读/全部）及破坏性接口（如重置、改密、上限造数）须在会话/确认卡先由用户确认，拒绝项保留并标注「未发请求/未执行」。AI 产出仍保留草稿/待审批标识供界面确认转正；**删除资产、启用定时计划、修改域名白名单**仍仅限人工在界面（`uiNonce`）完成。不得伪造请求头或凭证绕过这些限制。

### 产品

- DSH 侧边栏只有一个入口 **TestPilot**。
- 顶部 7 个模块：功能测试（核心，不可关闭）、接口自动化、Web 自动化、APP 自动化、性能测试、数据库配置、缺陷管理。显隐由右上角「设置」控制。
- 右上角切换全局工作区，只显示手动登记的工作区。
- 新页面保留「实验性」标识，用户验收确认后才能登记到 `STABLE_MODULES`（`src/client/workbench-config.ts`）。当前 7 个模块与设置页均已验收。
- 视频对齐范围（2027-01-02 语音转写复核，ADR-0080 修订 ADR-0073）：以 `docs/product/video-parity-progress.md` §3 与 PRD 第七章（v3.5）**59 项能力单元**为准，按 `接口自动化 → 功能测试 → Web 自动化 → APP 自动化 → 数据库配置 → 性能测试 → 缺陷管理` 顺序逐模块重新真实验证、补齐缺口并闭环 Issue。开发阶段在单实例 `qa-audit (:7801)` 验证，最终交付前安装至桌面端 DSH 并留存全套成功/失败测试数据；未完成真实复核前不得标为已验收。
- 视频对齐中的 AI 能力验收必须使用 DSH 默认真实模型与真实被测对象；不得用 mock 替代最终验收，不得伪造执行结果或把未执行/被拒绝的步骤标为通过。

## 3. 目录结构

| 路径 | 内容 |
| :--- | :--- |
| `src/host/` | Host 端：路由、存储、执行器、Android 工具链 |
| `src/client/` | Web Client 页面与控件 |
| `src/cli/` | `tp` 命令行（产物 `dist/cli/tp.cjs`） |
| `src/runner/` | 独立子进程执行引擎 |
| `src/shared/` | 跨端类型与校验契约 |
| `skills/` | 随插件发布、供最终用户使用的测试技能 |
| `.agents/skills/` | 维护本仓库用的协作技能，不随插件发布 |
| `locale/` | 插件多语言元信息 |
| `scripts/` | 构建、门禁、冒烟与巡检 |
| `examples/` | 演示靶场与 CI 示例 |
| `docs/` | 产品、架构、ADR、参考资料、使用指南 |
| `artifacts/`、`dist/`、`docs/video/` | 本地证据、构建产物与参考视频（不入库） |

## 4. 开发与调试

```bash
pnpm install --frozen-lockfile
pnpm build
```

- 安装插件：`plugin_manager install_bundle <仓库绝对路径>`。**禁止手动修改 `~/.dsh`。**
- 生效方式：改 Client 后构建并刷新页面；改 Host 后构建并重启宿主。

## 5. 验证要求

**所有代码改动**：

```bash
pnpm typecheck && pnpm check:types && pnpm check:skills && pnpm audit:tokens && pnpm build
pnpm test   # 需要 sqlite3 CLI（smoke-host 与 node:test 会自动启停靶场）
pnpm test:unit   # 仅跑 13 个快速宿主/共享/契约单测（不含约 35s 的隔离 smoke-host）
```

**按改动范围追加**（先执行 `./scripts/audit-host.command [端口]`，默认 7801）：

| 改动 | 命令 |
| :--- | :--- |
| 样式、布局 | `pnpm audit:ui`（1600×944、402×874、350×874，横向溢出或多个主按钮即失败） |
| 表单、抽屉、弹窗、图表、交互链路 | `pnpm test:e2e` |
| 窄屏适配（按需） | `pnpm audit:narrow` |
| Web 执行链路 | `pnpm test:web`（需系统 Chrome，不需要审计宿主） |
| APP 执行链路（按需） | `pnpm test:app:emulator`（需 SDK、AVD、Appium） |

**截图与录屏**：先收起 DSH 侧边栏（`button[aria-label="收起侧边栏"]:not(.tp-subnav-toggle)`），桌面端保持 TestPilot 子菜单展开。只有验证侧边栏入口、工作区树或会话切换时例外。

**新增定位器**：用 `aria-label`、`data-testid` 或 `.tp-field` 文本，禁止 `.nth()` 硬编码。

## 6. 协作规范

- 只改任务需要的内容；发现无关问题时报告，不顺手改。
- 提交信息用 Conventional Commits，中文描述，关联 Issue：`fix(host): 修复……（Closes #123）`。
- 提交、推送、发版、删除数据前需得到用户同意。
- 当前视频对齐任务已获用户预授权：按 `git-dev-workflow` 自动完成开发、测试、提交、推送、关闭 Issue 并更新进度文档；强推、发版与删除数据的同意要求不变。若 `main` 被分支保护拦截则切分支走 PR。
- 不提交密钥、个人绝对路径、`artifacts/`、`dist/`。
- 汇报时分清“已验证”和“未验证”，附实际执行的命令与结果。
- 页面联动 Agent 时，自动预填含技能名、关键路径和上下文的中文提示词并开启新会话（与 ADR-0044/0073/0080 及视频一致）；AI 可写环境（密钥走 `credentials`）及预执行草稿，高风险动作须在会话/确认卡明确确认范围并标注拒绝项「未发请求/未执行」；删除资产、启用定时计划、修改白名单仍强制界面 `uiNonce` 校验。

## 7. 文档维护

| 变化 | 更新 |
| :--- | :--- |
| 新增或删除文档 | `docs/README.md` |
| 影响架构、范围、数据模型或安全的决策 | `docs/adr/README.md` |
| 延期或未实现项 | `docs/product/roadmap.md` |
| 版本号 | `package.json`，并同步 `scripts/build.mjs` 的 `VERSION_ANCHORS` 所列文件 |
