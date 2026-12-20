# TestPilot 设计 Token 规范

> 状态：现行基准｜更新日期：2026-12-07｜适用版本：v1.18+（#180）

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

- **字号（6 档）**：`--tp-fs-xs` (`11px`, 仅用于微标签/眉标)、`--tp-fs-sm` (`12px`)、`--tp-fs-base` (`13px`)、`--tp-fs-md` (`14px`)、`--tp-fs-lg` (`20px`)、`--tp-fs-xl` (`28px`)。正文与按钮字号不低于 `12px`。
- **圆角（4 档）**：`--tp-radius-sm` (`6px`)、`--tp-radius-md` (`8px`)、`--tp-radius-lg` (`12px`)、`--tp-radius-pill` (`999px`)。
- **阴影（3 档）**：`--tp-shadow-sm`、`--tp-shadow-md`、`--tp-shadow-lg`。
- **间距（4px 基数）**：`--tp-space-1` (`4px`)、`--tp-space-2` (`8px`)、`--tp-space-3` (`12px`)、`--tp-space-4` (`16px`)、`--tp-space-6` (`24px`)、`--tp-space-8` (`32px`)。

## 3. 旧规则迁移对照

- 早期蓝灰主题（`#247bbf`、`#8a94a6`、半像素字号、多档圆角）与重复覆盖规则已合并删除，`.tp-drawer` 宽度收敛为单一声明（标准 `clamp(420px, var(--tp-content-w, 480px), 560px)`，宽版上限 `760px`，流程上限 `700px`，`<=720px` 视口 `100vw`）。
- 暗色主题映射结构预留于 `:root` 变量层，待宿主开放深色主题后再补充 `[data-theme="dark"]` 映射（当前标为待确认）。
