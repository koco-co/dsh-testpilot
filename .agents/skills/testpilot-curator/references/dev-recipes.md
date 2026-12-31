# 分层改动清单

动手前找一个最接近的现有实现照着写，比从零设计更容易与全局约定一致。

## 新增或修改 Host 接口

1. 选 `src/host/routes/` 下对应业务域；单文件过大时拆到同名子目录。新路由模块要加入 `index.ts` 的 `routeHandlers`。
2. 依赖从 `RouteContext`（`core/route-context.ts`）取，不新建全局变量。
3. 入参 Zod `safeParse`，失败抛 `HttpError(422, formatZodIssue(...))`。
4. 表访问用 `rc.tableOf` / `rc.tables`（已按工作区隔离）。
5. 更新接口用 `assertVersionMatch` 做乐观锁。
6. AI/CLI 守卫：L2 动作拒绝 AI/CLI；L3 配置用 `assertHumanUiOrigin`。
7. 访问外部 URL 经 `checkTargetUrlStrict`；响应和落库内容脱敏。
8. 在 `scripts/smoke-host.mjs` 补正常、校验失败、跨工作区、守卫四类断言。

## 新增实体或存储表

1. `src/shared/entities/` 定义 Zod schema 与类型，从 `entities.ts` 导出。
2. `src/host/domain.ts` 注册表（小写字母开头），提升 `version`，把旧版本加入 `compatibleVersions`。旧记录必须能通过新 schema（新字段可选或带默认值），需要迁移时在 `core/storage.ts` 写迁移。
3. 需要编号时扩展 `CounterKind` 与 `PREFIX`，用 `nextEntityId` 分配。
4. 默认按工作区隔离；确属全局才加入 `GLOBAL_UNSCOPED_TABLES`。
5. 检查 `routes/runs/backup.ts`（导出、恢复、编号重映射前缀表）、`core/references.ts`（删除保护）、`core/consistency.ts`。
6. 更新 `docs/architecture/data-model.md`，登记 ADR。

## 新增页面或菜单

1. `client/workbench-config.ts` 的 `MODULES` 登记页面；自带 PageHead 时设 `ownHead: true`。
2. 业务实现放 `client/modules/<域>/`，以 `createXxxModule(kit)` 注入依赖。
3. `workbench/page-registry.ts` 装配，`locale.ts` 补中英文，`icons.ts` 补图标。
4. 列表用 `TableFrame` + `columns`，弹层用 `Modal` / `Drawer`，空态用 `Empty`。细则见 `DESIGNS.md`。
5. 按内容区宽度判断断点，不用 `window.innerWidth`。
6. 定位器友好：提供 `aria-label` 或 `data-testid`。

## 新增 CLI 命令或资源

1. `src/cli/index.ts`：资源加到 `RESOURCE_PATH`，命令加到 `CLI_SUBCOMMANDS`，更新帮助文本。`check-skills.mjs` 用正则解析这两个常量，保持字面量写法。
2. 默认单行紧凑 JSON；错误写 stderr 且脱敏；复杂输入走 `--stdin`。
3. 不提供确认、删除、启用计划等人工动作的命令。
4. `scripts/smoke-cli.mjs` 补断言。

## 新增或修改内置技能（`skills/`）

1. 从 `skills/_TEMPLATE.md` 复制。front matter 必填：`name`（同目录名）、`description`、`whenToUse`、`version`、`cli`、`outputSchema`、`failureModes`、`selfCheck`、`entryPoints`。
2. 正文需要「失败处理」「自检清单」两节、至少 2 个正例和 1 个反例；不超过 220 行，长契约放 `references/` 并在正文链接。
3. 更新 `docs/reference/skill-trigger-boundaries.md` 矩阵。
4. 技能数量或清单变化时同步 `preset-agent.ts` 的提示词、`cordis.patch.yml` 注释和 README。
5. 运行 `pnpm check:skills`。

## 页面发起 AI 对话

提示词构造器写在 `client/prompts.ts`，指明技能名、关键路径和上下文；点击按钮后新开测试模式会话并自动发送（ADR-0044/0073），宿主无发送能力时降级预填草稿。无人调用的构造器会被 `check:skills` 判失败。

## 发版

以 `package.json` 的 `version` 为唯一来源，同步 `scripts/build.mjs` 中 `VERSION_ANCHORS` 列出的全部文件，漏改会使构建失败。功能延期登记到 `docs/product/roadmap.md`。
