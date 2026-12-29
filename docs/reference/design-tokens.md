# TestPilot 设计 Token 规范

> 状态：现行基准｜更新日期：2026-12-29｜适用版本：v1.22+（适配 DSH Claude Code 风格 / 兼容 DeepSeek 主题）

本文档定义 `src/client/styles/01-tokens.css`（经 `scripts/build.mjs` 拼接 `01-tokens.css` / `02-core.css` / `03-modules.css` 注入 `styles.ts`）的唯一 `--tp-*` 设计 Token 层及双主题映射规范。组件规则区严禁直接写硬编码十六进制色值、字体家族名或重复声明同一选择器，必须消费 `--tp-*` 变量。

## 1. 语义色与表面层级

| 类别 | Token | 映射 / 默认值 | 用途 |
| --- | --- | --- | --- |
| 字体 | `--tp-font-sans` | `--dsw-font-family` → `--dsh-font-family-text-default` → `sans-serif` | 正文、表格、表单、标签、控件 |
| 字体 | `--tp-font-heading` | `--dsh-claude-font-serif` → `--tp-font-sans` | **仅限**页面主标题（`.tp-major-heading` / `.tp-content-title`）、抽屉/弹窗标题（`.tp-drawer-title` / `.tp-modal-title`）、空状态标题（`.tp-empty-title`）；Claude 主题下继承衬线体，DeepSeek / 原生主题自动保持无衬线 |
| 字体 | `--tp-font-mono` | `--dsh-claude-font-code` → `--ds-font-family-code` → `--dsw-font-mono` → `monospace` | 编号、路径、代码、SQL、请求方法 |
| 文本 | `--tp-text-primary` | `--dsh-color-text` → `--dsw-alias-label-primary` (`#161616`) | 正文、标题、主标签 |
| 文本 | `--tp-text-secondary` | `--dsh-color-text-secondary` → `--dsw-alias-label-secondary` (`#5f595b`) | 副标题、表头、次要说明 |
| 文本 | `--tp-text-tertiary` | 亮色：`color-mix(--dsw-alias-label-tertiary 70%, --tp-text-primary)`；暗色：`--dsw-alias-label-tertiary` | 占位符、分组眉标、辅助提示（亮色压深保证 ≥ 4.5:1） |
| 文本 | `--tp-text-inverse` | `--dsw-alias-label-primary-foreground` (`#ffffff`) | 反白容器文字 |
| 强调文字 | `--tp-link` / `--tp-accent-text` | 亮色：`color-mix(--dsw-alias-link 76%, --tp-text-primary)`；暗色：`--dsw-alias-link` | 链接、激活页签文字、图标与非按钮强调色（严禁直接用 `#d97757` 作为小字文字） |
| 主操作填充 | `--tp-fill-primary` / `--tp-action-fill` | `--dsw-alias-button-primary-fill` (`#d97757`) | 主操作按钮、当前页码按钮、开关激活轨（Claude 为陶土橙，DeepSeek 自动切为蓝色） |
| 主操作悬停 | `--tp-fill-primary-hover` / `--tp-action-fill-hover` | `--dsw-alias-button-primary-hover` (`#c46343`) | 主操作悬停/按下态 |
| 主操作前景 | `--tp-action-fg` | 原生 DSH：`--dsw-alias-label-primary-foreground`；`dsh-claude-style`：`--dsw-alias-brand-text` (`#ffffff`) | 保证原生暗色（浅底深字）与 Claude/DeepSeek 暗色（彩底白字）均清晰可读 |
| 交互填充 | `--tp-fill-hover` / `--tp-fill-active` / `--tp-fill-subtle` | `--dsw-alias-interactive-bg-hover` / `--dsw-specific-sidebar-nav-item-active` / `--dsw-alias-state-business-tertiary` | 悬停、激活、轻标签浅底 |
| 背景表面 | `--tp-bg-base` / `--tp-bg-sidebar` / `--tp-bg-canvas` / `--tp-bg-subtle` | `--dsw-alias-bg-base`、`--dsw-specific-sidebar-fill`、微暖画布 `color-mix(--tp-fill-primary 2.2%, --tp-bg-sidebar)`、`--dsh-claude-chip` | 子导航贴合宿主侧栏，内容画布呈现克制的暖纸浅底（暗色回到宿主深色层） |
| 浮层表面 | `--tp-bg-layer-1/2/3` / `--tp-bg-overlay` | `--dsw-alias-bg-layer-*` / `--dsw-alias-bg-overlay` | 卡片、抽屉、弹窗、菜单与 Toast |
| 边框 | `--tp-hairline` / `--tp-border-1` / `2` / `3` | `--dsh-hairline-width` (`1px`)、`--dsw-alias-border-l1/l2/l3`（`l2` 优先于 `--dsw-alias-settings-card-stroke` 以保持柔和发丝线） | 0.5–1px 纤细描边与分层分割线 |
| 状态 | `--tp-{success,warning,danger,info,purple}-{text,fill,border}` | 亮色与 `--tp-text-primary` 混色压深，暗色回落至亮阶 | 状态徽标、提示条与图表（全部满足 ≥ 4.5:1） |
| 设备与滚动 | `--tp-device-{frame,screen,border,chrome,muted}`、`--tp-scrollbar-thumb`、`--tp-sticky-shadow-right` | 集中收敛在 Token 层 | 手机预览外壳、滚动条与表格吸附列阴影 |
| 焦点环 | `--tp-focus-ring` | 亮色 `0 0 0 2.5px color-mix(--tp-fill-primary 42%, transparent)`；暗色 `52%` | 全部可交互元素 `:focus-visible` 统一使用 |

## 2. 尺寸刻度

- **字号（6 档）**：`--tp-fs-sm` (`12px`)、`--tp-fs-base` (`13px`)、`--tp-fs-md` (`14px`)、`--tp-fs-sub` (`16px`)、`--tp-fs-lg` (`20px`)、`--tp-fs-xl` (`28px`)。正文、图表刻度、角标与按钮字号不低于 `12px`。
- **圆角（4 档）**：`--tp-radius-sm` (`6px`)、`--tp-radius-md` (`8px`)、`--tp-radius-lg` (`12px`)、`--tp-radius-pill` (`999px`)。圆形点位/关闭按钮复用 `--tp-radius-pill`。
- **阴影（3 档）**：克制极轻，强调纤细描边与留白层次。
  - 亮色：`--tp-shadow-sm` (`0 1px 2px rgba(22, 22, 22, 0.03)`)、`--tp-shadow-md` (`0 4px 16px rgba(22, 22, 22, 0.06)`)、`--tp-shadow-lg` (`0 16px 44px rgba(22, 22, 22, 0.12)`)
  - 暗色：`--tp-shadow-sm` (`0 1px 2px rgba(0, 0, 0, 0.22)`)、`--tp-shadow-md` (`0 6px 18px rgba(0, 0, 0, 0.40)`)、`--tp-shadow-lg` (`0 18px 48px rgba(0, 0, 0, 0.56)`)
- **间距（4px 基数）**：`--tp-space-1` (`4px`)、`--tp-space-2` (`8px`)、`--tp-space-3` (`12px`)、`--tp-space-4` (`16px`)、`--tp-space-6` (`24px`)、`--tp-space-8` (`32px`)。

## 3. 双宿主主题与亮暗模式兼容

- **Claude 主题（主目标）**：`data-dsh-claude-palette="claude"` + `data-dsh-claude-typeface="claude"`，亮/暗色下自动获得陶土橙主按钮（`#d97757`）、暖调画布/侧栏层级、衬线页级标题、纤细描边与轻阴影。
- **DeepSeek 主题（不回退）**：`data-dsh-claude-palette-card="deepseek"` 或无 `dsh-claude-style` 的原生宿主下，`--tp-action-fill` 自动跟随宿主蓝色（或原生黑/白），`--tp-action-fg` 在原生暗色下切回深字，`--tp-font-heading` 保持无衬线。
- **减少动效**：`03-modules.css` 内置 `@media (prefers-reduced-motion: reduce)`，降低过渡与动画时长。

## 4. 对比度规范与豁免记录

- **默认要求**：正文、表头、禁用控件、弹窗禁用按钮、空态标题/描述及所有非按钮强调文字均须达到 WCAG AA `≥ 4.5:1`（大字 `≥ 3:1`）。
- **已确认豁免（2026-12-29）**：承载文字的主操作按钮（`button.tp-btn-primary:not(:disabled)` 与 `button.tp-pager-btn-active:not(:disabled)`）直接对齐宿主 `--dsw-alias-button-primary-fill`（Claude 主题下 `#d97757` 陶土橙 + 白字 **3.12:1**；亮色悬停 `#c46343` **4.03:1**，暗色悬停 `#eb9170` **2.38:1**）。该权衡仅限主操作按钮本身，**禁止**用于小字正文、链接、状态文字或其它非按钮元素；`scripts/contrast-audit.mjs` 已记录该豁免并保留 `2.0:1` 兜底校验，同时对禁用控件、弹窗禁用保存和非按钮强调文字强制 `≥ 4.5:1`。

## 5. 可重复审计

- `pnpm audit:tokens`：静态校验同上下文重复选择器数为 `0`、组件区硬编码 hex 为 `0`，并校验字号 ≤ 6 档、圆角 ≤ 4 个值、阴影 ≤ 3 个值、最小字号 ≥ `12px`。
- `pnpm audit:contrast`：真实宿主巡检全站禁用控件、弹窗禁用保存、非按钮强调/空态文字（强制 ≥ `4.5:1`）及可用主按钮（豁免记录与 `2.0:1` 兜底检查）。
- `pnpm audit:ui` / `pnpm test:e2e`：桌面 `1600×944`、移动 `402×874` / `350×874` 无横向溢出、单主按钮、键盘焦点与交互链路回归。
