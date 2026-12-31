# 架构总览

> 状态：现行基准｜更新日期：2026-12-27｜适用版本：v1.22.0

## 1. 整体形态

`dsh-testpilot` 是一个 **DeepSeek Harness（DSH）单包双面（Host + Web Client）bundle 插件**，不引入独立外部服务端，构建产物统一输出至 `dist/`：

```text
DSH Host (Electron Node 24)                    DSH Web GUI (React 18.3.1)
┌──────────────────────────────────┐          ┌──────────────────────────────────┐
│ dist/host/index.js               │  HTTP    │ dist/client/client.js (IIFE)     │
│  ├─ storageDomain (testpilot v27) │ ◄──────► │  ├─ 单入口「TestPilot」主面板     │
│  ├─ 127.0.0.1 /tp/api/* + Token  │ loopback │  ├─ 右上角「TestPilot 设置」全页  │
│  ├─ CLI-first 运行态发现与隔离    │          │  ├─ 工作区切换与数据隔离请求头     │
│  ├─ 接口/节点流/压测/DB 执行器    │          │  ├─ 全局浮动 Toast                │
│  ├─ SSE 实时运行事件流            │          │  └─ 测试模式新会话桥接             │
│  └─ 子进程 Web Runner 调度        │          └──────────────────────────────────┘
│                                  │
│ dist/host/preset-agent.js        │          cordis.patch.yml
│  └─ 注入测试模式 CLI-first 提示词  │ ◄─────── 声明 preset-test-mode (对齐标准模式)
│                                  │           + 加载 skills/ 下 8 项测试技能
│ dist/cli/tp.cjs                  │
│  └─ 自动注册全局命令 tp/testpilot│
└──────────────────────────────────┘
               │
               ▼ (ctx.subprocess)
┌──────────────────────────────────┐
│ dist/runner/{web,app,scenario-   │
│   script}.cjs (CJS)              │
│  └─ Playwright / Appium / 沙箱脚本│
└──────────────────────────────────┘
```

## 2. 分层与模块职责

### 2.1 Host 侧（`src/host/`）
- `index.ts`：插件主入口，负责打开 `testpilot` 存储域、挂载 `/tp/api/*` 本机路由与鉴权、按请求头或 CLI 透传的 `x-tp-cwd` 实现工作区数据隔离（`createScopedDomain`）、发布 `runtime.json` 与跨工作区 CLI 入口、调度 cron 计划，并将各业务域路由分发至 `routes/*`。
- `core/`：后端核心基础设施——`http.ts`（HTTP/错误/变量替换）、`storage.ts`（工作区隔离、编号分配、设置与规范覆盖统一口径）、`entity-registry.ts`（实体表与前缀单一来源）、`router.ts`（声明式路由与守卫）、`route-context.ts`（路由上下文契约）、`cli-runtime.ts`（`0o600` `runtime.json`、`~/.cache/dsh-testpilot/bin/{tp,testpilot,tp.cjs}` 注入宿主 `PATH` 及安全软链至 `~/.local/bin`）、`credentials.ts`（凭据管理）、`cron.ts`（5 段 cron 解析）、`scheduler.ts`（定时计划调度）、`run-lifecycle.ts`（运行态与心跳回收）、`run-events.ts`（SSE 实时事件总线）、`reports.ts`（报告生成与失败缺陷派生）、`artifacts.ts`（运行产物目录与校验）、`ai-service.ts`（宿主 LLM 流式调用）、`perf-service.ts`（压测执行封装）、`consistency.ts`（一致性审计）、`references.ts`（引用关系校验）、`traceability.ts`（追溯派生）、`host-lock.ts`（多宿主进程 PID 锁）。
- `services/`（8 个文件）：业务域服务——`android-services.ts`、`audit-and-source.ts`、`context-builder.ts`、`db-assert.ts`、`environment-secrets.ts`、`generation-tracking.ts`、`route-list.ts`、`scenario-runner.ts`。
- `routes/`：按业务域拆分的 9 组顶层路由模块——`security.ts`、`system.ts`、`functional.ts`（聚合 `routes/functional/` 下 6 个子模块）、`api.ts`（聚合 `routes/api/` 下 4 个子模块）、`db.ts`、`perf.ts`、`app.ts`、`web.ts`、`runs.ts`（聚合 `routes/runs/` 下 6 个子模块，含 `GET /tp/api/runs/:id/events` SSE 实时步骤/指标流）。
- `domain.ts`：`testpilot` 存储域 schema 定义（v27，45 张表，JSON per-record）。
- `preset-agent.ts`：配合 `cordis.patch.yml` 的 `preset-test-mode` 声明，注入测试模式专属 CLI-first 工作流指导。
- `src/cli/index.ts`（构建产物 `dist/cli/tp.cjs`）：CLI-first 统一命令行主通道（0 个 Host 内置工具），自动读取 `runtime.json` 零配置连接宿主、按 `cwd` 自动隔离工作区，提供通用 CRUD（`query/draft/update/status`）与全领域子命令（`doctor/overview/resources/doc/source/api/cases/run/db/defect/milestone/app/batch/audit`），默认输出单行紧凑 JSON，支持 `--stdin`、`--fields`、`--pretty` 与脱敏结构化 `stderr` 错误（见 ADR-0069）。
- `executor.ts` / `scenario.ts` / `http-util.ts`：接口调试、13 种断言（含 header / regex / exists / 数值比较 / JSON Schema 等）、响应头与 JSONPath 变量提取、节点流串行编排（支持步骤级 headers、`continueOnError`、条件/循环/DB 断言、断点调试 `stopAfterStep` 与夹具 `afterSteps` 后置清理）与数据驱动执行。
- `openapi.ts` / `postman.ts` / `newman.ts` / `docx.ts`：OpenAPI 3 / Swagger / Postman / Newman / Docx 文档解析；OpenAPI 导入会从 `requestBody` 示例或 schema 生成请求体初始值，重复导入时仅补全空字段。
- `dependency.ts`：接口响应字段到请求参数的依赖图谱推断与手工映射合并。
- `db.ts` / `sqlite.ts`：多引擎只读数据库驱动——PostgreSQL（`pg`）、MySQL（`mysql2`）、SQLite（本机 `sqlite3` CLI），**零原生 Node 编译模块依赖**。
- `perf.ts` / `web.ts` / `source.ts`：内置 HTTP 压测引擎与 Prometheus 采集代理、Playwright 子进程调度、Git 源码概览与变更 diff。

### 2.2 Web Client 侧（`src/client/`）
由 `scripts/build.mjs` 通过 esbuild 打包为单文件 IIFE（`dist/client/client.js`），避免顶层词法声明污染 combo 脚本作用域；React 18.3.1 通过 `ModuleLoader` factory 内 `req('react')` 外部化：
- `client.tsx`：主入口、统一 `h` 封装（全站表单行内红框校验、表格横向滚动包装、搜索框图标、按钮语义图标）、主面板框架与设置/指南等跨模块共享视图。
- `kit.ts`：`ClientKit` 共享上下文类型与运行态组件套件（数据请求、加载与轮询、通用抽屉、表格、表单及结果面板），各业务模块按需解构。
- `modules/`：按业务域拆分的页面模块，统一以 `createXxxModule(kit)` 形式注入共享上下文：
  - `modules/api.ts` / `modules/functional.ts` 仅保留组合职责，分别聚合 `modules/api/` 与 `modules/functional/` 下的业务域子模块。
  - `modules/api/`（14 个子文件）：`types`、`overview`、`interfaces`、`interfaces-drawers`、`interfaces-form`、`interfaces-workbench`、`interfaces-workbench-parts`、`interfaces-workbench-tabs`、`environments`、`dependency`、`automation`、`env-var-autocomplete`、`response-json-picker`、`database-options`。
  - `modules/functional/`（16 个子文件）：`types`、`overview`、`docs`、`docs-drawers`、`knowledge`、`modules`、`business-rules`、`testpoints`、`case-specs`、`case-specs-drawers`、`cases`、`cases-aux`、`cases-drawers`、`data`、`quality`、`quality-traceability`。
  - `modules/runs.ts` & `modules/run-detail.ts` & `modules/run-types.ts`：运行记录、AI 失败归因、报告导出与跨模块共享视图类型。
  - `modules/app/`（14 个子文件，含 `profiles`、`simulator-apk-appium`、`simulator-modals`、`simulator-ports`、`workbench-selection` 等）、`modules/perf/`（4 个子文件）、`modules/web/`（3 个子文件）、`modules/defect/`（3 个子文件：`board`、`drawer`、`forms`）、`modules/db*.ts`（4 个文件）、`modules/scenario*.ts`（含 `scenario-drawers/{editor,execution}.ts` 共 5 个文件），以及 `defect.ts`、`settings.ts`、`guides.ts`。
- `ui/`（13 个通用控件子模块）与 `workbench/`（7 个工作台外壳子模块：`api-client`、`chrome`、`host-bridge`、`page-registry`、`run-polling`、`shell-helpers`、`workspace-state`）。
- `styles.ts` 与 `styles/{01-tokens,02-core,03-modules}.css`：全局 CSS 与 DSH 主题 Token 样式表（构建期按字典序拼接并注入 `__TP_CSS_TEXT__`）。
- `locale.ts`：中英文文案字典。
- `icons.ts`：按钮、顶部 7 大模块与 40+ 子菜单精确独立 SVG 图标工厂。
- `prompts.ts`：全部测试模式 AI 对话的规范中文书面语提示词构造器（明确指明已注册技能名）。
- `workbench-config.ts`：7 大模块与子菜单 IA 定义、状态标签映射、错误快捷跳转与默认显隐配置。

### 2.3 测试模式与技能集成
- `cordis.patch.yml` 随 bundle 声明 `preset-test-mode`（id: `test-mode`，name: `测试模式`），工具链对齐 DSH `0.4.0-rc.1` 内置标准模式（25 项顶层 composition，已移除废弃的 `workflow-ptc` / `tool-workflow` / `workflowEngine` 隔离组并补充 `progress-updates`），并通过 `customSkillDirs` 在测试模式作用域内加载 `skills/` 下 8 项专属技能（全部通过 CLI-first 通道执行）：
  - `requirement-design`（需求拆解、规则/测试点与变更回归）
  - `case-spec`（团队用例规范提炼）
  - `api-case-orchestration`（接口文档导入、接口/节点流用例生成）
  - `web-automation`（Playwright 脚本编写）
  - `app-automation`（Android APP 自动化脚本编写与控件树分析）
  - `db-sql-assistant`（只读 SQL 编写与验证）
  - `perf-analysis`（压测设计与结果分析）
  - `failure-triage`（运行失败排查与缺陷分析）
- 前端通过宿主公开服务 `sessions.create({ workspaceId, agentPreset: 'test-mode' })` 新建会话，`uiWorkspace.openSession(id)` 切到会话页，再经 `sessions.using(id, { source: 'plugin' }, ref => ref.binding.session.prompt(...))` 自动发送含技能名、关键路径与上下文的中文提示词（ADR-0044/0073）；宿主未提供发送能力时降级为 `uiWorkspace.startSession(...)` 预填草稿。导入本地接口文档通过 `POST /tp/api/uploads` 落盘并只向对话传递文件路径。
- `src/host/preset-agent.ts` 通过 `systemPrompt` 注入测试模式工作流约束（技能索引、归属/草稿/安全原则）与工作区文件落地规范：结构化资产写入存储域，文件仅在 `spec/`、`fixtures/`、`artifacts/`、`notes/`、`scripts/` 中按需落盘，工作区 `AGENTS.md` 优先。

### 2.4 工作区隔离的请求契约
- `/tp/api/*` 的每次读写都必须携带 `x-tp-workspace`（可附 URL 编码的 `x-tp-workspace-name`）；host 用 `createScopedDomain` 按该标识过滤与落库，缺失时才回退默认工作区 `PROJ-001`。
- 页面请求由 `call()` 统一附加当前工作区头。host 内部为套件、计划、压测、场景执行发起 fetch 时，必须显式传入资产自身的 `projectId`（例如 `suite.projectId`、`plan.projectId`），不能依赖请求上下文；运行记录写入时 `projectId` 必须使用资产业务工作区，但 `nextEntityId` 始终使用 `PROJ-001` 的全局计数器分配，不能按工作区从 0 计数（见 ADR-0059）。
- AI 会话通过全局短命令 `tp`（防冲突别名 `testpilot`，Host 启动自动注册）调用本机 API：CLI 每次请求自动透传 `x-tp-cwd: process.cwd()`（也可通过 `--workspace` 显式传 `x-tp-workspace`），Host 无显式工作区头时调用 `workspaceRegistry.resolveByPath(cwd)` 自动反查工作区；无法解析时回退默认工作区。同时打通 `x-tp-batch-id`、`x-tp-skill` 与 `x-tp-session` 追踪审计与批次目标。
- 该契约由 ADR-0058 固化；实体编号的全局唯一性由 ADR-0059 固化。新增内部 fetch、工具或实体类型时须同步检查，避免数据静默写入默认工作区或产生跨工作区主键冲突。

## 3. 安全边界

- **本机监听与令牌鉴权**：`/tp/api/*` 仅监听 `127.0.0.1`，写操作必须携带由 `/tp/api/bootstrap` 下发的 `x-tp-token`。
- **密钥隔离与脱敏**：环境变量密钥与数据库密码仅以 DSH `credentials` 引用形式存储，存储域不落明文，运行日志与导出报告统一脱敏为 `***`。
- **执行与查询限制**：被测目标默认限制为本机回环 / 白名单地址；数据库查询强制只读；后台并发任务受限流与取消机制保护。

## 4. 常用环境变量

| 变量名 | 作用域 | 说明 |
|---|---|---|
| `TP_ARTIFACTS_DIR` | Host | 覆盖运行产物根目录（优先级高于设置项 `runs-config.artifactsDir`） |
| `TP_ANDROID_SDK_ROOT` / `ANDROID_HOME` / `ANDROID_SDK_ROOT` / `ANDROID_AVD_HOME` / `JAVA_HOME` | Host | 插件自管 Android SDK 覆盖变量及标准 Android / JDK 环境探测变量 |
| `TESTPILOT_SQLITE3` | Host | 指定本机 `sqlite3` CLI 可执行文件路径 |
| `TESTPILOT_REPO_DIR` | Host | 覆盖源码变更分析使用的 Git 仓库路径 |
| `SCRCPY_SERVER_PATH` | Host | 指定 `scrcpy-server` 路径以启用高帧率 Android 投屏流 |
| `TP_COUNTER_FILE` / `TP_GH_SYNC_MOCK*` | Host / 测试 | 全局计数器持久化文件与 GitHub Issues 同步桩变量（主要用于冒烟测试验证） |
| `TESTPILOT_CACHE_DIR` / `TESTPILOT_USER_BIN_DIR` / `TESTPILOT_SKIP_USER_BIN` | Host / CLI | 覆盖 CLI 缓存根目录（含 `runtime.json` 与 `bin/`）、用户软链目录或跳过 `~/.local/bin` 软链 |
| `TP_BASE_URL` / `TP_TOKEN` / `TP_WORKSPACE_ID` / `TP_PROJECT_ID` | CLI | 显式覆盖宿主地址、访问令牌与目标工作区（默认自动读取 `runtime.json` 并按 `cwd` 隔离） |
| `TP_BATCH_ID` / `TP_SKILL` / `TP_SESSION_ID` / `DSH_SESSION_ID` | CLI | 透传 AI 写入批次、技能名与会话 ID（`TP_SESSION_ID` 未设时自动回退 `DSH_SESSION_ID`） |
| `TP_AUDIT_PORT` / `TP_AUDIT_LOG` / `TP_AUDIT_TOKEN` / `TP_SMOKE_APK` | 巡检 / 冒烟脚本 | 审计宿主端口、日志路径、认证令牌与 APP 模拟器冒烟 APK 路径 |
