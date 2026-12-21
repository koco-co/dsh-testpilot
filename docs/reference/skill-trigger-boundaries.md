# 8 技能跨技能触发边界自检矩阵

> 状态：现行｜更新日期：2026-12-22｜关联：#355

本矩阵用于在触发前区分 8 个内置测试技能的相邻意图。先按「主要输入 + 期望产出」选主技能；若一句话同时包含两类任务，拆成先后两个任务分别触发，不因关键词重叠而同时泛化。行为以各 `skills/*/SKILL.md` 为准。

## 使用方式

1. 取用户主要输入（需求、接口定义、样例用例、运行失败、数据库、性能报告、页面脚本等）与期望产出定位**主技能**（行）。
2. 在行的「相邻技能」列确认交叠词的归属；仅当用户也明确要求相邻产出时，再按顺序移交。
3. 下表每个非对角格必须写明「什么归相邻技能」或「何时才交给相邻技能」；命中本技能但仅需解释、不修改资产时不触发写操作。

| 当前命中 \ 相邻技能 | api-case-orchestration | app-automation | case-spec | db-sql-assistant | failure-triage | perf-analysis | requirement-design | web-automation |
|---|---|---|---|---|---|---|---|---|
| api-case-orchestration | — 本技能 | Android 控件树或 Appium 脚本归 app-automation | 团队样例提炼规范归 case-spec | SQL/表结构查证归 db-sql-assistant | 接口试跑调试归本技能；失败根因归 failure-triage | 功能用例与上下游编排归本技能；压测方案/瓶颈归 perf-analysis | 需求文档拆解决策归 requirement-design；接口定义和自动化脚本归本技能 | 浏览器 Playwright 脚本归 web-automation；接口脚本归本技能 |
| app-automation | 接口定义/节点流归 api-case-orchestration | — 本技能（仅 Android） | 团队用例规范归 case-spec | 落库数据与只读 SQL 归 db-sql-assistant | 写/修 Appium 脚本归本技能；仅失败归因归 failure-triage | APP 压测场景与性能结论归 perf-analysis | PRD/手工用例归 requirement-design；转 APP 自动化脚本归本技能 | Web 浏览器归 web-automation；iOS/XCUITest 当前不支持 |
| case-spec | 接口自动化资产归 api-case-orchestration | APP 自动化脚本归 app-automation | — 本技能 | 表结构/SQL 归 db-sql-assistant | 运行失败根因归 failure-triage | 压测资产与性能结论归 perf-analysis | 从需求拆测试点/用例归 requirement-design；从样例提炼规范归本技能 | Web 自动化脚本归 web-automation |
| db-sql-assistant | API 定义与节点流编排归 api-case-orchestration；只读 SQL 与落库断言证据归本技能 | APP 脚本与设备操作归 app-automation | 团队用例规范归 case-spec | — 本技能（严格只读） | 失败运行根因/缺陷归因归 failure-triage；只读查证数据归本技能 | 压测设计与性能分析归 perf-analysis | 需求/业务规则拆解归 requirement-design | Web 自动化脚本归 web-automation |
| failure-triage | 修改接口脚本/编排归 api-case-orchestration；诊断失败证据归本技能 | 需要改写 Appium 脚本或定位器时归 app-automation | 团队规范草案归 case-spec | 写 SQL、查表结构归 db-sql-assistant；失败数据取证可用只读 SQL | — 本技能 | 负载不足、吞吐拐点归 perf-analysis；功能断言失败归本技能 | 从需求补测试点归 requirement-design；基于失败给回归建议归本技能 | 需要改写 Playwright 脚本归 web-automation；仅归因/提缺陷归本技能 |
| perf-analysis | 接口功能用例与节点流归 api-case-orchestration | APP 脚本/设备回放归 app-automation | 团队用例规范归 case-spec | DB 查询与只读 SQL 归 db-sql-assistant | 运行报错根因/提缺陷归 failure-triage；性能拐点/延迟归本技能 | — 本技能 | 需求拆解与人工用例归 requirement-design | Web 脚本编写/修复归 web-automation；Web 报告指标分析归 perf-analysis |
| requirement-design | 单接口/多接口自动化脚本归 api-case-orchestration | 把需求转 APP 自动化脚本归 app-automation | 从高质量样例提炼规范归 case-spec；需求拆解归本技能 | 表结构/SQL/落库断言归 db-sql-assistant | 失败归因与缺陷单归 failure-triage | 压测方案与性能分析归 perf-analysis | — 本技能 | 把功能用例转 Web 自动化脚本归 web-automation |
| web-automation | 接口自动化归 api-case-orchestration | Android APP 自动化归 app-automation | 团队规范/样例归 case-spec | 查库/落库断言归 db-sql-assistant | 只做失败归因不修脚本时归 failure-triage；修 Playwright 脚本归本技能 | 压测场景/瓶颈分析归 perf-analysis | 需求拆解归 requirement-design；Web 自动化脚本归本技能 | — 本技能 |

## 触发前自检

- **唯一主轴**：一句话若只是在为 A 技能补上下文（例如给 Web 脚本附上游功能用例），仍由 A 技能主导；不要因为出现「用例」就额外触发 requirement-design。
- **动作定边界**：诊断失败交给 failure-triage；得到结论后要改 Web/APP 脚本时再链式进入 web-automation / app-automation，不能把「定位器修复」留在归因技能里。
- **产物定边界**：团队样例 → case-spec；需求/PRD → requirement-design；接口文档 → api-case-orchestration；页面脚本 → web-automation；Android → app-automation；只读数据库 → db-sql-assistant；压测设计/报告 → perf-analysis。
- **不适用即停**：明确落在「不用于」边界的请求不触发该技能；能力未支持（如 iOS、高并发自动发起）要直说并转为可行方案，不假装能用其他技能绕过。
