# TestPilot 设计 Token 规范

> 状态：现行基准｜更新日期：2026-12-07｜适用版本：v1.18+（#180）

本文档定义 `src/client/styles.ts` 的唯一 `--qa-*` 设计 Token 层及「填充 vs 文字」分层规则。组件规则区严禁直接写硬编码十六进制色值或重复声明同一选择器，必须消费 `--qa-*` 变量。

## 1. 语义色与「填充 vs 文字」分层

| 类别 | Token | 映射 / 默认值 | 用途 |
| --- | --- | --- | --- |
| 文本 | `--qa-text-primary` | `--dsw-alias-label-primary` (`#161616`) | 正文、标题、主标签 |
| 文本 | `--qa-text-secondary` | `--dsw-alias-label-secondary` (`#70696b`) | 副标题、表头、次要说明 |
| 文本 | `--qa-text-tertiary` | `--dsw-alias-label-tertiary` (`#91888b`) | 占位符、分组眉标、禁用提示 |
| 文本 | `--qa-text-inverse` | `--dsw-alias-label-primary-foreground` (`#ffffff`) | 主按钮与深色底反白文字 |
| 填充 | `--qa-fill-primary` | `--dsw-alias-button-primary-fill` (`#d97757`) | 主操作按钮、激活进度条 |
| 填充 | `--qa-fill-primary-hover` | `--dsw-alias-button-primary-hover` (`#c46343`) | 主操作悬停态 |
| 填充 | `--qa-fill-hover` | `--dsw-alias-interactive-bg-hover` | 列表行、次级按钮悬停底 |
| 填充 | `--qa-fill-active` | `--dsw-specific-sidebar-nav-item-active` | 侧栏/子菜单选中底 |
| 填充 | `--qa-fill-subtle` | `--dsw-alias-state-business-tertiary` | 轻量标签、强调胶囊底 |
| 边框 | `--qa-border-1` / `2` / `3` | `--dsw-alias-border-l1/l2/l3` | 分割线、卡片描边、控件边框 |
| 状态 | `--qa-{success,warning,danger,info}-{text,fill,border}` | 语义独立配对 | 状态徽标、提示条（严禁将业务主色混作状态文字） |

## 2. 尺寸刻度

- **字号（6 档）**：`--qa-fs-xs` (`11px`, 仅用于微标签/眉标)、`--qa-fs-sm` (`12px`)、`--qa-fs-base` (`13px`)、`--qa-fs-md` (`14px`)、`--qa-fs-lg` (`20px`)、`--qa-fs-xl` (`28px`)。正文与按钮字号不低于 `12px`。
- **圆角（4 档）**：`--qa-radius-sm` (`6px`)、`--qa-radius-md` (`8px`)、`--qa-radius-lg` (`12px`)、`--qa-radius-pill` (`999px`)。
- **阴影（3 档）**：`--qa-shadow-sm`、`--qa-shadow-md`、`--qa-shadow-lg`。
- **间距（4px 基数）**：`--qa-space-1` (`4px`)、`--qa-space-2` (`8px`)、`--qa-space-3` (`12px`)、`--qa-space-4` (`16px`)、`--qa-space-6` (`24px`)、`--qa-space-8` (`32px`)。

## 3. 旧规则迁移对照

- 早期蓝灰主题（`#247bbf`、`#8a94a6`、半像素字号、多档圆角）与重复覆盖规则已合并删除，`.qa-drawer` 宽度收敛为单一声明（`480px`，宽版 `680px`，流程 `600px`，`<=720px` 视口 `100vw`）。
- 暗色主题映射结构预留于 `:root` 变量层，待宿主开放深色主题后再补充 `[data-theme="dark"]` 映射（当前标为待确认）。
