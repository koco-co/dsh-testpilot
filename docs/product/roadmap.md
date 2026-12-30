# 产品路线图与推迟项

> 状态：持续维护｜更新日期：2026-12-31｜适用版本：v1.22.0（v1.23 视频对齐待办已登记）
>
> 规则：任何当前版本未实现或主动推迟的能力必须登记在本文件，避免需求遗漏。

## 1. 当前版本基线（v1.22.0 已落地）

| 领域 | 已落地核心能力 |
|---|---|
| **平台底座** | 单入口「TestPilot」、7 大模块、系统设置内树状菜单显隐（仅「功能测试」核心基础不可关闭）、全局工作区切换（手动登记测试工作区，支持添加、移除与失效清理）与严格数据隔离、统一 DSH 组件规范与全站行内校验、内容宽度驱动的窄屏适配（xs/md/lg 三档，多列布局按内容区实测宽度降列，宽表格横向滚动；内容区 706–800px 时子菜单收为图标栏、极窄（<706px）时完全不渲染子菜单并由顶栏 44px 模块/子页面选择器承担导航、宽表格首列吸附、可按表显式标注（`data-tp-no-fold` / `data-optional-cols`）并一键精简低优先级列、弹窗与抽屉按内容区实测宽度收敛且窄档内部表单降为单列） |
| **Agent 集成** | `cordis.patch.yml` 随 bundle 声明「测试模式」预设；采用 CLI-first 统一主通道（0 个 Host 内置工具，Host 启动时自动把 `~/.cache/dsh-testpilot/bin` 注入 `PATH` 并安全软链全局 `tp` / `testpilot` 短命令；支持 `tp run suite` 套件无头执行、`--fail-on-error` 退出码 `2`、`--junit` XML 报告、`tp milestone status` 发版质量门禁与 `tp defect list` 查询）；8 个测试模式专属技能；规范中文书面语预填提示词 + 本地文档落盘仅传路径；测试模式工作区文件落地规范（五目录按需创建、命名与脱敏、AGENTS.md 优先） |
| **功能测试** | 项目知识库、项目文档（含 `.docx` 解析、上传格式校验/重复识别/删除与文档规范化）、功能需求、业务规则、测试点、测试用例（结构化字段、AI 三维预评审、CSV/Markdown 表格批量导入、共享步骤库表单绑定与详情自动展开、一对多关联脚本聚合状态与快照管理）、上游变更逐层「待更新」阻断与 L2 确认清除、待澄清、经验沉淀、源码变更影响与合并 L2 精准回归、回归清单与跨模块发版质量评估报告（`READY / CONDITIONAL / BLOCKED`，支持 Markdown/HTML 一键导出）、覆盖审计、追溯矩阵、资产导出与备份恢复 |
| **接口自动化** | AI 辅助 / OpenAPI（含重新导入变更对比与移除接口影响计算）/ Postman / Newman / cURL 导入、左右分栏请求/响应调试工作台（含响应字段速采筛选、一键生成存在性断言与整包 JSON Schema 契约断言）、`schema` 子路径断言、8 个内置动态变量（`{{$uuid}}` / `{{$timestamp}}` 等）与 `{{` 自动补全/解析预览、基于接口契约的本机轻量 Mock 服务（`/tp/api/mock/*`，支持自定义 `mockStatus` / `mockBody` / `mockDelayMs` 弱网延迟与前端实时预览）、三种统一环境鉴权（Bearer / API-Key / Login Fixture）与默认只读 DB 连接绑定、节点流编排器（支持 `request` / `wait` / `condition` / `loop` / `db_assert`、步骤分组折叠与单步禁用跳过、前置/后置夹具、断点调试与 CSV 数据驱动后台父子批次执行）、草稿 L2 一次性凭证试跑、接口依赖图谱、SSE 实时执行事件流、套件自动重试（0–3 次，重试通过标偶发）与父子批次汇总、归因三分类人工覆写与聚合重算、cron 执行计划、多格式报告导出 |
| **Web 自动化** | Playwright 脚本编辑与多浏览器兼容性矩阵（Chromium / Firefox / WebKit，#460）子进程回放、Playwright 录制器（codegen）一键唤起与自动转换回填、受控智能巡检（`POST /tp/api/webscripts/explore`）、草稿 L2 试跑、截图与按需 Trace 录制策略（`always` / `on-failure` / `on-first-retry`）、纯 Node PNG 视觉基线对比、报告失败副本自愈与 L2 确认生效（转「自愈验证」）、公共步骤片段、Web 套件与定时执行计划、覆盖率分析 |
| **APP 自动化** | 设备登记与 adb 探测、设备工作台（adb 截图轮询、触控/按键与真实 `adb uiautomator dump` 控件树语义拾取）、Appium 托管安装与服务启停、`adb reverse / forward` 端口转发管理、APP 被测应用档案（L3，生产默认禁执行、定时计划按档案隔离）、APP 脚本执行与草稿 L2 试跑、公共流程资产、串行套件配置与测试报告 |
| **性能测试** | 内置 HTTP 压测引擎（TPS / P50 / P90 / P95 / P99 / SLA 判定 / 阶梯加压 `rampUpSec` / 有限步接口链路多步压测 `scenarioId` / 自动熔断 / 重定向拦截）、参数化数据集、压测计划、Prometheus 兼容监控采集器与 PromQL 面板、运行记录固化监控快照（`hybrid` / `host` 降级）、双记录并排对比与 P95/TPS SVG 趋势图、一键 AI 瓶颈诊断/起草缺陷 |
| **数据库配置** | PostgreSQL / MySQL / SQLite 三引擎只读连接与测试、表结构与数据分页筛选、三栏一体只读 SQL 工作台（左侧数据表/列树与公共 SQL 速览、右上带参数绑定与补全的 SQL 编辑器、右下结果网格与 CSV/JSON 导出） |
| **缺陷管理** | 列表与看板双视图、严重级分布、里程碑关联与质量分布统计条（未关闭高危/阻断与反复重开计数自动递增）、关联运行与失败归因一键提单、新建与详情实时相似缺陷防重提示、已解决缺陷真实脚本重跑一键复测（失败自动重开、通过建议关单）、GitHub Issues 轻量双向同步（推送建单与拉取状态联动，#459）、状态流转、Markdown 台账导出 |
| **文档与工程化** | P0 安全底座（`uiNonce` 源校验、L2/L3 凭证与防重放、DNS 重绑定与 302 拦截、安全上限配置）、技能/工具/CLI 门禁脚本（`pnpm check:skills`）、窄屏回归巡检与纯 Node 视觉回归基线比对脚本（`pnpm audit:ui` / `pnpm audit:narrow` / `pnpm audit:visual-diff`，#463）、热点路由 `src/host/routes/runs.ts` 按执行域拆分（#461）、多宿主进程并发 PID 锁与冲突检测（`/tp/api/health` 暴露 `hostConflict`）、GitHub Actions CI 质量门禁（`.github/workflows/ci.yml`） |

## 2. 剩余推迟项清单

### 2.1 待补齐页面（当前为说明/规划态）
| 功能 | 所属模块 | 推迟原因 |
|---|---|---|
| 智能探索测试（AI 视觉/自主浏览） | Web 自动化 | 已落地受控版巡检（`POST /tp/api/webscripts/explore`，限回环/白名单与步数上限，自动捕获 Console/HTTP/白屏/横向溢出）；全自主视觉浏览沙箱继续推迟 |
| 智能探索测试（v1.23 视频对齐） | Web 自动化 | **范围已升级（ADR-0073）**：按视频新增自主测试任务（自然语言目标、测试点选择、环境/登录态、高级设置）、AI 规划与执行现场、结果与证据转用例、手动/AI 录制生成、草稿/回收站、套件 AI 回放模式；当前仅有受控探索与 codegen，详见 `docs/product/video-parity-progress.md` W1–W7；未完成前不得标为已实现 |
| 环境与模拟器管理 | APP 自动化 | 不新增菜单，在既有「环境与模拟」页丰富（ADR-0061 / ADR-0063）：工具链探测与 SDK 一键引导安装已完成（#108，含 JDK 17+ 引导与复用已有 SDK）；系统镜像目录与下载（#109 已完成，稳定渠道 catalog、ABI 过滤、磁盘余量校验、进度可取消、AVD 引用保护删除）、AVD 创建/选择/改名/删除（#110 已完成，含 Android Studio 来源识别、三步创建向导与默认设备偏好）、AVD 启动/停止/会话与设备来源标注（#111 已完成，含开机等待、孤儿进程处理、模拟器登记为资产）；端口转发（`adb reverse / forward`）已交付（#447）；投屏触控已由 #43 以「adb 截图轮询 + input 事件」交付（低帧率预览，页面不伪造画面），高帧率 scrcpy 镜像流与视觉识别仍待评估；模拟器复用 adb 链路但不作为真机验收口径 |

### 2.2 能力增强项（按需排期）
| 分类 | 功能 | 说明与原因 |
|---|---|---|
| **验收与体验** | 分模块正式验收并摘除「实验性」标志 | 已完成（#458）：全部 7 大业务模块及设置页均已纳入 `STABLE_MODULES` 白名单并摘除实验性标识 |
| | #85 `ci.yml` 绑定分支保护 | 已完成：`main` 分支保护已将 `verify` 设为必过检查 |
| | 用例节点流分组视图与细节打磨 | 已完成（#452）：支持步骤分组折叠与单步禁用跳过执行 |
| | 前端与共享/宿主核心热点大文件按业务域拆分 | 已完成（#461 / #466 / #469 / #474 / #478）：已拆分 `src/shared/entities.ts`（5 个子域模块）、`src/host/routes/{runs,system}`、`src/client/workbench/{run-polling,page-registry,shell-helpers}` 与 `modules/{api,functional,app}` 热点大文件 |
| **Web 与 APP** | Playwright 录制器（codegen）与多浏览器矩阵 | 已完成（#435 / #460）：录制器（codegen）已接入脚本编辑抽屉；Web 脚本与套件已支持 Chromium / Firefox / WebKit 多浏览器兼容性矩阵 |
| | 高帧率 scrcpy 投屏与 iOS 真机执行 | Android 已交付 Appium 托管执行、adb 投屏触控与 `uiautomator dump` 控件树解析；scrcpy 流与 iOS 留待远期评估 |
| | 多系统资产与多端协同（v1.23 视频对齐） | 按 ADR-0073 设备资产管理扩展 Android/HarmonyOS/iOS 卡片与筛选；新增 APP 自主测试、独立手动录制、多机并行批量回归、App+Web 多端协同编排/执行/报告回放；原生 iOS/HarmonyOS 执行需环境具备后真实验证，不具备时按模块通过标准停下上报。详见进度文档 P1–P9 |
| **文档与报告** | 扫描件 PDF OCR 解析 | 当前已支持 Markdown / JSON / HTML / PDF 报告导出与文本层 PDF 解析，图片与扫描件通过 AI 读取本地路径处理 |
| **团队协同** | 多角色权限、Git 资产双向同步与外部通知 Webhook | 当前定位单机个人使用，架构预留扩展空间 |

### 2.3 遗留问题登记

| 编号 | 事项 | 所属 | 现状与原因 | 下一步 |
|---|---|---|---|---|
| #85 | self-hosted runner 与窄屏巡检设为 PR 必过 | 工程化 | `.github/workflows/ci.yml` 已覆盖 typecheck / check:skills / build / test（含 `smoke-cli` 与 `smoke-visual-gate`）；已新增 `pnpm qa:runner:check` 预检与渐进启用引导（#477）；窄屏巡检（`narrow-audit.yml`）依赖真实宿主 runner | 在巡检机运行 `pnpm qa:runner:check --print-plan` 登记 `dsh-qa` runner 后启用 `QA_NARROW_AUDIT=true` 并设为 PR 必过 |
| #88 | 窄屏巡检截图归档与轻量视觉回归 | 工程化 | 已完成脚本、门禁模式切换、Step Summary 与脚本回归测试（#463 / #471 / #473）：`narrow-audit.yml` 支持 `observe`/`enforce`/`update` 与 `QA_VISUAL_BASELINE_ENFORCE` 变量，且 `pnpm test:visual` 纳入常规 CI | 待 self-hosted runner 就绪并固定基线目录后，先观测数轮再将 `QA_VISUAL_BASELINE_ENFORCE` 设为 `true` 开启阻断 |
| 多宿主并发提示 | 并行宿主启动时避免静默覆盖快照 | 平台底座 | 已完成：`src/host/core/host-lock.ts`（PID 锁检测 + `/tp/api/health` 暴露 `hostConflict`）与前端顶栏告警条（`src/client/client.tsx`）均已落地 | 保持维护，无需额外排期 |

### 2.4 视频对齐待办（v1.23，ADR-0073）

> 2026-12-31 按 4 集抖音演示视频（第 4 集优先）与代码现状审计登记 **57 项能力单元**；完整功能、来源时间点、流程、现状与验收标准见 `docs/product/video-parity-progress.md` §3 与 PRD 第七章。模块严格按 `接口自动化 → 功能测试 → Web 自动化 → APP 自动化 → 数据库配置 → 性能测试 → 缺陷管理` 顺序推进，当前为阶段 0（清单待用户过目、Issue 未创建、均未实现）。

| 模块 | 待办能力单元 | 状态 |
|---|---|---|
| 全局 | G1 工作区切换/隔离与项目版本；G2 会话式 AI 驱动与高风险操作授权 | 待实现（部分基础已有） |
| 接口自动化 | A1–A22：概览增强、接口覆盖率、接口管理操作、WS/MQTT 资产与执行、依赖图谱增强、接口详情、AI 用例生成/夹具/业务流盘点与构建、用例库/节点流（并行节点、整段 JSON）、执行结果、测试规范、环境、套件/计划、报告、AI 真实复跑自愈与问题清单 | 待实现（5 项部分/缺失等见清单） |
| 功能测试 | F1–F9：统一覆盖看板、项目文档中心、需求解析与 AI 设计汇总、功能需求详情、公共规范、业务规则增强、用例列表、项目知识库、源码管理与版本分析/回归清单 | 待实现（公共规范等缺失） |
| Web 自动化 | W1–W7：概览、用例库与录制来源、自主测试任务/执行现场/结果证据、套件执行配置、用例执行报告 | 待实现（自主测试缺失） |
| APP 自动化 | P1–P9：多系统设备管理、用例库、设备工作台、自主测试、手动录制、批量回归、多端协同编排/执行/报告回放 | 待实现（多端协同缺失） |
| 数据库配置 | D1–D2 连接管理与表结构/只读数据浏览回归 | 已有，待回归验证与强化 |
| 性能测试 | E1–E5：概览、SSH 服务器采集配置、监控时序图、AI 瓶颈分析写回、压测执行引擎兼容（JMeter/Locust） | 待实现（内置 HTTP 已有） |
| 缺陷管理 | B1 执行结果缺陷联动与复测（关联/解除关联/按当前配置复测/配置快照） | 待实现（部分已有） |
