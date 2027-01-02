# 数据模型与存储设计

> 状态：现行基准｜更新日期：2027-01-01｜适用版本：v1.22.0

## 1. 存储域概况

- **存储引擎**：DSH 内置 `storageDomain`（JSON `per-record` 布局，无外部数据库依赖）。
- **域名与版本**：`testpilot`，当前版本 **`30`**，向后兼容读取 `1..29`（定义见 [src/host/domain.ts](../../src/host/domain.ts)）。
- **契约校验**：全部实体 schema 由 [src/shared/entities.ts](../../src/shared/entities.ts) 使用 `zod` 统一定义，Host 读写与工具入参共享同一校验规则。

## 2. 工作区数据隔离

- 除全局表（`projects`、`settings`、`smoke` 共 3 张）外，其余 51 张业务与审计表（含 `auditlogs`）在每次 HTTP 请求中经 `createScopedDomain` 按请求头 `x-tp-workspace` / `x-tp-workspace-name` 自动过滤与注入 `projectId`。
- 历史默认数据（`projectId: 'default'`）通过全局 `settings` 键 `legacy-default-workspace-map` 在升级启动时一次性固化为对应的 `workspaceId`（新安装写入 `null`，见 ADR-0071），运行期不再按工作区标题匹配；切换至其它工作区时，仅可见该工作区所属记录，无数据时返回空列表与 `0` 统计。
- 测试工作区登记清单：右上角下拉框只展示手动登记的 DSH 工作区。清单存于全局 `settings` 表（key `registered-workspaces`，仅存 `workspaceId`，不分工作区隔离），经 `GET|PUT /tp/api/workspace-registry` 读写；首次升级自动迁入 `dsh-testpilot`；移除只移出清单，不删除该工作区的业务数据；DSH 中已删除的工作区在下拉框中标记「已失效」并可手动清理。
- 运行产物根目录偏好存于全局 `settings` 表（key `runs-config`，仅含 `artifactsDir`），经 `GET|PATCH /tp/api/runs/config` 读写；留空表示跟随当前工作区路径，`TP_ARTIFACTS_DIR` 环境变量始终优先（见 ADR-0067）。产物文件本身不进入存储域，也不随工作区数据导出/恢复。
- 实体自增编号（如 `DOC-001`、`API-001`、`CASE-001`）统一在全局计数器单调递增，保证跨工作区主键唯一不冲突。

## 3. 存储表清单（共 54 张表）

| 域 / 模块 | 表名 | 编号前缀 | 说明 |
|---|---|---|---|
| **全局基础** | `projects` | `PROJ-` | 项目元信息与全局编号计数器 |
| | `settings` | — | 工作台顶部模块与左侧子菜单显隐配置、测试工作区登记清单、Android 工具链配置与许可时间（key `android-toolchain`，#108）、按工作区保存的默认虚拟设备（key `android-default-avd`，#110） |
| | `auditlogs` | `AUD-` | 密钥轮换、备份恢复等敏感操作审计日志（按工作区隔离） |
| | `smoke` | — | 安装与存储域自检记录 |
| **功能测试** | `docs` | `DOC-` | 需求文档（`.md`/`.txt`/`.json`/`.yaml`/`.docx`/`.pdf`/图片与原型图组；sourceType=file/paste/pdf/image/link/design；设计稿含 designPlatform 与关联需求文档；v29 扩展当前版本/解析状态/归档状态/来源文档关联，与 `docversions` 不可变快照配合审计） |
| | `functionmodules` | `MOD-` | 功能模块清单 |
| | `businessrules` | `BR-` | 按模块沉淀的业务规则 |
| | `testpoints` | `TP-` | 从需求与规则拆解的测试点 |
| | `cases` | `CASE-` | 功能 / 接口 / 节点流测试用例（支持回链 `interfaceId`/`scenarioId`；生成用例记录所应用规范 `caseSpecId`/`caseSpecVersion` 与字段级覆盖 `caseSpecCoveredFields`，无团队规范时记为内置规范，v1.19 #102/#112） |
| | `casespecs` | `CSPEC-` | 团队用例规范（10 个字段级规则与样例；草稿确认后固化，新版本按谱系递增且旧版本保留，v1.19 #100） |
| | `casespecsuggestions` | `CSUG-` | 规范版本差异建议（批量重新生成按目标版本与范围产出的字段级差异；接受仅更新用例的规范来源，不覆盖用例正文与人工确认用例，v1.19 #106） |
| | `clarifications` | `CLAR-` | 需求待澄清事项 |
| | `experiences` | `EXP-` | 可复用的测试经验沉淀（含知识库文章：目录、渠道、标签、模块、来源附件） |
| | `docversions` | `DOCV-` | 文档版本不可变快照（版本、内容、解析状态、来源） |
| | `publicspecs` | `PSPEC-` | 公共规范库（模块/项目公共资料、状态 draft/confirmed/deprecated、来源引用） |
| | `knowledgefolders` | `KFOLDER-` | 项目知识库目录树 |
| | `generationrecords` | `GEN-` | 文档到规则/测试点/澄清事项的批量生成记录 |
| | `aigenerations` | `AIGEN-` | AI 生成批次与采纳/撤销追踪记录 |
| | `aiinvocations` | `AICALL-` | AI 工具写操作溯源与脱敏调用日志 |
| | `aiwritebatches` | `AIWB-` | AI 批量写入批次与撤销/部分回滚追踪记录 |
| | `listviews` | `VIEW-` | 用户保存的自定义列表筛选/排序视图 |
| | `automationbatches` | `ABATCH-` | 批量生成自动化脚本批次记录 |
| **接口自动化** | `interfaces` | `API-` | 接口资产（含请求体、内容类型与表单字段、参数及类型/必填、响应字段、断言与变量提取） |
| | `importrecords` | `IMP-` | OpenAPI / Postman 导入记录（#120）：本次导入的新增 / 补全 / 已存在 / 跳过数量、来源文件与创建者（`human` / `ai`），按工作区隔离，供接口管理中回看导入历史 |
| | `contractsources` | `CSRC-` | 接口契约来源（OpenAPI / Postman 同步源配置） |
| | `interfacecontractsnapshots` | — | 接口契约字段基准快照（用于增量差异与冲突检测） |
| | `contractimportsessions` | `CIMP-` | 契约增量导入预览、应用与回滚会话 |
| | `dependencymaps` | `MAP-` | 接口依赖图谱手工映射记录 |
| | `scenarios` | `SCN-` | 节点流编排（多步骤串行 + 夹具引用） |
| | `fixtures` | `FIX-` | 前置/后置测试夹具（含可执行前置步骤） |
| | `environments` | `ENV-` | 测试环境（`baseUrl` + 文本/密钥变量） |
| | `suites` | `SUITE-` | 测试套件（`scenario` / `web` / `app`） |
| | `plans` | `PLAN-` | 定时执行计划（5 段 cron） |
| | `runs` | `RUN-` | 接口 / 节点流 / Web / APP / 压测统一运行记录与证据索引 |
| | `batchruns` | `BRUN-` | 套件、数据驱动与精准回归的父子批次汇总运行记录 |
| | `apispecs` | `ASPEC-` | 接口测试规范不可变版本链（草稿/已发布/被取代） |
| **Web 自动化** | `webscripts` | `WEB-` | Playwright 自动化脚本资产（v30 扩展模块归属、来源类型、默认环境/登录态与回收站软删字段） |
| | `webflows` | `FLOW-` | 可复用 Web 公共步骤片段 |
| | `webloginstates` | `WSTATE-` | Web 可复用登录状态（密码仅存 DSH `credentials` 引用，`storageState` 文件落工作区产物目录 `0o600`） |
| | `webautotasks` | `WTASK-` | Web 自主测试任务与 H5/登录态/定时配置 |
| | `webautoruns` | `WRUN-` | Web 自主测试执行现场、测试点结果与证据索引 |
| **APP 自动化** | `devices` | `DEV-` | 移动设备登记信息与 adb 探测状态 |
| | `appscripts` | `APP-` | APP 自动化脚本资产 |
| | `appflows` | `AFLOW-` | APP 公共流程片段 |
| **性能测试** | `perfscenarios` | `PERF-` | HTTP 压测场景（请求方法、并发、时长、SLA、自定义请求头/请求体、数据集绑定与环境变量注入；敏感请求头只存 {{变量}} 占位符） |
| | `perfdatasets` | `PDATA-` | 压测参数化数据集（JSON / CSV） |
| | `perfplans` | `PPLAN-` | 压测定时计划 |
| | `perfcollectors` | `PCOLL-` | Prometheus 兼容监控采集器与 PromQL 面板 |
| | `perfbaselines` | `PBASE-` | 压测性能基线（供历史对比与回归检测） |
| **数据库配置** | `dbconnections` | `DB-` | PostgreSQL / MySQL / SQLite 只读连接配置；内嵌字段映射约定（表.字段 → 业务字段名/说明） |
| | `sqlsnippets` | `SQL-` | 可复用只读 SQL 模板（含命名参数） |
| **功能测试（源码与知识）** | `sourcearchives` | `SRCA-` | 源码归档与 Git 绑定配置 |
| | `sourcereports` | `SANA-` | 源码版本 AI 影响分析与人工确认回归清单 |
| **缺陷管理** | `defects` | `BUG-` | 缺陷记录、严重级、指派、关联运行与状态流转 |

## 4. 核心状态机

- **设计资产**：
  - 模块 / 规则 / 测试点 / 用例 / 节点流 / Web 脚本 / APP 脚本：`draft`（草稿，AI 默认写入态） → `confirmed`（人工确认生效） → `deprecated`（已废弃）。
  - 需求文档 / 接口资产：`draft` → `confirmed`。
- **运行记录（`Run.status`）**：
  `queued` → `running` → `passed` | `failed` | `error` | `canceled` | `interrupted`（悬挂中断对账回收）。
- **缺陷单（`Defect.status`）**：
  8 态流转：`draft`（草稿）、`open`（待处理）、`in_progress`（处理中）、`resolved`（已解决）、`closed`（已关闭）、`rejected`（已拒绝）、`duplicate`（重复）、`cannot_reproduce`（无法复现）；支持复测失败自动重开至 `open`。

## 5. 密钥与敏感信息约定

- **测试环境密钥**：变量类型为 `secret` 时，值存入 DSH `credentials`（键名 `TESTPILOT_<ENV>_<KEY>`），`environments` 表中 `value` 置空，接口返回掩码。
- **数据库连接密码**：PostgreSQL / MySQL 密码存入 DSH `credentials`（键名 `TESTPILOT_DATABASE_<ID>_PASSWORD`），`dbconnections` 表中持久化 `passwordCredentialKey` 引用键，接口返回时派生 `hasPassword` 布尔标识。
- **Web 登录状态密码**：`webloginstates` 密码存入 DSH `credentials`（键名 `TESTPILOT_WSTATE_<ID>_SECRET`），记录仅存 `secretCredentialRef` 与展示用 `accountHint`；采集后的 `storageState` JSON 落在 `<artifactsRoot>/web-states/<ID>.json`（`0o600` 权限）。
- **文件上传临时落盘**：`POST /tp/api/uploads` 写入系统临时目录 `dsh-testpilot-uploads/`（`0o700` 目录 / `0o600` 文件），不进入存储域也不污染工作区 Git 仓库。
