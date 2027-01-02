---
name: testpilot-curator
description: dsh-testpilot（TestPilot）DSH 插件的开发与维护技能：插件规范、分层改动步骤、按模块测试、靶场启停、提交前自检。只要在本仓库新增或修改功能、修 Bug、重构、加页面/接口/实体/CLI 命令/内置技能、做验证或回归、启动测试靶场、发版，或讨论如何写好一个 DSH 插件，都应使用本技能，即使用户没有点名。仅使用 TestPilot 做业务测试（不改插件本身）且不涉及靶场时不适用。
---

# TestPilot Curator

维护一个跑在别人进程里的插件，代价最高的错误有三类：拖垮宿主、静默写错数据（错工作区、错结构）、让 AI 越过人工确认。下面的流程围绕这三点设计。

## 按任务读取参考文件

| 任务 | 读取 |
|---|---|
| 新建插件、改打包/装载/生命周期/前端挂载 | [references/plugin-spec.md](references/plugin-spec.md) |
| 加接口、实体、页面、CLI 命令、内置技能 | [references/dev-recipes.md](references/dev-recipes.md) |
| 决定跑哪些验证、排查验证失败 | [references/testing.md](references/testing.md) |
| 用真实被测系统验证业务模块 | [references/test-arena.md](references/test-arena.md) |

## 首选测试环境

验证 **接口自动化、功能测试（Web 轨）、Web 自动化、性能测试、缺陷管理** 时，默认首选公共测试站点（站点不可访问时再按 [references/test-arena.md](references/test-arena.md) 降级为本地 Docker 靶场；数据库配置与 APP 自动化仍用本地 `db-pagila` / Android 模拟器 `My Demo App`）：

- 站点：<https://shop.mstest.vip/>
- 接口文档：<https://shop.mstest.vip/docs>（OpenAPI `/openapi.json`）
- 测试账号：`user01` / `Test@1234`
- 压测红线：并发 ≤ 10、单次 ≤ 60 秒；出现大量错误或明显变慢立即停止，禁止破坏性操作。

## 工作流

1. **定位**：先读要改的代码和相邻实现，再看 `docs/adr/README.md` 里的相关决策。文档与代码冲突时以代码和实测为准，并顺手修文档。
2. **划定影响面**：列出涉及的层（shared / host / cli / client / runner / skills / docs）。跨层改动按 `shared → host → cli → client → skills → docs` 推进，让类型错误尽早暴露。
3. **实现**：按 dev-recipes 中对应清单逐项完成。清单里大多数项目漏掉时不会报编译错误。
4. **验证**：按 testing.md 的矩阵执行。只报告实际跑过的命令和结果；没跑的写明原因。
5. **收尾**：停掉靶场和模拟器，清理自己造的数据，同步文档。

## 高质量 DSH 插件的判断标准

- **可卸载**：路由、定时器、子进程、软链、全局状态都在 `ctx.effect()` 里登记释放。插件会被热重载和停用，泄漏会累积。
- **不拖垮宿主**：长任务放子进程或可取消的后台任务；前端 factory 内不抛错；缓存目录不可写等非关键失败要降级而不是让启动失败。
- **依赖声明完整**：用到的宿主服务写进 `inject`；可能缺失的服务判空后给出明确的 503。
- **无原生模块**：宿主是 Electron Node，原生编译依赖可能直接加载失败。
- **边界处校验**：请求体用 Zod，写库走 `wrapValidatedDomain`。不要用 `as any` / `as unknown as` 绕过类型。
- **隔离与凭据**：读写经 `createScopedDomain`；密钥与账号密码只存 `credentials` 引用，不落明文。开发阶段按 ADR-0080 不额外投入脱敏逻辑，也无需兼容或迁移旧版存储数据。
- **AI 会话闭环与人工红线（ADR-0080）**：允许 AI 经 `tp` CLI 配置测试环境（密钥自动写入 `credentials` 引用），并允许对草稿资产直接发起预执行验证与自愈复跑（预执行范围「仅只读 / 全部」及重置、改密、上限造数等破坏性操作须在会话/确认卡先向用户确认，拒绝项标注「未发请求/未执行」）。AI 资产仍保留草稿标识供界面确认转正；**删除资产、启用定时计划、修改域名白名单**强制走 host 端 `uiNonce` 人工界面守卫。
- **可发现、可诊断**：错误带稳定的 `code` 和中文说明；提供 `doctor` 类自检。

## 已知陷阱

- 运行记录的 `projectId` 用资产所属工作区，编号分配用全局计数器。host 内部 fetch 不会自动带工作区头，要显式传。
- 历史 `PROJ-001` 迁移改为一次性固化映射 `legacy-default-workspace-map`（按 `workspaceId` 比对，新装为 `null`，见 ADR-0071），不再按标题 `dsh-testpilot` 特殊映射。做隔离测试时仍建议使用独立工作区名称避免混淆。
- 人工确认红线（L2/L3）改为正向校验 `uiNonce`（`assertHumanUiAction`），`/tp/api/bootstrap` 强制经 DSH Cookie 鉴权且拒绝带 `x-tp-token` 的请求签发 `uiNonce`（见 ADR-0070）。按 ADR-0080，删除资产、启用定时计划、修改白名单仍强制 `uiNonce`；AI 会话写测试环境（密钥走 `credentials`）及草稿预执行/自愈复跑按确认卡放开。涉及界面专属动作时一律让用户在界面操作，不要伪造或绕过凭证。
- Web 与 APP 脚本沙箱的 API 不相同。改 runner 后同步对应内置技能的 `references/` 契约。
- 新页面默认带「实验性」标识，经用户验收后才能加入 `STABLE_MODULES`。

## 交付前自检

- [ ] 类型、强转门禁、构建通过
- [ ] 改动对应的验证项已执行，结果如实记录
- [ ] 新增资源已登记释放逻辑；新增写接口有鉴权、校验、隔离和 AI 守卫
- [ ] 中英文文案、备份恢复、技能契约、文档已同步
- [ ] 靶场与模拟器已停止，测试数据已清理（公共站点 `https://shop.mstest.vip/` 详见 [references/test-arena.md](references/test-arena.md)）
- [ ] 未提交密钥、个人路径、`artifacts/` 或 `dist/`
