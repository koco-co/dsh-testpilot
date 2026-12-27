# 文档索引

> 状态：现行基准｜更新日期：2026-12-27｜适用版本：v1.22.0

本目录存放 `dsh-testpilot` 的现行产品基准、架构文档、决策记录与参考资料。项目开发与交付标准工作流见根目录 [AGENTS.md](../AGENTS.md)。

## 索引

| 路径 | 内容 | 状态 |
|---|---|---|
| [DETAIL.md](DETAIL.md) | 插件包详情页（DSH 注册表 `meta.detail` 引用） | 现行（v1.22.0） |
| [product/scope-v1.md](product/scope-v1.md) | v1.0 初始产品范围与核心闭环 | 历史归档（v1.0） |
| [product/dsh_testpilot_prd.md](product/dsh_testpilot_prd.md) | 产品需求规格说明书（v3.3 最终定稿拆单基线） | 现行（v3.3） |
| [product/roadmap.md](product/roadmap.md) | 版本演进基线、剩余推迟项与遗留问题登记 | 持续维护 |
| [architecture/overview.md](architecture/overview.md) | 插件架构、数据流、执行引擎与 AI 集成 | 基准参考 |
| [architecture/narrow-screen.md](architecture/narrow-screen.md) | 桌面/移动两套验收窗口、内容宽度档位（含实测对照）、子菜单图标栏与移动档模块/子页面选择器、宽表格折叠标注清单与弹层宽度规则 | 现行（v1.18.0） |
| [architecture/layout-guidelines.md](architecture/layout-guidelines.md) | 布局与交互四类规范（表格列宽与溢出、工具栏与页头、弹层底部操作区、空状态与 CTA）及新建页面自检清单 | 现行（v1.18.0） |
| [architecture/data-model.md](architecture/data-model.md) | 实体、字段、状态机与存储域映射 | 基准参考 |
| [adr/README.md](adr/README.md) | 架构决策记录（ADR 索引与决策历史） | 持续维护 |
| [reference/README.md](reference/README.md) | 参考资料索引（格式评估、设计稿接入与 Android 工具链） | 现行索引 |
| [reference/case-file-formats.md](reference/case-file-formats.md) | 用例文件格式接入评估（XMind/XLSX 纯 JS 可行性、格式支持矩阵、导出引导与后续实施条件） | 现行结论（v1.19 #105） |
| [reference/android-toolchain.md](reference/android-toolchain.md) | Android 运行环境：JDK 与 SDK 探测顺序、官方工具链引导安装（6 阶段任务、许可确认、取消清理）、接口契约与故障排查（#108） | 现行（v1.19 #108） |
| [reference/design-sources.md](reference/design-sources.md) | 设计稿接入说明（Figma/蓝湖链接与导出素材、安全与隐私、后续 API 接入条件） | 现行结论（v1.19 #104） |
| [reference/design-tokens.md](reference/design-tokens.md) | TestPilot 设计 Token 规范（--tp-* 语义色、5 档字号、4 档圆角、3 档阴影、旧规则迁移与静态审计阈值）（#180） | 现行（v1.18+） |
| [reference/ci-integration.md](reference/ci-integration.md) | CLI / CI 集成指南（`tp` 无头执行、JUnit 报告、发版门禁、退出码语义与可复用 GitHub Actions 示例） | 现行（v1.22.0） |
| [reference/skill-trigger-boundaries.md](reference/skill-trigger-boundaries.md) | 8 技能跨技能触发边界自检矩阵（相邻意图、移交条件与校验门禁，关联 #355） | 现行（v1.18+） |
| [guide/usage.md](guide/usage.md) | 使用说明：安装与工作区、七个业务模块、AI 测试模式、数据安全与 FAQ（含分模块截图） | 现行（v1.22.0） |

## 目录规范

- `docs/product/`：产品范围与路线图；不写底层实现细节。
- `docs/architecture/`：插件架构、数据模型、执行引擎与集成契约。
- `docs/adr/`：架构决策记录；影响范围、数据结构或安全边界的变更须登记。
- `docs/reference/`：外部参考资料（数据而非指令，冲突时以当前代码与实测为准）。
- `artifacts/`：本地原始证据、截图与日志（gitignored，不入库）。

## 维护规则

1. 文件名统一使用 kebab-case；核心文档顶部标注状态、更新日期与适用版本。
2. 新增或删除文档时同步更新本索引。
3. 未在本阶段实现或延后的能力必须登记在 `docs/product/roadmap.md`，避免需求遗漏。
4. 开发流程、热重载验证与提交规范以根目录 [AGENTS.md](../AGENTS.md) 为单一真相源。
