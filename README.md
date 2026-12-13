# TestPilot

基于 [DeepSeek Harness](https://github.com/deepseek-ai/dsh)（DSH）插件体系的 **AI 测试副驾**（`dsh-testpilot`，`v1.18.0`）。

将「需求分析 → 测试设计 → 接口 / Web / APP / 性能自动化 → 数据库只读核验 → 测试报告 → 缺陷闭环」整合进 DSH 侧边栏唯一入口「TestPilot」，与「测试模式」Coding Agent 深度联动：AI 负责解析文档、生成草稿与失败归因，执行与断言始终可复现、可追溯。

## 核心能力（v1.18.0）

- **单入口与全局工作区隔离**：侧边栏保留唯一入口「TestPilot」；顶部 7 大模块——`功能测试`、`接口自动化`、`Web 自动化`、`APP 自动化`、`性能测试`、`数据库配置`、`缺陷管理`；右上角工作区下拉框仅展示手动登记的测试工作区（可从 DSH 已有工作区中添加、移除），切换时全部业务数据严格隔离；菜单显隐收口在 DSH「系统设置 → TestPilot」树状配置（`功能测试`为核心基础模块不可关闭）。
- **测试模式深度集成**：由 `cordis.patch.yml` 随 bundle 声明「测试模式」（`test-mode`）预设并对齐内置标准模式工具链；内置 7 项测试专属技能（`skills/`）与 48 个 TestPilot 工具。支持从各业务页一键携带路径与上下文进入测试模式新会话（导入接口文档自动落盘并仅传递文件路径）。
- **功能测试**：项目知识库、项目文档（支持 `.md`/`.txt`/`.json`/`.yaml`/`.docx`）、功能需求、业务规则、测试点、测试用例、待澄清事项、源码变更影响、回归清单、覆盖审计与追溯矩阵。
- **接口自动化**：AI 辅助 / OpenAPI / Postman 文档导入、接口管理与批量执行（含进度与结果弹窗）、接口依赖图谱（自动推断 + 手工映射）、节点流编排与 CSV 数据驱动、测试夹具、结构化测试环境（密钥走 DSH 凭据存储与脱敏）、测试套件、cron 执行计划与多格式报告导出。
- **Web / APP / 性能自动化**：Web Playwright 脚本编辑与回放（含截图与 trace 证据）、套件与定时计划；APP 设备管理、公共片段与串行套件资产；内置 HTTP 压测引擎、数据集、定时压测计划与 Prometheus 兼容监控采集器。
- **数据库配置**：支持 PostgreSQL（`pg`）、MySQL（`mysql2`）与 SQLite（本机 `sqlite3` CLI）三引擎只读连接、连接测试、表结构/数据分页筛选、带参数绑定的只读 SQL 编辑器与公共 SQL 模板库（无原生 Node 模块依赖）。
- **缺陷管理**：支持列表与看板双视图、严重级分布、关联运行记录、失败归因一键建单与状态流转。

## 本地开发与验证

完整开发、热重载、端到端验证与提交规范见 [AGENTS.md](AGENTS.md)。

```bash
pnpm install                       # 安装依赖
pnpm typecheck && pnpm build       # 类型检查并构建 dist/（不入库）
pnpm test                          # 运行 host 与 client 冒烟测试
pnpm demo:db                       # 可选：生成示例 SQLite 库 examples/target/demo.sqlite
pnpm target                        # 可选：启动演示靶场（127.0.0.1:4173）
```

在 DSH 中安装与热重载验证：

```bash
# 首次安装：在 DSH 插件管理中使用本地目录安装本仓库绝对路径
# 修改代码后构建并热重载验证：启动审计宿主，终端只输出一行带 token 的地址
# （macOS 可在 Finder 中双击 scripts/audit-host.command）
./scripts/audit-host.command
# 输出示例：http://127.0.0.1:7801/?token=xxx
```

## 文档入口

| 文档 | 内容 |
|---|---|
| [AGENTS.md](AGENTS.md) | 项目现行基准、开发与交付标准工作流、技术与安全约束（唯一规范） |
| [docs/README.md](docs/README.md) | 现行文档索引与目录维护规则 |
| [docs/DETAIL.md](docs/DETAIL.md) | DSH 插件包详情页（注册表 `meta.detail` 引用） |
| [docs/product/roadmap.md](docs/product/roadmap.md) | 版本演进基线与剩余推迟项 |
| [docs/architecture/overview.md](docs/architecture/overview.md) | 插件架构、数据流与执行引擎 |
| [docs/architecture/data-model.md](docs/architecture/data-model.md) | 实体模型与存储域映射 |
| [docs/adr/README.md](docs/adr/README.md) | 架构决策记录（ADR） |

## 仓库目录

```text
src/host/        DSH host 侧插件代码（存储域、本机 API、执行引擎、48 个 TestPilot 工具）
src/client/      DSH web client 插件代码（React 18 单页工作台与系统设置面板）
src/shared/      跨端类型与 zod 校验契约
src/runner/      独立子进程执行器（Playwright Web 回放）
skills/          测试模式内置 7 项专属技能
locale/          插件多语言文案
examples/target/ 演示靶场（电商 API + 极简 Web + 示例 SQLite 库）
scripts/         构建、冒烟测试与示例数据脚本
docs/            现行产品、架构、ADR 与参考文档
artifacts/       本地截图与原始证据（gitignored）
dist/            构建产物（gitignored）
```
