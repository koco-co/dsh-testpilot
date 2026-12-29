<div align="center">
  <img src="./icon.svg" alt="TestPilot Logo" width="72" height="72" />
  <h1>TestPilot</h1>
  <p><strong>面向 DeepSeek Harness（DSH）的一体化 AI 测试平台插件</strong></p>

  <p>
    <img src="https://img.shields.io/badge/version-v1.22.0-d97757?style=flat-square" alt="Version v1.22.0" />
    <img src="https://img.shields.io/badge/node-%3E%3D22-339933?style=flat-square&logo=node.js&logoColor=white" alt="Node >=22" />
    <img src="https://img.shields.io/badge/react-18.3-61dafb?style=flat-square&logo=react&logoColor=161616" alt="React 18.3" />
    <img src="https://img.shields.io/badge/pnpm-10-f69220?style=flat-square&logo=pnpm&logoColor=white" alt="pnpm 10" />
    <img src="https://img.shields.io/badge/DSH-0.4.0--rc.1-1f2328?style=flat-square" alt="DSH Plugin" />
  </p>

  <p>
    <a href="#核心功能">核心功能</a> ·
    <a href="#快速开始">快速开始</a> ·
    <a href="#常用命令">常用命令</a> ·
    <a href="#架构与目录结构">架构与目录结构</a> ·
    <a href="#安全机制">安全机制</a> ·
    <a href="#文档导航">文档导航</a>
  </p>
</div>

---

## 简介

**TestPilot**（包名 `dsh-testpilot`，当前版本 `v1.22.0`）是运行在 [DeepSeek Harness](https://github.com/deepseek-ai/dsh)（DSH）中的单包双面（Host + Web Client）测试插件。

它将「需求分析 → 测试设计 → 接口 / Web / APP / 性能自动化 → 只读数据库核验 → 测试报告 → 缺陷闭环」整合进 DSH 侧边栏唯一入口 **TestPilot**，并与内置的 **测试模式（`test-mode`）Agent** 深度联动：

- **AI 负责提效**：文档规范化解析、业务规则与测试点拆解、用例与脚本草稿生成、失败归因分析。
- **执行保持确定**：所有 AI 写入默认落草稿态，需人工确认后生效；测试执行、断言、变量提取与报告导出始终可复现、可追溯。
- **工作区严格隔离**：支持在右上角切换手动登记的 DSH 测试工作区，各工作区测试资产完全隔离。

<p align="center">
  <img src="./docs/guide/images/01-overview.jpg" alt="TestPilot 工作台总览" width="880" />
</p>

<details>
<summary>查看更多模块界面截图</summary>

| 接口管理 | Web 自动化 | 数据库只读查询 | 缺陷看板 |
| :---: | :---: | :---: | :---: |
| ![接口管理](./docs/guide/images/04-api-interfaces.jpg) | ![Web 自动化](./docs/guide/images/05-web-cases.jpg) | ![数据库查询](./docs/guide/images/07-db-query.jpg) | ![缺陷看板](./docs/guide/images/09-defect-board.jpg) |

</details>

---

## 核心功能

### 七大业务模块

菜单显隐统一收口于 TestPilot 右上角「**设置**」（全页视图，`功能测试` 为核心基础模块，不可关闭）：

| 模块 | 核心能力 |
| :--- | :--- |
| **功能测试** | 项目知识库、多格式需求文档导入（`.md`/`.txt`/`.json`/`.yaml`/`.docx`/`.pdf` 及设计稿附件）、团队用例规范、功能模块与业务规则、测试点与测试用例、待澄清事项、Git 源码变更影响、回归清单与追溯矩阵 |
| **接口自动化** | OpenAPI 3 / Postman / AI 辅助导入、契约增量同步、单接口分栏调试与断言/提取、接口依赖图谱（自动推断 + 手工映射）、多步骤节点流编排与 CSV 数据驱动、测试夹具、测试环境（凭据脱敏）、套件与 cron 定时计划、SSE 实时进度与多格式报告 |
| **Web 自动化** | 基于独立子进程与系统 Chrome 的 Playwright 脚本编辑、回放、公共步骤片段、串行套件、截图与 Trace 证据回看 |
| **APP 自动化** | Android 工具链探测与一键引导安装、系统镜像与 AVD 虚拟设备管理、真机/模拟器投屏（scrcpy 高帧率流 + adb 轮询降级）与交互录制、Appium 脚本与串行套件 |
| **性能测试** | 内置 HTTP 压测引擎、参数化数据集、环境变量注入、性能基线对比与 SLA 判定、定时压测计划、Prometheus 兼容监控采集器 |
| **数据库配置** | PostgreSQL（`pg`）、MySQL（`mysql2`）、SQLite（本机 `sqlite3` CLI）三引擎只读连接、表结构浏览、参数化只读 SQL 编辑器与公共 SQL 模板库 |
| **缺陷管理** | 列表与看板双视图、严重级分布统计、关联运行记录、失败归因一键建单、状态流转与导出 |

### 测试模式（AI Agent 集成）

- **自动声明预设**：通过 `cordis.patch.yml` 随 bundle 自动注册「测试模式（`test-mode`）」Agent 预设，工具链对齐 DSH 内置标准模式。
- **8 项专属技能 + CLI-first 统一主通道**：内置 `requirement-design`、`case-spec`、`api-case-orchestration`、`web-automation`、`app-automation`、`db-sql-assistant`、`perf-analysis`、`failure-triage` 技能，Host 启动时自动注册全局命令 `tp`（及防冲突别名 `testpilot`），零配置发现宿主并按工作区隔离，彻底释放 Agent 上下文 Token；页面入口一键携带路径与精简上下文发起新会话。

---

## 快速开始

### 前置要求

- **Node.js**：`>= 22`（宿主运行时为 Electron Node 24）
- **pnpm**：`10.x`
- **DeepSeek Harness（DSH）**：推荐 `0.4.0-rc.1`（`engines.dsh` 支持 `>=0.2.2-rc.5 <0.5.0-0`；`test-mode` 预设已按 DSH `0.4.0-rc.1` 移除 `workflow-ptc` / `tool-workflow`）
- **可选依赖**（按需）：系统 Chrome（Web 自动化与 PDF 导出）、本机 `sqlite3` CLI（SQLite 只读查询）、JDK 17+（Android 工具链引导）

### 1. 克隆并构建

```bash
git clone https://github.com/koco-co/dsh-testpilot.git
cd dsh-testpilot
pnpm install
pnpm typecheck && pnpm build
```

### 2. 在 DSH 中安装插件

在 DSH 的「插件管理」中选择本地目录安装（或通过插件管理命令指向本仓库绝对路径），安装完成后重启宿主即可在左侧栏看到 **TestPilot** 入口。

> 禁止手动编辑 `~/.dsh` 目录下的宿主配置文件。

### 3. 本地调试与热重载

```bash
# 启动审计宿主（默认监听 7801 端口，输出一行带 Token 的访问地址）
# macOS 亦可在 Finder 中双击 scripts/audit-host.command
./scripts/audit-host.command
# 输出示例：http://127.0.0.1:7801/?token=xxx
```

- 修改 **Client** 代码：执行 `pnpm build` 后刷新浏览器页面即可生效。
- 修改 **Host** 代码：执行 `pnpm build` 后重启 DSH 宿主。

### 4. 运行冒烟测试

`pnpm test` 中的 `smoke-host` 与 `node:test` 会自动启停本地演示靶场（`127.0.0.1:4173`），直接运行即可（需要本机 `sqlite3` CLI）；如需手工联调靶场，可在另一终端执行 `pnpm target`：

```bash
# 运行 Host、Client、CLI、视觉门禁冒烟与 3 组 AI 评测集
pnpm test

# 可选：单独启动演示靶场用于手工联调
pnpm target
```

---

## 常用命令

| 命令 | 说明 |
| :--- | :--- |
| `pnpm typecheck` | TypeScript 严格类型检查（含 `noUnusedLocals` / `noUnusedParameters`） |
| `pnpm build` | 构建 Host、Web Client 与 Runner 产物至 `dist/`，并校验文档版本锚点 |
| `pnpm check` | 构建并对产物执行 `node --check` 语法检查 |
| `pnpm check:skills` | 校验 `skills/` 8 个技能、提示词与 CLI 命令/资源别名及页面入口的一致性（拦截已下线工具名） |
| `pnpm audit:tokens` | 静态校验设计 Token 指纹：同上下文重复选择器、组件区硬编码色值与字号/圆角/阴影阈值 |
| `pnpm test` | 运行 `tests/host/*.test.mjs`（含自动启停靶场的隔离 `smoke-host`）、Client、CLI、视觉门禁冒烟测试及 3 组 AI 评测集（预评审、自愈、缺陷归因聚类与防重）；若只需快速单测可用 `pnpm test:unit` |
| `pnpm test:host` / `pnpm test:smoke` / `pnpm test:cli` / `pnpm test:visual` / `pnpm test:web` | 分别运行 Host 冒烟 / Client SSR 冒烟 / CLI 无头门禁冒烟 / 视觉门禁冒烟 / Web 执行器冒烟测试 |
| `pnpm eval:prereview` / `pnpm eval:self-heal` / `pnpm eval:defect-triage` | 分别单独运行功能用例 AI 预评审（50 组）、定位器/契约自愈（36 组）、批量归因聚类与防重（32+40 组）评测集 |
| `pnpm test:e2e` | 在审计宿主启动后运行全量 38 组真实浏览器端到端交互闭环回归 |
| `pnpm test:app:emulator` | APP 自动化真实 Android 模拟器 + Appium 全链路冒烟（需已就绪 Android SDK/AVD/Appium） |
| `pnpm target` | 启动本地演示靶场服务（默认 `http://127.0.0.1:4173`） |
| `pnpm demo:db` | 生成示例 SQLite 数据库（`examples/target/demo.sqlite`） |
| `pnpm seed:audit` | 为指定审计工作区幂等预置确定性回归样本（必填 `--workspace`；默认 dry-run，`--apply` 写入，`--cleanup` 清理） |
| `pnpm cleanup:artifacts` | 清理本地测试生成的临时资产与磁盘运行产物（默认 dry-run，加 `--apply` 执行） |
| `pnpm audit:ui` | 在审计宿主启动后执行桌面 1600×944、移动 402×874、移动 350×874 三档布局与主按钮层级巡检（带截图），并跑键盘焦点、错误边界、文字对比度与空态 CTA 回归 |
| `pnpm audit:keyboard` / `pnpm audit:error-boundary` / `pnpm audit:contrast` / `pnpm audit:empty` | 分别单独运行弹层键盘焦点、错误边界降级、全站文字对比度（WCAG AA）、空态 CTA 静态/动态回归 |
| `pnpm audit:narrow` / `pnpm audit:narrow:fast` | 执行 9 档（或 3 档快速）窄屏视口布局回归巡检 |
| `pnpm audit:visual-diff` / `pnpm audit:visual-baseline:update` / `pnpm audit:visual-baseline:check` | 执行视觉回归像素比对、更新基线或按阈值门禁校验 |
| `pnpm qa:runner:check` | 预检 `dsh-qa` self-hosted runner 环境与仓库变量配置 |

---

## 架构与目录结构

- **零原生编译模块**：完全基于纯 JS 与宿主/本机 CLI 能力构建，严禁引入 `better-sqlite3` 等原生模块，保证跨平台与 Electron 宿主兼容性。
- **前端外部化**：Web Client 通过 esbuild 打包为单文件 IIFE，external 绑定宿主 **React 18.3.1**。
- **内置持久化**：全部测试资产存入 DSH `storageDomain`（`testpilot` v27，共 45 张表，单条记录存 JSON），无需部署外部数据库。

```text
dsh-testpilot/
├── src/
│   ├── host/            # Host 侧插件代码（存储域、本机 API、执行引擎、CLI 运行态发现）
│   ├── cli/             # CLI-first 统一命令行通道（dist/cli/tp.cjs）
│   ├── client/          # Web Client 前端代码（React 18 工作台、7 大业务模块、UI 控件库）
│   ├── shared/          # 跨端类型、Zod 校验契约、SLA 与脱敏纯函数
│   └── runner/          # 独立子进程执行器（Playwright Web / Appium APP / 沙箱脚本）
├── skills/              # 测试模式内置 8 项专属技能（全量走 CLI-first）
├── locale/              # 插件中英文多语言文案
├── scripts/             # 构建、技能校验、冒烟测试、UI 巡检与审计宿主脚本
├── examples/target/     # 本地演示靶场（电商 API + 极简 Web + 示例 SQLite）
├── docs/                # 产品、架构、ADR、参考资料与使用指南
├── cordis.patch.yml     # Bundle 声明与 test-mode Agent 预设配置
└── AGENTS.md            # 项目级开发与协作规范
```

---

## 安全机制

- **本机回环鉴权**：本机 HTTP API（`/tp/api/*`）仅监听 `127.0.0.1`，写操作强制校验由 `/tp/api/bootstrap` 下发的 `x-tp-token`。
- **凭据隔离与脱敏**：环境变量密钥与数据库密码仅以 DSH `credentials` 引用保存，存储域不落明文；运行记录、上游错误日志与导出报告统一脱敏为 `***`。
- **只读与边界保护**：数据库模块强制只读 SQL 守卫；文件上传落盘于隔离临时目录（`0o700`/`0o600`），不污染工作区仓库；后台并发任务受限流与取消控制器保护。

---

## 文档导航

| 文档 | 说明 |
| :--- | :--- |
| [AGENTS.md](AGENTS.md) | 项目运行基准、硬约束与本地调试验证规范 |
| [docs/guide/usage.md](docs/guide/usage.md) | 完整使用说明与分模块图文指南 |
| [docs/README.md](docs/README.md) | 现行文档总索引与维护规则 |
| [docs/DETAIL.md](docs/DETAIL.md) | DSH 插件注册表详情页 |
| [docs/architecture/overview.md](docs/architecture/overview.md) | 插件整体架构、工作区隔离契约与环境变量说明 |
| [docs/architecture/data-model.md](docs/architecture/data-model.md) | 存储域 `v27`（45 张表）实体模型与状态机 |
| [DESIGNS.md](DESIGNS.md) | 设计系统、双主题 Token、布局交互与窄屏适配总纲 |
| [docs/product/roadmap.md](docs/product/roadmap.md) | 版本演进基线与后续规划 |
| [docs/adr/README.md](docs/adr/README.md) | 架构决策记录（ADR）索引 |
