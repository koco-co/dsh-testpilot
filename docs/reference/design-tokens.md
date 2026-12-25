# TestPilot 设计 Token 规范

> 状态：现行基准｜更新日期：2026-12-21｜适用版本：v1.18+（#180）

本文档定义 `src/client/styles.ts` 的唯一 `--tp-*` 设计 Token 层及「填充 vs 文字」分层规则。组件规则区严禁直接写硬编码十六进制色值或重复声明同一选择器，必须消费 `--tp-*` 变量。

## 1. 语义色与「填充 vs 文字」分层

| 类别 | Token | 映射 / 默认值 | 用途 |
| --- | --- | --- | --- |
| 文本 | `--tp-text-primary` | `--dsw-alias-label-primary` (`#161616`) | 正文、标题、主标签 |
| 文本 | `--tp-text-secondary` | `--dsw-alias-label-secondary` (`#70696b`) | 副标题、表头、次要说明 |
| 文本 | `--tp-text-tertiary` | `--dsw-alias-label-tertiary` (`#91888b`) | 占位符、分组眉标、禁用提示 |
| 文本 | `--tp-text-inverse` | `--dsw-alias-label-primary-foreground` (`#ffffff`) | 主按钮与深色底反白文字 |
| 填充 | `--tp-fill-primary` | `--dsw-alias-button-primary-fill` (`#d97757`) | 主操作按钮、激活进度条 |
| 填充 | `--tp-fill-primary-hover` | `--dsw-alias-button-primary-hover` (`#c46343`) | 主操作悬停态 |
| 填充 | `--tp-fill-hover` | `--dsw-alias-interactive-bg-hover` | 列表行、次级按钮悬停底 |
| 填充 | `--tp-fill-active` | `--dsw-specific-sidebar-nav-item-active` | 侧栏/子菜单选中底 |
| 填充 | `--tp-fill-subtle` | `--dsw-alias-state-business-tertiary` | 轻量标签、强调胶囊底 |
| 边框 | `--tp-border-1` / `2` / `3` | `--dsw-alias-border-l1/l2/l3` | 分割线、卡片描边、控件边框 |
| 状态 | `--tp-{success,warning,danger,info}-{text,fill,border}` | 语义独立配对 | 状态徽标、提示条（严禁将业务主色混作状态文字） |

## 2. 尺寸刻度

- **字号（6 档）**：`--tp-fs-sm` (`12px`)、`--tp-fs-base` (`13px`)、`--tp-fs-md` (`14px`)、`--tp-fs-sub` (`16px`)、`--tp-fs-lg` (`20px`)、`--tp-fs-xl` (`28px`)。正文与按钮字号不低于 `12px`；宿主正文区域内的 `code.tp-mono` 由等宽字体的 `12px` 守卫兜底。
- **圆角（4 档）**：`--tp-radius-sm` (`6px`)、`--tp-radius-md` (`8px`)、`--tp-radius-lg` (`12px`)、`--tp-radius-pill` (`999px`)。
- **阴影（3 档）**：`--tp-shadow-sm` (`0 1px 2px rgba(0,0,0,.04)`)、`--tp-shadow-md` (`0 6px 20px rgba(0,0,0,.10)`)、`--tp-shadow-lg` (`0 20px 60px rgba(0,0,0,.18)`)；暗色映射同步加深。
- **间距（4px 基数）**：`--tp-space-1` (`4px`)、`--tp-space-2` (`8px`)、`--tp-space-3` (`12px`)、`--tp-space-4` (`16px`)、`--tp-space-6` (`24px`)、`--tp-space-8` (`32px`)。

## 3. 旧规则迁移对照

- 早期蓝灰主题（`#247bbf`、`#8a94a6`、半像素字号、多档圆角）与重复覆盖规则已合并删除，`.tp-drawer` 基础宽度收敛为单一声明（标准 `clamp(420px, var(--tp-content-w, 480px), 560px)`，宽版上限 `760px`，流程上限 `700px`，`<=980px` 视口统一 `100vw`）。
- 旧类名/旧写法统一迁到 `--tp-*`：`.qa-*` → `.tp-*`；散落的半像素字号与 `11px` → `--tp-fs-sm`（`12px`）起的字号阶；各页自写圆角 → `--tp-radius-*`；手写浮层三段阴影 → `--tp-shadow-*`；透明底/描边 → `--tp-fill-*` / `--tp-border-*`。
- 暗色映射位于 `body[data-ds-dark-theme]` 的 `--tp-*` 变量层；宿主未启用暗色时保持 light 取值。

## 4. 可重复审计

- `pnpm audit:tokens`（CI 同步骤）静态校验：**同上下文**重复选择器数为 `0`（跨 `@media` / `@container` 的条件覆写按响应式上下文分别计数，输出为允许项）、组件区硬编码 hex 为 `0`，并打印阈值：字号 ≤ 6 档、圆角 ≤ 4 个值、阴影 ≤ 3 个值、文字 ≥ `12px`。当前 Token 定义：6 档字号 / 4 档圆角 / 3 档阴影 / 最小 `12px`。
- 审计宿主上的全站动态实测（2026-12-21，#180）：50 个页面全部通过；每页唯一 font-size 最大 5 档、border-radius 最大 4 个值、box-shadow 最大 3 个值，`<12px` 正文/按钮文字为 0。静态阈值由 CI 每次构建打印，动态结果随 `pnpm audit:ui` / `pnpm audit:narrow` 的宿主审计复核。
- 对比度令牌（#225）：主色 `--tp-fill-primary` 仍保留 DSH 品牌色用于装饰/进度/状态浅底；**承载白色文字的填充**改用 `--tp-action-fill: #b4532a`（普通）与 `--tp-action-fill-hover: #963f24`（hover/active），普通态白字 4.99:1、hover 6.92:1。禁用文字统一 `--tp-text-secondary` 且不叠加 opacity，浅底上 5.35:1；`pnpm audit:contrast` 实测全站禁用控件、弹窗禁用保存和可用主按钮。
