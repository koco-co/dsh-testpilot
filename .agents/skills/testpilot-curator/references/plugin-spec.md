# DSH 插件规范

通用规则来自 DSH 官方文档，「本仓库」小节来自现有代码。DSH 迭代快，涉及宿主 API 时以当前安装版本的类型和文档为准（`cordis.patch.yml` 挂载的 `dsh-doc` 技能目录可查）。

- 打包与安装：https://deepseek-harness.github.io/deepseek-harness/en/develop/basic/publish
- 生命周期：https://deepseek-harness.github.io/deepseek-harness/en/develop/framework/

## 插件与装载

- 插件模块导出 `apply(ctx)`，按需导出 `name`、`inject`。声明在 `inject` 的服务就绪后才执行 `apply`。
- 可分发的插件是一个 **bundle**：`package.json` 声明 `dsh.bundle.patch`，指向 `cordis.patch.yml`。没有该声明的包只会作为普通依赖安装。
- patch 中按包名引用插件行，不写相对源码路径。
- 后层覆盖前层时，整个 `config` 被替换而不是深合并。覆盖行时要写全需要的键。
- `files` 必须包含 patch、构建产物和运行时读取的资源（本仓库还包括 `skills/`、`locale/`）。
- 支持的宿主版本用 `engines.dsh` 声明。与宿主需共享实例的 `@deepseek-ai/*` 包放 `peerDependencies` + `devDependencies`。
- git 安装不会执行 `build`。要支持 `github:` 安装需提供自包含的 `prepare`，否则分发 npm 包或 tarball。

## 生命周期

- 经 `ctx.on`、`ctx.tools.register` 等 Cordis API 的注册会自动撤销。
- Cordis 不管理的资源（定时器、连接、子进程、文件软链）放进 `ctx.effect(() => disposer)`。
- 多个异步 disposer 会并发执行。有顺序要求的清理放进同一个 disposer 串行 `await`。

## 本仓库的双端实现

| 端 | 入口 | 产物约束 |
|---|---|---|
| Host | `src/host/index.ts`、`preset-agent.ts` | ESM、node22；新增第三方依赖时决定打包还是 external（`scripts/build.mjs`） |
| Client | `src/client/client.tsx` | 单文件 IIFE；经 `window.__ModuleLoader__.load` 注册 factory |
| Runner | `src/runner/*` | CJS，独立子进程 |
| CLI | `src/cli/index.ts` | CJS，只依赖 `node:*` |

前端规则：

- 脚本顶层只做 factory 注册，样式注入等副作用放在 factory 内。
- React 18.3.1 由 `req('react')` 提供，不打进产物，不用 React 19 API。
- factory 在应用启动路径上执行，抛错会拖垮整个 Web 应用。
- 用 `ctx.slots.inject(slotKey, () => ctx.slots.register(...))` 等槽位声明后再注册，并把 disposer 纳入 `ctx.effect`。
- 颜色、字号、圆角用 `--tp-*` token，不写硬编码色值。

Host 规则：

- 路由经 `ctx.webServer.register` 挂在 `/tp/api`，只接受本机回环并校验令牌。`auth` 返回 `anonymous` 代表跳过宿主鉴权，扩大匿名范围前要写明理由。
- 当前是 CLI-first：不注册内置 Tool，Agent 能力经 `tp` 命令暴露。要改这一方向先补 ADR。
