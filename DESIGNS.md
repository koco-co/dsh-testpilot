# TestPilot 设计规范（DESIGNS.md）

> 状态：现行唯一权威设计文档｜更新日期：2026-12-30｜适用版本：v1.22.0+（原生对齐 DSH 与 Claude Code 风格，兼容 DeepSeek / 原生主题）

本文件收敛 TestPilot 插件全部视觉语言、设计 Token、双宿主主题映射、内容宽度与三档验收窗口、布局与交互四类规范（表格、工具栏/页头、弹层/抽屉、空状态/CTA）及自动化审计门禁，替代原 `docs/reference/design-tokens.md`、`docs/architecture/layout-guidelines.md` 与 `docs/architecture/narrow-screen.md`。外部 Figma / 蓝湖设计稿接入流程与安全边界仍见 [docs/reference/design-sources.md](docs/reference/design-sources.md)。

---

## 一、设计气质与视觉原则

TestPilot 寄生于 DeepSeek Harness（DSH）宿主侧边栏内，视觉基线是**融入宿主 Claude Code 风格**：

- **克制极简**：去装饰、降噪、清晰信息层级与沉静密度；不强加纯黑白瑞士网格或禁止衬线体。
- **纯净画布层次**：子导航贴合宿主侧栏（`--tp-bg-sidebar`），主画布直接继承宿主（`--tp-bg-canvas` → `--dsh-claude-canvas` / `--dsw-alias-bg-base`），卡片与弹层采用 `--tp-bg-card` / `--tp-bg-layer-*` 干净平铺，不再人工调混暖灰底色。
- **主色克制强调**：主操作填充继承宿主 `--dsw-alias-button-primary-fill`（Claude `#d97757`，DeepSeek `#4d6bfe`）；正文小字链接与非按钮强调文字必须消费压深后的 `--tp-link` / `--tp-accent-text`，严禁把主按钮填充色直接用于小字正文。
- **发丝线描边与克制阴影**：按钮、卡片与面板默认无阴影，仅依赖 `0.5px–1px`（`--tp-hairline` / `--tp-border-card`）低对比描边建立边界；阴影（`--dsw-shadow-lv*`）仅用于浮层、菜单、抽屉、弹窗与 Toast。
- **标题有节奏，正文保效率**：仅页面主标题、抽屉/弹窗标题与空状态标题在 Claude 主题下继承宿主衬线体；面板 `h3`、表格、表单、标签与控件一律保持无衬线。

---

## 二、设计 Token 体系（唯一来源：`src/client/styles/01-tokens.css`）

经 `scripts/build.mjs` 拼接 `01-tokens.css` / `02-core.css` / `03-modules.css` 注入 `styles.ts`。组件规则区**严禁**直接写硬编码十六进制色值、字体家族名或同上下文重复选择器，一律消费 `--tp-*` 变量。

### 2.1 字体、语义色与表面层级

| 类别 | Token | 映射 / 默认值 | 用途 |
| --- | --- | --- | --- |
| 字体 | `--tp-font-sans` | `--dsw-font-family` → `--dsh-font-family-text-default` → `sans-serif` | 正文、面板 `h3`、表格、表单、标签、控件 |
| 字体 | `--tp-font-heading` | `--dsh-claude-font-serif` → `--tp-font-sans` | **仅限**页面主标题（`.tp-major-heading` / `.tp-content-title`）、抽屉/弹窗标题（`.tp-drawer-title` / `.tp-modal-title`）、空状态标题（`.tp-empty-title`） |
| 字体 | `--tp-font-mono` | `--dsh-claude-font-code` → `--ds-font-family-code` → `--dsw-font-mono` → `monospace` | 编号、路径、代码、SQL、请求方法 |
| 文本 | `--tp-text-primary` | `--dsh-color-text` → `--dsw-alias-label-primary` (`#161616`) | 正文、标题、主标签 |
| 文本 | `--tp-text-secondary` | `--dsh-color-text-secondary` → `--dsw-alias-label-secondary` (`#5f595b`) | 副标题、表头、次要说明 |
| 文本 | `--tp-text-tertiary` | 亮色：`color-mix(--dsw-alias-label-tertiary 70%, --tp-text-primary)`；暗色：`--dsw-alias-label-tertiary` | 占位符、分组眉标、辅助提示（亮色压深确保 ≥ 4.5:1） |
| 文本 | `--tp-text-inverse` | `--dsw-alias-label-primary-foreground` (`#ffffff`) | 反白容器文字 |
| 强调文字 | `--tp-link` / `--tp-accent-text` | 亮色：`color-mix(--dsw-alias-link 76%, --tp-text-primary)`；暗色：`--dsw-alias-link` | 链接、激活页签文字、图标与非按钮强调色 |
| 主操作填充 | `--tp-fill-primary` / `--tp-action-fill` | `--dsw-alias-button-primary-fill` (`#d97757`) | 主操作按钮、当前页码按钮、开关激活轨 |
| 主操作悬停 | `--tp-fill-primary-hover` / `--tp-action-fill-hover` | `--dsw-alias-button-primary-hover` (`#c46343`) | 主操作悬停 / 按下态 |
| 主操作前景 | `--tp-action-fg` | 原生 DSH：`--dsw-alias-label-primary-foreground`；`dsh-claude-style`：`--dsw-alias-brand-text` (`#ffffff`) | 兼容原生暗色（浅底深字）与 Claude / DeepSeek 暗色（彩底白字） |
| 交互填充 | `--tp-fill-hover` / `--tp-fill-active` / `--tp-fill-subtle` | `--dsw-alias-interactive-bg-hover` / `--dsw-specific-sidebar-nav-item-active` / `--dsw-alias-state-business-tertiary` | 悬停、激活、轻标签浅底 |
| 背景表面 | `--tp-bg-base` / `--tp-bg-sidebar` / `--tp-bg-canvas` / `--tp-bg-card` / `--tp-bg-table-head` / `--tp-bg-subtle` | `--dsw-alias-bg-base`、`--dsh-claude-sidebar-canvas`、`--dsh-claude-canvas`、`--dsh-claude-card`、`--dsh-claude-table-head`、`--dsh-claude-chip` | 基础层、子导航、主画布、卡片、表头、浅片底（全部直连宿主主题变量） |
| 浮层表面 | `--tp-bg-layer-1/2/3` / `--tp-bg-overlay` | `--dsw-alias-bg-layer-*` / `--dsw-alias-bg-overlay` | 卡片、抽屉、弹窗、菜单与浮层 |
| Toast 与遮罩 | `--tp-toast-bg` / `--tp-toast-text` / `--tp-scrim` | `--dsw-alias-toast-bg` / `--dsw-alias-toast-label` / 亮 `rgba(22,20,18,.28)` · 暗 `rgba(0,0,0,.62)` | 轻提示与模态遮罩 |
| 边框 | `--tp-hairline` / `--tp-border-1` / `2` / `3` / `--tp-border-card` / `--tp-divider` | `--dsh-hairline-width` (`1px`)、`--dsw-alias-border-l1/l2/l3`、`--dsw-alias-settings-card-stroke`、`--dsh-claude-divider` | 0.5–1px 纤细描边与设置卡片描边 |
| 状态与图表 | `--tp-{success,warning,danger,info,purple}-{text,fill,border}`、`--tp-chart-{pass,fail,info}` | 亮色与 `--tp-text-primary` 混色压深（`info` 回退 `--dsh-claude-data-ink`），图表直连 `--dsh-claude-data-*` | 状态徽标、提示条（全部 ≥ 4.5:1）与柔和图表数据色 |
| 设备与滚动 | `--tp-device-{frame,screen,border,chrome,muted}`、`--tp-scrollbar-thumb`、`--tp-sticky-shadow-right` | 集中定义于 Token 层 | 手机预览外壳、滚动条与表格吸附列阴影 |
| 焦点环 | `--tp-focus-ring` | 亮色 `0 0 0 2.5px color-mix(--tp-fill-primary 42%, transparent)`；暗色 `52%` | 全部可交互元素 `:focus-visible` 统一使用 |

### 2.2 尺寸刻度

- **字号（6 档，最小 `12px`）**：`--tp-fs-sm` (`12px`)、`--tp-fs-base` (`13px`)、`--tp-fs-md` (`14px`)、`--tp-fs-sub` (`16px`)、`--tp-fs-lg` (`20px`)、`--tp-fs-xl` (`28px`)。正文、图表刻度、角标与按钮不低于 `12px`。
- **圆角（5 档，直接沿用宿主 `--dsw-radius-*`）**：`--tp-radius-sm` (`8px`)、`--tp-radius-md` (`12px`)、`--tp-radius-lg` (`16px`)、`--tp-radius-xl` (`20px`)、`--tp-radius-pill` (`999px`)。模态弹窗外框直接使用 `var(--dsw-radius-panel, var(--tp-radius-xl))`（`28px`）。
- **阴影（3 档，直接沿用宿主 `--dsw-shadow-lv*`）**：
  - 亮色：`--tp-shadow-sm` → `--dsw-shadow-lv1`、`--tp-shadow-md` → `--dsw-shadow-lv2`、`--tp-shadow-lg` → `--dsw-shadow-lv3`（按钮、卡片、面板默认 `box-shadow: none`）
  - 暗色：`--tp-shadow-sm` (`0 1px 2px rgba(0, 0, 0, 0.22)`)、`--tp-shadow-md` (`0 6px 18px rgba(0, 0, 0, 0.40)`)、`--tp-shadow-lg` (`0 18px 48px rgba(0, 0, 0, 0.56)`)
- **间距（4px 基数）**：`--tp-space-1` (`4px`)、`--tp-space-2` (`8px`)、`--tp-space-3` (`12px`)、`--tp-space-4` (`16px`)、`--tp-space-6` (`24px`)、`--tp-space-8` (`32px`)。

### 2.3 双宿主主题、暗色与减少动效

- **Claude 主题（主目标）**：`data-dsh-claude-palette="claude"` + `data-dsh-claude-typeface="claude"`，亮/暗色自动获得陶土橙主按钮、暖纸画布层级、衬线页级标题、纤细描边与轻阴影。
- **DeepSeek / 原生主题（不回退）**：`data-dsh-claude-palette-card="deepseek"` 或无 `dsh-claude-style` 时，`--tp-action-fill` 自动跟随宿主蓝色（或原生黑白），`--tp-action-fg` 在原生暗色下切回深字，`--tp-font-heading` 自动保持无衬线。
- **衬线泄漏防线**：宿主 `dsh-claude-style` 对 `h3` 挂载衬线规则，插件内统一以 `.tp-module :is(h1, h2, h3, h4, h5, h6):not(.tp-major-heading):not(.tp-content-title):not(.tp-drawer-title):not(.tp-modal-title):not(.tp-empty-title) { font-family: var(--tp-font-sans); }` 锁定非页级标题为无衬线。
- **减少动效**：`03-modules.css` 内置 `@media (prefers-reduced-motion: reduce)`，降低过渡与动画时长。

### 2.4 对比度规范与豁免

- **默认要求**：正文、表头、禁用控件、弹窗禁用保存按钮、空态标题/描述及所有非按钮强调文字均须达到 WCAG AA `≥ 4.5:1`（大字 `≥ 3:1`）。
- **已确认豁免（2026-12-30，登记见 [ADR-0072](docs/adr/README.md)）**：承载文字的主操作按钮（`button.tp-btn-primary:not(:disabled)` 与 `button.tp-pager-btn-active:not(:disabled)`）直接对齐宿主 `--dsw-alias-button-primary-fill`（Claude 主题下 `#d97757` + 白字 **3.12:1**；亮色悬停 `#c46343` **4.03:1**，暗色悬停 `#eb9170` **2.30:1**）。该豁免**仅限主按钮本身**，严禁扩散到正文、链接、状态文字或其它非按钮元素；`scripts/contrast-audit.mjs` 保留 `2.0:1` 兜底阈值防止白底白字回退。

---

## 三、验收窗口、内容宽度档位与移动导航

### 3.1 三档验收窗口基准

UI 走查与验收以**收起 DSH 宿主侧边栏后的可用内容区**为准：

| 档位 | 窗口（CSS px） | 宿主侧边栏 | 插件子菜单 | 内容区验收宽度 |
| --- | --- | --- | --- | --- |
| 桌面 | 1600 × 944 | 收起为 56px 图标轨道 | 保持展开（229px） | 1315px |
| 移动（标准） | 402 × 874 | 隐藏或收起 | 完全隐藏（由顶栏选择器承担导航） | 402px |
| 移动（严苛） | 350 × 874 | 隐藏或收起 | 完全隐藏（由顶栏选择器承担导航） | 350px |

**验收红线**：页面级禁止横向滚动；宽表仅允许在 `.tp-table-scroll` 内横滚；每屏可见实心主按钮不超过 1 个且首屏可达；移动端表单单列、弹层贴合可用宽度；可点击目标 ≥ 32px，移动导航选择器与卡片操作按钮 ≥ 44×44。

### 3.2 内容宽度档位（断点依据 `.tp-content` 而非 `window.innerWidth`）

`WorkbenchPanel` 用 `ResizeObserver` 观测 `.tp-content` 的 `clientWidth`，写入 `.tp-content[data-tp-w="xs"|"md"|"lg"]` 与 `--tp-content-w`：

- `xs`：`< 640px`
- `md`：`640px–899px`
- `lg`：`≥ 900px`

新布局一律写在 `.tp-content[data-tp-w="…"]` 选择器下，不要为组件新增按视口写的 `@media` 断点（仅 `≤720px` 弹层全宽等整页视口级行为例外）。

典型实测对照（宿主侧边栏展开、子菜单展开时）：`1440 → 931px (lg)`、`1280 → 771px (md)`、`1152 → 643px (md)`、`1024 → 515px (xs)`、`960 → 675px (md)`、`900 → 615px (xs)`、`768 → 539px (xs)`、`700 → 471px (xs)`。

### 3.3 子菜单与移动导航响应

`WorkbenchPanel` 按 `.tp-module` 可用宽度分三段处理：

- **`< 706px`（移动导航档）**：不渲染 `.tp-subnav` / `.tp-subnav-rail`，内容区占满模块宽度；顶栏提供 44px `tp-mobile-module-picker` 与 `tp-mobile-page-picker` 弹窗选择器，工作区切换器收为 44px 图标按钮。
- **`706px–800px`（图标栏档）**：子菜单收为 65px 图标栏（`title` / `aria-label` 完备，支持手动展开完整导航）。
- **`≥ 820px`（桌面档）**：完整子菜单导航；`800–820px` 滞回保持防止拖拽抖动。手动折叠偏好存 `localStorage` 的 `dsh-testpilot:subnav-collapsed`。

---

## 四、表格规范与 `TableFrame` 契约

### 4.1 声明式列定义（优先标准）

列表统一优先使用 `src/client/table.ts` 的 `TableFrame` + 声明式 `columns`（`colgroup`、`thead`、`data-tp-col-align`、`data-tp-col-compact` 与窄屏卡片角色由组件统一派生）：

- `label` / `header`：表头文案或自定义节点（如全选复选框）
- `width`：百分比或像素列宽（合计 100%）
- `align`：`'left' | 'center' | 'right'`，未显式传入时默认 `'left'`，通过 `data-tp-col-align` 统一控制对齐（禁止在 `<th>`/`<td>` 手写内联 `textAlign`）
- `compact`：语义短列（状态、优先级、严重级、结果、结论、耗时、次数等）按内容收缩为单行
- `optional`：辅助列（更新时间、备注、来源等）在窄外框（`< 640px`）下可折叠，偏好按 `dsh-testpilot:table-cols-all:v2:<tableId|sig>` 持久化，支持在「TestPilot 设置」一键恢复默认
- `narrow`：`'primary' | 'secondary' | 'badge' | 'hidden'`，控制 `xs` 卡片模式下的展示角色
- `narrowMode`：`'auto' | 'cards' | 'table'`（默认 `'auto'`），允许少列关键表显式启用卡片模式或矩阵对比表显式保持表格滚动
- `sortable` / `sortKey` + `sort` / `onSortChange`：受控排序契约（未点击 → `asc` → `desc` → 清除）；**仅在存在真实排序语义的列表启用**，不伪造空排序

### 4.2 列宽与对齐约定（合计 100%）

| 列型 | 建议占比 | 对齐 | 备注 |
| --- | --- | --- | --- |
| 编号 / 单号 | 9%–12% | 左对齐 | `compact`，窄屏不折叠 |
| 标题 / 名称 / 路径 | 26%–35% | 左对齐 | 弹性列，吸收剩余宽度，允许两行截断 |
| 模块 / 分类 | 12% | 左对齐 | 可省略号截断 |
| 状态 / 优先级 / 严重级 / 类型 | 7%–10% | 居中 | `compact`，徽标不换行 |
| 数值（用例数 / 耗时 / 次数） | 6%–12% | 右对齐 | `compact`，等宽数字 `tabular-nums` |
| 时间（更新时间 / 开始时间） | 12%–14% | 右对齐 | `optional`、`compact`，窄屏可折叠 |
| 操作 | 11%–21% | 居中 | 吸附右侧，单行排布 |

### 4.3 滚动包裹、卡片模式与行内操作

- **强制包裹**：所有 `table.tp-table` 必须位于 `.tp-table-frame > .tp-table-scroll` 内（`element-wrapper.ts` 对未声明式 `table` 兜底包裹）。40 行以上高频长表启用容器内纵向滚动（`max-height: calc(100vh - 240px)`）+ 表头吸顶 + 分页（默认每页 20 条）。
- **窄屏卡片模式**：默认当 `clientWidth < 640px` 且（末列表头含「操作」或列数 `≥ 5`）时自动进入 `data-tp-cards="1"`；或由 `narrowMode="cards"` 显式触发、`narrowMode="table"` 保持普通滚动。卡片模式下隐藏表头、展示所有重要字段，操作区落底部行且按钮 ≥ 44×44。
- **行内操作 `RowActions`**：`direct` 放主操作（一般 ≤ 2 个），低频及危险操作收进「更多 ▾」菜单（带行层级抬升与向上展开兜底），删除须二次确认。
- **兼容旧写法**：保留 `data-tp-no-fold` / `data-optional-cols` / `data-tp-narrow` 兼容支持；#515 已完成既有手写表格向声明式 `columns` 的全量迁移，新建表格一律直接采用声明式 `columns`。

---

## 五、工具栏、页头、弹层与抽屉规范

### 5.1 页头、工具栏与筛选条

- **统一页头**：页面标题、副标题与页级主操作使用 `PageHead`（自行渲染时在 `workbench-config.ts` 声明 `ownHead: true`）。
- **主操作唯一与归位**：普通列表/表单页主操作在页头右侧或面板 `.tp-panel-head` 右侧 `.tp-toolbar-actions`；**快速开始页主操作统一留在步骤卡 1 内**（`QuickStartGrid` 默认 `primaryFirst: true`），页头不重复放实心主按钮。
- **移动端 KPI**：`xs` 档（`< 640px`）顶部 `.tp-kpis` 渲染为单行横向可滚动统计条，压缩首屏纵向高度且不产生页面级横向溢出。
- **筛选条独立成行**：搜索、下拉筛选与页签置于 `.tp-filter-bar`；`FilterBar` 自身宽度 `< 640px` 时自动收起为「筛选」切换按钮（单份受控挂载）。
- **工具条成组**：`[连接 / 输入控件在左] + [执行主按钮在右]`。超过一行的说明收口为「一句摘要 + `InfoTip`」。
- **页签（`Seg` / `Tabs`）**：对齐原生「自动化任务」风格（无外框无阴影，激活态浅底 pill），使用 `role=tablist/tab` 与 `aria-selected`。
- **层叠秩序**：顶栏工作区栏 `.tp-workbench-top`（`z-index: 400`）高于页内粘性表头与工具条，低于抽屉（`1200`）、模态框（`1300`）、提示气泡（`1400`）与 Toast（`9999`）。

### 5.2 弹层（`Modal`）与抽屉（`Drawer`）

- **形态与宽度**：短确认/轻量选择用 `Modal`（`min(560px, 100vw - 24px, var(--tp-content-w, 560px))`）；长表单与详情用 `Drawer`（`clamp(420px, var(--tp-content-w, 480px), 560px)`，宽抽屉上限 `760px`，流程抽屉上限 `700px`）。`≤ 720px` 视口撑满可用宽度。
- **底部操作区**：统一 `.tp-drawer-foot` / `.tp-modal-foot`，按钮右对齐，顺序 `[次要（取消）] [唯一 primary（保存/确认）]`；辅助操作（如「测试连接」）置左留白。详情类抽屉不在底部重复放文字「关闭」。
- **关闭与焦点**：右上角统一 32×32 图标关闭按钮（`aria-label="关闭"`）；禁止点击遮罩关闭；打开时焦点进入弹层并锁定 Tab 循环，`Esc` 关闭最顶层弹层并还原焦点。
- **表单与校验**：多字段采用 `.tp-form-2col`（`< 560px` 及 `xs` 档转单列）。校验失败在输入框下方显示行内红框红字，严禁 `alert` / `confirm` / 原生 HTML5 气泡；提交中禁用主按钮。

---

## 六、空状态与 CTA 规范

- **统一使用 `Empty` 组件**：传入 `text`（为什么为空）+ `hint`（下一步做什么），禁止各模块另写空态块。
- **CTA 一律为次级样式**：`Empty` 的 `action` 只允许默认 `Button` / `NavButton`（白底描边），**严禁**使用 `variant: 'primary'` / `'danger'` 或手写 `.tp-btn-primary` / `.tp-btn-danger`。页级唯一主操作始终留在页头或面板头。
- **引导同级且文案简短**：同屏可放 1–3 个相关快捷入口（动宾短语 2–8 字），等权并列；筛选为空时保留清除筛选入口。加载骨架与错误重试同样禁止 primary / danger。

---

## 七、可重复审计与新建页面自检清单

### 7.1 自动化门禁

| 命令 | 校验内容 |
| --- | --- |
| `pnpm audit:tokens` | 同上下文重复选择器为 `0`、组件区硬编码 hex 为 `0`、字号 ≤ 6 档、圆角 ≤ 5 档、阴影 ≤ 3 档、最小字号 ≥ `12px` |
| `pnpm audit:empty` | AST 遍历 `src/client`，禁止 `Empty` 的 `action` 内使用 primary / danger |
| `pnpm audit:ui` | 真实宿主三档窗口巡检（横向溢出、未包裹表、单主按钮），串联 `audit:keyboard`、`audit:error-boundary`、`audit:contrast`、`audit:empty` |
| `pnpm audit:contrast` | 全站禁用控件、弹窗禁用保存、非按钮强调/空态文字（强制 ≥ `4.5:1`）及可用主按钮（豁免记录与 `2.0:1` 兜底） |
| `pnpm audit:narrow` | 9 档视口（1440–700）响应式辅助巡检 |
| `pnpm test:visual` / `audit:visual-baseline:check` | 视觉像素差异基线比对（阈值 `0.5%`） |

CI 入口 `.github/workflows/narrow-audit.yml` 在仓库变量 `QA_NARROW_AUDIT` 未启用时安全跳过；管理员登记 `dsh-qa` self-hosted runner 后（`pnpm qa:runner:check --print-plan`）即可开启。新环境或空白审计工作区执行 `pnpm audit:ui` / `pnpm test:e2e` 前，可先运行 `pnpm seed:audit --workspace <workspaceId> --apply` 幂等预置最小回归样本（默认 dry-run，`--cleanup` 可清理）。

### 7.2 新建/改造页面自检

- [ ] 仅使用 `--tp-*` Token，无硬编码色值或字体家族名；非页级标题保持无衬线
- [ ] 使用 `PageHead` + 按需 `ownHead: true`，筛选行与主操作分离，每屏仅 1 个实心主按钮
- [ ] 列表使用 `TableFrame` + 声明式 `columns`（列宽合计 100%、对齐与 `narrow` 显式声明、`compact` / `optional` 到位）
- [ ] 弹层/抽屉符合宽度、底部按钮顺序、图标关闭与键盘焦点陷阱要求；校验均为行内提示
- [ ] `Empty`、`loading`、错误态无 primary / danger CTA
- [ ] `1600×944`、`402×874`、`350×874` 三档无页面级横向溢出，宽表可滚动或自动卡片化
- [ ] 定位器使用 `aria-label` / `data-testid` / `.tp-field` 文本，不写 `.nth()`
