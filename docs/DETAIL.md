# TestPilot（dsh-testpilot）

> 版本：v1.22.0｜DSH 插件包详情页（由注册表 `meta.detail` 引用）

## 简介

`dsh-testpilot` 是面向 DeepSeek Harness（DSH）的 AI 测试平台插件。插件在 DSH 左侧栏注册唯一入口「TestPilot」，顶部集成 7 个业务模块——**功能测试**、**接口自动化**、**Web 自动化**、**APP 自动化**、**性能测试**、**数据库配置**、**缺陷管理**；右上角支持全局工作区切换并按工作区隔离数据；菜单显隐统一收口于 TestPilot 右上角「设置」（全页视图）。

## 架构与核心能力

- **Host 侧（`src/host/index.ts` → `dist/host/index.js`）**：
  - 打开 `testpilot` 存储域（`storageDomain` v27，45 张表，JSON per-record），按工作区隔离全部业务资产表。
  - 暴露仅监听 `127.0.0.1`、带本机令牌校验（`x-tp-token`）的 `/tp/api/*` 接口，覆盖资产 CRUD、文件落盘上传（`/tp/api/uploads`）、OpenAPI / Postman / Newman / cURL 导入、本地轻量 Mock 服务、接口与节点流编排执行、Web Playwright 多浏览器（Chromium/Firefox/WebKit）与视觉回归/受控探索、APP 模拟器管理与 Appium 执行、内置 HTTP 压测与 Prometheus 采集代理、多引擎只读数据库查询、跨模块发版质量评估、缺陷 GitHub Issues 轻量双向同步、报告导出与备份恢复。
  - 提供 CLI-first 统一主通道（0 个 Host 内置工具）：Host 启动时自动将 `~/.cache/dsh-testpilot/bin` 注入 `PATH`，并安全软链全局短命令 `tp` / `testpilot`（支持套件无头执行、`--junit` 报告、`tp milestone status` 发版质量门禁与 `tp defect sync` 等）；测试模式 Agent 经 `tp` 读写测试资产（仅写草稿，需人工确认生效）。
- **Web Client 侧（`src/client/client.tsx` → `dist/client/client.js`）**：
  - 原生 React 18 工作台面板与右上角「设置」全页视图（工作区登记与树状菜单显隐配置）。
  - 统一的 DSH 视觉组件规范：自定义确认弹窗、右侧全高抽屉（禁止点击遮罩误关）、输入框行内红框校验、单大方框步骤化快速开始、语义化独立子菜单图标。
  - 深度联动测试模式新会话：导入接口文档、生成接口/节点流用例、失败排查、SQL 编写、压测规划、需求整理等入口均携带精简上下文与明确技能指令进入测试模式对话。
- **测试模式预设（`cordis.patch.yml` + `src/host/preset-agent.ts`）**：
  - 随 bundle 声明 `test-mode`（「测试模式」）预设，安装即自动出现在「设置 → Agent 预设 → 自定义」，采用 CLI-first 统一主通道，并自动加载 `skills/` 下 8 个测试模式专属技能：
    `requirement-design`（含需求文档规范化与迭代需求梳理协议）、`case-spec`（团队用例规范提炼）、`api-case-orchestration`、`web-automation`、`app-automation`、`db-sql-assistant`、`perf-analysis`、`failure-triage`。
  - `src/host/preset-agent.ts` 注入的工作流提示词同时约定工作区文件落地规范：结构化测试资产仍通过 TestPilot 工具写入 `testpilot` 存储域；仅在需要持久化原始证据、报告、笔记、测试数据或辅助脚本时，按 `spec/`（只读输入）、`fixtures/`（测试数据）、`artifacts/`（证据与报告）、`notes/`（计划与发现）、`scripts/`（辅助脚本）落盘；目录按需创建、不覆盖已有文件、敏感信息脱敏，工作区已有 `AGENTS.md` 约定时以其为准。

## 快速使用

1. 构建并在 DSH 插件管理中安装本 bundle（指向仓库根目录）。
2. 从左侧栏打开「TestPilot」，在右上角选择目标工作区（下拉框仅展示已登记的测试工作区；首次使用或需要新增时，点击底部「添加工作区」从 DSH 已有工作区中挑选，不再自动加载全部 DSH 工作区）。
3. 在「接口自动化 → 接口管理」上传本地接口文档或填写在线地址，通过「解析并进入 AI 对话」由测试模式按 `api-case-orchestration` 流程登记接口。
4. 在「测试环境」维护 `base_url`、环境变量与密钥（密钥自动存为 DSH 凭据引用），随后生成用例草稿、批量运行并查看测试报告。
5. 如需数据库核验，可在「数据库配置」新增 PostgreSQL / MySQL / SQLite 只读连接并执行只读 SQL 查询。

## 安全机制

- 本地 HTTP API 仅监听 `127.0.0.1`，写操作强制校验 `x-tp-token`。
- 环境密钥与数据库密码仅以 DSH `credentials` 引用保存，存储域不落明文，运行记录与导出报告统一脱敏。
- 数据库查询严格限制为只读模式；被测目标默认限制为本机回环 / 白名单地址，后台并发执行设有上限与取消机制。

## 相关文档

- 开发与交付规范：`AGENTS.md`
- 文档索引：`docs/README.md`
- 路线图与推迟项：`docs/product/roadmap.md`
- 架构与数据模型：`docs/architecture/overview.md`、`docs/architecture/data-model.md`
- 架构决策记录：`docs/adr/README.md`
