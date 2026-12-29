# 窗口与内容宽度适配

> 状态：现行基准｜更新日期：2026-12-28｜适用版本：v1.22.0

## 0. 验收窗口基准（UI 走查与验收）

UI 走查与验收以**收起侧边栏后的可用内容区**为准，固定桌面 1600×944、移动 402×874 与移动 350×874 三档窗口，不再以侧边栏展开的 1600/1280/1024 作为验收依据。这样验收的是用户实际使用插件时可获得的空间，而不是被宿主侧边栏挤占后的偶然宽度。

| 档位 | 窗口（CSS px） | 宿主（DSH）侧边栏 | 插件子菜单 | 内容区验收宽度 |
| --- | --- | --- | --- | --- |
| 桌面 | 1600 × 944 | 收起为 56px 图标轨道 | 保持展开（229px） | 1315px |
| 移动（标准） | 402 × 874 | 隐藏或收起 | 完全隐藏（导航由顶栏模块/子页面选择器承担） | 402px |
| 移动（严苛） | 350 × 874 | 隐藏或收起 | 完全隐藏（导航由顶栏模块/子页面选择器承担） | 350px |

- **桌面**：模拟 DSH 侧边栏收起后的桌面工作区；插件子菜单必须展开，即正常导航形态。
- **移动**：模拟手机上的 DSH 工作区；DSH 轨道与插件子菜单均收起。内容区按 350px 验收（402 减去约 52px 轨道）；真实网页宿主在 402px 下会隐藏轨道、内容区为 402px，因此巡检以 350px 更严格的内容宽度执行。
- **验收红线**：页面级禁止横向滚动；宽表格只允许在 `.tp-table-scroll` 内横向滚动；主操作（新建、保存、提交等）必须在首屏可直接触达；移动端表单单列；抽屉/弹窗占满可用宽度；可点击目标不小于 32px，顶栏导航选择器与触屏主操作不小于 44×44。
- **自动化**：`pnpm audit:ui` 在真实宿主内按三档窗口逐页巡检，任一页面出现页面级横向溢出、未包裹表格或超过一个可见实心主按钮即失败，并在每档为每页落截图，随后串联运行 `pnpm audit:keyboard`（弹层键盘焦点）、`pnpm audit:error-boundary`（错误边界降级）、`pnpm audit:contrast`（文字对比度 WCAG AA）与 `pnpm audit:empty`（空态 CTA 规范）。`pnpm audit:narrow` 的 9 档矩阵保留为响应式辅助回归，不作为验收门槛。

插件面板常驻于 DSH 侧边栏之内：1440 视口下内容区约 931px，而 1024 视口在宿主侧边栏展开时只剩约 515px；768 视口下侧边栏消失、内容区约 539px。因此**页面的断点判断必须基于内容区实测宽度，而不是 `window.innerWidth`**，否则窄内容区下会出现多列挤压、工具栏被裁切、宽表格撑破版面等问题。

## 1. 内容宽度档位

`WorkbenchPanel`（`src/client/client.tsx`）用 `ResizeObserver` 观测 `.tp-content` 的 `clientWidth`，写入两个值：

| 输出 | 含义 |
| --- | --- |
| `.tp-content[data-tp-w="xs"\|"md"\|"lg"]` | 内容档位：`xs` < 640px，`md` < 900px，其余 `lg` |
| `--tp-content-w`（CSS 变量，像素） | 内容区实测宽度，供弹层取宽等需要精确数值的场景使用 |

实测对照（2026-12-04，宿主侧边栏展开、子菜单展开时）：

| 视口宽度 | 内容区宽度 | 档位 | 说明 |
| --- | --- | --- | --- |
| 1440 | 931px | `lg` | 侧边栏 280px + 子菜单 229px |
| 1280 | 771px | `md` | 同上 |
| 1152 | 643px | `md` | 同上 |
| 1024 | 515px | `xs` | 同上，最容易漏判的典型场景 |
| 960 | 675px | `md` | 侧边栏已收为 56px 轨道 |
| 900 | 615px | `xs` | 同上 |
| 860 | 575px | `xs` | 同上 |
| 820 | 535px | `xs` | 同上 |
| 768 | 539px | `xs` | 侧边栏消失，子菜单 229px |
| 700 | 471px | `xs` | 同上 |

内容区宽度还取决于侧边栏与子菜单的展开状态：手动收起子菜单后，1024 视口的内容区可回到约 744px（`md`）。因此不要用视口宽度推导档位，一律读 `data-tp-w` / `--tp-content-w`。

样式统一写在 `.tp-content[data-tp-w="…"] .目标` 选择器下（`src/client/styles.ts` 末尾的「内容宽度断点」段）。**不要**为新布局再加按视口写的 `@media` 断点；只有「整页视口级」行为（如 ≤720px 时弹层全宽）才继续使用 `@media`。

## 2. 子菜单与移动导航

`WorkbenchPanel` 同时观测 `.tp-module` 宽度，并按可用宽度分两段处理：

- **`<706px`（移动导航档）**：完全不渲染 `.tp-subnav` 与 `.tp-subnav-rail`，内容区占满模块宽度，由顶部工作区栏内的两个 44px 选择器承担导航：
  - `button.tp-mobile-module-picker`（`data-tp-mobile-picker="module"`）：展示当前模块图标与名称，点击打开「切换模块」居中模态框，列出全部模块并高亮当前项；
  - `button.tp-mobile-page-picker`（`data-tp-mobile-picker="page"`）：展示当前子页面名称，点击打开「切换子页面」模态框，按分组列出当前模块全部子页、标注「实验性」并高亮当前页；
  - 工作区切换器同步收为 44px 图标按钮，避免两个选择器被挤出屏幕；不保留任何图标轨道，也不依赖 hover。
  - 706px 阈值 = `xs` 内容档上限 640px + 图标栏宽 65px + 1px 边框：低于该宽度时，图标栏会把内容区压进 `xs` 档，属于「还不如不要子菜单」的区间。
- **`706px–800px`（图标栏档）**：子菜单收成 65px 图标栏（每项带 `title`/`aria-label`，顶部「展开完整导航」入口以 `subnavRailOverride` 强制保持到下次收起或模块变宽）；`≥820px` 恢复完整导航，800–820 之间滞回保持，避免窗口拖动时抖动。
- 手动收起状态仍持久化在 `localStorage` 的 `dsh-testpilot:subnav-collapsed`；移动导航档下「收起/展开」开关不出现，但该偏好保留，宽度回到桌面档后继续生效。

## 3. 宽表格

所有 `tp-table` 由 `h` 工厂统一包进 `tp-table-frame > tp-table-scroll`：

- `tp-table-scroll` 负责横向滚动，表格 `min-width` 在窄档降为 680px（固定列宽表 720px）；
- 首列吸附：`position:sticky; left:0`，横向滚动时编号/名称列保持可见；
- 表格外框宽度 < 640px（约等于内容区 < 696px：内容区宽度减去左右内边距 56px）时，低优先级列可折叠，并提供「显示全部列 / 精简低优先级列」切换。
- 「显示全部列」的选择持久化到 `localStorage`：键带版本前缀 `dsh-testpilot:table-cols-all:v2:`，优先使用页面传入的 `tableId`（`id:<tableId>`）区分同页多表，未提供时退回表头签名（`sig:<hash>`）；列结构或键格式变更时旧键自然失效。偏好生效时切换按钮旁显示 `i` 气泡说明，可在右上角「TestPilot 设置 → 表格列显示偏好」一键恢复默认列显示（同时清理 v1 旧键）；存储不可用时退化为仅当前会话生效。

可折叠列按以下**优先级**判定（`TableFrame`）：

1. 表格属性 `data-tp-no-fold`：整表不折叠（每一列都参与决策时使用，例如缺陷列表、覆盖审计）；
2. 表格属性 `data-optional-cols="更新时间,备注"`：显式指定可折叠列（逗号分隔，按表头文案匹配），覆盖关键词启发式；
3. 表头 `th` 上的 `data-tp-optional="1"`：单列显式声明（运行时自动标记使用 `"auto"`，不写回源码）；
4. 以上均未声明时，仅对 **列数 ≥ 6** 的宽表按关键词兜底：`更新时间`、`最近更新`、`更新于`、`创建时间`、`备注`；窄表不自动折叠，避免隐藏关键列。

### 长表格：表体内部滚动 + 表头吸顶 + 分页（#62）

40 行以上的高频长表（测试用例、测试报告、接口管理、回归清单）统一按以下方式处理，保证纵向滚动时始终能看到表头与行内操作：

- 表体在 `tp-table-scroll` 内纵向滚动（`max-height: calc(100vh - 240px)`），横向滚动条始终位于表体底部、可直接触达；表头 `position: sticky; top: 0` 固定在表体顶部。
- `scan()` 会给末列（表头文本含「操作」）打 `data-tp-actions="1"`，横向滚动时操作列吸附在右侧，按钮随行可见、可点击。
- 每页 20 条，列表下方显示「第 x / y 页 · 共 n 条」与上一页/下一页；筛选结果变化时回到第 1 页。
- 卡片模式（内容区 < 640px 且宽表）下操作列回到底部行，不启用右侧吸附。

### 极窄内容区的卡片形态（#92）

内容区处于 `xs` 档（实测宽度 < 640px）且表格外框宽度 < 640px 时，宽表不再保留横向滚动的表格宽度，而是降级为卡片列表：

- 触发条件：末列表头为「操作」，或列数 ≥ 5（`TABLE_CARD_MIN_COLUMNS`）。窄表（如 3 列表单类表格）保持普通表格，不卡片化。
- 实现：`TableFrame` 在 `ResizeObserver` 中给表格打 `data-tp-cards`，并为每个单元格标注 `data-tp-cell="actions|check|field"` 与 `data-tp-label`；样式层按 `data-tp-w="xs"` + `data-tp-cards` 双门控生效。
- 形态：隐藏表头，每行成为一张卡片；字段以「表头：值」纵向排列，语义列（编号 / 状态 / 优先级等）横排省高；操作列固定在卡片底部一行，按钮触控高度与宽度均 ≥ 44px、间距 8px，主操作不再依赖横向滚动即可触达。
- 卡片模式不参与列折叠：可折叠列全部展示，折叠开关隐藏；所有列的信息都保留在卡片内。
- `pnpm audit:ui` 移动档此前已校验页面级无横向溢出；#92 修复后 `artifacts/qa-ux/probe-table-mobile.mjs` 追加断言：涉及表格均进入卡片形态、表格块级化且无横滚、操作按钮完整可见且 ≥ 44px、文本字段占满卡片宽度。

### 行内操作（#60）

宽表的操作列统一由 `RowActions`（`src/client/ui/primitives.ts`，经各模块 kit 注入）渲染，避免操作按钮数量随状态变化时把行高撑成两三行：

- `direct`：主操作，固定展示（一般为「查看 / 编辑」两个）；`overflow`：低频或状态相关操作（确认、停用、评审通过、删除），收入「更多 ▾」菜单。
- 菜单在操作单元格内定位；打开时给所在行加 `tp-row-actions-host-open` 抬升层级，避免被后续行的吸附操作列遮挡；下方空间不足时自动向上展开。点击外部或按 `Esc` 关闭。
- 删除类危险操作只在菜单中呈现，沿用 `confirmDialog` 二次确认，菜单项以红色区分。
- 操作单元格 `white-space:nowrap`，按钮同一行呈现（28px 高）；行高由标题、链路预览等内容决定，不再因按钮折行变大。卡片模式下操作区在卡片底部整行平铺，按钮触控高度 ≥ 44px。
- 回归探针：`artifacts/qa-ux/probe-row-actions.mjs` 覆盖三张典型宽表（功能测试/测试用例、接口自动化/测试用例、数据库配置/数据库连接）的单行排布、「更多」菜单开合与二次确认，以及移动卡片模式下的操作按钮尺寸。

### 声明式列定义（推荐）

`src/client/table.ts` 提供 `TableFrame` 组件：把列定义交给组件渲染，列优先级直接写在 `columns` 上，无需记忆 `data-*` 属性。

```ts
h(
  TableFrame,
  {
    className: 'tp-table tp-table-fixed',
    columns: [
      { label: '用例编号', width: '8%', compact: true },
      { label: '用例标题', width: '26%' },
      { label: '评审结论', width: '10%', optional: true, compact: true },
      { label: '操作', width: '24%' },
    ],
  },
  h('tbody', null, rows),
)
```

- `optional`：窄屏可折叠；`compact`：按内容收缩为单行（状态、优先级、编号等）；`width`：百分比或像素列宽，组件自动生成 `colgroup`；`align`：`left | center | right`，组件在表头与每个单元格上写 `data-tp-col-align`，由样式层统一对齐。
- `compact` 采用**显式声明优先 + 关键词兜底**：声明了 `compact` 就按声明执行（`false` 可强制不收缩）；未声明时按表头关键词判断（状态 / 优先级 / 严重级 / 结果 / 结论 / 耗时 / 次数 / 可用 / 覆盖）。
- 声明式表格带 `data-tp-declared="1"`：紧凑列的 `width:1%` 让位于 `colgroup` 的显式列宽，便于编号、状态等列在窄档仍保持稳定宽度。

#### 列宽约定（#87）

高频表统一按以下约定声明列宽与对齐，新增列表照此办理：

| 列类型 | 宽度 | 对齐 | 备注 |
| --- | --- | --- | --- |
| 编号 / 短编码 | `9%–12%`，`compact: true` | left | 不换行，窄档优先保留 |
| 标题 / 名称 / 长文本 | `26%–35%` | left | 允许两行截断（`tp-clamp-2`），窄档优先压缩此类列 |
| 状态 / 优先级 / 结论 / 类型 | `7%–10%`，`compact: true` | center | 徽标不换行 |
| 数值（耗时 / 次数 / 用例数 / 步骤数） | `6%–12%`，`compact: true` | right | `font-variant-numeric: tabular-nums`，扫读对齐 |
| 时间列 | `12%–14%`，`optional: true`、`compact: true` | right | 窄档可折叠 |
| 操作 | `11%–21%` | center | 吸附右侧，按钮单行 |

- 高频表已按约定迁移：测试用例、接口管理、运行记录、缺陷列表、压测场景；追溯矩阵（模块矩阵 / 用例追溯）与用例库同步补齐对齐。
- 窄内容区（< 700px）下优先压缩标题/名称列，编号、状态、数值列保持单行；任何情况下只允许 `.tp-table-scroll` 内横向滚动，页面级不得横向滚动。
- 既有写法（手写 `thead` + `data-optional-cols` / `data-tp-no-fold`）继续兼容，`h` 工厂会自动包上外框。

当前已显式标注（兼容写法）的表：

| 页面 | 标注 |
| --- | --- |
| 缺陷管理 → 缺陷列表 | `data-tp-no-fold`（状态、关联运行等列都参与复验） |
| 功能测试 → 覆盖审计 | `data-tp-no-fold`（四列均参与缺口判断） |
| 功能测试 → 测试点 | `data-optional-cols="分类"` |
| 功能测试 → 测试用例 | `data-optional-cols="评审结论,步骤数"` |
| 功能测试 → 追溯矩阵（模块矩阵） | `data-optional-cols="来源文档"` |
| 功能测试 → 追溯矩阵（用例追溯） | `data-optional-cols="关联接口,关联节点流"` |
| 接口自动化 → 接口管理 | `data-optional-cols="更新时间"` |
| 接口自动化 → 运行记录 | `data-optional-cols="开始时间"` |

新增宽表时按同一原则标注：主键 / 标题 / 状态必须常显，辅助定位列（更新时间、来源、备注等）标为可折叠。

示例：

```ts
// 整表不折叠
h('table', { className: 'tp-table', 'data-tp-no-fold': true }, ...)
// 只允许折叠「开始时间」
h('table', { className: 'tp-table', 'data-optional-cols': '开始时间' }, ...)
```

## 4. 筛选条

- `FilterBar`（`src/client/ui/primitives.ts`）按筛选条自身宽度判断：低于 `640px` 时把搜索框与筛选下拉收进「筛选」按钮，点击就地展开、再次点击收起；控件保持单份挂载，不复制到抽屉里，避免同一批受控筛选状态出现两份。
- 接口管理、用例库已接入；窄屏下筛选区高度由约 105px 降到 55px，刷新/新建等操作按钮始终可见。
- 阈值以筛选条自身宽度为准而非内容档位：内容区 `679px` 时档位是 `md`，但筛选条已被挤成两排，此时应收敛。

## 5. 弹窗与抽屉

- 抽屉宽度取 `clamp(420px, var(--tp-content-w, 480px), 560px)`，宽抽屉上限 760px、流程抽屉上限 700px；弹窗宽度取 `min(560px, 100vw - 24px, var(--tp-content-w, 560px))`。即：**窄内容区下弹层宽度贴近内容区**，不再整块遮挡；宽内容区保持紧凑弹层，不抢占阅读上下文。
- `≤720px` 视口下抽屉与弹窗撑满可用宽度，并收紧内边距。
- 内容档位为 `xs` 时，弹层内部的 `tp-grid`、`tp-dash-grid`、`tp-db-form-grid` 一律降为单列，避免两列表单在窄抽屉里互相挤压。

## 6. 回归校验

布局改动后除 `pnpm test` 外，须在真实宿主上执行三档验收窗口巡检：

```bash
pnpm audit:ui       # 桌面 1600×944（DSH 收起）+ 移动 402×874 + 移动 350×874，全页面，阻断
pnpm audit:narrow   # 9 档响应式辅助回归，不阻断
```

`pnpm audit:ui` 会先在 1600px 下逐页导航，再分别量桌面（DSH 收起、子菜单展开，内容区约 1315px）、移动 402×874 与移动 350×874（子菜单收起）；每页输出 `desktop-<m>-<p>.png` / `mobile-<m>-<p>.png` / `mobile402-<m>-<p>.png` 到 `/tmp/tp-audit/ui/`，任一页面出现可见元素右侧溢出、内容区或文档级横向滚动、表格未包裹，或每屏可见实心主按钮超过 1 个即失败。移动档另有硬断言：不得渲染 `.tp-subnav`/`.tp-subnav-rail`（宽度必须为 0）、内容区宽度必须等于模块宽度、顶栏必须同时存在模块与子页面选择器。桌面档必须确认内容区宽度 ≥ 1250px，否则视为未真正收起宿主侧边栏。

`pnpm audit:narrow` 遍历 9 档视口（1440/1280/1024/960/900/860/820/768/700）× 全部模块页面，作为响应式补充检查。两者共用 `scripts/narrow-audit.mjs`，可选参数：`--presets`、`--base`、`--token`、`--host-log`、`--widths`、`--height`、`--shots`、`--json`。

`pnpm audit:ui` 末尾还会执行 `scripts/contrast-audit.mjs`（可单独运行 `pnpm audit:contrast`）：逐页测量 7 个模块 50 页的可见禁用控件及可用主按钮，另打开「另存为公共 SQL」弹窗验证禁用保存态；文字对比度低于 WCAG AA 4.5:1 即失败。

### 在 CI 中执行（待启用）

`.github/workflows/narrow-audit.yml` 已接入窄屏巡检，但**当前仓库尚未登记 self-hosted runner（见 #85），默认处于待启用状态**：任务在 job 级由仓库变量 `QA_NARROW_AUDIT` 门控，未设置变量时 `schedule` / `push` 触发的巡检会被合法跳过（skipped），不会产生排队失败记录；管理员登记 runner 并设置变量后自动恢复，无需再改工作流。工作流会 `pnpm build`、启动 `dsh qa-audit --port 7801`、按视口跑完全部页面并上传报告与截图（保留 7 天）。

- 手动触发：Actions → Narrow Screen Audit → Run workflow，可自定义视口宽度（默认 `1440,1024,900` 快速档），不受变量限制（便于 runner 就绪前先在自备环境验证）。
- 拉取请求：仓库变量 `QA_NARROW_AUDIT=true` 时对改动 `src/client/**` 的 PR 强制跑三档；未开启变量时给 PR 打 `narrow-audit` 标签同样会触发（按需门禁，避免未配置 runner 的仓库出现红叉）。
- 定时巡检：变量启用后每天 03:00（Asia/Taipei）全量 9 档跑完全部页面；`main` 上改动样式 / 表格组件 / 巡检脚本时也会自动触发。
- 本地等价命令：`pnpm audit:narrow:fast`（三档视口，约 1 分钟）。
- 视觉基线闭环（#463 / #471 / #473）：在真实宿主运行 `pnpm audit:ui` 生成 `/tmp/tp-audit/ui` 截图后，执行 `pnpm audit:visual-baseline:update` 固化基线至 `/tmp/tp-audit/ui-baseline`，后续改动执行 `pnpm audit:visual-baseline:check`（`--threshold 0.5 --fail-on-diff`）即可进行像素级视觉回归比对并在 `/tmp/tp-audit/ui-diff` 输出洋红高亮差异图。在 self-hosted QA runner 上可通过仓库变量 `QA_VISUAL_BASELINE_DIR` 指定持久化基线目录，通过 `QA_VISUAL_BASELINE_ENFORCE=true`（或 `workflow_dispatch` 的 `visual_mode=observe|enforce|update` 与 `visual_threshold`）在观测与阻断模式间切换；每次巡检自动通过 `scripts/visual-audit-summary.mjs` 输出 GitHub Actions Step Summary 并上传 `ci-diff` 与 `visual-diff-report.json`。脚本本身由 `pnpm test:visual`（`scripts/smoke-visual-gate.mjs`）纳入常规 CI 回归。

接入为 PR 必过检查（需要仓库管理员，先运行 `pnpm qa:runner:check --print-plan` 检查本机工具链、已登记 runner 与变量状态，再按两步启用）：

1. 在巡检机器上登记 self-hosted runner（标签 `dsh-qa`），仓库需已安装 DSH 并 `pnpm install` 过：

   ```bash
   gh api --method POST repos/koco-co/dsh-testpilot/actions/runners/registration-token --jq .token
   # 用上一步 token 配置 runner（URL 与 token 由 GitHub 页面「Settings → Actions → Runners → New self-hosted runner」给出）
   ```

2. 登记 runner 后把巡检设为必过检查：

   ```bash
   gh variable set QA_NARROW_AUDIT --body true
   gh api --method PUT repos/koco-co/dsh-testpilot/branches/main/protection      --input - <<'JSON'
   { "required_status_checks": { "strict": false, "contexts": ["窄屏巡检"] },
     "enforce_admins": false,
     "required_pull_request_reviews": null,
     "restrictions": null }
   JSON
   ```

未配置 runner 前请勿开启上述变量，否则 PR 检查会长时间排队。

脚本具备中途韧性：并行开发时客户端 bundle 可能被重新构建（页面会在下次请求时换新 rev 并重载），检测到面板丢失、bundle rev 变化或导航失联时，会自动重建页面上下文并重试当前页面，同时把资源加载类控制台噪声（404、`ERR_INCOMPLETE_CHUNKED_ENCODING` 等）与真正的脚本/页面报错分开统计，避免并行构建造成假失败。
